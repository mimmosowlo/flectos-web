import { useThemeStore } from '../../store/themeStore'
import { useTranslation } from '../../i18n'

export function ThemeToggle({ className = '' }: { className?: string }) {
  const { t } = useTranslation()
  const { theme, toggleTheme } = useThemeStore()
  const isDark = theme === 'dark'

  return (
    <button
      onClick={toggleTheme}
      className={`p-2 touch:p-3 rounded-lg transition-colors
        hover:bg-gray-100 dark:hover:bg-amoled-elevated
        text-gray-600 dark:text-gray-400
        ${className}`}
      aria-label={isDark ? t('ui.theme.toLight') : t('ui.theme.toDark')}
      title={isDark ? t('ui.theme.light') : t('ui.theme.dark')}
    >
      {isDark ? (
        // Sole, torna alla modalità chiara
        <svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" className="w-5 h-5" fill="none"
          viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <circle cx="12" cy="12" r="5" />
          <path strokeLinecap="round"
            d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42" />
        </svg>
      ) : (
        // Luna, passa alla modalità scura
        <svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" className="w-5 h-5" fill="none"
          viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round"
            d="M21 12.79A9 9 0 1111.21 3a7 7 0 009.79 9.79z" />
        </svg>
      )}
    </button>
  )
}
