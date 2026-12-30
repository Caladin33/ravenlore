import test from 'node:test'
import assert from 'node:assert/strict'
import {
  SHIELD_SLOT, dieSides, effectiveExpertise, ferocityExpertise, rollCombat, rollDie, rollHand,
} from './combatRoll.js'

const sword = { name: 'Long Sword', slotLabel: 'Sword', combatDie: 'd10', expertise: 8, critNumber: 18 }
const axe = { name: 'Hand Axe', slotLabel: 'Axe', combatDie: 'd8', expertise: 5, critNumber: 14 }
const shield = { name: 'Small Shield', slotLabel: 'Shield', combatDie: 'd3', expertise: 6, critNumber: 0 }
const slots = [sword, axe, null, { name: 'Mystery', error: 'Weapon not found in table' }, shield]

// Returns the given dice in order, and records which die size was asked for
function fixedDice(...values) {
  const sides = []
  const roll = (size) => {
    assert.ok(values.length > 0, 'rolled more dice than expected')
    sides.push(size)
    return values.shift()
  }
  return { roll, sides }
}

const handNames = (result) => result.hands.map(h => h.hand)
const keptValues = (hand) => hand.dice.filter(d => d.kept).map(d => d.value)

test('Ferocity level 4 gives expertise 17, with or without Wave', () => {
  assert.equal(ferocityExpertise(4), 17)
  assert.equal(effectiveExpertise({ base: 30, waveRank: 0, ferocityLevel: 4 }), 17)
  assert.equal(effectiveExpertise({ base: 30, waveRank: 5, ferocityLevel: 4 }), 17)
})

test('Ferocity applies to both hands, hides Wave and leaves crit numbers alone', () => {
  const result = rollCombat({
    slots, mainIndex: 0, offIndex: 1, actions: 2, waveRank: 3, ferocityLevel: 4,
    roll: fixedDice(1, 1, 1, 1).roll,
  })
  const [off, main] = result.hands
  assert.equal(off.expertise, 17)
  assert.equal(main.expertise, 17)
  assert.equal(off.critOn, 17 + 14)
  assert.equal(main.critOn, 17 + 18)
  assert.equal(result.waveBonus, 0)
})

test('Ferocity rejects an invalid spell level', () => {
  for (const level of [0, -1, 1.5, NaN]) assert.throws(() => ferocityExpertise(level), RangeError)
})

for (const waveRank of [0, 2]) {
  test(`each hand uses its own die, expertise and crit number (Wave ${waveRank})`, () => {
    const dice = fixedDice(8, 6, 1, 10, 7, 2)
    const result = rollCombat({ slots, mainIndex: 0, offIndex: 1, waveRank, roll: dice.roll })
    const [off, main] = result.hands

    assert.deepEqual(handNames(result), ['offhand', 'main'])
    assert.deepEqual(dice.sides, [8, 8, 8, 10, 10, 10])
    assert.equal(off.expertise, 5 + waveRank)
    assert.equal(off.total, 14 + 5 + waveRank)
    assert.equal(off.critOn, 14 + 5 + waveRank)
    assert.equal(off.isCrit, true)
    assert.equal(main.expertise, 8 + waveRank)
    assert.equal(main.total, 17 + 8 + waveRank)
    assert.equal(main.critOn, 18 + 8 + waveRank)
    assert.equal(main.isCrit, false)
    assert.equal(result.waveBonus, waveRank)
  })
}

test('keeps the best two dice', () => {
  const three = rollHand({ slot: sword, actions: 3, roll: fixedDice(4, 9, 6).roll })
  assert.deepEqual(keptValues(three), [9, 6])
  assert.equal(three.total, 15 + 8)

  const six = rollHand({ slot: sword, actions: 6, roll: fixedDice(1, 7, 3, 7, 7, 2).roll })
  assert.deepEqual(keptValues(six), [7, 7])
  assert.equal(six.dice.length, 6)
})

test('three actions is the default', () => {
  const result = rollCombat({ slots, mainIndex: 0, roll: fixedDice(1, 2, 3).roll })
  assert.equal(result.actions, 3)
  assert.equal(result.hands[0].dice.length, 3)
})

test('one action keeps one die, zero actions is expertise only', () => {
  assert.equal(rollHand({ slot: sword, actions: 1, roll: fixedDice(7).roll }).total, 7 + 8)

  const none = rollHand({ slot: sword, actions: 0, roll: fixedDice().roll })
  assert.equal(none.total, 8)
  assert.deepEqual(none.dice, [])
  assert.equal(none.isCrit, false)
})

test('rejects actions outside 0 to 6', () => {
  for (const actions of [-1, 7, 2.5, NaN, '3']) {
    assert.throws(() => rollHand({ slot: sword, actions, roll: () => 1 }), RangeError)
  }
})

test('crits exactly on the crit number, but not one below it', () => {
  assert.equal(rollHand({ slot: sword, actions: 2, roll: fixedDice(10, 8).roll }).isCrit, true)
  assert.equal(rollHand({ slot: sword, actions: 2, roll: fixedDice(10, 7).roll }).isCrit, false)
})

test('a weapon with no crit number never crits', () => {
  const hand = rollHand({ slot: shield, actions: 2, roll: fixedDice(3, 3).roll })
  assert.equal(hand.critOn, null)
  assert.equal(hand.isCrit, false)
})

test('only the main hand rolls without an attacking offhand', () => {
  const cases = { none: null, 'empty slot': 2, 'unknown weapon': 3, shield: SHIELD_SLOT, 'same slot (two-handed)': 0 }
  for (const [name, offIndex] of Object.entries(cases)) {
    const result = rollCombat({ slots, mainIndex: 0, offIndex, roll: () => 1 })
    assert.deepEqual(handNames(result), ['main'], name)
  }
})

test('identical weapons in different slots still dual wield', () => {
  const result = rollCombat({ slots: [sword, sword, null, null, shield], mainIndex: 0, offIndex: 1, roll: () => 1 })
  assert.deepEqual(handNames(result), ['offhand', 'main'])
})

test('a shield can be the main hand weapon', () => {
  const [hand] = rollCombat({ slots, mainIndex: SHIELD_SLOT, roll: fixedDice(1, 2, 3).roll }).hands
  assert.equal(hand.combatDie, 'd3')
  assert.equal(hand.total, 5 + 6)
})

test('refuses to roll without a usable main hand', () => {
  for (const mainIndex of [null, 2, 3]) assert.throws(() => rollCombat({ slots, mainIndex }), /main hand/)
})

test('reads die sizes and rejects anything else', () => {
  assert.equal(dieSides('d12'), 12)
  for (const bad of ['-', '', 'd0', undefined]) assert.throws(() => dieSides(bad), RangeError)
})

test('rollDie returns every face and nothing outside 1 to N', () => {
  for (const sides of [3, 6, 8, 10, 12]) {
    const seen = new Set(Array.from({ length: 5000 }, () => rollDie(sides)))
    assert.deepEqual([...seen].sort((a, b) => a - b), Array.from({ length: sides }, (_, i) => i + 1))
  }
})
