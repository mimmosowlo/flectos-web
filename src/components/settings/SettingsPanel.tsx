import { useState, lazy, Suspense, type ReactNode } from 'react'
import { copyText } from '../../lib/clipboard'
import { Modal } from '../ui/Modal'
import { Icon } from '../ui/Icon'
import { getBackendOrigin, isDesktop } from '../../lib/desktop/bridge'

const DesktopSettingsSection = lazy(() =>
  import('../desktop/DesktopSettingsSection').then((m) => ({ default: m.DesktopSettingsSection })),
)
import { RelayManager } from './RelayManager'
import { StorageSection } from './StorageSection'
import { InboxSection } from './InboxSection'
import { BackupSection } from './BackupSection'
import { CallsSection } from './CallsSection'
import { PostureBanner } from './PostureBanner'
import { isThirdPartyUpload } from '../../lib/settings/privacyPosture'
import { SettingRow, SettingSwitch, SettingGroup } from './SettingControls'
import { LanguageSection } from './LanguageSection'
import { PushToggle } from './PushToggle'
import { useNotificationStore } from '../../store/notificationStore'
import { useSettingsStore, DEFAULT_UPLOAD_SERVER, DEFAULT_BLOSSOM_SERVER } from '../../store/settingsStore'
import { useRelayStore } from '../../store/relayStore'
import { NostrClient } from '../../lib/nostr/client'
import { isSafePublicHttpsUrl } from '../../lib/nostr/blossomList'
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
import { useAtRestStore } from '../../store/atRestStore'
import { flushDeferredWrites } from '../../lib/db/atRestPolicy'
import { deleteAllData } from '../../lib/db/database'
import { clearCallHistorySyncState } from '../../lib/calls/callHistorySync'
import { useConversationPrefsStore } from '../../store/conversationPrefsStore'
import { useChatStore } from '../../store/chatStore'
import { useGroupStore } from '../../store/groupStore'
import { useReactionStore } from '../../store/reactionStore'
import { revokeAllDecryptedMedia } from '../../lib/media/mediaCrypto'
import { esportaAccount, eliminaAccount, scaricaJson } from '../../lib/nostr/accountClient'
import { Avatar } from '../ui/Avatar'
import { DonateButton } from '../donate/DonateButton'
import { nip19 } from 'nostr-tools'
import { buildInviteUrl } from '../../lib/invite/pendingInvite'
import { isRemoteLogin } from '../../lib/nostr/remoteSigner'
import { useDebugStore } from '../../store/debugStore'
import { useDriveStore } from '../../store/driveStore'
import { useTranslation, type TranslationKey } from '../../i18n'
import { useMessaggio, daErrore } from '../../i18n/messaggio'
import { Trans } from '../../i18n/Trans'

interface SettingsPanelProps {
  onClose: () => void
}

/** Come disegnare i tratti marcati `[[...]]` di `Trans` (vedi `i18n/Trans.tsx`). */
function Bold({ children }: { children: ReactNode }) {
  return <b>{children}</b>
}

// ToggleRow è stato rimosso: era un <label> attorno a dei <div> con onClick,
// senza alcun <input>. Non raggiungibile da tastiera, senza role="switch" né
// aria-checked, e con un <label> che non etichettava nulla, per tutto il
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
      <span className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">{label}</span>
    </h3>
  )
}

function Nip46LogPanel() {
  const { t } = useTranslation()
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
          className="flex-1 py-1.5 rounded-xl bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg text-sm font-medium hover:brightness-110 transition"
        >
          {copied ? t('settings.nip46.copied') : t('settings.nip46.copy')}
        </button>
        <button
          onClick={clearNip46}
          className="flex-1 py-1.5 rounded-xl border border-gray-200 dark:border-amoled-border text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-amoled-elevated text-sm transition-colors"
        >
          {t('settings.nip46.clear')}
        </button>
      </div>
      <div className="max-h-52 overflow-y-auto bg-gray-50 dark:bg-amoled-elevated rounded-xl p-2 space-y-0.5">
        {nip46Logs.length === 0 ? (
          <p className="text-xs text-gray-500 dark:text-gray-400 text-center py-3">
            {t('settings.nip46.empty')}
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
              <span className="text-gray-500 dark:text-gray-400 mr-1">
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
// questo device (mai pubblicato sui relay), vedi blockStore.
function BlockedUsersSection() {
  const { t } = useTranslation()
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
      <SectionHead icon="ban" label={t('settings.blocked.title')} tone="danger" />
      <p className="text-xs text-gray-500 dark:text-gray-400 mb-3">
        {t('settings.blocked.note')}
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
                <p className="text-xs text-gray-500 dark:text-gray-400 truncate font-mono">{nip19.npubEncode(pubkey).slice(0, 20)}…</p>
              </div>
              <button
                onClick={() => handleUnblock(pubkey)}
                className="shrink-0 px-3 py-1.5 text-xs rounded-lg bg-gray-100 dark:bg-amoled-muted text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-amoled-border transition-colors font-medium"
              >
                {t('settings.blocked.unblock')}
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
const SETTINGS_TABS: { id: SettingsTab; labelKey: TranslationKey }[] = [
  { id: 'privacy', labelKey: 'settings.tab.privacy' },
  { id: 'chiamate', labelKey: 'settings.tab.calls' },
  { id: 'rete', labelKey: 'settings.tab.network' },
  { id: 'spazio', labelKey: 'settings.tab.storage' },
  { id: 'info', labelKey: 'settings.tab.about' },
]

export function SettingsPanel({ onClose }: SettingsPanelProps) {
  const { t } = useTranslation()
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('privacy')
  const [npubCopiato, setNpubCopiato] = useState(false)
  const [invitoCopiato, setInvitoCopiato] = useState(false)
  const [wipeInCorso, setWipeInCorso] = useState(false)
  const [wipeEsito, setWipeEsito] = useMessaggio()
  const [accountBusy, setAccountBusy] = useState<'export' | 'delete' | null>(null)
  // FL-06: stato dello sblocco at-rest (degradato = richiesto ma non attivo) e
  // contatore delle scritture rinviate, per non rendere muto un rinvio.
  const atRest = useAtRestStore()
  const [atRestRetry, setAtRestRetry] = useState(false)
  const [accountEsito, setAccountEsito] = useMessaggio()
  const { enabled, setEnabled, showPreview, setShowPreview } = useNotificationStore()
  const { permissionStatus, requestPermission, canNotify } = useNotifications()
  const { showExternalAvatars, setShowExternalAvatars, showConversationPreview, setShowConversationPreview, chatBackgroundPattern, setChatBackgroundPattern, uploadServer, setUploadServer, resetUploadServer, blossomServer, setBlossomServer, resetBlossomServer, blossomFallbackServers, addBlossomFallbackServer, removeBlossomFallbackServer, blossomAutoMirror, setBlossomAutoMirror, syncBlocks, setSyncBlocks, syncContacts, setSyncContacts, syncNicknames, setSyncNicknames, encryptAtRestRemote, setEncryptAtRestRemote, relayDiscovery, setRelayDiscovery, attachmentRetentionDays, setAttachmentRetentionDays, compressPhotos, setCompressPhotos } = useSettingsStore()
  const { loginMethod, publicKey } = useAuthStore()
  const [uploadServerInput, setUploadServerInput] = useState(uploadServer)
  const [blossomServerInput, setBlossomServerInput] = useState(blossomServer)
  const [blossomFallbackInput, setBlossomFallbackInput] = useState('')
  const [blossomListMsg, setBlossomListMsg] = useMessaggio()
  const [blossomListBusy, setBlossomListBusy] = useState(false)

  const publishBlossomList = async (servers: string[]) => {
    if (!publicKey || blossomListBusy) return
    setBlossomListBusy(true)
    setBlossomListMsg(null)
    const client = new NostrClient(useRelayStore.getState().relays)
    try {
      const count = await client.publishBlossomServerList(servers, loginMethod)
      setBlossomListMsg(
        count > 0
          ? { chiave: 'settings.media.blossom.published', vars: { count } }
          : { chiave: 'settings.media.blossom.publishFailed' },
      )
    } catch {
      setBlossomListMsg({ chiave: 'settings.media.blossom.publishFailed' })
    } finally {
      client.close()
      setBlossomListBusy(false)
    }
  }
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
    <Modal onClose={onClose} title={t('settings.title')} maxWidth="max-w-md" minHeight="min-h-[70%]">
      {/* Tab segmentati: raggruppano le sezioni → scroll per pagina più corto */}
      <div className="px-5 pt-3">
        {/* Cinque tab su uno schermo da 360px non ci stanno comprimendole: le
            etichette diventerebbero illeggibili. Meglio lasciarle leggibili e
            farle scorrere. `min-h-[36px]` con il padding porta il bersaglio di
            tocco sopra i 44px richiesti da iOS e Android, prima era ~30px. */}
        <div
          role="tablist"
          className="flex gap-1 p-1 rounded-xl bg-[#f3eeff] dark:bg-amoled-elevated text-[13px] font-medium overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {SETTINGS_TABS.map((tab) => (
            <button
              key={tab.id}
              role="tab"
              aria-selected={settingsTab === tab.id}
              onClick={() => setSettingsTab(tab.id)}
              className={`flex-1 shrink-0 whitespace-nowrap min-h-[36px] py-2 px-2.5 sm:px-3 rounded-lg transition-all ${
                settingsTab === tab.id
                  ? 'bg-white dark:bg-amoled-surface shadow text-primary dark:text-purple-300'
                  : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300'
              }`}
            >
              {t(tab.labelKey)}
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

          <div key={settingsTab} className="space-y-6 motion-tab-fade">
          {/* Sezione Relay */}
          {settingsTab === 'rete' && (
          <div className="w-full min-w-0">
            <SectionHead icon="plug" label={t('settings.relays.section')} />
            <RelayManager />
          </div>
          )}

          {/* Sezione Notifiche */}
          {settingsTab === 'rete' && (
          <div className="border-t border-gray-100 dark:border-amoled-border pt-5">
            <SectionHead icon="bell" label={t('settings.notifications.title')} />

            {permissionStatus === 'unsupported' && (
              <p className="text-xs text-gray-500 dark:text-gray-400">
                {t('settings.notifications.unsupported')}
              </p>
            )}

            {permissionStatus === 'denied' && (
              <p role="alert" className="text-xs text-red-600 dark:text-red-400 mb-2">
                {t('settings.notifications.denied')}
              </p>
            )}

            {permissionStatus === 'default' && (
              <button
                onClick={requestPermission}
                className="w-full mb-3 py-2 rounded-xl bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg text-sm font-medium hover:brightness-110 press-scale transition"
              >
                {t('settings.notifications.request')}
              </button>
            )}

            {canNotify && (
              <div>
                <SettingRow
                  title={t('settings.notifications.messages')}
                  control={
                    <SettingSwitch label={t('settings.notifications.messages')} checked={enabled} onChange={setEnabled} />
                  }
                />
                {/* Stessa classe dell'anteprima in elenco, ma qui il testo finisce
                    sulla schermata di blocco: va marcata con lo stesso linguaggio,
                    altrimenti la protezione dipende da quale schermata si apre. */}
                {enabled && (
                  <SettingRow
                    title={t('settings.notifications.preview.title')}
                    description={
                      showPreview
                        ? t('settings.notifications.preview.on')
                        : t('settings.notifications.preview.off')
                    }
                    exposes={showPreview}
                    control={
                      <SettingSwitch
                        label={t('settings.notifications.preview.title')}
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
              title={t('settings.privacy.whatOthersKnow.title')}
              subtitle={t('settings.privacy.whatOthersKnow.subtitle')}
            >
              <SettingRow
                title={t('settings.privacy.avatars.title')}
                description={
                  showExternalAvatars
                    ? t('settings.privacy.avatars.on')
                    : t('settings.privacy.avatars.off')
                }
                why={t('settings.privacy.avatars.why')}
                exposes={showExternalAvatars}
                control={
                  <SettingSwitch
                    label={t('settings.privacy.avatars.title')}
                    checked={showExternalAvatars}
                    onChange={setShowExternalAvatars}
                  />
                }
              />

              <SettingRow
                title={t('settings.privacy.relayDiscovery.title')}
                description={
                  relayDiscovery
                    ? t('settings.privacy.relayDiscovery.on')
                    : t('settings.privacy.relayDiscovery.off')
                }
                why={t('settings.privacy.relayDiscovery.why')}
                exposes={relayDiscovery}
                control={
                  <SettingSwitch
                    label={t('settings.privacy.relayDiscovery.title')}
                    checked={relayDiscovery}
                    onChange={setRelayDiscovery}
                  />
                }
              />
            </SettingGroup>

            {/* Il sottotitolo dice UNA volta quello che prima tre paragrafi
                ripetevano tre volte: cifrato, leggibile solo dal proprietario. */}
            <SettingGroup
              title={t('settings.privacy.onRelays.title')}
              subtitle={t('settings.privacy.onRelays.subtitle')}
            >
              <SettingRow
                title={t('settings.privacy.contacts.title')}
                description={syncContacts ? t('settings.privacy.contacts.synced') : t('settings.privacy.contacts.localOnly')}
                why={t('settings.privacy.contacts.why')}
                control={
                  <SettingSwitch
                    label={t('settings.privacy.contacts.switch')}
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
                title={t('settings.privacy.nicknames.title')}
                description={syncNicknames ? t('settings.privacy.nicknames.synced') : t('settings.privacy.nicknames.localOnly')}
                why={t('settings.privacy.nicknames.why')}
                control={
                  <SettingSwitch
                    label={t('settings.privacy.nicknames.switch')}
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
                title={t('settings.privacy.blocklist.title')}
                description={syncBlocks ? t('settings.privacy.blocklist.synced') : t('settings.privacy.blocklist.localOnly')}
                why={t('settings.privacy.blocklist.why')}
                control={
                  <SettingSwitch
                    label={t('settings.privacy.blocklist.switch')}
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

            <SettingGroup title={t('settings.privacy.deviceOnly.title')}>
              <SettingRow
                title={t('settings.privacy.preview.title')}
                description={
                  showConversationPreview
                    ? t('settings.privacy.preview.on')
                    : t('settings.privacy.preview.off')
                }
                exposes={showConversationPreview}
                control={
                  <SettingSwitch
                    label={t('settings.privacy.preview.title')}
                    checked={showConversationPreview}
                    onChange={setShowConversationPreview}
                  />
                }
              />

              {isRemoteLogin(loginMethod ?? 'generated') && (
                <SettingRow
                  title={t('settings.privacy.encryptRemote.title')}
                  description={
                    encryptAtRestRemote
                      ? t('settings.privacy.encryptRemote.on')
                      : t('settings.privacy.encryptRemote.off')
                  }
                  why={t('settings.privacy.encryptRemote.why')}
                  exposes={!encryptAtRestRemote}
                  control={
                    <SettingSwitch
                      label={t('settings.privacy.encryptRemote.title')}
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

              {/* FL-06 (audit 2026-09-21): l'opzione è ACCESA ma la chiave non si è
                  sbloccata (signer in timeout, relay muti). Prima si scriveva in
                  chiaro in silenzio, mentre questa schermata diceva "cifratura
                  attiva": la bugia peggiore, perché arriva a chi si è preso la briga
                  di accenderla. Ora le scritture restano IN CODA (nessun dato in
                  chiaro) e da qui si può ritentare o accettare esplicitamente il
                  chiaro per questa sessione. */}
              {encryptAtRestRemote && atRest.degradato && (
                <div className="mt-2 p-3 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/25">
                  <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                    {t('settings.privacy.atRestDegraded.title')}
                  </p>
                  <p className="mt-1 text-xs text-gray-700 dark:text-gray-300">
                    {t('settings.privacy.atRestDegraded.body')}
                  </p>
                  <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">
                    {t('settings.privacy.atRestDegraded.queued', { count: atRest.inCoda })}
                  </p>
                  {atRest.motivo && (
                    <p className="mt-1 text-[11px] text-gray-500 dark:text-gray-400">
                      {t('settings.privacy.atRestDegraded.reason', { reason: atRest.motivo })}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2 mt-2.5">
                    <button
                      type="button"
                      disabled={atRestRetry || !publicKey}
                      onClick={() => {
                        if (!publicKey) return
                        setAtRestRetry(true)
                        // Stessa entry point dell'avvio: idempotente, ritenta lo
                        // sblocco e alla riuscita fa partire la coda (keys.ts).
                        ensureRemoteDbKeyReady(publicKey, loginMethod ?? 'generated')
                          .catch((e) => console.debug('[at-rest] retry fallito:', e))
                          .finally(() => setAtRestRetry(false))
                      }}
                      className="px-3 py-1.5 text-xs rounded-xl bg-amber-500 text-white hover:bg-amber-600 transition-colors font-medium disabled:opacity-50"
                    >
                      {atRestRetry
                        ? t('settings.privacy.atRestDegraded.retrying')
                        : t('settings.privacy.atRestDegraded.retry')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        // Consenso ESPLICITO al chiaro: la coda va eseguita subito,
                        // perché da adesso le scritture in chiaro sono una scelta
                        // dell'utente e non un effetto collaterale.
                        useAtRestStore.getState().setPlaintextOptIn(true)
                        void flushDeferredWrites()
                      }}
                      className="px-3 py-1.5 text-xs rounded-xl bg-gray-100 dark:bg-amoled-elevated text-gray-600 dark:text-gray-300 hover:bg-gray-200 transition-colors"
                      title={t('settings.privacy.atRestDegraded.plaintextWhy')}
                    >
                      {t('settings.privacy.atRestDegraded.plaintext')}
                    </button>
                  </div>
                </div>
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
                title={t('settings.privacy.wipe.title')}
                description={t('settings.privacy.wipe.description')}
                why={t('settings.privacy.wipe.why')}
                control={
                  <button
                    type="button"
                    disabled={wipeInCorso}
                    onClick={async () => {
                      if (!confirm(t('settings.privacy.wipe.confirm'))) return
                      setWipeInCorso(true)
                      try {
                        await deleteAllData()
                        clearCallHistorySyncState()
                        if (publicKey) useConversationPrefsStore.getState().clearOwner(publicKey)
                        useChatStore.setState({ conversations: [], activeConversation: null, messages: {} })
                        useGroupStore.setState({
                          groups: [],
                          activeGroup: null,
                          groupMessages: {},
                          groupKeys: {},
                          joinRequests: {},
                          pendingGroupInvites: [],
                        })
                        useReactionStore.getState().reset()
                        revokeAllDecryptedMedia()
                        setWipeEsito({ chiave: 'settings.privacy.wipe.done' })
                      } catch (e) {
                        setWipeEsito(daErrore(e, 'settings.privacy.wipe.failed'))
                      } finally {
                        setWipeInCorso(false)
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium border border-red-300 dark:border-red-500/40 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 disabled:opacity-50 transition-colors"
                  >
                    {wipeInCorso ? t('settings.privacy.wipe.busy') : t('settings.delete')}
                  </button>
                }
              />
              {wipeEsito && (
                <p className="px-1 text-xs text-gray-500 dark:text-gray-400">{wipeEsito}</p>
              )}

              {/* I due precedenti riguardano il DISPOSITIVO. Questi riguardano
                  ciò che tiene l'OPERATORE, registro NIP-05, abbonamenti con i
                  riferimenti di pagamento, dispositivi push, che l'utente non
                  poteva né vedere né togliere: c'era solo un indirizzo email.
                  Sono GDPR Art. 20 e Art. 17. */}
              <SettingRow
                title={t('settings.privacy.export.title')}
                description={t('settings.privacy.export.description')}
                why={t('settings.privacy.export.why')}
                control={
                  <button
                    type="button"
                    disabled={accountBusy !== null}
                    onClick={async () => {
                      setAccountBusy('export'); setAccountEsito(null)
                      try {
                        const dati = await esportaAccount(loginMethod ?? 'generated')
                        scaricaJson(`flectos-export-${new Date().toISOString().slice(0, 10)}.json`, dati)
                        setAccountEsito({ chiave: 'settings.privacy.export.done' })
                      } catch (e) {
                        setAccountEsito(daErrore(e, 'settings.privacy.export.failed'))
                      } finally {
                        setAccountBusy(null)
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium border border-gray-300 dark:border-amoled-border text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-amoled-elevated disabled:opacity-50 transition-colors"
                  >
                    {accountBusy === 'export' ? t('settings.privacy.export.busy') : t('settings.privacy.export.button')}
                  </button>
                }
              />

              <SettingRow
                title={t('settings.privacy.accountDelete.title')}
                description={t('settings.privacy.accountDelete.description')}
                why={t('settings.privacy.accountDelete.why')}
                exposes={false}
                control={
                  <button
                    type="button"
                    disabled={accountBusy !== null}
                    onClick={async () => {
                      if (!confirm(t('settings.privacy.accountDelete.confirm'))) return
                      setAccountBusy('delete'); setAccountEsito(null)
                      try {
                        const esito = await eliminaAccount(loginMethod ?? 'generated')
                        scaricaJson(`flectos-final-copy-${new Date().toISOString().slice(0, 10)}.json`, esito.copia_finale)
                        const c = esito.cancellato
                        setAccountEsito(
                          { chiave: c.pulizia_fisica_bloccata ? 'settings.privacy.accountDelete.cleanupBlocked'
                            : c.pulizia_fisica==='pending' ? 'settings.privacy.accountDelete.cleanupPending'
                            : 'settings.privacy.accountDelete.done', vars: {
                            names: c.nip05_revocati,
                            subs: c.entitlements_rimossi,
                            files: c.blob_rimossi,
                            devices: c.push_rimossi,
                          } }
                        )
                      } catch (e) {
                        setAccountEsito(daErrore(e, 'settings.privacy.accountDelete.failed'))
                      } finally {
                        setAccountBusy(null)
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium border border-red-300 dark:border-red-500/40 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 disabled:opacity-50 transition-colors"
                  >
                    {accountBusy === 'delete' ? t('settings.privacy.wipe.busy') : t('settings.delete')}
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
              privacy, sono una funzione CHE HA impostazioni di privacy, come
              l'inbox sta in Rete. In Privacy erano cinque controlli più un form
              e un banner d'acquisto, l'unico elemento commerciale in una pagina
              fatta di protezioni. */}
          {settingsTab === 'chiamate' && <CallsSection />}

          {settingsTab === 'privacy' && <BlockedUsersSection />}
          {isDesktop() && settingsTab === 'privacy' && (
            <Suspense fallback={null}>
              <DesktopSettingsSection section="security" />
            </Suspense>
          )}

          {/* Sezione Media */}
          {settingsTab === 'spazio' && (
          <div className="border-t border-gray-100 dark:border-amoled-border pt-5">
            <SectionHead icon="image" label={t('settings.media.title')} />
            <div className="mb-4 pb-3 border-b border-gray-100 dark:border-amoled-border">
              <SettingRow
                title={t('settings.media.compress.title')}
                description={
                  compressPhotos
                    ? t('settings.media.compress.on')
                    : t('settings.media.compress.off')
                }
                control={
                  <SettingSwitch
                    label={t('settings.media.compress.switch')}
                    checked={compressPhotos}
                    onChange={setCompressPhotos}
                  />
                }
              />
            </div>
            {/* È l'unico posto dell'app dove qualcosa esce NON cifrato, e finora
                non era segnalato in alcun modo. Marcato solo quando il server è
                di terzi: chi se lo self-hosta carica comunque in chiaro, ma verso
                una macchina sua, chiamarla esposizione verso estranei sarebbe
                falso, e un marcatore che grida sempre smette di essere letto. */}
            <div className={`space-y-2 ${
              isThirdPartyUpload(uploadServer, getBackendOrigin())
                ? 'border-l-[3px] border-amber-500 pl-2.5 -ml-3.5 rounded-r-lg bg-gradient-to-r from-amber-50 to-transparent dark:from-amber-500/[0.07] py-2'
                : ''
            }`}>
              <label className="text-sm text-gray-700 dark:text-gray-300 flex items-center gap-2 flex-wrap">
                {t('settings.media.upload.label')}
                {isThirdPartyUpload(uploadServer, getBackendOrigin()) && (
                  <span className="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400">
                    {t('settings.exposes.badge')}
                  </span>
                )}
              </label>
              <p className="text-xs text-gray-500 dark:text-gray-400 -mt-1">
                <Trans k="settings.media.upload.note" code={Bold} />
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
                  className="flex-1 py-1.5 rounded-xl bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg text-sm font-medium hover:brightness-110 press-scale transition"
                >
                  {t('settings.save')}
                </button>
                <button
                  onClick={() => {
                    resetUploadServer()
                    setUploadServerInput(DEFAULT_UPLOAD_SERVER)
                  }}
                  className="flex-1 py-1.5 rounded-xl border border-gray-200 dark:border-amoled-border text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-amoled-elevated text-sm transition-colors"
                >
                  {t('settings.reset')}
                </button>
              </div>

              <label className="text-sm text-gray-700 dark:text-gray-300 block pt-3">
                {t('settings.media.blossom.label')}
              </label>
              <p className="text-xs text-gray-500 dark:text-gray-400 -mt-1">
                {t('settings.media.blossom.note')}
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
                  className="flex-1 py-1.5 rounded-xl bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg text-sm font-medium hover:brightness-110 press-scale transition"
                >
                  {t('settings.save')}
                </button>
                <button
                  onClick={() => {
                    resetBlossomServer()
                    setBlossomServerInput(DEFAULT_BLOSSOM_SERVER)
                  }}
                  className="flex-1 py-1.5 rounded-xl border border-gray-200 dark:border-amoled-border text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-amoled-elevated text-sm transition-colors"
                >
                  {t('settings.reset')}
                </button>
              </div>

              <div className="pt-3 space-y-2">
                <label className="text-sm text-gray-700 dark:text-gray-300 block">
                  {t('settings.media.blossom.fallbackLabel')}
                </label>
                <p className="text-xs text-gray-500 dark:text-gray-400 -mt-1">
                  {t('settings.media.blossom.fallbackNote')}
                </p>
                {blossomFallbackServers.length > 0 && (
                  <div className="space-y-1.5">
                    {blossomFallbackServers.map((srv) => (
                      <div key={srv} className="flex items-center justify-between gap-2 rounded-lg border border-gray-200 dark:border-amoled-border px-2.5 py-1.5 text-xs">
                        <span className="truncate text-gray-700 dark:text-gray-200 font-mono">{srv}</span>
                        <button
                          type="button"
                          onClick={() => removeBlossomFallbackServer(srv)}
                          className="text-red-500 hover:text-red-600 shrink-0"
                        >
                          {t('settings.media.blossom.fallbackRemove')}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                <div className="flex gap-2">
                  <input
                    type="url"
                    value={blossomFallbackInput}
                    onChange={(e) => { setBlossomFallbackInput(e.target.value); setBlossomListMsg(null) }}
                    placeholder={t('settings.media.blossom.fallbackPlaceholder')}
                    className="
                      flex-1 rounded-xl border border-gray-200 dark:border-amoled-border
                      px-3 py-1.5 text-sm
                      bg-white dark:bg-amoled-elevated
                      text-gray-900 dark:text-gray-100
                      placeholder:text-gray-400 dark:placeholder:text-gray-600
                      focus:outline-none focus:ring-2 focus:ring-primary
                    "
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const trimmed = blossomFallbackInput.trim().replace(/\/+$/, '')
                      if (!isSafePublicHttpsUrl(trimmed)) {
                        setBlossomListMsg({ chiave: 'settings.media.blossom.fallbackInvalid' })
                        return
                      }
                      addBlossomFallbackServer(trimmed)
                      setBlossomFallbackInput('')
                      setBlossomListMsg(null)
                    }}
                    className="px-3 py-1.5 rounded-xl border border-gray-200 dark:border-amoled-border text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-amoled-elevated transition-colors"
                  >
                    {t('settings.media.blossom.fallbackAdd')}
                  </button>
                </div>
                <label className="flex items-center justify-between gap-3 pt-1 text-xs text-gray-700 dark:text-gray-300">
                  <span>{t('settings.media.blossom.autoMirror')}</span>
                  <SettingSwitch
                    checked={blossomAutoMirror}
                    onChange={setBlossomAutoMirror}
                    label={t('settings.media.blossom.autoMirror')}
                  />
                </label>
                <button
                  type="button"
                  disabled={blossomListBusy}
                  onClick={() => void publishBlossomList([blossomServer, ...blossomFallbackServers])}
                  className="w-full py-1.5 rounded-xl border border-gray-200 dark:border-amoled-border text-xs font-medium text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-amoled-elevated disabled:opacity-50 transition-colors"
                >
                  {t('settings.media.blossom.publishList')}
                </button>
                {blossomListMsg && (
                  <p className="text-xs text-gray-500 dark:text-gray-400">{blossomListMsg}</p>
                )}
              </div>

              {/* Retention allegati chat: cartella /allegati del Drive */}
              <label className="text-sm text-gray-700 dark:text-gray-300 block pt-4">
                {t('settings.media.retention.label')}
              </label>
              <p className="text-xs text-gray-500 dark:text-gray-400 -mt-1">
                <Trans k="settings.media.retention.note" code={Bold} />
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
                <span className="text-sm text-gray-500 dark:text-gray-400">{t('settings.media.retention.days')}</span>
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                {[90, 180, 360, 0].map((d) => (
                  <button
                    key={d}
                    onClick={() => applyRetention(d)}
                    className={`px-3 py-1.5 rounded-full text-xs border transition-colors ${
                      attachmentRetentionDays === d
                        ? 'border-primary text-white bg-gradient-to-br from-primary to-primary-light'
                        : 'border-gray-200 dark:border-amoled-border text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-amoled-elevated'
                    }`}
                  >
                    {d === 0 ? t('settings.media.retention.never') : d}
                  </button>
                ))}
              </div>
              <p className="text-xs text-gray-500 dark:text-gray-400 pt-1">
                <Trans k="settings.media.retention.note2" code={Bold} />
              </p>
            </div>
          </div>
          )}

          {/* Sezione debug NIP-46: visibile solo con login bunker */}
          {settingsTab === 'info' && (
          <div className="space-y-5">

            {/* La lingua sta in cima a "Info" perché è una preferenza
                dell'utente, non un'informazione sull'account. È anche l'unica
                sezione già bilingue: le sue stringhe passano da `t()` dal
                primo giorno, perché un selettore di lingua che si legge solo
                in italiano non serve a chi l'italiano non lo legge. */}
            <LanguageSection />

            <SettingGroup title={t('settings.appearance.title')}>
              <SettingRow
                title={t('settings.appearance.chatPattern.title')}
                description={t('settings.appearance.chatPattern.desc')}
                control={
                  <SettingSwitch
                    label={t('settings.appearance.chatPattern.title')}
                    checked={chatBackgroundPattern}
                    onChange={setChatBackgroundPattern}
                  />
                }
              />
            </SettingGroup>

            <SettingGroup title={t('settings.identity.title')}>
              <SettingRow
                title={t('settings.identity.publicKey')}
                description={
                  <span className="font-mono break-all">
                    {publicKey ? nip19.npubEncode(publicKey) : '-'}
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
                    aria-label={t('settings.identity.copyPublicKey')}
                  >
                    <Icon name={npubCopiato ? 'check' : 'copy'} className="w-[18px] h-[18px]" />
                  </button>
                }
              />
              {publicKey && (
                <SettingRow
                  title={t('settings.identity.inviteLink.title')}
                  description={t('settings.identity.inviteLink.desc')}
                  control={
                    <button
                      type="button"
                      onClick={async () => {
                        const url = buildInviteUrl(publicKey)
                        if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
                          try {
                            await navigator.share({ title: 'Flectos', text: t('settings.identity.inviteLink.shareText'), url })
                            return
                          } catch {
                            /* user cancelled or share unsupported, fallback to copy */
                          }
                        }
                        if (await copyText(url)) {
                          setInvitoCopiato(true)
                          setTimeout(() => setInvitoCopiato(false), 2500)
                        }
                      }}
                      className="shrink-0 px-3 py-2 rounded-xl bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg text-xs font-medium hover:brightness-110 press-scale transition"
                    >
                      {invitoCopiato ? t('settings.identity.inviteLink.copied') : t('settings.identity.inviteLink.action')}
                    </button>
                  }
                />
              )}
              <SettingRow
                title={t('settings.identity.login.title')}
                description={
                  loginMethod === 'nip07'
                    ? t('settings.identity.login.nip07')
                    : loginMethod === 'nip46'
                    ? t('settings.identity.login.nip46')
                    : t('settings.identity.login.local')
                }
              />
            </SettingGroup>

            {/* Il rovescio della riga di postura: quella dice cosa esponi tu,
                questa dice cosa è protetto comunque, senza che tu debba
                configurare niente. In un'app che vive di fiducia, l'elenco delle
                garanzie vale quanto quello dei rischi. */}
            <SettingGroup
              title={t('settings.protected.title')}
              subtitle={t('settings.protected.subtitle')}
            >
              <SettingRow
                title={t('settings.protected.messages.title')}
                description={t('settings.protected.messages.body')}
              />
              <SettingRow
                title={t('settings.protected.attachments.title')}
                description={t('settings.protected.attachments.body')}
              />
              <SettingRow
                title={t('settings.protected.identity.title')}
                description={t('settings.protected.identity.body')}
              />
            </SettingGroup>
          </div>
          )}

          {settingsTab === 'info' && loginMethod === 'nip46' && (
            <div className="border-t border-gray-100 dark:border-amoled-border pt-5">
              <SectionHead icon="search" label={t('settings.nip46.title')} />
              <p className="text-xs text-gray-500 dark:text-gray-400 mb-3">
                {t('settings.nip46.note')}
              </p>
              <Nip46LogPanel />
            </div>
          )}

          {isDesktop() && settingsTab === 'info' && (
            <Suspense fallback={null}>
              <DesktopSettingsSection section="app" />
            </Suspense>
          )}

          {/* Sostieni il progetto */}
          {settingsTab === 'info' && (
          <div className="border-t border-gray-100 dark:border-amoled-border pt-5">
            <SectionHead icon="bolt" label={t('settings.support.title')} tone="warn" />
            <p className="text-xs text-gray-500 dark:text-gray-400 mb-3">
              {t('settings.support.body')}
            </p>
            <DonateButton className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg text-sm font-medium hover:brightness-110 press-scale transition">
              <Icon name="bolt" className="w-4 h-4" />
              {t('settings.support.button')}
            </DonateButton>
          </div>
          )}
          </div>

      </div>
    </Modal>
  )
}
