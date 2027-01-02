// RavenLore mana and spell weaving rules.
// Pure functions: no UI, no network. Follows the Roll20 Get-Mana macro, and also counts
// Mana Font and the racial bonus on each die.
import { rollDie } from './combatRoll.js'

export const COLOR_NAMES = { chaos: 'Chaos', chi: 'Chi', elemental: 'Elemental', order: 'Order', will: 'Will' }
export const MAX_MANA = 9999

const DIE_SIZES = [3, 4, 6, 8, 10, 12]

// The highest number that Mana Mastery rerolls, until none are left
export function rerollFloor(rank, sides) {
  if (rank >= 4 && sides >= 10) return 4
  if (rank >= 3 && sides >= 8) return 3
  if (rank >= 2 && sides >= 6) return 2
  return rank >= 1 ? 1 : 0
}

// mana, used below, comes from calculate():
// { dice: [{ color, sides }], masteryRank, bonuses: { font, items, race } }
const bonusOf = ({ bonuses }) => bonuses.font + bonuses.items + bonuses.race
const totalOf = (dice, bonus) => Math.max(0, dice.reduce((sum, { value }) => sum + value, bonus))

// The average that the character generates, to one decimal
export function averageMana(mana) {
  if (mana.dice.length === 0) return 0
  const average = mana.dice.reduce((sum, { sides }) => sum + (rerollFloor(mana.masteryRank, sides) + 1 + sides) / 2, bonusOf(mana))
  return Math.round(average * 10) / 10
}

// Rerolling until no low number is left gives every other number the same chance,
// so each die is rolled once, without the low numbers.
export function rollMana(mana, roll = rollDie) {
  if (mana.dice.length === 0) throw new RangeError('No weaving dice to roll')
  const dice = mana.dice.map(({ color, sides }) => {
    const floor = rerollFloor(mana.masteryRank, sides)
    return { color, sides, value: floor + roll(sides - floor) }
  })
  const bonus = bonusOf(mana)
  return { dice, bonus, total: totalOf(dice, bonus) }
}

// What was typed as current mana, or null if it isn't a whole number from 0 up
export function readMana(text) {
  const typed = String(text ?? '').trim()
  return /^\d{1,4}$/.test(typed) ? Number(typed) : null
}

// "Chaos d6: 5, Order d4: 3, + 2 bonus"
export function manaText({ dice, bonus }) {
  const parts = dice.map(({ color, sides, value }) => `${COLOR_NAMES[color]} d${sides}: ${value}`)
  if (bonus !== 0) parts.push(`${bonus < 0 ? '-' : '+'} ${Math.abs(bonus)} bonus`)
  return parts.join(', ')
}

// ── CHECKING SHARED ROLLS ─────────────────────────────────────────────────────
// Rolls arrive over a public channel, so each is rebuilt from known fields and
// its total is worked out again rather than trusted.

const isInt = (value) => Number.isInteger(value) && Math.abs(value) < 100000
const cleanText = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '')

// { id, character, mana (what rollMana() returns) }, or null if anything is wrong
export function cleanManaRoll(roll) {
  const id = cleanText(roll?.id, 64)
  const { dice, bonus } = roll?.mana ?? {}
  if (!id || !isInt(bonus) || !Array.isArray(dice) || dice.length < 1 || dice.length > 5) return null
  const isGood = dice.every(die => typeof die?.color === 'string' && Object.hasOwn(COLOR_NAMES, die.color)
    && DIE_SIZES.includes(die.sides) && isInt(die.value) && die.value >= 1 && die.value <= die.sides)
  if (!isGood || new Set(dice.map(die => die.color)).size !== dice.length) return null
  const clean = dice.map(({ color, sides, value }) => ({ color, sides, value }))
  return { id, kind: 'mana', character: cleanText(roll.character, 60) || 'Unknown', mana: { dice: clean, bonus, total: totalOf(clean, bonus) } }
}
