import { useEffect, useState } from 'react'
import { useCampaignRolls } from '../utils/campaignRolls'
import {
  ATTRIBUTES, MAX_BONUS, advantageOf, advantageText, attributeCheck, checkText, findSkills, readFavorites, rollCheck, skillCheck,
} from '../utils/checkRoll'

const label = {
  fontSize: '.58rem', letterSpacing: '.18em', color: 'var(--text3)',
  textTransform: 'uppercase', marginBottom: 4, display: 'block',
}
const field = {
  width: '100%', boxSizing: 'border-box', background: 'var(--bg2)', border: '1px solid var(--border)', color: 'var(--text)',
  borderRadius: 4, padding: '8px 10px', fontFamily: 'Georgia, serif', fontSize: '1rem',
}
const button = {
  padding: '9px 14px', background: 'none', border: '1px solid var(--border)', color: 'var(--text2)',
  borderRadius: 5, cursor: 'pointer', fontFamily: 'Georgia, serif', fontSize: '.95rem',
}
const goldButton = { ...button, background: 'rgba(201,168,76,.12)', border: '1px solid var(--gold)', color: 'var(--gold2)' }
const SITUATIONS = [{ value: -1, name: 'Disadvantage' }, { value: 0, name: 'Normal' }, { value: 1, name: 'Advantage' }]

const TITLES = { main: 'Check', attributes: 'Attribute Check', favorites: 'Favorites' }

// One check to roll, with what it adds: "Awareness +14 · Advantage"
function CheckButton({ check, onRoll, disabled }) {
  const value = check.score + check.checkMod
  const advantage = advantageOf(check.level)
  return (
    <button type="button" disabled={disabled} onClick={() => onRoll(check)}
      style={{ ...goldButton, flex: '1 1 150px', textAlign: 'left', ...(disabled ? { opacity: .5, cursor: 'not-allowed' } : {}) }}>
      {check.name} <span style={{ color: 'var(--text2)', fontSize: '.82rem' }}>
        {value < 0 ? value : `+${value}`}{advantage && ` · ${advantage === 'advantage' ? 'Advantage' : 'Disadvantage'}`}
      </span>
    </button>
  )
}

function CheckDialog({ character, stats, onClose }) {
  const { status, shareCheck } = useCampaignRolls(character.campaignId)
  const [page, setPage] = useState('main') // a key of TITLES
  const [search, setSearch] = useState('')
  const [situation, setSituation] = useState(0)
  const [bonusText, setBonusText] = useState('')
  const [result, setResult] = useState(null)

  useEffect(() => {
    const closeOnEscape = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [onClose])

  const typed = bonusText.trim()
  const bonus = typed === '' ? 0 : /^[+-]?\d{1,3}$/.test(typed) ? Number(typed) : null
  const skillNames = Object.keys(stats.tradeScores)
  const found = findSkills(skillNames, search)
  const favorites = readFavorites(character.favoriteSkills, skillNames)

  const roll = (check) => {
    const rolled = rollCheck(check, { situation, bonus })
    setResult(rolled)
    shareCheck(character.name, rolled)
    // These were for that roll only
    setSituation(0)
    setBonusText('')
  }
  const buttonFor = (check) => <CheckButton key={check.name} check={check} onRoll={roll} disabled={bonus === null} />

  return (
    <div onClick={e => { if (e.target === e.currentTarget) onClose() }} style={{
      position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(0,0,0,.7)', padding: 12,
      display: 'flex', justifyContent: 'center', alignItems: 'flex-start', overflowY: 'auto',
    }}>
      <div role="dialog" aria-modal="true" aria-label="Checks" style={{
        boxSizing: 'border-box', width: '100%', maxWidth: 440, marginTop: '6vh', background: 'var(--surface)', border: '1px solid var(--border2)',
        borderRadius: 10, padding: '16px 18px', fontFamily: 'Georgia, serif', color: 'var(--text2)', boxShadow: '0 8px 40px rgba(0,0,0,.7)',
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 12 }}>
          <span style={{ color: 'var(--gold2)', fontSize: '1.1rem' }}>{TITLES[page]}</span>
          <button type="button" onClick={onClose} style={{ ...button, padding: '5px 12px', fontSize: '.85rem' }}>Close</button>
        </div>

        <div aria-live="polite">
          {result && (
            <div style={{ marginBottom: 14, padding: '10px 12px', background: 'var(--bg2)', border: '1px solid var(--gold)', borderRadius: 6 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10 }}>
                <span style={{ color: 'var(--gold2)', fontWeight: 600 }}>{result.name}</span>
                <span style={{ color: 'var(--gold2)', fontWeight: 600, fontSize: '1.8rem', lineHeight: 1 }}>{result.total}</span>
              </div>
              <div style={{ marginTop: 4, fontSize: '.85rem' }}>{checkText(result)}</div>
              {result.advantage && <div style={{ fontSize: '.85rem' }}>{advantageText(result)}</div>}
              {status !== 'live' && (
                <div style={{ marginTop: 4, fontSize: '.8rem', color: 'var(--text3)' }}>
                  {status === 'none' ? 'No campaign chosen, so only you can see this.' : "Not connected, so your group can't see this."}
                </div>
              )}
            </div>
          )}
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end', marginBottom: 14 }}>
          <div role="group" aria-label="For the next roll" style={{ flex: '1 1 260px' }}>
            <span style={label}>For the next roll</span>
            <div style={{ display: 'flex', gap: 6 }}>
              {SITUATIONS.map(({ value, name }) => (
                <button key={name} type="button" aria-pressed={situation === value} onClick={() => setSituation(value)}
                  style={{ ...(situation === value ? goldButton : button), flex: '1 1 auto', padding: '8px 6px', fontSize: '.82rem' }}>{name}</button>
              ))}
            </div>
          </div>
          <label style={{ flex: '0 1 90px' }}>
            <span style={label}>Bonus</span>
            <input inputMode="text" value={bonusText} placeholder="0" aria-invalid={bonus === null} onChange={e => setBonusText(e.target.value)}
              style={{ ...field, ...(bonus === null ? { border: '1px solid #c94a4a' } : {}) }} />
          </label>
        </div>
        {bonus === null && <div style={{ marginTop: -8, marginBottom: 12, fontSize: '.8rem', color: '#c94a4a' }}>The bonus must be a whole number, {MAX_BONUS} at most.</div>}

        {page !== 'main' ? (
          <>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
              {page === 'attributes' ? ATTRIBUTES.map(({ key }) => buttonFor(attributeCheck(stats, key)))
                : favorites.length > 0 ? favorites.map(name => buttonFor(skillCheck(stats, name)))
                : <span style={{ fontSize: '.9rem' }}>No favorites yet. Open Skills, then Trades, and tick Favorite on the skills you check often.</span>}
            </div>
            <button type="button" onClick={() => setPage('main')} style={button}>← Back</button>
          </>
        ) : (
          <>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
              {buttonFor(attributeCheck(stats, 'aw'))}
              {buttonFor(skillCheck(stats, 'Stealth'))}
              <button type="button" onClick={() => setPage('attributes')} style={{ ...button, flex: '1 1 150px', textAlign: 'left' }}>Attributes…</button>
              <button type="button" onClick={() => setPage('favorites')} style={{ ...button, flex: '1 1 150px', textAlign: 'left' }}>Favorites…</button>
            </div>
            <label>
              <span style={label}>Find a skill</span>
              <input type="search" value={search} placeholder="Start typing, like swim" onChange={e => setSearch(e.target.value)} style={field} />
            </label>
            {search.trim() !== '' && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10, maxHeight: '36vh', overflowY: 'auto' }}>
                {found.length > 0 ? found.map(name => buttonFor(skillCheck(stats, name)))
                  : <span style={{ fontSize: '.85rem', color: 'var(--text3)' }}>No Trades skill has that in its name.</span>}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

// The Check button, and the pop-up it opens
export default function CheckRoller({ character, stats }) {
  const [isOpen, setIsOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setIsOpen(true)} style={{ ...goldButton, padding: '7px 16px' }}>Check</button>
      {isOpen && <CheckDialog character={character} stats={stats} onClose={() => setIsOpen(false)} />}
    </>
  )
}
