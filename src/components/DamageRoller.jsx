import { useState } from 'react'
import { SHIELD_SLOT } from '../utils/combatRoll'
import { LOCATIONS, carriedOver, damageText, locationText, outcomeLines, parseDamage } from '../utils/damageRoll'
import { pickD20, pickPart, replayDamage, targetingChoices } from '../utils/gmAdjust'
import { useCampaignRolls } from '../utils/campaignRolls'
import { pushText } from '../utils/specialAttacks'

// ── STYLES ────────────────────────────────────────────────────────────────────
const label = {
  fontSize: '.58rem', letterSpacing: '.18em', color: 'var(--text3)',
  textTransform: 'uppercase', marginBottom: 4, display: 'block',
}
const field = {
  width: '100%', background: 'var(--bg2)', border: '1px solid var(--border)', color: 'var(--text)',
  borderRadius: 4, padding: '7px 8px', fontFamily: 'Georgia, serif', fontSize: '.9rem',
}
const smallButton = {
  padding: '7px 12px', background: 'none', border: '1px solid var(--border)', color: 'var(--gold2)',
  borderRadius: 4, cursor: 'pointer', fontFamily: 'Georgia, serif', fontSize: '.85rem',
}
const problemText = { marginTop: 6, fontSize: '.8rem', color: '#c94a4a' }

// The macro's colours: hotter as more HP is lost
function hpColor(hpLost) {
  if (hpLost >= 8) return '#ff3b3b'
  if (hpLost >= 5) return '#ff6b3d'
  if (hpLost >= 3) return '#ff9f43'
  return '#ffd166'
}

// ── RESULT ────────────────────────────────────────────────────────────────────
// One hand's result. `before` is the offhand, when it went first.
// compact: the smaller version used in the roll feed. marginName: see damageText()
// title: replaces "Main Hand"
export function DamageHand({ hand, before, targetName, compact = false, marginName, title }) {
  const notes = before ? carriedOver(before, hand) : []
  const critSources = [
    hand.crits.rolled > 0 && `${hand.crits.rolled} rolled`,
    hand.crits.rear > 0 && `${hand.crits.rear} from the rear`,
    hand.crits.location > 0 && `${hand.crits.location} from targeting`,
  ].filter(Boolean)

  return (
    <div style={compact ? { marginTop: 4 } : {
      flex: '1 1 220px', minWidth: 0, background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 6, padding: '10px 12px',
    }}>
      {!compact && <span style={label}>{title ?? (hand.hand === 'main' ? 'Main Hand' : 'Offhand (first)')}</span>}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10 }}>
        <span style={{ minWidth: 0, overflowWrap: 'anywhere', ...(compact ? {} : { color: 'var(--gold2)', fontWeight: 600 }) }}>
          {hand.label}{compact && hand.hand === 'offhand' ? ' (offhand)' : ''}
        </span>
        <span style={{ flexShrink: 0, color: 'var(--gold2)', fontWeight: 600 }}>{locationText(hand)}</span>
      </div>
      <div style={{ fontSize: '.78rem', color: 'var(--text3)', overflowWrap: 'anywhere', lineHeight: 1.5 }}>
        <div>Targeting {hand.targeting} (d20: {hand.d20}, Precision {hand.precision}, Evasion {hand.evasion})</div>
        {hand.place !== 'evaded' && <div>Damage {hand.damage.total}: {damageText(hand, marginName)}</div>}
        {!compact && hand.place !== 'evaded' && critSources.length > 0 && <div>Crits: {critSources.join(', ')}</div>}
        {notes.length > 0 && <div style={{ color: 'var(--text2)' }}>After the offhand: {notes.join(', ')}</div>}
      </div>
      {hand.outcome && outcomeLines(hand, targetName).map(({ tone, text }) => (
        <div key={text} style={{
          overflowWrap: 'anywhere',
          ...(tone === 'hp' ? { color: hpColor(hand.hpLost), fontWeight: 700, fontSize: compact ? '.9rem' : '1.05rem' }
            : tone === 'none' ? { color: '#9ad0ec', fontWeight: 700 }
              : { color: 'var(--text2)', fontSize: '.82rem' }),
        }}>{text}</div>
      ))}
    </div>
  )
}

// A roll only the GM can see until it is shared. children: ways to change it
export function HeldBox({ canShare = true, onShare, children }) {
  return (
    <div style={{ marginTop: 10, padding: '10px 12px', border: '1px dashed var(--gold)', borderRadius: 6 }}>
      <div role="status" style={{ marginBottom: 8, color: 'var(--gold2)', fontSize: '.9rem' }}>Not shared yet. Only you can see this.</div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>{children}</div>
      <button type="button" onClick={onShare} disabled={!canShare}
        style={{ ...smallButton, border: '1px solid var(--gold)', ...(canShare ? {} : { cursor: 'not-allowed', opacity: .5 }) }}>Share With Players</button>
    </div>
  )
}

// ── ROLLER ────────────────────────────────────────────────────────────────────

// Boxes hold text while typing. Returns null if it isn't a whole number in range.
function parseWhole(text, min, max) {
  const value = /^-?\d{1,4}$/.test(text.trim()) ? Number(text) : NaN
  return value >= min && value <= max ? value : null
}

function NumberField({ name, value, invalid, onChange, min }) {
  return (
    <label style={{ flex: '1 1 84px' }}>
      <span style={label}>{name}</span>
      <input type="number" step="1" min={min} value={value} aria-invalid={invalid} onChange={e => onChange(e.target.value)}
        style={{ ...field, ...(invalid ? { border: '1px solid #c94a4a' } : {}) }} />
    </label>
  )
}

function missingDamage(slot) {
  try { parseDamage(slot.formDamage ?? slot.damageDie); return false }
  catch { return true }
}

// The target, weapons, stance and Ferocity come from the combat roller above it.
// hit: { mov, main, offhand } as typed, filled in by the last combat roll
// special: a special attack that changes the damage, from specialAttacks(), or null
// prepareTarget: optional. Runs when Roll Damage is pressed and returns the target to
//   use, or null to stop. For targets that must be loaded again first.
// onFinished: optional. Gets each finished roll: { target, characterId, mov, rear, hands }
// checkFirst: optional, for the GM. Finished rolls wait for Share, and the GM can choose where they land.
// note: something the player should know about the MoV, or ''
export default function DamageRoller({
  character, stats, target, prepareTarget, onFinished, checkFirst = false, note, slots, mainIndex, offIndex, waveRank, stoneRank, ferocityLevel, levelMissing, special = null, hit, onHitChange,
}) {
  const { shareDamage } = useCampaignRolls(character.campaignId)
  const [rear, setRear] = useState(false)
  const [extra, setExtra] = useState('0')
  const [isPreparing, setIsPreparing] = useState(false)
  const [attack, setAttack] = useState(null) // the last damage roll: what replayDamage() takes and returns, and who it was against

  const isDual = offIndex !== null && offIndex !== mainIndex && offIndex !== SHIELD_SLOT
  const attacking = [mainIndex, isDual ? offIndex : null].filter(index => index !== null).map(index => slots[index])
  const noDamage = attacking.find(missingDamage)

  const mov = parseWhole(hit.mov, 0, 999)
  const mainCrits = parseWhole(hit.main, 0, 99)
  const offCrits = isDual ? parseWhole(hit.offhand, 0, 99) : 0
  const extraDamage = extra.trim() === '' ? 0 : parseWhole(extra, -999, 999)
  const waiting = attack?.progress.waiting ?? null

  // The first thing standing in the way of a roll
  const problem = mainIndex === null ? 'Choose a main hand weapon.'
    : noDamage ? `${stats.activeForm && noDamage.name === 'Unarmed' ? stats.activeForm : noDamage.slotLabel || noDamage.name} has no attack damage, so it can't roll damage.`
      : levelMissing ? 'Enter a Ferocity spell level of 1 or more.'
        : waiting ? 'Pick a body part to finish this attack.'
          : !target ? 'Choose a target above.'
            : hit.mov.trim() === '' ? 'Enter the Margin of Victory.'
              : [mov, mainCrits, offCrits, extraDamage].includes(null) ? 'Numbers outlined in red must be whole numbers in range.'
                : ''

  // next: the last roll with changes to setup, rolled or isHeld (waiting for the GM to share it)
  const update = (next) => {
    const { setup, isHeld } = next
    const replayed = replayDamage(setup, next.rolled)
    setAttack({ ...next, ...replayed })
    if (replayed.progress.waiting || isHeld) return
    const result = { target: setup.target.name, mov: setup.mov, rear: setup.rear, special: setup.special?.name ?? null, hands: replayed.progress.results }
    shareDamage(character.name, result)
    onFinished?.({ ...result, characterId: setup.target.characterId ?? null })
  }
  const handleRoll = async () => {
    let against = target
    if (prepareTarget) {
      setIsPreparing(true)
      try { against = await prepareTarget() }
      finally { setIsPreparing(false) }
      if (!against) return
    }
    const setup = {
      slots, mainIndex, offIndex, target: against, mov, mainCrits, offCrits, rear, waveRank, stoneRank, extraDamage, ferocityLevel, special,
      hasBackstab: (parseInt(character.martialSkills?.Backstab?.rank) || 0) > 0,
      damageBonus: stats.damageBonus,
      hasCommittedStrikes: stats.committedStrikesRank > 0,
      hasForm: Boolean(stats.activeForm),
    }
    update({ setup, rolled: {}, isHeld: checkFirst })
  }
  const pick = (location) => update({ ...attack, rolled: pickPart(attack.rolled, waiting.hand, location) })

  return (
    <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--border)' }}>
      <span style={{ ...label, color: 'var(--gold)', letterSpacing: '.2em', fontSize: '.65rem', marginBottom: 10 }}>Melee Damage Roll</span>

      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 12 }}>
        <label style={{ flex: '1 1 84px' }}>
          <span style={label}>Attack From</span>
          <select value={rear ? 'rear' : 'front'} onChange={e => setRear(e.target.value === 'rear')} style={field}>
            <option value="front">Front</option>
            <option value="rear">Rear</option>
          </select>
        </label>
        <NumberField name={isDual ? 'Best MoV' : 'MoV'} min="0" value={hit.mov} invalid={hit.mov.trim() !== '' && mov === null} onChange={text => onHitChange({ mov: text })} />
        <NumberField name={isDual ? 'Main Crits' : 'Crits'} min="0" value={hit.main} invalid={mainCrits === null} onChange={text => onHitChange({ main: text })} />
        {isDual && <NumberField name="Offhand Crits" min="0" value={hit.offhand} invalid={offCrits === null} onChange={text => onHitChange({ offhand: text })} />}
        <NumberField name="Extra Damage" value={extra} invalid={extraDamage === null} onChange={setExtra} />
      </div>

      {note && <div style={{ marginBottom: 10, fontSize: '.85rem', color: 'var(--gold2)', overflowWrap: 'anywhere' }}>{note}</div>}

      <button onClick={handleRoll} disabled={problem !== '' || isPreparing} style={{
        width: '100%', padding: '10px 20px', borderRadius: 5, fontFamily: 'Georgia, serif', fontSize: '1rem', letterSpacing: '.08em',
        background: problem ? 'var(--bg2)' : 'rgba(201,168,76,.15)',
        border: `1px solid ${problem ? 'var(--border)' : 'var(--gold)'}`,
        color: problem ? 'var(--text3)' : 'var(--gold2)',
        cursor: problem ? 'not-allowed' : 'pointer',
      }}>{isPreparing ? 'Rolling…' : 'Roll Damage'}</button>
      {problem && <div style={problem.startsWith('Numbers') || noDamage ? problemText : { ...problemText, color: 'var(--text3)' }}>{problem}</div>}

      {attack && (
        <div aria-live="polite" style={{ marginTop: 14 }}>
          <div style={{ marginBottom: 8, fontSize: '.85rem', color: 'var(--text2)', overflowWrap: 'anywhere' }}>
            Against {attack.setup.target.name}{attack.setup.rear ? ', from the rear' : ''} · MoV {attack.setup.mov}{attack.setup.special && ` · ${attack.setup.special.name}`}
            {pushText(attack.setup.special?.name, attack.setup.mov) && `: ${pushText(attack.setup.special.name, attack.setup.mov)}`}
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {attack.progress.results.map((hand, i) => (
              <DamageHand key={hand.hand} hand={hand} before={attack.progress.results[i - 1]} targetName={attack.setup.target.name} />
            ))}
            {waiting && <DamageHand hand={waiting} before={attack.progress.results[0]} targetName={attack.setup.target.name} />}
          </div>
          {waiting && (
            <div style={{ marginTop: 10, padding: '10px 12px', border: '1px solid var(--gold)', borderRadius: 6 }}>
              <div style={{ marginBottom: 8, color: 'var(--gold2)', fontSize: '.9rem' }}>
                {waiting.label} can hit anywhere. Pick a body part:
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {Object.entries(LOCATIONS).map(([key, name]) => (
                  <button key={key} type="button" onClick={() => pick(key)} style={smallButton}>{name}</button>
                ))}
              </div>
            </div>
          )}
          {attack.isHeld && (
            <HeldBox canShare={!waiting} onShare={() => update({ ...attack, isHeld: false })}>
              {[...attack.progress.results, waiting].filter(Boolean).map(({ hand, label: weapon, d20 }) => (
                <label key={hand} style={{ flex: '1 1 200px', minWidth: 0 }}>
                  <span style={label}>{weapon}: targeting d20</span>
                  <select value={d20} style={field}
                    onChange={e => update({ ...attack, rolled: pickD20(attack.rolled, hand, Number(e.target.value)) })}>
                    {targetingChoices(attack.setup, attack.rolled, hand).map(choice => (
                      <option key={choice.d20} value={choice.d20}>
                        {choice.d20}: {choice.text}{choice.d20 === attack.rolled[hand].first ? ' (rolled)' : ''}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </HeldBox>
          )}
        </div>
      )}
    </div>
  )
}
