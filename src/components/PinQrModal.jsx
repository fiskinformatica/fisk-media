import { useEffect, useState } from 'react'
import { Check, Copy, Download, QrCode, X } from 'lucide-react'
import QRCode from 'qrcode'
import { useTranslation } from 'react-i18next'

export default function PinQrModal({
  pin,
  validUntilLabel,
  onClose,
}) {
  const { t } = useTranslation()
  const [qrDataUrl, setQrDataUrl] = useState('')
  const [copiedLink, setCopiedLink] = useState(false)

  const accessUrl = `${window.location.origin}${window.location.pathname}#/?pin=${encodeURIComponent(pin)}`

  useEffect(() => {
    let active = true

    QRCode.toDataURL(accessUrl, {
      width: 320,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#1c1917',
        light: '#ffffff',
      },
    })
      .then((url) => {
        if (active) setQrDataUrl(url)
      })
      .catch(() => {
        if (active) setQrDataUrl('')
      })

    return () => {
      active = false
    }
  }, [accessUrl])

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  async function handleCopyLink() {
    try {
      await navigator.clipboard.writeText(accessUrl)
      setCopiedLink(true)
      window.setTimeout(() => setCopiedLink(false), 2000)
    } catch {
      /* ignore clipboard failures */
    }
  }

  function handleDownload() {
    if (!qrDataUrl) return
    const link = document.createElement('a')
    link.href = qrDataUrl
    link.download = `pin-${pin}.png`
    link.click()
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="qr-modal-title"
      onClick={onClose}
    >
      <div
        className="card-elevated animate-rise relative w-full max-w-sm p-6 sm:p-7"
        onClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label={t('video.close')}
          className="absolute top-4 right-4 grid h-9 w-9 place-items-center rounded-xl text-stone-400 transition hover:bg-stone-100 hover:text-stone-700"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>

        <div className="text-center">
          <span className="mx-auto mb-3 grid h-10 w-10 place-items-center rounded-xl bg-brand-50 text-brand-600">
            <QrCode className="h-5 w-5" aria-hidden="true" />
          </span>
          <h2
            id="qr-modal-title"
            className="text-lg font-semibold tracking-tight text-stone-900"
          >
            {t('teacher.qrTitle')}
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-stone-500">
            {t('teacher.qrSubtitle')}
          </p>
        </div>

        <div className="mt-5 flex justify-center">
          <div className="rounded-2xl border border-stone-200 bg-white p-3 shadow-xs">
            {qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt={`QR Code PIN ${pin}`}
                className="h-56 w-56 rounded-lg sm:h-64 sm:w-64"
              />
            ) : (
              <div className="grid h-56 w-56 place-items-center text-xs text-stone-400 sm:h-64 sm:w-64">
                ...
              </div>
            )}
          </div>
        </div>

        <div className="mt-4 rounded-xl bg-stone-50 px-3.5 py-2.5 text-center">
          <p className="text-xs font-medium text-stone-500">
            PIN:{' '}
            <span className="font-semibold tracking-[0.2em] text-brand-700 tabular-nums">
              {pin}
            </span>
          </p>
          <p className="mt-0.5 text-[11px] text-stone-400">{validUntilLabel}</p>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={handleCopyLink}
            className="btn-secondary min-h-10 py-2 text-xs"
          >
            {copiedLink ? (
              <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <Copy className="h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            <span className="min-w-0 truncate">
              {copiedLink ? t('teacher.linkCopied') : t('teacher.copyLink')}
            </span>
          </button>

          <button
            type="button"
            onClick={handleDownload}
            disabled={!qrDataUrl}
            className="btn-primary min-h-10 py-2 text-xs"
          >
            <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 truncate">{t('teacher.downloadQr')}</span>
          </button>
        </div>
      </div>
    </div>
  )
}
