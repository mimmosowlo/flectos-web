// La variante `touch:` (aree di tocco da 44px sui dispositivi col dito) ha due
// trappole, entrambe gia' successe:
//  1. definita come `screens.touch.raw`, Tailwind 3 smette di generare le
//     varianti arbitrarie `min-[360px]:`: il wordmark della landing spariva;
//  2. come variante di plugin finisce nel CSS prima di `sm:`, e a parita' di
//     specificita' su un tablet `sm:w-8` vinceva su `touch:w-11`.
// Questo test genera il CSS con la config vera e controlla tutte e due.

import { describe, expect, it } from 'vitest'
import postcss from 'postcss'
import tailwindcss from 'tailwindcss'
import config from '../../tailwind.config'

async function css(classi: string): Promise<string> {
  const out = await postcss([
    tailwindcss({ ...config, content: [{ raw: `<div class="${classi}"></div>`, extension: 'html' }] }),
  ]).process('@tailwind utilities;', { from: undefined })
  return out.css
}

describe('variante touch:', () => {
  it('non spegne le varianti arbitrarie min-[...]', async () => {
    expect(await css('min-[360px]:inline')).toMatch(/@media \(min-width: 360px\)/)
  })

  it('vale solo col puntatore a dito', async () => {
    expect(await css('touch:w-11')).toMatch(/@media \(pointer: coarse\)/)
  })

  it('vince su sm: anche se nel CSS viene prima', async () => {
    const out = await css('w-10 sm:w-8 touch:w-11')
    // `:root .touch\:w-11` (0,2,0) batte `.sm\:w-8` (0,1,0) a prescindere dall'ordine.
    expect(out).toMatch(/:root \.touch\\:w-11/)
  })
})
