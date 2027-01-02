import test from 'node:test'
import assert from 'node:assert/strict'
import {
  ATTRIBUTES, MAX_FAVORITES, advantageOf, advantageText, attributeCheck, checkText, cleanCheckRoll, findSkills, readFavorites, rollCheck, skillCheck, toggleFavorite,
} from './checkRoll.js'

const stats = {
  attributes: Object.fromEntries(ATTRIBUTES.map(({ key }, i) => [key, { effective: 10 + i, checkMod: key === 'aw' ? 2 : 0 }])),
  checkAdvantage: { str: 1, dex: 2, con: 0, aw: 1, chr: 1, wp: 1, skills: 1 },
  tradeScores: { Stealth: 25, Swimming: 21, 'Rope Use': -4 },
}
const dice = (...values) => (sides) => {
  const value = values.shift()
  assert.ok(value <= sides, `${value} on a d${sides}`)
  return value
}

test('an attribute check is 1d20 + attribute + its check bonus', () => {
  const check = rollCheck(attributeCheck(stats, 'aw'), { roll: dice(14) })
  assert.deepEqual([check.name, check.dice.length, check.advantage, check.total], ['Awareness', 1, null, 14 + 13 + 2])
  assert.equal(checkText(check), 'd20: 14 + 13 Awareness + 2 check bonus')
  assert.equal(advantageText(check), '')
})

test('a skill check is 1d100 + score, with no points or a negative score too', () => {
  const sides = []
  const check = rollCheck(skillCheck(stats, 'Stealth'), { bonus: 10, roll: (n) => { sides.push(n); return 100 } })
  assert.deepEqual([sides, check.total], [[100], 135])
  assert.equal(checkText(check), 'd100: 100 + 25 Stealth + 10 other')
  const low = rollCheck(skillCheck(stats, 'Rope Use'), { bonus: -5, roll: dice(3) })
  assert.equal(low.total, -6)
  assert.equal(checkText(low), 'd100: 3 - 4 Rope Use - 5 other')
})

test('advantage keeps the better die, and disadvantage the worse', () => {
  const dex = rollCheck(attributeCheck(stats, 'dex'), { roll: dice(6, 17) })
  assert.deepEqual([dex.total, dex.dice], [28, [{ value: 6, kept: false }, { value: 17, kept: true }]])
  assert.equal(advantageText(dex), 'Advantage, dropped 6')
  const con = rollCheck(attributeCheck(stats, 'con'), { roll: dice(6, 17) })
  assert.deepEqual([con.total, advantageText(con)], [18, 'Disadvantage, dropped 17'])
  const same = rollCheck(attributeCheck(stats, 'dex'), { roll: dice(9, 9) })
  assert.equal(same.dice.filter(die => die.kept).length, 1)
})

test('sources of advantage and disadvantage add up', () => {
  assert.deepEqual([-1, 0, 1, 2, 3].map(advantageOf), ['disadvantage', 'disadvantage', null, 'advantage', 'advantage'])
  const level = (key, situation) => rollCheck(attributeCheck(stats, key), { situation, roll: () => 5 }).advantage
  assert.deepEqual([level('dex', -1), level('con', 1), level('str', 1), level('str', -1), level('dex', 1)], [null, null, 'advantage', 'disadvantage', 'advantage'])
  assert.equal(rollCheck(skillCheck(stats, 'Stealth'), { situation: 1, roll: dice(20, 90) }).total, 115)
})

test('refuses scores and bonuses that are not whole numbers', () => {
  assert.throws(() => rollCheck(skillCheck(stats, 'Flying')), RangeError)
  assert.throws(() => rollCheck(skillCheck(stats, 'Stealth'), { bonus: null }), RangeError)
  assert.throws(() => rollCheck(skillCheck(stats, 'Stealth'), { bonus: 1.5 }), RangeError)
})

test('real rolls stay in range', () => {
  for (let i = 0; i < 2000; i++) {
    const { total } = rollCheck(attributeCheck(stats, 'str'))
    assert.ok(total >= 11 && total <= 30)
  }
})

test('finds skills by any part of the name, best matches first', () => {
  const names = ['Climb Walls', 'Rope Use', 'Sailing', 'Swimming', 'Wood Lore', 'Lawyer']
  assert.deepEqual(findSkills(names, ' SWIM '), ['Swimming'])
  assert.deepEqual(findSkills(names, 'l'), ['Lawyer', 'Climb Walls', 'Sailing', 'Wood Lore'])
  assert.deepEqual(findSkills(names, '  '), [])
  assert.deepEqual(findSkills(names, '(['), [])
})

test('favorites are added and removed, up to the limit', () => {
  const names = Array.from({ length: 20 }, (_, i) => `Skill ${String.fromCharCode(65 + i)}`)
  assert.deepEqual(toggleFavorite([], 'Skill B'), ['Skill B'])
  assert.deepEqual(toggleFavorite(['Skill B', 'Skill A'], 'Skill B'), ['Skill A'])
  const full = names.slice(0, MAX_FAVORITES)
  assert.deepEqual(toggleFavorite(full, 'Skill T'), full)
  assert.equal(toggleFavorite(full, 'Skill A').length, MAX_FAVORITES - 1)
  assert.deepEqual(readFavorites(['Skill C', 'Gone', 'Skill A', 'Skill C', 7], names), ['Skill A', 'Skill C'])
  assert.equal(readFavorites(names, names).length, MAX_FAVORITES)
  for (const bad of [undefined, null, 'Skill A', {}]) assert.deepEqual(readFavorites(bad, names), [])
})

test('shared checks are rebuilt, and bad ones refused', () => {
  const check = rollCheck(attributeCheck(stats, 'dex'), { roll: dice(6, 17) })
  const roll = { id: 'a', character: 'Kara', check }
  const clean = cleanCheckRoll(JSON.parse(JSON.stringify(roll)))
  assert.deepEqual(clean, { id: 'a', kind: 'check', character: 'Kara', check })
  assert.deepEqual(cleanCheckRoll(clean), clean)
  const lie = { ...check, total: 99, dice: [{ value: 6, kept: true }, { value: 17, kept: false }] }
  assert.deepEqual(cleanCheckRoll({ ...roll, check: lie }).check, check)
  const bad = [null, {}, { ...roll, id: 3 }, { ...roll, check: null }, ...[
    { kind: 'toString' }, { kind: ['skill'] }, { name: '' }, { score: '5' }, { bonus: 1.5 }, { checkMod: 1e9 }, { advantage: 'yes' }, { advantage: null },
    { dice: null }, { dice: [] }, { dice: [{ value: 6 }, null] }, { dice: [{ value: 0 }, { value: 4 }] }, { dice: [{ value: 21 }, { value: 4 }] },
  ].map(change => ({ ...roll, check: { ...check, ...change } }))]
  bad.forEach((item, i) => assert.equal(cleanCheckRoll(item), null, `case ${i}`))
})
