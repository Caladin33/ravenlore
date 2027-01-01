// Special attacks declared before a melee combat roll.
// Pure functions: they say who can use each attack, what it costs and what it changes.
// The rules come from the skill descriptions in data/martialSkills.json.
import { SHIELD_SLOT } from './combatRoll.js'
import { COMMITTED_STRIKES_WEAPONS } from './damageRoll.js'

export const MAX_PUSH_FEET = 10

// Each mark includes the ones before it
const MARKS = ['none', 'fox', 'serpent', 'tiger', 'heron']
const hasMark = (slot, mark) => MARKS.indexOf(slot.mark) >= MARKS.indexOf(mark)

const QUICK_OR_LIGHT = ['Quick', 'Light']

// "2-Handed only": a Committed Strikes weapon held in both hands, so not a Staff or Polearm
const isTwoHanded = ({ slots, mainIndex, offIndex }) =>
  offIndex === mainIndex && Object.hasOwn(COMMITTED_STRIKES_WEAPONS, slots[mainIndex].name)
const holdsShield = ({ mainIndex, offIndex }) => mainIndex === SHIELD_SLOT || offIndex === SHIELD_SLOT

// cost: actions that don't count towards the combat roll
// fits: which weapons it works with, if each hand is judged by itself
// allows: what has to be held, if it's the same for both hands
// effect: what it changes in the damage roll. See rollTargeting() in damageRoll.js.
const ATTACKS = {
  'Heavy Blow': {
    cost: 1, fits: (slot) => !QUICK_OR_LIGHT.includes(slot.weaponClass),
    effect: (rank) => ({ damage: rank }), summary: (rank) => `+${rank} damage`,
  },
  'Aimed Blow': {
    cost: 1, fits: (slot) => hasMark(slot, 'serpent'),
    effect: (rank) => ({ precision: 2 * rank }), summary: (rank) => `+${2 * rank} Precision, 25 at most`,
  },
  'Knock Back': {
    cost: 1, allows: isTwoHanded, pushes: true,
    effect: () => ({}), summary: () => `Pushes the target 1 foot per MoV, ${MAX_PUSH_FEET} at most`,
  },
  'Shield Rush': {
    cost: 1, allows: holdsShield, pushes: true,
    effect: () => ({}), summary: () => `Pushes the target 1 foot per MoV, ${MAX_PUSH_FEET} at most`,
  },
  'Shield Breaker': {
    cost: 0, allows: isTwoHanded,
    effect: () => ({ noPrecision: true, doubleShield: true }), summary: () => 'Precision 0, double damage to shields',
  },
}

// The special attacks a character knows, sorted by whether they can be used with what is held.
// held: what heldWeapons() returns
// Returns { usable: [{ name, cost, summary, main, offhand }], unusable: [name] }
//   main and offhand: what changes for that hand, or null if its weapon attacks as normal
export function specialAttacks(character, held) {
  const usable = []
  const unusable = []
  const { slots, mainIndex, offIndex } = held
  const offhandAttacks = offIndex !== null && offIndex !== mainIndex && offIndex !== SHIELD_SLOT

  for (const [name, attack] of Object.entries(ATTACKS)) {
    const rank = parseInt(character.martialSkills?.[name]?.rank) || 0
    if (rank < 1) continue
    const works = (slot) => held.canFight && (attack.fits ? attack.fits(slot) : attack.allows(held))
    const main = works(slots[mainIndex]) ? attack.effect(rank) : null
    const offhand = offhandAttacks && works(slots[offIndex]) ? attack.effect(rank) : null
    if (main || offhand) usable.push({ name, cost: attack.cost, summary: attack.summary(rank), main, offhand })
    else unusable.push(name)
  }
  return { usable, unusable }
}

// "pushed back 5 feet", or '' if this attack doesn't push or didn't win
export function pushText(name, mov) {
  const feet = ATTACKS[name]?.pushes ? Math.min(MAX_PUSH_FEET, mov) : 0
  return feet > 0 ? `pushed back ${feet} ${feet === 1 ? 'foot' : 'feet'}, depending on size` : ''
}
