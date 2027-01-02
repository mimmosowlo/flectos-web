import { useState, useEffect, useRef } from 'react'
import { copyText, copySecretText } from '../../lib/clipboard'
import { qrToCanvas } from '../../lib/qr'
import { useNavigate } from 'react-router'
import { Modal } from '../ui/Modal'
import { ConfirmModal } from '../ui/ConfirmModal'
import { Icon } from '../ui/Icon'
import { Avatar } from '../ui/Avatar'
import { useAuthStore } from '../../store/authStore'
import { useThemeStore } from '../../store/themeStore'
import { useProfileStore } from '../../store/profileStore'
import { nip19 } from 'nostr-tools'
import { exportToNsec, importFromNsec } from '../../lib/crypto/keys'
import { enrollPasskey, clearPasskey, deletePasskeyBackup, hasPasskey, isPasskeySupported, revealPrivkeyWithPasskey } from '../../lib/auth/passkey'
import { getDesktopBridge } from '../../lib/desktop/bridge'
import { requestDesktopRevealKey } from '../../lib/desktop/revealKey'
import { AccountSwitcher } from './AccountSwitcher'
import { ProfileEditor } from './ProfileEditor'
import { useTranslation } from '../../i18n'
import { useMessaggio, daErrore } from '../../i18n/messaggio'
import { Trans } from '../../i18n/Trans'
import type { ReactNode } from 'react'

// Come disegnare i tratti marcati `[[...]]` di `Trans` (vedi `i18n/Trans.tsx`).
function Mono({ children }: { children: ReactNode }) {
  return <span className="font-mono">{children}</span>
}

interface Props {
  onClose: () => void
  // Se fornito, apre la registrazione/gestione NIP-05 come modale nell'app
  // (invece di navigare alla pagina /nip05 a tutto schermo).
  onOpenNip05?: () => void
}

// npub PUBBLICO della chiave AMMINISTRATIVA. Solo questa vede l'ingresso
// all'audit dei reminder inviati.
//
// NON è più lo stesso account che manda i promemoria, e NON va rimessa in sync
// con SERVICE_NPUB di components/nip05/Nip05Page.tsx: erano la stessa chiave, e
// il commento qui diceva di tenerle allineate. Sono due poteri diversi - 
// «revoca il nome di chiunque» e «firma i DM del servizio», e fino al
// 2026-09-11 stavano su una chiave sola, che era anche l'identità del dominio e
// viveva come secret su Cloudflare. Un solo secret compromesso valeva tutti e
// tre. Riallinearle rimetterebbe insieme ciò che è stato separato apposta.
//
// Vedi RUNBOOK-compromissione-chiavi.md fuori dal repo.
const ADMIN_NPUB = 'npub17zgwa7xn204g5jsrtvd2fu9avw0ytslj9ef6w65ymk47j7kxn42qk4k8xd'
const ADMIN_PUBKEY_HEX: string = (() => {
  try {
    const d = nip19.decode(ADMIN_NPUB)
    return d.type === 'npub' ? d.data : ''
  } catch {
    return ''
  }
})()

export function IdentityPanel({ onClose, onOpenNip05 }: Props) {
  const { t } = useTranslation()
  const { publicKey, hasKey, loginMethod, logout } = useAuthStore()
  const theme = useThemeStore((s) => s.theme)
  const navigate = useNavigate()
  const myProfile = useProfileStore((s) => (publicKey ? s.profiles[publicKey] : null))
  const [copied, setCopied] = useState<'npub' | 'nsec' | null>(null)
  const [showNsec, setShowNsec] = useState(false)
  const [nsec, setNsec] = useState<string | null>(null)
  const [showDesktopPinPrompt, setShowDesktopPinPrompt] = useState(false)
  const [desktopPin, setDesktopPin] = useState('')
  const [desktopPinBusy, setDesktopPinBusy] = useState(false)
  const [confirmLogout, setConfirmLogout] = useState(false)
  const [showEditor, setShowEditor] = useState(false)
  const [passkeyOn, setPasskeyOn] = useState(() => hasPasskey(publicKey))
  const [pkBusy, setPkBusy] = useState(false)
  const [confirmDisablePasskey, setConfirmDisablePasskey] = useState(false)
  const [enrollmentNsec, setEnrollmentNsec] = useState('')
  const [pkMsg, setPkMsg] = useMessaggio()
  const canvasRef = useRef<HTMLCanvasElement>(null)

  // Sblocco biometrico disponibile solo per le chiavi LOCALI (non NIP-07/NIP-46).
  const canUsePasskey = hasKey && isPasskeySupported() && (loginMethod === 'generated' || loginMethod === 'nsec')

  const enablePasskey = async () => {
    setPkBusy(true)
    setPkMsg(null)
    try {
      const suppliedKey = importFromNsec(enrollmentNsec.trim())
      await enrollPasskey(publicKey, loginMethod, suppliedKey)
      setPasskeyOn(true)
    } catch (e: unknown) {
      setPkMsg(daErrore(e, 'auth.identity.passkey.enableFailed'))
    } finally {
      setEnrollmentNsec('')
      setPkBusy(false)
    }
  }

  const disablePasskey = async () => {
    setPkBusy(true)
    setPkMsg(null)
    // Rimuove anche il backup NIP-78 dai relay (best-effort), così "Disabilita" vale su
    // tutti i dispositivi e non viene ripescato da un altro device sincronizzato.
    try {
      // Firma il tombstone/delete via worker (privkey mai nel main thread, #9).
      await deletePasskeyBackup(publicKey)
    } catch {
      // se la nsec non è recuperabile o i relay non rispondono, procedo comunque in locale
    }
    clearPasskey(publicKey)
    setPasskeyOn(false)
    setPkBusy(false)
  }

  const npub = publicKey ? nip19.npubEncode(publicKey) : ''

  // Solo la chiave amministrativa vede l'ingresso all'audit dei reminder. È solo
  // un gate di VISIBILITÀ (comodità): l'autorizzazione vera è lato server, che
  // richiede la pubkey in ADMIN_PUBKEYS (403 altrimenti).
  const isAdminAccount = !!publicKey && !!ADMIN_PUBKEY_HEX && publicKey === ADMIN_PUBKEY_HEX

  // Nome NIP-05 @flectos.com già registrato: lo mostriamo se presente nel
  // profilo e verificato. _@flectos.com (root) non è un nome scegliibile.
  const myFlectosName =
    myProfile?.nip05Verified &&
    myProfile.nip05 &&
    myProfile.nip05.toLowerCase().endsWith('@flectos.com') &&
    !myProfile.nip05.startsWith('_@')
      ? myProfile.nip05
      : null

  const goToNip05 = () => {
    // In-app: apri come modale (lo gestisce il parent). Fallback: route a tutto
    // schermo (es. se il pannello è usato fuori dal layout chat).
    if (onOpenNip05) {
      onOpenNip05()
      return
    }
    onClose()
    navigate('/nip05')
  }

  // Genera il QR code: codifica "nostr:npub1…" per compatibilità con client Nostr.
  // I colori si adattano al tema per evitare il box bianco su sfondo scuro.
  useEffect(() => {
    if (!npub || !canvasRef.current) return
    const isDark = theme === 'dark'
    // qrcode caricato on-demand: fuori dal chunk eager, generato solo
    // all'apertura del pannello (#12). Nessuna guardia di annullamento: il
    // canvas è catturato qui, e se il pannello si chiude nel frattempo si
    // disegna su un elemento staccato dal documento, invisibile e innocuo.
    void qrToCanvas(canvasRef.current, `nostr:${npub}`, {
      width: 200,
      margin: 2,
      color: {
        dark: isDark ? '#e2e8f0' : '#000000',
        light: isDark ? '#18181b' : '#ffffff',
      },
    })
  }, [npub, theme])

  const handleShowNsec = async () => {
    if (showNsec) { setShowNsec(false); setNsec(null); setShowDesktopPinPrompt(false); setDesktopPin(''); return }
    if (!hasKey) return
    if (!nsec) {
      const desktop = getDesktopBridge()
      if (desktop) {
        setPkMsg(null)
        const res = await requestDesktopRevealKey(desktop, publicKey)
        if (res.status === 'needs-pin') {
          setShowDesktopPinPrompt(true)
          setDesktopPin('')
          return
        }
        if (res.status !== 'revealed') {
          setPkMsg({ chiave: 'desktop.keychain.revealUnavailable' })
          return
        }
        setNsec(exportToNsec(res.hex))
        setShowNsec(true)
        return
      }
      // #9: la master key non è più estraibile dal worker condiviso. Per rivelarla
      // serve la re-auth col biometrico (passkey). Chi non ha una passkey l'ha già
      // salvata alla creazione (schermata che forza il salvataggio della nsec).
      if (!hasPasskey(publicKey)) {
        setPkMsg({ chiave: 'auth.identity.passkey.revealHint' })
        return
      }
      try {
        // L'unico punto che deve davvero vedere la nsec: l'utente ha chiesto di
        // mostrarla. Il login passa da `unlockWithPasskey*`, che non la espone.
        setNsec(exportToNsec(await revealPrivkeyWithPasskey(publicKey)))
      } catch {
        setPkMsg({ chiave: 'auth.identity.passkey.revealCancelled' })
        return
      }
    }
    setShowNsec(true)
  }

  const handleConfirmDesktopPinReveal = async () => {
    const desktop = getDesktopBridge()
    if (!desktop || !desktopPin || desktopPinBusy) return
    setDesktopPinBusy(true)
    setPkMsg(null)
    try {
      const res = await requestDesktopRevealKey(desktop, publicKey, desktopPin)
      if (res.status !== 'revealed') {
        if (res.status === 'rate-limited') {
          setPkMsg({ chiave: 'desktop.lock.rateLimited', vars: { seconds: res.seconds } })
        } else if (res.status === 'wrong-pin') {
          setPkMsg({ chiave: 'desktop.lock.wrongPin' })
        } else {
          setPkMsg({ chiave: 'desktop.keychain.revealUnavailable' })
        }
        return
      }
      setNsec(exportToNsec(res.hex))
      setDesktopPin('')
      setShowDesktopPinPrompt(false)
      setShowNsec(true)
    } finally {
      setDesktopPinBusy(false)
    }
  }

  const copy = async (text: string, type: 'npub' | 'nsec') => {
    const ok = type === 'nsec' ? await copySecretText(text) : await copyText(text)
    if (!ok) return
    setCopied(type)
    setTimeout(() => setCopied(null), 2000)
  }

  const downloadQr = () => {
    if (!canvasRef.current) return
    const a = document.createElement('a')
    a.href = canvasRef.current.toDataURL('image/png')
    a.download = 'flectos-npub-qr.png'
    a.click()
  }

  return (
    <>
    <Modal onClose={onClose} title={t('auth.identity.title')}>
      <div className="p-6 space-y-5">

        {/* Avatar + nome del profilo + modifica */}
        <div className="flex flex-col items-center gap-2 py-2">
          <Avatar
            pubkey={publicKey}
            picture={myProfile?.picture}
            name={myProfile?.display_name || myProfile?.name}
            size="lg"
          />
          {(myProfile?.display_name || myProfile?.name) && (
            <span className="text-sm font-semibold text-gray-900 dark:text-gray-100">
              {myProfile.display_name || myProfile.name}
            </span>
          )}
          <span className="text-xs text-gray-500 dark:text-gray-400">
            {t('auth.identity.loginVia', {
              method: loginMethod === 'generated'
                ? t('auth.identity.method.generated')
                : loginMethod === 'nsec'
                  ? t('auth.identity.method.nsec')
                  : loginMethod === 'nip46'
                    ? t('auth.identity.method.nip46')
                    : t('auth.identity.method.nip07'),
            })}
          </span>
          <button
            onClick={() => setShowEditor(true)}
            className="mt-1 inline-flex items-center gap-1.5 px-4 py-1.5 text-xs rounded-full bg-purple-100 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300 hover:bg-purple-200 dark:hover:bg-purple-900/60 transition-colors font-medium"
          >
            <Icon name="edit" className="w-3.5 h-3.5" />
            {t('auth.identity.edit')}
          </button>
        </div>

        {/* QR Code npub */}
        {npub && (
          <div className="flex flex-col items-center gap-2">
            <p className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide">
              {t('auth.identity.qrHint')}
            </p>
            <div className="rounded-xl overflow-hidden border border-gray-200 dark:border-amoled-border p-2 bg-white dark:bg-zinc-900">
              <canvas ref={canvasRef} />
            </div>
            <button
              onClick={downloadQr}
              className="inline-flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400 hover:text-purple-600 dark:hover:text-purple-400 transition-colors"
            >
              <Icon name="download" className="w-3.5 h-3.5" />
              {t('auth.identity.qrDownload')}
            </button>
          </div>
        )}

        {/* npub, da condividere */}
        <div className="space-y-1">
          <label className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide">
            {t('auth.identity.publicKey')}
          </label>
          <div className="flex gap-2">
            <code className="flex-1 bg-gray-50 dark:bg-amoled-elevated border border-gray-200 dark:border-amoled-border rounded-lg px-3 py-2 text-xs break-all text-gray-800 dark:text-gray-100">
              {npub}
            </code>
            <button
              onClick={() => copy(npub, 'npub')}
              className="shrink-0 inline-flex items-center justify-center px-3 py-2 bg-primary text-white text-xs rounded-lg hover:bg-primary-light transition-colors"
            >
              {copied === 'npub' ? <Icon name="check" className="w-4 h-4" /> : t('auth.copy')}
            </button>
          </div>
        </div>

        {/* Nome NIP-05 @flectos.com */}
        <div className="space-y-1">
          <label className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide">
            {t('auth.identity.nip05.label')}
          </label>
          {myFlectosName ? (
            <div className="space-y-2">
              <div className="flex items-center gap-2 rounded-lg border border-green-200 dark:border-green-900/40 bg-green-50 dark:bg-green-950/20 px-3 py-2">
                <span className="text-green-600 dark:text-green-400 shrink-0"><Icon name="check" className="w-4 h-4" /></span>
                <code className="flex-1 text-xs break-all text-green-800 dark:text-green-300">{myFlectosName}</code>
              </div>
              <button
                onClick={goToNip05}
                className="w-full py-2 touch:min-h-11 text-xs text-purple-600 dark:text-purple-400 border border-purple-200 dark:border-purple-800 rounded-xl hover:bg-purple-50 dark:hover:bg-purple-950/30 transition-colors"
              >
                {t('auth.identity.nip05.manage')}
              </button>
            </div>
          ) : (
            <div className="space-y-1.5">
              <button
                onClick={goToNip05}
                className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg rounded-xl text-sm font-medium hover:brightness-110 transition"
              >
                <Icon name="contacts" className="w-4 h-4" />
                {t('auth.identity.nip05.register')}
              </button>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                <Trans k="auth.identity.nip05.body" code={Mono} />
              </p>
            </div>
          )}
        </div>

        {/* nsec, solo se disponibile */}
        {hasKey && (
          <div className="space-y-1">
            <label className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide">
              {t('auth.identity.privateKey')}
            </label>
            <div className="flex gap-2">
              <code className="flex-1 bg-red-50 dark:bg-red-950/20 border border-red-200 dark:border-red-900/40 rounded-lg px-3 py-2 text-xs break-all text-red-800 dark:text-red-300">
                {showNsec && nsec ? nsec : '••••••••••••••••••••••••••••••••'}
              </code>
              <div className="flex flex-col gap-1">
                <button
                  onClick={handleShowNsec}
                  className="shrink-0 px-3 py-1 bg-gray-100 dark:bg-amoled-elevated text-gray-600 dark:text-gray-300 text-xs rounded-lg hover:bg-gray-200 dark:hover:bg-amoled-muted transition-colors"
                >
                  {showNsec ? t('auth.backup.hide') : t('auth.backup.show')}
                </button>
                {showNsec && nsec && (
                  <button
                    onClick={() => copy(nsec, 'nsec')}
                    className="shrink-0 inline-flex items-center justify-center px-3 py-1 bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-300 text-xs rounded-lg hover:bg-red-200 dark:hover:bg-red-900/50 transition-colors"
                  >
                    {copied === 'nsec' ? <Icon name="check" className="w-3.5 h-3.5" /> : t('auth.copy')}
                  </button>
                )}
              </div>
            </div>
            <p className="text-xs text-red-500 flex items-center gap-1.5"><Icon name="alert" className="w-3.5 h-3.5 shrink-0" /> {t('auth.identity.warnSave')}</p>
            {showDesktopPinPrompt && !showNsec && (
              <div className="rounded-lg border border-gray-200 dark:border-amoled-border bg-gray-50 dark:bg-amoled-elevated p-3 space-y-2">
                <label htmlFor="desktop-reveal-pin" className="block text-xs text-gray-700 dark:text-gray-300">
                  {t('desktop.keychain.revealPinPrompt')}
                </label>
                <div className="flex gap-2">
                  <input
                    id="desktop-reveal-pin"
                    type="password"
                    autoComplete="off"
                    value={desktopPin}
                    disabled={desktopPinBusy}
                    onChange={(e) => { setDesktopPin(e.target.value); setPkMsg(null) }}
                    onKeyDown={(e) => { if (e.key === 'Enter' && desktopPin && !desktopPinBusy) void handleConfirmDesktopPinReveal() }}
                    placeholder={t('desktop.lock.pinPlaceholder')}
                    className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-amoled-border bg-white dark:bg-amoled-surface text-xs text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-purple-500"
                  />
                  <button
                    type="button"
                    disabled={!desktopPin || desktopPinBusy}
                    onClick={() => void handleConfirmDesktopPinReveal()}
                    className="shrink-0 px-3 py-1.5 rounded-lg bg-primary text-white text-xs font-medium disabled:opacity-50"
                  >
                    {t('desktop.keychain.revealPinConfirm')}
                  </button>
                  <button
                    type="button"
                    onClick={() => { setShowDesktopPinPrompt(false); setDesktopPin(''); setPkMsg(null) }}
                    className="shrink-0 px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-amoled-border text-xs text-gray-600 dark:text-gray-300"
                  >
                    {t('desktop.common.cancel')}
                  </button>
                </div>
              </div>
            )}
            {pkMsg && !canUsePasskey && <p role="alert" className="text-xs text-red-500">{pkMsg}</p>}
          </div>
        )}

        {/* Sblocco biometrico (passkey / WebAuthn PRF), solo chiavi locali */}
        {canUsePasskey && (
          <div className="space-y-2">
            <label className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide">
              {t('auth.identity.passkey.label')}
            </label>
            {passkeyOn ? (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-green-200 dark:border-green-900/40 bg-green-50 dark:bg-green-950/20 px-3 py-2">
                <span className="text-xs text-green-700 dark:text-green-400 flex items-center gap-1.5"><Icon name="check" className="w-3.5 h-3.5 shrink-0" /> {t('auth.identity.passkey.on')}</span>
                <button
                  onClick={() => setConfirmDisablePasskey(true)}
                  disabled={pkBusy}
                  className="shrink-0 px-3 py-1 text-xs rounded-lg text-gray-500 dark:text-gray-400 hover:text-red-500 transition-colors disabled:opacity-50"
                >
                  {pkBusy ? '…' : t('auth.identity.passkey.disable')}
                </button>
              </div>
            ) : (
              <>
              <label htmlFor="passkey-enrollment-nsec" className="block text-xs text-gray-600 dark:text-gray-400">{t('auth.identity.passkey.secretLabel')}</label>
              <input id="passkey-enrollment-nsec" type="password" autoComplete="off" autoCapitalize="none" spellCheck={false}
                value={enrollmentNsec} onChange={(event) => setEnrollmentNsec(event.target.value)} disabled={pkBusy}
                placeholder="nsec1…" className="w-full rounded-lg border border-gray-200 dark:border-amoled-border bg-transparent px-3 py-2 text-sm" />
              <p className="text-xs text-gray-500 dark:text-gray-400">{t('auth.identity.passkey.secretHint')}</p>
              <button
                onClick={enablePasskey}
                disabled={pkBusy || !enrollmentNsec.trim()}
                className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg rounded-xl text-sm font-medium hover:brightness-110 transition disabled:opacity-60"
              >
                {pkBusy ? t('auth.identity.passkey.activating') : <><Icon name="fingerprint" className="w-4 h-4" /> {t('auth.identity.passkey.enable')}</>}
              </button>
              </>
            )}
            <p className="text-xs text-gray-500 dark:text-gray-400">
              {t('auth.identity.passkey.body')}
            </p>
            {/* Il testo diceva "su questo dispositivo", e non era tutta la
                verità: per poter entrare da un telefono nuovo con la sola
                passkey, la stessa chiave cifrata viene pubblicata sui tuoi
                relay come kind:30078. È inerte senza il biometrico, ma è un
                dato che esce dal dispositivo e che nessuno può garantire di
                ritirare, i relay non sono tenuti a onorare la richiesta di
                cancellazione NIP-09. Chi sceglie fra comodità e superficie
                esposta ha diritto di sapere che sta scegliendo. */}
            <p className="text-xs text-gray-500 dark:text-gray-400">
              {t('auth.identity.passkey.relays')}
            </p>
            {pkMsg && <p className="text-xs text-red-500">{pkMsg}</p>}
          </div>
        )}

        {/* Audit reminder NIP-05, solo per l'account di servizio */}
        {isAdminAccount && (
          <button
            onClick={() => { onClose(); navigate('/admin/reminders') }}
            className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 border border-purple-200 dark:border-purple-800 rounded-xl text-sm text-purple-600 dark:text-purple-400 hover:bg-purple-50 dark:hover:bg-purple-950/30 transition-colors"
          >
            <Icon name="bell" className="w-4 h-4" />
            {t('auth.identity.adminAudit')}
          </button>
        )}

        {/* Switch multi-account */}
        <div className="border-t border-gray-100 dark:border-amoled-border pt-4">
          <AccountSwitcher onClose={onClose} />
        </div>

        {/* Logout */}
        {confirmLogout ? (
          <div className="rounded-xl border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/20 p-4 space-y-3">
            <p className="text-sm font-medium text-red-700 dark:text-red-300">{t('auth.identity.logout.confirm')}</p>
            <ul className="text-xs text-red-600 dark:text-red-400 space-y-1 list-disc list-inside">
              <li>{t('auth.identity.logout.bullet1')}</li>
              <li>{t('auth.identity.logout.bullet2')}</li>
              <li>{t('auth.identity.logout.bullet3')}</li>
              <li>{t('auth.identity.logout.bullet4')}</li>
            </ul>
            <div className="flex gap-2 pt-1">
              <button
                onClick={() => { logout(); onClose() }}
                className="flex-1 py-2 rounded-xl bg-red-500 text-white text-sm font-medium hover:bg-red-600 active:bg-red-700 transition-colors"
              >
                {t('auth.identity.logout.button')}
              </button>
              <button
                onClick={() => setConfirmLogout(false)}
                className="flex-1 py-2 rounded-xl border border-gray-200 dark:border-amoled-border text-sm text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-amoled-elevated transition-colors"
              >
                {t('auth.identity.logout.cancel')}
              </button>
            </div>
          </div>
        ) : (
          <button
            onClick={() => setConfirmLogout(true)}
            className="w-full py-2.5 touch:min-h-11 border border-gray-200 dark:border-amoled-border rounded-xl text-sm text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-amoled-elevated transition-colors"
          >
            {t('auth.identity.logout.open')}
          </button>
        )}
      </div>
    </Modal>
    {showEditor && <ProfileEditor onClose={() => setShowEditor(false)} />}
    {confirmDisablePasskey && (
      <ConfirmModal
        title={t('ui.confirm.disablePasskey.title')}
        body={t('ui.confirm.disablePasskey.body')}
        confirmLabel={t('ui.confirm.disablePasskey.action')}
        cancelLabel={t('ui.confirm.cancel')}
        busy={pkBusy}
        onConfirm={() => {
          setConfirmDisablePasskey(false)
          void disablePasskey()
        }}
        onCancel={() => setConfirmDisablePasskey(false)}
      />
    )}
    </>
  )
}
