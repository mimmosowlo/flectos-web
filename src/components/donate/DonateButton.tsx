import { useState, lazy, Suspense, type ReactNode } from 'react'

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
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={className}>
        {children ?? <>⚡ Sostieni</>}
      </button>
      {open && (
        <Suspense fallback={null}>
          <DonateModal onClose={() => setOpen(false)} />
        </Suspense>
      )}
    </>
  )
}
