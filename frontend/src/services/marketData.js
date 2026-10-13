/**
 * marketData.js — Live market data via Vercel Edge proxy → Yahoo Finance
 *
 * Architecture:
 *   Browser → /yf/* (Vercel rewrite) → query1.finance.yahoo.com
 *
 * No CORS issues — Vercel forwards the request server-side.
 * No API key needed. Works from any browser.
 * Falls back to backend proxy (/backend/market/*) if YF fails.
 */

const YF      = '/yf/v8/finance/chart'           // Vercel edge proxy to Yahoo Finance
const BACKEND = (import.meta.env.VITE_API_URL || '/backend') + '/market'

// ── Yahoo Finance tickers for NSE indices ────────────────────────────────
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

// Top 50 NSE stocks
const NIFTY50_YF = [
  'RELIANCE.NS','TCS.NS','HDFCBANK.NS','INFY.NS','ICICIBANK.NS',
  'SBIN.NS','BAJFINANCE.NS','BHARTIARTL.NS','KOTAKBANK.NS','WIPRO.NS',
  'HCLTECH.NS','AXISBANK.NS','LT.NS','ITC.NS','MARUTI.NS',
  'TITAN.NS','TATAMOTORS.NS','TATASTEEL.NS','ONGC.NS','NTPC.NS',
  'SUNPHARMA.NS','ULTRACEMCO.NS','NESTLEIND.NS','ASIANPAINT.NS','POWERGRID.NS',
  'COALINDIA.NS','ADANIENT.NS','ADANIPORTS.NS','BAJAJ-AUTO.NS','HEROMOTOCO.NS',
  'TATACONSUM.NS','INDIGO.NS','DRREDDY.NS','CIPLA.NS','APOLLOHOSP.NS',
  'EICHERMOT.NS','GRASIM.NS','DIVISLAB.NS','TECHM.NS','INDUSINDBK.NS',
  'POLYCAB.NS','HDFCLIFE.NS','SBILIFE.NS','TRENT.NS','VEDL.NS',
  'RECLTD.NS','PFC.NS','HINDALCO.NS','JSWSTEEL.NS','BAJAJFINSV.NS',
]

// ── Core fetch: one ticker via Vercel→YF proxy ───────────────────────────
async function yfQuote(yfSymbol) {
  const url = `${YF}/${encodeURIComponent(yfSymbol)}?interval=1d&range=1d`
  const r = await fetch(url, { signal: AbortSignal.timeout(10000) })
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

// Batch fetch with concurrency cap to avoid rate-limits
async function yfBatch(symbols, concurrency = 6) {
  const results = []
  for (let i = 0; i < symbols.length; i += concurrency) {
    const chunk = symbols.slice(i, i + concurrency)
    const settled = await Promise.allSettled(
      chunk.map(sym => yfQuote(sym).then(q => ({ sym, ...q })))
    )
    for (const s of settled) {
      if (s.status === 'fulfilled') results.push(s.value)
    }
    // Small gap between batches to avoid 429
    if (i + concurrency < symbols.length) {
      await new Promise(r => setTimeout(r, 200))
    }
  }
  return results
}

// Try backend first, fall back to YF proxy
async function backendOrYF(endpoint, yfFallback) {
  try {
    const r = await fetch(`${BACKEND}/${endpoint}`, { signal: AbortSignal.timeout(5000) })
    if (r.ok) {
      const d = await r.json()
      if (!d?.error && d?.success !== false) return d
    }
  } catch (_) {}
  return yfFallback()
}

// ── Public API ────────────────────────────────────────────────────────────

/** All NSE indices keyed by name */
export async function fetchNSEIndices() {
  return backendOrYF('indices', async () => {
    const entries = Object.entries(INDEX_YF)
    const settled = await Promise.allSettled(
      entries.map(([name, yfSym]) =>
        yfQuote(yfSym).then(q => ({ name, ...q }))
      )
    )
    const map = {}
    for (const s of settled) {
      if (s.status !== 'fulfilled') continue
      const { name, ...q } = s.value
      const KEY = name.toUpperCase()
      map[KEY] = { symbol: KEY, name, ...q }
    }
    return map   // return the map directly, not wrapped
  }).then(data => {
    // If we got backend data, parse it into the map shape
    if (data && typeof data === 'object' && !Array.isArray(data) && !data.data) {
      return data  // already a map (from YF fallback)
    }
    // Backend shape: { data: [...] }
    const map = {}
    for (const x of (data?.data || [])) {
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
    return Object.keys(map).length > 0 ? map : (data.success === false ? (() => { throw new Error('backend 500') })() : map)
  }).catch(async () => {
    // Pure YF fallback if everything above threw
    const entries = Object.entries(INDEX_YF)
    const settled = await Promise.allSettled(
      entries.map(([name, yfSym]) =>
        yfQuote(yfSym).then(q => ({ name, ...q }))
      )
    )
    const map = {}
    for (const s of settled) {
      if (s.status !== 'fulfilled') continue
      const { name, ...q } = s.value
      const KEY = name.toUpperCase()
      map[KEY] = { symbol: KEY, name, ...q }
    }
    return map
  })
}

/** Top gainers */
export async function fetchGainers() {
  try {
    const r = await fetch(`${BACKEND}/gainers`, { signal: AbortSignal.timeout(5000) })
    if (r.ok) {
      const data = await r.json()
      const items = data.NIFTY?.data || data.data || []
      if (items.length > 0) return items.map(s => ({
        symbol: (s.symbol||'').replace('.NS',''), name: (s.symbol||'').replace('.NS',''),
        price: s.ltp??0, change: 0,
        changePct: s.net_price??s.perChange??0,
        open: s.open_price??0, high: s.high_price??0,
        low: s.low_price??0, prevClose: s.prev_price??0,
        volume: s.trade_quantity??0, updatedAt: Date.now(),
      })).slice(0,15)
    }
  } catch(_) {}
  // YF fallback
  const quotes = await yfBatch(NIFTY50_YF.slice(0, 30))
  return quotes
    .sort((a,b) => b.changePct - a.changePct)
    .slice(0,15)
    .map(q => ({ ...q, symbol: q.sym.replace('.NS',''), name: q.sym.replace('.NS','') }))
}

/** Top losers */
export async function fetchLosers() {
  try {
    const r = await fetch(`${BACKEND}/losers`, { signal: AbortSignal.timeout(5000) })
    if (r.ok) {
      const data = await r.json()
      const items = data.NIFTY?.data || data.data || []
      if (items.length > 0) return items.map(s => ({
        symbol: (s.symbol||'').replace('.NS',''), name: (s.symbol||'').replace('.NS',''),
        price: s.ltp??0, change: 0,
        changePct: s.net_price??s.perChange??0,
        open: s.open_price??0, high: s.high_price??0,
        low: s.low_price??0, prevClose: s.prev_price??0,
        volume: s.trade_quantity??0, updatedAt: Date.now(),
      })).slice(0,15)
    }
  } catch(_) {}
  const quotes = await yfBatch(NIFTY50_YF.slice(0, 30))
  return quotes
    .sort((a,b) => a.changePct - b.changePct)
    .slice(0,15)
    .map(q => ({ ...q, symbol: q.sym.replace('.NS',''), name: q.sym.replace('.NS','') }))
}

/** Most active */
export async function fetchMostActive() {
  try {
    const r = await fetch(`${BACKEND}/mostactive`, { signal: AbortSignal.timeout(5000) })
    if (r.ok) {
      const data = await r.json()
      const items = data.NIFTY?.data || data.data || []
      if (items.length > 0) return items.map(s => ({
        symbol: (s.symbol||'').replace('.NS',''),
        price: s.ltp??0,
        changePct: s.net_price??s.perChange??0,
        volume: s.trade_quantity??0,
        updatedAt: Date.now(),
      })).slice(0,20)
    }
  } catch(_) {}
  const quotes = await yfBatch(NIFTY50_YF.slice(0, 30))
  return quotes
    .sort((a,b) => b.volume - a.volume)
    .slice(0,20)
    .map(q => ({ symbol: q.sym.replace('.NS',''), price: q.price, changePct: q.changePct, volume: q.volume, updatedAt: Date.now() }))
}

/** Stock price map for ticker/watchlist */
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
    const sym = (s.symbol||'').replace('.NS','')
    if (!sym || map[sym]) continue
    map[sym] = { ...s, symbol: sym }
  }
  return map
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
