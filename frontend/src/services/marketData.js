/**
 * marketData.js — Live market data, aggressively cached to respect rate limits
 *
 * Data chain (in order):
 *   1. Backend proxy (/backend/market/*)   — with circuit breaker
 *   2. Yahoo Finance via Vercel edge (/yf/*) — no CORS, no API key
 *
 * Yahoo's unauthenticated endpoint rate-limits hard (429 Edge: Too Many
 * Requests) when hammered. This module therefore:
 *   - Caches the NIFTY50 batch for 60 s (gainers/losers/mostactive share it)
 *   - Caches indices for 30 s
 *   - Breaks the backend circuit for 5 min after 2 consecutive failures
 */

const YF      = '/yf/v8/finance/chart'
const BACKEND = (import.meta.env.VITE_API_URL || '/backend') + '/market'

// ── Yahoo Finance tickers ────────────────────────────────────────────────
const INDEX_YF = {
  'NIFTY 50':                '^NSEI',
  'NIFTY BANK':              '^NSEBANK',
  'INDIA VIX':               '^INDIAVIX',
  'NIFTY IT':                '^CNXIT',
  'NIFTY PHARMA':            '^CNXPHARMA',
  'NIFTY AUTO':              '^CNXAUTO',
  'NIFTY FMCG':              '^CNXFMCG',
  'NIFTY METAL':             '^CNXMETAL',
  'NIFTY REALTY':            '^CNXREALTY',
  'NIFTY FINANCIAL SERVICES':'^CNXFINANCE',
  'NIFTY MIDCAP 100':        '^CNXMIDCAP',
  'NIFTY SMALLCAP 100':      '^CNXSC',
  'NIFTY NEXT 50':           '^NSMIDCP50',
  'SENSEX':                  '^BSESN',
}

const NIFTY50_YF = [
  'RELIANCE.NS','TCS.NS','HDFCBANK.NS','INFY.NS','ICICIBANK.NS',
  'SBIN.NS','BAJFINANCE.NS','BHARTIARTL.NS','KOTAKBANK.NS','WIPRO.NS',
  'HCLTECH.NS','AXISBANK.NS','LT.NS','ITC.NS','MARUTI.NS',
  'TITAN.NS','TATAMOTORS.NS','TATASTEEL.NS','ONGC.NS','NTPC.NS',
  'SUNPHARMA.NS','ULTRACEMCO.NS','NESTLEIND.NS','ASIANPAINT.NS','POWERGRID.NS',
  'COALINDIA.NS','ADANIENT.NS','ADANIPORTS.NS','BAJAJ-AUTO.NS','HEROMOTOCO.NS',
]

// ── Caches & circuit breaker ──────────────────────────────────────────────
let indicesCache   = null   // { map, ts, inflight }
let niftyBatch     = null   // { quotes, ts, inflight }
let backendFails   = 0
let backendOpenUntil = 0    // epoch ms — skip backend until this time

const INDICES_TTL  = 30_000
const BATCH_TTL    = 60_000
const CIRCUIT_COOL = 300_000 // 5 min

function backendUsable() {
  return Date.now() >= backendOpenUntil
}
function noteBackendFail() {
  backendFails++
  if (backendFails >= 2) {
    backendOpenUntil = Date.now() + CIRCUIT_COOL
    backendFails = 0
  }
}
function noteBackendOk() {
  backendFails = 0
}

// ── Core fetchers ─────────────────────────────────────────────────────────
async function yfQuote(yfSymbol) {
  const r = await fetch(
    `${YF}/${encodeURIComponent(yfSymbol)}?interval=1d&range=1d`,
    { signal: AbortSignal.timeout(10000) }
  )
  if (!r.ok) throw new Error(`YF ${yfSymbol} ${r.status}`)
  const d    = await r.json()
  const meta = d?.chart?.result?.[0]?.meta
  if (!meta) throw new Error(`No meta for ${yfSymbol}`)

  const price     = meta.regularMarketPrice     ?? 0
  const prevClose = meta.previousClose          ?? meta.chartPreviousClose ?? price
  const change    = price - prevClose
  const changePct = prevClose > 0 ? (change / prevClose) * 100 : 0

  return {
    price,
    change,
    changePct,
    open:      meta.regularMarketOpen    ?? price,
    high:      meta.regularMarketDayHigh ?? price,
    low:       meta.regularMarketDayLow  ?? price,
    prevClose,
    yearHigh:  meta.fiftyTwoWeekHigh     ?? 0,
    yearLow:   meta.fiftyTwoWeekLow      ?? 0,
    volume:    meta.regularMarketVolume  ?? 0,
    updatedAt: Date.now(),
  }
}

/** Shared NIFTY50 batch — one fetch serves gainers + losers + mostactive.
 *  Concurrent callers share the same in-flight promise. */
async function getNiftyBatch() {
  const fresh = niftyBatch && Date.now() - niftyBatch.ts < BATCH_TTL
  if (fresh) return niftyBatch.quotes
  if (niftyBatch?.inflight) return niftyBatch.inflight

  const inflight = (async () => {
    const results = []
    const CONC = 5
    for (let i = 0; i < NIFTY50_YF.length; i += CONC) {
      const chunk = NIFTY50_YF.slice(i, i + CONC)
      const settled = await Promise.allSettled(
        chunk.map(sym => yfQuote(sym).then(q => ({ sym, ...q })))
      )
      for (const s of settled) {
        if (s.status === 'fulfilled') results.push(s.value)
      }
      if (i + CONC < NIFTY50_YF.length) {
        await new Promise(r => setTimeout(r, 300))
      }
    }
    return results
  })()

  niftyBatch = { quotes: [], ts: 0, inflight }
  try {
    const quotes = await inflight
    if (quotes.length > 0) {
      niftyBatch = { quotes, ts: Date.now() }
    } else {
      niftyBatch = null
    }
    return quotes
  } catch (e) {
    niftyBatch = null
    throw e
  }
}

/** All 14 indices, cached 30 s. Concurrent callers share the fetch. */
async function getYfIndices() {
  const fresh = indicesCache && Date.now() - indicesCache.ts < INDICES_TTL
  if (fresh) return indicesCache.map
  if (indicesCache?.inflight) return indicesCache.inflight

  const inflight = (async () => {
    const settled = await Promise.allSettled(
      Object.entries(INDEX_YF).map(([name, sym]) =>
        yfQuote(sym).then(q => ({ name, ...q }))
      )
    )
    const map = {}
    let ok = 0
    for (const s of settled) {
      if (s.status !== 'fulfilled') continue
      const { name, ...q } = s.value
      const KEY = name.toUpperCase()
      map[KEY] = { symbol: KEY, name, ...q }
      ok++
    }
    return ok > 0 ? map : null
  })()

  indicesCache = { map: {}, ts: 0, inflight }
  try {
    const map = await inflight
    if (map) indicesCache = { map, ts: Date.now() }
    else indicesCache = null
    return map || {}
  } catch (e) {
    indicesCache = null
    throw e
  }
}

/** Try backend, with circuit breaker. Returns parsed map or null. */
async function tryBackendIndices() {
  if (!backendUsable()) return null
  try {
    const r = await fetch(`${BACKEND}/indices`, { signal: AbortSignal.timeout(5000) })
    if (r.ok) {
      const d = await r.json()
      const arr = d?.data
      if (Array.isArray(arr) && arr.length > 0) {
        noteBackendOk()
        const map = {}
        for (const x of arr) {
          const key = x.index?.toUpperCase()
          if (!key) continue
          map[key] = {
            symbol: key, name: x.index,
            price:     x.last          ?? 0,
            change:    x.variation     ?? 0,
            changePct: x.percentChange ?? 0,
            open:      x.open          ?? 0,
            high:      x.high          ?? 0,
            low:       x.low           ?? 0,
            prevClose: x.previousClose ?? 0,
            yearHigh:  x.yearHigh      ?? 0,
            yearLow:   x.yearLow       ?? 0,
            updatedAt: Date.now(),
          }
        }
        return map
      }
    }
    noteBackendFail()
  } catch { noteBackendFail() }
  return null
}

// ── Public API ───────────────────────────────────────────────────────────

/** All NSE indices keyed by name — backend first, then cached YF. */
export async function fetchNSEIndices() {
  const fromBackend = await tryBackendIndices()
  if (fromBackend) return fromBackend
  return getYfIndices()
}

/** Top gainers — shares the 60 s NIFTY50 batch. */
export async function fetchGainers() {
  try {
    if (backendUsable()) {
      const r = await fetch(`${BACKEND}/gainers`, { signal: AbortSignal.timeout(5000) })
      if (r.ok) {
        const d = await r.json()
        const items = d.NIFTY?.data || d.data || []
        if (items.length > 0) {
          noteBackendOk()
          return items.map(shapeStock).slice(0, 15)
        }
      }
      noteBackendFail()
    }
  } catch { noteBackendFail() }

  const quotes = await getNiftyBatch()
  return quotes
    .slice()
    .sort((a, b) => b.changePct - a.changePct)
    .slice(0, 15)
    .map(toStockShape)
}

/** Top losers — same shared batch. */
export async function fetchLosers() {
  try {
    if (backendUsable()) {
      const r = await fetch(`${BACKEND}/losers`, { signal: AbortSignal.timeout(5000) })
      if (r.ok) {
        const d = await r.json()
        const items = d.NIFTY?.data || d.data || []
        if (items.length > 0) {
          noteBackendOk()
          return items.map(shapeStock).slice(0, 15)
        }
      }
      noteBackendFail()
    }
  } catch { noteBackendFail() }

  const quotes = await getNiftyBatch()
  return quotes
    .slice()
    .sort((a, b) => a.changePct - b.changePct)
    .slice(0, 15)
    .map(toStockShape)
}

/** Most active — same shared batch. */
export async function fetchMostActive() {
  try {
    if (backendUsable()) {
      const r = await fetch(`${BACKEND}/mostactive`, { signal: AbortSignal.timeout(5000) })
      if (r.ok) {
        const d = await r.json()
        const items = d.NIFTY?.data || d.data || []
        if (items.length > 0) {
          noteBackendOk()
          return items.map(s => ({
            symbol:    (s.symbol || '').replace('.NS',''),
            price:     s.ltp ?? 0,
            changePct: s.net_price ?? s.perChange ?? 0,
            volume:    s.trade_quantity ?? 0,
            updatedAt: Date.now(),
          })).slice(0, 20)
        }
      }
      noteBackendFail()
    }
  } catch { noteBackendFail() }

  const quotes = await getNiftyBatch()
  return quotes
    .slice()
    .sort((a, b) => b.volume - a.volume)
    .slice(0, 20)
    .map(q => ({
      symbol: q.sym.replace('.NS',''),
      price: q.price,
      changePct: q.changePct,
      volume: q.volume,
      updatedAt: Date.now(),
    }))
}

/** Stock price map for ticker/watchlist — merges the three lists. */
export async function fetchNifty50() {
  const [g, l, m] = await Promise.allSettled([
    fetchGainers(), fetchLosers(), fetchMostActive(),
  ])
  const all = [
    ...(g.status === 'fulfilled' ? g.value : []),
    ...(l.status === 'fulfilled' ? l.value : []),
    ...(m.status === 'fulfilled' ? m.value : []),
  ]
  const map = {}
  for (const s of all) {
    const sym = (s.symbol || '').replace('.NS','')
    if (!sym || map[sym]) continue
    map[sym] = { ...s, symbol: sym }
  }
  return map
}

// ── Shape helpers ─────────────────────────────────────────────────────────
function toStockShape(q) {
  const sym = q.sym.replace('.NS','')
  return { ...q, symbol: sym, name: sym }
}

function shapeStock(s) {
  return {
    symbol:    (s.symbol ?? '').replace('.NS',''),
    name:      (s.symbol ?? '').replace('.NS',''),
    price:     s.ltp   ?? s.price     ?? 0,
    change:    s.change ?? 0,
    changePct: s.net_price ?? s.perChange ?? s.changePct ?? 0,
    open:      s.open_price ?? s.open  ?? 0,
    high:      s.high_price ?? s.high  ?? 0,
    low:       s.low_price  ?? s.low   ?? 0,
    prevClose: s.prev_price ?? s.prevClose ?? 0,
    volume:    s.trade_quantity ?? s.volume ?? 0,
    updatedAt: Date.now(),
  }
}

// ── Mutual Funds — direct call, no proxy needed ──────────────────────────
const MF_BASE = 'https://api.mfapi.in/mf'

export async function fetchMFList() {
  const r = await fetch(MF_BASE)
  if (!r.ok) throw new Error('MF list failed')
  return r.json()
}

export async function fetchMFNav(code) {
  const r = await fetch(`${MF_BASE}/${code}`)
  if (!r.ok) throw new Error(`MF ${code} failed`)
  const j = await r.json()
  return {
    schemeCode:     code,
    schemeName:     j.meta?.scheme_name     || '',
    nav:            j.data?.[0]?.nav ? parseFloat(j.data[0].nav) : null,
    date:           j.data?.[0]?.date       || '',
    fundHouse:      j.meta?.fund_house      || '',
    schemeCategory: j.meta?.scheme_category || '',
    schemeType:     j.meta?.scheme_type     || '',
    history:        j.data?.slice(0, 30)    || [],
  }
}

// ── Symbol labels ─────────────────────────────────────────────────────────
export const INDEX_KEYS = {
  'NIFTY 50':                'NIFTY 50',
  'NIFTY BANK':              'BANK NIFTY',
  'INDIA VIX':               'INDIA VIX',
  'NIFTY NEXT 50':           'NIFTY NEXT 50',
  'NIFTY MIDCAP 100':        'MIDCAP 100',
  'NIFTY IT':                'NIFTY IT',
  'NIFTY PHARMA':            'PHARMA',
  'NIFTY FMCG':              'FMCG',
  'NIFTY AUTO':              'AUTO',
  'NIFTY METAL':             'METAL',
  'NIFTY REALTY':            'REALTY',
  'NIFTY FINANCIAL SERVICES':'FIN SERVICES',
  'SENSEX':                  'SENSEX',
}

export const SYMBOL_LABELS = {
  ...INDEX_KEYS,
  'RELIANCE':'RELIANCE',     'TCS':'TCS',            'HDFCBANK':'HDFC BANK',
  'INFY':'INFOSYS',          'ICICIBANK':'ICICI BANK','HINDUNILVR':'HUL',
  'SBIN':'SBI',              'BAJFINANCE':'BAJAJ FIN','BHARTIARTL':'AIRTEL',
  'KOTAKBANK':'KOTAK BANK',  'WIPRO':'WIPRO',         'HCLTECH':'HCL TECH',
  'AXISBANK':'AXIS BANK',    'LT':'L&T',              'ITC':'ITC',
  'MARUTI':'MARUTI',         'TITAN':'TITAN',         'TATAMOTORS':'TATA MOTORS',
  'TATASTEEL':'TATA STEEL',  'ONGC':'ONGC',           'NTPC':'NTPC',
  'SUNPHARMA':'SUN PHARMA',  'ULTRACEMCO':'ULTRATECH', 'NESTLEIND':'NESTLE',
  'ASIANPAINT':'ASIAN PAINTS','POWERGRID':'POWER GRID','COALINDIA':'COAL INDIA',
  'ADANIENT':'ADANI ENT',    'ADANIPORTS':'ADANI PORTS','BAJAJ-AUTO':'BAJAJ AUTO',
  'HEROMOTOCO':'HERO MOTO',  'TATACONSUM':'TATA CONS', 'INDIGO':'INDIGO',
  'DRREDDY':'DR REDDY',      'CIPLA':'CIPLA',          'APOLLOHOSP':'APOLLO HOSP',
  'EICHERMOT':'EICHER MOT',  'GRASIM':'GRASIM',        'DIVISLAB':'DIVIS LAB',
  'TECHM':'TECH MAHINDRA',   'INDUSINDBK':'INDUSIND',  'POLYCAB':'POLYCAB',
  'HDFCLIFE':'HDFC LIFE',    'SBILIFE':'SBI LIFE',     'TRENT':'TRENT',
  'VEDL':'VEDANTA',          'RECLTD':'REC LTD',       'PFC':'PFC',
  'HINDALCO':'HINDALCO',     'JSWSTEEL':'JSW STEEL',   'BAJAJFINSV':'BAJAJ FINSERV',
}

export const DEFAULT_SYMBOLS = Object.keys(SYMBOL_LABELS)
