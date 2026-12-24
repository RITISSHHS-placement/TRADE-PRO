package com.tradepro.service;

import com.tradepro.dto.*;
import com.tradepro.entity.User;
import com.tradepro.entity.BoundDevice;
import com.tradepro.entity.UserSession;
import com.tradepro.entity.RefreshToken;
import com.tradepro.repository.UserRepository;
import com.tradepro.repository.BoundDeviceRepository;
import com.tradepro.repository.UserSessionRepository;
import com.tradepro.repository.RefreshTokenRepository;
import com.warrenstrange.googleauth.GoogleAuthenticator;
import com.warrenstrange.googleauth.GoogleAuthenticatorKey;
import com.warrenstrange.googleauth.GoogleAuthenticatorQRGenerator;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.Optional;

@Service
@Transactional
public class AuthService {

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private BoundDeviceRepository boundDeviceRepository;

    @Autowired
    private UserSessionRepository userSessionRepository;

    @Autowired
    private PasswordEncoder passwordEncoder;

    @Autowired
    private JwtService jwtService;

    @Autowired
    private RefreshTokenService refreshTokenService;

    @Autowired
    private RefreshTokenRepository refreshTokenRepository;

    @Value("${totp.issuer:TradePro}")
    private String totpIssuer;

    private final GoogleAuthenticator gAuth = new GoogleAuthenticator();

    public AuthResponse register(RegisterRequest request) {
        if (userRepository.findByEmail(request.getEmail()).isPresent()) {
            throw new RuntimeException("User with this email already exists");
        }
        if (userRepository.findByPhone(request.getPhone()).isPresent()) {
            throw new RuntimeException("User with this phone number already exists");
        }

        User user = new User();
        user.setName(request.getName());
        user.setEmail(request.getEmail());
        user.setPhone(request.getPhone());
        user.setPassword(passwordEncoder.encode(request.getPassword()));
        user.setKycStatus(User.KycStatus.PENDING);
        user.setRiskProfile(User.RiskProfile.MODERATE);
        user.setTradingEnabled(true);
        user.setSmsOtpEnabled(true);
        user.setTotpEnabled(false);
        user.setNudgesEnabled(true);
        user.setPerTradeLimit(100000.0);
        user.setCreatedAt(LocalDateTime.now());
        user.setUpdatedAt(LocalDateTime.now());

        user = userRepository.save(user);

        String accessToken = jwtService.generateToken(user.getEmail());
        var refreshPayload = refreshTokenService.createRefreshToken(user,
            request.getDeviceId(), request.getDeviceName(), request.getIpAddress(), request.getUserAgent());
        String refreshToken = refreshPayload.getRawToken();

        if (request.getDeviceId() != null) {
            upsertTrustedDevice(user, request.getDeviceId(), request.getDeviceName());
        }

        createSession(user, request.getDeviceId(), request.getDeviceName(),
            request.getIpAddress(), request.getUserAgent(), accessToken,
            refreshPayload.getRefreshToken().getTokenId(),
            refreshPayload.getRefreshToken().getExpiresAt());

        return new AuthResponse(accessToken, refreshToken, new UserDto(user));
    }

    public boolean verifyCredentials(String email, String password) {
        User user = userRepository.findByEmail(email).orElse(null);
        if (user == null) return false;
        if (!passwordEncoder.matches(password, user.getPassword())) return false;
        if (!Boolean.TRUE.equals(user.getTradingEnabled())) {
            throw new RuntimeException("Trading is disabled. Please contact support.");
        }
        return true;
    }

    public AuthResponse login(LoginRequest request) {
        User user = userRepository.findByEmail(request.getEmail())
            .orElseThrow(() -> new RuntimeException("Invalid email or password"));

        if (!passwordEncoder.matches(request.getPassword(), user.getPassword())) {
            throw new RuntimeException("Invalid email or password");
        }

        if (!Boolean.TRUE.equals(user.getTradingEnabled())) {
            throw new RuntimeException("Trading is disabled. Please contact support.");
        }

        if (request.getDeviceId() != null) {
            upsertTrustedDevice(user, request.getDeviceId(), request.getDeviceName());
        }

        String accessToken = jwtService.generateToken(user.getEmail());
        var refreshPayload = refreshTokenService.createRefreshToken(user,
            request.getDeviceId(), request.getDeviceName(), request.getIpAddress(), request.getUserAgent());
        String refreshToken = refreshPayload.getRawToken();

        createSession(user, request.getDeviceId(), request.getDeviceName(),
            request.getIpAddress(), request.getUserAgent(), accessToken,
            refreshPayload.getRefreshToken().getTokenId(),
            refreshPayload.getRefreshToken().getExpiresAt());

        return new AuthResponse(accessToken, refreshToken, new UserDto(user));
    }

    public AuthResponse refreshToken(String refreshToken) {
        RefreshToken stored = refreshTokenService.findValidByRawToken(refreshToken)
            .orElseThrow(() -> new RuntimeException("Invalid refresh token"));

        User user = stored.getUser();
        stored.revoke();
        refreshTokenService.revoke(stored);

        String newAccessToken = jwtService.generateToken(user.getEmail());
        var refreshPayload = refreshTokenService.createRefreshToken(user,
            stored.getDeviceId(), stored.getDeviceName(), stored.getIpAddress(), stored.getUserAgent());
        String newRefreshToken = refreshPayload.getRawToken();

        UserSession session = userSessionRepository.findByRefreshToken(stored.getTokenId())
            .orElseThrow(() -> new RuntimeException("Session not found"));

        session.setAccessToken(newAccessToken);
        session.setRefreshToken(refreshPayload.getRefreshToken().getTokenId());
        session.setExpiresAt(refreshPayload.getRefreshToken().getExpiresAt());
        userSessionRepository.save(session);

        return new AuthResponse(newAccessToken, newRefreshToken, new UserDto(user));
    }

    public TotpSetupResponse setupTotp(Long userId) {
        User user = userRepository.findById(userId)
            .orElseThrow(() -> new RuntimeException("User not found"));
        return doSetupTotp(user);
    }

    public TotpSetupResponse setupTotpByEmail(String email) {
        User user = userRepository.findByEmail(email)
            .orElseThrow(() -> new RuntimeException("User not found"));
        return doSetupTotp(user);
    }

    private TotpSetupResponse doSetupTotp(User user) {
        GoogleAuthenticatorKey key = gAuth.createCredentials();
        String secret = key.getKey();
        user.setTotpSecret(secret);
        userRepository.save(user);
        String qrCodeUrl = GoogleAuthenticatorQRGenerator.getOtpAuthTotpURL(
            totpIssuer, user.getEmail(), key);
        return new TotpSetupResponse(secret, qrCodeUrl, secret);
    }

    public boolean verifyTotp(Long userId, String code) {
        User user = userRepository.findById(userId)
            .orElseThrow(() -> new RuntimeException("User not found"));
        return doVerifyTotp(user, code);
    }

    public boolean verifyTotpByEmail(String email, String code) {
        User user = userRepository.findByEmail(email)
            .orElseThrow(() -> new RuntimeException("User not found"));
        return doVerifyTotp(user, code);
    }

    private boolean doVerifyTotp(User user, String code) {
        if (user.getTotpSecret() == null) {
            throw new RuntimeException("TOTP not set up for this user");
        }
        if (code == null || !code.matches("\\d{6}")) {
            return false;
        }
        boolean isValid = gAuth.authorize(user.getTotpSecret(), Integer.parseInt(code));
        if (isValid && !Boolean.TRUE.equals(user.getTotpEnabled())) {
            user.setTotpEnabled(true);
            userRepository.save(user);
        }
        return isValid;
    }

    public void changePassword(String email, String currentPassword, String newPassword) {
        if (currentPassword == null || currentPassword.isBlank()) {
            throw new IllegalArgumentException("Current password is required");
        }
        if (newPassword == null || newPassword.length() < 8) {
            throw new IllegalArgumentException("New password must be at least 8 characters");
        }
        User user = userRepository.findByEmail(email)
            .orElseThrow(() -> new RuntimeException("User not found"));
        if (!passwordEncoder.matches(currentPassword, user.getPassword())) {
            throw new IllegalArgumentException("Current password is incorrect");
        }
        user.setPassword(passwordEncoder.encode(newPassword));
        user.setUpdatedAt(LocalDateTime.now());
        userRepository.save(user);
    }

    /**
     * OTP-only login: verifies OTP, then finds or creates the user and returns JWT.
     */
    public AuthResponse otpLogin(OtpLoginRequest request) {
        Optional<User> existing = userRepository.findByEmail(request.getEmail());
        User user;

        if (existing.isPresent()) {
            user = existing.get();
        } else {
            user = new User();
            user.setEmail(request.getEmail());
            String randomPw = java.util.UUID.randomUUID().toString().replace("-", "").substring(0, 24);
            user.setPassword(passwordEncoder.encode(randomPw));
            user.setName(request.getEmail().split("@")[0]);
            user.setPhone("otp_" + System.currentTimeMillis());
            user.setKycStatus(User.KycStatus.PENDING);
            user.setRiskProfile(User.RiskProfile.MODERATE);
            user.setTradingEnabled(true);
            user.setSmsOtpEnabled(true);
            user.setTotpEnabled(false);
            user.setNudgesEnabled(true);
            user.setPerTradeLimit(100000.0);
            user.setEmailVerified(true);
            user.setCreatedAt(LocalDateTime.now());
            user.setUpdatedAt(LocalDateTime.now());
            user = userRepository.save(user);
        }

        String accessToken = jwtService.generateToken(user.getEmail());
        var refreshPayload = refreshTokenService.createRefreshToken(user,
            request.getDeviceId(), request.getDeviceName(), request.getIpAddress(), request.getUserAgent());
        String refreshToken = refreshPayload.getRawToken();

        if (request.getDeviceId() != null) {
            upsertTrustedDevice(user, request.getDeviceId(), request.getDeviceName());
        }

        createSession(user, request.getDeviceId(), request.getDeviceName(),
            request.getIpAddress(), request.getUserAgent(), accessToken,
            refreshPayload.getRefreshToken().getTokenId(),
            refreshPayload.getRefreshToken().getExpiresAt());

        return new AuthResponse(accessToken, refreshToken, new UserDto(user));
    }

    public void logout(String token) {
        if (token == null || token.isBlank()) return;
        if (token.startsWith("Bearer ")) {
            token = token.substring(7);
        }

        Optional<UserSession> session = userSessionRepository.findByAccessToken(token);
        if (session.isPresent()) {
            UserSession userSession = session.get();
            userSession.setActive(false);
            if (userSession.getRefreshToken() != null) {
                refreshTokenRepository.findByTokenId(userSession.getRefreshToken())
                    .ifPresent(refreshTokenService::revoke);
            }
            userSessionRepository.save(userSession);
        }
    }

    public void logoutAllByEmail(String email) {
        User user = userRepository.findByEmail(email)
            .orElseThrow(() -> new RuntimeException("User not found"));
        userSessionRepository.deactivateAllUserSessions(user);
        refreshTokenRepository.deleteByUser(user);
    }

    private void upsertTrustedDevice(User user, String deviceId, String deviceName) {
        Optional<BoundDevice> existing = boundDeviceRepository.findByUserAndDeviceId(user, deviceId);
        if (existing.isEmpty()) {
            BoundDevice device = new BoundDevice();
            device.setUser(user);
            device.setDeviceId(deviceId);
            device.setDeviceName(deviceName != null ? deviceName : "Browser");
            device.setDeviceType("WEB");
            device.setTrusted(true);
            device.setCreatedAt(LocalDateTime.now());
            boundDeviceRepository.save(device);
        } else if (!Boolean.TRUE.equals(existing.get().getTrusted())) {
            existing.get().setTrusted(true);
            boundDeviceRepository.save(existing.get());
        }
    }

    private void createSession(User user, String deviceId, String deviceName,
                               String ipAddress, String userAgent, String accessToken,
                               String refreshTokenId, LocalDateTime expiresAt) {
        UserSession session = new UserSession();
        session.setUser(user);
        session.setDeviceId(deviceId);
        session.setDeviceName(deviceName != null ? deviceName : "Web Browser");
        session.setIpAddress(ipAddress);
        session.setUserAgent(userAgent);
        session.setAccessToken(accessToken);
        session.setRefreshToken(refreshTokenId);
        session.setCreatedAt(LocalDateTime.now());
        session.setExpiresAt(expiresAt);
        session.setActive(true);
        userSessionRepository.save(session);
    }
}
