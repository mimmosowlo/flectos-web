import { useUpgradeStore } from '../../store/upgradeStore'
import { BlossomUpgradeModal } from './BlossomUpgradeModal'

// Unico mount del modale di acquisto spazio, controllato dallo store globale.
// Montato dalla vista autenticata (ChatLayout) così è apribile da ovunque.
export function GlobalUpgradeModal() {
  const { open, onActivated, hide } = useUpgradeStore()
  if (!open) return null
  return (
    <BlossomUpgradeModal
      onClose={hide}
      onActivated={() => onActivated?.()}
    />
  )
}
