import { DESPERATE_EVASION, MAX_ACTIONS, MIN_ACTIONS } from '../utils/combatRoll'
import { defenseText } from '../utils/characterTarget'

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

// How a character defends. Weapons, stance and form come from the sheet, so they are only shown.
// defense: the choices (see DEFAULT_DEFENSE); setup: what resolveDefense() made of them
// isShot: leaves out what makes no difference to a shot (actions and Ferocity)
// setsFerocity: for the GM, because Ferocity is kept only on the player's device
export default function DefenseForm({ defense, setup, onChange, isShot = false, setsFerocity = false }) {
  const { isSet, levelMissing, ferocityLevel, tactics, tactic } = setup
  const change = (changes) => onChange({ ...defense, ...changes })

  return (
    <div style={{ display: 'flex', gap: '8px 18px', flexWrap: 'wrap', alignItems: 'flex-end' }}>
      <div style={{ flex: '1 1 180px', minWidth: 0 }}>
        <span style={label}>Defending With</span>
        <div style={{ padding: '6px 0', color: 'var(--text)', fontSize: '.95rem', overflowWrap: 'anywhere' }}>
          {defenseText(setup)}
          {!setsFerocity && !isShot && defense.ferocity && ` · Ferocity${ferocityLevel === null ? '' : ` ${ferocityLevel}`}`}
          {!isSet && <span style={{ color: 'var(--text3)', fontSize: '.8rem' }}> (a guess: nothing is equipped)</span>}
        </div>
      </div>
      {!isShot && tactics.length > 0 && (
        <label style={{ flex: '1 1 150px' }}>
          <span style={label}>Special Attack</span>
          <select value={tactic ?? ''} onChange={e => change({ tactic: e.target.value || null })} style={field}>
            <option value="">None</option>
            {tactics.map(({ name }) => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>
      )}
      {!isShot && tactic !== DESPERATE_EVASION && (
        <label style={{ flex: '0 1 80px' }}>
          <span style={label}>Actions</span>
          <select value={defense.actions} onChange={e => change({ actions: Number(e.target.value) })} style={field}>
            {Array.from({ length: MAX_ACTIONS - MIN_ACTIONS + 1 }, (_, i) => MIN_ACTIONS + i)
              .map(n => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
      )}
      {!isShot && setsFerocity && (
        <label style={{ ...checkRow, cursor: 'pointer' }}>
          <input type="checkbox" checked={defense.ferocity} onChange={e => change({ ferocity: e.target.checked })} />
          Ferocity
        </label>
      )}
      {!isShot && setsFerocity && defense.ferocity && (
        <label style={checkRow}>
          Spell level
          <input type="number" min="1" step="1" value={defense.ferocityLevel} aria-invalid={levelMissing}
            onChange={e => change({ ferocityLevel: e.target.value })}
            style={{ ...field, width: 70, padding: '5px 8px', ...(levelMissing ? { border: '1px solid #c94a4a' } : {}) }} />
        </label>
      )}
      {!isShot && tactic && (
        <div role="status" style={{ flex: '1 1 100%', fontSize: '.82rem', color: 'var(--text2)' }}>{tactic}: {tactics.find(({ name }) => name === tactic).summary}.</div>
      )}
    </div>
  )
}
