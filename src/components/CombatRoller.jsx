import { useState } from 'react'
import {
  DEFAULT_ACTIONS, DESPERATE_EVASION, MAX_ACTIONS, MIN_ACTIONS, SHIELD_SLOT, effectiveExpertise, fightOutcome, noRoll, rollCombat,
} from '../utils/combatRoll'
import { useCampaignRolls, useCampaignTargets, useNpcRoll } from '../utils/campaignRolls'
import { rollNpcDefense } from '../utils/gmAdjust'
import { defenseText } from '../utils/characterTarget'
import { knownStances } from '../utils/equipment'
import { pushText } from '../utils/specialAttacks'
import DamageRoller from './DamageRoller'
import TargetPicker from './TargetPicker'

// ── STYLES ────────────────────────────────────────────────────────────────────
const FEROCITY_COLOR = '#e0703a'
const surface = {
  background: 'var(--surface)', border: '1px solid var(--border)',
  borderRadius: 8, padding: '14px 18px', fontFamily: 'Georgia, serif',
}
const label = {
  fontSize: '.58rem', letterSpacing: '.18em', color: 'var(--text3)',
  textTransform: 'uppercase', marginBottom: 4, display: 'block',
}
const field = {
  width: '100%', background: 'var(--bg2)', border: '1px solid var(--border)', color: 'var(--text)',
  borderRadius: 4, padding: '7px 8px', fontFamily: 'Georgia, serif', fontSize: '.9rem',
}

// MoV is often 0 (opportunity attacks and reckless attacks), so it starts there
const NO_HIT = { mov: '0', main: '0', offhand: '0', lostBy: 0 }

// "4" -> 4, anything that is not a whole number of 1 or more -> null
function parseLevel(text) {
  return /^[1-9]\d{0,2}$/.test(text) ? Number(text) : null
}

// ── RESULT ────────────────────────────────────────────────────────────────────
export function HandResult({ hand }) {
  return (
    <div style={{
      flex: '1 1 220px', background: 'var(--bg2)', borderRadius: 6, padding: '10px 12px',
      border: `1px solid ${hand.isCrit ? 'var(--gold2)' : 'var(--border)'}`,
    }}>
      <span style={label}>{hand.hand === 'main' ? 'Main Hand' : 'Offhand'}</span>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10 }}>
        <span style={{ color: 'var(--gold2)', fontWeight: 600, overflowWrap: 'anywhere' }}>{hand.label}</span>
        <span style={{ fontSize: '1.7rem', color: 'var(--gold2)', fontWeight: 600, lineHeight: 1 }}>{hand.total}</span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 5, margin: '8px 0', fontSize: '.85rem', color: 'var(--text2)' }}>
        <span style={{ color: 'var(--text3)' }}>{hand.combatDie}:</span>
        {hand.dice.length === 0 && <span>no dice</span>}
        {hand.dice.map((die, i) => (
          <span key={i} title={die.kept ? 'Kept' : 'Dropped'} style={{
            minWidth: 26, textAlign: 'center', padding: '2px 5px', borderRadius: 4,
            border: `1px solid ${die.kept ? 'var(--gold)' : 'var(--border)'}`,
            color: die.kept ? 'var(--gold2)' : 'var(--text3)',
            textDecoration: die.kept ? 'none' : 'line-through',
            opacity: die.kept ? 1 : .55,
          }}>{die.value}</span>
        ))}
        <span>+ {hand.expertise} expertise</span>
        {hand.bonus > 0 && <span>+ {hand.bonus} Fend Off</span>}
      </div>
      <div style={{ fontSize: '.8rem', color: 'var(--text3)' }}>
        Crit on: {hand.critOn === null ? '—' : `${hand.critOn}+`}
      </div>
      {hand.isCrit && (
        <div style={{ marginTop: 6, color: 'var(--gold2)', fontWeight: 700, letterSpacing: '.12em' }}>CRITICAL HIT</div>
      )}
    </div>
  )
}

// fight: { mov, winner, isHalved } from fightOutcome(). text: who won, in words
// forDefender: colours it for the side being attacked
export function MovBanner({ fight: { mov, winner, isHalved }, text, forDefender = false }) {
  const color = winner === null ? 'var(--gold2)' : winner === (forDefender ? 'defender' : 'attacker') ? '#5cb85c' : '#ff6b5e'
  return (
    <div style={{
      display: 'flex', alignItems: 'baseline', justifyContent: 'center', flexWrap: 'wrap', gap: '2px 14px',
      margin: '10px 0', padding: '8px 12px', border: `1px solid ${color}`, borderRadius: 6, color,
    }}>
      <span style={{ fontSize: '1.5rem', fontWeight: 700 }}>MoV {mov > 0 ? `+${mov}` : mov}</span>
      <span style={{ overflowWrap: 'anywhere', minWidth: 0 }}>{winner === null ? 'Tie' : text}{isHalved && ' (halved by Fend Off)'}</span>
    </div>
  )
}

// ── ROLLER ────────────────────────────────────────────────────────────────────
// held: the weapons and stance from heldWeapons(). ferocity: { active, level }. Both are set in the Equip area.
// special: the special attack being made, from specialAttacks(), or null. Ones that only defend have no damage roll.
// spent: { name, cost, endsDamage } of a movement attack just made, or null. Its actions come off the first roll,
//   and endsDamage means that combat has no damage roll.
// onRolled: runs after each roll
export default function CombatRoller({ character, stats, held, ferocity, special = null, spent = null, onRolled, targetChoice, onTargetChoice }) {
  const usualActions = DEFAULT_ACTIONS - (special?.cost ?? 0)
  const [actions, setActions] = useState(Math.max(MIN_ACTIONS, usualActions - (spent?.cost ?? 0)))
  const [result, setResult] = useState(null)
  const [hit, setHit] = useState(NO_HIT) // MoV and crits for the damage roll
  const [noDamageAfter, setNoDamageAfter] = useState(null) // the name of an attack that rules out damage in the last combat rolled
  const [isRolling, setIsRolling] = useState(false) // waiting for the target's roll
  const askNpcRoll = useNpcRoll(character.campaignId)
  const { shareRoll } = useCampaignRolls(character.campaignId)
  const { targets, status } = useCampaignTargets(character.campaignId)

  const target = targetChoice.id === 'custom' ? targetChoice.custom : targets.find(t => t.id === targetChoice.id) ?? null
  const tactic = special?.isDefense ? special.name : null
  const evades = tactic === DESPERATE_EVASION // nobody rolls
  const isExtra = target !== null && targetChoice.isExtra && !tactic

  const { slots, mainIndex, offIndex } = held
  const stance = knownStances(character).find(({ key }) => key === held.stance)
  const waveRank = stance?.key === 'wave' ? stance.rank : 0
  const stoneRank = stance?.key === 'stone' ? stance.rank : 0
  const level = parseLevel(ferocity.level)
  const ferocityLevel = ferocity.active ? level : null
  const levelMissing = ferocity.active && level === null
  const problem = evades ? (target ? '' : 'Choose who you are fighting.') : levelMissing ? 'Enter a Ferocity spell level of 1 or more.' : ''
  const canRoll = problem === '' && !isRolling

  const handleRoll = async () => {
    const rolled = rollCombat({ slots, mainIndex, offIndex, actions, waveRank, ferocityLevel, tactic })
    // The target fights back, unless someone else is already fighting it.
    // The GM's app rolls for it. If the GM isn't there, this one does.
    let defender = evades ? noRoll() : null
    if (!evades && target?.attack && !isExtra) {
      setResult(null)
      setIsRolling(true)
      try {
        defender = (targets.includes(target) && await askNpcRoll(target.id, rolled))
          || rollNpcDefense({ npc: target, attacker: rolled })
      } finally {
        setIsRolling(false)
      }
    }
    const fight = defender ? fightOutcome(rolled, defender) : { mov: null, winner: null, isHalved: false }
    const { mov } = fight
    const opposed = {
      ...rolled, attackerId: character._rowId, targetId: target?.id, target: target?.name ?? null, isExtra, defender, ...fight,
      special: special && !tactic && { name: special.name, cost: special.cost },
    }
    setResult(opposed)
    // Fill in the damage roll. After a loss there is nothing to carry over.
    if (mov < 0) setHit({ ...NO_HIT, lostBy: -mov })
    else {
      const crits = rolled.hands.map(({ hand, isCrit }) => [hand, isCrit ? '1' : '0'])
      setHit({ ...NO_HIT, ...Object.fromEntries(crits), mov: String(mov ?? 0) })
    }
    shareRoll(character.name, opposed)
    if (spent) setActions(usualActions)
    setNoDamageAfter(spent?.endsDamage ? spent.name : null)
    onRolled()
  }

  // Crits and MoV belong to the target that was rolled against
  const chooseTarget = (choice) => { onTargetChoice(choice); setHit(NO_HIT) }

  const noDamageName = spent?.endsDamage ? spent.name : noDamageAfter
  const damageNote = noDamageName ? `You used ${noDamageName}, so you don't roll damage in this combat.`
    : hit.lostBy > 0 ? `You lost by ${hit.lostBy}${special ? `, so ${special.name} has no effect` : ''}. Only roll damage for an opportunity or reckless attack.`
    : isExtra ? 'Extra attacker: type in your MoV.'
      : target && !target.attack ? `${target.name} has no attack stats, so it won't roll. Type in your MoV.` : ''

  const onlyHand = offIndex === null || offIndex === mainIndex || offIndex === SHIELD_SLOT || tactic || (special?.main && special?.offhand) ? ''
    : special?.main ? ' (main hand only)' : ' (offhand only)'
  const stanceText = !stance ? ''
    : waveRank > 0 ? (ferocity.active ? `: +${waveRank} precision (Ferocity cancels its expertise)` : `: +${waveRank} expertise and precision`)
      : stoneRank > 0 ? `: +${stoneRank} damage` : ''

  return (
    <div style={{ ...surface, ...(ferocity.active ? { border: `1px solid ${FEROCITY_COLOR}` } : {}) }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
        <span style={{ ...label, marginBottom: 0, color: 'var(--gold)', letterSpacing: '.2em', fontSize: '.65rem' }}>{special?.name ?? 'Melee Combat Roll'}</span>
        {ferocity.active && (
          <span role="status" style={{ background: FEROCITY_COLOR, color: '#160b04', fontWeight: 700, fontSize: '.75rem', letterSpacing: '.1em', borderRadius: 4, padding: '4px 10px' }}>
            FEROCITY ACTIVE{levelMissing ? '' : ` · EXPERTISE ${effectiveExpertise({ base: 0, ferocityLevel })}`}
          </span>
        )}
      </div>

      {special && (
        <div style={{ marginBottom: 12, fontSize: '.85rem', color: 'var(--text2)' }}>
          {special.summary}{onlyHand}{special.cost > 0 && `. It costs ${special.cost} action, already taken off the Actions below.`}
        </div>
      )}

      {spent && !evades && (
        <div style={{ marginBottom: 12, fontSize: '.85rem', color: 'var(--text2)' }}>
          {spent.name} used {spent.cost} action, already taken off the Actions below.
        </div>
      )}

      <fieldset disabled={isRolling} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
        <div style={{ flex: '1 1 200px', minWidth: 0 }}>
          <span style={label}>Fighting With</span>
          <div style={{ padding: '6px 0', fontSize: '.95rem', color: 'var(--text)', overflowWrap: 'anywhere' }}>
            {defenseText({ slots, mainIndex, offIndex })}
            {stance && <span style={{ color: 'var(--text2)', fontSize: '.85rem' }}> · {stance.name}{stanceText}</span>}
          </div>
        </div>
        {!evades && <label style={{ flex: '0 1 90px' }}>
          <span style={label}>Actions</span>
          <select value={actions} onChange={e => setActions(Number(e.target.value))} style={field}>
            {Array.from({ length: MAX_ACTIONS - MIN_ACTIONS + 1 }, (_, i) => MIN_ACTIONS + i)
              .map(n => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>}
      </div>

      <TargetPicker targets={targets} status={status} choice={targetChoice} target={target} onChange={chooseTarget} showExtra={!tactic} />
      </fieldset>

      <button onClick={handleRoll} disabled={!canRoll} style={{
        width: '100%', padding: '10px 20px', borderRadius: 5, fontFamily: 'Georgia, serif', fontSize: '1rem', letterSpacing: '.08em',
        background: canRoll ? 'rgba(201,168,76,.15)' : 'var(--bg2)',
        border: `1px solid ${canRoll ? 'var(--gold)' : 'var(--border)'}`,
        color: canRoll ? 'var(--gold2)' : 'var(--text3)',
        cursor: canRoll ? 'pointer' : 'not-allowed',
      }}>{isRolling ? 'Rolling…' : evades ? 'Use Desperate Evasion' : 'Roll Combat'}</button>
      {problem && <div style={{ marginTop: 6, fontSize: '.8rem', color: evades ? 'var(--text3)' : '#c94a4a' }}>{problem}</div>}

      {result && evades && (
        <div aria-live="polite" style={{ marginTop: 14 }}>
          <div style={{ fontSize: '.85rem', color: 'var(--text2)' }}>You use Desperate Evasion, so nobody rolls.</div>
          <MovBanner fight={result} text={`${result.target} wins`} />
        </div>
      )}
      {result && !evades && (
        <div aria-live="polite" style={{ marginTop: 14 }}>
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginBottom: 8, fontSize: '.85rem', color: 'var(--text2)' }}>
            <span>Actions spent: {result.actions}{result.special?.cost > 0 && `, plus ${result.special.cost} for ${result.special.name}`}</span>
            {result.waveBonus > 0 && <span>Wave Stance: +{result.waveBonus} expertise</span>}
            {result.ferocityLevel !== null && <span style={{ color: FEROCITY_COLOR }}>Ferocity (level {result.ferocityLevel})</span>}
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {result.hands.map(hand => <HandResult key={hand.hand} hand={hand} />)}
          </div>
          {result.defender && (
            <>
              <MovBanner fight={result} text={result.winner === 'attacker' ? 'You win' : `${result.target} wins`} />
              {pushText(result.special?.name, result.mov) && (
                <div style={{ marginBottom: 8, color: 'var(--gold2)', overflowWrap: 'anywhere' }}>{result.target} is {pushText(result.special.name, result.mov)}.</div>
              )}
              <div style={{ marginBottom: 8, fontSize: '.85rem', color: 'var(--text2)', overflowWrap: 'anywhere' }}>
                {result.target} · Actions spent: {result.defender.actions}
              </div>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                {result.defender.hands.map(hand => <HandResult key={hand.hand} hand={hand} />)}
              </div>
            </>
          )}
        </div>
      )}

      {tactic ? <div style={{ marginTop: 12, fontSize: '.85rem', color: 'var(--text3)' }}>{tactic} has no damage roll.</div> : (
      <DamageRoller character={character} stats={stats} target={target} note={damageNote} slots={slots} mainIndex={mainIndex} offIndex={offIndex}
        waveRank={waveRank} stoneRank={stoneRank} ferocityLevel={ferocityLevel} levelMissing={levelMissing}
        special={hit.lostBy > 0 ? null : special} hit={hit} onHitChange={change => setHit({ ...hit, ...change })} />
      )}
    </div>
  )
}
