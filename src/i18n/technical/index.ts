import { useCallback } from 'react'
import { useLocaleStore } from '../../store/localeStore'
import { PUBLIC_PATH_LOCALE } from '../publicPath'
import { interpolate, type Locale, type TranslationVars } from '../index'
import { technicalEn, type TechnicalKey } from './en'
import { technicalIt } from './it'

export type { TechnicalKey }

export const technicalDictionaries: Record<Locale, Record<TechnicalKey, string>> = {
  en: technicalEn,
  it: technicalIt,
}

export function useTechnicalTranslation() {
  const preferred = useLocaleStore((s) => s.locale)
  const locale: Locale = PUBLIC_PATH_LOCALE ?? preferred
  const t = useCallback(
    (key: TechnicalKey, vars?: TranslationVars) => {
      const dict = technicalDictionaries[locale] ?? technicalDictionaries.en
      return interpolate(dict[key] ?? key, vars)
    },
    [locale],
  )
  return { t, locale }
}
