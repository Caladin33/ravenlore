import { useState } from 'react'
import { useCampaignRolls } from '../utils/campaignRolls'
import {
  DEFAULT_ACTIONS, DIE_NAMES, MAX_ACTIONS, actionsText, canHang, fillHook, isWordOfPower, readMana, rollWeave, weaveChance, weavePool, weaveText,
} from '../utils/spellRoll'

const label = {
  fontSize: '.58rem', letterSpacing: '.2em', color: '#7a6a50', textTransform: 'uppercase', fontFamily: 'Georgia, serif', display: 'block', marginBottom: 4,
}
const field = {
  background: '#1f1a12', border: '1px solid #3a2e1e', color: '#e8dcc8', borderRadius: 4, padding: '7px 8px',
  fontFamily: 'Georgia, serif', fontSize: '.95rem', width: '100%', boxSizing: 'border-box',
}
const note = { fontSize: '.85rem', color: '#a8987a', fontFamily: 'Georgia, serif' }
const button = {
  padding: '8px 16px', background: 'none', border: '1px solid #3a2e1e', color: '#b8a888', borderRadius: 5, cursor: 'pointer', fontFamily: 'Georgia, serif', fontSize: '.95rem',
}
const goldButton = { ...button, background: 'rgba(201,168,76,.12)', border: '1px solid #c9a84c', color: '#e8c96a' }
const look = (isReady) => (isReady ? goldButton : { ...button, opacity: .5, cursor: 'not-allowed' })
const percent = (chance) => `${Math.round(chance * 100)}%`

// Weaves a known spell, then casts or hangs it
// spell: the one chosen, or null. colorsOf: the two colors that a spell weaves.
// onSave: saves changes to the character, such as { currentMana: 5 }
export default function WeaveRoller({ character, stats, knownSpells, spell, onChoose, colorsOf, hooks, hookCount, onSave }) {
  const { status, shareSpell } = useCampaignRolls(character.campaignId)
  const [actions, setActions] = useState(DEFAULT_ACTIONS)
  const [isReweaving, setIsReweaving] = useState(false)
  const [woven, setWoven] = useState(null) // { spell, weave, ending }. ending: what was done with it, or null

  const current = readMana(character.currentMana) ?? 0
  const sorted = [...knownSpells].sort((a, b) => a.level - b.level || a.name.localeCompare(b.name))
  const isWaiting = Boolean(woven?.weave?.isSuccess) && woven.ending === null

  const isWord = Boolean(spell) && isWordOfPower(spell)
  const dice = spell ? colorsOf(spell).map(color => stats.manaRoll.dice.find(die => die.color === color) ?? { color, sides: null }) : []
  const missing = dice.filter(({ sides }) => sides === null).map(({ color }) => DIE_NAMES[color])
  const options = { actions, freeActions: stats.arcaneMentality, isCareful: stats.carefulCasting, isReweaving: stats.reweaving && isReweaving }
  const pool = weavePool(options)
  const chances = missing.length === 0 ? dice.map(({ sides }) => weaveChance({ level: spell?.level, sides, ...pool })) : []
  const problem = !spell ? null
    : current < spell.level ? `This spell costs ${spell.level} mana, and you have ${current}.`
    : isWord ? null
    : missing.length > 0 ? `You have no ${missing.join(' or ')} weaving die, which this spell needs.`
    : pool.count < 1 ? 'Weaving needs at least 2 actions.'
    : null
  const isReady = Boolean(spell) && problem === null && !isWaiting

  const choose = (id) => { setWoven(null); setIsReweaving(false); onChoose(id) }
  const weave = () => {
    const rolled = rollWeave({ level: spell.level, colors: dice, options })
    setWoven({ spell, weave: rolled, ending: null })
    setIsReweaving(false)
    shareSpell(character.name, 'weave', spell.id, rolled)
  }
  const cast = (target) => {
    onSave({ currentMana: current - target.level })
    shareSpell(character.name, 'cast', target.id)
    setWoven(last => ({ spell: target, weave: isWordOfPower(target) ? null : last.weave, ending: `Cast for ${target.level} mana.` }))
  }
  const hooksWithSpell = isWaiting ? fillHook(hooks, hookCount, woven.spell.name) : null
  const hang = () => {
    onSave({ spellHooks: hooksWithSpell })
    shareSpell(character.name, 'hang', woven.spell.id)
    setWoven({ ...woven, ending: 'Hung. It costs its mana when you trigger it.' })
  }

  return (
    <div style={{ background: '#13100a', border: '1px solid #3a2e1e', borderRadius: 8, padding: '12px 16px' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end' }}>
        <label style={{ flex: '1 1 200px' }}>
          <span style={label}>Weave a spell</span>
          <select value={spell?.id ?? ''} disabled={isWaiting} onChange={e => choose(e.target.value === '' ? null : Number(e.target.value))} style={field}>
            <option value="">{sorted.length > 0 ? 'Choose a spell you know' : "You don't know any spells yet"}</option>
            {sorted.map(({ id, name, level, is_ars_mortis }) => <option key={id} value={id}>{level} · {name}{is_ars_mortis && !name.includes('A.M.') ? ' (A.M.)' : ''}</option>)}
          </select>
        </label>
        {spell && !isWord && (
          <label style={{ flex: '0 1 80px' }}>
            <span style={label}>Actions</span>
            <select value={actions} disabled={isWaiting} onChange={e => setActions(Number(e.target.value))} style={field}>
              {Array.from({ length: MAX_ACTIONS }, (_, i) => i + 1).map(count => <option key={count} value={count}>{count}</option>)}
            </select>
          </label>
        )}
        {spell && (
          <button type="button" disabled={!isReady} onClick={isWord ? () => cast(spell) : weave} style={look(isReady)}>{isWord ? 'Cast' : 'Weave'}</button>
        )}
      </div>

      {spell && !isWord && stats.reweaving && (
        <label style={{ ...note, display: 'inline-flex', alignItems: 'center', gap: 8, marginTop: 10, cursor: 'pointer' }}>
          <input type="checkbox" checked={isReweaving} disabled={isWaiting} onChange={e => setIsReweaving(e.target.checked)} style={{ margin: 0, accentColor: '#c9a84c' }} />
          Re-Weaving: I failed this spell in the last minute
        </label>
      )}

      {spell && !isWaiting && (
        <div style={{ ...note, marginTop: 10 }}>
          {problem !== null ? <span style={{ color: '#c94a4a' }}>{problem}</span>
            : isWord ? `Word of Power: 1 action, no roll. Costs ${spell.level} mana.`
            : (
              <>
                <strong style={{ color: '#e8c96a' }}>{percent(chances[0] * chances[1])} chance.</strong>{' '}
                {actionsText(options)}: {pool.count === 1 ? '1 die' : `best of ${pool.count} dice`}{pool.bonus > 0 && ` + ${pool.bonus}`} in each color.{' '}
                {dice.map(({ color, sides }, i) => `${DIE_NAMES[color]} d${sides} ${percent(chances[i])}`).join(', ')}. Costs {spell.level} mana if cast.
              </>
            )}
        </div>
      )}

      <div role="status">
        {woven && (
          <div style={{ marginTop: 12, padding: '10px 12px', background: '#1f1a12', border: `1px solid ${woven.weave && !woven.weave.isSuccess ? '#7a2a2a' : '#c9a84c'}`, borderRadius: 6 }}>
            <div style={{ color: woven.weave && !woven.weave.isSuccess ? '#c94a4a' : '#e8c96a', fontFamily: 'Georgia, serif', fontWeight: 600 }}>
              {woven.spell.name}{woven.weave && (woven.weave.isSuccess ? ' succeeds' : ' fails')}
            </div>
            {woven.weave?.colors.map(color => (
              <div key={color.color} style={{ ...note, marginTop: 3 }}>{weaveText(color, woven.weave.bonus)} {color.reached >= woven.weave.level ? '✓' : '✗'}</div>
            ))}
            {woven.ending && <div style={{ ...note, marginTop: 5 }}>{woven.ending}</div>}
            {isWaiting && (
              <>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                  <button type="button" disabled={current < woven.spell.level} onClick={() => cast(woven.spell)} style={look(current >= woven.spell.level)}>Cast ({woven.spell.level} mana)</button>
                  {canHang(woven.spell) && <button type="button" disabled={!hooksWithSpell} onClick={hang} style={look(hooksWithSpell)}>Hang</button>}
                  <button type="button" onClick={() => setWoven({ ...woven, ending: 'Let go. No mana spent.' })} style={button}>Let it go</button>
                </div>
                {canHang(woven.spell) && !hooksWithSpell && <div style={{ ...note, marginTop: 6, fontSize: '.8rem' }}>You have no free spell hook.</div>}
              </>
            )}
            {status !== 'live' && (
              <div style={{ ...note, marginTop: 5, fontSize: '.8rem' }}>{status === 'none' ? 'No campaign chosen, so only you can see this.' : "Not connected, so your group can't see this."}</div>
            )}
          </div>
        )}
      </div>

      {spell && (
        <details style={{ ...note, marginTop: 10 }}>
          <summary style={{ cursor: 'pointer' }}>What {spell.name} does</summary>
          <div style={{ marginTop: 6, lineHeight: 1.55 }}>
            <div style={{ fontSize: '.78rem', color: '#7a6a50', marginBottom: 4 }}>Range {spell.range || '-'} · Duration {spell.duration || '-'} · Area {spell.area || '-'}</div>
            {spell.description}
          </div>
        </details>
      )}
    </div>
  )
}
