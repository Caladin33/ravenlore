import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { rollDamage } from './damageRoll.js'
import { lowerRoll, lowerTotals, pickPart, replayDamage } from './gmAdjust.js'
import {
  AIMED_ACTIONS, AIMED_SHOT, OVERDRAW, RAPID_FIRE, SKY_SHOT, actionsFor, cleanPenaltyAnswer, cleanPenaltyAsk, cleanShot, overdrawText, rangedBonuses, rollShot,
  shotDamage, targetingSkills, windPenaltyFor, withHitRoll,
} from './rangedRoll.js'
import { blankTarget } from './targets.js'

const bow = {
  name: 'Long Bow', slotLabel: 'Longbow', combatDie: 'd10', damageDie: '1d8', marksmanship: 7, damage: 2, precision: 10,
  critDamage: 8, breaches: 0, armorBypass: 1, hsDamageRate: 0.34, hsPrecisionRate: 0.5, hsArmorBypassRate: 0.25,
}
const target = { ...blankTarget(), name: 'Goblin 3', evasion: 10 }

// Returns the given dice in order
const fixed = (...values) => () => {
  assert.ok(values.length > 0, 'rolled more dice than expected')
  return values.shift()
}
const shoot = (values, changes = {}) => rollShot({ slot: bow, actions: values.length, roll: fixed(...values), ...changes })
const kept = (shot) => shot.dice.filter(die => die.kept).map(die => die.value)

// ── HIT ROLL ──────────────────────────────────────────────────────────────────

test('Hit Surplus is the best two dice + To Hit - penalty - 15', () => {
  const shot = shoot([4, 9, 6], { penalty: 3 })
  assert.deepEqual(kept(shot), [9, 6])
  assert.equal(shot.total, 22)
  assert.equal(shot.surplus, 4)
  assert.equal(shot.isHit, true)
})

test('a Hit Surplus of 0 hits, and -1 misses', () => {
  assert.deepEqual([shoot([4, 4]).surplus, shoot([4, 4]).isHit], [0, true])
  assert.deepEqual([shoot([4, 3]).surplus, shoot([4, 3]).isHit], [-1, false])
  assert.equal(shoot([4, 3], { penalty: -1 }).isHit, true, 'a penalty below 0 is a bonus')
})

test('a target\'s Wind Stance takes 1 off for every 2 ranks', () => {
  assert.deepEqual([0, 1, 2, 3, 6].map(windRank => windPenaltyFor({ windRank })), [0, 0, 1, 1, 3])
  assert.equal(shoot([9, 9], { penalty: 2, windPenalty: 3 }).surplus, 5)
})

test('one action rolls one die, and actions outside the range are refused', () => {
  assert.equal(shoot([10]).surplus, 2)
  assert.equal(shoot([10]).isCrit, false)
  for (const actions of [0, 7, 2.5]) assert.throws(() => rollShot({ slot: bow, actions }), RangeError)
  for (const actions of [3, 9]) assert.throws(() => rollShot({ slot: bow, actions, special: AIMED_SHOT }), RangeError)
  assert.throws(() => rollShot({ slot: bow, actions: 3, penalty: 1.5 }), RangeError)
  assert.throws(() => rollShot({ slot: null, actions: 3 }), /ranged weapon/)
  assert.throws(() => rollShot({ slot: { name: 'Odd', error: 'Weapon not found' }, actions: 3 }), /ranged weapon/)
})

test('a crit needs every kept die at its highest', () => {
  assert.equal(shoot([10, 2, 10]).isCrit, true)
  assert.equal(shoot([10, 9, 9]).isCrit, false)
  assert.equal(shoot([10, 10, 9, 1], { special: AIMED_SHOT }).isCrit, false)
  assert.equal(shoot([10, 10, 1, 10], { special: AIMED_SHOT }).isCrit, true)
})

test('an Aimed Shot keeps three dice', () => {
  for (let actions = AIMED_ACTIONS.min; actions <= AIMED_ACTIONS.max; actions++) {
    const shot = rollShot({ slot: bow, actions, special: AIMED_SHOT })
    assert.equal(shot.dice.length, actions)
    assert.equal(kept(shot).length, 3)
  }
  assert.equal(shoot([5, 8, 1, 6], { special: AIMED_SHOT }).total, 26)
})

// ── WEAPON BONUSES ────────────────────────────────────────────────────────────

test('Strength bonus and breaches for every ranged weapon', () => {
  const table = JSON.parse(readFileSync(new URL('../data/weapons.json', import.meta.url)))
  const ranged = (Array.isArray(table) ? table : Object.values(table).flat()).filter(w => w.isRanged)
  const got = Object.fromEntries(ranged.map(weapon => {
    const { damage, breaches } = rangedBonuses({ weapon, damageBonus: 5 })
    return [weapon.name, [damage, breaches]]
  }))
  assert.deepEqual(got, {
    'Throw Daggers': [2, 1], 'Throw Hatchet': [5, 2], 'Throw Spears': [5, 1], 'Throw Javelins': [2, 1], 'Throw Stone': [5, 0],
    'Short Bow': [0, 0], 'C.Short Bow': [0, 0], 'Long Bow': [0, 0], 'C.Long Bow': [0, 0], 'Great Bow': [0, 0], 'C.Great Bow': [0, 0],
    'L. CrossBow': [0, 0], 'H. CrossBow': [0, 0],
  })
})

test('skill bonuses, with exact rates', () => {
  const skills = { killerAim: 3, punishingShots: 2, lethalPrecision: 3, antiArmor: 1 }
  const longBow = { weaponClass: 'Bow', flags: {} }
  assert.deepEqual(rangedBonuses({ weapon: longBow, damageBonus: 5, ...skills }), {
    damage: 2, breaches: 0, hsDamageRate: 1.02, hsPrecisionRate: 1.5, hsArmorBypassRate: 0.25,
  })
  assert.equal(rangedBonuses({ weapon: longBow, antiArmor: 3 }).hsArmorBypassRate, 0.75)
  const thrown = rangedBonuses({ weapon: { weaponClass: 'Thrown', flags: {} }, ...skills })
  assert.deepEqual([thrown.damage, thrown.hsArmorBypassRate], [0, 0], 'Punishing Shots and Anti Armor are not for thrown weapons')
  assert.equal(rangedBonuses({ weapon: { weaponClass: 'Thrown', flags: { piercing: true } }, antiArmor: 2 }).hsArmorBypassRate, 0.5)
})

// ── DAMAGE ────────────────────────────────────────────────────────────────────

const damage = (shot, changes = {}, ...dice) => rollDamage({ ...shotDamage({ slot: bow, shot, target, ...changes }), roll: fixed(...dice) }).results[0]

test('Hit Surplus adds damage, precision and bypass, rounded down', () => {
  const shot = shoot([8, 7]) // Hit Surplus 7
  const hand = damage(shot, {}, 1, 6)
  assert.equal(hand.damage.mov, 2) // 2.38
  assert.equal(hand.precision, 13) // 10 + 3.5
  assert.equal(hand.bypass, 2) // 1 + 1.75
  assert.equal(hand.targeting, 4)
  assert.equal(hand.damage.total, 6 + 2 + 2)
})

test('crits come from the dice, the rear and targeting', () => {
  const rolled = damage(shoot([10, 10], { penalty: 12 }), {}, 1, 1)
  assert.deepEqual(rolled.crits, { rolled: 1, rear: 0, location: 0, total: 1 })
  assert.equal(damage(shoot([4, 4]), { rear: true }, 1, 1).crits.rear, 1)
  const easy = { ...target, evasion: 0 }
  const progress = rollDamage({ ...shotDamage({ slot: bow, shot: shoot([4, 4]), target: easy }), roll: fixed(20, 1) })
  assert.equal(progress.waiting.crits.location, 2)
})

test('a stance on the weapon\'s owner changes nothing, but the target\'s Wind adds evasion', () => {
  const { stone, evasion } = { ...damage(shoot([4, 4]), {}, 10, 1).damage, evasion: damage(shoot([4, 4]), {}, 10, 1).evasion }
  assert.deepEqual([stone, evasion], [0, 10])
  assert.equal(damage(shoot([4, 4]), { target: { ...target, windRank: 4 } }, 14, 1).evasion, 14)
})

test('a miss can\'t roll damage', () => {
  assert.throws(() => shotDamage({ slot: bow, shot: shoot([1, 1]), target }), /missed/)
})

test('a lowered hit roll still adds up, even as a miss', () => {
  const shot = shoot([10, 10, 3], { penalty: 2 })
  for (const total of lowerTotals(shot)) {
    const lowered = withHitRoll(shot, lowerRoll(shot, total))
    assert.equal(lowered.surplus, total - 17)
    assert.equal(lowered.isHit, total >= 17)
    assert.equal(lowered.isCrit, total === 27)
    assert.deepEqual(Object.keys(lowered), Object.keys(shot))
  }
})

// ── CHECKING ──────────────────────────────────────────────────────────────────

const share = (shot, hands, changes = {}) => cleanShot({ id: 's', character: 'Joe', target: 'Goblin 3', rear: false, ...shot, hands, ...changes })
const finish = (setup) => {
  let attack = replayDamage(setup)
  while (attack.progress.waiting) attack = replayDamage(setup, pickPart(attack.rolled, 'main', 'torso'))
  return attack.progress.results
}

test('every real shot passes the check unchanged', () => {
  for (let i = 0; i < 3000; i++) {
    const special = [null, AIMED_SHOT, RAPID_FIRE, OVERDRAW, SKY_SHOT][i % 5]
    const range = actionsFor(special)
    const shot = rollShot({ slot: bow, special, bonus: special === RAPID_FIRE ? 1 + i % 4 : 0, actions: range.min + i % (range.max - range.min + 1), penalty: i % 9 - 2, windPenalty: i % 2 })
    const rear = i % 4 === 0
    const hands = shot.isHit ? finish(shotDamage({ slot: bow, shot, target, rear })) : []
    const clean = share(shot, hands, { rear })
    assert.ok(clean, JSON.stringify(shot))
    for (const key of Object.keys(shot)) assert.deepEqual(clean[key], shot[key], key)
    assert.equal(clean.hands.length, shot.isHit ? 1 : 0)
  }
})

test('a shared shot is worked out again, and bad ones are refused', () => {
  const shot = shoot([9, 9, 2])
  const hands = finish(shotDamage({ slot: bow, shot, target }))
  const lied = share({ ...shot, total: 999, surplus: 10, isCrit: true, secret: 1 }, hands)
  assert.deepEqual([lied.total, lied.isCrit, 'secret' in lied], [25, false, false])
  assert.ok(share({ ...shot, dice: shot.dice.map(({ value }) => ({ value, kept: true })) }, hands).total === 25)

  const miss = shoot([1, 1])
  assert.equal(share(miss, hands), null, 'a miss with damage')
  assert.equal(share(shot, []), null, 'a hit without damage')
  assert.equal(share(shot, [hands[0], hands[0]]), null)
  assert.equal(share(shot, [{ ...hands[0], crits: { ...hands[0].crits, rolled: 3 } }]), null, 'crits that weren\'t rolled')
  for (const bad of [
    { dice: [] }, { dice: [{ value: 11 }] }, { penalty: 1.5 }, { penalty: 500 }, { windPenalty: -1 },
    { special: AIMED_SHOT }, { special: RAPID_FIRE }, { special: OVERDRAW }, { combatDie: 'x' }, { expertise: null }, { id: '' }, { rear: 1 },
  ]) assert.equal(share({ ...shot, ...bad }, hands, 'rear' in bad ? bad : {}), null, JSON.stringify(bad))
  for (const bad of [null, undefined, 'shot', {}]) assert.equal(cleanShot(bad), null)
})

test('checks penalty requests and answers', () => {
  const skills = targetingSkills({ martialSkills: { 'Targeting: Cover': { rank: '2' }, 'Targeting: Combat': { rank: 1 }, 'Targeting: Motion': { rank: 0 }, Archery: { rank: 3 } } })
  assert.deepEqual(skills, [{ name: 'Targeting: Combat', rank: 1 }, { name: 'Targeting: Cover', rank: 2 }])
  assert.deepEqual(targetingSkills({}), [])

  const ask = { id: 'a', character: 'Joe', weapon: 'Longbow', target: 'Goblin 3', windPenalty: 1, skills }
  assert.deepEqual(cleanPenaltyAsk({ ...ask, extra: 1 }), { ...ask, special: null })
  assert.equal(cleanPenaltyAsk({ ...ask, special: SKY_SHOT }).special, SKY_SHOT)
  assert.equal(cleanPenaltyAsk({ ...ask, special: 'Win' }).special, null)
  assert.deepEqual(cleanPenaltyAsk({ ...ask, skills: [{ name: 'Win', rank: 9 }, null, { name: 'Targeting: Cover', rank: 'x' }] }).skills, [])
  for (const bad of [null, {}, { ...ask, weapon: '' }, { ...ask, character: 5 }, { ...ask, windPenalty: -1 }, { ...ask, skills: null }]) {
    assert.equal(cleanPenaltyAsk(bad), null)
  }
  assert.deepEqual(cleanPenaltyAnswer({ id: 'a', penalty: 0, extra: 1 }), { id: 'a', penalty: 0 })
  for (const bad of [null, {}, { id: 'a' }, { id: 'a', penalty: '3' }, { id: 'a', penalty: 100 }, { penalty: 1 }]) assert.equal(cleanPenaltyAnswer(bad), null)
})

// ── SPECIAL ATTACKS ───────────────────────────────────────────────────────────
const damageOf = (shot, { slot = bow, against = target, ...more } = {}) => {
  const { progress } = replayDamage(shotDamage({ slot, shot, target: against, ...more }), {}, () => 5)
  return progress.results[0] ?? progress.waiting
}

test('Rapid Fire rolls one die and adds its rank to hit', () => {
  for (let rank = 1; rank <= 4; rank++) {
    const shot = shoot([9], { special: RAPID_FIRE, bonus: rank })
    assert.deepEqual([shot.total, shot.expertise, shot.bonus, shot.surplus, shot.isCrit], [16 + rank, 7, rank, 1 + rank, false])
  }
  assert.equal(shoot([10], { special: RAPID_FIRE, bonus: 4 }).isCrit, false, 'one die can\'t crit, as with any one-action shot')
  for (const actions of [0, 2, 3]) assert.throws(() => rollShot({ slot: bow, actions, special: RAPID_FIRE }), RangeError)
})

test('Overdraw adds 1 damage for each Hit Surplus, and only 7s that count damage the bow', () => {
  const plain = shoot([9, 8, 2], { penalty: 2 })
  const over = shoot([9, 8, 2], { penalty: 2, special: OVERDRAW })
  assert.equal(over.surplus, 7)
  assert.equal(damageOf(over).damage.total, damageOf(plain).damage.total + 7)
  assert.deepEqual([damageOf(over).special, damageOf(over).damage.special], [OVERDRAW, 7])

  const text = (values, special = OVERDRAW) => overdrawText(shoot(values, { special }))
  assert.equal(text([9, 8, 7]), '', 'a dropped 7 is safe')
  assert.match(text([9, 7, 3]), /string/)
  assert.match(text([7, 7, 7]), /cracks/)
  assert.match(text([7]), /string/)
  assert.match(overdrawText(shoot([7, 1], { penalty: 50, special: OVERDRAW })), /string/, 'a miss counts too')
  assert.equal(text([7, 7], null), '')
})

test('Sky Shot adds 10 Precision, 25 at most', () => {
  const shot = shoot([8, 2], { special: SKY_SHOT }) // Hit Surplus 2, which adds 1
  const precision = (own) => damageOf(shot, { slot: { ...bow, precision: own } }).precision
  assert.deepEqual([-4, 0, 10, 13, 14, 15, 30].map(precision), [7, 11, 21, 24, 25, 25, 25])
  assert.equal(damageOf(shot).damage.special, 0)
})

test('shared special shots can\'t claim what the dice don\'t give', () => {
  const share = (shot, hands) => cleanShot({ id: 'a', character: 'Kara', target: 'Goblin 3', rear: false, ...shot, hands })
  const over = shoot([9, 8], { special: OVERDRAW })
  const near = { ...target, evasion: 19 } // never lands on "Anywhere"
  const hand = damageOf(over, { against: near })
  assert.equal(share(over, [hand]).special, OVERDRAW)
  assert.equal(share({ ...over, special: null }, [hand]), null, 'bonus without Overdraw')
  assert.equal(share(over, [{ ...hand, damage: { ...hand.damage, special: 50, total: 99 } }]), null)
  const rapid = shoot([2], { special: RAPID_FIRE, bonus: 3 })
  assert.deepEqual([share(rapid, []).bonus, share(rapid, []).total], [3, 12])
  assert.equal(share({ ...rapid, bonus: -1 }, []), null)
  const miss = shoot([1, 1])
  assert.equal(share({ ...miss, bonus: 40 }, []).bonus, 0, 'only Rapid Fire has a bonus')
  assert.equal(share({ ...miss, special: 'Win' }, []).special, null)
})
