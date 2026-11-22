import {afterEach,expect,it,vi} from 'vitest'
import {readFileSync,readdirSync} from 'node:fs'
import {sqliteD1} from '../lib/__tests__/sqliteDb'
import {pushToDevices,loadDevicesForPubkey,runPushTick} from '../lib/push/tick'
import {onRequestPost as notify} from '../api/push/notify'
const mocks=vi.hoisted(()=>({send:vi.fn(),scan:vi.fn()}))
vi.mock('../lib/push/webpush',()=>({sendEmptyWebPush:mocks.send}))
vi.mock('../lib/push/relayScan',()=>({fetchRecentGiftWrapIds:mocks.scan}))
const PK='a'.repeat(64),NOW=1_800_000_000,VAPID={publicKey:'key',privateKey:'key',subject:'mailto:test@example.com'}
const opened:ReturnType<typeof sqliteD1>[]=[]
afterEach(()=>{for(const h of opened.splice(0))h.sqlite.close();vi.restoreAllMocks();mocks.send.mockReset();mocks.scan.mockReset()})
function setup(count=1){
 const h=sqliteD1();opened.push(h)
 const dir=new URL('../../migrations/',import.meta.url)
 for(const f of readdirSync(dir).filter(f=>f.endsWith('.sql')).sort())h.sqlite.exec(readFileSync(new URL(f,dir),'utf8'))
 for(let i=0;i<count;i++)h.sqlite.prepare("INSERT INTO push_subs(pubkey_hex,endpoint,p256dh,auth,created_at)VALUES(?,?,'key','auth',?)").run(PK,'https://push.example/'+String(i).padStart(3,'0'),NOW)
 mocks.send.mockResolvedValue({ok:true,gone:false});mocks.scan.mockResolvedValue(['cron'])
 return h
}
it('serializes deliveries across notify calls and rereads dedup under the claim',async()=>{
 const h=setup(),devices=await loadDevicesForPubkey(h.db,PK)
 let release!:()=>void;const gate=new Promise<void>(r=>release=r)
 mocks.send.mockImplementationOnce(async()=>{await gate;return {ok:true,gone:false}})
 const first=pushToDevices(h.db,VAPID,devices,['a'],NOW)
 await vi.waitFor(()=>expect(mocks.send).toHaveBeenCalledTimes(1))
 try {
  const second=await pushToDevices(h.db,VAPID,devices,['b'],NOW)
  expect(mocks.send).toHaveBeenCalledTimes(1);expect(second.failed).toBe(1)
 }finally{release();await first}
 await pushToDevices(h.db,VAPID,devices,['b'],NOW)
 expect(JSON.parse(h.sqlite.prepare('SELECT seen_ids FROM push_subs').get()!.seen_ids as string)).toEqual(['b','a'])
 await pushToDevices(h.db,VAPID,devices,['a','b'],NOW)
 expect(mocks.send).toHaveBeenCalledTimes(2)
})
it('never starts a delivery after its deadline even without canSend',async()=>{
 const h=setup(),devices=await loadDevicesForPubkey(h.db,PK)
 expect(await pushToDevices(h.db,VAPID,devices,['a'],NOW,{deadlineMs:Date.now()-1})).toMatchObject({sent:0,failed:1})
 expect(mocks.send).not.toHaveBeenCalled()
})
it('cron claim prevents simultaneous notify and preserves subsequent retry',async()=>{
 const h=setup();h.sqlite.prepare('INSERT INTO push_relay_snapshots VALUES(?,?,?)').run(PK,'["wss://chosen.example"]',NOW)
 let release!:()=>void;const gate=new Promise<void>(r=>release=r)
 mocks.scan.mockImplementationOnce(async()=>{await gate;return ['cron']})
 const cron=runPushTick(h.db,{VAPID_PUBLIC:'key',VAPID_PRIVATE:'key'} as never,NOW)
 await vi.waitFor(()=>expect(mocks.scan).toHaveBeenCalledTimes(1))
 try {expect((await pushToDevices(h.db,VAPID,await loadDevicesForPubkey(h.db,PK),['notify'],NOW)).failed).toBe(1);expect(mocks.send).not.toHaveBeenCalled()}
 finally{release();await cron}
 await pushToDevices(h.db,VAPID,await loadDevicesForPubkey(h.db,PK),['notify'],NOW)
 expect(JSON.parse(h.sqlite.prepare('SELECT seen_ids FROM push_subs').get()!.seen_ids as string)).toEqual(['notify','cron'])
})
it('notify has a bounded batch and retry progresses beyond 200 already delivered subscriptions',async()=>{
 const h=setup(205),env={DB:h.db,VAPID_PUBLIC:'key',VAPID_PRIVATE:'key',PUSH_NOTIFY_SECRET:'secret'}
 const call=()=>notify({env,request:new Request('https://example.com/api/push/notify',{method:'POST',headers:{Authorization:'Bearer secret'},body:JSON.stringify({pubkey:PK,ids:['event']})})} as never)
 expect((await call()).status).toBe(503);expect(mocks.send).toHaveBeenCalledTimes(200)
 expect((await call()).status).toBe(200);expect(mocks.send).toHaveBeenCalledTimes(205)
 expect((await call()).status).toBe(200);expect(mocks.send).toHaveBeenCalledTimes(205)
})
it('notify rotates past a perpetually failing first batch instead of starving device 201+',async()=>{
 const h=setup(205),env={DB:h.db,VAPID_PUBLIC:'key',VAPID_PRIVATE:'key',PUSH_NOTIFY_SECRET:'secret'}
 const attempted=new Set<string>()
 mocks.send.mockImplementation(async (endpoint:string)=>{attempted.add(endpoint);return {ok:false,gone:false}})
 const call=()=>notify({env,request:new Request('https://example.com/api/push/notify',{method:'POST',headers:{Authorization:'Bearer secret'},body:JSON.stringify({pubkey:PK,ids:['event']})})} as never)
 expect((await call()).status).toBe(503)
 expect(attempted.size).toBe(200)
 attempted.clear()
 expect((await call()).status).toBe(503)
 // The first 200 all failed; the retry must reach the remaining five.
 expect([...attempted].some(endpoint => endpoint.endsWith('/204'))).toBe(true)
 expect(attempted.size).toBe(200)
})
it('cron refreshes an initial stale snapshot after notify wins before its claim',async()=>{
 const h=setup();h.sqlite.prepare('INSERT INTO push_relay_snapshots VALUES(?,?,?)').run(PK,'["wss://chosen.example"]',NOW)
 const prepare=h.db.prepare.bind(h.db);let raced=false
 h.db.prepare=((sql:string)=>{
  const statement=prepare(sql)
  if(!sql.startsWith('SELECT s.pubkey_hex, s.endpoint, d.seen_ids'))return statement
  return {...statement,bind(...args:unknown[]){const bound=statement.bind(...args);return {...bound,async all(){
    const snapshot=await bound.all()
    if(!raced){raced=true;await pushToDevices(h.db,VAPID,snapshot.results as never,['notify'],NOW)}
    return snapshot
  }}}}
 }) as typeof h.db.prepare
 await runPushTick(h.db,{VAPID_PUBLIC:'key',VAPID_PRIVATE:'key'} as never,NOW)
 expect(raced).toBe(true)
 expect(JSON.parse(h.sqlite.prepare('SELECT seen_ids FROM push_subs').get()!.seen_ids as string)).toEqual(['cron','notify'])
 expect(mocks.send).toHaveBeenCalledTimes(2)
})
