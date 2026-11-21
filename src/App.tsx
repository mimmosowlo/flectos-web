import { lazy, Suspense } from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import { useAuthStore } from './store/authStore'
import { LandingPage } from './components/landing/LandingPage'
import { UpdateBanner } from './components/ui/UpdateBanner'
import { GlobalUpgradeModal } from './components/blossom/GlobalUpgradeModal'

const ChatLayout = lazy(() =>
  import('./components/chat/ChatLayout').then(m => ({ default: m.ChatLayout }))
)

// Registration policy/payment code is needed only when opening this route.
const Nip05Page = lazy(() =>
  import('./components/nip05/Nip05Page').then(m => ({ default: m.Nip05Page }))
)

const DrivePage = lazy(() =>
  import('./components/drive/DrivePage').then(m => ({ default: m.DrivePage }))
)

// Pagina pubblica di un file condiviso: nessun login, la chiave è nel link.
const SharePage = lazy(() =>
  import('./components/drive/SharePage').then(m => ({ default: m.SharePage }))
)

// Pagina admin (niche + tira dentro NostrClient per risolvere i nomi): lazy,
// così non pesa sul bundle iniziale di landing/login.
const AdminRemindersPage = lazy(() =>
  import('./components/nip05/AdminRemindersPage').then(m => ({ default: m.AdminRemindersPage }))
)

const PrivacyPage=lazy(()=>import('./components/legal/PrivacyPage').then(m=>({default:m.PrivacyPage})))

const TermsPage=lazy(()=>import('./components/legal/TermsPage').then(m=>({default:m.TermsPage})))

const SecurityPage=lazy(()=>import('./components/legal/SecurityPage').then(m=>({default:m.SecurityPage})))

const LoginScreen=lazy(()=>import('./components/auth/LoginScreen').then(m=>({default:m.LoginScreen})))

const GroupJoinPage=lazy(()=>import('./components/group/GroupJoinPage').then(m=>({default:m.GroupJoinPage})))

const RouteSpinner = (
  <div className="flex h-[100dvh] items-center justify-center bg-gray-50 dark:bg-amoled-bg">
    <div className="w-8 h-8 rounded-full border-2 border-purple-500 border-t-transparent animate-spin" />
  </div>
)

// ── Prima di scrivere una navigazione DINAMICA, leggi questo ────────────────
//
// React Router 6.x ha due open redirect noti (GHSA-wrjc-x8rr-h8h6 e il
// CVE-2025-68470 che quello aggira): una destinazione controllata da un
// attaccante, passata a `<Link to>` o a `navigate()`, può portare fuori
// dall'origine. La correzione esiste solo nella 7.18+, cioè un salto di major.
//
// Non abbiamo aggiornato, e la ragione è verificabile: al 2026-09-05 TUTTE le
// destinazioni del progetto sono stringhe letterali scritte a mano, nessuna
// arriva da un URL, da un evento Nostr o da un input. Senza sorgente
// controllabile dall'esterno, il difetto non è raggiungibile.
//
// Quel presupposto si può rompere in silenzio. Se stai per scrivere
// `navigate(qualcosa)` o `<Link to={qualcosa}>` dove `qualcosa` non è una
// costante, allora la vulnerabilità torna reale e va affrontata: o si valida la
// destinazione contro un elenco chiuso di percorsi, o si aggiorna a React
// Router 7.18+ (major: cambia la gestione degli errori e le API dei data
// router, va riverificato anche il deep link dalle notifiche).
export default function App() {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated)

  return (
    <>
    <UpdateBanner />
    <GlobalUpgradeModal />
    <Routes>
      <Route
        path="/drive"
        element={
          isAuthenticated ? (
            <Suspense fallback={RouteSpinner}><DrivePage /></Suspense>
          ) : (
            <Navigate to="/login" replace />
          )
        }
      />
      <Route
        path="/login"
        element={isAuthenticated ? <Navigate to="/" replace /> : <Suspense fallback={RouteSpinner}><LoginScreen /></Suspense>}
      />
      <Route path="/s/:sha" element={<Suspense fallback={RouteSpinner}><SharePage /></Suspense>} />
      <Route path="/group/join" element={<Suspense fallback={RouteSpinner}><GroupJoinPage /></Suspense>} />
      {/* Registrazione NIP-05 @flectos.com: pubblica, gestisce da sé lo stato di login */}
      <Route path="/nip05" element={<Suspense fallback={RouteSpinner}><Nip05Page /></Suspense>} />
      {/* Audit operatore dei reminder inviati: il gate admin è lato server (403) */}
      <Route
        path="/admin/reminders"
        element={<Suspense fallback={RouteSpinner}><AdminRemindersPage /></Suspense>}
      />
      {/* Pagine pubbliche, accessibili anche senza login */}
      <Route path="/privacy" element={<Suspense fallback={RouteSpinner}><PrivacyPage /></Suspense>} />
      <Route path="/terms" element={<Suspense fallback={RouteSpinner}><TermsPage /></Suspense>} />
      {/* Politica di divulgazione: e' il bersaglio del campo `Policy` di
          security.txt (RFC 9116), che prima non c'era. */}
      <Route path="/security" element={<Suspense fallback={RouteSpinner}><SecurityPage /></Suspense>} />
      <Route
        path="/*"
        element={
          isAuthenticated ? (
            <Suspense fallback={
              <div className="flex h-[100dvh] items-center justify-center bg-gray-50 dark:bg-amoled-bg">
                <div className="w-8 h-8 rounded-full border-2 border-purple-500 border-t-transparent animate-spin" />
              </div>
            }>
              <ChatLayout />
            </Suspense>
          ) : (
            // Visitatore non autenticato: la landing pubblica spiega Flectos
            // prima di mandarlo al login (il CTA della landing porta a /login).
            <LandingPage />
          )
        }
      />
    </Routes>
    </>
  )
}
