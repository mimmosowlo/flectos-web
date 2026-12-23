/* Anti-FOUC (#P2). Script same-origin BLOCCANTE in <head>: applica la classe
   `dark` su <html> PRIMA del primo paint, così chi ha il SO/preferenza in dark
   non vede il flash di sfondo chiaro prima che React monti.
   Same-origin ⇒ consentito dalla CSP `script-src 'self'` (niente unsafe-inline).
   Logica identica a themeStore/main.tsx: se l'utente ha scelto a mano (isManual)
   si usa il tema salvato, altrimenti si segue prefers-color-scheme. */
(function () {
  try {
    var raw = localStorage.getItem('nostr-theme');
    var isManual = false, theme = null;
    if (raw) {
      var p = JSON.parse(raw);
      isManual = !!(p && p.state && p.state.isManual);
      theme = p && p.state ? p.state.theme : null;
    }
    var preferDark = window.matchMedia
      && window.matchMedia('(prefers-color-scheme: dark)').matches;
    var dark = isManual ? theme === 'dark' : preferDark;
    if (dark) document.documentElement.classList.add('dark');
    var color = dark ? '#000000' : '#F9FAFB';
    var setThemeColor = function () {
      var meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', color);
    };
    setThemeColor();
    if (!document.querySelector('meta[name="theme-color"]')) {
      document.addEventListener('DOMContentLoaded', setThemeColor, { once: true });
    }
  } catch (e) { /* localStorage non disponibile: resta il tema light di default */ }
})();
