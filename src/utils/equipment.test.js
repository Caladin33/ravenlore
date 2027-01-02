import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  EMPTY_HAND, SHIELD_KEY, activeStance, chooseHand, cleanEquipReport, describeChanges, equippedData, fitHands, handOptions,
  hasShield, heldText, heldWeapons, knownStances, readEquipped,
} from './equipment.js'
import { SHIELD_SLOT, UNARMED_SLOT } from './combatRoll.js'

const armorTables = JSON.parse(readFileSync(new URL('../data/armor.json', import.meta.url), 'utf8'))

const melee = [{ name: 'Long Sword', slotLabel: 'Sword' }, { name: 'Great Sword', slotLabel: 'Claymore' }, { name: 'Unarmed', slotLabel: 'Left Punch' }, { name: 'Unarmed', slotLabel: 'Right Punch' }]
const ranged = [{ name: 'Long Bow', slotLabel: 'Longbow' }, { name: 'Throw Daggers' }]
const [SWORD, CLAYMORE, LEFT, RIGHT, BOW, THROWN] = ['melee-0', 'melee-1', 'melee-2', 'melee-3', 'ranged-0', 'ranged-1']
const kara = {
  name: 'Kara', weapons: { melee, ranged }, armor: { shield: { type: 'SW' } },
  arcaneSkills: { 'Wave Stance': { rank: 3 }, 'Flame Stance': { rank: '1' }, 'Wind Stance': { rank: 0 } },
}
const twoHandedNames = ['Great Sword', 'Long Bow']
const statsOf = (character) => {
  const calc = (slot) => slot && { ...slot, combatDie: 'd10', twoHanded: twoHandedNames.includes(slot.name) }
  return {
    meleeSlots: (character.weapons?.melee ?? []).map(calc), rangedSlots: (character.weapons?.ranged ?? []).map(calc),
    shieldSlot: { name: 'Small Shield', combatDie: 'd3', twoHanded: false },
  }
}
const optionsOf = (character) => handOptions(character, statsOf(character))
const options = optionsOf(kara)
const equip = (character, main, off = EMPTY_HAND, stance = 'none') =>
  ({ ...character, equipped: equippedData(optionsOf(character), { main, off, stance }) })
const hands = ({ main, off }) => [main, off]
const readHands = (character) => hands(readEquipped(character, optionsOf(character)))
const calm = { active: false, level: '1' }
const changes = (was, now, oldFerocity = calm, ferocity = calm) =>
  describeChanges({ character: was, ferocity: oldFerocity }, { character: now, ferocity }, armorTables)

// ── OPTIONS ───────────────────────────────────────────────────────────────────
test('offers every usable weapon, and the shield only if there is one', () => {
  assert.deepEqual(options.map(o => o.key), [SWORD, CLAYMORE, LEFT, RIGHT, SHIELD_KEY, BOW, THROWN])
  assert.equal(options.find(o => o.key === SHIELD_KEY).label, 'Small Shield')
  const noShield = { ...kara, armor: { shield: { type: 'None' } } }
  assert.equal(hasShield(noShield), false)
  assert.equal(optionsOf(noShield).some(o => o.key === SHIELD_KEY), false)
  assert.deepEqual(optionsOf({ name: 'New' }), [])
})

test('leaves out empty and broken slots', () => {
  const stats = { meleeSlots: [null, { name: 'x', error: 'Weapon not found in table' }, { name: 'None', combatDie: '-' }], rangedSlots: [], shieldSlot: null }
  assert.deepEqual(handOptions({ weapons: { melee: [null, { name: 'x' }, { name: 'None' }] } }, stats), [])
})

// ── HANDS ─────────────────────────────────────────────────────────────────────
test('every pair of choices gives hands that are possible, and stays the same when checked again', () => {
  const keys = [EMPTY_HAND, ...options.map(o => o.key)]
  for (const main of keys) {
    for (const off of keys) {
      const fitted = fitHands(options, { main, off })
      assert.deepEqual(fitHands(options, fitted), fitted)
      for (const item of options.filter(o => o.twoHanded)) {
        assert.equal(fitted.main === item.key, fitted.off === item.key, `${main} + ${off}`)
      }
      if (fitted.main === fitted.off) assert.ok([EMPTY_HAND, SWORD, CLAYMORE, BOW].includes(fitted.main), `${main} + ${off}`)
    }
  }
})

test('choosing a hand', () => {
  const choose = (main, off, hand, key) => hands(chooseHand(options, { main, off }, hand, key))
  assert.deepEqual(choose(SWORD, SHIELD_KEY, 'main', CLAYMORE), [CLAYMORE, CLAYMORE], 'needs both hands')
  assert.deepEqual(choose(SWORD, SHIELD_KEY, 'off', BOW), [BOW, BOW], 'needs both hands')
  assert.deepEqual(choose(CLAYMORE, CLAYMORE, 'main', SWORD), [SWORD, EMPTY_HAND])
  assert.deepEqual(choose(CLAYMORE, CLAYMORE, 'off', SHIELD_KEY), [EMPTY_HAND, SHIELD_KEY])
  assert.deepEqual(choose(CLAYMORE, CLAYMORE, 'off', EMPTY_HAND), [EMPTY_HAND, EMPTY_HAND])
  assert.deepEqual(choose(SWORD, EMPTY_HAND, 'off', SWORD), [SWORD, SWORD], 'held in both hands')
  assert.deepEqual(choose(SWORD, EMPTY_HAND, 'off', THROWN), [SWORD, THROWN])
  assert.deepEqual(choose(EMPTY_HAND, SHIELD_KEY, 'main', SHIELD_KEY), [SHIELD_KEY, EMPTY_HAND], 'one shield')
  assert.deepEqual(choose(THROWN, EMPTY_HAND, 'off', THROWN), [EMPTY_HAND, THROWN])
})

test('two Unarmed slots fill both hands, but one slot fills only one', () => {
  assert.deepEqual(hands(chooseHand(options, { main: LEFT, off: EMPTY_HAND }, 'off', RIGHT)), [LEFT, RIGHT])
  assert.deepEqual(hands(chooseHand(options, { main: LEFT, off: EMPTY_HAND }, 'off', LEFT)), [EMPTY_HAND, LEFT])
  assert.deepEqual(hands(fitHands(options, { main: LEFT, off: LEFT })), [LEFT, EMPTY_HAND])
})

// ── SAVED CHOICES ─────────────────────────────────────────────────────────────
test('what is saved reads back the same, including after a trip through the database', () => {
  for (const [main, off] of [[SWORD, SHIELD_KEY], [CLAYMORE, CLAYMORE], [LEFT, RIGHT], [EMPTY_HAND, THROWN], [EMPTY_HAND, EMPTY_HAND]]) {
    const saved = JSON.parse(JSON.stringify(equip(kara, main, off, 'wave')))
    assert.deepEqual(readEquipped(saved, options), { isSet: true, main, off, stance: 'wave' })
  }
})

test('someone who never equipped holds nothing', () => {
  assert.deepEqual(readEquipped(kara, options), { isSet: false, main: EMPTY_HAND, off: EMPTY_HAND, stance: 'none' })
})

test('a hand empties when its weapon is swapped, removed or the shield goes', () => {
  const armed = equip(kara, SWORD, SHIELD_KEY)
  const withMelee = (first) => ({ ...armed, weapons: { melee: [first, ...melee.slice(1)], ranged } })
  assert.deepEqual(readHands(withMelee(null)), [EMPTY_HAND, SHIELD_KEY])
  assert.deepEqual(readHands(withMelee({ name: 'Dagger' })), [EMPTY_HAND, SHIELD_KEY])
  assert.deepEqual(readHands(withMelee({ name: 'Long Sword', slotLabel: 'Renamed', mark: 'fox' })), [SWORD, SHIELD_KEY])
  assert.deepEqual(readHands({ ...armed, armor: {} }), [SWORD, EMPTY_HAND])
  assert.deepEqual(readHands({ ...armed, armor: { shield: { type: 'LM' } } }), [SWORD, SHIELD_KEY], 'a bigger shield stays in hand')
})

test('bad saved data reads as empty', () => {
  for (const hand of [7, 'melee-0', {}, { slot: 3, name: 'Long Sword' }, { slot: 'melee-9', name: 'Long Sword' }, { slot: '__proto__', name: 'x' }]) {
    const broken = { ...kara, equipped: { main: hand, off: hand, stance: 'constructor' } }
    assert.deepEqual(readEquipped(broken, options), { isSet: true, main: EMPTY_HAND, off: EMPTY_HAND, stance: 'none' })
  }
})

test('stances must be known', () => {
  assert.deepEqual(knownStances(kara).map(s => [s.key, s.rank]), [['wave', 3], ['flame', 1]])
  assert.equal(activeStance(equip(kara, SWORD, EMPTY_HAND, 'wave')), 'wave')
  assert.equal(activeStance(equip(kara, SWORD, EMPTY_HAND, 'wind')), 'none')
})

// ── REPORTS ───────────────────────────────────────────────────────────────────
test('describes what is held', () => {
  const text = (main, off) => heldText(equip(kara, main, off))
  assert.equal(text(SWORD, SHIELD_KEY), 'Sword and Small Shield')
  assert.equal(text(SWORD, SWORD), 'Sword in both hands')
  assert.equal(text(CLAYMORE), 'Claymore in both hands')
  assert.equal(text(LEFT, RIGHT), 'Left Punch and Right Punch')
  assert.equal(text(EMPTY_HAND, THROWN), 'Throw Daggers in the offhand')
  assert.equal(text(EMPTY_HAND, SHIELD_KEY), 'Small Shield')
  assert.equal(text(EMPTY_HAND, EMPTY_HAND), 'nothing')
})

test('reports weapons and stance', () => {
  const armed = equip(kara, SWORD, SHIELD_KEY, 'wave')
  assert.equal(changes(kara, armed), 'equips Sword and Small Shield, takes Wave Stance')
  assert.equal(changes(armed, equip(kara, SWORD, SHIELD_KEY)), 'ends Wave Stance')
  assert.equal(changes(armed, equip(kara, EMPTY_HAND, EMPTY_HAND, 'flame')), 'empties both hands, takes Flame Stance')
  assert.equal(changes(equip(kara, LEFT, RIGHT), equip(kara, RIGHT, LEFT)), 'equips Right Punch and Left Punch')
})

test('reports form, shield and armor', () => {
  const armed = equip(kara, SWORD, SHIELD_KEY)
  const wearing = (armor) => ({ ...armed, armor: { ...armed.armor, ...armor } })
  assert.equal(changes(armed, { ...armed, activeForm: 'Bear' }), 'takes Bear form')
  assert.equal(changes({ ...armed, activeForm: 'Bear' }, { ...armed, activeForm: null }), 'leaves Bear form')
  assert.equal(changes(armed, wearing({ shield: { type: 'LM' } })), 'changes shield to Large Metal')
  assert.equal(changes(armed, wearing({ shield: { type: 'None' } })), 'equips Sword, puts away the shield')
  assert.equal(changes(armed, wearing({ torso: { type: 'LG' }, rArm: { type: 'LG' }, lArm: { type: 'LP' } })),
    'changes Torso, Right Arm armor to Leather Good, changes Left Arm armor to Leather Poor')
  assert.equal(changes(wearing({ torso: { type: 'LG' } }), armed), 'removes Torso armor')
  const helm = armorTables.helms.find(item => item.code !== 'None')
  assert.equal(changes(armed, wearing({ head: { type: helm.code } })), `changes Head armor to ${helm.name}`)
})

test('reports Ferocity', () => {
  const on = (level) => ({ active: true, level })
  assert.equal(changes(kara, kara, calm, on('3')), 'enters Ferocity (level 3)')
  assert.equal(changes(kara, kara, on('3'), on('5')), 'changes Ferocity (level 5)')
  assert.equal(changes(kara, kara, calm, on('')), 'enters Ferocity')
  assert.equal(changes(kara, kara, on('3'), calm), 'ends Ferocity')
  assert.equal(changes(kara, kara, calm, { active: false, level: '9' }), '')
})

test('says nothing about other edits', () => {
  const armed = equip(kara, SWORD, SHIELD_KEY)
  const edits = [
    { hp: { current: { torso: 3 } } }, { level: 9 }, { activeForm: 'None' },
    { armor: { shield: { type: 'SW' }, torso: { type: 'None', breaches: 4 } } },
    { weapons: { melee: [{ ...melee[0], slotLabel: 'Renamed', mark: 'fox' }, ...melee.slice(1)], ranged: [] } },
  ]
  for (const edit of edits) assert.equal(changes(armed, { ...armed, ...edit }), '')
  assert.equal(changes(kara, equip(kara, EMPTY_HAND)), '')
})

test('checks shared reports', () => {
  const report = { id: 'a', character: 'Kara', text: 'takes Wave Stance' }
  assert.deepEqual(cleanEquipReport({ ...report, extra: 1 }), { ...report, kind: 'equip' })
  assert.equal(cleanEquipReport({ ...report, text: 'x'.repeat(5000) }).text.length, 600)
  for (const bad of [null, 'x', {}, { ...report, id: '' }, { ...report, text: '  ' }, { ...report, text: {} }]) assert.equal(cleanEquipReport(bad), null)
})

// ── FIGHTING ──────────────────────────────────────────────────────────────────
test('finds what can be attacked with', () => {
  const held = (main, off) => {
    const { mainIndex, offIndex, ranged: shots, canFight } = heldWeapons(equip(kara, main, off), { ...statsOf(kara), unarmedSlot: { name: 'Unarmed', combatDie: 'd10' } })
    return [mainIndex, offIndex, shots.map(slot => slot.name), canFight]
  }
  assert.deepEqual(held(SWORD, SHIELD_KEY), [0, SHIELD_SLOT, [], true])
  assert.deepEqual(held(SWORD, SWORD), [0, 0, [], true])
  assert.deepEqual(held(LEFT, RIGHT), [2, 3, [], true], 'each fist attacks')
  assert.deepEqual(held(EMPTY_HAND, EMPTY_HAND), [UNARMED_SLOT, null, [], true], 'one Unarmed attack')
  assert.deepEqual(held(SWORD, THROWN), [0, null, ['Throw Daggers'], true])
  assert.deepEqual(held(THROWN, SWORD), [0, null, ['Throw Daggers'], true])
  assert.deepEqual(held(THROWN, EMPTY_HAND), [UNARMED_SLOT, null, ['Throw Daggers'], true])
  assert.deepEqual(held(SHIELD_KEY, EMPTY_HAND), [SHIELD_SLOT, null, [], true], 'attacks with the shield')
  assert.deepEqual(held(BOW), [UNARMED_SLOT, null, ['Long Bow'], false])
})
