import { useUpgradeStore } from '../../store/upgradeStore'
import {lazy,Suspense} from 'react'
import {Modal} from '../ui/Modal'
import {useTranslation} from '../../i18n'
const BlossomUpgradeModal=lazy(()=>import('./BlossomUpgradeModal').then(m=>({default:m.BlossomUpgradeModal})))

// Unico mount del modale di acquisto spazio, controllato dallo store globale.
// Montato dalla vista autenticata (ChatLayout) così è apribile da ovunque.
export function GlobalUpgradeModal() {
  const {t}=useTranslation()
  const { open, onActivated, hide } = useUpgradeStore()
  if (!open) return null
  return (
    <Suspense fallback={<Modal onClose={hide} title={t('ui.loading')}><div className="p-6 flex justify-center"><span className="w-5 h-5 border-2 border-purple-400 border-t-transparent rounded-full animate-spin" /></div></Modal>}>
    <BlossomUpgradeModal
      onClose={hide}
      onActivated={() => onActivated?.()}
    />
    </Suspense>
  )
}
