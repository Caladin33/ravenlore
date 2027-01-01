// RavenLore melee damage rules.
// Pure functions: no UI, no network. Follows the Roll20 SmartDamageCard macro, except:
//   - each hand uses its own precision, bypass rate and breaches
//   - the offhand finishes first, and the main hand faces what is left
//   - rear hits add crits, and "Anywhere" waits for the attacker to pick a body part
import { SHIELD_SLOT, rollDie } from './combatRoll.js'

export const MAX_PRECISION = 25
export const MAX_EVASION = 20

export const LOCATIONS = {
  torso: 'Torso', rLeg: 'Right Leg', lLeg: 'Left Leg', rArm: 'Right Arm', lArm: 'Left Arm', head: 'Head',
}

// Weapons that benefit from Committed Strikes when used in two hands.
// true = the weapon can only be used in two hands.
export const COMMITTED_STRIKES_WEAPONS = {
  'Bastard Sword': false, 'Great Sword': true, 'Battle Axe': false, 'Great Axe': true,
  'Warhammer': false, 'Maul': true, 'MorningStar': true, 'Spear': false, 'Pike': true,
}

// Backstab's extra crit only works with Quick weapons
export const QUICK_WEAPONS = ['Dagger', 'Rapier', 'Unarmed']

// ── HELPERS ───────────────────────────────────────────────────────────────────

function requireWhole(value, min, name) {
  if (!Number.isInteger(value) || value < min) {
    throw new RangeError(`${name} must be a whole number of ${min} or more`)
  }
}

// Rate x MoV, rounded down. Rates have at most two decimals, so this works in
// hundredths: 0.1 * 3 style rounding errors can't push the answer off by one.
export function movBonus(rate, mov) {
  return Math.floor((Math.round((rate || 0) * 100) * mov) / 100)
}

// "1d8" or "1d8+2". Extra text such as "(+4 diving)" or a second attack is ignored.
export function parseDamage(text) {
  const match = /^\s*(\d*)d(\d+)(?:\s*([+-])\s*(\d+))?/i.exec(String(text ?? ''))
  const count = match ? Number(match[1] || 1) : 0
  const sides = match ? Number(match[2]) : 0
  if (count < 1 || sides < 1) throw new RangeError(`This weapon has no damage die: ${text}`)
  const bonus = match[4] ? Number(match[4]) * (match[3] === '-' ? -1 : 1) : 0
  return { count, sides, bonus }
}

export function hasDamageDie(slot) {
  try { return Boolean(parseDamage(slot.formDamage ?? slot.damageDie)) } catch { return false }
}

export function ferocityDamage(spellLevel, hasForm) {
  return hasForm && spellLevel !== null ? Math.ceil(spellLevel / 3) : 0
}

export function rearCrits(rear, hasBackstab, weaponName) {
  if (!rear) return 0
  return hasBackstab && QUICK_WEAPONS.includes(weaponName) ? 2 : 1
}

export function committedStrikesBonus({ slot, mainIndex, offIndex, hasSkill, damageBonus }) {
  if (!hasSkill || !Object.hasOwn(COMMITTED_STRIKES_WEAPONS, slot.name)) return 0
  const needsTwoHands = COMMITTED_STRIKES_WEAPONS[slot.name]
  const twoHanded = offIndex === mainIndex || (needsTwoHands && offIndex === null)
  return twoHanded ? damageBonus : 0
}

// ── TARGETING ─────────────────────────────────────────────────────────────────

// place: 'evaded' | 'shield' | 'anywhere' | a key of LOCATIONS
export function locate(targeting) {
  if (targeting <= -11) return { place: 'evaded', crits: 0 }
  if (targeting <= 0) return { place: 'shield', crits: 0 }
  if (targeting <= 12) return { place: 'torso', crits: 0 }
  if (targeting <= 14) return { place: 'rLeg', crits: 0 }
  if (targeting <= 16) return { place: 'lLeg', crits: 0 }
  if (targeting === 17) return { place: 'rArm', crits: 0 }
  if (targeting === 18) return { place: 'lArm', crits: 0 }
  if (targeting === 19) return { place: 'head', crits: 0 }
  if (targeting <= 24) return { place: 'anywhere', crits: 0 }
  if (targeting <= 29) return { place: 'anywhere', crits: 1 }
  return { place: 'anywhere', crits: 2 }
}

// Half damage is halved before shields and armor, rounded down
const halve = (total, isHalved) => (isHalved ? Math.floor(total / 2) : total)

// Rolls targeting and damage for one hand. Nothing is taken off the target yet.
// special: a special attack made with this hand, or null: { name, and any of
//   damage, precision (bonuses), noPrecision, halvePrecision, doubleShield (true) }
export function rollTargeting({ hand, slot, crits, committed = 0, special = null, attack, target, roll = rollDie }) {
  const { mov, rear, hasBackstab, waveRank, stoneRank, extraDamage, ferocity } = attack
  const critsFromRear = rearCrits(rear, hasBackstab, slot.name)

  const fullPrecision = special?.noPrecision ? 0
    : slot.precision + movBonus(slot.movPrecisionRate, mov) + waveRank + (special?.precision ?? 0)
  const fullEvasion = (rear ? target.rearEvasion : target.evasion + target.parryBonus) + target.windRank
  const cappedPrecision = Math.min(MAX_PRECISION, fullPrecision)
  const precision = special?.halvePrecision ? Math.floor(cappedPrecision / 2) : cappedPrecision
  const evasion = Math.min(MAX_EVASION, fullEvasion)
  const d20 = roll(20)
  const targeting = d20 + precision - evasion
  const { place, crits: critsFromLocation } = locate(targeting)

  // A druid form's attack carries its own bonus in place of the weapon's
  const die = parseDamage(slot.formDamage ?? slot.damageDie)
  const dice = Array.from({ length: die.count }, () => roll(die.sides))
  const critCount = crits + critsFromRear + critsFromLocation
  const damage = {
    die: `${die.count}d${die.sides}`,
    dice,
    weapon: slot.formDamage != null ? die.bonus : slot.damage,
    mov: movBonus(slot.movDamageRate, mov),
    stone: stoneRank,
    extra: extraDamage,
    committed,
    special: special?.damage ?? 0,
    ferocity,
    crits: critCount * slot.critDamage,
  }
  const diceTotal = dice.reduce((sum, value) => sum + value, 0)
  const total = diceTotal + damage.weapon + damage.mov + damage.stone + damage.extra
    + damage.committed + damage.special + damage.ferocity + damage.crits

  return {
    hand,
    label: slot.slotLabel || slot.name,
    precision,
    precisionCapped: fullPrecision > MAX_PRECISION,
    evasion,
    evasionCapped: fullEvasion > MAX_EVASION,
    d20,
    targeting,
    place,
    crits: { rolled: crits, rear: critsFromRear, location: critsFromLocation, total: critCount },
    damage: { ...damage, total: halve(Math.max(0, total), attack.isHalved) },
    isHalved: attack.isHalved,
    bypass: slot.armorBypass + movBonus(slot.movBypassRate, mov),
    breaches: slot.breaches,
    special: special?.name ?? null,
    doubleShield: special?.doubleShield === true,
  }
}

// The damage it takes to remove this much shield HP
const shieldCost = (shieldLost, doubleShield) => (doubleShield ? Math.ceil(shieldLost / 2) : shieldLost)

// ── TAKING DAMAGE ─────────────────────────────────────────────────────────────

// Order: shield -> barrier -> armor -> natural AR -> temp HP -> HP.
// doubleShield: damage past the shield's AR counts twice against its HP. Only what it
//   took to break the shield is used up, so the rest carries on at normal strength.
// `target` is never changed; `remaining` is a copy with this hit taken off.
//
// outcome: 'evaded' | 'shieldUndamaged' | 'shieldDamaged' | 'barrierAbsorbed'
//        | 'noDamage' | 'tempAbsorbed' | 'hit'
export function resolveDamage({ damage, place, bypass = 0, breaches = 0, doubleShield = false, target }) {
  const remaining = { ...target, breaches: { ...target.breaches } }
  const result = {
    outcome: 'evaded', location: null, shieldLost: 0, shieldBroken: false, barrierLost: 0,
    effectiveAR: null, naturalAR: null, tempLost: 0, hpLost: 0, breachesCaused: 0, remaining,
  }
  const finish = (outcome) => ({ ...result, outcome })

  if (place === 'evaded') return finish('evaded')

  let left = damage
  result.location = place
  if (place === 'shield') {
    result.location = null
    if (target.shieldHP <= 0) return finish('evaded')
    const shieldDamage = left - target.shieldAR
    if (shieldDamage <= 0) return finish('shieldUndamaged')
    result.shieldLost = Math.min(shieldDamage * (doubleShield ? 2 : 1), target.shieldHP)
    remaining.shieldHP = target.shieldHP - result.shieldLost
    if (remaining.shieldHP > 0) return finish('shieldDamaged')
    // Broken: whatever is left carries on into the torso
    result.shieldBroken = true
    result.location = 'torso'
    left = shieldDamage - shieldCost(target.shieldHP, doubleShield)
  }
  if (!Object.hasOwn(LOCATIONS, result.location)) throw new RangeError(`Unknown body part: ${place}`)

  if (left > 0 && target.barrierHP > 0) {
    result.barrierLost = Math.min(left, target.barrierHP)
    remaining.barrierHP = target.barrierHP - result.barrierLost
    left -= result.barrierLost
    if (left === 0) return finish('barrierAbsorbed')
  }

  const { location } = result
  result.effectiveAR = Math.max(0, target.ar[location] + target.bonusAR - target.breaches[location] - bypass)
  result.naturalAR = target.naturalAR
  if (result.effectiveAR >= left) return finish('noDamage')

  // Past the armor, so it is breached even if nothing gets any further
  result.breachesCaused = target.immuneToBreaches?.includes(location) ? 0 : breaches
  remaining.breaches[location] += result.breachesCaused

  left = Math.max(0, left - result.effectiveAR - target.naturalAR)
  if (left > 0 && target.tempHP > 0) {
    result.tempLost = Math.min(left, target.tempHP)
    remaining.tempHP = target.tempHP - result.tempLost
    left -= result.tempLost
    if (left === 0) return finish('tempAbsorbed')
  }
  result.hpLost = left
  return finish('hit')
}

// ── WHOLE ATTACK ──────────────────────────────────────────────────────────────

function finishHand(progress, rolled, place) {
  const { remaining, ...resolution } = resolveDamage({
    damage: rolled.damage.total, place, bypass: rolled.bypass, breaches: rolled.breaches,
    doubleShield: rolled.doubleShield, target: progress.target,
  })
  return {
    ...progress,
    waiting: null,
    target: remaining,
    results: [...progress.results, { ...rolled, ...resolution }],
  }
}

// Works through the hands in order, stopping if one needs a body part chosen
function advance(progress, roll) {
  let current = progress
  while (!current.waiting && current.queue.length > 0) {
    const [next, ...queue] = current.queue
    const rolled = rollTargeting({ ...next, attack: current.attack, target: current.target, roll })
    current = { ...current, queue }
    current = rolled.place === 'anywhere'
      ? { ...current, waiting: rolled }
      : finishHand(current, rolled, rolled.place)
  }
  return current
}

// slots, mainIndex and offIndex work as in rollCombat().
// special: a special attack, or null: { name, main, offhand }, where each hand is null or
//   what rollTargeting() takes
// isHalved: the target takes half damage
// onlyHand: 'main' or 'offhand' if the other hand doesn't attack this target, or null
// Returns { results, waiting, target, ... }:
//   results  finished hands, offhand first
//   waiting  a hand that hit "Anywhere": call chooseLocation() to carry on
//   target   the defenses left after the finished hands
export function rollDamage({
  slots, mainIndex, offIndex = null, target, mov = 0, mainCrits = 0, offCrits = 0,
  rear = false, hasBackstab = false, waveRank = 0, stoneRank = 0, extraDamage = 0,
  damageBonus = 0, hasCommittedStrikes = false, ferocityLevel = null, hasForm = false, special = null,
  isHalved = false, onlyHand = null, roll = rollDie,
}) {
  const main = slots[mainIndex]
  if (!main || main.error) throw new Error('Choose a main hand weapon')
  requireWhole(mov, 0, 'Margin of Victory')
  requireWhole(mainCrits, 0, 'Crits')
  requireWhole(offCrits, 0, 'Offhand crits')
  if (!Number.isInteger(extraDamage)) throw new RangeError('Extra damage must be a whole number')
  if (ferocityLevel !== null) requireWhole(ferocityLevel, 1, 'Ferocity spell level')

  // Same rule as the combat roll: two-handed and shield offhands don't attack
  const off = offIndex === null || offIndex === mainIndex || offIndex === SHIELD_SLOT ? null : slots[offIndex]
  const specialFor = (hand) => (special?.[hand] ? { ...special[hand], name: special.name } : null)
  const queue = []
  if (off && !off.error && onlyHand !== 'main') queue.push({ hand: 'offhand', slot: off, crits: offCrits, special: specialFor('offhand') })
  if (onlyHand !== 'offhand') queue.push({
    hand: 'main', slot: main, crits: mainCrits, special: specialFor('main'),
    committed: committedStrikesBonus({ slot: main, mainIndex, offIndex, hasSkill: hasCommittedStrikes, damageBonus }),
  })

  const attack = {
    mov, rear, hasBackstab, waveRank, stoneRank, extraDamage, isHalved,
    ferocity: ferocityDamage(ferocityLevel, hasForm),
  }
  return advance({ attack, queue, target, waiting: null, results: [] }, roll)
}

export function chooseLocation(progress, location, roll = rollDie) {
  if (!progress.waiting) throw new Error('No hit is waiting for a body part')
  if (!Object.hasOwn(LOCATIONS, location)) throw new RangeError(`Unknown body part: ${location}`)
  return advance(finishHand(progress, progress.waiting, location), roll)
}

// ── DESCRIBING A RESULT ───────────────────────────────────────────────────────

const signed = (value) => (value < 0 ? `- ${-value}` : `+ ${value}`)

// "2d8 (3 + 6) + 4 weapon + 16 from 1 crit"
// marginName: what the bonus for winning well is called, 'MoV' or 'Hit Surplus'
export function damageText({ damage, crits, special, isHalved }, marginName = 'MoV') {
  const parts = [
    [damage.weapon, 'weapon'], [damage.mov, marginName], [damage.stone, 'Stone Stance'], [damage.extra, 'extra'],
    [damage.committed, 'Committed Strikes'], [damage.special, special], [damage.ferocity, 'Ferocity'],
    [damage.crits, `from ${crits.total} crit${crits.total === 1 ? '' : 's'}`],
  ]
  const added = parts.filter(([value]) => value !== 0).map(([value, name]) => ` ${signed(value)} ${name}`)
  return `${damage.die} (${damage.dice.join(' + ')})${added.join('')}${isHalved ? ', halved' : ''}`
}

// "Torso", "Shield, then Torso", "Anywhere: Head"
export function locationText({ place, location }) {
  if (place === 'evaded') return 'Evaded'
  if (place === 'shield') return location ? `Shield, then ${LOCATIONS[location]}` : 'Shield'
  if (place === 'anywhere') return location ? `Anywhere: ${LOCATIONS[location]}` : 'Anywhere'
  return LOCATIONS[location]
}

// What happened, in order. tone: 'info' | 'none' (no damage) | 'hp'
export function outcomeLines(hand, targetName) {
  const lines = []
  const add = (tone, text) => lines.push({ tone, text })

  if (hand.outcome === 'evaded') {
    add('none', hand.place === 'shield' ? 'Evaded! There is no shield to hit.' : 'Evaded!')
    return lines
  }
  if (hand.outcome === 'shieldUndamaged') add('none', 'Hits the shield. No damage to it.')
  if (hand.shieldLost > 0) add('info', `Shield loses ${hand.shieldLost} HP${hand.shieldBroken ? ' and breaks' : ''}${hand.doubleShield ? ' (double damage)' : ''}`)
  if (hand.barrierLost > 0) add('info', `Barrier loses ${hand.barrierLost} HP`)
  if (hand.effectiveAR !== null) {
    add('info', `Against AR ${hand.effectiveAR}${hand.naturalAR > 0 ? `, Natural AR ${hand.naturalAR}` : ''}`)
  }
  if (hand.tempLost > 0) add('info', `Temp HP reduced by ${hand.tempLost}`)
  if (hand.hpLost > 0) add('hp', `${targetName} loses ${hand.hpLost} HP in the ${LOCATIONS[hand.location]}`)
  else if (hand.outcome !== 'shieldUndamaged') add('none', `No HP lost`)
  if (hand.breachesCaused > 0) add('info', `${LOCATIONS[hand.location]} AR reduced by ${hand.breachesCaused}`)
  return lines
}

// What the offhand did that changed things for the main hand
export function carriedOver(offhand, main) {
  const notes = []
  if (offhand.shieldBroken) notes.push('Shield already broken')
  else if (offhand.shieldLost > 0) notes.push(`Shield already down ${offhand.shieldLost} HP`)
  if (offhand.barrierLost > 0) notes.push(`Barrier already down ${offhand.barrierLost} HP`)
  if (offhand.tempLost > 0) notes.push(`Temp HP already down ${offhand.tempLost}`)
  if (offhand.breachesCaused > 0 && main.effectiveAR !== null && offhand.location === main.location) {
    notes.push(`${LOCATIONS[main.location]} AR already reduced by ${offhand.breachesCaused}`)
  }
  return notes
}

// ── CHECKING SHARED RESULTS ───────────────────────────────────────────────────
// Results arrive over a public channel, so each is rebuilt from known fields.
// Totals and locations are worked out again rather than trusted.

const OUTCOMES = ['evaded', 'shieldUndamaged', 'shieldDamaged', 'barrierAbsorbed', 'noDamage', 'tempAbsorbed', 'hit']
const DAMAGE_PARTS = ['weapon', 'mov', 'stone', 'extra', 'committed', 'special', 'ferocity', 'crits']
const LOSSES = ['shieldLost', 'barrierLost', 'tempLost', 'hpLost', 'breachesCaused']

const isInt = (value) => Number.isInteger(value) && Math.abs(value) < 100000
const isCount = (value) => isInt(value) && value >= 0
const cleanText = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '')

function cleanDamageHand(hand) {
  if (hand?.hand !== 'main' && hand?.hand !== 'offhand') return null
  const { d20, precision, evasion, damage, crits, location, outcome } = hand
  if (!isCount(d20) || d20 < 1 || d20 > 20 || !isInt(precision) || !isInt(evasion)) return null

  const [, count, sides] = /^(\d{1,2})d(\d{1,4})$/.exec(damage?.die) ?? []
  if (!count || !Array.isArray(damage.dice) || damage.dice.length !== Number(count)) return null
  if (!damage.dice.every(die => isCount(die) && die >= 1 && die <= Number(sides))) return null
  if (!DAMAGE_PARTS.every(part => isInt(damage[part])) || !isCount(crits?.rolled) || !isCount(crits.rear)) return null
  const isHalved = hand.isHalved === true
  const total = halve(Math.max(0, [...damage.dice, ...DAMAGE_PARTS.map(part => damage[part])].reduce((sum, n) => sum + n, 0)), isHalved)

  const targeting = d20 + precision - evasion
  const { place, crits: critsFromLocation } = locate(targeting)
  const isPart = typeof location === 'string' && Object.hasOwn(LOCATIONS, location)
  const locationFits = place === 'evaded' ? location === null
    : place === 'shield' ? location === null || location === 'torso'
      : place === 'anywhere' ? isPart : location === place
  if (!locationFits || !OUTCOMES.includes(outcome) || (place === 'evaded') > (outcome === 'evaded')) return null

  if (!LOSSES.every(key => isCount(hand[key])) || typeof hand.shieldBroken !== 'boolean') return null
  const doubleShield = hand.doubleShield === true
  if (shieldCost(hand.shieldLost, doubleShield) + hand.barrierLost + hand.tempLost + hand.hpLost > total) return null
  if ((hand.hpLost > 0 || hand.breachesCaused > 0) && !isPart) return null
  const armorOk = hand.effectiveAR === null ? hand.naturalAR === null : isPart && isCount(hand.effectiveAR) && isCount(hand.naturalAR)
  if (!armorOk) return null

  return {
    hand: hand.hand,
    label: cleanText(hand.label, 60) || 'Weapon',
    d20, precision, evasion, targeting, place, location, outcome,
    crits: { rolled: crits.rolled, rear: crits.rear, location: critsFromLocation, total: crits.rolled + crits.rear + critsFromLocation },
    damage: {
      die: damage.die, dice: [...damage.dice], total,
      ...Object.fromEntries(DAMAGE_PARTS.map(part => [part, damage[part]])),
    },
    ...Object.fromEntries(LOSSES.map(key => [key, hand[key]])),
    shieldBroken: hand.shieldBroken,
    special: cleanText(hand.special, 40) || null,
    doubleShield,
    isHalved,
    effectiveAR: hand.effectiveAR,
    naturalAR: hand.naturalAR,
  }
}

// { id, character, target (a name), mov, rear, hands, special (a special attack's name, or null) }, or null if anything is wrong
export function cleanDamageRoll(roll) {
  const id = cleanText(roll?.id, 64)
  if (!id || !isCount(roll.mov) || typeof roll.rear !== 'boolean' || !Array.isArray(roll.hands)) return null
  const hands = roll.hands.slice(0, 3).map(cleanDamageHand)
  if (hands.includes(null)) return null
  const order = hands.map(hand => hand.hand).join()
  if (!['main', 'offhand', 'offhand,main'].includes(order)) return null
  return {
    id,
    kind: 'damage',
    character: cleanText(roll.character, 60) || 'Unknown',
    target: cleanText(roll.target, 60) || 'Target',
    mov: roll.mov,
    rear: roll.rear,
    special: cleanText(roll.special, 40) || null,
    hands,
  }
}
