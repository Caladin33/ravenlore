import { useState } from 'react'
import { EMPTY_HAND, STANCES, activeStance, chooseHand, equippedData, fitHands, handOptions, heldText, knownStances, readEquipped } from '../utils/equipment'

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
  display: 'flex', alignItems: 'center', gap: 8, minHeight: 34, fontSize: '.88rem', color: 'var(--text2)',
}

function HandPicker({ name, value, options, onChange }) {
  return (
    <label style={{ flex: '1 1 160px', minWidth: 0 }}>
      <span style={label}>{name}</span>
      <select value={value} onChange={e => onChange(e.target.value)} style={field}>
        <option value={EMPTY_HAND}>Empty</option>
        {options.map(o => <option key={o.key} value={o.key}>{o.label}{o.twoHanded ? ' (two-handed)' : ''}</option>)}
      </select>
    </label>
  )
}

// Sets what a character holds and their stance, before any rolls.
// Ferocity is kept on this device, so it takes effect at once and isn't saved with the rest.
// onUpdateCharacter: may resolve to false if the character wasn't saved
export default function EquipPanel({ character, stats, ferocity, onFerocityChange, onUpdateCharacter }) {
  const [draft, setDraft] = useState(null) // choices that aren't equipped yet: { main, off, stance }
  const [step, setStep] = useState('idle') // 'idle' | 'saving' | 'failed'

  const options = handOptions(character, stats)
  const saved = readEquipped(character, options)
  const stances = knownStances(character)
  // A chosen weapon can leave its slot before it's equipped
  const choice = draft ? { ...fitHands(options, draft), stance: draft.stance } : saved
  const isChanged = ['main', 'off', 'stance'].some(key => choice[key] !== saved[key])
  const canEquip = step !== 'saving' && (isChanged || !saved.isSet || step === 'failed')
  const levelMissing = ferocity.active && !/^[1-9]\d{0,2}$/.test(ferocity.level)

  const pickHand = (hand, key) => setDraft({ ...chooseHand(options, choice, hand, key), stance: choice.stance })

  const equip = async () => {
    setStep('saving')
    let isSaved = false
    try { isSaved = await onUpdateCharacter({ ...character, equipped: equippedData(options, choice) }) !== false }
    catch (error) { console.error('Error saving equipment:', error) }
    setDraft(null)
    setStep(isSaved ? 'idle' : 'failed')
  }

  const stance = activeStance(character)
  const status = step === 'saving' ? 'Saving…'
    : step === 'failed' ? 'This wasn\'t saved. Check your connection and press Equip again.'
      : isChanged ? 'Not equipped yet.'
        : saved.isSet ? '' : 'Nothing equipped yet. Choose, then press Equip.'

  return (
    <div style={{ ...surface, ...(ferocity.active ? { border: `1px solid ${FEROCITY_COLOR}` } : {}) }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: '4px 14px', marginBottom: 12 }}>
        <span style={{ ...label, marginBottom: 0, color: 'var(--gold)', letterSpacing: '.2em', fontSize: '.65rem' }}>Equipped</span>
        {saved.isSet && (
          <span style={{ color: 'var(--gold2)', fontSize: '.95rem', overflowWrap: 'anywhere', minWidth: 0 }}>
            {heldText(character) === 'nothing' ? 'Empty hands' : heldText(character)}{stance === 'none' ? '' : ` · ${STANCES[stance]}`}
          </span>
        )}
      </div>

      <fieldset disabled={step === 'saving'} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <HandPicker name="Main Hand" value={choice.main} options={options} onChange={key => pickHand('main', key)} />
          <HandPicker name="Offhand" value={choice.off} options={options} onChange={key => pickHand('off', key)} />
          {stances.length > 0 && (
            <label style={{ flex: '1 1 130px', minWidth: 0 }}>
              <span style={label}>Stance</span>
              <select value={choice.stance} onChange={e => setDraft({ ...choice, stance: e.target.value })} style={field}>
                <option value="none">None</option>
                {stances.map(({ key, name, rank }) => <option key={key} value={key}>{name} {rank}</option>)}
              </select>
            </label>
          )}
          <button type="button" onClick={equip} disabled={!canEquip} style={{
            flex: '1 1 110px', padding: '8px 18px', borderRadius: 5, fontFamily: 'Georgia, serif', fontSize: '.95rem', letterSpacing: '.06em',
            background: canEquip ? 'rgba(201,168,76,.15)' : 'var(--bg2)',
            border: `1px solid ${canEquip ? 'var(--gold)' : 'var(--border)'}`,
            color: canEquip ? 'var(--gold2)' : 'var(--text3)',
            cursor: canEquip ? 'pointer' : 'not-allowed',
          }}>Equip</button>
        </div>
      </fieldset>
      {status && (
        <div role="status" style={{ marginTop: 6, fontSize: '.8rem', color: step === 'failed' ? '#c94a4a' : 'var(--text3)' }}>{status}</div>
      )}

      <div style={{ display: 'flex', alignItems: 'center', gap: '4px 18px', flexWrap: 'wrap', marginTop: 8 }}>
        <label style={{ ...checkRow, cursor: 'pointer' }}>
          <input type="checkbox" checked={ferocity.active} onChange={e => onFerocityChange({ ...ferocity, active: e.target.checked })} />
          Ferocity
        </label>
        <label style={checkRow}>
          Spell level
          <input type="number" min="1" step="1" value={ferocity.level} aria-invalid={levelMissing}
            onChange={e => onFerocityChange({ ...ferocity, level: e.target.value })}
            style={{ ...field, width: 70, padding: '5px 8px', ...(levelMissing ? { border: '1px solid #c94a4a' } : {}) }} />
        </label>
        {levelMissing && <span style={{ fontSize: '.8rem', color: '#c94a4a' }}>Enter a level of 1 or more.</span>}
      </div>
    </div>
  )
}
