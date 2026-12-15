package com.tradepro.service;

import com.razorpay.Order;
import com.razorpay.RazorpayClient;
import com.razorpay.RazorpayException;
import org.json.JSONObject;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;

/**
 * Thin wrapper around the Razorpay Java SDK used for real payment collection.
 * Order creation goes through the Razorpay Orders API; signature verification
 * uses the standard HMAC-SHA256 scheme over "orderId|paymentId".
 */
@Service
public class RazorpayService {

    private final String keyId;
    private final String keySecret;
    private volatile RazorpayClient client;

    public RazorpayService(@Value("${razorpay.key-id:}") String keyId,
                           @Value("${razorpay.key-secret:}") String keySecret) {
        this.keyId = keyId;
        this.keySecret = keySecret;
    }

    /**
     * True only when real API keys are present. Placeholder defaults are treated
     * as "not configured" so callers can return a helpful error instead of
     * calling Razorpay with junk credentials.
     */
    public boolean isConfigured() {
        return keyId != null && !keyId.isBlank() && !keyId.contains("placeholder")
                && keySecret != null && !keySecret.isBlank() && !keySecret.contains("placeholder");
    }

    public String getKeyId() {
        ensureConfigured();
        return keyId;
    }

    /**
     * Creates a Razorpay order for the given amount (in paise) and returns a
     * JSON object with the fields the checkout needs: id, amount, currency.
     */
    public JSONObject createOrder(long amountPaise, String currency, String receiptId) {
        ensureConfigured();
        try {
            JSONObject orderRequest = new JSONObject();
            orderRequest.put("amount", amountPaise);
            orderRequest.put("currency", currency == null || currency.isBlank() ? "INR" : currency);
            orderRequest.put("receipt", receiptId);
            orderRequest.put("payment_capture", 1);

            Order order = client().orders.create(orderRequest);
            JSONObject orderJson = order.toJson();

            JSONObject response = new JSONObject();
            response.put("id", orderJson.get("id"));
            response.put("amount", orderJson.get("amount"));
            response.put("currency", orderJson.get("currency"));
            return response;
        } catch (RazorpayException e) {
            throw new RuntimeException("Razorpay order creation failed: " + e.getMessage(), e);
        }
    }

    /**
     * Verifies the checkout handler signature:
     * HMAC-SHA256(orderId + "|" + paymentId, keySecret) == signature.
     */
    public boolean verifySignature(String orderId, String paymentId, String signature) {
        ensureConfigured();
        if (orderId == null || paymentId == null || signature == null || signature.isBlank()) {
            return false;
        }
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(keySecret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            byte[] digest = mac.doFinal((orderId + "|" + paymentId).getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder(digest.length * 2);
            for (byte b : digest) {
                hex.append(String.format("%02x", b));
            }
            return hex.toString().equalsIgnoreCase(signature.trim());
        } catch (Exception e) {
            return false;
        }
    }

    private void ensureConfigured() {
        if (!isConfigured()) {
            throw new IllegalStateException(
                    "Razorpay is not configured. Set the RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET environment variables.");
        }
    }

    private RazorpayClient client() {
        RazorpayClient local = client;
        if (local == null) {
            synchronized (this) {
                local = client;
                if (local == null) {
                    try {
                        local = new RazorpayClient(keyId, keySecret);
                        client = local;
                    } catch (RazorpayException e) {
                        throw new RuntimeException("Failed to initialise Razorpay client: " + e.getMessage(), e);
                    }
                }
            }
        }
        return local;
    }
}
