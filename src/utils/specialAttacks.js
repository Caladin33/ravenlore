// Special attacks for combat rolls and shots.
// Pure functions: they say who can use each attack, what it costs and what it changes.
// The rules come from the skill descriptions in data/martialSkills.json.
import { DESPERATE_EVASION, DESPERATE_MOV, FEND_OFF, FEND_OFF_BONUS, SHIELD_SLOT } from './combatRoll.js'
import { COMMITTED_STRIKES_WEAPONS } from './damageRoll.js'
import { AIMED_ACTIONS, AIMED_SHOT, OVERDRAW, RAPID_FIRE, SKY_SHOT, SKY_SHOT_PRECISION } from './rangedRoll.js'

export const MAX_PUSH_FEET = 10

// Each mark includes the ones before it
const MARKS = ['none', 'fox', 'serpent', 'tiger', 'heron']
const RANGED_MARKS = ['none', 'sparrow', 'falcon', 'raven', 'eagle']
const hasMark = (slot, mark, marks = MARKS) => marks.indexOf(slot.mark) >= marks.indexOf(mark)

const QUICK_OR_LIGHT = ['Quick', 'Light']

// "2-Handed only": a Committed Strikes weapon held in both hands, so not a Staff or Polearm
const isTwoHanded = ({ slots, mainIndex, offIndex }) =>
  offIndex === mainIndex && Object.hasOwn(COMMITTED_STRIKES_WEAPONS, slots[mainIndex].name)
const holdsLong = ({ slots, mainIndex, offIndex }) =>
  [mainIndex, offIndex].some(index => /\bLong\b/.test(slots[index]?.weaponClass ?? '')) // can be 'Awkward, Long'
const holdsShield = ({ mainIndex, offIndex }) => mainIndex === SHIELD_SLOT || offIndex === SHIELD_SLOT

// cost: actions that don't count towards the combat roll
// fits: which weapons it works with, if each hand is judged by itself
// allows: what has to be held, if it's the same for both hands
// isDefense: only defends, so there is no damage roll. It can also be used when attacked.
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
  [FEND_OFF]: {
    cost: 0, isDefense: true, allows: (held) => holdsLong(held) || holdsShield(held),
    effect: () => ({}), summary: () => `+${FEND_OFF_BONUS} to the combat roll and Evasion, half MoV if you lose, no damage roll`,
  },
  [DESPERATE_EVASION]: {
    cost: 0, isDefense: true, allows: () => true,
    effect: () => ({}), summary: () => `No combat roll, you lose with a MoV of ${DESPERATE_MOV}`,
  },
}

// These two are Self Improvement skills, but imported characters keep them with the martial ones
const rankOf = (character, name) =>
  parseInt(character.martialSkills?.[name]?.rank) || parseInt(character.selfImprovementSkills?.[name]?.rank) || 0

// Ranged ones. fits: which weapons can use it. What they do is in rangedRoll.js.
const SHOTS = {
  [AIMED_SHOT]: { fits: () => true, summary: () => `Keeps the best three dice. ${AIMED_ACTIONS.min} to ${AIMED_ACTIONS.max} actions, at least two saved from last turn` },
  [RAPID_FIRE]: { fits: () => true, summary: (rank) => `One action and one die, +${rank} to hit` },
  [OVERDRAW]: { fits: (slot) => slot.weaponClass === 'Bow', summary: () => '+1 damage per Hit Surplus, but a 7 can damage the bow' },
  [SKY_SHOT]: {
    fits: (slot) => ['Bow', 'Crossbow'].includes(slot.weaponClass) && hasMark(slot, 'falcon', RANGED_MARKS),
    summary: () => `+${SKY_SHOT_PRECISION} Precision, 25 at most. Counts as one range further, so not at your longest range`,
  },
}

// The special attacks a character knows, sorted by whether they can be used with what is held.
// held: what heldWeapons() returns
// Returns { usable: [{ name, cost, summary, isDefense, main, offhand }], unusable: [name] }
//   main and offhand: what changes for that hand, or null if its weapon attacks as normal
export function specialAttacks(character, held) {
  const usable = []
  const unusable = []
  const { slots, mainIndex, offIndex } = held
  const offhandAttacks = offIndex !== null && offIndex !== mainIndex && offIndex !== SHIELD_SLOT

  for (const [name, attack] of Object.entries(ATTACKS)) {
    const rank = rankOf(character, name)
    if (rank < 1) continue
    const works = (slot) => (held.canFight || name === DESPERATE_EVASION) && (attack.fits ? attack.fits(slot) : attack.allows(held))
    const main = works(slots[mainIndex]) ? attack.effect(rank) : null
    const offhand = offhandAttacks && works(slots[offIndex]) ? attack.effect(rank) : null
    if (main || offhand) usable.push({ name, cost: attack.cost, summary: attack.summary(rank), isDefense: attack.isDefense === true, main, offhand })
    else unusable.push(name)
  }
  return { usable, unusable }
}

// The same for shots: { usable: [{ name, summary, rank, weapons (the ones it works with) }], unusable: [name] }
export function rangedSpecials(character, held) {
  const known = Object.entries(SHOTS).map(([name, { fits, summary }]) => {
    const rank = rankOf(character, name)
    return { name, summary: summary(rank), rank, weapons: held.ranged.filter(fits) }
  }).filter(({ rank }) => rank > 0)
  return {
    usable: known.filter(({ weapons }) => weapons.length > 0),
    unusable: known.filter(({ weapons }) => weapons.length === 0).map(({ name }) => name),
  }
}

// What a character can use when they are attacked: [{ name, summary }]
// held: { slots, mainIndex, offIndex }
export function defenseTactics(character, held) {
  return Object.entries(ATTACKS)
    .filter(([name, attack]) => attack.isDefense && rankOf(character, name) > 0 && attack.allows(held))
    .map(([name, attack]) => ({ name, summary: attack.summary() }))
}

// "pushed back 5 feet", or '' if this attack doesn't push or didn't win
export function pushText(name, mov) {
  const feet = ATTACKS[name]?.pushes ? Math.min(MAX_PUSH_FEET, mov) : 0
  return feet > 0 ? `pushed back ${feet} ${feet === 1 ? 'foot' : 'feet'}, depending on size` : ''
}
