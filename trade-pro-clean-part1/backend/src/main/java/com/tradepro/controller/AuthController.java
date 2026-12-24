package com.tradepro.controller;

import com.tradepro.dto.*;
import com.tradepro.service.AuthService;
import com.tradepro.service.OtpService;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseCookie;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.web.bind.annotation.*;

import java.time.Duration;
import java.util.HashMap;
import java.util.Map;

@RestController
@RequestMapping({"/auth", "/api/auth"})
public class AuthController {

    private final AuthService authService;
    private final OtpService otpService;

    @Value("${jwt.expiration:86400000}")
    private long jwtExpirationMs;

    @Value("${jwt.refresh-expiration:604800000}")
    private long jwtRefreshExpirationMs;

    @Value("${app.cookies.secure:false}")
    private boolean cookieSecure;

    public AuthController(AuthService authService, OtpService otpService) {
        this.authService = authService;
        this.otpService = otpService;
    }

    @PostMapping("/register")
    public ResponseEntity<ApiResponse<AuthResponse>> register(
            @Valid @RequestBody RegisterRequest request,
            HttpServletRequest httpRequest) {
        try {
            if (request.getIpAddress() == null) request.setIpAddress(httpRequest.getRemoteAddr());
            if (request.getUserAgent() == null) request.setUserAgent(httpRequest.getHeader("User-Agent"));
            AuthResponse response = authService.register(request);
            HttpHeaders headers = issueAuthCookies(response);
            return ResponseEntity.status(HttpStatus.CREATED).headers(headers)
                .body(new ApiResponse<>(true, "User registered successfully", response));
        } catch (Exception e) {
            return ResponseEntity.badRequest()
                .body(new ApiResponse<>(false, e.getMessage(), null));
        }
    }

    @PostMapping("/login")
    public ResponseEntity<ApiResponse<AuthResponse>> login(
            @Valid @RequestBody LoginRequest request,
            HttpServletRequest httpRequest) {
        try {
            if (request.getIpAddress() == null) request.setIpAddress(httpRequest.getRemoteAddr());
            if (request.getUserAgent() == null) request.setUserAgent(httpRequest.getHeader("User-Agent"));
            AuthResponse response = authService.login(request);
            HttpHeaders headers = issueAuthCookies(response);
            return ResponseEntity.ok().headers(headers)
                .body(new ApiResponse<>(true, "Login successful", response));
        } catch (Exception e) {
            return ResponseEntity.badRequest()
                .body(new ApiResponse<>(false, e.getMessage(), null));
        }
    }

    @PostMapping("/verify-credentials")
    public ResponseEntity<ApiResponse<String>> verifyCredentials(
            @Valid @RequestBody LoginRequest request) {
        try {
            boolean isValid = authService.verifyCredentials(request.getEmail(), request.getPassword());
            if (isValid) {
                return ResponseEntity.ok(new ApiResponse<>(true, "Credentials verified", "CREDENTIALS_VALID"));
            }
            return ResponseEntity.badRequest()
                .body(new ApiResponse<>(false, "Invalid email or password", null));
        } catch (Exception e) {
            return ResponseEntity.badRequest()
                .body(new ApiResponse<>(false, e.getMessage(), null));
        }
    }

    @PostMapping("/login-with-otp")
    public ResponseEntity<ApiResponse<AuthResponse>> loginWithOtp(
            @Valid @RequestBody LoginWithOtpRequest request,
            HttpServletRequest httpRequest) {
        try {
            boolean otpValid = otpService.verifyOtp(request.getEmail(), request.getOtp());
            if (!otpValid) {
                return ResponseEntity.badRequest()
                    .body(new ApiResponse<>(false, "Invalid or expired OTP", null));
            }

            LoginRequest loginRequest = new LoginRequest();
            loginRequest.setEmail(request.getEmail());
            loginRequest.setPassword(request.getPassword());
            String ua = httpRequest.getHeader("User-Agent");
            loginRequest.setDeviceId(ua != null ? ua.substring(0, Math.min(64, ua.length())) : null);
            loginRequest.setDeviceName("Web Browser");
            loginRequest.setUserAgent(ua);
            loginRequest.setIpAddress(httpRequest.getRemoteAddr());

            AuthResponse response = authService.login(loginRequest);
            HttpHeaders headers = issueAuthCookies(response);
            return ResponseEntity.ok().headers(headers)
                .body(new ApiResponse<>(true, "Login successful", response));
        } catch (Exception e) {
            return ResponseEntity.badRequest()
                .body(new ApiResponse<>(false, e.getMessage(), null));
        }
    }

    @PostMapping("/refresh")
    public ResponseEntity<ApiResponse<AuthResponse>> refreshToken(
            @RequestBody(required = false) RefreshTokenRequest request,
            HttpServletRequest httpRequest) {
        try {
            String refreshToken = null;
            if (request != null && request.getRefreshToken() != null) {
                refreshToken = request.getRefreshToken();
            } else {
                refreshToken = extractCookie(httpRequest, "refresh_token");
            }

            if (refreshToken == null) {
                return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(new ApiResponse<>(false, "Session expired", null));
            }

            AuthResponse response = authService.refreshToken(refreshToken);
            HttpHeaders headers = issueAuthCookies(response);
            return ResponseEntity.ok().headers(headers)
                .body(new ApiResponse<>(true, "Token refreshed", response));
        } catch (Exception e) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                .body(new ApiResponse<>(false, "Session expired", null));
        }
    }

    @PostMapping("/setup-totp")
    public ResponseEntity<ApiResponse<TotpSetupResponse>> setupTotp(
            @AuthenticationPrincipal UserDetails principal) {
        try {
            TotpSetupResponse response = authService.setupTotpByEmail(principal.getUsername());
            return ResponseEntity.ok(new ApiResponse<>(true, "TOTP setup initiated", response));
        } catch (Exception e) {
            return ResponseEntity.badRequest()
                .body(new ApiResponse<>(false, "TOTP setup failed", null));
        }
    }

    @PostMapping("/verify-totp")
    public ResponseEntity<ApiResponse<String>> verifyTotp(
            @RequestBody TotpVerifyRequest request,
            @AuthenticationPrincipal UserDetails principal) {
        try {
            boolean isValid = authService.verifyTotpByEmail(principal.getUsername(), request.getToken());
            if (isValid) {
                return ResponseEntity.ok(new ApiResponse<>(true, "TOTP verified", "TOTP_VERIFIED"));
            }
            return ResponseEntity.badRequest()
                .body(new ApiResponse<>(false, "Invalid TOTP code", null));
        } catch (Exception e) {
            return ResponseEntity.badRequest()
                .body(new ApiResponse<>(false, "TOTP verification failed", null));
        }
    }

    @PostMapping("/change-password")
    public ResponseEntity<ApiResponse<String>> changePassword(
            @RequestBody Map<String, String> body,
            @AuthenticationPrincipal UserDetails principal) {
        try {
            String currentPassword = body.get("currentPassword");
            String newPassword = body.get("newPassword");
            authService.changePassword(principal.getUsername(), currentPassword, newPassword);
            return ResponseEntity.ok(new ApiResponse<>(true, "Password updated successfully", "PASSWORD_UPDATED"));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest()
                .body(new ApiResponse<>(false, e.getMessage(), null));
        } catch (Exception e) {
            return ResponseEntity.badRequest()
                .body(new ApiResponse<>(false, "Failed to update password", null));
        }
    }

    @PostMapping("/logout")
    public ResponseEntity<ApiResponse<String>> logout(
            @RequestHeader(value = "Authorization", required = false) String authHeader,
            HttpServletRequest httpRequest) {
        HttpHeaders headers = new HttpHeaders();
        headers.add(HttpHeaders.SET_COOKIE, buildClearCookie("access_token").toString());
        headers.add(HttpHeaders.SET_COOKIE, buildClearCookie("refresh_token").toString());
        try {
            String token = authHeader;
            if (token == null || token.isBlank()) {
                token = extractCookie(httpRequest, "access_token");
            }
            if (token != null && !token.isBlank()) {
                authService.logout(token);
            }
            return ResponseEntity.ok().headers(headers)
                .body(new ApiResponse<>(true, "Logged out successfully", "LOGGED_OUT"));
        } catch (Exception e) {
            return ResponseEntity.ok().headers(headers)
                .body(new ApiResponse<>(true, "Logged out", "LOGGED_OUT"));
        }
    }

    @PostMapping("/send-otp")
    public ResponseEntity<ApiResponse<Map<String, Object>>> sendOtp(@Valid @RequestBody OtpRequest request) {
        try {
            if (!otpService.canSendOtp(request.getEmail())) {
                return ResponseEntity.badRequest()
                    .body(new ApiResponse<>(false, "Please wait before requesting another OTP", null));
            }

            String otp = otpService.generateOtp();
            try {
                otpService.storeOtp(request.getEmail(), otp);
            } catch (DataIntegrityViolationException dive) {
                return ResponseEntity.badRequest()
                    .body(new ApiResponse<>(false, "Please wait before requesting another OTP", null));
            }
            try {
                otpService.sendOtpEmail(request.getEmail(), otp);
            } catch (Exception mailEx) {
                // Async / fallback handled inside OtpService
            }

            Map<String, Object> data = new HashMap<>();
            data.put("status", "OTP_SENT");
            data.put("email", request.getEmail());
            return ResponseEntity.ok(new ApiResponse<>(true, "OTP sent successfully", data));
        } catch (Exception e) {
            return ResponseEntity.badRequest()
                .body(new ApiResponse<>(false, "Failed to send OTP", null));
        }
    }

    @PostMapping("/otp-login")
    public ResponseEntity<ApiResponse<AuthResponse>> otpLogin(
            @Valid @RequestBody OtpLoginRequest request,
            HttpServletRequest httpRequest) {
        try {
            boolean otpValid = otpService.verifyOtp(request.getEmail(), request.getOtp());
            if (!otpValid) {
                return ResponseEntity.badRequest()
                    .body(new ApiResponse<>(false, "Invalid or expired OTP", null));
            }

            request.setIpAddress(httpRequest.getRemoteAddr());
            request.setUserAgent(httpRequest.getHeader("User-Agent"));
            if (request.getDeviceId() == null) {
                String ua = httpRequest.getHeader("User-Agent");
                request.setDeviceId(ua != null ? ua.substring(0, Math.min(64, ua.length())) : null);
                request.setDeviceName("Web Browser");
            }

            AuthResponse response = authService.otpLogin(request);
            HttpHeaders headers = issueAuthCookies(response);
            return ResponseEntity.ok().headers(headers)
                .body(new ApiResponse<>(true, "Login successful", response));
        } catch (Exception e) {
            return ResponseEntity.badRequest()
                .body(new ApiResponse<>(false, e.getMessage(), null));
        }
    }

    @PostMapping("/verify-otp")
    public ResponseEntity<ApiResponse<String>> verifyOtp(@Valid @RequestBody OtpVerifyRequest request) {
        boolean isValid = otpService.verifyOtp(request.getEmail(), request.getOtp());
        if (isValid) {
            return ResponseEntity.ok(new ApiResponse<>(true, "OTP verified successfully", "OTP_VERIFIED"));
        }
        return ResponseEntity.badRequest().body(new ApiResponse<>(false, "Invalid or expired OTP", null));
    }

    @PostMapping("/resend-otp")
    public ResponseEntity<ApiResponse<Map<String, Object>>> resendOtp(@Valid @RequestBody OtpRequest request) {
        try {
            if (!otpService.canSendOtp(request.getEmail())) {
                return ResponseEntity.badRequest()
                    .body(new ApiResponse<>(false, "Please wait before requesting another OTP", null));
            }

            String otp = otpService.generateOtp();
            try {
                otpService.storeOtp(request.getEmail(), otp);
            } catch (DataIntegrityViolationException dive) {
                return ResponseEntity.badRequest()
                    .body(new ApiResponse<>(false, "Please wait before requesting another OTP", null));
            }
            try {
                otpService.sendOtpEmail(request.getEmail(), otp);
            } catch (Exception mailEx) {
                // Async / fallback handled inside OtpService
            }

            Map<String, Object> data = new HashMap<>();
            data.put("status", "OTP_SENT");
            data.put("email", request.getEmail());
            return ResponseEntity.ok(new ApiResponse<>(true, "OTP resent successfully", data));
        } catch (Exception e) {
            return ResponseEntity.badRequest()
                .body(new ApiResponse<>(false, "Failed to resend OTP", null));
        }
    }

    private HttpHeaders issueAuthCookies(AuthResponse response) {
        ResponseCookie accessCookie = buildAuthCookie("access_token", response.getToken(), jwtExpirationMs);
        ResponseCookie refreshCookie = buildAuthCookie("refresh_token", response.getRefreshToken(), jwtRefreshExpirationMs);
        response.setToken(null);
        response.setRefreshToken(null);
        HttpHeaders headers = new HttpHeaders();
        headers.add(HttpHeaders.SET_COOKIE, accessCookie.toString());
        headers.add(HttpHeaders.SET_COOKIE, refreshCookie.toString());
        return headers;
    }

    private String extractCookie(HttpServletRequest request, String name) {
        if (request == null || request.getCookies() == null) return null;
        for (Cookie c : request.getCookies()) {
            if (name.equals(c.getName())) {
                return c.getValue();
            }
        }
        return null;
    }

    private ResponseCookie buildAuthCookie(String name, String value, long maxAgeMs) {
        return ResponseCookie.from(name, value)
            .httpOnly(true)
            .secure(cookieSecure)
            .path("/")
            .maxAge(Duration.ofMillis(maxAgeMs).getSeconds())
            .sameSite(cookieSecure ? "None" : "Lax")
            .build();
    }

    private ResponseCookie buildClearCookie(String name) {
        return ResponseCookie.from(name, "")
            .httpOnly(true)
            .secure(cookieSecure)
            .path("/")
            .maxAge(0)
            .sameSite(cookieSecure ? "None" : "Lax")
            .build();
    }
}
