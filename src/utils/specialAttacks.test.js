import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DESPERATE_EVASION, FEND_OFF, SHIELD_SLOT, UNARMED_SLOT, cleanCombatRoll, cleanSide, fightOutcome, marginOfVictory, noRoll, rollCombat,
} from './combatRoll.js'
import { LOCATIONS, chooseLocation, cleanDamageRoll, damageText, outcomeLines, resolveDamage, rollDamage } from './damageRoll.js'
import { cleanNpcAnswer, cleanNpcAsk, limitMargin, pickNext, rollEach } from './gmAdjust.js'
import { chosenTargets } from './targets.js'
import {
  attackCheck, cleanCheckAnswer, cleanCheckAsk, cleanMove, defenseTactics, moveText, movementAttacks, pushText, rangedSpecials, specialAttacks,
} from './specialAttacks.js'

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

// ── FEND OFF AND DESPERATE EVASION ────────────────────────────────────────────
const DEFENDERS = { [FEND_OFF]: 1, [DESPERATE_EVASION]: 1 }
const spear = weapon('Spear', 'Long')
const side = (natural, tactic = null) =>
  rollCombat({ ...hold({ ...sword, expertise: 0 }), actions: 1, tactic, roll: () => natural })
const at = (total, tactic = null) => ({ tactic, hands: [{ total }] })

test('Fend Off needs a Long weapon or a shield, and Desperate Evasion needs nothing', () => {
  const can = (held) => names(held, fighter(DEFENDERS))
  for (const held of [hold(spear), hold(spear, 'both'), hold(dagger, spear), hold(sword, 'shield'), hold('shield'), hold(null, 'shield'), hold(weapon('Polearm', 'Awkward, Long'), 'both')]) {
    assert.deepEqual(can(held), [FEND_OFF, DESPERATE_EVASION])
    assert.deepEqual(defenseTactics(fighter(DEFENDERS), held).map(t => t.name), [FEND_OFF, DESPERATE_EVASION])
  }
  for (const held of [hold(sword), hold(null), hold(dagger, sword), hold(sword, 'both')]) assert.deepEqual(can(held), [DESPERATE_EVASION])
  assert.deepEqual(can(hold(null, null, false)), [DESPERATE_EVASION], 'holding a bow')
  assert.deepEqual(defenseTactics(fighter(RANKS), hold(spear)), [], 'attacks are never offered when defending')
  const learned = { selfImprovementSkills: { [FEND_OFF]: { rank: 1 }, [DESPERATE_EVASION]: { rank: 0 } } }
  assert.deepEqual(names(hold(spear), learned), [FEND_OFF], 'where the sheet saves these skills')
})

test('Fend Off adds 8 to each hand, whatever the dice or Ferocity, and never helps to crit', () => {
  for (const ferocityLevel of [null, 4]) {
    const rolled = (tactic) => rollCombat({ ...hold(sword, dagger), actions: 2, ferocityLevel, tactic, roll: () => 9 })
    const plain = rolled(null)
    const fended = rolled(FEND_OFF)
    assert.deepEqual(fended.hands.map(h => h.total), plain.hands.map(h => h.total + 8))
    assert.deepEqual(fended.hands.map(h => [h.isCrit, h.critOn, h.expertise]), plain.hands.map(h => [h.isCrit, h.critOn, h.expertise]))
    assert.equal(fended.hands[0].isCrit, false, '18 + 8 would reach 20')
  }
  const crit = rollCombat({ ...hold(sword), actions: 2, tactic: FEND_OFF, roll: () => 10 })
  assert.equal(crit.hands[0].isCrit, true, 'a real crit still counts')
})

test('a loss is halved and rounded down for whoever used Fend Off, and a win never is', () => {
  for (let margin = -30; margin <= 30; margin++) {
    const plain = fightOutcome(at(50 + margin), at(50))
    assert.deepEqual(plain, { mov: margin, winner: margin > 0 ? 'attacker' : margin < 0 ? 'defender' : null, isHalved: false })
    const size = Math.floor(Math.abs(margin) / 2)
    const defended = fightOutcome(at(50 + margin), at(50, FEND_OFF))
    assert.deepEqual(defended, margin > 0 ? { mov: size, winner: 'attacker', isHalved: true } : plain)
    const attacked = fightOutcome(at(50 + margin, FEND_OFF), at(50))
    assert.deepEqual(attacked, margin < 0 ? { mov: size === 0 ? 0 : -size, winner: 'defender', isHalved: true } : plain)
  }
  assert.ok(Object.is(marginOfVictory(at(49, FEND_OFF), at(50)), 0), 'not minus zero')
})

test('Desperate Evasion: nobody rolls, and they lose by 3', () => {
  const evades = rollCombat({ ...hold(null), tactic: DESPERATE_EVASION, roll: () => assert.fail('it rolled') })
  assert.deepEqual(evades, { ...noRoll(), tactic: DESPERATE_EVASION })
  assert.deepEqual(fightOutcome(evades, noRoll()), { mov: -3, winner: 'defender', isHalved: false })
  assert.deepEqual(fightOutcome(noRoll(), evades), { mov: 3, winner: 'attacker', isHalved: false })
})

test('the GM\'s limit still holds against Fend Off', () => {
  const npc = (natural) => rollCombat({ ...hold({ ...sword, expertise: 40 }), actions: 4, roll: () => natural })
  for (const tactic of [null, FEND_OFF]) {
    for (const limit of [0, 1, 2, 5, 10, 20]) {
      const seen = new Set()
      for (let i = 0; i < 400; i++) {
        const opponent = rollCombat({ ...hold({ ...sword, expertise: 5 + (i % 40) }), actions: 3, tactic })
        const rolled = npc(5 + (i % 6))
        const limited = limitMargin(rolled, opponent, limit)
        const lowest = 42 // expertise + two 1s
        const mov = marginOfVictory(limited, opponent)
        assert.ok(mov <= limit || limited.hands[0].total === lowest, `${mov} is over ${limit}`)
        if (marginOfVictory(rolled, opponent) <= limit) assert.equal(limited.hands[0], rolled.hands[0])
        else if (mov <= limit) seen.add(mov)
      }
      if (limit === 5) assert.ok(seen.size > 2, 'the margin varies')
    }
  }
})

test('shared rolls keep the tactic, and work out its effect instead of trusting it', () => {
  const base = { id: 'a', character: 'Kara', target: 'Wolf' }
  const wolf = side(10)
  const clean = cleanCombatRoll({ ...base, ...wolf, defender: { ...side(3, FEND_OFF) } })
  assert.deepEqual([clean.mov, clean.winner, clean.defender.tactic, clean.defender.hands[0].total, clean.defender.hands[0].bonus], [-1, 'defender', FEND_OFF, 11, 8])
  const close = cleanCombatRoll({ ...base, ...side(1, FEND_OFF), defender: side(10) })
  assert.deepEqual([close.mov, close.winner, close.isHalved], [0, 'defender', true])

  const cheat = structuredClone(wolf)
  cheat.hands[0].bonus = 90
  cheat.hands[0].total = 100
  cheat.tactic = 'Always Win'
  assert.deepEqual([cleanSide(cheat).tactic, cleanSide(cheat).hands[0].total, cleanSide(cheat).hands[0].bonus], [null, 10, 0])

  const evades = { ...noRoll(), tactic: DESPERATE_EVASION }
  const evaded = cleanCombatRoll({ ...base, ...wolf, defender: evades })
  assert.deepEqual([evaded.mov, evaded.winner, evaded.hands, evaded.defender.hands], [3, 'attacker', [], []], 'no roll is shown for the other side')
  const fled = cleanCombatRoll({ ...base, ...evades, defender: wolf })
  assert.deepEqual([fled.mov, fled.winner, fled.defender], [-3, 'defender', noRoll()])
  assert.deepEqual(cleanCombatRoll(JSON.parse(JSON.stringify(fled))), fled)
  assert.equal(cleanCombatRoll({ ...base, target: null, ...evades }), null)
  assert.equal(cleanCombatRoll({ ...base, ...noRoll(), defender: wolf }), null, 'nobody else can skip a roll')
  assert.equal(cleanNpcAsk({ id: 'a', npcId: 'n', attacker: evades }), null)
  assert.equal(cleanNpcAnswer({ id: 'a', defender: evades }), null)
  assert.equal(cleanNpcAsk({ id: 'a', npcId: 'n', attacker: side(3, FEND_OFF) }).attacker.tactic, FEND_OFF)
})

// ── RANGED ────────────────────────────────────────────────────────────────────
test('ranged special attacks depend on the weapon and its mark', () => {
  const SHOTS = { 'Aimed Shot': 1, 'Rapid Fire': 3, Overdraw: 1, 'Sky Shot': 1 }
  const ranged = (weaponClass, mark = 'none') => ({ name: weaponClass, weaponClass, mark })
  const can = (...weapons) => rangedSpecials(fighter(SHOTS), { ranged: weapons }).usable.map(({ name }) => name)
  assert.deepEqual(can(ranged('Bow')), ['Aimed Shot', 'Rapid Fire', 'Overdraw'])
  assert.deepEqual(can(ranged('Crossbow', 'falcon')), ['Aimed Shot', 'Rapid Fire', 'Sky Shot'])
  assert.deepEqual(can(ranged('Thrown', 'eagle')), ['Aimed Shot', 'Rapid Fire'])
  for (const mark of ['falcon', 'raven', 'eagle']) assert.ok(can(ranged('Bow', mark)).includes('Sky Shot'), mark)
  for (const mark of ['none', 'sparrow', 'made up', undefined]) assert.ok(!can(ranged('Bow', mark)).includes('Sky Shot'), String(mark))
  assert.deepEqual(can(), [])
  const { usable, unusable } = rangedSpecials(fighter({ Overdraw: 1, 'Rapid Fire': '2' }), { ranged: [ranged('Thrown')] })
  assert.deepEqual([usable[0].rank, usable[0].weapons.length, unusable], [2, 1, ['Overdraw']])
  assert.deepEqual(rangedSpecials({}, { ranged: [ranged('Bow')] }), { usable: [], unusable: [] })
})

// ── AT THE END OF MOVEMENT ────────────────────────────────────────────────────
const MOVES = { Kick: 1, 'Shield Punch': 1, 'Sudden Strike': 1, 'Reckless Rage': 1, 'Leap Attack': 1 }
const stats = { damageBonus: 3, unarmedSlot: weapon('Unarmed', 'Quick'), shieldSlot: { ...weapon('Small Shield', 'Shield'), precision: -2 } }
const rapier = (mark) => ({ ...weapon('Rapier', 'Quick', mark), piercing: true })
const moves = (held, ranks = MOVES) => movementAttacks(fighter(ranks), stats, held)
const moveNames = (held) => moves(held).usable.map(({ name }) => name)
const move = (name, held) => moves(held).usable.find(attack => attack.name === name)
const strike = (name, held, { d20 = 5, die = 2, against = target(), ...more } = {}) =>
  rollDamage({ ...move(name, held).weapon, target: against, roll: (sides) => (sides === 20 ? d20 : die), ...more }).results

test('movement attacks depend on what is held', () => {
  assert.deepEqual(moveNames(hold(sword)), ['Kick', 'Reckless Strike', 'Leap Attack'])
  assert.deepEqual(moveNames(hold(sword, 'shield')), ['Kick', 'Shield Punch', 'Reckless Strike', 'Leap Attack'])
  assert.deepEqual(moveNames(hold(null)), ['Kick', 'Sudden Strike', 'Reckless Strike', 'Leap Attack'])
  assert.deepEqual(moveNames(hold(null, null, false)), ['Kick'], 'holding a bow')
  for (const mark of ['serpent', 'tiger', 'heron']) assert.ok(moveNames(hold(rapier(mark))).includes('Sudden Strike'), mark)
  for (const mark of ['none', 'fox']) assert.ok(!moveNames(hold(rapier(mark))).includes('Sudden Strike'), mark)
  assert.ok(!moveNames(hold(weapon('Long Sword', 'Melee', 'heron'))).includes('Sudden Strike'), 'not piercing')
  assert.deepEqual(moves(hold(null, null, false)).unusable, ['Shield Punch', 'Sudden Strike', 'Reckless Strike', 'Leap Attack'])
  assert.deepEqual(moves(hold(sword), {}), { usable: [], unusable: [] })
  assert.deepEqual(moves(hold(sword), { 'Reckless Rage': 1 }).usable.map(({ name, cost }) => [name, cost]), [['Reckless Strike', 0]])
})

test('with two weapons, every hand that fits gets its own damage roll', () => {
  const both = hold(rapier('serpent'), weapon('Unarmed', 'Quick'))
  assert.deepEqual(strike('Sudden Strike', both).map(({ hand, label }) => [hand, label]), [['offhand', 'Unarmed'], ['main', 'Rapier']])
  assert.deepEqual(strike('Sudden Strike', hold(sword, rapier('serpent'))).map(({ label }) => label), ['Rapier'])
  const dual = hold(sword, dagger)
  for (const name of ['Reckless Strike', 'Leap Attack']) {
    const hands = strike(name, dual)
    assert.deepEqual(hands.map(({ label }) => label), ['Dagger', 'Long Sword'])
    for (const { precision, damage } of hands) assert.deepEqual([precision, damage.special], [2, name === 'Leap Attack' ? 3 : 0], name)
  }
  assert.equal(strike('Reckless Strike', hold(sword, 'shield')).length, 1, 'an offhand shield only defends')
  assert.equal(strike('Reckless Strike', hold(greatSword, 'both')).length, 1, 'one weapon in both hands')
})

test('Kick and Shield Punch use the full damage bonus, and no breaches or bypass', () => {
  const held = hold({ ...sword, damage: 9, breaches: 4, armorBypass: 5 }, 'shield')
  const [kick] = strike('Kick', held)
  assert.deepEqual([kick.damage.die, kick.damage.weapon, kick.precision, kick.breaches, kick.bypass], ['1d4', 3, 4, 0, 0])
  const [punch] = strike('Shield Punch', held)
  assert.deepEqual([punch.damage.die, punch.damage.weapon, punch.precision, punch.breaches, punch.bypass], ['1d6', 3, -2, 0, 0])
  assert.equal(strike('Kick', held, { rear: true })[0].damage.crits, 4, 'a rear crit')
})

test('reckless attacks halve Precision after every bonus and the limit of 25, rounding down', () => {
  const halved = (precision, more) => strike('Reckless Strike', hold({ ...sword, precision }), more)[0].precision
  assert.deepEqual([0, 1, 2, 7, 8, 25, 26, 40, -1, -4, -5].map(n => halved(n)), [0, 0, 1, 3, 4, 12, 12, 12, -1, -2, -3])
  assert.equal(halved(4, { waveRank: 3 }), 3)
  for (const name of ['Kick', 'Sudden Strike']) assert.equal(strike(name, hold(null))[0].precision, 4, name)
})

test('Leap Attack adds the full damage bonus once more, and Committed Strikes still counts', () => {
  const [plain] = strike('Reckless Strike', hold(dagger))
  const [leap] = strike('Leap Attack', hold(dagger))
  assert.equal(leap.damage.total, plain.damage.total + 3)
  assert.match(damageText(leap), /\+ 3 Leap Attack/)
  const committed = (held) => strike('Leap Attack', held, { hasCommittedStrikes: true, damageBonus: 3 })[0].damage.committed
  assert.deepEqual([committed(hold(greatSword, 'both')), committed(hold(sword, 'both'))], [3, 0])
})

test('shared movement attacks are checked', () => {
  const result = { target: 'Goblin 3', rear: false, hands: strike('Kick', hold(sword)) }
  const kick = { id: 'a', character: 'Joe', attack: 'Kick', results: [result] }
  const withResult = (change, attack = 'Kick') => ({ ...kick, attack, results: [{ ...result, ...change }] })
  const clean = cleanMove({ ...kick, cost: 9, mov: 8 })
  assert.deepEqual([clean.kind, clean.attack, clean.cost, clean.results.length, clean.mov], ['move', 'Kick', 1, 1, undefined])
  assert.deepEqual([clean.results[0].isAvoided, clean.results[0].hands.length], [false, 1])
  assert.deepEqual(cleanMove(JSON.parse(JSON.stringify(clean))), clean)
  assert.deepEqual(cleanMove(withResult({ isAvoided: true, hands: [] })).results[0].hands, [])
  const bad = [null, {}, { ...kick, id: '' }, { ...kick, attack: 'toString' }, { ...kick, attack: ['Kick'] }, { ...kick, attack: 'Sweeping Blow' },
    { ...kick, results: null }, { ...kick, results: [] }, { ...kick, results: [null] }, { ...kick, results: [result, result] },
    withResult({ rear: 1 }), withResult({ hands: [] }), withResult({ hands: null }), withResult({ isAvoided: true }),
    withResult({ isAvoided: true, hands: [] }, 'Leap Attack'), withResult({ isAvoided: true, hands: [] }, 'Sweep')]
  bad.forEach((item, i) => assert.equal(cleanMove(item), null, `case ${i}`))
  const several = (attack, count) => cleanMove({ ...kick, attack, results: Array(count).fill(result) })?.results.length ?? null
  assert.deepEqual([several('Sweep', 2), several('Sweep', 3), several('Whirlwind', 30), several('Whirlwind', 31)], [2, null, 30, null])
})

test('checks the messages about a target\'s check', () => {
  const ask = { id: 'a', character: 'Joe', attack: 'Kick', targets: ['Goblin 3'] }
  assert.deepEqual(cleanCheckAsk({ ...ask, extra: 1 }), ask)
  const two = { ...ask, attack: 'Sweeping Blow', targets: ['Goblin 1', 'Goblin 2'] }
  assert.deepEqual(cleanCheckAsk(two), two)
  for (const bad of [null, {}, { ...ask, id: 4 }, { ...ask, character: '' }, { ...ask, targets: null }, { ...ask, targets: [] }, { ...ask, targets: [''] },
    { ...ask, targets: [null] }, { ...ask, targets: ['A', 'B'] }, { ...two, targets: ['A', 'B', 'C'] }, { ...ask, attack: 'Win' },
    { ...ask, attack: 'Leap Attack' }, { ...ask, attack: 'Heavy Blow' }, { ...ask, attack: 'Whirling Dervish' }]) {
    assert.equal(cleanCheckAsk(bad), null)
  }
  assert.deepEqual(cleanCheckAnswer({ id: 'a', passed: [false, true], extra: 1 }), { id: 'a', passed: [false, true] })
  for (const bad of [null, {}, { id: 'a' }, { id: 'a', passed: true }, { id: 'a', passed: [] }, { id: 'a', passed: ['no'] }, { id: 'a', passed: Array(31).fill(true) }, { passed: [true] }]) {
    assert.equal(cleanCheckAnswer(bad), null)
  }
  assert.equal(moveText('Kick', ['Goblin 3']), 'kicks Goblin 3')
  assert.equal(moveText('Whirlwind', ['Goblin 1', 'Goblin 2', 'Orc']), 'whirls through Goblin 1, Goblin 2 and Orc')
  assert.deepEqual([attackCheck('Kick').avoids, attackCheck('Sweeping Blow').avoids, attackCheck('Leap Attack')], [true, false, null])
})

// ── SEVERAL TARGETS ───────────────────────────────────────────────────────────
const SWEEPS = { Sweep: 1, Whirlwind: 1, 'Whirling Dervish': 1 }
const sweepNames = (held) => moves(held, SWEEPS).usable.map(({ name }) => name)
const fromDice = (...values) => () => values.shift()

test('sweeps depend on what is held', () => {
  const marked = (mark) => weapon('Great Sword', 'Long', mark)
  assert.deepEqual(sweepNames(hold(marked('none'), 'both')), ['Whirlwind'])
  for (const mark of ['fox', 'serpent', 'heron']) assert.deepEqual(sweepNames(hold(marked(mark), 'both')), ['Sweep', 'Whirlwind'], mark)
  assert.deepEqual(sweepNames(hold(weapon('Staff', 'Long', 'fox'), 'both')), [], 'not a Committed Strikes weapon')
  assert.deepEqual(sweepNames(hold(sword)), [])
  assert.deepEqual(sweepNames(hold(sword, 'shield')), [])
  assert.deepEqual(sweepNames(hold(sword, dagger)), ['Whirling Dervish'])
  assert.deepEqual(sweepNames(hold(weapon('Unarmed', 'Quick'), weapon('Unarmed', 'Quick'))), ['Whirling Dervish'])
  assert.deepEqual(sweepNames(hold(null)), [], 'two empty hands are one attack')
  const sweeper = fighter({ 'Sweeping Blow': 1 })
  assert.deepEqual(names(hold(sword), sweeper), ['Sweeping Blow'])
  assert.deepEqual(names(hold(null), sweeper), [])
  const mixed = find('Sweeping Blow', hold(sword, weapon('Unarmed', 'Quick')), sweeper)
  assert.deepEqual([mixed.cost, mixed.maxTargets, mixed.main !== null, mixed.offhand], [1, 2, true, null])
})

test('half damage is halved before shields and armor, rounded down', () => {
  const hit = (isHalved, die, against = target()) =>
    rollDamage({ ...hold(sword), target: against, isHalved, roll: (sides) => (sides === 20 ? 5 : die) }).results[0]
  assert.deepEqual([1, 2, 3, 4].map(die => hit(true, die).damage.total), [1, 2, 2, 3], '3, 4, 5 and 6 halved')
  assert.equal(hit(true, 8, target({ ar: Object.fromEntries(Object.keys(LOCATIONS).map(part => [part, 2])) })).hpLost, 3)
  assert.match(damageText(hit(true, 4)), /, halved$/)
  assert.doesNotMatch(damageText(hit(false, 4)), /halved/)
  const shared = { id: 'a', mov: 0, rear: false, hands: [hit(true, 4)] }
  assert.deepEqual([cleanDamageRoll(shared).hands[0].damage.total, cleanDamageRoll(shared).hands[0].isHalved], [3, true])
  assert.equal(cleanDamageRoll({ ...shared, hands: [{ ...hit(false, 4), isHalved: true }] }), null, 'more HP lost than half the damage')
})

test('one roll for everyone: the same dice against each target\'s own defenses', () => {
  const base = { ...hold(sword, dagger) }
  // Offhand d20 and damage, then main
  const parts = rollEach([
    { ...base, target: target({ evasion: 0 }) }, { ...base, target: target({ evasion: 6 }), isHalved: true }, { ...base, target: target({ evasion: 40 }) },
  ], true, fromDice(18, 3, 7, 5))
  for (const { rolled } of parts) assert.deepEqual([rolled.offhand.d20, rolled.offhand.dice, rolled.main.d20, rolled.main.dice], [18, [3], 7, [5]])
  assert.equal(parts[0].progress.waiting.hand, 'offhand', '18 + 4 hits anywhere')
  assert.deepEqual(parts[1].progress.results.map(({ place, damage }) => [place, damage.total]), [['lLeg', 2], ['torso', 3]])
  assert.deepEqual(parts[2].progress.results.map(({ place, evasion }) => [place, evasion]), [['torso', 20], ['shield', 20]], '20 Evasion at most')
  const picked = pickNext(parts, 'head')
  assert.deepEqual(picked[0].progress.results.map(({ location, damage }) => [location, damage.total]), [['head', 5], ['torso', 7]])
  assert.equal(picked[1], parts[1], 'the others are left alone')
})

test('picks are asked for one target at a time', () => {
  const setup = { ...hold(sword), target: target({ evasion: 0 }) }
  let parts = rollEach([setup, setup], true, fromDice(20, 4))
  assert.equal(parts.filter(({ progress }) => progress.waiting).length, 2)
  parts = pickNext(pickNext(parts, 'head'), 'rArm')
  assert.deepEqual(parts.map(({ progress }) => progress.results[0].location), ['head', 'rArm'])
})

test('Whirling Dervish rolls again for each target', () => {
  const setup = { ...hold(sword), target: target() }
  const parts = rollEach([setup, setup], false, fromDice(3, 1, 9, 8))
  assert.deepEqual(parts.map(({ rolled }) => [rolled.main.d20, rolled.main.dice[0]]), [[3, 1], [9, 8]])
})

test('a hand that can\'t sweep leaves the second target alone', () => {
  const base = hold(sword, dagger)
  for (const [onlyHand, d20] of [['main', 7], ['offhand', 2]]) {
    const parts = rollEach([{ ...base, target: target() }, { ...base, target: target(), onlyHand }], true, fromDice(2, 3, 7, 5))
    assert.deepEqual(parts[0].progress.results.map(({ hand }) => hand), ['offhand', 'main'])
    assert.deepEqual(parts[1].progress.results.map(hand => [hand.hand, hand.d20]), [[onlyHand, d20]])
    assert.ok(cleanDamageRoll({ id: 'a', mov: 0, rear: false, hands: parts[1].progress.results }))
  }
})

test('chosen targets keep the list\'s order, and leave out removed and already attacked ones', () => {
  const [a, b, c] = ['a', 'b', 'c'].map(id => ({ id }))
  const choice = { picked: [{ id: 'c', isRear: true }, { id: 'gone', isRear: false }, { id: 'a', isRear: false }], customs: [c] }
  assert.deepEqual(chosenTargets([a, b], choice), [{ target: a, isRear: false }, { target: c, isRear: true }])
  assert.deepEqual(chosenTargets([a, b], choice, 'a'), [{ target: c, isRear: true }])
})
