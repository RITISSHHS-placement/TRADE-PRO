import React, { useEffect, useState, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  AreaChart, Area, PieChart, Pie, Cell,
  XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid,
} from 'recharts'
import {
  TrendingUp, TrendingDown,
  Briefcase, BarChart2, Download, RefreshCw, Search,
  ChevronDown, ChevronUp, Eye, EyeOff,
} from 'lucide-react'
import { useTrades, useMarketData } from '../hooks'
import { SYMBOL_LABELS } from '../services/marketData'
import CompanyLogo from '../components/CompanyLogo'
import { TitleBar } from '../components/primitive'
import styles from './PortfolioPage.module.css'

const T = {
  bg: '#f8f9fa', white: '#ffffff',
  border: '#e8eaed', border2: '#f0f0f0',
  text: '#1a1a2e', textSub: '#5f6368', textMute: '#9aa0a6',
  green: '#22c55e', greenBg: 'rgba(34,197,94,0.08)', greenDark: '#16a34a',
  red: '#ef4444', redBg: 'rgba(239,68,68,0.08)',
  blue: '#1a73e8', blueBg: 'rgba(26,115,232,0.08)',
  purple: '#8b5cf6', purpleBg: 'rgba(139,92,246,0.08)',
  amber: '#f59e0b', amberBg: 'rgba(245,158,11,0.08)',
  teal: '#0d9488', tealBg: 'rgba(13,148,136,0.08)',
  orange: '#ea580c', orangeBg: 'rgba(234,88,12,0.08)',
}

const fmt = (n) => (n ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const fmtCr = (n) => {
  if (!n && n !== 0) return '—'
  const abs = Math.abs(n)
  if (abs >= 1e7) return `₹${(n / 1e7).toFixed(2)}Cr`
  if (abs >= 1e5) return `₹${(n / 1e5).toFixed(2)}L`
  return `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
}
const fmtUSD = (n) => `$${(n ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

const CATEGORIES = [
  { id: 'stocks', label: '📈 Stocks', color: T.blue, colorBg: T.blueBg },
  { id: 'mf', label: '📊 Mutual Funds', color: T.purple, colorBg: T.purpleBg },
  { id: 'crypto', label: '₿ Crypto', color: T.amber, colorBg: T.amberBg },
  { id: 'gold', label: '🪙 Digital Gold', color: T.orange, colorBg: T.orangeBg },
  { id: 'us', label: '🇺🇸 US Stocks', color: T.teal, colorBg: T.tealBg },
]

function classifyTradeCategory(t) {
  const ex = (t.exchange || '').toUpperCase()
  const seg = (t.segment || '').toUpperCase()
  const sym = (t.symbol || '').toUpperCase()
  if (ex === 'BINANCE' || seg === 'CURRENCY') return 'crypto'
  if (ex === 'NASDAQ' || ex === 'NYSE' || ex === 'US') return 'us'
  if (seg === 'COMMODITY' || sym.includes('GOLD') || sym.includes('SILVER')) return 'gold'
  if (seg === 'MUTUAL_FUND' || ex === 'MF') return 'mf'
  return 'stocks'
}

/* ── Summary Card ── */
function SummaryCard({ label, value, sub, subColor, icon: Icon, iconBg, iconColor, hidden }) {
  return (
    <div className={styles.summaryCard}>
      <div className={styles.summaryIcon} style={{ background: iconBg, color: iconColor }}>
        {Icon ? <Icon size={20} /> : null}
      </div>
      <div className={styles.summaryBody}>
        <div className={styles.summaryLabel}>{label}</div>
        <div className={styles.summaryValue}>{hidden ? '₹ •••••' : value}</div>
        {sub && <div className={styles.summarySub} style={{ color: subColor || T.textSub }}>{hidden ? '••••' : sub}</div>}
      </div>
    </div>
  )
}

/* ── Category Summary Card ── */
function CategoryCard({ cat, total, pnl, pnlPct, count, isActive, onClick, hidden }) {
  const up = pnl >= 0
  return (
    <button onClick={onClick} className={`${styles.categoryBtn} ${isActive ? styles.categoryActive : ''}`} style={{ ['--c']: cat.color }}>
      <div className={styles.categoryLabel} style={{ color: cat.color }}>{cat.label}</div>
      <div className={styles.categoryTotal}>{hidden ? '₹ ••••' : fmtCr(total)}</div>
      <div className={styles.categoryPnl} style={{ color: up ? T.greenDark : T.red }}>
        {up ? '+' : '-'}{hidden ? '••••' : fmtCr(Math.abs(pnl))} ({up ? '+' : ''}{pnlPct.toFixed(2)}%)
      </div>
      <div className={styles.categoryCount} style={{ color: cat.color }}>· {count} {count === 1 ? 'holding' : 'holdings'}</div>
    </button>
  )
}

/* ── Holding Row ── */
function HoldingRow({ h, type = 'stocks' }) {
  const up = h.pnlAbs >= 0
  return (
    <tr className={styles.holdingRow}>
      <td className={styles.cellAsset}>
        <CompanyLogo symbol={h.sym} name={h.name || h.sym} size={36} />
        <div>
          <div className={styles.holdingName}>{SYMBOL_LABELS[h.sym] || h.name || h.sym}</div>
          <div className={styles.holdingMeta}>
            {h.sym}{h.exchange ? ` · ${h.exchange}` : ''}{h.segment ? ` · ${h.segment}` : ''}
          </div>
        </div>
      </td>
      <td className={styles.cellNum}>{h.qty}</td>
      <td className={styles.cellNum}>{type === 'us' ? fmtUSD(h.avg) : `₹${fmt(h.avg)}`}</td>
      <td className={styles.cellNumStrong}>{type === 'us' ? fmtUSD(h.ltp) : `₹${fmt(h.ltp)}`}</td>
      <td className={styles.cellNumStrong}>{fmtCr(h.current)}</td>
      <td className={styles.cellPnl}>
        <span className={`${styles.pnlDot} ${up ? styles.pnlUp : styles.pnlDown}`} />
        <span style={{ color: up ? T.greenDark : T.red }}>
          {up ? '+' : '-'}₹{Math.abs(h.pnlAbs).toLocaleString('en-IN', { maximumFractionDigits: 2 })}
        </span>
        <span className={styles.pnlPct} style={{ color: up ? T.greenDark : T.red }}>
          {up ? '+' : ''}{h.pnlPct.toFixed(2)}%
        </span>
      </td>
      <td className={styles.cellWeight}>
        {h.weight ? `${h.weight.toFixed(1)}%` : '—'}
        {h.weight > 0 && (
          <div className={styles.weightBar} style={{ background: 'var(--track)' }}>
            <div className={styles.weightFill} style={{ width: `${Math.min(100, h.weight)}%`, background: T.blue }} />
          </div>
        )}
      </td>
    </tr>
  )
}

export default function PortfolioPage() {
  const navigate = useNavigate()
  const { trades, loading, loadTrades, cancel } = useTrades()
  const { stocks } = useMarketData()
  const [activeCategory, setActiveCategory] = useState('stocks')
  const [sortField, setSortField] = useState('pnlAbs')
  const [sortDir, setSortDir] = useState('desc')
  const [search, setSearch] = useState('')
  const [hidden, setHidden] = useState(false)

  useEffect(() => { loadTrades() }, [])

  // Derive 100% real holdings from user's COMPLETE trades + live market prices
  const holdingsByCat = useMemo(() => {
    const grouped = { stocks: {}, mf: {}, crypto: {}, gold: {}, us: {} }
    const completed = [...trades]
      .filter((t) => t.status === 'COMPLETE')
      .sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0))

    for (const t of completed) {
      const cat = classifyTradeCategory(t)
      const sym = t.symbol
      const qty = Number(t.executedQuantity || t.quantity || 0)
      const px = Number(t.executedPrice || t.price || 0)
      if (!grouped[cat][sym]) {
        grouped[cat][sym] = {
          sym,
          name: SYMBOL_LABELS[sym] || sym,
          exchange: t.exchange,
          segment: t.segment,
          qty: 0,
          cost: 0,
          lastExecPrice: px,
        }
      }
      const pos = grouped[cat][sym]
      pos.lastExecPrice = px
      if (t.side === 'BUY') {
        pos.qty += qty
        pos.cost += qty * px
      } else if (t.side === 'SELL' && pos.qty > 0) {
        const avg = pos.cost / pos.qty
        const sold = Math.min(qty, pos.qty)
        pos.qty -= sold
        pos.cost -= sold * avg
      }
    }

    const result = { stocks: [], mf: [], crypto: [], gold: [], us: [] }
    Object.keys(grouped).forEach((cat) => {
      result[cat] = Object.values(grouped[cat])
        .filter((p) => p.qty > 0)
        .map((p) => {
          const avg = p.cost / p.qty
          const ltp = stocks[p.sym]?.price || p.lastExecPrice || avg
          const invested = p.qty * avg
          const current = p.qty * ltp
          const pnlAbs = current - invested
          const pnlPct = invested > 0 ? (pnlAbs / invested) * 100 : 0
          return { ...p, avg, ltp, invested, current, pnlAbs, pnlPct }
        })
    })
    return result
  }, [trades, stocks])

  const catTotals = useMemo(() => {
    const calc = (arr) => {
      const total = arr.reduce((s, h) => s + h.current, 0)
      const invested = arr.reduce((s, h) => s + h.invested, 0)
      const pnl = total - invested
      const pct = invested > 0 ? (pnl / invested) * 100 : 0
      return { total, invested, pnl, pct, count: arr.length }
    }
    return {
      stocks: calc(holdingsByCat.stocks),
      mf: calc(holdingsByCat.mf),
      crypto: calc(holdingsByCat.crypto),
      gold: calc(holdingsByCat.gold),
      us: calc(holdingsByCat.us),
    }
  }, [holdingsByCat])

  const grandTotal = CATEGORIES.reduce((s, c) => s + catTotals[c.id].total, 0)
  const grandInvested = CATEGORIES.reduce((s, c) => s + catTotals[c.id].invested, 0)
  const grandPnl = grandTotal - grandInvested
  const grandPnlPct = grandInvested > 0 ? (grandPnl / grandInvested) * 100 : 0
  const realizedPnl = trades.reduce((s, t) => s + (t.pnl || 0), 0)
  const totalHoldingsCount = CATEGORIES.reduce((s, c) => s + catTotals[c.id].count, 0)

  // Real cumulative portfolio value history from user's completed trades
  const perfData = useMemo(() => {
    const completed = [...trades]
      .filter((t) => t.status === 'COMPLETE')
      .sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0))
    if (completed.length === 0) return []
    let runningVal = 0
    return completed.map((t, idx) => {
      const val = Number(t.executedQuantity || t.quantity || 0) * Number(t.executedPrice || t.price || 0)
      runningVal += t.side === 'BUY' ? val : -(val - Number(t.pnl || 0))
      const label = t.createdAt
        ? new Date(t.createdAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })
        : `#${idx + 1}`
      return { m: label, v: Math.max(0, Math.round(runningVal)) }
    })
  }, [trades])

  const activeData = holdingsByCat[activeCategory] || []

  const allocationData = useMemo(() => CATEGORIES.map((c) => ({
    name: c.label.replace(/^[^\w]+\s/, ''),
    value: catTotals[c.id]?.total || 0,
    color: c.color,
  })).filter((d) => d.value > 0), [catTotals])

  const sortedData = useMemo(() => {
    let arr = [...activeData]
    if (search.trim()) {
      const q = search.toLowerCase()
      arr = arr.filter((h) => (h.sym || '').toLowerCase().includes(q) || (h.name || '').toLowerCase().includes(q))
    }
    arr.sort((a, b) => {
      const av = a[sortField] ?? 0
      const bv = b[sortField] ?? 0
      return sortDir === 'desc' ? bv - av : av - bv
    })
    const total = arr.reduce((s, h) => s + h.current, 0)
    return arr.map((h) => ({ ...h, weight: total > 0 ? (h.current / total) * 100 : 0 }))
  }, [activeData, sortField, sortDir, search])

  const filteredOrders = useMemo(() => {
    if (!search.trim()) return trades
    const q = search.toLowerCase()
    return trades.filter((t) =>
      (t.symbol || '').toLowerCase().includes(q) ||
      (t.status || '').toLowerCase().includes(q) ||
      (t.side || '').toLowerCase().includes(q)
    )
  }, [trades, search])

  const toggleSort = (f) => {
    if (sortField === f) setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))
    else { setSortField(f); setSortDir('desc') }
  }

  const handleExportCsv = () => {
    const header = ['Order ID', 'Symbol', 'Exchange', 'Segment', 'Side', 'Order Type', 'Quantity', 'Price', 'Executed Price', 'Status', 'P&L', 'Created At']
    const rows = trades.map((t) => [
      t.id, t.symbol, t.exchange, t.segment, t.side, t.orderType,
      t.quantity, t.price, t.executedPrice ?? '', t.status, t.pnl ?? 0, t.createdAt ?? '',
    ])
    const csv = [header, ...rows].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `tradepro-portfolio-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  const SortIcon = ({ f }) => sortField === f
    ? (sortDir === 'asc' ? <ChevronUp size={11} color={T.blue} /> : <ChevronDown size={11} color={T.blue} />)
    : <ChevronDown size={11} color={T.textMute} />

  return (
    <div className={styles.page}>
      <div className={styles.wrap}>
        <TitleBar
          title="Portfolio"
          subtitle="NSE · BSE · Crypto · Gold · US — Live P&L tracking from your executed trades"
          action={
            <div className={styles.headerActions}>
              <button className={styles.iconBtn} onClick={() => setHidden((h) => !h)} title={hidden ? 'Show values' : 'Hide values'}>
                {hidden ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
              <button className={styles.iconBtn} onClick={handleExportCsv} title="Export trades CSV">
                <Download size={15} />
              </button>
              <button className={styles.iconBtn} onClick={() => loadTrades()} title="Refresh">
                <RefreshCw size={15} />
              </button>
            </div>
          }
        />

        {/* Grand Summary Cards */}
        <div className={styles.summaryRow}>
          <SummaryCard label="Total Portfolio Value" value={fmtCr(grandTotal)}
            sub={`Invested: ${fmtCr(grandInvested)}`}
            icon={Briefcase} iconBg={T.blueBg} iconColor={T.blue} hidden={hidden} />
          <SummaryCard
            label="Unrealized P&L"
            value={`${grandPnl >= 0 ? '+' : '-'}${fmtCr(Math.abs(grandPnl))}`}
            sub={`${grandPnlPct >= 0 ? '+' : ''}${grandPnlPct.toFixed(2)}% overall`}
            subColor={grandPnl >= 0 ? T.greenDark : T.red}
            icon={grandPnl >= 0 ? TrendingUp : TrendingDown}
            iconBg={grandPnl >= 0 ? T.greenBg : T.redBg}
            iconColor={grandPnl >= 0 ? T.greenDark : T.red}
            hidden={hidden} />
          <SummaryCard
            label="Realized P&L"
            value={`${realizedPnl >= 0 ? '+' : '-'}₹${Math.abs(realizedPnl).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`}
            sub={realizedPnl >= 0 ? '▲ Net profit' : '▼ Net loss'}
            subColor={realizedPnl >= 0 ? T.greenDark : T.red}
            icon={BarChart2} iconBg={T.purpleBg} iconColor={T.purple} hidden={hidden} />
          <SummaryCard
            label="Total Holdings"
            value={`${totalHoldingsCount} ${totalHoldingsCount === 1 ? 'Asset' : 'Assets'}`}
            sub={`${trades.length} total orders`}
            icon={TrendingUp} iconBg={T.amberBg} iconColor={T.amber} hidden={hidden} />
        </div>

        {/* Category Cards */}
        <div className={styles.categoryRow}>
          {CATEGORIES.map((cat) => (
            <CategoryCard
              key={cat.id}
              cat={cat}
              total={catTotals[cat.id].total}
              pnl={catTotals[cat.id].pnl}
              pnlPct={catTotals[cat.id].pct}
              count={catTotals[cat.id].count}
              isActive={activeCategory === cat.id}
              onClick={() => { setActiveCategory(cat.id); setSortField('pnlAbs'); setSortDir('desc') }}
              hidden={hidden}
            />
          ))}
        </div>

        {/* Charts row */}
        <div className={styles.chartsRow}>
          {/* Real Portfolio Performance chart */}
          <div className={styles.chartCard}>
            <div className={styles.chartHeader}>
              <div>
                <div className={styles.chartTitle}>Portfolio Performance</div>
                <div className={styles.chartSubtitle}>Based on your executed orders</div>
              </div>
              <div className={styles.chartMeta}>
                <div className={styles.chartMetaVal} style={{ color: grandPnl >= 0 ? T.green : T.red }}>
                  {hidden ? '₹ ••••' : `${grandPnl >= 0 ? '+' : '-'}${fmtCr(Math.abs(grandPnl))}`}
                </div>
                <div className={styles.chartMetaSub} style={{ color: grandPnl >= 0 ? T.green : T.red }}>
                  {grandPnlPct >= 0 ? '+' : ''}{grandPnlPct.toFixed(1)}% overall
                </div>
              </div>
            </div>
            {perfData.length > 0 ? (
              <ResponsiveContainer width="100%" height={180}>
                <AreaChart data={perfData} margin={{ top: 5, right: 5, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="pvGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#0f9d58" stopOpacity={0.2} />
                      <stop offset="95%" stopColor="#0f9d58" stopOpacity={0.01} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f0f2f5" />
                  <XAxis dataKey="m" tick={{ fontSize: 10, fill: T.textMute }} axisLine={false} tickLine={false} />
                  <YAxis tickFormatter={(v) => fmtCr(v)} tick={{ fontSize: 10, fill: T.textMute }} axisLine={false} tickLine={false} width={54} />
                  <Tooltip
                    formatter={(v) => [fmtCr(v), 'Net Deployed']}
                    contentStyle={{ background: '#1a1a1a', border: 'none', borderRadius: 8, color: '#fff', fontSize: 12 }}
                  />
                  <Area type="monotone" dataKey="v" stroke="#0f9d58" strokeWidth={2.5} fill="url(#pvGrad)" />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <div style={{ height: 180, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8, color: T.textMute, fontSize: 13 }}>
                <span>No completed trades yet — your live performance curve will appear here.</span>
                <button
                  onClick={() => navigate('/dashboard/trade')}
                  style={{ padding: '6px 14px', borderRadius: 8, border: 'none', background: T.blue, color: '#fff', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
                >
                  Place First Order
                </button>
              </div>
            )}
          </div>

          {/* Allocation pie */}
          <div className={styles.chartCard}>
            <div className={styles.chartTitle}>Asset Allocation</div>
            <div className={styles.chartSubtitle}>by category</div>
            {allocationData.length > 0 ? (
              <div className={styles.allocationRow}>
                <ResponsiveContainer width={130} height={130}>
                  <PieChart>
                    <Pie data={allocationData} cx="50%" cy="50%" innerRadius={36} outerRadius={56} dataKey="value" paddingAngle={3}>
                      {allocationData.map((entry, i) => (
                        <Cell key={i} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(v) => [fmtCr(v), 'Value']} contentStyle={{ background: '#1a1a1a', border: 'none', borderRadius: 8, color: '#fff', fontSize: 11 }} />
                  </PieChart>
                </ResponsiveContainer>
                <div className={styles.allocationList}>
                  {allocationData.map((s) => {
                    const pct = grandTotal > 0 ? (s.value / grandTotal) * 100 : 0
                    return (
                      <div key={s.name} className={styles.allocationItem}>
                        <div className={styles.allocationDot} style={{ background: s.color }} />
                        <span className={styles.allocationName}>{s.name}</span>
                        <span className={styles.allocationPct}>{pct.toFixed(1)}%</span>
                      </div>
                    )
                  })}
                </div>
              </div>
            ) : (
              <div style={{ height: 140, display: 'flex', alignItems: 'center', justifyContent: 'center', color: T.textMute, fontSize: 12 }}>
                No open holdings yet
              </div>
            )}
          </div>
        </div>

        {/* Holdings / Orders Table */}
        <div className={styles.tableCard}>
          <div className={styles.tableTabs}>
            {CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                onClick={() => { setActiveCategory(cat.id); setSortField('pnlAbs'); setSortDir('desc') }}
                className={`${styles.tableTab} ${activeCategory === cat.id ? styles.tableTabActive : ''}`}
                style={{ ['--c']: cat.color }}
              >
                {cat.label} ({catTotals[cat.id].count})
              </button>
            ))}
            <button
              onClick={() => setActiveCategory('orders')}
              className={`${styles.tableTab} ${activeCategory === 'orders' ? styles.tableTabActive : ''}`}
              style={{ ['--c']: T.blue }}
            >
              📋 Orders ({trades.length})
            </button>
            <div className={styles.searchBox}>
              <Search size={12} color={T.textMute} />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search…"
                className={styles.searchInput}
              />
            </div>
          </div>

          {activeCategory !== 'orders' && (
            <div className={styles.tableWrap}>
              <table className={styles.dataTable}>
                <thead>
                  <tr>
                    <th className={styles.thLeft}>Asset</th>
                    <th className={styles.thSort} onClick={() => toggleSort('qty')}>Qty <SortIcon f="qty" /></th>
                    <th className={styles.thSort} onClick={() => toggleSort('avg')}>Avg <SortIcon f="avg" /></th>
                    <th className={styles.thSort} onClick={() => toggleSort('ltp')}>LTP <SortIcon f="ltp" /></th>
                    <th className={styles.thSort} onClick={() => toggleSort('current')}>Curr <SortIcon f="current" /></th>
                    <th className={styles.thSort} onClick={() => toggleSort('pnlAbs')}>P&amp;L <SortIcon f="pnlAbs" /></th>
                    <th className={styles.thRight}>Weight</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedData.length === 0 && (
                    <tr><td colSpan={7} className={styles.thEmpty}>No open holdings in this category yet. Place an order to build your portfolio.</td></tr>
                  )}
                  {sortedData.map((h) => (
                    <HoldingRow key={h.sym} h={h} type={activeCategory} />
                  ))}
                </tbody>
              </table>
              <div className={styles.tableFooter}>
                <span>Total invested: <b style={{ color: 'var(--text)' }}>{hidden ? '••••' : fmtCr(catTotals[activeCategory].invested)}</b></span>
                <span>Current value: <b style={{ color: 'var(--text)' }}>{hidden ? '••••' : fmtCr(catTotals[activeCategory].total)}</b></span>
                <span style={{ color: catTotals[activeCategory].pnl >= 0 ? T.greenDark : T.red }}>
                  Total P&amp;L: {hidden ? '••••' : `${catTotals[activeCategory].pnl >= 0 ? '+' : '-'}${fmtCr(Math.abs(catTotals[activeCategory].pnl))} (${catTotals[activeCategory].pct >= 0 ? '+' : ''}${catTotals[activeCategory].pct.toFixed(2)}%)`}
                </span>
              </div>
            </div>
          )}

          {activeCategory === 'orders' && (
            <div className={styles.tableWrap}>
              {loading ? (
                <div className={styles.ordersEmpty}>Loading orders…</div>
              ) : filteredOrders.length === 0 ? (
                <div className={styles.ordersEmpty}>
                  <div className={styles.ordersEmptyIcon}>📋</div>
                  <div className={styles.ordersEmptyTitle}>No orders yet</div>
                  <div className={styles.ordersEmptySub}>Place your first order to see trade history here.</div>
                </div>
              ) : (
                <table className={styles.dataTable}>
                  <thead>
                    <tr>
                      {['Symbol', 'Side', 'Type', 'Qty', 'Price', 'Status', 'P&L', 'Actions'].map((h, i) => (
                        <th key={h} className={i === 0 ? styles.thLeft : styles.thRight}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {filteredOrders.map((t) => {
                      const up = (t.pnl || 0) >= 0
                      const statusColor = { COMPLETE: T.green, PENDING: T.amber, CANCELLED: T.textMute, REJECTED: T.red }
                      const statusBg = { COMPLETE: T.greenBg, PENDING: T.amberBg, CANCELLED: T.bg, REJECTED: T.redBg }
                      return (
                        <tr key={t.id} className={styles.holdingRow}>
                          <td className={styles.cellAsset}>
                            <CompanyLogo symbol={t.symbol} name={t.symbol} size={32} />
                            <div>
                              <div className={styles.holdingName}>{SYMBOL_LABELS[t.symbol] || t.symbol}</div>
                              <div className={styles.holdingMeta}>{t.exchange} · {t.segment}</div>
                            </div>
                          </td>
                          <td className={styles.cellNum}>
                            <span className={styles.sidePill} style={{ background: t.side === 'BUY' ? T.blueBg : T.redBg, color: t.side === 'BUY' ? T.blue : T.red }}>{t.side}</span>
                          </td>
                          <td className={styles.cellNum}>{t.orderType}</td>
                          <td className={styles.cellNumStrong}>{t.quantity}</td>
                          <td className={styles.cellNum}>₹{(t.executedPrice || t.price || 0).toLocaleString('en-IN')}</td>
                          <td className={styles.cellNum}>
                            <span className={styles.statusPill} style={{ background: statusBg[t.status] || T.bg, color: statusColor[t.status] || T.textMute }}>{t.status}</span>
                          </td>
                          <td className={styles.cellPnlStrong} style={{ color: up ? T.greenDark : T.red }}>
                            {up ? '+' : '-'}₹{Math.abs(t.pnl || 0).toLocaleString('en-IN')}
                          </td>
                          <td className={styles.cellNum}>
                            {t.status === 'PENDING' ? (
                              <div style={{ display: 'inline-flex', gap: 6 }}>
                                {t.side === 'BUY' && (
                                  <button
                                    onClick={() => navigate(`/dashboard/payment?tradeId=${t.id}&name=${encodeURIComponent(SYMBOL_LABELS[t.symbol] || t.symbol)}&type=${t.segment}&side=BUY&qty=${t.quantity}&price=${t.price}&amount=${((t.price || 0) * (t.quantity || 1)).toFixed(2)}&symbol=${t.symbol}`)}
                                    style={{ padding: '4px 8px', borderRadius: 6, border: 'none', background: T.blue, color: '#fff', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}
                                  >
                                    Pay Now
                                  </button>
                                )}
                                <button
                                  onClick={() => cancel(t.id)}
                                  style={{ padding: '4px 8px', borderRadius: 6, border: `1px solid ${T.red}`, background: 'transparent', color: T.red, fontSize: 11, fontWeight: 600, cursor: 'pointer' }}
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : '—'}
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
      </div>
    </div>
  )
}
