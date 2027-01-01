// What a character is holding, their stance, and how changes are described to the group.
// Pure functions: `stats` comes from calculate() and `armorTables` is data/armor.json.
//
// Saved as character.equipped:
//   { main, off: null (empty) or { slot: 'melee-0' | 'shield' | 'ranged-0', name }, stance }
// The same slot in both hands means one weapon held in both.
import { SHIELD_SLOT, UNARMED_SLOT } from './combatRoll.js'

export const EMPTY_HAND = ''
export const SHIELD_KEY = 'shield'
const SHIELD_NAME = 'Shield' // the size isn't saved, so a new shield size stays in hand

export const STANCES = { wave: 'Wave Stance', wind: 'Wind Stance', stone: 'Stone Stance', flame: 'Flame Stance' }

const SHIELD_SIZES = { S: 'Small', M: 'Medium', L: 'Large', T: 'Tower' }
const SHIELD_MATERIALS = { L: 'Leather', W: 'Wood', M: 'Metal' }
const ARMOR_PARTS = { head: 'Head', torso: 'Torso', rArm: 'Right Arm', lArm: 'Left Arm', rLeg: 'Right Leg', lLeg: 'Left Leg' }

const typeOf = (character, part) => character.armor?.[part]?.type || 'None'
export const hasShield = (character) => typeOf(character, 'shield') !== 'None'

// ── READING THE SHEET ─────────────────────────────────────────────────────────

// What's in the slot now: { name, label }, or null if there is nothing to hold
function slotContents(character, key) {
  if (key === SHIELD_KEY) {
    return hasShield(character) ? { name: SHIELD_NAME, label: `${SHIELD_SIZES[typeOf(character, 'shield')[0]] ?? 'Small'} Shield` } : null
  }
  const [, type, index] = /^(melee|ranged)-(\d)$/.exec(key) ?? []
  const slot = type && character.weapons?.[type]?.[index]
  return slot?.name ? { name: slot.name, label: slot.slotLabel || slot.name } : null
}

// Empty if the weapon has left its slot, or another has taken its place
function savedHand(character, hand) {
  if (typeof hand?.slot !== 'string') return null
  const contents = slotContents(character, hand.slot)
  return contents && contents.name === hand.name ? { key: hand.slot, ...contents } : null
}

// [{ key: 'wave', name, rank }] for the stances a character knows
export function knownStances(character) {
  return Object.entries(STANCES)
    .map(([key, name]) => ({ key, name, rank: parseInt(character.arcaneSkills?.[name]?.rank) || 0 }))
    .filter(({ rank }) => rank > 0)
}

// Everything that can be held: [{ key, name, label, slot (from stats), twoHanded }]
export function handOptions(character, stats) {
  const keys = [
    ...stats.meleeSlots.map((slot, i) => [`melee-${i}`, slot]),
    [SHIELD_KEY, stats.shieldSlot],
    ...stats.rangedSlots.map((slot, i) => [`ranged-${i}`, slot]),
  ]
  return keys.flatMap(([key, slot]) => {
    const contents = slotContents(character, key)
    if (!contents || !slot || slot.error || !/^d[1-9]\d*$/i.test(slot.combatDie)) return []
    return [{ key, ...contents, slot, twoHanded: slot.twoHanded === true }]
  })
}

// ── CHOOSING ──────────────────────────────────────────────────────────────────

// One-handed melee weapons can be held in both hands. Fists, shields and thrown weapons can't.
const canHoldInBoth = ({ key, name, twoHanded }) => twoHanded || (key.startsWith('melee-') && name !== 'Unarmed')

// Turns two choices into hands that are possible. The main hand wins a conflict.
export function fitHands(options, { main, off }) {
  const find = (key) => options.find(option => option.key === key) ?? null
  const [mainItem, offItem] = [find(main), find(off)]
  const bothHands = [mainItem, offItem].find(item => item?.twoHanded)
  if (mainItem?.twoHanded || (bothHands && !mainItem)) return { main: bothHands.key, off: bothHands.key }
  if (bothHands || (offItem && offItem === mainItem && !canHoldInBoth(mainItem))) return { main: mainItem.key, off: EMPTY_HAND }
  return { main: mainItem?.key ?? EMPTY_HAND, off: offItem?.key ?? EMPTY_HAND }
}

// Changes one hand ('main' or 'off'). The other lets go if it has to.
export function chooseHand(options, hands, hand, key) {
  const other = hand === 'main' ? 'off' : 'main'
  const item = options.find(option => option.key === key) ?? null
  const otherItem = options.find(option => option.key === hands[other]) ?? null
  if (item?.twoHanded) return { main: key, off: key }
  const letsGo = otherItem?.twoHanded || (item && item === otherItem && !canHoldInBoth(item))
  return { [hand]: item ? key : EMPTY_HAND, [other]: letsGo || !otherItem ? EMPTY_HAND : otherItem.key }
}

// The saved choices, checked against the sheet as it is now.
// isSet is false for a character who has never equipped anything.
export function readEquipped(character, options) {
  const { equipped } = character
  const key = (hand) => savedHand(character, equipped?.[hand])?.key ?? EMPTY_HAND
  return {
    isSet: Boolean(equipped),
    ...fitHands(options, { main: key('main'), off: key('off') }),
    stance: activeStance(character),
  }
}

// What to save for a choice
export function equippedData(options, { main, off, stance }) {
  const fitted = fitHands(options, { main, off })
  const hand = (key) => {
    const item = options.find(option => option.key === key)
    return item ? { slot: item.key, name: item.name } : null
  }
  return { main: hand(fitted.main), off: hand(fitted.off), stance }
}

// What a character fights with, in the format rollCombat() takes:
//   slots      four melee slots, the shield, then Unarmed
//   mainIndex  Unarmed if neither hand has a melee weapon
//   offIndex   the same as mainIndex for a weapon in both hands, or null
//   ranged     the ranged weapons held (from stats.rangedSlots)
//   canFight   false when ranged weapons fill both hands. They still defend Unarmed.
export function heldWeapons(character, stats) {
  const { isSet, main, off, stance } = readEquipped(character, handOptions(character, stats))
  const slots = [...Array.from({ length: SHIELD_SLOT }, (_, i) => stats.meleeSlots[i] || null), stats.shieldSlot, stats.unarmedSlot]
  const meleeIndex = (key) => (key === SHIELD_KEY ? SHIELD_SLOT : key.startsWith('melee-') ? Number(key.slice(6)) : null)
  const isRanged = (key) => key.startsWith('ranged-')

  let [mainIndex, offIndex] = [meleeIndex(main), meleeIndex(off)]
  // A lone weapon in the offhand is the one they attack with. A shield there only defends.
  if (mainIndex === null && offIndex !== null && offIndex !== SHIELD_SLOT) [mainIndex, offIndex] = [offIndex, null]
  return {
    isSet, stance, slots, mainIndex: mainIndex ?? UNARMED_SLOT, offIndex,
    ranged: [...new Set([main, off])].filter(isRanged).map(key => stats.rangedSlots[Number(key.slice(7))]),
    canFight: !(isRanged(main) && isRanged(off)),
  }
}

// The saved stance, or 'none' if the character doesn't know it
export function activeStance(character) {
  const stance = character.equipped?.stance
  return knownStances(character).some(({ key }) => key === stance) ? stance : 'none'
}

// ── DESCRIBING CHANGES ────────────────────────────────────────────────────────

const savedHands = (character) => ['main', 'off'].map(hand => savedHand(character, character.equipped?.[hand]))

// "Long Sword and Small Shield", "Claymore in both hands", "Dagger in the offhand", or "nothing"
export function heldText(character) {
  const [main, off] = savedHands(character)
  if (!main && !off) return 'nothing'
  if (main && off) return main.key === off.key ? `${main.label} in both hands` : `${main.label} and ${off.label}`
  if (main) return main.label
  return off.key === SHIELD_KEY ? off.label : `${off.label} in the offhand`
}

const formOf = (character) => (character.activeForm && character.activeForm !== 'None' ? character.activeForm : null)
const levelText = (level) => (/^[1-9]\d{0,2}$/.test(level) ? ` (level ${level})` : '')

// before and after: { character, ferocity: { active, level } }
// Returns what others should know, such as "equips Dagger, takes Wind Stance", or '' for nothing
export function describeChanges(before, after, armorTables) {
  const [was, now] = [before.character, after.character]
  const parts = []

  const handsKey = (character) => savedHands(character).map(hand => hand && `${hand.key} ${hand.name}`).join('|')
  if (handsKey(was) !== handsKey(now)) {
    parts.push(heldText(now) === 'nothing' ? 'empties both hands' : `equips ${heldText(now)}`)
  }

  const [oldStance, stance] = [activeStance(was), activeStance(now)]
  if (stance !== oldStance) parts.push(stance === 'none' ? `ends ${STANCES[oldStance]}` : `takes ${STANCES[stance]}`)

  const [oldForm, form] = [formOf(was), formOf(now)]
  if (form !== oldForm) parts.push(form ? `takes ${form} form` : `leaves ${oldForm} form`)

  const shield = typeOf(now, 'shield')
  if (shield !== typeOf(was, 'shield')) {
    parts.push(shield === 'None' ? 'puts away the shield'
      : `changes shield to ${SHIELD_SIZES[shield[0]] ?? ''} ${SHIELD_MATERIALS[shield[1]] ?? ''}`.trimEnd())
  }

  // Parts changed to the same armor are listed together
  const changed = new Map()
  for (const [part, partName] of Object.entries(ARMOR_PARTS)) {
    const code = typeOf(now, part)
    if (code === typeOf(was, part)) continue
    const list = part === 'head' ? armorTables.helms : armorTables.bodyArmor
    const armor = code === 'None' ? '' : list.find(item => item.code === code)?.name ?? code
    changed.set(armor, [...(changed.get(armor) ?? []), partName])
  }
  for (const [armor, partNames] of changed) {
    parts.push(armor ? `changes ${partNames.join(', ')} armor to ${armor}` : `removes ${partNames.join(', ')} armor`)
  }

  const { ferocity } = after
  if (ferocity.active && (!before.ferocity.active || ferocity.level !== before.ferocity.level)) {
    parts.push(`${before.ferocity.active ? 'changes' : 'enters'} Ferocity${levelText(ferocity.level)}`)
  } else if (!ferocity.active && before.ferocity.active) parts.push('ends Ferocity')

  return parts.join(', ')
}

// ── CHECKING SHARED REPORTS ───────────────────────────────────────────────────
// These arrive over a public channel, so each is rebuilt from known fields.

const cleanText = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '')

// { id, character, text (from describeChanges) }, or null if anything is missing
export function cleanEquipReport(report) {
  const id = cleanText(report?.id, 64)
  const text = cleanText(report?.text, 600)
  return id && text ? { id, kind: 'equip', character: cleanText(report.character, 60) || 'Unknown', text } : null
}
