import { useEffect, useState } from 'react'
import { calculate } from '../utils/calculator'
import { useCampaignRolls, useDefendAsk } from '../utils/campaignRolls'
import { DEFAULT_DEFENSE, resolveDefense } from '../utils/characterTarget'
import { loadFerocity, rollCombat } from '../utils/combatRoll'
import { HandResult, MovBanner } from './CombatRoller'
import DefenseForm from './DefenseForm'

const panel = {
  position: 'fixed', left: '50%', bottom: 12, transform: 'translateX(-50%)', zIndex: 900,
  width: 'min(560px, calc(100vw - 24px))', maxHeight: '80vh', overflowY: 'auto',
  background: 'var(--surface)', border: '2px solid var(--gold)', borderRadius: 8, padding: '14px 18px',
  boxShadow: '0 8px 40px rgba(0,0,0,.7)', fontFamily: 'Georgia, serif', color: 'var(--text2)',
}
const button = {
  padding: '10px 16px', background: 'none', border: '1px solid var(--border)', color: 'var(--text2)',
  borderRadius: 5, cursor: 'pointer', fontFamily: 'Georgia, serif', fontSize: '.9rem',
}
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
  // Weapons and stance start as they were last time; Ferocity as it is on the sheet right now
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

  const setup = readSetup(character, defense)
  const problem = !setup ? 'Your sheet can\'t be read, so let the GM roll.'
    : setup.mainIndex === null ? 'You have no weapon to defend with, so let the GM decide.'
      : setup.levelMissing ? 'Enter a Ferocity spell level of 1 or more.' : ''

  const defend = async () => {
    const choices = { ...defense, main: setup.mainIndex, off: setup.offIndex, stance: setup.stance }
    const rolled = roll ?? rollCombat(setup)
    setRoll(rolled)
    setDelivery('sending')
    onDefend(choices)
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

      {result ? (
        <>
          <div style={side}>You · Actions spent: {result.defender.actions}</div>
          <div style={handRow}>{result.defender.hands.map(hand => <HandResult key={hand.hand} hand={hand} />)}</div>
          <MovBanner mov={result.mov} winner={result.mov > 0 ? `${ask.npcName} wins` : 'You win'} forDefender />
          <div style={side}>{ask.npcName} · Actions spent: {result.actions}</div>
          <div style={handRow}>{result.hands.map(hand => <HandResult key={hand.hand} hand={hand} />)}</div>
        </>
      ) : roll ? (
        <>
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

// Asks a player to defend when the GM attacks their character with an NPC.
// Stays on screen on every page of the character. Show it only to the character's player.
export default function DefendPrompt({ character }) {
  const { ask, markSeen, sendAnswer, closeAsk } = useDefendAsk(character.campaignId, character._rowId)
  const [lastDefense, setLastDefense] = useState(DEFAULT_DEFENSE)

  if (!ask) return null
  return (
    <AskPanel key={ask.id} character={character} ask={ask} startDefense={lastDefense} onDefend={setLastDefense}
      markSeen={markSeen} sendAnswer={sendAnswer} closeAsk={closeAsk} />
  )
}
