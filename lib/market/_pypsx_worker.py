"""Runs in a bounded subprocess so timed-out upstream SDK work is terminated."""
import json
import sys
from pypsx_lib import get_backtest_payload, get_archive_status_payload, get_index_history_payload, get_stock_activity, get_market_activity_payload, get_workbook_payload, get_block_trades_payload, get_futures_payload, get_announcements_payload, get_market_depth_payload, get_stock_extras, get_adjustment_factors, get_calendar_payload, get_corporate_actions_batch, resolve_symbols, get_chart_analysis, get_company_info, get_dividend_snapshot, get_intraday_batch, get_intraday_ohlcv, get_quote, get_quotes, get_index_symbols_payload

def compute(q):
    mode = q["mode"]
    symbol = q.get("symbol", q.get(mode, ""))
    if mode == "company": return get_company_info(symbol)
    if mode == "dividends": return get_dividend_snapshot(symbol)
    if mode == "analysis": return get_chart_analysis(symbol, q.get("period", "6mo"))
    if mode == "intraday" and q.get("symbols"): return get_intraday_batch(q["symbols"], interval=q.get("interval", "5m"), period=q.get("period", "5d"))
    if mode == "intraday": return get_intraday_ohlcv(symbol, interval=q.get("interval", "5m"), period=q.get("period", "5d"))
    if mode == "quote": return get_quote(symbol)
    if mode == "actions": return get_corporate_actions_batch(q.get("symbols", symbol), q.get("since", ""))
    if mode == "calendar": return get_calendar_payload(q.get("year", ""))
    if mode == "adjustments": return get_adjustment_factors()
    if mode == "extras": return get_stock_extras(symbol)
    if mode == "filings": return get_announcements_payload(symbol, q.get("contains", ""))
    if mode == "depth": return get_market_depth_payload(symbol)
    if mode == "blocks": return get_block_trades_payload()
    if mode == "futures": return get_futures_payload(symbol)
    if mode == "activity": return get_stock_activity(symbol)
    if mode == "indexhistory": return get_index_history_payload(q.get("index", ""))
    if mode == "backtest": return get_backtest_payload(q.get("strategy", ""), symbol, q.get("years", ""))
    if mode == "status": return get_archive_status_payload()
    if mode == "marketactivity": return get_market_activity_payload()
    if mode == "workbook": return get_workbook_payload(q.get("year", ""), q.get("name", ""))
    if mode == "resolve": return resolve_symbols(q.get("symbols", symbol))
    if mode == "quotes": return get_quotes(q.get("symbols", symbol))
    return get_index_symbols_payload(q.get("index", q.get("name", "")))

if __name__ == "__main__":
    # Some upstream SDKs print progress to stdout. Keep protocol output separate.
    import contextlib
    with contextlib.redirect_stdout(sys.stderr):
        result = compute(json.loads(sys.argv[1]))
    print(json.dumps(result, default=str))
