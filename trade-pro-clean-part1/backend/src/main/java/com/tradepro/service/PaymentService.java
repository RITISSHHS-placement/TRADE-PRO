package com.tradepro.service;

import com.tradepro.entity.PaymentOrder;
import com.tradepro.entity.Trade;
import com.tradepro.entity.User;
import com.tradepro.repository.PaymentOrderRepository;
import com.tradepro.repository.TradeRepository;
import com.tradepro.repository.UserRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;

@Service
@Transactional
public class PaymentService {
    private final TradeRepository tradeRepository;
    private final UserRepository userRepository;
    private final PaymentOrderRepository paymentOrderRepository;

    public PaymentService(TradeRepository tradeRepository,
                          UserRepository userRepository,
                          PaymentOrderRepository paymentOrderRepository) {
        this.tradeRepository = tradeRepository;
        this.userRepository = userRepository;
        this.paymentOrderRepository = paymentOrderRepository;
    }

    public long resolveAmountPaise(String email, Long tradeId, long requestedAmountPaise) {
        if (tradeId == null) {
            if (requestedAmountPaise <= 0) {
                throw new IllegalArgumentException("Amount must be greater than zero");
            }
            return requestedAmountPaise;
        }
        return tradeAmountPaise(requireOwnedPendingTrade(email, tradeId));
    }

    public PaymentOrder bindOrder(String email, Long tradeId, String orderId,
                                  long amountPaise, String currency, String receipt) {
        if (orderId == null || orderId.isBlank()) {
            throw new IllegalArgumentException("Razorpay order id is required");
        }
        if (tradeId != null) {
            requireOwnedPendingTrade(email, tradeId);
        }
        PaymentOrder order = new PaymentOrder();
        order.setRazorpayOrderId(orderId);
        order.setTradeId(tradeId);
        order.setUserEmail(email);
        order.setAmountPaise(amountPaise);
        order.setCurrency(currency == null || currency.isBlank() ? "INR" : currency);
        order.setReceipt(receipt);
        order.setStatus(PaymentOrder.Status.CREATED);
        order.setCreatedAt(LocalDateTime.now());
        return paymentOrderRepository.save(order);
    }

    public PaymentOrder requireMatchingOrder(String email, Long tradeId, String orderId, long paidAmountPaise) {
        PaymentOrder order = paymentOrderRepository.findByRazorpayOrderId(orderId)
                .orElseThrow(() -> new IllegalArgumentException(
                        "Unknown Razorpay order — create an order before verifying a payment"));
        if (!email.equals(order.getUserEmail())) {
            throw new SecurityException("Payment order does not belong to authenticated user");
        }
        if (tradeId == null || !tradeId.equals(order.getTradeId())) {
            throw new IllegalArgumentException("Payment order does not match the trade being verified");
        }
        if (order.getAmountPaise() != paidAmountPaise) {
            throw new IllegalArgumentException("Paid amount does not match the order amount");
        }
        if (order.getTradeId() != null) {
            long tradeAmount = tradeAmountPaise(requireOwnedPendingTrade(email, order.getTradeId()));
            if (tradeAmount != paidAmountPaise) {
                throw new IllegalArgumentException("Paid amount does not match the trade amount");
            }
        }
        return order;
    }

    public void verifyRazorpayPaymentForUser(String email, Long tradeId, String orderId,
                                             String paymentId, long paidAmountPaise) {
        PaymentOrder order = requireMatchingOrder(email, tradeId, orderId, paidAmountPaise);
        completeOwnedPendingTrade(email, order.getTradeId());
        order.setRazorpayPaymentId(paymentId);
        order.setStatus(PaymentOrder.Status.VERIFIED);
        order.setVerifiedAt(LocalDateTime.now());
        paymentOrderRepository.save(order);
    }

    public void handlePaymentCaptured(String orderId, String paymentId) {
        paymentOrderRepository.findByRazorpayOrderId(orderId).ifPresent(order -> {
            if (order.getStatus() == PaymentOrder.Status.VERIFIED) {
                return;
            }
            if (order.getRazorpayPaymentId() == null) {
                order.setRazorpayPaymentId(paymentId);
            }
            order.setStatus(PaymentOrder.Status.CAPTURED);
            paymentOrderRepository.save(order);
            if (order.getTradeId() != null && order.getStatus() != PaymentOrder.Status.VERIFIED) {
                try {
                    completeOwnedPendingTrade(order.getUserEmail(), order.getTradeId());
                    order.setStatus(PaymentOrder.Status.VERIFIED);
                    order.setVerifiedAt(LocalDateTime.now());
                    paymentOrderRepository.save(order);
                } catch (IllegalStateException ignored) {
                }
            }
        });
    }

    public boolean verifyPaymentForUser(String email, Long tradeId, String paymentReference) {
        if (tradeId == null || paymentReference == null || paymentReference.isBlank()) {
            throw new IllegalArgumentException("Trade ID and payment reference are required");
        }
        User user = userRepository.findByEmail(email)
                .orElseThrow(() -> new SecurityException("User not found"));
        Trade trade = tradeRepository.findById(tradeId)
                .orElseThrow(() -> new RuntimeException("Trade not found"));
        if (!trade.getUser().getId().equals(user.getId())) {
            throw new SecurityException("Trade does not belong to authenticated user");
        }
        boolean paymentValid = paymentReference.matches("^[A-Z0-9_-]{8,64}$");
        if (!paymentValid) {
            return false;
        }
        trade.setStatus(Trade.Status.COMPLETE);
        trade.setExecutedQuantity(trade.getQuantity());
        trade.setExecutedPrice(trade.getPrice());
        trade.setExecutionTime(LocalDateTime.now());
        tradeRepository.save(trade);
        return true;
    }

    private void completeOwnedPendingTrade(String email, Long tradeId) {
        Trade trade = requireOwnedPendingTrade(email, tradeId);
        trade.setStatus(Trade.Status.COMPLETE);
        trade.setExecutedQuantity(trade.getQuantity());
        trade.setExecutedPrice(trade.getPrice());
        trade.setExecutionTime(LocalDateTime.now());
        tradeRepository.save(trade);
    }

    private Trade requireOwnedPendingTrade(String email, Long tradeId) {
        User user = userRepository.findByEmail(email)
                .orElseThrow(() -> new SecurityException("User not found"));
        Trade trade = tradeRepository.findById(tradeId)
                .orElseThrow(() -> new RuntimeException("Trade not found"));
        if (!trade.getUser().getId().equals(user.getId())) {
            throw new SecurityException("Trade does not belong to authenticated user");
        }
        if (trade.getStatus() != Trade.Status.PENDING) {
            throw new IllegalStateException("Only pending trades can be verified");
        }
        return trade;
    }

    private long tradeAmountPaise(Trade trade) {
        if (trade.getPrice() == null || trade.getQuantity() == null) {
            throw new IllegalArgumentException("Trade price and quantity are required to compute the payment amount");
        }
        return Math.round(trade.getPrice() * trade.getQuantity() * 100.0);
    }
}
