package com.tradepro.entity;
import jakarta.persistence.*;
import java.time.LocalDateTime;
/**
 * Server-side record of every Razorpay order created for this platform.
 * Binding the order id, amount and owning trade/user here is what lets
 * verification prove that the *right* payment completed the *right* trade,
 * and gives a reconciliation trail (order id + payment id) for support.
 */
@Entity
@Table(name = "payment_orders")
public class PaymentOrder {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;
    @Column(name = "razorpay_order_id", nullable = false, unique = true)
    private String razorpayOrderId;
    @Column(name = "razorpay_payment_id")
    private String razorpayPaymentId;
    @Column(name = "trade_id")
    private Long tradeId;
    @Column(name = "user_email", nullable = false)
    private String userEmail;
    @Column(name = "amount_paise", nullable = false)
    private long amountPaise;
    @Column(nullable = false)
    private String currency;
    private String receipt;
    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private Status status = Status.CREATED;
    @Column(name = "created_at", nullable = false)
    private LocalDateTime createdAt = LocalDateTime.now();
    @Column(name = "verified_at")
    private LocalDateTime verifiedAt;
    public enum Status { CREATED, CAPTURED, VERIFIED }
    // Explicit getters/setters — Lombok @Data broken on Java 26
    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }
    public String getRazorpayOrderId() { return razorpayOrderId; }
    public void setRazorpayOrderId(String razorpayOrderId) { this.razorpayOrderId = razorpayOrderId; }
    public String getRazorpayPaymentId() { return razorpayPaymentId; }
    public void setRazorpayPaymentId(String razorpayPaymentId) { this.razorpayPaymentId = razorpayPaymentId; }
    public Long getTradeId() { return tradeId; }
    public void setTradeId(Long tradeId) { this.tradeId = tradeId; }
    public String getUserEmail() { return userEmail; }
    public void setUserEmail(String userEmail) { this.userEmail = userEmail; }
    public long getAmountPaise() { return amountPaise; }
    public void setAmountPaise(long amountPaise) { this.amountPaise = amountPaise; }
    public String getCurrency() { return currency; }
    public void setCurrency(String currency) { this.currency = currency; }
    public String getReceipt() { return receipt; }
    public void setReceipt(String receipt) { this.receipt = receipt; }
    public Status getStatus() { return status; }
    public void setStatus(Status status) { this.status = status; }
    public LocalDateTime getCreatedAt() { return createdAt; }
    public void setCreatedAt(LocalDateTime createdAt) { this.createdAt = createdAt; }
    public LocalDateTime getVerifiedAt() { return verifiedAt; }
    public void setVerifiedAt(LocalDateTime verifiedAt) { this.verifiedAt = verifiedAt; }
}
