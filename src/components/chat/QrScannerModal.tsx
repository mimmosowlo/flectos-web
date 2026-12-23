// Scansione del QR di un contatto, dalla fotocamera o da una foto.
//
// Caricato in lazy da NewChatModal: chi non scansiona non lo scarica.
// La fotocamera resta accesa solo mentre il pannello e' aperto E la scheda e'
// visibile: si spegne alla chiusura, alla lettura riuscita e quando la pagina
// va in background (su iOS una fotocamera dimenticata accesa tiene il pallino
// verde e consuma batteria).
// Il risultato NON avvia la chat: torna al campo di testo, dove l'utente vede
// cosa e' stato letto e conferma. Un QR malevolo non puo' far partire nulla.

import { useEffect, useRef, useState } from 'react'
import { Modal } from '../ui/Modal'
import { Icon } from '../ui/Icon'
import { useTranslation } from '../../i18n'
import type { TranslationKey } from '../../i18n/locales'
import { useMessaggio } from '../../i18n/messaggio'
import { decodeQrPhoto, getQrDecoder, loadImageFile, type QrDecoder } from '../../lib/qrScan'
import { parseContactInput, type ContactInput } from '../../lib/nostr/contactInput'

interface Props {
  onBack: () => void
  onClose: () => void
  /** Testo letto e gia' riconosciuto come contatto o invito. */
  onResult?: (text: string, parsed: ContactInput) => void
  title?: string
  aimText?: string
  /** Modalità generica (es. verifica identità QR): ritorna done=true per chiudere la scansione. */
  onRawScan?: (raw: string) => { done: boolean; errorKey?: TranslationKey }
}

type Stato = 'starting' | 'active' | 'denied' | 'missing' | 'failed'

/** Intervallo fra due analisi: abbastanza rapido da sembrare immediato, leggero sulla batteria. */
const PASSO_MS = 250

export default function QrScannerModal({ onBack, onClose, onResult, title, aimText, onRawScan }: Props) {
  const { t } = useTranslation()
  const videoRef = useRef<HTMLVideoElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const onResultRef = useRef(onResult)
  onResultRef.current = onResult
  const onRawScanRef = useRef(onRawScan)
  onRawScanRef.current = onRawScan
  const [stato, setStato] = useState<Stato>('starting')
  const [avviso, setAvviso] = useMessaggio()
  const [leggendoFoto, setLeggendoFoto] = useState(false)
  const finito = useRef(false)

  /** true se il testo e' valido per il chiamante: in quel caso il pannello ha finito. */
  const valuta = (text: string | null): boolean => {
    if (!text || finito.current) return false
    const trimmed = text.trim()
    if (onRawScanRef.current) {
      const outcome = onRawScanRef.current(trimmed)
      if (outcome.done) {
        finito.current = true
        return true
      }
      if (outcome.errorKey) setAvviso({ chiave: outcome.errorKey })
      return false
    }
    const parsed = parseContactInput(trimmed)
    if (!parsed) {
      setAvviso({ chiave: 'chat.qrScan.notContact' })
      return false
    }
    finito.current = true
    onResultRef.current?.(trimmed, parsed)
    return true
  }
  const valutaRef = useRef(valuta)
  valutaRef.current = valuta

  useEffect(() => {
    let stream: MediaStream | null = null
    let timer: number | undefined
    let decoder: QrDecoder | null = null
    let annullato = false
    // Una sola richiesta alla volta: se la scheda torna visibile mentre la
    // prima getUserMedia e' ancora in corso, non se ne apre una seconda.
    let avviando = false

    const ferma = () => {
      window.clearTimeout(timer)
      stream?.getTracks().forEach((tr) => tr.stop())
      stream = null
      if (videoRef.current) videoRef.current.srcObject = null
    }

    const ciclo = async () => {
      const video = videoRef.current
      if (annullato || !stream || !video || !decoder) return
      if (video.readyState >= 2) {
        try {
          if (valutaRef.current(await decoder(video))) { ferma(); return }
        } catch {
          // fotogramma non leggibile: si riprova al prossimo
        }
      }
      if (!annullato && stream) timer = window.setTimeout(ciclo, PASSO_MS)
    }

    const avvia = async () => {
      if (avviando) return
      if (!navigator.mediaDevices?.getUserMedia) { setStato('missing'); return }
      avviando = true
      try {
        const s = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        })
        if (annullato || document.hidden || finito.current) { s.getTracks().forEach((tr) => tr.stop()); return }
        stream = s
        const video = videoRef.current
        if (video) {
          video.srcObject = s
          // Senza await: in WebKit play() su uno stream puo' restare in sospeso
          // finche' non arriva il primo fotogramma, e il pannello resterebbe su
          // "Avvio". Il ciclo sotto aspetta comunque readyState >= 2.
          video.play().catch(() => {})
        }
        decoder ??= await getQrDecoder()
        if (annullato) { ferma(); return }
        setStato('active')
        void ciclo()
      } catch (e) {
        const nome = e instanceof DOMException ? e.name : ''
        setStato(nome === 'NotAllowedError' || nome === 'SecurityError' ? 'denied'
          : nome === 'NotFoundError' || nome === 'OverconstrainedError' ? 'missing' : 'failed')
      } finally {
        avviando = false
      }
    }

    const onVisibilita = () => {
      if (document.hidden) ferma()
      else if (!stream && !finito.current) void avvia()
    }

    void avvia()
    document.addEventListener('visibilitychange', onVisibilita)
    return () => {
      annullato = true
      document.removeEventListener('visibilitychange', onVisibilita)
      ferma()
    }
  }, [])

  const daFoto = async (file: File | undefined) => {
    if (!file) return
    setLeggendoFoto(true)
    setAvviso(null)
    try {
      const text = await decodeQrPhoto(await loadImageFile(file))
      if (!text) setAvviso({ chiave: 'chat.qrScan.noQrInPhoto' })
      else valuta(text)
    } catch {
      setAvviso({ chiave: 'chat.qrScan.noQrInPhoto' })
    } finally {
      setLeggendoFoto(false)
    }
  }

  const problema = stato === 'denied' ? t('chat.qrScan.denied')
    : stato === 'missing' ? t('chat.qrScan.noCamera')
    : stato === 'failed' ? t('chat.qrScan.cameraError') : null

  return (
    <Modal onClose={onClose} onBack={onBack} title={title ?? t('chat.qrScan.title')} maxWidth="max-w-md">
      <div className="p-5 space-y-4">
        <div className="relative mx-auto w-full max-w-[min(100%,24rem)] aspect-square rounded-2xl overflow-hidden bg-black">
          <video
            ref={videoRef}
            // iOS: senza playsInline il video apre il player a schermo intero.
            playsInline
            muted
            aria-hidden="true"
            className={`absolute inset-0 w-full h-full object-cover ${stato === 'active' ? '' : 'invisible'}`}
          />
          {stato === 'active' && (
            <div aria-hidden="true" className="absolute inset-[15%] rounded-2xl border-2 border-white/90 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
          )}
          {stato === 'starting' && (
            <div className="absolute inset-0 flex items-center justify-center">
              <span className="w-8 h-8 border-2 border-white/80 border-t-transparent rounded-full animate-spin" aria-hidden="true" />
            </div>
          )}
          {problema && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center text-white">
              <Icon name="camera" className="w-8 h-8 opacity-80" />
              <p className="text-sm">{problema}</p>
            </div>
          )}
        </div>

        <p role="status" aria-live="polite" className={`text-sm text-center min-h-[1.25rem] ${avviso ? 'text-amber-700 dark:text-amber-300' : 'text-gray-600 dark:text-gray-300'}`}>
          {avviso ?? (stato === 'active' ? (aimText ?? t('chat.qrScan.aim')) : stato === 'starting' ? t('chat.qrScan.starting') : '')}
        </p>

        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => { void daFoto(e.target.files?.[0]); e.target.value = '' }}
        />
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={leggendoFoto}
          className="w-full py-2.5 touch:min-h-11 inline-flex items-center justify-center gap-2 rounded-xl border border-gray-200 dark:border-amoled-border text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-amoled-elevated transition-colors disabled:opacity-50"
        >
          <Icon name="image" className="w-4 h-4" />
          {leggendoFoto ? t('chat.qrScan.readingPhoto') : t('chat.qrScan.fromPhoto')}
        </button>
        <p className="text-xs text-center text-gray-500 dark:text-gray-400">{t('chat.qrScan.privacy')}</p>
      </div>
    </Modal>
  )
}
