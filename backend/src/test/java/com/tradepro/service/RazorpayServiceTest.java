package com.tradepro.service;
import org.json.JSONObject;
import org.junit.jupiter.api.Test;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
/**
 * Signature vectors and configuration gating for RazorpayService — no network
 * calls: the client is only built lazily on order creation.
 */
class RazorpayServiceTest {
    private static final String ORDER_ID = "order_TESTORDER123";
    private static final String PAYMENT_ID = "pay_TESTPAYMENT456";
    private static final String SECRET = "test_secret_key";
    private RazorpayService configured() {
        return new RazorpayService("rzp_test_REALKEY", SECRET, "webhook_secret");
    }
    private RazorpayService unconfigured() {
        return new RazorpayService("rzp_test_placeholder", "placeholder_secret", "");
    }
    private String hmacHex(String payload, String secret) throws Exception {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        byte[] digest = mac.doFinal(payload.getBytes(StandardCharsets.UTF_8));
        StringBuilder hex = new StringBuilder();
        for (byte b : digest) hex.append(String.format("%02x", b));
        return hex.toString();
    }
    @Test
    void validCheckoutSignatureVerifies() throws Exception {
        String signature = hmacHex(ORDER_ID + "|" + PAYMENT_ID, SECRET);
        assertThat(configured().verifySignature(ORDER_ID, PAYMENT_ID, signature)).isTrue();
    }
    @Test
    void tamperedPaymentIdFailsSignature() throws Exception {
        String signature = hmacHex(ORDER_ID + "|" + PAYMENT_ID, SECRET);
        assertThat(configured().verifySignature(ORDER_ID, "pay_TAMPERED", signature)).isFalse();
    }
    @Test
    void wrongSecretFailsSignature() throws Exception {
        String signature = hmacHex(ORDER_ID + "|" + PAYMENT_ID, "other_secret");
        assertThat(configured().verifySignature(ORDER_ID, PAYMENT_ID, signature)).isFalse();
    }
    @Test
    void nullAndBlankSignaturesAreRejected() {
        RazorpayService service = configured();
        assertThat(service.verifySignature(ORDER_ID, PAYMENT_ID, null)).isFalse();
        assertThat(service.verifySignature(ORDER_ID, PAYMENT_ID, "  ")).isFalse();
        assertThat(service.verifySignature(null, PAYMENT_ID, "abc")).isFalse();
    }
    @Test
    void webhookSignatureVerifiesAndTamperingFails() throws Exception {
        String body = "{\"event\":\"payment.captured\"}";
        String signature = hmacHex(body, "webhook_secret");
        assertThat(configured().verifyWebhookSignature(body, signature)).isTrue();
        assertThat(configured().verifyWebhookSignature(body + " ", signature)).isFalse();
        assertThat(configured().verifyWebhookSignature(body, null)).isFalse();
        // No webhook secret configured → nothing is trusted.
        assertThat(new RazorpayService("rzp_test_REALKEY", SECRET, "")
                .verifyWebhookSignature(body, signature)).isFalse();
    }
    @Test
    void placeholderKeysAreTreatedAsUnconfigured() {
        assertThat(unconfigured().isConfigured()).isFalse();
        assertThat(configured().isConfigured()).isTrue();
    }
    @Test
    void unconfiguredServiceFailsClosedInsteadOfCallingRazorpay() {
        RazorpayService service = unconfigured();
        assertThatThrownBy(() -> service.createOrder(1000, "INR", "order_receipt"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("RAZORPAY_KEY_ID");
        assertThatThrownBy(service::getKeyId).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> service.fetchOrder(ORDER_ID)).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> service.verifySignature(ORDER_ID, PAYMENT_ID, "deadbeef"))
                .isInstanceOf(IllegalStateException.class);
    }
    @Test
    void fetchOrderRejectsBlankOrderIdWithoutNetwork() {
        assertThatThrownBy(() -> configured().fetchOrder("  "))
                .isInstanceOf(IllegalArgumentException.class);
    }
    @Test
    void jsonOrderShapeIsPreservedForResponseMapping() {
        // Sanity: org.json accessors used by the controller behave as expected.
        JSONObject order = new JSONObject().put("id", ORDER_ID).put("amount", 2500000).put("currency", "INR");
        assertThat(order.getString("id")).isEqualTo(ORDER_ID);
        assertThat(order.getLong("amount")).isEqualTo(2500000L);
    }
}
