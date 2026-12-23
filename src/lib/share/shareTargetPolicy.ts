// Pure policy helpers for Web Share Target Level 2.
//
// Shared between the Service Worker (`src/sw.ts`) and the app so both apply
// identical limits, path matching, deduplication, and TTL rules. No DOM, React,
// Zustand, or i18n imports are allowed here.

export const SHARE_TARGET_PATH = '/share-target'
export const SHARE_TARGET_REDIRECT = '/?share=1'
export const SHARE_TARGET_TTL_MS = 15 * 60 * 1000
export const MAX_SHARED_FILES = 10

export interface StoredShareRecord {
  createdAt: number
  title: string
  text: string
  url: string
  files: File[]
  truncatedCount: number
}

export function isShareTargetPath(pathname: string): boolean {
  return pathname === SHARE_TARGET_PATH || pathname === `${SHARE_TARGET_PATH}/`
}

export function composeSharedText(parts: {
  title?: string | null
  text?: string | null
  url?: string | null
}): string {
  const title = (parts.title ?? '').trim()
  const text = (parts.text ?? '').trim()
  const url = (parts.url ?? '').trim()

  const lines: string[] = []
  if (title && !text.toLowerCase().includes(title.toLowerCase())) {
    lines.push(title)
  }
  if (text) {
    lines.push(text)
  }
  if (url && !lines.some((line) => line.toLowerCase().includes(url.toLowerCase()))) {
    lines.push(url)
  }
  return lines.join('\n')
}

function readStringField(formData: FormData, key: string): string {
  const val = formData.get(key)
  return typeof val === 'string' ? val.trim() : ''
}

export function extractShareFromFormData(formData: FormData, now = Date.now()): StoredShareRecord | null {
  const title = readStringField(formData, 'title')
  const text = readStringField(formData, 'text')
  const url = readStringField(formData, 'url')

  const validFiles: File[] = []
  for (const entry of formData.getAll('files')) {
    if (entry instanceof File && (entry.size > 0 || entry.name.trim().length > 0)) {
      validFiles.push(entry)
    }
  }

  const hasText = composeSharedText({ title, text, url }).length > 0
  if (!hasText && validFiles.length === 0) return null

  const capped = validFiles.slice(0, MAX_SHARED_FILES)
  const truncatedCount = Math.max(0, validFiles.length - capped.length)

  return {
    createdAt: now,
    title,
    text,
    url,
    files: capped,
    truncatedCount,
  }
}

export function extractShareFromSearchParams(params: URLSearchParams, now = Date.now()): StoredShareRecord | null {
  const title = (params.get('title') ?? '').trim()
  const text = (params.get('text') ?? '').trim()
  const url = (params.get('url') ?? '').trim()
  if (composeSharedText({ title, text, url }).length === 0) return null
  return {
    createdAt: now,
    title,
    text,
    url,
    files: [],
    truncatedCount: 0,
  }
}

export function isShareRecordExpired(record: { createdAt: number }, now = Date.now()): boolean {
  if (!Number.isFinite(record.createdAt)) return true
  return now - record.createdAt > SHARE_TARGET_TTL_MS
}
