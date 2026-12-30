import { useState } from 'react'
import { Icon } from '../ui/Icon'
import { useTranslation } from '../../i18n'

type PreviewTab = 'chats' | 'calls' | 'drive'

const VOICE_BARS = [5, 10, 7, 14, 11, 6, 13, 8, 12, 6, 9, 5, 11, 7]

function FolderIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    </svg>
  )
}

function FileIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6" />
    </svg>
  )
}

export function ProductPreview() {
  const { t } = useTranslation()
  const [tab, setTab] = useState<PreviewTab>('chats')
  const tabIndex = tab === 'chats' ? 0 : tab === 'calls' ? 1 : 2

  return (
    <div className="space-y-5">
      {/* Switcher above window */}
      <div className="flex justify-center">
        <div
          role="tablist"
          aria-label={t('landing.preview.tabsLabel')}
          className="relative grid grid-cols-3 p-1 rounded-full border border-landing-line dark:border-purple-400/20 bg-landing-panel dark:bg-[#0d0a14] shadow-sm"
        >
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-1 bottom-1 left-1 w-[calc((100%-8px)/3)] rounded-full bg-gradient-to-br from-primary to-primary-light dark:from-purple-500 dark:to-purple-400 shadow-violet-sm transition-transform duration-200 ease-out-expo"
            style={{ transform: `translateX(${tabIndex * 100}%)` }}
          />
          {([
            { id: 'chats' as const, icon: 'chat' as const, label: t('landing.preview.tab.chats') },
            { id: 'calls' as const, icon: 'phone' as const, label: t('landing.preview.tab.calls') },
            { id: 'drive' as const, icon: 'clip' as const, label: t('landing.preview.tab.drive') },
          ]).map((item) => {
            const active = tab === item.id
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(item.id)}
                className={`relative z-10 inline-flex items-center justify-center gap-1.5 px-4 sm:px-5 py-2 rounded-full text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
                  active
                    ? 'text-white dark:text-[#07050b]'
                    : 'text-landing-body dark:text-gray-300 hover:text-landing-ink dark:hover:text-gray-100'
                }`}
              >
                <Icon name={item.icon} className="w-4 h-4 shrink-0" />
                {item.label}
              </button>
            )
          })}
        </div>
      </div>

      {/* App Shell inspired faithfully by ChatLayout / ChatWindow / CallsList / DrivePage */}
      <div className="rounded-[24px] overflow-hidden border border-landing-line dark:border-purple-400/20 bg-white dark:bg-amoled-bg shadow-[0_30px_70px_-34px_rgba(46,16,101,0.35)] dark:shadow-[0_34px_80px_-28px_rgba(0,0,0,0.9)]">
        {/* Top bar */}
        <div className="flex items-center gap-2 px-4 py-2.5 border-b border-gray-200 dark:border-amoled-border bg-gray-50 dark:bg-amoled-surface text-xs">
          <span className="flex gap-1.5" aria-hidden="true">
            <span className="w-2.5 h-2.5 rounded-full bg-gray-300 dark:bg-white/20" />
            <span className="w-2.5 h-2.5 rounded-full bg-gray-300 dark:bg-white/20" />
            <span className="w-2.5 h-2.5 rounded-full bg-gray-300 dark:bg-white/20" />
          </span>
          <span className="ml-2 font-semibold text-gray-700 dark:text-gray-200">
            {t('landing.preview.windowTitle')}
          </span>
          <span className="ml-auto inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/12 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">
            <Icon name="lock" className="w-3 h-3" />
            {t('landing.preview.privateBadge')}
          </span>
        </div>

        {/* Chats & Calls share ChatLayout's two-column structure */}
        {tab !== 'drive' ? (
          <div className="grid grid-cols-1 md:grid-cols-12 min-h-[390px]">
            {/* Sidebar matching ChatLayout.tsx */}
            <aside className="md:col-span-5 lg:col-span-4 border-b md:border-b-0 md:border-r border-gray-200 dark:border-amoled-border bg-white dark:bg-amoled-surface flex flex-col">
              {/* Account + action icons */}
              <div className="px-3.5 py-3 border-b border-gray-100 dark:border-amoled-border space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-8 h-8 rounded-full bg-gradient-to-br from-primary to-primary-light text-white text-xs font-bold flex items-center justify-center shrink-0">
                      S
                    </span>
                    <span className="font-semibold text-sm text-gray-900 dark:text-gray-100 truncate">
                      {t('landing.preview.meName')}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0" aria-hidden="true">
                    <span className="w-8 h-8 rounded-lg bg-gray-100 dark:bg-amoled-elevated text-gray-500 dark:text-gray-400 flex items-center justify-center">
                      <Icon name="search" className="w-4 h-4" />
                    </span>
                    <span className="w-8 h-8 rounded-lg bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg flex items-center justify-center">
                      <Icon name="plus" className="w-4 h-4" />
                    </span>
                  </div>
                </div>

                {/* Inner segmented Chat | Calls switch identical to ChatLayout */}
                <div className="relative grid grid-cols-2 p-1 rounded-xl bg-landing-alt dark:bg-amoled-elevated text-xs font-medium" aria-hidden="true">
                  <span
                    className="pointer-events-none absolute top-1 bottom-1 left-1 w-[calc(50%-4px)] rounded-lg bg-white dark:bg-amoled-surface shadow-sm transition-transform duration-200 ease-out-expo"
                    style={{ transform: tab === 'calls' ? 'translateX(100%)' : 'translateX(0%)' }}
                  />
                  <span
                    className={`relative z-10 flex items-center justify-center gap-1.5 py-1.5 rounded-lg transition-colors ${
                      tab === 'chats'
                        ? 'text-primary dark:text-purple-300'
                        : 'text-gray-600 dark:text-gray-400'
                    }`}
                  >
                    <Icon name="chat" className="w-3.5 h-3.5" />
                    {t('landing.preview.tab.chats')}
                  </span>
                  <span
                    className={`relative z-10 flex items-center justify-center gap-1.5 py-1.5 rounded-lg transition-colors ${
                      tab === 'calls'
                        ? 'text-primary dark:text-purple-300'
                        : 'text-gray-600 dark:text-gray-400'
                    }`}
                  >
                    <Icon name="phone" className="w-3.5 h-3.5" />
                    {t('landing.preview.tab.calls')}
                    <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center">
                      1
                    </span>
                  </span>
                </div>
              </div>

              {tab === 'chats' ? (
                <div key="side-chats" className="p-2.5 space-y-1.5 flex-1 motion-tab-fade">
                  {/* Pinned active DM */}
                  <div className="p-2.5 rounded-xl bg-primary/10 dark:bg-purple-500/15 border border-primary/20 dark:border-purple-400/25 flex items-center gap-2.5">
                    <span className="w-9 h-9 rounded-full bg-gradient-to-br from-primary to-primary-light text-white text-xs font-bold flex items-center justify-center shrink-0">
                      A
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-gray-900 dark:text-gray-100 truncate">
                          {t('landing.preview.contact1')}
                        </span>
                        <Icon name="pushPin" className="w-3 h-3 text-primary dark:text-purple-300 shrink-0" />
                      </div>
                      <p className="text-[11px] text-gray-600 dark:text-gray-300 truncate">
                        {t('landing.preview.msg2')}
                      </p>
                    </div>
                  </div>

                  {/* Group with draft */}
                  <div className="p-2.5 rounded-xl flex items-center gap-2.5">
                    <span className="w-9 h-9 rounded-full bg-emerald-600 text-white text-xs font-bold flex items-center justify-center shrink-0">
                      F
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-gray-900 dark:text-gray-100 truncate">
                          {t('landing.preview.groupName')}
                        </span>
                        <span className="w-2 h-2 rounded-full bg-primary dark:bg-purple-400 shrink-0" aria-hidden="true" />
                      </div>
                      <p className="text-[11px] text-gray-600 dark:text-gray-400 truncate">
                        <span className="text-primary dark:text-purple-300 font-semibold">
                          {t('landing.preview.draftPrefix')}
                        </span>{' '}
                        {t('landing.preview.draftBody')}
                      </p>
                    </div>
                  </div>

                  {/* Saved Messages */}
                  <div className="p-2.5 rounded-xl flex items-center gap-2.5">
                    <span className="w-9 h-9 rounded-full bg-sky-600 text-white flex items-center justify-center shrink-0">
                      <Icon name="bookmark" className="w-4 h-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <span className="text-xs font-semibold text-gray-900 dark:text-gray-100 block truncate">
                        {t('landing.preview.savedName')}
                      </span>
                      <p className="text-[11px] text-gray-600 dark:text-gray-400 truncate">
                        {t('landing.preview.savedSub')}
                      </p>
                    </div>
                  </div>

                  {/* Requests chip */}
                  <div className="pt-2 px-2">
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-landing-alt dark:bg-amoled-elevated text-primary dark:text-purple-300">
                      {t('landing.preview.requestsChip')}
                    </span>
                  </div>
                </div>
              ) : (
                <div key="side-calls" className="p-2.5 space-y-2 flex-1 motion-tab-fade">
                  <div className="flex items-center gap-1.5 px-1 pb-1" aria-hidden="true">
                    <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-primary text-white dark:bg-purple-500 dark:text-amoled-bg">
                      {t('landing.preview.callsAll')}
                    </span>
                    <span className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-gray-100 dark:bg-amoled-elevated text-gray-700 dark:text-gray-300">
                      {t('landing.preview.callsMissed')}
                    </span>
                  </div>

                  <div className="p-2.5 rounded-xl bg-gray-50 dark:bg-amoled-elevated flex items-center gap-2.5">
                    <span className="w-9 h-9 rounded-full bg-gradient-to-br from-emerald-600 to-emerald-500 text-white text-xs font-bold flex items-center justify-center shrink-0">
                      M
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-gray-900 dark:text-gray-100 truncate">
                        {t('landing.preview.contact2')}
                      </p>
                      <p className="text-[11px] text-red-600 dark:text-red-400 flex items-center gap-1">
                        <Icon name="callMissed" className="w-3 h-3" />
                        {t('landing.preview.callMissedLabel')}
                      </p>
                    </div>
                    <Icon name="phone" className="w-4 h-4 text-primary dark:text-purple-300 shrink-0" />
                  </div>

                  <div className="p-2.5 rounded-xl flex items-center gap-2.5">
                    <span className="w-9 h-9 rounded-full bg-gradient-to-br from-primary to-primary-light text-white text-xs font-bold flex items-center justify-center shrink-0">
                      A
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-gray-900 dark:text-gray-100 truncate">
                        {t('landing.preview.contact1')}
                      </p>
                      <p className="text-[11px] text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
                        <Icon name="callOut" className="w-3 h-3" />
                        {t('landing.preview.callVideoLabel')}
                      </p>
                    </div>
                    <Icon name="video" className="w-4 h-4 text-gray-500 dark:text-gray-400 shrink-0" />
                  </div>
                </div>
              )}
            </aside>

            {/* Right panel matching ChatWindow or Call detail */}
            <div className="md:col-span-7 lg:col-span-8 flex flex-col bg-gray-50 dark:bg-amoled-bg">
              {tab === 'chats' ? (
                <>
                  {/* Chat header */}
                  <div className="px-4 py-3 border-b border-gray-200 dark:border-amoled-border bg-white dark:bg-amoled-surface flex items-center gap-3">
                    <span className="w-9 h-9 rounded-full bg-gradient-to-br from-primary to-primary-light text-white text-xs font-bold flex items-center justify-center shrink-0">
                      A
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="text-sm font-semibold text-gray-900 dark:text-gray-100 truncate">
                          {t('landing.preview.contact1')}
                        </span>
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/15 text-emerald-800 dark:text-emerald-300">
                          <Icon name="check" className="w-2.5 h-2.5" />
                          {t('landing.preview.verifiedBadge')}
                        </span>
                      </div>
                      <p className="text-[11px] text-gray-500 dark:text-gray-400 truncate">
                        {t('landing.preview.chatSubtitle')}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 text-gray-600 dark:text-gray-300" aria-hidden="true">
                      <span className="w-8 h-8 rounded-lg flex items-center justify-center">
                        <Icon name="phone" className="w-4 h-4" />
                      </span>
                      <span className="w-8 h-8 rounded-lg flex items-center justify-center">
                        <Icon name="video" className="w-4 h-4" />
                      </span>
                    </div>
                  </div>

                  {/* Pinned message bar */}
                  <div className="px-4 py-2 border-b border-gray-200/80 dark:border-amoled-border bg-landing-alt/70 dark:bg-amoled-surface/70 flex items-center gap-2 text-xs">
                    <Icon name="pushPin" className="w-3.5 h-3.5 text-primary dark:text-purple-300 shrink-0" />
                    <span className="font-semibold text-primary dark:text-purple-300 shrink-0">
                      {t('landing.preview.pinnedLabel')}
                    </span>
                    <span className="text-gray-700 dark:text-gray-300 truncate">
                      {t('landing.preview.pinnedText')}
                    </span>
                  </div>

                  {/* Messages */}
                  <div key="preview-chat" className="flex-1 p-4 space-y-3 flex flex-col justify-center chat-canvas-pattern motion-tab-fade">
                    <div className="max-w-[82%] px-3.5 py-2.5 rounded-2xl rounded-bl-sm bg-white dark:bg-amoled-elevated border border-gray-200/70 dark:border-amoled-border text-sm text-gray-900 dark:text-gray-100 shadow-sm motion-bubble-other">
                      {t('landing.preview.msg1')}
                    </div>

                    {/* Voice note bubble */}
                    <div
                      className="max-w-[290px] flex items-center gap-2.5 px-3 py-2.5 rounded-2xl rounded-bl-sm bg-white dark:bg-amoled-elevated border border-gray-200/70 dark:border-amoled-border shadow-sm motion-bubble-other"
                      style={{ animationDelay: '50ms' }}
                    >
                      <span className="w-7 h-7 rounded-full bg-primary dark:bg-purple-500 text-white dark:text-amoled-bg flex items-center justify-center shrink-0">
                        <Icon name="play" className="w-3.5 h-3.5 ml-0.5" />
                      </span>
                      <div className="flex items-center gap-[3px] h-4 flex-1" aria-hidden="true">
                        {VOICE_BARS.map((h, idx) => (
                          <span
                            key={idx}
                            className={`w-[2.5px] rounded-full ${
                              idx < 6
                                ? 'bg-primary dark:bg-purple-400'
                                : 'bg-primary/25 dark:bg-purple-400/25'
                            }`}
                            style={{ height: h }}
                          />
                        ))}
                      </div>
                      <span className="text-[11px] tabular-nums text-gray-600 dark:text-gray-300">0:24</span>
                      <span className="px-1.5 py-0.5 rounded-full bg-landing-alt dark:bg-white/10 text-[10px] font-semibold text-primary dark:text-purple-200">
                        1.5×
                      </span>
                    </div>

                    {/* Own message + file */}
                    <div
                      className="max-w-[82%] ml-auto px-3.5 py-2.5 rounded-2xl rounded-br-sm bg-gradient-to-br from-primary to-primary-light text-white text-sm shadow-violet-sm motion-bubble-own"
                      style={{ animationDelay: '100ms' }}
                    >
                      {t('landing.preview.msg2')}
                    </div>

                    <div
                      className="max-w-[82%] ml-auto px-3 py-2 rounded-xl bg-emerald-500/12 border border-emerald-500/25 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2 motion-bubble-own"
                      style={{ animationDelay: '140ms' }}
                    >
                      <Icon name="image" className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate font-medium">{t('landing.preview.photoClean')}</span>
                    </div>
                  </div>

                  {/* Composer */}
                  <div className="p-3 border-t border-gray-200 dark:border-amoled-border bg-white dark:bg-amoled-surface">
                    <div className="flex items-center gap-2 px-3.5 py-2 rounded-full bg-gray-100 dark:bg-amoled-elevated text-xs text-gray-600 dark:text-gray-300">
                      <Icon name="clip" className="w-4 h-4 shrink-0 text-gray-500 dark:text-gray-400" />
                      <span className="truncate flex-1">{t('landing.preview.inputPlaceholder')}</span>
                      <Icon name="mic" className="w-4 h-4 shrink-0 text-gray-500 dark:text-gray-400" />
                      <span className="w-7 h-7 rounded-full bg-primary dark:bg-purple-500 text-white dark:text-amoled-bg flex items-center justify-center shrink-0">
                        <Icon name="send" className="w-3.5 h-3.5" />
                      </span>
                    </div>
                  </div>
                </>
              ) : (
                <div
                  key="preview-calls"
                  className="flex-1 p-6 sm:p-8 flex flex-col items-center justify-center text-center gap-5 bg-[radial-gradient(ellipse_at_top,rgba(124,58,237,0.08),transparent_65%)] dark:bg-[radial-gradient(ellipse_at_top,rgba(124,58,237,0.18),transparent_65%)] motion-tab-fade"
                >
                  <div className="relative flex items-center justify-center">
                    <span
                      aria-hidden="true"
                      className="absolute inset-0 rounded-full border border-emerald-500/45 dark:border-emerald-400/45 motion-call-ripple"
                    />
                    <span
                      aria-hidden="true"
                      className="absolute inset-0 rounded-full border border-emerald-500/45 dark:border-emerald-400/45 motion-call-ripple"
                      style={{ animationDelay: '0.6s' }}
                    />
                    <div className="relative w-20 h-20 rounded-full bg-gradient-to-br from-emerald-600 to-emerald-500 text-white text-2xl font-bold flex items-center justify-center shadow-lg">
                      M
                    </div>
                  </div>
                  <div className="space-y-1">
                    <p className="text-lg font-bold text-gray-900 dark:text-gray-100">
                      {t('landing.preview.contact2')}
                    </p>
                    <p className="text-sm font-medium text-emerald-700 dark:text-emerald-400">
                      {t('landing.preview.callStatus')}
                    </p>
                  </div>
                  <div className="flex flex-wrap justify-center gap-2 text-xs">
                    <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-emerald-500/12 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300 font-semibold">
                      <Icon name="shield" className="w-3.5 h-3.5" />
                      {t('landing.preview.callBadgeProtected')}
                    </span>
                    <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-landing-alt dark:bg-amoled-elevated text-landing-ink dark:text-gray-200 font-medium">
                      {t('landing.preview.callBadgeContacts')}
                    </span>
                  </div>
                  <div
                    className="flex items-center gap-3 px-4 py-2.5 rounded-full bg-white/85 dark:bg-[#110c1a]/85 border border-gray-200/80 dark:border-purple-400/20 backdrop-blur-md shadow-sm"
                    aria-hidden="true"
                  >
                    <span className="w-11 h-11 rounded-full bg-gray-100 dark:bg-amoled-elevated text-gray-700 dark:text-gray-200 flex items-center justify-center">
                      <Icon name="mic" className="w-5 h-5" />
                    </span>
                    <span className="w-11 h-11 rounded-full bg-gray-100 dark:bg-amoled-elevated text-gray-700 dark:text-gray-200 flex items-center justify-center">
                      <Icon name="video" className="w-5 h-5" />
                    </span>
                    <span className="w-11 h-11 rounded-full bg-red-600 text-white flex items-center justify-center shadow-sm">
                      <Icon name="phoneOff" className="w-5 h-5" />
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : (
          /* Drive view faithfully reflecting DrivePage.tsx */
          <div key="preview-drive" className="min-h-[390px] p-4 sm:p-6 bg-gray-50 dark:bg-amoled-bg space-y-5 motion-tab-fade">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="w-9 h-9 rounded-xl bg-primary/10 dark:bg-purple-500/15 text-primary dark:text-purple-300 flex items-center justify-center">
                  <FolderIcon className="w-5 h-5" />
                </span>
                <div>
                  <p className="text-sm font-bold text-gray-900 dark:text-gray-100">
                    {t('landing.preview.driveTitle')}
                  </p>
                  <p className="text-xs text-gray-600 dark:text-gray-400">
                    {t('landing.preview.driveSub')}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white dark:bg-amoled-surface border border-gray-200 dark:border-amoled-border text-xs text-gray-600 dark:text-gray-300 min-w-[200px]">
                <Icon name="search" className="w-3.5 h-3.5 text-gray-500 dark:text-gray-400" />
                <span>{t('landing.preview.driveSearch')}</span>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {([
                { icon: 'folder' as const, title: t('landing.preview.folder1'), meta: t('landing.preview.folder1Meta') },
                { icon: 'folder' as const, title: t('landing.preview.folder2'), meta: t('landing.preview.folder2Meta') },
                { icon: 'file' as const, title: t('landing.preview.file1'), meta: t('landing.preview.file1Meta') },
              ]).map((entry) => (
                <div
                  key={entry.title}
                  className="p-4 rounded-2xl bg-white dark:bg-amoled-surface border border-gray-200 dark:border-amoled-border flex items-center gap-3 transition-all duration-200 ease-out-expo hover:-translate-y-0.5 hover:border-primary/35 dark:hover:border-purple-400/35 hover:shadow-md"
                >
                  <span className="w-10 h-10 rounded-xl bg-landing-alt dark:bg-purple-500/15 text-primary dark:text-purple-300 flex items-center justify-center shrink-0">
                    {entry.icon === 'folder' ? <FolderIcon className="w-5 h-5" /> : <FileIcon className="w-5 h-5" />}
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-gray-900 dark:text-gray-100 truncate">
                      {entry.title}
                    </p>
                    <p className="text-xs text-gray-600 dark:text-gray-400 truncate">
                      {entry.meta}
                    </p>
                  </div>
                </div>
              ))}
            </div>

            <div className="rounded-2xl bg-white dark:bg-amoled-surface border border-primary/20 dark:border-purple-400/25 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-9 h-9 rounded-xl bg-emerald-500/12 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300 flex items-center justify-center shrink-0">
                  <Icon name="link" className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-gray-900 dark:text-gray-100 truncate">
                    {t('landing.preview.shareTitle')}
                  </p>
                  <p className="text-xs text-gray-600 dark:text-gray-400">
                    {t('landing.preview.shareBody')}
                  </p>
                </div>
              </div>
              <span className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-emerald-500/12 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300 shrink-0">
                <Icon name="lock" className="w-3.5 h-3.5" />
                {t('landing.preview.shareBadge')}
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
