package com.tradepro.service;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import static org.mockito.ArgumentMatchers.any;
import org.mockito.Mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import com.tradepro.entity.PaymentOrder;
import com.tradepro.entity.Trade;
import com.tradepro.entity.User;
import com.tradepro.repository.PaymentOrderRepository;
import com.tradepro.repository.TradeRepository;
import com.tradepro.repository.UserRepository;
/**
 * Payment gating: order↔trade binding, exact paise-level amount checks,
 * ownership enforcement and persistence of the Razorpay ids.
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class PaymentServiceTest {
    @Mock private TradeRepository tradeRepository;
    @Mock private UserRepository userRepository;
    @Mock private PaymentOrderRepository paymentOrderRepository;
    private PaymentService paymentService;
    private User owner;
    private Trade trade;
    @BeforeEach
    void setUp() {
        paymentService = new PaymentService(tradeRepository, userRepository, paymentOrderRepository);
        owner = new User();
        owner.setId(1L);
        owner.setEmail("owner@example.com");
        trade = new Trade();
        trade.setId(10L);
        trade.setUser(owner);
        trade.setSymbol("RELIANCE");
        trade.setStatus(Trade.Status.PENDING);
        trade.setPrice(2500.0);
        trade.setQuantity(10); // ₹25,000 → 2,500,000 paise
        when(userRepository.findByEmail("owner@example.com")).thenReturn(Optional.of(owner));
        when(tradeRepository.findById(10L)).thenReturn(Optional.of(trade));
    }
    private PaymentOrder storedOrder(long amountPaise) {
        PaymentOrder order = new PaymentOrder();
        order.setRazorpayOrderId("order_STORED");
        order.setTradeId(10L);
        order.setUserEmail("owner@example.com");
        order.setAmountPaise(amountPaise);
        order.setCurrency("INR");
        order.setStatus(PaymentOrder.Status.CREATED);
        return order;
    }
    @Test
    void tradeAmountIsComputedServerSideFromPriceAndQuantity() {
        long amount = paymentService.resolveAmountPaise("owner@example.com", 10L, 100L);
        assertThat(amount).isEqualTo(2_500_000L);
    }
    @Test
    void clientAmountIsRejectedForTradelessOrdersWhenNotPositive() {
        assertThatThrownBy(() -> paymentService.resolveAmountPaise("owner@example.com", null, 0L))
                .isInstanceOf(IllegalArgumentException.class);
        assertThat(paymentService.resolveAmountPaise("owner@example.com", null, 500L)).isEqualTo(500L);
    }
    @Test
    void bindOrderPersistsOrderBoundToTradeUserAndAmount() {
        when(paymentOrderRepository.save(any(PaymentOrder.class)))
                .thenAnswer(inv -> inv.getArgument(0));
        PaymentOrder saved = paymentService.bindOrder(
                "owner@example.com", 10L, "order_NEW", 2_500_000L, "INR", "order_receipt");
        ArgumentCaptor<PaymentOrder> captor = ArgumentCaptor.forClass(PaymentOrder.class);
        verify(paymentOrderRepository).save(captor.capture());
        assertThat(saved.getRazorpayOrderId()).isEqualTo("order_NEW");
        assertThat(captor.getValue().getTradeId()).isEqualTo(10L);
        assertThat(captor.getValue().getUserEmail()).isEqualTo("owner@example.com");
        assertThat(captor.getValue().getAmountPaise()).isEqualTo(2_500_000L);
    }
    @Test
    void razorpayVerifyCompletesTradeAndPersistsOrderAndPaymentIds() {
        PaymentOrder order = storedOrder(2_500_000L);
        when(paymentOrderRepository.findByRazorpayOrderId("order_STORED")).thenReturn(Optional.of(order));
        when(paymentOrderRepository.save(any(PaymentOrder.class)))
                .thenAnswer(inv -> inv.getArgument(0));
        when(tradeRepository.save(any(Trade.class))).thenAnswer(inv -> inv.getArgument(0));
        paymentService.verifyRazorpayPaymentForUser(
                "owner@example.com", 10L, "order_STORED", "pay_ABC123", 2_500_000L);
        assertThat(trade.getStatus()).isEqualTo(Trade.Status.COMPLETE);
        assertThat(order.getRazorpayPaymentId()).isEqualTo("pay_ABC123");
        assertThat(order.getStatus()).isEqualTo(PaymentOrder.Status.VERIFIED);
        assertThat(order.getVerifiedAt()).isNotNull();
    }
    @Test
    void amountMismatchIsRejectedBeforeAnyTradeMutation() {
        PaymentOrder order = storedOrder(100L); // a ₹1 order must not complete a ₹25,000 trade
        when(paymentOrderRepository.findByRazorpayOrderId("order_STORED")).thenReturn(Optional.of(order));
        assertThatThrownBy(() -> paymentService.verifyRazorpayPaymentForUser(
                "owner@example.com", 10L, "order_STORED", "pay_ABC123", 2_500_000L))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("amount");
        assertThat(trade.getStatus()).isEqualTo(Trade.Status.PENDING);
        verify(tradeRepository, never()).save(any(Trade.class));
    }
    @Test
    void orderForDifferentTradeIsRejectedBeforeTradeMutation() {
        PaymentOrder order = storedOrder(2_500_000L);
        when(paymentOrderRepository.findByRazorpayOrderId("order_STORED")).thenReturn(Optional.of(order));
        assertThatThrownBy(() -> paymentService.verifyRazorpayPaymentForUser(
                "owner@example.com", 99L, "order_STORED", "pay_ABC123", 2_500_000L))
                .isInstanceOf(IllegalArgumentException.class);
        assertThat(trade.getStatus()).isEqualTo(Trade.Status.PENDING);
        verify(tradeRepository, never()).save(any(Trade.class));
    }
    @Test
    void completingAnotherUsersTradeIsDenied() {
        PaymentOrder order = storedOrder(2_500_000L);
        order.setUserEmail("attacker@example.com");
        when(paymentOrderRepository.findByRazorpayOrderId("order_STORED")).thenReturn(Optional.of(order));
        assertThatThrownBy(() -> paymentService.verifyRazorpayPaymentForUser(
                "owner@example.com", 10L, "order_STORED", "pay_ABC123", 2_500_000L))
                .isInstanceOf(SecurityException.class);
        assertThat(trade.getStatus()).isEqualTo(Trade.Status.PENDING);
        verify(tradeRepository, never()).save(any(Trade.class));
    }
    @Test
    void webhookCaptureCompletesBoundTradeByIdempotently() {
        PaymentOrder order = storedOrder(2_500_000L);
        when(paymentOrderRepository.findByRazorpayOrderId("order_STORED")).thenReturn(Optional.of(order));
        when(paymentOrderRepository.save(any(PaymentOrder.class)))
                .thenAnswer(inv -> inv.getArgument(0));
        paymentService.handlePaymentCaptured("order_STORED", "pay_WEBHOOK1");
        assertThat(trade.getStatus()).isEqualTo(Trade.Status.COMPLETE);
        assertThat(order.getRazorpayPaymentId()).isEqualTo("pay_WEBHOOK1");
        assertThat(order.getStatus()).isEqualTo(PaymentOrder.Status.VERIFIED);
        // Second delivery (already complete) must not throw.
        paymentService.handlePaymentCaptured("order_STORED", "pay_WEBHOOK1");
    }
    @Test
    void legacyPathStillCompletesTradeWithWellFormedReference() {
        when(tradeRepository.save(any(Trade.class))).thenAnswer(inv -> inv.getArgument(0));
        assertThat(paymentService.verifyPaymentForUser("owner@example.com", 10L, "ABCD1234EFGH"))
                .isTrue();
        assertThat(trade.getStatus()).isEqualTo(Trade.Status.COMPLETE);
    }
    @Test
    void legacyPathRejectsBadlyShapedReferenceWithoutMutatingTrade() {
        assertThat(paymentService.verifyPaymentForUser("owner@example.com", 10L, "pay_lower"))
                .isFalse();
        assertThat(paymentService.verifyPaymentForUser("owner@example.com", 10L, "short"))
                .isFalse();
        assertThat(trade.getStatus()).isEqualTo(Trade.Status.PENDING);
        verify(tradeRepository, never()).save(any(Trade.class));
    }
    @Test
    void legacyPathDeniesTradeOwnedBySomeoneElse() {
        User attacker = new User();
        attacker.setId(2L);
        attacker.setEmail("attacker@example.com");
        when(userRepository.findByEmail("attacker@example.com")).thenReturn(Optional.of(attacker));
        assertThatThrownBy(() -> paymentService.verifyPaymentForUser("attacker@example.com", 10L, "ABCD1234EFGH"))
                .isInstanceOf(SecurityException.class);
        assertThat(trade.getStatus()).isEqualTo(Trade.Status.PENDING);
    }
}
