import React, { useState, useEffect, useCallback } from 'react'
import { Shield, Smartphone, Monitor, Check, AlertTriangle } from 'lucide-react'
import { useSelector, useDispatch } from 'react-redux'
import { QRCodeSVG } from 'qrcode.react'
import { authAPI, userAPI } from '../services/api'
import { setUser } from '../store/slices/authSlice'
import { Button, Card, Toggle } from '../components/ui'
import toast from 'react-hot-toast'
import styles from './SecurityPage.module.css'

export default function SecurityPage() {
  const dispatch = useDispatch()
  const { user } = useSelector((s) => s.auth)
  const [totpSetup, setTotpSetup] = useState(null)
  const [totpCode, setTotpCode] = useState('')
  const [loadingTotp, setLoadingTotp] = useState(false)
  const [smsEnabled, setSmsEnabled] = useState(user?.smsOtpEnabled ?? true)

  // Real active sessions from backend
  const [sessions, setSessions] = useState([])
  const [loadingSessions, setLoadingSessions] = useState(true)

  // Change password state
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [savingPw, setSavingPw] = useState(false)

  const loadSessions = useCallback(async () => {
    setLoadingSessions(true)
    try {
      const res = await userAPI.getSessions()
      setSessions(res.data?.data || [])
    } catch (_) {
      setSessions([])
    } finally {
      setLoadingSessions(false)
    }
  }, [])

  useEffect(() => {
    loadSessions()
  }, [loadSessions])

  const handleSetupTotp = async () => {
    setLoadingTotp(true)
    try {
      const res = await authAPI.setupTotp()
      setTotpSetup(res.data.data)
      toast.success('Scan the QR code with your authenticator app')
    } catch (e) {
      toast.error('Failed to setup TOTP')
    } finally {
      setLoadingTotp(false)
    }
  }

  const handleVerifyTotp = async () => {
    if (!totpCode || totpCode.length !== 6) {
      toast.error('Enter the 6-digit code from your authenticator app')
      return
    }
    setLoadingTotp(true)
    try {
      const res = await authAPI.verifyTotp(totpCode)
      if (res.data.success) {
        dispatch(setUser({ ...user, totpEnabled: true }))
        toast.success('TOTP verified and enabled!')
        setTotpSetup(null)
        setTotpCode('')
      }
    } catch (e) {
      toast.error(e.response?.data?.message || 'Invalid TOTP code')
    } finally {
      setLoadingTotp(false)
    }
  }

  const handleRevokeSession = async (sessionId) => {
    try {
      await userAPI.revokeSession(sessionId)
      toast.success('Session revoked')
      setSessions((prev) => prev.filter((s) => s.id !== sessionId))
    } catch (e) {
      toast.error('Failed to revoke session')
    }
  }

  const handleChangePassword = async (e) => {
    e.preventDefault()
    if (!currentPassword || !newPassword) {
      toast.error('Please fill in current and new password')
      return
    }
    if (newPassword.length < 8) {
      toast.error('New password must be at least 8 characters')
      return
    }
    if (newPassword !== confirmPassword) {
      toast.error('New passwords do not match')
      return
    }
    setSavingPw(true)
    try {
      await authAPI.changePassword(currentPassword, newPassword)
      toast.success('Password updated successfully!')
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to update password')
    } finally {
      setSavingPw(false)
    }
  }

  return (
    <div className={styles.page}>
      <h1 className={styles.title}>Security</h1>
      <p className={styles.sub}>Manage authentication, devices, and session security.</p>

      <div className={styles.grid}>
        {/* 2FA STATUS */}
        <Card className={styles.card}>
          <div className={styles.cardHead}>
            <div className={styles.cardIcon} style={{ background: 'rgba(123,97,255,0.12)', color: '#a390ff' }}>
              <Shield size={20} />
            </div>
            <div>
              <div className={styles.cardTitle}>Two-Factor Authentication</div>
              <div className={styles.cardSub}>Add an extra layer of protection</div>
            </div>
          </div>

          <div className={styles.authMethods}>
            <div className={styles.method}>
              <div className={styles.methodInfo}>
                <div className={styles.methodName}>Email / SMS OTP</div>
                <div className={styles.methodDesc}>One-time password to {user?.email || user?.phone}</div>
              </div>
              <Toggle checked={smsEnabled} onChange={setSmsEnabled} />
            </div>

            <div className={styles.method}>
              <div className={styles.methodInfo}>
                <div className={styles.methodName}>Authenticator App (TOTP)</div>
                <div className={styles.methodDesc}>Google Authenticator, Authy, etc.</div>
              </div>
              {user?.totpEnabled ? (
                <div className={styles.enabledBadge}><Check size={12} /> Enabled</div>
              ) : (
                <Button size="sm" variant="secondary" loading={loadingTotp} onClick={handleSetupTotp}>
                  Set up
                </Button>
              )}
            </div>
          </div>

          {totpSetup && (
            <div className={styles.totpSetup}>
              <div className={styles.totpTitle}>Scan with your authenticator app</div>
              <div className={styles.qrPlaceholder}>
                <div className={styles.qrCode} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                  <div style={{ padding: 12, background: '#fff', borderRadius: 10 }}>
                    <QRCodeSVG value={totpSetup.qrCode || totpSetup.manualEntryKey} size={150} level="M" />
                  </div>
                  <div className={styles.qrSub}>or enter key manually:</div>
                  <div className={styles.secretKey}>{totpSetup.manualEntryKey}</div>
                </div>
              </div>
              <div className={styles.totpVerify}>
                <input
                  className={styles.codeInput}
                  placeholder="Enter 6-digit code"
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  maxLength={6}
                />
                <Button size="sm" loading={loadingTotp} onClick={handleVerifyTotp}>
                  Verify
                </Button>
              </div>
            </div>
          )}
        </Card>

        {/* KYC STATUS */}
        <Card className={styles.card}>
          <div className={styles.cardHead}>
            <div className={styles.cardIcon} style={{ background: 'rgba(0,208,132,0.12)', color: '#00d084' }}>
              <Check size={20} />
            </div>
            <div>
              <div className={styles.cardTitle}>KYC Verification</div>
              <div className={styles.cardSub}>Identity and face verification status</div>
            </div>
          </div>

          <div className={styles.kycGrid}>
            <div className={styles.kycItem}>
              <div className={styles.kycLabel}>KYC Status</div>
              <div className={`${styles.kycVal} ${styles[user?.kycStatus?.toLowerCase()]}`}>
                {user?.kycStatus || 'PENDING'}
              </div>
            </div>
            <div className={styles.kycItem}>
              <div className={styles.kycLabel}>Face Verified</div>
              <div className={styles.kycVal}>
                {user?.faceVerified ? (
                  <span style={{ color: 'var(--green)' }}>✓ Verified</span>
                ) : (
                  <span style={{ color: 'var(--amber)' }}>Pending</span>
                )}
              </div>
            </div>
          </div>

          {user?.kycStatus !== 'VERIFIED' && (
            <div className={styles.kycWarning}>
              <AlertTriangle size={14} />
              <span>Complete KYC to unlock full trading capabilities.</span>
            </div>
          )}
        </Card>

        {/* REAL ACTIVE SESSIONS */}
        <Card className={styles.card}>
          <div className={styles.cardHead}>
            <div className={styles.cardIcon} style={{ background: 'rgba(247,168,65,0.12)', color: '#f7a841' }}>
              <Monitor size={20} />
            </div>
            <div>
              <div className={styles.cardTitle}>Active Sessions</div>
              <div className={styles.cardSub}>Devices currently signed in</div>
            </div>
          </div>

          {loadingSessions ? (
            <div style={{ padding: 12, fontSize: 13, color: 'var(--text-muted, #8b949e)' }}>Loading active sessions…</div>
          ) : sessions.length === 0 ? (
            <div style={{ padding: 12, fontSize: 13, color: 'var(--text-muted, #8b949e)' }}>No active sessions found.</div>
          ) : (
            sessions.map((s) => {
              const isMobile = /mobile|android|iphone|ipad/i.test(s.userAgent || '')
              return (
                <div key={s.id} className={styles.sessionRow}>
                  <div className={styles.sessionIcon}>
                    {isMobile ? <Smartphone size={16} /> : <Monitor size={16} />}
                  </div>
                  <div className={styles.sessionInfo}>
                    <div className={styles.sessionName}>{s.deviceName || 'Web Browser'}</div>
                    <div className={styles.sessionMeta}>
                      {s.ipAddress || 'Unknown IP'} · {s.createdAt ? new Date(s.createdAt).toLocaleString('en-IN') : 'Active'}
                    </div>
                  </div>
                  {s.current ? (
                    <div className={styles.currentBadge}>Current</div>
                  ) : (
                    <button className={styles.revokeBtn} onClick={() => handleRevokeSession(s.id)}>
                      Revoke
                    </button>
                  )}
                </div>
              )
            })
          )}
        </Card>

        {/* CHANGE PASSWORD */}
        <Card className={styles.card}>
          <div className={styles.cardHead}>
            <div className={styles.cardIcon} style={{ background: 'rgba(255,77,106,0.12)', color: '#ff4d6a' }}>
              <Shield size={20} />
            </div>
            <div>
              <div className={styles.cardTitle}>Change Password</div>
              <div className={styles.cardSub}>BCrypt hashed, never stored in plaintext</div>
            </div>
          </div>
          <form className={styles.pwForm} onSubmit={handleChangePassword}>
            <input
              className={styles.pwInput}
              type="password"
              placeholder="Current password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
            />
            <input
              className={styles.pwInput}
              type="password"
              placeholder="New password (min 8 chars)"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
            <input
              className={styles.pwInput}
              type="password"
              placeholder="Confirm new password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
            />
            <Button type="submit" variant="secondary" fullWidth loading={savingPw}>
              Update Password
            </Button>
          </form>
        </Card>
      </div>
    </div>
  )
}
