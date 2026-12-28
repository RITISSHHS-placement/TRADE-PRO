package com.tradepro.dto;
/**
 * Request body for POST /api/payments/create-order.
 * `amount` is in paise (rupees * 100), as expected by Razorpay; it is only an
 * input for trade-less payments — when `tradeId` is present the backend
 * computes the amount from the trade itself and ignores the client value.
 */
public class CreateOrderRequest {
    private long amount;
    private String currency = "INR";
    private String receipt;
    private Long tradeId;
    public CreateOrderRequest() {}
    public long getAmount() { return amount; }
    public void setAmount(long amount) { this.amount = amount; }
    public String getCurrency() { return currency; }
    public void setCurrency(String currency) { this.currency = currency; }
    public String getReceipt() { return receipt; }
    public void setReceipt(String receipt) { this.receipt = receipt; }
    public Long getTradeId() { return tradeId; }
    public void setTradeId(Long tradeId) { this.tradeId = tradeId; }
}
