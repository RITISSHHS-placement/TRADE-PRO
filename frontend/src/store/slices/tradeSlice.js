import { createSlice, createAsyncThunk } from '@reduxjs/toolkit'
import { tradeAPI, userAPI } from '../../services/api'
import { setUser } from './authSlice'
import toast from 'react-hot-toast'

export const fetchTrades = createAsyncThunk(
  'trades/fetchAll',
  async (_, { rejectWithValue }) => {
    try {
      const res = await tradeAPI.getMyTrades()
      return res.data.data
    } catch (err) {
      return rejectWithValue(err.response?.data?.message || 'Failed to fetch trades')
    }
  }
)

export const fetchPositions = createAsyncThunk(
  'trades/fetchPositions',
  async (_, { rejectWithValue }) => {
    try {
      const res = await tradeAPI.getMyPositions()
      return res.data.data
    } catch (err) {
      return rejectWithValue(err.response?.data?.message || 'Failed to fetch positions')
    }
  }
)

export const placeTrade = createAsyncThunk(
  'trades/place',
  async (payload, { dispatch, rejectWithValue }) => {
    try {
      const { awaitPayment = false, ...tradeBody } = payload || {}
      const res = await tradeAPI.placeTrade(tradeBody, { awaitPayment })
      userAPI.getProfile().then(r => {
        if (r.data?.data) dispatch(setUser(r.data.data))
      }).catch(() => {})
      return res.data.data
    } catch (err) {
      return rejectWithValue(err.response?.data?.message || 'Order failed')
    }
  }
)

export const cancelTrade = createAsyncThunk(
  'trades/cancel',
  async (tradeId, { rejectWithValue }) => {
    try {
      const res = await tradeAPI.cancelTrade(tradeId)
      return res.data.data
    } catch (err) {
      return rejectWithValue(err.response?.data?.message || 'Cancel failed')
    }
  }
)

const tradeSlice = createSlice({
  name: 'trades',
  initialState: {
    list: [],
    positions: [],
    loading: false,
    placing: false,
    error: null,
  },
  reducers: {
    clearError: (state) => { state.error = null },
  },
  extraReducers: (builder) => {
    builder
      .addCase(fetchTrades.pending, (state) => { state.loading = true })
      .addCase(fetchTrades.fulfilled, (state, action) => {
        state.loading = false
        state.list = action.payload || []
      })
      .addCase(fetchTrades.rejected, (state, action) => {
        state.loading = false
        state.error = action.payload
      })

      .addCase(fetchPositions.fulfilled, (state, action) => {
        state.positions = action.payload || []
      })

      .addCase(placeTrade.pending, (state) => { state.placing = true })
      .addCase(placeTrade.fulfilled, (state, action) => {
        state.placing = false
        if (action.payload) {
          state.list.unshift(action.payload)
          if (action.payload.status === 'PENDING') {
            state.positions.unshift(action.payload)
          }
        }
      })
      .addCase(placeTrade.rejected, (state, action) => {
        state.placing = false
        toast.error(action.payload || 'Order failed')
      })

      .addCase(cancelTrade.fulfilled, (state, action) => {
        if (action.payload) {
          const idx = state.list.findIndex(t => t.id === action.payload.id)
          if (idx !== -1) state.list[idx] = action.payload
          state.positions = state.positions.filter(t => t.id !== action.payload.id)
        }
        toast.success('Order cancelled')
      })
      .addCase(cancelTrade.rejected, (state, action) => {
        toast.error(action.payload || 'Cancel failed')
      })
  },
})

export const { clearError } = tradeSlice.actions
export default tradeSlice.reducer
