import { useState } from 'react'
import { heldWeapons } from '../utils/equipment'
import { movementAttacks, rangedSpecials, specialAttacks } from '../utils/specialAttacks'
import CombatRoller from './CombatRoller'
import MovementAttack from './MovementAttack'
import RangedRoller from './RangedRoller'
import RollFeed from './RollFeed'

const choiceButton = {
  flex: '1 1 130px', padding: '10px 12px', borderRadius: 5, fontFamily: 'Georgia, serif', fontSize: '.95rem', letterSpacing: '.06em',
}
const hint = { marginTop: 6, fontFamily: 'Georgia, serif', fontSize: '.8rem', color: 'var(--text3)' }
const buttonLook = (isActive, isOpen) => ({
  background: isOpen ? 'rgba(201,168,76,.3)' : isActive ? 'rgba(201,168,76,.12)' : 'var(--bg2)',
  border: `1px solid ${isActive ? 'var(--gold)' : 'var(--border)'}`,
  color: isActive ? 'var(--gold2)' : 'var(--text3)',
  cursor: isActive ? 'pointer' : 'not-allowed',
})

// The attacks open to a character with what they have equipped, and the campaign's rolls
// ferocity: { active, level }, set in the Equip area
export default function AttackPanel({ character, stats, ferocity }) {
  const [choice, setChoice] = useState(null) // 'combat' | 'ranged' | 'special' | null
  const [specialName, setSpecialName] = useState(null)
  const [targetChoice, setTargetChoice] = useState({ id: '', custom: null, isExtra: false })

  // The last movement attack that cost an action, until the next combat roll
  const [spent, setSpent] = useState(null) // { name, cost }

  const held = heldWeapons(character, stats)
  const melee = specialAttacks(character, held)
  const shots = rangedSpecials(character, held)
  const moves = movementAttacks(character, stats, held)
  const usable = [...moves.usable, ...melee.usable, ...shots.usable]
  const unusable = [...moves.unusable, ...melee.unusable, ...shots.unusable]
  const groups = [
    { title: 'At the end of your movement', names: moves.usable }, { title: 'With the combat roll', names: melee.usable }, { title: 'Ranged', names: shots.usable },
  ].filter(({ names }) => names.length > 0)
  const attacks = [
    { key: 'combat', name: 'Combat', isActive: held.isSet && held.canFight },
    { key: 'ranged', name: 'Ranged Attack', isActive: held.isSet && held.ranged.length > 0 },
    { key: 'special', name: 'Special Attack', isActive: held.isSet && usable.length > 0 },
  ]
  const open = attacks.find(({ key, isActive }) => key === choice && isActive)?.key ?? null
  const special = open === 'special' ? usable.find(({ name }) => name === specialName) ?? null : null
  const move = moves.usable.find(attack => attack === special) ?? null
  // Changing weapons, stance or form starts the attack again
  const loadout = JSON.stringify([character.equipped, character.activeForm, character.armor?.shield?.type])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          {attacks.map(({ key, name, isActive }) => (
            <button key={key} type="button" disabled={!isActive} aria-expanded={open === key}
              onClick={() => setChoice(open === key ? null : key)} style={{ ...choiceButton, ...buttonLook(isActive, open === key) }}>{name}</button>
          ))}
        </div>
        {!held.isSet && (
          <div style={hint}>Equip your weapons above before you attack.</div>
        )}
        {open === 'special' && (
          <div role="group" aria-label="Special attacks" style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 10 }}>
            {groups.flatMap(({ title, names }) => [
              groups.length > 1 && <div key={title} style={{ ...hint, marginTop: 2 }}>{title}</div>,
              ...names.map(({ name, cost, summary }) => (
              <button key={name} type="button" aria-pressed={special?.name === name} onClick={() => setSpecialName(name)}
                style={{ ...choiceButton, ...buttonLook(true, special?.name === name), flex: 'none', textAlign: 'left', letterSpacing: 0 }}>
                {name}
                <span style={{ color: 'var(--text2)', fontSize: '.82rem' }}> · {summary}{cost !== undefined && ` · ${cost === 0 ? 'free' : `costs ${cost} action${cost === 1 ? '' : 's'}`}`}</span>
              </button>
              )),
            ])}
          </div>
        )}
        {held.isSet && unusable.length > 0 && (open === 'special' || usable.length === 0) && (
          <div style={hint}>Can't be used with what you have equipped: {unusable.join(', ')}.</div>
        )}
      </div>
      {open === 'combat' && (
        <CombatRoller key={loadout} character={character} stats={stats} held={held} ferocity={ferocity} spent={spent} onRolled={() => setSpent(null)}
          targetChoice={targetChoice} onTargetChoice={setTargetChoice} />
      )}
      {special && shots.usable.includes(special) && (
        <RangedRoller key={`${special.name} ${loadout}`} character={character} held={held} special={special} targetChoice={targetChoice} onTargetChoice={setTargetChoice} />
      )}
      {move && (
        <MovementAttack key={`${move.name} ${loadout}`} character={character} stats={stats} held={held} ferocity={ferocity} move={move}
          targetChoice={targetChoice} onTargetChoice={setTargetChoice} onUsed={() => { if (move.cost > 0) setSpent({ name: move.name, cost: move.cost }) }} />
      )}
      {special && melee.usable.includes(special) && (
        <CombatRoller key={`${special.name} ${loadout}`} character={character} stats={stats} held={held} ferocity={ferocity} special={special} spent={spent} onRolled={() => setSpent(null)}
          targetChoice={targetChoice} onTargetChoice={setTargetChoice} />
      )}
      {open === 'ranged' && (
        <RangedRoller key={loadout} character={character} held={held} targetChoice={targetChoice} onTargetChoice={setTargetChoice} />
      )}
      <RollFeed campaignId={character.campaignId} />
    </div>
  )
}
