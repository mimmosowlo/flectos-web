// Helpers puri per scripts/verifica-bindings.mjs (FL-67 / CF-01).
// Separati dal CLI cosi' possono essere testati in Vitest senza rete o process.exit.

/**
 * I binding presenti in produzione, letti dalla risposta dell'API.
 *
 * Fail-closed sulla FORMA: se la risposta non ha `deployment_configs.production`
 * ritorna null, cosi' il chiamante puo' uscire con esito 2 invece di concludere
 * «tutto a posto» da una risposta che non ha capito.
 */
export function bindingInProduzione(risposta) {
  const produzione = risposta?.deployment_configs?.production
  if (!produzione || typeof produzione !== 'object') return null
  const presenti = new Set()
  // Variabili e segreti: un oggetto nome -> { type, value|null }.
  for (const nome of Object.keys(produzione.env_vars ?? {})) presenti.add(nome)
  // Binding veri: mappe di nome -> config, con forme diverse per tipo.
  for (const chiave of ['d1_databases', 'r2_buckets', 'kv_namespaces', 'analytics_engine_datasets', 'services', 'ai']) {
    for (const nome of Object.keys(produzione[chiave] ?? {})) presenti.add(nome)
  }
  // I Durable Object sono una lista di { name, class_name }.
  for (const b of produzione.durable_objects?.bindings ?? []) {
    if (b?.name) presenti.add(b.name)
  }
  return presenti
}

/**
 * Verifica l'isolamento fra `deployment_configs.preview` e `production` (CF-01).
 *
 * Regole:
 * - Nessuna condivisione di D1 (id), R2 (name), KV (namespace_id) o DO (script_name, class_name).
 * - Se Preview condivide un D1 con Production e definisce `ADMIN_PUBKEYS` (specie
 *   se diversa), segnala violazione esplicita senza stampare segreti.
 * - Segreti presenti anche in Preview: segnalati col solo nome (MAI il valore) se
 *   condividono storage con Production, se coincidono in chiaro, o se
 *   `opts.allowPreviewSecrets !== true`.
 */
export function controllaIsolamentoPreview(risposta, elenco, opts = {}) {
  const production = risposta?.deployment_configs?.production
  const preview = risposta?.deployment_configs?.preview
  if (!preview || typeof preview !== 'object' || !production || typeof production !== 'object') {
    return { violazioni: [], avvisi: [] }
  }

  const violazioni = []
  const avvisi = []
  const d1Condivisi = []
  let storageCondiviso = false

  // D1 databases (confronto su id)
  const prodD1ById = new Map()
  for (const [name, cfg] of Object.entries(production.d1_databases ?? {})) {
    if (cfg?.id) prodD1ById.set(cfg.id, name)
  }
  for (const [name, cfg] of Object.entries(preview.d1_databases ?? {})) {
    const prodName = cfg?.id ? prodD1ById.get(cfg.id) : undefined
    if (prodName) {
      storageCondiviso = true
      d1Condivisi.push(`${name}=${cfg.id}`)
      violazioni.push(
        `D1 condiviso tra Preview (${name}) e Production (${prodName}): id=${cfg.id}`,
      )
    }
  }

  // R2 buckets (confronto su name)
  const prodR2ByName = new Map()
  for (const [bindingName, cfg] of Object.entries(production.r2_buckets ?? {})) {
    if (cfg?.name) prodR2ByName.set(cfg.name, bindingName)
  }
  for (const [bindingName, cfg] of Object.entries(preview.r2_buckets ?? {})) {
    const prodBinding = cfg?.name ? prodR2ByName.get(cfg.name) : undefined
    if (prodBinding) {
      storageCondiviso = true
      violazioni.push(
        `R2 bucket condiviso tra Preview (${bindingName}) e Production (${prodBinding}): name=${cfg.name}`,
      )
    }
  }

  // KV namespaces (confronto su namespace_id)
  const prodKvById = new Map()
  for (const [bindingName, cfg] of Object.entries(production.kv_namespaces ?? {})) {
    if (cfg?.namespace_id) prodKvById.set(cfg.namespace_id, bindingName)
  }
  for (const [bindingName, cfg] of Object.entries(preview.kv_namespaces ?? {})) {
    const prodBinding = cfg?.namespace_id ? prodKvById.get(cfg.namespace_id) : undefined
    if (prodBinding) {
      storageCondiviso = true
      violazioni.push(
        `KV namespace condiviso tra Preview (${bindingName}) e Production (${prodBinding}): namespace_id=${cfg.namespace_id}`,
      )
    }
  }

  // Durable Objects (confronto su script_name + class_name)
  const prodDoByKey = new Map()
  for (const b of production.durable_objects?.bindings ?? []) {
    if (b?.class_name) {
      prodDoByKey.set(`${b.script_name ?? ''}:${b.class_name}`, b.name ?? b.class_name)
    }
  }
  for (const b of preview.durable_objects?.bindings ?? []) {
    const key = b?.class_name ? `${b.script_name ?? ''}:${b.class_name}` : ''
    const prodName = key ? prodDoByKey.get(key) : undefined
    if (prodName) {
      storageCondiviso = true
      violazioni.push(
        `Durable Object condiviso tra Preview (${b.name ?? b.class_name}) e Production (${prodName}): ${key}`,
      )
    }
  }

  const prodEnv = production.env_vars ?? {}
  const previewEnv = preview.env_vars ?? {}

  // ADMIN_PUBKEYS su D1 condiviso
  if (d1Condivisi.length > 0) {
    const hasPreviewAdmin = Object.prototype.hasOwnProperty.call(previewEnv, 'ADMIN_PUBKEYS')
    const prodAdmin = typeof prodEnv.ADMIN_PUBKEYS?.value === 'string' ? prodEnv.ADMIN_PUBKEYS.value.trim() : ''
    const previewAdmin = typeof previewEnv.ADMIN_PUBKEYS?.value === 'string' ? previewEnv.ADMIN_PUBKEYS.value.trim() : ''
    if (hasPreviewAdmin && previewAdmin !== prodAdmin) {
      violazioni.push(
        `ADMIN_PUBKEYS in Preview differisce da Production sullo stesso D1 (${d1Condivisi.join(', ')}) — un admin Preview ha privilegi amministrativi sul DB di produzione`,
      )
    } else if (hasPreviewAdmin) {
      violazioni.push(
        `ADMIN_PUBKEYS presente in Preview sullo stesso D1 (${d1Condivisi.join(', ')}) — un admin Preview ha privilegi amministrativi sul DB di produzione`,
      )
    }
  }

  // Segreti presenti anche in Preview (mai stampare i valori!)
  const secretNames = new Set()
  for (const voce of elenco?.pages?.binding ?? []) {
    if (voce?.tipo === 'secret' && voce?.nome) secretNames.add(voce.nome)
  }
  for (const [nome, cfg] of Object.entries(prodEnv)) {
    if (cfg?.type === 'secret_text') secretNames.add(nome)
  }

  for (const nome of [...secretNames].sort()) {
    if (!Object.prototype.hasOwnProperty.call(previewEnv, nome)) continue
    const previewVal = previewEnv[nome]?.value ?? null
    const prodVal = prodEnv[nome]?.value ?? null
    const valIdentici = previewVal !== null && previewVal === prodVal
    if (storageCondiviso || valIdentici || opts.allowPreviewSecrets !== true) {
      violazioni.push(`Secret '${nome}' presente anche in Preview (isolare o rimuovere da Preview)`)
    }
  }

  return { violazioni, avvisi }
}
