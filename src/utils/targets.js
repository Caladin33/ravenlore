// Targets: defense and attack stats for monsters and NPCs.
// The GM's list is saved in the GM's browser and shared live. Nothing goes to the database.
import { DEFAULT_ACTIONS, MAX_ACTIONS, MIN_ACTIONS } from './combatRoll.js'
import { LOCATIONS } from './damageRoll.js'

export const MAX_TARGETS = 30
export const MAX_NAME_LENGTH = 60

// Every single-number stat, with the values allowed
export const TARGET_FIELDS = {
  evasion:     { label: 'Evasion', min: -99, max: 99 },
  rearEvasion: { label: 'Rear Evasion', min: -99, max: 99 },
  windRank:    { label: 'Wind Stance rank', min: 0, max: 99 },
  parryBonus:  { label: 'Parry bonus', min: 0, max: 99 },
  bonusAR:     { label: 'Bonus AR', min: 0, max: 999 },
  naturalAR:   { label: 'Natural AR', min: 0, max: 999 },
  shieldAR:    { label: 'Shield AR', min: 0, max: 999 },
  shieldHP:    { label: 'Shield HP', min: 0, max: 9999 },
  barrierHP:   { label: 'Barrier HP', min: 0, max: 9999 },
  tempHP:      { label: 'Temp HP', min: 0, max: 9999 },
}
export const PART_RANGE = { min: 0, max: 999 } // AR and breaches for each body part

// Attack stats for each hand, with the same names as calculate()'s melee slots
export const HAND_FIELDS = {
  expertise:   { label: 'Expertise', min: -99, max: 999 },
  damage:      { label: 'Damage bonus', min: -99, max: 999 },
  precision:   { label: 'Precision', min: -99, max: 99 },
  critNumber:  { label: 'Crit number', min: 0, max: 999 }, // 0 = never crits
  critDamage:  { label: 'Crit damage', min: 0, max: 999 },
  breaches:    { label: 'Breaches', min: 0, max: 99 },
  armorBypass: { label: 'Armor bypass', min: 0, max: 999 },
}
export const HAND_DICE = {
  combatDie: { label: 'Combat die', pattern: /^d[1-9]\d{0,2}$/ },             // d10
  damageDie: { label: 'Damage die', pattern: /^[1-9]\d?d[1-9]\d{0,2}$/ },     // 1d8
}
// Shared by both hands: how much each point of MoV adds
export const RATE_FIELDS = {
  movDamageRate:    { label: 'MoV damage rate' },
  movPrecisionRate: { label: 'MoV precision rate' },
  movBypassRate:    { label: 'MoV bypass rate' },
}
// A ranged weapon, with the same names as calculate()'s ranged slots.
// Crits come from the dice, so there is no crit number.
export const RANGED_FIELDS = {
  marksmanship: { label: 'To Hit', min: -99, max: 999 },
  ...Object.fromEntries(['damage', 'precision', 'critDamage', 'breaches', 'armorBypass'].map(field => [field, HAND_FIELDS[field]])),
}
// How much each point of Hit Surplus adds
export const RANGED_RATE_FIELDS = {
  hsDamageRate:      { label: 'Surplus damage rate' },
  hsPrecisionRate:   { label: 'Surplus precision rate' },
  hsArmorBypassRate: { label: 'Surplus bypass rate' },
}
export const RATE_RANGE = { min: 0, max: 9.99 }
export const ACTIONS_RANGE = { min: MIN_ACTIONS, max: MAX_ACTIONS }

const isWhole = (value, { min, max }) => Number.isInteger(value) && value >= min && value <= max
const everyPart = (value) => Object.fromEntries(Object.keys(LOCATIONS).map(part => [part, value]))

export function newId() {
  return Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('')
}

export function blankTarget() {
  return {
    id: newId(),
    name: '',
    ...Object.fromEntries(Object.keys(TARGET_FIELDS).map(field => [field, 0])),
    ar: everyPart(0),
    breaches: everyPart(0),
    attack: null, // null = can't attack or fight back
  }
}

// The targets ticked for an attack on several: [{ target, isRear }]
// choice: { picked: [{ id, isRear }], customs: [targets typed in by the player] }
// exceptId: a target that is already being attacked
export function chosenTargets(targets, { picked, customs }, exceptId = null) {
  return [...targets, ...customs].filter(({ id }) => id !== exceptId).flatMap(target => {
    const pick = picked.find(({ id }) => id === target.id)
    return pick ? [{ target, isRear: pick.isRear }] : []
  })
}

export function blankHand(name = '') {
  return {
    name, combatDie: 'd10', damageDie: '1d4',
    ...Object.fromEntries(Object.keys(HAND_FIELDS).map(field => [field, 0])),
    critNumber: 20, critDamage: 4,
  }
}

export function blankAttack() {
  return {
    actions: DEFAULT_ACTIONS, movDamageRate: 0.25, movPrecisionRate: 0.5, movBypassRate: 0,
    main: blankHand('Weapon'), offhand: null, ranged: null,
  }
}

export function blankRanged(name = 'Bow') {
  return {
    name, combatDie: 'd10', damageDie: '1d8',
    ...Object.fromEntries(Object.keys(RANGED_FIELDS).map(field => [field, 0])),
    critDamage: 8, hsDamageRate: 0.5, hsPrecisionRate: 1, hsArmorBypassRate: 0,
  }
}

// The target's weapons as rollCombat() and rollDamage() expect them, or null
export function npcSlots(target) {
  if (!target.attack) return null
  const { main, offhand, movDamageRate, movPrecisionRate, movBypassRate } = target.attack
  const slot = (hand) => hand && { ...hand, slotLabel: hand.name, movDamageRate, movPrecisionRate, movBypassRate }
  return { slots: [slot(main), slot(offhand), null, null, null], mainIndex: 0, offIndex: offhand ? 1 : null }
}

// The target's ranged weapon as rollShot() and shotDamage() expect it, or null
export function npcRangedSlot(target) {
  const ranged = target.attack?.ranged
  return ranged ? { ...ranged, slotLabel: ranged.name } : null
}

// ── NPC TYPES ─────────────────────────────────────────────────────────────────
// Formulas from the Roll20 NPC Creator (Make_Npc), except:
//   - it gives every type 10 shield HP; here only types that carry a shield have any
//   - it works out breaches, then saves 0 for the weapon in use; here they count

const half = (level) => Math.floor(level / 2)
const third = (level) => Math.floor(level / 3)
const quarter = (level) => Math.floor(level / 4)
const fifth = (level) => Math.floor(level / 5)
const fighter = (level) => Math.floor((level * 3) / 2) + 5 // expertise

export const MAX_LEVEL = 99
export const NPC_TYPES = {
  // weapons: main hand, then the offhand if it attacks
  // ranged: for archers, who keep their attack stats for fighting up close
  beast: {
    label: 'Beast',
    stats: () => ({ evasion: 4, rearEvasion: 2, ar: 0 }),
    weapons: ['Bite'],
    attack: (level) => ({ expertise: fighter(level), die: 8, damage: third(level), precision: half(level) + 5, breaches: 0 }),
  },
  cat: {
    label: 'Dualbeast',
    stats: () => ({ evasion: 6, rearEvasion: 3, ar: 0 }),
    weapons: ['Left Claw', 'Right Claw'],
    attack: (level) => ({ expertise: fighter(level), die: 6, damage: third(level), precision: half(level) + 5, breaches: 0 }),
  },
  sneaky: {
    label: 'Sneaky Stabber',
    stats: (level) => ({ evasion: half(level) + 5, rearEvasion: quarter(level) + 3, ar: third(level) + 1 }),
    weapons: ['Right Dagger', 'Left Dagger'],
    attack: (level) => ({ expertise: fighter(level), die: 4, damage: third(level), precision: half(level) + 5, breaches: 1 }),
  },
  tank: {
    label: 'Shield Tank',
    stats: (level) => ({ evasion: 14, rearEvasion: 0, ar: third(level) + 5, shieldAR: 12, shieldHP: 35 }),
    weapons: ['Long Sword'],
    attack: (level) => ({ expertise: fighter(level) - 2, die: 8, damage: third(level), precision: fifth(level), breaches: 2 }),
  },
  basher: {
    label: 'Armored Basher',
    stats: (level) => ({ evasion: 0, rearEvasion: 0, ar: third(level) + 5 }),
    weapons: ['Great Sword'],
    attack: (level) => ({ combatDie: 8, expertise: fighter(level) - 2, die: 12, damage: half(level) + 10, precision: quarter(level), breaches: 3 }),
  },
  archer: {
    label: 'Archer',
    stats: (level) => ({ evasion: 4, rearEvasion: 2, ar: third(level) + 1 }),
    weapons: ['Bow'],
    attack: (level) => ({ expertise: 5, die: 8, damage: fifth(level), precision: fifth(level), breaches: 0 }),
    ranged: (level) => ({ marksmanship: third(level) + 3, damage: fifth(level), precision: fifth(level) }),
  },
  ace: {
    label: 'Ace Archer',
    stats: (level) => ({ evasion: 6, rearEvasion: 3, ar: third(level) + 1 }),
    weapons: ['Bow'],
    attack: (level) => ({ expertise: 9, die: 8, damage: third(level), precision: third(level), breaches: 0 }),
    ranged: (level) => ({ marksmanship: third(level) + 6, damage: third(level), precision: third(level) }),
  },
  spear: {
    label: 'Spear and Shield',
    stats: (level) => ({ evasion: 10, rearEvasion: 0, ar: third(level) + 3, shieldAR: 5, shieldHP: 40 }),
    weapons: ['Spear'],
    attack: (level) => ({ expertise: fighter(level) - 1, die: 8, damage: third(level), precision: fifth(level), breaches: 1 }),
  },
}

function npcAttack({ weapons, attack, ranged }, level) {
  const { die, combatDie = 10, ...numbers } = attack(level)
  const [main, offhand] = weapons.map(name => ({
    ...blankHand(name), ...numbers,
    combatDie: `d${combatDie}`, damageDie: `1d${die}`, critNumber: combatDie * 2, critDamage: die,
  }))
  return { ...blankAttack(), main, offhand: offhand ?? null, ranged: ranged ? { ...blankRanged(), ...ranged(level) } : null }
}

export function npcTarget(type, level) {
  if (!Object.hasOwn(NPC_TYPES, type)) throw new RangeError(`Unknown NPC type: ${type}`)
  if (!isWhole(level, { min: 1, max: MAX_LEVEL })) throw new RangeError(`Level must be a whole number from 1 to ${MAX_LEVEL}`)
  const { ar, ...stats } = NPC_TYPES[type].stats(level)
  return { ...blankTarget(), ...stats, name: `${NPC_TYPES[type].label} ${level}`, ar: everyPart(ar), attack: npcAttack(NPC_TYPES[type], level) }
}

// "Goblin" -> "Goblin #2", skipping names already in use
export function copyTarget(target, existing) {
  const names = new Set(existing.map(t => t.name))
  const base = target.name.replace(/ #\d+$/, '').slice(0, MAX_NAME_LENGTH - 5)
  let number = 2
  while (names.has(`${base} #${number}`)) number++
  return { ...structuredClone(target), id: newId(), name: `${base} #${number}` }
}

// ── CHECKING ──────────────────────────────────────────────────────────────────
// Lists arrive over a public channel, so each target is rebuilt from known fields.

function cleanParts(parts) {
  const keys = Object.keys(LOCATIONS)
  if (!keys.every(part => isWhole(parts?.[part], PART_RANGE))) return null
  return Object.fromEntries(keys.map(part => [part, parts[part]]))
}

const text = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '')

function cleanHand(hand, fields = HAND_FIELDS) {
  const name = text(hand?.name, MAX_NAME_LENGTH)
  if (!name) return null
  const dice = Object.entries(HAND_DICE)
  const numbers = Object.entries(fields)
  if (!dice.every(([field, { pattern }]) => typeof hand[field] === 'string' && pattern.test(hand[field]))) return null
  if (!numbers.every(([field, range]) => isWhole(hand[field], range))) return null
  return { name, ...Object.fromEntries([...dice, ...numbers].map(([field]) => [field, hand[field]])) }
}

const isRate = (value) => Number.isFinite(value) && value >= RATE_RANGE.min && value <= RATE_RANGE.max

const cleanRates = (from, fields) => {
  const rates = Object.keys(fields)
  return rates.every(rate => isRate(from[rate])) ? Object.fromEntries(rates.map(rate => [rate, from[rate]])) : null
}

function cleanRanged(ranged) {
  const weapon = cleanHand(ranged, RANGED_FIELDS)
  const rates = cleanRates(ranged, RANGED_RATE_FIELDS)
  return weapon && rates ? { ...weapon, ...rates } : null
}

function cleanAttack(attack) {
  const main = cleanHand(attack.main)
  const offhand = attack.offhand ? cleanHand(attack.offhand) : null
  if (!main || (attack.offhand && !offhand) || !isWhole(attack.actions, ACTIONS_RANGE)) return null
  const rates = cleanRates(attack, RATE_FIELDS)
  // NPCs saved before ranged weapons existed have none
  const ranged = attack.ranged ? cleanRanged(attack.ranged) : null
  if (!rates || (attack.ranged && !ranged)) return null
  return { actions: attack.actions, ...rates, main, offhand, ranged }
}

export function cleanTarget(target) {
  const id = text(target?.id, 64)
  const name = text(target?.name, MAX_NAME_LENGTH)
  const ar = cleanParts(target?.ar)
  const breaches = cleanParts(target?.breaches)
  if (!id || !name || !ar || !breaches) return null
  // Targets saved before attack stats existed have none, and are still good
  const attack = target.attack ? cleanAttack(target.attack) : null
  if (target.attack && !attack) return null
  const fields = Object.entries(TARGET_FIELDS)
  if (!fields.every(([field, range]) => isWhole(target[field], range))) return null
  return { id, name, ...Object.fromEntries(fields.map(([field]) => [field, target[field]])), ar, breaches, attack }
}

// { updatedAt, targets } with bad or repeated targets dropped, or null if it isn't a list
export function cleanTargetList(list) {
  if (!Number.isSafeInteger(list?.updatedAt) || list.updatedAt < 1 || !Array.isArray(list.targets)) return null
  const seen = new Set()
  const targets = list.targets.slice(0, MAX_TARGETS).map(cleanTarget).filter(target => {
    if (!target || seen.has(target.id)) return false
    seen.add(target.id)
    return true
  })
  return { updatedAt: list.updatedAt, targets }
}

// ── SAVING IN THIS BROWSER ────────────────────────────────────────────────────

export const targetsKey = (campaignId) => `rl_targets_${campaignId}`

// null = this browser has never edited this campaign's targets
export function loadTargetList(campaignId) {
  try { return cleanTargetList(JSON.parse(localStorage.getItem(targetsKey(campaignId)))) }
  catch { return null }
}

export function saveTargetList(campaignId, list) {
  try {
    localStorage.setItem(targetsKey(campaignId), JSON.stringify(list))
    return true
  } catch (error) {
    console.error('Targets could not be saved on this device:', error)
    return false
  }
}
