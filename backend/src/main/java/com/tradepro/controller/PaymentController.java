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
 * the API keys, bound to its trade with a server-computed amount, and the trade is
 * only marked COMPLETE after the checkout signature is verified AND the amount
 * Razorpay reports for that order matches the trade's amount exactly.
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
        try {
            // Amount for a trade-backed payment is computed server-side from the
            // trade itself; the client-sent amount is ignored for trades.
            long amountPaise = paymentService.resolveAmountPaise(
                    principal.getUsername(), request.getTradeId(), request.getAmount());
            String currency = request.getCurrency() == null || request.getCurrency().isBlank()
                    ? "INR" : request.getCurrency();
            JSONObject order = razorpayService.createOrder(
                    amountPaise, currency, request.getReceipt());
            paymentService.bindOrder(
                    principal.getUsername(), request.getTradeId(),
                    order.getString("id"), amountPaise, currency, request.getReceipt());
            Map<String, Object> data = new LinkedHashMap<>();
            data.put("orderId", order.get("id"));
            data.put("amount", order.get("amount"));
            data.put("currency", order.get("currency"));
            data.put("keyId", razorpayService.getKeyId());
            return ResponseEntity.ok(new ApiResponse<>(true, "Order created", data));
        } catch (IllegalStateException e) {
            return ResponseEntity.status(503)
                    .body(new ApiResponse<>(false, e.getMessage(), null));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest()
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
            // Razorpay checkout result — verify signature, then reconcile the
            // gateway-reported amount against the order/trade binding before
            // any trade changes state.
            if (request.hasRazorpayFields()) {
                if (request.getTradeId() == null) {
                    return ResponseEntity.badRequest()
                            .body(new ApiResponse<>(false,
                                    "tradeId is required to verify a payment", null));
                }
                boolean signatureValid = razorpayService.verifySignature(
                        request.getRazorpayOrderId(),
                        request.getRazorpayPaymentId(),
                        request.getRazorpaySignature());
                if (!signatureValid) {
                    return ResponseEntity.badRequest()
                            .body(new ApiResponse<>(false, "Payment signature verification failed", null));
                }
                // Amount comes from Razorpay itself, never from the client payload.
                JSONObject fetched = razorpayService.fetchOrder(request.getRazorpayOrderId());
                if (!request.getRazorpayOrderId().equals(fetched.getString("id"))) {
                    return ResponseEntity.badRequest()
                            .body(new ApiResponse<>(false, "Payment order could not be confirmed with Razorpay", null));
                }
                paymentService.verifyRazorpayPaymentForUser(
                        principal.getUsername(), request.getTradeId(),
                        request.getRazorpayOrderId(), request.getRazorpayPaymentId(),
                        fetched.getLong("amount"));
                return ResponseEntity.ok(new ApiResponse<>(true, "Payment verified successfully", "VERIFIED"));
            }
            // Legacy shape (tradeId + paymentReference) only works while Razorpay
            // keys are not configured — with real keys every trade completion
            // must be backed by a Razorpay signature.
            if (razorpayService.isConfigured()) {
                return ResponseEntity.badRequest()
                        .body(new ApiResponse<>(false,
                                "Razorpay payment fields are required to verify a payment", null));
            }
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
