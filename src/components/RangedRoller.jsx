import { useEffect, useState } from 'react'
import { DEFAULT_ACTIONS } from '../utils/combatRoll'
import { LOCATIONS, parseDamage } from '../utils/damageRoll'
import { useAskPenalty, useCampaignRolls, useCampaignTargets } from '../utils/campaignRolls'
import { pickPart, replayDamage } from '../utils/gmAdjust'
import { AIMED_ACTIONS, NUMBER_TO_HIT, SHOT_ACTIONS, rollShot, shotDamage, targetingSkills, windPenaltyFor } from '../utils/rangedRoll'
import { DamageHand } from './DamageRoller'
import { PenaltyForm } from './PenaltyPrompt'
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

const hasDamageDie = (slot) => {
  try { return Boolean(parseDamage(slot.damageDie)) } catch { return false }
}

// The hit roll: dice, what was taken off, and the Hit Surplus
export function ShotResult({ shot }) {
  const color = shot.isHit ? '#5cb85c' : '#ff6b5e'
  return (
    <div style={{ background: 'var(--bg2)', border: `1px solid ${shot.isHit && shot.isCrit ? 'var(--gold2)' : 'var(--border)'}`, borderRadius: 6, padding: '10px 12px', marginBottom: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10 }}>
        <span style={{ color: 'var(--gold2)', fontWeight: 600, overflowWrap: 'anywhere', minWidth: 0 }}>{shot.label}{shot.aimed ? ' (Aimed Shot)' : ''}</span>
        <span style={{ flexShrink: 0, color, fontWeight: 700, fontSize: '1.1rem' }}>{shot.isHit ? `Hit Surplus ${shot.surplus}` : 'Miss'}</span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 5, margin: '8px 0 4px', fontSize: '.85rem', color: 'var(--text2)' }}>
        <span style={{ color: 'var(--text3)' }}>{shot.combatDie}:</span>
        {shot.dice.map((die, i) => (
          <span key={i} title={die.kept ? 'Kept' : 'Dropped'} style={{
            minWidth: 26, textAlign: 'center', padding: '2px 5px', borderRadius: 4,
            border: `1px solid ${die.kept ? 'var(--gold)' : 'var(--border)'}`,
            color: die.kept ? 'var(--gold2)' : 'var(--text3)',
            textDecoration: die.kept ? 'none' : 'line-through', opacity: die.kept ? 1 : .55,
          }}>{die.value}</span>
        ))}
        <span>{shotText(shot)}</span>
      </div>
      {!shot.isHit && <div style={{ fontSize: '.8rem', color: 'var(--text3)' }}>Hit Surplus {shot.surplus}. It needs 0 or more to hit.</div>}
      {shot.isHit && shot.isCrit && <div style={{ color: 'var(--gold2)', fontWeight: 700, letterSpacing: '.12em' }}>CRITICAL HIT</div>}
    </div>
  )
}

// "+ 7 to hit - 3 penalty - 1 Wind - 15"
function shotText({ expertise, penalty, windPenalty }) {
  return [
    `${expertise < 0 ? '-' : '+'} ${Math.abs(expertise)} to hit`,
    penalty !== 0 && `${penalty < 0 ? '+' : '-'} ${Math.abs(penalty)} ${penalty < 0 ? 'bonus' : 'penalty'}`,
    windPenalty > 0 && `- ${windPenalty} Wind`,
    `- ${NUMBER_TO_HIT}`,
  ].filter(Boolean).join(' ')
}

// Shoots a ranged weapon. The GM gives the penalty first, then everything is rolled at once.
// held: what heldWeapons() returns, with at least one ranged weapon
export default function RangedRoller({ character, held, targetChoice, onTargetChoice }) {
  const { campaignId } = character
  const { shareShot } = useCampaignRolls(campaignId)
  const { targets, status } = useCampaignTargets(campaignId)
  const { canType, askPenalty, givePenalty, cancelPenalty } = useAskPenalty(campaignId)
  const [weaponChoice, setWeaponChoice] = useState(0)
  const [isAimed, setIsAimed] = useState(false)
  const [actions, setActions] = useState(DEFAULT_ACTIONS)
  const [rear, setRear] = useState(false)
  const [extra, setExtra] = useState('0')
  const [isWaiting, setIsWaiting] = useState(false) // for the penalty
  const [attack, setAttack] = useState(null) // the last shot: { shot, target, rear, setup, rolled, progress }

  // Leaving the page takes the pop-up off the GM's screen
  useEffect(() => cancelPenalty, [cancelPenalty])

  const slot = held.ranged[weaponChoice] ?? held.ranged[0]
  const target = targetChoice.id === 'custom' ? targetChoice.custom : targets.find(t => t.id === targetChoice.id) ?? null
  const canAim = (parseInt(character.martialSkills?.['Aimed Shot']?.rank) || 0) > 0
  const aimed = canAim && isAimed
  const range = aimed ? AIMED_ACTIONS : SHOT_ACTIONS
  const extraDamage = extra.trim() === '' ? 0 : /^-?\d{1,3}$/.test(extra.trim()) ? Number(extra) : null
  const pending = attack?.progress?.waiting ?? null

  const problem = !hasDamageDie(slot) ? `${slot.slotLabel || slot.name} has no damage die, so it can't be rolled.`
    : pending ? 'Pick a body part to finish this shot.'
      : !target ? 'Choose a target.'
        : extraDamage === null ? 'Extra damage must be a whole number.' : ''
  const canShoot = problem === '' && !isWaiting

  const chooseAimed = (isOn) => {
    setIsAimed(isOn)
    setActions(isOn ? AIMED_ACTIONS.min : DEFAULT_ACTIONS)
  }

  // Shows the shot, and shares it unless a body part still has to be picked
  const update = (next) => {
    setAttack(next)
    if (next.progress?.waiting) return
    shareShot(character.name, { ...next.shot, target: next.target.name, rear: next.rear, hands: next.progress?.results ?? [] })
  }

  const shoot = async () => {
    const windPenalty = windPenaltyFor(target)
    setAttack(null)
    setIsWaiting(true)
    const penalty = await askPenalty({
      character: character.name, weapon: slot.slotLabel || slot.name, target: target.name, windPenalty, skills: targetingSkills(character),
    })
    setIsWaiting(false)
    if (penalty === null) return // cancelled
    const shot = rollShot({ slot, actions, aimed, penalty, windPenalty })
    const setup = shot.isHit ? shotDamage({ slot, shot, target, rear, extraDamage }) : null
    update({ shot, target, rear, setup, ...(setup ? replayDamage(setup) : {}) })
  }
  const pick = (location) => {
    update({ ...attack, ...replayDamage(attack.setup, pickPart(attack.rolled, pending.hand, location)) })
  }

  return (
    <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, padding: '14px 18px', fontFamily: 'Georgia, serif' }}>
      <span style={{ ...label, color: 'var(--gold)', letterSpacing: '.2em', fontSize: '.65rem', marginBottom: 12 }}>Ranged Attack</span>

      <fieldset disabled={isWaiting} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 12 }}>
          {held.ranged.length === 1 ? (
          <div style={{ flex: '1 1 160px', minWidth: 0 }}>
            <span style={label}>Weapon</span>
            <div style={{ padding: '6px 0', fontSize: '.95rem', color: 'var(--text)', overflowWrap: 'anywhere' }}>{slot.slotLabel || slot.name}</div>
          </div>
          ) : (
          <label style={{ flex: '1 1 160px', minWidth: 0 }}>
            <span style={label}>Weapon</span>
            <select value={held.ranged.indexOf(slot)} onChange={e => setWeaponChoice(Number(e.target.value))} style={field}>
              {held.ranged.map((option, index) => <option key={index} value={index}>{option.slotLabel || option.name}</option>)}
            </select>
          </label>
          )}
          <label style={{ flex: '0 1 90px' }}>
            <span style={label}>Actions</span>
            <select value={Math.min(range.max, Math.max(range.min, actions))} onChange={e => setActions(Number(e.target.value))} style={field}>
              {Array.from({ length: range.max - range.min + 1 }, (_, i) => range.min + i).map(n => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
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
          {canAim && (
            <label title="Keeps the best three dice. Uses 4 to 8 actions, with at least two saved from last turn."
              style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 34, cursor: 'pointer', fontSize: '.88rem', color: 'var(--text2)' }}>
              <input type="checkbox" checked={aimed} onChange={e => chooseAimed(e.target.checked)} />
              Aimed Shot
            </label>
          )}
        </div>
        <TargetPicker targets={targets} status={status} choice={targetChoice} target={target} onChange={onTargetChoice} showExtra={false} />
      </fieldset>

      <button type="button" onClick={shoot} disabled={!canShoot} style={{
        width: '100%', padding: '10px 20px', borderRadius: 5, fontFamily: 'Georgia, serif', fontSize: '1rem', letterSpacing: '.08em',
        background: canShoot ? 'rgba(201,168,76,.15)' : 'var(--bg2)',
        border: `1px solid ${canShoot ? 'var(--gold)' : 'var(--border)'}`,
        color: canShoot ? 'var(--gold2)' : 'var(--text3)',
        cursor: canShoot ? 'pointer' : 'not-allowed',
      }}>{isWaiting ? 'Waiting for the GM\'s penalty…' : 'Shoot'}</button>
      {problem && <div style={{ marginTop: 6, fontSize: '.8rem', color: 'var(--text3)' }}>{problem}</div>}

      {isWaiting && (
        <div style={{ marginTop: 10, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          {canType && (
            <div>
              <div role="status" style={{ marginBottom: 6, fontSize: '.85rem', color: 'var(--gold2)' }}>If your GM tells you the penalty, type it here. 0 for none.</div>
              <PenaltyForm label="Penalty from your GM" submitLabel="Use Penalty" onSubmit={givePenalty} />
            </div>
          )}
          <button type="button" onClick={cancelPenalty} style={{ ...smallButton, color: 'var(--text2)' }}>Cancel Shot</button>
        </div>
      )}

      {attack && (
        <div aria-live="polite" style={{ marginTop: 14 }}>
          <div style={{ marginBottom: 8, fontSize: '.85rem', color: 'var(--text2)', overflowWrap: 'anywhere' }}>
            Against {attack.target.name}{attack.rear ? ', from the rear' : ''} · Actions spent: {attack.shot.dice.length}
          </div>
          <ShotResult shot={attack.shot} />
          {[...(attack.progress?.results ?? []), pending].filter(Boolean).map(hand => (
            <DamageHand key={hand.hand} hand={hand} targetName={attack.target.name} marginName="Hit Surplus" title="Damage" />
          ))}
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
