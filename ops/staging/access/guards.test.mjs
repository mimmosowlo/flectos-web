import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  accountAtteso,
  appEquivalente,
  appRientraNelPiano,
  baseStaging,
  pianificaRollback,
  hostConsentito,
  policyEquivalente,
  redirectAccessValido,
} from './guards.mjs'

const ACCOUNT = 'e73728dbe06dbd9a0813e45e11a83b14'
const AUTH_DOMAIN = 'summer-heart-34e6.cloudflareaccess.com'

const policyAttesa = {
  name: 'flectos-staging — identità autorizzate',
  decision: 'allow',
  include: [{ email: { email: 'operatore@example.com' } }],
  exclude: [],
  require: [],
}

const appAttesa = {
  name: 'flectos-staging — sito',
  domain: 'flectos-staging.pages.dev',
  type: 'self_hosted',
  session_duration: '8h',
  auto_redirect_to_identity: true,
  destinations: [{ type: 'public', uri: 'flectos-staging.pages.dev' }],
  allowed_idps: ['f657513d-c93b-4a08-9624-24f652d96eca'],
  policies: [{ id: '0d70e28e-1505-4254-9970-3f6f56a32d8d', precedence: 1 }],
}

test('account: accetta solo l’account atteso e unico', () => {
  assert.equal(accountAtteso({ authenticated: true, accounts: [{ id: ACCOUNT }] }, ACCOUNT), true)
  assert.equal(accountAtteso({ authenticated: true, accounts: [{ id: '1ccdd3562b23d61fc3e44930873d6549' }] }, ACCOUNT), false)
  assert.equal(accountAtteso({ authenticated: true, accounts: [{ id: ACCOUNT }, { id: 'altro' }] }, ACCOUNT), false)
  assert.equal(accountAtteso({ authenticated: false, accounts: [] }, ACCOUNT), false)
})

test('policy: regole Include in più ampliano l’accesso e vanno rifiutate', () => {
  assert.equal(policyEquivalente(structuredClone(policyAttesa), policyAttesa), true)
  const conEmailInPiu = structuredClone(policyAttesa)
  conEmailInPiu.include.push({ email: { email: 'intruso@example.com' } })
  assert.equal(policyEquivalente(conEmailInPiu, policyAttesa), false)

  const conEveryone = structuredClone(policyAttesa)
  conEveryone.include.push({ everyone: {} })
  assert.equal(policyEquivalente(conEveryone, policyAttesa), false)

  const conServiceToken = structuredClone(policyAttesa)
  conServiceToken.include.push({ service_token: { token_id: 'x' } })
  assert.equal(policyEquivalente(conServiceToken, policyAttesa), false)
})

test('policy: require/exclude non vuoti o decision diversa non sono equivalenti', () => {
  const conRequire = structuredClone(policyAttesa)
  conRequire.require = [{ country: { country_code: 'IT' } }]
  assert.equal(policyEquivalente(conRequire, policyAttesa), false)

  const conExclude = structuredClone(policyAttesa)
  conExclude.exclude = [{ email: { email: 'x@example.com' } }]
  assert.equal(policyEquivalente(conExclude, policyAttesa), false)

  const deny = { ...structuredClone(policyAttesa), decision: 'deny' }
  assert.equal(policyEquivalente(deny, policyAttesa), false)
})

test('app: un IdP diverso non è equivalente', () => {
  const conIdpDiverso = structuredClone(appAttesa)
  conIdpDiverso.allowed_idps = ['f968fcdf-a675-45c4-87e0-35ad679969e0']
  assert.equal(appEquivalente(conIdpDiverso, appAttesa), false)

  const conDueIdp = structuredClone(appAttesa)
  conDueIdp.allowed_idps = [...conDueIdp.allowed_idps, 'f968fcdf-a675-45c4-87e0-35ad679969e0']
  assert.equal(appEquivalente(conDueIdp, appAttesa), false)
})

test('app: destinazioni, policy, override e sessione sono confrontati in modo stretto', () => {
  assert.equal(appEquivalente(structuredClone(appAttesa), appAttesa), true)

  const conDestinazioneInPiu = structuredClone(appAttesa)
  conDestinazioneInPiu.destinations.push({ type: 'public', uri: 'altro.example.com' })
  assert.equal(appEquivalente(conDestinazioneInPiu, appAttesa), false)

  const conOverride = structuredClone(appAttesa)
  conOverride.destinations[0].overrides = [{ behavior: 'public', path_pattern: '/api/*' }]
  assert.equal(appEquivalente(conOverride, appAttesa), false)

  const conPolicyInPiu = structuredClone(appAttesa)
  conPolicyInPiu.policies.push({ id: '1236b44c-cbf9-47f5-bb92-3edac2b9ba9b', precedence: 2 })
  assert.equal(appEquivalente(conPolicyInPiu, appAttesa), false)

  const conSessioneLunga = structuredClone(appAttesa)
  conSessioneLunga.session_duration = '24h'
  assert.equal(appEquivalente(conSessioneLunga, appAttesa), false)
})

test('redirect: solo il team domain esatto è valido', () => {
  assert.equal(redirectAccessValido(`https://${AUTH_DOMAIN}/cdn-cgi/access/login/x`, AUTH_DOMAIN), true)
  assert.equal(redirectAccessValido(`https://evil.test/?x=${AUTH_DOMAIN}`, AUTH_DOMAIN), false)
  assert.equal(redirectAccessValido(`https://${AUTH_DOMAIN}.evil.test/`, AUTH_DOMAIN), false)
  assert.equal(redirectAccessValido(`http://${AUTH_DOMAIN}/`, AUTH_DOMAIN), false)
  assert.equal(redirectAccessValido('', AUTH_DOMAIN), false)
})

test('host: solo staging, mai produzione', () => {
  assert.equal(hostConsentito('https://flectos-staging.pages.dev'), true)
  assert.equal(hostConsentito('https://abc.flectos-staging.pages.dev'), true)
  assert.equal(hostConsentito('https://flectos.com'), false)
  assert.equal(hostConsentito('https://www.flectos.com'), false)
  assert.equal(hostConsentito('https://inbox.flectos.com'), false)
  assert.equal(hostConsentito('http://flectos-staging.pages.dev'), false)
  assert.equal(hostConsentito('https://evil.test/?x=flectos-staging.pages.dev'), false)
})

test('base di verifica: solo origine, niente frammento/query/path', () => {
  assert.equal(baseStaging('https://flectos-staging.pages.dev/'), 'https://flectos-staging.pages.dev')
  assert.equal(baseStaging('https://flectos-staging.pages.dev'), 'https://flectos-staging.pages.dev')
  assert.equal(baseStaging('https://abc.flectos-staging.pages.dev/'), 'https://abc.flectos-staging.pages.dev')
  // Il frammento non viene inviato: `base + '/api/...'` finirebbe sulla home.
  assert.equal(baseStaging('https://flectos-staging.pages.dev/#/chat'), null)
  assert.equal(baseStaging('https://flectos-staging.pages.dev/?x=1'), null)
  assert.equal(baseStaging('https://flectos-staging.pages.dev/chat'), null)
  assert.equal(baseStaging('https://flectos.com/'), null)
  assert.equal(baseStaging('http://flectos-staging.pages.dev/'), null)
})

const HOSTS = ['flectos-staging.pages.dev', '*.flectos-staging.pages.dev']

test('rollback: il perimetro è esclusivo, una destinazione esterna blocca tutto', () => {
  const sana = {
    domain: 'flectos-staging.pages.dev',
    destinations: [{ type: 'public', uri: 'flectos-staging.pages.dev' }],
  }
  assert.equal(appRientraNelPiano(sana, HOSTS), true)

  // Controesempio della revisione: app staging estesa a un host di produzione.
  const estesa = {
    domain: 'flectos-staging.pages.dev',
    destinations: [
      { type: 'public', uri: 'flectos-staging.pages.dev' },
      { type: 'public', uri: 'admin.flectos.com' },
    ],
  }
  assert.equal(appRientraNelPiano(estesa, HOSTS), false)

  // Dominio di produzione, anche con destinazione staging.
  const dominioEsterno = {
    domain: 'admin.flectos.com',
    destinations: [{ type: 'public', uri: 'flectos-staging.pages.dev' }],
  }
  assert.equal(appRientraNelPiano(dominioEsterno, HOSTS), false)

  // Una sola destinazione, ma diversa dal dominio.
  const destinazioneDiversa = {
    domain: 'flectos-staging.pages.dev',
    destinations: [{ type: 'public', uri: '*.flectos-staging.pages.dev' }],
  }
  assert.equal(appRientraNelPiano(destinazioneDiversa, HOSTS), false)

  // Override pubblico = esposizione di un path senza Access.
  const conOverride = {
    domain: 'flectos-staging.pages.dev',
    destinations: [{
      type: 'public',
      uri: 'flectos-staging.pages.dev',
      overrides: [{ behavior: 'public', path_pattern: '/api/*' }],
    }],
  }
  assert.equal(appRientraNelPiano(conOverride, HOSTS), false)

  // Nessuna destinazione, due destinazioni interne, host vuoto.
  assert.equal(appRientraNelPiano({ domain: 'flectos-staging.pages.dev', destinations: [] }, HOSTS), false)
  assert.equal(appRientraNelPiano({
    domain: 'flectos-staging.pages.dev',
    destinations: [
      { type: 'public', uri: 'flectos-staging.pages.dev' },
      { type: 'public', uri: '*.flectos-staging.pages.dev' },
    ],
  }, HOSTS), false)
  assert.equal(appRientraNelPiano({ domain: '', destinations: [] }, HOSTS), false)
})

const PIANO = {
  account: ACCOUNT,
  hosts: HOSTS,
  policy: { name: 'flectos-staging — identità autorizzate' },
}
const JOURNAL = {
  account: ACCOUNT,
  policy: { id: 'p1', created: true },
  apps: [{ id: 'a1', host: 'flectos-staging.pages.dev', created: true }],
}
const REMOTO_OK = {
  apps: [{
    id: 'a1',
    domain: 'flectos-staging.pages.dev',
    destinations: [{ type: 'public', uri: 'flectos-staging.pages.dev' }],
    policies: [{ id: 'p1' }],
  }],
  policies: [{ id: 'p1', name: 'flectos-staging — identità autorizzate' }],
}

test('rollback: journal valido pianifica senza cancellare', () => {
  const piano = pianificaRollback(JOURNAL, REMOTO_OK, PIANO)
  assert.deepEqual(piano.apps, [{ id: 'a1', host: 'flectos-staging.pages.dev' }])
  assert.deepEqual(piano.policy, { id: 'p1', name: 'flectos-staging — identità autorizzate' })
})

test('rollback: app staging estesa a un host di produzione blocca tutto', () => {
  const remoto = structuredClone(REMOTO_OK)
  remoto.apps[0].destinations.push({ type: 'public', uri: 'admin.flectos.com' })
  assert.throws(
    () => pianificaRollback(JOURNAL, remoto, PIANO),
    /admin\.flectos\.com/,
  )
})

test('rollback: dominio esterno, override, journal incoerente e policy estranea bloccano', () => {
  const dominioEsterno = structuredClone(REMOTO_OK)
  dominioEsterno.apps[0].domain = 'admin.flectos.com'
  // Journal coerente col dominio reale: così scatta il controllo di perimetro,
  // non quello di coerenza del journal.
  const journalDominioEsterno = structuredClone(JOURNAL)
  journalDominioEsterno.apps[0].host = 'admin.flectos.com'
  assert.throws(() => pianificaRollback(journalDominioEsterno, dominioEsterno, PIANO), /perimetro staging/)

  const conOverride = structuredClone(REMOTO_OK)
  conOverride.apps[0].destinations[0].overrides = [{ behavior: 'public', path_pattern: '/api/*' }]
  assert.throws(() => pianificaRollback(JOURNAL, conOverride, PIANO), /destinazioni\/override/)

  const journalIncoerente = structuredClone(JOURNAL)
  journalIncoerente.apps[0].host = 'altro.example'
  assert.throws(() => pianificaRollback(journalIncoerente, REMOTO_OK, PIANO), /journal incoerente/)

  const policyEstranea = structuredClone(REMOTO_OK)
  policyEstranea.policies[0].name = 'email mie'
  assert.throws(() => pianificaRollback(JOURNAL, policyEstranea, PIANO), /non è quella dello staging/)

  const altroAccount = structuredClone(JOURNAL)
  altroAccount.account = '1ccdd3562b23d61fc3e44930873d6549'
  assert.throws(() => pianificaRollback(altroAccount, REMOTO_OK, PIANO), /altro account/)

  assert.throws(() => pianificaRollback(JOURNAL, { apps: [], policies: [] }, PIANO), /non presente/)
})
