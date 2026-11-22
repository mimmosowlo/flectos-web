import { describe, expect, it } from 'vitest'
import { parseServicePurchase } from '../request'
import { CODICI } from '../../codici'

describe('shared purchase syntax, before authentication and invoice creation', () => {
  it.each([
    ['{',400,CODICI.REQUEST_BODY_INVALID],
    ['null',422,CODICI.ENTITLEMENT_SERVICE_INVALID],
    ['[]',422,CODICI.ENTITLEMENT_SERVICE_INVALID],
    ['{"service":"wrong"}',422,CODICI.ENTITLEMENT_SERVICE_INVALID],
    ['{"service":"blossom","tier":"wrong"}',422,CODICI.ENTITLEMENT_TIER_INVALID],
  ])('preserves error contract for %s',async (raw,status,code)=>{
    const value=parseServicePurchase(raw)
    expect(value.ok).toBe(false)
    if (value.ok) throw new Error('unexpected success')
    expect(value.response.status).toBe(status)
    expect(await value.response.json()).toMatchObject({error:code})
  })
  it('accepts the same tier for reserve and renewal without deciding its lifecycle',()=>{
    expect(parseServicePurchase('{"service":"blossom","tier":"free"}')).toEqual({ok:true,service:'blossom',tier:'free'})
  })
})
