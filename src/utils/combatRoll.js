// RavenLore melee combat roll rules.
// Pure functions: no UI, no network. Follows the Roll20 SmartCombat macro, except
// that the offhand uses its own combat die, expertise and crit number.

export const MIN_ACTIONS = 0
export const MAX_ACTIONS = 6
export const DEFAULT_ACTIONS = 3
export const SHIELD_SLOT = 4 // index in [melee 1-4, shield]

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
export function rollCombat({
  slots, mainIndex, offIndex = null, actions = DEFAULT_ACTIONS,
  waveRank = 0, ferocityLevel = null, roll = rollDie,
}) {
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
    hands,
  }
}
