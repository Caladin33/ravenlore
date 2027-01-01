import { useState } from 'react'
import { useGmQuestion } from '../utils/campaignRolls'
import { attackCheck, listText, moveText } from '../utils/specialAttacks'

const button = {
  padding: '9px 16px', background: 'none', border: '1px solid var(--border)', color: 'var(--text2)',
  borderRadius: 5, cursor: 'pointer', fontFamily: 'Georgia, serif', fontSize: '.95rem',
}
const goldButton = { ...button, background: 'rgba(201,168,76,.15)', border: '1px solid var(--gold)', color: 'var(--gold2)' }
const small = { marginTop: 8, fontSize: '.8rem', color: 'var(--text3)', overflowWrap: 'anywhere' }

// Who passed: two buttons for one target, or a list to tick for several.
// onAnswer gets true or false for each target, in order. children: more buttons
function CheckForm({ targets, onAnswer, isBusy = false, children }) {
  const [passed, setPassed] = useState(() => targets.map(() => false))
  const isOne = targets.length === 1

  return (
    <>
      {!isOne && (
        <div style={{ maxHeight: '40vh', overflowY: 'auto', marginBottom: 10 }}>
          {targets.map((name, i) => (
            <label key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 32, cursor: 'pointer', fontSize: '.95rem', color: 'var(--text)' }}>
              <input type="checkbox" checked={passed[i]} disabled={isBusy} onChange={e => setPassed(passed.map((value, index) => (index === i ? e.target.checked : value)))} />
              <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{name}</span>
            </label>
          ))}
        </div>
      )}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {isOne ? (
          <>
            <button type="button" disabled={isBusy} onClick={() => onAnswer([true])} style={goldButton}>Passed</button>
            <button type="button" disabled={isBusy} onClick={() => onAnswer([false])} style={goldButton}>Failed</button>
          </>
        ) : (
          <button type="button" disabled={isBusy} onClick={() => onAnswer(passed)} style={goldButton}>
            {passed.includes(true) ? `${passed.filter(Boolean).length} Passed` : 'All Failed'}
          </button>
        )}
        {children}
      </div>
    </>
  )
}

// The player's side while the GM decides. canAnswer: the player can enter it too.
// ask: { attack, targets (names) }. give and cancel: from useAskGm()
export function WaitingForCheck({ ask: { attack, targets }, canAnswer, give, cancel }) {
  return (
    <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'flex-start' }}>
      {canAnswer && (
        <div>
          <div role="status" style={{ marginBottom: 6, fontSize: '.85rem', color: 'var(--gold2)', overflowWrap: 'anywhere' }}>
            If your GM tells you the result, enter it here. {targets.length === 1 ? `Did ${targets[0]} pass` : 'Tick everyone who passed'} the {attackCheck(attack).name}{targets.length === 1 ? '?' : '.'}
          </div>
          <CheckForm targets={targets} onAnswer={passed => give({ passed })} />
        </div>
      )}
      <button type="button" onClick={cancel} style={{ ...button, padding: '7px 12px', fontSize: '.85rem' }}>Cancel Attack</button>
    </div>
  )
}

function Prompt({ ask, waiting, answer: sendAnswer, close }) {
  const [status, setStatus] = useState('open') // 'open' | 'sending' | 'failed'
  const { character, attack, targets } = ask
  const check = attackCheck(attack)
  const isOne = targets.length === 1
  const question = `${character} ${moveText(attack, targets)}. ${check.name}: ${isOne ? 'passed or failed?' : 'tick everyone who passed.'}`
  const effect = check.avoids ? 'the attack is avoided' : 'they take half damage'

  const answer = async (passed) => {
    setStatus('sending')
    if (!await sendAnswer(ask, { passed })) setStatus('failed')
  }

  return (
    <div role="dialog" aria-label={question} style={{
      position: 'fixed', left: '50%', bottom: 12, transform: 'translateX(-50%)', zIndex: 900, boxSizing: 'border-box',
      width: 'min(460px, calc(100vw - 24px))', maxHeight: 'calc(100vh - 24px)', overflowY: 'auto',
      background: 'var(--surface)', border: '2px solid var(--gold)', borderRadius: 8,
      padding: '14px 16px', fontFamily: 'Georgia, serif', color: 'var(--text2)', boxShadow: '0 8px 30px rgba(0,0,0,.6)',
    }}>
      <div aria-live="assertive" style={{ marginBottom: 10, fontSize: '1.1rem', color: 'var(--gold2)', overflowWrap: 'anywhere' }}>{question}</div>
      <CheckForm targets={targets} onAnswer={answer} isBusy={status === 'sending'}>
        <button type="button" onClick={() => close(ask.id)} title="Close this without answering. The player can enter the result." style={button}>Close</button>
      </CheckForm>
      <div style={small}>If {isOne ? listText(targets) : 'a target'} passes, {effect}.</div>
      {status === 'failed' && <div role="status" style={{ ...small, color: '#c94a4a' }}>That didn't reach the player. Try again, or tell them the result.</div>}
      {waiting > 0 && <div style={small}>{waiting} more waiting</div>}
    </div>
  )
}

// Asks the GM who passes a check against a special attack. PenaltyPrompt shares its queue, oldest first.
export default function CheckPrompt({ campaignId }) {
  const { question, waiting, answer, close } = useGmQuestion(campaignId)
  if (question?.kind !== 'check') return null
  return <Prompt key={question.id} ask={question} waiting={waiting} answer={answer} close={close} />
}
