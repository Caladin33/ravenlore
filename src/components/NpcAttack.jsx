import { useState } from 'react'
import armorTables from '../data/armor.json'
import { calculate } from '../utils/calculator'
import { useCampaignRolls } from '../utils/campaignRolls'
import { DEFAULT_DEFENSE, characterTarget, resolveDefense } from '../utils/characterTarget'
import { MAX_ACTIONS, MIN_ACTIONS, marginOfVictory, rollCombat } from '../utils/combatRoll'
import { TARGET_FIELDS, npcSlots } from '../utils/targets'
import { HandResult, MovBanner } from './CombatRoller'
import DamageRoller from './DamageRoller'
import DefenseForm from './DefenseForm'

const label = {
  fontSize: '.58rem', letterSpacing: '.18em', color: 'var(--text3)',
  textTransform: 'uppercase', marginBottom: 4, display: 'block',
}
const field = {
  width: '100%', background: 'var(--bg2)', border: '1px solid var(--border)', color: 'var(--text)',
  borderRadius: 4, padding: '7px 8px', fontFamily: 'Georgia, serif', fontSize: '.9rem',
}
const side = { margin: '10px 0 8px', color: 'var(--text2)', overflowWrap: 'anywhere' }
const handRow = { display: 'flex', gap: 10, flexWrap: 'wrap' }

const NO_HIT = { mov: '0', main: '0', offhand: '0', lostBy: 0 }
// NPCs have none of the skills the damage roller looks up on a character
const NPC_STATS = { damageBonus: 0, committedStrikesRank: 0, activeForm: null }

// Everything about how a character defends, or null if their sheet can't be worked out
function readSheet(character, defense) {
  try {
    const stats = calculate(character)
    const setup = resolveDefense(character, stats, defense)
    return { setup, target: characterTarget({ character, stats, setup, armorTables }) }
  } catch (error) {
    console.error('Could not read this character:', error)
    return null
  }
}

// Boxes left empty use the opponent's own number. Returns null if any box is out of range.
function withChanges(target, changes) {
  const changed = { ...target }
  for (const [key, text] of Object.entries(changes)) {
    if (text.trim() === '') continue
    const { min, max } = TARGET_FIELDS[key]
    const value = Number(text)
    if (!Number.isInteger(value) || value < min || value > max) return null
    changed[key] = value
  }
  return changed
}

// The GM's attack panel for one NPC.
// mode: 'combat' shows both rolls, 'damage' only the damage roll
// win: a fight this NPC has just won, or null: { opponentId, mov, main, offhand }
// loadCharacters: gets this campaign's characters again, straight from the database
export default function NpcAttack({ npc, mode, win, campaignId, targets, characters, loadCharacters, onClose }) {
  const { shareRoll } = useCampaignRolls(campaignId)
  const [opponentId, setOpponentId] = useState(win?.opponentId ?? '')
  const [hit, setHit] = useState(win ? { ...NO_HIT, mov: String(win.mov), main: win.main, offhand: win.offhand } : NO_HIT)
  const [reloaded, setReloaded] = useState(null) // the opponent's newest sheet
  const [defense, setDefense] = useState(DEFAULT_DEFENSE)
  const [changes, setChanges] = useState({}) // one-time defense changes, as typed
  const [actions, setActions] = useState(npc.attack.actions)
  const [isExtra, setIsExtra] = useState(false)
  const [result, setResult] = useState(null)
  const [isRolling, setIsRolling] = useState(false)
  const [problem, setProblem] = useState('')

  const others = targets.filter(t => t.id !== npc.id)
  const enemyNpc = others.find(t => t.id === opponentId) ?? null
  const listed = characters.find(c => c._rowId === opponentId) ?? null
  const character = listed && reloaded?._rowId === opponentId ? reloaded : listed
  const sheet = character && readSheet(character, defense)
  const target = enemyNpc ?? sheet?.target ?? null
  const attackSetup = npcSlots(npc)

  const chooseOpponent = (id) => {
    setOpponentId(id)
    setDefense(DEFAULT_DEFENSE)
    setChanges({})
    setHit(NO_HIT)
    setProblem('')
  }
  const chooseExtra = (checked) => {
    setIsExtra(checked)
    setHit(NO_HIT)
  }

  // Players change their sheets during a fight, so get the newest copy before each roll
  const loadSheet = async () => {
    const fresh = (await loadCharacters().catch(() => [])).find(c => c._rowId === opponentId)
    const read = fresh && readSheet(fresh, defense)
    if (!read) {
      setProblem(`Couldn't load ${character.name}'s sheet, so nothing was rolled. Check your connection and try again.`)
      return null
    }
    setReloaded(fresh)
    return read
  }

  const canFight = !isExtra && (enemyNpc ? enemyNpc.attack !== null : Boolean(character))
  const combatProblem = !opponentId || (!enemyNpc && !character) ? 'Choose who to attack.'
    : character && !sheet ? `${character.name}'s sheet can't be read.`
      : canFight && sheet?.setup.levelMissing ? 'Enter a Ferocity spell level of 1 or more.'
        : canFight && sheet && sheet.setup.mainIndex === null ? `${character.name} has no weapon to defend with. Use Extra attacker instead.` : ''

  const rollForCombat = async () => {
    setProblem('')
    setIsRolling(true)
    try {
      let defender = null
      if (canFight && enemyNpc) defender = rollCombat({ ...npcSlots(enemyNpc), actions: enemyNpc.attack.actions })
      if (canFight && character) {
        const read = await loadSheet()
        if (!read) return
        if (read.setup.mainIndex === null) {
          setProblem(`${character.name} has no weapon to defend with.`)
          return
        }
        defender = rollCombat(read.setup)
      }
      const rolled = rollCombat({ ...attackSetup, actions })
      const mov = defender ? marginOfVictory(rolled, defender) : null
      const opposed = {
        ...rolled, attackerId: npc.id, targetId: opponentId, target: target.name, isExtra, defender, mov,
      }
      setResult(opposed)
      // Fill in the damage roll. After a loss there is nothing to carry over.
      if (mov < 0) setHit({ ...NO_HIT, lostBy: -mov })
      else {
        const crits = rolled.hands.map(({ hand, isCrit }) => [hand, isCrit ? '1' : '0'])
        setHit({ ...NO_HIT, ...Object.fromEntries(crits), mov: String(mov ?? 0) })
      }
      shareRoll(npc.name, opposed)
    } finally {
      setIsRolling(false)
    }
  }

  // Runs when Roll Damage is pressed. Returns null if the roll can't go ahead.
  const prepareTarget = async () => {
    setProblem('')
    const current = character ? (await loadSheet())?.target : enemyNpc
    if (!current) return null
    const changed = withChanges(current, changes)
    if (!changed) {
      setProblem('Fix the defense numbers outlined in red.')
      return null
    }
    setChanges({})
    return changed
  }

  const damageNote = problem
    || (hit.lostBy > 0 ? `${npc.name} lost by ${hit.lostBy}. Only roll damage for an opportunity or reckless attack.`
      : isExtra ? 'Extra attacker: type in the MoV.'
        : enemyNpc && !enemyNpc.attack ? `${enemyNpc.name} has no attack stats, so it won't roll. Type in the MoV.` : '')
  const canRoll = combatProblem === '' && !isRolling

  return (
    <div style={{ marginTop: 8, padding: '12px 14px', background: 'var(--surface)', border: '1px solid var(--border2)', borderRadius: 6 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, marginBottom: 10 }}>
        <span style={{ color: 'var(--gold2)', overflowWrap: 'anywhere', minWidth: 0 }}>{npc.name} attacks</span>
        <button type="button" onClick={onClose} style={{
          padding: '4px 10px', background: 'none', border: '1px solid var(--border)', color: 'var(--text2)',
          borderRadius: 4, cursor: 'pointer', fontFamily: 'Georgia, serif', fontSize: '.78rem',
        }}>Close</button>
      </div>

      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 12 }}>
        <label style={{ flex: '1 1 180px', minWidth: 0 }}>
          <span style={label}>Opponent</span>
          <select value={target ? opponentId : ''} onChange={e => chooseOpponent(e.target.value)} style={field}>
            <option value="">Choose who to attack</option>
            {characters.length > 0 && (
              <optgroup label="Characters">
                {characters.map(c => <option key={c._rowId} value={c._rowId}>{c.name}</option>)}
              </optgroup>
            )}
            {others.length > 0 && (
              <optgroup label="NPCs">
                {others.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
              </optgroup>
            )}
          </select>
        </label>
        {mode === 'combat' && (
          <>
            <label style={{ flex: '0 1 110px' }}>
              <span style={label}>NPC Actions</span>
              <select value={actions} onChange={e => setActions(Number(e.target.value))} style={field}>
                {Array.from({ length: MAX_ACTIONS - MIN_ACTIONS + 1 }, (_, i) => MIN_ACTIONS + i)
                  .map(n => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
            <label title="Someone else is already fighting this opponent, so they don't roll again"
              style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 34, cursor: 'pointer', color: 'var(--text2)' }}>
              <input type="checkbox" checked={isExtra} onChange={e => chooseExtra(e.target.checked)} />
              Extra attacker
            </label>
          </>
        )}
      </div>

      {sheet && (
        <div style={{ marginBottom: 12 }}>
          <div style={side}>How {character.name} defends</div>
          <DefenseForm defense={defense} setup={sheet.setup} onChange={setDefense} />
        </div>
      )}

      {mode === 'combat' && (
        <>
          <button type="button" onClick={rollForCombat} disabled={!canRoll} style={{
            width: '100%', padding: '10px 20px', borderRadius: 5, fontFamily: 'Georgia, serif', fontSize: '1rem', letterSpacing: '.08em',
            background: canRoll ? 'rgba(201,168,76,.15)' : 'var(--bg2)',
            border: `1px solid ${canRoll ? 'var(--gold)' : 'var(--border)'}`,
            color: canRoll ? 'var(--gold2)' : 'var(--text3)',
            cursor: canRoll ? 'pointer' : 'not-allowed',
          }}>{isRolling ? 'Rolling…' : 'Roll Combat'}</button>
          {(combatProblem || problem) && (
            <div style={{ marginTop: 6, fontSize: '.8rem', color: problem ? '#c94a4a' : 'var(--text3)' }}>{combatProblem || problem}</div>
          )}
          {result && (
            <div aria-live="polite">
              <div style={side}>{npc.name} vs {result.target} · Actions spent: {result.actions}</div>
              <div style={handRow}>{result.hands.map(hand => <HandResult key={hand.hand} hand={hand} />)}</div>
              {result.defender && (
                <>
                  <MovBanner mov={result.mov} winner={`${result.mov > 0 ? npc.name : result.target} wins`} />
                  <div style={side}>{result.target} · Actions spent: {result.defender.actions}</div>
                  <div style={handRow}>{result.defender.hands.map(hand => <HandResult key={hand.hand} hand={hand} />)}</div>
                </>
              )}
            </div>
          )}
        </>
      )}

      {target && (
        <details style={{ marginTop: 14 }}>
          <summary style={{ cursor: 'pointer', color: 'var(--text2)' }}>Change {target.name}'s defense for the next damage roll</summary>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))', gap: 10, marginTop: 10 }}>
            {Object.entries(TARGET_FIELDS).map(([key, range]) => {
              const isBad = withChanges(target, { [key]: changes[key] ?? '' }) === null
              return (
                <label key={key}>
                  <span style={label}>{range.label}</span>
                  <input type="number" step="1" min={range.min} max={range.max} placeholder={String(target[key])}
                    value={changes[key] ?? ''} aria-invalid={isBad}
                    onChange={e => setChanges({ ...changes, [key]: e.target.value })}
                    style={{ ...field, ...(isBad ? { border: '1px solid #c94a4a' } : {}) }} />
                </label>
              )
            })}
          </div>
        </details>
      )}

      <DamageRoller character={{ name: npc.name, campaignId }} stats={NPC_STATS} target={target} prepareTarget={prepareTarget} note={damageNote}
        slots={attackSetup.slots} mainIndex={attackSetup.mainIndex} offIndex={attackSetup.offIndex}
        waveRank={0} stoneRank={0} ferocityLevel={null} levelMissing={false}
        hit={hit} onHitChange={change => setHit({ ...hit, ...change })} />
    </div>
  )
}
