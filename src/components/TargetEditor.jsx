import { useState } from 'react'
import { LOCATIONS } from '../utils/damageRoll'
import {
  ACTIONS_RANGE, HAND_DICE, HAND_FIELDS, MAX_LEVEL, MAX_NAME_LENGTH, NPC_TYPES, PART_RANGE, RANGED_FIELDS, RANGED_RATE_FIELDS, RATE_FIELDS, RATE_RANGE,
  TARGET_FIELDS, blankAttack, blankHand, blankRanged, npcTarget,
} from '../utils/targets'

const label = {
  fontSize: '.58rem', letterSpacing: '.14em', color: 'var(--text3)',
  textTransform: 'uppercase', marginBottom: 4, display: 'block',
}
const field = {
  width: '100%', background: 'var(--bg2)', border: '1px solid var(--border)', color: 'var(--text)',
  borderRadius: 4, padding: '6px 8px', fontFamily: 'Georgia, serif', fontSize: '.9rem',
}
const invalid = { border: '1px solid #c94a4a' }
const button = {
  padding: '7px 16px', background: 'none', border: '1px solid var(--border)', color: 'var(--text2)',
  borderRadius: 5, cursor: 'pointer', fontFamily: 'Georgia, serif', fontSize: '.85rem',
}

const statGrid = {
  display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))', gap: 10, alignItems: 'end', marginBottom: 14,
}
const subhead = { color: 'var(--gold2)', marginBottom: 6 }
const checkRow = { display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', marginBottom: 10 }

// Boxes hold text while typing, so they can be empty or half-finished
const mapValues = (object, fn) => Object.fromEntries(Object.entries(object).map(([key, value]) => [key, fn(value)]))
const toForm = (target) => ({
  name: target.name,
  stats: Object.fromEntries(Object.keys(TARGET_FIELDS).map(key => [key, String(target[key])])),
  ar: mapValues(target.ar, String),
  breaches: mapValues(target.breaches, String),
  attack: target.attack && attackToForm(target.attack),
})
const attackToForm = ({ main, offhand, ranged, ...shared }) => ({
  ...mapValues(shared, String), main: mapValues(main, String), offhand: offhand && mapValues(offhand, String),
  ranged: ranged && mapValues(ranged, String),
})
const formToAttack = ({ main, offhand, ranged, ...shared }) => ({
  ...mapValues(shared, Number), main: formToHand(main), offhand: offhand && formToHand(offhand),
  ranged: ranged && formToHand(ranged, RANGED_FIELDS, RANGED_RATE_FIELDS),
})
const formToHand = (hand, fields = HAND_FIELDS, rates = {}) => ({
  ...hand, name: hand.name.trim(),
  ...Object.fromEntries(Object.keys(fields).map(key => [key, toNumber(hand[key])])),
  ...Object.fromEntries(Object.keys(rates).map(key => [key, Number(hand[key])])),
})
const toNumber = (text) => (/^-?\d+$/.test(text.trim()) ? Number(text) : NaN)
const isAllowed = (text, { min, max }) => {
  const value = toNumber(text)
  return value >= min && value <= max
}
const isRate = (text) => /^\d(\.\d{1,2})?$/.test(text.trim())
const isHandOk = (hand, fields = HAND_FIELDS) => hand.name.trim() !== ''
  && Object.entries(HAND_DICE).every(([key, { pattern }]) => pattern.test(hand[key]))
  && Object.entries(fields).every(([key, range]) => isAllowed(hand[key], range))
const isAttackOk = (attack) => isAllowed(attack.actions, ACTIONS_RANGE)
  && Object.keys(RATE_FIELDS).every(key => isRate(attack[key]))
  && isHandOk(attack.main) && (!attack.offhand || isHandOk(attack.offhand))
  && (!attack.ranged || (isHandOk(attack.ranged, RANGED_FIELDS) && Object.keys(RANGED_RATE_FIELDS).every(key => isRate(attack.ranged[key]))))

function NumberBox({ value, range, onChange, ariaLabel, placeholder, allowEmpty = false }) {
  const ok = (allowEmpty && value === '') || isAllowed(value, range)
  return (
    <input type="number" step="1" min={range.min} max={range.max} value={value} placeholder={placeholder}
      aria-label={ariaLabel} aria-invalid={!ok} onChange={e => onChange(e.target.value)}
      style={{ ...field, ...(ok ? {} : invalid) }} />
  )
}

// values: what each rate is now, as typed
function RateBoxes({ rates, values, onChange }) {
  return Object.entries(rates).map(([key, rate]) => (
    <label key={key}>
      <span style={label}>{rate.label}</span>
      <input type="number" step="0.05" min={RATE_RANGE.min} max={RATE_RANGE.max} value={values[key]} aria-invalid={!isRate(values[key])}
        onChange={e => onChange({ [key]: e.target.value })} style={{ ...field, ...(isRate(values[key]) ? {} : invalid) }} />
    </label>
  ))
}

function HandFields({ hand, onChange, fields = HAND_FIELDS, rates = {} }) {
  const nameOk = hand.name.trim() !== ''
  return (
    <div style={statGrid}>
      <label>
        <span style={label}>Weapon</span>
        <input value={hand.name} maxLength={MAX_NAME_LENGTH} aria-invalid={!nameOk} onChange={e => onChange({ name: e.target.value })}
          style={{ ...field, ...(nameOk ? {} : invalid) }} />
      </label>
      {Object.entries(HAND_DICE).map(([key, { label: name, pattern }]) => (
        <label key={key}>
          <span style={label}>{name}</span>
          <input value={hand[key]} maxLength={6} aria-invalid={!pattern.test(hand[key])}
            onChange={e => onChange({ [key]: e.target.value.trim().toLowerCase() })}
            style={{ ...field, ...(pattern.test(hand[key]) ? {} : invalid) }} />
        </label>
      ))}
      {Object.entries(fields).map(([key, range]) => (
        <label key={key}>
          <span style={label}>{range.label}</span>
          <NumberBox value={hand[key]} range={range} onChange={text => onChange({ [key]: text })} />
        </label>
      ))}
      <RateBoxes rates={rates} values={hand} onChange={onChange} />
    </div>
  )
}

function AttackFields({ attack, onChange }) {
  const setHand = (key, change) => onChange({ ...attack, [key]: { ...attack[key], ...change } })
  return (
    <>
      <div style={statGrid}>
        <label>
          <span style={label}>Actions</span>
          <NumberBox value={attack.actions} range={ACTIONS_RANGE} onChange={text => onChange({ ...attack, actions: text })} />
        </label>
        <RateBoxes rates={RATE_FIELDS} values={attack} onChange={change => onChange({ ...attack, ...change })} />
      </div>
      <div style={subhead}>Main hand</div>
      <HandFields hand={attack.main} onChange={change => setHand('main', change)} />
      <label style={checkRow}>
        <input type="checkbox" checked={attack.offhand !== null}
          onChange={e => onChange({ ...attack, offhand: e.target.checked ? mapValues(blankHand('Offhand weapon'), String) : null })} />
        Attacks with an offhand weapon
      </label>
      {attack.offhand && <HandFields hand={attack.offhand} onChange={change => setHand('offhand', change)} />}
      <label style={checkRow}>
        <input type="checkbox" checked={attack.ranged !== null}
          onChange={e => onChange({ ...attack, ranged: e.target.checked ? mapValues(blankRanged(), String) : null })} />
        Has a ranged weapon
      </label>
      {attack.ranged && <HandFields hand={attack.ranged} fields={RANGED_FIELDS} rates={RANGED_RATE_FIELDS} onChange={change => setHand('ranged', change)} />}
    </>
  )
}

// Form for one target. onSave gets the finished target; its id never changes.
export default function TargetEditor({ target, onSave, onCancel, saveLabel = 'Save Target' }) {
  const [form, setForm] = useState(() => toForm(target))
  const [type, setType] = useState('beast')
  const [level, setLevel] = useState('1')
  const [allAR, setAllAR] = useState('')
  const [filledName, setFilledName] = useState('')

  const levelOk = isAllowed(level, { min: 1, max: MAX_LEVEL })
  const statsOk = Object.entries(TARGET_FIELDS).every(([key, range]) => isAllowed(form.stats[key], range))
  const partsOk = [...Object.values(form.ar), ...Object.values(form.breaches)].every(text => isAllowed(text, PART_RANGE))
  const nameOk = form.name.trim() !== ''
  const attackOk = !form.attack || isAttackOk(form.attack)
  const canSave = nameOk && statsOk && partsOk && attackOk

  const setStat = (key, text) => setForm({ ...form, stats: { ...form.stats, [key]: text } })
  const setPart = (group, part, text) => setForm({ ...form, [group]: { ...form[group], [part]: text } })

  const fillIn = () => {
    const npc = npcTarget(type, toNumber(level))
    // Keep a name the GM typed, but replace an empty or filled-in one
    const keepName = nameOk && form.name !== filledName
    setForm({ ...toForm(npc), name: keepName ? form.name : npc.name })
    setFilledName(npc.name)
    setAllAR('')
  }

  const setEveryAR = (text) => {
    setAllAR(text)
    if (isAllowed(text, PART_RANGE)) setForm({ ...form, ar: mapValues(form.ar, () => text) })
  }

  const save = () => onSave({
    id: target.id,
    name: form.name.trim(),
    ...mapValues(form.stats, toNumber),
    ar: mapValues(form.ar, toNumber),
    breaches: mapValues(form.breaches, toNumber),
    attack: form.attack && formToAttack(form.attack),
  })

  return (
    <div style={{ background: 'var(--surface2)', border: '1px solid var(--border2)', borderRadius: 6, padding: '12px 14px', fontFamily: 'Georgia, serif', color: 'var(--text2)', fontSize: '.88rem' }}>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 14 }}>
        <label style={{ flex: '1 1 150px' }}>
          <span style={label}>NPC Type</span>
          <select value={type} onChange={e => setType(e.target.value)} style={field}>
            {Object.entries(NPC_TYPES).map(([key, npc]) => <option key={key} value={key}>{npc.label}</option>)}
          </select>
        </label>
        <label style={{ flex: '0 1 80px' }}>
          <span style={label}>Level</span>
          <NumberBox value={level} range={{ min: 1, max: MAX_LEVEL }} onChange={setLevel} />
        </label>
        <button type="button" onClick={fillIn} disabled={!levelOk} title="Replaces every number below"
          style={{ ...button, ...(levelOk ? {} : { cursor: 'not-allowed', opacity: .5 }) }}>Fill In Stats</button>
      </div>

      <label style={{ display: 'block', marginBottom: 12 }}>
        <span style={label}>Name</span>
        <input value={form.name} maxLength={MAX_NAME_LENGTH} placeholder="e.g. Goblin" aria-invalid={!nameOk}
          onChange={e => setForm({ ...form, name: e.target.value })} style={field} />
      </label>

      <div style={subhead}>Defense</div>
      <div style={statGrid}>
        {Object.entries(TARGET_FIELDS).map(([key, range]) => (
          <label key={key}>
            <span style={label}>{range.label}</span>
            <NumberBox value={form.stats[key]} range={range} onChange={text => setStat(key, text)} />
          </label>
        ))}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(80px, 1fr) 1fr 1fr', gap: '6px 10px', alignItems: 'center', maxWidth: 380 }}>
        <span style={{ ...label, marginBottom: 0 }}>Body Part</span>
        <span style={{ ...label, marginBottom: 0 }}>AR</span>
        <span style={{ ...label, marginBottom: 0 }}>Breaches</span>
        <span>All parts</span>
        <NumberBox value={allAR} range={PART_RANGE} allowEmpty placeholder="Set all" ariaLabel="AR for all body parts" onChange={setEveryAR} />
        <span />
        {Object.entries(LOCATIONS).map(([part, name]) => [
          <span key={`${part}-name`}>{name}</span>,
          <NumberBox key={`${part}-ar`} value={form.ar[part]} range={PART_RANGE} ariaLabel={`${name} AR`} onChange={text => setPart('ar', part, text)} />,
          <NumberBox key={`${part}-br`} value={form.breaches[part]} range={PART_RANGE} ariaLabel={`${name} breaches`} onChange={text => setPart('breaches', part, text)} />,
        ])}
      </div>

      <div style={{ borderTop: '1px solid var(--border)', marginTop: 14, paddingTop: 12 }}>
        <label style={checkRow}>
          <input type="checkbox" checked={form.attack !== null}
            onChange={e => setForm({ ...form, attack: e.target.checked ? attackToForm(blankAttack()) : null })} />
          <span style={{ color: 'var(--gold2)' }}>Can attack and fight back</span>
        </label>
        {form.attack && <AttackFields attack={form.attack} onChange={attack => setForm({ ...form, attack })} />}
      </div>

      {!canSave && (
        <div style={{ marginTop: 12, fontSize: '.8rem', color: '#c94a4a' }}>
          {nameOk ? 'Fix the boxes outlined in red. Dice look like d10 and 1d8.' : 'Give this target a name.'}
        </div>
      )}
      <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 12 }}>
        <button type="button" onClick={onCancel} style={button}>Cancel</button>
        <button type="button" onClick={save} disabled={!canSave} style={{
          ...button,
          ...(canSave
            ? { background: 'rgba(201,168,76,.15)', border: '1px solid var(--gold)', color: 'var(--gold2)' }
            : { cursor: 'not-allowed', opacity: .5 }),
        }}>{saveLabel}</button>
      </div>
    </div>
  )
}
