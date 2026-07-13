import { useEffect, useRef, useState } from 'react'
import { Modal } from '../ui/Modal'
import { useThemeStore } from '../../store/themeStore'
import { DONATION_LN_ADDRESS, FLECTOS_SERVICE_NPUB } from '../../lib/config/donation'

// Modale "Sostieni Flectos": mostra l'indirizzo Lightning delle donazioni
// (copiabile + QR + apri-nel-wallet) e, se configurato, l'npub del progetto per
// gli zap Nostr. Nessun importo pre-compilato: l'utente sceglie nel wallet.

export function DonateModal({ onClose }: { onClose: () => void }) {
  const theme = useThemeStore((s) => s.theme)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [copied, setCopied] = useState<'ln' | 'npub' | null>(null)

  // QR dell'indirizzo Lightning. `qrcode` caricato on-demand (fuori dal bundle
  // eager). Colori adattati al tema come negli altri QR dell'app.
  useEffect(() => {
    if (!canvasRef.current) return
    const isDark = theme === 'dark'
    let cancelled = false
    import('qrcode').then(({ default: QRCode }) => {
      if (cancelled || !canvasRef.current) return
      QRCode.toCanvas(canvasRef.current, `lightning:${DONATION_LN_ADDRESS}`, {
        width: 200,
        margin: 2,
        color: {
          dark: isDark ? '#e2e8f0' : '#000000',
          light: isDark ? '#18181b' : '#ffffff',
        },
      })
    })
    return () => {
      cancelled = true
    }
  }, [theme])

  const copy = async (text: string, which: 'ln' | 'npub') => {
    await navigator.clipboard.writeText(text)
    setCopied(which)
    setTimeout(() => setCopied(null), 2000)
  }

  const npub = FLECTOS_SERVICE_NPUB.trim()
  const npubShort = npub ? `${npub.slice(0, 12)}…${npub.slice(-6)}` : ''

  return (
    <Modal onClose={onClose} title="Sostieni Flectos">
      <div className="p-6 space-y-5">
        <p className="text-sm text-gray-600 dark:text-gray-400 leading-relaxed">
          Flectos è gratuito, senza pubblicità e senza raccolta dati. Se vuoi
          sostenere lo sviluppo puoi inviare dei sats via Lightning: nessun
          intermediario, arrivano direttamente al progetto.
        </p>

        {/* Indirizzo Lightning + QR */}
        <div className="flex flex-col items-center gap-3">
          <canvas
            ref={canvasRef}
            width={200}
            height={200}
            className="rounded-xl"
            aria-label={`QR dell'indirizzo Lightning ${DONATION_LN_ADDRESS}`}
          />
          <button
            onClick={() => copy(DONATION_LN_ADDRESS, 'ln')}
            className="flex items-center gap-2 max-w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-amoled-border hover:bg-gray-50 dark:hover:bg-amoled-elevated transition-colors"
          >
            <span aria-hidden="true">⚡</span>
            <span className="font-mono text-sm text-gray-700 dark:text-gray-300 truncate">
              {DONATION_LN_ADDRESS}
            </span>
            <span className="text-xs text-primary dark:text-purple-400 shrink-0">
              {copied === 'ln' ? 'Copiato!' : 'Copia'}
            </span>
          </button>
          <a
            href={`lightning:${DONATION_LN_ADDRESS}`}
            className="w-full text-center px-6 py-3 rounded-xl bg-primary text-white font-medium hover:bg-primary-light transition-colors"
          >
            Apri nel wallet
          </a>
        </div>

        {/* Zap Nostr (solo se l'npub del servizio è configurato) */}
        {npub && (
          <div className="border-t border-gray-200 dark:border-amoled-border pt-4 space-y-2">
            <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">Sei su Nostr?</h3>
            <p className="text-xs text-gray-500 dark:text-gray-400 leading-relaxed">
              Zappa il profilo di Flectos dal tuo client preferito.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <a
                href={`nostr:${npub}`}
                className="px-4 py-2 rounded-xl border border-gray-200 dark:border-amoled-border text-sm hover:bg-gray-50 dark:hover:bg-amoled-elevated transition-colors"
              >
                Apri in un client Nostr
              </a>
              <button
                onClick={() => copy(npub, 'npub')}
                className="px-4 py-2 rounded-xl border border-gray-200 dark:border-amoled-border text-sm text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-amoled-elevated transition-colors"
                title={npub}
              >
                {copied === 'npub' ? 'Copiato!' : `Copia npub (${npubShort})`}
              </button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}
