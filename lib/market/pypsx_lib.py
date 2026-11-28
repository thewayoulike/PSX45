"""Shared pyPSX helpers for the Vercel Python function + local scripts.

Company info and dividends use pypsx-toolkit first and fall back to pypsx."""

from __future__ import annotations

import math
from typing import Any

PERIODS = {"1mo", "3mo", "6mo", "1y", "2y", "5y", "max"}


def df_records(df):
    if df is None:
        return []
    out = df.copy()
    out.columns = [str(c).strip() for c in out.columns]
    if hasattr(out.index, "names") and out.index.names and out.index.names[0]:
        out = out.reset_index()
    out = out.drop(columns=[c for c in out.columns if c.upper() == "SYMBOL"], errors="ignore")
    return out.to_dict(orient="records")


def normalize_latest(row, cash_amount: str | None = None):
    if not row:
        return None
    return {
        "dividendYield": row.get("DIVIDEND YIELD", "-"),
        "annualDividend": row.get("ANNUAL DIVIDEND", "-"),
        "cashAmount": cash_amount or row.get("CASH AMOUNT", "-"),
        "exDividendDate": row.get("EX-DIVIDEND DATE", "-"),
        "payoutFrequency": row.get("PAYOUT FREQUENCY", "-"),
        "payoutRatio": row.get("PAYOUT RATIO", "-"),
        "dividendGrowth": row.get("DIVIDEND GROWTH", "-"),
    }


def normalize_history(rows):
    out = []
    for row in rows or []:
        out.append(
            {
                "exDividendDate": row.get("EX-DIVIDEND DATE", "-"),
                "cashAmount": row.get("CASH AMOUNT", "-"),
                "recordDate": row.get("RECORD DATE", "-"),
                "payDate": row.get("PAY DATE", "-"),
            }
        )
    return out


def fundamentals_sections(df, business_description: str = ""):
    if df is None or getattr(df, "empty", True):
        return []
    reset = df.reset_index()
    sections = []
    skip = {"Business Description"}
    desc_norm = " ".join((business_description or "").split()).lower()
    for cat in ["Profile", "Governance", "Equity Profile"]:
        rows = reset[reset["CATEGORY"] == cat] if "CATEGORY" in reset.columns else []
        items = []
        for _, row in rows.iterrows():
            metric = str(row.get("METRIC", "")).strip()
            value = str(row.get("VALUE", "")).strip()
            if not metric or not value:
                continue
            if cat == "Governance":
                items.append({"label": value, "value": metric})
            elif metric in skip:
                continue
            elif cat == "Profile" and metric.lower() == "address" and desc_norm:
                # Toolkit sometimes repeats the business description as Address.
                if " ".join(value.split()).lower() == desc_norm or len(value) > 180:
                    continue
                items.append({"label": metric, "value": value})
            else:
                items.append({"label": metric, "value": value})
        if items:
            sections.append({"category": cat, "items": items})
    return sections


def _pipe_series(value: str) -> list[str]:
    s = (value or "").strip()
    if not s or s == "-":
        return []
    return [p.strip() for p in s.split("|") if p.strip()]


def _period_labels(n: int, years: list[str] | None = None) -> list[str]:
    if years and len(years) >= n:
        return years[:n]
    if years:
        out = list(years)
        while len(out) < n:
            out.append(f"FY-{len(out)}")
        return out[:n]
    return ["FY" if i == 0 else f"FY-{i}" for i in range(n)]


def _format_quarter_label(period_ended: str) -> str:
    """2026-06-30 → Jun 2026; bare year left as-is."""
    s = (period_ended or "").strip()
    if not s or s == "-":
        return s
    try:
        from datetime import datetime

        dt = datetime.strptime(s[:10], "%Y-%m-%d")
        return dt.strftime("%b %Y")
    except ValueError:
        if len(s) == 4 and s.isdigit():
            return s
        return s


def _labels_from_reports(reports_df, report_type: str, n: int) -> list[str]:
    if n <= 0 or reports_df is None or getattr(reports_df, "empty", True):
        return []
    reset = reports_df.reset_index()
    if "REPORT_TYPE" not in reset.columns:
        return []
    rows = reset[reset["REPORT_TYPE"].astype(str).str.lower() == report_type.lower()].copy()
    if rows.empty:
        return []
    rows["_period"] = rows["PERIOD_ENDED"].astype(str)
    rows = rows.sort_values("_period", ascending=False)
    labels: list[str] = []
    for p in rows["_period"].tolist():
        label = _format_quarter_label(p) if report_type.lower() == "quarterly" else str(p)[:4]
        if label and label not in labels:
            labels.append(label)
        if len(labels) >= n:
            break
    return labels


def _metric_map(df, category: str) -> dict[str, str]:
    if df is None or getattr(df, "empty", True):
        return {}
    reset = df.reset_index()
    if "CATEGORY" not in reset.columns:
        return {}
    out: dict[str, str] = {}
    for _, row in reset[reset["CATEGORY"] == category].iterrows():
        metric = str(row.get("METRIC", "")).strip()
        value = str(row.get("VALUE", "")).strip()
        if metric and value:
            out[metric] = value
    return out


def _pick_series(mmap: dict[str, str], keys: list[str]) -> list[str]:
    lower = {k.lower(): v for k, v in mmap.items()}
    for key in keys:
        if key.lower() in lower:
            return _pipe_series(lower[key.lower()])
    for key in keys:
        for mk, mv in mmap.items():
            if key.lower() in mk.lower():
                return _pipe_series(mv)
    return []


def _financial_rows(mmap: dict[str, str], years: list[str] | None = None) -> list[dict[str, str]]:
    sales = _pick_series(mmap, ["Sales", "Revenue"])
    income = _pick_series(mmap, ["Total Income"])
    profit = _pick_series(mmap, ["Profit after Taxation", "Profit After Tax", "Net Profit"])
    eps = _pick_series(mmap, ["EPS", "Earnings per share"])
    n = max(len(sales), len(income), len(profit), len(eps), 0)
    if n == 0:
        return []
    rows = []
    for i, year in enumerate(_period_labels(n, years)):
        rows.append(
            {
                "year": year,
                "sales": sales[i] if i < len(sales) else "-",
                "totalIncome": income[i] if i < len(income) else "-",
                "profitAfterTax": profit[i] if i < len(profit) else "-",
                "eps": eps[i] if i < len(eps) else "-",
            }
        )
    return rows


def _ratio_rows(mmap: dict[str, str], years: list[str] | None = None) -> list[dict[str, str]]:
    gpm = _pick_series(mmap, ["Gross Profit Margin"])
    npm = _pick_series(mmap, ["Net Profit Margin"])
    growth = _pick_series(mmap, ["EPS Growth"])
    peg = _pick_series(mmap, ["PEG"])
    n = max(len(gpm), len(npm), len(growth), len(peg), 0)
    if n == 0:
        return []
    rows = []
    for i, year in enumerate(_period_labels(n, years)):
        rows.append(
            {
                "year": year,
                "grossProfitMargin": gpm[i] if i < len(gpm) else "-",
                "netProfitMargin": npm[i] if i < len(npm) else "-",
                "epsGrowth": growth[i] if i < len(growth) else "-",
                "peg": peg[i] if i < len(peg) else "-",
            }
        )
    return rows


def build_statements(df, reports_df=None) -> dict[str, Any]:
    annual_map = _metric_map(df, "Financials Annual")
    quarterly_map = _metric_map(df, "Financials Quarterly")
    ratios_map = _metric_map(df, "Ratios")

    # Probe length before labeling
    annual_n = max(len(_pick_series(annual_map, ["Sales", "Revenue"])), 0) or max(
        len(_pick_series(annual_map, ["EPS"])), 0
    )
    quarterly_n = max(len(_pick_series(quarterly_map, ["Sales", "Revenue"])), 0) or max(
        len(_pick_series(quarterly_map, ["EPS"])), 0
    )
    ratios_n = max(len(_pick_series(ratios_map, ["Net Profit Margin"])), 0)

    annual_years = _labels_from_reports(reports_df, "Annual", max(annual_n, ratios_n))
    quarterly_years = _labels_from_reports(reports_df, "Quarterly", quarterly_n)

    annual_fin = _financial_rows(annual_map, annual_years)
    quarterly_fin = _financial_rows(quarterly_map, quarterly_years)
    # Toolkit "Ratios" series align with annual columns — never attach to quarterly.
    annual_ratios = _ratio_rows(ratios_map, annual_years)
    return {
        "annual": {"financials": annual_fin, "ratios": annual_ratios},
        "quarterly": {"financials": quarterly_fin, "ratios": []},
    }


def normalize_reports(df, limit: int = 8) -> list[dict[str, str]]:
    if df is None or getattr(df, "empty", True):
        return []
    reset = df.reset_index()
    rows = []
    for _, row in reset.iterrows():
        report_type = str(row.get("REPORT_TYPE", "")).strip()
        if not report_type and "REPORT_TYPE" in getattr(reset.index, "names", []):
            pass
        # MultiIndex columns from toolkit: REPORT_TYPE may be in index
        link = str(row.get("PDF_LINK", "") or "").strip()
        period = str(row.get("PERIOD_ENDED", "") or "").strip()
        posted = str(row.get("POSTING_DATE", "") or "").strip()
        if not report_type:
            # try index levels
            try:
                if hasattr(row, "name") and isinstance(row.name, tuple) and len(row.name) >= 2:
                    report_type = str(row.name[1])
            except Exception:
                report_type = ""
        if not link and not period:
            continue
        rows.append(
            {
                "reportType": report_type or "Report",
                "periodEnded": period or "-",
                "postingDate": posted or "-",
                "pdfLink": link,
            }
        )

    def sort_key(r: dict[str, str]):
        return r.get("periodEnded") or "", r.get("postingDate") or ""

    rows.sort(key=sort_key, reverse=True)
    # Prefer recent annual + quarterly mix: already sorted by period
    return rows[:limit]


def _toolkit():
    """pypsx-toolkit (free, no key) when installed; None when it cannot load."""
    try:
        import pypsx_toolkit

        return pypsx_toolkit
    except Exception:
        return None


def _toolkit_dividends(toolkit, clean: str) -> dict[str, Any]:
    div_info = toolkit.get_dividend_info(clean)
    div_hist = toolkit.get_dividend_history(clean)
    info_rows = df_records(div_info)
    hist_norm = normalize_history(df_records(div_hist))
    latest_cash = hist_norm[0]["cashAmount"] if hist_norm else None
    return {
        "symbol": clean,
        "latestDividend": normalize_latest(info_rows[0] if info_rows else None, latest_cash),
        "dividendHistory": hist_norm,
        "source": "pypsx-toolkit",
    }


# ---------------------------------------------------------------- pypsx backup
# Used when pypsx-toolkit is missing, fails or returns nothing. Needs the pypsx API keys.


def _pypsx_archive():
    _load_dotenv_quiet()
    missing = _require_pypsx_keys()
    if missing:
        raise RuntimeError(missing["error"])
    import pypsx

    return pypsx


def _iso_date(value: Any) -> str:
    if value is None:
        return "-"
    if hasattr(value, "strftime"):
        try:
            return value.strftime("%Y-%m-%d")
        except Exception:
            return "-"
    text = str(value).strip()
    return text[:10] if len(text) >= 10 and text[4] == "-" else (text or "-")


def _number(value: Any) -> float | None:
    try:
        num = float(str(value).replace(",", ""))
    except (TypeError, ValueError):
        return None
    return num if math.isfinite(num) else None


def _cash_text(value: float) -> str:
    return f"{value:,.2f}".rstrip("0").rstrip(".") + " PKR"


def pypsx_dividend_rows(df) -> list[dict[str, str]]:
    """pypsx.get_corporate_actions(kind="dividend") rows -> app history rows, newest first."""
    if df is None or getattr(df, "empty", True):
        return []
    out = []
    for row in df.to_dict(orient="records"):
        cash = _number(row.get("dividend_rs"))
        ex = _iso_date(row.get("ex_date"))
        if cash is None or cash <= 0 or ex == "-":
            continue
        out.append({"exDividendDate": ex, "cashAmount": _cash_text(cash), "recordDate": "-", "payDate": "-"})
    out.sort(key=lambda r: r["exDividendDate"], reverse=True)
    return out


def trailing_annual_dividend(history: list[dict[str, str]], today=None) -> str:
    """Cash paid per share with ex-dates in the last 12 months; "-" when there were none."""
    import datetime as dt

    today = today or dt.date.today()
    cutoff = (today - dt.timedelta(days=365)).isoformat()
    total = 0.0
    for row in history:
        ex = row["exDividendDate"]
        if cutoff < ex <= today.isoformat():
            total += _number(row["cashAmount"].replace(" PKR", "")) or 0.0
    return _cash_text(total) if total > 0 else "-"


def _pypsx_dividends(clean: str) -> dict[str, Any]:
    pypsx = _pypsx_archive()
    history = pypsx_dividend_rows(pypsx.get_corporate_actions(clean, kind="dividend"))
    latest = None
    if history:
        latest = {
            "dividendYield": "-",
            "annualDividend": trailing_annual_dividend(history),
            "cashAmount": history[0]["cashAmount"],
            "exDividendDate": history[0]["exDividendDate"],
            "payoutFrequency": "-",
            "payoutRatio": "-",
            "dividendGrowth": "-",
        }
    return {"symbol": clean, "latestDividend": latest, "dividendHistory": history, "source": "pypsx"}


_FIN_ITEMS = {
    "sales": ["sales", "revenue", "turnover"],
    "totalIncome": ["total income"],
    "profitAfterTax": ["profit after tax", "profit after taxation", "net profit", "profit for the year"],
    "eps": ["earnings per share", "eps"],
}
_FIN_KEYS = ("sales", "totalIncome", "profitAfterTax", "eps")
# Ratio lines such as "net profit margin" or "EPS growth" are not amounts.
_FIN_SKIP = ("margin", "growth", "ratio", "%", "percent", "yield", "per employee", "cover")


def pypsx_statements(df, years: int = 6) -> dict[str, Any]:
    """pypsx.get_fundamentals long table (statement, item, year, value) -> app statements."""
    result = {"annual": {"financials": [], "ratios": []}, "quarterly": {"financials": [], "ratios": []}}
    if df is None or getattr(df, "empty", True):
        return result
    by_year: dict[str, dict[str, str]] = {}
    exact_hit: set[tuple[str, str]] = set()
    for row in df.to_dict(orient="records"):
        item = str(row.get("item", "")).strip().lower()
        year = str(row.get("year", "")).strip()
        value = _number(row.get("value"))
        if not item or not year or value is None or any(w in item for w in _FIN_SKIP):
            continue
        for field, names in _FIN_ITEMS.items():
            exact = item in names
            if exact or any(n in item for n in names):
                slot = by_year.setdefault(year, {})
                # An exact item name wins over a looser match like "profit after tax (restated)".
                if exact or (field not in slot and (year, field) not in exact_hit):
                    slot[field] = f"{value:,.2f}" if field == "eps" else f"{value:,.0f}"
                    if exact:
                        exact_hit.add((year, field))
                break
    rows = []
    for year in sorted(by_year, reverse=True)[:years]:
        got = by_year[year]
        rows.append({"year": year, **{k: got.get(k, "-") for k in _FIN_KEYS}})
    result["annual"]["financials"] = rows
    return result


_PROFILE_FIELDS = [("name", "Company"), ("company_name", "Company"), ("sector", "Sector"), ("listing_date", "Listed since")]


def pypsx_profile(df) -> list[dict[str, Any]]:
    if df is None or getattr(df, "empty", True):
        return []
    row = df.to_dict(orient="records")[0]
    items, seen = [], set()
    for key, label in _PROFILE_FIELDS:
        value = row.get(key)
        if value is None or label in seen or str(value).strip() in ("", "nan", "None", "NaT"):
            continue
        seen.add(label)
        items.append({"label": label, "value": _iso_date(value) if key == "listing_date" else str(value).strip()})
    return [{"category": "Profile", "items": items}] if items else []


def _pypsx_company(clean: str) -> dict[str, Any]:
    pypsx = _pypsx_archive()
    dividends = _pypsx_dividends(clean)
    try:
        statements = pypsx_statements(pypsx.get_fundamentals(clean))
    except Exception:
        statements = pypsx_statements(None)
    try:
        profile = pypsx_profile(pypsx.get_companies(clean))
    except Exception:
        profile = []
    return {
        "symbol": clean,
        "businessDescription": "",
        "fundamentals": profile,
        "statements": statements,
        "latestDividend": dividends["latestDividend"],
        "dividendHistory": dividends["dividendHistory"],
        "reports": [],
        "source": "pypsx",
    }


def _has_data(payload: dict[str, Any]) -> bool:
    return bool(
        payload.get("dividendHistory")
        or payload.get("latestDividend")
        or payload.get("businessDescription")
        or payload.get("statements", {}).get("annual", {}).get("financials")
    )


def _with_backup(clean: str, primary, backup) -> dict[str, Any]:
    """Try pypsx-toolkit; if it is missing, errors or returns nothing, use pypsx."""
    toolkit = _toolkit()
    first_error = "pypsx-toolkit not installed"
    if toolkit is not None:
        try:
            payload = primary(toolkit)
            if _has_data(payload):
                return payload
            first_error = "pypsx-toolkit returned no data"
        except Exception as exc:
            first_error = f"pypsx-toolkit: {exc}"
    try:
        return backup(clean)
    except Exception as exc:
        return {"error": f"{first_error}; pypsx: {exc}", "symbol": clean}


def get_dividend_snapshot(symbol: str) -> dict[str, Any]:
    """Lean dividends-only payload for Future X-Dates gap-fill (no fundamentals/reports)."""
    clean = (symbol or "").strip().upper()
    if not clean:
        return {"error": "symbol required"}
    return _with_backup(clean, lambda tk: _toolkit_dividends(tk, clean), _pypsx_dividends)


def _toolkit_company(toolkit, clean: str) -> dict[str, Any]:
    div_info = toolkit.get_dividend_info(clean)
    div_hist = toolkit.get_dividend_history(clean)
    description = toolkit.get_business_description(clean) or ""
    fund_df = toolkit.get_company_fundamentals(clean)

    info_rows = df_records(div_info)
    hist_norm = normalize_history(df_records(div_hist))
    latest_cash = hist_norm[0]["cashAmount"] if hist_norm else None

    reports_df = None
    reports: list[dict[str, str]] = []
    try:
        reports_df = toolkit.get_reports(clean)
        reports = normalize_reports(reports_df, limit=8)
    except Exception:
        reports = []

    return {
        "symbol": clean,
        "businessDescription": description,
        "fundamentals": fundamentals_sections(fund_df, description),
        "statements": build_statements(fund_df, reports_df),
        "latestDividend": normalize_latest(info_rows[0] if info_rows else None, latest_cash),
        "dividendHistory": hist_norm,
        "reports": reports,
        "source": "pypsx-toolkit",
    }


def get_company_info(symbol: str) -> dict[str, Any]:
    clean = (symbol or "").strip().upper()
    if not clean:
        return {"error": "symbol required"}
    return _with_backup(clean, lambda tk: _toolkit_company(tk, clean), _pypsx_company)


def flatten_columns(df):
    out = df.copy()
    out.columns = [c[-1] if isinstance(c, tuple) else c for c in out.columns]
    return out


def to_ms(idx):
    if hasattr(idx, "timestamp"):
        return int(idx.timestamp() * 1000)
    return int(idx)


def get_chart_analysis(symbol: str, period: str = "6mo") -> dict[str, Any]:
    clean = (symbol or "").strip().upper()
    period = (period or "6mo").strip().lower()
    if not clean:
        return {"error": "symbol required"}
    if period not in PERIODS:
        period = "6mo"

    try:
        import pypsx_toolkit as p
    except ImportError:
        return {"error": "pypsx-toolkit not installed", "hint": "pip install pypsx-toolkit"}

    try:
        df = p.download(clean, period=period, show_progress=False)
        if df is None or getattr(df, "empty", True):
            return {"error": "no data", "symbol": clean}

        flat = flatten_columns(df)
        upper, middle, lower = p.bollinger_bands(flat)
        rsi = p.rsi(flat)
        macd_line, signal_line, histogram = p.macd(flat)

        points = []
        for i, (idx, row) in enumerate(flat.iterrows()):
            try:
                u = float(upper.iloc[i])
                m = float(middle.iloc[i])
                lo = float(lower.iloc[i])
                r = float(rsi.iloc[i])
                c = float(row["CLOSE"])
            except (KeyError, TypeError, ValueError, IndexError):
                continue
            if any(math.isnan(x) for x in (u, m, lo, r, c)):
                continue
            pt = {
                "time": to_ms(idx),
                "close": c,
                "upper": u,
                "middle": m,
                "lower": lo,
                "rsi": r,
            }
            try:
                macd_v = float(macd_line.iloc[i])
                sig_v = float(signal_line.iloc[i])
                hist_v = float(histogram.iloc[i])
                if not any(math.isnan(x) for x in (macd_v, sig_v, hist_v)):
                    pt["macd"] = macd_v
                    pt["macdSignal"] = sig_v
                    pt["macdHist"] = hist_v
            except (TypeError, ValueError, IndexError):
                pass
            points.append(pt)

        return {
            "symbol": clean,
            "period": period,
            "points": points,
            "source": "pypsx",
        }
    except Exception as exc:
        return {"error": str(exc), "symbol": clean, "period": period}


INTRADAY_INTERVALS = {"1m", "5m", "15m", "30m", "1h"}
INTRADAY_PERIODS = {"1d", "5d", "1w", "1mo", "all", "max"}
INTRADAY_COVERAGE_START = "2025-10-20T09:30:00+05:00"


def _load_dotenv_quiet():
    try:
        from dotenv import load_dotenv
        from pathlib import Path

        root = Path(__file__).resolve().parent.parent
        load_dotenv(root / ".env.local")
        load_dotenv(root / ".env")
    except Exception:
        pass


def _require_pypsx_keys() -> dict[str, Any] | None:
    import os

    key_id = (os.environ.get("PYPSX_API_KEY_ID") or "").strip()
    secret = (os.environ.get("PYPSX_API_SECRET_KEY") or "").strip()
    if not key_id or not secret:
        return {
            "error": "PYPSX API keys missing",
            "hint": "Set PYPSX_API_KEY_ID and PYPSX_API_SECRET_KEY in Vercel env / .env.local",
        }
    return None


def _normalize_quote(symbol: str, quote: Any) -> dict[str, Any]:
    if not isinstance(quote, dict):
        quote = {}
    lower = {str(k).lower(): v for k, v in quote.items()}

    def pick(*names):
        for n in names:
            if n.lower() in lower and lower[n.lower()] is not None:
                return lower[n.lower()]
        return None

    price_field = next((n for n in ("last", "price", "last_price", "close") if lower.get(n) is not None), None)
    price = lower.get(price_field) if price_field else None
    try:
        price_f = float(price) if price is not None else None
    except (TypeError, ValueError):
        price_f = None
    out = {
        "symbol": symbol,
        "price": price_f,
        "last": price_f,
        "bid": pick("bid", "bid_price"),
        "ask": pick("ask", "ask_price"),
        "change": pick("change"),
        "change_pct": pick("change_pct", "change_percent"),
        "volume": pick("volume"),
        "high": pick("high"),
        "low": pick("low"),
        "source": "pypsx:quote",
        # "close" can be the previous session's close; consumers that need a live price check this.
        "price_field": price_field,
    }
    # Keep extras that might be useful
    for k, v in quote.items():
        lk = str(k).lower()
        if lk not in out and lk not in {"symbol"}:
            out[str(k)] = v
    return out


def get_quote(symbol: str) -> dict[str, Any]:
    """Live price snapshot via pypsx.get_quote (authenticated)."""
    _load_dotenv_quiet()
    clean = (symbol or "").strip().upper().replace("PSX:", "")
    if not clean:
        return {"error": "symbol required"}
    missing = _require_pypsx_keys()
    if missing:
        return missing
    try:
        import pypsx
    except ImportError:
        return {"error": "pypsx not installed", "hint": "pip install pypsx"}
    try:
        raw = pypsx.get_quote(clean)
        normalized = _normalize_quote(clean, raw)
        if not normalized.get("price"):
            return {"error": "no quote price", "symbol": clean, "raw": raw}
        return normalized
    except Exception as exc:
        return {"error": str(exc), "symbol": clean}


def get_quotes(symbols: list[str] | str) -> dict[str, Any]:
    """Batch get_quote for Sync / alerts. Continues on per-symbol failures."""
    if isinstance(symbols, str):
        parts = [p.strip() for p in symbols.replace(";", ",").split(",")]
    else:
        parts = list(symbols or [])
    clean_list = []
    seen = set()
    for s in parts:
        u = str(s or "").strip().upper().replace("PSX:", "")
        if u and not u.startswith("MF:") and u not in seen:
            seen.add(u)
            clean_list.append(u)
    if not clean_list:
        return {"error": "symbols required", "quotes": {}}
    import re
    if len(clean_list) > 20 or any(not re.fullmatch(r'[A-Z0-9][A-Z0-9.-]{0,19}', s) for s in clean_list):
        return {"error": "Use at most 20 valid stock symbols", "quotes": {}}

    missing = _require_pypsx_keys()
    if missing:
        return {**missing, "quotes": {}}

    quotes: dict[str, Any] = {}
    errors: dict[str, str] = {}
    for sym in clean_list:
        payload = get_quote(sym)
        if payload.get("error"):
            errors[sym] = str(payload["error"])
        else:
            quotes[sym] = payload
    return {
        "quotes": quotes,
        "count": len(quotes),
        "errors": errors,
        "source": "pypsx:quote",
    }


def get_index_symbols_payload(name: str = "") -> dict[str, Any]:
    """
    Index / sector constituents from packaged pypsx data (no API key).
    name empty → return KSE-100 + KMI-30.
    """
    try:
        import pypsx
    except ImportError:
        return {"error": "pypsx not installed", "hint": "pip install pypsx"}

    def _list(index_name: str) -> list[str]:
        try:
            raw = pypsx.get_index_symbols(index_name)
        except Exception:
            raw = []
        out = []
        for s in raw or []:
            u = str(s).strip().upper()
            if u:
                out.append(u)
        return out

    try:
        requested = (name or "").strip()
        if requested:
            # Accept KSE100 / KMI30 aliases
            key = requested.upper().replace(" ", "")
            if key in ("KSE100", "KSE-100"):
                requested = "KSE-100"
            elif key in ("KMI30", "KMI-30"):
                requested = "KMI-30"
            symbols = _list(requested)
            return {
                "index": requested,
                "symbols": symbols,
                "count": len(symbols),
                "source": "pypsx:index",
            }

        # Today's published members when the archive answers; the packaged list otherwise.
        _load_dotenv_quiet()
        kmi_live, kse_live = official_members(pypsx, "KMI-30"), official_members(pypsx, "KSE-100")
        kmi = kmi_live if len(kmi_live) >= 20 else _list("KMI-30")
        kse = kse_live if len(kse_live) >= 50 else _list("KSE-100")
        indices = []
        try:
            indices = list(pypsx.list_indices() or [])
        except Exception:
            pass
        return {
            "KMI30": kmi,
            "KSE100": kse,
            "indices": indices,
            "sectors": sector_map(pypsx),
            "membersSource": "archive" if kse_live or kmi_live else "packaged",
            "source": "pypsx:index",
        }
    except Exception as exc:
        return {"error": str(exc)}


def _row_get(row: Any, *names: str) -> Any:
    if isinstance(row, dict):
        lower = {str(k).lower(): v for k, v in row.items()}
        for n in names:
            if n.lower() in lower:
                return lower[n.lower()]
        return None
    for n in names:
        if hasattr(row, n):
            return getattr(row, n)
        if hasattr(row, n.lower()):
            return getattr(row, n.lower())
        if hasattr(row, n.upper()):
            return getattr(row, n.upper())
    return None


def _to_time_ms(val: Any) -> int:
    if val is None:
        return 0
    if hasattr(val, "timestamp"):
        try:
            return int(val.timestamp() * 1000)
        except Exception:
            pass
    if isinstance(val, (int, float)):
        n = float(val)
        return int(n if n > 1e12 else n * 1000)
    try:
        import pandas as pd

        ts = pd.Timestamp(val)
        if ts.tzinfo is None:
            # PSX session times are PKT (UTC+5)
            ts = ts.tz_localize("Asia/Karachi")
        return int(ts.timestamp() * 1000)
    except Exception:
        return 0


def _bars_from_df(df) -> list[dict[str, Any]]:
    if df is None or getattr(df, "empty", True):
        return []
    flat = flatten_columns(df)
    if hasattr(flat.index, "names") and flat.index.names and flat.index.names[0]:
        flat = flat.reset_index()

    bars = []
    for _, row in flat.iterrows():
        raw = row.to_dict() if hasattr(row, "to_dict") else row
        t = _to_time_ms(
            _row_get(raw, "datetime", "Datetime", "DATE", "date", "time", "Time", "index")
        )
        if not t and hasattr(row, "name"):
            t = _to_time_ms(row.name)
        o = _row_get(raw, "open", "OPEN", "Open")
        h = _row_get(raw, "high", "HIGH", "High")
        lo = _row_get(raw, "low", "LOW", "Low")
        c = _row_get(raw, "close", "CLOSE", "Close")
        v = _row_get(raw, "volume", "VOLUME", "Volume")
        try:
            o, h, lo, c = float(o), float(h), float(lo), float(c)
            v = float(v) if v is not None else None
        except (TypeError, ValueError):
            continue
        if not (t > 0 and c > 0 and o > 0 and h > 0 and lo > 0):
            continue
        if any(math.isnan(x) for x in (o, h, lo, c)):
            continue
        bars.append(
            {
                "time": t,
                "open": o,
                "high": h,
                "low": lo,
                "close": c,
                **_volume_fields(v),
            }
        )
    bars.sort(key=lambda b: b["time"])
    by_t = {b["time"]: b for b in bars}
    return sorted(by_t.values(), key=lambda b: b["time"])


def _volume_fields(v: Any) -> dict[str, Any]:
    """Missing volume stays 0 for charts, flagged so volume checks treat it as unknown, not zero."""
    if v is None or (isinstance(v, float) and math.isnan(v)):
        return {"volume": 0, "volumeAvailable": False}
    return {"volume": v}


def _bars_from_historical_candles(candles: Any) -> list[dict[str, Any]]:
    """candles: list of [ts, open, high, low, close, volume] or dict rows."""
    bars = []
    for row in candles or []:
        try:
            if isinstance(row, (list, tuple)) and len(row) >= 5:
                ts, o, h, lo, c = row[0], row[1], row[2], row[3], row[4]
                v = row[5] if len(row) > 5 else None
            elif isinstance(row, dict):
                ts = _row_get(row, "datetime", "time", "timestamp", "ts")
                o = _row_get(row, "open", "OPEN")
                h = _row_get(row, "high", "HIGH")
                lo = _row_get(row, "low", "LOW")
                c = _row_get(row, "close", "CLOSE")
                v = _row_get(row, "volume", "VOLUME")
            else:
                continue
            t = _to_time_ms(ts)
            o, h, lo, c = float(o), float(h), float(lo), float(c)
            v = float(v) if v is not None else None
            if not (t > 0 and c > 0 and o > 0 and h > 0 and lo > 0):
                continue
            if any(math.isnan(x) for x in (o, h, lo, c)):
                continue
            bars.append(
                {
                    "time": t,
                    "open": o,
                    "high": h,
                    "low": lo,
                    "close": c,
                    **_volume_fields(v),
                }
            )
        except (TypeError, ValueError, IndexError):
            continue
    bars.sort(key=lambda b: b["time"])
    by_t = {b["time"]: b for b in bars}
    return sorted(by_t.values(), key=lambda b: b["time"])


def _intraday_all_via_historical(clean: str, interval: str) -> dict[str, Any]:
    """Full coverage since ~2025-10-20 via TradingClient.get_historical_intraday."""
    from datetime import datetime, timezone, timedelta

    # 1m over ~11 months is huge — cap lookback to 30 calendar days for 1m.
    start = INTRADAY_COVERAGE_START
    note = None
    if interval == "1m":
        start_dt = datetime.now(timezone(timedelta(hours=5))) - timedelta(days=30)
        start = start_dt.strftime("%Y-%m-%dT09:30:00+05:00")
        note = "1m ALL capped to last 30 days (full history from Oct 2025 available on 5m/15m/1h)."

    end = datetime.now(timezone(timedelta(hours=5))).strftime("%Y-%m-%dT15:30:00+05:00")

    from pypsx import TradingClient

    client = TradingClient.from_env(paper=True)
    results = client.get_historical_intraday(
        [clean],
        start=start,
        end=end,
        interval=interval,
    )
    candles = []
    gaps = []
    hist_note = None
    if isinstance(results, list):
        for r in results:
            if not isinstance(r, dict):
                continue
            if str(r.get("symbol", "")).upper() == clean or len(results) == 1:
                candles = r.get("candles") or []
                gaps = r.get("gaps") or []
                hist_note = r.get("note")
                break
    elif isinstance(results, dict):
        candles = results.get("candles") or []
        gaps = results.get("gaps") or []
        hist_note = results.get("note")

    bars = _bars_from_historical_candles(candles)
    return {
        "symbol": clean,
        "interval": interval,
        "period": "all",
        "bars": bars,
        "count": len(bars),
        "gaps": gaps,
        "note": note or hist_note,
        "source": "pypsx:historical_intraday",
        "from": start,
        "to": end,
    }


def _with_official_session(symbol: str, interval: str, payload: dict[str, Any]) -> dict[str, Any]:
    """Append today's exchange prints when the history feed stops on an older session."""
    from intraday_session import attach_official_session

    prior = list(payload.get("bars") or [])
    bars = attach_official_session(symbol, interval, prior)
    if len(bars) == len(prior):
        return payload
    out = dict(payload)
    out.pop("error", None)
    out.pop("hint", None)
    if not prior:
        out.pop("note", None)
        out["source"] = "psx:intraday-tape"
    out["bars"] = bars
    out["count"] = len(bars)
    return out


def get_intraday_ohlcv(
    symbol: str,
    interval: str = "5m",
    period: str = "5d",
) -> dict[str, Any]:
    """
    Intraday OHLCV via authenticated pypsx SDK (same as Colab).
    Keys: PYPSX_API_KEY_ID + PYPSX_API_SECRET_KEY (server env only).
    Coverage roughly from 2025-10-20 onward.
    period=all|max → TradingClient.get_historical_intraday from coverage start.
    """
    _load_dotenv_quiet()
    clean = (symbol or "").strip().upper()
    interval = (interval or "5m").strip().lower()
    period = (period or "5d").strip().lower()
    if not clean:
        return {"error": "symbol required"}
    if interval not in INTRADAY_INTERVALS:
        interval = "5m"
    if period not in INTRADAY_PERIODS:
        period = "5d"

    missing = _require_pypsx_keys()
    if missing:
        return missing

    try:
        import pypsx
    except ImportError:
        return {"error": "pypsx not installed", "hint": "pip install pypsx"}

    try:
        if period in ("all", "max"):
            return _with_official_session(clean, interval, _intraday_all_via_historical(clean, interval))

        df = pypsx.get_intraday(clean, period=period, interval=interval)
        bars = _bars_from_df(df)
        if not bars:
            return _with_official_session(clean, interval, {
                "symbol": clean,
                "interval": interval,
                "period": period,
                "bars": [],
                "count": 0,
                "source": "pypsx:intraday",
                "note": "No intraday bars (check market hours / coverage from 2025-10-20).",
            })

        return _with_official_session(clean, interval, {
            "symbol": clean,
            "interval": interval,
            "period": period,
            "bars": bars,
            "count": len(bars),
            "source": "pypsx:intraday",
        })
    except Exception as exc:
        recovered = _with_official_session(clean, interval, {
            "symbol": clean,
            "interval": interval,
            "period": period,
            "bars": [],
            "count": 0,
        })
        if recovered.get("bars"):
            return recovered
        return {"error": str(exc), "symbol": clean, "interval": interval, "period": period}


def get_intraday_batch(symbols: Any, interval: str = "5m", period: str = "5d") -> dict[str, Any]:
    """Several symbols in one process: the SDK and pandas load once instead of once per stock."""
    names = [str(x).strip().upper() for x in (symbols.split(",") if isinstance(symbols, str) else symbols or []) if str(x).strip()]
    return {"batch": {name: get_intraday_ohlcv(name, interval=interval, period=period) for name in dict.fromkeys(names)}}


# ---------------------------------------------------------------- corporate actions, calendar, renamed codes
# All three need the pypsx API keys. Column names beyond the documented ones are
# found defensively; each payload lists the raw columns so the app can be checked.


def _symbols(value: Any, limit: int) -> list[str]:
    raw = value if isinstance(value, list) else str(value or "").split(",")
    out: list[str] = []
    for item in raw:
        clean = str(item).strip().upper().replace("PSX:", "")
        if clean and clean not in out:
            out.append(clean)
    return out[:limit]


def _first_number(row: dict[str, Any], *names: str) -> float | None:
    for name in names:
        if name in row:
            value = _number(row.get(name))
            if value is not None:
                return value
    return None


def split_ratio_from_row(row: dict[str, Any]) -> float | None:
    """New shares for each old share, e.g. 2 for a 2-for-1 split. None when unknown."""
    direct = _first_number(row, "split_ratio", "ratio", "split", "split_factor", "shares_factor")
    if direct is not None and direct > 1:
        return round(direct, 6)
    factor = _first_number(row, "price_factor", "adj_factor")
    if factor is not None and 0 < factor < 1:
        return round(1 / factor, 6)
    return None


def normalize_action_row(row: dict[str, Any]) -> dict[str, Any] | None:
    kind = str(row.get("kind", "")).strip().lower()
    ex = _iso_date(row.get("ex_date"))
    if ex == "-" or not kind:
        return None
    parts = set(kind.replace(" ", "").split("+"))
    out: dict[str, Any] = {"exDate": ex, "kind": sorted(parts)}
    bonus = _first_number(row, "bonus_pct")
    right = _first_number(row, "right_pct")
    cash = _first_number(row, "dividend_rs")
    if "bonus" in parts:
        out["bonusPercent"] = bonus
    if "right" in parts:
        out["rightPercent"] = right
        price = _first_number(row, "right_price", "rights_price", "issue_price", "price")
        if price is not None and price > 0:
            out["rightPrice"] = price
    if "split" in parts:
        out["splitRatio"] = split_ratio_from_row(row)
    if "dividend" in parts and cash is not None:
        out["dividendRs"] = cash
    applied = row.get("applied")
    if applied is not None and str(applied).lower() in ("false", "0"):
        out["applied"] = False
        reason = row.get("reject_reason")
        if reason is not None and str(reason).strip() not in ("", "nan", "None"):
            out["rejectReason"] = str(reason).strip()
    return out


def get_corporate_actions_batch(symbols: Any, since: str = "") -> dict[str, Any]:
    """Bonus, split and rights events per symbol (dividend-only rows dropped)."""
    tickers = _symbols(symbols, 10)
    if not tickers:
        return {"error": "symbols required"}
    try:
        pypsx = _pypsx_archive()
    except Exception as exc:
        return {"error": str(exc)}
    actions: dict[str, list[dict[str, Any]]] = {}
    columns: list[str] = []
    errors: dict[str, str] = {}
    for symbol in tickers:
        try:
            kwargs = {"start": since} if since else {}
            df = pypsx.get_corporate_actions(symbol, **kwargs)
            if df is None or getattr(df, "empty", True):
                actions[symbol] = []
                continue
            if not columns:
                columns = [str(c) for c in df.columns]
            rows = [normalize_action_row(r) for r in df.to_dict(orient="records")]
            actions[symbol] = sorted(
                (r for r in rows if r and set(r["kind"]) & {"bonus", "split", "right"}),
                key=lambda r: r["exDate"],
            )
        except Exception as exc:
            errors[symbol] = str(exc)[:200]
    if errors and not actions:
        return {"error": "corporate actions unavailable", "errors": errors}
    return {"actions": actions, "errors": errors, "columns": columns, "source": "pypsx"}


_OPEN_WORDS = ("open", "trading", "is_trading", "is_open", "session", "trading_day", "is_trading_day")
_NOTE_WORDS = ("holiday", "name", "description", "note", "reason", "event", "title", "status", "type")


def calendar_holidays(df, start: str, end: str) -> list[dict[str, str]]:
    """Weekday closures between start and end from pypsx.get_calendar, whatever its shape."""
    import datetime as dt

    if df is None or getattr(df, "empty", True):
        return []
    reset = df.reset_index()
    cols = {str(c).lower(): c for c in reset.columns}
    date_col = next((cols[c] for c in cols if c in ("date", "session_date", "day", "datetime")), None)
    if date_col is None:
        date_col = next((cols[c] for c in cols if "date" in c), None)
    if date_col is None:
        return []
    open_col = next((cols[c] for c in cols if c in _OPEN_WORDS), None)
    note_col = next((cols[c] for c in cols if c in _NOTE_WORDS), None)
    rows = reset.to_dict(orient="records")
    holidays: dict[str, str] = {}
    if open_col is not None:
        for r in rows:
            flag = str(r.get(open_col)).strip().lower()
            if flag in ("false", "0", "closed", "holiday", "no"):
                day = _iso_date(r.get(date_col))
                if day != "-":
                    holidays[day] = str(r.get(note_col) or "Holiday").strip() if note_col is not None else "Holiday"
    elif note_col is not None and any(w in str(note_col).lower() for w in ("holiday", "status", "type")):
        for r in rows:
            text = str(r.get(note_col) or "").strip()
            if text and any(w in text.lower() for w in ("holiday", "closed")):
                day = _iso_date(r.get(date_col))
                if day != "-":
                    holidays[day] = text
    else:
        # The calendar lists trading sessions: a weekday that is missing is a closure.
        sessions = {_iso_date(r.get(date_col)) for r in rows}
        sessions.discard("-")
        if sessions:
            first, last = max(start, min(sessions)), min(end, max(sessions))
            day = dt.date.fromisoformat(first)
            stop = dt.date.fromisoformat(last)
            while day <= stop:
                iso = day.isoformat()
                if day.weekday() < 5 and iso not in sessions:
                    holidays[iso] = "Market closed"
                day += dt.timedelta(days=1)
    return [{"date": d, "note": holidays[d]} for d in sorted(holidays) if start <= d <= end]


def get_calendar_payload(year: str = "") -> dict[str, Any]:
    import datetime as dt

    today = dt.date.today()
    y = int(year) if str(year).isdigit() else today.year
    start, end = f"{y}-01-01", f"{y}-12-31"
    try:
        pypsx = _pypsx_archive()
        df = pypsx.get_calendar(start, end)
    except Exception as exc:
        return {"error": str(exc)}
    columns = [str(c) for c in getattr(df, "columns", [])]
    return {"year": y, "holidays": calendar_holidays(df, start, end), "columns": columns, "source": "pypsx"}


def resolve_symbols(symbols: Any) -> dict[str, Any]:
    """Map old company codes to today's code using the archive's own resolution."""
    import datetime as dt

    tickers = _symbols(symbols, 10)
    if not tickers:
        return {"error": "symbols required"}
    try:
        pypsx = _pypsx_archive()
    except Exception as exc:
        return {"error": str(exc)}
    start = (dt.date.today() - dt.timedelta(days=21)).isoformat()
    resolved: dict[str, str] = {}
    unknown: list[str] = []
    for symbol in tickers:
        try:
            df = pypsx.get_historical(symbol, start=start)
        except Exception:
            unknown.append(symbol)
            continue
        meta = (getattr(df, "attrs", {}) or {}).get("meta") or {}
        current = ""
        if isinstance(meta, dict) and meta.get("resolved_from"):
            current = str(meta.get("symbol") or "").strip().upper()
            if not current and df is not None and not df.empty and "symbol" in df.columns:
                current = str(df["symbol"].iloc[-1]).strip().upper()
        if current and current != symbol:
            resolved[symbol] = current
    return {"resolved": resolved, "unknown": unknown, "source": "pypsx"}


# ---------------------------------------------------------------- price adjustment factors
# Two market-wide archive calls (bonus, split) give every stock's share-count
# changes. The app divides older raw PSX prices by these factors for charts and
# signals; portfolio valuation keeps raw prices because the ledger holds real shares.

_SYMBOL_COLS = ("symbol", "code", "ticker", "company_code")


def adjustment_factor(row: dict[str, Any], kind: str) -> float | None:
    """Shares after the event for each share before, e.g. 1.1 for a 10% bonus, 2 for a 2-for-1 split."""
    if kind == "bonus":
        pct = _first_number(row, "bonus_pct")
        return round(1 + pct / 100, 8) if pct is not None and pct > 0 else None
    ratio = split_ratio_from_row(row)
    return ratio if ratio is not None and ratio > 1 else None


def get_adjustment_factors(since: str = "2000-01-01") -> dict[str, Any]:
    try:
        pypsx = _pypsx_archive()
    except Exception as exc:
        return {"error": str(exc)}
    events: dict[str, dict[str, float]] = {}
    columns: list[str] = []
    errors: dict[str, str] = {}
    for kind in ("bonus", "split"):
        try:
            df = pypsx.get_corporate_actions(kind=kind, start=since, max_rows=50000)
        except TypeError:
            df = pypsx.get_corporate_actions(kind=kind, start=since)
        except Exception as exc:
            errors[kind] = str(exc)[:200]
            continue
        if df is None or getattr(df, "empty", True):
            continue
        reset = df.reset_index()
        if not columns:
            columns = [str(c) for c in reset.columns]
        lower = {str(c).lower(): c for c in reset.columns}
        sym_col = next((lower[c] for c in _SYMBOL_COLS if c in lower), None)
        if sym_col is None:
            errors[kind] = "no symbol column"
            continue
        for row in reset.to_dict(orient="records"):
            if str(row.get("applied")).lower() in ("false", "0"):
                continue
            symbol = str(row.get(sym_col) or "").strip().upper()
            ex = _iso_date(row.get("ex_date"))
            factor = adjustment_factor(row, kind)
            if not symbol or ex == "-" or factor is None:
                continue
            day = events.setdefault(symbol, {})
            # A bonus and a split on one ex-date compound.
            day[ex] = round(day.get(ex, 1.0) * factor, 8)
    if not events and errors:
        return {"error": "adjustment factors unavailable", "errors": errors}
    factors = {s: [[d, f] for d, f in sorted(days.items())] for s, days in sorted(events.items())}
    return {"factors": factors, "errors": errors, "columns": columns, "since": since, "source": "pypsx"}


# ---------------------------------------------------------------- stock page extras
# Official exchange data for one stock page: price limits, risk haircut, long-run
# income figures, a searchable filings archive and the live order book. pyPSX does
# not document most of these column names, so each is found by keyword and the
# raw column list is returned for checking.


def _blank(value: Any) -> bool:
    return value is None or str(value).strip() in ("", "nan", "NaN", "None", "NaT", "-")


def _find_col(columns: list[Any], *groups: tuple[str, ...], avoid: tuple[str, ...] = ()) -> Any:
    """First column whose lower-cased name contains every word of one group, groups tried in order."""
    lower = [(str(c).lower(), c) for c in columns]
    for words in groups:
        for name, col in lower:
            if all(w in name for w in words) and not any(a in name for a in avoid):
                return col
    return None


def _table(df) -> tuple[list[dict[str, Any]], list[str]]:
    if df is None or getattr(df, "empty", True):
        return [], []
    reset = df.reset_index()
    return reset.to_dict(orient="records"), [str(c) for c in reset.columns]


_READY_MARKETS = ("REG", "READY", "RDY")


def psx_price_band(close: float) -> tuple[float, float]:
    """Ready-market daily limits: 10% of yesterday's close or Rs 1, whichever is bigger."""
    step = max(close * 0.10, 1.0)
    return round(max(close - step, 0.01), 2), round(close + step, 2)


def circuit_limits_from(df) -> dict[str, Any] | None:
    """Today's ready-market limits. The archive also lists other markets (wider bands), so
    prefer the regular market and check its band against the PSX rule."""
    rows, cols = _table(df)
    if not rows:
        return None
    date_col = _find_col(cols, ("date",), ("day",))
    upper_col = _find_col(cols, ("upper",), ("max",), ("high",), avoid=("date",))
    lower_col = _find_col(cols, ("lower",), ("min",), ("low",), avoid=("date",))
    market_col = _find_col(cols, ("market",))
    close_col = _find_col(cols, ("ldcp",), ("prev", "close"), ("last", "close"))
    if upper_col is None or lower_col is None:
        return {"columns": cols}
    parsed = []
    for row in rows:
        upper, lower = _number(row.get(upper_col)), _number(row.get(lower_col))
        if upper is None or lower is None or upper <= 0:
            continue
        parsed.append({
            "date": _iso_date(row.get(date_col)) if date_col is not None else "-",
            "market": "" if market_col is None or _blank(row.get(market_col)) else str(row.get(market_col)).strip().upper(),
            "upper": upper, "lower": lower,
            "close": _number(row.get(close_col)) if close_col is not None else None,
        })
    if not parsed:
        return {"columns": cols}
    latest = max(r["date"] for r in parsed)
    today = [r for r in parsed if r["date"] == latest]
    ready = [r for r in today if r["market"] in _READY_MARKETS] or ([] if market_col is not None else today)
    close = next((r["close"] for r in ready + today if r["close"]), None)
    out: dict[str, Any] = {"date": latest, "close": close, "columns": cols,
                           "markets": [{k: r[k] for k in ("market", "upper", "lower", "close")} for r in today][:8]}
    pick = ready[0] if ready else None
    if pick and close:
        rule_lower, rule_upper = psx_price_band(close)
        # A band wider than the PSX rule belongs to another market; use the rule instead.
        if pick["upper"] > rule_upper + 0.011 or pick["lower"] < rule_lower - 0.011:
            pick = None
    if pick:
        return {**out, "upper": pick["upper"], "lower": pick["lower"], "basis": "exchange"}
    if close:
        lower, upper = psx_price_band(close)
        return {**out, "upper": upper, "lower": lower, "basis": "rule"}
    return out


def _as_percent(value: float | None) -> float | None:
    # Some feeds give 0.25 for 25%. Always return percent.
    if value is None:
        return None
    return round(value * 100 if 0 < value <= 1 else value, 2)


def var_haircut_from(df) -> dict[str, Any] | None:
    rows, cols = _table(df)
    if not rows:
        return None
    date_col = _find_col(cols, ("date",), ("day",))
    var_col = _find_col(cols, ("var",), avoid=("date", "variable"))
    cut_col = _find_col(cols, ("haircut",), ("hair",))
    series = []
    for row in rows:
        var = _number(row.get(var_col)) if var_col is not None else None
        cut = _number(row.get(cut_col)) if cut_col is not None else None
        if var is None and cut is None:
            continue
        day = _iso_date(row.get(date_col)) if date_col is not None else "-"
        series.append({"date": day, "var": _as_percent(var), "haircut": _as_percent(cut)})
    series.sort(key=lambda r: r["date"])
    return {"latest": series[-1] if series else None, "series": series[-30:], "columns": cols}


def long_financials_from(df) -> list[dict[str, str]]:
    """Every year the archive has (from 2008), newest first: sales, total income, profit after tax, EPS."""
    return pypsx_statements(df, years=40)["annual"]["financials"]


def get_stock_extras(symbol: str) -> dict[str, Any]:
    clean = str(symbol or "").upper().replace("PSX:", "").strip()
    try:
        pypsx = _pypsx_archive()
    except Exception as exc:
        return {"error": str(exc)}
    out: dict[str, Any] = {"symbol": clean, "source": "pypsx", "errors": {}}
    calls = {
        "circuit": lambda: circuit_limits_from(pypsx.get_circuit_limits(clean)),
        "risk": lambda: var_haircut_from(pypsx.get_var_haircuts(clean)),
        "financials": lambda: long_financials_from(pypsx.get_fundamentals(clean)),
    }
    for name, call in calls.items():
        try:
            out[name] = call()
        except Exception as exc:
            out[name] = None
            out["errors"][name] = str(exc)[:200]
    if all(out[k] in (None, []) for k in calls) and out["errors"]:
        return {"error": "stock extras unavailable", "errors": out["errors"]}
    return out


def announcement_rows(df, limit: int = 60) -> tuple[list[dict[str, str]], list[str]]:
    rows, cols = _table(df)
    if not rows:
        return [], cols
    date_col = _find_col(cols, ("date",), ("announced",), ("time",))
    title_col = _find_col(cols, ("title",), ("subject",), ("headline",), ("description",), ("text",), avoid=("date",))
    link_col = _find_col(cols, ("pdf",), ("url",), ("link",), ("href",))
    kind_col = _find_col(cols, ("category",), ("section",), ("type",), ("kind",), avoid=("date",))
    time_col = _find_col(cols, ("time",), avoid=("date", "stamp"))
    out = []
    for row in rows:
        title = "" if title_col is None or _blank(row.get(title_col)) else str(row.get(title_col)).strip()
        if not title:
            continue
        raw_date = row.get(date_col) if date_col is not None else None
        stamp = "" if _blank(raw_date) else str(raw_date)
        item: dict[str, str] = {"date": _iso_date(raw_date) if stamp else "-", "title": title[:400]}
        if time_col is not None and time_col != date_col and not _blank(row.get(time_col)):
            item["time"] = str(row.get(time_col)).strip()[:5]
        elif len(stamp) >= 16 and stamp[10] in " T" and stamp[11:16] != "00:00":
            item["time"] = stamp[11:16]
        if kind_col is not None and not _blank(row.get(kind_col)):
            item["category"] = str(row.get(kind_col)).strip()[:60]
        link = "" if link_col is None or _blank(row.get(link_col)) else str(row.get(link_col)).strip()
        if link.startswith(("http://", "https://")):
            item["link"] = link
        out.append(item)
    out.sort(key=lambda r: (r["date"], r.get("time", "")), reverse=True)
    return out[:limit], cols


def get_announcements_payload(symbol: str, contains: str = "") -> dict[str, Any]:
    clean = str(symbol or "").upper().replace("PSX:", "").strip()
    try:
        pypsx = _pypsx_archive()
    except Exception as exc:
        return {"error": str(exc)}
    words = (contains or "").strip()
    kwargs: dict[str, Any] = {"max_rows": 60}
    if words:
        kwargs["contains"] = words
        kwargs["start"] = "2004-01-01"
    try:
        df = pypsx.get_announcements(clean, **kwargs)
    except Exception as exc:
        return {"error": str(exc)[:300]}
    items, cols = announcement_rows(df)
    return {"symbol": clean, "contains": words, "items": items, "columns": cols, "source": "pypsx"}


def _depth_side(levels: Any, limit: int = 10) -> list[dict[str, float]]:
    out = []
    for level in list(levels or [])[:limit]:
        if not isinstance(level, dict):
            level = {k: getattr(level, k, None) for k in ("price", "qty", "quantity", "orders")}
        price = _number(level.get("price"))
        qty = _number(level.get("qty") if level.get("qty") is not None else level.get("quantity"))
        if price is None or qty is None or price <= 0:
            continue
        orders = _number(level.get("orders"))
        out.append({"price": price, "qty": qty, **({"orders": orders} if orders is not None else {})})
    return out


def get_market_depth_payload(symbol: str) -> dict[str, Any]:
    clean = str(symbol or "").upper().replace("PSX:", "").strip()
    try:
        pypsx = _pypsx_archive()
        depth = pypsx.get_market_depth(clean) or {}
    except Exception as exc:
        return {"error": str(exc)[:300]}
    return {
        "symbol": clean,
        "bids": _depth_side(depth.get("bids")),
        "asks": _depth_side(depth.get("asks")),
        "keys": [str(k) for k in depth.keys()],
        "source": "pypsx",
    }


# ---------------------------------------------------------------- block trades and futures
# Block trades: large negotiated deals, market-wide, last 30 days (one cached call for every
# visitor). Futures: one stock's contract prices and open interest, last 30 days. Column names
# are not documented, so they are found by keyword and returned for checking.


def _date_back(days: int) -> str:
    import datetime as _dt

    return (_dt.date.today() - _dt.timedelta(days=days)).isoformat()


def block_trade_rows(df, limit: int = 400) -> tuple[list[dict[str, Any]], list[str]]:
    rows, cols = _table(df)
    if not rows:
        return [], cols
    date_col = _find_col(cols, ("date",), ("day",))
    sym_col = _find_col(cols, ("symbol",), ("code",), ("ticker",))
    qty_col = _find_col(cols, ("qty",), ("quantity",), ("volume",), ("shares",), avoid=("date",))
    price_col = _find_col(cols, ("rate",), ("price",), avoid=("date",))
    value_col = _find_col(cols, ("value",), ("amount",), ("turnover",), avoid=("date",))
    market_col = _find_col(cols, ("market",))
    out = []
    for row in rows:
        symbol = "" if sym_col is None or _blank(row.get(sym_col)) else str(row.get(sym_col)).strip().upper()
        qty = _number(row.get(qty_col)) if qty_col is not None else None
        price = _number(row.get(price_col)) if price_col is not None else None
        value = _number(row.get(value_col)) if value_col is not None else None
        if value is None and qty is not None and price is not None:
            value = qty * price
        if not symbol or qty is None or qty <= 0:
            continue
        item: dict[str, Any] = {"date": _iso_date(row.get(date_col)) if date_col is not None else "-",
                                "symbol": symbol, "qty": qty, "price": price, "value": value}
        if market_col is not None and not _blank(row.get(market_col)):
            item["market"] = str(row.get(market_col)).strip().upper()[:10]
        out.append(item)
    out.sort(key=lambda r: (r["date"], r["value"] or 0), reverse=True)
    return out[:limit], cols


def get_block_trades_payload(days: int = 30) -> dict[str, Any]:
    try:
        pypsx = _pypsx_archive()
    except Exception as exc:
        return {"error": str(exc)}
    start = _date_back(days)
    try:
        df = pypsx.get_block_trades(start=start, end=_date_back(0))
    except Exception as exc:
        return {"error": str(exc)[:300]}
    items, cols = block_trade_rows(df)
    return {"items": items, "since": start, "columns": cols, "source": "pypsx"}


def futures_from(prices_df, oi_df) -> dict[str, Any]:
    prices, price_cols = _table(prices_df)
    ois, oi_cols = _table(oi_df)
    out: dict[str, Any] = {"contracts": [], "series": [], "oi": [], "columns": {"prices": price_cols, "oi": oi_cols}}

    date_col = _find_col(price_cols, ("date",), ("day",))
    contract_col = _find_col(price_cols, ("contract",), ("expiry",), ("series",), ("month",), avoid=("date",)) or \
        _find_col(price_cols, ("expiry", "date"))
    price_col = _find_col(price_cols, ("settle",), ("close",), ("last",), ("rate",), ("price",), avoid=("date", "prev", "ldcp"))
    vol_col = _find_col(price_cols, ("volume",), ("qty",), avoid=("date",))
    parsed = []
    for row in prices:
        price = _number(row.get(price_col)) if price_col is not None else None
        if price is None or price <= 0:
            continue
        parsed.append({
            "date": _iso_date(row.get(date_col)) if date_col is not None else "-",
            "contract": "" if contract_col is None or _blank(row.get(contract_col)) else str(row.get(contract_col)).strip()[:20],
            "price": price,
            "volume": _number(row.get(vol_col)) if vol_col is not None else None,
        })
    if parsed:
        latest = max(r["date"] for r in parsed)
        out["date"] = latest
        out["contracts"] = sorted([r for r in parsed if r["date"] == latest], key=lambda r: r["contract"])[:4]
        # One price a day: the nearest contract, i.e. the first by name/expiry.
        by_day: dict[str, dict[str, Any]] = {}
        for r in sorted(parsed, key=lambda r: r["contract"]):
            by_day.setdefault(r["date"], r)
        out["series"] = [{"date": d, "price": by_day[d]["price"]} for d in sorted(by_day)][-30:]

    oi_date = _find_col(oi_cols, ("date",), ("day",))
    oi_col = _find_col(oi_cols, ("open", "interest"), ("oi",), ("position",), ("contracts",), avoid=("date", "change", "chg"))
    totals: dict[str, float] = {}
    for row in ois:
        value = _number(row.get(oi_col)) if oi_col is not None else None
        if value is None:
            continue
        day = _iso_date(row.get(oi_date)) if oi_date is not None else "-"
        totals[day] = totals.get(day, 0.0) + value
    out["oi"] = [{"date": d, "oi": totals[d]} for d in sorted(totals)][-30:]
    return out


def get_futures_payload(symbol: str) -> dict[str, Any]:
    clean = str(symbol or "").upper().replace("PSX:", "").strip()
    try:
        pypsx = _pypsx_archive()
    except Exception as exc:
        return {"error": str(exc)}
    errors: dict[str, str] = {}
    prices_df = oi_df = None
    try:
        prices_df = pypsx.get_futures_prices(clean)
    except Exception as exc:
        errors["prices"] = str(exc)[:200]
    try:
        oi_df = pypsx.get_futures_open_interest(clean)
    except Exception as exc:
        errors["oi"] = str(exc)[:200]
    if len(errors) == 2:
        return {"error": "futures unavailable", "errors": errors}
    return {"symbol": clean, **futures_from(prices_df, oi_df), "errors": errors, "source": "pypsx"}


# ---------------------------------------------------------------- margin, short sales, post-close, workbook
# Columns are undocumented: each metric is picked by keyword (falling back to the first
# numeric column) and the column list is returned so the choice can be checked.

_MTS_WORDS = (("balance",), ("outstanding",), ("financed",), ("amount",), ("value",), ("volume",), ("qty",))
_SHORT_WORDS = (("volume",), ("qty",), ("quantity",), ("shares",), ("value",), ("amount",))


def _metric_col(rows: list[dict[str, Any]], cols: list[str], words: tuple[tuple[str, ...], ...]) -> Any:
    col = _find_col(cols, *words, avoid=("date", "change", "chg", "pct", "%"))
    if col is not None:
        return col
    for c in cols:
        name = str(c).lower()
        if any(w in name for w in ("date", "symbol", "code", "index", "year")):
            continue
        if any(_number(r.get(c)) is not None for r in rows[:5]):
            return c
    return None


def metric_series(df, words, days: int = 30) -> dict[str, Any]:
    """Daily totals of one metric for one stock, oldest first."""
    rows, cols = _table(df)
    out: dict[str, Any] = {"series": [], "metric": None, "columns": cols}
    if not rows:
        return out
    date_col = _find_col(cols, ("date",), ("day",))
    col = _metric_col(rows, cols, words)
    if col is None:
        return out
    totals: dict[str, float] = {}
    for row in rows:
        value = _number(row.get(col))
        if value is None:
            continue
        day = _iso_date(row.get(date_col)) if date_col is not None else "-"
        totals[day] = totals.get(day, 0.0) + value
    out["metric"] = str(col)
    out["series"] = [{"date": d, "value": totals[d]} for d in sorted(totals)][-days:]
    return out


def metric_leaders(df, words, latest_only: bool, limit: int = 15) -> dict[str, Any]:
    """Market-wide ranking by symbol: the latest day's figure (balances) or the sum (daily volumes)."""
    rows, cols = _table(df)
    out: dict[str, Any] = {"items": [], "metric": None, "columns": cols}
    if not rows:
        return out
    date_col = _find_col(cols, ("date",), ("day",))
    sym_col = _find_col(cols, ("symbol",), ("code",), ("ticker",))
    col = _metric_col(rows, cols, words)
    if col is None or sym_col is None:
        return out
    days = sorted({_iso_date(r.get(date_col)) for r in rows}) if date_col is not None else ["-"]
    first, last = days[0], days[-1]
    by: dict[str, dict[str, float]] = {}
    for row in rows:
        symbol = "" if _blank(row.get(sym_col)) else str(row.get(sym_col)).strip().upper()
        value = _number(row.get(col))
        if not symbol or value is None:
            continue
        day = _iso_date(row.get(date_col)) if date_col is not None else "-"
        slot = by.setdefault(symbol, {"value": 0.0, "first": 0.0, "last": 0.0})
        if latest_only:
            if day == last:
                slot["value"] += value
                slot["last"] += value
            if day == first:
                slot["first"] += value
        else:
            slot["value"] += value
    items = []
    for symbol, slot in by.items():
        item: dict[str, Any] = {"symbol": symbol, "value": slot["value"]}
        if latest_only and slot["first"] > 0 and first != last:
            item["changePct"] = round((slot["last"] - slot["first"]) / slot["first"] * 100, 2)
        items.append(item)
    items.sort(key=lambda r: r["value"], reverse=True)
    out.update({"items": items[:limit], "metric": str(col), "from": first, "to": last})
    return out


def post_close_rows(df, symbol: str) -> tuple[list[dict[str, Any]], list[str]]:
    rows, cols = _table(df)
    if rows and _find_col(cols, ("symbol",), ("code",), ("ticker",)) is None:
        df = df.assign(symbol=symbol)
    items, cols2 = block_trade_rows(df, limit=60)
    return [i for i in items if i["symbol"] == symbol], cols2 or cols


def get_stock_activity(symbol: str) -> dict[str, Any]:
    clean = str(symbol or "").upper().replace("PSX:", "").strip()
    try:
        pypsx = _pypsx_archive()
    except Exception as exc:
        return {"error": str(exc)}
    out: dict[str, Any] = {"symbol": clean, "source": "pypsx", "errors": {}}
    calls = {
        "margin": lambda: metric_series(pypsx.get_margin_trading(clean), _MTS_WORDS),
        "shorts": lambda: metric_series(pypsx.get_blank_sales(clean), _SHORT_WORDS),
        "postClose": lambda: dict(zip(("items", "columns"), post_close_rows(pypsx.get_post_close(clean), clean))),
    }
    for name, call in calls.items():
        try:
            out[name] = call()
        except Exception as exc:
            out[name] = None
            out["errors"][name] = str(exc)[:200]
    if len(out["errors"]) == len(calls):
        return {"error": "activity unavailable", "errors": out["errors"]}
    return out


def get_market_activity_payload() -> dict[str, Any]:
    """Market-wide leaders over the last 7 days: margin-financed balances and short sales."""
    try:
        pypsx = _pypsx_archive()
    except Exception as exc:
        return {"error": str(exc)}
    start, end = _date_back(7), _date_back(0)
    out: dict[str, Any] = {"since": start, "source": "pypsx", "errors": {}}
    calls = {
        "margin": lambda: metric_leaders(pypsx.get_margin_trading(start=start, end=end), _MTS_WORDS, latest_only=True),
        "shorts": lambda: metric_leaders(pypsx.get_blank_sales(start=start, end=end), _SHORT_WORDS, latest_only=False),
    }
    for name, call in calls.items():
        try:
            out[name] = call()
        except Exception as exc:
            out[name] = None
            out["errors"][name] = str(exc)[:200]
    if len(out["errors"]) == len(calls):
        return {"error": "market activity unavailable", "errors": out["errors"]}
    return out


def _cell(value: Any) -> Any:
    if _blank(value):
        return ""
    num = _number(value)
    if num is not None and not isinstance(value, str):
        return num
    if hasattr(value, "strftime"):
        return _iso_date(value)
    return str(value).strip()[:120]


def workbook_grid(df, limit: int = 1200) -> tuple[list[list[Any]], bool]:
    """A raw spreadsheet sheet as rows of cells, with fully empty rows and columns removed."""
    if df is None or getattr(df, "empty", True):
        return [], False
    grid = [[_cell(v) for v in row] for row in df.reset_index(drop=True).values.tolist()]
    grid = [r for r in grid if any(v != "" for v in r)]
    keep = [j for j in range(max((len(r) for r in grid), default=0)) if any(j < len(r) and r[j] != "" for r in grid)]
    grid = [[r[j] if j < len(r) else "" for j in keep] for r in grid]
    return grid[:limit], len(grid) > limit


def _is_sheet_index(df) -> bool:
    cols = {str(c).lower() for c in getattr(df, "columns", [])}
    return {"sheet", "rows"}.issubset(cols)


def get_workbook_payload(year: str = "", sheet: str = "") -> dict[str, Any]:
    """The exchange's yearly market statistics workbook. Without a sheet name pyPSX returns
    the list of sheets, so the first sheet is opened automatically."""
    try:
        pypsx = _pypsx_archive()
    except Exception as exc:
        return {"error": str(exc)}
    base: dict[str, Any] = {"year": int(year)} if year else {}
    try:
        index = pypsx.get_market_workbook(**base)
    except Exception as exc:
        return {"error": str(exc)[:300]}
    sheets: list[str] = []
    if _is_sheet_index(index):
        sheet_col = next(c for c in index.columns if str(c).lower() == "sheet")
        sheets = [str(v) for v in index[sheet_col].tolist() if not _blank(v)]
    pick = sheet if sheet in sheets or (sheet and not sheets) else (sheets[0] if sheets else "")
    df = index
    if pick and sheets:
        try:
            df = pypsx.get_market_workbook(**base, sheet=pick)
        except Exception as exc:
            return {"error": str(exc)[:300]}
    rows, truncated = workbook_grid(df)
    return {"year": year, "sheet": pick, "sheets": sheets, "header": [], "rows": rows,
            "truncated": truncated, "source": "pypsx"}


# ---------------------------------------------------------------- benchmarks and universe
# Index history from the archive (back to the 2000s) for long index charts, and the
# packaged sector list so every stock gets its official sector.


def sector_map(pypsx) -> dict[str, str]:
    """Symbol -> sector name from the reference data that ships with pypsx (no API units)."""
    out: dict[str, str] = {}
    try:
        names = list(pypsx.list_sectors() or [])
    except Exception:
        return out
    for name in names:
        try:
            for symbol in pypsx.get_sector_symbols(name) or []:
                out.setdefault(str(symbol).strip().upper(), str(name).strip())
        except Exception:
            continue
    return out


def official_members(pypsx, name: str) -> list[str]:
    """Today's published members from the archive; empty when the archive or keys are unavailable."""
    import datetime as _dt

    if _require_pypsx_keys():
        return []
    for back in range(0, 5):
        day = (_dt.date.today() - _dt.timedelta(days=back)).isoformat()
        try:
            got = [str(s).strip().upper() for s in (pypsx.get_index_symbols(name, date=day) or []) if str(s).strip()]
        except Exception:
            continue
        if got:
            return got
    return []


_INDEX_ALIASES = {"KSE100": ("KSE100", "KSE-100"), "KMI30": ("KMI30", "KMI-30")}


def index_bars_from(df) -> list[dict[str, Any]]:
    rows, cols = _table(df)
    if not rows:
        return []
    date_col = _find_col(cols, ("date",), ("day",), ("time",))
    close_col = _find_col(cols, ("close",), ("level",), ("value",), ("index", "value"), avoid=("date", "prev", "change"))
    open_col = _find_col(cols, ("open",), avoid=("interest",))
    high_col = _find_col(cols, ("high",))
    low_col = _find_col(cols, ("low",))
    vol_col = _find_col(cols, ("volume",), avoid=("date",))
    out = []
    for row in rows:
        day = _iso_date(row.get(date_col)) if date_col is not None else "-"
        close = _number(row.get(close_col)) if close_col is not None else None
        if day == "-" or close is None or close <= 0:
            continue
        pick = lambda c: (_number(row.get(c)) if c is not None else None) or close
        bar = {"date": day, "open": pick(open_col), "high": pick(high_col), "low": pick(low_col), "close": close}
        bar["high"] = max(bar["high"], bar["open"], close)
        bar["low"] = min(bar["low"], bar["open"], close)
        volume = _number(row.get(vol_col)) if vol_col is not None else None
        if volume is not None:
            bar["volume"] = volume
        out.append(bar)
    out.sort(key=lambda b: b["date"])
    return out


def get_index_history_payload(index: str) -> dict[str, Any]:
    key = str(index or "").upper().replace("-", "")
    names = _INDEX_ALIASES.get(key)
    if not names:
        return {"error": "Invalid index"}
    try:
        pypsx = _pypsx_archive()
    except Exception as exc:
        return {"error": str(exc)}
    errors = []
    for name in names:
        try:
            df = pypsx.get_index_history(name, start="2000-01-01", end=_date_back(0))
        except Exception as exc:
            errors.append(str(exc)[:150])
            continue
        bars = index_bars_from(df)
        if bars:
            return {"index": key, "bars": bars, "columns": _table(df)[1], "source": "pypsx"}
    return {"error": "index history unavailable", "errors": errors}


# ---------------------------------------------------------------- server-side backtests and archive freshness
# pypsx.backtest runs one of its built-in strategies on daily archive bars (back to 1998),
# filling at the next day's open with PSX fees, skipping days locked at the price limit.

BACKTEST_STRATEGIES = (
    "sma_momentum", "dual_sma_momentum", "rsi_momentum", "macd_crossover", "bollinger_mean_reversion",
    "stochastic", "williams_r", "cci", "atr_breakout", "obv_momentum",
)
BACKTEST_YEARS = ("1", "3", "5", "10", "20")


def _plain_number(value: Any) -> float | None:
    num = _number(value)
    return round(num, 4) if num is not None else None


def equity_points(curve, limit: int = 300) -> list[dict[str, Any]]:
    """Equity curve as [{date, equity}], thinned to at most `limit` points (always keeping the last)."""
    if curve is None:
        return []
    if isinstance(curve, list):
        rows = [dict(r) for r in curve if isinstance(r, dict)]
        cols = list(rows[0].keys()) if rows else []
    else:
        rows, cols = _table(curve)
    date_col = _find_col(cols, ("date",), ("time",), ("index",))
    eq_col = _find_col(cols, ("equity",), ("value",), ("portfolio",), avoid=("date",))
    points = []
    for row in rows:
        value = _number(row.get(eq_col)) if eq_col is not None else None
        if value is None:
            continue
        points.append({"date": _iso_date(row.get(date_col)) if date_col is not None else "-", "equity": round(value, 2)})
    if len(points) > limit:
        step = len(points) / limit
        points = [points[int(i * step)] for i in range(limit - 1)] + [points[-1]]
    return points


def get_backtest_payload(strategy: str, symbol: str, years: str) -> dict[str, Any]:
    import datetime as _dt

    if strategy not in BACKTEST_STRATEGIES or years not in BACKTEST_YEARS:
        return {"error": "Unknown strategy or period"}
    clean = str(symbol or "").upper().replace("PSX:", "").strip()
    try:
        pypsx = _pypsx_archive()
    except Exception as exc:
        return {"error": str(exc)}
    end = _dt.date.today() - _dt.timedelta(days=1)
    start = end.replace(year=end.year - int(years))
    try:
        result = pypsx.backtest(strategy, [clean], start=start.isoformat(), end=end.isoformat(), initial_cash=1_000_000)
    except Exception as exc:
        return {"error": str(exc)[:300]}
    trades = getattr(result, "trades", None)
    metrics = getattr(result, "metrics", None) or {}
    if not isinstance(metrics, dict):
        metrics = {k: getattr(metrics, k) for k in dir(metrics) if not k.startswith("_") and not callable(getattr(metrics, k))}
    numeric = {str(k): _plain_number(v) for k, v in metrics.items() if _plain_number(v) is not None}
    return {
        "strategy": strategy, "symbol": clean, "start": start.isoformat(), "end": end.isoformat(),
        "totalReturn": _plain_number(getattr(result, "total_return", None)),
        "sharpe": _plain_number(getattr(result, "sharpe_ratio", None)),
        "maxDrawdown": _plain_number(getattr(result, "max_drawdown", None)),
        "trades": 0 if trades is None else int(len(trades)),
        "equity": equity_points(getattr(result, "equity_curve", None)),
        "metrics": dict(list(numeric.items())[:40]),
        "engine": str(getattr(result, "engine_version", "") or ""),
        "source": "pypsx",
    }


def _status_rows(datasets: Any) -> list[dict[str, Any]]:
    """{name: {...}} or a table -> [{name, to, refreshed}] using whichever date keys are present."""
    if hasattr(datasets, "to_dict") and not isinstance(datasets, dict):
        rows, cols = _table(datasets)
        name_col = _find_col(cols, ("dataset",), ("name",))
        items = [(str(r.get(name_col)) if name_col is not None else str(i), r) for i, r in enumerate(rows)]
    elif isinstance(datasets, dict):
        items = [(str(k), v if isinstance(v, dict) else {"value": v}) for k, v in datasets.items()]
    else:
        return []
    out = []
    for name, info in items:
        keys = list(info.keys())
        to_key = _find_col(keys, ("to",), ("end",), ("max", "date"), ("last", "date"), ("latest",), ("through",), avoid=("refresh", "update", "run"))
        ref_key = _find_col(keys, ("refresh",), ("updated",), ("last", "run"), ("loaded",))
        to = info.get(to_key) if to_key is not None else None
        ref = info.get(ref_key) if ref_key is not None else None
        out.append({"name": name, "to": "" if _blank(to) else _iso_date(to), "refreshed": "" if _blank(ref) else str(ref)[:25]})
    return out


def get_archive_status_payload() -> dict[str, Any]:
    try:
        pypsx = _pypsx_archive()
        status = pypsx.get_archive_status()
    except Exception as exc:
        return {"error": str(exc)[:300]}
    datasets = status.get("datasets", status) if isinstance(status, dict) else status
    return {"datasets": _status_rows(datasets), "keys": list(status.keys()) if isinstance(status, dict) else [], "source": "pypsx"}
