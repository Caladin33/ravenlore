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

export function ferocityDamage(spellLevel, hasForm) {
  return hasForm && spellLevel !== null ? Math.ceil(spellLevel / 3) : 0
}

export function rearCrits(rear, hasBackstab) {
  if (!rear) return 0
  return hasBackstab ? 2 : 1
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

// Rolls targeting and damage for one hand. Nothing is taken off the target yet.
export function rollTargeting({ hand, slot, crits, committed = 0, attack, target, roll = rollDie }) {
  const { mov, rear, waveRank, stoneRank, extraDamage, ferocity, critsFromRear } = attack

  const fullPrecision = slot.precision + movBonus(slot.movPrecisionRate, mov) + waveRank
  const fullEvasion = (rear ? target.rearEvasion : target.evasion + target.parryBonus) + target.windRank
  const precision = Math.min(MAX_PRECISION, fullPrecision)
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
    ferocity,
    crits: critCount * slot.critDamage,
  }
  const diceTotal = dice.reduce((sum, value) => sum + value, 0)
  const total = diceTotal + damage.weapon + damage.mov + damage.stone + damage.extra
    + damage.committed + damage.ferocity + damage.crits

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
    damage: { ...damage, total: Math.max(0, total) },
    bypass: slot.armorBypass + movBonus(slot.movBypassRate, mov),
    breaches: slot.breaches,
  }
}

// ── TAKING DAMAGE ─────────────────────────────────────────────────────────────

// Order: shield -> barrier -> armor -> natural AR -> temp HP -> HP.
// `target` is never changed; `remaining` is a copy with this hit taken off.
//
// outcome: 'evaded' | 'shieldUndamaged' | 'shieldDamaged' | 'barrierAbsorbed'
//        | 'noDamage' | 'tempAbsorbed' | 'hit'
export function resolveDamage({ damage, place, bypass = 0, breaches = 0, target }) {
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
    result.shieldLost = Math.min(shieldDamage, target.shieldHP)
    remaining.shieldHP = target.shieldHP - result.shieldLost
    if (remaining.shieldHP > 0) return finish('shieldDamaged')
    // Broken: whatever is left carries on into the torso
    result.shieldBroken = true
    result.location = 'torso'
    left = shieldDamage - target.shieldHP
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
  result.breachesCaused = breaches
  remaining.breaches[location] += breaches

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
    damage: rolled.damage.total, place, bypass: rolled.bypass, breaches: rolled.breaches, target: progress.target,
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
// Returns { results, waiting, target, ... }:
//   results  finished hands, offhand first
//   waiting  a hand that hit "Anywhere": call chooseLocation() to carry on
//   target   the defenses left after the finished hands
export function rollDamage({
  slots, mainIndex, offIndex = null, target, mov = 0, mainCrits = 0, offCrits = 0,
  rear = false, hasBackstab = false, waveRank = 0, stoneRank = 0, extraDamage = 0,
  damageBonus = 0, hasCommittedStrikes = false, ferocityLevel = null, hasForm = false, roll = rollDie,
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
  const queue = []
  if (off && !off.error) queue.push({ hand: 'offhand', slot: off, crits: offCrits })
  queue.push({
    hand: 'main', slot: main, crits: mainCrits,
    committed: committedStrikesBonus({ slot: main, mainIndex, offIndex, hasSkill: hasCommittedStrikes, damageBonus }),
  })

  const attack = {
    mov, rear, waveRank, stoneRank, extraDamage,
    ferocity: ferocityDamage(ferocityLevel, hasForm),
    critsFromRear: rearCrits(rear, hasBackstab),
  }
  return advance({ attack, queue, target, waiting: null, results: [] }, roll)
}

export function chooseLocation(progress, location, roll = rollDie) {
  if (!progress.waiting) throw new Error('No hit is waiting for a body part')
  if (!Object.hasOwn(LOCATIONS, location)) throw new RangeError(`Unknown body part: ${location}`)
  return advance(finishHand(progress, progress.waiting, location), roll)
}
