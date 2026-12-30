import { useState } from 'react'
import { useCampaignTargets } from '../utils/campaignRolls'
import { MAX_TARGETS, blankTarget, copyTarget } from '../utils/targets'
import ConfirmModal from './ConfirmModal'
import TargetEditor from './TargetEditor'

const box = {
  background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 6,
  padding: '10px 12px', fontFamily: 'Georgia, serif', fontSize: '.85rem', color: 'var(--text2)',
}
const smallButton = {
  padding: '4px 10px', background: 'none', border: '1px solid var(--border)', color: 'var(--text2)',
  borderRadius: 4, cursor: 'pointer', fontFamily: 'Georgia, serif', fontSize: '.78rem',
}
const warning = { color: '#c94a4a', fontSize: '.78rem', marginBottom: 6 }

// One line showing only what matters for this target
function summary(target) {
  const ar = Object.values(target.ar)
  const low = Math.min(...ar)
  const high = Math.max(...ar)
  const breaches = Object.values(target.breaches).reduce((sum, n) => sum + n, 0)
  return [
    `EV ${target.evasion}`,
    `Rear ${target.rearEvasion}`,
    `AR ${low === high ? low : `${low}–${high}`}`,
    breaches > 0 && `Breaches ${breaches}`,
    target.shieldHP > 0 && `Shield ${target.shieldHP} HP, AR ${target.shieldAR}`,
    target.barrierHP > 0 && `Barrier ${target.barrierHP}`,
    target.tempHP > 0 && `Temp HP ${target.tempHP}`,
  ].filter(Boolean).join(' · ')
}

// "Right Dagger + Left Dagger · Exp 20 · 1d4 + 3 · 3 actions"
function attackSummary({ attack }) {
  if (!attack) return 'No attack stats, so it can\'t fight back. Use Edit to add them.'
  const { main, offhand, actions } = attack
  const bonus = main.damage === 0 ? '' : main.damage < 0 ? ` - ${-main.damage}` : ` + ${main.damage}`
  return [
    offhand ? `${main.name} + ${offhand.name}` : main.name,
    `Exp ${main.expertise}`,
    `${main.damageDie}${bonus}`,
    `${actions} action${actions === 1 ? '' : 's'}`,
  ].join(' · ')
}

// The GM's targets for one campaign
export default function TargetManager({ campaignId, title = 'Targets' }) {
  const { targets, status, isSaved, isSent, setTargets } = useCampaignTargets(campaignId)
  const [editing, setEditing] = useState(null) // the target in the form
  const [deleting, setDeleting] = useState(null)

  const isFull = targets.length >= MAX_TARGETS
  const isNew = editing && !targets.some(t => t.id === editing.id)

  const save = (saved) => {
    const exists = targets.some(t => t.id === saved.id)
    if (!exists && isFull) return // keep the form open; the "full" note explains why
    setTargets(exists ? targets.map(t => (t.id === saved.id ? saved : t)) : [...targets, saved])
    setEditing(null)
  }
  const copy = (target) => {
    const index = targets.indexOf(target)
    setTargets([...targets.slice(0, index + 1), copyTarget(target, targets), ...targets.slice(index + 1)])
  }
  const remove = () => {
    setTargets(targets.filter(t => t.id !== deleting.id))
    if (editing?.id === deleting.id) setEditing(null)
    setDeleting(null)
  }

  const form = editing && (
    <TargetEditor key={editing.id} target={editing} onSave={save} onCancel={() => setEditing(null)}
      saveLabel={isNew ? 'Add Target' : 'Save Target'} />
  )

  return (
    <div style={box}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 6 }}>
        <span style={{ fontSize: '.58rem', letterSpacing: '.18em', color: 'var(--gold)', textTransform: 'uppercase' }}>{title}</span>
        <button onClick={() => setEditing(blankTarget())} disabled={isFull}
          style={{ ...smallButton, color: 'var(--gold2)', ...(isFull ? { cursor: 'not-allowed', opacity: .5 } : {}) }}>+ Add Target</button>
      </div>

      {!isSaved && <div style={warning}>This browser can't save targets, so they will be lost if you reload.</div>}
      {status === 'offline' && <div style={warning}>Not connected. Players will get your changes when you reconnect.</div>}
      {status === 'live' && !isSent && <div style={warning}>Players may not have your last change. Save a target again to resend.</div>}
      {isFull && <div style={{ marginBottom: 6, color: 'var(--text3)', fontSize: '.78rem' }}>The list is full ({MAX_TARGETS}).</div>}

      {isNew && form}
      {targets.length === 0 && !editing && (
        <div style={{ color: 'var(--text3)' }}>No targets yet. Add one for players to attack.</div>
      )}
      {targets.map(target => (
        <div key={target.id} style={{ borderTop: '1px solid var(--border)', padding: '8px 0' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 12px', alignItems: 'center' }}>
            <div style={{ flex: '1 1 200px', minWidth: 0 }}>
              <div style={{ color: 'var(--gold2)', overflowWrap: 'anywhere' }}>{target.name}</div>
              <div style={{ color: 'var(--text3)', fontSize: '.78rem' }}>{summary(target)}</div>
              <div style={{ color: 'var(--text3)', fontSize: '.78rem', overflowWrap: 'anywhere' }}>{attackSummary(target)}</div>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button onClick={() => setEditing(target)} aria-label={`Edit ${target.name}`} style={smallButton}>Edit</button>
              <button onClick={() => copy(target)} disabled={isFull} aria-label={`Copy ${target.name}`}
                style={{ ...smallButton, ...(isFull ? { cursor: 'not-allowed', opacity: .5 } : {}) }}>Copy</button>
              <button onClick={() => setDeleting(target)} aria-label={`Delete ${target.name}`}
                style={{ ...smallButton, border: '1px solid #c94a4a', color: '#c94a4a' }}>Delete</button>
            </div>
          </div>
          {editing?.id === target.id && <div style={{ marginTop: 8 }}>{form}</div>}
        </div>
      ))}

      {deleting && (
        <ConfirmModal message={`Delete ${deleting.name} from your targets?`} confirmLabel="Delete" dangerous
          onConfirm={remove} onCancel={() => setDeleting(null)} />
      )}
    </div>
  )
}
