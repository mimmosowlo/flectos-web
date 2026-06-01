import type { Config } from 'tailwindcss'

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
        // Palette AMOLED — dark mode ottimizzata per schermi OLED
        amoled: {
          bg:       '#000000',   // sfondo principale — pixel OLED spenti = zero consumo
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
  plugins: []
} satisfies Config

export default config
