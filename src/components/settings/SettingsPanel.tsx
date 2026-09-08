import { useState } from 'react'
import { copyText } from '../../lib/clipboard'
import { Modal } from '../ui/Modal'
import { Icon } from '../ui/Icon'
import { RelayManager } from './RelayManager'
import { StorageSection } from './StorageSection'
import { InboxSection } from './InboxSection'
import { BackupSection } from './BackupSection'
import { CallsSection } from './CallsSection'
import { PostureBanner } from './PostureBanner'
import { isThirdPartyUpload } from '../../lib/settings/privacyPosture'
import { SettingRow, SettingSwitch, SettingGroup } from './SettingControls'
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
import { deleteAllData } from '../../lib/db/database'
import { esportaAccount, eliminaAccount, scaricaJson } from '../../lib/nostr/accountClient'
import { Avatar } from '../ui/Avatar'
import { DonateButton } from '../donate/DonateButton'
import { nip19 } from 'nostr-tools'
import { isRemoteLogin } from '../../lib/nostr/remoteSigner'
import { useDebugStore } from '../../store/debugStore'
import { useDriveStore } from '../../store/driveStore'

interface SettingsPanelProps {
  onClose: () => void
}

// ToggleRow è stato rimosso: era un <label> attorno a dei <div> con onClick,
// senza alcun <input>. Non raggiungibile da tastiera, senza role="switch" né
// aria-checked, e con un <label> che non etichettava nulla — per tutto il
// pannello. Sostituito da SettingSwitch/SettingRow in SettingControls.tsx, che
// disegnano la pillola sopra un checkbox nativo.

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

type SettingsTab = 'privacy' | 'chiamate' | 'rete' | 'spazio' | 'info'
// L'ordine è quello in cui la riga di postura elenca le tab (TAB_ORDER in
// lib/settings/privacyPosture): chi legge "in Privacy e Chiamate" ritrova le
// linguette nella stessa sequenza.
const SETTINGS_TABS: { id: SettingsTab; label: string }[] = [
  { id: 'privacy', label: 'Privacy' },
  { id: 'chiamate', label: 'Chiamate' },
  { id: 'rete', label: 'Rete' },
  { id: 'spazio', label: 'Spazio' },
  { id: 'info', label: 'Info' },
]

export function SettingsPanel({ onClose }: SettingsPanelProps) {
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('privacy')
  const [npubCopiato, setNpubCopiato] = useState(false)
  const [wipeInCorso, setWipeInCorso] = useState(false)
  const [wipeEsito, setWipeEsito] = useState<string | null>(null)
  const [accountBusy, setAccountBusy] = useState<'export' | 'delete' | null>(null)
  const [accountEsito, setAccountEsito] = useState<string | null>(null)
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
    <Modal onClose={onClose} title="Impostazioni" maxWidth="max-w-md" minHeight="min-h-[70dvh]">
      {/* Tab segmentati: raggruppano le sezioni → scroll per pagina più corto */}
      <div className="px-5 pt-3">
        {/* Cinque tab su uno schermo da 360px non ci stanno comprimendole: le
            etichette diventerebbero illeggibili. Meglio lasciarle leggibili e
            farle scorrere. `min-h-[36px]` con il padding porta il bersaglio di
            tocco sopra i 44px richiesti da iOS e Android — prima era ~30px. */}
        <div
          role="tablist"
          className="flex gap-1 p-1 rounded-xl bg-[#f3eeff] dark:bg-amoled-elevated text-[13px] font-medium overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {SETTINGS_TABS.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={settingsTab === t.id}
              onClick={() => setSettingsTab(t.id)}
              className={`flex-1 shrink-0 whitespace-nowrap min-h-[36px] py-2 px-3 rounded-lg transition-all ${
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

          {/* Risponde a «sono esposto?» senza far leggere tutti i controlli.
              Fuori dal blocco per-tab di proposito: conta su TUTTE le tab, e
              mostrarlo solo in Privacy nasconderebbe le esposizioni che stanno
              in Rete e in Spazio. */}
          <PostureBanner onGoToTab={(tab) => setSettingsTab(tab)} />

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
              <div>
                <SettingRow
                  title="Notifiche dei messaggi"
                  control={
                    <SettingSwitch label="Notifiche dei messaggi" checked={enabled} onChange={setEnabled} />
                  }
                />
                {/* Stessa classe dell'anteprima in elenco, ma qui il testo finisce
                    sulla schermata di blocco: va marcata con lo stesso linguaggio,
                    altrimenti la protezione dipende da quale schermata si apre. */}
                {enabled && (
                  <SettingRow
                    title="Testo del messaggio nella notifica"
                    description={
                      showPreview
                        ? 'Il messaggio compare sulla schermata di blocco.'
                        : 'La notifica dice solo «Nuovo messaggio».'
                    }
                    exposes={showPreview}
                    control={
                      <SettingSwitch
                        label="Testo del messaggio nella notifica"
                        checked={showPreview}
                        onChange={setShowPreview}
                      />
                    }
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
          <div className="space-y-5">

            {/* I gruppi separano DECISIONI CON CONSEGUENZE DIVERSE. Prima erano
                sette interruttori in fila: cosa trapela verso l'esterno, cosa
                viene pubblicato cifrato sui relay e come sono protetti i dati
                locali stavano nella stessa lista, come se fossero la stessa
                categoria di scelta. */}

            <SettingGroup
              title="Cosa possono sapere gli altri"
              subtitle="Informazioni che escono da questo dispositivo verso persone o server esterni."
            >
              <SettingRow
                title="Carica avatar da URL esterne"
                description={
                  showExternalAvatars
                    ? 'Il server che ospita l’immagine vede il tuo indirizzo di rete.'
                    : 'Nessun server esterno viene contattato per le immagini.'
                }
                why="Un avatar remoto è un'immagine scaricata dal server di chi l'ha pubblicata: aprendo una chat, quel server registra il tuo indirizzo IP e l'orario. Spento, gli avatar esterni non vengono caricati e al loro posto compare l'iniziale."
                exposes={showExternalAvatars}
                control={
                  <SettingSwitch
                    label="Carica avatar da URL esterne"
                    checked={showExternalAvatars}
                    onChange={setShowExternalAvatars}
                  />
                }
              />

              <SettingRow
                title="Cerca profili sui relay altrui"
                description={
                  relayDiscovery
                    ? 'Flectos contatta anche i relay annunciati dagli altri utenti.'
                    : 'Flectos usa solo i relay che conosci già.'
                }
                why="Per caricare un profilo, Flectos può interrogare i relay che quella persona dichiara nel proprio NIP-65. Chi volesse rilevare il tuo indirizzo IP può dichiarare un relay che controlla: gli basta che tu apra la sua chat. Spento, si usano solo relay noti. L'invio dei messaggi non cambia in nessuno dei due casi."
                exposes={relayDiscovery}
                control={
                  <SettingSwitch
                    label="Cerca profili sui relay altrui"
                    checked={relayDiscovery}
                    onChange={setRelayDiscovery}
                  />
                }
              />
            </SettingGroup>

            {/* Il sottotitolo dice UNA volta quello che prima tre paragrafi
                ripetevano tre volte: cifrato, leggibile solo dal proprietario. */}
            <SettingGroup
              title="Cosa finisce sui relay"
              subtitle="Sempre cifrato e leggibile solo da te. Serve a ritrovare le stesse cose sugli altri tuoi dispositivi."
            >
              <SettingRow
                title="Rubrica"
                description={syncContacts ? 'Sincronizzata.' : 'Resta solo su questo dispositivo.'}
                why="Pubblica una rubrica cifrata (NIP-51 kind:30000). Non usa la contact list pubblica di Nostr: il tuo grafo sociale non diventa leggibile da nessuno."
                control={
                  <SettingSwitch
                    label="Sincronizza la rubrica"
                    checked={syncContacts}
                    onChange={(v) => {
                      setSyncContacts(v)
                      if (v && publicKey) {
                        mergeAndPublishContactList(publicKey, loginMethod ?? 'generated')
                          .catch((e) => console.debug('[nip51] merge rubrica on enable fallito:', e))
                      }
                    }}
                  />
                }
              />

              <SettingRow
                title="Soprannomi"
                description={syncNicknames ? 'Sincronizzati.' : 'Restano solo su questo dispositivo.'}
                why="Pubblica una mappa cifrata dei soprannomi (NIP-78). All'attivazione unisce quelli locali con quelli già sincronizzati, invece di sovrascriverli."
                control={
                  <SettingSwitch
                    label="Sincronizza i soprannomi"
                    checked={syncNicknames}
                    onChange={(v) => {
                      setSyncNicknames(v)
                      if (v && publicKey) {
                        mergeAndPublishNicknames(publicKey, loginMethod ?? 'generated')
                          .catch((e) => console.debug('[nip51] merge soprannomi on enable fallito:', e))
                      }
                    }}
                  />
                }
              />

              <SettingRow
                title="Elenco dei bloccati"
                description={syncBlocks ? 'Sincronizzato.' : 'Resta solo su questo dispositivo.'}
                why="Pubblica la lista dei blocchi cifrata (NIP-51 kind:10000). Con una postura di privacy stretta si può preferire che nemmeno una lista cifrata esista sui relay: in quel caso lascia spento."
                control={
                  <SettingSwitch
                    label="Sincronizza l’elenco dei bloccati"
                    checked={syncBlocks}
                    onChange={(v) => {
                      setSyncBlocks(v)
                      if (v && publicKey) {
                        mergeAndPublishMuteList(publicKey, loginMethod ?? 'generated')
                          .catch((e) => console.debug('[nip51] merge on enable fallito:', e))
                      }
                    }}
                  />
                }
              />
            </SettingGroup>

            <SettingGroup title="Solo su questo dispositivo">
              <SettingRow
                title="Anteprima dei messaggi in elenco"
                description={
                  showConversationPreview
                    ? 'Chi guarda lo schermo legge l’ultimo messaggio senza aprire la chat.'
                    : 'L’ultimo messaggio appare come •••'
                }
                exposes={showConversationPreview}
                control={
                  <SettingSwitch
                    label="Anteprima dei messaggi in elenco"
                    checked={showConversationPreview}
                    onChange={setShowConversationPreview}
                  />
                }
              />

              {isRemoteLogin(loginMethod ?? 'generated') && (
                <SettingRow
                  title="Cifra i dati anche con signer esterno"
                  description={
                    encryptAtRestRemote
                      ? 'Attivo. Richiede una conferma del signer all’avvio.'
                      : 'I dati locali sono in chiaro su questo dispositivo.'
                  }
                  why="Cifra messaggi e metadati in IndexedDB con una chiave custodita cifrata dal tuo signer NIP-07 o NIP-46. Disattivandolo, i dati vengono riportati in chiaro: chi accede al dispositivo può leggerli senza il signer."
                  exposes={!encryptAtRestRemote}
                  control={
                    <SettingSwitch
                      label="Cifra i dati anche con signer esterno"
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
                  }
                />
              )}

              {/* Il logout NON cancella i dati locali, ed è deliberato: gli
                  archivi sono partizionati per identità, quindi rientrare o
                  passare a un'altra identità deve ritrovare le conversazioni
                  senza un re-sync completo dai relay. Il costo è che chi vuole
                  davvero ripulire il dispositivo non aveva nessun modo di
                  farlo: `deleteAllData` esisteva e non era chiamata da nessuna
                  parte. Qui è un'azione esplicita, non un effetto collaterale
                  del logout. */}
              <SettingRow
                title="Elimina i dati locali di questa identità"
                description="Messaggi, gruppi, chiavi di gruppo, inviti e storico chiamate salvati su questo dispositivo."
                why="Il logout lascia i dati in locale per non doverli riscaricare al rientro. Questa azione li rimuove davvero. Messaggi e gruppi si ricostruiscono dai relay al prossimo accesso; lo storico chiamate no, è solo locale. L'identità e la chiave non vengono toccate."
                control={
                  <button
                    type="button"
                    disabled={wipeInCorso}
                    onClick={async () => {
                      if (!confirm('Eliminare messaggi, gruppi e storico chiamate salvati su questo dispositivo?\n\nL\'identità resta. Messaggi e gruppi si ricostruiscono dai relay; lo storico chiamate no.')) return
                      setWipeInCorso(true)
                      try {
                        await deleteAllData()
                        setWipeEsito('Dati locali eliminati.')
                      } catch (e) {
                        setWipeEsito(e instanceof Error ? e.message : 'Eliminazione fallita.')
                      } finally {
                        setWipeInCorso(false)
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium border border-red-300 dark:border-red-500/40 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 disabled:opacity-50 transition-colors"
                  >
                    {wipeInCorso ? 'Elimino…' : 'Elimina'}
                  </button>
                }
              />
              {wipeEsito && (
                <p className="px-1 text-xs text-gray-500 dark:text-gray-400">{wipeEsito}</p>
              )}

              {/* I due precedenti riguardano il DISPOSITIVO. Questi riguardano
                  ciò che tiene l'OPERATORE — registro NIP-05, abbonamenti con i
                  riferimenti di pagamento, dispositivi push — che l'utente non
                  poteva né vedere né togliere: c'era solo un indirizzo email.
                  Sono GDPR Art. 20 e Art. 17. */}
              <SettingRow
                title="Scarica i dati che conserviamo su di te"
                description="Nomi NIP-05, abbonamenti, elenco dei file caricati, dispositivi per le notifiche."
                why="Sono i dati che stanno sui nostri server, diversi dal backup (che esporta i tuoi dati locali cifrati). I messaggi non ci sono perché non li abbiamo mai avuti in chiaro."
                control={
                  <button
                    type="button"
                    disabled={accountBusy !== null}
                    onClick={async () => {
                      setAccountBusy('export'); setAccountEsito(null)
                      try {
                        const dati = await esportaAccount(loginMethod ?? 'generated')
                        scaricaJson(`flectos-export-${new Date().toISOString().slice(0, 10)}.json`, dati)
                        setAccountEsito('Export scaricato.')
                      } catch (e) {
                        setAccountEsito(e instanceof Error ? e.message : 'Export fallito.')
                      } finally {
                        setAccountBusy(null)
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium border border-gray-300 dark:border-amoled-border text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-amoled-elevated disabled:opacity-50 transition-colors"
                  >
                    {accountBusy === 'export' ? 'Preparo…' : 'Scarica'}
                  </button>
                }
              />

              <SettingRow
                title="Elimina i dati che conserviamo su di te"
                description="Irreversibile. I nomi NIP-05 vengono revocati e gli abbonamenti attivi rimossi, senza rimborso."
                why="Rimuove dai nostri server registro dei nomi, abbonamenti (riferimenti di pagamento compresi), file caricati e dispositivi per le notifiche. La tua identità Nostr e i messaggi non sono coinvolti: non sono mai stati nostri. Prima di procedere ti viene scaricata una copia."
                exposes={false}
                control={
                  <button
                    type="button"
                    disabled={accountBusy !== null}
                    onClick={async () => {
                      if (!confirm(
                        'Eliminare tutto ciò che i server di Flectos conservano su di te?\n\n' +
                        'I nomi NIP-05 vengono REVOCATI e gli abbonamenti attivi rimossi, senza rimborso. ' +
                        'L\'operazione è irreversibile.\n\nTi verrà scaricata una copia finale dei dati.'
                      )) return
                      setAccountBusy('delete'); setAccountEsito(null)
                      try {
                        const esito = await eliminaAccount(loginMethod ?? 'generated')
                        scaricaJson(`flectos-copia-finale-${new Date().toISOString().slice(0, 10)}.json`, esito.copia_finale)
                        const c = esito.cancellato
                        setAccountEsito(
                          `Fatto: ${c.nip05_revocati} nomi revocati, ${c.entitlements_rimossi} abbonamenti, ` +
                          `${c.blob_rimossi} file, ${c.push_rimossi} dispositivi. Copia finale scaricata.`
                        )
                      } catch (e) {
                        setAccountEsito(e instanceof Error ? e.message : 'Eliminazione fallita.')
                      } finally {
                        setAccountBusy(null)
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium border border-red-300 dark:border-red-500/40 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 disabled:opacity-50 transition-colors"
                  >
                    {accountBusy === 'delete' ? 'Elimino…' : 'Elimina'}
                  </button>
                }
              />
              {accountEsito && (
                <p className="px-1 text-xs text-gray-500 dark:text-gray-400">{accountEsito}</p>
              )}
            </SettingGroup>
          </div>
          )}

          {/* Le chiamate hanno una tab propria: non sono un'impostazione di
              privacy, sono una funzione CHE HA impostazioni di privacy — come
              l'inbox sta in Rete. In Privacy erano cinque controlli più un form
              e un banner d'acquisto, l'unico elemento commerciale in una pagina
              fatta di protezioni. */}
          {settingsTab === 'chiamate' && <CallsSection />}

          {settingsTab === 'privacy' && <BlockedUsersSection />}

          {/* Sezione Media */}
          {settingsTab === 'spazio' && (
          <div className="border-t border-gray-100 dark:border-amoled-border pt-5">
            <SectionHead icon="image" label="Media" />
            {/* È l'unico posto dell'app dove qualcosa esce NON cifrato, e finora
                non era segnalato in alcun modo. Marcato solo quando il server è
                di terzi: chi se lo self-hosta carica comunque in chiaro, ma verso
                una macchina sua — chiamarla esposizione verso estranei sarebbe
                falso, e un marcatore che grida sempre smette di essere letto. */}
            <div className={`space-y-2 ${
              isThirdPartyUpload(uploadServer, typeof window !== 'undefined' ? window.location.origin : '')
                ? 'border-l-[3px] border-amber-500 pl-2.5 -ml-3.5 rounded-r-lg bg-gradient-to-r from-amber-50 to-transparent dark:from-amber-500/[0.07] py-2'
                : ''
            }`}>
              <label className="text-sm text-gray-700 dark:text-gray-300 flex items-center gap-2 flex-wrap">
                Server per i media pubblici
                {isThirdPartyUpload(uploadServer, typeof window !== 'undefined' ? window.location.origin : '') && (
                  <span className="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400">
                    ti espone
                  </span>
                )}
              </label>
              <p className="text-xs text-gray-500 dark:text-gray-500 -mt-1">
                Foto dei gruppi e avatar salgono <b>in chiaro</b>. Gli allegati delle chat no:
                quelli sono cifrati e vanno su Blossom.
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
          {settingsTab === 'info' && (
          <div className="space-y-5">

            <SettingGroup title="La tua identità">
              <SettingRow
                title="Chiave pubblica"
                description={
                  <span className="font-mono break-all">
                    {publicKey ? nip19.npubEncode(publicKey) : '—'}
                  </span>
                }
                control={
                  <button
                    type="button"
                    onClick={async () => {
                      if (!publicKey) return
                      if (await copyText(nip19.npubEncode(publicKey))) {
                        setNpubCopiato(true)
                        setTimeout(() => setNpubCopiato(false), 2000)
                      }
                    }}
                    className="shrink-0 w-11 h-11 rounded-lg flex items-center justify-center text-gray-400 dark:text-gray-500 hover:bg-gray-100 dark:hover:bg-amoled-elevated transition-colors"
                    aria-label="Copia la chiave pubblica"
                  >
                    <Icon name={npubCopiato ? 'check' : 'copy'} className="w-[18px] h-[18px]" />
                  </button>
                }
              />
              <SettingRow
                title="Come accedi"
                description={
                  loginMethod === 'nip07'
                    ? 'Estensione del browser (NIP-07). La chiave privata non entra mai in Flectos.'
                    : loginMethod === 'nip46'
                    ? 'Signer remoto (NIP-46). La chiave privata resta nel tuo bunker.'
                    : 'Chiave sul dispositivo. Non viene mai inviata a nessuno.'
                }
              />
            </SettingGroup>

            {/* Il rovescio della riga di postura: quella dice cosa esponi tu,
                questa dice cosa è protetto comunque, senza che tu debba
                configurare niente. In un'app che vive di fiducia, l'elenco delle
                garanzie vale quanto quello dei rischi. */}
            <SettingGroup
              title="Cosa è protetto comunque"
              subtitle="Garanzie che non dipendono da nessuna impostazione."
            >
              <SettingRow
                title="Messaggi e chiamate"
                description="Cifrati end-to-end. I relay vedono solo un involucro: non il testo, non chi scrive a chi."
              />
              <SettingRow
                title="Allegati"
                description="Cifrati su questo dispositivo prima di partire. Il server di archiviazione conserva byte che non può leggere."
              />
              <SettingRow
                title="Identità"
                description="Nessun numero di telefono, nessuna email. La tua identità è una chiave, e la generi tu."
              />
            </SettingGroup>
          </div>
          )}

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
