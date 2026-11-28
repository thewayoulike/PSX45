import sys
import types
import unittest
from pathlib import Path
from unittest.mock import patch

import pandas as pd

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "lib" / "market"))

import pypsx_lib
from market_limits import validate_query


class ActionRows(unittest.TestCase):
    def test_bonus_right_split_rows(self):
        row = pypsx_lib.normalize_action_row({"ex_date": pd.Timestamp("2026-03-12"), "kind": "bonus+dividend", "bonus_pct": 10, "dividend_rs": 2.5, "applied": True})
        self.assertEqual(row, {"exDate": "2026-03-12", "kind": ["bonus", "dividend"], "bonusPercent": 10.0, "dividendRs": 2.5})
        split = pypsx_lib.normalize_action_row({"ex_date": "2026-05-05", "kind": "split", "price_factor": 0.5})
        self.assertEqual(split["splitRatio"], 2.0)
        quarantined = pypsx_lib.normalize_action_row({"ex_date": "2026-06-01", "kind": "right", "right_pct": 20, "applied": False, "reject_reason": "unverified"})
        self.assertEqual((quarantined["applied"], quarantined["rejectReason"]), (False, "unverified"))

    def test_batch_drops_dividend_only_rows(self):
        mod = types.ModuleType("pypsx")
        mod.get_corporate_actions = lambda symbol, **kw: pd.DataFrame({"ex_date": ["2026-01-01", "2026-03-12"], "kind": ["dividend", "bonus"], "bonus_pct": [None, 10], "dividend_rs": [3, None]})
        with patch.object(pypsx_lib, "_require_pypsx_keys", return_value=None), patch.dict(sys.modules, {"pypsx": mod}):
            payload = pypsx_lib.get_corporate_actions_batch("hubc,OGDC")
        self.assertEqual([a["exDate"] for a in payload["actions"]["HUBC"]], ["2026-03-12"])
        self.assertIn("bonus_pct", payload["columns"])


class Calendar(unittest.TestCase):
    def test_open_flag_shape(self):
        df = pd.DataFrame({"date": ["2026-11-09", "2026-11-10"], "is_open": [False, True], "holiday": ["Iqbal Day", ""]})
        self.assertEqual(pypsx_lib.calendar_holidays(df, "2026-01-01", "2026-12-31"), [{"date": "2026-11-09", "note": "Iqbal Day"}])

    def test_sessions_only_shape(self):
        df = pd.DataFrame({"session_date": ["2026-11-06", "2026-11-10"]})  # Mon 9 Nov missing
        self.assertEqual([h["date"] for h in pypsx_lib.calendar_holidays(df, "2026-01-01", "2026-12-31")], ["2026-11-09"])


class Limits(unittest.TestCase):
    def test_new_modes(self):
        self.assertIsNone(validate_query({"mode": "actions", "symbols": "HUBC,OGDC"}))
        self.assertIsNotNone(validate_query({"mode": "actions", "symbols": ",".join(["A"] * 11)}))
        self.assertIsNone(validate_query({"mode": "calendar", "year": "2026"}))
        self.assertIsNotNone(validate_query({"mode": "calendar", "year": "abc"}))
        self.assertIsNone(validate_query({"mode": "resolve", "symbols": "LINDE"}))


class AdjustmentFactors(unittest.TestCase):
    def test_market_wide_factors_compound_and_skip_quarantined(self):
        def actions(kind=None, start=None, max_rows=None):
            if kind == "bonus":
                return pd.DataFrame({"symbol": ["HUBC", "OGDC", "PSO"], "ex_date": ["2026-03-12", "2026-04-01", "2026-04-02"], "kind": ["bonus", "bonus+dividend", "bonus"], "bonus_pct": [10, 25, 50], "applied": [True, True, False]})
            return pd.DataFrame({"symbol": ["HUBC"], "ex_date": ["2026-03-12"], "kind": ["split"], "price_factor": [0.5]})
        mod = types.ModuleType("pypsx")
        mod.get_corporate_actions = actions
        with patch.object(pypsx_lib, "_require_pypsx_keys", return_value=None), patch.dict(sys.modules, {"pypsx": mod}):
            payload = pypsx_lib.get_adjustment_factors()
        self.assertEqual(payload["factors"], {"HUBC": [["2026-03-12", 2.2]], "OGDC": [["2026-04-01", 1.25]]})
        self.assertIsNone(validate_query({"mode": "adjustments"}))


class StockExtras(unittest.TestCase):
    def _mod(self):
        mod = types.ModuleType("pypsx")
        mod.get_circuit_limits = lambda symbol, **kw: pd.DataFrame({"date": ["2026-11-26", "2026-11-27"], "upper_limit": [110.0, 112.5], "lower_limit": [90.0, 92.1]})
        mod.get_var_haircuts = lambda symbol, **kw: pd.DataFrame({"date": ["2026-11-26", "2026-11-27"], "var": [0.18, 0.2], "haircut": [0.25, 0.25]})
        mod.get_fundamentals = lambda symbol, **kw: pd.DataFrame({"statement": ["income_statement"] * 4, "item": ["sales", "eps", "sales", "eps"], "year": [2009, 2009, 2025, 2025], "value": [100, 1.5, 900, 12.25]})
        mod.get_announcements = lambda symbol, **kw: pd.DataFrame({"date": [pd.Timestamp("2026-10-01 14:05"), pd.Timestamp("2026-11-20")], "title": ["Board meeting", "Final dividend"], "pdf_url": ["https://dps.psx.com.pk/a.pdf", ""]})
        mod.get_market_depth = lambda symbol: {"bids": [{"price": 100, "qty": 500, "orders": 3}, {"price": 0, "qty": 1}], "asks": [{"price": 100.5, "qty": 200, "orders": 1}]}
        return mod

    def _run(self, fn, *args):
        with patch.object(pypsx_lib, "_require_pypsx_keys", return_value=None), patch.dict(sys.modules, {"pypsx": self._mod()}):
            return fn(*args)

    def test_extras(self):
        out = self._run(pypsx_lib.get_stock_extras, "hubc")
        self.assertEqual((out["circuit"]["date"], out["circuit"]["upper"], out["circuit"]["lower"]), ("2026-11-27", 112.5, 92.1))
        self.assertEqual(out["risk"]["latest"], {"date": "2026-11-27", "var": 20.0, "haircut": 25.0})
        self.assertEqual([r["year"] for r in out["financials"]], ["2025", "2009"])
        self.assertEqual(out["financials"][0]["eps"], "12.25")

    def test_circuit_prefers_ready_market_and_psx_rule(self):
        df = pd.DataFrame({"symbol": ["X"] * 3, "date": ["2026-11-27"] * 3, "market": ["FUT", "REG", "ODL"],
                           "upper_limit": [26.81, 25.64, 26.81], "lower_limit": [19.81, 20.98, 19.81], "ldcp": [23.31] * 3})
        got = pypsx_lib.circuit_limits_from(df)
        self.assertEqual((got["upper"], got["lower"], got["basis"]), (25.64, 20.98, "exchange"))
        wide = pd.DataFrame({"date": ["2026-11-27"], "market": ["REG"], "upper_limit": [26.81], "lower_limit": [19.81], "ldcp": [23.31]})
        got = pypsx_lib.circuit_limits_from(wide)
        self.assertEqual((got["upper"], got["lower"], got["basis"]), (25.64, 20.98, "rule"))
        cheap = pd.DataFrame({"date": ["2026-11-27"], "market": ["FUT"], "upper_limit": [6.0], "lower_limit": [4.0], "ldcp": [5.0]})
        got = pypsx_lib.circuit_limits_from(cheap)
        self.assertEqual((got["upper"], got["lower"], got["basis"]), (6.0, 4.0, "rule"))

    def test_statements_skip_ratio_lines(self):
        df = pd.DataFrame({"item": ["net profit margin", "profit after taxation", "eps growth", "earnings per share"], "year": [2025] * 4, "value": [17, 73500000, 12, 51.69]})
        row = pypsx_lib.pypsx_statements(df)["annual"]["financials"][0]
        self.assertEqual((row["profitAfterTax"], row["eps"]), ("73,500,000", "51.69"))

    def test_filings_and_depth(self):
        filings = self._run(pypsx_lib.get_announcements_payload, "HUBC", "")
        self.assertEqual([i["title"] for i in filings["items"]], ["Final dividend", "Board meeting"])
        self.assertEqual(filings["items"][1], {"date": "2026-10-01", "title": "Board meeting", "time": "14:05", "link": "https://dps.psx.com.pk/a.pdf"})
        depth = self._run(pypsx_lib.get_market_depth_payload, "HUBC")
        self.assertEqual(depth["bids"], [{"price": 100.0, "qty": 500.0, "orders": 3.0}])
        self.assertEqual(depth["asks"][0]["price"], 100.5)

    def test_limits(self):
        self.assertIsNone(validate_query({"mode": "extras", "symbol": "HUBC"}))
        self.assertIsNone(validate_query({"mode": "filings", "symbol": "HUBC", "contains": "dividend"}))
        self.assertIsNotNone(validate_query({"mode": "filings", "symbol": "HUBC", "contains": "<script>"}))
        self.assertIsNotNone(validate_query({"mode": "depth", "symbol": "bad sym"}))


class BlocksAndFutures(unittest.TestCase):
    def test_block_rows(self):
        df = pd.DataFrame({"date": ["2026-11-20", "2026-11-26"], "symbol": ["hubc", "OGDC"], "quantity": [500000, 1000000], "rate": [200.0, 250.5], "market": ["REG", "REG"]})
        items, cols = pypsx_lib.block_trade_rows(df)
        self.assertEqual([i["symbol"] for i in items], ["OGDC", "HUBC"])
        self.assertEqual(items[0]["value"], 250500000.0)
        self.assertIn("rate", cols)

    def test_futures(self):
        prices = pd.DataFrame({"date": ["2026-11-26", "2026-11-26", "2026-11-27", "2026-11-27"], "contract": ["OGDC-DEC", "OGDC-JAN", "OGDC-DEC", "OGDC-JAN"], "settlement_price": [251, 253, 252, 254.5]})
        oi = pd.DataFrame({"date": ["2026-11-26", "2026-11-27", "2026-11-27"], "open_interest": [1000, 700, 600], "oi_change": [5, 6, 7]})
        out = pypsx_lib.futures_from(prices, oi)
        self.assertEqual(out["date"], "2026-11-27")
        self.assertEqual([c["contract"] for c in out["contracts"]], ["OGDC-DEC", "OGDC-JAN"])
        self.assertEqual(out["series"], [{"date": "2026-11-26", "price": 251.0}, {"date": "2026-11-27", "price": 252.0}])
        self.assertEqual(out["oi"], [{"date": "2026-11-26", "oi": 1000.0}, {"date": "2026-11-27", "oi": 1300.0}])
        empty = pypsx_lib.futures_from(None, None)
        self.assertEqual((empty["contracts"], empty["oi"]), ([], []))

    def test_limits(self):
        self.assertIsNone(validate_query({"mode": "blocks"}))
        self.assertIsNone(validate_query({"mode": "futures", "symbol": "OGDC"}))
        self.assertIsNotNone(validate_query({"mode": "futures", "symbol": "bad sym"}))


class MarketActivity(unittest.TestCase):
    def test_stock_series_picks_metric(self):
        df = pd.DataFrame({"date": ["2026-11-26", "2026-11-27", "2026-11-27"], "symbol": ["OGDC"] * 3, "mts_balance": [100, 120, 30], "balance_chg": [1, 2, 3]})
        out = pypsx_lib.metric_series(df, pypsx_lib._MTS_WORDS)
        self.assertEqual(out["metric"], "mts_balance")
        self.assertEqual(out["series"], [{"date": "2026-11-26", "value": 100.0}, {"date": "2026-11-27", "value": 150.0}])
        fallback = pypsx_lib.metric_series(pd.DataFrame({"date": ["2026-11-27"], "symbol": ["X"], "foo": [7]}), pypsx_lib._SHORT_WORDS)
        self.assertEqual((fallback["metric"], fallback["series"][0]["value"]), ("foo", 7.0))

    def test_leaders(self):
        df = pd.DataFrame({"date": ["2026-11-21", "2026-11-27", "2026-11-21", "2026-11-27"], "symbol": ["A", "A", "B", "B"], "balance": [100, 150, 500, 400]})
        latest = pypsx_lib.metric_leaders(df, pypsx_lib._MTS_WORDS, latest_only=True)
        self.assertEqual([(i["symbol"], i["value"], i["changePct"]) for i in latest["items"]], [("B", 400.0, -20.0), ("A", 150.0, 50.0)])
        summed = pypsx_lib.metric_leaders(df, pypsx_lib._MTS_WORDS, latest_only=False)
        self.assertEqual(summed["items"][0], {"symbol": "B", "value": 900.0})

    def test_post_close_without_symbol_column(self):
        df = pd.DataFrame({"date": ["2026-11-27"], "volume": [5000], "price": [101.5]})
        items, _ = pypsx_lib.post_close_rows(df, "OGDC")
        self.assertEqual(items[0]["symbol"], "OGDC")
        self.assertEqual(items[0]["value"], 507500.0)

    def test_workbook_and_limits(self):
        index = pd.DataFrame({"year": [2024], "sheet": ["Master Data Entry"], "cells": [9535], "rows": [804], "columns": [20]})
        grid = pd.DataFrame([["Market capitalisation", None, 100.5], [None, None, None], ["Listed companies", None, 524]])
        calls = []
        mod = types.ModuleType("pypsx")
        mod.get_market_workbook = lambda **kw: calls.append(kw) or (grid if kw.get("sheet") else index)
        with patch.object(pypsx_lib, "_require_pypsx_keys", return_value=None), patch.dict(sys.modules, {"pypsx": mod}):
            out = pypsx_lib.get_workbook_payload("2024")
        self.assertEqual(calls, [{"year": 2024}, {"year": 2024, "sheet": "Master Data Entry"}])
        self.assertEqual((out["sheets"], out["sheet"]), (["Master Data Entry"], "Master Data Entry"))
        self.assertEqual(out["rows"], [["Market capitalisation", 100.5], ["Listed companies", 524.0]])
        self.assertIsNone(validate_query({"mode": "workbook", "year": "2025", "name": "Turnover"}))
        self.assertIsNotNone(validate_query({"mode": "workbook", "year": "1999"}))
        self.assertIsNone(validate_query({"mode": "marketactivity"}))
        self.assertIsNone(validate_query({"mode": "activity", "symbol": "OGDC"}))


class Benchmarks(unittest.TestCase):
    def test_index_bars(self):
        df = pd.DataFrame({"date": ["2001-01-03", "2001-01-02", "bad"], "open": [1500, 1490, 1], "high": [1510, 1495, 1], "low": [1480, 1470, 1], "close": [1505, 1492, None], "volume": [10, 20, 30]})
        bars = pypsx_lib.index_bars_from(df)
        self.assertEqual([b["date"] for b in bars], ["2001-01-02", "2001-01-03"])
        self.assertEqual(bars[1], {"date": "2001-01-03", "open": 1500.0, "high": 1510.0, "low": 1480.0, "close": 1505.0, "volume": 10.0})
        only_close = pypsx_lib.index_bars_from(pd.DataFrame({"date": ["2001-01-02"], "index_value": [1492]}))
        self.assertEqual(only_close[0]["high"], 1492.0)

    def test_index_history_tries_aliases(self):
        mod = types.ModuleType("pypsx")
        def hist(name, **kw):
            if name == "KSE100":
                raise ValueError("unknown index")
            return pd.DataFrame({"date": ["2001-01-02"], "close": [1492]})
        mod.get_index_history = hist
        with patch.object(pypsx_lib, "_require_pypsx_keys", return_value=None), patch.dict(sys.modules, {"pypsx": mod}):
            out = pypsx_lib.get_index_history_payload("KSE100")
        self.assertEqual(out["bars"][0]["close"], 1492.0)
        self.assertEqual(pypsx_lib.get_index_history_payload("XYZ"), {"error": "Invalid index"})
        self.assertIsNone(validate_query({"mode": "indexhistory", "index": "KMI30"}))
        self.assertIsNotNone(validate_query({"mode": "indexhistory", "index": "KSE30"}))

    def test_sector_map_and_members(self):
        mod = types.ModuleType("pypsx")
        mod.list_sectors = lambda: ["CEMENT", "FERTILIZER"]
        mod.get_sector_symbols = lambda n: {"CEMENT": ["luck", "DGKC"], "FERTILIZER": ["FFC"]}[n]
        mod.get_index_symbols = lambda name, date=None: [] if date and date.endswith(("1", "3", "5", "7", "9")) else ["A", "B"]
        self.assertEqual(pypsx_lib.sector_map(mod), {"LUCK": "CEMENT", "DGKC": "CEMENT", "FFC": "FERTILIZER"})
        with patch.object(pypsx_lib, "_require_pypsx_keys", return_value=None):
            self.assertEqual(pypsx_lib.official_members(mod, "KSE-100"), ["A", "B"])
        with patch.object(pypsx_lib, "_require_pypsx_keys", return_value={"error": "x"}):
            self.assertEqual(pypsx_lib.official_members(mod, "KSE-100"), [])


class TradingTools(unittest.TestCase):
    def test_backtest_payload(self):
        class Result:
            total_return = 42.5
            sharpe_ratio = 0.91
            max_drawdown = -18.2
            trades = pd.DataFrame({"symbol": ["OGDC"] * 7})
            equity_curve = pd.DataFrame({"date": pd.date_range("2016-01-01", periods=1000), "equity": range(1000)})
            metrics = {"win_rate": 0.55, "label": "x"}
            engine_version = "2.9"
        calls = []
        mod = types.ModuleType("pypsx")
        mod.backtest = lambda strategy, symbols, **kw: calls.append((strategy, symbols, kw)) or Result()
        with patch.object(pypsx_lib, "_require_pypsx_keys", return_value=None), patch.dict(sys.modules, {"pypsx": mod}):
            out = pypsx_lib.get_backtest_payload("rsi_momentum", "ogdc", "10")
        self.assertEqual(calls[0][:2], ("rsi_momentum", ["OGDC"]))
        self.assertEqual((out["totalReturn"], out["sharpe"], out["maxDrawdown"], out["trades"]), (42.5, 0.91, -18.2, 7))
        self.assertEqual(len(out["equity"]), 300)
        self.assertEqual(out["equity"][-1]["equity"], 999.0)
        self.assertEqual(out["metrics"], {"win_rate": 0.55})
        self.assertEqual(pypsx_lib.get_backtest_payload("evil", "OGDC", "10"), {"error": "Unknown strategy or period"})
        self.assertIsNone(validate_query({"mode": "backtest", "symbol": "OGDC", "strategy": "cci", "years": "5"}))
        self.assertIsNotNone(validate_query({"mode": "backtest", "symbol": "OGDC", "strategy": "cci", "years": "7"}))

    def test_equity_from_list_and_status(self):
        pts = pypsx_lib.equity_points([{"date": "2026-01-01", "equity": 100}, {"date": "2026-01-02", "equity": 101}])
        self.assertEqual(pts[1], {"date": "2026-01-02", "equity": 101.0})
        mod = types.ModuleType("pypsx")
        mod.get_archive_status = lambda: {"datasets": {"daily": {"max_date": "2026-11-27", "last_refreshed": "2026-11-27T16:40:00"}}, "runs": []}
        with patch.object(pypsx_lib, "_require_pypsx_keys", return_value=None), patch.dict(sys.modules, {"pypsx": mod}):
            out = pypsx_lib.get_archive_status_payload()
        self.assertEqual(out["datasets"], [{"name": "daily", "to": "2026-11-27", "refreshed": "2026-11-27T16:40:00"}])
        self.assertIsNone(validate_query({"mode": "status"}))


if __name__ == "__main__":
    unittest.main()
