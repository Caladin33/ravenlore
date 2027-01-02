// Turns a character's sheet into something an NPC can attack.
// Pure functions: `stats` comes from calculate() and `armorTables` is data/armor.json.
import { DEFAULT_ACTIONS, DESPERATE_EVASION, FEND_OFF, FEND_OFF_BONUS, MAX_ACTIONS, MIN_ACTIONS, SHIELD_SLOT, UNARMED_SLOT, cleanSide } from './combatRoll.js'
import { LOCATIONS, cleanDamageRoll } from './damageRoll.js'
import { STANCES, hasShield, heldWeapons, knownStances } from './equipment.js'
import { defenseTactics } from './specialAttacks.js'
import { blankTarget } from './targets.js'

// 'auto' is what the sheet says now. Once a player has answered, main and off are slot
// indexes (off can be null) and stance is a key of STANCES or 'none', so later changes don't count.
export const DEFAULT_DEFENSE = {
  main: 'auto', off: 'auto', actions: DEFAULT_ACTIONS, stance: 'auto', ferocity: false, ferocityLevel: '1',
  tactic: null, // FEND_OFF or DESPERATE_EVASION
}

const whole = (value) => Math.trunc(Number(value)) || 0
const count = (value) => Math.max(0, whole(value))

// Codes such as "MW": size, then material. A shield that was never hit has no saved HP.
function shieldHPNow(character, armorTables) {
  const material = { L: 'Leather', W: 'Wood', M: 'Metal' }[character.armor?.shield?.type?.[1]]
  const max = armorTables.shieldMaterials.find(item => item.material === material)?.hp ?? 0
  return count(character.hp?.shieldCurrent ?? max)
}

// Checks the choices in the defense form against the character's current sheet.
// Someone who has never equipped anything gets a guess: their first weapon, and a shield if
// they have one and a hand is free.
// Returns { isSet (false for a guess), slots, mainIndex, offIndex, actions, stance,
//           waveRank, windRank, ferocityLevel, levelMissing, form, tactics (what they can use), tactic }
export function resolveDefense(character, stats, defense) {
  const held = heldWeapons(character, stats)
  const { slots, isSet } = held
  const available = (index) => Boolean(slots[index]) && !slots[index].error && /^d[1-9]\d*$/i.test(slots[index].combatDie)

  const firstWeapon = slots.findIndex((_, index) => index < SHIELD_SLOT && available(index))
  const autoMain = isSet ? held.mainIndex : firstWeapon === -1 ? UNARMED_SLOT : firstWeapon
  const mainIndex = available(defense.main) ? defense.main : autoMain
  const freeHand = slots[mainIndex]?.twoHanded !== true && mainIndex !== SHIELD_SLOT
  const autoOff = isSet ? held.offIndex : hasShield(character) && freeHand ? SHIELD_SLOT : null
  const offIndex = defense.off === 'auto' ? autoOff : available(defense.off) ? defense.off : null

  const stances = knownStances(character)
  const wanted = defense.stance === 'auto' ? held.stance : defense.stance
  const rankOf = (key) => (wanted === key ? stances.find(known => known.key === key)?.rank ?? 0 : 0)
  const level = /^[1-9]\d{0,2}$/.test(defense.ferocityLevel) ? Number(defense.ferocityLevel) : null

  const tactics = defenseTactics(character, { slots, mainIndex, offIndex })
  const tactic = tactics.some(({ name }) => name === defense.tactic) ? defense.tactic : null

  return {
    isSet: isSet || defense.main !== 'auto', slots, mainIndex, offIndex, actions: defense.actions,
    stance: stances.some(({ key }) => key === wanted) ? wanted : 'none',
    waveRank: rankOf('wave'),
    windRank: rankOf('wind'),
    ferocityLevel: defense.ferocity ? level : null,
    levelMissing: defense.ferocity && level === null && tactic !== DESPERATE_EVASION,
    form: stats.activeForm || null,
    tactics,
    tactic,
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
    // Fend Off doesn't help from the rear. The damage rules keep the total to 20.
    evasion: whole(usesShield ? stats.evasion : stats.evasionNoShield) + (setup.tactic === FEND_OFF ? FEND_OFF_BONUS : 0),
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

// "Sword and Shield · Wind Stance", or "Claymore in both hands · Bear form"
export function defenseText({ slots, mainIndex, offIndex, stance, form }) {
  const name = (index) => slots[index].slotLabel || slots[index].name
  const weapons = offIndex === null ? name(mainIndex)
    : offIndex === mainIndex ? `${name(mainIndex)} in both hands` : `${name(mainIndex)} and ${name(offIndex)}`
  return [weapons, STANCES[stance], form && `${form} form`].filter(Boolean).join(' · ')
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
  if (!roll || !isWhole(main, 0, UNARMED_SLOT) || (off !== null && !isWhole(off, 0, UNARMED_SLOT))) return null
  if (!isWhole(actions, MIN_ACTIONS, MAX_ACTIONS) || typeof ferocity !== 'boolean') return null
  if (stance !== 'none' && !Object.hasOwn(STANCES, String(stance))) return null
  if (typeof ferocityLevel !== 'string') return null
  return { id, declined: false, roll, defense: { main, off, actions, stance, ferocity, ferocityLevel: ferocityLevel.slice(0, 3), tactic: roll.tactic } }
}
