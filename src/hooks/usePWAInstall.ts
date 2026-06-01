import { useState, useEffect, useCallback } from 'react'

// Il browser non espone questo tipo — lo estendiamo manualmente
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

interface UsePWAInstallReturn {
  /** true se il browser ha emesso beforeinstallprompt e l'app non è ancora installata */
  canInstall: boolean
  /** chiama il prompt nativo di installazione */
  install: () => Promise<void>
  /** true se l'app è in esecuzione in modalità standalone (già installata) */
  isInstalled: boolean
}

export function usePWAInstall(): UsePWAInstallReturn {
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null)
  const [isInstalled, setIsInstalled] = useState(false)

  useEffect(() => {
    // Rileva se già installata (standalone mode = PWA lanciata da homescreen)
    const mq = window.matchMedia('(display-mode: standalone)')
    setIsInstalled(mq.matches)
    const handleMqChange = (e: MediaQueryListEvent) => setIsInstalled(e.matches)
    mq.addEventListener('change', handleMqChange)

    // Cattura il prompt prima che il browser lo mostri automaticamente.
    // Chiamando e.preventDefault() lo "congela" — possiamo mostrarlo quando vogliamo.
    const handleBeforeInstall = (e: Event) => {
      e.preventDefault()
      setDeferredPrompt(e as BeforeInstallPromptEvent)
    }
    window.addEventListener('beforeinstallprompt', handleBeforeInstall)

    // Rileva installazione completata (l'utente ha accettato)
    const handleInstalled = () => {
      setDeferredPrompt(null)
      setIsInstalled(true)
    }
    window.addEventListener('appinstalled', handleInstalled)

    return () => {
      mq.removeEventListener('change', handleMqChange)
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall)
      window.removeEventListener('appinstalled', handleInstalled)
    }
  }, [])

  const install = useCallback(async () => {
    if (!deferredPrompt) return
    await deferredPrompt.prompt()
    const { outcome } = await deferredPrompt.userChoice
    if (outcome === 'accepted') {
      setDeferredPrompt(null)
    }
    // se 'dismissed': lasciamo il prompt disponibile per un secondo tentativo
  }, [deferredPrompt])

  return {
    canInstall: deferredPrompt !== null && !isInstalled,
    install,
    isInstalled,
  }
}
