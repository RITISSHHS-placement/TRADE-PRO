import React, { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useSelector, useDispatch } from 'react-redux'
import {
  TrendingUp, Search, Sun, Moon, ArrowRight, BarChart2, Landmark,
  Globe, ShieldCheck, Activity, Compass, Wallet, Sparkles,
} from 'lucide-react'
import { toggleTheme } from '../store/slices/uiSlice'
import api from '../services/api'
import styles from './LandingPage.module.css'

const fmt2 = (n) => (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const INDEX_KEYS = ['NIFTY 50', 'SENSEX', 'NIFTY BANK', 'NIFTY IT', 'INDIA VIX']

function computeMood(vixQuote, stocksList) {
  const quotes = (stocksList || []).filter((q) => q && typeof q.changePct === 'number')
  const hasVix = vixQuote && typeof vixQuote.price === 'number' && vixQuote.price > 0
  if (!hasVix && quotes.length === 0) return null

  const advances = quotes.filter((q) => q.changePct > 0).length
  const declines = quotes.filter((q) => q.changePct < 0).length
  const breadthScore = quotes.length > 0 ? (advances / quotes.length) * 100 : 50
  const vixVal = hasVix ? vixQuote.price : 15
  const vixScore = Math.max(0, Math.min(100, ((28 - vixVal) / 18) * 100))
  const score = Math.round(hasVix && quotes.length > 0 ? vixScore * 0.5 + breadthScore * 0.5 : (hasVix ? vixScore : breadthScore))

  let label = 'Neutral'
  let color = '#eab308'
  let bg = 'rgba(234, 179, 8, 0.14)'
  if (score < 25) { label = 'Extreme Fear'; color = '#ef4444'; bg = 'rgba(239, 68, 68, 0.14)' }
  else if (score < 48) { label = 'Fear'; color = '#f97316'; bg = 'rgba(249, 115, 22, 0.14)' }
  else if (score < 72) { label = 'Greed'; color = '#10b981'; bg = 'rgba(16, 185, 129, 0.14)' }
  else { label = 'Extreme Greed'; color = '#059669'; bg = 'rgba(5, 150, 105, 0.14)' }

  return { score, label, color, bg, advances, declines, vixVal: hasVix ? vixVal : null }
}

export default function LandingPage({ indices = {} }) {
  const navigate = useNavigate()
  const dispatch = useDispatch()
  const { theme } = useSelector((s) => s.ui)
  const { user, token } = useSelector((s) => s.auth)
  const isAuthed = Boolean(user || token)

  const [query, setQuery] = useState('')
  const [moverTab, setMoverTab] = useState('GAINERS')
  const [niftyList, setNiftyList] = useState([])
  const [usList, setUsList] = useState([])
  const [loadingMarket, setLoadingMarket] = useState(true)

  useEffect(() => {
    let cancelled = false
    Promise.allSettled([
      api.get('/market/nifty50'),
      api.get('/market/us-stocks'),
    ]).then(([nseRes, usRes]) => {
      if (cancelled) return
      if (nseRes.status === 'fulfilled' && Array.isArray(nseRes.value?.data?.data)) {
        setNiftyList(nseRes.value.data.data)
      }
      if (usRes.status === 'fulfilled' && Array.isArray(usRes.value?.data?.data)) {
        setUsList(usRes.value.data.data)
      }
      setLoadingMarket(false)
    })
    return () => { cancelled = true }
  }, [])

  const mood = useMemo(() => computeMood(indices['INDIA VIX'], niftyList), [indices, niftyList])
  const needleAngle = mood ? -90 + (mood.score / 100) * 180 : -90

  const movers = useMemo(() => {
    if (moverTab === 'US') return usList.slice(0, 6)
    const sorted = [...niftyList].sort((a, b) =>
      moverTab === 'GAINERS'
        ? (b.changePct ?? 0) - (a.changePct ?? 0)
        : (a.changePct ?? 0) - (b.changePct ?? 0)
    )
    return sorted.slice(0, 6)
  }, [moverTab, niftyList, usList])

  const goTo = (dashboardPath) => {
    navigate(isAuthed ? dashboardPath : '/login')
  }

  const handleSearch = (e) => {
    e.preventDefault()
    const q = query.trim()
    if (!q) {
      goTo('/dashboard/screener')
      return
    }
    goTo(`/dashboard/screener?q=${encodeURIComponent(q)}`)
  }

  const TOOLS = [
    {
      icon: BarChart2, color: '#2563eb', bg: 'rgba(37, 99, 235, 0.12)',
      title: 'All NSE & BSE Stock Screener',
      desc: 'Filter and search all listed Indian equities with live prices, 360° scorecards, and CSV export.',
      to: '/dashboard/screener',
    },
    {
      icon: Landmark, color: '#10b981', bg: 'rgba(16, 185, 129, 0.12)',
      title: 'Indian Mutual Funds (AMFI)',
      desc: 'Search 14,000+ Direct Mutual Fund schemes with live AMFI NAVs and instant SIP or lumpsum investing.',
      to: '/dashboard/mf-screener',
    },
    {
      icon: Globe, color: '#8b5cf6', bg: 'rgba(139, 92, 246, 0.12)',
      title: 'US Stocks & Global ETFs',
      desc: 'Track and trade top NASDAQ/NYSE companies and US index funds like SPY, QQQ, VOO, and NVDA.',
      to: '/dashboard/screener',
    },
    {
      icon: Activity, color: '#f59e0b', bg: 'rgba(245, 158, 11, 0.12)',
      title: 'Live Market Mood & Scorecard',
      desc: 'Gauge live market sentiment from INDIA VIX & breadth, and inspect 5-point intraday redflags.',
      to: '/dashboard',
    },
    {
      icon: Wallet, color: '#0ea5e9', bg: 'rgba(14, 165, 233, 0.12)',
      title: 'Fresh ₹0.00 Real-Money Ledger',
      desc: 'Zero predefined balances or demo holdings — add funds, execute real orders, and settle via UPI/Card.',
      to: '/dashboard/trade',
    },
    {
      icon: ShieldCheck, color: '#ef4444', bg: 'rgba(239, 68, 68, 0.12)',
      title: '2FA, TOTP & Risk Kill Switch',
      desc: 'Protect your trading account with email OTP, authenticator 2FA, session controls, and one-click kill switch.',
      to: '/dashboard/security',
    },
  ]

  const COLLECTIONS = [
    { tag: 'India Core', title: 'Nifty 50 Leaders', desc: 'India’s largest and most liquid blue-chip stocks.', to: '/dashboard/screener' },
    { tag: 'AMFI Direct', title: 'Top Indian Mutual Funds', desc: 'Flexi Cap, Small Cap, Index, and ELSS direct plans.', to: '/dashboard/mf-screener' },
    { tag: 'Global Tech', title: 'US Tech & AI ETFs', desc: 'Apple, Nvidia, Microsoft, QQQ, VOO, and SOXX.', to: '/dashboard/screener' },
    { tag: 'Live Desk', title: 'Crypto & 24K Digital Gold', desc: 'Real-time Binance feeds and instant digital gold.', to: '/dashboard/crypto-trade' },
  ]

  return (
    <div className={styles.page}>
      {/* ── Live Index Ticker Strip ── */}
      <div className={styles.tickerStrip}>
        <div className={styles.tickerInner}>
          {INDEX_KEYS.map((key) => {
            const q = indices[key]
            const up = (q?.changePct ?? 0) >= 0
            return (
              <div key={key} className={styles.tickerItem}>
                <span className={styles.tickerSym}>{key}</span>
                {q ? (
                  <>
                    <span className={styles.tickerVal}>{fmt2(q.price)}</span>
                    <span className={up ? styles.up : styles.down}>
                      {up ? '+' : ''}{(q.changePct ?? 0).toFixed(2)}%
                    </span>
                  </>
                ) : (
                  <span className={styles.tickerVal}>—</span>
                )}
              </div>
            )
          })}
          <span className={styles.liveBadge}>
            <span className={styles.liveDot} /> LIVE MARKET
          </span>
        </div>
      </div>

      {/* ── Tickertape-Style Navbar ── */}
      <header className={styles.nav}>
        <div className={styles.navInner}>
          <button type="button" className={styles.brand} onClick={() => navigate('/')}>
            <span className={styles.brandIcon}><TrendingUp size={17} /></span>
            <span className={styles.brandText}>TradePro</span>
          </button>

          <nav className={styles.navLinks}>
            <button type="button" className={styles.navLink} onClick={() => goTo('/dashboard/screener')}>Stock Screener</button>
            <button type="button" className={styles.navLink} onClick={() => goTo('/dashboard/mf-screener')}>Mutual Funds</button>
            <button type="button" className={styles.navLink} onClick={() => goTo('/dashboard/market')}>Markets</button>
            <button type="button" className={styles.navLink} onClick={() => goTo('/dashboard/trade')}>Trade</button>
            <button type="button" className={styles.navLink} onClick={() => goTo('/dashboard/portfolio')}>Portfolio</button>
          </nav>

          <div className={styles.navActions}>
            <button
              type="button"
              className={styles.iconBtn}
              onClick={() => dispatch(toggleTheme())}
              aria-label="Toggle theme"
            >
              {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
            </button>
            {isAuthed ? (
              <button type="button" className={styles.signupBtn} onClick={() => navigate('/dashboard')}>
                Open Dashboard
              </button>
            ) : (
              <>
                <button type="button" className={styles.loginBtn} onClick={() => navigate('/login')}>Log in</button>
                <button type="button" className={styles.signupBtn} onClick={() => navigate('/register')}>Sign up free</button>
              </>
            )}
          </div>
        </div>
      </header>

      <main className={styles.container}>
        {/* ── Hero + Spotlight Search ── */}
        <section className={styles.hero}>
          <div className={styles.heroEyebrow}>
            <Sparkles size={13} /> NSE · BSE · AMFI Mutual Funds · US Stocks &amp; ETFs
          </div>
          <h1 className={styles.heroTitle}>
            Research like a pro. Trade every market from one clean desk.
          </h1>
          <p className={styles.heroSub}>
            Screen all NSE &amp; BSE stocks, 14,000+ Indian Mutual Funds, and US Stocks &amp; ETFs with real-time prices, live Market Mood Index, 360° scorecards, and instant execution.
          </p>

          <form className={styles.searchForm} onSubmit={handleSearch}>
            <Search size={18} className={styles.searchIcon} />
            <input
              type="text"
              className={styles.searchInput}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search any NSE/BSE stock, Mutual Fund, or US ticker (e.g. RELIANCE, NVDA, Parag Parikh)…"
            />
            <button type="submit" className={styles.searchSubmit}>Search</button>
          </form>

          <div className={styles.quickChips}>
            {['RELIANCE', 'TCS', 'HDFCBANK', 'NVDA', 'SPY', 'Parag Parikh'].map((chip) => (
              <button
                key={chip}
                type="button"
                className={styles.quickChip}
                onClick={() => goTo(`/dashboard/screener?q=${encodeURIComponent(chip)}`)}
              >
                {chip}
              </button>
            ))}
          </div>
        </section>

        {/* ── Live Bento: Market Mood Index + Live Movers ── */}
        <section className={styles.bentoGrid}>
          <div className={styles.card}>
            <div className={styles.cardHead}>
              <div>
                <h2 className={styles.cardTitle}>Market Mood Index</h2>
                <p className={styles.cardSub}>Live sentiment from INDIA VIX &amp; NIFTY 50 breadth</p>
              </div>
              <span
                className={styles.pillBadge}
                style={mood ? { color: mood.color, background: mood.bg } : { color: 'var(--text-sub)', background: 'var(--surface-page)' }}
              >
                {mood ? mood.label : 'Connecting…'}
              </span>
            </div>

            <div style={{ display: 'flex', justifyContent: 'center', padding: '12px 0' }}>
              <svg viewBox="0 0 220 120" width="230" height="125" aria-label="Market Mood Gauge">
                <path d="M 20 105 A 90 90 0 0 1 65 27" fill="none" stroke="#ef4444" strokeWidth="14" strokeLinecap="round" />
                <path d="M 68 25 A 90 90 0 0 1 110 15" fill="none" stroke="#f97316" strokeWidth="14" />
                <path d="M 110 15 A 90 90 0 0 1 152 25" fill="none" stroke="#eab308" strokeWidth="14" />
                <path d="M 155 27 A 90 90 0 0 1 200 105" fill="none" stroke="#10b981" strokeWidth="14" strokeLinecap="round" />
                <g transform={`translate(110, 105) rotate(${needleAngle})`}>
                  <line x1="0" y1="0" x2="0" y2="-70" stroke="var(--text, #0f172a)" strokeWidth="3" strokeLinecap="round" />
                  <circle cx="0" cy="0" r="6" fill="var(--text, #0f172a)" />
                </g>
                <text x="110" y="92" textAnchor="middle" fontSize="22" fontWeight="800" fill={mood ? mood.color : 'var(--text-sub, #64748b)'}>
                  {mood ? mood.score : '—'}
                </text>
              </svg>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, paddingTop: 12, borderTop: '1px solid var(--border, #e5e7eb)', fontSize: 12 }}>
              <div>
                <div style={{ color: 'var(--text-sub)' }}>INDIA VIX</div>
                <div style={{ fontWeight: 800, marginTop: 2 }}>{mood?.vixVal != null ? mood.vixVal.toFixed(2) : '—'}</div>
              </div>
              <div>
                <div style={{ color: 'var(--text-sub)' }}>Advances</div>
                <div style={{ fontWeight: 800, marginTop: 2, color: '#10b981' }}>{mood ? mood.advances : '—'}</div>
              </div>
              <div>
                <div style={{ color: 'var(--text-sub)' }}>Declines</div>
                <div style={{ fontWeight: 800, marginTop: 2, color: '#ef4444' }}>{mood ? mood.declines : '—'}</div>
              </div>
            </div>
          </div>

          <div className={styles.card}>
            <div className={styles.cardHead}>
              <div>
                <h2 className={styles.cardTitle}>Live Market Movers</h2>
                <p className={styles.cardSub}>Real-time NSE &amp; US market feed</p>
              </div>
              <div className={styles.moverTabs}>
                {[
                  ['GAINERS', 'Gainers'],
                  ['LOSERS', 'Losers'],
                  ['US', 'US Stocks'],
                ].map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    className={`${styles.moverTab} ${moverTab === id ? styles.moverTabActive : ''}`}
                    onClick={() => setMoverTab(id)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {loadingMarket && movers.length === 0 ? (
              <div style={{ padding: '24px 0', fontSize: 13, color: 'var(--text-sub)' }}>Fetching live market quotes…</div>
            ) : movers.length === 0 ? (
              <div style={{ padding: '24px 0', fontSize: 13, color: 'var(--text-sub)' }}>Live market feed is waking up — open the Screener or Dashboard to view live prices.</div>
            ) : (
              <table className={styles.moverTable}>
                <thead>
                  <tr>
                    <th>Symbol</th>
                    <th>Live Price</th>
                    <th>Change</th>
                    <th style={{ textAlign: 'right' }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {movers.map((m) => {
                    const up = (m.changePct ?? 0) >= 0
                    const prefix = moverTab === 'US' ? '$' : '₹'
                    return (
                      <tr key={m.symbol}>
                        <td style={{ fontWeight: 700 }}>{m.symbol}</td>
                        <td style={{ fontWeight: 700 }}>{prefix}{fmt2(m.price)}</td>
                        <td className={up ? styles.up : styles.down}>
                          {up ? '+' : ''}{(m.changePct ?? 0).toFixed(2)}%
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <button
                            type="button"
                            className={styles.linkBtn}
                            onClick={() => goTo(`/dashboard/trade?symbol=${encodeURIComponent(m.symbol)}`)}
                          >
                            Trade <ArrowRight size={13} />
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
          </div>
        </section>

        {/* ── Explore Tools Grid ── */}
        <section className={styles.section}>
          <div className={styles.sectionHead}>
            <div>
              <h2 className={styles.sectionTitle}>Everything you need to research &amp; execute</h2>
              <p className={styles.sectionSub}>Built for clarity — zero clutter, strictly real-time feeds, and full TradePro controls.</p>
            </div>
            <button type="button" className={styles.linkBtn} onClick={() => goTo('/dashboard')}>
              Go to Workspace <ArrowRight size={14} />
            </button>
          </div>
          <div className={styles.grid3}>
            {TOOLS.map((t) => {
              const Icon = t.icon
              return (
                <button key={t.title} type="button" className={styles.featureCard} onClick={() => goTo(t.to)}>
                  <div className={styles.featureIcon} style={{ background: t.bg, color: t.color }}>
                    <Icon size={19} />
                  </div>
                  <h3 className={styles.featureTitle}>{t.title}</h3>
                  <p className={styles.featureDesc}>{t.desc}</p>
                </button>
              )
            })}
          </div>
        </section>

        {/* ── Curated Collections ── */}
        <section className={styles.section}>
          <div className={styles.sectionHead}>
            <div>
              <h2 className={styles.sectionTitle}>Explore Curated Collections</h2>
              <p className={styles.sectionSub}>Jump straight into India Equities, Direct Mutual Funds, US ETFs, or Crypto &amp; Gold.</p>
            </div>
          </div>
          <div className={styles.grid3}>
            {COLLECTIONS.map((c) => (
              <button key={c.title} type="button" className={styles.featureCard} onClick={() => goTo(c.to)}>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, fontWeight: 700, color: '#2563eb', textTransform: 'uppercase', marginBottom: 8 }}>
                  <Compass size={13} /> {c.tag}
                </div>
                <h3 className={styles.featureTitle}>{c.title}</h3>
                <p className={styles.featureDesc}>{c.desc}</p>
              </button>
            ))}
          </div>
        </section>
      </main>

      <footer className={styles.footer}>
        <div className={styles.footerInner}>
          <span><b>TradePro</b> — Live Multi-Market Research &amp; Trading Platform</span>
          <span>NSE · BSE · AMFI Mutual Funds · US Stocks &amp; ETFs · Crypto · Digital Gold</span>
        </div>
      </footer>
    </div>
  )
}
