// The GM's quiet adjustments to NPC rolls, and the settings for them.
// An adjusted roll is one the dice could really have given, in the same format as any
// other. Nothing here is ever sent: only the finished roll is.
import { FEND_OFF, bestTotal, cleanSide, dieSides, marginOfVictory, rollCombat, rollDie, rollHand } from './combatRoll.js'
import { LOCATIONS, chooseLocation, rollDamage } from './damageRoll.js'
import { withHitRoll } from './rangedRoll.js'
import { npcSlots } from './targets.js'

// ── COMBAT ROLL ───────────────────────────────────────────────────────────────

// Every total this hand's dice could give, from what it rolled down to its lowest
export function lowerTotals(hand) {
  const lowest = hand.expertise + Math.min(2, hand.dice.length)
  return Array.from({ length: hand.total - lowest + 1 }, (_, i) => hand.total - i)
}

// How many ways `count` dice can have a and b (a >= b) as their two highest
function waysToRoll(a, b, count) {
  return a === b
    ? b ** count - (b - 1) ** count - count * (b - 1) ** (count - 1)
    : count * (b ** (count - 1) - (b - 1) ** (count - 1))
}

// Dice whose two highest add up to `sum`, picking likelier pairs more often
function diceFor(sum, count, sides, roll) {
  if (count < 2) return count === 0 ? [] : [sum]
  const pairs = []
  for (let a = Math.ceil(sum / 2); a <= Math.min(sides, sum - 1); a++) {
    pairs.push({ a, b: sum - a, ways: waysToRoll(a, sum - a, count) })
  }
  const allWays = pairs.reduce((total, pair) => total + pair.ways, 0)
  let point = (roll(1_000_000) / 1_000_000) * allWays
  const { a, b } = pairs.find(pair => (point -= pair.ways) <= 0) ?? pairs.at(-1)

  const dice = [a, b, ...Array.from({ length: count - 2 }, () => roll(b))]
  for (let i = dice.length - 1; i > 0; i--) { // shuffle
    const j = roll(i + 1) - 1
    ;[dice[i], dice[j]] = [dice[j], dice[i]]
  }
  return dice
}

// The same hand with new dice that give `total`. A crit goes away if the total is too low for it.
export function lowerRoll(hand, total, roll = rollDie) {
  if (!lowerTotals(hand).includes(total)) throw new RangeError(`This hand can't be lowered to ${total}`)
  if (total === hand.total) return hand
  const dice = diceFor(total - hand.expertise, hand.dice.length, dieSides(hand.combatDie), roll)
  const slot = {
    name: hand.label, combatDie: hand.combatDie, expertise: hand.expertise,
    critNumber: hand.critOn === null ? 0 : hand.critOn - hand.expertise,
  }
  return { hand: hand.hand, ...rollHand({ slot, actions: dice.length, roll: () => dice.shift() }), ...('bonus' in hand ? { bonus: 0 } : {}) }
}

// Lowers an NPC's roll so it beats the opponent by `limit` at most. null = no limit.
// The win varies from 1 up to the limit, so players don't see the same MoV every time.
// If its worst dice would still win by more, it gets its worst dice.
export function limitMargin(npcRoll, opponentRoll, limit, roll = rollDie) {
  if (limit === null) return npcRoll
  const hands = npcRoll.hands.map(hand => {
    if (marginOfVictory({ hands: [hand] }, opponentRoll) <= limit) return hand
    const margin = limit > 1 ? roll(limit) : limit
    // Fend Off halves the margin, so the totals are twice as far apart
    const total = bestTotal(opponentRoll) + (opponentRoll.tactic === FEND_OFF ? margin * 2 : margin)
    return lowerRoll(hand, Math.max(lowerTotals(hand).at(-1), total), roll)
  })
  return { ...npcRoll, hands }
}

// The same for a shot, whose margin is its Hit Surplus. A limit of 0 can still hit.
export function limitShot(shot, limit, roll = rollDie) {
  if (limit === null || shot.surplus <= limit) return shot
  const total = shot.total - shot.surplus + (limit > 1 ? roll(limit) : limit)
  return withHitRoll(shot, lowerRoll(shot, Math.max(lowerTotals(shot).at(-1), total), roll))
}

// An NPC's roll when a character attacks it
export function rollNpcDefense({ npc, attacker, limit = null, roll = rollDie }) {
  return limitMargin(rollCombat({ ...npcSlots(npc), actions: npc.attack.actions, roll }), attacker, limit, roll)
}

// ── TARGETING ROLL ────────────────────────────────────────────────────────────

// Works out a damage roll from what each hand has rolled so far. Hands that haven't
// rolled yet do so now, so an empty `rolled` makes a new roll.
// setup: what rollDamage() takes
// rolled: { main, offhand }, each { d20, dice, picked, first }
//   picked  the body part chosen for a hit "Anywhere", or null
//   first   the d20 it really rolled
export function replayDamage(setup, rolled = {}, roll = rollDie) {
  const saved = ['offhand', 'main'].filter(hand => rolled[hand]).flatMap(hand => [rolled[hand].d20, ...rolled[hand].dice])
  const next = (sides) => (saved.length > 0 ? saved.shift() : roll(sides))

  let progress = rollDamage({ ...setup, roll: next })
  while (progress.waiting && rolled[progress.waiting.hand]?.picked) {
    progress = chooseLocation(progress, rolled[progress.waiting.hand].picked, next)
  }
  const all = { ...rolled }
  for (const { hand, d20, damage } of [...progress.results, progress.waiting].filter(Boolean)) {
    all[hand] ??= { d20, dice: damage.dice, picked: null, first: d20 }
  }
  return { progress, rolled: all }
}

// The same attack on several targets: one setup each.
// isOneRoll: everyone faces the same d20 and damage dice. Otherwise each gets a new roll.
// Returns [{ setup, rolled, progress }]
export function rollEach(setups, isOneRoll, roll = rollDie) {
  let shared = {}
  if (isOneRoll) {
    // Roll every hand now, even if the first target has a body part to pick before the next hand
    let first = replayDamage({ ...setups[0], onlyHand: null }, {}, roll)
    while (first.progress.waiting) {
      first = replayDamage({ ...setups[0], onlyHand: null }, pickPart(first.rolled, first.progress.waiting.hand, 'torso'), roll)
    }
    shared = Object.fromEntries(Object.entries(first.rolled).map(([hand, rolled]) => [hand, { ...rolled, picked: null }]))
  }
  return setups.map(setup => {
    const { onlyHand } = setup
    const rolled = onlyHand && shared[onlyHand] ? { [onlyHand]: shared[onlyHand] } : shared
    return { setup, ...replayDamage(setup, rolled, roll) }
  })
}

// The same list after a body part is picked for the first hit that needs one
export function pickNext(parts, location) {
  const next = parts.find(({ progress }) => progress.waiting)
  return parts.map(part => (part !== next ? part
    : { ...part, ...replayDamage(part.setup, pickPart(part.rolled, part.progress.waiting.hand, location)) }))
}

export const pickPart = (rolled, hand, picked) => ({ ...rolled, [hand]: { ...rolled[hand], picked } })
export const pickD20 = (rolled, hand, d20) => ({ ...rolled, [hand]: { ...rolled[hand], d20, picked: null } })

// What each d20 would do for one hand: [{ d20, text: "Torso, 6 HP" }]
export function targetingChoices(setup, rolled, hand) {
  return Array.from({ length: 20 }, (_, i) => {
    const d20 = i + 1
    const { progress } = replayDamage(setup, pickD20(rolled, hand, d20))
    const result = [...progress.results, progress.waiting].find(r => r?.hand === hand)
    const crits = result.crits.location
    if (result === progress.waiting) return { d20, text: `Anywhere${crits > 0 ? `, ${crits} crit${crits === 1 ? '' : 's'}` : ''}` }
    if (result.outcome === 'evaded') return { d20, text: 'Evaded' }
    return { d20, text: `${result.place === 'shield' ? 'Shield' : LOCATIONS[result.location]}, ${result.hpLost} HP` }
  })
}

// ── ASKING THE GM'S APP FOR AN NPC'S ROLL ─────────────────────────────────────
// These arrive over a public channel, so each is rebuilt from known fields.

const cleanId = (value) => (typeof value === 'string' ? value.trim().slice(0, 64) : '')

// The player's side: { id, npcId, attacker (their roll) }, or null
export function cleanNpcAsk(ask) {
  const id = cleanId(ask?.id)
  const npcId = cleanId(ask?.npcId)
  const attacker = cleanSide(ask?.attacker)
  return id && npcId && attacker?.hands.length > 0 ? { id, npcId, attacker } : null
}

// The GM's side: { id, defender (the NPC's roll) }, or null
export function cleanNpcAnswer(answer) {
  const id = cleanId(answer?.id)
  const defender = cleanSide(answer?.defender)
  return id && defender?.hands.length > 0 ? { id, defender } : null
}

// ── SETTINGS (this browser only) ──────────────────────────────────────────────

export const LIMIT_CHOICES = [0, 1, 2, 3, 4, 5, 6, 8, 10, 15, 20]
const limitsKey = (campaignId) => `rl_npc_limits_${campaignId}`
const CHECK_KEY = 'rl_check_npc_rolls'

// { NPC id: the most it can win by }
export function loadNpcLimits(campaignId) {
  try {
    const saved = JSON.parse(localStorage.getItem(limitsKey(campaignId))) ?? {}
    return Object.fromEntries(Object.entries(saved).filter(([, limit]) => LIMIT_CHOICES.includes(limit)))
  } catch { return {} }
}

// limit null = no limit. Returns the new limits, or null if they couldn't be saved.
export function saveNpcLimit(campaignId, npcId, limit) {
  const limits = loadNpcLimits(campaignId) // another tab may have changed them
  if (limit === null) delete limits[npcId]
  else limits[npcId] = limit
  try {
    localStorage.setItem(limitsKey(campaignId), JSON.stringify(limits))
    return limits
  } catch (error) {
    console.error('The limit could not be saved on this device:', error)
    return null
  }
}

export function loadCheckFirst() {
  try { return localStorage.getItem(CHECK_KEY) === 'yes' } catch { return false }
}

export function storeCheckFirst(isOn) {
  try { localStorage.setItem(CHECK_KEY, isOn ? 'yes' : 'no') }
  catch { /* storage unavailable: it still works until reload */ }
}
