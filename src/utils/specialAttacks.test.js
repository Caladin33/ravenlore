import test from 'node:test'
import assert from 'node:assert/strict'
import { SHIELD_SLOT, UNARMED_SLOT, cleanCombatRoll, rollCombat } from './combatRoll.js'
import { LOCATIONS, chooseLocation, cleanDamageRoll, damageText, outcomeLines, resolveDamage, rollDamage } from './damageRoll.js'
import { pushText, specialAttacks } from './specialAttacks.js'

const weapon = (name, weaponClass, mark = 'none') => ({
  name, slotLabel: name, weaponClass, mark, combatDie: 'd10', damageDie: '1d8', expertise: 5, damage: 2, precision: 4,
  critNumber: 20, critDamage: 8, breaches: 1, armorBypass: 0, movDamageRate: 0, movPrecisionRate: 0, movBypassRate: 0,
})
const RANKS = { 'Heavy Blow': 3, 'Aimed Blow': 2, 'Knock Back': 1, 'Shield Rush': 1, 'Shield Breaker': 1 }
const fighter = (ranks = RANKS) => ({ martialSkills: Object.fromEntries(Object.entries(ranks).map(([name, rank]) => [name, { rank }])) })

// main and off are weapons, or 'shield', 'both' (off only) or null
const hold = (main, off = null, canFight = true) => {
  const slots = [main, off, null, null, weapon('Small Shield', 'Shield'), weapon('Unarmed', 'Quick')]
  const mainIndex = main === 'shield' ? SHIELD_SLOT : main ? 0 : UNARMED_SLOT
  const offIndex = off === 'both' ? mainIndex : off === 'shield' ? SHIELD_SLOT : off ? 1 : null
  return { slots, mainIndex, offIndex, canFight }
}
const names = (held, character = fighter()) => specialAttacks(character, held).usable.map(attack => attack.name)
const find = (name, held, character = fighter()) => specialAttacks(character, held).usable.find(attack => attack.name === name)

const sword = weapon('Long Sword', 'Melee')
const dagger = weapon('Dagger', 'Quick')
const greatSword = weapon('Great Sword', 'Long')

// ── WHO CAN USE WHAT ──────────────────────────────────────────────────────────
test('only attacks that fit what is held can be used', () => {
  assert.deepEqual(names(hold(sword)), ['Heavy Blow'])
  assert.deepEqual(names(hold(sword, 'shield')), ['Heavy Blow', 'Shield Rush'])
  assert.deepEqual(names(hold(greatSword, 'both')), ['Heavy Blow', 'Knock Back', 'Shield Breaker'])
  assert.deepEqual(names(hold(dagger)), [])
  assert.deepEqual(names(hold(weapon('Short Sword', 'Light'))), [])
  assert.deepEqual(names(hold(null, 'shield')), ['Shield Rush'])
  assert.deepEqual(names(hold('shield')), ['Heavy Blow', 'Shield Rush'])
  assert.deepEqual(specialAttacks(fighter(), hold(dagger)).unusable, Object.keys(RANKS))
})

test('needing two hands means a Committed Strikes weapon held in both', () => {
  const isTwoHanded = (held) => names(held).includes('Knock Back')
  for (const name of ['Bastard Sword', 'Great Sword', 'Battle Axe', 'Great Axe', 'Warhammer', 'Maul', 'MorningStar', 'Spear', 'Pike']) {
    assert.equal(isTwoHanded(hold(weapon(name, 'Long'), 'both')), true, name)
    assert.equal(isTwoHanded(hold(weapon(name, 'Long'))), false, `${name} in one hand`)
  }
  for (const name of ['Staff', 'Polearm', 'Long Sword']) assert.equal(isTwoHanded(hold(weapon(name, 'Long'), 'both')), false, name)
  assert.equal(isTwoHanded(hold(greatSword, 'shield')), false)
})

test('Aimed Blow needs the Serpent Mark or a higher one', () => {
  const can = (mark) => names(hold(weapon('Dagger', 'Quick', mark))).includes('Aimed Blow')
  assert.deepEqual(['none', 'fox', 'serpent', 'tiger', 'heron', 'made up', undefined].map(mark => can(mark)), [false, false, true, true, true, false, false])
})

test('with two weapons, each hand that fits gets the attack', () => {
  const both = find('Heavy Blow', hold(sword, weapon('Mace', 'Melee')))
  assert.deepEqual([both.main, both.offhand], [{ damage: 3 }, { damage: 3 }])
  const mainOnly = find('Heavy Blow', hold(sword, dagger))
  assert.deepEqual([mainOnly.main, mainOnly.offhand], [{ damage: 3 }, null])
  const offOnly = find('Heavy Blow', hold(dagger, sword))
  assert.deepEqual([offOnly.main, offOnly.offhand], [null, { damage: 3 }])
  assert.equal(find('Heavy Blow', hold(sword, 'both')).offhand, null, 'one weapon attacks once')
})

test('unknown skills are left out, and ranks and costs are read', () => {
  assert.deepEqual(specialAttacks({}, hold(sword)), { usable: [], unusable: [] })
  assert.deepEqual(specialAttacks(fighter({ 'Heavy Blow': 0, Toughness: 4 }), hold(sword)), { usable: [], unusable: [] })
  for (let rank = 1; rank <= 8; rank++) {
    const held = hold(weapon('Long Sword', 'Melee', 'serpent'))
    const character = fighter({ 'Heavy Blow': String(rank), 'Aimed Blow': rank })
    assert.deepEqual(find('Heavy Blow', held, character).main, { damage: rank })
    assert.deepEqual(find('Aimed Blow', held, character).main, { precision: 2 * rank })
  }
  assert.deepEqual(specialAttacks(fighter(), hold(greatSword, 'both')).usable.map(a => a.cost), [1, 1, 0])
  assert.deepEqual(names(hold(null, null, false)), [], 'holding a bow')
})

test('pushes 1 foot per MoV, up to 10', () => {
  assert.equal(pushText('Knock Back', 1), 'pushed back 1 foot, depending on size')
  assert.equal(pushText('Shield Rush', 7), 'pushed back 7 feet, depending on size')
  assert.equal(pushText('Knock Back', 25), 'pushed back 10 feet, depending on size')
  for (const args of [['Knock Back', 0], ['Knock Back', -3], ['Heavy Blow', 5], [null, 5], ['toString', 5]]) assert.equal(pushText(...args), '')
})

// ── DAMAGE ────────────────────────────────────────────────────────────────────
const parts = (value) => Object.fromEntries(Object.keys(LOCATIONS).map(part => [part, value]))
const target = (changes) => ({
  name: 'Wolf', evasion: 5, rearEvasion: 2, parryBonus: 0, windRank: 0, bonusAR: 0, naturalAR: 0, shieldAR: 0, shieldHP: 0,
  barrierHP: 0, tempHP: 0, ar: parts(0), breaches: parts(0), ...changes,
})
// d20 first, then the damage die
const hit = (name, held, { d20 = 10, die = 5, against = target(), ...more } = {}) =>
  rollDamage({ ...held, target: against, special: find(name, held), roll: (sides) => (sides === 20 ? d20 : die), ...more })

test('Heavy Blow adds its rank to the damage of each hand it fits', () => {
  const held = hold(sword, dagger)
  const plain = rollDamage({ ...held, target: target(), roll: () => 5 }).results
  const heavy = hit('Heavy Blow', held, { d20: 5 }).results
  assert.deepEqual(heavy.map(h => [h.hand, h.special, h.damage.special]), [['offhand', null, 0], ['main', 'Heavy Blow', 3]])
  assert.deepEqual(heavy.map(h => h.damage.total), [plain[0].damage.total, plain[1].damage.total + 3])
  assert.match(damageText(heavy[1]), /\+ 3 Heavy Blow/)
})

test('Aimed Blow adds Precision, but never past 25', () => {
  const held = (precision) => hold({ ...weapon('Rapier', 'Quick', 'heron'), precision })
  assert.equal(hit('Aimed Blow', held(4)).results[0].precision, 8)
  assert.equal(hit('Aimed Blow', held(22), { d20: 1 }).waiting.precision, 25)
  assert.equal(hit('Aimed Blow', held(4), { waveRank: 3 }).results[0].precision, 11)
})

test('Shield Breaker has Precision 0 whatever the bonuses', () => {
  const held = hold({ ...greatSword, precision: 9, movPrecisionRate: 1 }, 'both')
  const [hand] = hit('Shield Breaker', held, { mov: 6, waveRank: 2 }).results
  assert.deepEqual([hand.precision, hand.targeting, hand.doubleShield], [0, 5, true])
  assert.equal(hit('Shield Breaker', hold({ ...greatSword, precision: -3 }, 'both')).results[0].precision, 0)
})

test('double shield damage counts after the shield\'s AR, and only the rest carries on', () => {
  const strike = (damage, shieldHP) => {
    const result = resolveDamage({ damage, place: 'shield', doubleShield: true, target: target({ shieldHP, shieldAR: 4 }) })
    return [result.shieldLost, result.shieldBroken, result.hpLost]
  }
  assert.deepEqual(strike(4, 20), [0, false, 0], 'stopped by AR')
  assert.deepEqual(strike(10, 20), [12, false, 0], 'holds')
  assert.deepEqual(strike(14, 20), [20, true, 0], 'breaks exactly')
  assert.deepEqual(strike(17, 20), [20, true, 3], '10 breaks it, 3 carries on')
  assert.deepEqual(strike(17, 21), [21, true, 2], 'an odd HP takes the extra point')
  const body = resolveDamage({ damage: 10, place: 'torso', doubleShield: true, target: target({ shieldHP: 20 }) })
  assert.deepEqual([body.shieldLost, body.hpLost], [0, 10], 'only shields take double')
})

// ── SHARING ───────────────────────────────────────────────────────────────────
test('thousands of special attacks pass the check unchanged, and altered ones don\'t', () => {
  const cases = [['Heavy Blow', hold(sword, dagger)], ['Shield Breaker', hold(greatSword, 'both')], ['Knock Back', hold(greatSword, 'both')], ['Aimed Blow', hold(weapon('Rapier', 'Quick', 'tiger'))]]
  for (let i = 0; i < 4000; i++) {
    const [name, held] = cases[i % cases.length]
    let progress = rollDamage({ ...held, special: find(name, held), mov: i % 12, target: target({ evasion: i % 21, shieldHP: i % 17, shieldAR: i % 3, barrierHP: i % 5 }) })
    while (progress.waiting) progress = chooseLocation(progress, 'head')
    const clean = cleanDamageRoll({ id: 'a', character: 'Kara', target: 'Wolf', mov: i % 12, rear: false, special: name, hands: progress.results })
    assert.equal(clean?.special, name)
    clean.hands.forEach((hand, n) => {
      for (const key of ['special', 'doubleShield', 'precision', 'shieldLost', 'hpLost']) assert.equal(hand[key], progress.results[n][key])
      assert.equal(hand.damage.total, progress.results[n].damage.total)
    })
  }
  const held = hold(greatSword, 'both')
  const { results: [hand] } = hit('Shield Breaker', held, { d20: 1, against: target({ shieldHP: 30 }) })
  assert.equal(hand.shieldLost, 14)
  assert.match(outcomeLines(hand, 'Wolf')[0].text, /double damage/)
  const send = (changes) => cleanDamageRoll({ id: 'a', mov: 0, rear: false, hands: [{ ...hand, ...changes }] })
  assert.ok(send({}))
  assert.equal(send({ doubleShield: false }), null, 'too much damage without it')
  assert.equal(send({ shieldLost: 16 }), null)
  assert.equal(send({ damage: { ...hand.damage, special: 'x' } }), null)
})

test('the combat roll carries the attack\'s name and cost', () => {
  const roll = { id: 'a', character: 'Kara', ...rollCombat({ ...hold(sword), actions: 2 }) }
  assert.equal(cleanCombatRoll(roll).special, null)
  assert.deepEqual(cleanCombatRoll({ ...roll, special: { name: 'Heavy Blow', cost: 1, extra: 1 } }).special, { name: 'Heavy Blow', cost: 1 })
  for (const special of [{ name: 'Heavy Blow', cost: 9 }, { name: '', cost: 1 }, { name: {}, cost: 1 }, 'x']) assert.equal(cleanCombatRoll({ ...roll, special }).special, null)
})
