import { useState } from 'react'
import { useGmQuestion } from '../utils/campaignRolls'
import { AWARENESS_CHECK, moveText } from '../utils/specialAttacks'

const button = {
  padding: '9px 16px', background: 'none', border: '1px solid var(--border)', color: 'var(--text2)',
  borderRadius: 5, cursor: 'pointer', fontFamily: 'Georgia, serif', fontSize: '.95rem',
}
const goldButton = { ...button, background: 'rgba(201,168,76,.15)', border: '1px solid var(--gold)', color: 'var(--gold2)' }
const small = { marginTop: 8, fontSize: '.8rem', color: 'var(--text3)', overflowWrap: 'anywhere' }

// Passed or Failed. Used by the GM, and by a player whose GM said it out loud.
// onAnswer gets true if the check was passed. children: more buttons
export function CheckButtons({ onAnswer, isBusy = false, children }) {
  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
      <button type="button" disabled={isBusy} onClick={() => onAnswer(true)} style={goldButton}>Passed</button>
      <button type="button" disabled={isBusy} onClick={() => onAnswer(false)} style={goldButton}>Failed</button>
      {children}
    </div>
  )
}

function Prompt({ ask, waiting, answer: sendAnswer, close }) {
  const [status, setStatus] = useState('open') // 'open' | 'sending' | 'failed'
  const question = `${ask.character} ${moveText(ask.attack, ask.target)}. Awareness Check ${AWARENESS_CHECK}: passed or failed?`

  const answer = async (hasPassed) => {
    setStatus('sending')
    if (!await sendAnswer(ask, { hasPassed })) setStatus('failed')
  }

  return (
    <div role="dialog" aria-label={question} style={{
      position: 'fixed', left: '50%', bottom: 12, transform: 'translateX(-50%)', zIndex: 900, boxSizing: 'border-box',
      width: 'min(460px, calc(100vw - 24px))', background: 'var(--surface)', border: '2px solid var(--gold)', borderRadius: 8,
      padding: '14px 16px', fontFamily: 'Georgia, serif', color: 'var(--text2)', boxShadow: '0 8px 30px rgba(0,0,0,.6)',
    }}>
      <div aria-live="assertive" style={{ marginBottom: 10, fontSize: '1.1rem', color: 'var(--gold2)', overflowWrap: 'anywhere' }}>{question}</div>
      <CheckButtons onAnswer={answer} isBusy={status === 'sending'}>
        <button type="button" onClick={() => close(ask.id)} title="Close this without answering. The player can enter the result." style={button}>Close</button>
      </CheckButtons>
      <div style={small}>If {ask.target} passes, the attack is avoided.</div>
      {status === 'failed' && <div role="status" style={{ ...small, color: '#c94a4a' }}>That didn't reach the player. Try again, or tell them the result.</div>}
      {waiting > 0 && <div style={small}>{waiting} more waiting</div>}
    </div>
  )
}

// Asks the GM whether a surprise attack is avoided. PenaltyPrompt shares its queue, oldest first.
export default function CheckPrompt({ campaignId }) {
  const { question, waiting, answer, close } = useGmQuestion(campaignId)
  if (question?.kind !== 'check') return null
  return <Prompt key={question.id} ask={question} waiting={waiting} answer={answer} close={close} />
}
