import { useState } from 'react'
import {
  DEFAULT_ACTIONS, MAX_ACTIONS, MIN_ACTIONS, SHIELD_SLOT, effectiveExpertise, loadFerocity, marginOfVictory, rollCombat,
  storeFerocity,
} from '../utils/combatRoll'
import { useCampaignRolls, useCampaignTargets, useNpcRoll } from '../utils/campaignRolls'
import { rollNpcDefense } from '../utils/gmAdjust'
import DamageRoller from './DamageRoller'
import RollFeed from './RollFeed'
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
const checkRow = {
  display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: '.88rem', color: 'var(--text2)',
}

const STANCES = { wave: 'Wave Stance', stone: 'Stone Stance' }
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

// forDefender: colours it for the side being attacked, who wants a negative MoV
export function MovBanner({ mov, winner, forDefender = false }) {
  const good = forDefender ? -mov : mov
  const color = good > 0 ? '#5cb85c' : good < 0 ? '#ff6b5e' : 'var(--gold2)'
  return (
    <div style={{
      display: 'flex', alignItems: 'baseline', justifyContent: 'center', flexWrap: 'wrap', gap: '2px 14px',
      margin: '10px 0', padding: '8px 12px', border: `1px solid ${color}`, borderRadius: 6, color,
    }}>
      <span style={{ fontSize: '1.5rem', fontWeight: 700 }}>MoV {mov > 0 ? `+${mov}` : mov}</span>
      <span style={{ overflowWrap: 'anywhere', minWidth: 0 }}>{mov === 0 ? 'Tie' : winner}</span>
    </div>
  )
}

// ── ROLLER ────────────────────────────────────────────────────────────────────
export default function CombatRoller({ character, stats }) {
  const [mainChoice, setMainChoice] = useState(null)
  const [offChoice, setOffChoice] = useState(null)
  const [actions, setActions] = useState(DEFAULT_ACTIONS)
  const [stanceChoice, setStanceChoice] = useState('none')
  const [ferocity, setFerocity] = useState(() => loadFerocity(character))
  const [result, setResult] = useState(null)
  const [hit, setHit] = useState(NO_HIT) // MoV and crits for the damage roll
  const [isRolling, setIsRolling] = useState(false) // waiting for the target's roll
  const askNpcRoll = useNpcRoll(character.campaignId)
  const [targetChoice, setTargetChoice] = useState({ id: '', custom: null, isExtra: false })
  const { shareRoll } = useCampaignRolls(character.campaignId)
  const { targets, status } = useCampaignTargets(character.campaignId)

  const target = targetChoice.id === 'custom' ? targetChoice.custom : targets.find(t => t.id === targetChoice.id) ?? null
  const isExtra = target !== null && targetChoice.isExtra

  // Four melee slots, then the shield at SHIELD_SLOT
  const slots = [...Array.from({ length: SHIELD_SLOT }, (_, i) => stats.meleeSlots[i] || null), stats.shieldSlot]
  const options = slots
    .map((slot, index) => ({ slot, index }))
    .filter(({ slot }) => slot && !slot.error && /^d[1-9]\d*$/i.test(slot.combatDie))

  // A chosen weapon can be removed from its slot, so fall back if it is gone
  const available = (index) => options.some(o => o.index === index)
  const mainIndex = available(mainChoice) ? mainChoice : (options[0]?.index ?? null)
  const offIndex = available(offChoice) ? offChoice : null

  const stanceRanks = Object.fromEntries(Object.entries(STANCES)
    .map(([key, name]) => [key, parseInt(character.arcaneSkills?.[name]?.rank) || 0]))
  const stance = stanceRanks[stanceChoice] > 0 ? stanceChoice : 'none'
  const waveRank = stance === 'wave' ? stanceRanks.wave : 0
  const stoneRank = stance === 'stone' ? stanceRanks.stone : 0
  const level = parseLevel(ferocity.level)
  const ferocityLevel = ferocity.active ? level : null
  const levelMissing = ferocity.active && level === null
  const canRoll = mainIndex !== null && !levelMissing && !isRolling

  const updateFerocity = (change) => {
    const next = { ...ferocity, ...change }
    setFerocity(next)
    storeFerocity(character, next)
  }

  const handleRoll = async () => {
    const rolled = rollCombat({ slots, mainIndex, offIndex, actions, waveRank, ferocityLevel })
    // The target fights back, unless someone else is already fighting it.
    // The GM's app rolls for it. If the GM isn't there, this one does.
    let defender = null
    if (target?.attack && !isExtra) {
      setResult(null)
      setIsRolling(true)
      try {
        defender = (targets.includes(target) && await askNpcRoll(target.id, rolled))
          || rollNpcDefense({ npc: target, attacker: rolled })
      } finally {
        setIsRolling(false)
      }
    }
    const mov = defender ? marginOfVictory(rolled, defender) : null
    const opposed = {
      ...rolled, attackerId: character._rowId, targetId: target?.id, target: target?.name ?? null, isExtra, defender, mov,
    }
    setResult(opposed)
    // Fill in the damage roll. After a loss there is nothing to carry over.
    if (mov < 0) setHit({ ...NO_HIT, lostBy: -mov })
    else {
      const crits = rolled.hands.map(({ hand, isCrit }) => [hand, isCrit ? '1' : '0'])
      setHit({ ...NO_HIT, ...Object.fromEntries(crits), mov: String(mov ?? 0) })
    }
    shareRoll(character.name, opposed)
  }

  // Crits and MoV belong to the weapons and target that were rolled
  const chooseMain = (index) => { setMainChoice(index); setHit(NO_HIT) }
  const chooseOff = (index) => { setOffChoice(index); setHit(NO_HIT) }

  const chooseTarget = (choice) => { setTargetChoice(choice); setHit(NO_HIT) }

  const damageNote = hit.lostBy > 0 ? `You lost by ${hit.lostBy}. Only roll damage for an opportunity or reckless attack.`
    : isExtra ? 'Extra attacker: type in your MoV.'
      : target && !target.attack ? `${target.name} has no attack stats, so it won't roll. Type in your MoV.` : ''

  const optionText = ({ slot, index }) => {
    const name = slot.slotLabel || slot.name
    return index === SHIELD_SLOT ? name : `${index + 1}. ${name}`
  }
  const offhandNote = offIndex === null ? ''
    : offIndex === mainIndex ? ' (two-handed)'
      : offIndex === SHIELD_SLOT ? ' (defends only)' : ''

  return (
    <div style={{ ...surface, ...(ferocity.active ? { border: `1px solid ${FEROCITY_COLOR}` } : {}) }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
        <span style={{ ...label, marginBottom: 0, color: 'var(--gold)', letterSpacing: '.2em', fontSize: '.65rem' }}>Melee Combat Roll</span>
        {ferocity.active && (
          <span role="status" style={{ background: FEROCITY_COLOR, color: '#160b04', fontWeight: 700, fontSize: '.75rem', letterSpacing: '.1em', borderRadius: 4, padding: '4px 10px' }}>
            FEROCITY ACTIVE{levelMissing ? '' : ` · EXPERTISE ${effectiveExpertise({ base: 0, ferocityLevel })}`}
          </span>
        )}
      </div>

      <fieldset disabled={isRolling} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
        <label style={{ flex: '1 1 160px' }}>
          <span style={label}>Main Hand</span>
          <select value={mainIndex ?? ''} onChange={e => chooseMain(Number(e.target.value))} disabled={options.length === 0} style={field}>
            {options.length === 0 && <option value="">No weapons</option>}
            {options.map(o => <option key={o.index} value={o.index}>{optionText(o)}</option>)}
          </select>
        </label>
        <label style={{ flex: '1 1 160px' }}>
          <span style={label}>Offhand{offhandNote}</span>
          <select value={offIndex ?? ''} onChange={e => chooseOff(e.target.value === '' ? null : Number(e.target.value))} style={field}>
            <option value="">None</option>
            {options.map(o => <option key={o.index} value={o.index}>{optionText(o)}</option>)}
          </select>
        </label>
        <label style={{ flex: '0 1 90px' }}>
          <span style={label}>Actions</span>
          <select value={actions} onChange={e => setActions(Number(e.target.value))} style={field}>
            {Array.from({ length: MAX_ACTIONS - MIN_ACTIONS + 1 }, (_, i) => MIN_ACTIONS + i)
              .map(n => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 18, flexWrap: 'wrap', minHeight: 34, marginBottom: 12 }}>
        {Object.values(stanceRanks).some(rank => rank > 0) && (
          <label style={{ ...checkRow, cursor: 'default', flexWrap: 'wrap' }}>
            Stance
            <select value={stance} onChange={e => setStanceChoice(e.target.value)} style={{ ...field, width: 'auto', padding: '5px 8px' }}>
              <option value="none">None</option>
              {Object.entries(STANCES).filter(([key]) => stanceRanks[key] > 0)
                .map(([key, name]) => <option key={key} value={key}>{name}</option>)}
            </select>
            <span style={{ fontSize: '.78rem', color: 'var(--text3)' }}>
              {waveRank > 0 && (ferocity.active ? `+${waveRank} precision (Ferocity cancels its expertise)` : `+${waveRank} expertise and precision`)}
              {stoneRank > 0 && `+${stoneRank} damage`}
            </span>
          </label>
        )}
        <label style={checkRow}>
          <input type="checkbox" checked={ferocity.active} onChange={e => updateFerocity({ active: e.target.checked })} />
          Ferocity
        </label>
        <label style={{ ...checkRow, cursor: 'default' }}>
          Spell level
          <input type="number" min="1" step="1" value={ferocity.level} aria-invalid={levelMissing}
            onChange={e => updateFerocity({ level: e.target.value })}
            style={{ ...field, width: 70, padding: '5px 8px', ...(levelMissing ? { border: '1px solid #c94a4a' } : {}) }} />
        </label>
      </div>

      <TargetPicker targets={targets} status={status} choice={targetChoice} target={target} onChange={chooseTarget} />
      </fieldset>

      <button onClick={handleRoll} disabled={!canRoll} style={{
        width: '100%', padding: '10px 20px', borderRadius: 5, fontFamily: 'Georgia, serif', fontSize: '1rem', letterSpacing: '.08em',
        background: canRoll ? 'rgba(201,168,76,.15)' : 'var(--bg2)',
        border: `1px solid ${canRoll ? 'var(--gold)' : 'var(--border)'}`,
        color: canRoll ? 'var(--gold2)' : 'var(--text3)',
        cursor: canRoll ? 'pointer' : 'not-allowed',
      }}>{isRolling ? 'Rolling…' : 'Roll Combat'}</button>
      {levelMissing && (
        <div style={{ marginTop: 6, fontSize: '.8rem', color: '#c94a4a' }}>Enter a Ferocity spell level of 1 or more.</div>
      )}

      {result && (
        <div aria-live="polite" style={{ marginTop: 14 }}>
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginBottom: 8, fontSize: '.85rem', color: 'var(--text2)' }}>
            <span>Actions spent: {result.actions}</span>
            {result.waveBonus > 0 && <span>Wave Stance: +{result.waveBonus} expertise</span>}
            {result.ferocityLevel !== null && <span style={{ color: FEROCITY_COLOR }}>Ferocity (level {result.ferocityLevel})</span>}
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {result.hands.map(hand => <HandResult key={hand.hand} hand={hand} />)}
          </div>
          {result.defender && (
            <>
              <MovBanner mov={result.mov} winner={result.mov > 0 ? 'You win' : `${result.target} wins`} />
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

      <DamageRoller character={character} stats={stats} target={target} note={damageNote} slots={slots} mainIndex={mainIndex} offIndex={offIndex}
        waveRank={waveRank} stoneRank={stoneRank} ferocityLevel={ferocityLevel} levelMissing={levelMissing}
        hit={hit} onHitChange={change => setHit({ ...hit, ...change })} />

      <div style={{ marginTop: 14 }}>
        <RollFeed campaignId={character.campaignId} />
      </div>
    </div>
  )
}
