import test from 'node:test'
import assert from 'node:assert/strict'
import { averageMana, cleanManaRoll, manaText, readMana, rerollFloor, rollMana } from './spellRoll.js'

const SIZES = [3, 4, 6, 8, 10, 12]
const mana = (sizes, masteryRank = 0, bonuses = {}) => ({
  dice: sizes.map((sides, i) => ({ color: ['chaos', 'chi', 'elemental', 'order', 'will'][i], sides })),
  masteryRank, bonuses: { font: 0, items: 0, race: 0, ...bonuses },
})

test('Mana Mastery rerolls more low numbers on bigger dice', () => {
  const floors = [0, 1, 2, 3, 4].map(rank => SIZES.map(sides => rerollFloor(rank, sides)))
  assert.deepEqual(floors, [[0, 0, 0, 0, 0, 0], [1, 1, 1, 1, 1, 1], [1, 1, 2, 2, 2, 2], [1, 1, 2, 3, 3, 3], [1, 1, 2, 3, 4, 4]])
})

test('every number above the rerolled ones comes up, and no others', () => {
  for (const sides of SIZES) for (let rank = 0; rank <= 4; rank++) {
    const seen = new Set()
    for (let i = 0; i < 400; i++) seen.add(rollMana(mana([sides], rank)).dice[0].value)
    const floor = rerollFloor(rank, sides)
    assert.deepEqual([...seen].sort((a, b) => a - b), Array.from({ length: sides - floor }, (_, i) => floor + 1 + i), `d${sides} rank ${rank}`)
  }
})

test('a roll adds up every die and bonus', () => {
  const values = [5, 2]
  const rolled = rollMana(mana([6, 4], 0, { font: 3, items: 2, race: 2 }), () => values.shift())
  assert.deepEqual(rolled, { dice: [{ color: 'chaos', sides: 6, value: 5 }, { color: 'chi', sides: 4, value: 2 }], bonus: 7, total: 14 })
  assert.equal(manaText(rolled), 'Chaos d6: 5, Chi d4: 2, + 7 bonus')
  assert.equal(manaText({ ...rolled, bonus: 0 }), 'Chaos d6: 5, Chi d4: 2')
  assert.equal(rollMana(mana([4], 0, { items: -9 }), () => 1).total, 0)
  assert.throws(() => rollMana(mana([])), RangeError)
})

test('the average matches the dice and bonuses', () => {
  assert.deepEqual(SIZES.map(sides => averageMana(mana([sides], 0))), [2, 2.5, 3.5, 4.5, 5.5, 6.5])
  assert.deepEqual(SIZES.map(sides => averageMana(mana([sides], 4))), [2.5, 3, 4.5, 6, 7.5, 8.5])
  assert.equal(averageMana(mana([6, 4], 1, { font: 3, items: 2, race: 2 })), 14)
  assert.equal(averageMana(mana([], 4, { font: 3 })), 0)
  const source = mana([3, 6, 10], 3, { font: 1 })
  let sum = 0
  for (let i = 0; i < 20000; i++) sum += rollMana(source).total
  assert.ok(Math.abs(sum / 20000 - averageMana(source)) < 0.15)
})

test('current mana must be a whole number from 0 up', () => {
  assert.deepEqual(['0', ' 12 ', '9999', 7].map(readMana), [0, 12, 9999, 7])
  assert.deepEqual(['', '-1', '1.5', 'abc', '10000', null, undefined].map(readMana), Array(7).fill(null))
})

test('shared mana rolls are rebuilt, and bad ones refused', () => {
  const rolled = rollMana(mana([6, 4], 1, { font: 2 }))
  const roll = { id: 'a', character: 'Kara', mana: rolled }
  const clean = cleanManaRoll(JSON.parse(JSON.stringify({ ...roll, extra: 1 })))
  assert.deepEqual(clean, { id: 'a', kind: 'mana', character: 'Kara', mana: rolled })
  assert.deepEqual(cleanManaRoll(clean), clean)
  assert.equal(cleanManaRoll({ ...roll, mana: { ...rolled, total: 500 } }).mana.total, rolled.total)
  const die = { color: 'chaos', sides: 6, value: 3 }
  const bad = [null, {}, { ...roll, id: '' }, { ...roll, mana: null }, ...[
    { bonus: '2' }, { bonus: 1e9 }, { dice: null }, { dice: [] }, { dice: [null] }, { dice: [die, die] }, { dice: [{ ...die, color: 'toString' }] },
    { dice: [{ ...die, sides: 7 }] }, { dice: [{ ...die, value: 7 }] }, { dice: [{ ...die, value: 0 }] }, { dice: [{ ...die, color: ['chaos'] }] },
  ].map(change => ({ ...roll, mana: { ...rolled, ...change } }))]
  bad.forEach((item, i) => assert.equal(cleanManaRoll(item), null, `case ${i}`))
})
