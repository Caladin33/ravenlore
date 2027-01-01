import { useState } from 'react'
import { heldWeapons } from '../utils/equipment'
import CombatRoller from './CombatRoller'
import RangedRoller from './RangedRoller'
import RollFeed from './RollFeed'

const choiceButton = {
  flex: '1 1 130px', padding: '10px 12px', borderRadius: 5, fontFamily: 'Georgia, serif', fontSize: '.95rem', letterSpacing: '.06em',
}
const buttonLook = (isActive, isOpen) => ({
  background: isOpen ? 'rgba(201,168,76,.3)' : isActive ? 'rgba(201,168,76,.12)' : 'var(--bg2)',
  border: `1px solid ${isActive ? 'var(--gold)' : 'var(--border)'}`,
  color: isActive ? 'var(--gold2)' : 'var(--text3)',
  cursor: isActive ? 'pointer' : 'not-allowed',
})

// The attacks open to a character with what they have equipped, and the campaign's rolls
// ferocity: { active, level }, set in the Equip area
export default function AttackPanel({ character, stats, ferocity }) {
  const [choice, setChoice] = useState(null) // 'combat' | 'ranged' | null
  const [targetChoice, setTargetChoice] = useState({ id: '', custom: null, isExtra: false })

  const held = heldWeapons(character, stats)
  const attacks = [
    { key: 'combat', name: 'Combat', isActive: held.isSet && held.canFight },
    { key: 'ranged', name: 'Ranged Attack', isActive: held.isSet && held.ranged.length > 0 },
    { key: 'special', name: 'Special Attack', isActive: false, title: 'Special attacks aren\'t ready yet' },
  ]
  const open = attacks.find(({ key, isActive }) => key === choice && isActive)?.key ?? null
  // Changing weapons, stance or form starts the attack again
  const loadout = JSON.stringify([character.equipped, character.activeForm, character.armor?.shield?.type])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          {attacks.map(({ key, name, isActive, title }) => (
            <button key={key} type="button" disabled={!isActive} title={title} aria-expanded={open === key}
              onClick={() => setChoice(open === key ? null : key)} style={{ ...choiceButton, ...buttonLook(isActive, open === key) }}>{name}</button>
          ))}
        </div>
        {!held.isSet && (
          <div style={{ marginTop: 6, fontFamily: 'Georgia, serif', fontSize: '.8rem', color: 'var(--text3)' }}>Equip your weapons above before you attack.</div>
        )}
      </div>
      {open === 'combat' && (
        <CombatRoller key={loadout} character={character} stats={stats} held={held} ferocity={ferocity}
          targetChoice={targetChoice} onTargetChoice={setTargetChoice} />
      )}
      {open === 'ranged' && (
        <RangedRoller key={loadout} character={character} held={held} targetChoice={targetChoice} onTargetChoice={setTargetChoice} />
      )}
      <RollFeed campaignId={character.campaignId} />
    </div>
  )
}
