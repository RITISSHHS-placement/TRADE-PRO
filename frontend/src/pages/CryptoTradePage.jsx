/* ═══════════════════════════════════════════════════════════
   CryptoTradePage — Full crypto exchange terminal
   Strictly real-time Binance REST + WebSocket feeds (zero simulated data)

   Layout: Left pairs | Center chart + forms | Right order book
═══════════════════════════════════════════════════════════ */
import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react'
import { useSelector } from 'react-redux'
import { useNavigate } from 'react-router-dom'
import {
  Search, Star, BarChart3, Layers, BellPlus,
} from 'lucide-react'
import TradingViewChart from '../components/TradingViewChart'
import { CRYPTO_PAIRS } from '../services/cryptoData'
import {
  createTradeStream, fetchKlines, fetchTicker, fetchDepth, fetchRecentTrades,
} from '../services/binanceWebSocket'
import { requestNotificationPermission } from '../services/priceAlerts'
import { useTrades } from '../hooks'
import useBinanceStream from '../hooks/useBinanceStream'
import CompanyLogo from '../components/CompanyLogo'
import styles from './CryptoTradePage.module.css'

const ORDER_TYPE_MAP = {
  Limit: 'LIMIT',
  Market: 'MARKET',
  'Stop Limit': 'SL',
  'Stop Market': 'SL_M',
}

export default function CryptoTradePage() {
  const navigate = useNavigate()
  const { user } = useSelector((s) => s.auth)
  const { trades, loadTrades, place, cancel } = useTrades()

  const [selectedPair, setSelectedPair] = useState(CRYPTO_PAIRS[0])
  const [favorites, setFavorites] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('tp_crypto_favs') || '["BTC","ETH","SOL"]')
    } catch {
      return ['BTC', 'ETH', 'SOL']
    }
  })

  // Use Binance stream for connection health + real-time prices
  const { health: streamHealth } = useBinanceStream(
    CRYPTO_PAIRS.slice(0, 5).map((p) => p.sym), true
  )

  const [orderType, setOrderType] = useState('Limit')
  const [pairTab, setPairTab] = useState('USDT')
  const [orderTab, setOrderTab] = useState('Open Orders')
  const [rightTab, setRightTab] = useState('Recent Trades')
  const [buyPrice, setBuyPrice] = useState('')
  const [buyAmount, setBuyAmount] = useState('1')
  const [sellPrice, setSellPrice] = useState('')
  const [sellAmount, setSellAmount] = useState('1')
  const [submitting, setSubmitting] = useState(null)
  const [search, setSearch] = useState('')

  const [livePrice, setLivePrice] = useState(null)
  const [liveTickers, setLiveTickers] = useState({})
  const [candleData, setCandleData] = useState([])
  const [orderBook, setOrderBook] = useState({ asks: [], bids: [] })
  const [recentTrades, setRecentTrades] = useState([])
  const [ticker24h, setTicker24h] = useState(null)
  const [feedLoading, setFeedLoading] = useState(true)
  const streamRef = useRef(null)

  useEffect(() => { loadTrades() }, [])

  const toggleFavorite = (sym, e) => {
    e?.stopPropagation()
    setFavorites((prev) => {
      const next = prev.includes(sym) ? prev.filter((s) => s !== sym) : [...prev, sym]
      localStorage.setItem('tp_crypto_favs', JSON.stringify(next))
      return next
    })
  }

  /* ── Price precision helper ── */
  const priceDecimals = useMemo(() => {
    const ref = livePrice ?? 1
    if (ref >= 1000) return 2
    if (ref >= 1) return 4
    if (ref >= 0.01) return 6
    return 8
  }, [livePrice])

  const fmt = useCallback((n, dec) => {
    if (n == null || !Number.isFinite(n)) return '—'
    const d = dec ?? priceDecimals
    return n.toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d })
  }, [priceDecimals])

  /* ── When pair changes: fetch all real data from Binance ── */
  useEffect(() => {
    let cancelled = false
    setFeedLoading(true)
    setCandleData([])
    setOrderBook({ asks: [], bids: [] })
    setRecentTrades([])
    setTicker24h(null)
    setLivePrice(liveTickers[selectedPair.sym]?.price ?? null)

    const load = async () => {
      const [klines, ticker, depth, recent] = await Promise.all([
        fetchKlines(selectedPair.sym),
        fetchTicker(selectedPair.sym),
        fetchDepth(selectedPair.sym),
        fetchRecentTrades(selectedPair.sym),
      ])

      if (cancelled) return
      setFeedLoading(false)

      setCandleData(Array.isArray(klines) ? klines : [])

      if (ticker && Number.isFinite(ticker.price)) {
        setTicker24h(ticker)
        setLivePrice(ticker.price)
        setLiveTickers((prev) => ({ ...prev, [selectedPair.sym]: ticker }))
        const dec = ticker.price >= 1000 ? 2 : ticker.price >= 1 ? 4 : 6
        setBuyPrice(ticker.price.toFixed(dec))
        setSellPrice(ticker.price.toFixed(dec))
      }

      if (depth && Array.isArray(depth.asks) && Array.isArray(depth.bids)) {
        setOrderBook(depth)
      }

      if (Array.isArray(recent)) {
        setRecentTrades(recent)
      }
    }

    load()

    // Connect trade stream for real-time price updates
    let lastUpdate = 0
    streamRef.current?.disconnect()
    streamRef.current = createTradeStream(selectedPair.sym, (trade) => {
      if (cancelled || !Number.isFinite(trade.price)) return
      const now = Date.now()
      if (now - lastUpdate < 250) return
      lastUpdate = now

      setLivePrice(trade.price)
      setLiveTickers((prev) => ({
        ...prev,
        [selectedPair.sym]: { ...(prev[selectedPair.sym] || {}), price: trade.price },
      }))
    })

    return () => {
      cancelled = true
      streamRef.current?.disconnect()
    }
  }, [selectedPair])

  /* ── Periodically refresh order book and recent trades (every 5s) ── */
  useEffect(() => {
    const interval = setInterval(async () => {
      const [depth, recent] = await Promise.all([
        fetchDepth(selectedPair.sym),
        fetchRecentTrades(selectedPair.sym),
      ])
      if (depth && Array.isArray(depth.asks) && Array.isArray(depth.bids)) setOrderBook(depth)
      if (Array.isArray(recent) && recent.length > 0) setRecentTrades(recent)
    }, 5000)
    return () => clearInterval(interval)
  }, [selectedPair])

  /* ── Fetch all pair 24h tickers on mount for sidebar ── */
  useEffect(() => {
    let cancelled = false
    const fetchAll = async () => {
      const results = await Promise.allSettled(
        CRYPTO_PAIRS.map((p) => fetchTicker(p.sym))
      )
      if (cancelled) return
      const next = {}
      results.forEach((r, i) => {
        if (r.status === 'fulfilled' && r.value && Number.isFinite(r.value.price)) {
          next[CRYPTO_PAIRS[i].sym] = r.value
        }
      })
      if (Object.keys(next).length > 0) {
        setLiveTickers((prev) => ({ ...prev, ...next }))
      }
    }
    fetchAll()
    const interval = setInterval(fetchAll, 30000)
    return () => { cancelled = true; clearInterval(interval) }
  }, [])

  /* ── Filtered pairs ── */
  const filteredPairs = useMemo(() => {
    let list = CRYPTO_PAIRS
    if (pairTab === 'FAV') {
      list = list.filter((p) => favorites.includes(p.sym))
    } else {
      list = list.filter((p) => p.pair.includes(pairTab))
    }
    if (!search.trim()) return list
    const q = search.toLowerCase()
    return list.filter((p) => p.name.toLowerCase().includes(q) || p.sym.toLowerCase().includes(q))
  }, [search, pairTab, favorites])

  /* ── User's real crypto orders & held balance ── */
  const cryptoTrades = useMemo(
    () => trades.filter((t) => t.exchange === 'BINANCE' || t.segment === 'CURRENCY'),
    [trades]
  )

  const heldBalances = useMemo(() => {
    const map = {}
    cryptoTrades
      .filter((t) => t.status === 'COMPLETE')
      .forEach((t) => {
        const qty = Number(t.executedQuantity || t.quantity || 0)
        map[t.symbol] = (map[t.symbol] || 0) + (t.side === 'BUY' ? qty : -qty)
      })
    return map
  }, [cryptoTrades])

  const selectedHeldQty = Math.max(0, heldBalances[selectedPair.sym] || 0)
  const chg24h = ticker24h?.change24h ?? liveTickers[selectedPair.sym]?.change24h ?? null

  const buyP = parseFloat(buyPrice) || livePrice || 0
  const buyQ = Math.max(0, parseInt(buyAmount, 10) || 0)
  const buyVol = buyP * buyQ
  const buyFee = buyVol * 0.001

  const sellP = parseFloat(sellPrice) || livePrice || 0
  const sellQ = Math.max(0, parseInt(sellAmount, 10) || 0)
  const sellVol = sellP * sellQ
  const sellFee = sellVol * 0.001

  const applyBuyPct = (pct) => {
    const px = parseFloat(buyPrice) || livePrice
    if (!px || px <= 0) return
    const budget = Number(user?.perTradeLimit ?? 100000) * (pct / 100)
    setBuyAmount(String(Math.max(1, Math.floor(budget / px))))
  }

  const applySellPct = (pct) => {
    if (selectedHeldQty <= 0) return
    setSellAmount(String(Math.max(1, Math.floor(selectedHeldQty * (pct / 100)))))
  }

  const handleOrder = async (side) => {
    const px = side === 'BUY' ? buyP : sellP
    const qty = side === 'BUY' ? buyQ : sellQ
    if (!px || px <= 0 || !qty || qty <= 0) return
    setSubmitting(side)
    try {
      const payload = {
        symbol: selectedPair.sym,
        exchange: 'BINANCE',
        segment: 'CURRENCY',
        side,
        orderType: ORDER_TYPE_MAP[orderType] || 'LIMIT',
        quantity: qty,
        price: px,
        awaitPayment: side === 'BUY',
      }
      const created = await place(payload)
      if (side === 'BUY' && created?.id) {
        navigate(`/dashboard/payment?tradeId=${created.id}&name=${encodeURIComponent(selectedPair.pair)}&type=Crypto&side=BUY&qty=${qty}&price=${px}&amount=${(px * qty).toFixed(2)}&symbol=${selectedPair.sym}`)
      }
    } catch {
      // Error toast is handled by tradeSlice
    } finally {
      setSubmitting(null)
    }
  }

  const displayedBottomTrades = useMemo(() => {
    if (orderTab === 'Open Orders') return cryptoTrades.filter((t) => t.status === 'PENDING')
    if (orderTab === 'Closed Orders') return cryptoTrades.filter((t) => t.status === 'COMPLETE')
    return cryptoTrades
  }, [cryptoTrades, orderTab])

  const balanceEntries = useMemo(
    () => Object.entries(heldBalances).filter(([, qty]) => qty > 0),
    [heldBalances]
  )

  return (
    <div className={styles.page}>

      {/* ══════ LEFT PANEL: Pairs ══════ */}
      <aside className={styles.leftPanel}>
        <div className={styles.searchBox}>
          <Search size={13} className={styles.searchIcon} />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search"
            className={styles.searchInput}
          />
        </div>

        {/* Connection health badge */}
        <div style={{ padding: '4px 10px', display: 'flex', alignItems: 'center', gap: 6, fontSize: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, color: streamHealth.status === 'connected' ? '#22c55e' : '#f59e0b', fontWeight: 700 }}>
            <span style={{ width: 6, height: 6, borderRadius: '50%', background: streamHealth.status === 'connected' ? '#22c55e' : '#f59e0b', display: 'inline-block' }} />
            {streamHealth.status === 'connected' ? 'Binance Live' : streamHealth.status === 'connecting' ? 'Connecting…' : 'Reconnecting…'}
          </div>
          {streamHealth.latency > 0 && streamHealth.latency < 999 && (
            <span style={{ fontFamily: "'JetBrains Mono',monospace", color: '#9aa0a6', fontSize: 9 }}>{streamHealth.latency}ms</span>
          )}
        </div>

        <div className={styles.pairTabs}>
          <button
            className={`${styles.starBtn} ${pairTab === 'FAV' ? styles.pairTabActive : ''}`}
            onClick={() => setPairTab(pairTab === 'FAV' ? 'USDT' : 'FAV')}
            title="Favorites"
          >
            <Star size={12} fill={pairTab === 'FAV' ? '#f59e0b' : 'none'} color={pairTab === 'FAV' ? '#f59e0b' : 'currentColor'} />
          </button>
          <button
            onClick={() => setPairTab('USDT')}
            className={`${styles.pairTab} ${pairTab === 'USDT' ? styles.pairTabActive : ''}`}
          >
            USDT
          </button>
        </div>

        <div className={styles.pairsHeader}>
          <span className={styles.pairsHCol}>Pairs</span>
          <span className={styles.pairsHCol}>Last Price</span>
          <span className={styles.pairsHCol}>24h Chg</span>
        </div>

        <div className={styles.pairsList}>
          {filteredPairs.map((p) => {
            const tk = liveTickers[p.sym]
            const price = tk?.price ?? null
            const chg = tk?.change24h ?? null
            const isUp = (chg ?? 0) >= 0
            const isFav = favorites.includes(p.sym)
            return (
              <button
                key={p.sym}
                onClick={() => setSelectedPair(p)}
                className={`${styles.pairRow} ${selectedPair.sym === p.sym ? styles.pairRowActive : ''}`}
              >
                <div className={styles.pairNameCell}>
                  <Star
                    size={11}
                    onClick={(e) => toggleFavorite(p.sym, e)}
                    fill={isFav ? '#f59e0b' : 'none'}
                    color={isFav ? '#f59e0b' : '#9aa0a6'}
                    style={{ flexShrink: 0, cursor: 'pointer' }}
                  />
                  <CompanyLogo symbol={p.sym} name={p.pair} size={22} borderRadius={6} style={{ flexShrink: 0 }} />
                  <span className={styles.pairLabel}>{p.pair}</span>
                </div>
                <span className={styles.pairPrice}>{price != null ? fmt(price, price >= 100 ? 2 : 4) : '—'}</span>
                <span className={chg == null ? styles.pairPrice : (isUp ? styles.pairChgUp : styles.pairChgDn)}>
                  {chg != null ? `${isUp ? '+' : ''}${chg.toFixed(2)}%` : '—'}
                </span>
              </button>
            )
          })}
        </div>

        {/* Live 24h Pair Summary (replaces static hardcoded news) */}
        <div className={styles.marketNews}>
          <div className={styles.mnTitle}>Live 24h Market Stats</div>
          <div className={styles.mnItem}>
            <div className={styles.mnItemTitle}>{selectedPair.pair} ({selectedPair.name})</div>
            <div className={styles.mnItemDesc}>
              High: {ticker24h?.high24h != null ? `$${fmt(ticker24h.high24h)}` : '—'} · Low: {ticker24h?.low24h != null ? `$${fmt(ticker24h.low24h)}` : '—'}
            </div>
            <div className={styles.mnItemTime}>
              24h Vol: {ticker24h?.volume24h != null ? `${(ticker24h.volume24h / 1e6).toFixed(2)}M USDT` : 'Waiting for Binance feed…'}
            </div>
          </div>
        </div>
      </aside>

      {/* ══════ CENTER PANEL ══════ */}
      <main className={styles.centerPanel}>
        {/* Chart header with real 24h data */}
        <div className={styles.chartHeader}>
          <div className={styles.chartPairInfo}>
            <span className={styles.chartPairIcon} style={{ background: selectedPair.color }}>{selectedPair.icon}</span>
            <span className={styles.chartPairName}>{selectedPair.pair}</span>
            <span className={styles.chartPairFullName}>{selectedPair.name} / Tether</span>
            <button
              onClick={() => {
                requestNotificationPermission()
                navigate(`/dashboard/price-alerts?symbol=${selectedPair.sym}&price=${(livePrice || 0).toFixed(2)}`)
              }}
              style={{
                display: 'flex', alignItems: 'center', gap: 4,
                padding: '4px 10px', borderRadius: 6,
                background: 'rgba(26,115,232,0.08)', color: '#1a73e8',
                border: '1px solid rgba(26,115,232,0.2)',
                fontSize: 11, fontWeight: 700, cursor: 'pointer',
                marginLeft: 8,
              }}
              title={`Set price alert for ${selectedPair.sym}`}
            >
              <BellPlus size={12} /> Alert
            </button>
          </div>
          <div className={styles.chartStats}>
            <div className={styles.chartStat}>
              <span className={styles.chartStatLabel}>24h High</span>
              <span className={styles.chartStatVal}>
                {ticker24h?.high24h != null ? fmt(ticker24h.high24h) : '—'}
              </span>
            </div>
            <div className={styles.chartStat}>
              <span className={styles.chartStatLabel}>24h Low</span>
              <span className={styles.chartStatVal}>
                {ticker24h?.low24h != null ? fmt(ticker24h.low24h) : '—'}
              </span>
            </div>
            <div className={styles.chartStat}>
              <span className={styles.chartStatLabel}>24h Volume</span>
              <span className={styles.chartStatVal}>
                {ticker24h?.volume24h != null ? `${(ticker24h.volume24h / 1e6).toFixed(1)}M USDT` : '—'}
              </span>
            </div>
          </div>
        </div>

        {/* TradingView Chart (real Binance klines only) */}
        <div className={styles.chartContainer}>
          <TradingViewChart data={candleData} height={400} loading={feedLoading} />
        </div>

        {/* Buy/Sell forms */}
        <div className={styles.tradeFormSection}>
          <div className={styles.orderTypeTabs}>
            {['Limit', 'Market', 'Stop Limit', 'Stop Market'].map((t) => (
              <button
                key={t}
                onClick={() => setOrderType(t)}
                className={`${styles.orderTypeTab} ${orderType === t ? styles.orderTypeTabActive : ''}`}
              >
                {t}
              </button>
            ))}
          </div>

          <div className={styles.tradeFormsGrid}>
            {/* Buy Form */}
            <div className={styles.tradeForm}>
              <div className={styles.tfField}>
                <span className={styles.tfLabel}>Price</span>
                <div className={styles.tfInputWrap}>
                  <input
                    type="number"
                    step="any"
                    value={orderType === 'Market' ? (livePrice ?? '') : buyPrice}
                    onChange={(e) => setBuyPrice(e.target.value)}
                    disabled={orderType === 'Market'}
                    placeholder={livePrice ? String(livePrice) : 'Loading…'}
                    className={styles.tfInput}
                  />
                  <span className={styles.tfUnit}>USDT</span>
                </div>
              </div>
              <div className={styles.tfField}>
                <span className={styles.tfLabel}>Quantity</span>
                <div className={styles.tfInputWrap}>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={buyAmount}
                    onChange={(e) => setBuyAmount(e.target.value)}
                    className={styles.tfInput}
                  />
                  <span className={styles.tfUnit}>{selectedPair.sym}</span>
                </div>
              </div>
              <div className={styles.pctBtns}>
                {[25, 50, 75, 100].map((p) => (
                  <button key={p} type="button" onClick={() => applyBuyPct(p)} className={styles.pctBtn}>{p}%</button>
                ))}
              </div>
              <div className={styles.tfMeta}>
                <span>Per-Trade Limit:</span>
                <span>₹{Number(user?.perTradeLimit ?? 100000).toLocaleString('en-IN')}</span>
              </div>
              <div className={styles.tfMeta}>
                <span>Order Value:</span>
                <span>{fmt(buyVol, 2)} USDT</span>
              </div>
              <div className={styles.tfMeta}>
                <span>Est. Fee (0.1%):</span>
                <span>{fmt(buyFee, 4)} USDT</span>
              </div>
              <button
                className={styles.buyBtn}
                disabled={submitting === 'BUY' || !buyP || buyQ <= 0}
                onClick={() => handleOrder('BUY')}
              >
                {submitting === 'BUY' ? 'PLACING…' : `BUY ${selectedPair.sym}`}
              </button>
            </div>

            {/* Sell Form */}
            <div className={styles.tradeForm}>
              <div className={styles.tfField}>
                <span className={styles.tfLabel}>Price</span>
                <div className={styles.tfInputWrap}>
                  <input
                    type="number"
                    step="any"
                    value={orderType === 'Market' ? (livePrice ?? '') : sellPrice}
                    onChange={(e) => setSellPrice(e.target.value)}
                    disabled={orderType === 'Market'}
                    placeholder={livePrice ? String(livePrice) : 'Loading…'}
                    className={styles.tfInput}
                  />
                  <span className={styles.tfUnit}>USDT</span>
                </div>
              </div>
              <div className={styles.tfField}>
                <span className={styles.tfLabel}>Quantity</span>
                <div className={styles.tfInputWrap}>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={sellAmount}
                    onChange={(e) => setSellAmount(e.target.value)}
                    className={styles.tfInput}
                  />
                  <span className={styles.tfUnit}>{selectedPair.sym}</span>
                </div>
              </div>
              <div className={styles.pctBtns}>
                {[25, 50, 75, 100].map((p) => (
                  <button key={p} type="button" onClick={() => applySellPct(p)} className={styles.pctBtn}>{p}%</button>
                ))}
              </div>
              <div className={styles.tfMeta}>
                <span>Available Held:</span>
                <span>{selectedHeldQty} {selectedPair.sym}</span>
              </div>
              <div className={styles.tfMeta}>
                <span>Order Value:</span>
                <span>{fmt(sellVol, 2)} USDT</span>
              </div>
              <div className={styles.tfMeta}>
                <span>Est. Fee (0.1%):</span>
                <span>{fmt(sellFee, 4)} USDT</span>
              </div>
              <button
                className={styles.sellBtn}
                disabled={submitting === 'SELL' || !sellP || sellQ <= 0}
                onClick={() => handleOrder('SELL')}
              >
                {submitting === 'SELL' ? 'PLACING…' : `SELL ${selectedPair.sym}`}
              </button>
            </div>
          </div>
        </div>

        {/* Bottom tabs: Real Crypto Orders & Balances */}
        <div className={styles.bottomSection}>
          <div className={styles.bottomTabs}>
            {['Open Orders', 'Closed Orders', 'Order History', 'Balance'].map((t) => (
              <button
                key={t}
                onClick={() => setOrderTab(t)}
                className={`${styles.bottomTab} ${orderTab === t ? styles.bottomTabActive : ''}`}
              >
                {t}
              </button>
            ))}
          </div>

          {orderTab === 'Balance' ? (
            balanceEntries.length === 0 ? (
              <div className={styles.bottomEmpty}>
                <BarChart3 size={36} color="#d1d5db" />
                <span>No crypto balances held yet</span>
              </div>
            ) : (
              <div>
                <div className={styles.bottomTableHead}>
                  <span>Asset</span>
                  <span>Net Qty</span>
                  <span>Live Price</span>
                  <span>Est. Value (USDT)</span>
                </div>
                {balanceEntries.map(([sym, qty]) => {
                  const px = liveTickers[sym]?.price ?? 0
                  return (
                    <div key={sym} className={styles.bottomTableHead} style={{ fontWeight: 500, color: '#1a1a2e' }}>
                      <span>{sym}</span>
                      <span>{qty}</span>
                      <span>{px ? `$${fmt(px, 2)}` : '—'}</span>
                      <span>{px ? `$${fmt(px * qty, 2)}` : '—'}</span>
                    </div>
                  )
                })}
              </div>
            )
          ) : (
            <>
              <div className={styles.bottomTableHead}>
                <span>Time</span>
                <span>Pair</span>
                <span>Type</span>
                <span>Buy/Sell</span>
                <span>Price</span>
                <span>Qty</span>
                <span>Status</span>
                <span>Action</span>
              </div>
              {displayedBottomTrades.length === 0 ? (
                <div className={styles.bottomEmpty}>
                  <BarChart3 size={36} color="#d1d5db" />
                  <span>No {orderTab.toLowerCase()}</span>
                </div>
              ) : (
                displayedBottomTrades.map((t) => (
                  <div key={t.id} className={styles.bottomTableHead} style={{ fontWeight: 500, color: '#1a1a2e' }}>
                    <span>{t.createdAt ? new Date(t.createdAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '—'}</span>
                    <span>{t.symbol}/USDT</span>
                    <span>{t.orderType}</span>
                    <span style={{ color: t.side === 'BUY' ? '#22c55e' : '#ef4444', fontWeight: 700 }}>{t.side}</span>
                    <span>{fmt(t.executedPrice || t.price, 2)}</span>
                    <span>{t.quantity}</span>
                    <span>{t.status}</span>
                    <span>
                      {t.status === 'PENDING' ? (
                        <button
                          onClick={() => cancel(t.id)}
                          style={{ padding: '2px 8px', borderRadius: 4, border: '1px solid #ef4444', background: 'transparent', color: '#ef4444', fontSize: 11, cursor: 'pointer' }}
                        >
                          Cancel
                        </button>
                      ) : '—'}
                    </span>
                  </div>
                ))
              )}
            </>
          )}
        </div>
      </main>

      {/* ══════ RIGHT PANEL: Real Order Book + Recent Trades ══════ */}
      <aside className={styles.rightPanel}>
        <div className={styles.obHeader}>
          <span className={styles.obTitle}>Order Book</span>
        </div>

        <div className={styles.obColHead}>
          <span>Price (USDT)</span>
          <span>Amount</span>
          <span>Total</span>
        </div>

        {/* Asks */}
        <div className={styles.obAsks}>
          {orderBook.asks.length === 0 ? (
            <div style={{ padding: 16, textAlign: 'center', fontSize: 11, color: '#9aa0a6' }}>
              {feedLoading ? 'Loading live asks…' : 'Live order book unavailable'}
            </div>
          ) : (
            orderBook.asks.slice(0, 12).map((a, i) => {
              const maxTotal = Math.max(...orderBook.asks.map((x) => x.total), 1)
              const pct = (a.total / maxTotal) * 100
              return (
                <div key={i} className={styles.obRow} onClick={() => setBuyPrice(String(a.price))} style={{ cursor: 'pointer' }}>
                  <div className={styles.obRowBg} style={{ width: `${pct}%`, background: 'rgba(234,67,53,0.08)' }} />
                  <span className={styles.obAskPrice}>{fmt(a.price)}</span>
                  <span className={styles.obAmt}>{fmt(a.amount, 4)}</span>
                  <span className={styles.obTotal}>{fmt(a.total, 2)}</span>
                </div>
              )
            })
          )}
        </div>

        {/* Last price */}
        <div className={styles.obLastPrice}>
          <span className={styles.obLastVal}>{fmt(livePrice)}</span>
          <span className={styles.obLastUsd}>{livePrice != null ? `$${fmt(livePrice, 2)}` : '—'}</span>
          <span className={(chg24h ?? 0) >= 0 ? styles.obLastChgUp : styles.obLastChgDn}>
            {chg24h != null ? `${chg24h >= 0 ? '+' : ''}${chg24h.toFixed(2)}%` : '—'}
          </span>
        </div>

        {/* Bids */}
        <div className={styles.obBids}>
          {orderBook.bids.length === 0 ? (
            <div style={{ padding: 16, textAlign: 'center', fontSize: 11, color: '#9aa0a6' }}>
              {feedLoading ? 'Loading live bids…' : 'Live order book unavailable'}
            </div>
          ) : (
            orderBook.bids.slice(0, 12).map((b, i) => {
              const maxTotal = Math.max(...orderBook.bids.map((x) => x.total), 1)
              const pct = (b.total / maxTotal) * 100
              return (
                <div key={i} className={styles.obRow} onClick={() => setSellPrice(String(b.price))} style={{ cursor: 'pointer' }}>
                  <div className={styles.obRowBg} style={{ width: `${pct}%`, background: 'rgba(34,197,94,0.08)' }} />
                  <span className={styles.obBidPrice}>{fmt(b.price)}</span>
                  <span className={styles.obAmt}>{fmt(b.amount, 4)}</span>
                  <span className={styles.obTotal}>{fmt(b.total, 2)}</span>
                </div>
              )
            })
          )}
        </div>

        {/* Tabs */}
        <div className={styles.rtTabs}>
          <button
            onClick={() => setRightTab('Recent Trades')}
            className={`${styles.rtTab} ${rightTab === 'Recent Trades' ? styles.rtTabActive : ''}`}
          >
            Recent Trades
          </button>
          <button
            onClick={() => setRightTab('Market Depth')}
            className={`${styles.rtTab} ${rightTab === 'Market Depth' ? styles.rtTabActive : ''}`}
          >
            Market Depth
          </button>
        </div>

        {rightTab === 'Recent Trades' && (
          <>
            <div className={styles.rtColHead}>
              <span>Time</span>
              <span>Price</span>
              <span>Amount</span>
            </div>
            <div className={styles.rtList}>
              {recentTrades.length === 0 ? (
                <div style={{ padding: 16, textAlign: 'center', fontSize: 11, color: '#9aa0a6' }}>
                  {feedLoading ? 'Loading live trades…' : 'No recent trades'}
                </div>
              ) : (
                recentTrades.map((t, i) => (
                  <div key={i} className={styles.rtRow}>
                    <span className={styles.rtTime}>{t.time}</span>
                    <span className={t.side === 'buy' ? styles.rtPriceUp : styles.rtPriceDn}>
                      {fmt(t.price)}
                    </span>
                    <span className={styles.rtAmt}>{fmt(t.amount, 4)}</span>
                  </div>
                ))
              )}
            </div>
          </>
        )}

        {rightTab === 'Market Depth' && (
          <div className={styles.mdEmpty}>
            <Layers size={28} color="#d1d5db" />
            <span>
              Bid Depth: {orderBook.bids.reduce((s, b) => s + b.amount, 0).toFixed(3)} {selectedPair.sym} · Ask Depth: {orderBook.asks.reduce((s, a) => s + a.amount, 0).toFixed(3)} {selectedPair.sym}
            </span>
          </div>
        )}
      </aside>
    </div>
  )
}
