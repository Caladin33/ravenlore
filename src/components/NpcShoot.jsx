import { useEffect, useState } from 'react'
import armorTables from '../data/armor.json'
import { calculate } from '../utils/calculator'
import { useCampaignRolls, useSentHits } from '../utils/campaignRolls'
import { DEFAULT_DEFENSE, changesSheet, characterTarget, resolveDefense } from '../utils/characterTarget'
import { LOCATIONS } from '../utils/damageRoll'
import {
  limitShot, loadCheckFirst, lowerRoll, lowerTotals, pickD20, pickPart, replayDamage, storeCheckFirst, targetingChoices,
} from '../utils/gmAdjust'
import { PENALTY_RANGE, SHOT_ACTIONS, rollShot, shotDamage, windPenaltyFor, withHitRoll } from '../utils/rangedRoll'
import { npcRangedSlot } from '../utils/targets'
import { DamageHand, HeldBox } from './DamageRoller'
import DefenseForm from './DefenseForm'
import { ShotResult } from './RangedRoller'

const label = {
  fontSize: '.58rem', letterSpacing: '.18em', color: 'var(--text3)',
  textTransform: 'uppercase', marginBottom: 4, display: 'block',
}
const field = {
  width: '100%', background: 'var(--bg2)', border: '1px solid var(--border)', color: 'var(--text)',
  borderRadius: 4, padding: '7px 8px', fontFamily: 'Georgia, serif', fontSize: '.9rem',
}
const smallButton = {
  padding: '4px 10px', background: 'none', border: '1px solid var(--border)', color: 'var(--text2)',
  borderRadius: 4, cursor: 'pointer', fontFamily: 'Georgia, serif', fontSize: '.78rem',
}

const EXTRA_RANGE = { min: -999, max: 999 }

// Boxes hold text while typing. Empty means 0; null means it isn't a whole number in range.
function readNumber(text, { min, max }) {
  if (text.trim() === '') return 0
  const value = /^-?\d{1,3}$/.test(text.trim()) ? Number(text) : NaN
  return value >= min && value <= max ? value : null
}

function NumberField({ name, text, isBad, onChange }) {
  return (
    <label style={{ flex: '1 1 84px' }}>
      <span style={label}>{name}</span>
      <input type="number" step="1" value={text} aria-invalid={isBad} onChange={e => onChange(e.target.value)}
        style={{ ...field, ...(isBad ? { border: '1px solid #c94a4a' } : {}) }} />
    </label>
  )
}

// How a character defends against a shot, or null if their sheet can't be worked out
function readSheet(character) {
  try {
    const stats = calculate(character)
    const setup = resolveDefense(character, stats, DEFAULT_DEFENSE)
    return { setup, target: characterTarget({ character, stats, setup, armorTables }) }
  } catch (error) {
    console.error('Could not read this character:', error)
    return null
  }
}

// The GM's panel for an NPC shooting its ranged weapon. Nobody rolls against a shot,
// so the hit roll and damage are rolled together, with the penalty typed in here.
// limit: the highest Hit Surplus against a character, or null. Never sent to players.
// loadCharacters: gets this campaign's characters again from the database, updating the list too
export default function NpcShoot({ npc, limit, campaignId, targets, characters, loadCharacters, onClose }) {
  const { shareShot } = useCampaignRolls(campaignId)
  const { sendHit } = useSentHits(campaignId)
  const [opponentId, setOpponentId] = useState('')
  const [actions, setActions] = useState(Math.max(SHOT_ACTIONS.min, npc.attack.actions))
  const [rear, setRear] = useState(false)
  const [penaltyText, setPenaltyText] = useState('0')
  const [extraText, setExtraText] = useState('0')
  const [checkFirst, setCheckFirst] = useState(loadCheckFirst)
  const [isLoading, setIsLoading] = useState(false)
  const [problem, setProblem] = useState('')
  // The last shot: { original (the real hit roll), shot, target, rear, extraDamage, rolled, setup, progress, isHeld }
  // setup and progress are null for a miss
  const [attack, setAttack] = useState(null)

  const slot = npcRangedSlot(npc)
  const others = targets.filter(t => t.id !== npc.id)
  const enemyNpc = others.find(t => t.id === opponentId) ?? null
  const character = characters.find(c => c._rowId === opponentId) ?? null
  const sheet = character && readSheet(character)
  const target = enemyNpc ?? sheet?.target ?? null
  const windPenalty = target ? windPenaltyFor(target) : 0

  // Players change what they have equipped during a fight, so show the newest
  const isCharacter = character !== null
  useEffect(() => { if (isCharacter) loadCharacters().catch(() => {}) }, [isCharacter, opponentId, loadCharacters])

  const penalty = readNumber(penaltyText, PENALTY_RANGE)
  const extraDamage = readNumber(extraText, EXTRA_RANGE)
  const waiting = attack?.progress?.waiting ?? null
  const blocker = waiting ? 'Pick a body part to finish this shot.'
    : character && !sheet ? `${character.name}'s sheet can't be read.`
      : !target ? 'Choose who to shoot.'
        : penalty === null ? `The penalty must be a whole number from ${PENALTY_RANGE.min} to ${PENALTY_RANGE.max}.`
          : extraDamage === null ? 'Extra damage must be a whole number.' : ''
  const canShoot = blocker === '' && !isLoading

  const chooseOpponent = (id) => {
    setOpponentId(id)
    setProblem('')
  }
  const chooseCheckFirst = (isOn) => {
    setCheckFirst(isOn)
    storeCheckFirst(isOn)
  }

  // Works out the damage again after any change, then shares the shot unless it has to wait
  const update = (next) => {
    const { shot, target: against } = next
    const setup = shot.isHit ? shotDamage({ slot, shot, target: against, rear: next.rear, extraDamage: next.extraDamage }) : null
    const replayed = setup ? replayDamage(setup, next.rolled) : { progress: null, rolled: next.rolled }
    setAttack({ ...next, setup, ...replayed })
    if (next.isHeld || replayed.progress?.waiting) return

    const result = { target: against.name, rear: next.rear, hands: replayed.progress?.results ?? [] }
    shareShot(npc.name, { ...shot, ...result })
    // Damage to a character is offered to their player to apply
    if (against.characterId && changesSheet(result.hands)) {
      sendHit({ ...result, mov: shot.surplus, isShot: true, characterId: against.characterId, npcId: npc.id, character: npc.name })
    }
  }

  const shoot = async () => {
    setProblem('')
    setAttack(null)
    let against = enemyNpc
    if (character) {
      // Players change their sheets during a fight, so get the newest copy first
      setIsLoading(true)
      const fresh = (await loadCharacters().catch(() => [])).find(c => c._rowId === opponentId)
      setIsLoading(false)
      against = fresh ? readSheet(fresh)?.target : null
      if (!against) {
        setProblem(`Couldn't load ${character.name}'s sheet, so nothing was rolled. Check your connection and try again.`)
        return
      }
    }
    const original = rollShot({ slot, actions, penalty, windPenalty: windPenaltyFor(against) })
    const shot = character ? limitShot(original, limit) : original
    update({ original, shot, target: against, rear, extraDamage, rolled: {}, isHeld: checkFirst })
  }
  const lowerTo = (total) => update({ ...attack, shot: withHitRoll(attack.original, lowerRoll(attack.original, total)) })

  // "24: Hit Surplus 3, crit (rolled)"
  const totalText = (total) => {
    const { original } = attack
    const { surplus, isHit } = withHitRoll(original, { total })
    const crit = isHit && total >= original.critOn ? ', crit' : ''
    return `${total}: ${isHit ? `Hit Surplus ${surplus}` : 'Miss'}${crit}${total === original.total ? ' (rolled)' : ''}`
  }
  const hand = attack?.progress ? [...attack.progress.results, waiting].find(Boolean) : null

  return (
    <div style={{ marginTop: 8, padding: '12px 14px', background: 'var(--surface)', border: '1px solid var(--border2)', borderRadius: 6 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, marginBottom: 10 }}>
        <span style={{ color: 'var(--gold2)', overflowWrap: 'anywhere', minWidth: 0 }}>{npc.name} shoots {slot.name}</span>
        <button type="button" onClick={onClose} style={smallButton}>Close</button>
      </div>

      <label title="See this NPC's rolls first, and change them if you want. Players can't tell."
        style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, cursor: 'pointer', color: 'var(--text2)' }}>
        <input type="checkbox" checked={checkFirst} onChange={e => chooseCheckFirst(e.target.checked)} />
        Check before sharing
      </label>

      <fieldset disabled={isLoading} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 12 }}>
          <label style={{ flex: '1 1 180px', minWidth: 0 }}>
            <span style={label}>Target</span>
            <select value={target ? opponentId : ''} onChange={e => chooseOpponent(e.target.value)} style={field}>
              <option value="">Choose who to shoot</option>
              {characters.length > 0 && (
                <optgroup label="Characters">
                  {characters.map(c => <option key={c._rowId} value={c._rowId}>{c.name}</option>)}
                </optgroup>
              )}
              {others.length > 0 && (
                <optgroup label="NPCs">
                  {others.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                </optgroup>
              )}
            </select>
          </label>
          <label style={{ flex: '0 1 110px' }}>
            <span style={label}>NPC Actions</span>
            <select value={actions} onChange={e => setActions(Number(e.target.value))} style={field}>
              {Array.from({ length: SHOT_ACTIONS.max - SHOT_ACTIONS.min + 1 }, (_, i) => SHOT_ACTIONS.min + i)
                .map(n => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <label style={{ flex: '1 1 84px' }}>
            <span style={label}>Attack From</span>
            <select value={rear ? 'rear' : 'front'} onChange={e => setRear(e.target.value === 'rear')} style={field}>
              <option value="front">Front</option>
              <option value="rear">Rear</option>
            </select>
          </label>
          <NumberField name="Penalty" text={penaltyText} isBad={penalty === null} onChange={setPenaltyText} />
          <NumberField name="Extra Damage" text={extraText} isBad={extraDamage === null} onChange={setExtraText} />
        </div>

        {sheet && (
          <div style={{ marginBottom: 12 }}>
            <div style={{ margin: '10px 0 8px', color: 'var(--text2)', overflowWrap: 'anywhere' }}>How {character.name} defends</div>
            <DefenseForm setup={sheet.setup} isShot />
          </div>
        )}
      </fieldset>
      {windPenalty > 0 && (
        <div style={{ marginBottom: 8, fontSize: '.8rem', color: 'var(--text3)' }}>{target.name}'s Wind Stance takes off another {windPenalty} by itself.</div>
      )}

      <button type="button" onClick={shoot} disabled={!canShoot} style={{
        width: '100%', padding: '10px 20px', borderRadius: 5, fontFamily: 'Georgia, serif', fontSize: '1rem', letterSpacing: '.08em',
        background: canShoot ? 'rgba(201,168,76,.15)' : 'var(--bg2)',
        border: `1px solid ${canShoot ? 'var(--gold)' : 'var(--border)'}`,
        color: canShoot ? 'var(--gold2)' : 'var(--text3)',
        cursor: canShoot ? 'pointer' : 'not-allowed',
      }}>{isLoading ? 'Rolling…' : 'Roll Shot'}</button>
      {(blocker || problem) && (
        <div style={{ marginTop: 6, fontSize: '.8rem', color: problem ? '#c94a4a' : 'var(--text3)' }}>{problem || blocker}</div>
      )}

      {attack && (
        <div aria-live="polite" style={{ marginTop: 14 }}>
          <div style={{ marginBottom: 8, color: 'var(--text2)', overflowWrap: 'anywhere' }}>
            Against {attack.target.name}{attack.rear ? ', from the rear' : ''} · Actions spent: {attack.shot.dice.length}
          </div>
          <ShotResult shot={attack.shot} />
          {!attack.isHeld && attack.shot.total !== attack.original.total && (
            <div style={{ marginBottom: 10, fontSize: '.8rem', color: 'var(--text3)' }}>Only you can see this: really rolled {attack.original.total}.</div>
          )}
          {hand && <DamageHand hand={hand} targetName={attack.target.name} marginName="Hit Surplus" title="Damage" />}
          {waiting && (
            <div style={{ marginTop: 10, padding: '10px 12px', border: '1px solid var(--gold)', borderRadius: 6 }}>
              <div style={{ marginBottom: 8, color: 'var(--gold2)', fontSize: '.9rem' }}>{waiting.label} can hit anywhere. Pick a body part:</div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {Object.entries(LOCATIONS).map(([key, name]) => (
                  <button key={key} type="button" onClick={() => update({ ...attack, rolled: pickPart(attack.rolled, 'main', key) })}
                    style={{ ...smallButton, color: 'var(--gold2)' }}>{name}</button>
                ))}
              </div>
            </div>
          )}
          {attack.isHeld && (
            <HeldBox canShare={!waiting} onShare={() => update({ ...attack, isHeld: false })}>
              <label style={{ flex: '1 1 200px', minWidth: 0 }}>
                <span style={label}>Hit roll total</span>
                <select value={attack.shot.total} onChange={e => lowerTo(Number(e.target.value))} style={field}>
                  {lowerTotals(attack.original).map(total => <option key={total} value={total}>{totalText(total)}</option>)}
                </select>
              </label>
              {hand && (
                <label style={{ flex: '1 1 200px', minWidth: 0 }}>
                  <span style={label}>Targeting d20</span>
                  <select value={hand.d20} onChange={e => update({ ...attack, rolled: pickD20(attack.rolled, 'main', Number(e.target.value)) })} style={field}>
                    {targetingChoices(attack.setup, attack.rolled, 'main').map(choice => (
                      <option key={choice.d20} value={choice.d20}>
                        {choice.d20}: {choice.text}{choice.d20 === attack.rolled.main.first ? ' (rolled)' : ''}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </HeldBox>
          )}
        </div>
      )}
    </div>
  )
}
