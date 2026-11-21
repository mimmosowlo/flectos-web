import { useEffect, useRef, useState } from 'react'
import { copyText } from '../../lib/clipboard'
import { qrDataUrl } from '../../lib/qr'
import { useTranslation } from '../../i18n'
import { Icon } from './Icon'

/** Shared invoice UI; the parent owns purchase/identity lifecycle and wording. */
export function EntitlementInvoice({ bolt11, description, expired }: {
  bolt11: string
  description: string
  expired: boolean
}) {
  const { t } = useTranslation()
  const [qr, setQr] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const generation = useRef(0)
  const copyTimer = useRef<ReturnType<typeof setTimeout>>()
  useEffect(() => {
    const token = ++generation.current
    setQr(null)
    setCopied(false)
    if (!expired) void qrDataUrl(bolt11.toUpperCase()).then(value => {
      if (generation.current === token) setQr(value)
    }).catch(() => {})
    return () => { generation.current++; clearTimeout(copyTimer.current) }
  }, [bolt11, expired])
  async function copy() {
    const token = generation.current
    if (await copyText(bolt11) && generation.current === token) {
      setCopied(true)
      clearTimeout(copyTimer.current)
      copyTimer.current = setTimeout(() => setCopied(false), 2000)
    }
  }
  return (
    <div className="space-y-3">
      {expired ? (
        <p role="status" className="text-sm text-gray-500 dark:text-gray-400 text-center">{t('upgrade.invoiceExpired')}</p>
      ) : (
        <>
          <p className="text-sm text-gray-500 dark:text-gray-400 text-center">{description}</p>
          {qr && (
            <a href={`lightning:${bolt11}`} aria-label={t('upgrade.openWalletAria')} className="block w-fit mx-auto rounded-lg">
              <img src={qr} alt={t('upgrade.qrAlt')} className="w-56 h-56 rounded-lg bg-white p-2" />
            </a>
          )}
          <button onClick={() => void copy()}
            className={`w-full py-2 touch:min-h-11 rounded-xl text-xs font-mono break-all transition-colors ${copied ? 'bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-300' : 'bg-gray-100 dark:bg-amoled-elevated text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-amoled-muted'}`}>
            {copied ? <span className="font-sans font-medium inline-flex items-center gap-1.5"><Icon name="check" className="w-4 h-4" /> {t('upgrade.invoiceCopied')}</span> : <>{t('upgrade.invoiceShort', { short: bolt11.slice(0, 28) })}</>}
          </button>
          <div className="flex items-center justify-center gap-2 text-sm text-gray-500 dark:text-gray-400">
            <div className="w-4 h-4 border-2 border-purple-600 border-t-transparent rounded-full animate-spin" aria-hidden />
            <span>{t('upgrade.waiting')}</span>
          </div>
        </>
      )}
    </div>
  )
}
