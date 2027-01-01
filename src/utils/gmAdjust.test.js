import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanCombatRoll, marginOfVictory, rollCombat } from './combatRoll.js'
import { LOCATIONS, cleanDamageRoll } from './damageRoll.js'
import {
  cleanNpcAnswer, cleanNpcAsk, limitMargin, limitShot, loadNpcLimits, lowerRoll, lowerTotals, pickD20, pickPart, replayDamage,
  rollNpcDefense, saveNpcLimit, targetingChoices,
} from './gmAdjust.js'
import { cleanShot, rollShot, shotDamage } from './rangedRoll.js'
import { blankTarget, npcRangedSlot, npcSlots, npcTarget } from './targets.js'

const sneaky = npcTarget('sneaky', 10) // two daggers, d10, expertise 20, crits on a natural 20
const roll = (npc, actions, fixed) => rollCombat({ ...npcSlots(npc), actions, ...(fixed ? { roll: () => fixed } : {}) })

// The same fields all the way down, whatever the values
const shape = (value) => (Array.isArray(value) ? value.map(shape)
  : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shape(item)])) : typeof value)

// ── COMBAT ROLL ───────────────────────────────────────────────────────────────

test('a hand can be lowered to every total its dice could give, and no other', () => {
  const [hand] = roll(sneaky, 3, 4).hands
  assert.deepEqual(lowerTotals(hand), [28, 27, 26, 25, 24, 23, 22])
  assert.deepEqual(lowerTotals(roll(sneaky, 1, 3).hands[0]), [23, 22, 21])
  assert.deepEqual(lowerTotals(roll(sneaky, 0).hands[0]), [20])
  for (const bad of [29, 21, 24.5]) assert.throws(() => lowerRoll(hand, bad), RangeError)
})

test('lowered dice are real, add up, and keep the two highest', () => {
  for (let actions = 1; actions <= 6; actions++) {
    const [hand] = roll(sneaky, actions, 10).hands
    for (const total of lowerTotals(hand)) {
      const lowered = lowerRoll(hand, total)
      const values = lowered.dice.map(die => die.value)
      assert.equal(values.length, actions)
      assert.ok(values.every(value => Number.isInteger(value) && value >= 1 && value <= 10), values.join())
      const best = [...values].sort((a, b) => b - a).slice(0, 2).reduce((sum, value) => sum + value, 0)
      assert.equal(best + 20, total)
      assert.equal(lowered.total, total)
      assert.equal(lowered.isCrit, total >= hand.critOn)
      assert.equal(lowered.critOn, hand.critOn)
      assert.deepEqual(shape(lowered), shape(hand))
    }
  }
})

test('lowered dice look like real ones: the usual pairs come up about as often', () => {
  const [hand] = roll(sneaky, 3, 10).hands
  const highest = (values) => Math.max(...values)
  const average = (list) => list.reduce((sum, n) => sum + n, 0) / list.length
  const lowered = Array.from({ length: 6000 }, () => highest(lowerRoll(hand, 32).dice.map(die => die.value)))
  const real = []
  while (real.length < 6000) {
    const [rolled] = roll(sneaky, 3).hands
    if (rolled.total === 32) real.push(highest(rolled.dice.map(die => die.value)))
  }
  assert.ok(Math.abs(average(lowered) - average(real)) < 0.12, `${average(lowered)} and ${average(real)}`)
})

test('Win by at most limits both hands, and leaves other rolls alone', () => {
  const npcRoll = roll(sneaky, 3, 10) // 40 with each hand
  const opponent = (total) => ({ hands: [{ total }, { total: total - 5 }] })
  const wins = Array.from({ length: 300 }, () => limitMargin(npcRoll, opponent(30), 3).hands.map(hand => hand.total - 30)).flat()
  assert.deepEqual([...new Set(wins)].sort(), [1, 2, 3], 'still wins, by a varying amount')
  assert.equal(marginOfVictory(limitMargin(npcRoll, opponent(30), 1), opponent(30)), 1)
  assert.equal(marginOfVictory(limitMargin(npcRoll, opponent(30), 0), opponent(30)), 0)
  assert.equal(limitMargin(npcRoll, opponent(30), 2).hands.length, 2)
  assert.equal(marginOfVictory(limitMargin(npcRoll, opponent(5), 2), opponent(5)), 17, 'its worst dice still win')
  assert.deepEqual(limitMargin(npcRoll, opponent(39), 2), npcRoll)
  assert.deepEqual(limitMargin(npcRoll, opponent(60), 2), npcRoll)
  assert.equal(limitMargin(npcRoll, opponent(5), null), npcRoll)
})

test('a limited NPC defends with an ordinary roll', () => {
  const attacker = roll(npcTarget('beast', 8), 3)
  for (let i = 0; i < 500; i++) {
    const defender = rollNpcDefense({ npc: sneaky, attacker, limit: 1 })
    assert.ok(marginOfVictory(defender, attacker) <= 1)
    assert.equal(defender.actions, 3)
  }
})

test('a limited shot has real dice, a Hit Surplus from 1 to the limit, and no sign of the change', () => {
  const slot = npcRangedSlot(npcTarget('ace', 18)) // To Hit 12
  const seen = new Set()
  for (let i = 0; i < 2000; i++) {
    const shot = rollShot({ slot, actions: 1 + i % 6, windPenalty: i % 2 })
    const limited = limitShot(shot, 5)
    assert.deepEqual(shape(limited), shape(shot))
    if (shot.surplus <= 5) { assert.equal(limited, shot); continue }
    assert.ok(limited.surplus >= 1 && limited.surplus <= 5)
    seen.add(limited.surplus)
    const { progress } = replayDamage(shotDamage({ slot, shot: limited, target: { ...blankTarget(), evasion: 40 } }))
    const shared = cleanShot({ id: 's', character: 'Ace', target: 'Kara', rear: false, ...limited, hands: progress.results })
    assert.deepEqual([shared.total, shared.surplus, shared.dice], [limited.total, limited.surplus, limited.dice])
  }
  assert.equal(seen.size, 5)
})

test('a shot\'s limit: none, 0, and worst dice that still do better', () => {
  const shot = rollShot({ slot: npcRangedSlot(npcTarget('ace', 30)), actions: 3, roll: () => 10 })
  assert.equal(shot.surplus, 21)
  assert.equal(limitShot(shot, null), shot)
  assert.deepEqual([limitShot(shot, 0).surplus, limitShot(shot, 0).isHit, limitShot(shot, 0).isCrit], [3, true, false])
  const weaker = rollShot({ slot: npcRangedSlot(npcTarget('ace', 9)), actions: 3, roll: () => 10 })
  assert.deepEqual([limitShot(weaker, 0).surplus, limitShot(weaker, 0).isHit], [0, true])
  const miss = rollShot({ slot: npcRangedSlot(npcTarget('archer', 1)), actions: 3, roll: () => 1 })
  assert.equal(limitShot(miss, 0), miss)
})

// ── TARGETING ROLL ────────────────────────────────────────────────────────────

const setupFor = (target, mov = 0) => ({ ...npcSlots(sneaky), target: { ...blankTarget(), name: 'Bo', ...target }, mov })
const finish = (setup, start) => {
  let attack = start ?? replayDamage(setup)
  while (attack.progress.waiting) attack = replayDamage(setup, pickPart(attack.rolled, attack.progress.waiting.hand, 'torso'))
  return attack
}

test('a chosen d20 keeps the damage dice and the other hand', () => {
  const setup = setupFor({ evasion: 10 }) // precision 10, so targeting is the d20
  for (let i = 0; i < 200; i++) {
    const before = finish(setup)
    const after = replayDamage(setup, pickD20(before.rolled, 'main', 13))
    const [off, main] = after.progress.results
    assert.deepEqual(off, before.progress.results[0])
    assert.equal(main.d20, 13)
    assert.equal(main.location, 'rLeg')
    assert.deepEqual(main.damage.dice, before.progress.results[1].damage.dice)
    assert.equal(after.rolled.main.first, before.progress.results[1].d20)
  }
})

test('dice are kept while a changed hand waits for its body part', () => {
  const setup = setupFor({ evasion: 10 })
  const before = finish(setup)
  const waiting = replayDamage(setup, pickD20(before.rolled, 'offhand', 20))
  assert.equal(waiting.progress.waiting.hand, 'offhand')
  const after = replayDamage(setup, pickPart(waiting.rolled, 'offhand', 'head'))
  assert.equal(after.progress.results[0].location, 'head')
  assert.deepEqual(after.progress.results.map(r => r.damage.dice), before.progress.results.map(r => r.damage.dice))
  assert.equal(after.progress.results[1].d20, before.progress.results[1].d20)
})

test('changing the offhand changes what the main hand faces', () => {
  const setup = setupFor({ evasion: 10, barrierHP: 1 })
  const start = pickD20(pickD20(finish(setup).rolled, 'offhand', 5), 'main', 5)
  const hit = replayDamage(setup, start).progress.results
  assert.deepEqual(hit.map(r => r.barrierLost), [1, 0])
  const missSetup = setupFor({ evasion: 20, barrierHP: 1 })
  const missed = replayDamage(missSetup, pickD20(pickD20(finish(missSetup).rolled, 'offhand', 1), 'main', 11)).progress.results
  assert.deepEqual(missed.map(r => r.barrierLost), [0, 1])
})

test('lists what each d20 would really do', () => {
  const setup = { ...setupFor({ evasion: 20, shieldHP: 0 }), offIndex: null } // targeting is the d20 minus 10
  const { rolled } = finish(setup)
  const choices = targetingChoices(setup, rolled, 'main')
  assert.equal(choices.length, 20)
  assert.equal(choices[0].text, 'Evaded')
  assert.match(choices[14].text, /^Torso, \d+ HP$/)
  for (const { d20, text } of choices) {
    const { progress } = replayDamage(setup, pickD20(rolled, 'main', d20))
    const [result] = progress.results
    assert.ok(text === (result.outcome === 'evaded' ? 'Evaded' : `${LOCATIONS[result.location]}, ${result.hpLost} HP`))
  }
  const easy = { ...setupFor({ evasion: 0 }), offIndex: null }
  assert.equal(targetingChoices(easy, finish(easy).rolled, 'main')[19].text, 'Anywhere, 2 crits')
  const shielded = { ...setupFor({ evasion: 20, shieldHP: 500 }), offIndex: null }
  assert.equal(targetingChoices(shielded, finish(shielded).rolled, 'main')[4].text, 'Shield, 0 HP')
})

// ── WHAT PLAYERS RECEIVE ──────────────────────────────────────────────────────

test('nothing in a shared combat roll shows it was changed', () => {
  const player = roll(npcTarget('beast', 8), 3, 5)
  const npcRoll = roll(sneaky, 3, 10)
  const sent = (attacker) => cleanCombatRoll({ ...attacker, id: 'r', character: 'Goblin', attackerId: 'n', target: 'Bo', targetId: 'b', isExtra: false, defender: player })
  const changed = sent(limitMargin(npcRoll, player, 1))
  assert.equal(changed.mov, 1)
  assert.deepEqual(shape(changed), shape(sent(npcRoll)))

  const answer = (limit) => cleanNpcAnswer({ id: 'a', defender: rollNpcDefense({ npc: sneaky, attacker: player, limit, roll: sides => sides }) })
  assert.deepEqual(shape(answer(1)), shape(answer(null)))
  assert.equal(JSON.stringify(Object.keys(answer(1).defender)), JSON.stringify(Object.keys(answer(null).defender)))
})

test('nothing in a shared damage roll shows it was changed', () => {
  const setup = setupFor({ evasion: 10 })
  const before = replayDamage(setup, pickD20(pickD20(finish(setup).rolled, 'main', 3), 'offhand', 3))
  const after = replayDamage(setup, pickD20(before.rolled, 'main', 9))
  const sent = ({ progress }) => cleanDamageRoll({ id: 'd', character: 'Goblin', target: 'Bo', mov: 0, rear: false, hands: progress.results })
  assert.ok(sent(after))
  assert.deepEqual(shape(sent(after)), shape(sent(before)))
  assert.deepEqual(shape(after.progress.results), shape(before.progress.results), 'even before it is checked')
})

test('checks messages asking for an NPC roll', () => {
  const attacker = roll(sneaky, 3)
  assert.equal(cleanNpcAsk({ id: 'a', npcId: 'n', attacker, extra: 1 }).npcId, 'n')
  assert.deepEqual(Object.keys(cleanNpcAsk({ id: 'a', npcId: 'n', attacker, extra: 1 })), ['id', 'npcId', 'attacker'])
  for (const bad of [null, {}, { id: 'a', npcId: 'n' }, { id: 'a', npcId: 5, attacker }, { id: 'a', npcId: 'n', attacker: { ...attacker, actions: 9 } }]) {
    assert.equal(cleanNpcAsk(bad), null)
  }
  for (const bad of [null, {}, { id: 'a' }, { id: 'a', defender: { ...attacker, hands: [] } }]) assert.equal(cleanNpcAnswer(bad), null)
})

test('limits are saved per NPC in this browser', () => {
  const saved = new Map()
  globalThis.localStorage = { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) }
  try {
    assert.deepEqual(loadNpcLimits('c'), {})
    saveNpcLimit('c', 'goblin', 2)
    assert.deepEqual(saveNpcLimit('c', 'orc', 0), { goblin: 2, orc: 0 })
    assert.deepEqual(saveNpcLimit('c', 'goblin', null), { orc: 0 })
    assert.deepEqual(loadNpcLimits('other'), {})
    saved.set('rl_npc_limits_c', '{"orc":"lots"}')
    assert.deepEqual(loadNpcLimits('c'), {})
    globalThis.localStorage.setItem = () => { throw new Error('full') }
    assert.equal(saveNpcLimit('c', 'orc', 1), null)
  } finally { delete globalThis.localStorage }
})
