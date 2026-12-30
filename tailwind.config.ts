import type { Config } from 'tailwindcss'
import plugin from 'tailwindcss/plugin'

const config: Config = {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        primary: '#6B21A8',
        'primary-light': '#7C3AED',
        surface: '#F9FAFB',
        bubble: {
          own: '#6B21A8',
          other: '#FFFFFF',
        },
        // Landing pubblica, token dedicati.
        // Prima questi valori vivevano come esadecimali sparsi nel componente:
        // promossi a token, così il contrasto si verifica in un punto solo.
        // `outline` non è decorativo: è il bordo dei pulsanti secondari e sta a
        // 3,3:1 su `bg`, il minimo che WCAG 1.4.11 chiede per identificare un
        // componente (il bordo precedente stava a 1,24:1).
        landing: {
          bg:      '#faf7ff',   // sfondo chiaro
          panel:   '#ffffff',   // schede e tabelle
          alt:     '#f3ebff',   // pannello Sostegno
          line:    '#e4d9f5',   // bordi e separatori visibili
          ink:     '#1c1428',   // titoli
          body:    '#3d3648',   // testo corrente
          outline: '#A577CB',   // bordo dei pulsanti secondari (3,3:1)
          ok:      '#15803d',   // stato "disponibile" (4,8:1)
          muted:   '#6b6478',   // stato neutro (5,4:1)
        },
        // Palette AMOLED, dark mode ottimizzata per schermi OLED
        amoled: {
          bg:       '#000000',   // sfondo principale, pixel OLED spenti = zero consumo
          surface:  '#0a0a0a',   // sidebar, card
          elevated: '#111111',   // input, bubble received, hover state
          border:   '#1f1f1f',   // bordi sottili
          muted:    '#2a2a2a',   // elementi disabilitati
        },
        obsidian: {
          tint: '#f5f0ff',
          line: '#e6dcf7',
          card: '#0d0a14',
          glow: 'rgba(124, 58, 237, 0.24)',
        }
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'sans-serif']
      },
      transitionTimingFunction: {
        'out-expo': 'cubic-bezier(0.22, 1, 0.36, 1)',
        'spring-soft': 'cubic-bezier(0.34, 1.36, 0.64, 1)',
      },
      boxShadow: {
        'violet-sm': '0 6px 18px -8px rgba(107, 33, 168, 0.38)',
        'violet-md': '0 14px 34px -14px rgba(107, 33, 168, 0.45)',
        'modal-light': '0 24px 60px -20px rgba(46, 16, 101, 0.28), 0 4px 16px -4px rgba(0, 0, 0, 0.08)',
        'modal-dark': '0 24px 64px -16px rgba(0, 0, 0, 0.92), 0 0 0 1px rgba(168, 85, 247, 0.14)',
      },
    }
  },
  plugins: [
    // `touch:` vale sui dispositivi in cui il puntatore principale e' il dito
    // (telefoni e tablet Android/iOS), qualunque sia la larghezza: un tablet a
    // 820px supera `sm:` ma si usa comunque col dito. Con mouse o trackpad non
    // si attiva, quindi il desktop resta com'e'. Serve a portare le aree di
    // tocco ad almeno 44px (Apple HIG; Android ne consiglia 48).
    // Variante e NON voce di `screens`: un breakpoint `raw` in `screens`
    // disattiva le varianti arbitrarie `min-[360px]:` (Tailwind 3 le supporta
    // solo con breakpoint semplici in px), e il wordmark della landing spariva.
    // `:root &` alza la specificita' sopra `sm:`/`md:`: le varianti dei plugin
    // finiscono nel CSS PRIMA dei breakpoint, e a parita' di specificita' su un
    // tablet `sm:w-8` vincerebbe su `touch:w-11`.
    plugin(({ addVariant }) => {
      addVariant('touch', '@media (pointer: coarse) { :root & }')
    }),
  ]
} satisfies Config

export default config
