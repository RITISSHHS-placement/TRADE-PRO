import { useSelector, useDispatch } from 'react-redux'
import { useNavigate } from 'react-router-dom'
import { useEffect, useRef, useCallback } from 'react'
import { loginUser, logoutUser, registerUser, setUser } from '../store/slices/authSlice'
import { placeTrade, cancelTrade, fetchTrades, fetchPositions } from '../store/slices/tradeSlice'
import { setKillSwitchModal } from '../store/slices/uiSlice'
import { loadIndices, loadNifty50, loadGainers, loadLosers } from '../store/slices/marketSlice'
import { userAPI } from '../services/api'
import toast from 'react-hot-toast'

// ---- useAuth ----
export function useAuth() {
  const dispatch = useDispatch()
  const navigate = useNavigate()
  const { user, token, loading, error } = useSelector((state) => state.auth)

  const login = async (credentials) => {
    const result = await dispatch(loginUser(credentials))
    if (!result.error) navigate('/dashboard')
  }

  const register = async (data) => {
    const result = await dispatch(registerUser(data))
    if (!result.error) navigate('/dashboard')
  }

  const logout = async () => {
    await dispatch(logoutUser())
    navigate('/login')
  }

  return { user, token, loading, error, login, register, logout, isAuthenticated: !!user }
}

// ---- useTrades ----
export function useTrades() {
  const dispatch = useDispatch()
  const { list, positions, loading, placing } = useSelector((state) => state.trades)

  const loadTrades = useCallback(() => {
    return dispatch(fetchTrades())
  }, [dispatch])

  const loadPositions = useCallback(() => {
    return dispatch(fetchPositions())
  }, [dispatch])

  const place = useCallback((trade) => {
    return dispatch(placeTrade(trade)).unwrap()
  }, [dispatch])

  const cancel = useCallback((tradeId) => {
    return dispatch(cancelTrade(tradeId)).unwrap()
  }, [dispatch])

  return { trades: list, positions, loading, placing, loadTrades, loadPositions, place, cancel }
}

// ---- useKillSwitch ----
export function useKillSwitch() {
  const dispatch = useDispatch()
  const { killSwitchModal } = useSelector((state) => state.ui)

  const activate = async () => {
    try {
      const res = await userAPI.toggleKillSwitch(true)
      if (res.data?.data) dispatch(setUser(res.data.data))
      toast.error('Kill Switch ACTIVATED — All trading halted', { duration: 5000 })
      dispatch(setKillSwitchModal(false))
    } catch (e) {
      toast.error('Failed to activate kill switch')
    }
  }

  const deactivate = async () => {
    try {
      const res = await userAPI.toggleKillSwitch(false)
      if (res.data?.data) dispatch(setUser(res.data.data))
      toast.success('Kill switch deactivated — Trading re-enabled')
    } catch (e) {
      toast.error('Failed to deactivate kill switch')
    }
  }

  return {
    killSwitchModal,
    openModal: () => dispatch(setKillSwitchModal(true)),
    closeModal: () => dispatch(setKillSwitchModal(false)),
    activate,
    deactivate,
  }
}

// ---- useAutoLogout ----
export function useAutoLogout() {
  const dispatch = useDispatch()
  const { user } = useSelector((state) => state.auth)
  const navigate = useNavigate()
  const timerRef = useRef(null)

  const setupAutoLogout = useCallback(() => {
    const minutes = user?.autoLogoutTime || 30
    const timeoutMs = minutes * 60 * 1000

    const resetTimer = () => {
      if (timerRef.current) clearTimeout(timerRef.current)
      timerRef.current = setTimeout(() => {
        dispatch(logoutUser())
        navigate('/login')
        toast('Session expired — logged out automatically', { icon: '🔒' })
      }, timeoutMs)
    }

    resetTimer()
    const events = ['mousemove', 'keydown', 'click', 'scroll']
    events.forEach((evt) => window.addEventListener(evt, resetTimer, { passive: true }))

    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
      events.forEach((evt) => window.removeEventListener(evt, resetTimer))
    }
  }, [dispatch, navigate, user?.autoLogoutTime])

  return { setupAutoLogout }
}

// ---- useMarketData ----
export function useMarketData({ intervalMs = 60000 } = {}) {
  const dispatch = useDispatch()
  const { indices, stocks, gainers, losers, loading, lastUpdated, error } =
    useSelector((s) => s.market)

  const mountedRef = useRef(false)
  const timerRef   = useRef(null)

  const refresh = useCallback(() => {
    dispatch(loadIndices())
    dispatch(loadNifty50())
    dispatch(loadGainers())
    dispatch(loadLosers())
  }, [dispatch])

  useEffect(() => {
    if (mountedRef.current) return
    mountedRef.current = true

    dispatch(loadIndices())
    dispatch(loadNifty50())
    dispatch(loadGainers())
    dispatch(loadLosers())

    timerRef.current = setInterval(() => {
      dispatch(loadIndices())
      dispatch(loadNifty50())
    }, intervalMs)

    return () => clearInterval(timerRef.current)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const quotes = { ...indices, ...stocks }
  return { quotes, indices, stocks, gainers, losers, loading, lastUpdated, error, refresh }
}

// ---- GSAP Animation Hooks ----
export {
  useFadeIn,
  useSlideUp,
  useScaleIn,
} from './useGsapAnimation'

export {
  useScrollAnimation,
  useScrollStagger,
} from './useScrollTrigger'

export {
  useStagger,
  useHoverAnimation,
} from './useGsapTimeline'

export { useServerStatus } from './useServerStatus'
