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


if __name__ == "__main__":
    unittest.main()
