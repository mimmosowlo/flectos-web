const TOAST_ID = 'flectos-nonfatal-error-toast'
let dismissTimer: ReturnType<typeof setTimeout> | null = null

/**
 * Shows a non-blocking, Trusted-Types-safe toast for non-fatal unhandled rejections
 * instead of replacing the entire React app with a fatal red error screen [UX-17].
 */
export function showNonFatalToast(title: string, detail: string, closeLabel: string): void {
  if (typeof document === 'undefined' || !document.body) return
  if (dismissTimer) {
    clearTimeout(dismissTimer)
    dismissTimer = null
  }
  const existing = document.getElementById(TOAST_ID)
  existing?.remove()

  const dark = document.documentElement?.classList?.contains('dark') ?? false
  const box = document.createElement('div')
  box.id = TOAST_ID
  box.setAttribute('role', 'alert')
  box.setAttribute('aria-live', 'assertive')
  box.style.cssText =
    'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:9999;' +
    'max-width:min(92vw,420px);padding:12px 14px;border-radius:12px;display:flex;' +
    'align-items:flex-start;gap:10px;box-shadow:0 10px 28px rgba(0,0,0,0.28);font-family:sans-serif;' +
    `border:1px solid ${dark ? '#7f1d1d' : '#fecaca'};` +
    `background:${dark ? '#1c1917' : '#fef2f2'};color:${dark ? '#fca5a5' : '#991b1b'};`

  const textWrap = document.createElement('div')
  textWrap.style.cssText = 'flex:1;min-width:0;'
  const heading = document.createElement('div')
  heading.textContent = title
  heading.style.cssText = 'font-size:13px;font-weight:600;line-height:1.3;'
  const body = document.createElement('div')
  body.textContent = detail.slice(0, 220)
  body.style.cssText = 'font-size:12px;margin-top:2px;line-height:1.35;word-break:break-word;'
  textWrap.append(heading, body)

  const closeBtn = document.createElement('button')
  closeBtn.type = 'button'
  closeBtn.textContent = '×'
  closeBtn.setAttribute('aria-label', closeLabel)
  closeBtn.style.cssText =
    'background:transparent;border:0;color:inherit;font-size:18px;line-height:1;cursor:pointer;padding:0 2px;'
  closeBtn.addEventListener('click', () => {
    if (dismissTimer) {
      clearTimeout(dismissTimer)
      dismissTimer = null
    }
    box.remove()
  })

  box.append(textWrap, closeBtn)
  document.body.appendChild(box)
  dismissTimer = setTimeout(() => {
    dismissTimer = null
    box.remove()
  }, 6000)
}
