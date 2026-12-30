// Targets for damage rolls: defense stats only, for monsters and NPCs.
// The GM's list is saved in the GM's browser and shared live. Nothing goes to the database.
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
  }
}

// ── NPC TYPES ─────────────────────────────────────────────────────────────────
// Defense formulas from the Roll20 NPC Creator (Make_Npc). It gives every type
// 10 shield HP; here only the two types that carry a shield have any.

const half = (level) => Math.floor(level / 2)
const third = (level) => Math.floor(level / 3)
const quarter = (level) => Math.floor(level / 4)

export const MAX_LEVEL = 99
export const NPC_TYPES = {
  beast:  { label: 'Beast',           stats: () => ({ evasion: 4, rearEvasion: 2, ar: 0 }) },
  cat:    { label: 'Dualbeast',       stats: () => ({ evasion: 6, rearEvasion: 3, ar: 0 }) },
  sneaky: { label: 'Sneaky Stabber',  stats: (level) => ({ evasion: half(level) + 5, rearEvasion: quarter(level) + 3, ar: third(level) + 1 }) },
  tank:   { label: 'Shield Tank',     stats: (level) => ({ evasion: 14, rearEvasion: 0, ar: third(level) + 5, shieldAR: 12, shieldHP: 35 }) },
  basher: { label: 'Armored Basher',  stats: (level) => ({ evasion: 0, rearEvasion: 0, ar: third(level) + 5 }) },
  archer: { label: 'Archer',          stats: (level) => ({ evasion: 4, rearEvasion: 2, ar: third(level) + 1 }) },
  ace:    { label: 'Ace Archer',      stats: (level) => ({ evasion: 6, rearEvasion: 3, ar: third(level) + 1 }) },
  spear:  { label: 'Spear and Shield', stats: (level) => ({ evasion: 10, rearEvasion: 0, ar: third(level) + 3, shieldAR: 5, shieldHP: 40 }) },
}

export function npcTarget(type, level) {
  if (!Object.hasOwn(NPC_TYPES, type)) throw new RangeError(`Unknown NPC type: ${type}`)
  if (!isWhole(level, { min: 1, max: MAX_LEVEL })) throw new RangeError(`Level must be a whole number from 1 to ${MAX_LEVEL}`)
  const { ar, ...stats } = NPC_TYPES[type].stats(level)
  return { ...blankTarget(), ...stats, name: `${NPC_TYPES[type].label} ${level}`, ar: everyPart(ar) }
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

export function cleanTarget(target) {
  const text = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '')
  const id = text(target?.id, 64)
  const name = text(target?.name, MAX_NAME_LENGTH)
  const ar = cleanParts(target?.ar)
  const breaches = cleanParts(target?.breaches)
  if (!id || !name || !ar || !breaches) return null
  const fields = Object.entries(TARGET_FIELDS)
  if (!fields.every(([field, range]) => isWhole(target[field], range))) return null
  return { id, name, ...Object.fromEntries(fields.map(([field]) => [field, target[field]])), ar, breaches }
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
