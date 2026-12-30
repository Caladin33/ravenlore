// Turns a character's sheet into something an NPC can attack.
// Pure functions: `stats` comes from calculate() and `armorTables` is data/armor.json.
import { DEFAULT_ACTIONS, MAX_ACTIONS, MIN_ACTIONS, SHIELD_SLOT, cleanSide } from './combatRoll.js'
import { COMMITTED_STRIKES_WEAPONS, LOCATIONS } from './damageRoll.js'
import { blankTarget } from './targets.js'

export const DEFENSE_STANCES = { wave: 'Wave Stance', wind: 'Wind Stance', stone: 'Stone Stance' }

// main and off: a slot index. off can also be null for none.
// 'auto' picks the first weapon, and a shield if one is equipped and a hand is free.
export const DEFAULT_DEFENSE = {
  main: 'auto', off: 'auto', actions: DEFAULT_ACTIONS, stance: 'none', ferocity: false, ferocityLevel: '1',
}

const whole = (value) => Math.trunc(Number(value)) || 0
const count = (value) => Math.max(0, whole(value))
const hasShield = (character) => (character.armor?.shield?.type || 'None') !== 'None'

// Checks the choices in the defense form against the character's current sheet.
// Returns { slots, options, mainIndex, offIndex, actions, stance, stanceRanks,
//           waveRank, windRank, ferocityLevel, levelMissing }
export function resolveDefense(character, stats, defense) {
  // Four melee slots, then the shield at SHIELD_SLOT
  const slots = [...Array.from({ length: SHIELD_SLOT }, (_, i) => stats.meleeSlots[i] || null), stats.shieldSlot]
  const options = slots
    .map((slot, index) => ({ slot, index }))
    .filter(({ slot }) => slot && !slot.error && /^d[1-9]\d*$/i.test(slot.combatDie))
  const available = (index) => options.some(option => option.index === index)

  const mainIndex = available(defense.main) ? defense.main : (options[0]?.index ?? null)
  const needsTwoHands = COMMITTED_STRIKES_WEAPONS[slots[mainIndex]?.name] === true
  const shieldReady = hasShield(character) && available(SHIELD_SLOT) && mainIndex !== SHIELD_SLOT && !needsTwoHands
  const autoOff = shieldReady ? SHIELD_SLOT : null
  const offIndex = defense.off === 'auto' ? autoOff : available(defense.off) ? defense.off : null

  const stanceRanks = Object.fromEntries(Object.entries(DEFENSE_STANCES)
    .map(([key, name]) => [key, count(character.arcaneSkills?.[name]?.rank)]))
  const stance = stanceRanks[defense.stance] > 0 ? defense.stance : 'none'
  const level = /^[1-9]\d{0,2}$/.test(defense.ferocityLevel) ? Number(defense.ferocityLevel) : null

  return {
    slots, options, mainIndex, offIndex, actions: defense.actions, stance, stanceRanks,
    waveRank: stance === 'wave' ? stanceRanks.wave : 0,
    windRank: stance === 'wind' ? stanceRanks.wind : 0,
    ferocityLevel: defense.ferocity ? level : null,
    levelMissing: defense.ferocity && level === null,
  }
}

// The character's defenses in the same shape as an NPC target.
// setup: what resolveDefense() returned
export function characterTarget({ character, stats, setup, armorTables }) {
  const armor = character.armor || {}
  const { slots, mainIndex, offIndex, windRank } = setup
  const usesShield = hasShield(character) && [mainIndex, offIndex].includes(SHIELD_SLOT)

  // Same sums as the armor table on the sheet. Natural AR is added in the damage rules.
  const bodyArmor = (part) => armorTables.bodyArmor.find(item => item.code === (armor[part]?.type || 'None'))
  const armorAR = (part) => {
    if (part === 'head') return armorTables.helms.find(item => item.code === (armor.head?.type || 'None'))?.arHead
    return part === 'torso' ? bodyArmor(part)?.arTorso : bodyArmor(part)?.arArms
  }
  const parts = Object.keys(LOCATIONS)
  const immuneToBreaches = parts.filter(part => part !== 'head' && bodyArmor(part)?.special?.includes('Immune to Breaches'))
  const forEachPart = (value) => Object.fromEntries(parts.map(part => [part, value(part)]))

  // Codes such as "MW": size, then material
  const material = { L: 'Leather', W: 'Wood', M: 'Metal' }[armor.shield?.type?.[1]]
  const shieldMaxHP = armorTables.shieldMaterials.find(item => item.material === material)?.hp ?? 0

  // Parry adds the main weapon's precision, but not with Awkward weapons
  const main = slots[mainIndex]
  const canParry = stats.parryRank > 0 && main && !/awkward/i.test(main.weaponClass || '')

  return {
    ...blankTarget(),
    name: character.name || 'Unknown',
    evasion: whole(usesShield ? stats.evasion : stats.evasionNoShield),
    rearEvasion: whole(stats.rearEvasion),
    windRank,
    parryBonus: canParry ? count(main.precision) : 0,
    bonusAR: count(stats.bonusAR),
    naturalAR: count(stats.naturalArmor),
    shieldAR: usesShield ? count(stats.shieldAR) : 0,
    shieldHP: usesShield ? count(character.hp?.shieldCurrent ?? shieldMaxHP) : 0,
    barrierHP: count(character.hp?.barrierHP),
    tempHP: count(character.hp?.tempHP),
    ar: forEachPart(part => count(armorAR(part)) + count(stats.deflectionAR?.[part])),
    breaches: forEachPart(part => (immuneToBreaches.includes(part) ? 0 : count(armor[part]?.breaches))),
    immuneToBreaches,
  }
}

// ── CHECKING DEFENSE MESSAGES ─────────────────────────────────────────────────
// These arrive over a public channel, so each is rebuilt from known fields.

const cleanText = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '')
const isWhole = (value, min, max) => Number.isInteger(value) && value >= min && value <= max

// From the GM: { id, npcId, npcName, characterId }
export function cleanDefendAsk(ask) {
  const id = cleanText(ask?.id, 64)
  const npcId = cleanText(ask?.npcId, 64)
  const characterId = cleanText(ask?.characterId, 64)
  if (!id || !npcId || !characterId) return null
  return { id, npcId, npcName: cleanText(ask.npcName, 60) || 'An NPC', characterId }
}

// From the player: { id, declined: true }, or { id, declined: false, roll, defense }
// roll is what rollCombat() returned, and defense holds the choices behind it
export function cleanDefendAnswer(answer) {
  const id = cleanText(answer?.id, 64)
  if (!id) return null
  if (answer.declined === true) return { id, declined: true }

  const roll = cleanSide(answer.roll)
  const { main, off, actions, stance, ferocity, ferocityLevel } = answer.defense ?? {}
  if (!roll || !isWhole(main, 0, SHIELD_SLOT) || (off !== null && !isWhole(off, 0, SHIELD_SLOT))) return null
  if (!isWhole(actions, MIN_ACTIONS, MAX_ACTIONS) || typeof ferocity !== 'boolean') return null
  if (stance !== 'none' && !Object.hasOwn(DEFENSE_STANCES, String(stance))) return null
  if (typeof ferocityLevel !== 'string') return null
  return { id, declined: false, roll, defense: { main, off, actions, stance, ferocity, ferocityLevel: ferocityLevel.slice(0, 3) } }
}
