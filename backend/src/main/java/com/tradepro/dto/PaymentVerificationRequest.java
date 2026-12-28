package com.tradepro.dto;

public class PaymentVerificationRequest {
    private Long tradeId;
    private String paymentReference;
    private String razorpayOrderId;
    private String razorpayPaymentId;
    private String razorpaySignature;

    public PaymentVerificationRequest() {}

    public PaymentVerificationRequest(Long tradeId, String paymentReference) {
        this.tradeId = tradeId;
        this.paymentReference = paymentReference;
    }

    public Long getTradeId() { return tradeId; }
    public void setTradeId(Long tradeId) { this.tradeId = tradeId; }

    public String getPaymentReference() { return paymentReference; }
    public void setPaymentReference(String paymentReference) { this.paymentReference = paymentReference; }

    public String getRazorpayOrderId() { return razorpayOrderId; }
    public void setRazorpayOrderId(String razorpayOrderId) { this.razorpayOrderId = razorpayOrderId; }

    public String getRazorpayPaymentId() { return razorpayPaymentId; }
    public void setRazorpayPaymentId(String razorpayPaymentId) { this.razorpayPaymentId = razorpayPaymentId; }

    public String getRazorpaySignature() { return razorpaySignature; }
    public void setRazorpaySignature(String razorpaySignature) { this.razorpaySignature = razorpaySignature; }

    /** True when the payload carries Razorpay checkout results that need HMAC verification. */
    public boolean hasRazorpayFields() {
        return razorpayOrderId != null && razorpayPaymentId != null && razorpaySignature != null;
    }
}
