// RavenLore ranged attack rules.
// Pure functions: no UI, no network. Follows the Roll20 Ranged and Aimed Shot macros, except:
//   - the shooter's stance does nothing (stances are for monks who forsake all weapons)
//   - crits from targeting count, and a rear hit adds one
//   - crits are found from the dice instead of being typed in
import { dieSides, rollDie } from './combatRoll.js'
import { cleanDamageRoll } from './damageRoll.js'

export const NUMBER_TO_HIT = 15
export const SHOT_ACTIONS = { min: 1, max: 6 }
export const AIMED_ACTIONS = { min: 4, max: 8 }
export const RAPID_ACTIONS = { min: 1, max: 1 }
export const PENALTY_RANGE = { min: -20, max: 99 } // below 0 is a bonus

// Skills that reduce the penalty. The GM allows for them, so they are only shown.
export const TARGETING_SKILLS = [
  'Targeting: Combat', 'Targeting: Cover', 'Targeting: Medium Range', 'Targeting: Long Range',
  'Targeting: Motion', 'Targeting: Obstructed',
]

// Special attacks. Only one can be used for each shot.
export const AIMED_SHOT = 'Aimed Shot' // keeps three dice
export const RAPID_FIRE = 'Rapid Fire' // one die, with a bonus to hit
export const OVERDRAW = 'Overdraw' // more damage, but 7s damage the bow
export const SKY_SHOT = 'Sky Shot' // more Precision, one range further
export const SKY_SHOT_PRECISION = 10
const cleanSpecial = (name) => ([AIMED_SHOT, RAPID_FIRE, OVERDRAW, SKY_SHOT].includes(name) ? name : null)

export const actionsFor = (special) => ({ [AIMED_SHOT]: AIMED_ACTIONS, [RAPID_FIRE]: RAPID_ACTIONS }[special] ?? SHOT_ACTIONS)

const isWhole = (value, { min, max }) => Number.isInteger(value) && value >= min && value <= max

// ── WEAPON BONUSES ────────────────────────────────────────────────────────────

const rate = (perRank, rank) => Math.round(perRank * rank * 100) / 100

// What a character's skills and Strength add to a ranged weapon.
// weapon: from weapons.json. Only thrown weapons get the Strength damage bonus.
export function rangedBonuses({ weapon, damageBonus = 0, killerAim = 0, punishingShots = 0, lethalPrecision = 0, antiArmor = 0 }) {
  const flags = weapon.flags ?? {}
  const isShot = weapon.weaponClass === 'Bow' || weapon.weaponClass === 'Crossbow'
  const strength = isShot || flags.noDamageBonus ? 0
    : flags.halfDamageBonus ? Math.floor(damageBonus / 2) : damageBonus
  return {
    damage: strength + (isShot ? punishingShots : 0),
    breaches: weapon.breaches || 0,
    // How much each point of Hit Surplus adds
    hsDamageRate: rate(0.34, killerAim),
    hsPrecisionRate: rate(0.5, lethalPrecision),
    hsArmorBypassRate: isShot || flags.piercing ? rate(0.25, antiArmor) : 0,
  }
}

// ── HIT ROLL ──────────────────────────────────────────────────────────────────

// Wind Stance: -1 to hit for every 2 ranks the target has
export const windPenaltyFor = (target) => Math.floor((target.windRank || 0) / 2)

// Marks the highest dice as kept
function keepBest(values, keep) {
  const best = values.map((value, index) => ({ value, index })).sort((a, b) => b.value - a.value).slice(0, keep)
  const kept = new Set(best.map(die => die.index))
  return values.map((value, index) => ({ value, kept: kept.has(index) }))
}

// Works out a shot from its dice. A Hit Surplus of 0 is still a hit.
function readShot({ label, sides, values, special, toHit, bonus, penalty, windPenalty }) {
  const keep = special === AIMED_SHOT ? 3 : 2
  const dice = keepBest(values, keep)
  const total = dice.reduce((sum, die) => sum + (die.kept ? die.value : 0), toHit + bonus)
  const critOn = toHit + bonus + keep * sides // every kept die at its highest
  return { label, combatDie: `d${sides}`, dice, special, expertise: toHit, bonus, total, critOn, isCrit: total >= critOn, ...surplusOf(total, penalty, windPenalty) }
}

function surplusOf(total, penalty, windPenalty) {
  const surplus = total - penalty - windPenalty - NUMBER_TO_HIT
  return { penalty, windPenalty, surplus, isHit: surplus >= 0 }
}

// slot: one of calculate()'s rangedSlots. special: a special attack's name, or null.
// bonus: what Rapid Fire adds to hit.
// `expertise` in the result is the weapon's To Hit, so it has the same fields as a combat roll.
export function rollShot({ slot, actions, special = null, bonus = 0, penalty = 0, windPenalty = 0, roll = rollDie }) {
  if (!slot || slot.error) throw new Error('Choose a ranged weapon')
  const range = actionsFor(special)
  if (!isWhole(actions, range)) throw new RangeError(`Actions must be a whole number from ${range.min} to ${range.max}`)
  if (!isWhole(penalty, PENALTY_RANGE)) throw new RangeError(`The penalty must be a whole number from ${PENALTY_RANGE.min} to ${PENALTY_RANGE.max}`)
  const sides = dieSides(slot.combatDie)
  return readShot({
    label: slot.slotLabel || slot.name, sides, values: Array.from({ length: actions }, () => roll(sides)),
    special, toHit: slot.marksmanship, bonus, penalty, windPenalty,
  })
}

// The same shot with a hit roll changed by lowerRoll()
export function withHitRoll(shot, { dice, total, isCrit }) {
  return { ...shot, dice, total, isCrit, ...surplusOf(total, shot.penalty, shot.windPenalty) }
}

// What Overdraw did to the bow, or ''. Only the dice that count matter, hit or miss.
export function overdrawText({ special, dice }) {
  const sevens = special === OVERDRAW ? dice.filter(die => die.kept && die.value === 7).length : 0
  return sevens > 1 ? 'Two 7s: the bow cracks!' : sevens === 1 ? 'A 7: the bowstring snaps or stretches!' : ''
}

// ── DAMAGE ────────────────────────────────────────────────────────────────────

// A ranged weapon in the format rollDamage() takes, with Hit Surplus in place of MoV
export function rangedSlot(slot) {
  return {
    ...slot,
    breaches: slot.breaches ?? 0,
    movDamageRate: slot.hsDamageRate, movPrecisionRate: slot.hsPrecisionRate, movBypassRate: slot.hsArmorBypassRate,
  }
}

// What rollDamage() and replayDamage() need for a shot that hit
export function shotDamage({ slot, shot, target, rear = false, extraDamage = 0 }) {
  if (!shot.isHit) throw new Error('This shot missed')
  const effect = shot.special === OVERDRAW ? { damage: shot.surplus } // +1 for each point
    : shot.special === SKY_SHOT ? { precision: SKY_SHOT_PRECISION } : null
  return {
    slots: [rangedSlot(slot)], mainIndex: 0, target, mov: shot.surplus, mainCrits: shot.isCrit ? 1 : 0, rear, extraDamage,
    special: effect && { name: shot.special, main: effect },
  }
}

// ── CHECKING SHARED SHOTS ─────────────────────────────────────────────────────
// These arrive over a public channel, so each is rebuilt from known fields.
// The hit roll is worked out again rather than trusted.

const cleanText = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '')

// { id, character, target (a name), rear, hands (from the damage roll, [] for a miss),
// ...what rollShot() returns }, or null if anything is wrong
export function cleanShot(shot) {
  const id = cleanText(shot?.id, 64)
  const special = cleanSpecial(shot?.special)
  const { rear, dice, expertise, penalty, windPenalty, hands } = shot ?? {}
  if (!id || typeof rear !== 'boolean' || !Array.isArray(dice) || !Array.isArray(hands)) return null
  if (!isWhole(dice.length, actionsFor(special)) || !isWhole(expertise, { min: -999, max: 999 })) return null
  if (!isWhole(penalty, PENALTY_RANGE) || !isWhole(windPenalty, { min: 0, max: 99 })) return null
  const bonus = special === RAPID_FIRE ? shot.bonus : 0
  if (!isWhole(bonus, { min: 0, max: 99 })) return null
  let sides
  try { sides = dieSides(shot.combatDie) } catch { return null }
  if (sides > 999 || !dice.every(die => isWhole(die?.value, { min: 1, max: sides }))) return null

  const read = readShot({
    label: cleanText(shot.label, 60) || 'Weapon', sides, values: dice.map(die => die.value), special, toHit: expertise, bonus, penalty, windPenalty,
  })
  const shared = {
    id, kind: 'shot',
    character: cleanText(shot.character, 60) || 'Unknown',
    target: cleanText(shot.target, 60) || 'Target',
    rear, ...read,
  }
  if (!read.isHit) return hands.length === 0 ? { ...shared, hands: [] } : null

  const damage = hands.length === 1 && cleanDamageRoll({ ...shared, mov: read.surplus, hands })
  if (!damage || damage.hands[0].crits.rolled !== (read.isCrit ? 1 : 0)) return null
  if (damage.hands[0].damage.special !== (special === OVERDRAW ? read.surplus : 0)) return null
  return { ...shared, hands: damage.hands }
}

// ── ASKING THE GM FOR A PENALTY ───────────────────────────────────────────────

// [{ name, rank }] for the Targeting skills a character has
export function targetingSkills(character) {
  return TARGETING_SKILLS
    .map(name => ({ name, rank: parseInt(character.martialSkills?.[name]?.rank) || 0 }))
    .filter(({ rank }) => rank > 0)
}

// { id, character, weapon, target (names), windPenalty (taken off as well), skills,
//   special (a special attack's name, or null) }, or null
export function cleanPenaltyAsk(ask) {
  const id = cleanText(ask?.id, 64)
  const [character, weapon, target] = [ask?.character, ask?.weapon, ask?.target].map(name => cleanText(name, 60))
  if (!id || !character || !weapon || !target || !isWhole(ask.windPenalty, { min: 0, max: 99 }) || !Array.isArray(ask.skills)) return null
  const skills = TARGETING_SKILLS.flatMap(name => {
    const rank = ask.skills.find(skill => skill?.name === name)?.rank
    return isWhole(rank, { min: 1, max: 99 }) ? [{ name, rank }] : []
  })
  return { id, character, weapon, target, windPenalty: ask.windPenalty, skills, special: cleanSpecial(ask.special) }
}

export function cleanPenaltyAnswer(answer) {
  const id = cleanText(answer?.id, 64)
  return id && isWhole(answer.penalty, PENALTY_RANGE) ? { id, penalty: answer.penalty } : null
}
