import { useState, useRef } from 'react'
import { Icon } from '../ui/Icon'
import { t, useTranslation } from '../../i18n'
import type { Messaggio } from '../../i18n/messaggio'

interface Props {
  onRecordingComplete: (file: File) => void
  /** Notifica un errore leggibile (permesso negato, niente mic, non supportato…). */
  onError?: (messaggio: Messaggio) => void
}

// Traduce l'errore di getUserMedia/MediaRecorder in un messaggio per l'utente. I
// messaggi vivono nel dizionario: qui resta solo la MAPPATURA fra nome
// dell'errore e testo, che è la cosa che i test devono difendere. I
// nomi seguono la spec (NotAllowedError, NotFoundError, …); il default copre i casi
// non standard (WebView, TypeError da mediaDevices assente).
export function micErrorMessage(err: unknown): string {
  const name = typeof err === 'object' && err && 'name' in err ? (err as { name?: string }).name : undefined
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return t('chat.mic.denied')
    case 'NotFoundError':
    case 'OverconstrainedError':
      return t('chat.mic.notFound')
    case 'NotReadableError':
      return t('chat.mic.busy')
    default:
      return t('chat.mic.unsupported')
  }
}

export function VoiceRecorder({ onRecordingComplete, onError }: Props) {
  const [isRecording, setIsRecording] = useState(false)
  const mediaRecorder = useRef<MediaRecorder | null>(null)
  const chunks = useRef<Blob[]>([])
  const isStarting = useRef(false)
  // `useTranslation` e non il `t` importato: l'etichetta del pulsante viene
  // DISEGNATA, quindi deve cambiare quando cambia la lingua, senza ricaricare.
  // Il `t` del modulo resta per `micErrorMessage`, che gira dentro un catch e
  // non disegna niente.
  const { t: tr } = useTranslation()

  const stop = () => {
    if (!mediaRecorder.current || mediaRecorder.current.state === 'inactive') return
    mediaRecorder.current.stop()
    setIsRecording(false)
  }

  const start = async () => {
    if (isStarting.current || isRecording) return
    // Feature-detection: secure context assente o browser che non espone le API
    // (vecchi WebView) → messaggio esplicito invece di un TypeError silenzioso.
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      onError?.({ chiave: 'chat.mic.notSupported' })
      return
    }
    isStarting.current = true
    let stream: MediaStream | undefined
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })

      // Rilevamento progressivo mimeType, Safari non supporta webm
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/mp4')
          ? 'audio/mp4'
          : ''

      const mr = new MediaRecorder(stream, mimeType ? { mimeType } : {})

      mr.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.current.push(e.data)
      }

      mr.onstop = () => {
        // Leggi il mimeType REALE dal recorder (non quello dichiarato nel costruttore)
        // Su Safari con mimeType='' il browser sceglie audio/mp4 internamente
        const realType = mr.mimeType || mimeType || 'audio/mp4'
        const ext = realType.includes('mp4') ? 'mp4'
                  : realType.includes('ogg') ? 'ogg'
                  : 'webm'
        const blob = new Blob(chunks.current, { type: realType })
        onRecordingComplete(new File([blob], `voice-${Date.now()}.${ext}`, { type: realType }))
        chunks.current = []
        stream!.getTracks().forEach(t => t.stop())
      }

      mr.start()
      mediaRecorder.current = mr
      setIsRecording(true)
    } catch (err) {
      stream?.getTracks().forEach(t => t.stop())
      console.error('MediaRecorder errore:', err)
      onError?.({ testo: micErrorMessage(err) })
    } finally {
      isStarting.current = false
    }
  }

  const handleClick = () => {
    if (isRecording) {
      stop()
    } else {
      start()
    }
  }

  return (
    <button
      onClick={handleClick}
      className={`w-10 h-10 rounded-full transition-colors flex items-center justify-center shrink-0 ${
        isRecording
          ? 'bg-red-500 animate-pulse text-white'
          : 'bg-gray-100 dark:bg-amoled-elevated text-gray-500 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-amoled-muted'
      }`}
      aria-label={isRecording ? tr('chat.voice.stop') : tr('chat.voice.record')}
    >
      <Icon name="mic" className="w-5 h-5" />
    </button>
  )
}
