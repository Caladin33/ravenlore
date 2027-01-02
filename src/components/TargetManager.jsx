import { useCallback, useState } from 'react'
import { saveCharacterByOwner } from '../characterDB'
import armorTables from '../data/armor.json'
import { calculate } from '../utils/calculator'
import { useCampaignRolls, useCampaignTargets, useSentHits } from '../utils/campaignRolls'
import { applyHit } from '../utils/characterTarget'
import { LIMIT_CHOICES, loadNpcLimits, saveNpcLimit } from '../utils/gmAdjust'
import { MAX_TARGETS, blankTarget, copyTarget } from '../utils/targets'
import ConfirmModal from './ConfirmModal'
import NpcAttack, { HitStatus } from './NpcAttack'
import NpcShoot from './NpcShoot'
import CheckPrompt from './CheckPrompt'
import PenaltyPrompt from './PenaltyPrompt'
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

const damageSummary = ({ damageDie, damage }) => `${damageDie}${damage === 0 ? '' : damage < 0 ? ` - ${-damage}` : ` + ${damage}`}`

// "Right Dagger + Left Dagger · Exp 20 · 1d4 + 3 · 3 actions"
function attackSummary({ attack }) {
  if (!attack) return 'No attack stats, so it can\'t fight back. Use Edit to add them.'
  const { main, offhand, actions } = attack
  return [
    offhand ? `${main.name} + ${offhand.name}` : main.name,
    `Exp ${main.expertise}`,
    damageSummary(main),
    `${actions} action${actions === 1 ? '' : 's'}`,
  ].join(' · ')
}

// The last fight someone started with this NPC, if the NPC won it, ready for its damage roll
function lastWin(npc, rolls, opponents) {
  const roll = rolls.find(r => r.kind === 'combat' && r.defender && r.targetId === npc.id)
  const opponent = roll && opponents.find(o => o.id === roll.attackerId)
  if (!opponent || roll.winner !== 'defender') return null
  const crits = (name) => (roll.defender.hands.some(h => h.hand === name && h.isCrit) ? '1' : '0')
  return { rollId: roll.id, opponentId: opponent.id, name: opponent.name, mov: -roll.mov, main: crits('main'), offhand: crits('offhand'), tactic: roll.tactic }
}

// The GM's targets for one campaign
// characters: the campaign's characters
// loadCharacters(campaignId): gets them again from the database, updating the list too
export default function TargetManager({ campaignId, title = 'Targets', characters, loadCharacters }) {
  const { targets, status, isSaved, isSent, setTargets } = useCampaignTargets(campaignId)
  const { rolls } = useCampaignRolls(campaignId)
  const { sentHits, checkHit, applyHit: applySentHit, dismissHit, removeHit } = useSentHits(campaignId)
  const reload = useCallback(() => loadCharacters(campaignId), [campaignId, loadCharacters])
  const [attacking, setAttacking] = useState(null) // the open attack panel: { id, mode: 'combat' | 'damage' | 'shoot', win }
  const [usedWins, setUsedWins] = useState([]) // roll ids already sent to the Damage button
  const [editing, setEditing] = useState(null) // the target in the form
  const [deleting, setDeleting] = useState(null)
  const [limits, setLimits] = useState(() => loadNpcLimits(campaignId)) // the most each NPC can win by
  const [limitFailed, setLimitFailed] = useState(false)

  const setLimit = (id, limit) => {
    const saved = saveNpcLimit(campaignId, id, limit)
    setLimitFailed(saved === null)
    if (saved) setLimits(saved)
  }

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
    const copied = copyTarget(target, targets)
    setTargets([...targets.slice(0, index + 1), copied, ...targets.slice(index + 1)])
    if (target.id in limits) setLimit(copied.id, limits[target.id])
  }
  const remove = () => {
    setTargets(targets.filter(t => t.id !== deleting.id))
    if (editing?.id === deleting.id) setEditing(null)
    if (deleting.id in limits) setLimit(deleting.id, null)
    setDeleting(null)
  }

  // For a player who isn't online. Starts from the newest copy of their character.
  const saveHit = async (hit) => {
    const fresh = (await reload()).find(c => c._rowId === hit.characterId)
    if (!fresh) return false
    const { character } = applyHit({ character: fresh, stats: calculate(fresh), hands: hit.hands, armorTables })
    const { error } = await saveCharacterByOwner(character, fresh._ownerId)
    return !error
  }

  const opponents = [...targets, ...characters.map(c => ({ id: c._rowId, name: c.name }))]
  // Switching between Combat and Damage keeps what is already filled in, except for a new win
  const openAttack = (target, mode, win = null) => {
    if (win) setUsedWins([...usedWins, win.rollId])
    const isOpen = attacking?.id === target.id
    setAttacking({ id: target.id, mode, win: win ?? (isOpen ? attacking.win : null) })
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
      {limitFailed && <div style={warning}>This browser couldn't save that limit, so it hasn't changed.</div>}
      {isFull && <div style={{ marginBottom: 6, color: 'var(--text3)', fontSize: '.78rem' }}>The list is full ({MAX_TARGETS}).</div>}

      {isNew && form}
      {targets.length === 0 && !editing && (
        <div style={{ color: 'var(--text3)' }}>No targets yet. Add one for players to attack.</div>
      )}
      {targets.map(target => {
        const latest = target.attack && lastWin(target, rolls, opponents)
        const win = latest && !usedWins.includes(latest.rollId) ? latest : null
        return (
        <div key={target.id} style={{ borderTop: '1px solid var(--border)', padding: '8px 0' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 12px', alignItems: 'center' }}>
            <div style={{ flex: '1 1 200px', minWidth: 0 }}>
              <div style={{ color: 'var(--gold2)', overflowWrap: 'anywhere' }}>{target.name}</div>
              <div style={{ color: 'var(--text3)', fontSize: '.78rem' }}>{summary(target)}</div>
              <div style={{ color: 'var(--text3)', fontSize: '.78rem', overflowWrap: 'anywhere' }}>{attackSummary(target)}</div>
              {target.attack?.ranged && (
                <div style={{ color: 'var(--text3)', fontSize: '.78rem', overflowWrap: 'anywhere' }}>
                  Ranged: {target.attack.ranged.name} · To Hit {target.attack.ranged.marksmanship} · {damageSummary(target.attack.ranged)}
                </div>
              )}
              {target.attack && (
                <label title="Quietly lowers this NPC's combat rolls and shots against characters. Players can't see it."
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginTop: 4, color: 'var(--text3)', fontSize: '.78rem' }}>
                  Win by at most
                  <select value={limits[target.id] ?? ''} aria-label={`${target.name} can win by at most`}
                    onChange={e => setLimit(target.id, e.target.value === '' ? null : Number(e.target.value))}
                    style={{ background: 'var(--bg2)', border: '1px solid var(--border)', color: 'var(--text2)', borderRadius: 4, padding: '2px 4px', fontFamily: 'Georgia, serif' }}>
                    <option value="">No limit</option>
                    {LIMIT_CHOICES.map(limit => <option key={limit} value={limit}>{limit === 0 ? '0 (tie)' : limit}</option>)}
                  </select>
                </label>
              )}
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {target.attack && (
                <>
                  <button onClick={() => openAttack(target, 'combat')} aria-label={`Combat for ${target.name}`}
                    style={{ ...smallButton, color: 'var(--gold2)' }}>Combat</button>
                  <button onClick={() => openAttack(target, 'damage', win)} aria-label={`Damage for ${target.name}`}
                    style={{ ...smallButton, color: 'var(--gold2)', overflowWrap: 'anywhere', ...(win ? { border: '1px solid var(--gold)', background: 'rgba(201,168,76,.15)' } : {}) }}>
                    {win ? `Damage: ${win.name}, MoV ${win.mov}` : 'Damage'}
                  </button>
                  {target.attack.ranged && (
                    <button onClick={() => openAttack(target, 'shoot')} aria-label={`Shoot for ${target.name}`}
                      style={{ ...smallButton, color: 'var(--gold2)' }}>Shoot</button>
                  )}
                </>
              )}
              <button onClick={() => setEditing(target)} aria-label={`Edit ${target.name}`} style={smallButton}>Edit</button>
              <button onClick={() => copy(target)} disabled={isFull} aria-label={`Copy ${target.name}`}
                style={{ ...smallButton, ...(isFull ? { cursor: 'not-allowed', opacity: .5 } : {}) }}>Copy</button>
              <button onClick={() => setDeleting(target)} aria-label={`Delete ${target.name}`}
                style={{ ...smallButton, border: '1px solid #c94a4a', color: '#c94a4a' }}>Delete</button>
            </div>
          </div>
          {editing?.id === target.id && <div style={{ marginTop: 8 }}>{form}</div>}
          {attacking?.id === target.id && attacking.mode === 'shoot' && target.attack?.ranged && (
            <NpcShoot npc={target} limit={limits[target.id] ?? null} campaignId={campaignId}
              targets={targets} characters={characters} loadCharacters={reload} onClose={() => setAttacking(null)} />
          )}
          {attacking?.id === target.id && attacking.mode !== 'shoot' && target.attack && (
            <NpcAttack key={attacking.win?.rollId ?? ''} npc={target} mode={attacking.mode} win={attacking.win} limit={limits[target.id] ?? null} campaignId={campaignId}
              targets={targets} characters={characters} loadCharacters={reload} onClose={() => setAttacking(null)} />
          )}
          {sentHits.filter(hit => hit.npcId === target.id).map(hit => (
            <HitStatus key={hit.id} hit={hit} onCheck={() => checkHit(hit.id)} onApply={() => applySentHit(hit.id, () => saveHit(hit))}
              onDismiss={() => dismissHit(hit.id)} onRemove={() => removeHit(hit.id)} onApplied={reload} />
          ))}
        </div>
        )
      })}

      <PenaltyPrompt campaignId={campaignId} />
      <CheckPrompt campaignId={campaignId} />
      {deleting && (
        <ConfirmModal message={`Delete ${deleting.name} from your targets?`} confirmLabel="Delete" dangerous
          onConfirm={remove} onCancel={() => setDeleting(null)} />
      )}
    </div>
  )
}
