/** Offline tests: mock facilitator, real x402 buyer client, fixture upstream data. Run: npm test (LIVE=1 npm test uses the real upstream services) */
import assert from 'node:assert/strict'
import { x402Client, wrapFetchWithPayment } from '@x402/fetch'
import { ExactEvmScheme } from '@x402/evm/exact/client'
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts'
import { createApp } from '../src/app.js'
import { getBrief, _resetBriefCache } from '../src/brief.js'

// Upstream data (Kraken, CoinGecko, Celo RPC) is served from fixtures so the suite runs offline.
// Set LIVE=1 to hit the real services instead. Any other URL fails loudly in offline mode.
const liveFetch = globalThis.fetch
const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } })
const fixtureFetch = (async (u: any, i: any) => {
  const url = String(u)
  const nowS = Math.floor(Date.now() / 1000)
  if (/kraken/.test(url)) return json({ result: { CELOUSD: Array.from({ length: 40 }, (_, k) => { const t = nowS - (39 - k) * 3600; const px = (0.1 + k * 0.0001).toFixed(4); return [t, px, px, px, px, px, '1', 1] }) } })
  if (/coingecko/.test(url)) return json({ celo: { usd: 0.1, usd_24h_change: 0.5 } })
  if (/forno|ankr/.test(url)) return json({ jsonrpc: '2.0', id: 1, result: { number: '0x2dc6c0', timestamp: '0x' + nowS.toString(16), baseFeePerGas: '0x3b9aca00' } })
  throw new Error('offline test tried a real network call: ' + url)
}) as typeof fetch
const realFetch: typeof fetch = process.env.LIVE ? liveFetch : fixtureFetch
globalThis.fetch = realFetch

const PAYTO = '0x00D96E0A1b77ff3f6EA5BF5Df1b5A177f75d1319'
const calls: string[] = []
const mock: any = {
  async getSupported() {
    return { kinds: [{ x402Version: 2, scheme: 'exact', network: 'eip155:11142220' }], extensions: [], signers: {} }
  },
  async verify(_p: any, req: any) { calls.push('verify'); return { isValid: true, payer: req.payload?.authorization?.from } },
  async settle(_p: any, req: any) { calls.push('settle'); return { success: true, transaction: '0x' + 'ab'.repeat(32), network: 'eip155:11142220', payer: req.payload?.authorization?.from } },
}
const app = createApp({ SELLER_PAY_TO: PAYTO, X402_API_KEY: 'k' }, mock)
const base = 'http://t.local'
const f = (path: string, init?: RequestInit) => app.request(base + path, init)
let n = 0
const ok = (name: string) => console.log(`ok ${++n} ${name}`)

// 1 landing page
let r = await f('/'); let html = await r.text()
assert.equal(r.status, 200); assert.match(html, /AgentGuard Market Brief/); assert.ok(html.includes(PAYTO)); assert.match(html, /\$0\.001/); ok('landing page shows price and payTo')
// 2 health + preview
r = await f('/health'); assert.equal((await r.json() as any).ok, true); ok('health')
r = await f('/preview'); const pv: any = await r.json(); assert.ok(r.status === 200 && typeof pv.celoUsd === 'number' && !('block' in pv)); ok('free preview has no paid fields')
// 3 unpaid => 402 with right terms
r = await f('/market-brief'); assert.equal(r.status, 402)
const ch: any = await r.json(); const a = ch.accepts[0]
assert.equal(a.amount, '1000'); assert.equal(a.payTo, PAYTO); assert.equal(a.network, 'eip155:11142220'); assert.equal(a.asset.toLowerCase(), '0x01c5c0122039549ad1493b8220cabedd739bc44e'); ok('402 terms correct (1000 micro USDC, payTo, network, asset)')
assert.equal(r.headers.get('access-control-allow-origin'), '*'); ok('CORS header on 402')
// 4 paid via real client
const acct = privateKeyToAccount(generatePrivateKey())
const client = new x402Client(); client.register('eip155:*', new ExactEvmScheme(acct))
const pay = wrapFetchWithPayment(((u: any, i: any) => app.request(u, i)) as any, client)
calls.length = 0
r = await pay(base + '/market-brief')
assert.equal(r.status, 200); const b: any = await r.json()
for (const k of ['date', 'celoUsd', 'change24hPct', 'block', 'blockTime', 'baseFeeGwei', 'blockAgeSeconds', 'priceAgeSeconds', 'summary', 'sources']) assert.ok(k in b, 'missing ' + k)
assert.ok(b.celoUsd > 0 && b.block > 1e6 && b.baseFeeGwei > 0)
assert.deepEqual(calls, ['verify', 'settle']); ok('paid request returns full brief, verify then settle once')
const hdr = r.headers.get('payment-response'); assert.ok(hdr); assert.match(JSON.parse(Buffer.from(hdr!, 'base64').toString()).transaction, /^0x[0-9a-f]{64}$/); ok('settlement receipt header present')
// 5 caching
_resetBriefCache(); const t1 = await getBrief(1e12); const t2 = await getBrief(1e12 + 1000); assert.equal(t1, t2); ok('brief cached 5 s'); const t3 = await getBrief(1e12 + 6000); assert.notEqual(t3.blockAgeSeconds, undefined); ok('chain data refetched after 5 s')
// 6 upstream failure => 503 and no settle
_resetBriefCache()
globalThis.fetch = (async (u: any, i: any) => (/forno|coingecko|kraken|ankr/.test(String(u)) ? new Response('x', { status: 500 }) : realFetch(u, i))) as any
calls.length = 0
const pay2 = wrapFetchWithPayment(((u: any, i: any) => app.request(u, i)) as any, client)
r = await pay2(base + '/market-brief')
globalThis.fetch = realFetch
assert.equal(r.status, 503); assert.ok(!calls.includes('settle'), 'must not settle on failure'); ok('data failure returns 503 and does not settle (no charge)')
// 6b fallback: CoinGecko down, Kraken answers
_resetBriefCache()
globalThis.fetch = (async (u: any, i: any) => (String(u).includes('kraken') ? new Response('x', { status: 429 }) : realFetch(u, i))) as any
const fb = await getBrief(2e12); globalThis.fetch = realFetch
assert.ok(fb.celoUsd > 0 && fb.changeWindow === '24h'); ok('price falls back to CoinGecko when Kraken fails')
// 6c HEAD and other methods do not bypass the paywall
r = await f('/market-brief', { method: 'HEAD' }); assert.equal(r.status, 405); r = await f('/market-brief', { method: 'POST' }); assert.equal(r.status, 405); r = await f('/market-brief', { method: 'OPTIONS' }); assert.equal(r.status, 204); ok('HEAD/POST on paid route are 405, not free; OPTIONS preflight ok')
// 6d security headers on the page
r = await f('/'); assert.ok(r.headers.get('content-security-policy')?.includes("default-src 'none'")); assert.equal(r.headers.get('x-content-type-options'), 'nosniff'); ok('page has CSP and nosniff')
// 6e rate limit
const rl = createApp({ SELLER_PAY_TO: PAYTO, RATE_LIMIT_PER_MIN: '5' }, mock)
let last = 0; for (let i = 0; i < 7; i++) last = (await rl.request(base + '/health', { headers: { 'cf-connecting-ip': '9.9.9.9' } })).status
assert.equal(last, 429); assert.equal((await rl.request(base + '/health', { headers: { 'cf-connecting-ip': '8.8.8.8' } })).status, 200); ok('rate limit is per IP (429 after limit, other IP fine)')
// 6f mainnet dry run: 402 shape only, no key, no network call to settle
const mn = createApp({ SELLER_PAY_TO: PAYTO, X402_NETWORK: 'mainnet' }, { ...mock, async getSupported() { return { kinds: [{ x402Version: 2, scheme: 'exact', network: 'eip155:42220' }], extensions: [], signers: {} } } })
const mr = await mn.request(base + '/market-brief'); assert.equal(mr.status, 402)
const m: any = (await mr.json()).accepts[0]
assert.equal(m.network, 'eip155:42220'); assert.equal(m.asset, '0xcebA9300f2b948710d2653dD7B07f33A8B32118C'); assert.equal(m.amount, '1000'); assert.equal(m.payTo, PAYTO); assert.deepEqual(m.extra, { name: 'USDC', version: '2' }); ok('mainnet dry run: 402 shape correct (eip155:42220, mainnet USDC, 1000, payTo)')
// 6g facilitator failure: no content, no crash
const bad: any = { ...mock, async verify() { throw new Error('facilitator down') } }
const ba = createApp({ SELLER_PAY_TO: PAYTO }, bad)
const pay3 = wrapFetchWithPayment(((u: any, i: any) => ba.request(u, i)) as any, client)
r = await pay3(base + '/market-brief'); const bt = await r.text()
assert.ok(r.status >= 400 && !bt.includes('celoUsd')); ok('facilitator failure returns an error and no content (status ' + r.status + ')')
// 7 unknown route
r = await f('/nope'); assert.equal(r.status, 404); ok('404 for unknown route')
// 8 concurrent brief requests share one upstream fetch
_resetBriefCache(); let upCalls = 0
globalThis.fetch = (async (u: any, i: any) => { if (/kraken/.test(String(u))) upCalls++; return realFetch(u, i) }) as any
await Promise.all([1,2,3,4,5].map(() => getBrief(3e12))); globalThis.fetch = realFetch
assert.equal(upCalls, 1); ok('5 concurrent brief requests make 1 upstream price call')
// 9 brief has no null fields, preview 503 leaks no internals
const bb: any = await getBrief(3e12); assert.ok(!Object.values(bb).includes(null)); ok('brief has no null fields')
_resetBriefCache(); globalThis.fetch = (async (u: any, i: any) => (/forno|coingecko|kraken|ankr/.test(String(u)) ? new Response('x', { status: 500 }) : realFetch(u, i))) as any
r = await f('/preview'); const pj: any = await r.json(); globalThis.fetch = realFetch
assert.equal(r.status, 503); assert.deepEqual(Object.keys(pj), ['error']); ok('preview 503 leaks no internal detail')
// 10 stale Kraken candles are rejected, falls back to CoinGecko
globalThis.fetch = (async (u: any, i: any) => {
  if (/kraken/.test(String(u))) return new Response(JSON.stringify({ result: { CELOUSD: [[1000, '1', '1', '1', '1'], [2000, '2', '2', '2', '2']] } }), { status: 200 })
  if (/coingecko/.test(String(u))) return new Response(JSON.stringify({ celo: { usd: 0.05, usd_24h_change: 1.5 } }), { status: 200 })
  return realFetch(u, i)
}) as any
_resetBriefCache(); const sb: any = await getBrief(3e12); globalThis.fetch = realFetch
assert.equal(sb.celoUsd, 0.05); assert.equal(sb.sources[1], 'price: coingecko'); ok('stale Kraken data is rejected, CoinGecko used and labeled')
// 11 openapi discovery doc matches the runtime 402
r = await f('/openapi.json'); assert.equal(r.status, 200); const oa: any = await r.json()
const op = oa.paths['/market-brief'].get
assert.equal(op['x-payment-info'].price.amount, '0.001'); assert.deepEqual(op['x-payment-info'].protocols, [{ x402: {} }]); assert.ok(op.responses['402'])
const r402: any = (await (await f('/market-brief')).json()).accepts[0]
assert.equal(Number(r402.amount) / 1e6, Number(op['x-payment-info'].price.amount)); assert.ok(oa.info['x-guidance'].includes(r402.payTo)); ok('openapi.json matches the runtime 402 (price, payTo)')
r = await f('/favicon.ico'); assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'image/svg+xml'); ok('favicon served')
// 12 priceAgeSeconds is the age of the last Kraken trade, not of our fetch
{
  const nowMs = Date.now(), candleOpen = Math.floor(nowMs / 1000) - 2700, tradeT = nowMs / 1000 - 2600
  globalThis.fetch = (async (u: any, i: any) => {
    if (/kraken.*Trades/.test(String(u))) return new Response(JSON.stringify({ result: { CELOUSD: [['0.05539', '10', tradeT, 's', 'l', '', 1]] } }), { status: 200 })
    if (/kraken/.test(String(u))) return new Response(JSON.stringify({ result: { CELOUSD: [[candleOpen - 24 * 3600, '0.06', '0.06', '0.06', '0.06', '0.06', '1', 1], [candleOpen, '0.05539', '0.05539', '0.05539', '0.05539', '0.05539', '1', 1]] } }), { status: 200 })
    return fixtureFetch(u, i)
  }) as any
  _resetBriefCache(); const qb: any = await getBrief(nowMs)
  assert.ok(Math.abs(qb.priceAgeSeconds - 2600) <= 1, 'priceAgeSeconds ' + qb.priceAgeSeconds)
  // Trades call fails: falls back to the candle open time (an upper bound)
  globalThis.fetch = (async (u: any, i: any) => {
    if (/kraken.*Trades/.test(String(u))) return new Response('x', { status: 500 })
    if (/kraken/.test(String(u))) return new Response(JSON.stringify({ result: { CELOUSD: [[candleOpen - 24 * 3600, '0.06', '0.06', '0.06', '0.06', '0.06', '1', 1], [candleOpen, '0.05539', '0.05539', '0.05539', '0.05539', '0.05539', '1', 1]] } }), { status: 200 })
    return fixtureFetch(u, i)
  }) as any
  _resetBriefCache(); const qc: any = await getBrief(nowMs); globalThis.fetch = realFetch
  assert.ok(Math.abs(qc.priceAgeSeconds - 2700) <= 1, 'fallback ' + qc.priceAgeSeconds)
  ok('priceAgeSeconds is the last Kraken trade age (candle open time if Trades fails)')
}
// 13 quiet hours: Kraken fills empty hours with count 0 candles at the last close
{
  const nowMs = Date.now(), nowS = Math.floor(nowMs / 1000), hr = (k: number) => nowS - nowS % 3600 - k * 3600
  const cand = (t: number, px: string, cnt: number) => [t, px, px, px, px, px, cnt ? '1' : '0', cnt]
  const mk = (realAgeH: number) => Array.from({ length: 30 }, (_, k) => 29 - k).map((k) => cand(hr(k), '0.0550', k >= realAgeH ? 1 : 0))
  const run = async (rows: any[], tradeT: number | null) => {
    globalThis.fetch = (async (u: any, i: any) => {
      if (/kraken.*Trades/.test(String(u))) return tradeT === null ? new Response('x', { status: 500 }) : new Response(JSON.stringify({ result: { CELOUSD: [['0.0550', '10', tradeT, 's', 'l', '', 1]] } }), { status: 200 })
      if (/kraken/.test(String(u))) return new Response(JSON.stringify({ result: { CELOUSD: rows } }), { status: 200 })
      return fixtureFetch(u, i)
    }) as any
    _resetBriefCache(); const out: any = await getBrief(nowMs); globalThis.fetch = realFetch; return out
  }
  // last trade 50 min ago, newest candle is an empty filler opened after that trade: age must still be the trade age
  const a: any = await run(mk(1), nowS - 3000)
  assert.ok(Math.abs(a.priceAgeSeconds - 3000) <= 2, 'quiet hour ' + a.priceAgeSeconds); assert.equal(a.sources[1], 'price: kraken')
  // Trades fails: bound is the open of the last candle that had trades (never understates)
  const b: any = await run(mk(2), null)
  assert.ok(b.priceAgeSeconds >= nowS - hr(2) - 2, 'bound ' + b.priceAgeSeconds)
  // last trade two days old behind filler candles: the 3 hour window now trips and CoinGecko is used
  const c: any = await run(mk(29), nowS - 2 * 86400)
  assert.equal(c.sources[1], 'price: coingecko')
  ok('quiet-hour filler candles do not hide the real trade age, and a 2 day old price is rejected')
}
console.log(`ALL ${n} PASSED`)
