import { useState } from 'react'
import { RelayManager } from './RelayManager'
import { useNotificationStore } from '../../store/notificationStore'
import { useSettingsStore, DEFAULT_UPLOAD_SERVER } from '../../store/settingsStore'
import { useNotifications } from '../../hooks/useNotifications'
import { useAuthStore } from '../../store/authStore'
import { isRemoteLogin } from '../../lib/nostr/remoteSigner'
import { useDebugStore } from '../../store/debugStore'

interface SettingsPanelProps {
  onClose: () => void
}

interface ToggleRowProps {
  label: string
  description?: string
  checked: boolean
  onChange: (v: boolean) => void
}

function ToggleRow({ label, description, checked, onChange }: ToggleRowProps) {
  return (
    <label className="flex items-center justify-between cursor-pointer select-none gap-4">
      <div className="min-w-0">
        <span className="text-sm text-gray-700 dark:text-gray-300">{label}</span>
        {description && (
          <p className="text-xs text-gray-400 dark:text-gray-600 mt-0.5">{description}</p>
        )}
      </div>
      <div
        onClick={() => onChange(!checked)}
        className={`w-10 h-5 rounded-full transition-colors relative cursor-pointer shrink-0 ${
          checked ? 'bg-purple-600' : 'bg-gray-300 dark:bg-gray-600'
        }`}
      >
        <div className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
          checked ? 'translate-x-5' : 'translate-x-0.5'
        }`} />
      </div>
    </label>
  )
}

function Nip46LogPanel() {
  const { nip46Logs, clearNip46 } = useDebugStore()
  const [copied, setCopied] = useState(false)

  const copy = async () => {
    const text = [...nip46Logs].reverse()
      .map(l => `${new Date(l.ts * 1000).toLocaleTimeString()} [${l.level}] ${l.text}`)
      .join('\n')
    await navigator.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <button
          onClick={copy}
          className="flex-1 py-1.5 rounded-xl bg-purple-700 hover:bg-purple-600 active:bg-purple-800 text-white text-sm font-medium transition-colors"
        >
          {copied ? 'Copiato!' : 'Copia log'}
        </button>
        <button
          onClick={clearNip46}
          className="flex-1 py-1.5 rounded-xl border border-gray-200 dark:border-amoled-border text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-amoled-elevated text-sm transition-colors"
        >
          Pulisci
        </button>
      </div>
      <div className="max-h-52 overflow-y-auto bg-gray-50 dark:bg-amoled-elevated rounded-xl p-2 space-y-0.5">
        {nip46Logs.length === 0 ? (
          <p className="text-xs text-gray-400 dark:text-gray-600 text-center py-3">
            Nessun log — invia un messaggio per catturare la traccia NIP-46
          </p>
        ) : (
          nip46Logs.map((l, i) => (
            <p
              key={i}
              className={`text-[11px] font-mono leading-relaxed ${
                l.level === 'error'
                  ? 'text-red-500 dark:text-red-400'
                  : 'text-gray-600 dark:text-gray-400'
              }`}
            >
              <span className="text-gray-400 dark:text-gray-600 mr-1">
                {new Date(l.ts * 1000).toLocaleTimeString()}
              </span>
              {l.text}
            </p>
          ))
        )}
      </div>
    </div>
  )
}

export function SettingsPanel({ onClose }: SettingsPanelProps) {
  const { enabled, setEnabled, showPreview, setShowPreview } = useNotificationStore()
  const { permissionStatus, requestPermission, canNotify } = useNotifications()
  const { showExternalAvatars, setShowExternalAvatars, showConversationPreview, setShowConversationPreview, uploadServer, setUploadServer, resetUploadServer } = useSettingsStore()
  const { loginMethod } = useAuthStore()
  const [uploadServerInput, setUploadServerInput] = useState(uploadServer)

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4 bg-black/40 dark:bg-black/70">
      <div className="w-full max-w-md bg-white dark:bg-amoled-surface dark:border dark:border-amoled-border rounded-2xl shadow-xl dark:shadow-none flex flex-col max-h-[90vh] overflow-hidden">

        {/* Header */}
        <div className="flex items-center justify-between p-5 border-b border-gray-100 dark:border-amoled-border shrink-0">
          <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Impostazioni</h2>
          <button
            onClick={onClose}
            className="text-gray-400 dark:text-gray-600 hover:text-gray-600 dark:hover:text-gray-300 text-xl leading-none transition-colors shrink-0"
          >
            ✕
          </button>
        </div>

        <div className="flex-1 overflow-y-auto overflow-x-hidden min-h-0 p-5 space-y-6">

          {/* Sezione Relay */}
          <div className="w-full min-w-0">
            <h3 className="text-xs font-semibold text-gray-400 dark:text-gray-600 uppercase tracking-wider mb-3">
              🔌 Relay
            </h3>
            <RelayManager />
          </div>

          {/* Sezione Notifiche */}
          <div className="border-t border-gray-100 dark:border-amoled-border pt-5">
            <h3 className="text-xs font-semibold text-gray-400 dark:text-gray-600 uppercase tracking-wider mb-3">
              🔔 Notifiche
            </h3>

            {permissionStatus === 'unsupported' && (
              <p className="text-xs text-gray-400 dark:text-gray-600">
                Le notifiche non sono supportate su questo browser.
              </p>
            )}

            {permissionStatus === 'denied' && (
              <p className="text-xs text-red-400 mb-2">
                Notifiche bloccate. Per abilitarle, modifica i permessi nelle impostazioni del browser.
              </p>
            )}

            {permissionStatus === 'default' && (
              <button
                onClick={requestPermission}
                className="w-full mb-3 py-2 rounded-xl bg-purple-700 hover:bg-purple-600 active:bg-purple-800 text-white text-sm font-medium transition-colors"
              >
                Chiedi permesso notifiche
              </button>
            )}

            {canNotify && (
              <div className="space-y-3">
                <ToggleRow
                  label="Abilita notifiche messaggi"
                  checked={enabled}
                  onChange={setEnabled}
                />
                {enabled && (
                  <ToggleRow
                    label="Mostra anteprima messaggio"
                    description="Se disabilitato, mostra solo «Nuovo messaggio»"
                    checked={showPreview}
                    onChange={setShowPreview}
                  />
                )}
              </div>
            )}
          </div>

          {/* Sezione Privacy */}
          <div className="border-t border-gray-100 dark:border-amoled-border pt-5">
            <h3 className="text-xs font-semibold text-gray-400 dark:text-gray-600 uppercase tracking-wider mb-3">
              🔒 Privacy
            </h3>
            <div className="space-y-4">
              <ToggleRow
                label="Mostra anteprima nella lista chat"
                description="Se disabilitato, l'ultimo messaggio appare come •••"
                checked={showConversationPreview}
                onChange={setShowConversationPreview}
              />
              <div className="border-t border-gray-100 dark:border-amoled-border pt-4">
                <ToggleRow
                  label="Carica avatar da URL esterne"
                  description="Disabilitato per default: gli avatar remoti possono rivelare il tuo IP al server che li ospita"
                  checked={showExternalAvatars}
                  onChange={setShowExternalAvatars}
                />
              </div>
              {isRemoteLogin(loginMethod ?? 'generated') && (
                <div className="border-t border-gray-100 dark:border-amoled-border pt-4">
                  <p className="text-xs text-amber-600 dark:text-amber-400 leading-relaxed">
                    ⚠️ Con un signer esterno (NIP-07 / NIP-46) la chiave privata non è accessibile all'app: i messaggi vengono salvati <strong>in chiaro</strong> nel browser. Per cifratura locale usa il login con nsec.
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Sezione Media */}
          <div className="border-t border-gray-100 dark:border-amoled-border pt-5">
            <h3 className="text-xs font-semibold text-gray-400 dark:text-gray-600 uppercase tracking-wider mb-3">
              📎 Media
            </h3>
            <div className="space-y-2">
              <label className="text-sm text-gray-700 dark:text-gray-300 block">
                Server upload NIP-96
              </label>
              <input
                type="url"
                value={uploadServerInput}
                onChange={(e) => setUploadServerInput(e.target.value)}
                placeholder={DEFAULT_UPLOAD_SERVER}
                className="
                  w-full rounded-xl border border-gray-200 dark:border-amoled-border
                  px-3 py-2 text-sm
                  bg-white dark:bg-amoled-elevated
                  text-gray-900 dark:text-gray-100
                  placeholder:text-gray-400 dark:placeholder:text-gray-600
                  focus:outline-none focus:ring-2 focus:ring-primary
                "
              />
              <div className="flex gap-2 pt-1">
                <button
                  onClick={() => {
                    const trimmed = uploadServerInput.trim()
                    if (trimmed) setUploadServer(trimmed)
                  }}
                  className="flex-1 py-1.5 rounded-xl bg-purple-700 hover:bg-purple-600 active:bg-purple-800 text-white text-sm font-medium transition-colors"
                >
                  Salva
                </button>
                <button
                  onClick={() => {
                    resetUploadServer()
                    setUploadServerInput(DEFAULT_UPLOAD_SERVER)
                  }}
                  className="flex-1 py-1.5 rounded-xl border border-gray-200 dark:border-amoled-border text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-amoled-elevated text-sm transition-colors"
                >
                  Ripristina
                </button>
              </div>
            </div>
          </div>

          {/* Sezione debug NIP-46: visibile solo con login bunker */}
          {loginMethod === 'nip46' && (
            <div className="border-t border-gray-100 dark:border-amoled-border pt-5">
              <h3 className="text-xs font-semibold text-gray-400 dark:text-gray-600 uppercase tracking-wider mb-3">
                🔍 Debug NIP-46
              </h3>
              <p className="text-xs text-gray-400 dark:text-gray-600 mb-3">
                Log in tempo reale delle operazioni del signer. I più recenti in cima.
                Invia un messaggio, poi copia la traccia qui sotto.
              </p>
              <Nip46LogPanel />
            </div>
          )}

        </div>
      </div>
    </div>
  )
}
