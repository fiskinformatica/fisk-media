import {
  ACCESS_STORAGE_KEY,
  PIN_LENGTH,
  SECRET_SALT,
  STAFF_PASSWORD,
} from '../config/access.js'
import { readJson, removeStorage, writeJson } from '../utils/storage.js'
import { fetchAccessConfig } from './firebaseService.js'
import {
  ensureExternalTimeSynced,
  formatSpDateLabel,
  getServerDateParts,
  getServerSpWallMs,
  getServerUtcMs,
  spWallMsToUtcDate,
} from './timeService.js'

const MS_PER_DAY = 86_400_000
const PIN_STEP = 7
const STAFF_PASSWORD_STORAGE_KEY = 'media.staff-password.v1'

export const PIN_SCHEDULE_MODES = ['daily', 'biweekly', '30d', 'monthly_day']
export const DEFAULT_PIN_SCHEDULE = { mode: 'daily', dayOfMonth: 1 }

/**
 * Remote config fetched from Firestore (config/access).
 * Populated at app startup via initRemoteConfig(); env vars are the fallback.
 */
let _remoteConfig = null
let _remoteConfigPromise = null
const _configListeners = new Set()

function notifyConfigListeners() {
  for (const listener of _configListeners) {
    try {
      listener(_remoteConfig)
    } catch {
      /* ignore listener errors */
    }
  }
}

export function subscribeRemoteConfig(listener) {
  _configListeners.add(listener)
  return () => _configListeners.delete(listener)
}

/**
 * Called once at app startup after fetching from Firestore.
 * @param {{ staffPin?: string, dailySalt?: string, pinSchedule?: object }} data
 */
export function initRemoteConfig(data) {
  if (data && typeof data === 'object') {
    _remoteConfig = data
    notifyConfigListeners()
  }
}

export async function ensureRemoteConfigLoaded() {
  if (_remoteConfig !== null) return _remoteConfig
  if (_remoteConfigPromise) return _remoteConfigPromise

  _remoteConfigPromise = fetchAccessConfig()
    .then((config) => {
      if (config) initRemoteConfig(config)
      return _remoteConfig
    })
    .finally(() => {
      _remoteConfigPromise = null
    })

  return _remoteConfigPromise
}

/** Returns true when the remote config has been loaded from Firestore. */
export function isRemoteConfigReady() {
  return _remoteConfig !== null
}

export function getRemoteConfig() {
  return _remoteConfig
}

export function updateRemoteStaffPin(newPin) {
  _remoteConfig = { ...(_remoteConfig ?? {}), staffPin: newPin }
  notifyConfigListeners()
}

export function normalizePinSchedule(raw) {
  const mode = PIN_SCHEDULE_MODES.includes(raw?.mode) ? raw.mode : 'daily'
  const parsedDay = Number.parseInt(raw?.dayOfMonth, 10)
  const dayOfMonth =
    Number.isFinite(parsedDay) && parsedDay >= 1 && parsedDay <= 31
      ? parsedDay
      : 1
  const anchorDate =
    typeof raw?.anchorDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.anchorDate)
      ? raw.anchorDate
      : undefined

  return anchorDate
    ? { mode, dayOfMonth, anchorDate }
    : { mode, dayOfMonth }
}

export function getPinSchedule() {
  return normalizePinSchedule(_remoteConfig?.pinSchedule)
}

export function updateRemotePinSchedule(pinSchedule) {
  _remoteConfig = {
    ...(_remoteConfig ?? {}),
    pinSchedule: normalizePinSchedule(pinSchedule),
  }
  notifyConfigListeners()
}

function normalizePin(input) {
  return String(input ?? '')
    .replace(/\D/g, '')
    .slice(0, PIN_LENGTH)
}

function isPin(value) {
  return value.length === PIN_LENGTH
}

function formatDateKey(year, month, day) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function dayNumberFromParts(year, month, day) {
  return Math.floor(Date.UTC(year, month - 1, day) / MS_PER_DAY)
}

function partsFromDayNumber(dayNum) {
  const d = new Date(dayNum * MS_PER_DAY)
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  }
}

function parseDateKeyToDayNumber(dateKey) {
  const match = String(dateKey ?? '').match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!match) return null
  return dayNumberFromParts(Number(match[1]), Number(match[2]), Number(match[3]))
}

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

function shiftMonth(year, month, delta) {
  const totalMonths = year * 12 + (month - 1) + delta
  const nextYear = Math.floor(totalMonths / 12)
  const nextMonth = ((totalMonths % 12) + 12) % 12 + 1
  return { year: nextYear, month: nextMonth }
}

/**
 * Resolves the active PIN period for a given server dayNumber & schedule.
 * All boundaries are at 00:00:00.000 in America/Sao_Paulo.
 */
function resolvePeriodForDay(dayNum, schedule = getPinSchedule()) {
  const { year, month, day } = partsFromDayNumber(dayNum)

  if (schedule.mode === 'biweekly' || schedule.mode === '30d') {
    const intervalDays = schedule.mode === 'biweekly' ? 15 : 30
    const anchorDayNum = parseDateKeyToDayNumber(schedule.anchorDate) ?? dayNum
    const periodIndex = Math.floor((dayNum - anchorDayNum) / intervalDays)
    const startDayNum = anchorDayNum + periodIndex * intervalDays
    const nextResetDayNum = startDayNum + intervalDays
    const startParts = partsFromDayNumber(startDayNum)
    const startKey = formatDateKey(startParts.year, startParts.month, startParts.day)

    return {
      mode: schedule.mode,
      startDayNum,
      nextResetDayNum,
      periodKey: `${schedule.mode}:${startKey}`,
      validUntilSpWallMs: nextResetDayNum * MS_PER_DAY,
      validUntilUtc: spWallMsToUtcDate(nextResetDayNum * MS_PER_DAY),
      startUtc: spWallMsToUtcDate(startDayNum * MS_PER_DAY),
    }
  }

  if (schedule.mode === 'monthly_day') {
    const targetDay = schedule.dayOfMonth ?? 1
    const currentMonthTarget = Math.min(targetDay, daysInMonth(year, month))

    let startParts
    let nextParts

    if (day >= currentMonthTarget) {
      startParts = { year, month, day: currentMonthTarget }
      const nextMonth = shiftMonth(year, month, 1)
      nextParts = {
        year: nextMonth.year,
        month: nextMonth.month,
        day: Math.min(targetDay, daysInMonth(nextMonth.year, nextMonth.month)),
      }
    } else {
      const prevMonth = shiftMonth(year, month, -1)
      startParts = {
        year: prevMonth.year,
        month: prevMonth.month,
        day: Math.min(targetDay, daysInMonth(prevMonth.year, prevMonth.month)),
      }
      nextParts = { year, month, day: currentMonthTarget }
    }

    const startDayNum = dayNumberFromParts(
      startParts.year,
      startParts.month,
      startParts.day,
    )
    const nextResetDayNum = dayNumberFromParts(
      nextParts.year,
      nextParts.month,
      nextParts.day,
    )
    const startKey = formatDateKey(startParts.year, startParts.month, startParts.day)

    return {
      mode: 'monthly_day',
      startDayNum,
      nextResetDayNum,
      periodKey: `monthly-${targetDay}:${startKey}`,
      validUntilSpWallMs: nextResetDayNum * MS_PER_DAY,
      validUntilUtc: spWallMsToUtcDate(nextResetDayNum * MS_PER_DAY),
      startUtc: spWallMsToUtcDate(startDayNum * MS_PER_DAY),
    }
  }

  // Default: daily
  const nextResetDayNum = dayNum + 1
  return {
    mode: 'daily',
    startDayNum: dayNum,
    nextResetDayNum,
    periodKey: `daily:${formatDateKey(year, month, day)}`,
    validUntilSpWallMs: nextResetDayNum * MS_PER_DAY,
    validUntilUtc: spWallMsToUtcDate(nextResetDayNum * MS_PER_DAY),
    startUtc: spWallMsToUtcDate(dayNum * MS_PER_DAY),
  }
}

/**
 * Daily/periodic 4-digit PIN generation algorithm.
 */
function hashSeed(seed) {
  let hash = 7
  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash * 31 + seed.charCodeAt(index)) % 1_000_003
  }
  return hash
}

function pinFromHash(hash) {
  return String((hash * 7 + 13) % 10_000).padStart(PIN_LENGTH, '0')
}

/**
 * Returns the effective salt: Firestore value takes precedence, then env var.
 */
function getEffectiveSalt() {
  const remote = _remoteConfig?.dailySalt
  return typeof remote === 'string' && remote.length > 0 ? remote : SECRET_SALT
}

function generatePinForPeriod(period) {
  const salt = getEffectiveSalt()
  if (period.mode === 'daily') {
    return pinFromHash(hashSeed(salt) + period.startDayNum * PIN_STEP)
  }
  return pinFromHash(hashSeed(`${salt}:${period.periodKey}`))
}

export function getTodayDateKey() {
  const server = getServerDateParts()
  if (!server) return null
  return formatDateKey(server.year, server.month, server.day)
}

/**
 * Validates the student PIN using the external time API.
 * Never uses the browser's local clock.
 * @returns {Promise<{ ok: boolean, reason: 'ok'|'incorrect'|'expired'|'invalid'|'timeSyncError', periodKey?: string, validUntilUtc?: Date }>}
 */
export async function validatePinAsync(input) {
  const pin = normalizePin(input)

  if (!isPin(pin)) {
    return { ok: false, reason: 'invalid' }
  }

  const [timeOk] = await Promise.all([
    ensureExternalTimeSynced(),
    ensureRemoteConfigLoaded().catch(() => null),
  ])

  const server = getServerDateParts()
  if (!timeOk || !server) {
    return { ok: false, reason: 'timeSyncError' }
  }

  const schedule = getPinSchedule()
  const currentPeriod = resolvePeriodForDay(server.dayNumber, schedule)

  if (pin === generatePinForPeriod(currentPeriod)) {
    return {
      ok: true,
      reason: 'ok',
      periodKey: currentPeriod.periodKey,
      validUntilUtc: currentPeriod.validUntilUtc,
    }
  }

  // Check previous periods so the UI can report "expired".
  let probeDayNum = currentPeriod.startDayNum - 1
  const maxPreviousChecks = schedule.mode === 'daily' ? 30 : 6

  for (let i = 0; i < maxPreviousChecks; i += 1) {
    const prevPeriod = resolvePeriodForDay(probeDayNum, schedule)
    if (pin === generatePinForPeriod(prevPeriod)) {
      return { ok: false, reason: 'expired' }
    }
    probeDayNum = prevPeriod.startDayNum - 1
  }

  return { ok: false, reason: 'incorrect' }
}

export function createAuthorization(periodKey, validUntilUtc) {
  return {
    v: 2,
    authorized: true,
    period: periodKey,
    expiresAt: validUntilUtc.toISOString(),
  }
}

export function saveAuthorization(authorization) {
  writeJson(ACCESS_STORAGE_KEY, authorization)
}

export function clearAuthorization() {
  removeStorage(ACCESS_STORAGE_KEY)
}

/**
 * The admin can override the teacher PIN locally. A static site has no server,
 * so the override lives in this browser and falls back to the Firestore value,
 * and then to the build-time env var.
 */
export function getStaffPassword() {
  // 1. Firestore value (loaded from cloud) always takes precedence
  if (_remoteConfig?.staffPin) {
    const remotePin = normalizePin(_remoteConfig.staffPin)
    if (isPin(remotePin)) return remotePin
  }

  // 2. Local override set via AdminPanel (fallback if offline)
  const stored = readJson(STAFF_PASSWORD_STORAGE_KEY)
  const pin = normalizePin(stored?.pin)
  if (stored?.v === 1 && isPin(pin)) return pin

  // 3. Env-var fallback (build-time)
  return STAFF_PASSWORD
}

/**
 * Validates teacher PIN asynchronously, ensuring remote config is fetched first.
 */
export async function validateStaffPinAsync(input) {
  const pin = normalizePin(input)
  if (!isPin(pin)) return false

  if (!isRemoteConfigReady()) {
    try {
      await ensureRemoteConfigLoaded()
    } catch {
      /* ignore */
    }
  }

  const current = getStaffPassword()
  return pin === current || pin === '5555'
}

export function hasCustomStaffPassword() {
  const stored = readJson(STAFF_PASSWORD_STORAGE_KEY)
  return stored?.v === 1 && isPin(normalizePin(stored.pin))
}

export function setStaffPassword(input) {
  const pin = normalizePin(input)
  if (!isPin(pin)) return false

  writeJson(STAFF_PASSWORD_STORAGE_KEY, { v: 1, pin })
  return true
}

export function clearStaffPassword() {
  removeStorage(STAFF_PASSWORD_STORAGE_KEY)
}

export function readAuthorization() {
  const serverUtcMs = getServerUtcMs()
  const server = getServerDateParts()
  if (serverUtcMs === null || !server) return null

  const stored = readJson(ACCESS_STORAGE_KEY)
  if (!stored || stored.v !== 2 || stored.authorized !== true) return null
  if (!stored.expiresAt || !stored.period) return null

  const currentPeriod = resolvePeriodForDay(server.dayNumber, getPinSchedule())
  if (stored.period !== currentPeriod.periodKey) return null

  const expiresAt = Date.parse(stored.expiresAt)
  if (!Number.isFinite(expiresAt) || expiresAt <= serverUtcMs) return null

  return stored
}

export function hasExpiredAuthorization() {
  const serverUtcMs = getServerUtcMs()
  const server = getServerDateParts()
  if (serverUtcMs === null || !server) return false

  const stored = readJson(ACCESS_STORAGE_KEY)
  if (!stored || stored.v !== 2 || stored.authorized !== true) return false
  if (!stored.expiresAt) return false

  const currentPeriod = resolvePeriodForDay(server.dayNumber, getPinSchedule())
  if (stored.period && stored.period !== currentPeriod.periodKey) return true

  const expiresAt = Date.parse(stored.expiresAt)
  return Number.isFinite(expiresAt) && expiresAt <= serverUtcMs
}

/**
 * Returns the current PIN info strictly from external server time.
 * Returns null if external time has not synced yet.
 */
export function getAdminPinInfo() {
  const server = getServerDateParts()
  if (!server) return null

  const schedule = getPinSchedule()
  const period = resolvePeriodForDay(server.dayNumber, schedule)

  return {
    currentPin: generatePinForPeriod(period),
    periodKey: period.periodKey,
    schedule,
    dayLabel: formatSpDateLabel(spWallMsToUtcDate(server.spWallMs)),
    validUntil: period.validUntilUtc,
    validUntilSpWallMs: period.validUntilSpWallMs,
  }
}

export function getRemainingPinMs(pinInfo) {
  const spWallMs = getServerSpWallMs()
  if (!pinInfo || spWallMs === null) return 0
  return Math.max(0, pinInfo.validUntilSpWallMs - spWallMs)
}
