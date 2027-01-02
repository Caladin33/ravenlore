import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  DEFAULT_DEFENSE, applyHit, changesSheet, characterTarget, cleanDefendAnswer, cleanDefendAsk, cleanHit, defenseText, hitSummary, resolveDefense,
} from './characterTarget.js'
import { SHIELD_SLOT, UNARMED_SLOT, rollCombat } from './combatRoll.js'
import { LOCATIONS, chooseLocation, resolveDamage, rollDamage } from './damageRoll.js'

const armorTables = JSON.parse(readFileSync(new URL('../data/armor.json', import.meta.url), 'utf8'))

const sword = { name: 'Long Sword', slotLabel: 'Sword', weaponClass: 'Medium', combatDie: 'd10', expertise: 8, precision: 4, critNumber: 20 }
const dagger = { ...sword, name: 'Dagger', precision: 7 }
const flail = { ...sword, name: 'Flail', weaponClass: 'Awkward' }
const greatSword = { ...sword, name: 'Great Sword', combatDie: 'd8', twoHanded: true }
const unarmedSlot = { ...sword, name: 'Unarmed', slotLabel: 'Unarmed', weaponClass: 'Quick', precision: 3 }
const bow = { name: 'Long Bow', slotLabel: 'Longbow', combatDie: 'd10', twoHanded: true }
const hatchet = { name: 'Throw Hatchet', slotLabel: 'Hatchet', combatDie: 'd8' }
const shieldSlot = { name: 'Small Shield', slotLabel: 'Shield', combatDie: 'd3', expertise: 6, precision: 0, critNumber: 0 }

const statsWith = (changes) => ({
  meleeSlots: [sword, dagger, flail, greatSword], rangedSlots: [bow, hatchet], shieldSlot, unarmedSlot, parryRank: 0,
  evasion: 15, evasionNoShield: 7, rearEvasion: 3, bonusAR: 1, naturalArmor: 2, shieldAR: 6,
  deflectionAR: { torso: 0, rArm: 0, lArm: 0, rLeg: 0, lLeg: 0, head: 0 },
  ...changes,
})
const shielded = { name: 'Kara', armor: { shield: { type: 'MW' } } }
const setupOf = (character, defense, stats = statsWith()) => resolveDefense(character, stats, { ...DEFAULT_DEFENSE, ...defense })
const targetOf = (character, defense, stats = statsWith()) =>
  characterTarget({ character, stats, setup: setupOf(character, defense, stats), armorTables })
const sameAR = (value) => ({ torso: value, rLeg: value, lLeg: value, rArm: value, lArm: value, head: value })

// ── CHOICES ───────────────────────────────────────────────────────────────────
test('someone who never equipped gets their first weapon, plus a shield if they have one', () => {
  const picks = ({ mainIndex, offIndex }) => [mainIndex, offIndex]
  assert.deepEqual(picks(setupOf(shielded)), [0, SHIELD_SLOT])
  assert.deepEqual(picks(setupOf({ name: 'Bo' })), [0, null])
  assert.deepEqual(picks(setupOf(shielded, { main: 3 })), [3, null], 'a Great Sword needs both hands')
  assert.deepEqual(picks(setupOf(shielded, { off: null })), [0, null])
  assert.deepEqual(picks(setupOf(shielded, { main: 1, off: 0 })), [1, 0])
  const noWeapons = statsWith({ meleeSlots: [] })
  assert.deepEqual(picks(setupOf({ name: 'Bo' }, {}, noWeapons)), [UNARMED_SLOT, null])
  assert.deepEqual(picks(setupOf(shielded, {}, noWeapons)), [UNARMED_SLOT, SHIELD_SLOT])
  assert.equal(setupOf(shielded).isSet, false)
  assert.equal(setupOf(shielded, { main: 1, off: null, stance: 'none' }).isSet, true, 'the player chose it')
})

// Someone who has pressed Equip
const weapons = { melee: [sword, dagger, flail, greatSword], ranged: [bow, hatchet] }
const keys = { sword: 'melee-0', dagger: 'melee-1', claymore: 'melee-3', shield: 'shield', bow: 'ranged-0', hatchet: 'ranged-1' }
const names = { sword: 'Long Sword', dagger: 'Dagger', claymore: 'Great Sword', shield: 'Shield', bow: 'Long Bow', hatchet: 'Throw Hatchet' }
const holding = (main, off, more) => {
  const hand = (item) => item && { slot: keys[item], name: names[item] }
  return { ...shielded, weapons, arcaneSkills: { 'Wind Stance': { rank: 4 }, 'Flame Stance': { rank: 1 } }, equipped: { main: hand(main), off: hand(off), stance: 'none' }, ...more }
}

test('defends with what is equipped, and Unarmed without a melee weapon', () => {
  const cases = [
    ['sword', 'shield', 0, SHIELD_SLOT], ['sword', null, 0, null], ['dagger', 'sword', 1, 0], ['claymore', 'claymore', 3, 3],
    [null, 'dagger', 1, null], ['hatchet', 'dagger', 1, null], ['sword', 'hatchet', 0, null], [null, null, UNARMED_SLOT, null],
    [null, 'shield', UNARMED_SLOT, SHIELD_SLOT], ['hatchet', 'shield', UNARMED_SLOT, SHIELD_SLOT], ['bow', 'bow', UNARMED_SLOT, null],
  ]
  for (const [main, off, mainIndex, offIndex] of cases) {
    const setup = setupOf(holding(main, off))
    assert.deepEqual([setup.isSet, setup.mainIndex, setup.offIndex], [true, mainIndex, offIndex], `${main} + ${off}`)
  }
  const shieldHP = (main, off) => targetOf(holding(main, off)).shieldHP
  assert.deepEqual([shieldHP('sword', 'shield'), shieldHP('claymore', 'claymore'), shieldHP('bow', 'bow')], [35, 0, 0])
})

test('an answer fixes the weapons and stance, whatever the sheet says later', () => {
  const later = holding('bow', 'bow')
  const setup = setupOf(later, { main: 0, off: SHIELD_SLOT, stance: 'wind' })
  assert.deepEqual([setup.mainIndex, setup.offIndex, setup.stance, setup.windRank], [0, SHIELD_SLOT, 'wind', 4])
  const none = setupOf({ ...later, equipped: { ...later.equipped, stance: 'wind' } }, { stance: 'none' })
  assert.deepEqual([none.stance, none.windRank], ['none', 0])
})

test('the saved stance counts, if it is still known', () => {
  const withStance = (stance) => { const c = holding('sword', null); const s = setupOf({ ...c, equipped: { ...c.equipped, stance } }); return [s.stance, s.waveRank, s.windRank] }
  assert.deepEqual(withStance('wind'), ['wind', 0, 4])
  assert.deepEqual(withStance('flame'), ['flame', 0, 0])
  assert.deepEqual(withStance('wave'), ['none', 0, 0])
})

test('describes a defense', () => {
  const text = (main, off, stats) => defenseText(setupOf(holding(main, off), {}, statsWith(stats)))
  assert.equal(text('sword', 'shield'), 'Sword and Shield')
  assert.equal(text('claymore', 'claymore', { activeForm: 'Bear' }), 'Sword in both hands · Bear form')
  assert.equal(defenseText(setupOf(holding('bow', 'bow'), { stance: 'wind' })), 'Unarmed · Wind Stance')
})

test('falls back when a chosen weapon is gone', () => {
  const stats = statsWith({ meleeSlots: [null, { name: 'X', error: 'Weapon not found in table' }, sword] })
  const setup = setupOf({ name: 'Bo' }, { main: 0, off: 1 }, stats)
  assert.deepEqual([setup.mainIndex, setup.offIndex], [2, null])
})

test('stances need ranks, and only the chosen one counts', () => {
  const monk = { name: 'Bo', arcaneSkills: { 'Wave Stance': { rank: 3 }, 'Wind Stance': { rank: '4' } } }
  const ranks = (stance) => { const s = setupOf(monk, { stance }); return [s.stance, s.waveRank, s.windRank] }
  assert.deepEqual(ranks('none'), ['none', 0, 0])
  assert.deepEqual(ranks('wave'), ['wave', 3, 0])
  assert.deepEqual(ranks('wind'), ['wind', 0, 4])
  assert.deepEqual(ranks('stone'), ['none', 0, 0])
})

test('Ferocity needs a spell level', () => {
  const level = (ferocity, ferocityLevel) => { const s = setupOf(shielded, { ferocity, ferocityLevel }); return [s.ferocityLevel, s.levelMissing] }
  assert.deepEqual(level(false, ''), [null, false])
  assert.deepEqual(level(true, '4'), [4, false])
  assert.deepEqual(level(true, ''), [null, true])
})

test('the choices work with rollCombat, where an offhand shield only defends', () => {
  const rolls = (defense) => rollCombat({ ...setupOf(shielded, defense), roll: () => 3 }).hands.map(h => [h.label, h.total])
  assert.deepEqual(rolls(), [['Sword', 14]])
  assert.deepEqual(rolls({ off: 1 }), [['Sword', 14], ['Sword', 14]])
})

// ── DEFENSES ──────────────────────────────────────────────────────────────────
test('a character with nothing filled in has plain defenses', () => {
  const target = targetOf({ name: 'Bo' })
  assert.equal(target.name, 'Bo')
  assert.deepEqual(target.ar, sameAR(0))
  assert.deepEqual(target.breaches, sameAR(0))
  assert.deepEqual([target.evasion, target.rearEvasion, target.bonusAR, target.naturalAR], [7, 3, 1, 2])
  assert.deepEqual([target.shieldHP, target.shieldAR, target.barrierHP, target.tempHP, target.parryBonus], [0, 0, 0, 0, 0])
})

test('the shield counts only when it is in use', () => {
  const shield = (character, defense) => { const t = targetOf(character, defense); return [t.evasion, t.shieldAR, t.shieldHP] }
  assert.deepEqual(shield(shielded), [15, 6, 35])
  assert.deepEqual(shield(shielded, { off: null }), [7, 0, 0])
  assert.deepEqual(shield(shielded, { off: 1 }), [7, 0, 0])
  assert.deepEqual(shield({ name: 'Bo' }, { off: SHIELD_SLOT }), [7, 0, 0], 'no shield equipped')
  assert.deepEqual(shield({ ...shielded, hp: { shieldCurrent: 12 } }), [15, 6, 12])
  assert.deepEqual(shield({ ...shielded, hp: { shieldCurrent: 0 } }), [15, 6, 0])
})

test('armor, Blow Deflection and breaches are read for each body part', () => {
  const character = {
    name: 'Kara',
    armor: {
      head: { type: 'SM', breaches: 1 }, torso: { type: 'CF', breaches: 2 }, rArm: { type: 'CF' },
      lArm: { type: 'None', breaches: 0 }, rLeg: { type: 'LG', breaches: '3' }, lLeg: { type: 'made up' },
    },
    hp: { barrierHP: 9, tempHP: 4 },
  }
  const target = targetOf(character, {}, statsWith({ deflectionAR: { torso: 2, head: 1 } }))
  assert.deepEqual(target.ar, { head: 6, torso: 9, rArm: 6, lArm: 0, rLeg: 2, lLeg: 0 })
  assert.deepEqual(target.breaches, { head: 1, torso: 2, rArm: 0, lArm: 0, rLeg: 3, lLeg: 0 })
  assert.deepEqual([target.barrierHP, target.tempHP], [9, 4])
})

test('armor that is immune to breaches takes none', () => {
  const target = targetOf({ name: 'Kara', armor: { torso: { type: 'CD', breaches: 5 }, rArm: { type: 'CF' } } })
  assert.equal(target.breaches.torso, 0)
  const hit = (place) => resolveDamage({ damage: 30, place, breaches: 2, target })
  assert.deepEqual([hit('torso').breachesCaused, hit('torso').remaining.breaches.torso], [0, 0])
  assert.deepEqual([hit('rArm').breachesCaused, hit('rArm').remaining.breaches.rArm], [2, 2])
})

test('Parry adds the main weapon\'s precision, but not for Awkward weapons', () => {
  const parry = (main, parryRank = 1) => targetOf({ name: 'Bo' }, { main }, statsWith({ parryRank })).parryBonus
  assert.equal(parry(0), 4)
  assert.equal(parry(1), 7)
  assert.equal(parry(2), 0)
  assert.equal(parry(0, 0), 0)
})

test('Wind Stance adds its rank to Evasion', () => {
  const monk = { name: 'Bo', arcaneSkills: { 'Wind Stance': { rank: 4 } } }
  assert.equal(targetOf(monk, { stance: 'wind' }).windRank, 4)
  assert.equal(targetOf(monk).windRank, 0)
})

// ── DEFENSE MESSAGES ──────────────────────────────────────────────────────────
test('checks the GM\'s request to defend', () => {
  const ask = { id: 'a', npcId: 'g', npcName: 'Goblin', characterId: 'k' }
  assert.deepEqual(cleanDefendAsk({ ...ask, extra: 1 }), ask)
  assert.equal(cleanDefendAsk({ ...ask, npcName: 5 }).npcName, 'An NPC')
  for (const bad of [null, {}, { ...ask, id: '' }, { ...ask, npcId: 3 }, { ...ask, characterId: undefined }]) assert.equal(cleanDefendAsk(bad), null)
})

test('checks the player\'s answer', () => {
  const setup = setupOf(shielded)
  const answer = {
    id: 'a', declined: false, roll: rollCombat(setup),
    defense: { main: 0, off: SHIELD_SLOT, actions: 3, stance: 'none', ferocity: false, ferocityLevel: '1', tactic: null },
  }
  const clean = cleanDefendAnswer(answer)
  assert.deepEqual([clean.id, clean.declined, clean.defense], ['a', false, answer.defense])
  assert.deepEqual(clean.roll.hands.map(h => [h.label, h.total, h.dice]), answer.roll.hands.map(h => [h.label, h.total, h.dice]))
  assert.deepEqual(cleanDefendAnswer({ id: 'a', declined: true, roll: 'x' }), { id: 'a', declined: true })

  const [hand] = answer.roll.hands
  assert.equal(cleanDefendAnswer({ ...answer, roll: { ...answer.roll, hands: [{ ...hand, total: 999 }] } }).roll.hands[0].total, hand.total)

  const withDefense = (change) => ({ ...answer, defense: { ...answer.defense, ...change } })
  const bad = [
    null, {}, { ...answer, id: '' }, { ...answer, roll: null }, { ...answer, roll: { ...answer.roll, hands: [] } }, { ...answer, defense: null },
    withDefense({ main: 6 }), withDefense({ main: null }), withDefense({ off: '1' }), withDefense({ actions: 7 }),
    withDefense({ stance: 'toString' }), withDefense({ stance: undefined }), withDefense({ ferocity: 'yes' }), withDefense({ ferocityLevel: 4 }),
  ]
  bad.forEach((item, i) => assert.equal(cleanDefendAnswer(item), null, `case ${i}`))
})

// ── APPLYING DAMAGE ───────────────────────────────────────────────────────────
const maxHP = { torso: 20, head: 7, arm: 6, leg: 10 }
const hitHand = (changes) => ({ location: null, hpLost: 0, breachesCaused: 0, shieldLost: 0, barrierLost: 0, tempLost: 0, ...changes })
const apply = (character, ...hands) => applyHit({ character, stats: { hp: maxHP }, hands: hands.map(hitHand), armorTables })

test('damage comes off each body part, starting from full HP if none is saved', () => {
  const full = { rArm: 6, lArm: 6, rLeg: 10, lLeg: 10, torso: 20, head: 7 }
  for (const [location, max] of Object.entries(full)) {
    const { character, changes } = apply({ name: 'Bo' }, { location, hpLost: 4 })
    assert.deepEqual(character.hp.current, { [location]: max - 4 })
    assert.deepEqual(changes, [{ name: `${LOCATIONS[location]} HP`, from: max, to: max - 4 }])
  }
  assert.equal(apply({ hp: { current: { torso: 3 } } }, { location: 'torso', hpLost: 9 }).character.hp.current.torso, -6)
  assert.equal(apply({ hp: { current: { torso: 0 } } }, { location: 'torso', hpLost: 2 }).character.hp.current.torso, -2)
})

test('both hands add up, and nothing else on the character changes', () => {
  const before = { name: 'Bo', level: 5, hp: { current: { head: 5 }, tempHP: 1 }, armor: { torso: { type: 'CF', breaches: 1 }, head: { type: 'SM' } } }
  const copy = structuredClone(before)
  const { character, changes } = apply(before, { location: 'torso', hpLost: 3, breachesCaused: 2, tempLost: 1 }, { location: 'torso', hpLost: 5, breachesCaused: 1 })
  assert.deepEqual(character, {
    name: 'Bo', level: 5, hp: { current: { head: 5, torso: 12 }, tempHP: 0 }, armor: { torso: { type: 'CF', breaches: 4 }, head: { type: 'SM' } },
  })
  assert.deepEqual(before, copy)
  assert.deepEqual(changes, [{ name: 'Temp HP', from: 1, to: 0 }, { name: 'Torso HP', from: 20, to: 12 }, { name: 'Torso breaches', from: 1, to: 4 }])
})

test('shield, Barrier and Temp HP stop at 0', () => {
  const hurt = apply({ ...shielded, hp: { barrierHP: 4, tempHP: 2 } }, { shieldLost: 10, barrierLost: 9, tempLost: 2 })
  assert.deepEqual([hurt.character.hp.shieldCurrent, hurt.character.hp.barrierHP, hurt.character.hp.tempHP], [25, 0, 0])
  assert.equal(apply({ ...shielded, hp: { shieldCurrent: 6 } }, { shieldLost: 10 }).character.hp.shieldCurrent, 0)
  assert.deepEqual(apply({ name: 'Bo' }, { shieldLost: 10 }).changes, [], 'the shield was put away')
})

test('applying a hit leaves the same defenses the damage roll worked out', () => {
  const slot = { name: 'Claw', slotLabel: 'Claw', damageDie: '2d8', damage: 6, precision: 9, critDamage: 8, breaches: 2, armorBypass: 0 }
  const stats = statsWith({ hp: maxHP })
  for (let i = 0; i < 2000; i++) {
    const character = {
      name: 'Kara', armor: { shield: { type: 'SL' }, torso: { type: i % 2 ? 'CF' : 'CD', breaches: i % 3 } },
      hp: { shieldCurrent: i % 15, barrierHP: i % 11, tempHP: i % 7 },
    }
    const target = targetOf(character, {}, stats)
    let progress = rollDamage({ slots: [slot, slot, null, null, null], mainIndex: 0, offIndex: 1, target, mov: i % 9 })
    while (progress.waiting) progress = chooseLocation(progress, 'torso')
    const after = targetOf(applyHit({ character, stats, hands: progress.results, armorTables }).character, {}, stats)
    for (const key of ['shieldHP', 'barrierHP', 'tempHP', 'breaches']) assert.deepEqual(after[key], progress.target[key], key)
  }
})

test('sums up a hit, and knows when there is nothing to apply', () => {
  const hands = [hitHand({ location: 'torso', hpLost: 6, breachesCaused: 2, barrierLost: 5 }), hitHand({ location: 'torso', hpLost: 1 })]
  assert.equal(hitSummary(hands), 'Torso -7 HP, Torso AR -2, Barrier -5')
  assert.equal(changesSheet(hands), true)
  assert.equal(changesSheet([hitHand({ location: 'torso' })]), false)
})

test('checks a hit sent to a player', () => {
  const slot = { name: 'Claw', damageDie: '1d8', damage: 0, precision: 0, critDamage: 8, breaches: 0, armorBypass: 0 }
  const { results } = rollDamage({ slots: [slot], mainIndex: 0, target: targetOf({ name: 'Bo' }), roll: () => 8 })
  const hit = { id: 'h', character: 'Goblin', target: 'Bo', mov: 0, rear: false, hands: results, characterId: 'b' }
  assert.equal(cleanHit(hit).characterId, 'b')
  for (const bad of [null, {}, { ...hit, characterId: 4 }, { ...hit, hands: [] }, { ...hit, hands: [{ ...results[0], hpLost: 900 }] }]) assert.equal(cleanHit(bad), null)
})

// ── FEND OFF AND DESPERATE EVASION ────────────────────────────────────────────
test('Fend Off adds 8 Evasion from the front, and only when it can be used', () => {
  const knows = { ...shielded, selfImprovementSkills: { 'Fend Off': { rank: 1 }, 'Desperate Evasion': { rank: 1 } } }
  const fend = { main: 0, off: SHIELD_SLOT, tactic: 'Fend Off' }
  assert.deepEqual(setupOf(knows).tactics.map(t => t.name), ['Fend Off', 'Desperate Evasion'])
  assert.equal(setupOf(knows).tactic, null, 'never by default')
  assert.deepEqual([targetOf(knows, fend).evasion, targetOf(knows, fend).rearEvasion], [23, 3])
  const aimed = (rear) => rollDamage({ slots: [{ ...sword, damageDie: '1d8' }], mainIndex: 0, target: targetOf(knows, fend), rear, roll: () => 1 }).results[0]
  assert.deepEqual([aimed(false).evasion, aimed(true).evasion], [20, 3], '20 at most')

  assert.equal(setupOf(knows, { main: 0, off: null, tactic: 'Fend Off' }).tactic, null, 'no shield in hand')
  assert.equal(setupOf(shielded, fend).tactic, null, 'not learned')
  assert.equal(targetOf(shielded, fend).evasion, 15)
  assert.equal(targetOf(knows, { ...fend, tactic: 'Desperate Evasion' }).evasion, 15)
  const evade = { ferocity: true, ferocityLevel: '', tactic: 'Desperate Evasion' }
  assert.equal(setupOf(knows, evade).levelMissing, false, 'no roll, so no level needed')

  const setup = setupOf(knows, fend)
  const roll = rollCombat(setup)
  assert.equal(roll.tactic, 'Fend Off')
  const answer = { id: 'a', roll, defense: { ...DEFAULT_DEFENSE, main: 0, off: SHIELD_SLOT, stance: 'none', tactic: 'Desperate Evasion' } }
  assert.equal(cleanDefendAnswer(answer).defense.tactic, 'Fend Off', 'the roll decides')
  assert.deepEqual(cleanDefendAnswer({ ...answer, roll: rollCombat(setupOf(knows, evade)) }).roll.hands, [])
})
