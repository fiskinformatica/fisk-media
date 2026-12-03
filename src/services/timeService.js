const TARGET_TIMEZONE = 'America/Sao_Paulo'
const SAO_PAULO_UTC_OFFSET_MS = 3 * 60 * 60 * 1000
const SYNC_TIMEOUT_MS = 6000
const RESYNC_INTERVAL_MS = 15 * 60 * 1000
const MS_PER_DAY = 86_400_000

/**
 * Monotonic time anchor synced from an external time API.
 * spWallMs represents wall-clock milliseconds in America/Sao_Paulo as a UTC-epoch
 * number (i.e. Date.UTC(y, m-1, d, h, min, s, ms)), so midnight is always an exact
 * multiple of MS_PER_DAY and never depends on the browser's clock or timezone.
 */
let _syncAnchor = null
let _inFlightSync = null

function parseIsoWallClock(isoString) {
  const match = String(isoString ?? '').match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?/,
  )
  if (!match) return null

  const [, year, month, day, hour, minute, second, fraction = '0'] = match
  const ms = Number(fraction.slice(0, 3).padEnd(3, '0'))

  return Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second),
    ms,
  )
}

// Firestore exposes the HTTPS Date header to browser origins through CORS.
// Its config document is already used by the application and needs no new service.
async function fetchFromFirestore() {
  const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID
  const apiKey = import.meta.env.VITE_FIREBASE_API_KEY
  if (!projectId || !apiKey || !/^[a-zA-Z0-9_-]+$/.test(projectId)) {
    throw new Error('Firebase time source is not configured')
  }

  const controller = new AbortController()
  const timeoutId = window.setTimeout(() => controller.abort(), SYNC_TIMEOUT_MS)
  try {
    const endpoint = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/config/access?key=${encodeURIComponent(apiKey)}`
    const response = await fetch(endpoint, { cache: 'no-store', signal: controller.signal })
    if (!response.ok) throw new Error(`Firestore HTTP ${response.status}`)

    const dateHeader = response.headers.get('date')
    const utcMs = Date.parse(dateHeader ?? '')
    if (!Number.isFinite(utcMs) || utcMs < Date.UTC(2024, 0, 1) ||
        new Date(utcMs).toUTCString() !== dateHeader) {
      throw new Error('Invalid Firestore Date header')
    }
    return utcMs - SAO_PAULO_UTC_OFFSET_MS
  } finally {
    window.clearTimeout(timeoutId)
  }
}

async function fetchFromTimeApiIo() {
  const controller = new AbortController()
  const timeoutId = window.setTimeout(() => controller.abort(), SYNC_TIMEOUT_MS)

  try {
    const response = await fetch(
      `https://timeapi.io/api/time/current/zone?timeZone=${encodeURIComponent(TARGET_TIMEZONE)}`,
      { cache: 'no-store', signal: controller.signal },
    )
    if (!response.ok) throw new Error(`timeapi.io HTTP ${response.status}`)

    const data = await response.json()
    if (
      typeof data?.year !== 'number' ||
      typeof data?.month !== 'number' ||
      typeof data?.day !== 'number'
    ) {
      throw new Error('Invalid timeapi.io payload')
    }

    return Date.UTC(
      data.year,
      data.month - 1,
      data.day,
      data.hour ?? 0,
      data.minute ?? 0,
      data.seconds ?? 0,
      data.milliSeconds ?? 0,
    )
  } finally {
    window.clearTimeout(timeoutId)
  }
}

async function fetchFromWorldTimeApi() {
  const controller = new AbortController()
  const timeoutId = window.setTimeout(() => controller.abort(), SYNC_TIMEOUT_MS)

  try {
    const response = await fetch(
      `https://worldtimeapi.org/api/timezone/${TARGET_TIMEZONE}`,
      { cache: 'no-store', signal: controller.signal },
    )
    if (!response.ok) throw new Error(`worldtimeapi.org HTTP ${response.status}`)

    const data = await response.json()
    const spWallMs = parseIsoWallClock(data?.datetime)
    if (spWallMs === null) throw new Error('Invalid worldtimeapi.org payload')
    return spWallMs
  } finally {
    window.clearTimeout(timeoutId)
  }
}

/**
 * Fetches current America/Sao_Paulo time from Firestore, with external fallbacks.
 * Never falls back to the browser's Date.now().
 */
export async function syncExternalTime() {
  if (_inFlightSync) return _inFlightSync

  _inFlightSync = (async () => {
    try {
      let spWallMs
      try {
        spWallMs = await fetchFromFirestore()
      } catch {
        // Independent, bounded fallbacks; neither provider is required to work.
        spWallMs = await Promise.any([fetchFromTimeApiIo(), fetchFromWorldTimeApi()])
      }
      _syncAnchor = { spWallMs, perfAtSync: performance.now() }
      return true
    } catch {
      // Preserve the last monotonic anchor across temporary outages.
      return _syncAnchor !== null
    }
  })().finally(() => {
    _inFlightSync = null
  })

  return _inFlightSync
}

export function isExternalTimeSynced() {
  return _syncAnchor !== null
}

export function isExternalTimeStale() {
  if (!_syncAnchor) return true
  return performance.now() - _syncAnchor.perfAtSync >= RESYNC_INTERVAL_MS
}

export async function ensureExternalTimeSynced() {
  if (!_syncAnchor) {
    return syncExternalTime()
  }
  if (isExternalTimeStale()) {
    const ok = await syncExternalTime()
    return ok || isExternalTimeSynced()
  }
  return true
}

/**
 * Current wall-clock milliseconds in America/Sao_Paulo, anchored to the external
 * API and advanced via monotonic performance.now(). Returns null if not synced.
 */
export function getServerSpWallMs() {
  if (!_syncAnchor) return null
  return _syncAnchor.spWallMs + (performance.now() - _syncAnchor.perfAtSync)
}

/**
 * Current UTC epoch milliseconds derived from the external API.
 * Returns null if not synced.
 */
export function getServerUtcMs() {
  const spWallMs = getServerSpWallMs()
  return spWallMs === null ? null : spWallMs + SAO_PAULO_UTC_OFFSET_MS
}

/**
 * Converts an America/Sao_Paulo wall-clock ms value to a real UTC Date.
 */
export function spWallMsToUtcDate(spWallMs) {
  return new Date(spWallMs + SAO_PAULO_UTC_OFFSET_MS)
}

/**
 * Returns the calendar date components and dayNumber in America/Sao_Paulo
 * based strictly on the external time API. Returns null if not synced.
 */
export function getServerDateParts() {
  const spWallMs = getServerSpWallMs()
  if (spWallMs === null) return null

  const d = new Date(spWallMs)
  const year = d.getUTCFullYear()
  const month = d.getUTCMonth() + 1
  const day = d.getUTCDate()
  const dayNumber = Math.floor(spWallMs / MS_PER_DAY)

  return {
    spWallMs,
    utcMs: spWallMs + SAO_PAULO_UTC_OFFSET_MS,
    year,
    month,
    day,
    dayNumber,
  }
}

export function formatSpDateLabel(utcDate) {
  const label = new Intl.DateTimeFormat('en-US', {
    timeZone: TARGET_TIMEZONE,
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  }).format(utcDate)
  return label.charAt(0).toUpperCase() + label.slice(1)
}

export function formatSpDateTime(utcDate) {
  return new Intl.DateTimeFormat(undefined, {
    timeZone: TARGET_TIMEZONE,
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(utcDate)
}

export const PIN_TIMEZONE = TARGET_TIMEZONE
