import { describe, it, expect } from 'vitest'
import { controllaIsolamentoPreview } from '../../scripts/lib/verifica-bindings-core.mjs'

const elenco = {
  pages: {
    progetto: 'flectos',
    binding: [
      { nome: 'PHOENIXD_PASSWORD', tipo: 'secret', richiesto: true },
      { nome: 'FLECTOS_SERVICE_NSEC', tipo: 'secret', richiesto: true },
      { nome: 'FCM_SERVICE_ACCOUNT', tipo: 'secret', richiesto: false },
    ],
  },
}

describe('CF-01 — isolamento Preview vs Production', () => {
  it('ritorna 0 violazioni quando Preview e\' completamente isolato', () => {
    const risposta = {
      deployment_configs: {
        production: {
          d1_databases: { DB: { id: 'prod-d1-id' } },
          r2_buckets: { BLOSSOM_BUCKET: { name: 'flectos-blossom' } },
          kv_namespaces: { CACHE: { namespace_id: 'prod-kv-id' } },
          env_vars: {
            ADMIN_PUBKEYS: { type: 'plain_text', value: 'be97ac69' },
            PHOENIXD_PASSWORD: { type: 'secret_text', value: null },
          },
        },
        preview: {
          d1_databases: { DB: { id: 'preview-d1-id' } },
          r2_buckets: { BLOSSOM_BUCKET: { name: 'flectos-blossom-staging' } },
          kv_namespaces: { CACHE: { namespace_id: 'preview-kv-id' } },
          env_vars: {
            ADMIN_PUBKEYS: { type: 'plain_text', value: 'f090eef8' },
          },
        },
      },
    }
    expect(controllaIsolamentoPreview(risposta, elenco)).toEqual({ violazioni: [], avvisi: [] })
  })

  it('rileva lo scenario live CF-01 (D1/R2/secret condivisi e ADMIN_PUBKEYS diversa) senza stampare valori segreti', () => {
    const secretVal = 'super-secret-value-never-print'
    const risposta = {
      deployment_configs: {
        production: {
          d1_databases: { DB: { id: 'd1-flectos-nip05' } },
          r2_buckets: {
            BLOSSOM_BUCKET: { name: 'flectos-blossom' },
            ANDROID_RELEASES_BUCKET: { name: 'flectos-android-releases' },
          },
          env_vars: {
            ADMIN_PUBKEYS: { type: 'plain_text', value: 'be97ac69' },
            PHOENIXD_PASSWORD: { type: 'secret_text', value: secretVal },
            FLECTOS_SERVICE_NSEC: { type: 'secret_text', value: null },
          },
        },
        preview: {
          d1_databases: { DB: { id: 'd1-flectos-nip05' } },
          r2_buckets: {
            BLOSSOM_BUCKET: { name: 'flectos-blossom' },
            ANDROID_RELEASES_BUCKET: { name: 'flectos-android-releases' },
          },
          env_vars: {
            ADMIN_PUBKEYS: { type: 'plain_text', value: 'f090eef8' },
            PHOENIXD_PASSWORD: { type: 'secret_text', value: secretVal },
            FLECTOS_SERVICE_NSEC: { type: 'secret_text', value: null },
          },
        },
      },
    }
    const { violazioni } = controllaIsolamentoPreview(risposta, elenco)
    const testo = violazioni.join('\n')
    expect(testo).toContain('D1 condiviso tra Preview (DB) e Production (DB): id=d1-flectos-nip05')
    expect(testo).toContain('R2 bucket condiviso tra Preview (BLOSSOM_BUCKET) e Production (BLOSSOM_BUCKET): name=flectos-blossom')
    expect(testo).toContain('R2 bucket condiviso tra Preview (ANDROID_RELEASES_BUCKET) e Production (ANDROID_RELEASES_BUCKET): name=flectos-android-releases')
    expect(testo).toContain('ADMIN_PUBKEYS in Preview differisce da Production sullo stesso D1')
    expect(testo).toContain("Secret 'PHOENIXD_PASSWORD' presente anche in Preview")
    expect(testo).toContain("Secret 'FLECTOS_SERVICE_NSEC' presente anche in Preview")
    expect(testo).not.toContain(secretVal)
  })

  it('ritorna 0 violazioni quando deployment_configs.preview manca', () => {
    const risposta = {
      deployment_configs: {
        production: {
          d1_databases: { DB: { id: 'prod-d1' } },
        },
      },
    }
    expect(controllaIsolamentoPreview(risposta, elenco)).toEqual({ violazioni: [], avvisi: [] })
  })

  it('con storage isolato rispetta allowPreviewSecrets', () => {
    const risposta = {
      deployment_configs: {
        production: {
          d1_databases: { DB: { id: 'prod-d1' } },
          env_vars: {
            PHOENIXD_PASSWORD: { type: 'secret_text', value: null },
          },
        },
        preview: {
          d1_databases: { DB: { id: 'preview-d1' } },
          env_vars: {
            PHOENIXD_PASSWORD: { type: 'secret_text', value: null },
          },
        },
      },
    }
    expect(controllaIsolamentoPreview(risposta, elenco, { allowPreviewSecrets: true }).violazioni).toEqual([])
    expect(controllaIsolamentoPreview(risposta, elenco, { allowPreviewSecrets: false }).violazioni).toEqual([
      "Secret 'PHOENIXD_PASSWORD' presente anche in Preview (isolare o rimuovere da Preview)",
    ])
  })
})
