package com.tradepro.service;

import com.tradepro.entity.Trade;
import com.tradepro.entity.User;
import com.tradepro.repository.TradeRepository;
import com.tradepro.repository.UserRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.List;

@Service
@Transactional
public class TradeService {

    private final TradeRepository tradeRepository;
    private final UserRepository  userRepository;

    public TradeService(TradeRepository tradeRepository, UserRepository userRepository) {
        this.tradeRepository = tradeRepository;
        this.userRepository  = userRepository;
    }

    // ── Email-based (IDOR-safe) ───────────────────────────────────

    public Trade placeTradeByEmail(String email, Trade trade) {
        return placeTradeByEmail(email, trade, false);
    }

    public Trade placeTradeByEmail(String email, Trade trade, boolean awaitPayment) {
        User user = requireUser(email);
        return doPlaceTrade(user, trade, awaitPayment);
    }

    public List<Trade> getUserTradesByEmail(String email) {
        return tradeRepository.findByUserOrderByOrderTimeDesc(requireUser(email));
    }

    public List<Trade> getOpenPositionsByEmail(String email) {
        return tradeRepository.findByUserAndStatus(requireUser(email), Trade.Status.PENDING);
    }

    public Trade cancelTradeByEmail(String email, Long tradeId) {
        Trade trade = tradeRepository.findById(tradeId)
            .orElseThrow(() -> new RuntimeException("Trade not found"));
        if (!trade.getUser().getEmail().equals(email)) {
            throw new SecurityException("Access denied: trade does not belong to you");
        }
        if (trade.getStatus() == Trade.Status.COMPLETE) {
            throw new RuntimeException("Cannot cancel completed trade");
        }
        trade.setStatus(Trade.Status.CANCELLED);
        return tradeRepository.save(trade);
    }

    public Double getTotalPnlByEmail(String email) {
        Double pnl = tradeRepository.getTotalPnlForUser(requireUser(email));
        return pnl != null ? pnl : 0.0;
    }

    // ── Legacy userId-based (internal use only) ───────────────────

    public Trade placeTrade(Long userId, Trade trade) {
        return doPlaceTrade(requireById(userId), trade, false);
    }

    public List<Trade> getUserTrades(Long userId) {
        return tradeRepository.findByUserOrderByOrderTimeDesc(requireById(userId));
    }

    public List<Trade> getOpenPositions(Long userId) {
        return tradeRepository.findByUserAndStatus(requireById(userId), Trade.Status.PENDING);
    }

    public Trade cancelTrade(Long userId, Long tradeId) {
        Trade trade = tradeRepository.findById(tradeId)
            .orElseThrow(() -> new RuntimeException("Trade not found"));
        if (!trade.getUser().getId().equals(userId)) {
            throw new SecurityException("Access denied");
        }
        if (trade.getStatus() == Trade.Status.COMPLETE) {
            throw new RuntimeException("Cannot cancel completed trade");
        }
        trade.setStatus(Trade.Status.CANCELLED);
        return tradeRepository.save(trade);
    }

    public Double getTotalPnl(Long userId) {
        Double pnl = tradeRepository.getTotalPnlForUser(requireById(userId));
        return pnl != null ? pnl : 0.0;
    }

    // ── Private helpers ───────────────────────────────────────────

    private User requireUser(String email) {
        return userRepository.findByEmail(email)
            .orElseThrow(() -> new RuntimeException("User not found"));
    }

    private User requireById(Long userId) {
        return userRepository.findById(userId)
            .orElseThrow(() -> new RuntimeException("User not found"));
    }

    private Trade doPlaceTrade(User user, Trade trade, boolean awaitPayment) {
        if (!Boolean.TRUE.equals(user.getTradingEnabled())) {
            throw new RuntimeException("Trading is disabled for this account");
        }
        if (Boolean.TRUE.equals(user.getKillSwitchActive())) {
            throw new RuntimeException("Kill switch is active. All trading is halted.");
        }
        if (trade.getSymbol() == null || trade.getSymbol().isBlank()) {
            throw new IllegalArgumentException("Symbol is required");
        }
        if (trade.getQuantity() == null || trade.getQuantity() <= 0) {
            throw new IllegalArgumentException("Quantity must be greater than zero");
        }
        if (trade.getPrice() == null || trade.getPrice() <= 0) {
            throw new IllegalArgumentException("Price must be greater than zero");
        }
        if (trade.getSide() == null) {
            throw new IllegalArgumentException("Order side (BUY/SELL) is required");
        }

        trade.setSymbol(trade.getSymbol().trim().toUpperCase());
        if (trade.getExchange() == null || trade.getExchange().isBlank()) {
            trade.setExchange("NSE");
        }
        if (trade.getSegment() == null) {
            trade.setSegment(Trade.Segment.EQUITY);
        }
        if (trade.getOrderType() == null) {
            trade.setOrderType(Trade.OrderType.MARKET);
        }

        double orderValue = trade.getPrice() * trade.getQuantity();
        if (user.getPerTradeLimit() != null && user.getPerTradeLimit() > 0 && orderValue > user.getPerTradeLimit()) {
            throw new IllegalArgumentException(
                String.format("Order value exceeds your per-trade limit of %.2f", user.getPerTradeLimit()));
        }

        // Compute realistic brokerage & statutory charges
        double brokerage = round2(Math.min(20.0, orderValue * 0.0003));
        double stt = round2(orderValue * 0.001);
        double exchangeCharges = round2(orderValue * 0.0000325);
        double gst = round2((brokerage + exchangeCharges) * 0.18);
        double totalCharges = round2(brokerage + stt + exchangeCharges + gst);

        trade.setBrokerage(brokerage);
        trade.setStt(stt);
        trade.setExchangeCharges(exchangeCharges);
        trade.setGst(gst);
        trade.setTotalCharges(totalCharges);
        trade.setUser(user);
        trade.setStatus(Trade.Status.PENDING);
        trade.setOrderTime(LocalDateTime.now());
        trade.setPnl(0.0);

        boolean executeNow = trade.getOrderType() == Trade.OrderType.MARKET
            && !(awaitPayment && trade.getSide() == Trade.Side.BUY);

        if (executeNow) {
            double available = user.getWalletBalance() != null ? user.getWalletBalance() : 0.0;
            if (trade.getSide() == Trade.Side.BUY) {
                double required = round2(orderValue + totalCharges);
                if (available < required) {
                    throw new IllegalArgumentException(
                        String.format("Insufficient funds. Available: ₹%.2f, Required: ₹%.2f. Please add funds first.", available, required));
                }
                user.setWalletBalance(round2(available - required));
                userRepository.save(user);
            } else if (trade.getSide() == Trade.Side.SELL) {
                long owned = computeOwnedQuantity(user, trade.getSymbol());
                if (owned < trade.getQuantity()) {
                    throw new IllegalArgumentException(
                        String.format("Insufficient holdings. You own %d shares of %s.", owned, trade.getSymbol()));
                }
                double avgBuyPrice = computeAverageBuyPrice(user, trade.getSymbol());
                if (avgBuyPrice > 0) {
                    double grossPnl = (trade.getPrice() - avgBuyPrice) * trade.getQuantity();
                    trade.setPnl(round2(grossPnl - totalCharges));
                }
                double netProceeds = Math.max(0.0, round2(orderValue - totalCharges));
                user.setWalletBalance(round2(available + netProceeds));
                userRepository.save(user);
            }

            trade.setStatus(Trade.Status.COMPLETE);
            trade.setExecutedQuantity(trade.getQuantity());
            trade.setExecutedPrice(trade.getPrice());
            trade.setExecutionTime(LocalDateTime.now());
        }

        return tradeRepository.save(trade);
    }

    private long computeOwnedQuantity(User user, String symbol) {
        List<Trade> userTrades = tradeRepository.findByUserOrderByOrderTimeDesc(user);
        long netQty = 0;
        for (Trade t : userTrades) {
            if (t.getStatus() == Trade.Status.COMPLETE && symbol.equalsIgnoreCase(t.getSymbol())) {
                int q = t.getExecutedQuantity() != null && t.getExecutedQuantity() > 0
                    ? t.getExecutedQuantity()
                    : (t.getQuantity() != null ? t.getQuantity() : 0);
                if (t.getSide() == Trade.Side.BUY) netQty += q;
                else if (t.getSide() == Trade.Side.SELL) netQty -= q;
            }
        }
        return Math.max(0L, netQty);
    }

    private double computeAverageBuyPrice(User user, String symbol) {
        List<Trade> userTrades = tradeRepository.findByUserOrderByOrderTimeDesc(user);
        double totalCost = 0.0;
        long totalQty = 0;
        for (Trade t : userTrades) {
            if (t.getStatus() == Trade.Status.COMPLETE
                    && t.getSide() == Trade.Side.BUY
                    && symbol.equalsIgnoreCase(t.getSymbol())) {
                double p = t.getExecutedPrice() != null ? t.getExecutedPrice() : (t.getPrice() != null ? t.getPrice() : 0.0);
                int q = t.getExecutedQuantity() != null && t.getExecutedQuantity() > 0 ? t.getExecutedQuantity() : (t.getQuantity() != null ? t.getQuantity() : 0);
                totalCost += p * q;
                totalQty += q;
            }
        }
        return totalQty > 0 ? totalCost / totalQty : 0.0;
    }

    private double round2(double v) {
        return Math.round(v * 100.0) / 100.0;
    }
}
