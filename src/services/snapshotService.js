import { normalizeLibrary } from '../utils/normalize.js'
import { getSnapshotURL } from './firebaseService.js'

const SNAPSHOT_FILE = 'library.json'
const BASE_URL = import.meta.env.BASE_URL || './'

export const SNAPSHOT_URL = new URL(
  `${BASE_URL}${SNAPSHOT_FILE}`,
  window.location.href,
).href

function isValidLibrary(library) {
  return Boolean(
    library &&
      Array.isArray(library.audio) &&
      Array.isArray(library.video),
  )
}

export async function fetchSnapshot({ signal } = {}) {
  try {
    // Try to fetch from Firebase Storage first
    let url = await getSnapshotURL()
    
    // Fallback to local file if Firebase Storage is not available
    if (!url) {
      console.info('[Snapshot] Firebase Storage not available, using local file')
      url = SNAPSHOT_URL
    } else {
      console.info('[Snapshot] Loading from Firebase Storage')
    }

    const response = await fetch(url, {
      signal,
      cache: 'no-cache',
    })
    if (!response.ok) {
      // If Firebase Storage fails, try local fallback
      if (url !== SNAPSHOT_URL) {
        console.warn('[Snapshot] Firebase Storage fetch failed, trying local fallback')
        const fallbackResponse = await fetch(SNAPSHOT_URL, {
          signal,
          cache: 'no-cache',
        })
        if (!fallbackResponse.ok) return null
        
        const snapshot = await fallbackResponse.json()
        if (snapshot?.v !== 1 || !isValidLibrary(snapshot.library)) return null

        const library = normalizeLibrary(snapshot.library)
        const errors = (library.errors ?? []).filter(
          (entry) => entry?.code !== 'retry',
        )
        return { ...snapshot, library: { ...library, errors } }
      }
      return null
    }

    const snapshot = await response.json()
    if (snapshot?.v !== 1 || !isValidLibrary(snapshot.library)) return null

    const library = normalizeLibrary(snapshot.library)
    const errors = (library.errors ?? []).filter(
      (entry) => entry?.code !== 'retry',
    )
    return { ...snapshot, library: { ...library, errors } }
  } catch (error) {
    console.warn('[Snapshot] Error fetching snapshot:', error.message)
    return null
  }
}

export function buildSnapshot({ library, folderOrder }) {
  return {
    v: 1,
    publishedAt: new Date().toISOString(),
    library,
    folderOrder:
      folderOrder && typeof folderOrder === 'object' ? folderOrder : {},
  }
}

export function downloadSnapshot(snapshot) {
  const blob = new Blob([JSON.stringify(snapshot, null, 2)], {
    type: 'application/json',
  })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')

  link.href = url
  link.download = SNAPSHOT_FILE
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}
