package com.tradepro.controller;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.client.RestTemplate;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;

/**
 * Real-time market data proxy backed by Yahoo Finance v8 API.
 * Uses bounded timeouts, shared thread pool, and short-TTL caching to eliminate lag.
 */
@RestController
@RequestMapping("/api/market")
public class MarketDataController {

    private static final Logger log = LoggerFactory.getLogger(MarketDataController.class);
    private static final String YF_CHART = "https://query1.finance.yahoo.com/v8/finance/chart/";

    private final RestTemplate restTemplate;
    private final ObjectMapper mapper = new ObjectMapper();
    private final ExecutorService fetchPool = Executors.newFixedThreadPool(12);
    private final ConcurrentHashMap<String, CachedEntry> cache = new ConcurrentHashMap<>();

    private volatile List<ObjectNode> cachedNifty50Quotes = null;
    private volatile long cachedNifty50Ts = 0L;
    private final Object nifty50Lock = new Object();

    private static final Set<String> US_SYMBOLS = Set.of(
        "AAPL", "MSFT", "GOOGL", "GOOG", "AMZN", "NVDA", "META", "TSLA",
        "BRK-B", "JPM", "V", "MA", "NFLX", "AMD", "INTC", "DIS", "PYPL", "SPY", "QQQ"
    );

    private static final Map<String, String> INDEX_SYMBOLS = new LinkedHashMap<>();
    static {
        INDEX_SYMBOLS.put("NIFTY 50",                 "^NSEI");
        INDEX_SYMBOLS.put("NIFTY BANK",               "^NSEBANK");
        INDEX_SYMBOLS.put("NIFTY IT",                 "^CNXIT");
        INDEX_SYMBOLS.put("NIFTY PHARMA",             "^CNXPHARMA");
        INDEX_SYMBOLS.put("NIFTY AUTO",               "^CNXAUTO");
        INDEX_SYMBOLS.put("NIFTY FMCG",               "^CNXFMCG");
        INDEX_SYMBOLS.put("NIFTY METAL",              "^CNXMETAL");
        INDEX_SYMBOLS.put("NIFTY REALTY",             "^CNXREALTY");
        INDEX_SYMBOLS.put("NIFTY FINANCIAL SERVICES", "^CNXFINANCE");
        INDEX_SYMBOLS.put("NIFTY MIDCAP 100",         "^CNXMIDCAP");
        INDEX_SYMBOLS.put("NIFTY SMALLCAP 100",       "^CNXSC");
        INDEX_SYMBOLS.put("INDIA VIX",                "^INDIAVIX");
        INDEX_SYMBOLS.put("NIFTY NEXT 50",            "^NSMIDCP50");
        INDEX_SYMBOLS.put("SENSEX",                   "^BSESN");
    }

    private static final String[] NIFTY50_SYMBOLS = {
        "RELIANCE.NS","TCS.NS","HDFCBANK.NS","INFY.NS","ICICIBANK.NS",
        "SBIN.NS","BAJFINANCE.NS","BHARTIARTL.NS","KOTAKBANK.NS","WIPRO.NS",
        "HCLTECH.NS","AXISBANK.NS","LT.NS","ITC.NS","MARUTI.NS",
        "TITAN.NS","TATAMOTORS.NS","TATASTEEL.NS","ONGC.NS","NTPC.NS",
        "SUNPHARMA.NS","ULTRACEMCO.NS","NESTLEIND.NS","ASIANPAINT.NS","POWERGRID.NS",
        "COALINDIA.NS","ADANIENT.NS","ADANIPORTS.NS","BAJAJ-AUTO.NS","HEROMOTOCO.NS",
        "TATACONSUM.NS","INDIGO.NS","DRREDDY.NS","CIPLA.NS","APOLLOHOSP.NS",
        "EICHERMOT.NS","GRASIM.NS","DIVISLAB.NS","TECHM.NS","INDUSINDBK.NS",
        "POLYCAB.NS","HDFCLIFE.NS","SBILIFE.NS","TRENT.NS","VEDL.NS",
        "RECLTD.NS","PFC.NS","HINDALCO.NS","JSWSTEEL.NS","BAJAJFINSV.NS"
    };

    public MarketDataController() {
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(4000);
        factory.setReadTimeout(5000);
        this.restTemplate = new RestTemplate(factory);
    }

    @PreDestroy
    public void shutdownPool() {
        fetchPool.shutdownNow();
    }

    private static class CachedEntry {
        final String data;
        final long ts;
        CachedEntry(String data) { this.data = data; this.ts = System.currentTimeMillis(); }
        boolean isStale(long ms) { return System.currentTimeMillis() - ts > ms; }
    }

    /** All indices fetched in parallel */
    @GetMapping("/indices")
    public ResponseEntity<String> indices() {
        final String KEY = "indices";
        CachedEntry e = cache.get(KEY);
        if (e != null && !e.isStale(10_000)) return ok(e.data);

        try {
            List<Future<ObjectNode>> futures = new ArrayList<>();
            for (Map.Entry<String, String> kv : INDEX_SYMBOLS.entrySet()) {
                futures.add(fetchPool.submit(() -> {
                    try { return fetchSingleQuote(kv.getValue(), kv.getKey()); }
                    catch (Exception ex) {
                        log.debug("Index {} failed: {}", kv.getKey(), ex.getMessage());
                        return null;
                    }
                }));
            }

            ArrayNode arr = mapper.createArrayNode();
            for (Future<ObjectNode> f : futures) {
                try {
                    ObjectNode node = f.get(6, TimeUnit.SECONDS);
                    if (node != null) arr.add(node);
                } catch (Exception ignored) {}
            }

            if (arr.isEmpty() && e != null) return ok(e.data);
            ObjectNode result = mapper.createObjectNode();
            result.set("data", arr);
            String body = mapper.writeValueAsString(result);
            cache.put(KEY, new CachedEntry(body));
            return ok(body);
        } catch (Exception ex) {
            log.warn("indices error: {}", ex.getMessage());
            if (e != null) return ok(e.data);
            return err("Failed to fetch indices");
        }
    }

    @GetMapping("/nifty50")
    public ResponseEntity<String> nifty50() {
        final String KEY = "nifty50";
        CachedEntry e = cache.get(KEY);
        if (e != null && !e.isStale(15_000)) return ok(e.data);

        try {
            List<ObjectNode> stocks = getCachedNifty50Quotes();
            ArrayNode arr = mapper.createArrayNode();
            for (ObjectNode s : stocks) arr.add(s);
            ObjectNode result = mapper.createObjectNode();
            result.set("data", arr);
            String body = mapper.writeValueAsString(result);
            cache.put(KEY, new CachedEntry(body));
            return ok(body);
        } catch (Exception ex) {
            log.warn("nifty50 error: {}", ex.getMessage());
            if (e != null) return ok(e.data);
            return err("Failed to fetch nifty50");
        }
    }

    @GetMapping("/niftybank")
    public ResponseEntity<String> niftyBank() {
        String[] bankSyms = {
            "HDFCBANK.NS","ICICIBANK.NS","KOTAKBANK.NS","AXISBANK.NS","SBIN.NS",
            "INDUSINDBK.NS","BANDHANBNK.NS","FEDERALBNK.NS","IDFCFIRSTB.NS","AUBANK.NS",
            "CANBK.NS","PNB.NS","BANKBARODA.NS","UNIONBANK.NS","RBLBANK.NS"
        };
        return fetchBatchStocks("niftybank", bankSyms, 15_000);
    }

    @GetMapping("/gainers")
    public ResponseEntity<String> gainers() {
        final String KEY = "gainers";
        CachedEntry e = cache.get(KEY);
        if (e != null && !e.isStale(15_000)) return ok(e.data);

        try {
            List<ObjectNode> stocks = new ArrayList<>(getCachedNifty50Quotes());
            stocks.sort((a, b) -> Double.compare(
                b.get("perChange").asDouble(0),
                a.get("perChange").asDouble(0)));
            String body = buildNiftyList("NIFTY", stocks.subList(0, Math.min(15, stocks.size())));
            cache.put(KEY, new CachedEntry(body));
            return ok(body);
        } catch (Exception ex) {
            log.warn("gainers error: {}", ex.getMessage());
            if (e != null) return ok(e.data);
            return err("Failed to fetch gainers");
        }
    }

    @GetMapping("/losers")
    public ResponseEntity<String> losers() {
        final String KEY = "losers";
        CachedEntry e = cache.get(KEY);
        if (e != null && !e.isStale(15_000)) return ok(e.data);

        try {
            List<ObjectNode> stocks = new ArrayList<>(getCachedNifty50Quotes());
            stocks.sort((a, b) -> Double.compare(
                a.get("perChange").asDouble(0),
                b.get("perChange").asDouble(0)));
            String body = buildNiftyList("NIFTY", stocks.subList(0, Math.min(15, stocks.size())));
            cache.put(KEY, new CachedEntry(body));
            return ok(body);
        } catch (Exception ex) {
            log.warn("losers error: {}", ex.getMessage());
            if (e != null) return ok(e.data);
            return err("Failed to fetch losers");
        }
    }

    @GetMapping("/mostactive")
    public ResponseEntity<String> mostActive() {
        final String KEY = "mostactive";
        CachedEntry e = cache.get(KEY);
        if (e != null && !e.isStale(15_000)) return ok(e.data);

        try {
            List<ObjectNode> stocks = new ArrayList<>(getCachedNifty50Quotes());
            stocks.sort((a, b) -> Long.compare(
                b.get("trade_quantity").asLong(0),
                a.get("trade_quantity").asLong(0)));
            String body = buildNiftyList("NIFTY", stocks.subList(0, Math.min(20, stocks.size())));
            cache.put(KEY, new CachedEntry(body));
            return ok(body);
        } catch (Exception ex) {
            log.warn("mostactive error: {}", ex.getMessage());
            if (e != null) return ok(e.data);
            return err("Failed to fetch mostactive");
        }
    }

    @GetMapping("/stock/{symbol}")
    public ResponseEntity<String> stock(@PathVariable String symbol) {
        String sym = symbol.trim().toUpperCase();
        String yfsym = resolveYahooSymbol(sym);
        String key = "stock:" + sym;

        CachedEntry e = cache.get(key);
        if (e != null && !e.isStale(10_000)) return ok(e.data);

        try {
            ObjectNode node = fetchSingleQuote(yfsym, sym.replace(".NS", ""));
            if (node == null && !yfsym.equals(sym)) {
                node = fetchSingleQuote(sym, sym);
            }
            if (node == null) return err("No data for " + sym);
            String body = mapper.writeValueAsString(node);
            cache.put(key, new CachedEntry(body));
            return ok(body);
        } catch (Exception ex) {
            if (e != null) return ok(e.data);
            return err("Failed to fetch " + sym);
        }
    }

    /** Real historical OHLCV candlesticks from Yahoo Finance v8 */
    @GetMapping("/history/{symbol}")
    public ResponseEntity<String> history(
            @PathVariable String symbol,
            @RequestParam(defaultValue = "3mo") String range,
            @RequestParam(defaultValue = "1d") String interval) {
        String sym = symbol.trim().toUpperCase();
        String yfsym = resolveYahooSymbol(sym);
        String key = "history:" + sym + ":" + range + ":" + interval;

        CachedEntry e = cache.get(key);
        if (e != null && !e.isStale(30_000)) return ok(e.data);

        try {
            String url = YF_CHART + yfsym + "?interval=" + interval + "&range=" + range;
            ResponseEntity<String> resp = restTemplate.exchange(
                url, HttpMethod.GET, new HttpEntity<>(yfHeaders()), String.class);

            JsonNode root = mapper.readTree(resp.getBody());
            JsonNode resultArr = root.path("chart").path("result");
            if (!resultArr.isArray() || resultArr.isEmpty()) {
                return err("No historical data for " + sym);
            }

            JsonNode res0 = resultArr.get(0);
            JsonNode timestamps = res0.path("timestamp");
            JsonNode quote = res0.path("indicators").path("quote").get(0);
            JsonNode opens = quote.path("open");
            JsonNode highs = quote.path("high");
            JsonNode lows = quote.path("low");
            JsonNode closes = quote.path("close");
            JsonNode volumes = quote.path("volume");

            ArrayNode candles = mapper.createArrayNode();
            boolean isIntraday = interval.endsWith("m") || interval.endsWith("h");
            for (int i = 0; i < timestamps.size(); i++) {
                JsonNode o = opens.get(i);
                JsonNode h = highs.get(i);
                JsonNode l = lows.get(i);
                JsonNode c = closes.get(i);
                if (o == null || o.isNull() || h == null || h.isNull() || l == null || l.isNull() || c == null || c.isNull()) {
                    continue;
                }
                ObjectNode candle = mapper.createObjectNode();
                long ts = timestamps.get(i).asLong();
                if (isIntraday) {
                    candle.put("time", ts);
                } else {
                    String dateStr = java.time.Instant.ofEpochSecond(ts)
                        .atZone(java.time.ZoneOffset.UTC)
                        .toLocalDate()
                        .toString();
                    candle.put("time", dateStr);
                }
                candle.put("open", Math.round(o.asDouble() * 100.0) / 100.0);
                candle.put("high", Math.round(h.asDouble() * 100.0) / 100.0);
                candle.put("low", Math.round(l.asDouble() * 100.0) / 100.0);
                candle.put("close", Math.round(c.asDouble() * 100.0) / 100.0);
                candle.put("volume", volumes != null && volumes.get(i) != null && !volumes.get(i).isNull()
                    ? volumes.get(i).asLong(0) : 0L);
                candles.add(candle);
            }

            ObjectNode out = mapper.createObjectNode();
            out.put("symbol", sym);
            out.set("candles", candles);
            String body = mapper.writeValueAsString(out);
            cache.put(key, new CachedEntry(body));
            return ok(body);
        } catch (Exception ex) {
            log.warn("history error for {}: {}", sym, ex.getMessage());
            if (e != null) return ok(e.data);
            return err("Failed to fetch history for " + sym);
        }
    }

    // ────────────────────────────────────────────────────────────────────────
    // INTERNAL HELPERS
    // ────────────────────────────────────────────────────────────────────────

    private String resolveYahooSymbol(String sym) {
        if (INDEX_SYMBOLS.containsKey(sym)) return INDEX_SYMBOLS.get(sym);
        if (sym.startsWith("^") || sym.contains(".") || sym.endsWith("-USD") || US_SYMBOLS.contains(sym)) {
            return sym;
        }
        return sym + ".NS";
    }

    private ObjectNode fetchSingleQuote(String yfSymbol, String displayName) throws Exception {
        String url = YF_CHART + yfSymbol + "?interval=1d&range=1d";
        ResponseEntity<String> resp = restTemplate.exchange(
            url, HttpMethod.GET, new HttpEntity<>(yfHeaders()), String.class);

        JsonNode root = mapper.readTree(resp.getBody());
        JsonNode result = root.path("chart").path("result");
        if (!result.isArray() || result.isEmpty()) return null;

        JsonNode meta = result.get(0).path("meta");
        double price     = meta.path("regularMarketPrice").asDouble(0);
        double prevClose = meta.path("chartPreviousClose").asDouble(
            meta.path("previousClose").asDouble(price));
        double change    = price - prevClose;
        double changePct = prevClose > 0 ? (change / prevClose) * 100.0 : 0;
        double open      = meta.path("regularMarketOpen").asDouble(price);
        double high      = meta.path("regularMarketDayHigh").asDouble(price);
        double low       = meta.path("regularMarketDayLow").asDouble(price);
        long   volume    = meta.path("regularMarketVolume").asLong(0);
        double yearHigh  = meta.path("fiftyTwoWeekHigh").asDouble(0);
        double yearLow   = meta.path("fiftyTwoWeekLow").asDouble(0);

        String idx = displayName != null ? displayName
            : yfSymbol.replace(".NS", "").replace("^", "");

        ObjectNode n = mapper.createObjectNode();
        n.put("index",          idx);
        n.put("indexSymbol",    idx);
        n.put("last",           price);
        n.put("variation",      change);
        n.put("percentChange",  changePct);
        n.put("open",           open);
        n.put("high",           high);
        n.put("low",            low);
        n.put("previousClose",  prevClose);
        n.put("yearHigh",       yearHigh);
        n.put("yearLow",        yearLow);
        n.put("volume",         volume);
        n.put("symbol",         idx);
        n.put("ltp",            price);
        n.put("net_price",      changePct);
        n.put("perChange",      changePct);
        n.put("open_price",     open);
        n.put("high_price",     high);
        n.put("low_price",      low);
        n.put("prev_price",     prevClose);
        n.put("trade_quantity", volume);
        return n;
    }

    /** Shared 15s cache for NIFTY 50 batch so gainers/losers/mostactive/nifty50 never duplicate work */
    private List<ObjectNode> getCachedNifty50Quotes() throws Exception {
        long now = System.currentTimeMillis();
        if (cachedNifty50Quotes != null && !cachedNifty50Quotes.isEmpty() && (now - cachedNifty50Ts) < 15_000) {
            return cachedNifty50Quotes;
        }
        synchronized (nifty50Lock) {
            now = System.currentTimeMillis();
            if (cachedNifty50Quotes != null && !cachedNifty50Quotes.isEmpty() && (now - cachedNifty50Ts) < 15_000) {
                return cachedNifty50Quotes;
            }
            List<ObjectNode> fetched = fetchSymbolsInParallel(NIFTY50_SYMBOLS);
            if (!fetched.isEmpty()) {
                cachedNifty50Quotes = fetched;
                cachedNifty50Ts = System.currentTimeMillis();
            }
            return cachedNifty50Quotes != null ? cachedNifty50Quotes : fetched;
        }
    }

    private List<ObjectNode> fetchSymbolsInParallel(String[] symbols) {
        List<Future<ObjectNode>> futures = new ArrayList<>(symbols.length);
        for (String sym : symbols) {
            String display = sym.replace(".NS", "");
            futures.add(fetchPool.submit(() -> {
                try { return fetchSingleQuote(sym, display); }
                catch (Exception ex) { return null; }
            }));
        }

        List<ObjectNode> result = new ArrayList<>();
        for (Future<ObjectNode> f : futures) {
            try {
                ObjectNode n = f.get(6, TimeUnit.SECONDS);
                if (n != null) result.add(n);
            } catch (Exception ignored) {}
        }
        return result;
    }

    private ResponseEntity<String> fetchBatchStocks(String key, String[] symbols, long ttl) {
        CachedEntry e = cache.get(key);
        if (e != null && !e.isStale(ttl)) return ok(e.data);

        try {
            List<ObjectNode> list = fetchSymbolsInParallel(symbols);
            ArrayNode arr = mapper.createArrayNode();
            for (ObjectNode n : list) arr.add(n);

            ObjectNode result = mapper.createObjectNode();
            result.set("data", arr);
            String body = mapper.writeValueAsString(result);
            cache.put(key, new CachedEntry(body));
            return ok(body);
        } catch (Exception ex) {
            log.warn("{} batch error: {}", key, ex.getMessage());
            if (e != null) return ok(e.data);
            return err("Failed to fetch " + key);
        }
    }

    private String buildNiftyList(String scope, List<ObjectNode> stocks) throws Exception {
        ArrayNode arr = mapper.createArrayNode();
        for (ObjectNode s : stocks) arr.add(s);
        ObjectNode inner = mapper.createObjectNode();
        inner.set("data", arr);
        ObjectNode outer = mapper.createObjectNode();
        outer.set(scope, inner);
        outer.set("data", arr);
        return mapper.writeValueAsString(outer);
    }


    private static final String[] US_SCREENER_SYMBOLS = {
        "AAPL", "MSFT", "NVDA", "GOOGL", "AMZN", "META", "TSLA", "JPM", "V", "NFLX",
        "SPY", "QQQ", "VOO", "VTI", "SOXX", "IVV", "SCHD", "ARKK"
    };

    /** Live US Stocks & ETFs/Funds quotes (cached 15s) */
    @GetMapping("/us-stocks")
    public ResponseEntity<String> usStocks() {
        String key = "us-stocks";
        CachedEntry e = cache.get(key);
        if (e != null && !e.isStale(15_000)) return ok(e.data);

        try {
            List<CompletableFuture<ObjectNode>> futures = new ArrayList<>();
            for (String sym : US_SCREENER_SYMBOLS) {
                futures.add(CompletableFuture.supplyAsync(() -> {
                    try {
                        ObjectNode node = fetchSingleQuote(sym, sym);
                        if (node != null) {
                            node.put("exchange", "US");
                            node.put("currency", "USD");
                        }
                        return node;
                    } catch (Exception ex) {
                        return null;
                    }
                }, fetchPool));
            }
            ArrayNode arr = mapper.createArrayNode();
            for (CompletableFuture<ObjectNode> f : futures) {
                try {
                    ObjectNode n = f.get(5, TimeUnit.SECONDS);
                    if (n != null) arr.add(n);
                } catch (Exception ignored) {}
            }
            ObjectNode out = mapper.createObjectNode();
            out.set("data", arr);
            out.put("count", arr.size());
            out.put("timestamp", System.currentTimeMillis());
            String body = mapper.writeValueAsString(out);
            cache.put(key, new CachedEntry(body));
            return ok(body);
        } catch (Exception ex) {
            log.warn("us-stocks error: {}", ex.getMessage());
            if (e != null) return ok(e.data);
            return err("Failed to fetch US stocks");
        }
    }

    /** Universal live search across ALL NSE, BSE, US Stocks/ETFs, and Indian Mutual Funds (AMFI) */
    @GetMapping("/search")
    public ResponseEntity<String> search(
            @RequestParam String q,
            @RequestParam(defaultValue = "ALL") String market) {
        String query = q == null ? "" : q.trim();
        if (query.isEmpty()) {
            return ok("{\"data\":[],\"count\":0}");
        }
        String mkt = market == null ? "ALL" : market.trim().toUpperCase();
        String key = "search:" + mkt + ":" + query.toLowerCase();
        CachedEntry e = cache.get(key);
        if (e != null && !e.isStale(60_000)) return ok(e.data);

        try {
            String encoded = URLEncoder.encode(query, StandardCharsets.UTF_8);
            ArrayNode results = mapper.createArrayNode();

            if ("MF".equals(mkt)) {
                String url = "https://api.mfapi.in/mf/search?q=" + encoded;
                ResponseEntity<String> resp = restTemplate.exchange(url, HttpMethod.GET, new HttpEntity<>(yfHeaders()), String.class);
                JsonNode root = mapper.readTree(resp.getBody() != null ? resp.getBody() : "[]");
                if (root.isArray()) {
                    int limit = Math.min(root.size(), 40);
                    for (int i = 0; i < limit; i++) {
                        JsonNode item = root.get(i);
                        ObjectNode n = mapper.createObjectNode();
                        n.put("schemeCode", item.path("schemeCode").asText());
                        n.put("symbol", "MF-" + item.path("schemeCode").asText());
                        n.put("name", item.path("schemeName").asText());
                        n.put("exchange", "AMFI MF");
                        n.put("quoteType", "MUTUALFUND");
                        results.add(n);
                    }
                }
            } else {
                String url = "https://query1.finance.yahoo.com/v1/finance/search?q=" + encoded + "&quotesCount=35&newsCount=0";
                ResponseEntity<String> resp = restTemplate.exchange(url, HttpMethod.GET, new HttpEntity<>(yfHeaders()), String.class);
                JsonNode quotes = mapper.readTree(resp.getBody() != null ? resp.getBody() : "{}").path("quotes");
                if (quotes.isArray()) {
                    for (JsonNode item : quotes) {
                        String sym = item.path("symbol").asText("");
                        String exch = item.path("exchange").asText("");
                        String qtype = item.path("quoteType").asText("");
                        if (sym.isEmpty()) continue;

                        boolean isNse = sym.endsWith(".NS") || "NSI".equalsIgnoreCase(exch);
                        boolean isBse = sym.endsWith(".BO") || "BSE".equalsIgnoreCase(exch) || "BOM".equalsIgnoreCase(exch);
                        boolean isUs = !sym.contains(".") && ("EQUITY".equalsIgnoreCase(qtype) || "ETF".equalsIgnoreCase(qtype) || "MUTUALFUND".equalsIgnoreCase(qtype));

                        if ("NSE".equals(mkt) && !isNse) continue;
                        if ("BSE".equals(mkt) && !isBse) continue;
                        if ("INDIA".equals(mkt) && !(isNse || isBse)) continue;
                        if ("US".equals(mkt) && !isUs) continue;

                        ObjectNode n = mapper.createObjectNode();
                        n.put("symbol", sym);
                        n.put("shortSymbol", sym.replace(".NS", "").replace(".BO", ""));
                        n.put("name", item.path("shortname").asText(item.path("longname").asText(sym)));
                        n.put("exchange", isNse ? "NSE" : isBse ? "BSE" : (exch.isEmpty() ? "US" : exch));
                        n.put("quoteType", qtype.isEmpty() ? "EQUITY" : qtype);
                        n.put("sector", item.path("sector").asText(""));
                        results.add(n);
                    }
                }
            }

            ObjectNode out = mapper.createObjectNode();
            out.set("data", results);
            out.put("count", results.size());
            String body = mapper.writeValueAsString(out);
            cache.put(key, new CachedEntry(body));
            return ok(body);
        } catch (Exception ex) {
            log.warn("search error for {} ({}): {}", query, mkt, ex.getMessage());
            if (e != null) return ok(e.data);
            return err("Search failed for " + query);
        }
    }

    /** Live latest NAV for any Indian Mutual Fund scheme from AMFI (mfapi.in) */
    @GetMapping("/mf/{schemeCode}")
    public ResponseEntity<String> mutualFundNav(@PathVariable String schemeCode) {
        String code = schemeCode.trim();
        String key = "mf:" + code;
        CachedEntry e = cache.get(key);
        if (e != null && !e.isStale(300_000)) return ok(e.data);

        try {
            String url = "https://api.mfapi.in/mf/" + URLEncoder.encode(code, StandardCharsets.UTF_8) + "/latest";
            ResponseEntity<String> resp = restTemplate.exchange(url, HttpMethod.GET, new HttpEntity<>(yfHeaders()), String.class);
            JsonNode root = mapper.readTree(resp.getBody() != null ? resp.getBody() : "{}");
            JsonNode meta = root.path("meta");
            JsonNode latest = root.path("data").isArray() && root.path("data").size() > 0 ? root.path("data").get(0) : mapper.createObjectNode();

            ObjectNode out = mapper.createObjectNode();
            out.put("schemeCode", meta.path("scheme_code").asText(code));
            out.put("name", meta.path("scheme_name").asText("Scheme " + code));
            out.put("fundHouse", meta.path("fund_house").asText(""));
            out.put("category", meta.path("scheme_category").asText(""));
            out.put("schemeType", meta.path("scheme_type").asText(""));
            double nav = 0.0;
            try { nav = Double.parseDouble(latest.path("nav").asText("0")); } catch (Exception ignored) {}
            out.put("nav", nav);
            out.put("date", latest.path("date").asText(""));
            String body = mapper.writeValueAsString(out);
            cache.put(key, new CachedEntry(body));
            return ok(body);
        } catch (Exception ex) {
            log.warn("mf nav error for {}: {}", code, ex.getMessage());
            if (e != null) return ok(e.data);
            return err("Failed to fetch NAV for " + code);
        }
    }

    /** NOTE: Do NOT set Accept-Encoding: gzip/br — SimpleClientHttpRequestFactory does not auto-decompress */
    private HttpHeaders yfHeaders() {
        HttpHeaders h = new HttpHeaders();
        h.set("User-Agent",
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) " +
            "AppleWebKit/537.36 (KHTML, like Gecko) " +
            "Chrome/124.0.0.0 Safari/537.36");
        h.set("Accept",          "application/json,text/plain,*/*");
        h.set("Accept-Language", "en-US,en;q=0.9");
        h.set("Origin",          "https://finance.yahoo.com");
        h.set("Referer",         "https://finance.yahoo.com/");
        return h;
    }

    private ResponseEntity<String> ok(String body) {
        return ResponseEntity.ok()
            .contentType(MediaType.APPLICATION_JSON)
            .header("Cache-Control", "no-cache")
            .body(body);
    }

    private ResponseEntity<String> err(String msg) {
        return ResponseEntity.status(503)
            .contentType(MediaType.APPLICATION_JSON)
            .body("{\"error\":\"" + msg + "\",\"data\":[]}");
    }

    @Scheduled(fixedRate = 300_000)
    public void evictCache() {
        cache.entrySet().removeIf(e -> e.getValue().isStale(600_000));
        log.debug("Market cache evicted");
    }
}
