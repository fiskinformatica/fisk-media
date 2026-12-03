import { useEffect, useState } from 'react'
import LibraryBrowser from '../components/LibraryBrowser.jsx'
import PinGate from '../components/PinGate.jsx'
import { useAccess } from '../hooks/useAccess.js'

function extractPinFromUrl() {
  const hashQuery = window.location.hash.split('?')[1] ?? ''
  const hashParams = new URLSearchParams(hashQuery)
  const searchParams = new URLSearchParams(window.location.search)
  const pin = hashParams.get('pin') || searchParams.get('pin')

  if (!pin) return null

  if (hashParams.has('pin')) {
    hashParams.delete('pin')
    const baseHash = window.location.hash.split('?')[0] || '#/'
    const nextQuery = hashParams.toString()
    const nextHash = nextQuery ? `${baseHash}?${nextQuery}` : baseHash
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${nextHash}`)
  } else if (searchParams.has('pin')) {
    searchParams.delete('pin')
    const nextQuery = searchParams.toString()
    const nextUrl = nextQuery
      ? `${window.location.pathname}?${nextQuery}${window.location.hash}`
      : `${window.location.pathname}${window.location.hash}`
    window.history.replaceState(null, '', nextUrl)
  }

  return pin
}

export default function LibraryPage() {
  const { isAuthorized, authorize, lock, sessionExpired } = useAccess()
  const [qrError, setQrError] = useState(null)

  useEffect(() => {
    const pinFromUrl = extractPinFromUrl()
    if (!pinFromUrl || isAuthorized) return

    let active = true
    authorize(pinFromUrl).then((result) => {
      if (active && !result.ok) {
        setQrError(result.reason)
      }
    })

    return () => {
      active = false
    }
  }, [authorize, isAuthorized])

  if (!isAuthorized) {
    return (
      <PinGate
        onAuthorize={authorize}
        sessionExpired={sessionExpired}
        externalError={qrError}
      />
    )
  }

  return <LibraryBrowser onLock={lock} />
}
