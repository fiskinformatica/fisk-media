import { useCallback, useEffect, useState } from 'react'
import {
  clearAuthorization,
  createAuthorization,
  ensureRemoteConfigLoaded,
  hasExpiredAuthorization,
  readAuthorization,
  saveAuthorization,
  subscribeRemoteConfig,
  validatePinAsync,
} from '../services/accessService.js'
import {
  ensureExternalTimeSynced,
  getServerSpWallMs,
} from '../services/timeService.js'

const MS_PER_DAY = 86_400_000

export function useAccess() {
  const [authorization, setAuthorization] = useState(readAuthorization)
  const [sessionExpired, setSessionExpired] = useState(hasExpiredAuthorization)

  useEffect(() => {
    let active = true
    let midnightId

    const revalidate = () => {
      if (!active) return
      const fresh = readAuthorization()

      setAuthorization(fresh)
      if (hasExpiredAuthorization()) {
        setSessionExpired(true)
      }
    }

    const scheduleMidnight = () => {
      window.clearTimeout(midnightId)
      const spWallMs = getServerSpWallMs()
      if (spWallMs === null) return

      const nextMidnightWallMs = (Math.floor(spWallMs / MS_PER_DAY) + 1) * MS_PER_DAY
      const delayMs = Math.max(100, nextMidnightWallMs - spWallMs + 50)

      midnightId = window.setTimeout(async () => {
        await ensureExternalTimeSynced()
        revalidate()
        scheduleMidnight()
      }, delayMs)
    }

    const syncAndRevalidate = async () => {
      await Promise.all([
        ensureExternalTimeSynced(),
        ensureRemoteConfigLoaded().catch(() => null),
      ])
      if (!active) return
      revalidate()
      scheduleMidnight()
    }

    syncAndRevalidate()

    const intervalId = window.setInterval(syncAndRevalidate, 60_000)
    const unsubscribeConfig = subscribeRemoteConfig(revalidate)

    document.addEventListener('visibilitychange', syncAndRevalidate)
    window.addEventListener('focus', syncAndRevalidate)

    return () => {
      active = false
      window.clearInterval(intervalId)
      window.clearTimeout(midnightId)
      unsubscribeConfig()
      document.removeEventListener('visibilitychange', syncAndRevalidate)
      window.removeEventListener('focus', syncAndRevalidate)
    }
  }, [])

  const authorize = useCallback(async (pin) => {
    const result = await validatePinAsync(pin)

    if (!result.ok) return result

    const nextAuthorization = createAuthorization(
      result.periodKey,
      result.validUntilUtc,
    )
    saveAuthorization(nextAuthorization)
    setAuthorization(nextAuthorization)
    setSessionExpired(false)

    return result
  }, [])

  const lock = useCallback(() => {
    clearAuthorization()
    setAuthorization(null)
    setSessionExpired(false)
  }, [])

  return {
    isAuthorized: Boolean(authorization),
    authorization,
    sessionExpired,
    authorize,
    lock,
  }
}
