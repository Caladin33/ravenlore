import { useEffect, useRef, useState } from 'react'
import { usePenaltyAsks } from '../utils/campaignRolls'
import { PENALTY_RANGE, SKY_SHOT } from '../utils/rangedRoll'

const field = {
  width: 90, background: 'var(--bg2)', border: '1px solid var(--border)', color: 'var(--text)',
  borderRadius: 4, padding: '9px 10px', fontFamily: 'Georgia, serif', fontSize: '1rem',
}
const button = {
  padding: '9px 16px', background: 'none', border: '1px solid var(--border)', color: 'var(--text2)',
  borderRadius: 5, cursor: 'pointer', fontFamily: 'Georgia, serif', fontSize: '.95rem',
}
const goldButton = { ...button, background: 'rgba(201,168,76,.15)', border: '1px solid var(--gold)', color: 'var(--gold2)' }
const small = { marginTop: 6, fontSize: '.8rem', color: 'var(--text3)', overflowWrap: 'anywhere' }

// A box for a penalty. Used by the GM, and by a player whose GM said it out loud.
// onSubmit gets a whole number. children: more buttons
export function PenaltyForm({ label, submitLabel, onSubmit, isBusy = false, takeFocus = false, children }) {
  const [text, setText] = useState('')
  const input = useRef(null)
  const value = /^-?\d{1,2}$/.test(text.trim()) ? Number(text) : NaN
  const isOk = value >= PENALTY_RANGE.min && value <= PENALTY_RANGE.max

  // Ready to type, unless that would interrupt typing somewhere else
  useEffect(() => {
    const isTyping = document.activeElement?.matches('input, textarea, select, [contenteditable]')
    if (takeFocus && !isTyping) input.current?.focus()
  }, [takeFocus])

  return (
    <form onSubmit={e => { e.preventDefault(); if (isOk && !isBusy) onSubmit(value) }}
      style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
      <input ref={input} type="number" step="1" min={PENALTY_RANGE.min} max={PENALTY_RANGE.max} value={text}
        aria-label={label} aria-invalid={text.trim() !== '' && !isOk} onChange={e => setText(e.target.value)}
        style={{ ...field, ...(text.trim() !== '' && !isOk ? { border: '1px solid #c94a4a' } : {}) }} />
      <button type="submit" disabled={!isOk || isBusy} style={{ ...goldButton, ...(isOk && !isBusy ? {} : { cursor: 'not-allowed', opacity: .5 }) }}>{submitLabel}</button>
      {children}
    </form>
  )
}

function Prompt({ ask, waiting, answerPenalty, closePenalty }) {
  const [status, setStatus] = useState('open') // 'open' | 'sending' | 'failed'
  const question = `${ask.character} shoots ${ask.weapon} at ${ask.target}${ask.special ? ` (${ask.special})` : ''}, penalty?`

  const answer = async (penalty) => {
    setStatus('sending')
    if (!await answerPenalty(ask.id, penalty)) setStatus('failed')
  }

  return (
    <div role="dialog" aria-label={question} style={{
      position: 'fixed', left: '50%', bottom: 12, transform: 'translateX(-50%)', zIndex: 900, boxSizing: 'border-box',
      width: 'min(460px, calc(100vw - 24px))', background: 'var(--surface)', border: '2px solid var(--gold)', borderRadius: 8,
      padding: '14px 16px', fontFamily: 'Georgia, serif', color: 'var(--text2)', boxShadow: '0 8px 30px rgba(0,0,0,.6)',
    }}>
      <div aria-live="assertive" style={{ marginBottom: 10, fontSize: '1.1rem', color: 'var(--gold2)', overflowWrap: 'anywhere' }}>{question}</div>
      <PenaltyForm label="Penalty" submitLabel="OK" onSubmit={answer} isBusy={status === 'sending'} takeFocus>
        <button type="button" onClick={() => answer(0)} disabled={status === 'sending'} style={button}>No penalty</button>
        <button type="button" onClick={() => closePenalty(ask.id)} title="Close this without answering. The player can type the penalty." style={button}>Close</button>
      </PenaltyForm>
      {ask.special === SKY_SHOT && (
        <div style={{ ...small, color: 'var(--gold2)' }}>Sky Shot: count one range further in your number. It can't reach a target already at this weapon's longest range.</div>
      )}
      {ask.skills.length > 0 && (
        <div style={small}>{ask.character} has {ask.skills.map(({ name, rank }) => `${name} ${rank}`).join(', ')}. Allow for {ask.skills.length === 1 ? 'it' : 'these'} in your number.</div>
      )}
      {ask.windPenalty > 0 && <div style={small}>{ask.target}'s Wind Stance takes off another {ask.windPenalty} by itself.</div>}
      {status === 'failed' && <div role="status" style={{ ...small, color: '#c94a4a' }}>That didn't reach the player. Try again, or tell them the number.</div>}
      {waiting > 0 && <div style={small}>{waiting} more shot{waiting === 1 ? '' : 's'} waiting</div>}
    </div>
  )
}

// Asks the GM for the penalty when a player shoots. Oldest shot first.
export default function PenaltyPrompt({ campaignId }) {
  const { asks, answerPenalty, closePenalty } = usePenaltyAsks(campaignId)
  if (asks.length === 0) return null
  return <Prompt key={asks[0].id} ask={asks[0]} waiting={asks.length - 1} answerPenalty={answerPenalty} closePenalty={closePenalty} />
}
