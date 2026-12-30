import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DEFAULT_DEFENSE, characterTarget, cleanDefendAnswer, cleanDefendAsk, resolveDefense } from './characterTarget.js'
import { SHIELD_SLOT, rollCombat } from './combatRoll.js'
import { resolveDamage } from './damageRoll.js'

const armorTables = JSON.parse(readFileSync(new URL('../data/armor.json', import.meta.url), 'utf8'))

const sword = { name: 'Long Sword', slotLabel: 'Sword', weaponClass: 'Medium', combatDie: 'd10', expertise: 8, precision: 4, critNumber: 20 }
const dagger = { ...sword, name: 'Dagger', precision: 7 }
const flail = { ...sword, name: 'Flail', weaponClass: 'Awkward' }
const greatSword = { ...sword, name: 'Great Sword', combatDie: 'd8' }
const shieldSlot = { name: 'Small Shield', slotLabel: 'Shield', combatDie: 'd3', expertise: 6, precision: 0, critNumber: 0 }

const statsWith = (changes) => ({
  meleeSlots: [sword, dagger, flail, greatSword], shieldSlot, parryRank: 0,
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
test('starts with the first weapon, plus a shield if one is equipped', () => {
  const picks = ({ mainIndex, offIndex }) => [mainIndex, offIndex]
  assert.deepEqual(picks(setupOf(shielded)), [0, SHIELD_SLOT])
  assert.deepEqual(picks(setupOf({ name: 'Bo' })), [0, null])
  assert.deepEqual(picks(setupOf(shielded, { main: 3 })), [3, null], 'a Great Sword needs both hands')
  assert.deepEqual(picks(setupOf(shielded, { off: null })), [0, null])
  assert.deepEqual(picks(setupOf(shielded, { main: 1, off: 0 })), [1, 0])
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
    defense: { main: 0, off: SHIELD_SLOT, actions: 3, stance: 'none', ferocity: false, ferocityLevel: '1' },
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
    withDefense({ main: 5 }), withDefense({ main: null }), withDefense({ off: '1' }), withDefense({ actions: 7 }),
    withDefense({ stance: 'toString' }), withDefense({ stance: undefined }), withDefense({ ferocity: 'yes' }), withDefense({ ferocityLevel: 4 }),
  ]
  bad.forEach((item, i) => assert.equal(cleanDefendAnswer(item), null, `case ${i}`))
})
