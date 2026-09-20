// Selettore della lingua dell'interfaccia.
//
// Componente a sé e non un blocco dentro SettingsPanel (che è già a 860 righe):
// la stessa scelta servirà anche fuori dalle Impostazioni — il footer della
// landing e la schermata di accesso, dove l'utente non è ancora autenticato e
// il pannello Impostazioni non esiste. Tenerlo separato significa scriverlo una
// volta e montarlo in tre posti, non tre volte.
//
// `fieldset` + `legend` non sono cerimonia: sono ciò che fa annunciare allo
// screen reader "Lingua dell'interfaccia, gruppo di 2 opzioni" invece di due
// radio orfani. La `legend` è visiva solo per chi la vede (sr-only) perché il
// titolo della sezione dice già la stessa cosa; per chi non la vede è l'unica
// cosa che la dice.
import { useId } from 'react'
import { LOCALE_LABELS, SUPPORTED_LOCALES, useTranslation } from '../../i18n'
import { SettingGroup, SettingRadio } from './SettingControls'

export function LanguageSection() {
  const { t, locale, setLocale } = useTranslation()

  // Il `name` dei radio dev'essere unico PER ISTANZA, non costante: due
  // selettori montati insieme (Impostazioni e landing) con lo stesso `name`
  // formano un unico gruppo di radio, e selezionare in uno deseleziona
  // l'altro — che resta poi con la lingua sbagliata evidenziata.
  const name = useId()

  return (
    <SettingGroup
      title={t('settings.language.title')}
      subtitle={t('settings.language.subtitle')}
    >
      <fieldset>
        <legend className="sr-only">{t('settings.language.legend')}</legend>
        {SUPPORTED_LOCALES.map((l) => (
          <SettingRadio
            key={l}
            name={name}
            value={l}
            checked={locale === l}
            onChange={() => setLocale(l)}
            // Endonimo: "Italiano" resta "Italiano" anche qui.
            label={LOCALE_LABELS[l]}
          />
        ))}
      </fieldset>
    </SettingGroup>
  )
}
