import { usePWAInstall } from '../../hooks/usePWAInstall'

export function InstallBanner() {
  const { canInstall, install } = usePWAInstall()

  // Nessun render se il browser non supporta l'installazione
  // o se l'app è già installata in modalità standalone
  if (!canInstall) return null

  return (
    <div className="flex items-center justify-between gap-2 px-3 py-2 bg-purple-900/80 border-b border-purple-700/50 dark:border-purple-800/50">
      <span className="text-purple-100 text-xs leading-tight">
        Installa l’app per un’esperienza migliore
      </span>
      <button
        onClick={install}
        className="shrink-0 px-3 py-1 bg-purple-600 hover:bg-purple-500 active:bg-purple-700 text-white text-xs font-medium rounded-full transition-colors"
      >
        Installa
      </button>
    </div>
  )
}
