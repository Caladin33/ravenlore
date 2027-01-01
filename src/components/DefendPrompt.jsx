import { useEffect, useState } from 'react'
import armorTables from '../data/armor.json'
import { calculate } from '../utils/calculator'
import { useCampaignRolls, useDefendAsk, useReceivedHits } from '../utils/campaignRolls'
import { DEFAULT_DEFENSE, applyHit, resolveDefense } from '../utils/characterTarget'
import { DESPERATE_EVASION, loadFerocity, rollCombat } from '../utils/combatRoll'
import { HandResult, MovBanner } from './CombatRoller'
import { DamageHand } from './DamageRoller'
import DefenseForm from './DefenseForm'

const stack = {
  position: 'fixed', left: '50%', bottom: 12, transform: 'translateX(-50%)', zIndex: 900,
  width: 'min(560px, calc(100vw - 24px))', maxHeight: '80vh', overflowY: 'auto',
  display: 'flex', flexDirection: 'column', gap: 10,
}
const panel = {
  flexShrink: 0,
  background: 'var(--surface)', border: '2px solid var(--gold)', borderRadius: 8, padding: '14px 18px',
  boxShadow: '0 8px 40px rgba(0,0,0,.7)', fontFamily: 'Georgia, serif', color: 'var(--text2)',
}
const button = {
  padding: '10px 16px', background: 'none', border: '1px solid var(--border)', color: 'var(--text2)',
  borderRadius: 5, cursor: 'pointer', fontFamily: 'Georgia, serif', fontSize: '.9rem',
}
const goldButton = { ...button, background: 'rgba(201,168,76,.15)', border: '1px solid var(--gold)', color: 'var(--gold2)' }
const side = { margin: '10px 0 8px', fontSize: '.85rem', overflowWrap: 'anywhere' }
const handRow = { display: 'flex', gap: 10, flexWrap: 'wrap' }

function readSetup(character, defense) {
  try { return resolveDefense(character, calculate(character), defense) }
  catch (error) {
    console.error('Could not read this character:', error)
    return null
  }
}

function AskPanel({ character, ask, startDefense, onDefend, markSeen, sendAnswer, closeAsk }) {
  const { rolls } = useCampaignRolls(character.campaignId)
  // Nothing can be changed once the attack has begun, so this keeps the sheet as it was
  const [atStart] = useState(character)
  // Actions start as they were last time; Ferocity as it is on the sheet right now
  const [defense, setDefense] = useState(() => {
    const { active, level } = loadFerocity(character)
    return { ...startDefense, ferocity: active, ferocityLevel: level }
  })
  const [roll, setRoll] = useState(null) // rolled once, even if sending has to be tried again
  const [delivery, setDelivery] = useState('none') // 'none' | 'sending' | 'sent' | 'failed'

  // Tells the GM's app that this player is here
  useEffect(() => { markSeen(ask.id) }, [ask.id, markSeen])

  // The GM's app rolls for the NPC, then shares both rolls together
  const result = rolls.find(r => r.kind === 'combat' && r.defender && r.attackerId === ask.npcId
    && r.targetId === ask.characterId && r.receivedAt >= ask.receivedAt)

  const setup = readSetup(atStart, defense)
  const problem = !setup ? 'Your sheet can\'t be read, so let the GM roll.'
    : setup.levelMissing ? 'Enter a Ferocity spell level of 1 or more.' : ''

  const evades = (roll ?? setup)?.tactic === DESPERATE_EVASION

  const defend = async () => {
    const choices = { ...defense, main: setup.mainIndex, off: setup.offIndex, stance: setup.stance }
    const rolled = roll ?? rollCombat(setup)
    setRoll(rolled)
    setDelivery('sending')
    onDefend({ ...DEFAULT_DEFENSE, actions: defense.actions })
    setDelivery(await sendAnswer({ id: ask.id, declined: false, roll: rolled, defense: choices }) ? 'sent' : 'failed')
  }
  const letGmRoll = () => {
    sendAnswer({ id: ask.id, declined: true })
    closeAsk(ask.id)
  }

  return (
    <div role="dialog" aria-label={`${ask.npcName} attacks you`} style={panel}>
      <div aria-live="assertive" style={{ marginBottom: 10, fontSize: '1.15rem', color: 'var(--gold2)', overflowWrap: 'anywhere' }}>
        {result ? `${ask.npcName} attacked you` : `${ask.npcName} attacks you!`}
      </div>

      {result && evades ? (
        <>
          <div style={side}>You used Desperate Evasion, so nobody rolled.</div>
          <MovBanner fight={result} text={`${ask.npcName} wins`} forDefender />
        </>
      ) : result ? (
        <>
          <div style={side}>You · Actions spent: {result.defender.actions}</div>
          <div style={handRow}>{result.defender.hands.map(hand => <HandResult key={hand.hand} hand={hand} />)}</div>
          <MovBanner fight={result} text={result.winner === 'attacker' ? `${ask.npcName} wins` : 'You win'} forDefender />
          {result.defender.tactic && <div style={side}>You used {result.defender.tactic}, so you have no damage roll.</div>}
          <div style={side}>{ask.npcName} · Actions spent: {result.actions}</div>
          <div style={handRow}>{result.hands.map(hand => <HandResult key={hand.hand} hand={hand} />)}</div>
        </>
      ) : roll ? (
        <>
          {evades && <div style={side}>Desperate Evasion: no combat roll.</div>}
          <div style={handRow}>{roll.hands.map(hand => <HandResult key={hand.hand} hand={hand} />)}</div>
          <div role="status" style={{ ...side, color: delivery === 'failed' ? '#c94a4a' : 'var(--text2)' }}>
            {delivery === 'failed' ? 'Your roll didn\'t reach the GM. Check your connection and send it again.' : 'Waiting for the GM…'}
          </div>
        </>
      ) : (
        <>
          {setup && <DefenseForm defense={defense} setup={setup} onChange={setDefense} />}
          {problem && <div style={{ ...side, color: '#c94a4a' }}>{problem}</div>}
        </>
      )}

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 12 }}>
        {!result && (!roll || delivery === 'failed') && (
          <button type="button" onClick={defend} disabled={problem !== ''} style={{
            ...button, flex: '1 1 160px', fontSize: '1rem',
            ...(problem ? { cursor: 'not-allowed', opacity: .5 } : { background: 'rgba(201,168,76,.15)', border: '1px solid var(--gold)', color: 'var(--gold2)' }),
          }}>{roll ? 'Send Again' : 'Defend'}</button>
        )}
        {roll || result
          ? <button type="button" onClick={() => closeAsk(ask.id)} style={button}>Close</button>
          : <button type="button" onClick={letGmRoll} style={button}>Let the GM roll</button>}
      </div>
    </div>
  )
}

const APPLIED_SHOWS_MS = 2500

function HitPanel({ character, hit, onUpdateCharacter, markHitSeen, finishHit, closeHit }) {
  // 'open' | 'saving' | 'unsaved' (on screen, but not in the database) | 'applied'
  const [step, setStep] = useState('open')
  const [applied, setApplied] = useState(null) // what changed

  // Tells the GM's app that this player is here, each time it asks
  useEffect(() => { markHitSeen(hit.id) }, [hit.id, hit.offers, markHitSeen])
  useEffect(() => {
    if (step !== 'applied') return undefined
    const timer = setTimeout(() => closeHit(hit.id), APPLIED_SHOWS_MS)
    return () => clearTimeout(timer)
  }, [step, hit.id, closeHit])

  let outcome = null
  try { outcome = applyHit({ character, stats: calculate(character), hands: hit.hands, armorTables }) }
  catch (error) { console.error('Could not work out this hit:', error) }
  const changes = applied ?? outcome?.changes ?? []

  const save = async (updated) => {
    setStep('saving')
    let isSaved = false
    try { isSaved = await onUpdateCharacter(updated) }
    catch (error) { console.error('Error saving damage:', error) }
    if (isSaved) finishHit(hit.id, 'applied')
    setStep(isSaved ? 'applied' : 'unsaved')
  }
  const apply = () => {
    setApplied(outcome.changes)
    save(outcome.character)
  }
  const dismiss = () => {
    finishHit(hit.id, 'dismissed')
    closeHit(hit.id)
  }

  return (
    <div role="dialog" aria-label={`${hit.character} hit you`} style={panel}>
      <div aria-live="assertive" style={{ marginBottom: 8, fontSize: '1.15rem', color: 'var(--gold2)', overflowWrap: 'anywhere' }}>
        {hit.character} hit you!
      </div>
      <div style={{ fontSize: '.85rem' }}>
        {hit.hands.map((hand, i) => <DamageHand key={hand.hand} hand={hand} before={hit.hands[i - 1]} targetName={hit.target} marginName={hit.isShot ? 'Hit Surplus' : undefined} compact />)}
      </div>
      <ul style={{ margin: '10px 0', paddingLeft: 20, color: 'var(--text)' }}>
        {changes.map((change, i) => <li key={i}>{change.name}: {change.from} → {change.to}</li>)}
      </ul>
      {step === 'open' && !outcome && <div style={{ ...side, color: '#c94a4a' }}>Your sheet can't be read, so this can't be applied.</div>}
      {step === 'saving' && <div role="status" style={side}>Saving…</div>}
      {step === 'applied' && <div role="status" style={{ ...side, color: '#5cb85c' }}>✓ Applied</div>}
      {step === 'unsaved' && (
        <div role="status" style={{ ...side, color: '#c94a4a' }}>Your sheet changed, but it wasn't saved. Check your connection and save again.</div>
      )}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        {step === 'open' && outcome && <button type="button" onClick={apply} style={{ ...goldButton, flex: '1 1 160px', fontSize: '1rem' }}>Apply</button>}
        {step === 'open' && <button type="button" onClick={dismiss} style={button}>Dismiss</button>}
        {step === 'unsaved' && <button type="button" onClick={() => save(character)} style={{ ...goldButton, flex: '1 1 160px' }}>Save Again</button>}
      </div>
    </div>
  )
}

// Asks a player to defend when the GM attacks their character with an NPC, and to apply the damage.
// Stays on screen on every page of the character. Show it only to the character's player.
// onUpdateCharacter: resolves to true if the character was saved
export default function DefendPrompt({ character, onUpdateCharacter }) {
  const { ask, markSeen, sendAnswer, closeAsk } = useDefendAsk(character.campaignId, character._rowId)
  const { hits, markHitSeen, finishHit, closeHit } = useReceivedHits(character.campaignId, character._rowId)
  const [lastDefense, setLastDefense] = useState(DEFAULT_DEFENSE)

  if (!ask && hits.length === 0) return null
  return (
    <div style={stack}>
      {hits.map(hit => (
        <HitPanel key={hit.id} character={character} hit={hit} onUpdateCharacter={onUpdateCharacter}
          markHitSeen={markHitSeen} finishHit={finishHit} closeHit={closeHit} />
      ))}
      {ask && (
        <AskPanel key={ask.id} character={character} ask={ask} startDefense={lastDefense} onDefend={setLastDefense}
          markSeen={markSeen} sendAnswer={sendAnswer} closeAsk={closeAsk} />
      )}
    </div>
  )
}
