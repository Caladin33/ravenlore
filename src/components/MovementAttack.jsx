import { useEffect, useState } from 'react'
import { useAskGm, useCampaignRolls, useCampaignTargets } from '../utils/campaignRolls'
import { LOCATIONS, hasDamageDie } from '../utils/damageRoll'
import { knownStances } from '../utils/equipment'
import { pickPart, replayDamage } from '../utils/gmAdjust'
import { AWARENESS_CHECK } from '../utils/specialAttacks'
import { CheckButtons } from './CheckPrompt'
import { DamageHand } from './DamageRoller'
import TargetPicker from './TargetPicker'

const label = {
  fontSize: '.58rem', letterSpacing: '.18em', color: 'var(--text3)',
  textTransform: 'uppercase', marginBottom: 4, display: 'block',
}
const field = {
  width: '100%', background: 'var(--bg2)', border: '1px solid var(--border)', color: 'var(--text)',
  borderRadius: 4, padding: '7px 8px', fontFamily: 'Georgia, serif', fontSize: '.9rem',
}
const smallButton = {
  padding: '7px 12px', background: 'none', border: '1px solid var(--border)', color: 'var(--gold2)',
  borderRadius: 4, cursor: 'pointer', fontFamily: 'Georgia, serif', fontSize: '.85rem',
}

const slotName = (slot) => slot.slotLabel || slot.name
// "Sword", "Claymore in both hands" or "Left Punch and Right Punch"
const weaponText = ({ slots, mainIndex, offIndex }) =>
  offIndex === null ? slotName(slots[mainIndex])
    : offIndex === mainIndex ? `${slotName(slots[mainIndex])} in both hands` : `${slotName(slots[mainIndex])} and ${slotName(slots[offIndex])}`

// An attack at the end of movement: one damage roll with no combat roll.
// For a surprise attack, the GM says first whether the target's check avoids it.
// held: what heldWeapons() returns. ferocity: { active, level }. move: the attack, from movementAttacks()
// onUsed: runs once the attack has been made, even if it was avoided
export default function MovementAttack({ character, stats, held, ferocity, move, targetChoice, onTargetChoice, onUsed }) {
  const { campaignId } = character
  const { shareMove } = useCampaignRolls(campaignId)
  const { targets, status } = useCampaignTargets(campaignId)
  const { canAnswer, ask, give, cancel } = useAskGm(campaignId, 'check')
  const [weaponChoice, setWeaponChoice] = useState(0)
  const [rear, setRear] = useState(false)
  const [extra, setExtra] = useState('0')
  const [isWaiting, setIsWaiting] = useState(false) // for the check
  const [attack, setAttack] = useState(null) // the last one: { target, rear, isAvoided, setup, rolled, progress }

  // Leaving the page takes the pop-up off the GM's screen
  useEffect(() => cancel, [cancel])

  const weapon = move.weapons[weaponChoice] ?? move.weapons[0]
  const noDamage = [weapon.mainIndex, weapon.offIndex].filter(index => index !== null).map(index => weapon.slots[index]).find(slot => !hasDamageDie(slot))
  const target = targetChoice.id === 'custom' ? targetChoice.custom : targets.find(t => t.id === targetChoice.id) ?? null
  const extraDamage = extra.trim() === '' ? 0 : /^-?\d{1,3}$/.test(extra.trim()) ? Number(extra) : null
  const pending = attack?.progress?.waiting ?? null
  const ferocityLevel = ferocity.active && /^[1-9]\d{0,2}$/.test(ferocity.level) ? Number(ferocity.level) : null

  const problem = noDamage ? `${slotName(noDamage)} has no attack damage, so it can't be rolled.`
    : ferocity.active && ferocityLevel === null ? 'Enter a Ferocity spell level of 1 or more.'
      : pending ? 'Pick a body part to finish this attack.'
        : !target ? 'Choose a target.'
          : extraDamage === null ? 'Extra damage must be a whole number.' : ''
  const canAttack = problem === '' && !isWaiting

  // Shows the attack, and shares it unless a body part still has to be picked
  const update = (next) => {
    setAttack(next)
    if (next.progress?.waiting) return
    shareMove(character.name, {
      attack: move.name, target: next.target.name, rear: next.rear, isAvoided: next.isAvoided, hands: next.progress?.results ?? [],
    })
  }

  const makeAttack = async () => {
    setAttack(null)
    let isAvoided = false
    if (move.isSurprise) {
      setIsWaiting(true)
      const answer = await ask({ character: character.name, target: target.name, attack: move.name })
      setIsWaiting(false)
      if (!answer) return // cancelled
      isAvoided = answer.hasPassed
    }
    onUsed()
    if (isAvoided) {
      update({ target, rear, isAvoided })
      return
    }
    const stance = knownStances(character).find(({ key }) => key === held.stance)
    const setup = {
      ...weapon, target, rear, extraDamage, ferocityLevel,
      waveRank: stance?.key === 'wave' ? stance.rank : 0,
      stoneRank: stance?.key === 'stone' ? stance.rank : 0,
      hasBackstab: (parseInt(character.martialSkills?.Backstab?.rank) || 0) > 0,
      damageBonus: stats.damageBonus,
      hasCommittedStrikes: stats.committedStrikesRank > 0,
      hasForm: Boolean(stats.activeForm),
    }
    update({ target, rear, isAvoided, setup, ...replayDamage(setup) })
  }
  const pick = (location) => update({ ...attack, ...replayDamage(attack.setup, pickPart(attack.rolled, pending.hand, location)) })

  const results = attack?.progress?.results ?? []

  return (
    <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, padding: '14px 18px', fontFamily: 'Georgia, serif' }}>
      <span style={{ ...label, color: 'var(--gold)', letterSpacing: '.2em', fontSize: '.65rem', marginBottom: 12 }}>{move.name}</span>
      <div style={{ marginBottom: 12, fontSize: '.85rem', color: 'var(--text2)' }}>
        {move.summary}. Made at the end of your movement, with a MoV of 0.
      </div>

      <fieldset disabled={isWaiting} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 12 }}>
          {move.weapons.length === 1 ? (
            <div style={{ flex: '1 1 160px', minWidth: 0 }}>
              <span style={label}>Attacking With</span>
              <div style={{ padding: '6px 0', fontSize: '.95rem', color: 'var(--text)', overflowWrap: 'anywhere' }}>{weaponText(weapon)}</div>
            </div>
          ) : (
            <label style={{ flex: '1 1 160px', minWidth: 0 }}>
              <span style={label}>Attacking With</span>
              <select value={weaponChoice} onChange={e => setWeaponChoice(Number(e.target.value))} style={field}>
                {move.weapons.map((option, index) => <option key={index} value={index}>{weaponText(option)}</option>)}
              </select>
            </label>
          )}
          <label style={{ flex: '1 1 84px' }}>
            <span style={label}>Attack From</span>
            <select value={rear ? 'rear' : 'front'} onChange={e => setRear(e.target.value === 'rear')} style={field}>
              <option value="front">Front</option>
              <option value="rear">Rear</option>
            </select>
          </label>
          <label style={{ flex: '1 1 84px' }}>
            <span style={label}>Extra Damage</span>
            <input type="number" step="1" value={extra} aria-invalid={extraDamage === null} onChange={e => setExtra(e.target.value)}
              style={{ ...field, ...(extraDamage === null ? { border: '1px solid #c94a4a' } : {}) }} />
          </label>
        </div>
        <TargetPicker targets={targets} status={status} choice={targetChoice} target={target} onChange={onTargetChoice} showExtra={false} />
      </fieldset>

      <button type="button" onClick={makeAttack} disabled={!canAttack} style={{
        width: '100%', padding: '10px 20px', borderRadius: 5, fontFamily: 'Georgia, serif', fontSize: '1rem', letterSpacing: '.08em',
        background: canAttack ? 'rgba(201,168,76,.15)' : 'var(--bg2)',
        border: `1px solid ${canAttack ? 'var(--gold)' : 'var(--border)'}`,
        color: canAttack ? 'var(--gold2)' : 'var(--text3)',
        cursor: canAttack ? 'pointer' : 'not-allowed',
      }}>{isWaiting ? 'Waiting for the GM…' : 'Attack'}</button>
      {problem && <div style={{ marginTop: 6, fontSize: '.8rem', color: 'var(--text3)' }}>{problem}</div>}

      {isWaiting && (
        <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'flex-start' }}>
          {canAnswer && (
            <div>
              <div role="status" style={{ marginBottom: 6, fontSize: '.85rem', color: 'var(--gold2)' }}>
                If your GM tells you the result, enter it here. Did {target?.name ?? 'the target'} pass an Awareness Check {AWARENESS_CHECK}?
              </div>
              <CheckButtons onAnswer={hasPassed => give({ hasPassed })} />
            </div>
          )}
          <button type="button" onClick={cancel} style={{ ...smallButton, color: 'var(--text2)' }}>Cancel Attack</button>
        </div>
      )}

      {attack && (
        <div aria-live="polite" style={{ marginTop: 14 }}>
          <div style={{ marginBottom: 8, fontSize: '.85rem', color: 'var(--text2)', overflowWrap: 'anywhere' }}>
            Against {attack.target.name}{attack.rear ? ', from the rear' : ''}
          </div>
          {attack.isAvoided && <div style={{ color: '#ff6b5e', fontWeight: 700, overflowWrap: 'anywhere' }}>{attack.target.name} passed the check and avoids it.</div>}
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {[...results, pending].filter(Boolean).map((hand, i) => (
              <DamageHand key={hand.hand} hand={hand} before={results[i - 1]} targetName={attack.target.name}
                title={attack.setup.offIndex === null || attack.setup.offIndex === attack.setup.mainIndex ? 'Damage' : undefined} />
            ))}
          </div>
          {pending && (
            <div style={{ marginTop: 10, padding: '10px 12px', border: '1px solid var(--gold)', borderRadius: 6 }}>
              <div style={{ marginBottom: 8, color: 'var(--gold2)', fontSize: '.9rem' }}>{pending.label} can hit anywhere. Pick a body part:</div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {Object.entries(LOCATIONS).map(([key, name]) => (
                  <button key={key} type="button" onClick={() => pick(key)} style={smallButton}>{name}</button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
