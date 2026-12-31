import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { copyText } from '../../lib/clipboard'
import { useNavigate } from 'react-router'
import { qrDataUrl } from '../../lib/qr'
import { useAuthStore } from '../../store/authStore'
import { useProfileStore } from '../../store/profileStore'
import { isRemoteLogin } from '../../lib/nostr/remoteSigner'
import { setProfileNip05, getProfileNip05 } from '../../lib/nostr/profilePublish'
import {
  type Tier,
  type ReservePayment,
  type MyName,
  normalizeName,
  validateNameClient,
  isReservedName,
  lookupActiveName,
  reserveName,
  renewName,
  revokeName,
  restoreName,
  listMyNames,
} from '../../lib/nostr/nip05Register'
import { pollNamePayment } from '../../lib/nostr/nip05PaymentPolling'
import { loadNip05Policy, type Nip05PolicyState } from '../../lib/nostr/nip05Policy'
import { NIP05_POLICY, selectableNip05Tiers } from '../../../shared/nip05Policy'
import { RinunciaRecesso } from '../ui/RinunciaRecesso'
import { Modal } from '../ui/Modal'
import { Icon } from '../ui/Icon'
import { LocaleSwitcher } from '../ui/LocaleSwitcher'
import { useTranslation, type TranslationKey } from '../../i18n'
import { useMessaggio, daErrore } from '../../i18n/messaggio'
import { Trans } from '../../i18n/Trans'
import brandIcon from '../../assets/brand-icon.webp'

const DOMAIN = 'flectos.com'
const INVOICE_TTL_SEC = 15 * 60
// npub PUBBLICO dell'account di servizio Flectos: è il mittente dei promemoria
// di scadenza (DM NIP-17). Documentarlo qui permette agli utenti di riconoscere
// i reminder legittimi e diffidare di eventuali imitazioni (anti-phishing).
const SERVICE_NPUB = 'npub192jvran3a7vvsvmzlschugz75hrnup6hhxg503llwaathnaw3w4qrmz4st'
const SUPPORT_EMAIL = 'support@flectos.com'

type Availability = 'idle' | 'checking' | 'free' | 'taken' | 'reserved'

// Flusso di pagamento unificato: una prenotazione (reserve) o un rinnovo (renew)
// condividono la stessa UI invoice+QR+polling. `deadline` = scadenza invoice;
// `wouldExpireAt` serve solo al renew per capire quando il pagamento è andato.
interface PaymentFlow {
  kind: 'reserve' | 'renew'
  name: string
  payment: ReservePayment
  deadline: number
  wouldExpireAt?: number | null
}

// Guscio della route pubblica /nip05. Il selettore di lingua sta in alto a
// destra, fuori dalla scheda: la pagina è la stessa per chi arriva da un
// risultato di ricerca in inglese, e deve poter passare all’italiano senza
// tornare indietro. Non è dentro la modale (`variant === 'modal'`): lì l’utente
// è già autenticato e la lingua si cambia dalle impostazioni.
//
// Il titolo della modale è il NOME DEL SERVIZIO (NIP-05 è termine di
// protocollo, GLOSSARIO §1): resta identico in entrambe le lingue.
function Shell({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation()
  return (
    <main className="h-full overflow-y-auto bg-gray-50 dark:bg-amoled-bg p-6">
      {/* Titolo della pagina per screen reader: i titoli visibili sono h2 per stato. */}
      <h1 className="sr-only">{t('nip05.title')}</h1>
      <div className="w-full max-w-md mx-auto flex items-center justify-end pb-3">
        <LocaleSwitcher />
      </div>
      <div className="flex justify-center">
        <div className="bg-white dark:bg-amoled-surface border border-gray-200/80 dark:border-purple-400/20 rounded-2xl shadow-modal-light dark:shadow-modal-dark w-full max-w-md p-6 space-y-5 motion-modal-in">
          {children}
        </div>
      </div>
    </main>
  )
}

type Nip05Variant = 'page' | 'modal'

// Come disegnare i tratti marcati `[[...]]` di `Trans` (vedi `i18n/Trans.tsx`).
// `Mono` per i frammenti tecnici (nome@dominio, email, indirizzo di servizio):
// niente `text-sm` come nella landing, che qui dentro un testo `text-xs`
// ingrandirebbe il frammento invece di allinearlo.
function Mono({ children }: { children: React.ReactNode }) {
  return <span className="font-mono">{children}</span>
}

function Strong({ children }: { children: React.ReactNode }) {
  return <span className="font-medium">{children}</span>
}

// Contenitore della pagina NIP-05: a tutto schermo (route pubblica /nip05) o
// come modale dentro l'app (overlay sulla chat, riusa il Modal condiviso). Il
// contenuto interno è identico; cambia solo l'involucro.
function Frame({
  variant,
  onClose,
  children,
}: {
  variant: Nip05Variant
  onClose: () => void
  children: React.ReactNode
}) {
  const { t } = useTranslation()
  if (variant === 'modal') {
    return (
      <Modal onClose={onClose} title={t('nip05.modal.title')}>
        <div className="p-6 space-y-5">{children}</div>
      </Modal>
    )
  }
  return <Shell>{children}</Shell>
}

// Sezione espandibile "Come funziona e termini", trasparenza sul servizio,
// postura privacy-first, e mittente ufficiale dei reminder. <details> nativo:
// accessibile da tastiera e screen reader senza stato React.
function InfoTerms() {
  const { t } = useTranslation()
  return (
    <details className="group rounded-xl border border-gray-200 dark:border-amoled-muted bg-gray-50 dark:bg-amoled-elevated px-3 py-2 text-xs text-gray-500 dark:text-gray-400 transition-colors hover:border-primary/30 dark:hover:border-purple-400/30">
      <summary className="flex items-center justify-between gap-2 cursor-pointer select-none list-none font-medium text-gray-600 dark:text-gray-300">
        <span>{t('nip05.info.summary')}</span>
        <Icon name="chevronDown" className="w-3.5 h-3.5 text-primary dark:text-purple-400 shrink-0 transition-transform duration-200 ease-out-expo group-open:rotate-180" />
      </summary>
      <div className="mt-2 space-y-2 leading-relaxed motion-banner-in">
        <p>
          <span className="font-medium text-gray-700 dark:text-gray-300">{t('nip05.info.whatLead')}</span>{' '}
          <Trans k="nip05.info.what" code={Mono} />
        </p>
        <p>
          <span className="font-medium text-gray-700 dark:text-gray-300">{t('nip05.info.paymentLead')}</span>{' '}
          {t('nip05.info.payment')}
        </p>
        <p>
          <span className="font-medium text-gray-700 dark:text-gray-300">{t('nip05.info.durationLead')}</span>{' '}
          {t('nip05.info.duration')}
        </p>
        <p>
          <span className="font-medium text-gray-700 dark:text-gray-300">{t('nip05.info.revokeLead')}</span>{' '}
          {t('nip05.info.revoke')}
        </p>
        <p>
          <span className="font-medium text-gray-700 dark:text-gray-300">{t('nip05.info.privacyLead')}</span>{' '}
          {t('nip05.info.privacy')}
        </p>
        <p>
          <span className="font-medium text-gray-700 dark:text-gray-300">{t('nip05.info.remindersLead')}</span>{' '}
          <Trans k="nip05.info.reminders" code={Strong} />
        </p>
        <p className="font-mono break-all text-purple-600 dark:text-purple-400">{SERVICE_NPUB}</p>
        <p>{t('nip05.info.distrust')}</p>
        <p className="text-gray-500 dark:text-gray-400">
          <Trans k="nip05.info.questions" vars={{ email: SUPPORT_EMAIL }} code={Mono} />
        </p>
      </div>
    </details>
  )
}

// La data è una DATA, non una frase: la formatta `Intl` nella lingua corrente
// (GLOSSARIO-i18n.md §4.4). Prima era fissa su `'it-IT'`, e in inglese avrebbe
// continuato a scrivere i mesi in italiano.
function fmtDate(sec: number, locale: string): string {
  return new Date(sec * 1000).toLocaleDateString(locale, { day: '2-digit', month: 'short', year: 'numeric' })
}

/** La firma di `t`: serve a passare il traduttore alle funzioni pure. */
type Traduttore = (key: TranslationKey, vars?: Record<string, string | number>) => string

// Etichetta umana per stato + scadenza di una entry posseduta.
//
// Riceve `t` e `locale` invece di leggerli dallo store: è una funzione pura
// chiamata durante il render, quindi il cambio di lingua la attraversa
// naturalmente. La data resta un VALORE formattato da `Intl`, non una frase
// montata a mano (GLOSSARIO §4.4).
function describeName(
  n: MyName,
  t: Traduttore,
  locale: string,
): { label: string; tone: 'good' | 'warn' | 'bad' | 'muted' } {
  switch (n.status) {
    case 'active':
      return n.tier === 'lifetime' || n.expires_at == null
        ? { label: t('nip05.state.active.lifetime'), tone: 'good' }
        : { label: t('nip05.state.active.expires', { date: fmtDate(n.expires_at, locale) }), tone: 'good' }
    case 'grace':
      return {
        label: n.grace_until
          ? t('nip05.state.grace.until', { date: fmtDate(n.grace_until, locale) })
          : t('nip05.state.grace'),
        tone: 'warn',
      }
    case 'pending': {
      const secsLeft = (n.reserved_until ?? 0) - Date.now() / 1000
      if (n.reserved_until && secsLeft > 0) {
        const mins = Math.max(1, Math.round(secsLeft / 60))
        return { label: t('nip05.state.pending.expires', { minutes: mins }), tone: 'muted' }
      }
      return { label: t('nip05.state.pending'), tone: 'muted' }
    }
    case 'revoked':
      return n.grace_until && n.grace_until > Date.now() / 1000
        ? { label: t('nip05.state.revoked.until', { date: fmtDate(n.grace_until, locale) }), tone: 'bad' }
        : { label: t('nip05.state.revoked'), tone: 'bad' }
    default:
      return { label: n.status, tone: 'muted' }
  }
}

// Etichetta e suggerimento di un tier: il PREZZO e la durata restano in
// `TIERS` (`nip05Register.ts`), qui si traduce solo ciò che si legge. La
// chiave si mappa per id e non per posizione: riordinare o rinominare le
// etichette italiane là dentro non rompe niente qui.
const TIER_LABEL: Record<Tier, TranslationKey> = {
  '1y': 'nip05.tier.1y',
  '5y': 'nip05.tier.5y',
  lifetime: 'nip05.tier.lifetime',
}

const TIER_HINT: Record<Tier, TranslationKey> = {
  '1y': 'nip05.tier.1y.hint',
  '5y': 'nip05.tier.5y.hint',
  lifetime: 'nip05.tier.lifetime.hint',
}

const TONE_CLASS: Record<'good' | 'warn' | 'bad' | 'muted', string> = {
  good: 'text-green-600 dark:text-green-400',
  warn: 'text-amber-600 dark:text-amber-400',
  bad: 'text-red-600 dark:text-red-400',
  muted: 'text-gray-500 dark:text-gray-400',
}

type Nip05PageProps = { variant?: Nip05Variant; onClose?: () => void }
export function Nip05Page(props: Nip05PageProps = {}) {
  const owner = useAuthStore(state => state.publicKey)
  return <IdentityNip05Page key={owner ?? ''} {...props} />
}

function IdentityNip05Page({ variant = 'page', onClose }: Nip05PageProps) {
  const navigate = useNavigate()
  const { t, locale } = useTranslation()
  const { isAuthenticated, publicKey, loginMethod, hasKey } = useAuthStore()

  // Chiusura: nel modale = onClose del parent; nella route = torna alla chat.
  const closeOrHome = onClose ?? (() => navigate('/', { replace: true }))

  const [rawName, setRawName] = useState('')
  // L'acquisto non parte senza la presa d'atto sul recesso: vedi RinunciaRecesso.
  const [rinuncia, setRinuncia] = useState(false)
  const [tier, setTier] = useState<Tier>('1y')
  const [policyState, setPolicyState] = useState<Nip05PolicyState>({ policy: NIP05_POLICY, source: 'embedded' })
  const tiers = useMemo(() => selectableNip05Tiers(policyState.policy), [policyState])
  const [availability, setAvailability] = useState<Availability>('idle')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useMessaggio()
  const [flow, setFlow] = useState<PaymentFlow | null>(null)
  const [qr, setQr] = useState<string | null>(null)
  const [activated, setActivated] = useState(false)
  const [expired, setExpired] = useState(false)
  const [ownershipMissing, setOwnershipMissing] = useState(false)
  const [invoiceCopied, setInvoiceCopied] = useState(false) // feedback "copiato" sull'invoice
  const checkSeq = useRef(0)
  const policySeq = useRef(0)
  const refreshPolicy = useCallback(async () => {
    const seq = ++policySeq.current
    const value = await loadNip05Policy()
    if (seq === policySeq.current) setPolicyState(value)
  }, [])

  // --- "I miei nomi" --------------------------------------------------------
  const [myNames, setMyNames] = useState<MyName[] | null>(null)
  const [namesLoading, setNamesLoading] = useState(false)
  const [namesError, setNamesError] = useMessaggio()
  const [renewFor, setRenewFor] = useState<string | null>(null) // nome in fase di scelta tier
  const [renewTier, setRenewTier] = useState<Tier>('1y')
  const [revokeFor, setRevokeFor] = useState<string | null>(null) // nome in conferma revoca
  const [nip05For, setNip05For] = useState<string | null>(null) // nome in conferma "usa come NIP-05"
  const [busyName, setBusyName] = useState<string | null>(null) // nome con un'azione in corso
  const [actionError, setActionError] = useMessaggio()
  const [actionNotice, setActionNotice] = useMessaggio()
  // nip05 attualmente dichiarato nel profilo (kind:0) dell'utente, per sapere
  // quale nome è già "indossato" come identità. Best-effort, fetchato una volta.
  const [currentNip05, setCurrentNip05] = useState<string | null>(null)

  useEffect(() => {
    void refreshPolicy()
    return () => { ++policySeq.current }
  }, [refreshPolicy])
  useEffect(() => {
    if (!tiers.some(info => info.id === tier)) setTier(tiers[0].id)
    if (!tiers.some(info => info.id === renewTier)) setRenewTier(tiers[0].id)
  }, [tiers, tier, renewTier])

  const name = normalizeName(rawName)
  const formatError = useMemo(() => (name ? validateNameClient(name, policyState.policy) : null), [name, policyState])
  const canSign = isRemoteLogin(loginMethod ?? 'generated') || hasKey

  const loadNames = useCallback(async () => {
    if (!loginMethod && !hasKey) return
    setNamesLoading(true)
    setNamesError(null)
    try {
      const list = await listMyNames(loginMethod ?? 'generated', { expectedPubkey: publicKey ?? undefined })
      setMyNames(list)
    } catch (e) {
      setNamesError(daErrore(e, 'nip05.error.loadNames'))
    } finally {
      setNamesLoading(false)
    }
  }, [loginMethod, hasKey, publicKey, t])

  // Carica la lista quando l'utente è loggato e la chiave è pronta (e non siamo
  // in un flusso di pagamento).
  useEffect(() => {
    if (isAuthenticated && canSign && !flow && myNames === null && !namesLoading) {
      void loadNames()
    }
  }, [isAuthenticated, canSign, flow, myNames, namesLoading, loadNames])

  // Carica una volta il nip05 dichiarato nel profilo (kind:0): serve a marcare
  // quale nome è già la tua identità. Riparte se cambi account (publicKey).
  useEffect(() => {
    if (!isAuthenticated || !publicKey) return
    let cancelled = false
    void getProfileNip05(publicKey).then((v) => {
      if (!cancelled) setCurrentNip05(v)
    })
    return () => {
      cancelled = true
    }
  }, [isAuthenticated, publicKey])

  // Controllo disponibilità con debounce: solo se il formato è valido.
  useEffect(() => {
    setError(null)
    const seq = ++checkSeq.current
    if (!name || formatError) {
      setAvailability('idle')
      return
    }
    // Riservato: feedback immediato, niente lookup (il server lo rifiuterebbe 409).
    if (isReservedName(name, policyState.policy)) {
      setAvailability('reserved')
      return
    }
    if (policyState.source !== 'network') { setAvailability('idle'); return }
    setAvailability('checking')
    const t = setTimeout(async () => {
      try {
        const pk = await lookupActiveName(name)
        if (seq !== checkSeq.current) return // risposta stantia: una più recente è in volo
        setAvailability(pk ? 'taken' : 'free')
      } catch {
        if (seq === checkSeq.current) setAvailability('idle')
      }
    }, 400)
    return () => clearTimeout(t)
  }, [name, formatError, policyState])

  const canSubmit =
    isAuthenticated &&
    canSign &&
    !!name &&
    !formatError &&
    availability !== 'taken' &&
    availability !== 'reserved' &&
    !submitting

  async function handleReserve() {
    // `rinuncia` anche QUI, non solo sul pulsante: un pulsante disabilitato e'
    // un aiuto visivo, non un vincolo. La dichiarazione sul recesso e' una
    // condizione dell'acquisto, e una condizione vive nella logica.
    if (!canSubmit || !rinuncia || !publicKey) return
    setSubmitting(true)
    setError(null)
    try {
      const r = await reserveName({ name, pubkey: publicKey, tier, loginMethod: loginMethod ?? 'generated' })
      setActivated(false)
      setExpired(false)
      setOwnershipMissing(false)
      setFlow({ kind: 'reserve', name: r.name, payment: r.payment, deadline: r.reserved_until })
    } catch (e) {
      setError(daErrore(e, 'nip05.error.reserve'))
    } finally {
      setSubmitting(false)
    }
  }

  async function handleRenew(target: string) {
    setBusyName(target)
    setActionError(null)
    try {
      const r = await renewName({ name: target, tier: renewTier, loginMethod: loginMethod ?? 'generated' })
      setRenewFor(null)
      if (r.settled === true) {
        setFlow(null)
        await loadNames()
        setActionNotice({ chiave: 'nip05.notice.renewed', vars: { name: target, domain: DOMAIN } })
        return
      }
      setActivated(false)
      setExpired(false)
      setOwnershipMissing(false)
      setFlow({
        kind: 'renew',
        name: r.name,
        payment: r.payment,
        deadline: r.reserved_until ?? Math.floor(Date.now() / 1000) + INVOICE_TTL_SEC,
        wouldExpireAt: r.would_expire_at,
      })
    } catch (e) {
      setActionError(daErrore(e, 'nip05.error.renew'))
    } finally {
      setBusyName(null)
    }
  }

  async function handleRevoke(target: string) {
    setBusyName(target)
    setActionError(null)
    try {
      await revokeName({ name: target, loginMethod: loginMethod ?? 'generated' })
      setRevokeFor(null)
      await loadNames()
    } catch (e) {
      setActionError(daErrore(e, 'nip05.error.revoke'))
    } finally {
      setBusyName(null)
    }
  }

  async function handleRestore(target: string) {
    setBusyName(target)
    setActionError(null)
    setActionNotice(null)
    try {
      await restoreName({ name: target, loginMethod: loginMethod ?? 'generated' })
      await loadNames()
      setActionNotice({ chiave: 'nip05.notice.restored', vars: { name: target, domain: DOMAIN } })
    } catch (e) {
      setActionError(daErrore(e, 'nip05.error.restore'))
    } finally {
      setBusyName(null)
    }
  }

  async function handleSetNip05(target: string) {
    if (!publicKey) return
    setBusyName(target)
    setActionError(null)
    setActionNotice(null)
    try {
      const full = `${target}@${DOMAIN}`
      const meta = await setProfileNip05({ pubkey: publicKey, nip05: full, loginMethod: loginMethod ?? 'generated' })
      setCurrentNip05(full)
      // Aggiorna il profileStore così "La mia identità" lo riflette subito. È
      // verificato per costruzione: il nome è registrato → il .well-known risolve.
      const store = useProfileStore.getState()
      const cur = store.getProfile(publicKey)
      store.setProfile({
        ...(cur ?? {}),
        pubkey: publicKey,
        name: typeof meta.name === 'string' ? meta.name : cur?.name,
        display_name: typeof meta.display_name === 'string' ? meta.display_name : cur?.display_name,
        picture: typeof meta.picture === 'string' ? meta.picture : cur?.picture,
        about: typeof meta.about === 'string' ? meta.about : cur?.about,
        nip05: full,
        nip05Verified: true,
        fetchedAt: Math.floor(Date.now() / 1000),
      })
      setNip05For(null)
      setActionNotice({ chiave: 'nip05.notice.set', vars: { name: target, domain: DOMAIN } })
    } catch (e) {
      setActionError(daErrore(e, 'nip05.error.setNip05'))
    } finally {
      setBusyName(null)
    }
  }

  const bolt11 = flow?.payment.bolt11 ?? null

  // The public endpoint does not prove ownership. Serial polling confirms the
  // signed owner list and the renewal target, and stops at the invoice deadline.
  useEffect(() => {
    if (!flow || !bolt11 || activated || expired || !publicKey) return
    let current = true
    setQr(null)
    void qrDataUrl(bolt11.toUpperCase()).then(value => { if (current) setQr(value) }).catch(() => { if (current) setQr(null) })
    const stop = pollNamePayment({
      flow, owner: publicKey, loginMethod: loginMethod ?? 'generated',
      isCurrent: () => current && useAuthStore.getState().publicKey === publicKey,
      onActivated: () => setActivated(true),
      onExpired: () => setExpired(true),
      onOwnershipChecked: owned => setOwnershipMissing(!owned),
    })
    return () => { current = false; stop() }
  }, [flow, bolt11, activated, expired, publicKey, loginMethod])

  // Chiude il flusso e torna alla gestione (ricaricando la lista aggiornata).
  function backToManage() {
    setFlow(null)
    setQr(null)
    setActivated(false)
    setExpired(false)
    setOwnershipMissing(false)
    void loadNames()
  }

  // --- esito: pagamento confermato (attivato / rinnovato) -------------------
  if (flow && activated) {
    const renewed = flow.kind === 'renew'
    return (
      <Frame variant={variant} onClose={closeOrHome}>
        <div className="w-14 h-14 rounded-full bg-green-100 dark:bg-green-900/30 flex items-center justify-center mx-auto motion-pop-in ring-4 ring-emerald-500/15 dark:ring-emerald-400/15">
          <span className="text-green-600 dark:text-green-400"><Icon name="check" className="w-7 h-7" /></span>
        </div>
        <div className="text-center space-y-1">
          <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
            {renewed ? t('nip05.done.renewed') : t('nip05.done.activated')}
          </h2>
          <p className="text-purple-600 dark:text-purple-400 font-mono text-sm break-all">
            {flow.name}@{DOMAIN}
          </p>
          <p className="text-sm text-gray-500 dark:text-gray-400">
            {renewed ? t('nip05.done.renewedBody') : t('nip05.done.activatedBody')}
          </p>
        </div>
        <button
          onClick={() => (isAuthenticated ? backToManage() : navigate('/login', { replace: true }))}
          className="w-full py-2.5 touch:min-h-11 bg-gradient-to-br from-primary to-primary-light hover:brightness-110 text-white shadow-violet-sm dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg rounded-xl text-sm font-semibold press-scale transition-all"
        >
          {isAuthenticated ? t('nip05.done.myNames') : t('nip05.activated.signIn')}
        </button>
      </Frame>
    )
  }

  // --- esito: invoice da pagare (reserve o renew) --------------------------
  if (flow) {
    const mins = Math.max(0, Math.round((flow.deadline - Date.now() / 1000) / 60))
    const renewing = flow.kind === 'renew'
    return (
      <Frame variant={variant} onClose={closeOrHome}>
        <div className="text-center space-y-1">
          <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
            {renewing ? t('nip05.pay.renewTitle') : t('nip05.pay.title')}
          </h2>
          <p className="text-purple-600 dark:text-purple-400 font-mono text-sm break-all">
            {flow.name}@{DOMAIN}
          </p>
        </div>

        {ownershipMissing && !expired && <p role="status" className="text-sm text-amber-700 dark:text-amber-300 text-center">{t('nip05.pay.ownershipMissing')}</p>}
        {expired ? (
          <p role="status" className="text-sm text-amber-700 dark:text-amber-300 text-center">{t('nip05.pay.expired')}</p>
        ) : bolt11 ? (
          <>
            <p className="text-sm text-gray-500 dark:text-gray-400 text-center">
              <Trans
                k="nip05.pay.invoice"
                vars={{
                  // Senza importo il tratto marcato resta vuoto: il marcatore
                  // `[[]]` non esiste e viene stampato com’è, quindi la marca
                  // va fuori solo quando c’è davvero qualcosa da mostrare.
                  amount: flow.payment.amount_sat
                    ? `(${flow.payment.amount_sat.toLocaleString()} sat)`
                    : '',
                }}
                code={Mono}
              />
              {t(renewing ? 'nip05.pay.extend' : 'nip05.pay.activate')}
            </p>
            {qr && (
              <a
                href={`lightning:${bolt11}`}
                aria-label={t('nip05.pay.qrAria')}
                className="block w-fit mx-auto rounded-xl border border-gray-200/80 dark:border-purple-400/25 shadow-md overflow-hidden motion-pop-in focus:outline-none focus:ring-2 focus:ring-purple-500"
              >
                <img src={qr} alt={t('nip05.pay.qrAlt')} className="w-56 h-56 bg-white p-2" />
              </a>
            )}
            <p className="text-[11px] text-center text-gray-500 dark:text-gray-400">
              {t('nip05.pay.tapQr')}
            </p>
            <button
              onClick={async () => {
                try {
                  if (await copyText(bolt11)) {
                    setInvoiceCopied(true)
                    setTimeout(() => setInvoiceCopied(false), 2000)
                  }
                } catch {
                  /* clipboard non disponibile */
                }
              }}
              aria-live="polite"
              className={`w-full py-2 touch:min-h-11 rounded-xl text-xs font-mono break-all press-scale transition-colors ${
                invoiceCopied
                  ? 'bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-300'
                  : 'bg-gray-100 dark:bg-amoled-elevated text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-amoled-muted'
              }`}
            >
              {invoiceCopied ? (
                <span className="not-italic font-sans font-medium inline-flex items-center gap-1.5 motion-pop-in"><Icon name="check" className="w-4 h-4" /> {t('nip05.pay.copied')}</span>
              ) : (
                <>
                  {bolt11.slice(0, 28)}… <span className="not-italic">{t('nip05.pay.copy')}</span>
                </>
              )}
            </button>
            <div className="flex items-center justify-center gap-2 text-sm text-gray-500 dark:text-gray-400">
              <div className="w-4 h-4 border-2 border-purple-600 border-t-transparent rounded-full animate-spin" aria-hidden="true" />
              <span>{t('nip05.pay.waiting', { minutes: mins })}</span>
            </div>
          </>
        ) : (
          <div className="rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800/40 p-3 text-sm text-amber-800 dark:text-amber-300 space-y-1">
            <p>
              <Trans
                k={renewing ? 'nip05.pay.pendingRenew' : 'nip05.pay.pendingReserve'}
                vars={{ minutes: mins }}
                code={Strong}
              />
            </p>
            <p className="text-xs opacity-80">
              {t('nip05.pay.inactive')}
            </p>
          </div>
        )}

        <button
          onClick={() => (isAuthenticated ? backToManage() : navigate('/login', { replace: true }))}
          className="w-full py-2 touch:min-h-11 text-xs text-gray-500 dark:text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition-colors"
        >
          {isAuthenticated ? t('nip05.pay.cancelToNames') : t('nip05.pay.cancelToApp')}
        </button>
      </Frame>
    )
  }

  // --- non autenticato ------------------------------------------------------
  if (!isAuthenticated) {
    return (
      <Frame variant={variant} onClose={closeOrHome}>
        <img src={brandIcon} alt="Flectos" className="w-10 h-10 mx-auto rounded-xl ring-1 ring-purple-500/25" />
        <div className="text-center space-y-1">
          <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
            {t('nip05.title')}
          </h2>
          <p className="text-sm text-gray-500 dark:text-gray-400">
            <Trans k="nip05.activated" code={Mono} />
          </p>
        </div>
        <button
          onClick={() => navigate('/login')}
          className="w-full py-2.5 touch:min-h-11 bg-gradient-to-br from-primary to-primary-light hover:brightness-110 text-white shadow-violet-sm dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg rounded-xl text-sm font-semibold press-scale transition-all"
        >
          {t('nip05.activated.signIn')}
        </button>
        <InfoTerms />
      </Frame>
    )
  }

  // --- autenticato: i miei nomi + form di registrazione ---------------------
  // Mostriamo tutte le entry possedute, revocate incluse (storico/trasparenza).
  const manageableNames = myNames ?? []

  return (
    <Frame variant={variant} onClose={closeOrHome}>
      <div className="text-center space-y-1">
        <img src={brandIcon} alt="Flectos" className="w-10 h-10 mx-auto rounded-xl ring-1 ring-purple-500/25" />
        <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
          {t('nip05.title')}
        </h2>
        <p className="text-sm text-gray-500 dark:text-gray-400">
          <Trans
            k="nip05.chooseName"
            vars={{ domain: DOMAIN }}
            code={Mono}
          />
        </p>
      </div>

      {/* ---- pannello "I miei nomi" ---- */}
      {(namesLoading || namesError || manageableNames.length > 0) && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-sm font-medium text-gray-700 dark:text-gray-300">{t('nip05.names.title')}</label>
            <button
              onClick={() => void loadNames()}
              disabled={namesLoading}
              className="text-xs text-gray-500 dark:text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 disabled:opacity-50"
            >
              {namesLoading ? t('nip05.names.refreshing') : t('nip05.names.refresh')}
            </button>
          </div>

          {namesError && (
            <p role="alert" className="text-xs text-red-600 dark:text-red-400">
              {namesError}
            </p>
          )}
          {actionError && (
            <p role="alert" className="text-xs text-red-600 dark:text-red-400">
              {actionError}
            </p>
          )}
          {actionNotice && (
            <p role="status" aria-live="polite" className="text-xs text-green-600 dark:text-green-400 motion-banner-in">
              {actionNotice}
            </p>
          )}

          <div className="space-y-2">
            {namesLoading &&
              manageableNames.length === 0 &&
              [0, 1].map((i) => (
                <div
                  key={`sk-${i}`}
                  className="rounded-xl border border-gray-200 dark:border-amoled-muted bg-gray-50 dark:bg-amoled-elevated p-3 space-y-2"
                  aria-hidden="true"
                >
                  <div className="h-3.5 w-2/3 rounded flectos-skeleton" />
                  <div className="h-3 w-1/3 rounded flectos-skeleton" />
                  <div className="h-7 w-full rounded-lg flectos-skeleton" />
                </div>
              ))}
            {manageableNames.map((n) => {
              const d = describeName(n, t, locale)
              // I lifetime non si rinnovano (sono già permanenti): mostrano solo Revoca.
              const renewable = (n.status === 'active' || n.status === 'grace') && n.tier !== 'lifetime'
              const revocable = n.status !== 'revoked'
              const fullName = `${n.name}@${DOMAIN}`
              const isCurrentNip05 = currentNip05?.toLowerCase() === fullName.toLowerCase()
              // Solo un nome ATTIVO ha senso "indossarlo" come identità (non
              // pending/grace/revoked) e solo se non è già quello dichiarato.
              const canSetNip05 = n.status === 'active' && !isCurrentNip05
              // Revocato ma ancora nella finestra di reclaim → ripristinabile gratis.
              const restorable = n.status === 'revoked' && !!n.grace_until && n.grace_until > Date.now() / 1000
              const rowBusy = busyName === n.name
              return (
                <div
                  key={n.name}
                  className="rounded-xl border border-gray-200 dark:border-amoled-muted bg-gray-50 dark:bg-amoled-elevated p-3 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-sm text-gray-900 dark:text-gray-100 break-all">
                      {n.name}@{DOMAIN}
                    </span>
                  </div>
                  <p className={`text-xs ${TONE_CLASS[d.tone]}`}>{d.label}</p>
                  {isCurrentNip05 && (
                    <p className="text-[11px] text-purple-600 dark:text-purple-400">{t('nip05.current')}</p>
                  )}
                  {n.status === 'pending' && (
                    <p className="text-[10px] text-gray-500 dark:text-gray-400">
                      {t('nip05.pending.hint')}
                    </p>
                  )}

                  {/* azioni o sotto-pannelli (rinnovo / revoca / usa-come-NIP-05) */}
                  {renewFor === n.name ? (
                    <div className="space-y-2 pt-1 motion-banner-in">
                      <div className="grid grid-cols-3 gap-1.5">
                        {tiers.map((tier) => (
                          <button
                            key={tier.id}
                            type="button"
                            onClick={() => setRenewTier(tier.id)}
                            className={`rounded-lg border px-1 py-1.5 text-center press-scale transition-all duration-150 ${
                              renewTier === tier.id
                                ? 'border-primary dark:border-purple-400 bg-primary/10 dark:bg-purple-500/15 shadow-violet-sm'
                                : 'border-gray-200 dark:border-amoled-muted hover:border-primary/40 dark:hover:border-purple-400/35 hover:bg-white dark:hover:bg-amoled-surface'
                            }`}
                          >
                            <span className="block text-xs font-medium text-gray-900 dark:text-gray-100">
                              {t(TIER_LABEL[tier.id])}
                            </span>
                            <span className="block text-[10px] font-medium text-purple-600 dark:text-purple-400">
                              {t('nip05.sats', { amount: tier.priceSat.toLocaleString() })}
                            </span>
                          </button>
                        ))}
                      </div>
                      <div className="flex gap-2">
                        <button
                          onClick={() => handleRenew(n.name)}
                          disabled={rowBusy}
                          className="flex-1 py-1.5 bg-purple-600 text-white rounded-lg text-xs font-medium hover:bg-purple-700 press-scale transition-all disabled:opacity-50 flex items-center justify-center gap-1.5"
                        >
                          {rowBusy && (
                            <span className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin" aria-hidden="true" />
                          )}
                          {t('nip05.action.generateInvoice')}
                        </button>
                        <button
                          onClick={() => setRenewFor(null)}
                          disabled={rowBusy}
                          className="px-3 py-1.5 text-xs text-gray-500 dark:text-gray-400 hover:text-gray-700 disabled:opacity-50"
                        >
                          {t('nip05.action.cancel')}
                        </button>
                      </div>
                    </div>
                  ) : revokeFor === n.name ? (
                    <div className="space-y-2 pt-1 motion-banner-in">
                      <p className="text-xs text-gray-600 dark:text-gray-400">
                        <Trans
                          k="nip05.revoke.confirm"
                          vars={{ name: n.name, domain: DOMAIN }}
                          code={Mono}
                        />
                      </p>
                      <div className="flex gap-2">
                        <button
                          onClick={() => handleRevoke(n.name)}
                          disabled={rowBusy}
                          className="flex-1 py-1.5 bg-red-600 text-white rounded-lg text-xs font-medium hover:bg-red-700 press-scale transition-all disabled:opacity-50 flex items-center justify-center gap-1.5"
                        >
                          {rowBusy && (
                            <span className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin" aria-hidden="true" />
                          )}
                          {t('nip05.action.confirmRevoke')}
                        </button>
                        <button
                          onClick={() => setRevokeFor(null)}
                          disabled={rowBusy}
                          className="px-3 py-1.5 text-xs text-gray-500 dark:text-gray-400 hover:text-gray-700 disabled:opacity-50"
                        >
                          {t('nip05.action.cancel')}
                        </button>
                      </div>
                    </div>
                  ) : nip05For === n.name ? (
                    <div className="space-y-2 pt-1 motion-banner-in">
                      <p className="text-xs text-gray-600 dark:text-gray-400">
                        <Trans
                          k="nip05.setNip05.confirm"
                          vars={{ name: n.name, domain: DOMAIN }}
                          code={Mono}
                        />
                      </p>
                      <div className="flex gap-2">
                        <button
                          onClick={() => handleSetNip05(n.name)}
                          disabled={rowBusy}
                          className="flex-1 py-1.5 bg-purple-600 text-white rounded-lg text-xs font-medium hover:bg-purple-700 press-scale transition-all disabled:opacity-50 flex items-center justify-center gap-1.5"
                        >
                          {rowBusy && (
                            <span className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin" aria-hidden="true" />
                          )}
                          {t('nip05.action.confirm')}
                        </button>
                        <button
                          onClick={() => setNip05For(null)}
                          disabled={rowBusy}
                          className="px-3 py-1.5 text-xs text-gray-500 dark:text-gray-400 hover:text-gray-700 disabled:opacity-50"
                        >
                          {t('nip05.action.cancel')}
                        </button>
                      </div>
                    </div>
                  ) : (
                    (restorable || canSetNip05 || renewable || revocable) && (
                      <div className="space-y-2 pt-0.5">
                        {restorable && (
                          <button
                            onClick={() => handleRestore(n.name)}
                            disabled={rowBusy}
                            className="w-full py-1.5 bg-purple-600 text-white rounded-lg text-xs font-medium hover:bg-purple-700 press-scale transition-all disabled:opacity-50 flex items-center justify-center gap-1.5"
                          >
                            {rowBusy && (
                              <span className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin" aria-hidden="true" />
                            )}
                            {t('nip05.action.restore')}
                          </button>
                        )}
                        {canSetNip05 && (
                          <button
                            onClick={() => {
                              setActionError(null)
                              setActionNotice(null)
                              setRenewFor(null)
                              setRevokeFor(null)
                              setNip05For(n.name)
                            }}
                            className="w-full py-1.5 border border-purple-500 text-purple-600 dark:text-purple-400 rounded-lg text-xs font-medium hover:bg-purple-50 dark:hover:bg-purple-900/20 press-scale transition-all"
                          >
                            {t('nip05.action.setNip05')}
                          </button>
                        )}
                        {(renewable || revocable) && (
                          <div className="flex gap-2">
                            {renewable && (
                              <button
                                onClick={() => {
                                  setActionError(null)
                                  setActionNotice(null)
                                  setRevokeFor(null)
                                  setNip05For(null)
                                  setRenewTier((n.tier as Tier) ?? '1y')
                                  setRenewFor(n.name)
                                }}
                                className="flex-1 py-1.5 border border-purple-500 text-purple-600 dark:text-purple-400 rounded-lg text-xs font-medium hover:bg-purple-50 dark:hover:bg-purple-900/20 press-scale transition-all"
                              >
                                {t('nip05.action.renew')}
                              </button>
                            )}
                            {revocable && (
                              <button
                                onClick={() => {
                                  setActionError(null)
                                  setActionNotice(null)
                                  setRenewFor(null)
                                  setNip05For(null)
                                  setRevokeFor(n.name)
                                }}
                                className="flex-1 py-1.5 border border-gray-200 dark:border-amoled-muted text-gray-500 dark:text-gray-400 rounded-lg text-xs font-medium hover:bg-white dark:hover:bg-amoled-surface press-scale transition-all"
                              >
                                {t('nip05.action.revoke')}
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )
                  )}
                </div>
              )
            })}
          </div>

          <div className="border-t border-gray-100 dark:border-amoled-muted pt-1" />
        </div>
      )}

      <div className="space-y-2">
        <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
          {manageableNames.length > 0 ? t('nip05.anotherName.label') : t('nip05.name.label')}
        </label>
        <div className="flex items-center rounded-xl border border-gray-200 dark:border-amoled-muted bg-gray-50 dark:bg-amoled-elevated overflow-hidden transition-all focus-within:border-primary dark:focus-within:border-purple-400 focus-within:ring-2 focus-within:ring-primary/15 dark:focus-within:ring-purple-400/20">
          <input
            value={rawName}
            onChange={(e) => setRawName(e.target.value)}
            placeholder={t('nip05.name.placeholder')}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent px-3 py-2.5 text-sm text-gray-900 dark:text-gray-100 outline-none"
          />
          <span className="shrink-0 px-3 py-2.5 text-sm text-gray-500 dark:text-gray-400 font-mono select-none whitespace-nowrap">
            @{DOMAIN}
          </span>
        </div>

        {/* stato: errore formato / disponibilità */}
        <div className="min-h-[1.25rem] text-xs">
          {formatError ? (
            <span key="err" className="block text-red-600 dark:text-red-400 motion-banner-in">{formatError}</span>
          ) : availability === 'checking' ? (
            <span key="checking" className="block text-gray-500 dark:text-gray-400 motion-banner-in">{t('nip05.status.checking')}</span>
          ) : availability === 'reserved' ? (
            <span key="reserved" className="block text-red-600 dark:text-red-400 motion-banner-in">{t('nip05.status.reserved')}</span>
          ) : availability === 'taken' ? (
            <span key="taken" className="block text-red-600 dark:text-red-400 motion-banner-in">{t('nip05.status.taken')}</span>
          ) : availability === 'free' && name ? (
            <span key={`free-${name}`} className="inline-flex items-center gap-1 text-green-600 dark:text-green-400 motion-banner-in">
              <Icon name="check" className="w-3.5 h-3.5 shrink-0 motion-pop-in" />
              {t('nip05.status.free')}
            </span>
          ) : null}
        </div>
      </div>

      <div className="space-y-2">
        <label className="text-sm font-medium text-gray-700 dark:text-gray-300">{t('nip05.duration.label')}</label>
        {policyState.source !== 'network' && (
          <div role="status" className="text-xs text-amber-700 dark:text-amber-400">
            <p>{t('nip05.policy.fallback', { version: policyState.policy.version })}</p>
            <button type="button" className="underline" onClick={() => void refreshPolicy()}>{t('nip05.policy.refresh')}</button>
          </div>
        )}
        <div className="grid grid-cols-3 gap-2">
          {tiers.map((info) => (
            <button
              key={info.id}
              type="button"
              onClick={() => setTier(info.id)}
              className={`rounded-xl border px-2 py-2.5 text-center press-scale transition-all duration-150 ${
                tier === info.id
                  ? 'border-primary dark:border-purple-400 bg-primary/10 dark:bg-purple-500/15 shadow-violet-sm'
                  : 'border-gray-200 dark:border-amoled-muted hover:border-primary/40 dark:hover:border-purple-400/35 hover:bg-gray-50 dark:hover:bg-amoled-elevated'
              }`}
            >
              <span className="block text-sm font-medium text-gray-900 dark:text-gray-100">{t(TIER_LABEL[info.id])}</span>
              <span className="block text-[11px] font-medium text-purple-600 dark:text-purple-400 mt-0.5">
                {t('nip05.sats', { amount: info.priceSat.toLocaleString() })}
              </span>
              <span className="block text-[10px] text-gray-500 dark:text-gray-400">{t(TIER_HINT[info.id])}</span>
            </button>
          ))}
        </div>
        <p className="text-[11px] text-gray-500 dark:text-gray-400">
          {t('nip05.pay.method')}
        </p>
      </div>

      <InfoTerms />

      {error && (
        <p className="text-sm text-red-600 dark:text-red-400 text-center">{error}</p>
      )}

      {!canSign && (
        <p className="text-xs text-gray-500 dark:text-gray-400 text-center">{t('nip05.waitingKey')}</p>
      )}

      <RinunciaRecesso id="rinuncia-nip05" accettata={rinuncia} onChange={setRinuncia} />

      <button
        onClick={handleReserve}
        disabled={!canSubmit || !rinuncia}
        aria-busy={submitting}
        className="w-full py-2.5 touch:min-h-11 bg-gradient-to-br from-primary to-primary-light hover:brightness-110 text-white shadow-violet-sm dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg rounded-xl text-sm font-semibold press-scale transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
      >
        {submitting && (
          <span className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" aria-hidden="true" />
        )}
        {submitting ? t('nip05.action.reserving') : t('nip05.action.reserve')}
      </button>

      {variant === 'page' && (
        <button
          onClick={closeOrHome}
          className="w-full py-2 touch:min-h-11 text-xs text-gray-500 dark:text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition-colors"
        >
          {t('nip05.backToApp')}
        </button>
      )}
    </Frame>
  )
}
