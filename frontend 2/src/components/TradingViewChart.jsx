import React, { useEffect, useRef, memo } from 'react'
import { createChart } from 'lightweight-charts'

/**
 * TradingView-style candlestick chart using lightweight-charts.
 * Strictly renders real OHLCV data — never fabricates or simulates candles.
 */
function TradingViewChart({
  data = [],
  height = 400,
  theme = 'light',
  showVolume = true,
  showSMA = true,
  loading = false,
  onRetry = null,
  onCrosshairMove,
}) {
  const chartContainerRef = useRef(null)
  const chartRef = useRef(null)

  const calculateSMA = (rows, period) => {
    const sma = []
    for (let i = period - 1; i < rows.length; i++) {
      let sum = 0
      for (let j = 0; j < period; j++) sum += rows[i - j].close
      sma.push({ time: rows[i].time, value: sum / period })
    }
    return sma
  }

  useEffect(() => {
    if (!chartContainerRef.current || !data || data.length === 0) return

    const isDark = theme === 'dark'
    const isIntraday = typeof data[0]?.time === 'number'

    const chart = createChart(chartContainerRef.current, {
      width: chartContainerRef.current.clientWidth,
      height,
      layout: {
        background: { color: isDark ? '#161b22' : '#ffffff' },
        textColor: isDark ? '#8b949e' : '#5f6368',
        fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif",
      },
      grid: {
        vertLines: { color: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.04)' },
        horzLines: { color: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.04)' },
      },
      crosshair: {
        mode: 0,
        vertLine: {
          color: isDark ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.2)',
          width: 1,
          style: 2,
          labelBackgroundColor: isDark ? '#21262d' : '#f6f8fa',
        },
        horzLine: {
          color: isDark ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.2)',
          width: 1,
          style: 2,
          labelBackgroundColor: isDark ? '#21262d' : '#f6f8fa',
        },
      },
      rightPriceScale: {
        borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.1)',
        scaleMargins: { top: 0.1, bottom: showVolume ? 0.25 : 0.1 },
      },
      timeScale: {
        borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.1)',
        timeVisible: isIntraday,
      },
    })

    chartRef.current = chart

    const candleSeries = chart.addCandlestickSeries({
      upColor: '#22c55e',
      downColor: '#ef4444',
      borderDownColor: '#ef4444',
      borderUpColor: '#22c55e',
      wickDownColor: '#ef4444',
      wickUpColor: '#22c55e',
    })
    candleSeries.setData(data)

    if (showVolume) {
      const volumeSeries = chart.addHistogramSeries({
        color: '#26a69a',
        priceFormat: { type: 'volume' },
        priceScaleId: '',
      })
      volumeSeries.priceScale().applyOptions({
        scaleMargins: { top: 0.8, bottom: 0 },
      })
      volumeSeries.setData(
        data.map(d => ({
          time: d.time,
          value: d.volume || 0,
          color: d.close >= d.open ? 'rgba(34,197,94,0.3)' : 'rgba(239,68,68,0.3)',
        }))
      )
    }

    if (showSMA && data.length > 20) {
      const sma20 = calculateSMA(data, 20)
      if (sma20.length > 0) {
        const sma20Series = chart.addLineSeries({
          color: '#f59e0b',
          lineWidth: 1.5,
          priceLineVisible: false,
          lastValueVisible: false,
        })
        sma20Series.setData(sma20)
      }
      if (data.length > 50) {
        const sma50 = calculateSMA(data, 50)
        if (sma50.length > 0) {
          const sma50Series = chart.addLineSeries({
            color: '#8b5cf6',
            lineWidth: 1.5,
            priceLineVisible: false,
            lastValueVisible: false,
          })
          sma50Series.setData(sma50)
        }
      }
    }

    if (onCrosshairMove) {
      chart.subscribeCrosshairMove((param) => {
        if (param.time && param.seriesData) {
          const d = param.seriesData.get(candleSeries)
          if (d) {
            onCrosshairMove({
              time: param.time,
              open: d.open,
              high: d.high,
              low: d.low,
              close: d.close,
            })
          }
        }
      })
    }

    chart.timeScale().fitContent()

    const handleResize = () => {
      if (chartContainerRef.current) {
        chart.applyOptions({ width: chartContainerRef.current.clientWidth })
      }
    }
    window.addEventListener('resize', handleResize)

    return () => {
      window.removeEventListener('resize', handleResize)
      chart.remove()
    }
  }, [data, height, theme, showVolume, showSMA]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!data || data.length === 0) {
    const isDark = theme === 'dark'
    return (
      <div
        style={{
          width: '100%',
          height,
          borderRadius: 8,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: isDark ? '#161b22' : '#f8f9fa',
          color: isDark ? '#8b949e' : '#5f6368',
          fontSize: 13,
          fontWeight: 500,
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, textAlign: 'center', padding: '0 16px' }}>
          <span>{loading ? 'Loading live OHLCV market data…' : 'Live OHLCV data unavailable for this symbol right now.'}</span>
          {!loading && onRetry && (
            <button
              type="button"
              onClick={onRetry}
              style={{
                padding: '6px 14px',
                borderRadius: 6,
                border: `1px solid ${isDark ? '#30363d' : '#d1d5db'}`,
                background: isDark ? '#21262d' : '#ffffff',
                color: isDark ? '#e6edf3' : '#111827',
                fontSize: 12,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Retry live data
            </button>
          )}
        </div>
      </div>
    )
  }

  return (
    <div
      ref={chartContainerRef}
      style={{ width: '100%', borderRadius: '8px', overflow: 'hidden' }}
    />
  )
}

export default memo(TradingViewChart)
