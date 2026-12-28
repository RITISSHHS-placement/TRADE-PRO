import React, { useState, useMemo, useCallback, useEffect, memo } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useSelector } from 'react-redux'
import {
  Search, CheckCircle2, Clock, BarChart2, RefreshCw, XCircle,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { useTrades, useMarketData } from '../hooks'
import { SYMBOL_LABELS, fetchStockHistory, fetchSingleQuote } from '../services/marketData'
import TradingViewChart from '../components/TradingViewChart'
import CompanyLogo from '../components/CompanyLogo'
import styles from './TradePage.module.css'

const fmt = n => (n ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const fVol = n => !n ? '—' : n >= 1e7 ? `${(n / 1e7).toFixed(2)} Cr` : n >= 1e5 ? `${(n / 1e5).toFixed(2)} L` : Number(n).toLocaleString('en-IN')

const ALL_IN_STOCKS = [
  'RELIANCE','TCS','HDFCBANK','INFY','ICICIBANK','SBIN','BAJFINANCE',
  'BHARTIARTL','KOTAKBANK','WIPRO','HCLTECH','AXISBANK','LT','ITC',
  'MARUTI','TITAN','TATAMOTORS','TATASTEEL','ONGC','NTPC','SUNPHARMA',
  'ULTRACEMCO','NESTLEIND','ASIANPAINT','POWERGRID','COALINDIA',
  'ADANIENT','ADANIPORTS','BAJAJ-AUTO','HEROMOTOCO','TATACONSUM',
  'INDIGO','DRREDDY','CIPLA','APOLLOHOSP','EICHERMOT',
  'GRASIM','DIVISLAB','TECHM','INDUSINDBK','POLYCAB',
  'HDFCLIFE','SBILIFE','TRENT','VEDL','RECLTD','PFC','HINDALCO','JSWSTEEL','BAJAJFINSV',
]

const ALL_US_STOCKS = [
  'AAPL','MSFT','NVDA','GOOGL','AMZN','TSLA','META','JPM',
  'V','NFLX','AMD','INTC','PYPL','DIS',
]

const ALL_ETFS = [
  'NIFTYBEES','BANKBEES','JUNIORBEES','GOLDBEES','SILVERBEES',
  'MIDCAPBEES','PSUBANKBEES','ITBEES','PHARMABEES',
]

const PAIR_TABS = ['★ Favorites','IN Stocks','US Stocks','ETFs']

const ORDER_TABS = ['Market','Limit','Stop Limit','Stop Market']
const ORDER_TAB_TO_ENUM = {
  'Market': 'MARKET',
  'Limit': 'LIMIT',
  'Stop Limit': 'STOP_LOSS',
  'Stop Market': 'STOP_LOSS_MARKET',
}

function getTabSymbols(tab) {
  switch (tab) {
    case 'IN Stocks': return ALL_IN_STOCKS
    case 'US Stocks': return ALL_US_STOCKS
    case 'ETFs': return ALL_ETFS
    default:
      return [
        'RELIANCE','TCS','HDFCBANK','INFY','ICICIBANK','SBIN',
        'BAJFINANCE','WIPRO','NTPC','HCLTECH','TATAMOTORS','SUNPHARMA',
      ]
  }
}

function StatusBadge({ status }) {
  const map = {
    COMPLETE:  { bg: 'var(--tp-green-dim, rgba(34,197,94,0.12))',  color: 'var(--tp-green, #22c55e)' },
    BUY:       { bg: 'var(--tp-green-dim, rgba(34,197,94,0.12))',  color: 'var(--tp-green, #22c55e)' },
    PENDING:   { bg: 'var(--tp-amber-dim, rgba(245,158,11,0.12))', color: 'var(--tp-amber, #f59e0b)' },
    CANCELLED: { bg: 'var(--tp-muted-dim, rgba(139,148,158,0.12))', color: 'var(--tp-muted, #8b949e)' },
    REJECTED:  { bg: 'var(--tp-red-dim, rgba(239,68,68,0.12))',   color: 'var(--tp-red, #ef4444)' },
    SELL:      { bg: 'var(--tp-red-dim, rgba(239,68,68,0.12))',   color: 'var(--tp-red, #ef4444)' },
  }
  const s = map[status] || map.PENDING
  return (
    <span className={styles.statusBadge} style={{ background: s.bg, color: s.color }}>
      {status}
    </span>
  )
}

const PairRow = memo(function PairRow({ sym, isSel, onSelect, quote, label }) {
  const up = (quote?.changePct ?? 0) >= 0
  return (
    <div
      className={`${styles.pairRow} ${isSel ? styles.pairRowSel : ''}`}
      onClick={() => onSelect(sym)}
    >
      <div className={styles.pairLeft}>
        <CompanyLogo symbol={sym} name={label || sym} size={28} borderRadius={6} />
        <div>
          <div className={styles.pairName}>{sym}</div>
          <div className={styles.pairEx}>{label || sym}</div>
        </div>
      </div>
      <div className={styles.pairPrice}>
        {quote?.price ? `₹${fmt(quote.price)}` : '—'}
      </div>
      <div className={up ? styles.pairChgUp : styles.pairChgDn}>
        {quote?.price ? `${up ? '+' : ''}${fmt(quote.changePct ?? 0)}%` : '—'}
      </div>
    </div>
  )
}, (prev, next) =>
  prev.sym === next.sym &&
  prev.isSel === next.isSel &&
  prev.label === next.label &&
  prev.quote?.price === next.quote?.price &&
  prev.quote?.changePct === next.quote?.changePct
)

export default function TradePage() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const urlSymbol = searchParams.get('symbol')
  const { user } = useSelector((s) => s.auth)
  const { place, cancel, placing, trades, loadTrades } = useTrades()
  const { indices, stocks, refresh } = useMarketData()

  const [selSym, setSelSym]       = useState('RELIANCE')
  const [symSearch, setSymSearch] = useState('')
  const [orderTab, setOrderTab]   = useState('Market')
  const [bottomTab, setBottomTab] = useState('Open Orders')
  const [pairTab, setPairTab]     = useState('★ Favorites')

  // Real historical candles & on-demand quote for non-NIFTY50 symbols
  const [candles, setCandles]               = useState([])
  const [candlesLoading, setCandlesLoading] = useState(true)
  const [extraQuotes, setExtraQuotes]       = useState({})

  // Buy & Sell form states
  const [buyPrice, setBuyPrice]   = useState('')
  const [buyQty, setBuyQty]       = useState('1')
  const [buyAmount, setBuyAmount] = useState('')
  const [sellPrice, setSellPrice] = useState('')
  const [sellQty, setSellQty]     = useState('1')
  const [sellAmount, setSellAmount] = useState('')
  const [buyEdited, setBuyEdited] = useState('qty')
  const [sellEdited, setSellEdited] = useState('qty')

  useEffect(() => {
    loadTrades()
  }, [loadTrades])

  const allQuotes = useMemo(() => ({ ...indices, ...stocks, ...extraQuotes }), [indices, stocks, extraQuotes])
  const selQ = allQuotes[selSym]
  const selUp = (selQ?.changePct ?? 0) >= 0
  const isUS = ALL_US_STOCKS.includes(selSym)
  const exchangeName = isUS ? 'NASDAQ' : 'NSE'
  const perTradeLimit = Number(user?.walletBalance ?? 0)

  // Fetch real OHLCV candles and quote whenever selSym changes
  useEffect(() => {
    let active = true
    setCandlesLoading(true)
    fetchStockHistory(selSym, '3mo', '1d')
      .then((data) => {
        if (active) setCandles(data || [])
      })
      .finally(() => {
        if (active) setCandlesLoading(false)
      })

    if (!indices[selSym] && !stocks[selSym]) {
      fetchSingleQuote(selSym).then((q) => {
        if (active && q && q.price) {
          setExtraQuotes((prev) => ({ ...prev, [selSym]: q }))
        }
      })
    }
    return () => { active = false }
  }, [selSym]) // eslint-disable-line react-hooks/exhaustive-deps

  // Reset form prices cleanly whenever selected symbol or Market tab price updates
  useEffect(() => {
    const livePrice = selQ?.price
    if (!livePrice) return
    const pStr = livePrice.toFixed(2)
    setBuyPrice(pStr)
    setSellPrice(pStr)
    const bq = parseInt(buyQty, 10) || 1
    setBuyAmount((bq * livePrice).toFixed(2))
    const sq = parseInt(sellQty, 10) || 1
    setSellAmount((sq * livePrice).toFixed(2))
  }, [selSym, selQ?.price]) // eslint-disable-line react-hooks/exhaustive-deps

  const handlePairSelect = useCallback((s) => {
    setSelSym(s)
    setBuyQty('1')
    setSellQty('1')
  }, [])

  const resolveBuyPrice = () => parseFloat(buyPrice) || selQ?.price || 0
  const resolveSellPrice = () => parseFloat(sellPrice) || selQ?.price || 0

  const handleBuyAmountChange = (val) => {
    setBuyAmount(val)
    setBuyEdited('amount')
    const p = resolveBuyPrice()
    const a = parseFloat(val)
    if (p > 0 && !isNaN(a) && a >= 0) setBuyQty(a > 0 ? String(Math.floor(a / p)) : '0')
  }
  const handleBuyQtyChange = (val) => {
    setBuyQty(val)
    setBuyEdited('qty')
    const p = resolveBuyPrice()
    const q = parseFloat(val)
    if (p > 0 && !isNaN(q) && q >= 0) setBuyAmount((q * p).toFixed(2))
  }
  const handleBuyPriceChange = (val) => {
    setBuyPrice(val)
    setBuyEdited('price')
    const p = parseFloat(val)
    if (p > 0) {
      if (buyEdited === 'amount') {
        const a = parseFloat(buyAmount) || 0
        setBuyQty(a > 0 ? String(Math.floor(a / p)) : '0')
      } else {
        const q = parseFloat(buyQty) || 0
        setBuyAmount((q * p).toFixed(2))
      }
    }
  }

  const handleSellAmountChange = (val) => {
    setSellAmount(val)
    setSellEdited('amount')
    const p = resolveSellPrice()
    const a = parseFloat(val)
    if (p > 0 && !isNaN(a) && a >= 0) setSellQty(a > 0 ? String(Math.floor(a / p)) : '0')
  }
  const handleSellQtyChange = (val) => {
    setSellQty(val)
    setSellEdited('qty')
    const p = resolveSellPrice()
    const q = parseFloat(val)
    if (p > 0 && !isNaN(q) && q >= 0) setSellAmount((q * p).toFixed(2))
  }
  const handleSellPriceChange = (val) => {
    setSellPrice(val)
    setSellEdited('price')
    const p = parseFloat(val)
    if (p > 0) {
      if (sellEdited === 'amount') {
        const a = parseFloat(sellAmount) || 0
        setSellQty(a > 0 ? String(Math.floor(a / p)) : '0')
      } else {
        const q = parseFloat(sellQty) || 0
        setSellAmount((q * p).toFixed(2))
      }
    }
  }

  // Compute net owned shares for current symbol from completed trades
  const ownedQtyForSymbol = useMemo(() => {
    return trades
      .filter(t => t.status === 'COMPLETE' && t.symbol === selSym)
      .reduce((acc, t) => acc + (t.side === 'BUY' ? (t.executedQuantity || t.quantity || 0) : -(t.executedQuantity || t.quantity || 0)), 0)
  }, [trades, selSym])

  const handlePlaceBuy = async () => {
    const p = orderTab === 'Market' ? (selQ?.price || parseFloat(buyPrice) || 0) : (parseFloat(buyPrice) || selQ?.price || 0)
    const q = parseInt(buyQty, 10) || (p > 0 && parseFloat(buyAmount) > 0 ? Math.floor(parseFloat(buyAmount) / p) : 0)
    if (p <= 0 || q <= 0) {
      toast.error('Enter a valid quantity and wait for live price')
      return
    }
    const totalAmt = p * q
    try {
      const placed = await place({
        symbol: selSym,
        exchange: exchangeName,
        segment: 'EQUITY',
        orderType: ORDER_TAB_TO_ENUM[orderTab] || 'MARKET',
        side: 'BUY',
        quantity: q,
        price: Number(p.toFixed(2)),
        awaitPayment: true,
      })
      toast.success(`BUY order #${placed.id} created — complete payment to execute`)
      navigate(
        `/dashboard/payment?tradeId=${placed.id}&name=${encodeURIComponent(SYMBOL_LABELS[selSym] || selSym)}&type=Stock&side=BUY&qty=${q}&price=${p.toFixed(2)}&amount=${totalAmt.toFixed(2)}&symbol=${selSym}&exchange=${exchangeName}`
      )
    } catch (_) {
      // Error toast shown by tradeSlice
    }
  }

  const handlePlaceSell = async () => {
    const p = orderTab === 'Market' ? (selQ?.price || parseFloat(sellPrice) || 0) : (parseFloat(sellPrice) || selQ?.price || 0)
    const q = parseInt(sellQty, 10) || (p > 0 && parseFloat(sellAmount) > 0 ? Math.floor(parseFloat(sellAmount) / p) : 0)
    if (p <= 0 || q <= 0) {
      toast.error('Enter a valid quantity and wait for live price')
      return
    }
    try {
      const placed = await place({
        symbol: selSym,
        exchange: exchangeName,
        segment: 'EQUITY',
        orderType: ORDER_TAB_TO_ENUM[orderTab] || 'MARKET',
        side: 'SELL',
        quantity: q,
        price: Number(p.toFixed(2)),
      })
      toast.success(`SELL order #${placed.id} (${placed.status}) placed for ${q} ${selSym}`)
      loadTrades()
    } catch (_) {
      // Error toast shown by tradeSlice
    }
  }

  const filteredSyms = useMemo(() => {
    const q = symSearch.toLowerCase()
    const syms = getTabSymbols(pairTab)
    if (!q) return syms
    return syms.filter(s => s.toLowerCase().includes(q) || (SYMBOL_LABELS[s] || '').toLowerCase().includes(q))
  }, [symSearch, pairTab])

  const symbolTrades = useMemo(
    () => trades.filter(t => t.symbol === selSym).slice(0, 10),
    [trades, selSym]
  )

  const openOrders   = useMemo(() => trades.filter(t => t.status === 'PENDING'), [trades])
  const closedOrders = useMemo(() => trades.filter(t => t.status === 'COMPLETE'), [trades])

  return (
    <div className={styles.page}>
      <div className={styles.exchangeGrid}>

        {/* ── Column 1: Pairs Sidebar ── */}
        <div className={styles.pairsSidebar}>
          <div className={styles.pairsSearch}>
            <Search size={13} className={styles.pairsSearchIcon} />
            <input
              value={symSearch}
              onChange={e => setSymSearch(e.target.value)}
              placeholder="Search symbols…"
              className={styles.pairsSearchInput}
            />
          </div>

          <div className={styles.pairTabs}>
            {PAIR_TABS.map(tab => (
              <button
                key={tab}
                className={pairTab === tab ? styles.pairTabActive : styles.pairTab}
                onClick={() => setPairTab(tab)}
              >
                {tab}
              </button>
            ))}
          </div>

          <div className={styles.pairsHeader}>
            <span className={styles.phPairs}>Symbol</span>
            <span className={styles.phPrice}>Live Price</span>
            <span className={styles.phChg}>Change</span>
          </div>

          <div className={styles.pairsList}>
            {filteredSyms.map(sym => (
              <PairRow
                key={sym}
                sym={sym}
                isSel={selSym === sym}
                quote={allQuotes[sym]}
                label={SYMBOL_LABELS[sym] || sym}
                onSelect={handlePairSelect}
              />
            ))}
          </div>
        </div>

        {/* ── Column 2: Real-Time Chart + Order Forms ── */}
        <div className={styles.centerColumn}>
          <div className={styles.chartHeader}>
            <div className={styles.chartTitle}>
              <CompanyLogo symbol={selSym} name={SYMBOL_LABELS[selSym] || selSym} size={36} borderRadius={8} style={{ marginRight: 10 }} />
              <div>
                <span className={styles.chartSym}>{SYMBOL_LABELS[selSym] || selSym}</span>
                <span className={styles.chartExchange}>· {exchangeName} · 1D Live</span>
              </div>
            </div>
            <div className={styles.chartMeta}>
              <span>O: ₹{selQ?.open ? fmt(selQ.open) : '—'}</span>
              <span style={{ color: 'var(--tp-green,#22c55e)' }}>H: ₹{selQ?.high ? fmt(selQ.high) : '—'}</span>
              <span style={{ color: 'var(--tp-red,#ef4444)' }}>L: ₹{selQ?.low ? fmt(selQ.low) : '—'}</span>
              <span>C: ₹{selQ?.price ? fmt(selQ.price) : '—'}</span>
              <span className={selUp ? styles.chartChgUp : styles.chartChgDn}>
                {selQ?.price ? `${selUp ? '+' : ''}${fmt(selQ.changePct ?? 0)}%` : '—'}
              </span>
              <button
                type="button"
                onClick={refresh}
                title="Refresh live quotes"
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--tp-muted,#8b949e)', display: 'inline-flex', alignItems: 'center' }}
              >
                <RefreshCw size={13} />
              </button>
            </div>
          </div>

          <div className={styles.chartArea}>
            <TradingViewChart
              data={candles}
              loading={candlesLoading}
              height={350}
              theme="light"
              showVolume={true}
              showSMA={true}
            />
          </div>

          <div className={styles.orderTypeTabs}>
            {ORDER_TABS.map(tab => (
              <button
                key={tab}
                className={orderTab === tab ? styles.orderTypeActive : styles.orderTypeTab}
                onClick={() => setOrderTab(tab)}
              >
                {tab}
              </button>
            ))}
          </div>

          <div className={styles.buySellGrid}>
            {/* BUY Form */}
            <div className={styles.orderFormCard}>
              <div className={styles.osHeader}>
                <span className={styles.osLabel}>Price</span>
                <input
                  type="number"
                  placeholder="0.00"
                  className={styles.osInput}
                  value={buyPrice}
                  onChange={e => handleBuyPriceChange(e.target.value)}
                  disabled={orderTab === 'Market'}
                />
                <span className={styles.osUnit}>INR</span>
              </div>
              <div className={styles.osHeader}>
                <span className={styles.osLabel}>Qty</span>
                <input
                  type="number"
                  placeholder="0"
                  min="1"
                  className={styles.osInput}
                  value={buyQty}
                  onChange={e => handleBuyQtyChange(e.target.value)}
                />
                <span className={styles.osUnit}>Qty</span>
              </div>
              <div className={styles.osHeader}>
                <span className={styles.osLabel}>Amount</span>
                <input
                  type="number"
                  placeholder="0"
                  className={styles.osInput}
                  value={buyAmount}
                  onChange={e => handleBuyAmountChange(e.target.value)}
                />
                <span className={styles.osUnit}>INR</span>
              </div>
              <div className={styles.percentBtns}>
                {['25%','50%','75%','100%'].map(p => (
                  <button key={p} type="button" className={styles.percentBtn} onClick={() => {
                    const pct = parseInt(p, 10) / 100
                    const price = resolveBuyPrice()
                    const qty = price > 0 ? Math.floor((perTradeLimit * pct) / price) : 0
                    if (qty <= 0) return
                    setBuyQty(String(qty))
                    setBuyAmount((qty * price).toFixed(2))
                    setBuyEdited('amount')
                  }}>{p}</button>
                ))}
              </div>
              <div className={styles.osMeta}>
                <div className={styles.osMetaRow}><span>Total:</span><span>₹{buyAmount ? Number(buyAmount).toLocaleString('en-IN') : '0'}</span></div>
                <div className={styles.osMetaRow}><span>Est. Charges:</span><span>₹{buyAmount ? (Math.min(20, Number(buyAmount) * 0.0003) + Number(buyAmount) * 0.001).toFixed(2) : '0.00'}</span></div>
              </div>
              <button className={styles.buyBtn} type="button" disabled={placing} onClick={handlePlaceBuy}>
                {placing ? 'Placing…' : `BUY ${selSym}`}
              </button>
            </div>

            {/* SELL Form */}
            <div className={styles.orderFormCard}>
              <div className={styles.osHeader}>
                <span className={styles.osLabel}>Price</span>
                <input
                  type="number"
                  placeholder="0.00"
                  className={styles.osInput}
                  value={sellPrice}
                  onChange={e => handleSellPriceChange(e.target.value)}
                  disabled={orderTab === 'Market'}
                />
                <span className={styles.osUnit}>INR</span>
              </div>
              <div className={styles.osHeader}>
                <span className={styles.osLabel}>Qty</span>
                <input
                  type="number"
                  placeholder="0"
                  min="1"
                  className={styles.osInput}
                  value={sellQty}
                  onChange={e => handleSellQtyChange(e.target.value)}
                />
                <span className={styles.osUnit}>Qty</span>
              </div>
              <div className={styles.osHeader}>
                <span className={styles.osLabel}>Amount</span>
                <input
                  type="number"
                  placeholder="0"
                  className={styles.osInput}
                  value={sellAmount}
                  onChange={e => handleSellAmountChange(e.target.value)}
                />
                <span className={styles.osUnit}>INR</span>
              </div>
              <div className={styles.percentBtns}>
                {['25%','50%','75%','100%'].map(p => (
                  <button key={p} type="button" className={styles.percentBtn} onClick={() => {
                    const pct = parseInt(p, 10) / 100
                    const price = resolveSellPrice()
                    const baseQty = ownedQtyForSymbol > 0 ? ownedQtyForSymbol : (price > 0 ? Math.floor(perTradeLimit / price) : 0)
                    const qty = Math.max(1, Math.floor(baseQty * pct))
                    if (price <= 0 || qty <= 0) return
                    setSellQty(String(qty))
                    setSellAmount((qty * price).toFixed(2))
                    setSellEdited('qty')
                  }}>{p}</button>
                ))}
              </div>
              <div className={styles.osMeta}>
                <div className={styles.osMetaRow}><span>Owned ({selSym}):</span><span>{Math.max(0, ownedQtyForSymbol)} shares</span></div>
                <div className={styles.osMetaRow}><span>Total:</span><span>₹{sellAmount ? Number(sellAmount).toLocaleString('en-IN') : '0'}</span></div>
              </div>
              <button className={styles.sellBtn} type="button" disabled={placing} onClick={handlePlaceSell}>
                {placing ? 'Placing…' : `SELL ${selSym}`}
              </button>
            </div>
          </div>
        </div>

        {/* ── Column 3: Live Quote Statistics & Symbol Orders (No Fake Order Book) ── */}
        <div className={styles.orderBookCol}>
          <div className={styles.obHeader}>
            <span className={styles.obTitle}>Live Market Stats</span>
          </div>

          <div className={styles.obSpread}>
            <div className={styles.obLastPrice}>
              <span className={styles.obLastVal}>₹{selQ?.price ? fmt(selQ.price) : '—'}</span>
              <span className={selUp ? styles.obLastUp : styles.obLastDn}>
                {selQ?.price ? `${selUp ? '▲' : '▼'} ${Math.abs(selQ.changePct ?? 0).toFixed(2)}%` : '—'}
              </span>
            </div>
            <div className={styles.obSpreadRow}>
              <span className={styles.obSpreadLabel}>Exchange</span>
              <span className={styles.obSpreadVal}>{exchangeName}</span>
            </div>
          </div>

          <div style={{ padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12 }}>
            {[
              ['Open', selQ?.open ? `₹${fmt(selQ.open)}` : '—'],
              ['Day High', selQ?.high ? `₹${fmt(selQ.high)}` : '—'],
              ['Day Low', selQ?.low ? `₹${fmt(selQ.low)}` : '—'],
              ['Prev Close', selQ?.prevClose ? `₹${fmt(selQ.prevClose)}` : '—'],
              ['52W High', selQ?.yearHigh ? `₹${fmt(selQ.yearHigh)}` : '—'],
              ['52W Low', selQ?.yearLow ? `₹${fmt(selQ.yearLow)}` : '—'],
              ['Volume', fVol(selQ?.volume)],
              ['Available Funds', `₹${Number(perTradeLimit).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`],
            ].map(([label, val]) => (
              <div key={label} style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid var(--tp-border, #e8eaed)', paddingBottom: 6 }}>
                <span style={{ color: 'var(--tp-muted, #8b949e)' }}>{label}</span>
                <span style={{ fontWeight: 600, fontFamily: 'monospace' }}>{val}</span>
              </div>
            ))}
          </div>

          <div className={styles.obRecentHeader}>
            <span className={styles.obRecentTab}>Your {selSym} Orders</span>
          </div>
          <div className={styles.obRecentHead}>
            <span>Side</span>
            <span>Price(INR)</span>
            <span>Qty</span>
          </div>
          <div className={styles.obRecentList}>
            {symbolTrades.length === 0 ? (
              <div style={{ padding: 16, textAlign: 'center', fontSize: 12, color: 'var(--tp-muted, #8b949e)' }}>
                No orders yet for {selSym}
              </div>
            ) : (
              symbolTrades.map((t) => (
                <div key={t.id} className={styles.obRecentRow}>
                  <span className={t.side === 'BUY' ? styles.obRecentPriceUp : styles.obRecentPriceDn}>{t.side}</span>
                  <span>₹{fmt(t.executedPrice || t.price)}</span>
                  <span className={styles.obRecentAmt}>{t.quantity}</span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* ═══ Bottom Tab Bar ═══ */}
      <div className={styles.bottomSection}>
        <div className={styles.bottomTabs}>
          {['Open Orders','Closed Orders','Order History','Balance'].map(tab => (
            <button
              key={tab}
              className={bottomTab === tab ? styles.bottomTabActive : styles.bottomTab}
              onClick={() => setBottomTab(tab)}
            >
              {tab}
              {tab === 'Open Orders' && openOrders.length > 0 ? ` (${openOrders.length})` : ''}
            </button>
          ))}
        </div>
        <div className={styles.bottomContent}>
          {bottomTab === 'Open Orders' ? (
            openOrders.length === 0 ? (
              <div className={styles.emptyState}>
                <Clock size={42} style={{ opacity: 0.15 }} />
                <span>No open orders</span>
              </div>
            ) : (
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                <thead>
                  <tr style={{ color: 'var(--tp-muted,#8b949e)', fontSize: 11 }}>
                    <th style={{ padding: '8px 12px', textAlign: 'left' }}>Symbol</th>
                    <th>Side</th><th>Type</th><th>Qty</th><th>Price</th><th>Status</th><th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {openOrders.map(t => (
                    <tr key={t.id} style={{ borderTop: '1px solid var(--tp-border, #e8eaed)' }}>
                      <td style={{ padding: '8px 12px', fontWeight: 700 }}>{t.symbol}</td>
                      <td style={{ textAlign: 'center' }}><StatusBadge status={t.side} /></td>
                      <td style={{ textAlign: 'center', color: 'var(--tp-muted,#8b949e)' }}>{t.orderType}</td>
                      <td style={{ textAlign: 'center' }}>{t.quantity}</td>
                      <td style={{ textAlign: 'center' }}>₹{fmt(t.price)}</td>
                      <td style={{ textAlign: 'center' }}><StatusBadge status={t.status} /></td>
                      <td style={{ textAlign: 'center', display: 'flex', gap: 6, justifyContent: 'center', padding: '6px 0' }}>
                        {t.side === 'BUY' && (
                          <button
                            type="button"
                            onClick={() => navigate(`/dashboard/payment?tradeId=${t.id}&name=${encodeURIComponent(SYMBOL_LABELS[t.symbol] || t.symbol)}&type=Stock&side=BUY&qty=${t.quantity}&price=${t.price}&amount=${(t.price * t.quantity).toFixed(2)}&symbol=${t.symbol}&exchange=${t.exchange || 'NSE'}`)}
                            style={{ padding: '4px 8px', borderRadius: 4, border: 'none', background: '#1a73e8', color: '#fff', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}
                          >
                            Pay Now
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => cancel(t.id)}
                          style={{ padding: '4px 8px', borderRadius: 4, border: '1px solid rgba(239,68,68,0.4)', background: 'transparent', color: '#ef4444', fontSize: 11, fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 3 }}
                        >
                          <XCircle size={12} /> Cancel
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          ) : bottomTab === 'Closed Orders' ? (
            closedOrders.length === 0 ? (
              <div className={styles.emptyState}>
                <CheckCircle2 size={42} style={{ opacity: 0.15 }} />
                <span>No completed orders</span>
              </div>
            ) : (
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                <thead>
                  <tr style={{ color: 'var(--tp-muted,#8b949e)', fontSize: 11 }}>
                    <th style={{ padding: '8px 12px', textAlign: 'left' }}>Symbol</th>
                    <th>Side</th><th>Type</th><th>Qty</th><th>Exec Price</th><th>Charges</th><th>Realized P&amp;L</th>
                  </tr>
                </thead>
                <tbody>
                  {closedOrders.map(t => (
                    <tr key={t.id} style={{ borderTop: '1px solid var(--tp-border, #e8eaed)' }}>
                      <td style={{ padding: '8px 12px', fontWeight: 700 }}>{t.symbol}</td>
                      <td style={{ textAlign: 'center' }}><StatusBadge status={t.side} /></td>
                      <td style={{ textAlign: 'center', color: 'var(--tp-muted,#8b949e)' }}>{t.orderType}</td>
                      <td style={{ textAlign: 'center' }}>{t.executedQuantity || t.quantity}</td>
                      <td style={{ textAlign: 'center' }}>₹{fmt(t.executedPrice || t.price)}</td>
                      <td style={{ textAlign: 'center' }}>₹{fmt(t.totalCharges)}</td>
                      <td style={{ textAlign: 'center', fontWeight: 700, color: (t.pnl || 0) >= 0 ? 'var(--tp-green,#22c55e)' : 'var(--tp-red,#ef4444)' }}>
                        {(t.pnl || 0) >= 0 ? '+' : ''}₹{fmt(t.pnl)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          ) : bottomTab === 'Order History' ? (
            trades.length === 0 ? (
              <div className={styles.emptyState}>
                <BarChart2 size={42} style={{ opacity: 0.15 }} />
                <span>No order history yet</span>
              </div>
            ) : (
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                <thead>
                  <tr style={{ color: 'var(--tp-muted,#8b949e)', fontSize: 11 }}>
                    <th style={{ padding: '8px 12px', textAlign: 'left' }}>Symbol</th>
                    <th>Side</th><th>Type</th><th>Qty</th><th>Price</th><th>Status</th><th>Time</th>
                  </tr>
                </thead>
                <tbody>
                  {trades.map(t => (
                    <tr key={t.id} style={{ borderTop: '1px solid var(--tp-border, #e8eaed)' }}>
                      <td style={{ padding: '8px 12px', fontWeight: 700 }}>{t.symbol}</td>
                      <td style={{ textAlign: 'center' }}><StatusBadge status={t.side} /></td>
                      <td style={{ textAlign: 'center', color: 'var(--tp-muted,#8b949e)' }}>{t.orderType}</td>
                      <td style={{ textAlign: 'center' }}>{t.quantity}</td>
                      <td style={{ textAlign: 'center' }}>₹{fmt(t.executedPrice || t.price)}</td>
                      <td style={{ textAlign: 'center' }}><StatusBadge status={t.status} /></td>
                      <td style={{ textAlign: 'center', color: 'var(--tp-muted,#8b949e)' }}>
                        {t.orderTime ? new Date(t.orderTime).toLocaleString('en-IN') : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          ) : (
            <div style={{ padding: 20, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, fontSize: 13 }}>
              <div style={{ padding: 14, borderRadius: 8, border: '1px solid var(--tp-border, #e8eaed)' }}>
                <div style={{ color: 'var(--tp-muted,#8b949e)', fontSize: 11 }}>Per-Trade Limit</div>
                <div style={{ fontSize: 18, fontWeight: 700, marginTop: 4 }}>₹{Number(perTradeLimit).toLocaleString('en-IN')}</div>
              </div>
              <div style={{ padding: 14, borderRadius: 8, border: '1px solid var(--tp-border, #e8eaed)' }}>
                <div style={{ color: 'var(--tp-muted,#8b949e)', fontSize: 11 }}>Completed Orders</div>
                <div style={{ fontSize: 18, fontWeight: 700, marginTop: 4 }}>{closedOrders.length}</div>
              </div>
              <div style={{ padding: 14, borderRadius: 8, border: '1px solid var(--tp-border, #e8eaed)' }}>
                <div style={{ color: 'var(--tp-muted,#8b949e)', fontSize: 11 }}>Pending Orders</div>
                <div style={{ fontSize: 18, fontWeight: 700, marginTop: 4 }}>{openOrders.length}</div>
              </div>
              <div style={{ padding: 14, borderRadius: 8, border: '1px solid var(--tp-border, #e8eaed)' }}>
                <div style={{ color: 'var(--tp-muted,#8b949e)', fontSize: 11 }}>Realized P&amp;L</div>
                <div style={{ fontSize: 18, fontWeight: 700, marginTop: 4 }}>
                  ₹{fmt(closedOrders.reduce((s, t) => s + (t.pnl || 0), 0))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
