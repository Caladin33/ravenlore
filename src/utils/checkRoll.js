// RavenLore attribute and skill checks.
// Pure functions: no UI, no network.
//   Attribute check: 1d20 + attribute + its check bonus. Advantage keeps the better of 2d20.
//   Skill check: 1d100 + skill score.
import { rollDie } from './combatRoll.js'

export const ATTRIBUTES = [
  { key: 'str', name: 'Strength' }, { key: 'dex', name: 'Dexterity' }, { key: 'con', name: 'Constitution' },
  { key: 'aw', name: 'Awareness' }, { key: 'chr', name: 'Charisma' }, { key: 'wp', name: 'Willpower' },
]
export const MAX_BONUS = 999
export const MAX_FAVORITES = 12

const SIDES = { attribute: 20, skill: 100 }

// Advantage is a number, so that sources can be added up: 1 is none, each advantage
// adds 1 and each disadvantage takes 1 away.
export const advantageOf = (level) => (level > 1 ? 'advantage' : level < 1 ? 'disadvantage' : null)

// Marks which of the dice counts
function keepDie(values, advantage) {
  const kept = values.indexOf(advantage === 'disadvantage' ? Math.min(...values) : Math.max(...values))
  return values.map((value, i) => ({ value, kept: i === kept }))
}

// The attribute and its check bonus, from calculate()
export function attributeCheck(stats, key) {
  const { effective, checkMod } = stats.attributes[key]
  return { kind: 'attribute', name: ATTRIBUTES.find(a => a.key === key).name, score: effective, checkMod, level: stats.checkAdvantage[key] }
}

export function skillCheck(stats, name) {
  return { kind: 'skill', name, score: stats.tradeScores[name], checkMod: 0, level: stats.checkAdvantage.skills }
}

// check: from one of the two above
// situation: 1 for advantage from something else, -1 for disadvantage, or 0
// bonus: from anything that isn't on the sheet
export function rollCheck(check, { situation = 0, bonus = 0, roll = rollDie } = {}) {
  const { kind, name, score, checkMod } = check
  if (![score, checkMod, bonus].every(Number.isInteger)) throw new RangeError('Scores and bonuses must be whole numbers')
  const advantage = advantageOf(check.level + situation)
  const dice = keepDie(Array.from({ length: advantage ? 2 : 1 }, () => roll(SIDES[kind])), advantage)
  const total = dice.find(die => die.kept).value + score + checkMod + bonus
  return { kind, name, score, checkMod, bonus, advantage, dice, total }
}

const signed = (value) => (value < 0 ? `- ${-value}` : `+ ${value}`)

// "d20: 14 + 12 Awareness + 2 check bonus"
export function checkText({ kind, name, score, checkMod, bonus, dice }) {
  const parts = [`${signed(score)} ${name}`, checkMod !== 0 && `${signed(checkMod)} check bonus`, bonus !== 0 && `${signed(bonus)} other`]
  return [`d${SIDES[kind]}: ${dice.find(die => die.kept).value}`, ...parts.filter(Boolean)].join(' ')
}

// "Advantage, dropped 6", or ''
export function advantageText({ advantage, dice }) {
  return advantage ? `${advantage === 'advantage' ? 'Advantage' : 'Disadvantage'}, dropped ${dice.find(die => !die.kept).value}` : ''
}

// Skills whose name contains the text. Ones that start with it come first.
export function findSkills(names, text) {
  const wanted = text.trim().toLowerCase()
  if (!wanted) return []
  const starts = (name) => name.toLowerCase().startsWith(wanted)
  const found = names.filter(name => name.toLowerCase().includes(wanted))
  return [...found.filter(starts), ...found.filter(name => !starts(name))]
}

// The character's saved favorites that are still skills, in alphabetical order
export function readFavorites(saved, names) {
  const wanted = Array.isArray(saved) ? saved : []
  return names.filter(name => wanted.includes(name)).sort((a, b) => a.localeCompare(b)).slice(0, MAX_FAVORITES)
}

// Adds or removes one favorite. Nothing is added past the limit.
export function toggleFavorite(favorites, name) {
  if (favorites.includes(name)) return favorites.filter(favorite => favorite !== name)
  return favorites.length < MAX_FAVORITES ? [...favorites, name] : favorites
}

// ── CHECKING SHARED ROLLS ─────────────────────────────────────────────────────
// Rolls arrive over a public channel, so each is rebuilt from known fields.
// Which die counts and the total are worked out again rather than trusted.

const isInt = (value) => Number.isInteger(value) && Math.abs(value) < 100000
const cleanText = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '')

// A finished check: { id, character, check (what rollCheck() returns) }, or null if anything is wrong
export function cleanCheckRoll(roll) {
  const id = cleanText(roll?.id, 64)
  const { kind, score, checkMod, bonus, advantage, dice } = roll?.check ?? {}
  const name = cleanText(roll?.check?.name, 60)
  if (!id || !name || typeof kind !== 'string' || !Object.hasOwn(SIDES, kind)) return null
  if (![score, checkMod, bonus].every(isInt) || ![null, 'advantage', 'disadvantage'].includes(advantage)) return null
  if (!Array.isArray(dice) || dice.length !== (advantage ? 2 : 1)) return null
  const values = dice.map(die => die?.value)
  if (!values.every(value => isInt(value) && value >= 1 && value <= SIDES[kind])) return null
  const kept = keepDie(values, advantage)
  return {
    id, kind: 'check',
    character: cleanText(roll.character, 60) || 'Unknown',
    check: { kind, name, score, checkMod, bonus, advantage, dice: kept, total: kept.find(die => die.kept).value + score + checkMod + bonus },
  }
}
