// Live combat rolls, damage rolls and targets for a campaign, sent with Supabase Broadcast.
// Rolls live in memory and are gone after a reload. Targets are saved only in the
// GM's browser, which sends them to players when they change or a player asks.
import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { supabase } from '../supabase'
import { MAX_ACTIONS, dieSides } from './combatRoll'
import { cleanDamageRoll } from './damageRoll'
import { cleanTargetList, loadTargetList, newId, saveTargetList, targetsKey } from './targets'

const ROLL_EVENT = 'combat-roll'
const DAMAGE_EVENT = 'damage-roll'
const TARGETS_EVENT = 'targets'
const ASK_TARGETS_EVENT = 'ask-targets'
const MAX_ROLLS = 50
// Keep the channel briefly after its last user leaves, so moving between
// pages doesn't drop and rejoin it.
const RELEASE_DELAY_MS = 5000
// Many players can ask at once after a dropout; one reply covers them all
const REPLY_DELAY_MS = 500
const ONE_DAY_MS = 24 * 60 * 60 * 1000

const NO_TARGETS = { updatedAt: 0, targets: [] }
const EMPTY = { rolls: [], status: 'none', targetList: NO_TARGETS, targetsSaved: true, targetsSent: true }

// ── ROLL CHECKING ─────────────────────────────────────────────────────────────
// Anyone on the channel can send anything, so every roll is rebuilt from known
// fields. Totals and crits are worked out here rather than trusted.

const isWhole = (value, min, max) => Number.isInteger(value) && value >= min && value <= max
const isNumber = (value) => Number.isFinite(value) && Math.abs(value) < 10000
const cleanText = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '')

function cleanHand(hand, actions) {
  if (hand?.hand !== 'main' && hand?.hand !== 'offhand') return null
  let sides
  try { sides = dieSides(hand.combatDie) } catch { return null }
  if (!isNumber(sides) || !isNumber(hand.expertise)) return null
  if (hand.critOn !== null && !isNumber(hand.critOn)) return null
  if (!Array.isArray(hand.dice) || hand.dice.length !== actions) return null
  if (!hand.dice.every(die => isWhole(die?.value, 1, sides) && typeof die.kept === 'boolean')) return null

  const dice = hand.dice.map(({ value, kept }) => ({ value, kept }))
  if (dice.filter(die => die.kept).length !== Math.min(2, actions)) return null
  const total = dice.reduce((sum, die) => sum + (die.kept ? die.value : 0), hand.expertise)
  return {
    hand: hand.hand,
    label: cleanText(hand.label, 60) || 'Weapon',
    combatDie: `d${sides}`,
    dice,
    expertise: hand.expertise,
    total,
    critOn: hand.critOn,
    isCrit: hand.critOn !== null && total >= hand.critOn,
  }
}

function cleanRoll(roll) {
  const id = cleanText(roll?.id, 64)
  if (!id || !isWhole(roll.actions, 0, MAX_ACTIONS)) return null
  if (!isWhole(roll.waveBonus, 0, 999)) return null
  if (roll.ferocityLevel !== null && !isWhole(roll.ferocityLevel, 1, 999)) return null
  if (!Array.isArray(roll.hands) || roll.hands.length < 1 || roll.hands.length > 2) return null
  const hands = roll.hands.map(hand => cleanHand(hand, roll.actions))
  if (hands.includes(null) || (hands.length === 2 && hands[0].hand === hands[1].hand)) return null
  return {
    id,
    kind: 'combat',
    character: cleanText(roll.character, 60) || 'Unknown',
    actions: roll.actions,
    waveBonus: roll.waveBonus,
    ferocityLevel: roll.ferocityLevel,
    hands,
  }
}

// Each kind of roll has its own event and check, and all share one feed
const CHECKS = { [ROLL_EVENT]: cleanRoll, [DAMAGE_EVENT]: cleanDamageRoll }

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
