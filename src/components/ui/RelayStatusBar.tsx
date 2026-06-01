import { useRelayStore } from '../../store/relayStore'
import { useRelayStatusStore } from '../../store/relayStatusStore'

export function RelayStatusBar() {
  const relays = useRelayStore((s) => s.relays)
  const statuses = useRelayStatusStore((s) => s.statuses)

  const connected = relays.filter((u) => statuses[u] === 'connected').length
  const total = relays.length
  const allOk = connected === total
  const allDown = connected === 0

  const color = allOk
    ? 'bg-green-500'
    : allDown
      ? 'bg-red-500'
      : 'bg-yellow-400'

  const label = allOk
    ? `${connected} relay connessi`
    : allDown
      ? 'Nessun relay raggiunto'
      : `${connected}/${total} relay`

  return (
    <button
      title={label}
      className="flex items-center gap-1.5 px-2 py-1 rounded-md hover:bg-gray-100 dark:hover:bg-amoled-elevated transition-colors"
    >
      <span className={`w-2 h-2 rounded-full shrink-0 ${color} ${allOk ? '' : 'animate-pulse'}`} />
      <span className="text-xs text-gray-500 dark:text-gray-400 tabular-nums">{connected}/{total}</span>
    </button>
  )
}
