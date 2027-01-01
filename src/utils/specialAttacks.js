// Special attacks for combat rolls, shots and the end of movement.
// Pure functions: they say who can use each attack, what it costs and what it changes.
// The rules come from the skill descriptions in data/martialSkills.json.
import { DESPERATE_EVASION, DESPERATE_MOV, FEND_OFF, FEND_OFF_BONUS, SHIELD_SLOT } from './combatRoll.js'
import { COMMITTED_STRIKES_WEAPONS, cleanDamageRoll } from './damageRoll.js'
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

// ── AT THE END OF MOVEMENT ────────────────────────────────────────────────────
// One damage roll before combat, with no combat roll, so the MoV is 0.

export const AWARENESS_CHECK = 25 // passing it avoids a surprise attack

// Kick and Shield Punch: their own die with the full damage bonus
const plainSlot = (name, die, precision, damageBonus) => ({
  name, slotLabel: name, damageDie: `1d${die}`, damage: damageBonus, precision, critDamage: die,
  breaches: 0, armorBypass: 0, movDamageRate: 0, movPrecisionRate: 0, movBypassRate: 0,
})
const alone = (slot) => ({ slots: [slot], mainIndex: 0, offIndex: null })

// The hands that attack, as slot indexes: main first
const attackingHands = ({ canFight, mainIndex, offIndex }) =>
  (!canFight ? [] : offIndex === null || offIndex === mainIndex || offIndex === SHIELD_SLOT ? [mainIndex] : [mainIndex, offIndex])
const oneHand = ({ slots, mainIndex, offIndex }, index) => ({ slots, mainIndex: index, offIndex: offIndex === mainIndex ? index : null })

// The hands that fit attack together, each with its own damage roll. null if none do.
function handsThatFit(held, fits) {
  const hands = attackingHands(held).filter(index => fits(held.slots[index]))
  if (hands.length === 0) return null
  return hands.length === 2 ? { slots: held.slots, mainIndex: hands[0], offIndex: hands[1] } : oneHand(held, hands[0])
}
const everyHand = ({ held }) => handsThatFit(held, () => true)

// "Piercing Weapons with Serpent Mark or Unarmed"
const suddenHands = ({ held }) => handsThatFit(held, (slot) => slot.name === 'Unarmed' || (slot.piercing && hasMark(slot, 'serpent')))

// skill: the skill it comes from, if that has another name
// isSurprise: an Awareness Check avoids it. isReckless: Precision is halved.
// weapon: what it's made with now, in the format rollDamage() takes, or null if it can't be
const MOVES = {
  Kick: {
    cost: 1, isSurprise: true, says: (target) => `kicks ${target}`, summary: () => '1d4 + damage bonus',
    weapon: ({ stats }) => alone(plainSlot('Kick', 4, stats.unarmedSlot.precision, stats.damageBonus)),
  },
  'Shield Punch': {
    cost: 1, isSurprise: true, says: (target) => `punches ${target} with a shield`, summary: () => '1d6 + damage bonus',
    weapon: ({ stats, held }) => (holdsShield(held) ? alone(plainSlot('Shield Punch', 6, stats.shieldSlot.precision, stats.damageBonus)) : null),
  },
  'Sudden Strike': {
    cost: 1, isSurprise: true, says: (target) => `strikes ${target} suddenly`, summary: () => 'Normal weapon damage',
    weapon: suddenHands,
  },
  'Reckless Strike': {
    skill: 'Reckless Rage', cost: 0, isReckless: true, says: (target) => `strikes ${target} recklessly`, summary: () => 'One damage roll for each hand that attacks, Precision halved',
    weapon: everyHand,
  },
  'Leap Attack': {
    cost: 1, isReckless: true, says: (target) => `leaps at ${target}`, summary: () => 'Move at least 10 feet. One damage roll for each hand that attacks, damage bonus added once more, Precision halved',
    weapon: everyHand, damage: (stats) => stats.damageBonus,
  },
}

// Returns { usable: [{ name, cost, summary, isSurprise, weapon: { slots, mainIndex, offIndex, special } }], unusable: [name] }
// special is what rollDamage() takes
export function movementAttacks(character, stats, held) {
  const known = Object.entries(MOVES).filter(([name, { skill = name }]) => rankOf(character, skill) > 0).map(([name, move]) => {
    const effect = { damage: move.damage?.(stats) ?? 0, halvePrecision: move.isReckless === true }
    const weapon = move.weapon({ stats, held })
    return {
      name, cost: move.cost, isSurprise: move.isSurprise === true,
      summary: `${move.summary()}${move.isSurprise ? `. An Awareness Check ${AWARENESS_CHECK} avoids it` : ''}`,
      weapon: weapon && { ...weapon, special: { name, main: effect, offhand: effect } },
    }
  })
  return {
    usable: known.filter(({ weapon }) => weapon),
    unusable: known.filter(({ weapon }) => !weapon).map(({ name }) => name),
  }
}

// "kicks Goblin 3"
export const moveText = (name, target) => MOVES[name].says(target)

// ── CHECKING MESSAGES ─────────────────────────────────────────────────────────
// These arrive over a public channel, so each is rebuilt from known fields.

const cleanText = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '')
const isMove = (name) => typeof name === 'string' && Object.hasOwn(MOVES, name)

// A finished attack: { id, character, target (a name), attack (its name), rear, isAvoided,
// hands (from the damage roll, [] if avoided) }, or null. Adds its cost.
export function cleanMove(move) {
  const id = cleanText(move?.id, 64)
  if (!id || !isMove(move.attack) || typeof move.rear !== 'boolean' || !Array.isArray(move.hands)) return null
  const { cost, isSurprise } = MOVES[move.attack]
  const isAvoided = move.isAvoided === true
  if (isAvoided && (!isSurprise || move.hands.length > 0)) return null
  const damage = isAvoided ? null : cleanDamageRoll({ ...move, mov: 0 })
  if (!isAvoided && !damage) return null
  return {
    id, kind: 'move',
    character: cleanText(move.character, 60) || 'Unknown',
    target: cleanText(move.target, 60) || 'Target',
    attack: move.attack, cost, rear: move.rear, isAvoided, hands: damage?.hands ?? [],
  }
}

// To the GM, when a check could avoid an attack: { id, character, target (names), attack }, or null
export function cleanCheckAsk(ask) {
  const id = cleanText(ask?.id, 64)
  const [character, target] = [ask?.character, ask?.target].map(name => cleanText(name, 60))
  if (!id || !character || !target || !isMove(ask.attack) || !MOVES[ask.attack].isSurprise) return null
  return { id, character, target, attack: ask.attack }
}

export function cleanCheckAnswer(answer) {
  const id = cleanText(answer?.id, 64)
  return id && typeof answer.hasPassed === 'boolean' ? { id, hasPassed: answer.hasPassed } : null
}
