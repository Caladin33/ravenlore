// Turns a character's sheet into something an NPC can attack.
// Pure functions: `stats` comes from calculate() and `armorTables` is data/armor.json.
import { DEFAULT_ACTIONS, MAX_ACTIONS, MIN_ACTIONS, SHIELD_SLOT, cleanSide } from './combatRoll.js'
import { COMMITTED_STRIKES_WEAPONS, LOCATIONS, cleanDamageRoll } from './damageRoll.js'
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

// Codes such as "MW": size, then material. A shield that was never hit has no saved HP.
function shieldHPNow(character, armorTables) {
  const material = { L: 'Leather', W: 'Wood', M: 'Metal' }[character.armor?.shield?.type?.[1]]
  const max = armorTables.shieldMaterials.find(item => item.material === material)?.hp ?? 0
  return count(character.hp?.shieldCurrent ?? max)
}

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

  // Parry adds the main weapon's precision, but not with Awkward weapons
  const main = slots[mainIndex]
  const canParry = stats.parryRank > 0 && main && !/awkward/i.test(main.weaponClass || '')

  return {
    ...blankTarget(),
    characterId: character._rowId ?? null,
    name: character.name || 'Unknown',
    evasion: whole(usesShield ? stats.evasion : stats.evasionNoShield),
    rearEvasion: whole(stats.rearEvasion),
    windRank,
    parryBonus: canParry ? count(main.precision) : 0,
    bonusAR: count(stats.bonusAR),
    naturalAR: count(stats.naturalArmor),
    shieldAR: usesShield ? count(stats.shieldAR) : 0,
    shieldHP: usesShield ? shieldHPNow(character, armorTables) : 0,
    barrierHP: count(character.hp?.barrierHP),
    tempHP: count(character.hp?.tempHP),
    ar: forEachPart(part => count(armorAR(part)) + count(stats.deflectionAR?.[part])),
    breaches: forEachPart(part => (immuneToBreaches.includes(part) ? 0 : count(armor[part]?.breaches))),
    immuneToBreaches,
  }
}

// ── APPLYING DAMAGE ───────────────────────────────────────────────────────────

const LOSSES = ['hpLost', 'breachesCaused', 'shieldLost', 'barrierLost', 'tempLost']
export const changesSheet = (hands) => hands.some(hand => LOSSES.some(key => hand[key] > 0))

// "Torso -6 HP, Torso AR -2, Barrier -5"
export function hitSummary(hands) {
  const total = (key) => hands.reduce((sum, hand) => sum + hand[key], 0)
  const parts = Object.entries(LOCATIONS).flatMap(([part, name]) => {
    const here = hands.filter(hand => hand.location === part)
    const lost = (key) => here.reduce((sum, hand) => sum + hand[key], 0)
    return [lost('hpLost') > 0 && `${name} -${lost('hpLost')} HP`, lost('breachesCaused') > 0 && `${name} AR -${lost('breachesCaused')}`]
  })
  return [
    ...parts,
    total('shieldLost') > 0 && `Shield -${total('shieldLost')}`,
    total('barrierLost') > 0 && `Barrier -${total('barrierLost')}`,
    total('tempLost') > 0 && `Temp HP -${total('tempLost')}`,
  ].filter(Boolean).join(', ')
}

// Takes a finished damage roll off a character. HP can go below 0.
// Returns { character: a changed copy, changes: [{ name, from, to }] }
export function applyHit({ character, stats, hands, armorTables }) {
  const hp = { ...character.hp, current: { ...character.hp?.current } }
  const armor = { ...character.armor }
  const changes = []
  const change = (name, from, to) => {
    const known = changes.find(item => item.name === name) // both hands can hit the same place
    if (known) known.to = to
    else if (from !== to) changes.push({ name, from, to })
    return to
  }
  const spend = (name, field, now, key) => {
    const lost = hands.reduce((sum, hand) => sum + hand[key], 0)
    if (lost > 0) hp[field] = change(name, now, Math.max(0, now - lost))
  }
  if (hasShield(character)) spend('Shield HP', 'shieldCurrent', shieldHPNow(character, armorTables), 'shieldLost')
  spend('Barrier HP', 'barrierHP', count(hp.barrierHP), 'barrierLost')
  spend('Temp HP', 'tempHP', count(hp.tempHP), 'tempLost')

  const maxHP = {
    torso: stats.hp.torso, head: stats.hp.head,
    rArm: stats.hp.arm, lArm: stats.hp.arm, rLeg: stats.hp.leg, lLeg: stats.hp.leg,
  }
  for (const { location, hpLost, breachesCaused } of hands) {
    if (hpLost > 0) {
      const now = whole(hp.current[location] ?? maxHP[location]) // nothing saved means full HP
      hp.current[location] = change(`${LOCATIONS[location]} HP`, now, now - hpLost)
    }
    if (breachesCaused > 0) {
      const now = count(armor[location]?.breaches)
      armor[location] = { ...armor[location], breaches: change(`${LOCATIONS[location]} breaches`, now, now + breachesCaused) }
    }
  }
  return { character: { ...character, hp, armor }, changes }
}

// A damage roll sent to a character's player: the roll plus characterId, or null
// isShot is there for shots only, whose `mov` is their Hit Surplus
export function cleanHit(hit) {
  const roll = cleanDamageRoll(hit)
  const characterId = cleanText(hit?.characterId, 64)
  return roll && characterId ? { ...roll, characterId, ...(hit.isShot === true ? { isShot: true } : {}) } : null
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
