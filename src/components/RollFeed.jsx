import { useState } from 'react'
import spells from '../data/spells.json'
import { useCampaignRolls } from '../utils/campaignRolls'
import { advantageText, checkText } from '../utils/checkRoll'
import { actionsText as weaveActions, manaText, weaveText } from '../utils/spellRoll'
import { overdrawText } from '../utils/rangedRoll'
import { attackCheck, moveText, pushText } from '../utils/specialAttacks'
import { DamageHand } from './DamageRoller'

const STATUS = {
  connecting: { text: 'Connecting…', color: 'var(--text3)' },
  live: { text: '● Live', color: '#4a9e4a' },
  offline: { text: 'Not connected', color: '#c94a4a' },
}
const DELIVERY = {
  sending: { text: 'sending…', color: 'var(--text3)' },
  failed: { text: 'not shared', color: '#c94a4a' },
}
const label = {
  fontSize: '.58rem', letterSpacing: '.18em', color: 'var(--gold)', textTransform: 'uppercase',
}
const box = {
  background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 6,
  padding: '10px 12px', fontFamily: 'Georgia, serif', fontSize: '.85rem', color: 'var(--text2)',
}

function FeedHand({ hand }) {
  const kept = hand.dice.filter(die => die.kept).map(die => die.value)
  return (
    <div style={{ display: 'flex', gap: 10, justifyContent: 'space-between', alignItems: 'baseline' }}>
      <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
        {hand.label}{hand.hand === 'offhand' ? ' (offhand)' : ''}
        <span style={{ color: 'var(--text3)', fontSize: '.78rem' }}>
          {' '}{hand.combatDie}: {kept.join(' + ') || '0'} + {hand.expertise}{hand.bonus > 0 && ` + ${hand.bonus}`}
        </span>
      </span>
      <span style={{ flexShrink: 0, color: 'var(--gold2)', fontWeight: 600 }}>
        {hand.isCrit && <span style={{ fontSize: '.7rem', letterSpacing: '.1em', marginRight: 8 }}>CRITICAL HIT</span>}
        {hand.total}
      </span>
    </div>
  )
}

// A shot's hit roll, then its damage
function FeedShot({ shot }) {
  const kept = shot.dice.filter(die => die.kept).map(die => die.value)
  return (
    <>
      <div style={{ display: 'flex', gap: 10, justifyContent: 'space-between', alignItems: 'baseline' }}>
        <span style={{ minWidth: 0, overflowWrap: 'anywhere', color: 'var(--text3)', fontSize: '.78rem' }}>
          {shot.combatDie}: {kept.join(' + ')} {shot.expertise < 0 ? '-' : '+'} {Math.abs(shot.expertise)}{shot.bonus > 0 && ` + ${shot.bonus}`}
          {' · '}{shot.penalty < 0 ? `Bonus ${-shot.penalty}` : `Penalty ${shot.penalty}`}{shot.windPenalty > 0 ? ` · Wind ${shot.windPenalty}` : ''}
        </span>
        <span style={{ flexShrink: 0, fontWeight: 700, color: shot.isHit ? '#5cb85c' : '#ff6b5e' }}>
          {shot.isHit && shot.isCrit && <span style={{ fontSize: '.7rem', letterSpacing: '.1em', marginRight: 8, color: 'var(--gold2)' }}>CRITICAL HIT</span>}
          {shot.isHit ? `Hit Surplus ${shot.surplus}` : `Miss (${shot.surplus})`}
        </span>
      </div>
      {shot.hands.map(hand => <DamageHand key={hand.hand} hand={hand} targetName={shot.target} marginName="Hit Surplus" compact />)}
      {overdrawText(shot) && <div style={{ color: '#ff9f43' }}>{overdrawText(shot)}</div>}
    </>
  )
}

// One line of working, with its result on the right
function FeedTotal({ text, total }) {
  return (
    <div style={{ display: 'flex', gap: 10, justifyContent: 'space-between', alignItems: 'baseline' }}>
      <span style={{ minWidth: 0, overflowWrap: 'anywhere', color: 'var(--text3)', fontSize: '.78rem' }}>
        {text}
      </span>
      <span style={{ flexShrink: 0, color: 'var(--gold2)', fontWeight: 600 }}>{total}</span>
    </div>
  )
}

// An attack at the end of movement: what happened to each target
function FeedMove({ move }) {
  return move.results.map(({ target, rear, isAvoided, hands }, index) => (
    <div key={index}>
      {move.results.length > 1 && (
        <div style={{ marginTop: 5, fontSize: '.78rem', color: 'var(--text)', overflowWrap: 'anywhere' }}>{target}{rear ? ', from the rear' : ''}</div>
      )}
      {hands.map((hand, i) => <DamageHand key={hand.hand} hand={hand} before={hands[i - 1]} targetName={target} compact />)}
      {isAvoided && <div style={{ color: '#9ad0ec', fontWeight: 700, overflowWrap: 'anywhere' }}>{target} passes the {attackCheck(move.attack).name} and avoids it</div>}
    </div>
  ))
}

// " · 3 actions · Fend Off", with no actions if they didn't roll
const actionsText = ({ actions, hands, tactic }) => [
  hands.length > 0 && `${actions} action${actions === 1 ? '' : 's'}`, tactic ?? (hands.length === 0 && 'no roll'),
].filter(Boolean).map(text => ` · ${text}`).join('')

// The target's side of an opposed roll, then who won
function FeedDefender({ roll }) {
  const { defender, target, mov, winner, isHalved, character } = roll
  return (
    <>
      <div style={{ marginTop: 3, fontSize: '.75rem', color: 'var(--text3)', overflowWrap: 'anywhere' }}>
        {target}{actionsText(defender)}
      </div>
      {defender.hands.map(hand => <FeedHand key={hand.hand} hand={hand} />)}
      <div style={{ marginTop: 3, fontWeight: 700, overflowWrap: 'anywhere', color: winner === 'attacker' ? '#5cb85c' : winner === 'defender' ? '#ff6b5e' : 'var(--gold2)' }}>
        MoV {mov > 0 ? `+${mov}` : mov} · {winner === null ? 'Tie' : `${winner === 'attacker' ? character : target} wins`}{isHalved && ' (halved)'}
      </div>
      {pushText(roll.special?.name, mov) && <div style={{ color: 'var(--gold2)', overflowWrap: 'anywhere' }}>{target} is {pushText(roll.special.name, mov)}</div>}
    </>
  )
}

function FeedTime({ roll }) {
  return (
    <>
      <span>{new Date(roll.receivedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>
      {DELIVERY[roll.delivery] && <span style={{ color: DELIVERY[roll.delivery].color }}>{DELIVERY[roll.delivery].text}</span>}
    </>
  )
}

const SPELL_VERBS = { weave: 'weaves', cast: 'casts', hang: 'hangs', trigger: 'triggers' }

// "Kara weaves Fireball". Clicking the spell shows what it does.
function FeedSpell({ roll }) {
  const [isOpen, setIsOpen] = useState(false)
  const spell = spells.find(({ id }) => id === roll.spellId)
  const { weave } = roll
  return (
    <div style={{ borderTop: '1px solid var(--border)', padding: '7px 4px 7px 0' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', columnGap: 10, alignItems: 'baseline', fontSize: '.75rem', color: 'var(--text3)' }}>
        <span style={{ color: 'var(--text2)', fontSize: '.85rem', overflowWrap: 'anywhere', minWidth: 0 }}>
          <span style={{ color: 'var(--text)' }}>{roll.character}</span> {SPELL_VERBS[roll.action]}{' '}
          <button type="button" aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)} style={{
            background: 'none', border: 'none', borderBottom: '1px dotted currentColor', padding: 0, color: 'var(--gold2)', cursor: 'pointer', font: 'inherit', textAlign: 'left',
          }}>{spell.name}</button>
        </span>
        <span>level {spell.level}</span>
        {weave && <span>{weaveActions(weave)}</span>}
        <FeedTime roll={roll} />
      </div>
      {weave && (
        <div style={{ display: 'flex', gap: 10, justifyContent: 'space-between', alignItems: 'baseline' }}>
          <span style={{ minWidth: 0, overflowWrap: 'anywhere', color: 'var(--text3)', fontSize: '.78rem' }}>
            {weave.colors.map(color => weaveText(color, weave.bonus)).join(' · ')}
          </span>
          <span style={{ flexShrink: 0, color: weave.isSuccess ? '#6abf6a' : '#c94a4a', fontWeight: 600 }}>{weave.isSuccess ? 'Succeeds' : 'Fails'}</span>
        </div>
      )}
      {isOpen && (
        <div style={{ margin: '6px 0 2px', padding: '8px 10px', background: 'var(--bg2)', borderRadius: 4, fontSize: '.82rem', lineHeight: 1.5, color: 'var(--text2)' }}>
          <div style={{ color: 'var(--text3)', fontSize: '.75rem', marginBottom: 4 }}>{spell.school} · Range {spell.range || '-'} · Duration {spell.duration || '-'} · Area {spell.area || '-'}</div>
          {spell.description}
        </div>
      )}
    </div>
  )
}

// "Kara equips Sword and Small Shield"
function FeedReport({ report }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', columnGap: 10, alignItems: 'baseline', borderTop: '1px solid var(--border)', padding: '7px 4px 7px 0', fontSize: '.75rem', color: 'var(--text3)' }}>
      <span style={{ color: 'var(--text2)', fontSize: '.85rem', overflowWrap: 'anywhere', minWidth: 0 }}>
        <span style={{ color: 'var(--text)' }}>{report.character}</span> {report.text}
      </span>
      <FeedTime roll={report} />
    </div>
  )
}

export default function RollFeed({ campaignId, title = 'Campaign Rolls' }) {
  const { rolls, status } = useCampaignRolls(campaignId)

  if (status === 'none') {
    return <div style={{ ...box, color: 'var(--text3)' }}>No campaign chosen, so rolls stay on this screen. You can pick one in Bio.</div>
  }

  return (
    <div style={box}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, marginBottom: 6 }}>
        <span style={label}>{title}</span>
        <span role="status" style={{ fontSize: '.75rem', color: STATUS[status].color }}>{STATUS[status].text}</span>
      </div>
      {rolls.length === 0
        ? <div style={{ color: 'var(--text3)' }}>No rolls yet.</div>
        : (
          <div style={{ maxHeight: 260, overflowY: 'auto' }}>
            {rolls.map(roll => (roll.kind === 'equip' ? <FeedReport key={roll.id} report={roll} /> : roll.kind === 'spell' ? <FeedSpell key={roll.id} roll={roll} /> : (
              <div key={roll.id} style={{ borderTop: '1px solid var(--border)', padding: '7px 4px 7px 0' }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', columnGap: 10, alignItems: 'baseline', fontSize: '.75rem', color: 'var(--text3)' }}>
                  <span style={{ color: 'var(--text)', fontSize: '.88rem', overflowWrap: 'anywhere' }}>{roll.character}</span>
                  {roll.kind === 'shot' ? (
                    <>
                      <span style={{ overflowWrap: 'anywhere' }}>shoots {roll.label} at {roll.target}{roll.rear ? ', from the rear' : ''}{roll.special && ` (${roll.special})`}</span>
                      <span>{roll.dice.length} action{roll.dice.length === 1 ? '' : 's'}</span>
                    </>
                  ) : roll.kind === 'check' ? (
                    <span style={{ overflowWrap: 'anywhere' }}>{roll.check.name} check</span>
                  ) : roll.kind === 'mana' ? (
                    <span>generates mana</span>
                  ) : roll.kind === 'move' ? (
                    <>
                      <span style={{ overflowWrap: 'anywhere' }}>{moveText(roll.attack, roll.results.map(({ target }) => target))}{roll.results.length === 1 && roll.results[0].rear ? ', from the rear' : ''} ({roll.attack})</span>
                      {roll.cost > 0 && <span>{roll.cost} action</span>}
                    </>
                  ) : roll.kind === 'damage' ? (
                    <>
                      <span style={{ overflowWrap: 'anywhere' }}>damage to {roll.target}{roll.rear ? ', from the rear' : ''}</span>
                      <span>MoV {roll.mov}</span>
                      {roll.special && <span>{roll.special}</span>}
                    </>
                  ) : (
                    <>
                      {roll.target && <span style={{ overflowWrap: 'anywhere' }}>vs {roll.target}{roll.isExtra ? ' (extra attacker)' : ''}</span>}
                      <span>
                        {actionsText(roll).slice(3)}
                        {roll.special && (roll.special.cost > 0 ? `, plus ${roll.special.cost} for ${roll.special.name}` : ` · ${roll.special.name}`)}
                      </span>
                      {roll.waveBonus > 0 && <span>Wave +{roll.waveBonus}</span>}
                      {roll.ferocityLevel !== null && <span>Ferocity {roll.ferocityLevel}</span>}
                    </>
                  )}
                  <FeedTime roll={roll} />
                </div>
                {roll.kind === 'shot' ? <FeedShot shot={roll} /> : roll.kind === 'move' ? <FeedMove move={roll} /> : roll.kind === 'check' ? <FeedTotal text={[checkText(roll.check), advantageText(roll.check)].filter(Boolean).join(' · ')} total={roll.check.total} />
                  : roll.kind === 'mana' ? <FeedTotal text={manaText(roll.mana)} total={roll.mana.total} /> : roll.hands.map((hand, i) => (roll.kind === 'damage'
                  ? <DamageHand key={hand.hand} hand={hand} before={roll.hands[i - 1]} targetName={roll.target} compact />
                  : <FeedHand key={hand.hand} hand={hand} />))}
                {roll.defender && <FeedDefender roll={roll} />}
              </div>
            )))}
          </div>
        )}
    </div>
  )
}
