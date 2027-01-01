import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  COMMITTED_STRIKES_WEAPONS, QUICK_WEAPONS, carriedOver, chooseLocation, cleanDamageRoll, damageText, ferocityDamage, locate,
  locationText, movBonus, outcomeLines, parseDamage, resolveDamage, rollDamage,
} from './damageRoll.js'

// ── TEST DATA ─────────────────────────────────────────────────────────────────
const weapon = (changes) => ({
  name: 'Long Sword', damageDie: '1d8', damage: 0, precision: 0, critDamage: 8, armorBypass: 0,
  breaches: 0, movDamageRate: 0, movPrecisionRate: 0, movBypassRate: 0, ...changes,
})
const parts = (value, changes) => ({ torso: value, rLeg: value, lLeg: value, rArm: value, lArm: value, head: value, ...changes })
const enemy = (changes) => ({
  name: 'Goblin', evasion: 0, rearEvasion: 0, windRank: 0, parryBonus: 0, ar: parts(0), breaches: parts(0),
  bonusAR: 0, naturalAR: 0, shieldAR: 0, shieldHP: 0, barrierHP: 0, tempHP: 0, ...changes,
})

// Rolls the given values in order: d20 then damage dice, for each hand
function fixedDice(...values) {
  return () => {
    assert.ok(values.length > 0, 'rolled more dice than expected')
    return values.shift()
  }
}
const slotsOf = (main, off = null) => [main, off, null, null, null]
const attack = (options) => rollDamage({ mainIndex: 0, target: enemy(), ...options })
const single = (options) => attack(options).results[0]
const take = (damage, target, options) => resolveDamage({ damage, place: 'torso', target: enemy(target), ...options })

// ── TARGETING ─────────────────────────────────────────────────────────────────
test('targeting table, on both sides of every boundary', () => {
  const expected = [
    [-20, 'evaded', 0], [-11, 'evaded', 0], [-10, 'shield', 0], [0, 'shield', 0],
    [1, 'torso', 0], [12, 'torso', 0], [13, 'rLeg', 0], [14, 'rLeg', 0], [15, 'lLeg', 0], [16, 'lLeg', 0],
    [17, 'rArm', 0], [18, 'lArm', 0], [19, 'head', 0],
    [20, 'anywhere', 0], [24, 'anywhere', 0], [25, 'anywhere', 1], [29, 'anywhere', 1], [30, 'anywhere', 2], [45, 'anywhere', 2],
  ]
  for (const [roll, place, crits] of expected) assert.deepEqual(locate(roll), { place, crits }, `roll ${roll}`)
})

test('precision adds MoV and Wave, and caps at 25', () => {
  const slots = slotsOf(weapon({ precision: 6, movPrecisionRate: 0.3 }))
  const hand = single({ slots, mov: 5, waveRank: 2, target: enemy({ evasion: 15 }), roll: fixedDice(10, 1) })
  assert.equal(hand.precision, 6 + 1 + 2)
  assert.equal(hand.targeting, 10 + 9 - 15)
  assert.equal(hand.precisionCapped, false)

  const capped = single({ slots: slotsOf(weapon({ precision: 26 })), target: enemy({ evasion: 20 }), roll: fixedDice(1, 1) })
  assert.equal(capped.precision, 25)
  assert.equal(capped.precisionCapped, true)
})

test('evasion adds Wind and Parry, and caps at 20', () => {
  const target = enemy({ evasion: 9, rearEvasion: 4, windRank: 2, parryBonus: 3 })
  const slots = slotsOf(weapon())
  assert.equal(single({ slots, target, roll: fixedDice(20, 1) }).evasion, 14)
  // From the rear: Rear Evasion and Wind, but no Parry
  assert.equal(single({ slots, target, rear: true, roll: fixedDice(10, 1) }).evasion, 6)

  const capped = single({ slots, target: enemy({ evasion: 18, parryBonus: 3 }), roll: fixedDice(20, 1) })
  assert.equal(capped.evasion, 20)
  assert.equal(capped.evasionCapped, true)
})

test('MoV bonuses round down, without decimal errors', () => {
  assert.equal(movBonus(0.3, 9), 2)
  assert.equal(movBonus(0.3, 10), 3)
  assert.equal(movBonus(undefined, 10), 0)
  for (let tenths = 0; tenths <= 40; tenths++) {
    for (let mov = 0; mov <= 60; mov++) {
      assert.equal(movBonus(tenths / 10, mov), Math.floor((tenths * mov) / 10), `${tenths / 10} x ${mov}`)
    }
  }
})

// ── DAMAGE AMOUNT ─────────────────────────────────────────────────────────────
test('reads weapon and druid form damage', () => {
  assert.deepEqual(parseDamage('2d8'), { count: 2, sides: 8, bonus: 0 })
  assert.deepEqual(parseDamage('1d10+12'), { count: 1, sides: 10, bonus: 12 })
  assert.deepEqual(parseDamage('1d4 (+4 diving)'), { count: 1, sides: 4, bonus: 0 })
  assert.deepEqual(parseDamage('1d6+3/1d6+3'), { count: 1, sides: 6, bonus: 3 })
  for (const bad of ['-', '', undefined, '0d6', '1d0']) assert.throws(() => parseDamage(bad), RangeError)
})

test('adds every kind of damage', () => {
  const slots = slotsOf(weapon({ damageDie: '2d8', damage: 4, movDamageRate: 0.5, critDamage: 16 }))
  const { damage } = single({ slots, mov: 7, mainCrits: 1, stoneRank: 2, extraDamage: 1, roll: fixedDice(5, 3, 6) })
  assert.deepEqual(damage.dice, [3, 6])
  assert.equal(damage.total, 9 + 4 + 3 + 2 + 1 + 16)
})

test('damage never goes below zero', () => {
  assert.equal(single({ slots: slotsOf(weapon()), extraDamage: -20, roll: fixedDice(5, 3) }).damage.total, 0)
})

test('a druid form uses its own damage bonus in place of the weapon bonus', () => {
  const claws = weapon({ name: 'Unarmed', damageDie: '1d3', damage: 9, formDamage: '1d8+2' })
  const hand = single({ slots: slotsOf(claws), roll: fixedDice(5, 6) })
  assert.equal(hand.damage.die, '1d8')
  assert.equal(hand.damage.total, 6 + 2)
})

test('Ferocity adds level / 3 rounded up, only in a druid form', () => {
  assert.equal(ferocityDamage(4, true), 2)
  assert.equal(ferocityDamage(3, true), 1)
  assert.equal(ferocityDamage(4, false), 0)
  assert.equal(ferocityDamage(null, true), 0)

  const slots = slotsOf(weapon(), weapon())
  const { results } = attack({ slots, offIndex: 1, ferocityLevel: 4, hasForm: true, roll: fixedDice(5, 1, 5, 1) })
  assert.deepEqual(results.map(r => r.damage.ferocity), [2, 2])
})

test('Committed Strikes needs the skill, a listed weapon and two hands', () => {
  const bonus = (name, offIndex, hasCommittedStrikes = true) => single({
    slots: slotsOf(weapon({ name }), weapon()), offIndex, hasCommittedStrikes, damageBonus: 5,
    roll: fixedDice(5, 1, 5, 1),
  }).damage.committed

  assert.equal(bonus('Bastard Sword', 0), 5)
  assert.equal(bonus('Bastard Sword', null), 0)
  assert.equal(bonus('Great Sword', 0), 5)
  assert.equal(bonus('Great Sword', null), 5)
  assert.equal(bonus('Great Sword', 4), 0)
  assert.equal(bonus('Long Sword', 0), 0)
  assert.equal(bonus('Staff', 0), 0)
  assert.equal(bonus('Bastard Sword', 0, false), 0)
})

test('every Committed Strikes weapon matches the weapon table', () => {
  const table = JSON.parse(readFileSync(new URL('../data/weapons.json', import.meta.url), 'utf8'))
  for (const [name, needsTwoHands] of Object.entries(COMMITTED_STRIKES_WEAPONS)) {
    const entry = table.find(w => w.name === name)
    assert.ok(entry, `${name} is missing from weapons.json`)
    assert.equal(entry.flags.twoHanded, needsTwoHands, name)
  }
})

test('rear hits add one crit, or two with Backstab and a Quick weapon', () => {
  const slots = slotsOf(weapon({ name: 'Dagger', critDamage: 8 }))
  const crits = (options) => single({ slots, mainCrits: 1, roll: fixedDice(5, 1), ...options }).crits
  assert.deepEqual(crits({}), { rolled: 1, rear: 0, location: 0, total: 1 })
  assert.deepEqual(crits({ rear: true }), { rolled: 1, rear: 1, location: 0, total: 2 })
  assert.deepEqual(crits({ rear: true, hasBackstab: true }), { rolled: 1, rear: 2, location: 0, total: 3 })
  assert.equal(crits({ hasBackstab: true }).total, 1)
  assert.equal(crits({ slots: slotsOf(weapon()), rear: true, hasBackstab: true }).rear, 1)
})

test('Backstab is checked for each hand separately', () => {
  const slots = slotsOf(weapon(), weapon({ name: 'Dagger', slotLabel: 'Sting' }))
  const { results } = attack({ slots, offIndex: 1, rear: true, hasBackstab: true, roll: fixedDice(5, 1, 5, 1) })
  assert.deepEqual(results.map(r => [r.label, r.crits.rear]), [['Sting', 2], ['Long Sword', 1]])
})

test('the Quick weapons match the weapon table', () => {
  const table = JSON.parse(readFileSync(new URL('../data/weapons.json', import.meta.url), 'utf8'))
  const quick = table.filter(w => w.weaponClass === 'Quick' && !w.isRanged).map(w => w.name)
  assert.deepEqual([...QUICK_WEAPONS].sort(), quick.sort())
})

// ── SHIELD, BARRIER, ARMOR, TEMP HP ───────────────────────────────────────────
test('shield: evaded without one, undamaged, damaged, broken', () => {
  const hit = (damage, target) => take(damage, target, { place: 'shield' })
  assert.equal(hit(10, {}).outcome, 'evaded')
  assert.equal(hit(5, { shieldAR: 5, shieldHP: 10 }).outcome, 'shieldUndamaged')

  const damaged = hit(14, { shieldAR: 5, shieldHP: 10 })
  assert.equal(damaged.outcome, 'shieldDamaged')
  assert.equal(damaged.shieldLost, 9)
  assert.equal(damaged.remaining.shieldHP, 1)

  const justBroken = hit(15, { shieldAR: 5, shieldHP: 10, barrierHP: 4 })
  assert.equal(justBroken.outcome, 'noDamage')
  assert.equal(justBroken.shieldBroken, true)
  assert.equal(justBroken.remaining.barrierHP, 4)

  const through = hit(20, { shieldAR: 5, shieldHP: 10, ar: parts(2, { head: 9 }) })
  assert.equal(through.shieldBroken, true)
  assert.equal(through.location, 'torso')
  assert.equal(through.hpLost, 5 - 2)
})

test('barrier above, equal to and below the damage', () => {
  const above = take(6, { barrierHP: 10 })
  assert.deepEqual([above.outcome, above.barrierLost, above.remaining.barrierHP], ['barrierAbsorbed', 6, 4])
  const equal = take(10, { barrierHP: 10 })
  assert.deepEqual([equal.outcome, equal.remaining.barrierHP], ['barrierAbsorbed', 0])
  const below = take(14, { barrierHP: 10, ar: parts(1) })
  assert.deepEqual([below.outcome, below.barrierLost, below.hpLost], ['hit', 10, 3])
})

test('armor counts bonus AR, breaches and bypass, and never drops below zero', () => {
  const target = { ar: parts(6), bonusAR: 2, breaches: parts(0, { torso: 1 }) }
  assert.equal(take(20, target, { bypass: 3 }).effectiveAR, 4)
  assert.equal(take(20, target, { bypass: 50 }).effectiveAR, 0)
  assert.equal(take(7, target).outcome, 'noDamage')
  assert.equal(take(8, target).hpLost, 1)
})

test('breaches count only once a hit gets past the armor', () => {
  const stopped = take(5, { ar: parts(5) }, { breaches: 2 })
  assert.deepEqual([stopped.breachesCaused, stopped.remaining.breaches.torso], [0, 0])

  const natural = take(8, { ar: parts(5), naturalAR: 10 }, { breaches: 2 })
  assert.deepEqual([natural.outcome, natural.hpLost, natural.breachesCaused], ['hit', 0, 2])
  assert.equal(natural.remaining.breaches.torso, 2)
  assert.equal(natural.remaining.breaches.head, 0)
})

test('natural AR ignores bypass', () => {
  assert.equal(take(10, { ar: parts(3), naturalAR: 4 }, { bypass: 9 }).hpLost, 6)
})

test('temp HP above, equal to and below the damage', () => {
  const above = take(6, { tempHP: 10 })
  assert.deepEqual([above.outcome, above.remaining.tempHP], ['tempAbsorbed', 4])
  assert.equal(take(10, { tempHP: 10 }).outcome, 'tempAbsorbed')
  const below = take(14, { tempHP: 10 })
  assert.deepEqual([below.outcome, below.tempLost, below.hpLost], ['hit', 10, 4])
})

// ── TWO HANDS ─────────────────────────────────────────────────────────────────
test('each hand uses its own stats and crits, with the same MoV', () => {
  const main = weapon({ slotLabel: 'Sword', damage: 4, precision: 3, armorBypass: 1, breaches: 2, critDamage: 8 })
  const off = weapon({ slotLabel: 'Dagger', damageDie: '1d4', damage: 1, precision: 7, armorBypass: 2, movBypassRate: 0.5, breaches: 1, critDamage: 4 })
  const { results } = attack({ slots: slotsOf(main, off), offIndex: 1, mov: 6, mainCrits: 0, offCrits: 1, roll: fixedDice(4, 3, 4, 5) })
  const [first, second] = results

  assert.deepEqual([first.hand, first.label, second.hand, second.label], ['offhand', 'Dagger', 'main', 'Sword'])
  assert.deepEqual([first.precision, second.precision], [7, 3])
  assert.deepEqual([first.bypass, second.bypass], [5, 1])
  assert.deepEqual([first.breachesCaused, second.breachesCaused], [1, 2])
  assert.deepEqual([first.damage.total, second.damage.total], [3 + 1 + 4, 5 + 4])
})

test('only the main hand attacks when two-handed, with a shield, or alone', () => {
  const slots = [weapon(), weapon(), null, { name: 'x', error: 'Weapon not found in table' }, weapon({ name: 'Small Shield' })]
  for (const offIndex of [null, 0, 2, 3, 4]) {
    const { results } = attack({ slots, offIndex, roll: fixedDice(5, 1) })
    assert.deepEqual(results.map(r => r.hand), ['main'], `offhand ${offIndex}`)
  }
})

const pair = slotsOf(weapon({ breaches: 2 }), weapon({ breaches: 3 }))
const both = (target, ...dice) => attack({ slots: pair, offIndex: 1, target: enemy(target), roll: fixedDice(...dice) })

test('barrier used by the offhand is gone for the main hand', () => {
  const partly = both({ barrierHP: 10 }, 5, 6, 5, 7)
  assert.deepEqual(partly.results.map(r => [r.outcome, r.barrierLost]), [['barrierAbsorbed', 6], ['hit', 4]])
  assert.equal(partly.results[1].hpLost, 3)

  const fully = both({ barrierHP: 6 }, 5, 6, 5, 7)
  assert.deepEqual(fully.results.map(r => r.barrierLost), [6, 0])
  assert.equal(fully.results[1].hpLost, 7)
})

test('temp HP used by the offhand is gone for the main hand', () => {
  const { results, target } = both({ tempHP: 8 }, 5, 6, 5, 7)
  assert.deepEqual(results.map(r => [r.tempLost, r.hpLost]), [[6, 0], [2, 5]])
  assert.equal(target.tempHP, 0)
})

test('offhand breaches help the main hand on the same body part only', () => {
  const same = both({ ar: parts(5) }, 5, 8, 5, 8)
  assert.deepEqual(same.results.map(r => [r.effectiveAR, r.hpLost]), [[5, 3], [2, 6]])
  assert.equal(same.target.breaches.torso, 5)

  const different = both({ ar: parts(5) }, 5, 8, 19, 8)
  assert.deepEqual(different.results.map(r => [r.location, r.effectiveAR]), [['torso', 5], ['head', 5]])
})

test('shield damage from the offhand carries over', () => {
  const target = { evasion: 10, shieldAR: 1, shieldHP: 8 }
  const worn = both(target, 5, 6, 5, 7)
  assert.deepEqual(worn.results.map(r => [r.outcome, r.shieldBroken]), [['shieldDamaged', false], ['hit', true]])
  assert.equal(worn.results[1].hpLost, 7 - 1 - 3)

  // Broken by the offhand: the same main hand roll now finds no shield
  const broken = both({ ...target, shieldHP: 5 }, 5, 7, 5, 7)
  assert.deepEqual(broken.results.map(r => r.outcome), ['hit', 'evaded'])
})

test('an evaded offhand changes nothing, and the main hand still attacks', () => {
  const target = enemy({ evasion: 15, barrierHP: 5 })
  const { results, target: after } = attack({ slots: pair, offIndex: 1, target, roll: fixedDice(4, 8, 20, 4) })
  assert.deepEqual(results.map(r => r.outcome), ['evaded', 'barrierAbsorbed'])
  assert.equal(after.barrierHP, 1)
})

test('the original target is never changed', () => {
  const target = enemy({ ar: parts(1), barrierHP: 3, tempHP: 2, shieldHP: 5 })
  const before = structuredClone(target)
  attack({ slots: pair, offIndex: 1, target, roll: fixedDice(5, 8, 5, 8) })
  assert.deepEqual(target, before)
})

// ── ANYWHERE ──────────────────────────────────────────────────────────────────
test('Anywhere waits, then uses the chosen body part', () => {
  const slots = slotsOf(weapon({ precision: 10, critDamage: 8 }))
  const target = enemy({ ar: parts(6, { head: 1 }) })
  const waiting = attack({ slots, target, roll: fixedDice(16, 5) })
  assert.equal(waiting.results.length, 0)
  assert.equal(waiting.waiting.targeting, 26)
  assert.equal(waiting.waiting.damage.total, 5 + 8)

  const done = chooseLocation(waiting, 'head')
  assert.equal(done.waiting, null)
  assert.deepEqual([done.results[0].location, done.results[0].hpLost], ['head', 12])
  assert.equal(chooseLocation(waiting, 'torso').results[0].hpLost, 7)
  assert.throws(() => chooseLocation(waiting, 'tail'), RangeError)
  assert.throws(() => chooseLocation(done, 'head'), /waiting/)
})

test('both hands can hit Anywhere, and the offhand is settled first', () => {
  const start = both({ ar: parts(5) }, 20, 8)
  assert.equal(start.waiting.hand, 'offhand')
  assert.equal(start.queue.length, 1)

  const second = chooseLocation(start, 'head', fixedDice(20, 8))
  assert.equal(second.results[0].hpLost, 3)
  assert.equal(second.waiting.hand, 'main')

  const done = chooseLocation(second, 'head')
  assert.deepEqual(done.results.map(r => [r.location, r.effectiveAR]), [['head', 5], ['head', 2]])
})

// ── WORKED THROUGH THE MACRO BY HAND ──────────────────────────────────────────
test('macro check: two-handed crit against armor', () => {
  // PR = floor(.2*8) + 4 = 5. Targeting = 12 + 5 - 4 = 13, right leg.
  // DamageRoll = 9 + 6 + floor(.3*8) + 5 (Committed) = 22, + 1 crit of 12 = 34.
  // Effective AR = 5 + 1 - 1 - 0 = 5. 34 - 5 - 2 natural = 27.
  const sword = weapon({ name: 'Great Sword', damageDie: '1d12', damage: 6, precision: 4, critDamage: 12, breaches: 3, movDamageRate: 0.3, movPrecisionRate: 0.2 })
  const target = enemy({ evasion: 4, ar: parts(5), bonusAR: 1, naturalAR: 2, breaches: parts(1) })
  const hand = single({ slots: slotsOf(sword), offIndex: 0, target, mov: 8, mainCrits: 1, hasCommittedStrikes: true, damageBonus: 5, roll: fixedDice(12, 9) })
  assert.deepEqual(
    [hand.precision, hand.targeting, hand.location, hand.damage.total, hand.effectiveAR, hand.hpLost, hand.breachesCaused],
    [5, 13, 'rLeg', 34, 5, 27, 3],
  )
})

test('macro check: a broken shield passes the rest to the torso', () => {
  // Targeting = 5 + 2 - 14 = -7, shield. 8 + 10 = 18, - 12 shield AR = 6, - 4 shield HP = 2.
  // Torso AR 5 - 4 bypass = 1. 2 - 1 = 1 HP.
  const axe = weapon({ damage: 10, precision: 2, armorBypass: 4 })
  const hand = single({ slots: slotsOf(axe), target: enemy({ evasion: 14, shieldAR: 12, shieldHP: 4, ar: parts(5) }), roll: fixedDice(5, 8) })
  assert.deepEqual([hand.targeting, hand.shieldBroken, hand.location, hand.effectiveAR, hand.hpLost], [-7, true, 'torso', 1, 1])
})

// ── BAD INPUT ─────────────────────────────────────────────────────────────────
test('rejects bad input', () => {
  const slots = slotsOf(weapon())
  for (const bad of [-1, 1.5, NaN, '3']) {
    assert.throws(() => attack({ slots, mov: bad }), RangeError)
    assert.throws(() => attack({ slots, mainCrits: bad }), RangeError)
  }
  assert.throws(() => attack({ slots, extraDamage: 1.5 }), RangeError)
  assert.throws(() => attack({ slots, mainIndex: 2 }), /main hand/)
})

// ── DESCRIBING AND SHARING ────────────────────────────────────────────────────
test('describes damage, location and outcome', () => {
  const slots = slotsOf(weapon({ damage: 4, critDamage: 8, breaches: 2 }))
  const hand = single({ slots, mainCrits: 1, extraDamage: -1, target: enemy({ barrierHP: 3, ar: parts(2), tempHP: 1 }), roll: fixedDice(5, 6) })
  assert.equal(damageText(hand), '1d8 (6) + 4 weapon - 1 extra + 8 from 1 crit')
  assert.equal(locationText(hand), 'Torso')
  assert.deepEqual(outcomeLines(hand, 'Goblin').map(l => l.text), [
    'Barrier loses 3 HP', 'Against AR 2', 'Temp HP reduced by 1', 'Goblin loses 11 HP in the Torso', 'Torso AR reduced by 2',
  ])
  const lines = (target, ...dice) => outcomeLines(single({ slots: slotsOf(weapon()), target: enemy(target), roll: fixedDice(...dice) }), 'Goblin').map(l => l.text)
  assert.deepEqual(lines({ evasion: 20 }, 1, 5), ['Evaded!'])
  assert.deepEqual(lines({ evasion: 10 }, 5, 5), ['Evaded! There is no shield to hit.'])
  assert.deepEqual(lines({ evasion: 10, shieldAR: 9, shieldHP: 5 }, 5, 5), ['Hits the shield. No damage to it.'])
  assert.deepEqual(lines({ ar: parts(9) }, 5, 5), ['Against AR 9', 'No HP lost'])
})

test('notes what the offhand changed for the main hand', () => {
  const notes = (target, ...dice) => carriedOver(...both(target, ...dice).results)
  assert.deepEqual(notes({ barrierHP: 10 }, 5, 6, 5, 7), ['Barrier already down 6 HP'])
  assert.deepEqual(notes({ ar: parts(5) }, 5, 8, 5, 8), ['Torso AR already reduced by 3'])
  assert.deepEqual(notes({ ar: parts(5) }, 5, 8, 19, 8), [])
  assert.deepEqual(notes({ evasion: 10, shieldHP: 5 }, 5, 7, 5, 7), ['Shield already broken'])
})

test('every rolled result passes the sharing check unchanged', () => {
  const slots = slotsOf(weapon({ precision: 6, breaches: 2, damage: 3 }), weapon({ name: 'Dagger', damageDie: '2d4', precision: 9, breaches: 1 }))
  const locations = ['torso', 'head', 'lArm']
  for (let i = 0; i < 3000; i++) {
    const target = enemy({ evasion: i % 25, ar: parts(i % 7), naturalAR: i % 3, shieldAR: i % 4, shieldHP: i % 9, barrierHP: i % 5, tempHP: i % 6 })
    let progress = attack({ slots, offIndex: i % 2 ? 1 : null, target, mov: i % 12, mainCrits: i % 3, rear: i % 4 === 0, extraDamage: (i % 9) - 6, hasBackstab: true })
    while (progress.waiting) progress = chooseLocation(progress, locations[i % 3])
    const clean = cleanDamageRoll({ id: 'x', character: 'A', target: 'Goblin', mov: 1, rear: false, hands: progress.results })
    assert.ok(clean, JSON.stringify(progress.results))
    clean.hands.forEach((hand, n) => {
      for (const [key, value] of Object.entries(hand)) assert.deepEqual(value, progress.results[n][key], key)
    })
  }
})

test('the sharing check recalculates totals and rejects bad results', () => {
  const { results } = attack({ slots: slotsOf(weapon({ damage: 4 })), roll: fixedDice(5, 6) })
  const roll = { id: 'x', character: 'A', target: 'Goblin', mov: 1, rear: false, hands: results }
  const withHand = (change) => ({ ...roll, hands: [{ ...results[0], ...change }] })
  const damage = (change) => withHand({ damage: { ...results[0].damage, ...change } })
  assert.equal(cleanDamageRoll(damage({ total: 9999 })).hands[0].damage.total, 10)

  const bad = [
    null, {}, { ...roll, id: '' }, { ...roll, mov: -1 }, { ...roll, rear: 'yes' }, { ...roll, hands: [] },
    { ...roll, hands: [results[0], results[0]] }, withHand({ hand: 'foot' }), withHand({ d20: 21 }), withHand({ precision: '5' }),
    withHand({ location: 'head' }), withHand({ location: 'toString' }), withHand({ outcome: 'exploded' }), withHand({ hpLost: 500 }),
    withHand({ effectiveAR: null }), withHand({ breachesCaused: -1 }), withHand({ crits: null }), withHand({ damage: null }),
    damage({ die: '1d4' }), damage({ dice: [] }), damage({ weapon: NaN }), damage({ dice: ['6'] }),
  ]
  bad.forEach((item, i) => assert.equal(cleanDamageRoll(item), null, `case ${i}`))
})
