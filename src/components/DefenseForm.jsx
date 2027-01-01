import { MAX_ACTIONS, MIN_ACTIONS, SHIELD_SLOT } from '../utils/combatRoll'
import { DEFENSE_STANCES } from '../utils/characterTarget'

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

// How a character defends: weapons, actions, stance and Ferocity.
// defense: the choices (see DEFAULT_DEFENSE); setup: what resolveDefense() made of them
// isShot: leaves out what makes no difference to a shot (actions, Ferocity, and every stance but Wind)
export default function DefenseForm({ defense, setup, onChange, isShot = false }) {
  const { options, mainIndex, offIndex, stance, stanceRanks, levelMissing } = setup
  const change = (changes) => onChange({ ...defense, ...changes })
  const knownStances = Object.entries(DEFENSE_STANCES).filter(([key]) => stanceRanks[key] > 0 && (!isShot || key === 'wind'))

  const optionText = ({ slot, index }) => {
    const name = slot.slotLabel || slot.name
    return index === SHIELD_SLOT ? name : `${index + 1}. ${name}`
  }
  const offhandNote = offIndex !== null && offIndex === mainIndex ? ' (two-handed)' : ''

  return (
    <div>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 6 }}>
        <label style={{ flex: '1 1 140px', minWidth: 0 }}>
          <span style={label}>Main Hand</span>
          <select value={mainIndex ?? ''} disabled={options.length === 0} onChange={e => change({ main: Number(e.target.value) })} style={field}>
            {options.length === 0 && <option value="">No weapons</option>}
            {options.map(o => <option key={o.index} value={o.index}>{optionText(o)}</option>)}
          </select>
        </label>
        <label style={{ flex: '1 1 140px', minWidth: 0 }}>
          <span style={label}>Offhand{offhandNote}</span>
          <select value={offIndex ?? ''} onChange={e => change({ off: e.target.value === '' ? null : Number(e.target.value) })} style={field}>
            <option value="">None</option>
            {options.map(o => <option key={o.index} value={o.index}>{optionText(o)}</option>)}
          </select>
        </label>
        {!isShot && <label style={{ flex: '0 1 80px' }}>
          <span style={label}>Actions</span>
          <select value={defense.actions} onChange={e => change({ actions: Number(e.target.value) })} style={field}>
            {Array.from({ length: MAX_ACTIONS - MIN_ACTIONS + 1 }, (_, i) => MIN_ACTIONS + i)
              .map(n => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>}
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: '4px 18px', flexWrap: 'wrap' }}>
        {knownStances.length > 0 && (
          <label style={checkRow}>
            Stance
            <select value={stance} onChange={e => change({ stance: e.target.value })} style={{ ...field, width: 'auto', padding: '5px 8px' }}>
              <option value="none">None</option>
              {knownStances.map(([key, name]) => <option key={key} value={key}>{name} {stanceRanks[key]}</option>)}
            </select>
          </label>
        )}
        {!isShot && <label style={{ ...checkRow, cursor: 'pointer' }}>
          <input type="checkbox" checked={defense.ferocity} onChange={e => change({ ferocity: e.target.checked })} />
          Ferocity
        </label>}
        {!isShot && defense.ferocity && (
          <label style={checkRow}>
            Spell level
            <input type="number" min="1" step="1" value={defense.ferocityLevel} aria-invalid={levelMissing}
              onChange={e => change({ ferocityLevel: e.target.value })}
              style={{ ...field, width: 70, padding: '5px 8px', ...(levelMissing ? { border: '1px solid #c94a4a' } : {}) }} />
          </label>
        )}
      </div>
    </div>
  )
}
