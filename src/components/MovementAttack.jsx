import { useEffect, useState } from 'react'
import { useAskGm, useCampaignRolls, useCampaignTargets } from '../utils/campaignRolls'
import { hasDamageDie } from '../utils/damageRoll'
import { knownStances } from '../utils/equipment'
import { pickNext, rollEach } from '../utils/gmAdjust'
import { chosenTargets } from '../utils/targets'
import { WaitingForCheck } from './CheckPrompt'
import { DamageHand, PartPicker } from './DamageRoller'
import TargetChecklist from './TargetChecklist'
import TargetPicker from './TargetPicker'

const label = {
  fontSize: '.58rem', letterSpacing: '.18em', color: 'var(--text3)',
  textTransform: 'uppercase', marginBottom: 4, display: 'block',
}
const field = {
  width: '100%', background: 'var(--bg2)', border: '1px solid var(--border)', color: 'var(--text)',
  borderRadius: 4, padding: '7px 8px', fontFamily: 'Georgia, serif', fontSize: '.9rem',
}

const slotName = (slot) => slot.slotLabel || slot.name
// "Sword", "Claymore in both hands" or "Left Punch and Right Punch"
const weaponText = ({ slots, mainIndex, offIndex }) =>
  offIndex === null ? slotName(slots[mainIndex])
    : offIndex === mainIndex ? `${slotName(slots[mainIndex])} in both hands` : `${slotName(slots[mainIndex])} and ${slotName(slots[offIndex])}`

// An attack at the end of movement: one damage roll with no combat roll.
// If the targets get a check, the GM says first who passes it.
// held: what heldWeapons() returns. ferocity: { active, level }. move: the attack, from movementAttacks()
// onUsed: runs once the attack has been made, even if it was avoided
export default function MovementAttack({ character, stats, held, ferocity, move, targetChoice, onTargetChoice, onUsed }) {
  const { campaignId } = character
  const { shareMove } = useCampaignRolls(campaignId)
  const { targets, status } = useCampaignTargets(campaignId)
  const { canAnswer, ask, give, cancel } = useAskGm(campaignId, 'check')
  const [rear, setRear] = useState(false)
  const [extra, setExtra] = useState('0')
  const [several, setSeveral] = useState({ picked: targetChoice.id ? [{ id: targetChoice.id, isRear: false }] : [], customs: [] }) // for attacks on more than one target
  const [asked, setAsked] = useState(null) // the check the GM is deciding: { attack, targets (names) }
  // The last attack, one for each target: [{ target, rear, isAvoided, setup, rolled, progress }]. The last three are missing if it was avoided.
  const [parts, setParts] = useState(null)

  // Leaving the page takes the pop-up off the GM's screen
  useEffect(() => (asked ? cancel : undefined), [asked, cancel])

  const { weapon } = move
  const noDamage = [weapon.mainIndex, weapon.offIndex].filter(index => index !== null).map(index => weapon.slots[index]).find(slot => !hasDamageDie(slot))
  const target = targetChoice.id === 'custom' ? targetChoice.custom : targets.find(t => t.id === targetChoice.id) ?? null
  const hitsMany = move.maxTargets > 1
  const struck = hitsMany ? chosenTargets(targets, several).slice(0, move.maxTargets) : target ? [{ target, isRear: rear }] : []
  const extraDamage = extra.trim() === '' ? 0 : /^-?\d{1,3}$/.test(extra.trim()) ? Number(extra) : null
  const pendingPart = parts?.find(({ progress }) => progress?.waiting) ?? null
  const ferocityLevel = ferocity.active && /^[1-9]\d{0,2}$/.test(ferocity.level) ? Number(ferocity.level) : null

  const problem = noDamage ? `${slotName(noDamage)} has no attack damage, so it can't be rolled.`
    : ferocity.active && ferocityLevel === null ? 'Enter a Ferocity spell level of 1 or more.'
      : pendingPart ? 'Pick a body part to finish this attack.'
        : struck.length === 0 ? (hitsMany ? 'Tick who is hit.' : 'Choose a target.')
          : extraDamage === null ? 'Extra damage must be a whole number.' : ''
  const canAttack = problem === '' && asked === null

  // Shows the attack, and shares it unless a body part still has to be picked
  const update = (next) => {
    setParts(next)
    if (next.some(({ progress }) => progress?.waiting)) return
    shareMove(character.name, {
      attack: move.name,
      results: next.map(({ target: { name }, rear: isRear, isAvoided, progress }) => ({ target: name, rear: isRear, isAvoided, hands: progress?.results ?? [] })),
    })
  }

  const makeAttack = async () => {
    setParts(null)
    let passed = []
    if (move.check) {
      const question = { attack: move.name, targets: struck.map(({ target: { name } }) => name) }
      setAsked(question)
      const answer = await ask({ ...question, character: character.name })
      setAsked(null)
      if (!answer) return // cancelled
      passed = answer.passed
    }
    onUsed()
    const stance = knownStances(character).find(({ key }) => key === held.stance)
    const hits = struck.map(({ target: one, isRear }, i) => ({ target: one, rear: isRear, hasPassed: passed[i] === true }))
    if (move.check?.avoids && hits[0].hasPassed) { // these have one target
      update(hits.map(({ target: one, rear: isRear }) => ({ target: one, rear: isRear, isAvoided: true })))
      return
    }
    const setups = hits.map(({ target: one, rear: isRear, hasPassed }) => ({
      ...weapon, target: one, rear: isRear, isHalved: hasPassed, extraDamage, ferocityLevel,
      waveRank: stance?.key === 'wave' ? stance.rank : 0,
      stoneRank: stance?.key === 'stone' ? stance.rank : 0,
      hasBackstab: (parseInt(character.martialSkills?.Backstab?.rank) || 0) > 0,
      damageBonus: stats.damageBonus,
      hasCommittedStrikes: stats.committedStrikesRank > 0,
      hasForm: Boolean(stats.activeForm),
    }))
    update(rollEach(setups, move.isOneRoll).map(part => ({ target: part.setup.target, rear: part.setup.rear, isAvoided: false, ...part })))
  }

  return (
    <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, padding: '14px 18px', fontFamily: 'Georgia, serif' }}>
      <span style={{ ...label, color: 'var(--gold)', letterSpacing: '.2em', fontSize: '.65rem', marginBottom: 12 }}>{move.name}</span>
      <div style={{ marginBottom: 12, fontSize: '.85rem', color: 'var(--text2)' }}>
        {move.summary}. Made at the end of your movement, with a MoV of 0.
      </div>

      <fieldset disabled={asked !== null} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 12 }}>
          <div style={{ flex: '1 1 160px', minWidth: 0 }}>
            <span style={label}>Attacking With</span>
            <div style={{ padding: '6px 0', fontSize: '.95rem', color: 'var(--text)', overflowWrap: 'anywhere' }}>{weaponText(weapon)}</div>
          </div>
          {!hitsMany && <label style={{ flex: '1 1 84px' }}>
            <span style={label}>Attack From</span>
            <select value={rear ? 'rear' : 'front'} onChange={e => setRear(e.target.value === 'rear')} style={field}>
              <option value="front">Front</option>
              <option value="rear">Rear</option>
            </select>
          </label>}
          <label style={{ flex: '1 1 84px' }}>
            <span style={label}>Extra Damage</span>
            <input type="number" step="1" value={extra} aria-invalid={extraDamage === null} onChange={e => setExtra(e.target.value)}
              style={{ ...field, ...(extraDamage === null ? { border: '1px solid #c94a4a' } : {}) }} />
          </label>
        </div>
        {hitsMany
          ? <TargetChecklist targets={targets} status={status} choice={several} onChange={setSeveral} max={move.maxTargets} />
          : <TargetPicker targets={targets} status={status} choice={targetChoice} target={target} onChange={onTargetChoice} showExtra={false} />}
      </fieldset>

      <button type="button" onClick={makeAttack} disabled={!canAttack} style={{
        width: '100%', padding: '10px 20px', borderRadius: 5, fontFamily: 'Georgia, serif', fontSize: '1rem', letterSpacing: '.08em',
        background: canAttack ? 'rgba(201,168,76,.15)' : 'var(--bg2)',
        border: `1px solid ${canAttack ? 'var(--gold)' : 'var(--border)'}`,
        color: canAttack ? 'var(--gold2)' : 'var(--text3)',
        cursor: canAttack ? 'pointer' : 'not-allowed',
      }}>{asked ? 'Waiting for the GM…' : 'Attack'}</button>
      {problem && <div style={{ marginTop: 6, fontSize: '.8rem', color: 'var(--text3)' }}>{problem}</div>}

      {asked && <WaitingForCheck ask={asked} canAnswer={canAnswer} give={give} cancel={cancel} />}

      {parts && (
        <div aria-live="polite" style={{ marginTop: 14 }}>
          {parts.map(({ target: one, rear: isRear, isAvoided, setup, progress }, index) => (
            <div key={one.id ?? index} style={index > 0 ? { marginTop: 12 } : {}}>
              <div style={{ marginBottom: 8, fontSize: '.85rem', color: 'var(--text2)', overflowWrap: 'anywhere' }}>
                Against {one.name}{isRear ? ', from the rear' : ''}
              </div>
              {isAvoided && <div style={{ color: '#ff6b5e', fontWeight: 700, overflowWrap: 'anywhere' }}>{one.name} passed the check and avoids it.</div>}
              {progress && (
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  {[...progress.results, progress.waiting].filter(Boolean).map((hand, i) => (
                    <DamageHand key={hand.hand} hand={hand} before={progress.results[i - 1]} targetName={one.name}
                      title={setup.offIndex === null || setup.offIndex === setup.mainIndex ? 'Damage' : undefined} />
                  ))}
                </div>
              )}
            </div>
          ))}
          {pendingPart && (
            <PartPicker weapon={pendingPart.progress.waiting.label} targetName={parts.length > 1 ? pendingPart.target.name : ''}
              onPick={location => update(pickNext(parts, location))} />
          )}
        </div>
      )}
    </div>
  )
}
