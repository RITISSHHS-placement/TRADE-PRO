package com.tradepro.controller;

import com.tradepro.dto.ApiResponse;
import com.tradepro.dto.UserDto;
import com.tradepro.entity.User;
import com.tradepro.service.UserService;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/users")
public class UserController {

    private final UserService userService;

    public UserController(UserService userService) {
        this.userService = userService;
    }

    @GetMapping("/profile")
    public ResponseEntity<ApiResponse<UserDto>> getProfile(
            @AuthenticationPrincipal UserDetails principal) {
        try {
            UserDto user = userService.getProfile(principal.getUsername());
            return ResponseEntity.ok(new ApiResponse<>(true, "Profile fetched", user));
        } catch (Exception e) {
            return ResponseEntity.badRequest()
                .body(new ApiResponse<>(false, "Failed to fetch profile", null));
        }
    }

    @GetMapping("/sessions")
    public ResponseEntity<ApiResponse<List<Map<String, Object>>>> getSessions(
            @RequestHeader(value = "Authorization", required = false) String authHeader,
            HttpServletRequest httpRequest,
            @AuthenticationPrincipal UserDetails principal) {
        try {
            String token = null;
            if (authHeader != null && authHeader.startsWith("Bearer ")) {
                token = authHeader.substring(7);
            } else if (httpRequest.getCookies() != null) {
                for (Cookie c : httpRequest.getCookies()) {
                    if ("access_token".equals(c.getName())) {
                        token = c.getValue();
                        break;
                    }
                }
            }
            List<Map<String, Object>> sessions = userService.getActiveSessions(principal.getUsername(), token);
            return ResponseEntity.ok(new ApiResponse<>(true, "Sessions fetched", sessions));
        } catch (Exception e) {
            return ResponseEntity.badRequest()
                .body(new ApiResponse<>(false, "Failed to fetch sessions", null));
        }
    }

    @DeleteMapping("/sessions/{sessionId}")
    public ResponseEntity<ApiResponse<String>> revokeSession(
            @PathVariable Long sessionId,
            @AuthenticationPrincipal UserDetails principal) {
        try {
            userService.revokeSession(principal.getUsername(), sessionId);
            return ResponseEntity.ok(new ApiResponse<>(true, "Session revoked", "REVOKED"));
        } catch (SecurityException e) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN)
                .body(new ApiResponse<>(false, "Access denied", null));
        } catch (Exception e) {
            return ResponseEntity.badRequest()
                .body(new ApiResponse<>(false, "Failed to revoke session", null));
        }
    }

    @PostMapping("/funds/add")
    public ResponseEntity<ApiResponse<UserDto>> addFunds(
            @RequestParam double amount,
            @AuthenticationPrincipal UserDetails principal) {
        try {
            UserDto user = userService.addFundsByEmail(principal.getUsername(), amount);
            return ResponseEntity.ok(new ApiResponse<>(true, "Funds added successfully", user));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest()
                .body(new ApiResponse<>(false, e.getMessage(), null));
        } catch (Exception e) {
            return ResponseEntity.badRequest()
                .body(new ApiResponse<>(false, "Failed to add funds", null));
        }
    }

    @PostMapping("/funds/withdraw")
    public ResponseEntity<ApiResponse<UserDto>> withdrawFunds(
            @RequestParam double amount,
            @AuthenticationPrincipal UserDetails principal) {
        try {
            UserDto user = userService.withdrawFundsByEmail(principal.getUsername(), amount);
            return ResponseEntity.ok(new ApiResponse<>(true, "Funds withdrawn successfully", user));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest()
                .body(new ApiResponse<>(false, e.getMessage(), null));
        } catch (Exception e) {
            return ResponseEntity.badRequest()
                .body(new ApiResponse<>(false, "Failed to withdraw funds", null));
        }
    }

    @PostMapping("/kill-switch")
    public ResponseEntity<ApiResponse<UserDto>> toggleKillSwitch(
            @RequestParam boolean activate,
            @AuthenticationPrincipal UserDetails principal) {
        try {
            UserDto user = userService.toggleKillSwitchByEmail(principal.getUsername(), activate);
            String msg = activate ? "Kill switch ACTIVATED — all trading halted" : "Kill switch deactivated";
            return ResponseEntity.ok(new ApiResponse<>(true, msg, user));
        } catch (Exception e) {
            return ResponseEntity.badRequest()
                .body(new ApiResponse<>(false, "Operation failed", null));
        }
    }

    @PutMapping("/risk-profile")
    public ResponseEntity<ApiResponse<UserDto>> updateRiskProfile(
            @RequestParam User.RiskProfile profile,
            @AuthenticationPrincipal UserDetails principal) {
        try {
            UserDto user = userService.updateRiskProfileByEmail(principal.getUsername(), profile);
            return ResponseEntity.ok(new ApiResponse<>(true, "Risk profile updated", user));
        } catch (Exception e) {
            return ResponseEntity.badRequest()
                .body(new ApiResponse<>(false, "Failed to update risk profile", null));
        }
    }

    @PutMapping("/auto-logout")
    public ResponseEntity<ApiResponse<UserDto>> updateAutoLogout(
            @RequestParam Integer minutes,
            @AuthenticationPrincipal UserDetails principal) {
        if (minutes == null || minutes < 5 || minutes > 480) {
            return ResponseEntity.badRequest()
                .body(new ApiResponse<>(false, "Auto-logout must be between 5 and 480 minutes", null));
        }
        try {
            UserDto user = userService.updateAutoLogoutByEmail(principal.getUsername(), minutes);
            return ResponseEntity.ok(new ApiResponse<>(true, "Auto-logout updated", user));
        } catch (Exception e) {
            return ResponseEntity.badRequest()
                .body(new ApiResponse<>(false, "Failed to update auto-logout", null));
        }
    }

    @PutMapping("/nudges")
    public ResponseEntity<ApiResponse<UserDto>> toggleNudges(
            @RequestParam boolean enabled,
            @AuthenticationPrincipal UserDetails principal) {
        try {
            UserDto user = userService.toggleNudgesByEmail(principal.getUsername(), enabled);
            return ResponseEntity.ok(new ApiResponse<>(true, "Nudges setting updated", user));
        } catch (Exception e) {
            return ResponseEntity.badRequest()
                .body(new ApiResponse<>(false, "Failed to update nudges", null));
        }
    }

    // ── Legacy {userId} endpoints ──
    @PostMapping("/{userId}/kill-switch")
    public ResponseEntity<ApiResponse<UserDto>> toggleKillSwitchLegacy(
            @PathVariable Long userId,
            @RequestParam boolean activate,
            @AuthenticationPrincipal UserDetails principal) {
        return toggleKillSwitch(activate, principal);
    }

    @PutMapping("/{userId}/risk-profile")
    public ResponseEntity<ApiResponse<UserDto>> updateRiskProfileLegacy(
            @PathVariable Long userId,
            @RequestParam User.RiskProfile profile,
            @AuthenticationPrincipal UserDetails principal) {
        return updateRiskProfile(profile, principal);
    }

    @PutMapping("/{userId}/auto-logout")
    public ResponseEntity<ApiResponse<UserDto>> updateAutoLogoutLegacy(
            @PathVariable Long userId,
            @RequestParam Integer minutes,
            @AuthenticationPrincipal UserDetails principal) {
        return updateAutoLogout(minutes, principal);
    }

    @PutMapping("/{userId}/nudges")
    public ResponseEntity<ApiResponse<UserDto>> toggleNudgesLegacy(
            @PathVariable Long userId,
            @RequestParam boolean enabled,
            @AuthenticationPrincipal UserDetails principal) {
        return toggleNudges(enabled, principal);
    }
}
