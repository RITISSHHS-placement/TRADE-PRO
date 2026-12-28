import React, { useEffect, useState } from 'react'
import { Search, TrendingUp, TrendingDown, Globe, Landmark, BarChart2, Loader2, CreditCard } from 'lucide-react'
import api from '../services/api'
import QuickInvestModal from './QuickInvestModal'

const fmt2 = (n) => (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

const TOP_INDIAN_MFS = [
  { schemeCode: '122639', name: 'Parag Parikh Flexi Cap Fund - Direct Plan - Growth', category: 'Flexi Cap', amc: 'PPFAS' },
  { schemeCode: '125497', name: 'SBI Small Cap Fund - Direct Plan - Growth', category: 'Small Cap', amc: 'SBI' },
  { schemeCode: '118989', name: 'HDFC Mid-Cap Opportunities Fund - Direct Plan - Growth', category: 'Mid Cap', amc: 'HDFC' },
  { schemeCode: '120503', name: 'Axis ELSS Tax Saver Fund - Direct Plan - Growth', category: 'ELSS', amc: 'Axis' },
  { schemeCode: '120716', name: 'UTI Nifty 50 Index Fund - Direct Plan - Growth', category: 'Index', amc: 'UTI' },
  { schemeCode: '120586', name: 'ICICI Prudential Bluechip Fund - Direct Plan - Growth', category: 'Large Cap', amc: 'ICICI Pru' },
  { schemeCode: '118825', name: 'Mirae Asset Large Cap Fund - Direct Plan - Growth', category: 'Large Cap', amc: 'Mirae Asset' },
  { schemeCode: '118632', name: 'Nippon India Small Cap Fund - Direct Plan - Growth', category: 'Small Cap', amc: 'Nippon' },
  { schemeCode: '120847', name: 'Quant Small Cap Fund - Direct Plan - Growth', category: 'Small Cap', amc: 'Quant' },
  { schemeCode: '145552', name: 'Motilal Oswal Nasdaq 100 FOF - Direct Plan - Growth', category: 'International / US', amc: 'Motilal Oswal' },
]

export default function UniversalMarketScreenerBar({ activeTab, setActiveTab }) {
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [searchResults, setSearchResults] = useState([])
  const [usStocks, setUsStocks] = useState([])
  const [loadingUs, setLoadingUs] = useState(false)
  const [nseList, setNseList] = useState([])
  const [loadingNse, setLoadingNse] = useState(false)
  const [selectedAsset, setSelectedAsset] = useState(null)

  // Load live NSE Nifty50 quotes when INDIA tab is active
  useEffect(() => {
    if (activeTab !== 'INDIA' || nseList.length > 0) return
    let cancelled = false
    setLoadingNse(true)
    api.get('/market/nifty50')
      .then((res) => {
        if (!cancelled) setNseList(Array.isArray(res.data?.data) ? res.data.data : [])
      })
      .catch(() => {})
      .finally(() => { if (!cancelled) setLoadingNse(false) })
    return () => { cancelled = true }
  }, [activeTab])

  // Load live US Stocks & ETFs when US tab is active
  useEffect(() => {
    if (activeTab !== 'US' || usStocks.length > 0) return
    let cancelled = false
    setLoadingUs(true)
    api.get('/market/us-stocks')
      .then((res) => {
        if (!cancelled) setUsStocks(Array.isArray(res.data?.data) ? res.data.data : [])
      })
      .catch(() => {})
      .finally(() => { if (!cancelled) setLoadingUs(false) })
    return () => { cancelled = true }
  }, [activeTab])

  // Debounced live search across ALL NSE, BSE, AMFI Mutual Funds, or US Stocks/Funds
  useEffect(() => {
    if (activeTab === 'FILTERS') return
    const q = query.trim()
    if (q.length < 2) {
      setSearchResults([])
      return
    }
    const timer = setTimeout(async () => {
      setSearching(true)
      try {
        const marketParam = activeTab === 'MF' ? 'MF' : activeTab === 'US' ? 'US' : 'INDIA'
        const res = await api.get(`/market/search?q=${encodeURIComponent(q)}&market=${marketParam}`)
        setSearchResults(Array.isArray(res.data?.data) ? res.data.data : [])
      } catch (_) {
        setSearchResults([])
      } finally {
        setSearching(false)
      }
    }, 320)
    return () => clearTimeout(timer)
  }, [query, activeTab])

  const tabs = [
    { id: 'FILTERS', label: 'Stock Screener (Filters)', icon: BarChart2 },
    { id: 'INDIA', label: 'All NSE & BSE Stocks', icon: TrendingUp },
    { id: 'MF', label: 'Indian Mutual Funds (AMFI)', icon: Landmark },
    { id: 'US', label: 'US Stocks & ETFs', icon: Globe },
  ]

  const openOrder = (asset, defaultSide = 'BUY') => {
    setSelectedAsset({ ...asset, defaultSide })
  }

  return (
    <div style={{
      background: 'var(--card, #ffffff)',
      border: '1px solid var(--border, #e5e7eb)',
      borderRadius: 14,
      padding: '16px 20px',
      marginBottom: 18,
    }}>
      {/* Tickertape-style Multi-Asset Tab Strip */}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {tabs.map((t) => {
            const Icon = t.icon
            const isActive = activeTab === t.id
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => { setActiveTab(t.id); setQuery(''); setSearchResults([]) }}
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 7,
                  padding: '8px 14px', borderRadius: 999,
                  border: `1px solid ${isActive ? '#2563eb' : 'var(--border, #e2e8f0)'}`,
                  background: isActive ? '#2563eb' : 'var(--surface-page, #f8fafc)',
                  color: isActive ? '#ffffff' : 'var(--text, #0f172a)',
                  fontSize: 12.5, fontWeight: 700, cursor: 'pointer',
                  transition: 'all 0.15s',
                }}
              >
                <Icon size={14} /> {t.label}
              </button>
            )
          })}
        </div>

        {activeTab !== 'FILTERS' && (
          <div style={{ position: 'relative', flex: '1 1 260px', maxWidth: 420 }}>
            <Search size={14} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-sub, #64748b)' }} />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                activeTab === 'INDIA' ? 'Search ANY NSE or BSE stock (e.g. ZOMATO, MRF, HAL, TATA)…'
                : activeTab === 'MF' ? 'Search ALL 14,000+ Indian Mutual Funds (e.g. Parag Parikh, Quant, SBI)…'
                : 'Search ANY US Stock or ETF (e.g. AAPL, NVDA, VOO, QQQ, TSLA)…'
              }
              style={{
                width: '100%', padding: '9px 12px 9px 34px', borderRadius: 999,
                border: '1px solid var(--border, #cbd5e1)',
                background: 'var(--surface-page, #f8fafc)', color: 'var(--text, #0f172a)',
                fontSize: 13, outline: 'none',
              }}
            />
          </div>
        )}
      </div>

      {/* Live Multi-Asset Results View */}
      {activeTab !== 'FILTERS' && (
        <div style={{ marginTop: 16 }}>
          {searching && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '14px 0', fontSize: 13, color: 'var(--text-sub, #64748b)' }}>
              <Loader2 size={15} className="animate-spin" /> Searching live exchange listings…
            </div>
          )}

          {/* Live Search Results Table */}
          {!searching && query.trim().length >= 2 && (
            searchResults.length === 0 ? (
              <div style={{ padding: '18px 0', fontSize: 13, color: 'var(--text-sub, #64748b)' }}>
                No matching listings found for "{query}". Try another company name or ticker symbol.
              </div>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--border, #e5e7eb)', textAlign: 'left', color: 'var(--text-sub, #64748b)', fontSize: 11.5 }}>
                      <th style={{ padding: '10px 8px' }}>Symbol / Code</th>
                      <th style={{ padding: '10px 8px' }}>Name</th>
                      <th style={{ padding: '10px 8px' }}>Exchange</th>
                      <th style={{ padding: '10px 8px', textAlign: 'right' }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {searchResults.map((item, idx) => (
                      <tr key={`${item.symbol}-${idx}`} style={{ borderBottom: '1px solid var(--border, #f1f5f9)' }}>
                        <td style={{ padding: '10px 8px', fontWeight: 700 }}>{item.shortSymbol || item.schemeCode || item.symbol}</td>
                        <td style={{ padding: '10px 8px' }}>{item.name}</td>
                        <td style={{ padding: '10px 8px' }}>
                          <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 999, background: 'rgba(37,99,235,0.1)', color: '#2563eb' }}>
                            {item.exchange}
                          </span>
                        </td>
                        <td style={{ padding: '10px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                          <button
                            type="button"
                            onClick={() => openOrder({
                              symbol: item.shortSymbol || item.symbol,
                              yahooSymbol: item.symbol,
                              schemeCode: item.schemeCode,
                              name: item.name,
                              exchange: item.exchange,
                              assetType: activeTab === 'MF' ? 'MF' : activeTab === 'US' ? 'US' : 'INDIA',
                            }, 'BUY')}
                            style={{ padding: '5px 11px', borderRadius: 6, border: 'none', background: '#16a34a', color: '#fff', fontSize: 12, fontWeight: 700, cursor: 'pointer', marginRight: 6 }}
                          >
                            {activeTab === 'MF' ? 'Invest' : 'Buy'}
                          </button>
                          <button
                            type="button"
                            onClick={() => openOrder({
                              symbol: item.shortSymbol || item.symbol,
                              yahooSymbol: item.symbol,
                              schemeCode: item.schemeCode,
                              name: item.name,
                              exchange: item.exchange,
                              assetType: activeTab === 'MF' ? 'MF' : activeTab === 'US' ? 'US' : 'INDIA',
                            }, 'SELL')}
                            style={{ padding: '5px 11px', borderRadius: 6, border: 'none', background: '#dc2626', color: '#fff', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}
                          >
                            {activeTab === 'MF' ? 'Redeem' : 'Sell'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          )}

          {/* Default Live Feed when search box is empty */}
          {query.trim().length < 2 && activeTab === 'INDIA' && (
            <div style={{ overflowX: 'auto' }}>
              <div style={{ fontSize: 12, color: 'var(--text-sub, #64748b)', marginBottom: 8 }}>
                Live NSE NIFTY 50 stocks below — use the search box above to find <b>any</b> of the 5,000+ NSE &amp; BSE listed companies live.
              </div>
              {loadingNse ? (
                <div style={{ padding: 16, fontSize: 13, color: 'var(--text-sub)' }}>Loading live NSE prices…</div>
              ) : (
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--border, #e5e7eb)', textAlign: 'left', color: 'var(--text-sub, #64748b)', fontSize: 11.5 }}>
                      <th style={{ padding: '9px 8px' }}>Symbol</th>
                      <th style={{ padding: '9px 8px' }}>Live LTP</th>
                      <th style={{ padding: '9px 8px' }}>Change %</th>
                      <th style={{ padding: '9px 8px', textAlign: 'right' }}>Trade / Pay</th>
                    </tr>
                  </thead>
                  <tbody>
                    {nseList.map((s) => {
                      const up = (s.changePct ?? 0) >= 0
                      return (
                        <tr key={s.symbol} style={{ borderBottom: '1px solid var(--border, #f1f5f9)' }}>
                          <td style={{ padding: '9px 8px', fontWeight: 700 }}>{s.symbol} <span style={{ fontSize: 10.5, color: '#2563eb', marginLeft: 4 }}>NSE</span></td>
                          <td style={{ padding: '9px 8px', fontWeight: 700 }}>₹{fmt2(s.price)}</td>
                          <td style={{ padding: '9px 8px', fontWeight: 700, color: up ? '#16a34a' : '#dc2626' }}>
                            {up ? '+' : ''}{(s.changePct ?? 0).toFixed(2)}%
                          </td>
                          <td style={{ padding: '9px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                            <button type="button" onClick={() => openOrder({ symbol: s.symbol, yahooSymbol: `${s.symbol}.NS`, name: s.symbol, exchange: 'NSE', price: s.price, assetType: 'INDIA' }, 'BUY')}
                              style={{ padding: '5px 11px', borderRadius: 6, border: 'none', background: '#16a34a', color: '#fff', fontSize: 12, fontWeight: 700, cursor: 'pointer', marginRight: 6 }}>
                              Buy
                            </button>
                            <button type="button" onClick={() => openOrder({ symbol: s.symbol, yahooSymbol: `${s.symbol}.NS`, name: s.symbol, exchange: 'NSE', price: s.price, assetType: 'INDIA' }, 'SELL')}
                              style={{ padding: '5px 11px', borderRadius: 6, border: 'none', background: '#dc2626', color: '#fff', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
                              Sell
                            </button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {query.trim().length < 2 && activeTab === 'MF' && (
            <div style={{ overflowX: 'auto' }}>
              <div style={{ fontSize: 12, color: 'var(--text-sub, #64748b)', marginBottom: 8 }}>
                Popular Indian Direct Mutual Funds (live AMFI NAV fetched on click) — search above for <b>any</b> of 14,000+ AMFI schemes.
              </div>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border, #e5e7eb)', textAlign: 'left', color: 'var(--text-sub, #64748b)', fontSize: 11.5 }}>
                    <th style={{ padding: '9px 8px' }}>Fund Name</th>
                    <th style={{ padding: '9px 8px' }}>Category</th>
                    <th style={{ padding: '9px 8px' }}>AMC</th>
                    <th style={{ padding: '9px 8px', textAlign: 'right' }}>Invest / Pay</th>
                  </tr>
                </thead>
                <tbody>
                  {TOP_INDIAN_MFS.map((mf) => (
                    <tr key={mf.schemeCode} style={{ borderBottom: '1px solid var(--border, #f1f5f9)' }}>
                      <td style={{ padding: '9px 8px', fontWeight: 700 }}>{mf.name}</td>
                      <td style={{ padding: '9px 8px' }}>{mf.category}</td>
                      <td style={{ padding: '9px 8px', color: 'var(--text-sub)' }}>{mf.amc}</td>
                      <td style={{ padding: '9px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <button
                          type="button"
                          onClick={() => openOrder({ symbol: `MF-${mf.schemeCode}`, schemeCode: mf.schemeCode, name: mf.name, exchange: 'AMFI MF', assetType: 'MF' }, 'BUY')}
                          style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '6px 12px', borderRadius: 6, border: 'none', background: '#2563eb', color: '#fff', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}
                        >
                          <CreditCard size={12} /> Invest Now
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {query.trim().length < 2 && activeTab === 'US' && (
            <div style={{ overflowX: 'auto' }}>
              <div style={{ fontSize: 12, color: 'var(--text-sub, #64748b)', marginBottom: 8 }}>
                Live US Stocks &amp; US Index Funds / ETFs (NASDAQ &amp; NYSE) — search above for <b>any</b> US ticker.
              </div>
              {loadingUs ? (
                <div style={{ padding: 16, fontSize: 13, color: 'var(--text-sub)' }}>Loading live US market quotes…</div>
              ) : (
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--border, #e5e7eb)', textAlign: 'left', color: 'var(--text-sub, #64748b)', fontSize: 11.5 }}>
                      <th style={{ padding: '9px 8px' }}>Ticker</th>
                      <th style={{ padding: '9px 8px' }}>Live Price (USD)</th>
                      <th style={{ padding: '9px 8px' }}>Change %</th>
                      <th style={{ padding: '9px 8px', textAlign: 'right' }}>Trade / Pay</th>
                    </tr>
                  </thead>
                  <tbody>
                    {usStocks.map((u) => {
                      const up = (u.changePct ?? 0) >= 0
                      return (
                        <tr key={u.symbol} style={{ borderBottom: '1px solid var(--border, #f1f5f9)' }}>
                          <td style={{ padding: '9px 8px', fontWeight: 700 }}>{u.symbol} <span style={{ fontSize: 10.5, color: '#8b5cf6', marginLeft: 4 }}>US</span></td>
                          <td style={{ padding: '9px 8px', fontWeight: 700 }}>${fmt2(u.price)}</td>
                          <td style={{ padding: '9px 8px', fontWeight: 700, color: up ? '#16a34a' : '#dc2626' }}>
                            {up ? '+' : ''}{(u.changePct ?? 0).toFixed(2)}%
                          </td>
                          <td style={{ padding: '9px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                            <button type="button" onClick={() => openOrder({ symbol: u.symbol, yahooSymbol: u.symbol, name: u.symbol, exchange: 'US', currency: 'USD', price: u.price, assetType: 'US' }, 'BUY')}
                              style={{ padding: '5px 11px', borderRadius: 6, border: 'none', background: '#16a34a', color: '#fff', fontSize: 12, fontWeight: 700, cursor: 'pointer', marginRight: 6 }}>
                              Buy
                            </button>
                            <button type="button" onClick={() => openOrder({ symbol: u.symbol, yahooSymbol: u.symbol, name: u.symbol, exchange: 'US', currency: 'USD', price: u.price, assetType: 'US' }, 'SELL')}
                              style={{ padding: '5px 11px', borderRadius: 6, border: 'none', background: '#dc2626', color: '#fff', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
                              Sell
                            </button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>
      )}

      <QuickInvestModal
        open={Boolean(selectedAsset)}
        onClose={() => setSelectedAsset(null)}
        asset={selectedAsset}
      />
    </div>
  )
}
