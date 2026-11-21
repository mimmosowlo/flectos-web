import { describe,expect,it } from 'vitest'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { NIP05_POLICY,parseNip05Policy,selectableNip05Tiers } from '../../shared/nip05Policy'
import { validateName,RESERVED_NAMES,NAME_MIN_LENGTH,NAME_MAX_LENGTH } from '../lib/names'
import { TIER_PRICES_SAT } from '../lib/lightning'
import { tierToExpiry } from '../lib/lifecycle'
import { onRequestGet } from '../api/nip05/policy'
import { isReservedName,validateNameClient } from '../../src/lib/nostr/nip05Register'

describe('NIP-05 versioned policy: one source for server and fallback clients',()=>{
 it('serves exactly the source used by server checks and pricing',async()=>{
  const response=await onRequestGet({} as never) as Response
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual(NIP05_POLICY)
  expect(NAME_MIN_LENGTH).toBe(NIP05_POLICY.name.minLength)
  expect(NAME_MAX_LENGTH).toBe(NIP05_POLICY.name.maxLength)
  expect([...RESERVED_NAMES]).toEqual(NIP05_POLICY.name.reserved)
  for(const tier of selectableNip05Tiers(NIP05_POLICY)){
   expect(TIER_PRICES_SAT[tier.id]).toBe(tier.priceSat)
   expect(tierToExpiry(tier.id,100)).toBe(tier.durationSec===null?null:100+tier.durationSec)
  }
 })
 it('keeps all reserved names including servizio identical in server and client',()=>{
  for(const name of NIP05_POLICY.name.reserved){
   expect(isReservedName(name)).toBe(true)
   expect(validateName(name).ok).toBe(false)
  }
 })
 it('uses online policy changes in client feedback and prices',()=>{
  const updated=structuredClone(NIP05_POLICY)
  updated.version='test-update';updated.name.reserved.push('newreserved');updated.name.minLength=4
  updated.tiers[0].priceSat=9999
  expect(isReservedName('newreserved',updated)).toBe(true)
  expect(validateNameClient('abc',updated)).not.toBeNull()
  expect(selectableNip05Tiers(updated)[0].priceSat).toBe(9999)
 })
 it('rejects malformed/unsupported versions, duplicates, unsafe values; tolerates unknown tier IDs',()=>{
  expect(parseNip05Policy({...NIP05_POLICY,schemaVersion:2})).toBeNull()
  expect(parseNip05Policy({...NIP05_POLICY,tiers:[NIP05_POLICY.tiers[0],NIP05_POLICY.tiers[0]]})).toBeNull()
  const updated=structuredClone(NIP05_POLICY);updated.tiers.push({id:'future',priceSat:8,durationSec:100})
  expect(parseNip05Policy(updated)).not.toBeNull()
  expect(selectableNip05Tiers(updated).some(t=>(t.id as string)==='future')).toBe(false)
  expect(parseNip05Policy({...NIP05_POLICY,name:{...NIP05_POLICY.name,maxLength:10000}})).toBeNull()
 })
 it('verifies the generated provenance digest without requiring an Android checkout in web CI',()=>{
  const bytes=readFileSync(new URL('../../shared/nip05-policy.json',import.meta.url))
  const manifest=JSON.parse(readFileSync(new URL('../../shared/nip05-policy.provenance.json',import.meta.url),'utf8'))
  expect(createHash('sha256').update(bytes).digest('hex')).toBe(manifest.sha256)
  expect(manifest.version).toBe(NIP05_POLICY.version)
 })
})
