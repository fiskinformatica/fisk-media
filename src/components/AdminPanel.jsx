import { useEffect, useState } from 'react'
import {
  AlertCircle,
  CalendarClock,
  CloudUpload,
  Download,
  KeyRound,
  Lock,
  LogOut,
  RefreshCw,
  ShieldCheck,
  TriangleAlert,
  Undo2,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import ChangeNotice from './ChangeNotice.jsx'
import FolderOrderPanel from './FolderOrderPanel.jsx'
import SyncButton from './SyncButton.jsx'
import { PIN_LENGTH, STAFF_PASSWORD } from '../config/access.js'
import { useLibrary } from '../hooks/useLibrary.js'
import {
  clearStaffPassword,
  getPinSchedule,
  getTodayDateKey,
  hasCustomStaffPassword,
  setStaffPassword,
  subscribeRemoteConfig,
  updateRemotePinSchedule,
  updateRemoteStaffPin,
} from '../services/accessService.js'
import {
  onAdminAuthStateChanged,
  savePinScheduleToFirestore,
  saveStaffPinToFirestore,
  signInAdmin,
  signOutAdmin,
  uploadSnapshotToStorage,
} from '../services/firebaseService.js'
import { ensureExternalTimeSynced } from '../services/timeService.js'
import { buildSnapshot, downloadSnapshot } from '../services/snapshotService.js'
import { exportFolderOrders, resetLocalOrders } from '../utils/folderOrder.js'
import { formatLastSync } from '../utils/format.js'

export default function AdminPanel() {
  const { t } = useTranslation()
  const [unlocked, setUnlocked] = useState(false)
  const [email, setEmail] = useState('admin@fisk.com.br')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [published, setPublished] = useState(false)
  const [isUploading, setIsUploading] = useState(false)
  const [uploadError, setUploadError] = useState(null)
  const [uploadSuccess, setUploadSuccess] = useState(false)
  const [customStaffPin, setCustomStaffPin] = useState(hasCustomStaffPassword)
  const [newStaffPin, setNewStaffPin] = useState('')
  const [confirmStaffPin, setConfirmStaffPin] = useState('')
  const [staffError, setStaffError] = useState(null)
  const [staffNotice, setStaffNotice] = useState(null)
  const [isUpdatingStaff, setIsUpdatingStaff] = useState(false)
  const [scheduleMode, setScheduleMode] = useState(() => getPinSchedule().mode)
  const [scheduleDay, setScheduleDay] = useState(
    () => getPinSchedule().dayOfMonth ?? 1,
  )
  const [isUpdatingSchedule, setIsUpdatingSchedule] = useState(false)
  const [scheduleError, setScheduleError] = useState(null)
  const [scheduleNotice, setScheduleNotice] = useState(null)

  const {
    library,
    isSyncing,
    syncedAt,
    error: syncError,
    changes,
    apiConfigured,
    refresh,
    dismissChanges,
  } = useLibrary({ autoSync: unlocked })

  useEffect(() => {
    const unsubscribe = onAdminAuthStateChanged((user) => {
      setUnlocked(Boolean(user))
    })
    return unsubscribe
  }, [])

  useEffect(() => {
    return subscribeRemoteConfig(() => {
      const remote = getPinSchedule()
      setScheduleMode(remote.mode)
      setScheduleDay(remote.dayOfMonth ?? 1)
    })
  }, [])

  useEffect(() => {
    if (!changes) return undefined

    const timeoutId = window.setTimeout(dismissChanges, 12_000)
    return () => window.clearTimeout(timeoutId)
  }, [changes, dismissChanges])

  function cleanPin(value) {
    return value.replace(/\D/g, '').slice(0, PIN_LENGTH)
  }

  function handleStaffPinField(event, setter) {
    setter(cleanPin(event.target.value))
    setStaffError(null)
    setStaffNotice(null)
  }

  async function handleStaffPinSubmit(event) {
    event.preventDefault()

    if (
      newStaffPin.length !== PIN_LENGTH ||
      confirmStaffPin.length !== PIN_LENGTH
    ) {
      setStaffError(t('admin.pinRequired'))
      setStaffNotice(null)
      return
    }

    if (newStaffPin !== confirmStaffPin) {
      setStaffError(t('admin.pinMismatch'))
      setStaffNotice(null)
      return
    }

    setIsUpdatingStaff(true)
    setStaffError(null)
    setStaffNotice(null)

    try {
      await saveStaffPinToFirestore(newStaffPin)
      updateRemoteStaffPin(newStaffPin)
      setStaffPassword(newStaffPin)
      setCustomStaffPin(true)
      setNewStaffPin('')
      setConfirmStaffPin('')
      setStaffNotice(t('admin.updatedGlobal'))
    } catch (err) {
      console.error(err)
      setStaffError(t('admin.updateFailed'))
    } finally {
      setIsUpdatingStaff(false)
    }
  }

  async function handleScheduleSubmit(event) {
    event.preventDefault()
    setIsUpdatingSchedule(true)
    setScheduleError(null)
    setScheduleNotice(null)

    try {
      const clampedDay = Math.min(31, Math.max(1, Number(scheduleDay) || 1))
      const nextSchedule = {
        mode: scheduleMode,
        dayOfMonth: clampedDay,
      }

      if (scheduleMode === 'biweekly' || scheduleMode === '30d') {
        const synced = await ensureExternalTimeSynced()
        const todayKey = synced ? getTodayDateKey() : null
        if (!todayKey) {
          setScheduleError(t('pinGate.timeSyncError'))
          setIsUpdatingSchedule(false)
          return
        }
        nextSchedule.anchorDate = todayKey
      }

      await savePinScheduleToFirestore(nextSchedule)
      updateRemotePinSchedule(nextSchedule)
      setScheduleNotice(t('admin.scheduleUpdated'))
    } catch (err) {
      console.error(err)
      setScheduleError(t('admin.scheduleFailed'))
    } finally {
      setIsUpdatingSchedule(false)
    }
  }

  async function handleStaffPinReset() {
    setIsUpdatingStaff(true)
    setStaffError(null)
    setStaffNotice(null)

    try {
      await saveStaffPinToFirestore(STAFF_PASSWORD)
      updateRemoteStaffPin(STAFF_PASSWORD)
      clearStaffPassword()
      setCustomStaffPin(false)
      setNewStaffPin('')
      setConfirmStaffPin('')
      setStaffNotice(t('admin.restored'))
    } catch (err) {
      console.error(err)
      setStaffError(t('admin.updateFailed'))
    } finally {
      setIsUpdatingStaff(false)
    }
  }

  async function handleScheduleSubmit(event) {
    event.preventDefault()
    setIsUpdatingSchedule(true)
    setScheduleError(null)
    setScheduleNotice(null)

    try {
      const clampedDay = Math.min(31, Math.max(1, Number(scheduleDay) || 1))
      const nextSchedule = {
        mode: scheduleMode,
        dayOfMonth: clampedDay,
      }

      if (scheduleMode === 'biweekly' || scheduleMode === '30d') {
        const synced = await ensureExternalTimeSynced()
        const todayKey = synced ? getTodayDateKey() : null
        if (!todayKey) {
          setScheduleError(t('pinGate.timeSyncError'))
          setIsUpdatingSchedule(false)
          return
        }
        nextSchedule.anchorDate = todayKey
      }

      await savePinScheduleToFirestore(nextSchedule)
      updateRemotePinSchedule(nextSchedule)
      setScheduleNotice(t('admin.scheduleUpdated'))
    } catch (err) {
      console.error(err)
      setScheduleError(t('admin.scheduleFailed'))
    } finally {
      setIsUpdatingSchedule(false)
    }
  }

  async function handleUnlock(event) {
    event.preventDefault()
    setLoading(true)
    setError(null)

    try {
      await signInAdmin(email.trim(), password)
      setPassword('')
    } catch {
      setError(t('admin.wrongCredentials'))
    } finally {
      setLoading(false)
    }
  }

  async function handleLock() {
    try {
      await signOutAdmin()
    } catch {
      /* ignore */
    }
    setUnlocked(false)
    setPassword('')
    setError(null)
    setPublished(false)
  }

  function handlePublish() {
    if (!library) return

    downloadSnapshot(
      buildSnapshot({ library, folderOrder: exportFolderOrders() }),
    )
    resetLocalOrders()
    setPublished(true)
  }

  async function handleUploadToFirebase() {
    if (!library) return

    setIsUploading(true)
    setUploadError(null)
    setUploadSuccess(false)

    try {
      const snapshot = buildSnapshot({ library, folderOrder: exportFolderOrders() })
      await uploadSnapshotToStorage(snapshot)
      resetLocalOrders()
      setUploadSuccess(true)
      setPublished(false)
      
      // Auto-dismiss success message after 5 seconds
      setTimeout(() => setUploadSuccess(false), 5000)
    } catch (err) {
      console.error('[AdminPanel] Upload failed:', err)
      setUploadError(err.message || t('admin.uploadFailed'))
    } finally {
      setIsUploading(false)
    }
  }

  return (
    <section className="card-elevated animate-rise p-5 sm:p-6 lg:p-7">
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600">
            {unlocked ? (
              <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            ) : (
              <Lock className="h-5 w-5" aria-hidden="true" />
            )}
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold tracking-tight text-stone-900">
              Admin
            </h2>
            <p className="mt-0.5 text-sm leading-relaxed text-stone-500">
              {unlocked
                ? t('admin.unlockedSubtitle')
                : t('admin.lockedSubtitle')}
            </p>
          </div>
        </div>

        {unlocked && (
          <button
            type="button"
            onClick={handleLock}
            className="btn-secondary w-full max-w-full shrink-0 sm:w-36"
          >
            <LogOut className="cursor-pointer h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 truncate">{t('common.signOut')}</span>
          </button>
        )}
      </div>

      {!unlocked ? (
        <form onSubmit={handleUnlock} className="mt-4 max-w-sm space-y-3" noValidate>
          <div>
            <label htmlFor="admin-email" className="eyebrow mb-1.5 block">
              {t('admin.emailLabel')}
            </label>
            <input
              id="admin-email"
              name="admin-email"
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(event) => {
                setEmail(event.target.value)
                if (error) setError(null)
              }}
              placeholder="admin@fisk.com.br"
              className="field-control h-11 px-3 text-sm font-medium"
            />
          </div>

          <div>
            <label htmlFor="admin-password" className="eyebrow mb-1.5 block">
              {t('admin.passwordLabel')}
            </label>
            <input
              id="admin-password"
              name="admin-password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => {
                setPassword(event.target.value)
                if (error) setError(null)
              }}
              placeholder="••••••••"
              className="field-control h-11 px-3 text-sm font-medium"
            />
          </div>

          {error && (
            <p
              id="admin-error"
              role="alert"
              className="flex min-w-0 items-start gap-1.5 text-xs leading-relaxed break-words text-red-600"
            >
              <AlertCircle
                className="mt-px h-3.5 w-3.5 shrink-0"
                aria-hidden="true"
              />
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={loading || !email.trim() || !password}
            className="btn-primary mt-3 w-full"
          >
            {loading ? t('admin.signingIn') : t('admin.unlock')}
          </button>

          <p className="mt-3 max-w-sm text-xs leading-relaxed text-stone-400">
            {t('admin.lockedNote')}
          </p>
        </form>
      ) : (
        <div className="mt-6 space-y-6">
          {changes && (
            <ChangeNotice changes={changes} onDismiss={dismissChanges} />
          )}

          <div className="rounded-2xl border border-stone-200/80 bg-stone-50/40 p-4 sm:p-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
              <div className="min-w-0 flex-1">
                <h3 className="text-base font-semibold tracking-tight text-stone-900">
                  {t('admin.syncTitle')}
                </h3>
                <p className="mt-0.5 text-sm leading-relaxed text-stone-500">
                  {t('admin.syncDesc')}
                </p>
              </div>
              <SyncButton
                isSyncing={isSyncing}
                onRefresh={refresh}
                showLabel
              />
            </div>

            <div className="mt-4 flex items-center gap-2 rounded-xl border border-stone-200/70 bg-surface px-3.5 py-2.5 text-xs text-stone-500">
              <RefreshCw
                className={`h-3.5 w-3.5 shrink-0 ${
                  isSyncing ? 'animate-spin text-brand-600' : 'text-stone-400'
                }`}
                aria-hidden="true"
              />
              <span className="min-w-0 break-words">
                {isSyncing ? t('admin.syncing') : formatLastSync(syncedAt)}
              </span>
            </div>

            <div className="mt-3 space-y-3">
              {/* Upload to Firebase Storage */}
              <div className="rounded-xl border border-stone-200 bg-surface px-4 py-3.5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-stone-700">
                      Publicar no Firebase Storage
                    </p>
                    <p className="mt-0.5 text-xs leading-relaxed break-words text-stone-400">
                      {uploadSuccess
                        ? 'Snapshot publicado com sucesso! Atualização disponível para todos.'
                        : 'Atualiza o snapshot para todos os usuários sem rebuild.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleUploadToFirebase}
                    disabled={!library || isUploading}
                    className="btn-primary min-h-9 w-full max-w-full shrink-0 py-2 text-xs sm:w-48 disabled:opacity-50"
                  >
                    <CloudUpload className={`h-4 w-4 shrink-0 ${isUploading ? 'animate-pulse' : ''}`} aria-hidden="true" />
                    <span className="min-w-0 truncate">
                      {isUploading ? 'Publicando...' : 'Publicar Online'}
                    </span>
                  </button>
                </div>
                {uploadError && (
                  <p className="mt-2 rounded-lg border border-red-200/70 bg-red-50 px-3 py-2 text-xs leading-relaxed text-red-700">
                    {uploadError}
                  </p>
                )}
              </div>

              {/* Download Local Backup */}
              <div className="rounded-xl border border-stone-200 bg-surface px-4 py-3.5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-stone-700">
                      {t('admin.publishTitle')}
                    </p>
                    <p className="mt-0.5 text-xs leading-relaxed break-words text-stone-400">
                      {published
                        ? t('admin.publishedDesc')
                        : 'Baixa uma cópia local do snapshot como backup.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handlePublish}
                    disabled={!library}
                    className="btn-secondary min-h-9 w-full max-w-full shrink-0 py-2 text-xs sm:w-48"
                  >
                    <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className="min-w-0 truncate">
                      {t('admin.downloadSnapshot')}
                    </span>
                  </button>
                </div>
              </div>
            </div>

            {!apiConfigured && (
              <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-200/70 bg-amber-50 px-3.5 py-3 text-xs leading-relaxed text-amber-800">
                <TriangleAlert
                  className="mt-0.5 h-4 w-4 shrink-0 text-amber-600"
                  aria-hidden="true"
                />
                <span>
                  {t('admin.apiKey')}
                </span>
              </div>
            )}

            {syncError && (
              <p className="mt-3 rounded-xl border border-red-200/70 bg-red-50 px-3.5 py-3 text-xs leading-relaxed text-red-700">
                {syncError.message || t('admin.syncFailed')}
              </p>
            )}
          </div>

          <div className="rounded-2xl border border-stone-200/80 bg-stone-50/40 p-4 sm:p-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
              <div className="flex min-w-0 items-start gap-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-surface text-stone-600 ring-1 ring-stone-200/70">
                  <KeyRound className="h-5 w-5" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <h3 className="text-base font-semibold tracking-tight text-stone-900">
                    {t('admin.teacherPinTitle')}
                  </h3>
                  <p className="mt-0.5 text-sm leading-relaxed text-stone-500">
                    {t('admin.teacherPinDesc')}
                  </p>
                </div>
              </div>

              <span
                className={`inline-flex shrink-0 items-center self-start rounded-full px-3 py-1 text-xs font-medium whitespace-nowrap ${
                  customStaffPin
                    ? 'bg-brand-50 text-brand-700'
                    : 'bg-surface text-stone-500 ring-1 ring-stone-200/70'
                }`}
              >
                {customStaffPin
                  ? t('admin.customPin')
                  : t('admin.configuredPin')}
              </span>
            </div>

            <form onSubmit={handleStaffPinSubmit} className="mt-5 max-w-xl space-y-4" noValidate>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="new-staff-pin" className="eyebrow mb-1.5 block">
                    {t('admin.newPin')}
                  </label>
                  <input
                    id="new-staff-pin"
                    type="password"
                    inputMode="numeric"
                    autoComplete="off"
                    pattern="[0-9]*"
                    maxLength={PIN_LENGTH}
                    value={newStaffPin}
                    onChange={(event) =>
                      handleStaffPinField(event, setNewStaffPin)
                    }
                    placeholder="••••"
                    className="field-control h-12 px-2 pl-[0.4em] text-center text-lg font-semibold tracking-[0.35em]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="confirm-staff-pin"
                    className="eyebrow mb-1.5 block"
                  >
                    {t('admin.confirmPin')}
                  </label>
                  <input
                    id="confirm-staff-pin"
                    type="password"
                    inputMode="numeric"
                    autoComplete="off"
                    pattern="[0-9]*"
                    maxLength={PIN_LENGTH}
                    value={confirmStaffPin}
                    onChange={(event) =>
                      handleStaffPinField(event, setConfirmStaffPin)
                    }
                    placeholder="••••"
                    className="field-control h-12 px-2 pl-[0.4em] text-center text-lg font-semibold tracking-[0.35em]"
                  />
                </div>
              </div>

              {staffError && (
                <p
                  role="alert"
                  className="flex items-start gap-1.5 text-xs leading-relaxed text-red-600"
                >
                  <AlertCircle
                    className="mt-px h-3.5 w-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  {staffError}
                </p>
              )}

              {staffNotice && (
                <p className="text-xs leading-relaxed text-brand-700">
                  {staffNotice}
                </p>
              )}

              <div className="flex flex-wrap gap-2.5">
                <button
                  type="submit"
                  disabled={
                    isUpdatingStaff ||
                    newStaffPin.length !== PIN_LENGTH ||
                    confirmStaffPin.length !== PIN_LENGTH
                  }
                  className="btn-primary min-h-10 w-full py-2 text-xs sm:w-auto sm:px-5"
                >
                  <span className="min-w-0 truncate">{t('admin.updatePin')}</span>
                </button>

                {customStaffPin && (
                  <button
                    type="button"
                    onClick={handleStaffPinReset}
                    disabled={isUpdatingStaff}
                    className="btn-secondary min-h-10 w-full py-2 text-xs sm:w-auto sm:px-5"
                  >
                    <Undo2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className="min-w-0 truncate">
                      {t('admin.restoreDefault')}
                    </span>
                  </button>
                )}
              </div>
            </form>
          </div>

          <div className="rounded-2xl border border-stone-200/80 bg-stone-50/40 p-4 sm:p-5">
            <div className="flex min-w-0 items-start gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-surface text-stone-600 ring-1 ring-stone-200/70">
                <CalendarClock className="h-5 w-5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h3 className="text-base font-semibold tracking-tight text-stone-900">
                  {t('admin.scheduleTitle')}
                </h3>
                <p className="mt-0.5 text-sm leading-relaxed text-stone-500">
                  {t('admin.scheduleDesc')}
                </p>
              </div>
            </div>

            <form onSubmit={handleScheduleSubmit} className="mt-5 max-w-xl space-y-4" noValidate>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="pin-schedule-mode" className="eyebrow mb-1.5 block">
                    {t('admin.scheduleFrequency')}
                  </label>
                  <select
                    id="pin-schedule-mode"
                    value={scheduleMode}
                    onChange={(event) => {
                      setScheduleMode(event.target.value)
                      setScheduleError(null)
                      setScheduleNotice(null)
                    }}
                    className="field-control h-11 px-3 text-sm font-medium"
                  >
                    <option value="daily">{t('admin.scheduleDaily')}</option>
                    <option value="biweekly">{t('admin.scheduleBiweekly')}</option>
                    <option value="30d">{t('admin.schedule30d')}</option>
                    <option value="monthly_day">{t('admin.scheduleMonthlyDay')}</option>
                  </select>
                </div>

                {scheduleMode === 'monthly_day' && (
                  <div>
                    <label htmlFor="pin-schedule-day" className="eyebrow mb-1.5 block">
                      {t('admin.scheduleDayLabel')}
                    </label>
                    <input
                      id="pin-schedule-day"
                      type="number"
                      min={1}
                      max={31}
                      value={scheduleDay}
                      onChange={(event) => {
                        setScheduleDay(event.target.value)
                        setScheduleError(null)
                        setScheduleNotice(null)
                      }}
                      className="field-control h-11 px-3 text-sm font-medium"
                    />
                  </div>
                )}
              </div>

              {scheduleError && (
                <p
                  role="alert"
                  className="flex items-start gap-1.5 text-xs leading-relaxed text-red-600"
                >
                  <AlertCircle
                    className="mt-px h-3.5 w-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  {scheduleError}
                </p>
              )}

              {scheduleNotice && (
                <p className="text-xs leading-relaxed text-brand-700">
                  {scheduleNotice}
                </p>
              )}

              <button
                type="submit"
                disabled={isUpdatingSchedule}
                className="btn-primary min-h-10 w-full py-2 text-xs sm:w-auto sm:px-5"
              >
                <span className="min-w-0 truncate">
                  {t('admin.scheduleSave')}
                </span>
              </button>
            </form>
          </div>

          <div className="rounded-2xl border border-stone-200/80 bg-stone-50/40 p-4 sm:p-5">
            <FolderOrderPanel library={library} />
          </div>
        </div>
      )}
    </section>
  )
}
