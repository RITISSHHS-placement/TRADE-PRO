package com.tradepro.service;

import com.tradepro.dto.UserDto;
import com.tradepro.entity.User;
import com.tradepro.entity.UserSession;
import com.tradepro.repository.RefreshTokenRepository;
import com.tradepro.repository.UserRepository;
import com.tradepro.repository.UserSessionRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

@Service
@Transactional
public class UserService {

    private final UserRepository userRepository;
    private final UserSessionRepository userSessionRepository;
    private final RefreshTokenRepository refreshTokenRepository;
    private final RefreshTokenService refreshTokenService;

    public UserService(UserRepository userRepository,
                       UserSessionRepository userSessionRepository,
                       RefreshTokenRepository refreshTokenRepository,
                       RefreshTokenService refreshTokenService) {
        this.userRepository = userRepository;
        this.userSessionRepository = userSessionRepository;
        this.refreshTokenRepository = refreshTokenRepository;
        this.refreshTokenService = refreshTokenService;
    }

    public UserDto getProfile(String email) {
        User user = userRepository.findByEmail(email)
            .orElseThrow(() -> new RuntimeException("User not found"));
        return new UserDto(user);
    }

    public List<Map<String, Object>> getActiveSessions(String email, String currentAccessToken) {
        User user = userRepository.findByEmail(email)
            .orElseThrow(() -> new RuntimeException("User not found"));
        return userSessionRepository.findByUserAndActive(user, true).stream().map(s -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("id", s.getId());
            m.put("deviceName", s.getDeviceName() != null ? s.getDeviceName() : "Web Browser");
            m.put("ipAddress", s.getIpAddress() != null ? s.getIpAddress() : "Unknown");
            m.put("userAgent", s.getUserAgent() != null ? s.getUserAgent() : "");
            m.put("createdAt", s.getCreatedAt());
            m.put("expiresAt", s.getExpiresAt());
            m.put("current", currentAccessToken != null && currentAccessToken.equals(s.getAccessToken()));
            return m;
        }).collect(Collectors.toList());
    }

    public void revokeSession(String email, Long sessionId) {
        User user = userRepository.findByEmail(email)
            .orElseThrow(() -> new RuntimeException("User not found"));
        UserSession session = userSessionRepository.findById(sessionId)
            .orElseThrow(() -> new RuntimeException("Session not found"));
        if (!session.getUser().getId().equals(user.getId())) {
            throw new SecurityException("Access denied");
        }
        session.setActive(false);
        if (session.getRefreshToken() != null) {
            refreshTokenRepository.findByTokenId(session.getRefreshToken())
                .ifPresent(refreshTokenService::revoke);
        }
        userSessionRepository.save(session);
    }

    // ── Email-based methods (IDOR-safe) ──────────────────────────

    public UserDto toggleKillSwitchByEmail(String email, boolean activate) {
        User user = userRepository.findByEmail(email)
            .orElseThrow(() -> new RuntimeException("User not found"));
        user.setKillSwitchActive(activate);
        if (activate) {
            user.setTradingEnabled(false);
            userSessionRepository.deactivateAllUserSessions(user);
        } else {
            user.setTradingEnabled(true);
        }
        return new UserDto(userRepository.save(user));
    }

    public UserDto updateRiskProfileByEmail(String email, User.RiskProfile profile) {
        User user = userRepository.findByEmail(email)
            .orElseThrow(() -> new RuntimeException("User not found"));
        user.setRiskProfile(profile);
        return new UserDto(userRepository.save(user));
    }

    public UserDto updateAutoLogoutByEmail(String email, Integer minutes) {
        User user = userRepository.findByEmail(email)
            .orElseThrow(() -> new RuntimeException("User not found"));
        user.setAutoLogoutTime(minutes);
        return new UserDto(userRepository.save(user));
    }

    public UserDto addFundsByEmail(String email, double amount) {
        if (Double.isNaN(amount) || Double.isInfinite(amount) || amount <= 0) {
            throw new IllegalArgumentException("Amount must be greater than zero");
        }
        if (amount > 10_000_000.0) {
            throw new IllegalArgumentException("Maximum single deposit is ₹1,00,00,000");
        }
        User user = userRepository.findByEmail(email)
            .orElseThrow(() -> new RuntimeException("User not found"));
        double current = user.getWalletBalance() != null ? user.getWalletBalance() : 0.0;
        user.setWalletBalance(Math.round((current + amount) * 100.0) / 100.0);
        user.setUpdatedAt(java.time.LocalDateTime.now());
        return new UserDto(userRepository.save(user));
    }

    public UserDto withdrawFundsByEmail(String email, double amount) {
        if (Double.isNaN(amount) || Double.isInfinite(amount) || amount <= 0) {
            throw new IllegalArgumentException("Amount must be greater than zero");
        }
        User user = userRepository.findByEmail(email)
            .orElseThrow(() -> new RuntimeException("User not found"));
        double current = user.getWalletBalance() != null ? user.getWalletBalance() : 0.0;
        if (amount > current) {
            throw new IllegalArgumentException("Insufficient available funds");
        }
        user.setWalletBalance(Math.round((current - amount) * 100.0) / 100.0);
        user.setUpdatedAt(java.time.LocalDateTime.now());
        return new UserDto(userRepository.save(user));
    }

    public UserDto toggleNudgesByEmail(String email, boolean enabled) {
        User user = userRepository.findByEmail(email)
            .orElseThrow(() -> new RuntimeException("User not found"));
        user.setNudgesEnabled(enabled);
        return new UserDto(userRepository.save(user));
    }

    // ── Legacy userId-based methods ──

    public UserDto toggleKillSwitch(Long userId, boolean activate) {
        User user = userRepository.findById(userId)
            .orElseThrow(() -> new RuntimeException("User not found"));
        return toggleKillSwitchByEmail(user.getEmail(), activate);
    }

    public UserDto updateRiskProfile(Long userId, User.RiskProfile profile) {
        User user = userRepository.findById(userId)
            .orElseThrow(() -> new RuntimeException("User not found"));
        return updateRiskProfileByEmail(user.getEmail(), profile);
    }

    public UserDto updateAutoLogout(Long userId, Integer minutes) {
        User user = userRepository.findById(userId)
            .orElseThrow(() -> new RuntimeException("User not found"));
        return updateAutoLogoutByEmail(user.getEmail(), minutes);
    }

    public UserDto updateKycStatus(Long userId, User.KycStatus status) {
        User user = userRepository.findById(userId)
            .orElseThrow(() -> new RuntimeException("User not found"));
        user.setKycStatus(status);
        if (status == User.KycStatus.VERIFIED) {
            user.setFaceVerified(true);
        }
        return new UserDto(userRepository.save(user));
    }

    public UserDto toggleNudges(Long userId, boolean enabled) {
        User user = userRepository.findById(userId)
            .orElseThrow(() -> new RuntimeException("User not found"));
        return toggleNudgesByEmail(user.getEmail(), enabled);
    }
}
