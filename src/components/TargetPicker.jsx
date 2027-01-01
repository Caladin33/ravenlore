import { useState } from 'react'
import { blankTarget } from '../utils/targets'
import TargetEditor from './TargetEditor'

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

// Who is being attacked: one of the GM's targets, or a custom one typed in here.
// choice: { id: '' | 'custom' | a target's id, custom: a target or null, isExtra }
// target: the target that choice points to, or null
// showExtra: whether Extra attacker applies to this kind of attack
export default function TargetPicker({ targets, status, choice, target, onChange, showExtra = true }) {
  const [draft, setDraft] = useState(null) // the custom target in the form
  const { id, custom, isExtra } = choice

  const choose = (nextId) => {
    onChange({ ...choice, id: nextId })
    setDraft(nextId === 'custom' && !custom ? blankTarget() : null)
  }
  const cancelDraft = () => {
    setDraft(null)
    if (!custom) onChange({ ...choice, id: '' })
  }
  const saveDraft = (saved) => {
    onChange({ ...choice, custom: saved })
    setDraft(null)
  }

  return (
    <div style={{ marginBottom: 12 }}>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <label style={{ flex: '1 1 180px', minWidth: 0 }}>
          <span style={label}>Target</span>
          <select value={id === 'custom' || target ? id : ''} onChange={e => choose(e.target.value)} style={field}>
            <option value="">No target</option>
            {targets.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
            <option value="custom">{custom ? `Custom: ${custom.name}` : 'Custom…'}</option>
          </select>
        </label>
        {id === 'custom' && custom && !draft && (
          <button type="button" onClick={() => setDraft(custom)} style={smallButton}>Edit Custom</button>
        )}
        {target && showExtra && (
          <label title="Someone else is already fighting this target, so it doesn't roll again"
            style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 34, cursor: 'pointer', fontSize: '.88rem', color: 'var(--text2)' }}>
            <input type="checkbox" checked={isExtra} onChange={e => onChange({ ...choice, isExtra: e.target.checked })} />
            Extra attacker
          </label>
        )}
      </div>
      {targets.length === 0 && status !== 'none' && (
        <div style={{ marginTop: 6, fontSize: '.8rem', color: 'var(--text3)' }}>
          No targets from your GM yet. They arrive while the GM has the app open, or you can use Custom.
        </div>
      )}
      {draft && (
        <div style={{ marginTop: 10 }}>
          <TargetEditor key={draft.id} target={draft} onSave={saveDraft} onCancel={cancelDraft} saveLabel="Use Target" />
        </div>
      )}
    </div>
  )
}
