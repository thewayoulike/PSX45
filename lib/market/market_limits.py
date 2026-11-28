"""Input and shared-budget validation, before importing expensive market libraries."""
import hashlib
import json
import os
import re
import urllib.request

SYMBOL = re.compile(r"^[A-Z0-9][A-Z0-9.-]{0,19}$", re.I)
PERIODS = {"1d", "5d", "1w", "1mo", "3mo", "6mo", "1y", "2y", "5y", "all", "max"}
BACKTEST_STRATEGIES = {"sma_momentum", "dual_sma_momentum", "rsi_momentum", "macd_crossover", "bollinger_mean_reversion",
                       "stochastic", "williams_r", "cci", "atr_breakout", "obv_momentum"}
INTERVALS = {"1m", "5m", "15m", "30m", "1h", "1d"}

def validate_query(q):
    mode = q.get("mode", "")
    if mode not in {"company", "dividends", "analysis", "intraday", "quote", "quotes", "indices", "actions", "calendar", "resolve", "adjustments", "extras", "filings", "depth", "blocks", "futures", "activity", "marketactivity", "workbook", "indexhistory", "backtest", "status"}:
        return "Invalid market-data mode"
    if mode in ("actions", "resolve"):
        symbols = q.get("symbols", "").split(",")
        if len(symbols) > 10 or any(not SYMBOL.fullmatch(s) for s in symbols):
            return "Use at most 10 valid stock symbols"
        if q.get("since") and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", q["since"]):
            return "Invalid since date"
        return None
    if mode in ("adjustments", "blocks", "marketactivity", "status"):
        return None
    if mode == "backtest" and (q.get("strategy", "") not in BACKTEST_STRATEGIES or q.get("years", "") not in ("1", "3", "5", "10", "20")):
        return "Unknown strategy or period"
    if mode == "indexhistory":
        return None if q.get("index", "") in {"KSE100", "KMI30"} else "Invalid index"
    if mode == "workbook":
        if not re.fullmatch(r"(20\d\d)?", q.get("year", "")):
            return "Invalid year"
        return None if re.fullmatch(r"[\w .&()/-]{0,60}", q.get("name", "")) else "Invalid sheet name"
    if mode == "filings" and not re.fullmatch(r"[\w .&%/-]{0,40}", q.get("contains", "")):
        return "Search words: letters and numbers only, up to 40 characters"
    if mode == "calendar":
        return None if re.fullmatch(r"(20\d\d)?", q.get("year", "")) else "Invalid year"
    if mode == "quotes":
        symbols = q.get("symbols", q.get("symbol", "")).split(",")
        if len(symbols) > 20 or any(not SYMBOL.fullmatch(s) for s in symbols):
            return "Use at most 20 valid stock symbols"
    elif mode == "intraday" and q.get("symbols"):
        # Batches share one 35 s worker; 8 stocks keep it well inside that limit.
        symbols = q["symbols"].split(",")
        if len(symbols) > 8 or any(not SYMBOL.fullmatch(s) for s in symbols):
            return "Use at most 8 valid stock symbols per intraday batch"
    elif mode != "indices":
        if not SYMBOL.fullmatch(q.get("symbol", q.get(mode, ""))):
            return "Invalid stock symbol"
    if q.get("period") and q["period"] not in PERIODS:
        return "Invalid period"
    if q.get("interval") and q["interval"] not in INTERVALS:
        return "Invalid interval"
    if mode == "indices" and q.get("index", q.get("name", "")) not in {"", "KSE100", "KMI30", "KSE-100", "KMI-30"}:
        return "Invalid index"
    return None

def allowed_request(ip):
    url = os.environ["SUPABASE_URL"].rstrip("/") + "/rest/v1/rpc/psx_rate_limit"
    key = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
    payload = json.dumps({"p_key": hashlib.sha256(("market-python:" + ip).encode()).hexdigest(), "p_max": 120, "p_seconds": 60}).encode()
    request = urllib.request.Request(url, data=payload, headers={"apikey": key, "Authorization": "Bearer " + key, "Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=5) as response:
        return json.load(response) is True
