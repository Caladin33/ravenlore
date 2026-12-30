// Live combat rolls, damage rolls, targets and requests to defend for a campaign, sent with Supabase Broadcast.
// Rolls live in memory and are gone after a reload. Targets are saved only in the
// GM's browser, which sends them to players when they change or a player asks.
import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { supabase } from '../supabase'
import { cleanDefendAnswer, cleanDefendAsk } from './characterTarget'
import { cleanCombatRoll } from './combatRoll'
import { cleanDamageRoll } from './damageRoll'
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
const MAX_ROLLS = 50
// No reply in this time means the player doesn't have the character open
const SEEN_TIMEOUT_MS = 3000
// Keep the channel briefly after its last user leaves, so moving between
// pages doesn't drop and rejoin it.
const RELEASE_DELAY_MS = 5000
// Many players can ask at once after a dropout; one reply covers them all
const REPLY_DELAY_MS = 500
const ONE_DAY_MS = 24 * 60 * 60 * 1000

const NO_TARGETS = { updatedAt: 0, targets: [] }
const EMPTY = { rolls: [], status: 'none', targetList: NO_TARGETS, targetsSaved: true, targetsSent: true, asks: [], isAskSeen: false }

// Anyone on the channel can send anything, so every roll is checked and rebuilt.
// Each kind has its own event and check, and all share one feed.
const CHECKS = { [ROLL_EVENT]: cleanCombatRoll, [DAMAGE_EVENT]: cleanDamageRoll }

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

  return { rolls, status, shareRoll: share, shareDamage }
}

// Only the GM's list should call setTargets: it makes this browser the owner
export function useCampaignTargets(campaignId) {
  const { targetList, status, targetsSaved, targetsSent } = useCampaignSnapshot(campaignId)

  const set = useCallback((targets) => {
    if (campaignId) setTargets(campaignId, targets)
  }, [campaignId])

  return { targets: targetList.targets, status, isSaved: targetsSaved, isSent: targetsSent, setTargets: set }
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
