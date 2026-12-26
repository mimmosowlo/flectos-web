import { describe, it, expect } from 'vitest'
import { technicalDictionaries } from '../index'
import { SUPPORTED_LOCALES } from '../../locales'

function placeholders(text: string): string[] {
  return [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort()
}

describe('technical page lazy dictionaries stay aligned', () => {
  it.each(SUPPORTED_LOCALES)('%s has identical keys to en', (locale) => {
    expect(Object.keys(technicalDictionaries[locale]).sort()).toEqual(
      Object.keys(technicalDictionaries.en).sort(),
    )
  })

  it.each(SUPPORTED_LOCALES)('%s has no empty strings', (locale) => {
    const empty = Object.entries(technicalDictionaries[locale])
      .filter(([, value]) => value.trim() === '')
      .map(([key]) => key)
    expect(empty).toEqual([])
  })

  it.each(SUPPORTED_LOCALES)('%s keeps identical placeholders to en', (locale) => {
    const diffs: string[] = []
    for (const key of Object.keys(technicalDictionaries.en) as Array<keyof typeof technicalDictionaries.en>) {
      const expected = placeholders(technicalDictionaries.en[key])
      const actual = placeholders(technicalDictionaries[locale][key])
      if (expected.join(',') !== actual.join(',')) {
        diffs.push(`${key}: expected [${expected}], got [${actual}]`)
      }
    }
    expect(diffs).toEqual([])
  })
})
