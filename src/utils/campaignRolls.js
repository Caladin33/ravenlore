// Live combat rolls for a campaign, sent with Supabase Broadcast.
// Nothing is stored: rolls live in memory and are gone after a reload.
import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { supabase } from '../supabase'
import { MAX_ACTIONS, dieSides } from './combatRoll'

const ROLL_EVENT = 'combat-roll'
const MAX_ROLLS = 50
// Keep the channel briefly after its last user leaves, so moving between
// pages doesn't drop and rejoin it.
const RELEASE_DELAY_MS = 5000

const EMPTY = { rolls: [], status: 'none' }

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
    character: cleanText(roll.character, 60) || 'Unknown',
    actions: roll.actions,
    waveBonus: roll.waveBonus,
    ferocityLevel: roll.ferocityLevel,
    hands,
  }
}

function newRollId() {
  return Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('')
}

// ── ONE SHARED CHANNEL PER CAMPAIGN ───────────────────────────────────────────
// supabase.channel() returns the existing channel for a repeated topic, even one
// that is closing. So everything on the page shares one, and a new one is opened
// only after the old one has finished closing.

const stores = new Map()

function getStore(campaignId) {
  if (!stores.has(campaignId)) {
    stores.set(campaignId, {
      campaignId, users: 0, channel: null, closing: false, releaseTimer: null,
      listeners: new Set(), snapshot: { rolls: [], status: 'connecting' },
    })
  }
  return stores.get(campaignId)
}

function update(store, change) {
  store.snapshot = { ...store.snapshot, ...change }
  store.listeners.forEach(listener => listener())
}

function addRoll(store, roll) {
  const { rolls } = store.snapshot
  if (rolls.some(r => r.id === roll.id)) return
  update(store, { rolls: [roll, ...rolls].slice(0, MAX_ROLLS) })
}

function openChannel(store) {
  if (store.channel || store.closing) return
  update(store, { status: 'connecting' })
  // ack: the server confirms each roll, so a failed send can be shown
  const channel = supabase.channel(`combat-rolls:${store.campaignId}`, {
    config: { broadcast: { self: false, ack: true } },
  })
  store.channel = channel
  channel
    .on('broadcast', { event: ROLL_EVENT }, ({ payload }) => {
      const roll = cleanRoll(payload)
      if (roll) addRoll(store, { ...roll, receivedAt: Date.now(), delivery: 'received' })
    })
    .subscribe((status) => {
      if (store.channel !== channel) return
      update(store, { status: status === 'SUBSCRIBED' ? 'live' : 'offline' })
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

async function shareRoll(campaignId, character, result) {
  const store = getStore(campaignId)
  const roll = cleanRoll({ ...result, id: newRollId(), character })
  if (!roll) { console.error('Combat roll could not be shared: unexpected format'); return }

  const { channel } = store
  const isLive = Boolean(channel) && store.snapshot.status === 'live'
  addRoll(store, { ...roll, receivedAt: Date.now(), delivery: isLive ? 'sending' : 'failed' })
  if (!isLive) return

  let outcome
  try { outcome = await channel.send({ type: 'broadcast', event: ROLL_EVENT, payload: roll }) }
  catch (error) { console.error('Error sharing combat roll:', error) }
  const delivery = outcome === 'ok' ? 'shared' : 'failed'
  update(store, { rolls: store.snapshot.rolls.map(r => (r.id === roll.id ? { ...r, delivery } : r)) })
}

// ── HOOKS ─────────────────────────────────────────────────────────────────────

// Keeps rolls arriving without re-rendering the component that calls it
export function useCampaignConnection(campaignId) {
  useEffect(() => (campaignId ? connect(campaignId) : undefined), [campaignId])
}

// status: 'none' (no campaign) | 'connecting' | 'live' | 'offline'
export function useCampaignRolls(campaignId) {
  useCampaignConnection(campaignId)

  const subscribe = useCallback((listener) => {
    if (!campaignId) return () => {}
    const { listeners } = getStore(campaignId)
    listeners.add(listener)
    return () => listeners.delete(listener)
  }, [campaignId])
  const getSnapshot = () => (campaignId ? getStore(campaignId).snapshot : EMPTY)
  const { rolls, status } = useSyncExternalStore(subscribe, getSnapshot)

  const share = useCallback((character, result) => {
    if (campaignId) shareRoll(campaignId, character, result)
  }, [campaignId])

  return { rolls, status, shareRoll: share }
}
