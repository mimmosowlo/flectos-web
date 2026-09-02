import { useState } from 'react'
import { copyText } from '../../lib/clipboard'
import { Modal } from '../ui/Modal'
import { Icon } from '../ui/Icon'
import { RelayManager } from './RelayManager'
import { StorageSection } from './StorageSection'
import { InboxSection } from './InboxSection'
import { BackupSection } from './BackupSection'
import { CallsSection } from './CallsSection'
import { PushToggle } from './PushToggle'
import { useNotificationStore } from '../../store/notificationStore'
import { useSettingsStore, DEFAULT_UPLOAD_SERVER, DEFAULT_BLOSSOM_SERVER } from '../../store/settingsStore'
import { useNotifications } from '../../hooks/useNotifications'
import { useAuthStore } from '../../store/authStore'
import { useBlockStore } from '../../store/blockStore'
import { useProfileStore } from '../../store/profileStore'
import { useNicknameStore } from '../../store/nicknameStore'
import { resolveDisplayName } from '../../lib/displayName'
import { pushMuteList, mergeAndPublishMuteList } from '../../lib/nostr/nip51Mute'
import { mergeAndPublishContactList } from '../../lib/nostr/nip51Contacts'
import { mergeAndPublishNicknames } from '../../lib/nostr/nip51Nicknames'
import { ensureRemoteDbKeyReady, downgradeRemoteAtRest } from '../../lib/nostr/remoteDbKey'
import { Avatar } from '../ui/Avatar'
import { DonateButton } from '../donate/DonateButton'
import { nip19 } from 'nostr-tools'
import { isRemoteLogin } from '../../lib/nostr/remoteSigner'
import { useDebugStore } from '../../store/debugStore'
import { useDriveStore } from '../../store/driveStore'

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
          checked ? 'bg-gradient-to-br from-primary-light to-purple-500' : 'bg-gray-300 dark:bg-gray-600'
        }`}
      >
        <div className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
          checked ? 'translate-x-5' : 'translate-x-0.5'
        }`} />
      </div>
    </label>
  )
}

// Intestazione di sezione con chip-icona coerente col resto dell'app.
function SectionHead({
  icon,
  label,
  tone = 'brand',
}: {
  icon: React.ComponentProps<typeof Icon>['name']
  label: string
  tone?: 'brand' | 'danger' | 'warn'
}) {
  const chip =
    tone === 'danger'
      ? 'bg-red-500/10 text-red-500'
      : tone === 'warn'
      ? 'bg-amber-500/10 text-amber-500'
      : 'bg-[#f3eeff] dark:bg-purple-500/10 text-primary dark:text-purple-300'
  return (
    <h3 className="flex items-center gap-2.5 mb-3">
      <span className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${chip}`}>
        <Icon name={icon} className="w-4 h-4" />
      </span>
      <span className="text-xs font-semibold text-gray-400 dark:text-gray-600 uppercase tracking-wider">{label}</span>
    </h3>
  )
}

function Nip46LogPanel() {
  const { nip46Logs, clearNip46 } = useDebugStore()
  const [copied, setCopied] = useState(false)

  const copy = async () => {
    const text = [...nip46Logs].reverse()
      .map(l => `${new Date(l.ts * 1000).toLocaleTimeString()} [${l.level}] ${l.text}`)
      .join('\n')
    if (!(await copyText(text))) return
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <button
          onClick={copy}
          className="flex-1 py-1.5 rounded-xl bg-gradient-to-br from-primary-light to-purple-500 text-white dark:text-amoled-bg text-sm font-medium hover:brightness-110 transition"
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
              className={`text-xs font-mono leading-relaxed ${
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

// Elenco degli utenti bloccati localmente, con sblocco. Il block è locale a
// questo device (mai pubblicato sui relay) — vedi blockStore.
function BlockedUsersSection() {
  const publicKey = useAuthStore((s) => s.publicKey)
  const loginMethod = useAuthStore((s) => s.loginMethod)
  // Mappa stabile + derivazione in render (un selettore `?? []` → loop React #185).
  const blockedByOwner = useBlockStore((s) => s.blocked)
  const blocked = publicKey ? blockedByOwner[publicKey] ?? [] : []
  const unblock = useBlockStore((s) => s.unblock)
  const { getProfile } = useProfileStore()
  const { getNickname } = useNicknameStore()

  const handleUnblock = (pubkey: string) => {
    if (!publicKey) return
    unblock(publicKey, pubkey)
    // Sync opt-in: ripubblica la lista aggiornata (no-op se disabilitato).
    pushMuteList(publicKey, loginMethod ?? 'generated')
  }

  if (blocked.length === 0) return null

  return (
    <div className="border-t border-gray-100 dark:border-amoled-border pt-5">
      <SectionHead icon="ban" label="Utenti bloccati" tone="danger" />
      <p className="text-xs text-gray-400 dark:text-gray-600 mb-3">
        Il blocco è locale a questo dispositivo e non viene pubblicato sui relay.
      </p>
      <ul className="space-y-2">
        {blocked.map((pubkey) => {
          const profile = getProfile(pubkey)
          const name = resolveDisplayName(getNickname(pubkey), profile, pubkey)
          return (
            <li key={pubkey} className="flex items-center gap-3">
              <Avatar pubkey={pubkey} picture={profile?.picture} name={profile?.display_name ?? profile?.name} size="sm" />
              <div className="flex-1 min-w-0">
                <p className="text-sm text-gray-800 dark:text-gray-200 truncate">{name}</p>
                <p className="text-xs text-gray-400 dark:text-gray-600 truncate font-mono">{nip19.npubEncode(pubkey).slice(0, 20)}…</p>
              </div>
              <button
                onClick={() => handleUnblock(pubkey)}
                className="shrink-0 px-3 py-1.5 text-xs rounded-lg bg-gray-100 dark:bg-amoled-muted text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-amoled-border transition-colors font-medium"
              >
                Sblocca
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

type SettingsTab = 'privacy' | 'rete' | 'spazio' | 'info'
const SETTINGS_TABS: { id: SettingsTab; label: string }[] = [
  { id: 'privacy', label: 'Privacy' },
  { id: 'rete', label: 'Rete' },
  { id: 'spazio', label: 'Spazio' },
  { id: 'info', label: 'Info' },
]

export function SettingsPanel({ onClose }: SettingsPanelProps) {
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('privacy')
  const { enabled, setEnabled, showPreview, setShowPreview } = useNotificationStore()
  const { permissionStatus, requestPermission, canNotify } = useNotifications()
  const { showExternalAvatars, setShowExternalAvatars, showConversationPreview, setShowConversationPreview, uploadServer, setUploadServer, resetUploadServer, blossomServer, setBlossomServer, resetBlossomServer, syncBlocks, setSyncBlocks, syncContacts, setSyncContacts, syncNicknames, setSyncNicknames, encryptAtRestRemote, setEncryptAtRestRemote, relayDiscovery, setRelayDiscovery, attachmentRetentionDays, setAttachmentRetentionDays } = useSettingsStore()
  const { loginMethod, publicKey } = useAuthStore()
  const [uploadServerInput, setUploadServerInput] = useState(uploadServer)
  const [blossomServerInput, setBlossomServerInput] = useState(blossomServer)
  // Retention allegati chat: input come stringa per gestire 0 ("Mai") e il campo vuoto.
  const [retentionInput, setRetentionInput] = useState(String(attachmentRetentionDays))

  // Applica un nuovo valore di retention: persiste e ri-sincronizza il Drive (se
  // caricato) così un abbassamento del limite elimina subito gli allegati scaduti.
  const applyRetention = (days: number) => {
    setAttachmentRetentionDays(days)
    setRetentionInput(String(days))
    void useDriveStore.getState().resyncAttachments()
  }

  return (
    <Modal onClose={onClose} title="Impostazioni" maxWidth="max-w-md">
      {/* Tab segmentati: raggruppano le sezioni → scroll per pagina più corto */}
      <div className="px-5 pt-3">
        <div className="flex gap-1 p-1 rounded-xl bg-[#f3eeff] dark:bg-amoled-elevated text-sm font-medium">
          {SETTINGS_TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setSettingsTab(t.id)}
              className={`flex-1 py-1.5 px-1 rounded-lg transition-all ${
                settingsTab === t.id
                  ? 'bg-white dark:bg-amoled-surface shadow text-primary dark:text-purple-300'
                  : 'text-gray-500 dark:text-gray-500 hover:text-gray-700 dark:hover:text-gray-300'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>
      <div className="p-5 space-y-6">

          {/* Sezione Relay */}
          {settingsTab === 'rete' && (
          <div className="w-full min-w-0">
            <SectionHead icon="plug" label="Relay" />
            <RelayManager />
          </div>
          )}

          {/* Sezione Notifiche */}
          {settingsTab === 'rete' && (
          <div className="border-t border-gray-100 dark:border-amoled-border pt-5">
            <SectionHead icon="bell" label="Notifiche" />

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
                className="w-full mb-3 py-2 rounded-xl bg-gradient-to-br from-primary-light to-purple-500 text-white dark:text-amoled-bg text-sm font-medium hover:brightness-110 transition"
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
            <PushToggle />
          </div>
          )}

          {/* Sezione Spazio: storage Blossom come risorsa di primo piano (media + backup) */}
          {settingsTab === 'spazio' && <StorageSection />}

          {/* Sezione Inbox relay (Fase 4): relay personale con retention garantita */}
          {settingsTab === 'rete' && <InboxSection />}

          {/* Sezione Backup & Sync (Fase 2): backup cifrato client-side su Blossom */}
          {settingsTab === 'spazio' && <BackupSection />}

          {/* Sezione Privacy */}
          {settingsTab === 'privacy' && (
          <div className="border-t border-gray-100 dark:border-amoled-border pt-5">
            <SectionHead icon="lock" label="Privacy" />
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
              <div className="border-t border-gray-100 dark:border-amoled-border pt-4">
                <ToggleRow
                  label="Cerca profili sui relay altrui (discovery)"
                  description="Disabilitato per default: se attivo, per caricare profili e liste relay Flectos contatta anche i relay ANNUNCIATI dall'altro utente — che potrebbe usarne uno suo per rilevare il tuo IP. Spento, usa solo relay noti. L'invio dei messaggi non è influenzato."
                  checked={relayDiscovery}
                  onChange={setRelayDiscovery}
                />
              </div>
              <div className="border-t border-gray-100 dark:border-amoled-border pt-4">
                <ToggleRow
                  label="Sincronizza i blocchi tra dispositivi"
                  description="Disabilitato per default: pubblica una lista CIFRATA (NIP-51) dei tuoi blocchi sui relay, leggibile solo da te. Se spento, i blocchi restano solo su questo dispositivo."
                  checked={syncBlocks}
                  onChange={(v) => {
                    setSyncBlocks(v)
                    // All'attivazione: UNION locale+remota e ripubblica, così non
                    // si azzera una lista già presente su un altro dispositivo.
                    if (v && publicKey) {
                      mergeAndPublishMuteList(publicKey, loginMethod ?? 'generated')
                        .catch((e) => console.debug('[nip51] merge on enable fallito:', e))
                    }
                  }}
                />
              </div>
              <div className="border-t border-gray-100 dark:border-amoled-border pt-4">
                <ToggleRow
                  label="Sincronizza la rubrica tra dispositivi"
                  description="Disabilitato per default: pubblica una rubrica CIFRATA (NIP-51) sui relay, leggibile solo da te. Non usa una contact list pubblica: il tuo grafo sociale resta privato."
                  checked={syncContacts}
                  onChange={(v) => {
                    setSyncContacts(v)
                    if (v && publicKey) {
                      mergeAndPublishContactList(publicKey, loginMethod ?? 'generated')
                        .catch((e) => console.debug('[nip51] merge rubrica on enable fallito:', e))
                    }
                  }}
                />
              </div>
              <div className="border-t border-gray-100 dark:border-amoled-border pt-4">
                <ToggleRow
                  label="Sincronizza i soprannomi tra dispositivi"
                  description="Disabilitato per default: pubblica una mappa CIFRATA dei tuoi soprannomi (NIP-78) sui relay, leggibile solo da te. All'attivazione unisce i soprannomi locali con quelli già sincronizzati."
                  checked={syncNicknames}
                  onChange={(v) => {
                    setSyncNicknames(v)
                    if (v && publicKey) {
                      mergeAndPublishNicknames(publicKey, loginMethod ?? 'generated')
                        .catch((e) => console.debug('[nip51] merge soprannomi on enable fallito:', e))
                    }
                  }}
                />
              </div>
              {isRemoteLogin(loginMethod ?? 'generated') && (
                <div className="border-t border-gray-100 dark:border-amoled-border pt-4">
                  <ToggleRow
                    label="Cifra i dati anche con signer esterno"
                    description="Attivo per default. Cifra messaggi e metadati locali (IndexedDB) usando una chiave custodita cifrata dal tuo signer NIP-07/NIP-46 — richiede un'operazione col signer all'avvio (possibile richiesta di conferma). Se disattivi, i dati vengono riportati in chiaro."
                    checked={encryptAtRestRemote}
                    onChange={(v) => {
                      if (!publicKey) return
                      if (v) {
                        setEncryptAtRestRemote(true)
                        ensureRemoteDbKeyReady(publicKey, loginMethod ?? 'generated')
                          .catch((e) => console.debug('[at-rest] setup on enable fallito:', e))
                      } else {
                        // Opt-out: downgrade dei dati in chiaro MENTRE la key è ancora
                        // disponibile, poi spegni. Se fallisce, resta attivo (coerente).
                        downgradeRemoteAtRest(publicKey)
                          .then(() => setEncryptAtRestRemote(false))
                          .catch((e) => console.warn('[at-rest] downgrade fallito, resto cifrato:', e))
                      }
                    }}
                  />
                </div>
              )}
            </div>
          </div>
          )}

          {/* Sezione Utenti bloccati */}
          {/* Sezione Chiamate (NIP-AC): interruttore, sempre-relay, TURN proprio.
              Sta in Privacy e non in Rete perché le sue opzioni sono scelte di
              esposizione (indirizzo IP, raggiungibilità), non di connettività. */}
          {settingsTab === 'privacy' && <CallsSection />}

          {settingsTab === 'privacy' && <BlockedUsersSection />}

          {/* Sezione Media */}
          {settingsTab === 'spazio' && (
          <div className="border-t border-gray-100 dark:border-amoled-border pt-5">
            <SectionHead icon="image" label="Media" />
            <div className="space-y-2">
              <label className="text-sm text-gray-700 dark:text-gray-300 block">
                Server upload NIP-96
              </label>
              <p className="text-xs text-gray-400 dark:text-gray-600 -mt-1">
                Media pubblici in chiaro (foto gruppo, avatar).
              </p>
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
                  className="flex-1 py-1.5 rounded-xl bg-gradient-to-br from-primary-light to-purple-500 text-white dark:text-amoled-bg text-sm font-medium hover:brightness-110 transition"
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

              <label className="text-sm text-gray-700 dark:text-gray-300 block pt-3">
                Server Blossom
              </label>
              <p className="text-xs text-gray-400 dark:text-gray-600 -mt-1">
                Media CIFRATI end-to-end delle chat (il server vede solo ciphertext).
              </p>
              <input
                type="url"
                value={blossomServerInput}
                onChange={(e) => setBlossomServerInput(e.target.value)}
                placeholder={DEFAULT_BLOSSOM_SERVER}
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
                    const trimmed = blossomServerInput.trim()
                    if (trimmed) setBlossomServer(trimmed)
                  }}
                  className="flex-1 py-1.5 rounded-xl bg-gradient-to-br from-primary-light to-purple-500 text-white dark:text-amoled-bg text-sm font-medium hover:brightness-110 transition"
                >
                  Salva
                </button>
                <button
                  onClick={() => {
                    resetBlossomServer()
                    setBlossomServerInput(DEFAULT_BLOSSOM_SERVER)
                  }}
                  className="flex-1 py-1.5 rounded-xl border border-gray-200 dark:border-amoled-border text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-amoled-elevated text-sm transition-colors"
                >
                  Ripristina
                </button>
              </div>

              {/* Retention allegati chat: cartella /allegati del Drive */}
              <label className="text-sm text-gray-700 dark:text-gray-300 block pt-4">
                Conserva gli allegati delle chat per
              </label>
              <p className="text-xs text-gray-400 dark:text-gray-600 -mt-1">
                Trascorso il periodo, gli allegati (inviati e ricevuti) vengono eliminati dalla
                cartella <b>allegati</b> del Drive e da Blossom. Il conteggio parte dalla data del messaggio.
              </p>
              <div className="flex items-center gap-2 pt-1">
                <input
                  type="number"
                  min={0}
                  inputMode="numeric"
                  value={retentionInput}
                  onChange={(e) => setRetentionInput(e.target.value)}
                  onBlur={() => {
                    const n = parseInt(retentionInput, 10)
                    applyRetention(Number.isFinite(n) && n >= 0 ? n : attachmentRetentionDays)
                  }}
                  className="w-24 rounded-xl border border-gray-200 dark:border-amoled-border px-3 py-2 text-sm bg-white dark:bg-amoled-elevated text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-primary"
                />
                <span className="text-sm text-gray-500 dark:text-gray-400">giorni</span>
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                {[90, 180, 360, 0].map((d) => (
                  <button
                    key={d}
                    onClick={() => applyRetention(d)}
                    className={`px-3 py-1.5 rounded-full text-xs border transition-colors ${
                      attachmentRetentionDays === d
                        ? 'border-primary-light text-white bg-gradient-to-br from-primary-light to-purple-500'
                        : 'border-gray-200 dark:border-amoled-border text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-amoled-elevated'
                    }`}
                  >
                    {d === 0 ? 'Mai' : d}
                  </button>
                ))}
              </div>
              <p className="text-xs text-gray-400 dark:text-gray-600 pt-1">
                I file caricati direttamente nel Drive non scadono mai. Sposta un allegato fuori
                dalla cartella <b>allegati</b> (“Conserva nel Drive”) per tenerlo per sempre.
              </p>
            </div>
          </div>
          )}

          {/* Sezione debug NIP-46: visibile solo con login bunker */}
          {settingsTab === 'info' && loginMethod === 'nip46' && (
            <div className="border-t border-gray-100 dark:border-amoled-border pt-5">
              <SectionHead icon="search" label="Debug NIP-46" />
              <p className="text-xs text-gray-400 dark:text-gray-600 mb-3">
                Log in tempo reale delle operazioni del signer. I più recenti in cima.
                Invia un messaggio, poi copia la traccia qui sotto.
              </p>
              <Nip46LogPanel />
            </div>
          )}

          {/* Sostieni il progetto */}
          {settingsTab === 'info' && (
          <div className="border-t border-gray-100 dark:border-amoled-border pt-5">
            <SectionHead icon="bolt" label="Sostieni Flectos" tone="warn" />
            <p className="text-xs text-gray-400 dark:text-gray-600 mb-3">
              Flectos è gratuito e senza pubblicità. Se ti è utile, puoi sostenerlo
              con dei sats via Lightning.
            </p>
            <DonateButton className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-gradient-to-br from-primary-light to-purple-500 text-white dark:text-amoled-bg text-sm font-medium hover:brightness-110 transition">
              <Icon name="bolt" className="w-4 h-4" />
              Sostieni con dei sats
            </DonateButton>
          </div>
          )}

      </div>
    </Modal>
  )
}
