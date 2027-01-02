import { useState } from 'react'
import { useCampaignRolls } from '../utils/campaignRolls'
import { COLOR_NAMES, MAX_MANA, manaText, readMana, rollMana } from '../utils/spellRoll'

const label = {
  fontSize: '.58rem', letterSpacing: '.2em', color: '#7a6a50', textTransform: 'uppercase', fontFamily: 'Georgia, serif',
}
const note = { fontSize: '.85rem', color: '#a8987a', fontFamily: 'Georgia, serif' }

// "Chaos d6, Order d4, + 2 Mana Font"
function rollsText({ dice, bonuses }) {
  const extras = [[bonuses.font, 'Mana Font'], [bonuses.items, 'items'], [bonuses.race, 'race']].filter(([value]) => value !== 0)
  return [
    ...dice.map(({ color, sides }) => `${COLOR_NAMES[color]} d${sides}`),
    ...extras.map(([value, name]) => `${value < 0 ? '-' : '+'} ${Math.abs(value)} ${name}`),
  ].join(', ')
}

// The character's current mana, and the roll that refills it
// onSave: saves changes to the character, such as { currentMana: 5 }
export default function ManaPanel({ character, stats, onSave }) {
  const { status, shareMana } = useCampaignRolls(character.campaignId)
  const [draft, setDraft] = useState(null) // what's being typed, or null
  const [result, setResult] = useState(null)

  const mana = stats?.manaRoll
  const canRoll = Boolean(mana) && mana.dice.length > 0
  if (!canRoll && character.currentMana === undefined) return null
  const current = readMana(character.currentMana) ?? 0

  const generate = () => {
    const rolled = rollMana(mana)
    setDraft(null)
    setResult(rolled)
    shareMana(character.name, rolled)
    onSave({ currentMana: Math.min(rolled.total, MAX_MANA) })
  }
  const finishTyping = () => {
    const amount = draft === null ? null : readMana(draft)
    setDraft(null)
    if (amount === null || amount === current) return
    setResult(null)
    onSave({ currentMana: amount })
  }

  return (
    <div style={{ background: '#13100a', border: '1px solid #3a2e1e', borderRadius: 8, padding: '12px 16px' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, alignItems: 'center' }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={label}>Mana</span>
          <input inputMode="numeric" value={draft ?? current} onFocus={e => e.target.select()} onChange={e => setDraft(e.target.value)} onBlur={finishTyping}
            onKeyDown={e => { if (e.key === 'Enter') e.target.blur() }}
            style={{
              width: 68, boxSizing: 'border-box', textAlign: 'center', background: '#1f1a12', borderRadius: 4, padding: '5px 8px', color: '#e8c96a',
              border: `1px solid ${draft !== null && readMana(draft) === null ? '#c94a4a' : '#3a2e1e'}`, fontFamily: 'Georgia, serif', fontSize: '1.3rem', fontWeight: 600,
            }} />
        </label>
        {canRoll && (
          <button type="button" onClick={generate} style={{
            padding: '8px 16px', background: 'rgba(201,168,76,.12)', border: '1px solid #c9a84c', color: '#e8c96a',
            borderRadius: 5, cursor: 'pointer', fontFamily: 'Georgia, serif', fontSize: '.95rem',
          }}>Generate Mana</button>
        )}
        {canRoll && <span style={{ ...note, fontSize: '.8rem', flex: '1 1 180px' }}>Rolls {rollsText(mana)}. Replaces the mana you have.</span>}
      </div>
      <div role="status">
        {result && (
          <div style={{ ...note, marginTop: 10 }}>
            <strong style={{ color: '#e8c96a' }}>Generated {result.total} mana.</strong> {manaText(result)}
            {status !== 'live' && <span> ({status === 'none' ? 'No campaign chosen, so only you can see this.' : "Not connected, so your group can't see this."})</span>}
          </div>
        )}
      </div>
    </div>
  )
}
