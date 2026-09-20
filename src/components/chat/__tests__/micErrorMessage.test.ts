// Mappatura degli errori microfono in messaggi utente (prima erano solo
// console.error → il tap sul mic non dava alcun feedback su browser non supportati
// o con permesso negato).
//
// I test confrontano con le CHIAVI del dizionario, non con le frasi. Prima
// cercavano sottostringhe italiane («permesso», «microfono», «occupato»), e
// tradurre i messaggi li ha rotti: è il segnale giusto, perché l'oggetto di
// questo test è la MAPPATURA fra nome dell'errore e messaggio, non la lingua in
// cui il messaggio è scritto.
import { describe, it, expect } from 'vitest'
import { micErrorMessage } from '../VoiceRecorder'
import { t } from '../../../i18n'

describe('micErrorMessage', () => {
  it('permesso negato', () => {
    expect(micErrorMessage({ name: 'NotAllowedError' })).toBe(t('chat.mic.denied'))
    expect(micErrorMessage({ name: 'SecurityError' })).toBe(t('chat.mic.denied'))
  })
  it('nessun microfono', () => {
    expect(micErrorMessage({ name: 'NotFoundError' })).toBe(t('chat.mic.notFound'))
    expect(micErrorMessage({ name: 'OverconstrainedError' })).toBe(t('chat.mic.notFound'))
  })
  it('microfono occupato', () => {
    expect(micErrorMessage({ name: 'NotReadableError' })).toBe(t('chat.mic.busy'))
  })
  it('fallback per errori sconosciuti / TypeError', () => {
    expect(micErrorMessage(new TypeError('x'))).toBe(t('chat.mic.unsupported'))
    expect(micErrorMessage(undefined)).toBe(t('chat.mic.unsupported'))
    expect(micErrorMessage('boom')).toBe(t('chat.mic.unsupported'))
  })

  /**
   * I quattro casi devono restare QUATTRO messaggi distinti.
   *
   * Senza questo controllo, mappare tutto su una chiave sola passerebbe i test
   * sopra — che confrontano ciascun caso con la propria chiave, ma non
   * verificano che le chiavi siano diverse fra loro.
   */
  it('i quattro esiti non collassano in un messaggio solo', () => {
    const esiti = [
      micErrorMessage({ name: 'NotAllowedError' }),
      micErrorMessage({ name: 'NotFoundError' }),
      micErrorMessage({ name: 'NotReadableError' }),
      micErrorMessage(new TypeError('x')),
    ]
    expect(new Set(esiti).size).toBe(4)
  })
})
