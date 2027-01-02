import { useEffect, useState } from 'react'
import armorTables from '../data/armor.json'
import { calculate } from '../utils/calculator'
import { useAskToDefend, useCampaignRolls, useSentHits } from '../utils/campaignRolls'
import { DEFAULT_DEFENSE, changesSheet, characterTarget, hitSummary, resolveDefense } from '../utils/characterTarget'
import { DESPERATE_EVASION, MAX_ACTIONS, MIN_ACTIONS, fightOutcome, noRoll, rollCombat } from '../utils/combatRoll'
import { limitMargin, loadCheckFirst, lowerRoll, lowerTotals, storeCheckFirst } from '../utils/gmAdjust'
import { TARGET_FIELDS, npcSlots } from '../utils/targets'
import { HandResult, MovBanner } from './CombatRoller'
import DamageRoller, { HeldBox } from './DamageRoller'
import DefenseForm from './DefenseForm'

const label = {
  fontSize: '.58rem', letterSpacing: '.18em', color: 'var(--text3)',
  textTransform: 'uppercase', marginBottom: 4, display: 'block',
}
const field = {
  width: '100%', background: 'var(--bg2)', border: '1px solid var(--border)', color: 'var(--text)',
  borderRadius: 4, padding: '7px 8px', fontFamily: 'Georgia, serif', fontSize: '.9rem',
}
const smallButton = {
  padding: '4px 10px', background: 'none', border: '1px solid var(--border)', color: 'var(--text2)',
  borderRadius: 4, cursor: 'pointer', fontFamily: 'Georgia, serif', fontSize: '.78rem',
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

// One hit on a character: who can apply it, and whether it has been
// onApply: saves it to the character. onApplied: runs once it has been saved by anyone.
export function HitStatus({ hit, onCheck, onApply, onDismiss, onRemove, onApplied }) {
  const { status, target: name } = hit
  useEffect(() => { if (status === 'applied') onApplied() }, [status, onApplied])

  const text = {
    checking: `Checking if ${name} is online…`,
    player: `On ${name}'s screen, for them to apply.`,
    gm: `${name} isn't online, so you can apply it.`,
    unknown: `Couldn't check if ${name} is online. Check your connection.`,
    saving: 'Saving…',
    failed: `Couldn't confirm the save. Look at ${name}'s sheet before you try again.`,
    applied: '✓ Applied',
    dismissed: 'Dismissed',
  }[status]
  const color = status === 'applied' ? '#5cb85c' : ['failed', 'unknown'].includes(status) ? '#c94a4a' : 'var(--text3)'
  const isDone = status === 'applied' || status === 'dismissed'

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 12px', alignItems: 'center', marginTop: 8, padding: '8px 10px', border: '1px solid var(--border2)', borderRadius: 6 }}>
      <div style={{ flex: '1 1 200px', minWidth: 0, overflowWrap: 'anywhere' }}>
        <div>{name}: {hitSummary(hit.hands)}</div>
        <div role="status" style={{ color, fontSize: '.8rem' }}>{text}</div>
      </div>
      <div style={{ display: 'flex', gap: 6 }}>
        {(status === 'gm' || status === 'failed') && (
          <button type="button" onClick={onApply} style={{ ...smallButton, border: '1px solid var(--gold)', color: 'var(--gold2)' }}>
            {status === 'gm' ? 'Apply' : 'Try Again'}
          </button>
        )}
        {(status === 'player' || status === 'unknown') && <button type="button" onClick={onCheck} style={smallButton}>Check Again</button>}
        {['gm', 'failed', 'unknown'].includes(status) && <button type="button" onClick={onDismiss} style={smallButton}>Dismiss</button>}
        {isDone && <button type="button" onClick={onRemove} aria-label={`Clear hit on ${name}`} style={smallButton}>Clear</button>}
      </div>
    </div>
  )
}

// The GM's attack panel for one NPC.
// mode: 'combat' shows both rolls, 'damage' only the damage roll
// win: a fight this NPC has just won, or null: { opponentId, mov, main, offhand, tactic }
// limit: the most this NPC can beat a character by, or null. Never sent to players.
// loadCharacters: gets this campaign's characters again from the database, updating the list too
export default function NpcAttack({ npc, mode, win, limit, campaignId, targets, characters, loadCharacters, onClose }) {
  const { shareRoll } = useCampaignRolls(campaignId)
  const { sendHit } = useSentHits(campaignId)
  const { isSeen, askToDefend, cancelAsk } = useAskToDefend(campaignId)
  const [opponentId, setOpponentId] = useState(win?.opponentId ?? '')
  const [hit, setHit] = useState(win ? { ...NO_HIT, mov: String(win.mov), main: win.main, offhand: win.offhand } : NO_HIT)
  const [defense, setDefense] = useState({ ...DEFAULT_DEFENSE, tactic: win?.tactic ?? null })
  const [changes, setChanges] = useState({}) // one-time defense changes, as typed
  const [actions, setActions] = useState(npc.attack.actions)
  const [isExtra, setIsExtra] = useState(false)
  const [result, setResult] = useState(null) // the last fight, as players see it
  const [original, setOriginal] = useState(null) // what the NPC really rolled in it
  const [isHeld, setIsHeld] = useState(false) // not shared yet
  const [checkFirst, setCheckFirst] = useState(loadCheckFirst)
  const [isRolling, setIsRolling] = useState(false)
  const [problem, setProblem] = useState('')
  const [isAsking, setIsAsking] = useState(false) // waiting for the player to defend
  const [gmDefends, setGmDefends] = useState(false) // the GM chooses the character's defense
  const [hasAnswered, setHasAnswered] = useState(false) // the form shows what the player chose
  const [notice, setNotice] = useState('')

  // Closing the panel takes the prompt off the player's screen
  useEffect(() => cancelAsk, [cancelAsk])

  const others = targets.filter(t => t.id !== npc.id)
  const enemyNpc = others.find(t => t.id === opponentId) ?? null
  const character = characters.find(c => c._rowId === opponentId) ?? null
  const sheet = character && readSheet(character, defense)
  const target = enemyNpc ?? sheet?.target ?? null
  const attackSetup = npcSlots(npc)

  // Players change what they have equipped during a fight, so show the newest
  const isCharacter = character !== null
  useEffect(() => { if (isCharacter) loadCharacters().catch(() => {}) }, [isCharacter, opponentId, loadCharacters])

  const chooseOpponent = (id) => {
    setOpponentId(id)
    setDefense(DEFAULT_DEFENSE)
    setChanges({})
    setHit(NO_HIT)
    setProblem('')
    setGmDefends(false)
    setHasAnswered(false)
    setNotice('')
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
    return read
  }

  const canFight = !isExtra && (enemyNpc ? enemyNpc.attack !== null : Boolean(character))
  const combatProblem = !opponentId || (!enemyNpc && !character) ? 'Choose who to attack.'
    : character && !sheet ? `${character.name}'s sheet can't be read.`
      : canFight && gmDefends && sheet?.setup.levelMissing ? 'Enter a Ferocity spell level of 1 or more.'
        : ''

  const asksPlayer = canFight && character !== null && !gmDefends
  const showsForm = sheet && !isAsking && (mode === 'damage' || gmDefends || hasAnswered)

  // Forgets the weapons and stance from the player's last answer
  const forgetAnswer = () => setDefense(({ actions: spent, ferocity, ferocityLevel }) => ({ ...DEFAULT_DEFENSE, actions: spent, ferocity, ferocityLevel }))

  // Returns the player's roll, or null if there isn't one
  const askPlayer = async () => {
    setIsAsking(true)
    const answer = await askToDefend({ npcId: npc.id, npcName: npc.name, characterId: opponentId })
    setIsAsking(false)
    if (answer.cancelled) return null
    if (answer.offline || answer.declined) {
      forgetAnswer()
      setGmDefends(true)
      setNotice(answer.offline
        ? `${character.name} isn't online. Check how they defend, then roll.`
        : `${character.name}'s player asked you to roll. Check how they defend, then roll.`)
      return null
    }
    setDefense(answer.defense) // the damage roll needs their shield and stance too
    setHasAnswered(true)
    return answer.roll
  }
  const defendForThem = () => {
    cancelAsk()
    forgetAnswer()
    setGmDefends(true)
    setNotice('')
  }

  const showFight = (fight) => {
    const outcome = fight.defender ? fightOutcome(fight, fight.defender) : { mov: null, winner: null, isHalved: false }
    const { mov } = outcome
    const opposed = { ...fight, ...outcome }
    setResult(opposed)
    // Fill in the damage roll. After a loss there is nothing to carry over.
    if (mov < 0) setHit({ ...NO_HIT, lostBy: -mov })
    else {
      const crits = opposed.hands.map(({ hand, isCrit }) => [hand, isCrit ? '1' : '0'])
      setHit({ ...NO_HIT, ...Object.fromEntries(crits), mov: String(mov ?? 0) })
    }
    return opposed
  }
  const lowerHand = (rolledHand, total) => showFight({
    ...result, hands: result.hands.map(hand => (hand.hand === rolledHand.hand ? lowerRoll(rolledHand, total) : hand)),
  })
  const shareFight = () => {
    setIsHeld(false)
    setProblem('')
    shareRoll(npc.name, result)
  }
  const chooseCheckFirst = (isOn) => {
    setCheckFirst(isOn)
    storeCheckFirst(isOn)
  }

  const rollForCombat = async () => {
    setProblem('')
    setNotice('')
    setResult(null)
    setIsHeld(false)
    setIsRolling(true)
    try {
      let defender = null
      if (canFight && enemyNpc) defender = rollCombat({ ...npcSlots(enemyNpc), actions: enemyNpc.attack.actions })
      if (asksPlayer) {
        defender = await askPlayer()
        if (!defender) return
      } else if (canFight && character) {
        const read = await loadSheet()
        if (!read) return
        defender = rollCombat(read.setup)
      }
      const rolled = defender?.tactic === DESPERATE_EVASION ? noRoll() : rollCombat({ ...attackSetup, actions })
      const limited = defender && character ? limitMargin(rolled, defender, limit) : rolled
      const opposed = showFight({ ...limited, attackerId: npc.id, targetId: opponentId, target: target.name, isExtra, defender })
      setOriginal(rolled)
      setIsHeld(checkFirst)
      if (!checkFirst) shareRoll(npc.name, opposed)
    } finally {
      setIsRolling(false)
    }
  }

  // Runs when Roll Damage is pressed. Returns null if the roll can't go ahead.
  const prepareTarget = async () => {
    setProblem('')
    if (isHeld) {
      setProblem(mode === 'combat' ? 'Share the combat roll first.' : 'Press Combat and share that roll first.')
      return null
    }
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

  // Damage to a character is offered to their player to apply
  const handleFinished = (rolled) => {
    if (rolled.characterId && changesSheet(rolled.hands)) sendHit({ ...rolled, npcId: npc.id, character: npc.name })
  }

  const damageNote = problem
    || (hit.lostBy > 0 ? `${npc.name} lost by ${hit.lostBy}. Only roll damage for an opportunity or reckless attack.`
      : isExtra ? 'Extra attacker: type in the MoV.'
        : enemyNpc && !enemyNpc.attack ? `${enemyNpc.name} has no attack stats, so it won't roll. Type in the MoV.` : '')
  const canRoll = combatProblem === '' && !isRolling
  // "24: wins by 3, crit"
  const totalText = (rolledHand, total) => {
    const { mov: margin, winner } = result.defender ? fightOutcome({ hands: [{ total }] }, result.defender) : { mov: null }
    const notes = [
      margin !== null && (winner === null ? 'ties' : winner === 'attacker' ? `wins by ${margin}` : `loses by ${-margin}`),
      rolledHand.critOn !== null && total >= rolledHand.critOn && 'crit',
    ].filter(Boolean).join(', ')
    return `${total}${notes && `: ${notes}`}${total === rolledHand.total ? ' (rolled)' : ''}`
  }
  const lowered = result && !isHeld ? original?.hands.filter(({ hand, total }) => result.hands.find(h => h.hand === hand).total !== total) : []

  const isEvaded = result?.defender?.tactic === DESPERATE_EVASION

  return (
    <div style={{ marginTop: 8, padding: '12px 14px', background: 'var(--surface)', border: '1px solid var(--border2)', borderRadius: 6 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, marginBottom: 10 }}>
        <span style={{ color: 'var(--gold2)', overflowWrap: 'anywhere', minWidth: 0 }}>{npc.name} attacks</span>
        <button type="button" onClick={onClose} style={smallButton}>Close</button>
      </div>

      <label title="See this NPC's rolls first, and change them if you want. Players can't tell."
        style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, cursor: 'pointer', color: 'var(--text2)' }}>
        <input type="checkbox" checked={checkFirst} onChange={e => chooseCheckFirst(e.target.checked)} />
        Check before sharing
      </label>

      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 12 }}>
        <label style={{ flex: '1 1 180px', minWidth: 0 }}>
          <span style={label}>Opponent</span>
          <select value={target ? opponentId : ''} disabled={isRolling} onChange={e => chooseOpponent(e.target.value)} style={field}>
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
              <select value={actions} disabled={isRolling} onChange={e => setActions(Number(e.target.value))} style={field}>
                {Array.from({ length: MAX_ACTIONS - MIN_ACTIONS + 1 }, (_, i) => MIN_ACTIONS + i)
                  .map(n => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
            <label title="Someone else is already fighting this opponent, so they don't roll again"
              style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 34, cursor: 'pointer', color: 'var(--text2)' }}>
              <input type="checkbox" checked={isExtra} disabled={isRolling} onChange={e => chooseExtra(e.target.checked)} />
              Extra attacker
            </label>
          </>
        )}
      </div>

      {notice && <div role="status" style={{ marginBottom: 8, color: 'var(--gold2)', overflowWrap: 'anywhere' }}>{notice}</div>}
      {showsForm && (
        <div style={{ marginBottom: 12 }}>
          <div style={side}>How {character.name} defends</div>
          <DefenseForm defense={defense} setup={sheet.setup} onChange={setDefense} setsFerocity />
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
          }}>{isAsking ? `Waiting for ${character?.name ?? 'the player'}…` : isRolling ? 'Rolling…' : asksPlayer ? `Ask ${character.name} to Defend` : 'Roll Combat'}</button>
          {canFight && character && (isAsking || !isRolling) && (
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginTop: 8, fontSize: '.8rem', color: 'var(--text3)' }}>
              {isAsking && <span role="status">{isSeen ? 'They have the prompt on screen.' : 'Checking if they are online…'}</span>}
              {gmDefends
                ? <button type="button" onClick={() => { setGmDefends(false); setNotice('') }} style={smallButton}>Ask the player instead</button>
                : <button type="button" onClick={defendForThem} style={smallButton}>Roll for them</button>}
              {isAsking && <button type="button" onClick={cancelAsk} style={smallButton}>Cancel attack</button>}
            </div>
          )}
          {(combatProblem || problem) && (
            <div style={{ marginTop: 6, fontSize: '.8rem', color: problem ? '#c94a4a' : 'var(--text3)' }}>{combatProblem || problem}</div>
          )}
          {result && (
            <div aria-live="polite">
              <div style={side}>{npc.name} vs {result.target}{isEvaded ? '. They use Desperate Evasion, so nobody rolls.' : ` · Actions spent: ${result.actions}`}</div>
              <div style={handRow}>{result.hands.map(hand => <HandResult key={hand.hand} hand={hand} />)}</div>
              {lowered.length > 0 && (
                <div style={{ marginTop: 6, fontSize: '.8rem', color: 'var(--text3)' }}>
                  Only you can see this: really rolled {lowered.map(hand => `${hand.total} (${hand.label})`).join(' and ')}.
                </div>
              )}
              {result.defender && (
                <>
                  <MovBanner fight={result} text={`${result.winner === 'attacker' ? npc.name : result.target} wins`} />
                  {!isEvaded && <div style={side}>{result.target} · Actions spent: {result.defender.actions}{result.defender.tactic && ` · ${result.defender.tactic}`}</div>}
                  <div style={handRow}>{result.defender.hands.map(hand => <HandResult key={hand.hand} hand={hand} />)}</div>
                </>
              )}
              {isHeld && (
                <HeldBox onShare={shareFight}>
                  {original.hands.map(rolledHand => (
                    <label key={rolledHand.hand} style={{ flex: '1 1 200px', minWidth: 0 }}>
                      <span style={label}>{rolledHand.label}: combat total</span>
                      <select value={result.hands.find(h => h.hand === rolledHand.hand).total} style={field}
                        onChange={e => lowerHand(rolledHand, Number(e.target.value))}>
                        {lowerTotals(rolledHand).map(total => <option key={total} value={total}>{totalText(rolledHand, total)}</option>)}
                      </select>
                    </label>
                  ))}
                </HeldBox>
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

      <DamageRoller character={{ name: npc.name, campaignId }} stats={NPC_STATS} target={target} prepareTarget={prepareTarget} onFinished={handleFinished} checkFirst={checkFirst} note={damageNote}
        slots={attackSetup.slots} mainIndex={attackSetup.mainIndex} offIndex={attackSetup.offIndex}
        waveRank={0} stoneRank={0} ferocityLevel={null} levelMissing={false}
        hit={hit} onHitChange={change => setHit({ ...hit, ...change })} />
    </div>
  )
}
