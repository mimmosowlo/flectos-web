export interface MentionCandidate {
  pubkey: string
  name: string
}

export interface ActiveMentionQuery {
  start: number
  end: number
  query: string
}

export interface TextRange {
  start: number
  end: number
}

const MAX_QUERY_LEN = 40
const LEADING_BOUNDARY = /[\s([{"'«]/
const TRAILING_BOUNDARY = /[\s.,!?:;)\]}"'»]/

export function findActiveMentionQuery(text: string, cursorPos: number): ActiveMentionQuery | null {
  const clamped = Math.max(0, Math.min(cursorPos, text.length))
  const lowerBound = Math.max(0, clamped - MAX_QUERY_LEN - 1)
  for (let i = clamped - 1; i >= lowerBound; i--) {
    const ch = text[i]
    if (/\s/.test(ch)) return null
    if (ch === '@') {
      if (i > 0 && !LEADING_BOUNDARY.test(text[i - 1])) return null
      return {
        start: i,
        end: clamped,
        query: text.slice(i + 1, clamped),
      }
    }
  }
  return null
}

export function filterMentionCandidates(
  candidates: readonly MentionCandidate[],
  query: string,
  limit = 6,
): MentionCandidate[] {
  const deduped = new Map<string, MentionCandidate>()
  for (const candidate of candidates) {
    const name = candidate.name.trim()
    if (!name || deduped.has(candidate.pubkey)) continue
    deduped.set(candidate.pubkey, { pubkey: candidate.pubkey, name })
  }
  const list = Array.from(deduped.values())
  const q = query.trim().toLowerCase()
  if (!q) {
    return list
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
      .slice(0, limit)
  }

  const prefix: MentionCandidate[] = []
  const substring: MentionCandidate[] = []
  for (const item of list) {
    const lower = item.name.toLowerCase()
    if (lower.startsWith(q)) prefix.push(item)
    else if (lower.includes(q)) substring.push(item)
  }
  const byName = (a: MentionCandidate, b: MentionCandidate) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
  prefix.sort(byName)
  substring.sort(byName)
  return [...prefix, ...substring].slice(0, limit)
}

export function applyMentionSelection(
  text: string,
  active: ActiveMentionQuery,
  candidateName: string,
): { text: string; cursor: number } {
  const cleanName = candidateName.trim()
  const before = text.slice(0, active.start)
  const after = text.slice(active.end)
  const insertion = `@${cleanName}`
  const needsSpace = !after.startsWith(' ')
  const suffix = needsSpace ? ' ' : ''
  const nextText = `${before}${insertion}${suffix}${after}`
  const cursor = before.length + insertion.length + 1
  return { text: nextText, cursor }
}

export function findMentionRanges(text: string, memberNames: readonly string[]): TextRange[] {
  if (!text || memberNames.length === 0) return []
  const unique = Array.from(
    new Set(memberNames.map((n) => n.trim()).filter((n) => n.length > 0)),
  ).sort((a, b) => b.length - a.length)
  if (unique.length === 0) return []

  const lowerText = text.toLowerCase()
  const lowerNames = unique.map((n) => n.toLowerCase())
  const ranges: TextRange[] = []
  let i = 0
  while (i < text.length) {
    if (text[i] === '@' && (i === 0 || LEADING_BOUNDARY.test(text[i - 1]))) {
      let matchedEnd = -1
      for (const candidate of lowerNames) {
        const end = i + 1 + candidate.length
        if (end <= text.length && lowerText.startsWith(candidate, i + 1)) {
          if (end === text.length || TRAILING_BOUNDARY.test(text[end])) {
            matchedEnd = end
            break
          }
        }
      }
      if (matchedEnd > i) {
        ranges.push({ start: i, end: matchedEnd })
        i = matchedEnd
        continue
      }
    }
    i++
  }
  return ranges
}
