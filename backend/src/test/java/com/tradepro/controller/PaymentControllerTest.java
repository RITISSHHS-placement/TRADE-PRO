package com.tradepro.controller;
import com.tradepro.dto.ApiResponse;
import com.tradepro.dto.CreateOrderRequest;
import com.tradepro.dto.PaymentVerificationRequest;
import com.tradepro.service.PaymentService;
import com.tradepro.service.RazorpayService;
import org.json.JSONObject;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.userdetails.User;
import org.springframework.security.core.userdetails.UserDetails;
import java.util.Collections;
import java.util.Map;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
/**
 * Endpoint-level gating for /api/payments: authentication presence, the 503
 * behaviour for placeholder keys, and bad-signature rejection before the
 * payment service (and therefore the trade) is ever touched.
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class PaymentControllerTest {
    @Mock private PaymentService paymentService;
    @Mock private RazorpayService razorpayService;
    private PaymentController controller;
    private UserDetails principal;
    @BeforeEach
    void setUp() {
        controller = new PaymentController(paymentService, razorpayService);
        principal = User.builder()
                .username("owner@example.com")
                .password("ignored")
                .authorities(Collections.emptyList())
                .build();
    }
    private CreateOrderRequest orderRequest(long amount, Long tradeId) {
        CreateOrderRequest request = new CreateOrderRequest();
        request.setAmount(amount);
        request.setCurrency("INR");
        request.setReceipt("order_receipt");
        request.setTradeId(tradeId);
        return request;
    }
    private JSONObject razorpayOrder(long amount) {
        return new JSONObject()
                .put("id", "order_STORED")
                .put("amount", amount)
                .put("currency", "INR");
    }
    private PaymentVerificationRequest razorpayVerify(Long tradeId) {
        PaymentVerificationRequest request = new PaymentVerificationRequest();
        request.setTradeId(tradeId);
        request.setRazorpayOrderId("order_STORED");
        request.setRazorpayPaymentId("pay_ABC123");
        request.setRazorpaySignature("signaturehex");
        return request;
    }
    @Test
    void createOrderRequiresAuthentication() {
        ResponseEntity<ApiResponse<Map<String, Object>>> response =
                controller.createOrder(orderRequest(1000L, null), null);
        assertThat(response.getStatusCode().value()).isEqualTo(401);
    }
    @Test
    void createOrderReturns503WhenRazorpayKeysArePlaceholders() {
        when(paymentService.resolveAmountPaise("owner@example.com", null, 1000L)).thenReturn(1000L);
        when(razorpayService.isConfigured()).thenReturn(false);
        when(razorpayService.createOrder(1000L, "INR", "order_receipt"))
                .thenThrow(new IllegalStateException(
                        "Razorpay is not configured. Set the RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET environment variables."));
        ResponseEntity<ApiResponse<Map<String, Object>>> response =
                controller.createOrder(orderRequest(1000L, null), principal);
        assertThat(response.getStatusCode().value()).isEqualTo(503);
        assertThat(response.getBody().getMessage()).contains("RAZORPAY_KEY_ID");
        assertThat(response.getBody().getData()).isNull();
    }
    @Test
    void createOrderReturns400ForNonPositiveTradelessAmount() {
        when(paymentService.resolveAmountPaise("owner@example.com", null, 0L))
                .thenThrow(new IllegalArgumentException("Amount must be greater than zero"));
        ResponseEntity<ApiResponse<Map<String, Object>>> response =
                controller.createOrder(orderRequest(0L, null), principal);
        assertThat(response.getStatusCode().value()).isEqualTo(400);
    }
    @Test
    void createOrderBindsCreatedOrderToItsTrade() {
        when(paymentService.resolveAmountPaise("owner@example.com", 10L, 100L)).thenReturn(2_500_000L);
        when(razorpayService.createOrder(2_500_000L, "INR", "order_receipt")).thenReturn(razorpayOrder(2_500_000L));
        when(razorpayService.getKeyId()).thenReturn("rzp_test_REALKEY");
        ResponseEntity<ApiResponse<Map<String, Object>>> response =
                controller.createOrder(orderRequest(100L, 10L), principal);
        assertThat(response.getStatusCode().value()).isEqualTo(200);
        Map<String, Object> data = response.getBody().getData();
        assertThat(data.get("orderId")).isEqualTo("order_STORED");
        assertThat(((Number) data.get("amount")).longValue()).isEqualTo(2_500_000L);
        assertThat(data.get("keyId")).isEqualTo("rzp_test_REALKEY");
        verify(paymentService).bindOrder("owner@example.com", 10L,
                "order_STORED", 2_500_000L, "INR", "order_receipt");
    }
    @Test
    void verifyRequiresAuthentication() {
        ResponseEntity<ApiResponse<String>> response =
                controller.verifyPayment(razorpayVerify(10L), null);
        assertThat(response.getStatusCode().value()).isEqualTo(401);
    }
    @Test
    void razorpayVerifyWithoutTradeIdFailsExplicitly() {
        when(razorpayService.isConfigured()).thenReturn(true);
        ResponseEntity<ApiResponse<String>> response =
                controller.verifyPayment(razorpayVerify(null), principal);
        assertThat(response.getStatusCode().value()).isEqualTo(400);
        assertThat(response.getBody().getMessage()).contains("tradeId");
        verify(paymentService, never()).verifyRazorpayPaymentForUser(
                anyString(), any(), anyString(), anyString(), anyLong());
    }
    @Test
    void badSignatureIsRejectedBeforeAnyTradeMutation() {
        when(razorpayService.isConfigured()).thenReturn(true);
        when(razorpayService.verifySignature("order_STORED", "pay_ABC123", "signaturehex")).thenReturn(false);
        ResponseEntity<ApiResponse<String>> response =
                controller.verifyPayment(razorpayVerify(10L), principal);
        assertThat(response.getStatusCode().value()).isEqualTo(400);
        assertThat(response.getBody().getMessage()).contains("signature");
        verify(razorpayService, never()).fetchOrder(anyString());
        verify(paymentService, never()).verifyRazorpayPaymentForUser(
                anyString(), any(), anyString(), anyString(), anyLong());
    }
    @Test
    void validSignatureReconcilesGatewayAmountAndCompletesTrade() {
        when(razorpayService.isConfigured()).thenReturn(true);
        when(razorpayService.verifySignature("order_STORED", "pay_ABC123", "signaturehex")).thenReturn(true);
        when(razorpayService.fetchOrder("order_STORED")).thenReturn(razorpayOrder(2_500_000L));
        ResponseEntity<ApiResponse<String>> response =
                controller.verifyPayment(razorpayVerify(10L), principal);
        assertThat(response.getStatusCode().value()).isEqualTo(200);
        assertThat(response.getBody().getData()).isEqualTo("VERIFIED");
        verify(paymentService).verifyRazorpayPaymentForUser(
                "owner@example.com", 10L, "order_STORED", "pay_ABC123", 2_500_000L);
    }
    @Test
    void crossUserCompletionMapsToForbidden() {
        when(razorpayService.isConfigured()).thenReturn(true);
        when(razorpayService.verifySignature("order_STORED", "pay_ABC123", "signaturehex")).thenReturn(true);
        when(razorpayService.fetchOrder("order_STORED")).thenReturn(razorpayOrder(2_500_000L));
        doThrow(new SecurityException("Payment order does not belong to authenticated user"))
                .when(paymentService).verifyRazorpayPaymentForUser(
                        eq("owner@example.com"), eq(10L), eq("order_STORED"), eq("pay_ABC123"), eq(2_500_000L));
        ResponseEntity<ApiResponse<String>> response =
                controller.verifyPayment(razorpayVerify(10L), principal);
        assertThat(response.getStatusCode().value()).isEqualTo(403);
    }
    @Test
    void legacyShapeIsRejectedWhileRazorpayIsConfigured() {
        when(razorpayService.isConfigured()).thenReturn(true);
        PaymentVerificationRequest request = new PaymentVerificationRequest(10L, "ABCD1234EFGH");
        ResponseEntity<ApiResponse<String>> response = controller.verifyPayment(request, principal);
        assertThat(response.getStatusCode().value()).isEqualTo(400);
        assertThat(response.getBody().getMessage()).contains("Razorpay");
        verify(paymentService, never()).verifyPaymentForUser(anyString(), any(), anyString());
    }
    @Test
    void legacyShapeStillDelegatesWhenRazorpayIsUnconfigured() {
        when(razorpayService.isConfigured()).thenReturn(false);
        when(paymentService.verifyPaymentForUser("owner@example.com", 10L, "ABCD1234EFGH")).thenReturn(true);
        PaymentVerificationRequest request = new PaymentVerificationRequest(10L, "ABCD1234EFGH");
        ResponseEntity<ApiResponse<String>> response = controller.verifyPayment(request, principal);
        assertThat(response.getStatusCode().value()).isEqualTo(200);
        assertThat(response.getBody().getData()).isEqualTo("VERIFIED");
    }
}
