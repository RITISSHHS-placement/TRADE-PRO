import React from 'react'
import { useNavigate } from 'react-router-dom'
import { X, TrendingUp, TrendingDown, ShieldCheck, AlertTriangle, ArrowRight, Activity } from 'lucide-react'
import CompanyLogo from './CompanyLogo'

const fmt2 = (n) => (n ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const fmtVol = (n) => {
  if (!n) return '—'
  if (n >= 1e7) return `${(n / 1e7).toFixed(2)}Cr`
  if (n >= 1e5) return `${(n / 1e5).toFixed(2)}L`
  return Number(n).toLocaleString('en-IN')
}

function buildScorecard(quote) {
  if (!quote || !quote.price) return null
  const price = Number(quote.price)
  const open = Number(quote.open || price)
  const high = Number(quote.high || price)
  const low = Number(quote.low || price)
  const prevClose = Number(quote.prevClose || price)
  const changePct = Number(quote.changePct ?? 0)
  const vol = Number(quote.volume || 0)

  const dayRangePct = low > 0 ? ((high - low) / low) * 100 : 0
  const rangePos = high > low ? ((price - low) / (high - low)) * 100 : 50

  const metrics = [
    {
      name: 'Intraday Momentum',
      status: changePct >= 1 ? 'High' : changePct <= -1 ? 'Low' : 'Avg',
      desc: changePct >= 0
        ? `Trading +${changePct.toFixed(2)}% above previous close (₹${fmt2(prevClose)}).`
        : `Trading ${changePct.toFixed(2)}% below previous close (₹${fmt2(prevClose)}).`,
    },
    {
      name: 'Day Range Strength',
      status: rangePos >= 65 ? 'High' : rangePos <= 35 ? 'Low' : 'Avg',
      desc: `Currently at ${Math.round(rangePos)}% of today’s ₹${fmt2(low)} – ₹${fmt2(high)} band.`,
    },
    {
      name: 'Session Trend vs Open',
      status: price > open ? 'High' : price < open ? 'Low' : 'Avg',
      desc: price >= open
        ? `Holding above opening price of ₹${fmt2(open)}.`
        : `Trading below opening price of ₹${fmt2(open)}.`,
    },
    {
      name: 'Volatility Band',
      status: dayRangePct <= 2.5 ? 'High' : dayRangePct >= 4.5 ? 'Low' : 'Avg',
      desc: `Intraday high-low spread is ${dayRangePct.toFixed(2)}%.`,
    },
    {
      name: 'Liquidity',
      status: vol >= 1_000_000 ? 'High' : vol > 0 ? 'Avg' : 'Low',
      desc: vol > 0 ? `Live traded volume: ${fmtVol(vol)} shares.` : 'Volume data not reported for this instrument.',
    },
  ]

  const redflags = []
  if (dayRangePct >= 4.5) redflags.push(`Elevated intraday volatility (${dayRangePct.toFixed(2)}% range) — use limit orders.`)
  if (changePct <= -3) redflags.push(`Sharp intraday drawdown (${changePct.toFixed(2)}%) today.`)
  if (rangePos <= 15 && high > low) redflags.push('Price is hovering near its intraday low.')

  return { metrics, redflags }
}

const badgeStyle = (status) => {
  if (status === 'High') return { bg: 'rgba(16, 185, 129, 0.14)', color: '#10b981' }
  if (status === 'Low') return { bg: 'rgba(239, 68, 68, 0.14)', color: '#ef4444' }
  return { bg: 'rgba(245, 158, 11, 0.14)', color: '#f59e0b' }
}

export default function StockScorecardDrawer({ open, onClose, symbol, name, quote }) {
  const navigate = useNavigate()
  if (!open || !symbol) return null

  const up = (quote?.changePct ?? 0) >= 0
  const scorecard = buildScorecard(quote)

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(2, 6, 23, 0.5)',
        zIndex: 1300,
        display: 'flex',
        justifyContent: 'flex-end',
      }}
    >
      <aside
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 'min(440px, 100%)',
          height: '100%',
          background: 'var(--card, #ffffff)',
          color: 'var(--text, #0f172a)',
          borderLeft: '1px solid var(--border, #e5e7eb)',
          display: 'flex',
          flexDirection: 'column',
          overflowY: 'auto',
          boxShadow: '-12px 0 40px rgba(0,0,0,0.18)',
        }}
      >
        {/* Header */}
        <div style={{ padding: '18px 20px', borderBottom: '1px solid var(--border, #e5e7eb)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <CompanyLogo symbol={symbol} name={name || symbol} size={38} borderRadius={10} />
            <div>
              <div style={{ fontSize: 16, fontWeight: 800 }}>{symbol}</div>
              <div style={{ fontSize: 12, color: 'var(--text-sub, #64748b)' }}>{name || 'NSE Equity'}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close scorecard"
            style={{ background: 'none', border: 'none', color: 'var(--text-sub, #64748b)', cursor: 'pointer', padding: 4 }}
          >
            <X size={20} />
          </button>
        </div>

        {/* Live Price Banner */}
        <div style={{ padding: '18px 20px', borderBottom: '1px solid var(--border, #e5e7eb)' }}>
          {quote?.price ? (
            <>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
                <span style={{ fontSize: 28, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>
                  ₹{fmt2(quote.price)}
                </span>
                <span style={{
                  display: 'inline-flex', alignItems: 'center', gap: 4,
                  fontSize: 13, fontWeight: 700,
                  color: up ? '#10b981' : '#ef4444',
                }}>
                  {up ? <TrendingUp size={14} /> : <TrendingDown size={14} />}
                  {up ? '+' : ''}{(quote.changePct ?? 0).toFixed(2)}%
                </span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8, marginTop: 14 }}>
                {[
                  ['Open', `₹${fmt2(quote.open)}`],
                  ['High', `₹${fmt2(quote.high)}`],
                  ['Low', `₹${fmt2(quote.low)}`],
                  ['Volume', fmtVol(quote.volume)],
                ].map(([label, val]) => (
                  <div key={label} style={{ background: 'var(--surface-page, #f8fafc)', padding: '8px 10px', borderRadius: 8 }}>
                    <div style={{ fontSize: 10.5, color: 'var(--text-sub, #64748b)', fontWeight: 600 }}>{label}</div>
                    <div style={{ fontSize: 12.5, fontWeight: 700, marginTop: 2 }}>{val}</div>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div style={{ fontSize: 13, color: 'var(--text-sub, #64748b)' }}>
              Live quote currently loading for {symbol}.
            </div>
          )}
        </div>

        {/* Tickertape-Style 360° Scorecard */}
        <div style={{ padding: '18px 20px', flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 12 }}>
            <Activity size={16} style={{ color: '#2563eb' }} />
            <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 800 }}>Live 360° Scorecard</h3>
          </div>

          {scorecard ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {scorecard.metrics.map((m) => {
                const b = badgeStyle(m.status)
                return (
                  <div
                    key={m.name}
                    style={{
                      padding: '12px 14px',
                      borderRadius: 10,
                      border: '1px solid var(--border, #e5e7eb)',
                      background: 'var(--surface-page, #f8fafc)',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                      <span style={{ fontSize: 13, fontWeight: 700 }}>{m.name}</span>
                      <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 999, background: b.bg, color: b.color }}>
                        {m.status}
                      </span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-sub, #64748b)', lineHeight: 1.4 }}>{m.desc}</div>
                  </div>
                )
              })}

              {/* Redflags Box */}
              <div style={{ marginTop: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 8 }}>
                  {scorecard.redflags.length > 0 ? (
                    <AlertTriangle size={15} style={{ color: '#ef4444' }} />
                  ) : (
                    <ShieldCheck size={15} style={{ color: '#10b981' }} />
                  )}
                  <h4 style={{ margin: 0, fontSize: 13.5, fontWeight: 800 }}>Intraday Redflags</h4>
                </div>
                {scorecard.redflags.length === 0 ? (
                  <div style={{ fontSize: 12.5, color: '#10b981', background: 'rgba(16, 185, 129, 0.1)', padding: '10px 12px', borderRadius: 8, fontWeight: 600 }}>
                    No active intraday redflags detected on live market data.
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {scorecard.redflags.map((rf, i) => (
                      <div key={i} style={{ fontSize: 12.5, color: '#ef4444', background: 'rgba(239, 68, 68, 0.1)', padding: '9px 12px', borderRadius: 8, fontWeight: 600 }}>
                        {rf}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div style={{ fontSize: 13, color: 'var(--text-sub, #64748b)' }}>
              Scorecard metrics appear automatically once live market quotes load.
            </div>
          )}
        </div>

        {/* Sticky Footer CTA */}
        <div style={{ padding: '14px 20px', borderTop: '1px solid var(--border, #e5e7eb)', display: 'flex', gap: 10 }}>
          <button
            type="button"
            onClick={() => {
              onClose()
              navigate(`/dashboard/trade?symbol=${encodeURIComponent(symbol)}`)
            }}
            style={{
              flex: 1,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              padding: '11px 16px',
              borderRadius: 10,
              border: 'none',
              background: '#2563eb',
              color: '#ffffff',
              fontSize: 13.5,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Trade {symbol} <ArrowRight size={15} />
          </button>
        </div>
      </aside>
    </div>
  )
}
