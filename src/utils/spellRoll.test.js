import test from 'node:test'
import assert from 'node:assert/strict'
import {
  averageMana, canHang, cleanManaRoll, cleanSpellRoll, fillHook, isWordOfPower, manaText, readMana, rerollFloor, rollMana, rollWeave, weaveChance, weavePool, weaveText,
} from './spellRoll.js'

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

const dice = (...values) => () => values.shift()
const PAIR = [{ color: 'order', sides: 4 }, { color: 'elemental', sides: 6 }]

test('actions give dice, and a bonus only with the skills', () => {
  const pools = (options) => Array.from({ length: 10 }, (_, actions) => Object.values(weavePool({ actions, ...options })).join('+'))
  assert.deepEqual(pools(), ['0+0', '0+0', '1+0', '1+0', '2+0', '2+0', '3+0', '3+0', '4+0', '4+0'])
  assert.deepEqual(pools({ freeActions: 1 }), ['0+0', '1+0', '1+0', '2+0', '2+0', '3+0', '3+0', '4+0', '4+0', '5+0'])
  assert.deepEqual(pools({ isCareful: true }), ['0+0', '0+0', '1+0', '1+1', '2+1', '2+1', '3+2', '3+2', '4+2', '4+3'])
  assert.deepEqual(weavePool({ actions: 2, freeActions: 1, isCareful: true, isReweaving: true }), { count: 1, bonus: 2 })
  assert.deepEqual(weavePool({ actions: 2, isReweaving: true }), { count: 1, bonus: 1 })
})

test('a level 3 spell needs a 4 in both colors', () => {
  const weave = (...values) => rollWeave({ level: 3, colors: PAIR, options: { actions: 2 }, roll: dice(...values) })
  assert.equal(weave(4, 4).isSuccess, true)
  assert.deepEqual(weave(4, 4).colors.map(({ reached }) => reached), [3, 3])
  assert.equal(weave(3, 6).isSuccess, false)
  assert.equal(weave(4, 3).isSuccess, false)
})

test('every level passes and fails at the right number', () => {
  for (let level = 1; level <= 9; level++) for (let value = 1; value <= 12; value++) for (const isReweaving of [false, true]) {
    const colors = [{ color: 'chi', sides: 12 }, { color: 'will', sides: 12 }]
    const { isSuccess } = rollWeave({ level, colors, options: { actions: 2, isReweaving }, roll: () => value })
    assert.equal(isSuccess, value + (isReweaving ? 1 : 0) > level)
  }
})

test('the best die of each color counts', () => {
  const weave = rollWeave({ level: 4, colors: PAIR, options: { actions: 4, isCareful: true }, roll: dice(2, 4, 5, 1) })
  assert.deepEqual(weave.colors.map(({ rolls, reached }) => [rolls, reached]), [[[2, 4], 4], [[5, 1], 5]])
  assert.equal(weave.isSuccess, true)
  assert.equal(weaveText(weave.colors[0], weave.bonus), 'Black d4: 2, 4 + 1 reaches 4')
  assert.throws(() => rollWeave({ level: 1, colors: PAIR, options: { actions: 1 } }), RangeError)
  assert.throws(() => rollWeave({ level: 1, colors: PAIR.slice(1), options: { actions: 2 } }), RangeError)
})

test('the chance shown matches real rolls', () => {
  assert.equal(weaveChance({ level: 3, sides: 4, count: 1, bonus: 0 }), .25)
  assert.equal(weaveChance({ level: 3, sides: 4, count: 2, bonus: 0 }), 1 - .75 ** 2)
  assert.equal(weaveChance({ level: 9, sides: 6, count: 3, bonus: 0 }), 0)
  assert.equal(weaveChance({ level: 1, sides: 6, count: 1, bonus: 2 }), 1)
  assert.equal(weaveChance({ level: 1, sides: 6, count: 0, bonus: 2 }), 0)
  for (const [level, actions] of [[3, 2], [3, 5], [4, 6], [2, 3]]) {
    const options = { actions, isCareful: true }
    const pool = weavePool(options)
    const expected = PAIR.reduce((chance, { sides }) => chance * weaveChance({ level, sides, ...pool }), 1)
    let wins = 0
    for (let i = 0; i < 20000; i++) wins += rollWeave({ level, colors: PAIR, options }).isSuccess ? 1 : 0
    assert.ok(Math.abs(wins / 20000 - expected) < .02, `level ${level}, ${actions} actions`)
  }
})

test('knows Words of Power and spells that cannot be hung', () => {
  const of = (description) => [isWordOfPower({ description }), canHang({ description })]
  assert.deepEqual(of('Falls slowly. Word of Power.'), [true, false])
  assert.deepEqual(of('Cannot be Hung. Costs 3 actions.'), [false, false])
  assert.deepEqual(of('A ball of fire.'), [false, true])
  assert.deepEqual(of(undefined), [false, true])
})

test('hanging uses the first empty hook', () => {
  assert.deepEqual(fillHook([], 2, 'Slow'), ['Slow', ''])
  assert.deepEqual(fillHook(['Web', null, 'Fog'], 3, 'Slow'), ['Web', 'Slow', 'Fog'])
  assert.equal(fillHook(['Web', 'Fog'], 2, 'Slow'), null)
  assert.equal(fillHook(['Web', ''], 1, 'Slow'), null)
  assert.equal(fillHook([], 0, 'Slow'), null)
})

test('shared spells are rebuilt, and bad ones refused', () => {
  const spells = [{ id: 0, level: 3 }, { id: 7, level: 1 }]
  const weave = rollWeave({ level: 3, colors: PAIR, options: { actions: 3, freeActions: 1, isCareful: true }, roll: dice(4, 1, 2, 2) })
  const roll = { id: 'a', character: 'Kara', action: 'weave', spellId: 0, weave }
  const clean = cleanSpellRoll(JSON.parse(JSON.stringify(roll)), spells)
  assert.deepEqual(clean, { ...roll, kind: 'spell' })
  assert.deepEqual(cleanSpellRoll(clean, spells), clean)
  assert.equal(weave.isSuccess, false)
  assert.equal(cleanSpellRoll({ ...roll, weave: { ...weave, isSuccess: true, level: 1 } }, spells).weave.isSuccess, false)
  for (const action of ['cast', 'hang', 'trigger']) {
    assert.deepEqual(cleanSpellRoll({ ...roll, action }, spells), { id: 'a', kind: 'spell', character: 'Kara', action, spellId: 0 })
  }
  const [first, second] = weave.colors
  const bad = [null, {}, { ...roll, id: '' }, { ...roll, spellId: 99 }, { ...roll, spellId: '0' }, { ...roll, action: 'steal' }, { ...roll, weave: null }, ...[
    { actions: 0 }, { actions: 99 }, { actions: '3' }, { freeActions: 5 }, { bonus: -1 }, { bonus: 50 }, { colors: [first] }, { colors: [first, first] },
    { colors: [first, null] }, { colors: [first, { ...second, color: 'toString' }] }, { colors: [first, { ...second, sides: 5 }] },
    { colors: [first, { ...second, rolls: [6] }] }, { colors: [first, { ...second, rolls: [6, 7] }] }, { colors: [first, { ...second, rolls: 'ab' }] },
  ].map(change => ({ ...roll, weave: { ...weave, ...change } }))]
  bad.forEach((item, i) => assert.equal(cleanSpellRoll(item, spells), null, `case ${i}`))
})
