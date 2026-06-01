import { useState } from 'react'
import { useAuthStore } from '../../store/authStore'
import { nip19 } from 'nostr-tools'
import { hexToBytes } from '@noble/hashes/utils'
import { getPublicKey } from '@noble/secp256k1'

function derivePublicKey(privkeyHex: string): string {
  return Buffer.from(getPublicKey(hexToBytes(privkeyHex))).toString('hex')
}

export function RestoreKeyBanner() {
  const { publicKey, loginMethod, restorePrivateKey, logout } = useAuthStore()
  const [input, setInput] = useState('')
  const [error, setError] = useState<string | null>(null)

  const handleRestore = () => {
    setError(null)
    try {
      let privkeyHex: string

      if (input.startsWith('nsec')) {
        const decoded = nip19.decode(input)
        if (decoded.type !== 'nsec') throw new Error('Formato non valido')
        const bytes = decoded.data as Uint8Array
        if (bytes.length !== 32) throw new Error('Chiave corrotta (lunghezza errata)')
        privkeyHex = Buffer.from(bytes).toString('hex')
      } else if (/^[0-9a-fA-F]{64}$/.test(input)) {
        privkeyHex = input.toLowerCase()
      } else {
        throw new Error('Inserisci una nsec valida o una chiave hex a 64 caratteri')
      }

      // Verifica che la chiave corrisponda alla pubkey salvata
      const derivedPubkey = derivePublicKey(privkeyHex)
      if (derivedPubkey !== publicKey) {
        throw new Error("Chiave errata: non corrisponde all'identità salvata")
      }

      restorePrivateKey(privkeyHex)
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Errore sconosciuto')
    }
  }

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm px-4">
      <div className="w-full max-w-sm bg-white dark:bg-amoled-surface rounded-2xl shadow-2xl p-6 space-y-4 border border-gray-200 dark:border-amoled-border">
        <div className="flex items-start gap-3">
          <span className="text-2xl">🔑</span>
          <div>
            <h2 className="font-semibold text-gray-900 dark:text-gray-100">Reinserisci la chiave privata</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
              Per ricevere i messaggi è necessaria la tua chiave privata.
              Non viene mai salvata su disco — va reinserita ad ogni apertura.
            </p>
          </div>
        </div>

        <div className="space-y-2">
          <label className="text-xs font-medium text-gray-600 dark:text-gray-400 uppercase tracking-wide">
            {loginMethod === 'nsec' ? 'Chiave nsec' : 'Chiave nsec o hex'}
          </label>
          <input
            type="password"
            value={input}
            onChange={(e) => { setInput(e.target.value); setError(null) }}
            onKeyDown={(e) => e.key === 'Enter' && handleRestore()}
            placeholder="nsec1..."
            autoFocus
            className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-amoled-border bg-gray-50 dark:bg-amoled-elevated text-gray-900 dark:text-gray-100 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-purple-500"
          />
          {error && (
            <p className="text-xs text-red-500 dark:text-red-400">{error}</p>
          )}
        </div>

        <button
          onClick={handleRestore}
          disabled={!input.trim()}
          className="w-full py-2.5 bg-purple-600 hover:bg-purple-700 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-xl text-sm font-medium transition-colors"
        >
          Sblocca e ricevi messaggi
        </button>

        <button
          onClick={logout}
          className="w-full py-2 text-gray-400 dark:text-gray-500 text-sm hover:text-red-500 transition-colors"
        >
          Esci e cambia identità
        </button>
      </div>
    </div>
  )
}
