package com.tradepro.dto;

/**
 * Request body for POST /api/payments/create-order.
 * `amount` is in paise (rupees * 100), as expected by Razorpay.
 */
public class CreateOrderRequest {
    private long amount;
    private String currency = "INR";
    private String receipt;

    public CreateOrderRequest() {}

    public long getAmount() { return amount; }
    public void setAmount(long amount) { this.amount = amount; }

    public String getCurrency() { return currency; }
    public void setCurrency(String currency) { this.currency = currency; }

    public String getReceipt() { return receipt; }
    public void setReceipt(String receipt) { this.receipt = receipt; }
}
