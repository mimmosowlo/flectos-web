import { lazy, Suspense } from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import { useAuthStore } from './store/authStore'
import { LoginScreen } from './components/auth/LoginScreen'
import { GroupJoinPage } from './components/group/GroupJoinPage'
import { Nip05Page } from './components/nip05/Nip05Page'
import { LandingPage } from './components/landing/LandingPage'
import { PrivacyPage } from './components/legal/PrivacyPage'
import { TermsPage } from './components/legal/TermsPage'
import { SecurityPage } from './components/legal/SecurityPage'
import { UpdateBanner } from './components/ui/UpdateBanner'
import { GlobalUpgradeModal } from './components/blossom/GlobalUpgradeModal'

const ChatLayout = lazy(() =>
  import('./components/chat/ChatLayout').then(m => ({ default: m.ChatLayout }))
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
// destinazioni del progetto sono stringhe letterali scritte a mano — nessuna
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
        element={isAuthenticated ? <Navigate to="/" replace /> : <LoginScreen />}
      />
      <Route path="/s/:sha" element={<Suspense fallback={RouteSpinner}><SharePage /></Suspense>} />
      <Route path="/group/join" element={<GroupJoinPage />} />
      {/* Registrazione NIP-05 @flectos.com: pubblica, gestisce da sé lo stato di login */}
      <Route path="/nip05" element={<Nip05Page />} />
      {/* Audit operatore dei reminder inviati: il gate admin è lato server (403) */}
      <Route
        path="/admin/reminders"
        element={<Suspense fallback={RouteSpinner}><AdminRemindersPage /></Suspense>}
      />
      {/* Pagine pubbliche, accessibili anche senza login */}
      <Route path="/privacy" element={<PrivacyPage />} />
      <Route path="/terms" element={<TermsPage />} />
      {/* Politica di divulgazione: e' il bersaglio del campo `Policy` di
          security.txt (RFC 9116), che prima non c'era. */}
      <Route path="/security" element={<SecurityPage />} />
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
