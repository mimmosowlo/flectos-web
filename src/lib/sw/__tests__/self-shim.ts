// workbox-core legge `self` al momento dell'import. In Vitest (ambiente Node)
// `self` non esiste: lo shim rende importabile la classe realmente installata,
// senza copiarne la logica.
const g = globalThis as unknown as { self?: unknown }
g.self ??= globalThis
