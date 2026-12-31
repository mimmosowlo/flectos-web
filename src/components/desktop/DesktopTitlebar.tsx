import type { DesktopPlatform } from '../../lib/desktop/bridge'
import brandIcon from '../../assets/brand-icon.webp'

export function DesktopTitlebar({ platform }: { platform: DesktopPlatform }) {
  return (
    <header
      className={`fixed top-0 inset-x-0 z-[110] h-9 desktop-drag flex items-center bg-white dark:bg-amoled-bg border-b border-gray-200/80 dark:border-amoled-border ${
        platform === 'darwin' ? 'justify-center px-20' : 'justify-start pl-3.5 pr-36'
      }`}
      aria-hidden="true"
    >
      <div className="flex items-center gap-2 pointer-events-none">
        <img src={brandIcon} alt="" className="w-4 h-4 rounded" />
        <span className="text-[11px] font-semibold tracking-[0.14em] text-gray-500 dark:text-gray-400">
          FLECTOS
        </span>
      </div>
    </header>
  )
}
