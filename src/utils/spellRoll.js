// RavenLore mana and spell weaving rules.
// Pure functions: no UI, no network. Follows the Roll20 Get-Mana macro, and also counts
// Mana Font and the racial bonus on each die. Weaving follows Smartweave, except that the +1
// for every 3 actions needs Careful Casting, and a spell works if its own level is reached.
import { rollDie } from './combatRoll.js'

export const COLOR_NAMES = { chaos: 'Chaos', chi: 'Chi', elemental: 'Elemental', order: 'Order', will: 'Will' }
export const DIE_NAMES = { chaos: 'White', chi: 'Green', elemental: 'Red', order: 'Black', will: 'Blue' }
export const MAX_MANA = 9999
export const MAX_ACTIONS = 12
export const DEFAULT_ACTIONS = 2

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

// ── WEAVING ───────────────────────────────────────────────────────────────────

// Cast with one action and no roll, and can't be hung
export const isWordOfPower = (spell) => Boolean(spell.description?.includes('Word of Power'))
export const canHang = (spell) => !isWordOfPower(spell) && !/cannot be hung/i.test(spell.description ?? '')

// What the actions give each color: how many dice, and a bonus on the best of them
// freeActions: 1 with Arcane Mentality. isReweaving: trying again within a minute, with that skill.
export function weavePool({ actions, freeActions = 0, isCareful = false, isReweaving = false }) {
  const total = actions + freeActions
  return { count: Math.floor(total / 2), bonus: (isCareful ? Math.floor(total / 3) : 0) + (isReweaving ? 1 : 0) }
}

// The best die plus the bonus must beat the spell level
export function weaveChance({ level, sides, count, bonus }) {
  if (count < 1) return 0
  const tooLow = Math.min(sides, Math.max(0, level - bonus))
  return 1 - (tooLow / sides) ** count
}

// Adds the highest spell level each color reached, and whether both are enough
function judgeWeave({ level, actions, freeActions, bonus, colors }) {
  const judged = colors.map(({ color, sides, rolls }) => ({ color, sides, rolls, reached: Math.max(...rolls) + bonus - 1 }))
  return { level, actions, freeActions, bonus, colors: judged, isSuccess: judged.every(({ reached }) => reached >= level) }
}

// colors: the spell's two, as [{ color, sides }]. options: as for weavePool()
export function rollWeave({ level, colors, options, roll = rollDie }) {
  const { count, bonus } = weavePool(options)
  if (count < 1) throw new RangeError('Weaving needs at least 2 actions')
  if (colors.length !== 2) throw new RangeError('A spell weaves two colors')
  const rolled = colors.map(({ color, sides }) => ({ color, sides, rolls: Array.from({ length: count }, () => roll(sides)) }))
  return judgeWeave({ level, actions: options.actions, freeActions: options.freeActions ?? 0, bonus, colors: rolled })
}

// "Black d6: 4, 2 + 1 reaches 4"
export function weaveText({ sides, rolls, color, reached }, bonus) {
  return `${DIE_NAMES[color]} d${sides}: ${rolls.join(', ')}${bonus > 0 ? ` + ${bonus}` : ''} reaches ${reached}`
}

export function actionsText({ actions, freeActions }) {
  return `${actions} action${actions === 1 ? '' : 's'}${freeActions > 0 ? ` + ${freeActions} free` : ''}`
}

// The spell hooks with a spell on the first empty one, or null if all are full
export function fillHook(hooks, hookCount, name) {
  const next = Array.from({ length: Math.max(hookCount, hooks.length) }, (_, i) => hooks[i] || '')
  const empty = next.findIndex((hook, i) => i < hookCount && hook === '')
  if (empty === -1) return null
  next[empty] = name
  return next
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

const SPELL_ACTIONS = ['weave', 'cast', 'hang', 'trigger']

function cleanWeave(weave, level) {
  const { actions, freeActions, bonus, colors } = weave ?? {}
  if (!isInt(actions) || actions < 1 || actions > MAX_ACTIONS || ![0, 1].includes(freeActions)) return null
  const { count } = weavePool({ actions, freeActions })
  if (!isInt(bonus) || bonus < 0 || bonus > MAX_ACTIONS || count < 1 || !Array.isArray(colors) || colors.length !== 2) return null
  const isGood = colors.every(die => typeof die?.color === 'string' && Object.hasOwn(DIE_NAMES, die.color) && DIE_SIZES.includes(die.sides)
    && Array.isArray(die.rolls) && die.rolls.length === count && die.rolls.every(value => isInt(value) && value >= 1 && value <= die.sides))
  if (!isGood || colors[0].color === colors[1].color) return null
  return judgeWeave({ level, actions, freeActions, bonus, colors: colors.map(({ color, sides, rolls }) => ({ color, sides, rolls: [...rolls] })) })
}

// { id, character, action, spellId, weave (only when weaving) }, or null if anything is wrong
// Only the spell's id is shared. spells is this app's own list, which gives the level.
export function cleanSpellRoll(roll, spells) {
  const id = cleanText(roll?.id, 64)
  const spell = spells.find(({ id: spellId }) => spellId === roll?.spellId)
  if (!id || !spell || !SPELL_ACTIONS.includes(roll.action)) return null
  const clean = { id, kind: 'spell', character: cleanText(roll.character, 60) || 'Unknown', action: roll.action, spellId: spell.id }
  if (roll.action !== 'weave') return clean
  const weave = cleanWeave(roll.weave, spell.level)
  return weave && { ...clean, weave }
}
