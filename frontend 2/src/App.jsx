import React, { Suspense, lazy } from 'react'
import { Provider, useSelector } from 'react-redux'
import { Routes, Route, Navigate } from 'react-router-dom'
import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { store } from './store'
import { useMarketData } from './hooks'
import { startKeepAlive } from './services/keepAlive'

import LandingPage     from './pages/LandingPage'
import LoginPage       from './pages/LoginPage'
import RegisterPage    from './pages/RegisterPage'
import VerifyOtpPage   from './pages/VerifyOtpPage'
import DashboardLayout from './components/layout/DashboardLayout'

const DashboardPage       = lazy(() => import('./pages/DashboardPage'))
const TradePage           = lazy(() => import('./pages/TradePage'))
const MarketPage          = lazy(() => import('./pages/MarketPage'))
const MutualFundsPage     = lazy(() => import('./pages/MutualFundsPage'))
const PortfolioPage       = lazy(() => import('./pages/PortfolioPage'))
const SecurityPage        = lazy(() => import('./pages/SecurityPage'))
const SettingsPage        = lazy(() => import('./pages/SettingsPage'))
const PricingPage         = lazy(() => import('./pages/PricingPage'))
const WatchlistPage       = lazy(() => import('./pages/WatchlistPage'))
const NotFoundPage        = lazy(() => import('./pages/NotFoundPage'))
const ScreenerLandingPage = lazy(() => import('./pages/ScreenerLandingPage'))
const ScreenerPage        = lazy(() => import('./pages/ScreenerPage'))
const DigitalGoldPage     = lazy(() => import('./pages/DigitalGoldPage'))
const InvestPage          = lazy(() => import('./pages/InvestPage'))
const NewsPage            = lazy(() => import('./pages/NewsPage'))
const RevenueRecoveryPage = lazy(() => import('./pages/RevenueRecoveryPage'))
const SmallcasesPage      = lazy(() => import('./pages/SmallcasesPage'))
const IPOWatchPage        = lazy(() => import('./pages/IPOWatchPage'))
const MutualScreenerPage  = lazy(() => import('./pages/MutualScreenerPage'))
const PaymentPage         = lazy(() => import('./pages/PaymentPage'))
const CryptoTradePage     = lazy(() => import('./pages/CryptoTradePage'))
const PriceAlertsPage     = lazy(() => import('./pages/PriceAlertsPage'))
const CryptoPortfolioPage = lazy(() => import('./pages/CryptoPortfolioPage'))

gsap.registerPlugin(ScrollTrigger)

if (typeof window !== 'undefined') startKeepAlive()

function PageLoader() {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '60vh', color: 'var(--text-secondary, #5f6368)', fontSize: 14 }}>
      Loading…
    </div>
  )
}

function PrivateRoute({ children }) {
  const user = useSelector((s) => s.auth.user)
  return user ? children : <Navigate to="/login" replace />
}

function AppShell() {
  const { indices } = useMarketData()

  return (
    <Suspense fallback={<PageLoader />}>
      <Routes>
        {/* Public */}
        <Route path="/"           element={<LandingPage indices={indices} />} />
        <Route path="/login"      element={<LoginPage />} />
        <Route path="/register"   element={<RegisterPage />} />
        <Route path="/verify-otp" element={<VerifyOtpPage />} />

        {/* Protected dashboard */}
        <Route
          path="/dashboard"
          element={
            <PrivateRoute>
              <DashboardLayout />
            </PrivateRoute>
          }
        >
          <Route index                    element={<DashboardPage />} />
          <Route path="trade"             element={<TradePage />} />
          <Route path="invest"            element={<InvestPage />} />
          <Route path="market"            element={<MarketPage />} />
          <Route path="screener"          element={<ScreenerPage />} />
          <Route path="news"              element={<NewsPage />} />
          <Route path="us-stocks"         element={<MarketPage defaultTab="us" />} />
          <Route path="gold"              element={<MarketPage defaultTab="gold" />} />
          <Route path="mf"                element={<MutualFundsPage />} />
          <Route path="portfolio"         element={<PortfolioPage />} />
          <Route path="security"          element={<SecurityPage />} />
          <Route path="settings"          element={<SettingsPage />} />
          <Route path="pricing"           element={<PricingPage />} />
          <Route path="watchlist"         element={<WatchlistPage />} />
          <Route path="screener-landing"  element={<ScreenerLandingPage />} />
          <Route path="digital-gold"      element={<DigitalGoldPage />} />
          <Route path="revenue-recovery"  element={<RevenueRecoveryPage />} />
          <Route path="smallcases"        element={<SmallcasesPage />} />
          <Route path="ipo-watch"         element={<IPOWatchPage />} />
          <Route path="mf-screener"       element={<MutualScreenerPage />} />
          <Route path="payment"           element={<PaymentPage />} />
          <Route path="crypto"            element={<CryptoTradePage />} />
          <Route path="price-alerts"      element={<PriceAlertsPage />} />
          <Route path="crypto-portfolio"  element={<CryptoPortfolioPage />} />
        </Route>

        {/* Fallback */}
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </Suspense>
  )
}

export default function App() {
  return (
    <Provider store={store}>
      <AppShell />
    </Provider>
  )
}
