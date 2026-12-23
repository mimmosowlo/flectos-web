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
        }
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'sans-serif']
      }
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
