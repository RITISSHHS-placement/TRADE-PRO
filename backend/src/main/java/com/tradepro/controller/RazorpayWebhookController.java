package com.tradepro.controller;
import com.tradepro.service.PaymentService;
import com.tradepro.service.RazorpayService;
import org.json.JSONObject;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
/**
 * Razorpay webhook receiver. Payments are auto-captured, so COMPLETE status
 * must not depend on the buyer's browser surviving long enough to POST
 * /api/payments/verify. The payment.captured event completes the bound trade
 * by order id, making verification resilient (and idempotent — the verify
 * endpoint and the webhook both converge on the same state).
 *
 * This route is public in SecurityConfig because Razorpay's servers call it
 * with no JWT cookie; it authenticates every request itself via the
 * X-Razorpay-Signature HMAC over the raw body, computed with the
 * RAZORPAY_WEBHOOK_SECRET shared with the Razorpay dashboard.
 */
@RestController
@RequestMapping("/api/webhooks")
public class RazorpayWebhookController {
    private final PaymentService paymentService;
    private final RazorpayService razorpayService;
    public RazorpayWebhookController(PaymentService paymentService, RazorpayService razorpayService) {
        this.paymentService = paymentService;
        this.razorpayService = razorpayService;
    }
    @PostMapping("/razorpay")
    public ResponseEntity<String> razorpayWebhook(
            @RequestBody String rawBody,
            @RequestHeader(value = "X-Razorpay-Signature", required = false) String signature) {
        if (!razorpayService.verifyWebhookSignature(rawBody, signature)) {
            return ResponseEntity.status(401).body("Invalid webhook signature");
        }
        try {
            JSONObject payload = new JSONObject(rawBody);
            String event = payload.optString("event", "");
            if ("payment.captured".equals(event)) {
                JSONObject payment = payload.getJSONObject("payload").getJSONObject("payment").getJSONObject("entity");
                String orderId = payment.optString("order_id", null);
                String paymentId = payment.optString("id", null);
                if (orderId != null && !orderId.isBlank()) {
                    paymentService.handlePaymentCaptured(orderId, paymentId);
                }
            }
        } catch (Exception e) {
            // Malformed payloads are logged by returning 400 so Razorpay retries;
            // never crash the endpoint on junk input.
            return ResponseEntity.badRequest().body("Invalid webhook payload");
        }
        return ResponseEntity.ok("ok");
    }
}
