import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_TARGETS, NPC_TYPES, blankTarget, cleanTarget, cleanTargetList, copyTarget, loadTargetList,
  npcTarget, saveTargetList, targetsKey,
} from './targets.js'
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
