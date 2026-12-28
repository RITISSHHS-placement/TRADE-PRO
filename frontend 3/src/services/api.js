import axios from 'axios'

let _store
export const injectStore = (s) => { _store = s }
const getStore = () => _store

let _logoutUser, _refreshToken
export const injectActions = (logoutFn, refreshFn) => {
  _logoutUser = logoutFn
  _refreshToken = refreshFn
}

const BASE_URL = import.meta.env.VITE_API_URL || '/backend'

const api = axios.create({
  baseURL: BASE_URL,
  timeout: 30000,
  headers: { 'Content-Type': 'application/json' },
  withCredentials: true,
})

api.interceptors.request.use((config) => {
  try {
    const token = localStorage.getItem('tp-token')
    if (token && token !== 'cookie') {
      config.headers.Authorization = `Bearer ${token}`
    }
  } catch (_) {}
  return config
})

const SKIP_REFRESH_URLS = [
  '/auth/refresh',
  '/auth/login',
  '/auth/register',
  '/auth/otp-login',
  '/auth/login-with-otp',
  '/auth/verify-credentials',
]

let isRefreshing = false
let failedQueue = []

const processQueue = (error, token = null) => {
  failedQueue.forEach((prom) => {
    if (error) prom.reject(error)
    else prom.resolve(token)
  })
  failedQueue = []
}

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config || {}
    const reqUrl = originalRequest.url || ''
    const shouldSkip = SKIP_REFRESH_URLS.some((u) => reqUrl.includes(u))

    if (error.response?.status === 401 && !originalRequest._retry && !shouldSkip) {
      if (isRefreshing) {
        return new Promise((resolve, reject) => {
          failedQueue.push({ resolve, reject })
        })
          .then(() => api(originalRequest))
          .catch((err) => Promise.reject(err))
      }

      originalRequest._retry = true
      isRefreshing = true

      try {
        await getStore().dispatch(_refreshToken()).unwrap()
        processQueue(null, null)
        return api(originalRequest)
      } catch (refreshError) {
        processQueue(refreshError, null)
        getStore().dispatch(_logoutUser())
        return Promise.reject(refreshError)
      } finally {
        isRefreshing = false
      }
    }

    return Promise.reject(error)
  }
)

// ---- Auth API ----
export const authAPI = {
  register: (data) => api.post('/auth/register', data),
  login: (data) => api.post('/auth/login', data),
  logout: () => api.post('/auth/logout'),
  refresh: () => api.post('/auth/refresh'),
  setupTotp: () => api.post('/auth/setup-totp'),
  verifyTotp: (token) => api.post('/auth/verify-totp', { token }),
  changePassword: (currentPassword, newPassword) =>
    api.post('/auth/change-password', { currentPassword, newPassword }),
  sendOtp: (email) => api.post('/auth/send-otp', { email }),
  verifyOtp: (email, otp) => api.post('/auth/verify-otp', { email, otp }),
  verifyCredentials: (email, password) => api.post('/auth/verify-credentials', { email, password }, {
    validateStatus: (status) => status < 500,
  }),
  loginWithOtp: (email, password, otp) => api.post('/auth/login-with-otp', { email, password, otp }),
  otpLogin: (email, otp) => api.post('/auth/otp-login', { email, otp }),
  resendOtp: (email) => api.post('/auth/resend-otp', { email }),
}

// ---- Trade API ----
export const tradeAPI = {
  placeTrade: (trade, { awaitPayment = false } = {}) =>
    api.post(`/trades/place${awaitPayment ? '?awaitPayment=true' : ''}`, trade),
  getMyTrades: () => api.get('/trades/my'),
  getMyPositions: () => api.get('/trades/positions'),
  cancelTrade: (tradeId) => api.delete(`/trades/${tradeId}/cancel`),
  getTotalPnl: () => api.get('/trades/pnl'),
}

// ---- Payment API ----
export const paymentAPI = {
  verify: (tradeId, paymentReference) =>
    api.post('/payments/verify', { tradeId: Number(tradeId), paymentReference }),
  createOrder: (data) => api.post('/payments/create-order', data),
  verifyRazorpay: ({ razorpayOrderId, razorpayPaymentId, razorpaySignature, tradeId }) =>
    api.post('/payments/verify', {
      razorpayOrderId,
      razorpayPaymentId,
      razorpaySignature,
      ...(tradeId ? { tradeId: Number(tradeId) } : {}),
    }),
}

// ---- User API ----
export const userAPI = {
  getProfile: () => api.get('/users/profile'),
  addFunds: (amount) => api.post(`/users/funds/add?amount=${encodeURIComponent(amount)}`),
  withdrawFunds: (amount) => api.post(`/users/funds/withdraw?amount=${encodeURIComponent(amount)}`),
  getSessions: () => api.get('/users/sessions'),
  revokeSession: (sessionId) => api.delete(`/users/sessions/${sessionId}`),
  toggleKillSwitch: (activate) =>
    api.post(`/users/kill-switch?activate=${activate}`),
  updateRiskProfile: (profile) =>
    api.put(`/users/risk-profile?profile=${profile}`),
  updateAutoLogout: (minutes) =>
    api.put(`/users/auto-logout?minutes=${minutes}`),
  toggleNudges: (enabled) =>
    api.put(`/users/nudges?enabled=${enabled}`),
}

export default api
