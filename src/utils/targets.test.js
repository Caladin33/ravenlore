import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_TARGETS, NPC_TYPES, blankAttack, blankHand, blankRanged, blankTarget, cleanTarget, cleanTargetList, copyTarget,
  loadTargetList, npcRangedSlot, npcSlots, npcTarget, saveTargetList, targetsKey,
} from './targets.js'
import { rollCombat } from './combatRoll.js'
import { rollDamage } from './damageRoll.js'

const goblin = (changes) => ({ ...blankTarget(), name: 'Goblin', ...changes })

test('NPC types follow the NPC Creator formulas', () => {
  // [evasion, rear evasion, AR, shield AR, shield HP]
  const expected = {
    beast:  { 1: [4, 2, 0, 0, 0],    10: [4, 2, 0, 0, 0] },
    cat:    { 1: [6, 3, 0, 0, 0],    10: [6, 3, 0, 0, 0] },
    sneaky: { 1: [5, 3, 1, 0, 0],    10: [10, 5, 4, 0, 0] },
    tank:   { 1: [14, 0, 5, 12, 35], 10: [14, 0, 8, 12, 35] },
    basher: { 1: [0, 0, 5, 0, 0],    10: [0, 0, 8, 0, 0] },
    archer: { 1: [4, 2, 1, 0, 0],    10: [4, 2, 4, 0, 0] },
    ace:    { 1: [6, 3, 1, 0, 0],    10: [6, 3, 4, 0, 0] },
    spear:  { 1: [10, 0, 3, 5, 40],  10: [10, 0, 6, 5, 40] },
  }
  assert.deepEqual(Object.keys(NPC_TYPES), Object.keys(expected))
  for (const [type, levels] of Object.entries(expected)) {
    for (const [level, stats] of Object.entries(levels)) {
      const npc = npcTarget(type, Number(level))
      assert.deepEqual([npc.evasion, npc.rearEvasion, npc.ar.torso, npc.shieldAR, npc.shieldHP], stats, `${type} ${level}`)
      assert.equal(new Set(Object.values(npc.ar)).size, 1, 'same AR on every body part')
      assert.deepEqual(cleanTarget(npc), npc)
    }
  }
})

test('NPC attack stats follow the NPC Creator formulas', () => {
  // [combat die, expertise, damage die, damage, precision, breaches], main weapon, offhand
  const expected = {
    beast:  { 1: ['d10', 6, '1d8', 0, 5, 0],   10: ['d10', 20, '1d8', 3, 10, 0],  hands: ['Bite', undefined] },
    cat:    { 1: ['d10', 6, '1d6', 0, 5, 0],   10: ['d10', 20, '1d6', 3, 10, 0],  hands: ['Left Claw', 'Right Claw'] },
    sneaky: { 1: ['d10', 6, '1d4', 0, 5, 1],   10: ['d10', 20, '1d4', 3, 10, 1],  hands: ['Right Dagger', 'Left Dagger'] },
    tank:   { 1: ['d10', 4, '1d8', 0, 0, 2],   10: ['d10', 18, '1d8', 3, 2, 2],   hands: ['Long Sword', undefined] },
    basher: { 1: ['d8', 4, '1d12', 10, 0, 3],  10: ['d8', 18, '1d12', 15, 2, 3],  hands: ['Great Sword', undefined] },
    archer: { 1: ['d10', 5, '1d8', 0, 0, 0],   10: ['d10', 5, '1d8', 2, 2, 0],    hands: ['Bow', undefined] },
    ace:    { 1: ['d10', 9, '1d8', 0, 0, 0],   10: ['d10', 9, '1d8', 3, 3, 0],    hands: ['Bow', undefined] },
    spear:  { 1: ['d10', 5, '1d8', 0, 0, 1],   10: ['d10', 19, '1d8', 3, 2, 1],   hands: ['Spear', undefined] },
  }
  assert.deepEqual(Object.keys(NPC_TYPES), Object.keys(expected))
  for (const [type, { hands, ...levels }] of Object.entries(expected)) {
    for (const [level, stats] of Object.entries(levels)) {
      const { main, offhand, ranged, ...shared } = npcTarget(type, Number(level)).attack
      assert.equal(ranged !== null, type === 'archer' || type === 'ace', type)
      assert.deepEqual([main.name, offhand?.name], hands, type)
      assert.deepEqual(shared, { actions: 3, movDamageRate: 0.25, movPrecisionRate: 0.5, movBypassRate: 0 })
      for (const hand of [main, offhand].filter(Boolean)) {
        assert.deepEqual([hand.combatDie, hand.expertise, hand.damageDie, hand.damage, hand.precision, hand.breaches], stats, `${type} ${level}`)
        assert.equal(hand.critNumber, 2 * Number(hand.combatDie.slice(1)))
        assert.equal(hand.critDamage, Number(hand.damageDie.slice(2)))
        assert.equal(hand.armorBypass, 0)
      }
    }
  }
})

test('archers get ranged stats from the NPC Creator', () => {
  const expected = { archer: { 1: [3, 0, 0], 10: [6, 2, 2] }, ace: { 1: [6, 0, 0], 10: [9, 3, 3] } } // to hit, damage, precision
  for (const [type, levels] of Object.entries(expected)) {
    for (const [level, [marksmanship, damage, precision]] of Object.entries(levels)) {
      assert.deepEqual(npcRangedSlot(npcTarget(type, Number(level))), {
        name: 'Bow', slotLabel: 'Bow', combatDie: 'd10', damageDie: '1d8', marksmanship, damage, precision, critDamage: 8, breaches: 0, armorBypass: 0,
        hsDamageRate: 0.5, hsPrecisionRate: 1, hsArmorBypassRate: 0,
      })
    }
  }
  assert.equal(npcRangedSlot(npcTarget('beast', 5)), null)
  assert.equal(npcRangedSlot(blankTarget()), null)
})

test('checking ranged stats: NPCs saved without them are kept, bad ones are not', () => {
  const archer = npcTarget('archer', 9)
  assert.deepEqual(cleanTarget(structuredClone(archer)), archer)
  const old = structuredClone(archer)
  delete old.attack.ranged
  assert.equal(cleanTarget(old).attack.ranged, null)

  const withRanged = (change) => ({ ...archer, attack: { ...archer.attack, ranged: { ...blankRanged(), ...change } } })
  assert.equal('extra' in cleanTarget(withRanged({ extra: 1 })).attack.ranged, false)
  for (const bad of [{ name: '' }, { combatDie: '10' }, { damageDie: 'd8' }, { marksmanship: 1.5 }, { hsDamageRate: -1 }, { hsPrecisionRate: '1' }]) {
    assert.equal(cleanTarget(withRanged(bad)), null, JSON.stringify(bad))
  }
})

test('an NPC can roll combat and damage with the same rules as a player', () => {
  const npc = npcTarget('sneaky', 10)
  const fixed = (...values) => () => values.shift()
  const combat = rollCombat({ ...npcSlots(npc), actions: npc.attack.actions, roll: fixed(3, 8, 5, 10, 1, 10) })
  assert.deepEqual(combat.hands.map(h => [h.label, h.total, h.isCrit]), [['Left Dagger', 33, false], ['Right Dagger', 40, true]])

  const { results } = rollDamage({ ...npcSlots(npc), target: goblin({ evasion: 15 }), mov: 7, mainCrits: 1, roll: fixed(4, 2, 5, 4) })
  // Precision 10 + floor(7 x .5), damage die + 3 + floor(7 x .25), crit 4
  assert.deepEqual(results.map(r => [r.precision, r.damage.total, r.location, r.breachesCaused]), [[13, 6, 'torso', 1], [13, 12, 'torso', 1]])

  const single = rollCombat({ ...npcSlots(npcTarget('tank', 3)), roll: () => 5 })
  assert.deepEqual(single.hands.map(h => h.label), ['Long Sword'])
  assert.equal(npcSlots(goblin()), null)
})

test('checking attack stats: old targets are kept, bad stats are not', () => {
  const { attack, ...old } = goblin()
  assert.equal(attack, null)
  assert.deepEqual(cleanTarget(old), goblin({ id: old.id }))

  const withAttack = (change) => goblin({ attack: { ...blankAttack(), ...change } })
  const withMain = (change) => withAttack({ main: { ...blankHand('Club'), ...change } })
  const good = withAttack({ actions: 0, movDamageRate: 0.3, offhand: blankHand('Dagger') })
  assert.deepEqual(cleanTarget(good), good)
  assert.equal('extra' in cleanTarget(withMain({ extra: 1 })).attack.main, false)

  const bad = [
    goblin({ attack: 'x' }), withAttack({ actions: 7 }), withAttack({ actions: 1.5 }), withAttack({ movDamageRate: -1 }),
    withAttack({ movPrecisionRate: '0.5' }), withAttack({ main: null }), withAttack({ offhand: {} }), withMain({ name: ' ' }),
    withMain({ combatDie: '10' }), withMain({ combatDie: 'd0' }), withMain({ damageDie: 'd8' }), withMain({ damageDie: 8 }),
    withMain({ damageDie: '1d8+2' }), withMain({ expertise: NaN }), withMain({ breaches: -1 }),
  ]
  bad.forEach((item, i) => assert.equal(cleanTarget(item), null, `case ${i}`))
})

test('NPC types reject a bad type or level', () => {
  assert.throws(() => npcTarget('dragon', 5), RangeError)
  for (const level of [0, -1, 2.5, NaN, '5', 100]) assert.throws(() => npcTarget('beast', level), RangeError)
})

test('a target works with the damage rules', () => {
  const sword = {
    name: 'Long Sword', damageDie: '1d8', damage: 5, precision: 0, critDamage: 8, armorBypass: 0,
    breaches: 2, movDamageRate: 0, movPrecisionRate: 0, movBypassRate: 0,
  }
  const values = [10, 6]
  const { results } = rollDamage({ slots: [sword], mainIndex: 0, target: npcTarget('archer', 9), roll: () => values.shift() })
  assert.deepEqual([results[0].evasion, results[0].location, results[0].hpLost], [4, 'torso', 11 - 4])
})

test('checking keeps good targets and drops unknown fields', () => {
  const target = goblin({ evasion: -2, barrierHP: 10 })
  assert.deepEqual(cleanTarget({ ...target, extra: 'x' }), target)
  assert.equal(cleanTarget({ ...target, name: `  ${'z'.repeat(200)}  ` }).name.length, 60)
})

test('checking rejects bad targets', () => {
  const target = goblin()
  const bad = [
    null, 'x', {}, { ...target, name: '   ' }, { ...target, id: 5 }, { ...target, evasion: '5' },
    { ...target, evasion: 1.5 }, { ...target, shieldHP: -1 }, { ...target, tempHP: 1e9 }, { ...target, ar: null },
    { ...target, ar: { torso: 1 } }, { ...target, breaches: { ...target.breaches, head: NaN } },
  ]
  bad.forEach((item, i) => assert.equal(cleanTarget(item), null, `case ${i}`))
})

test('checking a list drops bad and repeated targets and limits the length', () => {
  const target = goblin()
  const list = cleanTargetList({ updatedAt: 5, targets: [target, null, target, { ...target, id: 'other' }] })
  assert.deepEqual(list.targets.map(t => t.id), [target.id, 'other'])
  assert.equal(cleanTargetList({ updatedAt: 5, targets: Array.from({ length: 50 }, () => goblin()) }).targets.length, MAX_TARGETS)
  for (const bad of [null, {}, { updatedAt: 5 }, { updatedAt: '5', targets: [] }, { updatedAt: 0, targets: [] }]) {
    assert.equal(cleanTargetList(bad), null)
  }
})

test('copies get their own id, a free name and separate armor', () => {
  const target = goblin()
  const second = copyTarget(target, [target])
  assert.equal(second.name, 'Goblin #2')
  assert.notEqual(second.id, target.id)
  second.ar.torso = 9
  assert.equal(target.ar.torso, 0)
  assert.equal(copyTarget(second, [target, second]).name, 'Goblin #3')
  // A level at the end of the name is not mistaken for a copy number
  assert.equal(copyTarget(npcTarget('archer', 5), []).name, 'Archer 5 #2')
})

test('saves and loads per campaign, and copes with broken or missing storage', (t) => {
  t.mock.method(console, 'error', () => {})
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else delete globalThis.localStorage
  })
  const useStorage = (value) => Object.defineProperty(globalThis, 'localStorage', { value, configurable: true })

  const data = new Map()
  useStorage({ getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) })
  const list = { updatedAt: 7, targets: [goblin()] }
  assert.equal(loadTargetList('a'), null)
  assert.equal(saveTargetList('a', list), true)
  assert.deepEqual(loadTargetList('a'), list)
  assert.equal(loadTargetList('b'), null)
  data.set(targetsKey('a'), '{broken')
  assert.equal(loadTargetList('a'), null)

  const fail = () => { throw new Error('blocked') }
  useStorage({ getItem: fail, setItem: fail })
  assert.equal(loadTargetList('a'), null)
  assert.equal(saveTargetList('a', list), false)
})
