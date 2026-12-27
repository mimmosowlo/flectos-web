import { useState, lazy, Suspense, type ReactNode } from 'react'
import { Icon } from '../ui/Icon'
import { useTranslation } from '../../i18n'

// Trigger riusabile per il modale di donazione. Gestisce da sé lo stato di
// apertura e carica il modale (e con esso `qrcode`) solo al primo click.
const DonateModal = lazy(() =>
  import('./DonateModal').then((m) => ({ default: m.DonateModal })),
)

interface DonateButtonProps {
  /** Classi del trigger: permette di renderlo come link, ghost o bottone pieno. */
  className?: string
  /** Contenuto del trigger. Default: "⚡ Sostieni". */
  children?: ReactNode
}

export function DonateButton({ className, children }: DonateButtonProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={className}>
        {children ?? <span className="inline-flex items-center gap-1.5"><Icon name="bolt" className="w-4 h-4" /> {t('donate.defaultLabel')}</span>}
      </button>
      {open && (
        <Suspense fallback={null}>
          <DonateModal onClose={() => setOpen(false)} />
        </Suspense>
      )}
    </>
  )
}
