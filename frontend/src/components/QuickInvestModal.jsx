import React, { useEffect, useState } from 'react'
import { useDispatch, useSelector } from 'react-redux'
import { useNavigate } from 'react-router-dom'
import { X, Wallet, CreditCard, TrendingUp, TrendingDown, ShieldCheck, Loader2 } from 'lucide-react'
import toast from 'react-hot-toast'
import { placeTrade } from '../store/slices/tradeSlice'
import api from '../services/api'

const fmt2 = (n) => (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export default function QuickInvestModal({ open, onClose, asset }) {
  const dispatch = useDispatch()
  const navigate = useNavigate()
  const { user } = useSelector((s) => s.auth)
  const { placing } = useSelector((s) => s.trades)

  const [side, setSide] = useState(asset?.defaultSide || 'BUY')
  const [qty, setQty] = useState('1')
  const [mfAmount, setMfAmount] = useState('1000')
  const [livePrice, setLivePrice] = useState(Number(asset?.price || 0))
  const [loadingPrice, setLoadingPrice] = useState(false)

  const isMF = asset?.assetType === 'MF' || asset?.exchange === 'AMFI MF'
  const isUS = asset?.assetType === 'US' || asset?.exchange === 'US' || asset?.currency === 'USD'
  const currencyPrefix = isUS ? '$' : '₹'
  const walletBalance = Number(user?.walletBalance ?? 0)

  useEffect(() => {
    if (!open || !asset) return
    setSide(asset.defaultSide || 'BUY')
    setQty('1')
    setMfAmount('1000')
    const initial = Number(asset.price || asset.nav || 0)
    setLivePrice(initial)

    // Always try to refresh live price/NAV from backend
    let cancelled = false
    const fetchLive = async () => {
      setLoadingPrice(true)
      try {
        if (isMF && asset.schemeCode) {
          const res = await api.get(`/market/mf/${encodeURIComponent(asset.schemeCode)}`)
          if (!cancelled && res.data?.nav > 0) setLivePrice(Number(res.data.nav))
        } else if (asset.symbol) {
          const lookupSym = asset.yahooSymbol || asset.symbol
          const res = await api.get(`/market/stock/${encodeURIComponent(lookupSym)}`)
          if (!cancelled && res.data?.price > 0) setLivePrice(Number(res.data.price))
        }
      } catch (_) {
        // Keep initial price if live fetch temporarily unavailable
      } finally {
        if (!cancelled) setLoadingPrice(false)
      }
    }
    fetchLive()
    return () => { cancelled = true }
  }, [open, asset])

  if (!open || !asset) return null

  const unitPrice = Number(livePrice || 0)
  const effectiveQty = isMF
    ? Math.max(1, unitPrice > 0 ? Math.round(Number(mfAmount || 0) / unitPrice) : 1)
    : Math.max(1, Math.floor(Number(qty || 0)))

  // Convert USD order value to INR approx (84) only if wallet is INR, or keep direct unit price
  const inrPrice = isUS ? Math.round(unitPrice * 84 * 100) / 100 : unitPrice
  const orderValue = inrPrice * effectiveQty
  const brokerage = Math.min(20, orderValue * 0.0003)
  const stt = orderValue * 0.001
  const gst = brokerage * 0.18
  const totalEstimated = orderValue + brokerage + stt + gst

  const submitOrder = async (useGateway) => {
    if (inrPrice <= 0) {
      toast.error('Live price is unavailable right now — please wait a moment and try again.')
      return
    }
    if (effectiveQty <= 0) {
      toast.error('Enter a valid quantity or amount.')
      return
    }

    const tradePayload = {
      symbol: (asset.shortSymbol || asset.symbol || asset.name || 'STOCK').toUpperCase().slice(0, 24),
      exchange: isMF ? 'AMFI' : (asset.exchange || 'NSE'),
      segment: isMF ? 'MUTUAL_FUND' : 'EQUITY',
      side,
      orderType: 'MARKET',
      quantity: effectiveQty,
      price: inrPrice,
      awaitPayment: useGateway && side === 'BUY',
    }

    try {
      const created = await dispatch(placeTrade(tradePayload)).unwrap()
      onClose()
      if (useGateway && side === 'BUY') {
        navigate('/dashboard/payment', {
          state: {
            tradeId: created?.id,
            symbol: tradePayload.symbol,
            name: asset.name || tradePayload.symbol,
            side: 'BUY',
            quantity: effectiveQty,
            price: inrPrice,
            orderValue,
            exchange: tradePayload.exchange,
          },
        })
      } else {
        toast.success(`${side === 'BUY' ? 'Bought' : 'Sold'} ${effectiveQty} ${isMF ? 'units' : 'shares'} of ${tradePayload.symbol}`)
      }
    } catch (errMsg) {
      toast.error(typeof errMsg === 'string' ? errMsg : 'Order could not be completed')
    }
  }

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(2, 6, 23, 0.58)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1400,
        padding: 16,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 'min(460px, 100%)',
          background: 'var(--card, #ffffff)',
          color: 'var(--text, #0f172a)',
          border: '1px solid var(--border, #e2e8f0)',
          borderRadius: 16,
          padding: 22,
          boxShadow: '0 24px 60px rgba(0, 0, 0, 0.28)',
        }}
      >
        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 17, fontWeight: 800 }}>{asset.shortSymbol || asset.symbol}</span>
              <span style={{
                fontSize: 10.5, fontWeight: 700, padding: '2px 8px', borderRadius: 999,
                background: 'rgba(37, 99, 235, 0.12)', color: '#2563eb',
              }}>
                {asset.exchange || (isMF ? 'AMFI MF' : isUS ? 'US' : 'NSE')}
              </span>
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-sub, #64748b)', marginTop: 2 }}>
              {asset.name}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{ background: 'none', border: 'none', color: 'var(--text-sub, #64748b)', cursor: 'pointer' }}
          >
            <X size={18} />
          </button>
        </div>

        {/* Live Price Row */}
        <div style={{
          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          marginTop: 14, padding: '10px 14px', borderRadius: 10,
          background: 'var(--surface-page, #f8fafc)', border: '1px solid var(--border, #e2e8f0)',
        }}>
          <span style={{ fontSize: 12, color: 'var(--text-sub, #64748b)', fontWeight: 600 }}>
            {isMF ? 'Live AMFI NAV' : 'Live Market Price'}
          </span>
          <span style={{ fontSize: 16, fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            {loadingPrice && <Loader2 size={14} className="animate-spin" />}
            {unitPrice > 0 ? `${currencyPrefix}${fmt2(unitPrice)}` : 'Fetching…'}
            {isUS && unitPrice > 0 && (
              <span style={{ fontSize: 11, color: 'var(--text-sub, #64748b)', fontWeight: 600 }}>
                (≈ ₹{fmt2(inrPrice)})
              </span>
            )}
          </span>
        </div>

        {/* BUY / SELL Toggle */}
        <div style={{
          display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6,
          padding: 4, borderRadius: 10, background: 'var(--surface-page, #f1f5f9)', marginTop: 14,
        }}>
          <button
            type="button"
            onClick={() => setSide('BUY')}
            style={{
              padding: '9px 12px', borderRadius: 8, border: 'none', cursor: 'pointer',
              fontWeight: 800, fontSize: 13, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
              background: side === 'BUY' ? '#16a34a' : 'transparent',
              color: side === 'BUY' ? '#ffffff' : 'var(--text-sub, #64748b)',
            }}
          >
            <TrendingUp size={14} /> {isMF ? 'INVEST / BUY' : 'BUY'}
          </button>
          <button
            type="button"
            onClick={() => setSide('SELL')}
            style={{
              padding: '9px 12px', borderRadius: 8, border: 'none', cursor: 'pointer',
              fontWeight: 800, fontSize: 13, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
              background: side === 'SELL' ? '#dc2626' : 'transparent',
              color: side === 'SELL' ? '#ffffff' : 'var(--text-sub, #64748b)',
            }}
          >
            <TrendingDown size={14} /> {isMF ? 'REDEEM / SELL' : 'SELL'}
          </button>
        </div>

        {/* Quantity / Amount Input */}
        <div style={{ marginTop: 14 }}>
          <label style={{ display: 'block', fontSize: 12, fontWeight: 700, marginBottom: 6, color: 'var(--text-sub, #64748b)' }}>
            {isMF ? 'Investment Amount (₹)' : 'Quantity (Shares / Units)'}
          </label>
          {isMF ? (
            <input
              type="number"
              min="100"
              step="100"
              value={mfAmount}
              onChange={(e) => setMfAmount(e.target.value)}
              style={{
                width: '100%', padding: '10px 12px', borderRadius: 10,
                border: '1px solid var(--border, #cbd5e1)',
                background: 'var(--surface-page, #ffffff)', color: 'var(--text, #0f172a)',
                fontSize: 16, fontWeight: 700,
              }}
            />
          ) : (
            <input
              type="number"
              min="1"
              step="1"
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              style={{
                width: '100%', padding: '10px 12px', borderRadius: 10,
                border: '1px solid var(--border, #cbd5e1)',
                background: 'var(--surface-page, #ffffff)', color: 'var(--text, #0f172a)',
                fontSize: 16, fontWeight: 700,
              }}
            />
          )}
        </div>

        {/* Order Summary */}
        <div style={{
          marginTop: 14, padding: '12px 14px', borderRadius: 10,
          background: 'var(--surface-page, #f8fafc)', border: '1px solid var(--border, #e2e8f0)',
          display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5,
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span style={{ color: 'var(--text-sub, #64748b)' }}>Units / Shares</span>
            <b>{effectiveQty}</b>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span style={{ color: 'var(--text-sub, #64748b)' }}>Est. Order Total (incl. charges)</span>
            <b>₹{fmt2(totalEstimated)}</b>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', paddingTop: 6, borderTop: '1px solid var(--border, #e2e8f0)' }}>
            <span style={{ color: 'var(--text-sub, #64748b)' }}>Available TradePro Funds</span>
            <b style={{ color: walletBalance >= totalEstimated ? '#16a34a' : '#f59e0b' }}>₹{fmt2(walletBalance)}</b>
          </div>
        </div>

        {/* Action Buttons */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 9, marginTop: 16 }}>
          <button
            type="button"
            disabled={placing || unitPrice <= 0}
            onClick={() => submitOrder(false)}
            style={{
              width: '100%', padding: '11px 16px', borderRadius: 10, border: 'none',
              background: side === 'BUY' ? '#16a34a' : '#dc2626',
              color: '#ffffff', fontSize: 13.5, fontWeight: 800, cursor: 'pointer',
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8,
            }}
          >
            <Wallet size={15} />
            {placing ? 'Executing…' : side === 'BUY' ? 'Execute Instantly from Wallet' : 'Sell & Credit Wallet'}
          </button>

          {side === 'BUY' && (
            <button
              type="button"
              disabled={placing || unitPrice <= 0}
              onClick={() => submitOrder(true)}
              style={{
                width: '100%', padding: '11px 16px', borderRadius: 10,
                border: '1px solid #2563eb', background: 'rgba(37, 99, 235, 0.08)',
                color: '#2563eb', fontSize: 13.5, fontWeight: 800, cursor: 'pointer',
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8,
              }}
            >
              <CreditCard size={15} />
              Pay via UPI / Card / NetBanking
            </button>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 12, fontSize: 11, color: 'var(--text-sub, #64748b)' }}>
          <ShieldCheck size={13} style={{ color: '#16a34a' }} />
          Real-time order execution &amp; encrypted payment settlement
        </div>
      </div>
    </div>
  )
}
