import { useEffect, useState } from 'react'
import { useParams, useSearchParams } from 'react-router'
import { Icon } from '../ui/Icon'
import { LocaleSwitcher } from '../ui/LocaleSwitcher'
import { useTranslation, type TranslationKey } from '../../i18n'
import { serveConsenso, hostDi } from '../../lib/drive/shareHost'
import { useSettingsStore } from '../../store/settingsStore'
import { resolveShare, type ShareDescriptor } from '../../lib/drive/share'
import { downloadChunks, streamChunks } from '../../lib/drive/driveService'
import { isRiskyAttachmentExtension } from '../../lib/media/mediaCrypto'
import { getBackendOrigin } from '../../lib/desktop/bridge'

// Pagina pubblica di un file condiviso (rotta /s/:sha). NON richiede login: la
// chiave arriva dal fragment dell'URL e decifra tutto lato client. Il server vede
// solo blob cifrati. Spec: Fase Drive §sharing.

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

export function SharePage() {
  const { sha } = useParams()
  const [sp] = useSearchParams()
  const { t } = useTranslation()
  const k = sp.get('k') || ''
  const srv = sp.get('srv') || ''

  const [desc, setDesc] = useState<ShareDescriptor | null>(null)
  const [keyB64, setKeyB64] = useState('')
  // L’errore sta in stato come CHIAVE (o come messaggio già formato che arriva
  // da `lib/`, fuori dal perimetro di questo step): comporre la frase qui
  // dentro la congelerebbe nella lingua attiva al momento dell’errore.
  const [err, setErr] = useState<{ key: TranslationKey } | { raw: string } | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState<string | null>(null)
  const [riskyConfirmOpen, setRiskyConfirmOpen] = useState(false)
  // FL-33: il consenso a contattare un host che l'utente non ha scelto. `pending`
  // e' l'unico stato in cui NON e' partita nessuna richiesta. I tre valori sono
  // in inglese perche' sono discriminanti di codice, non testo: il guardiano
  // `stringheItaliane.test.ts` pretende che una stringa italiana in un
  // componente non esista, e ha ragione — se assomiglia a cio' che l'utente
  // legge, prima o poi finisce a schermo senza passare dal dizionario.
  const [consent, setConsent] = useState<'pending' | 'granted' | 'denied'>('pending')

  // L'host del link e' scelto da chi manda il link: contattarlo prima di un
  // consenso rivela al suo gestore l'IP del destinatario e che il link e' stato
  // aperto. Verso il proprio server (o lo stesso origin dell'app) non si chiede
  // niente: non c'e' nessun terzo da avvisare.
  const richiedeConsenso = serveConsenso(
    srv,
    useSettingsStore.getState().blossomServer,
    getBackendOrigin(),
  )
  const hostLink = hostDi(srv)

  /** Il messaggio d’errore nella lingua corrente, composto al render. */
  const errText = err ? ('raw' in err ? err.raw : t(err.key)) : null

  useEffect(() => {
    // Validazione dei parametri dal link (non fidati): sha = hash esadecimale,
    // srv = URL https. Blocca schemi/percorsi anomali (e http in chiaro) prima del fetch.
    if (!sha || !k || !srv) {
      setErr({ key: 'share.error.incomplete' })
      setLoading(false)
      return
    }
    if (!/^[0-9a-f]{64}$/i.test(sha) || !/^https:\/\//i.test(srv)) {
      setErr({ key: 'share.error.invalid' })
      setLoading(false)
      return
    }
    // Il gate sta PRIMA della fetch: se serve il consenso e non e' stato dato,
    // qui non parte niente.
    if (richiedeConsenso && consent !== 'granted') {
      setLoading(false)
      return
    }
    setLoading(true)
    resolveShare(sha, k, srv)
      .then(({ desc, keyB64 }) => {
        setDesc(desc)
        setKeyB64(keyB64)
      })
      .catch((e) => setErr(e instanceof Error ? { raw: e.message } : { key: 'share.error.open' }))
      .finally(() => setLoading(false))
  }, [sha, k, srv, richiedeConsenso, consent])

  // Rilascia l'object URL dell'anteprima quando la pagina si smonta.
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview) }, [preview])

  const isImage = desc?.mime.startsWith('image/')
  const isVideo = desc?.mime.startsWith('video/')
  const isAudio = desc?.mime.startsWith('audio/')
  const isRisky = desc ? isRiskyAttachmentExtension(desc.name, desc.mime) : false

  function requestDownload() {
    if (isRisky) {
      setRiskyConfirmOpen(true)
      return
    }
    void doDownload()
  }

  function confirmRiskyDownload() {
    setRiskyConfirmOpen(false)
    void doDownload()
  }

  async function doDownload() {
    if (!desc || !keyB64) return
    setBusy(true)
    setErr(null)
    try {
      const picker = (window as unknown as { showSaveFilePicker?: (o: unknown) => Promise<FileSystemFileHandle> }).showSaveFilePicker
      if (picker) {
        let handle: FileSystemFileHandle
        try {
          handle = await picker({ suggestedName: desc.name })
        } catch {
          setBusy(false)
          return
        }
        await streamChunks(desc.chunks, keyB64, srv, await handle.createWritable())
      } else {
        const blob = await downloadChunks(desc.chunks, keyB64, desc.mime, srv)
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = desc.name
        a.click()
        setTimeout(() => URL.revokeObjectURL(url), 4000)
      }
    } catch {
      setErr({ key: 'share.error.download' })
    }
    setBusy(false)
  }

  async function doPreview() {
    if (!desc || !keyB64 || preview) return
    setBusy(true)
    try {
      const blob = await downloadChunks(desc.chunks, keyB64, desc.mime, srv)
      setPreview(URL.createObjectURL(blob))
    } catch {
      setErr({ key: 'share.error.preview' })
    }
    setBusy(false)
  }

  return (
    <div className="h-full overflow-y-auto bg-gray-50 dark:bg-amoled-bg dark:text-gray-100 flex flex-col items-center p-4">
      {/* Questa pagina non ha un header: la scheda è centrata e basta. Il
          selettore di lingua è quindi una riga a sé, in alto a destra, larga
          quanto la scheda: chi apre un file condiviso in inglese deve poter
          passare all’italiano senza tornare indietro. */}
      <div className="w-full max-w-md flex items-center justify-end pb-3">
        <LocaleSwitcher />
      </div>
      <div className="w-full max-w-md bg-white dark:bg-amoled-elevated rounded-2xl shadow-sm border border-gray-100 dark:border-amoled-border p-6 space-y-4">
        <div className="flex items-center gap-2 text-primary dark:text-purple-300">
          <Icon name="lock" className="w-5 h-5" />
          <span className="text-sm font-semibold">{t('share.title')}</span>
        </div>

        {loading ? (
          <div className="flex justify-center py-8"><div className="w-6 h-6 border-2 border-purple-500 border-t-transparent rounded-full animate-spin" /></div>
        ) : consent === 'denied' ? (
          <p className="text-sm text-gray-500 dark:text-gray-400 py-4">{t('share.error.consentDenied')}</p>
        ) : richiedeConsenso && consent === 'pending' ? (
          <div className="space-y-3 py-2">
            <p className="text-sm font-semibold text-gray-900 dark:text-gray-100">{t('share.consent.title')}</p>
            <p className="text-sm text-gray-500 dark:text-gray-400">{t('share.consent.body', { host: hostLink })}</p>
            <div className="flex gap-2">
              <button
                onClick={() => setConsent('granted')}
                className="flex-1 rounded-xl bg-primary dark:bg-purple-600 text-white text-sm font-medium py-2.5"
              >
                {t('share.consent.confirm')}
              </button>
              <button
                onClick={() => setConsent('denied')}
                className="flex-1 rounded-xl border border-gray-200 dark:border-amoled-border text-sm py-2.5"
              >
                {t('share.consent.cancel')}
              </button>
            </div>
          </div>
        ) : errText && !desc ? (
          <p className="text-sm text-gray-500 dark:text-gray-400 py-4">{errText}</p>
        ) : desc ? (
          <>
            <div className="flex items-center gap-3">
              <span className="w-12 h-12 rounded-xl bg-gray-100 dark:bg-amoled-bg text-gray-400 flex items-center justify-center shrink-0">
                <Icon name={isImage ? 'image' : isVideo ? 'video' : isAudio ? 'music' : 'clip'} className="w-6 h-6" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-medium text-gray-900 dark:text-gray-100 break-words">{desc.name}</p>
                <p className="text-xs text-gray-500 dark:text-gray-400">{fmtBytes(desc.size)}</p>
              </div>
            </div>

            <p className="text-[11px] text-gray-500 dark:text-gray-400 flex items-center gap-1.5">
              <Icon name="network" className="w-3.5 h-3.5" />
              {t('share.hostedOn')} <span className="font-mono text-gray-500 dark:text-gray-400">{(() => { try { return new URL(srv).host } catch { return srv } })()}</span>
            </p>

            {preview && (isImage ? (
              <img src={preview} alt={desc.name} className="w-full rounded-xl max-h-[50dvh] object-contain bg-black/5" />
            ) : isVideo ? (
              <video src={preview} controls playsInline className="w-full rounded-xl max-h-[50dvh]" />
            ) : isAudio ? (
              <audio src={preview} controls className="w-full" />
            ) : null)}

            {errText && <p className="text-xs text-red-500 dark:text-red-400">{errText}</p>}

            {isRisky && riskyConfirmOpen && (
              <div role="alert" className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 p-3 space-y-2">
                <p className="text-xs text-amber-800 dark:text-amber-200">
                  {t('chat.bubble.riskyFileWarning')}
                </p>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setRiskyConfirmOpen(false)}
                    className="px-3 py-1.5 rounded-lg border border-gray-200 dark:border-amoled-border text-xs font-medium text-gray-700 dark:text-gray-200"
                  >
                    {t('chat.bubble.cancel')}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={confirmRiskyDownload}
                    className="px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700 disabled:opacity-60"
                  >
                    {t('chat.bubble.downloadAnyway')}
                  </button>
                </div>
              </div>
            )}

            <div className="flex gap-2">
              {(isImage || isVideo || isAudio) && !preview && (
                <button onClick={doPreview} disabled={busy} className="flex-1 py-2.5 rounded-xl border border-gray-200 dark:border-amoled-border text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-amoled-bg disabled:opacity-60 inline-flex items-center justify-center gap-2">
                  <Icon name="eye" className="w-4 h-4" /> {t('share.preview')}
                </button>
              )}
              <button onClick={requestDownload} disabled={busy || riskyConfirmOpen} className="flex-1 py-2.5 rounded-xl bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg text-sm font-medium hover:brightness-110 disabled:opacity-60 inline-flex items-center justify-center gap-2">
                <Icon name="download" className="w-4 h-4" /> {busy ? t('share.wait') : t('share.download')}
              </button>
            </div>
            <p className="text-[11px] text-gray-500 dark:text-gray-400 text-center">{t('share.keyNotice')}</p>
          </>
        ) : null}
      </div>
    </div>
  )
}
