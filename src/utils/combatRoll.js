// RavenLore melee combat roll rules.
// Pure functions: no UI, no network. Follows the Roll20 SmartCombat macro, except
// that the offhand uses its own combat die, expertise and crit number.

export const MIN_ACTIONS = 0
export const MAX_ACTIONS = 6
export const DEFAULT_ACTIONS = 3
export const SHIELD_SLOT = 4 // index in [melee 1-4, shield, Unarmed]
export const UNARMED_SLOT = 5

// Special attacks that only defend, called a side's tactic below
export const FEND_OFF = 'Fend Off' // adds to the roll, and halves the MoV of a loss
export const DESPERATE_EVASION = 'Desperate Evasion' // nobody rolls, and this side loses
export const FEND_OFF_BONUS = 8
export const DESPERATE_MOV = 3

const UINT32_RANGE = 2 ** 32

// Fair roll from 1 to sides. Values past the last full multiple of `sides`
// are re-rolled so that no face is favoured.
export function rollDie(sides) {
  if (!Number.isInteger(sides) || sides < 1) throw new RangeError(`Invalid die: d${sides}`)
  const limit = UINT32_RANGE - (UINT32_RANGE % sides)
  const buffer = new Uint32Array(1)
  do { crypto.getRandomValues(buffer) } while (buffer[0] >= limit)
  return (buffer[0] % sides) + 1
}

// "d10" -> 10
export function dieSides(combatDie) {
  const match = /^d(\d+)$/i.exec(String(combatDie ?? '').trim())
  const sides = match ? Number(match[1]) : 0
  if (sides < 1) throw new RangeError(`Invalid combat die: ${combatDie}`)
  return sides
}

export function ferocityExpertise(spellLevel) {
  if (!Number.isInteger(spellLevel) || spellLevel < 1) {
    throw new RangeError('Ferocity spell level must be a whole number of 1 or more')
  }
  return spellLevel * 3 + 5
}

// ferocityLevel null = Ferocity off. While on, it replaces expertise entirely.
export function effectiveExpertise({ base, waveRank = 0, ferocityLevel = null }) {
  if (ferocityLevel !== null) return ferocityExpertise(ferocityLevel)
  return base + waveRank
}

// slot: one entry from calculate()'s meleeSlots, or its shieldSlot
export function rollHand({ slot, actions, waveRank = 0, ferocityLevel = null, roll = rollDie }) {
  if (!Number.isInteger(actions) || actions < MIN_ACTIONS || actions > MAX_ACTIONS) {
    throw new RangeError(`Actions must be a whole number from ${MIN_ACTIONS} to ${MAX_ACTIONS}`)
  }
  const sides = dieSides(slot.combatDie)
  const expertise = effectiveExpertise({ base: slot.expertise, waveRank, ferocityLevel })

  const values = Array.from({ length: actions }, () => roll(sides))
  const keptIndexes = new Set(
    values.map((value, index) => ({ value, index }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 2)
      .map(die => die.index)
  )
  const dice = values.map((value, index) => ({ value, kept: keptIndexes.has(index) }))
  const natural = dice.reduce((sum, die) => sum + (die.kept ? die.value : 0), 0)
  const total = natural + expertise

  // A crit number of 0 means the weapon has no crit entry, so it can never crit.
  const critOn = slot.critNumber > 0 ? expertise + slot.critNumber : null

  return {
    label: slot.slotLabel || slot.name,
    combatDie: `d${sides}`,
    dice,
    natural,
    expertise,
    total,
    critOn,
    isCrit: critOn !== null && total >= critOn,
  }
}

function isUsable(slot) {
  return Boolean(slot) && !slot.error
}

// slots: [...four melee slots, shield slot]. offIndex null = no offhand.
// Hands come back in the macro's order: offhand first, then main.
// tactic: FEND_OFF, DESPERATE_EVASION or null
export function rollCombat({
  slots, mainIndex, offIndex = null, actions = DEFAULT_ACTIONS,
  waveRank = 0, ferocityLevel = null, tactic = null, roll = rollDie,
}) {
  if (tactic === DESPERATE_EVASION) return { ...noRoll(), tactic }
  if (!isUsable(slots[mainIndex])) throw new Error('Choose a main hand weapon')

  // The same slot in both hands means two-handed. A shield in the offhand only defends.
  const offhandAttacks = offIndex !== null
    && offIndex !== mainIndex
    && offIndex !== SHIELD_SLOT
    && isUsable(slots[offIndex])

  const shared = { actions, waveRank, ferocityLevel, roll }
  const hands = []
  if (offhandAttacks) hands.push({ hand: 'offhand', ...rollHand({ slot: slots[offIndex], ...shared }) })
  hands.push({ hand: 'main', ...rollHand({ slot: slots[mainIndex], ...shared }) })

  return {
    actions,
    // Wave has no effect under Ferocity, so it is not reported either
    waveBonus: ferocityLevel === null ? waveRank : 0,
    ferocityLevel,
    tactic,
    hands: hands.map(hand => withBonus(hand, tactic)),
  }
}

// Fend Off's bonus comes after the crit check, so it never helps to crit
function withBonus(hand, tactic) {
  const bonus = tactic === FEND_OFF ? FEND_OFF_BONUS : 0
  return { ...hand, bonus, total: hand.total + bonus }
}

// A side that doesn't roll, because one of them used Desperate Evasion
export const noRoll = () => ({ actions: 0, waveBonus: 0, ferocityLevel: null, tactic: null, hands: [] })

// ── OPPOSED ROLLS ─────────────────────────────────────────────────────────────

export const bestTotal = ({ hands }) => Math.max(...hands.map(hand => hand.total))

// The attacker's best roll minus the defender's best roll: negative if the
// defender wins. The same MoV applies to both of the attacker's hands.
// Returns { mov, winner: 'attacker' | 'defender' | null, isHalved }. A halved MoV can be 0
// even though someone won, so use winner to see who did.
export function fightOutcome(attacker, defender) {
  if (attacker.tactic === DESPERATE_EVASION) return { mov: -DESPERATE_MOV, winner: 'defender', isHalved: false }
  if (defender.tactic === DESPERATE_EVASION) return { mov: DESPERATE_MOV, winner: 'attacker', isHalved: false }
  const margin = bestTotal(attacker) - bestTotal(defender)
  if (margin === 0) return { mov: 0, winner: null, isHalved: false }
  const winner = margin > 0 ? 'attacker' : 'defender'
  const isHalved = (winner === 'attacker' ? defender : attacker).tactic === FEND_OFF
  const size = isHalved ? Math.floor(Math.abs(margin) / 2) : Math.abs(margin)
  return { mov: winner === 'attacker' || size === 0 ? size : -size, winner, isHalved }
}

export const marginOfVictory = (attacker, defender) => fightOutcome(attacker, defender).mov

// ── CHECKING SHARED ROLLS ─────────────────────────────────────────────────────
// Rolls arrive over a public channel, so each is rebuilt from known fields.
// Totals, crits and MoV are worked out again rather than trusted.

const isWhole = (value, min, max) => Number.isInteger(value) && value >= min && value <= max
const isNumber = (value) => Number.isFinite(value) && Math.abs(value) < 10000
const cleanText = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '')

function cleanHand(hand, actions, tactic) {
  if (hand?.hand !== 'main' && hand?.hand !== 'offhand') return null
  let sides
  try { sides = dieSides(hand.combatDie) } catch { return null }
  if (!isNumber(sides) || !isNumber(hand.expertise)) return null
  if (hand.critOn !== null && !isNumber(hand.critOn)) return null
  if (!Array.isArray(hand.dice) || hand.dice.length !== actions) return null
  if (!hand.dice.every(die => isWhole(die?.value, 1, sides) && typeof die.kept === 'boolean')) return null

  const dice = hand.dice.map(({ value, kept }) => ({ value, kept }))
  if (dice.filter(die => die.kept).length !== Math.min(2, actions)) return null
  const total = dice.reduce((sum, die) => sum + (die.kept ? die.value : 0), hand.expertise)
  return withBonus({
    hand: hand.hand,
    label: cleanText(hand.label, 60) || 'Weapon',
    combatDie: `d${sides}`,
    dice,
    expertise: hand.expertise,
    total,
    critOn: hand.critOn,
    isCrit: hand.critOn !== null && total >= hand.critOn,
  }, tactic)
}

// One side's roll: what rollCombat() returns
export function cleanSide(side) {
  if (side?.tactic === DESPERATE_EVASION) return { ...noRoll(), tactic: DESPERATE_EVASION }
  const tactic = side?.tactic === FEND_OFF ? FEND_OFF : null
  if (!isWhole(side?.actions, 0, MAX_ACTIONS) || !isWhole(side.waveBonus, 0, 999)) return null
  if (side.ferocityLevel !== null && !isWhole(side.ferocityLevel, 1, 999)) return null
  if (!Array.isArray(side.hands) || side.hands.length < 1 || side.hands.length > 2) return null
  const hands = side.hands.map(hand => cleanHand(hand, side.actions, tactic))
  if (hands.includes(null) || (hands.length === 2 && hands[0].hand === hands[1].hand)) return null
  return { actions: side.actions, waveBonus: side.waveBonus, ferocityLevel: side.ferocityLevel, tactic, hands }
}

// The attacker's roll, plus: id, character, attackerId, target (a name, or null),
// targetId (the ids are a character's or an NPC's, or null), isExtra (an
// extra attacker, so the target didn't roll) and defender (the target's roll, or
// null), and special ({ name, cost } for a special attack, or null).
// Adds mov, winner and isHalved when there is a defender. Returns null if anything is wrong.
export function cleanCombatRoll(roll) {
  const id = cleanText(roll?.id, 64)
  // After Desperate Evasion the other side has no roll to check
  const defenderEvades = roll?.defender?.tactic === DESPERATE_EVASION
  const attacker = defenderEvades ? noRoll() : cleanSide(roll)
  if (!id || !attacker) return null
  const target = cleanText(roll.target, 60) || null
  const attackerEvades = attacker.tactic === DESPERATE_EVASION
  const defender = attackerEvades ? noRoll() : roll.defender ? cleanSide(roll.defender) : null
  if (attackerEvades && !target) return null
  if (roll.defender && (!defender || !target)) return null
  const specialName = cleanText(roll.special?.name, 40)
  return {
    id,
    kind: 'combat',
    character: cleanText(roll.character, 60) || 'Unknown',
    attackerId: cleanText(roll.attackerId, 64) || null,
    ...attacker,
    target,
    targetId: target === null ? null : cleanText(roll.targetId, 64) || null,
    special: specialName && isWhole(roll.special.cost, 0, MAX_ACTIONS) ? { name: specialName, cost: roll.special.cost } : null,
    isExtra: target !== null && !defender && roll.isExtra === true,
    defender,
    ...(defender ? fightOutcome(attacker, defender) : { mov: null, winner: null, isHalved: false }),
  }
}

// ── FEROCITY STORAGE (this device only, never saved to the character) ─────────
const ferocityKey = (character) => `rl_ferocity_${character._rowId || character.name}`

export function loadFerocity(character) {
  try {
    const saved = JSON.parse(localStorage.getItem(ferocityKey(character)))
    return { active: saved?.active === true, level: String(saved?.level ?? '1') }
  } catch { return { active: false, level: '1' } }
}

export function storeFerocity(character, ferocity) {
  try { localStorage.setItem(ferocityKey(character), JSON.stringify(ferocity)) }
  catch { /* storage unavailable: Ferocity still works until reload */ }
}
