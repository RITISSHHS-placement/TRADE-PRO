package com.tradepro.controller;

import com.tradepro.dto.ApiResponse;
import com.tradepro.dto.CreateOrderRequest;
import com.tradepro.dto.PaymentVerificationRequest;
import com.tradepro.service.PaymentService;
import com.tradepro.service.RazorpayService;
import org.json.JSONObject;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Payment endpoints ensuring orders are verified against authenticated user identity.
 * Real money movement goes through Razorpay: an order is created server-side with
 * the API keys, the client opens Razorpay checkout with that order id, and the trade
 * is only marked COMPLETE after the checkout signature is verified via HMAC-SHA256.
 */
@RestController
@RequestMapping("/api/payments")
public class PaymentController {

    private final PaymentService paymentService;
    private final RazorpayService razorpayService;

    public PaymentController(PaymentService paymentService, RazorpayService razorpayService) {
        this.paymentService = paymentService;
        this.razorpayService = razorpayService;
    }

    @PostMapping("/create-order")
    public ResponseEntity<ApiResponse<Map<String, Object>>> createOrder(
            @RequestBody CreateOrderRequest request,
            @AuthenticationPrincipal UserDetails principal) {
        if (principal == null) {
            return ResponseEntity.status(401)
                    .body(new ApiResponse<>(false, "Authentication required", null));
        }
        if (request.getAmount() <= 0) {
            return ResponseEntity.badRequest()
                    .body(new ApiResponse<>(false, "Amount must be greater than zero", null));
        }
        try {
            JSONObject order = razorpayService.createOrder(
                    request.getAmount(),
                    request.getCurrency(),
                    request.getReceipt());

            Map<String, Object> data = new LinkedHashMap<>();
            data.put("orderId", order.get("id"));
            data.put("amount", order.get("amount"));
            data.put("currency", order.get("currency"));
            data.put("keyId", razorpayService.getKeyId());
            return ResponseEntity.ok(new ApiResponse<>(true, "Order created", data));
        } catch (IllegalStateException e) {
            return ResponseEntity.status(503)
                    .body(new ApiResponse<>(false, e.getMessage(), null));
        } catch (RuntimeException e) {
            return ResponseEntity.badRequest()
                    .body(new ApiResponse<>(false, e.getMessage(), null));
        }
    }

    @PostMapping("/verify")
    public ResponseEntity<ApiResponse<String>> verifyPayment(
            @RequestBody PaymentVerificationRequest request,
            @AuthenticationPrincipal UserDetails principal) {
        if (principal == null) {
            return ResponseEntity.status(401)
                    .body(new ApiResponse<>(false, "Authentication required", null));
        }
        try {
            // Razorpay checkout result — verify the HMAC signature before touching the trade.
            if (request.hasRazorpayFields()) {
                boolean signatureValid = razorpayService.verifySignature(
                        request.getRazorpayOrderId(),
                        request.getRazorpayPaymentId(),
                        request.getRazorpaySignature());
                if (!signatureValid) {
                    return ResponseEntity.badRequest()
                            .body(new ApiResponse<>(false, "Payment signature verification failed", null));
                }
                if (request.getTradeId() != null) {
                    boolean verified = paymentService.verifyPaymentForUser(
                            principal.getUsername(), request.getTradeId(), request.getRazorpayPaymentId());
                    if (!verified) {
                        return ResponseEntity.badRequest()
                                .body(new ApiResponse<>(false, "Payment verification failed", null));
                    }
                }
                return ResponseEntity.ok(new ApiResponse<>(true, "Payment verified successfully", "VERIFIED"));
            }

            // Legacy shape: tradeId + paymentReference only.
            boolean verified = paymentService.verifyPaymentForUser(
                    principal.getUsername(), request.getTradeId(), request.getPaymentReference());
            if (!verified) {
                return ResponseEntity.badRequest()
                        .body(new ApiResponse<>(false, "Payment verification failed", null));
            }
            return ResponseEntity.ok(new ApiResponse<>(true, "Payment verified successfully", "VERIFIED"));
        } catch (SecurityException se) {
            return ResponseEntity.status(403)
                    .body(new ApiResponse<>(false, "Access denied", null));
        } catch (IllegalStateException | IllegalArgumentException e) {
            return ResponseEntity.badRequest()
                    .body(new ApiResponse<>(false, e.getMessage(), null));
        } catch (Exception e) {
            return ResponseEntity.badRequest()
                    .body(new ApiResponse<>(false, "Payment verification error", null));
        }
    }
}
