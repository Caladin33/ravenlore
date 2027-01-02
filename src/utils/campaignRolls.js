// Live combat rolls, damage rolls, targets, requests to defend and hits to apply, sent with Supabase Broadcast.
// Rolls live in memory and are gone after a reload. Targets are saved only in the
// GM's browser, which sends them to players when they change or a player asks.
import { useCallback, useEffect, useSyncExternalStore } from 'react'
import armorTables from '../data/armor.json'
import spells from '../data/spells.json'
import { supabase } from '../supabase'
import { cleanCheckRoll } from './checkRoll'
import { cleanDefendAnswer, cleanDefendAsk, cleanHit } from './characterTarget'
import { cleanCombatRoll } from './combatRoll'
import { cleanDamageRoll } from './damageRoll'
import { cleanEquipReport, describeChanges } from './equipment'
import { cleanNpcAnswer, cleanNpcAsk, loadNpcLimits, rollNpcDefense } from './gmAdjust'
import { cleanPenaltyAnswer, cleanPenaltyAsk, cleanShot } from './rangedRoll'
import { cleanCheckAnswer, cleanCheckAsk, cleanMove } from './specialAttacks'
import { cleanManaRoll, cleanSpellRoll } from './spellRoll'
import { cleanTargetList, loadTargetList, newId, saveTargetList, targetsKey } from './targets'

const ROLL_EVENT = 'combat-roll'
const DAMAGE_EVENT = 'damage-roll'
const TARGETS_EVENT = 'targets'
const ASK_TARGETS_EVENT = 'ask-targets'
// An NPC's attack on a character: the GM asks, the player's app says it was seen, and the
// player answers. The GM's app cancels if it stops waiting.
const ASK_DEFEND_EVENT = 'defend-ask'
const DEFEND_SEEN_EVENT = 'defend-seen'
const DEFEND_ANSWER_EVENT = 'defend-answer'
const DEFEND_CANCEL_EVENT = 'defend-cancel'
// An NPC's damage to a character: the GM offers it, the player's app says it was seen, and
// says when the player applied or dismissed it. If nobody is there, the GM's app takes it back.
const HIT_EVENT = 'hit'
const HIT_SEEN_EVENT = 'hit-seen'
const HIT_DONE_EVENT = 'hit-done'
const HIT_CANCEL_EVENT = 'hit-cancel'
// A player attacks an NPC: their app asks the GM's app for the NPC's roll
const ASK_NPC_EVENT = 'npc-ask'
const NPC_ROLL_EVENT = 'npc-roll'
// A player shoots: the GM is asked for the penalty. The player can type it instead, which cancels.
const SHOT_EVENT = 'shot'
const ASK_PENALTY_EVENT = 'penalty-ask'
const PENALTY_EVENT = 'penalty-answer'
const PENALTY_CANCEL_EVENT = 'penalty-cancel'
// A player makes an attack that gives targets a check: the GM says which targets pass their check, in the same way
const ASK_CHECK_EVENT = 'check-ask'
const CHECK_EVENT = 'check-answer'
const CHECK_CANCEL_EVENT = 'check-cancel'
const MOVE_EVENT = 'movement-attack'
// An attribute or skill check
const CHECK_ROLL_EVENT = 'check-roll'
// A spellcaster generates mana
const MANA_EVENT = 'mana-roll'
// A spell is woven, cast, hung or triggered
const SPELL_EVENT = 'spell'
// A character changes weapons, stance, form, shield, armor or Ferocity
const EQUIP_EVENT = 'equip'
const MAX_ROLLS = 50
// Changes this close together are reported as one line
const REPORT_DELAY_MS = 2000
// No reply in this time means the player doesn't have the character open
const SEEN_TIMEOUT_MS = 3000
// The GM can apply a hit this long after a check before the player is looked for again
const CHECK_LASTS_MS = 5000
// Keep the channel briefly after its last user leaves, so moving between
// pages doesn't drop and rejoin it.
const RELEASE_DELAY_MS = 5000
// Many players can ask at once after a dropout; one reply covers them all
const REPLY_DELAY_MS = 500
const ONE_DAY_MS = 24 * 60 * 60 * 1000

const NO_TARGETS = { updatedAt: 0, targets: [] }
const EMPTY = { rolls: [], status: 'none', targetList: NO_TARGETS, targetsSaved: true, targetsSent: true, asks: [], isAskSeen: false, hits: [], sentHits: [], questions: [], canAnswer: false }

// Anyone on the channel can send anything, so every roll is checked and rebuilt.
// Each kind has its own event and check, and all share one feed.
const CHECKS = { [ROLL_EVENT]: cleanCombatRoll, [DAMAGE_EVENT]: cleanDamageRoll, [SHOT_EVENT]: cleanShot, [EQUIP_EVENT]: cleanEquipReport, [MOVE_EVENT]: cleanMove, [CHECK_ROLL_EVENT]: cleanCheckRoll, [MANA_EVENT]: cleanManaRoll, [SPELL_EVENT]: (roll) => cleanSpellRoll(roll, spells) }

// What a player can ask the GM
const QUESTIONS = {
  penalty: { askEvent: ASK_PENALTY_EVENT, answerEvent: PENALTY_EVENT, cancelEvent: PENALTY_CANCEL_EVENT, cleanAsk: cleanPenaltyAsk, cleanAnswer: cleanPenaltyAnswer },
  check: { askEvent: ASK_CHECK_EVENT, answerEvent: CHECK_EVENT, cancelEvent: CHECK_CANCEL_EVENT, cleanAsk: cleanCheckAsk, cleanAnswer: cleanCheckAnswer },
}

// ── ONE SHARED CHANNEL PER CAMPAIGN ───────────────────────────────────────────
// supabase.channel() returns the existing channel for a repeated topic, even one
// that is closing. So everything on the page shares one, and a new one is opened
// only after the old one has finished closing.

const stores = new Map()

function getStore(campaignId) {
  if (!stores.has(campaignId)) {
    const saved = loadTargetList(campaignId)
    stores.set(campaignId, {
      campaignId, users: 0, channel: null, closing: false, releaseTimer: null, replyTimer: null,
      // The browser that edits the targets owns them: it answers players, and
      // ignores lists sent by anyone else
      ownsTargets: saved !== null,
      pendingAsk: null, // the GM's open request: { id, timer, finish }
      pendingQuestion: null, // the player's open request: { id, finish }
      npcAsks: new Map(), // the player's open requests for an NPC's roll: id -> finish(defender)
      hitChecks: new Map(), // the GM's open checks: hit id -> finish(isOnline)
      handledHits: new Map(), // the player's finished hits: hit id -> outcome
      listeners: new Set(),
      snapshot: { ...EMPTY, status: 'connecting', targetList: saved ?? NO_TARGETS },
    })
  }
  return stores.get(campaignId)
}

function update(store, change) {
  store.snapshot = { ...store.snapshot, ...change }
  store.listeners.forEach(listener => listener())
}

function receiveRoll(store, event, payload) {
  const roll = CHECKS[event](payload)
  if (roll) addRoll(store, { ...roll, receivedAt: Date.now(), delivery: 'received' })
}

function addRoll(store, roll) {
  const { rolls } = store.snapshot
  if (rolls.some(r => r.id === roll.id)) return
  update(store, { rolls: [roll, ...rolls].slice(0, MAX_ROLLS) })
}

// ── TARGETS ───────────────────────────────────────────────────────────────────

async function sendTargets(store) {
  const { channel, snapshot: { status, targetList } } = store
  let outcome
  if (channel && status === 'live') {
    try { outcome = await channel.send({ type: 'broadcast', event: TARGETS_EVENT, payload: targetList }) }
    catch (error) { console.error('Error sharing targets:', error) }
  }
  // Skip if the list changed again while this was sending
  if (store.snapshot.targetList === targetList) update(store, { targetsSent: outcome === 'ok' })
}

function replyWithTargets(store) {
  if (!store.ownsTargets || store.replyTimer) return
  store.replyTimer = setTimeout(() => {
    store.replyTimer = null
    sendTargets(store)
  }, REPLY_DELAY_MS)
}

function receiveTargets(store, payload) {
  if (store.ownsTargets) return
  const list = cleanTargetList(payload)
  // The newest list wins. A date far in the future would block every later one.
  if (!list || list.updatedAt <= store.snapshot.targetList.updatedAt || list.updatedAt > Date.now() + ONE_DAY_MS) return
  update(store, { targetList: list })
}

function setTargets(campaignId, targets) {
  const store = getStore(campaignId)
  const updatedAt = Math.max(Date.now(), store.snapshot.targetList.updatedAt + 1)
  const list = cleanTargetList({ updatedAt, targets })
  store.ownsTargets = true
  update(store, { targetList: list, targetsSaved: saveTargetList(campaignId, list) })
  sendTargets(store)
}

// Keeps two tabs open in the GM's browser in step
window.addEventListener('storage', ({ key }) => {
  for (const store of stores.values()) {
    if (key !== targetsKey(store.campaignId)) continue
    const saved = loadTargetList(store.campaignId)
    if (!saved || saved.updatedAt <= store.snapshot.targetList.updatedAt) continue
    store.ownsTargets = true
    update(store, { targetList: saved })
  }
})

// ── ASKING A PLAYER TO DEFEND ─────────────────────────────────────────────────

// Returns true if the server confirmed it
async function send(store, event, payload) {
  const { channel, snapshot: { status } } = store
  if (!channel || status !== 'live') return false
  try { return await channel.send({ type: 'broadcast', event, payload }) === 'ok' }
  catch (error) {
    console.error('Error sending message:', error)
    return false
  }
}

// GM: resolves to the player's checked answer, or { offline: true } or { cancelled: true }
function askToDefend(store, request) {
  cancelAsk(store)
  const ask = cleanDefendAsk({ ...request, id: newId() })
  return new Promise(resolve => {
    const finish = (outcome) => {
      if (store.pendingAsk?.id !== ask.id) return
      clearTimeout(store.pendingAsk.timer)
      store.pendingAsk = null
      update(store, { isAskSeen: false })
      // Take the prompt down, so a late answer isn't left waiting
      if (outcome.offline || outcome.cancelled) send(store, DEFEND_CANCEL_EVENT, { id: ask.id })
      resolve(outcome)
    }
    store.pendingAsk = { id: ask.id, finish, timer: setTimeout(() => finish({ offline: true }), SEEN_TIMEOUT_MS) }
    send(store, ASK_DEFEND_EVENT, ask).then(isSent => { if (!isSent) finish({ offline: true }) })
  })
}

function cancelAsk(store) {
  store.pendingAsk?.finish({ cancelled: true })
}

function receiveSeen(store, payload) {
  if (!store.pendingAsk || payload?.id !== store.pendingAsk.id) return
  clearTimeout(store.pendingAsk.timer)
  update(store, { isAskSeen: true })
}

function receiveAnswer(store, payload) {
  const answer = cleanDefendAnswer(payload)
  if (answer && answer.id === store.pendingAsk?.id) store.pendingAsk.finish(answer)
}

// Player: only the newest request for each character is kept
function receiveAsk(store, payload) {
  const ask = cleanDefendAsk(payload)
  if (!ask) return
  const others = store.snapshot.asks.filter(a => a.characterId !== ask.characterId)
  update(store, { asks: [{ ...ask, receivedAt: Date.now() }, ...others].slice(0, MAX_ROLLS) })
}

function closeAsk(store, id) {
  if (store.snapshot.asks.some(a => a.id === id)) update(store, { asks: store.snapshot.asks.filter(a => a.id !== id) })
}

// ── ASKING THE GM'S APP FOR AN NPC'S ROLL ─────────────────────────────────────

// Player: resolves to the NPC's roll, or null if the GM's app didn't answer
function askNpcRoll(store, npcId, attacker) {
  const ask = cleanNpcAsk({ id: newId(), npcId, attacker })
  if (!ask) return Promise.resolve(null)
  if (store.ownsTargets) return Promise.resolve(rollForNpc(store, ask)) // this is the GM's browser
  return new Promise(resolve => {
    const finish = (defender) => {
      if (!store.npcAsks.delete(ask.id)) return
      clearTimeout(timer)
      resolve(defender)
    }
    const timer = setTimeout(() => finish(null), SEEN_TIMEOUT_MS)
    store.npcAsks.set(ask.id, finish)
    send(store, ASK_NPC_EVENT, ask).then(isSent => { if (!isSent) finish(null) })
  })
}

function rollForNpc(store, { npcId, attacker }) {
  const npc = store.snapshot.targetList.targets.find(t => t.id === npcId)
  if (!npc?.attack) return null
  return rollNpcDefense({ npc, attacker, limit: loadNpcLimits(store.campaignId)[npcId] ?? null })
}

// GM: always answers the same way, whether or not the NPC has a limit
function receiveNpcAsk(store, payload) {
  const ask = store.ownsTargets && cleanNpcAsk(payload)
  const answer = ask && cleanNpcAnswer({ id: ask.id, defender: rollForNpc(store, ask) })
  if (answer) send(store, NPC_ROLL_EVENT, answer)
}

function receiveNpcRoll(store, payload) {
  const answer = cleanNpcAnswer(payload)
  if (answer) store.npcAsks.get(answer.id)?.(answer.defender)
}

// ── ASKING THE GM A QUESTION ──────────────────────────────────────────────────
// kind: a key of QUESTIONS. Players ask one at a time.

// Player: resolves to the first answer from either of them, or null if cancelled
function askGm(store, kind, request) {
  cancelQuestion(store)
  const { askEvent, cancelEvent, cleanAsk } = QUESTIONS[kind]
  const ask = cleanAsk({ ...request, id: newId() })
  return new Promise(resolve => {
    const letPlayerAnswer = () => {
      if (store.pendingQuestion?.finish === finish) update(store, { canAnswer: true })
    }
    const finish = (answer, isFromGm = false) => {
      if (store.pendingQuestion?.finish !== finish) return
      clearTimeout(timer)
      store.pendingQuestion = null
      update(store, { canAnswer: false })
      if (!isFromGm && ask) send(store, cancelEvent, { id: ask.id }) // close the GM's pop-up
      resolve(answer)
    }
    const timer = setTimeout(letPlayerAnswer, SEEN_TIMEOUT_MS)
    store.pendingQuestion = { id: ask?.id, finish }
    if (!ask || store.ownsTargets) letPlayerAnswer() // the GM doesn't wait for themselves
    if (ask) send(store, askEvent, ask).then(isSent => { if (!isSent) letPlayerAnswer() })
  })
}

function cancelQuestion(store) {
  store.pendingQuestion?.finish(null)
}

// GM
function receiveQuestion(store, kind, payload) {
  const ask = QUESTIONS[kind].cleanAsk(payload)
  const { questions } = store.snapshot
  if (ask && !questions.some(q => q.id === ask.id)) update(store, { questions: [...questions, { ...ask, kind }].slice(-MAX_ROLLS) })
}

function closeQuestion(store, id) {
  const { questions } = store.snapshot
  if (questions.some(q => q.id === id)) update(store, { questions: questions.filter(q => q.id !== id) })
}

// Resolves to true if it was sent
async function answerQuestion(store, { id, kind }, answer) {
  const isSent = await send(store, QUESTIONS[kind].answerEvent, { ...answer, id })
  if (isSent) closeQuestion(store, id)
  return isSent
}

function receiveGmAnswer(store, kind, payload) {
  const answer = QUESTIONS[kind].cleanAnswer(payload)
  if (!answer) return
  closeQuestion(store, answer.id) // the GM answered in another tab
  if (store.pendingQuestion?.id === answer.id) store.pendingQuestion.finish(answer, true)
}

// ── APPLYING NPC DAMAGE ───────────────────────────────────────────────────────
// Whoever has the character open must save the damage. The app saves whole characters,
// so if the GM saved it, the player's next change would undo it.

// GM's list. status: 'checking' | 'player' (on their screen) | 'gm' (nobody is there)
//   | 'unknown' (couldn't check) | 'saving' | 'failed' | 'applied' | 'dismissed'
function setSentHit(store, id, change) {
  update(store, { sentHits: store.snapshot.sentHits.map(hit => (hit.id === id ? { ...hit, ...change } : hit)) })
}

function sendHit(store, { npcId, ...result }) {
  const hit = cleanHit({ ...result, id: newId() })
  if (!hit) { console.error('Hit could not be sent: unexpected format'); return }
  update(store, { sentHits: [{ ...hit, npcId, status: 'checking', checkedAt: 0 }, ...store.snapshot.sentHits].slice(0, MAX_ROLLS) })
  offerHit(store, hit.id)
}

// Resolves to 'player', 'gm' or 'unknown'
function offerHit(store, id) {
  const hit = cleanHit(store.snapshot.sentHits.find(h => h.id === id)) // without the GM's own fields
  setSentHit(store, id, { status: 'checking' })
  return new Promise(resolve => {
    const finish = (status) => {
      if (store.hitChecks.get(id) !== finish) return
      clearTimeout(timer)
      store.hitChecks.delete(id)
      if (status !== 'player') send(store, HIT_CANCEL_EVENT, { id })
      setSentHit(store, id, { status, checkedAt: Date.now() })
      resolve(status)
    }
    const timer = setTimeout(() => finish('gm'), SEEN_TIMEOUT_MS)
    store.hitChecks.set(id, finish)
    send(store, HIT_EVENT, hit).then(isSent => { if (!isSent) finish('unknown') })
  })
}

// save: writes the damage to the character and resolves to true if it worked
async function applySentHit(store, id, save) {
  const { checkedAt } = store.snapshot.sentHits.find(h => h.id === id)
  // The player may have opened the character since the last check
  if (Date.now() - checkedAt > CHECK_LASTS_MS && await offerHit(store, id) !== 'gm') return
  setSentHit(store, id, { status: 'saving' })
  let isSaved = false
  try { isSaved = await save() }
  catch (error) { console.error('Error applying damage:', error) }
  setSentHit(store, id, { status: isSaved ? 'applied' : 'failed' })
}

function receiveHitDone(store, payload) {
  const { id, outcome } = payload ?? {}
  if (outcome !== 'applied' && outcome !== 'dismissed') return
  closeHit(store, id) // the same character can be open on two devices
  store.hitChecks.get(id)?.('player')
  if (store.snapshot.sentHits.some(hit => hit.id === id && hit.status === 'player')) setSentHit(store, id, { status: outcome })
}

// Player: the GM may offer the same hit again to see if anyone is still there
function receiveHit(store, payload) {
  const hit = cleanHit(payload)
  if (!hit) return
  const outcome = store.handledHits.get(hit.id)
  if (outcome) {
    send(store, HIT_DONE_EVENT, { id: hit.id, outcome })
    return
  }
  const { hits } = store.snapshot
  const known = hits.find(h => h.id === hit.id)
  update(store, {
    hits: known
      ? hits.map(h => (h === known ? { ...h, offers: h.offers + 1 } : h))
      : [...hits, { ...hit, offers: 1 }].slice(-MAX_ROLLS),
  })
}

function finishHit(store, id, outcome) {
  store.handledHits.set(id, outcome)
  send(store, HIT_DONE_EVENT, { id, outcome })
}

function closeHit(store, id) {
  if (store.snapshot.hits.some(h => h.id === id)) update(store, { hits: store.snapshot.hits.filter(h => h.id !== id) })
}

// ── CHANNEL ───────────────────────────────────────────────────────────────────

function openChannel(store) {
  if (store.channel || store.closing) return
  update(store, { status: 'connecting' })
  // ack: the server confirms each roll, so a failed send can be shown
  const channel = supabase.channel(`combat-rolls:${store.campaignId}`, {
    config: { broadcast: { self: false, ack: true } },
  })
  store.channel = channel
  channel
    .on('broadcast', { event: ROLL_EVENT }, ({ payload }) => receiveRoll(store, ROLL_EVENT, payload))
    .on('broadcast', { event: DAMAGE_EVENT }, ({ payload }) => receiveRoll(store, DAMAGE_EVENT, payload))
    .on('broadcast', { event: TARGETS_EVENT }, ({ payload }) => receiveTargets(store, payload))
    .on('broadcast', { event: ASK_TARGETS_EVENT }, () => replyWithTargets(store))
    .on('broadcast', { event: ASK_DEFEND_EVENT }, ({ payload }) => receiveAsk(store, payload))
    .on('broadcast', { event: DEFEND_SEEN_EVENT }, ({ payload }) => receiveSeen(store, payload))
    .on('broadcast', { event: DEFEND_ANSWER_EVENT }, ({ payload }) => receiveAnswer(store, payload))
    .on('broadcast', { event: DEFEND_CANCEL_EVENT }, ({ payload }) => closeAsk(store, payload?.id))
    .on('broadcast', { event: HIT_EVENT }, ({ payload }) => receiveHit(store, payload))
    .on('broadcast', { event: HIT_SEEN_EVENT }, ({ payload }) => store.hitChecks.get(payload?.id)?.('player'))
    .on('broadcast', { event: HIT_DONE_EVENT }, ({ payload }) => receiveHitDone(store, payload))
    .on('broadcast', { event: HIT_CANCEL_EVENT }, ({ payload }) => closeHit(store, payload?.id))
    .on('broadcast', { event: ASK_NPC_EVENT }, ({ payload }) => receiveNpcAsk(store, payload))
    .on('broadcast', { event: NPC_ROLL_EVENT }, ({ payload }) => receiveNpcRoll(store, payload))
    .on('broadcast', { event: SHOT_EVENT }, ({ payload }) => receiveRoll(store, SHOT_EVENT, payload))
    .on('broadcast', { event: EQUIP_EVENT }, ({ payload }) => receiveRoll(store, EQUIP_EVENT, payload))
    .on('broadcast', { event: MOVE_EVENT }, ({ payload }) => receiveRoll(store, MOVE_EVENT, payload))
    .on('broadcast', { event: CHECK_ROLL_EVENT }, ({ payload }) => receiveRoll(store, CHECK_ROLL_EVENT, payload))
    .on('broadcast', { event: MANA_EVENT }, ({ payload }) => receiveRoll(store, MANA_EVENT, payload))
    .on('broadcast', { event: SPELL_EVENT }, ({ payload }) => receiveRoll(store, SPELL_EVENT, payload))
  for (const [kind, { askEvent, answerEvent, cancelEvent }] of Object.entries(QUESTIONS)) {
    channel
      .on('broadcast', { event: askEvent }, ({ payload }) => receiveQuestion(store, kind, payload))
      .on('broadcast', { event: answerEvent }, ({ payload }) => receiveGmAnswer(store, kind, payload))
      .on('broadcast', { event: cancelEvent }, ({ payload }) => closeQuestion(store, payload?.id))
  }
  channel
    .subscribe((status) => {
      if (store.channel !== channel) return
      const isLive = status === 'SUBSCRIBED'
      update(store, { status: isLive ? 'live' : 'offline' })
      if (!isLive) return
      if (store.ownsTargets) sendTargets(store)
      else channel.send({ type: 'broadcast', event: ASK_TARGETS_EVENT, payload: {} })
    })
}

async function closeChannel(store) {
  const { channel } = store
  if (!channel) return
  store.channel = null
  store.closing = true
  try { await supabase.removeChannel(channel) }
  catch (error) { console.error('Error closing campaign rolls:', error) }
  store.closing = false
  if (store.users > 0) openChannel(store)
}

function connect(campaignId) {
  const store = getStore(campaignId)
  store.users += 1
  clearTimeout(store.releaseTimer)
  openChannel(store)
  return () => {
    store.users -= 1
    if (store.users > 0) return
    clearTimeout(store.releaseTimer)
    store.releaseTimer = setTimeout(() => closeChannel(store), RELEASE_DELAY_MS)
  }
}

async function shareRoll(campaignId, event, character, result) {
  const store = getStore(campaignId)
  const roll = CHECKS[event]({ ...result, id: newId(), character })
  if (!roll) { console.error('Roll could not be shared: unexpected format'); return }

  const { channel } = store
  const isLive = Boolean(channel) && store.snapshot.status === 'live'
  addRoll(store, { ...roll, receivedAt: Date.now(), delivery: isLive ? 'sending' : 'failed' })
  if (!isLive) return

  let outcome
  try { outcome = await channel.send({ type: 'broadcast', event, payload: roll }) }
  catch (error) { console.error('Error sharing roll:', error) }
  const delivery = outcome === 'ok' ? 'shared' : 'failed'
  update(store, { rolls: store.snapshot.rolls.map(r => (r.id === roll.id ? { ...r, delivery } : r)) })
}

// ── REPORTING EQUIPMENT CHANGES ───────────────────────────────────────────────

const waitingReports = new Map() // character id -> { before, after, timer }

function sendReport(key) {
  const { before, after, timer } = waitingReports.get(key)
  clearTimeout(timer)
  waitingReports.delete(key)
  const text = describeChanges(before, after, armorTables) // empty if it was all changed back
  const { name, campaignId } = after.character
  if (text && campaignId) shareRoll(campaignId, EQUIP_EVENT, name, { text })
}

// Tells the group about a change to what a character holds, wears or has become.
// before and after: { character, ferocity }. isReady: don't wait for more changes.
export function reportChanges(before, after, isReady = false) {
  const key = after.character._rowId || after.character.name
  const waiting = waitingReports.get(key)
  if (!waiting && !describeChanges(before, after, armorTables)) return
  clearTimeout(waiting?.timer)
  waitingReports.set(key, {
    before: waiting?.before ?? before, after, timer: setTimeout(() => sendReport(key), REPORT_DELAY_MS),
  })
  if (isReady) sendReport(key)
}

// ── HOOKS ─────────────────────────────────────────────────────────────────────

// Keeps rolls arriving without re-rendering the component that calls it
export function useCampaignConnection(campaignId) {
  useEffect(() => (campaignId ? connect(campaignId) : undefined), [campaignId])
}

function useCampaignSnapshot(campaignId) {
  useCampaignConnection(campaignId)

  const subscribe = useCallback((listener) => {
    if (!campaignId) return () => {}
    const { listeners } = getStore(campaignId)
    listeners.add(listener)
    return () => listeners.delete(listener)
  }, [campaignId])
  const getSnapshot = () => (campaignId ? getStore(campaignId).snapshot : EMPTY)
  return useSyncExternalStore(subscribe, getSnapshot)
}

// status: 'none' (no campaign) | 'connecting' | 'live' | 'offline'
export function useCampaignRolls(campaignId) {
  const { rolls, status } = useCampaignSnapshot(campaignId)

  const share = useCallback((character, result) => {
    if (campaignId) shareRoll(campaignId, ROLL_EVENT, character, result)
  }, [campaignId])
  const shareDamage = useCallback((character, result) => {
    if (campaignId) shareRoll(campaignId, DAMAGE_EVENT, character, result)
  }, [campaignId])

  const shareShot = useCallback((character, result) => {
    if (campaignId) shareRoll(campaignId, SHOT_EVENT, character, result)
  }, [campaignId])

  const shareMove = useCallback((character, result) => {
    if (campaignId) shareRoll(campaignId, MOVE_EVENT, character, result)
  }, [campaignId])

  const shareCheck = useCallback((character, check) => {
    if (campaignId) shareRoll(campaignId, CHECK_ROLL_EVENT, character, { check })
  }, [campaignId])

  const shareMana = useCallback((character, mana) => {
    if (campaignId) shareRoll(campaignId, MANA_EVENT, character, { mana })
  }, [campaignId])

  // action: 'weave' (with the roll), 'cast', 'hang' or 'trigger'
  const shareSpell = useCallback((character, action, spellId, weave) => {
    if (campaignId) shareRoll(campaignId, SPELL_EVENT, character, { action, spellId, weave })
  }, [campaignId])

  return { rolls, status, shareRoll: share, shareDamage, shareShot, shareMove, shareCheck, shareMana, shareSpell }
}

// Only the GM's list should call setTargets: it makes this browser the owner
export function useCampaignTargets(campaignId) {
  const { targetList, status, targetsSaved, targetsSent } = useCampaignSnapshot(campaignId)

  const set = useCallback((targets) => {
    if (campaignId) setTargets(campaignId, targets)
  }, [campaignId])

  return { targets: targetList.targets, status, isSaved: targetsSaved, isSent: targetsSent, setTargets: set }
}

// Player's side of a question for the GM. kind: 'penalty' or 'check'.
// ask() resolves to { penalty } or { passed }, or null if cancelled.
// canAnswer: the GM hasn't answered, so the player can, with give().
// Without a campaign there is nobody to ask, so a store that never connects is used.
export function useAskGm(campaignId, kind) {
  const { canAnswer } = useCampaignSnapshot(campaignId)
  const key = campaignId || 'none'

  const ask = useCallback((request) => askGm(getStore(key), kind, request), [key, kind])
  const give = useCallback((answer) => getStore(key).pendingQuestion?.finish(answer), [key])
  const cancel = useCallback(() => cancelQuestion(getStore(key)), [key])

  return { canAnswer: canAnswer || !campaignId, ask, give, cancel }
}

// GM's side: the oldest question, or null, and how many more are waiting
export function useGmQuestion(campaignId) {
  const { questions } = useCampaignSnapshot(campaignId)

  const answer = useCallback((question, value) => answerQuestion(getStore(campaignId), question, value), [campaignId])
  const close = useCallback((id) => closeQuestion(getStore(campaignId), id), [campaignId])

  return { question: questions[0] ?? null, waiting: Math.max(0, questions.length - 1), answer, close }
}

// Player's side. Resolves to an NPC's roll made by the GM's app, or null if it didn't answer.
export function useNpcRoll(campaignId) {
  return useCallback((npcId, attacker) => askNpcRoll(getStore(campaignId), npcId, attacker), [campaignId])
}

// GM's side. isSeen: the player has the prompt on screen.
export function useAskToDefend(campaignId) {
  const { isAskSeen } = useCampaignSnapshot(campaignId)

  const ask = useCallback((request) => askToDefend(getStore(campaignId), request), [campaignId])
  const cancel = useCallback(() => cancelAsk(getStore(campaignId)), [campaignId])

  return { isSeen: isAskSeen, askToDefend: ask, cancelAsk: cancel }
}

// Player's side. ask: { id, npcId, npcName, characterId, receivedAt } or null
export function useDefendAsk(campaignId, characterId) {
  const { asks } = useCampaignSnapshot(campaignId)

  const markSeen = useCallback((id) => {
    if (campaignId) send(getStore(campaignId), DEFEND_SEEN_EVENT, { id })
  }, [campaignId])
  // Resolves to true if the answer was sent
  const sendAnswer = useCallback((answer) => send(getStore(campaignId), DEFEND_ANSWER_EVENT, answer), [campaignId])
  const close = useCallback((id) => closeAsk(getStore(campaignId), id), [campaignId])

  return { ask: asks.find(a => a.characterId === characterId) ?? null, markSeen, sendAnswer, closeAsk: close }
}

// GM's side: damage waiting to be applied to characters
export function useSentHits(campaignId) {
  const { sentHits } = useCampaignSnapshot(campaignId)

  const sendOne = useCallback((hit) => sendHit(getStore(campaignId), hit), [campaignId])
  const check = useCallback((id) => offerHit(getStore(campaignId), id), [campaignId])
  const apply = useCallback((id, save) => applySentHit(getStore(campaignId), id, save), [campaignId])
  const dismiss = useCallback((id) => setSentHit(getStore(campaignId), id, { status: 'dismissed' }), [campaignId])
  const remove = useCallback((id) => {
    const store = getStore(campaignId)
    update(store, { sentHits: store.snapshot.sentHits.filter(hit => hit.id !== id) })
  }, [campaignId])

  return { sentHits, sendHit: sendOne, checkHit: check, applyHit: apply, dismissHit: dismiss, removeHit: remove }
}

// Player's side: damage to this character that hasn't been applied or dismissed
export function useReceivedHits(campaignId, characterId) {
  const { hits } = useCampaignSnapshot(campaignId)

  const markSeen = useCallback((id) => { send(getStore(campaignId), HIT_SEEN_EVENT, { id }) }, [campaignId])
  const finish = useCallback((id, outcome) => finishHit(getStore(campaignId), id, outcome), [campaignId])
  const close = useCallback((id) => closeHit(getStore(campaignId), id), [campaignId])

  return { hits: hits.filter(hit => hit.characterId === characterId), markHitSeen: markSeen, finishHit: finish, closeHit: close }
}
