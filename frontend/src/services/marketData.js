/**
 * marketData.js — Live market data, cached to respect rate limits
 *
 * Data chain (in order):
 *   1. Backend proxy (/backend/market/*)   — with circuit breaker
 *   2. Yahoo Finance via proxy (/yf/*)     — fallback
 */

const YF      = '/yf/v8/finance/chart'
const BACKEND = (import.meta.env.VITE_API_URL || '/backend') + '/market'

const INDEX_YF = {
  'NIFTY 50':                 '^NSEI',
  'NIFTY BANK':               '^NSEBANK',
  'INDIA VIX':                '^INDIAVIX',
  'NIFTY IT':                 '^CNXIT',
  'NIFTY PHARMA':             '^CNXPHARMA',
  'NIFTY AUTO':               '^CNXAUTO',
  'NIFTY FMCG':               '^CNXFMCG',
  'NIFTY METAL':              '^CNXMETAL',
  'NIFTY REALTY':             '^CNXREALTY',
  'NIFTY FINANCIAL SERVICES': '^CNXFINANCE',
  'NIFTY MIDCAP 100':         '^CNXMIDCAP',
  'NIFTY SMALLCAP 100':       '^CNXSC',
  'NIFTY NEXT 50':            '^NSMIDCP50',
  'SENSEX':                   '^BSESN',
}

const US_SYMBOLS = new Set([
  'AAPL','MSFT','GOOGL','GOOG','AMZN','NVDA','META','TSLA',
  'BRK-B','JPM','V','MA','NFLX','AMD','INTC','DIS','PYPL','SPY','QQQ',
])

const NIFTY50_YF = [
  'RELIANCE.NS','TCS.NS','HDFCBANK.NS','INFY.NS','ICICIBANK.NS',
  'SBIN.NS','BAJFINANCE.NS','BHARTIARTL.NS','KOTAKBANK.NS','WIPRO.NS',
  'HCLTECH.NS','AXISBANK.NS','LT.NS','ITC.NS','MARUTI.NS',
  'TITAN.NS','TATAMOTORS.NS','TATASTEEL.NS','ONGC.NS','NTPC.NS',
  'SUNPHARMA.NS','ULTRACEMCO.NS','NESTLEIND.NS','ASIANPAINT.NS','POWERGRID.NS',
  'COALINDIA.NS','ADANIENT.NS','ADANIPORTS.NS','BAJAJ-AUTO.NS','HEROMOTOCO.NS',
]

let indicesCache     = null
let niftyBatch       = null
let backendFails     = 0
let backendOpenUntil = 0

const INDICES_TTL  = 30_000
const BATCH_TTL    = 60_000
const CIRCUIT_COOL = 120_000

function backendUsable() { return Date.now() >= backendOpenUntil }
function noteBackendFail() {
  backendFails++
  if (backendFails >= 2) {
    backendOpenUntil = Date.now() + CIRCUIT_COOL
    backendFails = 0
  }
}
function noteBackendOk() { backendFails = 0 }

function resolveYfSymbol(symbol) {
  const s = (symbol || '').trim().toUpperCase()
  if (INDEX_YF[s]) return INDEX_YF[s]
  if (s.startsWith('^') || s.includes('.') || s.endsWith('-USD') || US_SYMBOLS.has(s)) return s
  return `${s}.NS`
}

async function yfQuote(yfSymbol) {
  const r = await fetch(
    `${YF}/${encodeURIComponent(yfSymbol)}?interval=1d&range=1d`,
    { signal: AbortSignal.timeout(10000) }
  )
  if (!r.ok) throw new Error(`YF ${yfSymbol} ${r.status}`)
  const d    = await r.json()
  const meta = d?.chart?.result?.[0]?.meta
  if (!meta) throw new Error(`No meta for ${yfSymbol}`)

  const price     = meta.regularMarketPrice ?? 0
  const prevClose = meta.chartPreviousClose ?? meta.previousClose ?? price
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
        await new Promise(r => setTimeout(r, 250))
      }
    }
    return results
  })()

  niftyBatch = { quotes: [], ts: 0, inflight }
  try {
    const quotes = await inflight
    if (quotes.length > 0) niftyBatch = { quotes, ts: Date.now() }
    else niftyBatch = null
    return quotes
  } catch (e) {
    niftyBatch = null
    throw e
  }
}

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

async function tryBackendIndices() {
  if (!backendUsable()) return null
  try {
    const r = await fetch(`${BACKEND}/indices`, { signal: AbortSignal.timeout(8000) })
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

export async function fetchNSEIndices() {
  const fromBackend = await tryBackendIndices()
  if (fromBackend) return fromBackend
  return getYfIndices()
}

export async function fetchSingleQuote(symbol) {
  const sym = (symbol || '').trim().toUpperCase()
  if (!sym) return null
  if (backendUsable()) {
    try {
      const r = await fetch(`${BACKEND}/stock/${encodeURIComponent(sym)}`, {
        signal: AbortSignal.timeout(6000),
      })
      if (r.ok) {
        const x = await r.json()
        if (x && (x.last || x.ltp)) {
          noteBackendOk()
          return shapeStock(x)
        }
      }
    } catch {}
  }
  try {
    const q = await yfQuote(resolveYfSymbol(sym))
    return { symbol: sym, name: sym, ...q }
  } catch {
    return null
  }
}

/** Real historical OHLCV candlesticks for TradingView lightweight-charts */
export async function fetchStockHistory(symbol, range = '3mo', interval = '1d') {
  const sym = (symbol || '').trim().toUpperCase()
  if (!sym) return []

  if (backendUsable()) {
    try {
      const r = await fetch(
        `${BACKEND}/history/${encodeURIComponent(sym)}?range=${encodeURIComponent(range)}&interval=${encodeURIComponent(interval)}`,
        { signal: AbortSignal.timeout(8000) }
      )
      if (r.ok) {
        const d = await r.json()
        if (Array.isArray(d?.candles) && d.candles.length > 0) {
          noteBackendOk()
          return d.candles
        }
      }
    } catch {}
  }

  try {
    const yfSym = resolveYfSymbol(sym)
    const r = await fetch(
      `${YF}/${encodeURIComponent(yfSym)}?interval=${encodeURIComponent(interval)}&range=${encodeURIComponent(range)}`,
      { signal: AbortSignal.timeout(8000) }
    )
    if (!r.ok) return []
    const d = await r.json()
    const res0 = d?.chart?.result?.[0]
    const timestamps = res0?.timestamp || []
    const quote = res0?.indicators?.quote?.[0] || {}
    const isIntraday = interval.endsWith('m') || interval.endsWith('h')
    const candles = []
    for (let i = 0; i < timestamps.length; i++) {
      const o = quote.open?.[i], h = quote.high?.[i], l = quote.low?.[i], c = quote.close?.[i]
      if (o == null || h == null || l == null || c == null) continue
      candles.push({
        time: isIntraday ? timestamps[i] : new Date(timestamps[i] * 1000).toISOString().split('T')[0],
        open: Math.round(o * 100) / 100,
        high: Math.round(h * 100) / 100,
        low: Math.round(l * 100) / 100,
        close: Math.round(c * 100) / 100,
        volume: quote.volume?.[i] ?? 0,
      })
    }
    return candles
  } catch {
    return []
  }
}

export async function fetchGainers() {
  try {
    if (backendUsable()) {
      const r = await fetch(`${BACKEND}/gainers`, { signal: AbortSignal.timeout(8000) })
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

export async function fetchLosers() {
  try {
    if (backendUsable()) {
      const r = await fetch(`${BACKEND}/losers`, { signal: AbortSignal.timeout(8000) })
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

export async function fetchMostActive() {
  try {
    if (backendUsable()) {
      const r = await fetch(`${BACKEND}/mostactive`, { signal: AbortSignal.timeout(8000) })
      if (r.ok) {
        const d = await r.json()
        const items = d.NIFTY?.data || d.data || []
        if (items.length > 0) {
          noteBackendOk()
          return items.map(s => ({
            symbol:    (s.symbol || '').replace('.NS',''),
            price:     s.ltp ?? s.last ?? 0,
            changePct: s.net_price ?? s.perChange ?? 0,
            volume:    s.trade_quantity ?? s.volume ?? 0,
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

export async function fetchNifty50() {
  try {
    if (backendUsable()) {
      const r = await fetch(`${BACKEND}/nifty50`, { signal: AbortSignal.timeout(8000) })
      if (r.ok) {
        const d = await r.json()
        const items = d?.data || []
        if (items.length > 0) {
          noteBackendOk()
          const map = {}
          for (const raw of items) {
            const s = shapeStock(raw)
            if (s.symbol) map[s.symbol] = s
          }
          return map
        }
      }
      noteBackendFail()
    }
  } catch { noteBackendFail() }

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

function toStockShape(q) {
  const sym = q.sym.replace('.NS','')
  return { ...q, symbol: sym, name: sym }
}

function shapeStock(s) {
  return {
    symbol:    (s.symbol ?? s.index ?? '').replace('.NS',''),
    name:      (s.symbol ?? s.index ?? '').replace('.NS',''),
    price:     s.ltp   ?? s.last ?? s.price ?? 0,
    change:    s.variation ?? s.change ?? 0,
    changePct: s.net_price ?? s.perChange ?? s.percentChange ?? s.changePct ?? 0,
    open:      s.open_price ?? s.open ?? 0,
    high:      s.high_price ?? s.high ?? 0,
    low:       s.low_price  ?? s.low  ?? 0,
    prevClose: s.prev_price ?? s.previousClose ?? s.prevClose ?? 0,
    yearHigh:  s.yearHigh ?? 0,
    yearLow:   s.yearLow  ?? 0,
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
  'NIFTY 50':                 'NIFTY 50',
  'NIFTY BANK':               'BANK NIFTY',
  'INDIA VIX':                'INDIA VIX',
  'NIFTY NEXT 50':            'NIFTY NEXT 50',
  'NIFTY MIDCAP 100':         'MIDCAP 100',
  'NIFTY IT':                 'NIFTY IT',
  'NIFTY PHARMA':             'PHARMA',
  'NIFTY FMCG':               'FMCG',
  'NIFTY AUTO':               'AUTO',
  'NIFTY METAL':              'METAL',
  'NIFTY REALTY':             'REALTY',
  'NIFTY FINANCIAL SERVICES': 'FIN SERVICES',
  'SENSEX':                   'SENSEX',
}

export const SYMBOL_LABELS = {
  ...INDEX_KEYS,
  'RELIANCE':'RELIANCE',      'TCS':'TCS',             'HDFCBANK':'HDFC BANK',
  'INFY':'INFOSYS',           'ICICIBANK':'ICICI BANK','HINDUNILVR':'HUL',
  'SBIN':'SBI',               'BAJFINANCE':'BAJAJ FIN','BHARTIARTL':'AIRTEL',
  'KOTAKBANK':'KOTAK BANK',   'WIPRO':'WIPRO',         'HCLTECH':'HCL TECH',
  'AXISBANK':'AXIS BANK',     'LT':'L&T',              'ITC':'ITC',
  'MARUTI':'MARUTI',          'TITAN':'TITAN',         'TATAMOTORS':'TATA MOTORS',
  'TATASTEEL':'TATA STEEL',   'ONGC':'ONGC',           'NTPC':'NTPC',
  'SUNPHARMA':'SUN PHARMA',   'ULTRACEMCO':'ULTRATECH','NESTLEIND':'NESTLE',
  'ASIANPAINT':'ASIAN PAINTS','POWERGRID':'POWER GRID','COALINDIA':'COAL INDIA',
  'ADANIENT':'ADANI ENT',     'ADANIPORTS':'ADANI PORTS','BAJAJ-AUTO':'BAJAJ AUTO',
  'HEROMOTOCO':'HERO MOTO',   'TATACONSUM':'TATA CONS','INDIGO':'INDIGO',
  'DRREDDY':'DR REDDY',       'CIPLA':'CIPLA',         'APOLLOHOSP':'APOLLO HOSP',
  'EICHERMOT':'EICHER MOT',   'GRASIM':'GRASIM',       'DIVISLAB':'DIVIS LAB',
  'TECHM':'TECH MAHINDRA',    'INDUSINDBK':'INDUSIND', 'POLYCAB':'POLYCAB',
  'HDFCLIFE':'HDFC LIFE',     'SBILIFE':'SBI LIFE',    'TRENT':'TRENT',
  'VEDL':'VEDANTA',           'RECLTD':'REC LTD',      'PFC':'PFC',
  'HINDALCO':'HINDALCO',      'JSWSTEEL':'JSW STEEL',  'BAJAJFINSV':'BAJAJ FINSERV',
}

export const DEFAULT_SYMBOLS = Object.keys(SYMBOL_LABELS)
