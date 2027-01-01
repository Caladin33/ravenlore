import { useState } from 'react'
import { blankTarget } from '../utils/targets'
import TargetEditor from './TargetEditor'

const label = {
  fontSize: '.58rem', letterSpacing: '.18em', color: 'var(--text3)',
  textTransform: 'uppercase', marginBottom: 4, display: 'block',
}
const smallButton = {
  padding: '7px 12px', background: 'none', border: '1px solid var(--border)', color: 'var(--gold2)',
  borderRadius: 4, cursor: 'pointer', fontFamily: 'Georgia, serif', fontSize: '.85rem',
}
const tick = { display: 'flex', alignItems: 'center', gap: 8, minHeight: 32, cursor: 'pointer' }
const hint = { marginTop: 6, fontSize: '.8rem', color: 'var(--text3)' }

// Who is hit by an attack on several targets: the GM's targets, and any typed in here.
// choice: { picked: [{ id, isRear }], customs: [targets] }. chosenTargets() in targets.js reads it.
// max: how many can be ticked. exceptId: a target already being attacked, which is left out
export default function TargetChecklist({ targets, status, choice, onChange, max, exceptId = null, title = 'Targets' }) {
  const [draft, setDraft] = useState(null) // the custom target in the form
  const { picked, customs } = choice
  const listed = [...targets, ...customs].filter(({ id }) => id !== exceptId)
  // Targets the GM has removed don't count towards the limit
  const ticked = picked.filter(({ id }) => listed.some(target => target.id === id))
  const isFull = ticked.length >= max

  const setTicked = (id, isOn) =>
    onChange({ ...choice, picked: isOn ? [...ticked, { id, isRear: false }] : ticked.filter(pick => pick.id !== id) })
  const setRear = (id, isRear) => onChange({ ...choice, picked: ticked.map(pick => (pick.id === id ? { id, isRear } : pick)) })
  const saveDraft = (saved) => {
    onChange({ customs: [...customs, saved], picked: isFull ? ticked : [...ticked, { id: saved.id, isRear: false }] })
    setDraft(null)
  }

  return (
    <div role="group" aria-label={title} style={{ marginBottom: 12 }}>
      <span style={label}>{title}{max < listed.length ? ` (up to ${max})` : ''}</span>
      {listed.map(({ id, name }) => {
        const pick = ticked.find(item => item.id === id)
        const isBlocked = !pick && isFull
        return (
          <div key={id} style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 16, fontSize: '.92rem', color: pick ? 'var(--text)' : 'var(--text2)' }}>
            <label style={{ ...tick, minWidth: 0, ...(isBlocked ? { cursor: 'not-allowed', opacity: .5 } : {}) }}>
              <input type="checkbox" checked={Boolean(pick)} disabled={isBlocked} onChange={e => setTicked(id, e.target.checked)} />
              <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{name}</span>
            </label>
            {pick && (
              <label style={{ ...tick, marginLeft: 'auto', fontSize: '.85rem', color: 'var(--text2)' }}>
                <input type="checkbox" checked={pick.isRear} aria-label={`${name}: from the rear`} onChange={e => setRear(id, e.target.checked)} />
                From the rear
              </label>
            )}
          </div>
        )
      })}
      {targets.length === 0 && status !== 'none' && (
        <div style={{ ...hint, marginBottom: 6 }}>No targets from your GM yet. They arrive while the GM has the app open, or you can add one.</div>
      )}
      {draft ? (
        <div style={{ marginTop: 10 }}>
          <TargetEditor key={draft.id} target={draft} onSave={saveDraft} onCancel={() => setDraft(null)} saveLabel="Add Target" />
        </div>
      ) : (
        <button type="button" onClick={() => setDraft(blankTarget())} style={{ ...smallButton, marginTop: 6 }}>Add Custom Target</button>
      )}
    </div>
  )
}
