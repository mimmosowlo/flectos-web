import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { copyText } from '../../lib/clipboard'
import { useNavigate } from 'react-router-dom'
import QRCode from 'qrcode'
import { useAuthStore } from '../../store/authStore'
import { useProfileStore } from '../../store/profileStore'
import { isRemoteLogin } from '../../lib/nostr/remoteSigner'
import { setProfileNip05, getProfileNip05 } from '../../lib/nostr/profilePublish'
import {
  TIERS,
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
  getNameStatus,
} from '../../lib/nostr/nip05Register'
import { Modal } from '../ui/Modal'
import { Icon } from '../ui/Icon'
import logoSvg from '../../assets/logo.svg'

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

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-gray-50 dark:bg-amoled-bg p-6">
      <div className="bg-white dark:bg-amoled-surface rounded-2xl shadow-xl w-full max-w-md p-6 space-y-5">
        {children}
      </div>
    </div>
  )
}

type Nip05Variant = 'page' | 'modal'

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
  if (variant === 'modal') {
    return (
      <Modal onClose={onClose} title="NIP-05 @flectos.com">
        <div className="p-6 space-y-5">{children}</div>
      </Modal>
    )
  }
  return <Shell>{children}</Shell>
}

// Sezione espandibile "Come funziona e termini" — trasparenza sul servizio,
// postura privacy-first, e mittente ufficiale dei reminder. <details> nativo:
// accessibile da tastiera e screen reader senza stato React.
function InfoTerms() {
  return (
    <details className="rounded-xl border border-gray-200 dark:border-amoled-muted bg-gray-50 dark:bg-amoled-elevated px-3 py-2 text-xs text-gray-500 dark:text-gray-400">
      <summary className="cursor-pointer select-none font-medium text-gray-600 dark:text-gray-300">
        Come funziona e termini
      </summary>
      <div className="mt-2 space-y-2 leading-relaxed">
        <p>
          <span className="font-medium text-gray-700 dark:text-gray-300">Cos'è.</span> Ottieni un
          identificativo leggibile <span className="font-mono">nome@{DOMAIN}</span> legato alla tua chiave
          Nostr, verificabile da qualsiasi client. Il nome è tuo (legato alla tua pubkey), ma è servito sul
          dominio {DOMAIN}: stai usando un'identità su un dominio gestito da noi.
        </p>
        <p>
          <span className="font-medium text-gray-700 dark:text-gray-300">Pagamento.</span> In sats via
          Lightning. È una misura anti-spam, non un abbonamento: l'importo non è rimborsabile.
        </p>
        <p>
          <span className="font-medium text-gray-700 dark:text-gray-300">Durata e rinnovo.</span> Ogni nome
          ha una scadenza (a vita = nessuna). Dopo la scadenza c'è un periodo in cui solo tu puoi rinnovarlo;
          passato quello, il nome torna registrabile da chiunque.
        </p>
        <p>
          <span className="font-medium text-gray-700 dark:text-gray-300">Revoca e ripristino.</span> Puoi
          revocare un nome quando vuoi; per qualche giorno puoi ancora ripristinarlo, poi diventa libero per
          tutti.
        </p>
        <p>
          <span className="font-medium text-gray-700 dark:text-gray-300">Privacy.</span> Nessun dato
          personale: registriamo solo la tua pubkey. Niente email, niente profilazione.
        </p>
        <p>
          <span className="font-medium text-gray-700 dark:text-gray-300">Promemoria di scadenza.</span> Prima
          della scadenza ricevi un avviso come messaggio privato cifrato (NIP-17), inviato{' '}
          <span className="font-medium">esclusivamente</span> da questo account ufficiale:
        </p>
        <p className="font-mono break-all text-purple-600 dark:text-purple-400">{SERVICE_NPUB}</p>
        <p>Diffida di promemoria che arrivano da altri mittenti.</p>
        <p className="text-gray-400 dark:text-gray-500">
          Domande? <span className="font-mono">{SUPPORT_EMAIL}</span>
        </p>
      </div>
    </details>
  )
}

function fmtDate(sec: number): string {
  return new Date(sec * 1000).toLocaleDateString('it-IT', { day: '2-digit', month: 'short', year: 'numeric' })
}

// Etichetta umana per stato + scadenza di una entry posseduta.
function describeName(n: MyName): { label: string; tone: 'good' | 'warn' | 'bad' | 'muted' } {
  switch (n.status) {
    case 'active':
      return n.tier === 'lifetime' || n.expires_at == null
        ? { label: 'Attivo · a vita', tone: 'good' }
        : { label: `Attivo · scade ${fmtDate(n.expires_at)}`, tone: 'good' }
    case 'grace':
      return {
        label: n.grace_until ? `Scaduto · rinnovabile fino al ${fmtDate(n.grace_until)}` : 'Scaduto · in grace',
        tone: 'warn',
      }
    case 'pending': {
      const secsLeft = (n.reserved_until ?? 0) - Date.now() / 1000
      if (n.reserved_until && secsLeft > 0) {
        const mins = Math.max(1, Math.round(secsLeft / 60))
        return { label: `In attesa di pagamento · scade tra ~${mins} min`, tone: 'muted' }
      }
      return { label: 'In attesa di pagamento', tone: 'muted' }
    }
    case 'revoked':
      return n.grace_until && n.grace_until > Date.now() / 1000
        ? { label: `Revocato · ripristinabile fino al ${fmtDate(n.grace_until)}`, tone: 'bad' }
        : { label: 'Revocato', tone: 'bad' }
    default:
      return { label: n.status, tone: 'muted' }
  }
}

const TONE_CLASS: Record<'good' | 'warn' | 'bad' | 'muted', string> = {
  good: 'text-green-600 dark:text-green-400',
  warn: 'text-amber-600 dark:text-amber-400',
  bad: 'text-red-600 dark:text-red-400',
  muted: 'text-gray-400 dark:text-gray-500',
}

export function Nip05Page({ variant = 'page', onClose }: { variant?: Nip05Variant; onClose?: () => void } = {}) {
  const navigate = useNavigate()
  const { isAuthenticated, publicKey, loginMethod, hasKey } = useAuthStore()

  // Chiusura: nel modale = onClose del parent; nella route = torna alla chat.
  const closeOrHome = onClose ?? (() => navigate('/', { replace: true }))

  const [rawName, setRawName] = useState('')
  const [tier, setTier] = useState<Tier>('1y')
  const [availability, setAvailability] = useState<Availability>('idle')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [flow, setFlow] = useState<PaymentFlow | null>(null)
  const [qr, setQr] = useState<string | null>(null)
  const [activated, setActivated] = useState(false)
  const [invoiceCopied, setInvoiceCopied] = useState(false) // feedback "copiato" sull'invoice
  const checkSeq = useRef(0)

  // --- "I miei nomi" --------------------------------------------------------
  const [myNames, setMyNames] = useState<MyName[] | null>(null)
  const [namesLoading, setNamesLoading] = useState(false)
  const [namesError, setNamesError] = useState<string | null>(null)
  const [renewFor, setRenewFor] = useState<string | null>(null) // nome in fase di scelta tier
  const [renewTier, setRenewTier] = useState<Tier>('1y')
  const [revokeFor, setRevokeFor] = useState<string | null>(null) // nome in conferma revoca
  const [nip05For, setNip05For] = useState<string | null>(null) // nome in conferma "usa come NIP-05"
  const [busyName, setBusyName] = useState<string | null>(null) // nome con un'azione in corso
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionNotice, setActionNotice] = useState<string | null>(null)
  // nip05 attualmente dichiarato nel profilo (kind:0) dell'utente, per sapere
  // quale nome è già "indossato" come identità. Best-effort, fetchato una volta.
  const [currentNip05, setCurrentNip05] = useState<string | null>(null)

  const name = normalizeName(rawName)
  const formatError = useMemo(() => (name ? validateNameClient(name) : null), [name])
  const canSign = isRemoteLogin(loginMethod ?? 'generated') || hasKey

  const loadNames = useCallback(async () => {
    if (!loginMethod && !hasKey) return
    setNamesLoading(true)
    setNamesError(null)
    try {
      const list = await listMyNames(loginMethod ?? 'generated')
      setMyNames(list)
    } catch (e) {
      setNamesError(e instanceof Error ? e.message : 'Impossibile caricare i tuoi nomi.')
    } finally {
      setNamesLoading(false)
    }
  }, [loginMethod, hasKey])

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
    if (!name || formatError) {
      setAvailability('idle')
      return
    }
    // Riservato: feedback immediato, niente lookup (il server lo rifiuterebbe 409).
    if (isReservedName(name)) {
      setAvailability('reserved')
      return
    }
    const seq = ++checkSeq.current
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
  }, [name, formatError])

  const canSubmit =
    isAuthenticated &&
    canSign &&
    !!name &&
    !formatError &&
    availability !== 'taken' &&
    availability !== 'reserved' &&
    !submitting

  async function handleReserve() {
    if (!canSubmit || !publicKey) return
    setSubmitting(true)
    setError(null)
    try {
      const r = await reserveName({ name, pubkey: publicKey, tier, loginMethod: loginMethod ?? 'generated' })
      setActivated(false)
      setFlow({ kind: 'reserve', name: r.name, payment: r.payment, deadline: r.reserved_until })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Prenotazione non riuscita.')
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
      setActivated(false)
      setFlow({
        kind: 'renew',
        name: r.name,
        payment: r.payment,
        deadline: Math.floor(Date.now() / 1000) + INVOICE_TTL_SEC,
        wouldExpireAt: r.would_expire_at,
      })
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Rinnovo non riuscito.')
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
      setActionError(e instanceof Error ? e.message : 'Revoca non riuscita.')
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
      setActionNotice(`${target}@${DOMAIN} ripristinato.`)
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Ripristino non riuscito.')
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
      setActionNotice(`${full} è ora il tuo NIP-05.`)
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Impostazione del NIP-05 non riuscita.')
    } finally {
      setBusyName(null)
    }
  }

  const bolt11 = flow?.payment.bolt11 ?? null

  // Dopo reserve/renew con invoice reale: genera il QR e fa polling dello stato.
  // Completamento: reserve → status 'active'; renew → status 'active' E scadenza
  // estesa fino a wouldExpireAt (o expires_at null se rinnovo a vita).
  useEffect(() => {
    if (!flow || !bolt11 || activated) return
    QRCode.toDataURL(bolt11.toUpperCase(), { margin: 1, width: 240 })
      .then(setQr)
      .catch(() => setQr(null))
    let stop = false
    const isDone = (s: { status: string; expires_at?: number | null }): boolean => {
      if (flow.kind === 'reserve') return s.status === 'active'
      if (s.status !== 'active') return false
      const target = flow.wouldExpireAt
      if (target == null) return s.expires_at == null // rinnovo a vita
      return s.expires_at != null && s.expires_at >= target
    }
    const poll = async () => {
      try {
        const s = await getNameStatus(flow.name)
        if (!stop && isDone(s)) setActivated(true)
      } catch {
        /* riprova al giro dopo */
      }
    }
    const id = setInterval(poll, 3000)
    poll()
    return () => {
      stop = true
      clearInterval(id)
    }
  }, [flow, bolt11, activated])

  // Chiude il flusso e torna alla gestione (ricaricando la lista aggiornata).
  function backToManage() {
    setFlow(null)
    setQr(null)
    setActivated(false)
    void loadNames()
  }

  // --- esito: pagamento confermato (attivato / rinnovato) -------------------
  if (flow && activated) {
    const renewed = flow.kind === 'renew'
    return (
      <Frame variant={variant} onClose={closeOrHome}>
        <div className="w-14 h-14 rounded-full bg-green-100 dark:bg-green-900/30 flex items-center justify-center mx-auto">
          <span className="text-green-600 dark:text-green-400"><Icon name="check" className="w-7 h-7" /></span>
        </div>
        <div className="text-center space-y-1">
          <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
            {renewed ? 'Nome rinnovato!' : 'Nome attivato!'}
          </h2>
          <p className="text-purple-600 dark:text-purple-400 font-mono text-sm break-all">
            {flow.name}@{DOMAIN}
          </p>
          <p className="text-sm text-gray-500 dark:text-gray-400">
            {renewed ? 'La scadenza è stata estesa.' : 'Ora puoi usarlo come tuo identificativo NIP-05.'}
          </p>
        </div>
        <button
          onClick={() => (isAuthenticated ? backToManage() : navigate('/login', { replace: true }))}
          className="w-full py-2.5 bg-purple-600 text-white rounded-xl text-sm font-medium hover:bg-purple-700 transition-colors"
        >
          {isAuthenticated ? 'I miei nomi' : 'Accedi'}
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
            {renewing ? 'Rinnovo in attesa' : 'Quasi fatto'}
          </h2>
          <p className="text-purple-600 dark:text-purple-400 font-mono text-sm break-all">
            {flow.name}@{DOMAIN}
          </p>
        </div>

        {bolt11 ? (
          <>
            <p className="text-sm text-gray-500 dark:text-gray-400 text-center">
              Paga questa invoice Lightning
              {flow.payment.amount_sat ? ` (${flow.payment.amount_sat.toLocaleString()} sat)` : ''} per
              {renewing ? ' estendere il nome.' : ' attivare il nome.'}
            </p>
            {qr && (
              <a
                href={`lightning:${bolt11}`}
                aria-label="Apri l'invoice nel wallet Lightning"
                className="block w-fit mx-auto rounded-lg focus:outline-none focus:ring-2 focus:ring-purple-500"
              >
                <img src={qr} alt="QR dell'invoice Lightning" className="w-56 h-56 rounded-lg bg-white p-2" />
              </a>
            )}
            <p className="text-[11px] text-center text-gray-400 dark:text-gray-500">
              Tocca il QR per aprire il wallet, oppure copia l'invoice qui sotto.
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
              className={`w-full py-2 rounded-xl text-xs font-mono break-all transition-colors ${
                invoiceCopied
                  ? 'bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-300'
                  : 'bg-gray-100 dark:bg-amoled-elevated text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-amoled-muted'
              }`}
            >
              {invoiceCopied ? (
                <span className="not-italic font-sans font-medium inline-flex items-center gap-1.5"><Icon name="check" className="w-4 h-4" /> Invoice copiata</span>
              ) : (
                <>
                  {bolt11.slice(0, 28)}… <span className="not-italic">(copia)</span>
                </>
              )}
            </button>
            <div className="flex items-center justify-center gap-2 text-sm text-gray-500 dark:text-gray-400">
              <div className="w-4 h-4 border-2 border-purple-600 border-t-transparent rounded-full animate-spin" aria-hidden="true" />
              <span>In attesa del pagamento… (~{mins} min)</span>
            </div>
          </>
        ) : (
          <div className="rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800/40 p-3 text-sm text-amber-800 dark:text-amber-300 space-y-1">
            <p>
              {renewing ? 'Rinnovo' : 'Prenotazione'} valido ancora{' '}
              <span className="font-medium">~{mins} min</span>.
            </p>
            <p className="text-xs opacity-80">
              Il pagamento Lightning non è ancora attivo: l'operazione resta in attesa e scade da sola.
            </p>
          </div>
        )}

        <button
          onClick={() => (isAuthenticated ? backToManage() : navigate('/login', { replace: true }))}
          className="w-full py-2 text-xs text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300 transition-colors"
        >
          {isAuthenticated ? 'Annulla e torna ai miei nomi' : 'Annulla e torna all\'app'}
        </button>
      </Frame>
    )
  }

  // --- non autenticato ------------------------------------------------------
  if (!isAuthenticated) {
    return (
      <Frame variant={variant} onClose={closeOrHome}>
        <img src={logoSvg} alt="Flectos" className="w-10 h-10 mx-auto" />
        <div className="text-center space-y-1">
          <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
            Registra il tuo NIP-05
          </h2>
          <p className="text-sm text-gray-500 dark:text-gray-400">
            Ottieni <span className="font-mono">nome@{DOMAIN}</span> per la tua identità Nostr.
            Serve la firma con la tua chiave: accedi per continuare.
          </p>
        </div>
        <button
          onClick={() => navigate('/login')}
          className="w-full py-2.5 bg-purple-600 text-white rounded-xl text-sm font-medium hover:bg-purple-700 transition-colors"
        >
          Accedi a Flectos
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
        <img src={logoSvg} alt="Flectos" className="w-10 h-10 mx-auto" />
        <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
          Registra il tuo NIP-05
        </h2>
        <p className="text-sm text-gray-500 dark:text-gray-400">
          Scegli il nome per la tua identità <span className="font-mono">@{DOMAIN}</span>.
        </p>
      </div>

      {/* ---- pannello "I miei nomi" ---- */}
      {(namesLoading || namesError || manageableNames.length > 0) && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-sm font-medium text-gray-700 dark:text-gray-300">I miei nomi</label>
            <button
              onClick={() => void loadNames()}
              disabled={namesLoading}
              className="text-xs text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 disabled:opacity-50"
            >
              {namesLoading ? 'Aggiorno…' : 'Aggiorna'}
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
            <p role="status" aria-live="polite" className="text-xs text-green-600 dark:text-green-400">
              {actionNotice}
            </p>
          )}

          <div className="space-y-2">
            {namesLoading &&
              manageableNames.length === 0 &&
              [0, 1].map((i) => (
                <div
                  key={`sk-${i}`}
                  className="rounded-xl border border-gray-200 dark:border-amoled-muted bg-gray-50 dark:bg-amoled-elevated p-3 space-y-2 animate-pulse"
                  aria-hidden="true"
                >
                  <div className="h-3.5 w-2/3 rounded bg-gray-200 dark:bg-amoled-muted" />
                  <div className="h-3 w-1/3 rounded bg-gray-200 dark:bg-amoled-muted" />
                  <div className="h-7 w-full rounded-lg bg-gray-200 dark:bg-amoled-muted" />
                </div>
              ))}
            {manageableNames.map((n) => {
              const d = describeName(n)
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
                    <p className="text-[11px] text-purple-600 dark:text-purple-400">● È il tuo NIP-05 attuale</p>
                  )}
                  {n.status === 'pending' && (
                    <p className="text-[10px] text-gray-400 dark:text-gray-500">
                      Scade da sola se non paghi, poi torna riprenotabile.
                    </p>
                  )}

                  {/* azioni o sotto-pannelli (rinnovo / revoca / usa-come-NIP-05) */}
                  {renewFor === n.name ? (
                    <div className="space-y-2 pt-1">
                      <div className="grid grid-cols-3 gap-1.5">
                        {TIERS.map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => setRenewTier(t.id)}
                            className={`rounded-lg border px-1 py-1.5 text-center transition-colors ${
                              renewTier === t.id
                                ? 'border-purple-500 bg-purple-50 dark:bg-purple-900/20'
                                : 'border-gray-200 dark:border-amoled-muted hover:bg-white dark:hover:bg-amoled-surface'
                            }`}
                          >
                            <span className="block text-xs font-medium text-gray-900 dark:text-gray-100">
                              {t.label}
                            </span>
                            <span className="block text-[10px] font-medium text-purple-600 dark:text-purple-400">
                              {t.priceSat.toLocaleString()} sat
                            </span>
                          </button>
                        ))}
                      </div>
                      <div className="flex gap-2">
                        <button
                          onClick={() => handleRenew(n.name)}
                          disabled={rowBusy}
                          className="flex-1 py-1.5 bg-purple-600 text-white rounded-lg text-xs font-medium hover:bg-purple-700 transition-colors disabled:opacity-50 flex items-center justify-center gap-1.5"
                        >
                          {rowBusy && (
                            <span className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin" aria-hidden="true" />
                          )}
                          Genera invoice
                        </button>
                        <button
                          onClick={() => setRenewFor(null)}
                          disabled={rowBusy}
                          className="px-3 py-1.5 text-xs text-gray-500 dark:text-gray-400 hover:text-gray-700 disabled:opacity-50"
                        >
                          Annulla
                        </button>
                      </div>
                    </div>
                  ) : revokeFor === n.name ? (
                    <div className="space-y-2 pt-1">
                      <p className="text-xs text-gray-600 dark:text-gray-400">
                        Revocare <span className="font-mono">{n.name}@{DOMAIN}</span>? Sparirà dal nostr.json.
                        Per qualche giorno potrai ri-registrarlo solo tu, poi tornerà libero per tutti. Non è rimborsabile.
                      </p>
                      <div className="flex gap-2">
                        <button
                          onClick={() => handleRevoke(n.name)}
                          disabled={rowBusy}
                          className="flex-1 py-1.5 bg-red-600 text-white rounded-lg text-xs font-medium hover:bg-red-700 transition-colors disabled:opacity-50 flex items-center justify-center gap-1.5"
                        >
                          {rowBusy && (
                            <span className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin" aria-hidden="true" />
                          )}
                          Conferma revoca
                        </button>
                        <button
                          onClick={() => setRevokeFor(null)}
                          disabled={rowBusy}
                          className="px-3 py-1.5 text-xs text-gray-500 dark:text-gray-400 hover:text-gray-700 disabled:opacity-50"
                        >
                          Annulla
                        </button>
                      </div>
                    </div>
                  ) : nip05For === n.name ? (
                    <div className="space-y-2 pt-1">
                      <p className="text-xs text-gray-600 dark:text-gray-400">
                        Impostare <span className="font-mono">{fullName}</span> come tuo identificativo
                        NIP-05? Pubblica un aggiornamento del profilo (kind:0) sui tuoi relay.
                      </p>
                      <div className="flex gap-2">
                        <button
                          onClick={() => handleSetNip05(n.name)}
                          disabled={rowBusy}
                          className="flex-1 py-1.5 bg-purple-600 text-white rounded-lg text-xs font-medium hover:bg-purple-700 transition-colors disabled:opacity-50 flex items-center justify-center gap-1.5"
                        >
                          {rowBusy && (
                            <span className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin" aria-hidden="true" />
                          )}
                          Conferma
                        </button>
                        <button
                          onClick={() => setNip05For(null)}
                          disabled={rowBusy}
                          className="px-3 py-1.5 text-xs text-gray-500 dark:text-gray-400 hover:text-gray-700 disabled:opacity-50"
                        >
                          Annulla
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
                            className="w-full py-1.5 bg-purple-600 text-white rounded-lg text-xs font-medium hover:bg-purple-700 transition-colors disabled:opacity-50 flex items-center justify-center gap-1.5"
                          >
                            {rowBusy && (
                              <span className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin" aria-hidden="true" />
                            )}
                            Ripristina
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
                            className="w-full py-1.5 border border-purple-500 text-purple-600 dark:text-purple-400 rounded-lg text-xs font-medium hover:bg-purple-50 dark:hover:bg-purple-900/20 transition-colors"
                          >
                            Usa come mio NIP-05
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
                                className="flex-1 py-1.5 border border-purple-500 text-purple-600 dark:text-purple-400 rounded-lg text-xs font-medium hover:bg-purple-50 dark:hover:bg-purple-900/20 transition-colors"
                              >
                                Rinnova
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
                                className="flex-1 py-1.5 border border-gray-200 dark:border-amoled-muted text-gray-500 dark:text-gray-400 rounded-lg text-xs font-medium hover:bg-white dark:hover:bg-amoled-surface transition-colors"
                              >
                                Revoca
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
          {manageableNames.length > 0 ? 'Registra un altro nome' : 'Nome'}
        </label>
        <div className="flex items-center rounded-xl border border-gray-200 dark:border-amoled-muted bg-gray-50 dark:bg-amoled-elevated overflow-hidden focus-within:border-purple-500">
          <input
            value={rawName}
            onChange={(e) => setRawName(e.target.value)}
            placeholder="mario"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent px-3 py-2.5 text-sm text-gray-900 dark:text-gray-100 outline-none"
          />
          <span className="shrink-0 px-3 py-2.5 text-sm text-gray-400 dark:text-gray-500 font-mono select-none whitespace-nowrap">
            @{DOMAIN}
          </span>
        </div>

        {/* stato: errore formato / disponibilità */}
        <div className="min-h-[1.25rem] text-xs">
          {formatError ? (
            <span className="text-red-600 dark:text-red-400">{formatError}</span>
          ) : availability === 'checking' ? (
            <span className="text-gray-400">Controllo disponibilità…</span>
          ) : availability === 'reserved' ? (
            <span className="text-red-600 dark:text-red-400">Nome riservato.</span>
          ) : availability === 'taken' ? (
            <span className="text-red-600 dark:text-red-400">Già registrato.</span>
          ) : availability === 'free' && name ? (
            <span className="text-green-600 dark:text-green-400">Disponibile.</span>
          ) : null}
        </div>
      </div>

      <div className="space-y-2">
        <label className="text-sm font-medium text-gray-700 dark:text-gray-300">Durata</label>
        <div className="grid grid-cols-3 gap-2">
          {TIERS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTier(t.id)}
              className={`rounded-xl border px-2 py-2.5 text-center transition-colors ${
                tier === t.id
                  ? 'border-purple-500 bg-purple-50 dark:bg-purple-900/20'
                  : 'border-gray-200 dark:border-amoled-muted hover:bg-gray-50 dark:hover:bg-amoled-elevated'
              }`}
            >
              <span className="block text-sm font-medium text-gray-900 dark:text-gray-100">{t.label}</span>
              <span className="block text-[11px] font-medium text-purple-600 dark:text-purple-400 mt-0.5">
                {t.priceSat.toLocaleString()} sat
              </span>
              <span className="block text-[10px] text-gray-400 dark:text-gray-500">{t.hint}</span>
            </button>
          ))}
        </div>
        <p className="text-[11px] text-gray-400 dark:text-gray-500">
          Pagamento in sats via Lightning. Il nome si attiva subito dopo il pagamento.
        </p>
      </div>

      <InfoTerms />

      {error && (
        <p className="text-sm text-red-600 dark:text-red-400 text-center">{error}</p>
      )}

      {!canSign && (
        <p className="text-xs text-gray-400 dark:text-gray-500 text-center">Attendo la chiave…</p>
      )}

      <button
        onClick={handleReserve}
        disabled={!canSubmit}
        aria-busy={submitting}
        className="w-full py-2.5 bg-purple-600 text-white rounded-xl text-sm font-medium hover:bg-purple-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
      >
        {submitting && (
          <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" aria-hidden="true" />
        )}
        {submitting ? 'Firma e prenotazione…' : 'Prenota nome'}
      </button>

      {variant === 'page' && (
        <button
          onClick={closeOrHome}
          className="w-full py-2 text-xs text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300 transition-colors"
        >
          Torna all'app
        </button>
      )}
    </Frame>
  )
}
