import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import QRCode from 'qrcode'
import { useAuthStore } from '../../store/authStore'
import { isRemoteLogin } from '../../lib/nostr/remoteSigner'
import {
  TIERS,
  type Tier,
  type ReserveResult,
  normalizeName,
  validateNameClient,
  lookupActiveName,
  reserveName,
  getNameStatus,
} from '../../lib/nostr/nip05Register'
import logoSvg from '../../assets/logo.svg'

const DOMAIN = 'flectos.com'

type Availability = 'idle' | 'checking' | 'free' | 'taken'

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-gray-50 dark:bg-amoled-bg p-6">
      <div className="bg-white dark:bg-amoled-surface rounded-2xl shadow-xl w-full max-w-md p-6 space-y-5">
        {children}
      </div>
    </div>
  )
}

export function Nip05Page() {
  const navigate = useNavigate()
  const { isAuthenticated, publicKey, loginMethod, hasKey } = useAuthStore()

  const [rawName, setRawName] = useState('')
  const [tier, setTier] = useState<Tier>('1y')
  const [availability, setAvailability] = useState<Availability>('idle')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<ReserveResult | null>(null)
  const [qr, setQr] = useState<string | null>(null)
  const [activated, setActivated] = useState(false)
  const checkSeq = useRef(0)

  const name = normalizeName(rawName)
  const formatError = useMemo(() => (name ? validateNameClient(name) : null), [name])
  const canSign = isRemoteLogin(loginMethod ?? 'generated') || hasKey

  // Controllo disponibilità con debounce: solo se il formato è valido.
  useEffect(() => {
    setError(null)
    if (!name || formatError) {
      setAvailability('idle')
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
    isAuthenticated && canSign && !!name && !formatError && availability !== 'taken' && !submitting

  async function handleReserve() {
    if (!canSubmit || !publicKey) return
    setSubmitting(true)
    setError(null)
    try {
      const r = await reserveName({ name, pubkey: publicKey, tier, loginMethod: loginMethod ?? 'generated' })
      setResult(r)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Prenotazione non riuscita.')
    } finally {
      setSubmitting(false)
    }
  }

  const bolt11 = result?.payment.bolt11 ?? null

  // Dopo la prenotazione con invoice reale: genera il QR e fa polling dello
  // stato finché il nome diventa `active` (pagamento confermato dal webhook).
  useEffect(() => {
    if (!result || !bolt11 || activated) return
    QRCode.toDataURL(bolt11.toUpperCase(), { margin: 1, width: 240 })
      .then(setQr)
      .catch(() => setQr(null))
    let stop = false
    const poll = async () => {
      try {
        const s = await getNameStatus(result.name)
        if (!stop && s.status === 'active') setActivated(true)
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
  }, [result, bolt11, activated])

  // --- esito: nome attivato (pagamento confermato) -------------------------
  if (result && activated) {
    return (
      <Shell>
        <div className="w-14 h-14 rounded-full bg-green-100 dark:bg-green-900/30 flex items-center justify-center mx-auto">
          <span className="text-green-600 dark:text-green-400 text-2xl">✓</span>
        </div>
        <div className="text-center space-y-1">
          <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Nome attivato!</h2>
          <p className="text-purple-600 dark:text-purple-400 font-mono text-sm break-all">
            {result.name}@{DOMAIN}
          </p>
          <p className="text-sm text-gray-500 dark:text-gray-400">
            Ora puoi usarlo come tuo identificativo NIP-05.
          </p>
        </div>
        <button
          onClick={() => navigate(isAuthenticated ? '/' : '/login', { replace: true })}
          className="w-full py-2.5 bg-purple-600 text-white rounded-xl text-sm font-medium hover:bg-purple-700 transition-colors"
        >
          {isAuthenticated ? 'Torna all\'app' : 'Accedi'}
        </button>
      </Shell>
    )
  }

  // --- esito: prenotazione creata, in attesa di pagamento ------------------
  if (result) {
    const mins = Math.max(0, Math.round((result.reserved_until - Date.now() / 1000) / 60))
    return (
      <Shell>
        <div className="text-center space-y-1">
          <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Quasi fatto</h2>
          <p className="text-purple-600 dark:text-purple-400 font-mono text-sm break-all">
            {result.name}@{DOMAIN}
          </p>
        </div>

        {bolt11 ? (
          <>
            <p className="text-sm text-gray-500 dark:text-gray-400 text-center">
              Paga questa invoice Lightning
              {result.payment.amount_sat ? ` (${result.payment.amount_sat.toLocaleString()} sat)` : ''} per
              attivare il nome.
            </p>
            {qr && (
              <img src={qr} alt="Invoice QR" className="w-56 h-56 mx-auto rounded-lg bg-white p-2" />
            )}
            <button
              onClick={() => navigator.clipboard?.writeText(bolt11)}
              className="w-full py-2 bg-gray-100 dark:bg-amoled-elevated text-gray-700 dark:text-gray-300 rounded-xl text-xs font-mono break-all hover:bg-gray-200 dark:hover:bg-amoled-muted transition-colors"
            >
              {bolt11.slice(0, 28)}… <span className="not-italic">(copia)</span>
            </button>
            <div className="flex items-center justify-center gap-2 text-sm text-gray-500 dark:text-gray-400">
              <div className="w-4 h-4 border-2 border-purple-600 border-t-transparent rounded-full animate-spin" />
              <span>In attesa del pagamento… (~{mins} min)</span>
            </div>
          </>
        ) : (
          <div className="rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800/40 p-3 text-sm text-amber-800 dark:text-amber-300 space-y-1">
            <p>
              Prenotazione valida ancora <span className="font-medium">~{mins} min</span>.
            </p>
            <p className="text-xs opacity-80">
              Il pagamento Lightning non è ancora attivo: la prenotazione resta in attesa e scade da
              sola.
            </p>
          </div>
        )}

        <button
          onClick={() => navigate(isAuthenticated ? '/' : '/login', { replace: true })}
          className="w-full py-2 text-xs text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300 transition-colors"
        >
          Annulla e torna all'app
        </button>
      </Shell>
    )
  }

  // --- non autenticato ------------------------------------------------------
  if (!isAuthenticated) {
    return (
      <Shell>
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
      </Shell>
    )
  }

  // --- form -----------------------------------------------------------------
  return (
    <Shell>
      <div className="text-center space-y-1">
        <img src={logoSvg} alt="Flectos" className="w-10 h-10 mx-auto" />
        <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
          Registra il tuo NIP-05
        </h2>
        <p className="text-sm text-gray-500 dark:text-gray-400">
          Scegli il nome per la tua identità <span className="font-mono">@{DOMAIN}</span>.
        </p>
      </div>

      <div className="space-y-2">
        <label className="text-sm font-medium text-gray-700 dark:text-gray-300">Nome</label>
        <div className="flex items-center rounded-xl border border-gray-200 dark:border-amoled-muted bg-gray-50 dark:bg-amoled-elevated overflow-hidden focus-within:border-purple-500">
          <input
            value={rawName}
            onChange={(e) => setRawName(e.target.value)}
            placeholder="mario"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className="flex-1 bg-transparent px-3 py-2.5 text-sm text-gray-900 dark:text-gray-100 outline-none"
          />
          <span className="px-3 py-2.5 text-sm text-gray-400 dark:text-gray-500 font-mono select-none">
            @{DOMAIN}
          </span>
        </div>

        {/* stato: errore formato / disponibilità */}
        <div className="min-h-[1.25rem] text-xs">
          {formatError ? (
            <span className="text-red-600 dark:text-red-400">{formatError}</span>
          ) : availability === 'checking' ? (
            <span className="text-gray-400">Controllo disponibilità…</span>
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

      {error && (
        <p className="text-sm text-red-600 dark:text-red-400 text-center">{error}</p>
      )}

      {!canSign && (
        <p className="text-xs text-gray-400 dark:text-gray-500 text-center">Attendo la chiave…</p>
      )}

      <button
        onClick={handleReserve}
        disabled={!canSubmit}
        className="w-full py-2.5 bg-purple-600 text-white rounded-xl text-sm font-medium hover:bg-purple-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
      >
        {submitting && (
          <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
        )}
        {submitting ? 'Firma e prenotazione…' : 'Prenota nome'}
      </button>

      <button
        onClick={() => navigate('/', { replace: true })}
        className="w-full py-2 text-xs text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300 transition-colors"
      >
        Torna all'app
      </button>
    </Shell>
  )
}
