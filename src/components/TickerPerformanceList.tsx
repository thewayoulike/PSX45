import {MobileFitLine} from './MobileFitLine';
import {MobileDataTable} from './ui/MobileDataTable';
import { ResponsiveTable } from './ui/ResponsiveTable';
import './stock-profile.css';
import * as Popover from '@radix-ui/react-popover';
import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { Transaction } from '../types';
import { computePositionPeakCapital } from '../utils/positionPeakCapital';
import { applyOpeningCorporateActions } from '../utils/corporateActions';
import { 
  Search, 
  ChevronDown, 
  Wallet, 
  Coins, 
  Receipt, 
  History, 
  XCircle, 
  BarChart3,
  ChevronLeft,
  ChevronRight,
  Percent,
  CalendarCheck,
  Download,
  PieChart,
  Target,
  Layers,      
  LayoutList, 
  TrendingUp, 
  Activity,
  Clock,
  AlertCircle, AlertTriangle, Lock, Info, Lightbulb
} from 'lucide-react';
import { useFreemium } from './FreemiumContext';
import { consumeDailyQuota } from '../utils/freemiumQuotas';
import { Card } from './ui/Card';
import { StockAnnouncements } from './StockAnnouncements';
import { StockChart } from './StockChart';
import { TimeframeAgreementCard } from './TimeframeAgreement';
import { HeadlineMoodCard } from './HeadlineMood';
import { exportToCSV } from '../utils/export';
import { fetchCompanyFundamentals, fetchCompanyInfo, FundamentalsData, CompanyInfoData } from '../services/financials';
import { CompanyInfoPanel } from './CompanyInfoPanel';
import { StockFinancialsPanel } from './StockFinancialsPanel';
import { StockTradingPanel } from './StockTradingPanel';
import { StockFuturesBlocks } from './StockFuturesBlocks';
import { StockActivityCards } from './StockActivityCards';
import { LongFinancialsCard } from './LongFinancialsCard';
import { FilingsSearch } from './FilingsSearch';
import { withRealPeriods } from '../utils/periodNames';
import { InsiderTrades } from './InsiderTrades';
import { panelKeys, readPanel, savePanel } from '../services/panelCache';
import { isShariahCompliant, SHARIAH_TAG_CLASS } from '../utils/shariah';

// --- HYBRID FALLBACK: Static Lists ---
const FALLBACK_KMI30 = new Set([
  'ENGRO', 'FFC', 'HUBC', 'LUCK', 'MARI', 'MEBL', 'OGDC', 'POL', 'PPL', 'PSO', 'SYS', 'TRG', 
  'CHCC', 'DGKC', 'FCCL', 'INIL', 'ISL', 'PIOC', 'PRL', 'SEARL', 'AICL', 'ATLH', 'DAWH', 
  'EPCL', 'GLAXO', 'MTL', 'NML', 'PKGS', 'SAZEW', 'THALL', 'AVN', 'GWLC', 'NATF', 'PSMC', 'EFERT'
]);

const FALLBACK_KSE100 = new Set([
  ...Array.from(FALLBACK_KMI30), 
  'UBL', 'HBL', 'MCB', 'BAHL', 'FABL', 'BAFL', 'BOP', 'SCBPL', 'KEL', 'FFBL', 'FATIMA', 
  'INDU', 'HCAR', 'PAEL', 'AGP', 'MUREB', 'NESTLE', 'COLG', 'BATA', 'IGIHL', 'SHFA', 
  'FEROZ', 'GTYR', 'LOTCHEM', 'NRL', 'SNGP', 'SSGC', 'NBP', 'AKBL', 'SNBL', 'HMB', 
  'EFOODS', 'GATM', 'HINO', 'KAPCO', 'NCPL', 'NPL', 'PKPEL', 'RMPL', 'SHEL', 'SML', 
  'TGL', 'GGL', 'GHGL', 'ASTL', 'ASL', 'CSAP', 'MUGHAL', 'AGHA', 'AMPL', 'FLYNG', 
  'NCL', 'STJT', 'FML', 'GADT', 'ILP', 'KTML', 'CAPP', 'TATM', 'CPHL', 'DSIL'
]);

interface TickerPerformanceListProps {
  transactions: Transaction[];
  currentPrices: Record<string, number>;
  sectors: Record<string, string>;
  listedInMap?: Record<string, string>; // Pass the dynamic tags here
  mode?: 'STOCK' | 'SECTOR';                 // drive Stock/Sector from the sidebar
  onModeChange?: (mode: 'STOCK' | 'SECTOR') => void; // keep sidebar highlight in sync
  onAddStock?: (ticker: string) => void;  // ensure a live price for a never-traded stock the user adds
  onFixSequence?: (txId: string) => void;  // move an out-of-sequence SELL after its same-day BUY
  /** When set (e.g. from holdings click), select this ticker in Stock Analyzer. */
  focusTicker?: string | null;
  /** Bumps when the same ticker is focused again so the analyzer re-selects. */
  focusNonce?: number;
  /** Notify parent so the URL can track `/stocks/TICKER`. */
  onSelectedTickerChange?: (ticker: string | null) => void;
  onRecordCorporateAction?: (ticker: string, kind: 'bonus' | 'split' | 'rights', bonusPercent: number | null) => void;
}

interface ActivityRow extends Transaction {
  avgBuyPrice: number;        
  sellOrCurrentPrice: number; 
  gain: number;               
  gainType: 'REALIZED' | 'UNREALIZED' | 'NONE';
  remainingQty?: number;
  seqWarning?: boolean;
  costDelta?: number;      // cost this row adds to (+) or releases from (-) the open position
}

interface SectorStats {
    name: string;
    stockCount: number;
    totalCostBasis: number;
    currentValue: number;
    realizedPL: number;
    unrealizedPL: number;
    totalDividends: number;
    netDividends: number;
    dividendTax: number;
    lifetimeNet: number;
    lifetimeROI: number;
    allocationPercent: number;
    feesPaid: number;
    totalComm: number;
    totalTradingTax: number;
    totalCDC: number;
    totalOther: number;
    tradeCount: number;
    buyCount: number;
    sellCount: number;
    dividendYieldOnCost: number;
    ownedQty: number;
    soldQty: number;
    dividendCount: number;
    tickers: string[];
}

const getHoldingDuration = (dateStr: string) => {
    const start = new Date(dateStr);
    const now = new Date();
    
    let years = now.getFullYear() - start.getFullYear();
    let months = now.getMonth() - start.getMonth();
    let days = now.getDate() - start.getDate();

    if (days < 0) {
        months--;
        const prevMonth = new Date(now.getFullYear(), now.getMonth(), 0);
        days += prevMonth.getDate();
    }
    if (months < 0) {
        years--;
        months += 12;
    }
    
    if (years > 0) return `${years}Y ${months}M`;
    if (months > 0) return `${months}M ${days}D`;
    return `${days} Days`;
};

export const TickerPerformanceList: React.FC<TickerPerformanceListProps> = ({ 
  transactions, currentPrices, sectors, listedInMap = {}, mode, onModeChange, onAddStock, onFixSequence, focusTicker, focusNonce, onSelectedTickerChange, onRecordCorporateAction
}) => {
  const { isFree, quotas, canSeePositions, requestUpgrade } = useFreemium();
  const [analysisMode, setAnalysisMode] = useState<'STOCK' | 'SECTOR'>(() => {
      return (localStorage.getItem('psx_analyzer_mode') as 'STOCK' | 'SECTOR') || 'STOCK';
  });

  const [selectedTicker, setSelectedTicker] = useState<string | null>(() => {
      return localStorage.getItem('psx_last_analyzed_ticker') || null;
  });

  // Stocks the user added to analyze even though they've never traded them.
  const [extraTickers, setExtraTickers] = useState<string[]>(() => {
      try { const s = localStorage.getItem('psx_watch_stocks'); if (s) return JSON.parse(s); } catch {}
      return [];
  });
  useEffect(() => {
      try { localStorage.setItem('psx_watch_stocks', JSON.stringify(extraTickers)); } catch {}
  }, [extraTickers]);

  const [detailTab, setDetailTab] = useState<'position' | 'chart' | 'companyInfo' | 'financials' | 'announcements' | 'insiders'>('companyInfo');

  const [selectedSector, setSelectedSector] = useState<string | null>(() => {
      return localStorage.getItem('psx_last_analyzed_sector') || null;
  });
  
  const [searchTerm, setSearchTerm] = useState(() => {
      const mode = localStorage.getItem('psx_analyzer_mode') as 'STOCK' | 'SECTOR';
      if (mode === 'SECTOR') return localStorage.getItem('psx_last_analyzed_sector') || '';
      return localStorage.getItem('psx_last_analyzed_ticker') || '';
  });

  // External navigation (holdings / watchlist / deep link) → select in analyzer.
  useEffect(() => {
      const t = (focusTicker || '').trim().toUpperCase();
      if (!t) return;
      setAnalysisMode('STOCK');
      setSelectedTicker(t);
      setSearchTerm(t);
      setDetailTab('companyInfo');
      localStorage.setItem('psx_analyzer_mode', 'STOCK');
      localStorage.setItem('psx_last_analyzed_ticker', t);
      onAddStock?.(t);
      if (!extraTickers.includes(t)) {
          const traded = transactions.some((tx) => tx.ticker === t);
          if (!traded) setExtraTickers((prev) => (prev.includes(t) ? prev : [...prev, t]));
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusTicker, focusNonce]);

  // Keep parent URL in sync with the analyzer search selection.
  useEffect(() => {
      if (analysisMode !== 'STOCK') return;
      onSelectedTickerChange?.(selectedTicker);
  }, [selectedTicker, analysisMode, onSelectedTickerChange]);

  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const [activityPage, setActivityPage] = useState<number>(1);
  const [activityRowsPerPage, setActivityRowsPerPage] = useState<number>(25);

  const [fundamentals, setFundamentals] = useState<FundamentalsData | null>(null);
  const [companyInfo, setCompanyInfo] = useState<CompanyInfoData | null>(null);
  const [loadingFundamentals, setLoadingFundamentals] = useState(false);
  const [profileRefreshFailed, setProfileRefreshFailed] = useState(false);
  const [financialPeriod, setFinancialPeriod] = useState<'Annual' | 'Quarterly'>('Annual');

  const loadFundamentals = useCallback(async () => {
      if (analysisMode === 'STOCK' && selectedTicker) {
          const cached = readPanel<{ companyInfo: CompanyInfoData | null; fundamentals: FundamentalsData | null }>(panelKeys.profile(selectedTicker));
          if (cached) {
              setCompanyInfo(cached.data.companyInfo);
              setFundamentals(cached.data.fundamentals);
          } else {
              setCompanyInfo(null);
              setFundamentals(null);
          }
          setLoadingFundamentals(true);
          setProfileRefreshFailed(false);
          try {
              const [data, info] = await Promise.all([
                  fetchCompanyFundamentals(selectedTicker),
                  fetchCompanyInfo(selectedTicker),
              ]);
              // Toolkit statements are the fullest; pyPSX's backup has yearly rows only,
              // so the PSX page tables win over it and it is used only when they fail.
              const toolkit = info?.statements;
              const toolkitHas =
                  (toolkit?.annual?.financials?.length || 0) > 0 ||
                  (toolkit?.quarterly?.financials?.length || 0) > 0;
              const scrapeHas = (data?.annual?.financials?.length || 0) > 0 || (data?.quarterly?.financials?.length || 0) > 0;
              const nextFundamentals = toolkitHas && toolkit && (info?.source !== 'pypsx' || !scrapeHas) ? toolkit : data;
              setFundamentals(nextFundamentals);
              setCompanyInfo(info);
              savePanel(panelKeys.profile(selectedTicker), { companyInfo: info, fundamentals: nextFundamentals });
          } catch (err) {
              console.error("Failed to fetch fundamentals", err);
              setProfileRefreshFailed(!!cached);
          } finally {
              setLoadingFundamentals(false);
          }
      } else {
          setFundamentals(null);
          setCompanyInfo(null);
          setProfileRefreshFailed(false);
      }
  }, [selectedTicker, analysisMode]);

  useEffect(() => {
      loadFundamentals();
  }, [loadFundamentals]);

  const totalPortfolioValue = useMemo(() => {
      const uniqueTickers = Array.from(new Set(transactions.map(t => t.ticker)));
      const systemTypes = ['DEPOSIT', 'WITHDRAWAL', 'ANNUAL_FEE', 'TAX', 'HISTORY', 'OTHER'];
      
      return uniqueTickers.reduce((total, tkr) => {
          if (['CASH', 'CGT'].includes(tkr)) return total;
          const txs = transactions.filter(t => t.ticker === tkr && !systemTypes.includes(t.type));
          const netQty = txs.reduce((acc, t) => {
              if (t.type === 'BUY') return acc + t.quantity;
              if (t.type === 'SELL') return acc - t.quantity;
              return acc;
          }, 0);
          if (netQty > 0) return total + (netQty * (currentPrices[tkr] || 0));
          return total;
      }, 0);
  }, [transactions, currentPrices]);

  const calculateEnrichedRows = (ticker: string, txs: Transaction[]): ActivityRow[] => {
      const brokerKeys = new Set(txs.map(t => t.brokerId || t.broker || ''));
      if (brokerKeys.size > 1) {
          return [...brokerKeys].flatMap((brokerKey) => calculateEnrichedRows(ticker, txs.filter(t => (t.brokerId || t.broker || '') === brokerKey)));
      }
      const txsByDate: Record<string, Transaction[]> = {};
      txs.forEach(t => {
          if (!txsByDate[t.date]) txsByDate[t.date] = [];
          txsByDate[t.date].push(t);
      });

      const sortedDates = Object.keys(txsByDate).sort((a, b) => new Date(a).getTime() - new Date(b).getTime());
      const mainLots: { id: string, quantity: number, costPerShare: number }[] = [];
      const buyRemainingMap: Record<string, number> = {};
      const unitScale: Record<string, number> = {};
      const sellAnalysisMap: Record<string, { avgBuy: number, gain: number, gainType: 'REALIZED' | 'NONE', costReleased: number }> = {};

      const ordVal = (t: any) => (t.createdAt ? Date.parse(t.createdAt) : 0);
      // Flag SELLs recorded before the BUY that covers them on the same day
      // (out-of-sequence). Walk the position in date + entry-time order; a SELL
      // that would drive holdings negative relied on a later same-day buy.
      const seqWarnIds = new Set<string>();
      {
        let held = 0;
        sortedDates.forEach(d => {
          [...txsByDate[d]].sort((a, b) => ordVal(a) - ordVal(b)).forEach(t => {
            if (t.type === 'BUY' || t.type === 'TRANSFER_IN' || t.type === 'RIGHTS' || t.type === 'BONUS') held += t.quantity;
            else if (t.type === 'SPLIT' && t.price > 1) held *= t.price;
            else if (t.type === 'SELL' || t.type === 'TRANSFER_OUT') {
              if (held - t.quantity < -0.0001) seqWarnIds.add(t.id);
              held -= t.quantity;
            }
          });
        });
      }
      sortedDates.forEach(date => {
          const dayTxs = [...txsByDate[date]].sort((a, b) => ordVal(a) - ordVal(b));
          applyOpeningCorporateActions(
              mainLots,
              dayTxs
                  .filter(t => t.type === 'BONUS' || t.type === 'SPLIT')
                  .map(t => ({ id: t.id, type: t.type, quantity: t.quantity, price: t.price, date: t.date })),
              unitScale,
          );
          mainLots.forEach(lot => { buyRemainingMap[lot.id] = lot.quantity; });
          // Build all same-day buy lots up front so a SELL can be covered by ANY
          // same-day BUY (prevents phantom held shares from a sell entered before
          // its covering buy). The leftover lot still follows createdAt order.
          const dayBuyLots = dayTxs.filter(t => t.type === 'BUY' || t.type === 'TRANSFER_IN' || t.type === 'RIGHTS').map(t => {
              const fees = (t.commission || 0) + (t.tax || 0) + (t.cdcCharges || 0) + (t.otherFees || 0);
              const effRate = t.quantity > 0 ? ((t.quantity * t.price) + fees) / t.quantity : 0;
              buyRemainingMap[t.id] = t.quantity;
              return { id: t.id, quantity: t.quantity, costPerShare: effRate };
          });
          const daySells = dayTxs.filter(t => t.type === 'SELL' || t.type === 'TRANSFER_OUT');
          daySells.forEach(sellTx => {
              const fees = (sellTx.commission || 0) + (sellTx.tax || 0) + (sellTx.cdcCharges || 0) + (sellTx.otherFees || 0);
              const netProceeds = (sellTx.quantity * sellTx.price) - fees;
              let qtyToFill = sellTx.quantity;
              let totalCostBasis = 0;
              // 1) Same-day buys first (all of them, FIFO by createdAt).
              for (const bl of dayBuyLots) {
                  if (qtyToFill <= 0.0001) break;
                  if (bl.quantity > 0) {
                      const matched = Math.min(qtyToFill, bl.quantity);
                      totalCostBasis += matched * bl.costPerShare;
                      bl.quantity -= matched;
                      qtyToFill -= matched;
                      buyRemainingMap[bl.id] = bl.quantity;
                  }
              }
              // 2) Then older holdings, FIFO oldest-first.
              while (qtyToFill > 0.0001 && mainLots.length > 0) {
                  const historyLot = mainLots[0];
                  const matched = Math.min(qtyToFill, historyLot.quantity);
                  totalCostBasis += matched * historyLot.costPerShare;
                  historyLot.quantity -= matched;
                  qtyToFill -= matched;
                  buyRemainingMap[historyLot.id] = historyLot.quantity;
                  if (historyLot.quantity < 0.0001) mainLots.shift();
              }
              const filledQty = sellTx.quantity - qtyToFill;
              const avgBuy = filledQty > 0 ? totalCostBasis / filledQty : 0;
              const proceedsPer = sellTx.quantity > 0 ? netProceeds / sellTx.quantity : 0;
              const gain = sellTx.type === 'TRANSFER_OUT' ? 0 : proceedsPer * filledQty - totalCostBasis;
              sellAnalysisMap[sellTx.id] = { avgBuy, gain, gainType: sellTx.type === 'TRANSFER_OUT' ? 'NONE' : (filledQty > 0 ? 'REALIZED' : 'NONE'), costReleased: totalCostBasis };
          });
          dayBuyLots.forEach(lot => {
              if (lot.quantity > 0.0001) {
                  mainLots.push({ id: lot.id, quantity: lot.quantity, costPerShare: lot.costPerShare });
                  buyRemainingMap[lot.id] = lot.quantity;
              } else if (buyRemainingMap[lot.id] === undefined) {
                  buyRemainingMap[lot.id] = 0;
              }
          });
      });

      return txs.map(t => {
          let avgBuyPrice = 0;
          let sellOrCurrentPrice = 0;
          let gain = 0;
          let gainType: 'REALIZED' | 'UNREALIZED' | 'NONE' = 'NONE';
          let remainingQty = 0;
          const currentPrice = currentPrices[ticker] || 0;
          let costDelta = 0;

          if (t.type === 'BUY' || t.type === 'TRANSFER_IN' || t.type === 'RIGHTS' || t.type === 'BONUS') {
              const fees = (t.commission || 0) + (t.tax || 0) + (t.cdcCharges || 0) + (t.otherFees || 0);
              const paid = t.type !== 'BONUS';
              const rawAvg = paid && t.quantity > 0 ? ((t.quantity * t.price) + fees) / t.quantity : 0;
              avgBuyPrice = rawAvg / (unitScale[t.id] || 1);
              costDelta = paid ? (t.quantity * t.price) + fees : 0;
              sellOrCurrentPrice = currentPrice;
              remainingQty = buyRemainingMap[t.id] !== undefined ? buyRemainingMap[t.id] : t.quantity;
              // No live price yet (failed sync / new listing): don't mark the lot as
              // a 100% loss - leave unrealized at 0 until a price is available.
              if (remainingQty > 0.0001 && currentPrice > 0) {
                  gain = (sellOrCurrentPrice - avgBuyPrice) * remainingQty;
                  gainType = 'UNREALIZED';
              }
          } else if (t.type === 'TRANSFER_OUT') {
              costDelta = -(sellAnalysisMap[t.id]?.costReleased || 0);
          } else if (t.type === 'SELL') {
              costDelta = -(sellAnalysisMap[t.id]?.costReleased || 0);
              const analysis = sellAnalysisMap[t.id];
              if (analysis) {
                  avgBuyPrice = analysis.avgBuy;
                  const fees = (t.commission || 0) + (t.tax || 0) + (t.cdcCharges || 0) + (t.otherFees || 0);
                  sellOrCurrentPrice = ((t.quantity * t.price) - fees) / t.quantity;
                  gain = analysis.gain;
                  gainType = analysis.gainType;
              }
          } else if (t.type === 'DIVIDEND') {
               sellOrCurrentPrice = t.price;
               gain = (t.quantity * t.price) - (t.tax || 0);
               gainType = 'NONE';
          }
          return { ...t, avgBuyPrice, sellOrCurrentPrice, gain, gainType, remainingQty, costDelta, seqWarning: (t.type === 'SELL' || t.type === 'TRANSFER_OUT') && seqWarnIds.has(t.id) };
      }).sort((a, b) => { const d = new Date(b.date).getTime() - new Date(a.date).getTime(); return d !== 0 ? d : (ordVal(b) - ordVal(a)); });
  };

  const allTickerStats = useMemo(() => {
      const SYSTEM_TYPES = ['DEPOSIT', 'WITHDRAWAL', 'ANNUAL_FEE', 'TAX', 'HISTORY', 'OTHER'];
      // Internal labels for cash, tax and fee rows: never a company.
      const SYSTEM_TICKERS = ['CASH', 'ANNUAL FEE', 'CGT', 'PREV-PNL', 'ADJUSTMENT', 'OTHER FEE', 'CDC CHARGE', 'DIV REINVEST'];

      const uniqueTickers = Array.from(new Set(
          transactions
            .filter(t => !SYSTEM_TYPES.includes(t.type))
            .map(t => t.ticker)
            .filter(t => !SYSTEM_TICKERS.includes(t))
      ));
      
      const tradedStats = uniqueTickers.map(ticker => {
          const txs = transactions.filter(t => t.ticker === ticker);
          const enrichedRows = calculateEnrichedRows(ticker, txs); 
          
          let ownedQty = 0; let soldQty = 0; let realizedPL = 0; let unrealizedPL = 0;
          let totalDividends = 0; let dividendTax = 0; let dividendCount = 0; let dividendSharesCount = 0;
          let totalComm = 0; let totalTradingTax = 0; let totalCDC = 0; let totalOther = 0;
          let tradeCount = 0; let buyCount = 0; let sellCount = 0; let lifetimeBuyCost = 0;
          let totalCostBasis = 0; 

          const isInflow = (r: ActivityRow) => r.type === 'BUY' || r.type === 'TRANSFER_IN' || r.type === 'BONUS' || r.type === 'RIGHTS';
          const activeBuys = enrichedRows.filter(r => isInflow(r) && (r.remainingQty || 0) > 0);
          const oldestBuyDate = activeBuys.length > 0 ? activeBuys[activeBuys.length - 1].date : null;
          const holdingPeriod = oldestBuyDate ? getHoldingDuration(oldestBuyDate) : '-';

          enrichedRows.forEach(row => {
              if (isInflow(row)) {
                  lifetimeBuyCost += row.costDelta || 0; 
                  if (row.gainType === 'UNREALIZED') unrealizedPL += row.gain;
                  
                  if ((row.remainingQty || 0) > 0) {
                      totalCostBasis += (row.remainingQty || 0) * row.avgBuyPrice;
                  }

                  if (row.type === 'BUY' || row.type === 'RIGHTS') {
                      tradeCount++; buyCount++;
                      totalComm += row.commission || 0; 
                      totalTradingTax += row.tax || 0; 
                      totalCDC += row.cdcCharges || 0; 
                      totalOther += row.otherFees || 0;
                  }
              } else if (row.type === 'SELL') {
                  soldQty += row.quantity;
                  if (row.gainType === 'REALIZED') realizedPL += row.gain;
                  tradeCount++; sellCount++;
                  totalComm += row.commission || 0; totalTradingTax += row.tax || 0; totalCDC += row.cdcCharges || 0; totalOther += row.otherFees || 0;
              } else if (row.type === 'DIVIDEND') {
                  totalDividends += (row.quantity * row.price);
                  dividendTax += (row.tax || 0);
                  dividendCount++;
                  dividendSharesCount += row.quantity;
              }
          });

          ownedQty = enrichedRows.filter(r => isInflow(r)).reduce((acc, r) => acc + (r.remainingQty || 0), 0);
          const currentPrice = currentPrices[ticker] || 0;
          const currentValue = ownedQty * currentPrice;
          const currentAvgPrice = ownedQty > 0 ? totalCostBasis / ownedQty : 0;
          const totalNetReturn = realizedPL + unrealizedPL + (totalDividends - dividendTax);
          // Peak capital: most cost still open at a day's close, or the capital
          // used on a day that opened and closed flat (a pure day-trade).
          const peakCapital = computePositionPeakCapital(enrichedRows);
          const lifetimeROI = peakCapital > 0 ? (totalNetReturn / peakCapital) * 100 : 0;
          // Secondary view: return on everything ever bought (turnover-based).
          const turnoverROI = lifetimeBuyCost > 0 ? (totalNetReturn / lifetimeBuyCost) * 100 : 0;
          const feesPaid = totalComm + totalTradingTax + totalCDC + totalOther;
          const allocationPercent = totalPortfolioValue > 0 ? (currentValue / totalPortfolioValue) * 100 : 0;
          
          let breakEvenPrice = 0;
          if (ownedQty > 0) breakEvenPrice = currentAvgPrice;

          const dividendYieldOnCost = lifetimeBuyCost > 0 ? (totalDividends / lifetimeBuyCost) * 100 : 0;
          const avgDPS = dividendSharesCount > 0 ? totalDividends / dividendSharesCount : 0;

          return {
              ticker,
              sector: sectors[ticker] || 'Unknown',
              status: ownedQty > 0.01 ? 'Active' : 'Closed',
              ownedQty, soldQty, currentPrice, currentAvgPrice, currentValue,
              totalCostBasis, 
              realizedPL, unrealizedPL, totalNetReturn,
              totalDividends, dividendTax, netDividends: totalDividends - dividendTax,
              dividendCount, dividendSharesCount, dividendYieldOnCost, avgDPS,
              feesPaid, totalComm, totalTradingTax, totalCDC, totalOther,
              tradeCount, buyCount, sellCount,
              lifetimeROI, allocationPercent, breakEvenPrice,
              lifetimeBuyCost, peakCapital, turnoverROI,
              holdingPeriod
          };
      });

      // Add user-added (never-traded) stocks as zero-holding "Watch" entries so they
      // appear in the dropdown and open inline with market info + fundamentals.
      const tradedSet = new Set(tradedStats.map((s: any) => s.ticker));
      const watchStats = extraTickers
          .filter(t => t && !tradedSet.has(t))
          .map(t => ({
              ticker: t,
              sector: sectors[t] || 'Unknown',
              status: 'Watch',
              ownedQty: 0, soldQty: 0, currentPrice: currentPrices[t] || 0, currentAvgPrice: 0, currentValue: 0,
              totalCostBasis: 0, realizedPL: 0, unrealizedPL: 0, totalNetReturn: 0,
              totalDividends: 0, dividendTax: 0, netDividends: 0,
              dividendCount: 0, dividendSharesCount: 0, dividendYieldOnCost: 0, avgDPS: 0,
              feesPaid: 0, totalComm: 0, totalTradingTax: 0, totalCDC: 0, totalOther: 0,
              tradeCount: 0, buyCount: 0, sellCount: 0,
              lifetimeROI: 0, allocationPercent: 0, breakEvenPrice: 0,
              lifetimeBuyCost: 0, peakCapital: 0, turnoverROI: 0, holdingPeriod: '-',
          }));

      return [...tradedStats, ...watchStats].sort((a, b) => a.ticker.localeCompare(b.ticker));
  }, [transactions, currentPrices, sectors, totalPortfolioValue, extraTickers]);

  const allSectorStats = useMemo(() => {
      const sectorMap: Record<string, SectorStats> = {};
      allTickerStats.forEach(stat => {
          const secName = stat.sector;
          if (!sectorMap[secName]) {
              sectorMap[secName] = {
                  name: secName, stockCount: 0, totalCostBasis: 0, currentValue: 0, realizedPL: 0, unrealizedPL: 0, totalDividends: 0, netDividends: 0, dividendTax: 0, lifetimeNet: 0, lifetimeROI: 0, allocationPercent: 0, feesPaid: 0, totalComm: 0, totalTradingTax: 0, totalCDC: 0, totalOther: 0, tradeCount: 0, buyCount: 0, sellCount: 0, dividendYieldOnCost: 0, ownedQty: 0, soldQty: 0, dividendCount: 0, tickers: []
              };
          }
          const s = sectorMap[secName];
          s.stockCount++; s.totalCostBasis += stat.totalCostBasis; s.currentValue += stat.currentValue; s.realizedPL += stat.realizedPL; s.unrealizedPL += stat.unrealizedPL; s.totalDividends += stat.totalDividends; s.netDividends += stat.netDividends; s.dividendTax += stat.dividendTax; s.feesPaid += stat.feesPaid; s.totalComm += stat.totalComm; s.totalTradingTax += stat.totalTradingTax; s.totalCDC += stat.totalCDC; s.totalOther += stat.totalOther; s.tradeCount += stat.tradeCount; s.buyCount += stat.buyCount; s.sellCount += stat.sellCount; s.allocationPercent += stat.allocationPercent; s.lifetimeNet += stat.totalNetReturn; s.ownedQty += stat.ownedQty; s.soldQty += stat.soldQty; s.dividendCount += stat.dividendCount; s.tickers.push(stat.ticker);
      });
      const sectorArray = Object.values(sectorMap);
      sectorArray.forEach(sec => {
          const totalInvestedInSector = allTickerStats.filter(t => t.sector === sec.name).reduce((sum, t) => sum + t.lifetimeBuyCost, 0);
          const peakInSector = allTickerStats.filter(t => t.sector === sec.name).reduce((sum, t: any) => sum + (t.peakCapital || 0), 0);
          sec.lifetimeROI = peakInSector > 0 ? (sec.lifetimeNet / peakInSector) * 100 : 0;
          sec.dividendYieldOnCost = totalInvestedInSector > 0 ? (sec.totalDividends / totalInvestedInSector) * 100 : 0;
      });
      return sectorArray.sort((a, b) => b.allocationPercent - a.allocationPercent);
  }, [allTickerStats]);

  const filteredOptions = useMemo(() => {
      if (analysisMode === 'STOCK') {
          if (!searchTerm) return allTickerStats;
          return allTickerStats.filter(s => s.ticker.toLowerCase().includes(searchTerm.toLowerCase()));
      } else {
          if (!searchTerm) return allSectorStats;
          return allSectorStats.filter(s => s.name.toLowerCase().includes(searchTerm.toLowerCase()));
      }
  }, [analysisMode, searchTerm, allTickerStats, allSectorStats]);

  const selectedStockStats = useMemo(() => {
      if (analysisMode !== 'STOCK' || !selectedTicker) return null;
      return allTickerStats.find(s => s.ticker === selectedTicker);
  }, [selectedTicker, allTickerStats, analysisMode]);

  const selectedSectorStats = useMemo(() => {
      if (analysisMode !== 'SECTOR' || !selectedSector) return null;
      return allSectorStats.find(s => s.name === selectedSector);
  }, [selectedSector, allSectorStats, analysisMode]);

  useEffect(() => { setActivityPage(1); setDetailTab('position'); }, [selectedTicker, selectedSector]);
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => { if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) setIsDropdownOpen(false); };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const switchToStockMode = (ticker?: string) => {
      setAnalysisMode('STOCK');
      onModeChange?.('STOCK');
      localStorage.setItem('psx_analyzer_mode', 'STOCK');
      const targetTicker = ticker || localStorage.getItem('psx_last_analyzed_ticker') || '';
      if (targetTicker) {
          setSelectedTicker(targetTicker);
          localStorage.setItem('psx_last_analyzed_ticker', targetTicker);
      }
      setSearchTerm(targetTicker); 
      setIsDropdownOpen(false); 
  };

  const switchToSectorMode = () => { setAnalysisMode('SECTOR'); onModeChange?.('SECTOR'); localStorage.setItem('psx_analyzer_mode', 'SECTOR'); const lastSector = localStorage.getItem('psx_last_analyzed_sector'); setSearchTerm(lastSector || ''); setIsDropdownOpen(false); };

  // Let the sidebar (Profile → Stocks / Sector) drive the analysis mode.
  useEffect(() => {
      if (!mode || mode === analysisMode) return;
      if (mode === 'SECTOR') switchToSectorMode();
      else switchToStockMode();
      // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);
  const handleSelect = (val: string) => { if (analysisMode === 'STOCK') { setSelectedTicker(val); localStorage.setItem('psx_last_analyzed_ticker', val); } else { setSelectedSector(val); localStorage.setItem('psx_last_analyzed_sector', val); } setSearchTerm(val); setIsDropdownOpen(false); };
  const handleClearSelection = (e: React.MouseEvent) => { e.stopPropagation(); setSearchTerm(''); if (analysisMode === 'STOCK') { setSelectedTicker(null); localStorage.removeItem('psx_last_analyzed_ticker'); } else { setSelectedSector(null); localStorage.removeItem('psx_last_analyzed_sector'); } };

  const activityRows = useMemo(() => { if (!selectedTicker || analysisMode !== 'STOCK') return []; const txs = transactions.filter(t => t.ticker === selectedTicker); return calculateEnrichedRows(selectedTicker, txs); }, [selectedTicker, transactions, currentPrices, analysisMode]);
  const sectorActivityRows = useMemo(() => { if (!selectedSector || analysisMode !== 'SECTOR' || !selectedSectorStats) return []; const allRows: ActivityRow[] = []; selectedSectorStats.tickers.forEach(ticker => { const txs = transactions.filter(t => t.ticker === ticker); const enriched = calculateEnrichedRows(ticker, txs); allRows.push(...enriched); }); return allRows.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()); }, [selectedSector, transactions, analysisMode, selectedSectorStats, currentPrices]);
  const currentRows = analysisMode === 'STOCK' ? activityRows : sectorActivityRows;
  const paginatedActivity = useMemo(() => { const start = (activityPage - 1) * activityRowsPerPage; return currentRows.slice(start, start + activityRowsPerPage); }, [currentRows, activityPage, activityRowsPerPage]);
  const totalActivityPages = Math.ceil(currentRows.length / activityRowsPerPage);
  const activityTotals = useMemo(() => { return currentRows.reduce((acc, row) => { let net = 0; const gross = row.quantity * row.price; const fees = (row.commission || 0) + (row.tax || 0) + (row.cdcCharges || 0) + (row.otherFees || 0); if (row.type === 'BUY') net = -(gross + fees); else if (row.type === 'SELL') net = gross - fees; else if (row.type === 'DIVIDEND') net = gross - (row.tax || 0); return { netAmount: acc.netAmount + net, realized: acc.realized + (row.gainType === 'REALIZED' ? row.gain : 0), unrealized: acc.unrealized + (row.gainType === 'UNREALIZED' ? row.gain : 0) }; }, { netAmount: 0, realized: 0, unrealized: 0 }); }, [currentRows]);
  const hasSeqWarnings = useMemo(() => currentRows.some((r: any) => r.seqWarning), [currentRows]);

  const handleExportActivity = () => {
    if (isFree) {
      const { ok } = consumeDailyQuota('export', quotas.exportPerDay ?? 1);
      if (!ok) {
        requestUpgrade();
        return;
      }
    }
    if (analysisMode === 'STOCK' && selectedTicker) {
      const dataToExport = activityRows.map(row => ({ Date: row.date, Type: row.type, Qty: row.quantity, Price: row.price, 'Avg Buy / Cost': row.avgBuyPrice, 'Sell / Current': row.sellOrCurrentPrice, 'Gain/Loss': row.gain, 'Gain Type': row.gainType }));
      exportToCSV(dataToExport, `${selectedTicker}_Activity_Log`);
    } else if (analysisMode === 'SECTOR' && selectedSector) {
      const dataToExport = sectorActivityRows.map(row => ({ Date: row.date, Ticker: row.ticker, Type: row.type, Qty: row.quantity, Price: row.price, 'Avg Buy': row.avgBuyPrice, 'Sell/Current': row.sellOrCurrentPrice, 'Gain': row.gain }));
      exportToCSV(dataToExport, `${selectedSector}_Sector_Activity`);
    }
  };
  
  const formatCurrency = (val: number) => val.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const formatDecimal = (val: number) => val.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const getColorClass = (val: number) => {
      if (Math.abs(val) < 0.01) return 'text-slate-500 dark:text-slate-400';
      return val > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500 dark:text-rose-400';
  };

  const formatGain = (val: number) => {
      if (Math.abs(val) < 0.01) return '0.00';
      return `${val > 0 ? '+' : ''}${val.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  };

  // Swap "FY / FY-1" column names for real periods (from the PSX page's own headers).
  const financialsInfo = useMemo(() => {
      const st = companyInfo?.statements;
      if (!companyInfo || !st) return companyInfo;
      const page = fundamentals;
      return {
          ...companyInfo,
          statements: {
              annual: {
                  financials: withRealPeriods(st.annual?.financials, page?.annual?.financials),
                  ratios: withRealPeriods(st.annual?.ratios, page?.annual?.ratios),
              },
              quarterly: {
                  financials: withRealPeriods(st.quarterly?.financials, page?.quarterly?.financials, false),
                  ratios: withRealPeriods(st.quarterly?.ratios, page?.quarterly?.ratios, false),
              },
          },
      };
  }, [companyInfo, fundamentals]);

  const displayFinancials = useMemo(() => {
      const toolkit = financialsInfo?.statements;
      const periodKey = financialPeriod === 'Annual' ? 'annual' : 'quarterly';
      const fromToolkit = toolkit?.[periodKey];
      const annualRatios = toolkit?.annual?.ratios?.length
          ? toolkit.annual.ratios
          : fundamentals?.annual?.ratios || [];
      if (fromToolkit && (fromToolkit.financials?.length || fromToolkit.ratios?.length || annualRatios.length)) {
          return {
              financials: fromToolkit.financials || [],
              // Ratios are annual-only; keep them available for Key Ratios in both period modes.
              ratios: annualRatios.length ? annualRatios : (fromToolkit.ratios || []),
          };
      }
      if (!fundamentals) return null;
      const block = financialPeriod === 'Annual' ? fundamentals.annual : fundamentals.quarterly;
      return {
          financials: block.financials || [],
          ratios: annualRatios,
      };
  }, [fundamentals, financialPeriod, financialsInfo?.statements]);

  const isSelectionNotFound = (analysisMode === 'STOCK' && selectedTicker && !selectedStockStats) || 
                              (analysisMode === 'SECTOR' && selectedSector && !selectedSectorStats);

  // --- DYNAMIC TAG GENERATION ---
  let tags: string[] = [];
  if (selectedStockStats) {
      const rawListedIn = listedInMap?.[selectedStockStats.ticker] || "";
      if (rawListedIn) {
          tags = rawListedIn.split(',').map(t => t.trim()).filter(t => t);
      } else {
          const cleanTicker = selectedStockStats.ticker.toUpperCase();
          if (FALLBACK_KMI30.has(cleanTicker)) tags.push('KMI30');
          if (FALLBACK_KSE100.has(cleanTicker)) tags.push('KSE100');
      }
  }

  return (
    <div className="stock-analyzer w-full min-w-0 mb-20 animate-in fade-in slide-in-from-bottom-4 duration-500 space-y-8">
      
      {/* HEADER SECTION with TOGGLE */}
      <div className="relative z-30 bg-white/60 dark:bg-slate-900/60 backdrop-blur-md border border-slate-200/60 dark:border-slate-800/60 rounded-3xl p-8 shadow-card dark:shadow-card-dark flex flex-col items-center justify-center text-center">
          
          <div className="mb-6 max-w-xl">
              <h2 className="text-3xl font-display font-black text-slate-900 dark:text-white tracking-tight mb-2">
                  {analysisMode === 'STOCK' ? 'Stock Analyzer' : 'Sector Analyzer'}
              </h2>
              <p className="text-slate-500 dark:text-slate-400 text-sm font-medium">
                  {analysisMode === 'STOCK' 
                      ? 'Select a company to view position details, realized gains, and trade history.'
                      : 'Select a sector to view aggregated performance across multiple portfolio positions.'}
              </p>
          </div>

          <div className="relative w-full max-w-md" ref={dropdownRef}>
              <div className="flex items-center glass-input rounded-2xl px-4 py-3.5 shadow-sm focus-within:ring-2 focus-within:ring-emerald-500/20 focus-within:border-emerald-500 transition-all cursor-text" onClick={() => setIsDropdownOpen(true)}>
                  <Search size={18} className="text-slate-400 mr-3 shrink-0" />
                  <input type="text" className="flex-1 bg-transparent outline-none text-slate-900 dark:text-slate-100 font-bold placeholder:font-medium placeholder:text-slate-400" placeholder={analysisMode === 'STOCK' ? "Search Ticker (e.g. PPL)..." : "Search Sector (e.g. Fertilizer)..."} value={searchTerm} onChange={(e) => { setSearchTerm(e.target.value.toUpperCase()); setIsDropdownOpen(true); }} onFocus={() => setIsDropdownOpen(true)} />
                  {(selectedTicker || selectedSector) && ( <button onClick={handleClearSelection} className="p-1 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-full text-slate-400 hover:text-rose-500 dark:hover:text-rose-400 mr-1 transition-colors"> <XCircle size={18} /> </button> )}
                  <ChevronDown size={18} className={`text-slate-400 transition-transform ${isDropdownOpen ? 'rotate-180' : ''}`} />
              </div>
              {isDropdownOpen && (
                  <div className="absolute top-full left-0 right-0 mt-2 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl shadow-2xl z-50 max-h-[300px] overflow-y-auto custom-scrollbar p-2">
                      {filteredOptions.length === 0 ? ( <div className="p-4 text-center text-slate-400 font-medium text-sm">No results found.</div> ) : ( filteredOptions.map((stats: any) => ( <div key={analysisMode === 'STOCK' ? stats.ticker : stats.name} onClick={() => handleSelect(analysisMode === 'STOCK' ? stats.ticker : stats.name)} className="flex items-center justify-between p-3 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-xl cursor-pointer group transition-colors"> <div className="flex items-center gap-3"> <div className={`w-10 h-10 rounded-xl flex items-center justify-center text-xs font-black ${analysisMode === 'STOCK' ? 'bg-emerald-50 text-emerald-600 border border-emerald-100/60 dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-500/20' : 'bg-blue-50 text-blue-600 border border-blue-100/60 dark:bg-blue-500/10 dark:text-blue-400 dark:border-blue-500/20'}`}> {analysisMode === 'STOCK' ? stats.ticker.substring(0, 2) : <Layers size={16} />} </div> <div className="text-left"> <div className="font-display font-black text-slate-900 dark:text-white">{analysisMode === 'STOCK' ? stats.ticker : stats.name}</div> <div className="text-[10px] text-slate-400 font-bold uppercase tracking-widest"> {analysisMode === 'STOCK' ? stats.sector : `${stats.stockCount} Companies`} </div> </div> </div> <div className="text-right"> <div className={`font-mono font-bold text-sm tabular-nums ${getColorClass(analysisMode === 'STOCK' ? stats.totalNetReturn : stats.lifetimeNet)}`}><MobileFitLine max={14}> {formatGain(analysisMode === 'STOCK' ? stats.totalNetReturn : stats.lifetimeNet)} </MobileFitLine></div> </div> </div> )) )}
                      {analysisMode === 'STOCK' && searchTerm.trim().length >= 1 && searchTerm.trim().length <= 8 && !allTickerStats.some((s: any) => s.ticker === searchTerm.trim().toUpperCase()) && (
                          <button
                              onClick={() => {
                                  const sym = searchTerm.trim().toUpperCase();
                                  setExtraTickers(prev => prev.includes(sym) ? prev : [...prev, sym]);
                                  onAddStock?.(sym);
                                  setSelectedTicker(sym);
                                  localStorage.setItem('psx_last_analyzed_ticker', sym);
                                  localStorage.setItem('psx_analyzer_mode', 'STOCK');
                                  setSearchTerm(sym);
                                  setIsDropdownOpen(false);
                              }}
                              className="w-full flex items-center gap-3 p-3 mt-1 border-t border-slate-100 dark:border-slate-800 hover:bg-emerald-50 dark:hover:bg-emerald-500/10 rounded-xl text-left transition-colors"
                          >
                              <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 border border-emerald-100/60 dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-500/20 flex items-center justify-center"><Search size={16} /></div>
                              <div>
                                  <div className="font-display font-black text-emerald-600 dark:text-emerald-400">Add {searchTerm.trim().toUpperCase()}</div>
                                  <div className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">Market info &amp; fundamentals · not held</div>
                              </div>
                              <ChevronRight size={16} className="text-slate-300 ml-auto" />
                          </button>
                      )}
                  </div>
              )}
          </div>
      </div>

      <div className="relative z-10">
        
        {/* --- STOCK DASHBOARD --- */}
        {analysisMode === 'STOCK' && selectedStockStats && (
            <div className="stock-profile space-y-6 animate-in fade-in slide-in-from-bottom-6 duration-500">
                {/* 1. HEADER */}
                <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 border border-slate-200/60 dark:border-slate-800/60 shadow-card dark:shadow-card-dark flex flex-col md:flex-row justify-between items-center gap-4">
                    <div className="flex items-start gap-4">
                        <div className={`w-16 h-16 rounded-2xl flex items-center justify-center text-3xl font-display font-black shadow-inner shrink-0 ${selectedStockStats.status === 'Active' ? 'bg-emerald-600 text-white' : 'bg-slate-200 dark:bg-slate-800 text-slate-500 dark:text-slate-400'}`}> 
                            {selectedStockStats.ticker.substring(0, 1)} 
                        </div>
                        <div className="flex flex-col"> 
                            <h1 className="text-3xl font-display font-black text-slate-900 dark:text-white tracking-tight">{selectedStockStats.ticker}</h1> 
                            
                            <div className="flex flex-col gap-2 mt-2">
                                {/* SECTOR & STATUS */}
                                <div className="flex items-center gap-2"> 
                                    <span className="bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 px-2.5 py-1 rounded-md text-[10px] font-bold uppercase tracking-widest border border-slate-200/60 dark:border-slate-700/60 shadow-sm">{selectedStockStats.sector}</span> 
                                    <span className={`px-2.5 py-1 rounded-md text-[10px] font-bold uppercase tracking-widest border shadow-sm ${selectedStockStats.status === 'Active' ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-200/60 dark:border-emerald-500/20' : 'bg-slate-50 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700'}`}> {selectedStockStats.status} </span> 
                                </div> 
                                
                                {/* --- DYNAMIC TAGS --- */}
                                {tags.length > 0 && (
                                    <div className="flex flex-wrap gap-1.5 mt-1">
                                        {isShariahCompliant(tags) && (
                                            <span className={`text-[9px] leading-none px-2 py-1 rounded-md border font-bold uppercase tracking-wider shadow-sm ${SHARIAH_TAG_CLASS}`}>Shariah compliant</span>
                                        )}
                                        {tags.map((tag, i) => {
                                            let colorClass = "bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700";
                                            if (tag.includes('KMI')) {
                                                colorClass = "bg-purple-50 text-purple-600 border-purple-200/60 dark:bg-purple-500/10 dark:text-purple-400 dark:border-purple-500/20";
                                            } else if (tag.includes('KSE')) {
                                                colorClass = "bg-blue-50 text-blue-600 border-blue-200/60 dark:bg-blue-500/10 dark:text-blue-400 dark:border-blue-500/20";
                                            }
                                            return (
                                                <span 
                                                    key={`${tag}-${i}`} 
                                                    className={`text-[9px] leading-none px-2 py-1 rounded-md border font-bold uppercase tracking-wider shadow-sm ${colorClass}`}
                                                >
                                                    {tag}
                                                </span>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>

                        </div>
                    </div>
                </div>

                {/* --- STOCK DETAIL TABS --- */}
                <div className="stock-profile-tabs flex items-center gap-1.5 bg-white dark:bg-slate-900 border-2 border-slate-300 dark:border-slate-600 rounded-2xl p-1.5 overflow-x-auto shadow-sm" role="group" aria-label="Stock profile sections">
                    {([['companyInfo', 'Company Info'], ['position', 'Position & Gains'], ['financials', 'Financials'], ['chart', 'Chart'], ['announcements', 'Announcements'], ['insiders', 'Insider Trades']] as const).map(([id, label]) => (
                        <button
                          key={id}
                          type="button"
                          aria-pressed={detailTab === id}
                          onClick={() => setDetailTab(id)}
                          className={`shrink-0 whitespace-nowrap px-4 py-3 rounded-xl text-sm font-black tracking-tight transition-all ${
                            detailTab === id
                              ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/25'
                              : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          {label}
                        </button>
                    ))}
                </div>

                {detailTab === 'position' && (<>
                {selectedTicker && !canSeePositions(selectedTicker) ? (
                  <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200/60 dark:border-slate-800/60 p-10 text-center shadow-card dark:shadow-card-dark">
                    <Lock className="mx-auto mb-3 text-slate-400" size={28} />
                    <h3 className="text-lg font-display font-black text-slate-900 dark:text-white mb-2">Positions locked on Free</h3>
                    <p className="text-sm text-slate-500 dark:text-slate-400 mb-4 max-w-md mx-auto">
                      Company info stays available. Position, gains, and trade history unlock for your Free entitled holdings, or with Paid.
                    </p>
                    <button type="button" onClick={requestUpgrade} className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold">
                      Upgrade
                    </button>
                  </div>
                ) : (<>
                {/* 1.5 QUICK STATS BAR */}
                <div className={`stock-profile-facts grid grid-cols-2 ${selectedStockStats.status === 'Active' ? 'md:grid-cols-3 lg:grid-cols-5' : 'md:grid-cols-3'} gap-4`}>
                    <div className="bg-white dark:bg-slate-900 p-5 rounded-3xl border border-slate-200/60 dark:border-slate-800/60 shadow-card dark:shadow-card-dark flex items-center justify-between"> <div className="flex items-center gap-3"> <div className="w-10 h-10 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 rounded-2xl flex items-center justify-center border border-slate-200 dark:border-slate-700 shadow-sm shrink-0"><Activity size={18} /></div> <div> <div className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">Current Price</div> <div className="text-lg font-mono font-bold text-slate-900 dark:text-white tabular-nums"><MobileFitLine max={14}>Rs. {formatDecimal(selectedStockStats.currentPrice)}</MobileFitLine></div> </div> </div> </div>
                    <div className="bg-white dark:bg-slate-900 p-5 rounded-3xl border border-slate-200/60 dark:border-slate-800/60 shadow-card dark:shadow-card-dark flex items-center justify-between"> <div className="flex items-center gap-3"> <div className={`w-10 h-10 rounded-2xl flex items-center justify-center border shadow-sm shrink-0 ${Math.abs(selectedStockStats.totalNetReturn) < 0.01 ? 'bg-slate-50 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700' : selectedStockStats.totalNetReturn > 0 ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-200/60 dark:border-emerald-500/20' : 'bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-200/60 dark:border-rose-500/20'}`}><TrendingUp size={18} /></div> <div> <div className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">Lifetime Net</div> <div className={`text-lg font-mono font-bold tabular-nums ${getColorClass(selectedStockStats.totalNetReturn)}`}><MobileFitLine max={14}> {formatGain(selectedStockStats.totalNetReturn)} </MobileFitLine></div> </div> </div> </div>
                    <div className="bg-white dark:bg-slate-900 p-5 rounded-3xl border border-slate-200/60 dark:border-slate-800/60 shadow-card dark:shadow-card-dark flex items-center justify-between"> <div className="flex items-center gap-3"> <div className={`w-10 h-10 rounded-2xl flex items-center justify-center border shadow-sm shrink-0 ${Math.abs(selectedStockStats.lifetimeROI) < 0.01 ? 'bg-slate-50 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700' : selectedStockStats.lifetimeROI > 0 ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-200/60 dark:border-emerald-500/20' : 'bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-200/60 dark:border-rose-500/20'}`}><Percent size={18} /></div> <div> <div className="text-[10px] text-slate-400 font-bold uppercase tracking-widest flex items-center gap-1">Lifetime ROI <Popover.Root><Popover.Trigger asChild><button type="button" aria-label="How lifetime ROI is calculated" className="stock-roi-help"><Info size={12}/></button></Popover.Trigger><Popover.Portal><Popover.Content sideOffset={6} collisionPadding={12} className="stock-roi-explanation"><p>Lifetime net return (realized + unrealized + net dividends) divided by the most cost still open at the end of any day. If the stock was bought and sold the same day, that trade's capital is used instead. A buy added on top of shares you already held, then sold the same day, is not included. For accurate FIFO, average cost and ROI, record every trade - especially intraday - as its own transaction, in the order it happened.</p><Popover.Close className="stock-roi-close">Close</Popover.Close></Popover.Content></Popover.Portal></Popover.Root></div> <div className={`text-lg font-mono font-bold tabular-nums ${getColorClass(selectedStockStats.lifetimeROI)}`}><MobileFitLine max={14}> {Math.abs(selectedStockStats.lifetimeROI) < 0.01 ? '0.00' : `${selectedStockStats.lifetimeROI > 0 ? '+' : ''}${formatDecimal(selectedStockStats.lifetimeROI)}`}% </MobileFitLine></div> <div className="text-[10px] text-slate-400 mt-0.5 tabular-nums"><MobileFitLine max={14}>Peak capital Rs. {formatDecimal((selectedStockStats as any).peakCapital || 0)} · On total bought {formatDecimal((selectedStockStats as any).turnoverROI || 0)}%</MobileFitLine></div> </div> </div> </div>
                    {selectedStockStats.status === 'Active' && ( <> <div className="bg-white dark:bg-slate-900 p-5 rounded-3xl border border-slate-200/60 dark:border-slate-800/60 shadow-card dark:shadow-card-dark flex items-center justify-between"> <div className="flex items-center gap-3"> <div className="w-10 h-10 bg-sky-50 dark:bg-sky-500/10 text-sky-600 dark:text-sky-400 rounded-2xl flex items-center justify-center border border-sky-100 dark:border-sky-500/20 shadow-sm shrink-0"><PieChart size={18} /></div> <div> <div className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">Allocation</div> <div className="text-lg font-mono font-bold text-slate-900 dark:text-white tabular-nums"><MobileFitLine max={14}>{selectedStockStats.allocationPercent.toFixed(1)}%</MobileFitLine></div> </div> </div> </div> <div className="bg-white dark:bg-slate-900 p-5 rounded-3xl border border-slate-200/60 dark:border-slate-800/60 shadow-card dark:shadow-card-dark flex items-center justify-between"> <div className="flex items-center gap-3"> <div className="w-10 h-10 bg-violet-50 dark:bg-violet-500/10 text-violet-600 dark:text-violet-400 rounded-2xl flex items-center justify-center border border-violet-100 dark:border-violet-500/20 shadow-sm shrink-0"><Target size={18} /></div> <div> <div className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">Break-Even</div> <div className="text-lg font-mono font-bold text-violet-600 dark:text-violet-400 tabular-nums"><MobileFitLine max={14}>Rs. {formatDecimal(selectedStockStats.breakEvenPrice)}</MobileFitLine></div> </div> </div> </div> </> )}
                </div>

                {/* 2. STATS GRID */}
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
                    <Card className="md:col-span-1">
                        <div className="flex items-center gap-3 mb-6"> <div className="w-10 h-10 bg-blue-50 dark:bg-blue-500/10 text-blue-600 dark:text-blue-400 rounded-2xl flex items-center justify-center border border-blue-100 dark:border-blue-500/20 shadow-sm shrink-0"><Wallet size={18} /></div> <h3 className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-widest">Position & Gains</h3> </div>
                        <div className="space-y-6">
                            <div className="grid grid-cols-2 gap-4"> 
                                <div> 
                                    <div className="text-3xl font-display font-black text-slate-900 dark:text-white tabular-nums"><MobileFitLine max={22}>{selectedStockStats.ownedQty.toLocaleString()}</MobileFitLine></div>
                                    <div className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-1">Owned Shares</div> 
                                    {selectedStockStats.holdingPeriod !== '-' && (
                                        <div className="flex items-center gap-1.5 mt-2 text-[10px] text-blue-600 dark:text-blue-400 font-bold bg-blue-50 dark:bg-blue-500/10 px-2 py-0.5 rounded-md border border-blue-200/60 dark:border-blue-500/20 w-fit" title="Duration of oldest unsold shares">
                                            <Clock size={12} />
                                            <span>Oldest: {selectedStockStats.holdingPeriod}</span>
                                        </div>
                                    )}
                                </div> 
                                <div> 
                                    <div className="text-3xl font-display font-black text-slate-400 dark:text-slate-500 tabular-nums"><MobileFitLine max={22}>{selectedStockStats.soldQty.toLocaleString()}</MobileFitLine></div>
                                    <div className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-1">Sold Shares</div> 
                                </div> 
                            </div>
                            <div className="h-px bg-slate-100 dark:bg-slate-800 w-full"></div>
                            <div className="grid grid-cols-2 gap-4"> <div> <div className="text-sm font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums"><MobileFitLine max={14}>Rs. {formatCurrency(selectedStockStats.totalCostBasis)}</MobileFitLine></div> <div className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">Total Cost Basis</div> <div className="text-[10px] text-slate-400 mt-1 font-bold"> Avg: <span className="font-mono text-slate-700 dark:text-slate-300 tabular-nums">Rs. {formatDecimal(selectedStockStats.currentAvgPrice)}</span> </div> </div> <div> <div className="text-sm font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums"><MobileFitLine max={14}>Rs. {formatCurrency(selectedStockStats.currentValue)}</MobileFitLine></div> <div className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">Market Value</div> </div> </div>
                            <div className="grid grid-cols-2 gap-4 bg-slate-50/80 dark:bg-slate-800/40 p-3.5 rounded-2xl border border-slate-200/60 dark:border-slate-700/60"> <div> <div className={`text-sm font-mono font-bold tabular-nums ${getColorClass(selectedStockStats.realizedPL)}`}><MobileFitLine max={14}> {formatGain(selectedStockStats.realizedPL)} </MobileFitLine></div> <div className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-0.5">Realized Gains</div> </div> <div> <div className={`text-sm font-mono font-bold tabular-nums ${getColorClass(selectedStockStats.unrealizedPL)}`}><MobileFitLine max={14}> {formatGain(selectedStockStats.unrealizedPL)} </MobileFitLine></div> <div className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-0.5">Unrealized Gains</div> </div> </div>
                        </div>
                    </Card>
                    
                    <Card className="md:col-span-1">
                        <div className="flex items-center gap-3 mb-6"> <div className="w-10 h-10 bg-indigo-50 dark:bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 rounded-2xl flex items-center justify-center border border-indigo-100 dark:border-indigo-500/20 shadow-sm shrink-0"><Coins size={18} /></div> <h3 className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-widest">Passive Income</h3> </div>
                        <div className="space-y-6">
                             <div> <div className="text-3xl font-display font-black text-indigo-600 dark:text-indigo-400 tabular-nums"><MobileFitLine max={22}>+{formatCurrency(selectedStockStats.netDividends)}</MobileFitLine></div> <div className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-1">Net Dividends (After Tax)</div> </div>
                             <div className="h-px bg-slate-100 dark:bg-slate-800 w-full"></div>
                             <div className="flex justify-between items-center"> <div> <div className="text-sm font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums"><MobileFitLine max={14}>{formatCurrency(selectedStockStats.totalDividends)}</MobileFitLine></div> <div className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">Gross Dividends</div> </div> <div className="text-right"> <div className="text-sm font-mono font-bold text-rose-500 dark:text-rose-400 tabular-nums"><MobileFitLine max={14}>-{formatCurrency(selectedStockStats.dividendTax)}</MobileFitLine></div> <div className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">Tax Paid</div> </div> </div>
                             <div className="bg-indigo-50/50 dark:bg-indigo-500/10 rounded-2xl p-3.5 border border-indigo-100 dark:border-indigo-500/20 flex justify-between items-center shadow-sm"> <div> <div className="flex items-center gap-1.5 text-indigo-600 dark:text-indigo-400 font-mono font-bold text-sm tabular-nums"> <Percent size={14} /> <span>{selectedStockStats.dividendYieldOnCost.toFixed(2)}%</span> </div> <div className="text-[9px] text-slate-400 font-bold uppercase tracking-widest mt-0.5">Yield on Cost</div> </div> <div className="h-6 w-px bg-indigo-200/60 dark:bg-indigo-700/60"></div> <div className="text-right"> <div className="flex items-center justify-end gap-1.5 text-slate-900 dark:text-slate-100 font-mono font-bold text-sm tabular-nums"> <span>{selectedStockStats.dividendCount}</span> <CalendarCheck size={14} className="text-slate-400" /> </div> <div className="text-[9px] text-slate-400 font-bold uppercase tracking-widest mt-0.5">Payouts Received</div> </div> </div>
                             <div className="flex gap-1.5 h-12 items-end mt-2 opacity-80"> {[30, 45, 25, 60, 40, 70, 50].map((h, i) => ( <div key={i} className="flex-1 bg-indigo-200 dark:bg-indigo-500/30 rounded-t-md transition-all hover:bg-indigo-500" style={{ height: `${h}%` }}></div> ))} </div>
                        </div>
                    </Card>

                     <Card className="md:col-span-1">
                        <div className="flex items-center gap-3 mb-6"> <div className="w-10 h-10 bg-amber-50 dark:bg-amber-500/10 text-amber-600 dark:text-amber-400 rounded-2xl flex items-center justify-center border border-amber-100 dark:border-amber-500/20 shadow-sm shrink-0"><Receipt size={18} /></div> <h3 className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-widest">Costs & Fees</h3> </div>
                        <div className="space-y-6">
                             <div className="space-y-2.5">
                                 <div className="flex justify-between items-center text-xs font-bold"> <span className="text-slate-500 dark:text-slate-400">Commission</span> <span className="font-mono text-slate-900 dark:text-slate-100 tabular-nums">{formatCurrency(selectedStockStats.totalComm)}</span> </div>
                                 <div className="flex justify-between items-center text-xs font-bold"> <span className="text-slate-500 dark:text-slate-400">Trading Tax</span> <span className="font-mono text-slate-900 dark:text-slate-100 tabular-nums">{formatCurrency(selectedStockStats.totalTradingTax)}</span> </div>
                                 <div className="flex justify-between items-center text-xs font-bold"> <span className="text-slate-500 dark:text-slate-400">CDC Charges</span> <span className="font-mono text-slate-900 dark:text-slate-100 tabular-nums">{formatCurrency(selectedStockStats.totalCDC)}</span> </div>
                                 <div className="flex justify-between items-center text-xs font-bold"> <span className="text-slate-500 dark:text-slate-400">Other Fees</span> <span className="font-mono text-slate-900 dark:text-slate-100 tabular-nums">{formatCurrency(selectedStockStats.totalOther)}</span> </div>
                             </div>
                             <div className="h-px bg-slate-100 dark:bg-slate-800 w-full"></div>
                             <div> <div className="text-2xl font-display font-black text-rose-500 dark:text-rose-400 tabular-nums"><MobileFitLine max={20}>-{formatCurrency(selectedStockStats.feesPaid)}</MobileFitLine></div> <div className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-1">Total Charges</div> </div>
                             <div className="bg-slate-50/80 dark:bg-slate-800/40 rounded-2xl p-3.5 border border-slate-200/60 dark:border-slate-700/60">
                                 <div className="flex justify-between items-center mb-1"> <span className="text-xs text-slate-500 dark:text-slate-400 font-bold uppercase tracking-widest">Trades Executed</span> <span className="text-lg font-mono font-bold text-slate-900 dark:text-white tabular-nums">{selectedStockStats.tradeCount}</span> </div>
                                 <div className="flex justify-between items-center text-[10px] font-bold text-slate-400 mt-2 border-t border-slate-200 dark:border-slate-700 pt-2"> <div className="flex items-center gap-1.5"> <div className="w-2 h-2 rounded-full bg-emerald-500"></div> <span>{selectedStockStats.buyCount} Buys</span> </div> <div className="flex items-center gap-1.5"> <div className="w-2 h-2 rounded-full bg-rose-500"></div> <span>{selectedStockStats.sellCount} Sells</span> </div> </div>
                             </div>
                        </div>
                    </Card>
                </div>

                </>)}
                </>)}

                {detailTab === 'companyInfo' && (
                    <CompanyInfoPanel
                        companyInfo={companyInfo}
                        loading={loadingFundamentals}
                        refreshFailed={profileRefreshFailed}
                        onRefresh={loadFundamentals}
                    />
                )}

                {detailTab === 'financials' && (
                    <StockFinancialsPanel
                        companyInfo={financialsInfo}
                        displayFinancials={displayFinancials}
                        financialPeriod={financialPeriod}
                        onPeriodChange={setFinancialPeriod}
                        loading={loadingFundamentals}
                        refreshFailed={profileRefreshFailed}
                        onRefresh={loadFundamentals}
                        currentPrice={selectedStockStats && currentPrices[selectedStockStats.ticker] > 0 ? currentPrices[selectedStockStats.ticker] : 0}
                        selectedStockStats={selectedStockStats ? {
                            ticker: selectedStockStats.ticker,
                            ownedQty: selectedStockStats.ownedQty,
                            dividendCount: selectedStockStats.dividendCount,
                            dividendYieldOnCost: selectedStockStats.dividendYieldOnCost,
                            netDividends: selectedStockStats.netDividends,
                        } : null}
                        formatCurrency={formatCurrency}
                    />
                )}
                {detailTab === 'financials' && <LongFinancialsCard symbol={selectedTicker} />}

                {detailTab === 'chart' && (
                    <div className="mt-2 flex flex-col gap-3"><HeadlineMoodCard symbol={selectedTicker} /><TimeframeAgreementCard symbol={selectedTicker} /><StockChart symbol={selectedTicker} /><StockTradingPanel symbol={selectedTicker} price={selectedTicker && currentPrices[selectedTicker] > 0 ? currentPrices[selectedTicker] : 0} /><StockFuturesBlocks symbol={selectedTicker} price={selectedTicker && currentPrices[selectedTicker] > 0 ? currentPrices[selectedTicker] : 0} /><StockActivityCards symbol={selectedTicker} /></div>
                )}

                {detailTab === 'insiders' && (
                    <div className="mt-2"><InsiderTrades ticker={selectedTicker} /></div>
                )}

                {detailTab === 'announcements' && (
                    <div className="mt-2 space-y-4">
                      <StockAnnouncements
                        ticker={selectedTicker}
                        onRecord={onRecordCorporateAction && selectedTicker ? (kind, bonusPercent) => onRecordCorporateAction(selectedTicker, kind, bonusPercent) : undefined}
                      />
                      <FilingsSearch symbol={selectedTicker} />
                    </div>
                )}
            </div>
        )}

        {/* --- SECTOR DASHBOARD --- */}
        {analysisMode === 'SECTOR' && selectedSectorStats && (
            <div className="space-y-6 animate-in fade-in slide-in-from-bottom-6 duration-500">
                {/* 1. HEADER */}
                <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 border border-slate-200/60 dark:border-slate-800/60 shadow-card dark:shadow-card-dark flex flex-col md:flex-row justify-between items-center gap-4">
                    <div className="flex items-center gap-4">
                        <div className="w-16 h-16 rounded-2xl flex items-center justify-center text-3xl font-black shadow-inner bg-blue-50 text-blue-600 border border-blue-100/60 dark:bg-blue-500/10 dark:text-blue-400 dark:border-blue-500/20">
                            <Layers size={32} />
                        </div>
                        <div>
                            <h1 className="text-3xl font-display font-black text-slate-900 dark:text-white tracking-tight"><MobileFitLine max={22}>{selectedSectorStats.name}</MobileFitLine></h1>
                            <div className="flex items-center gap-2 mt-1">
                                <span className="bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 px-2.5 py-1 rounded-md text-[10px] font-bold uppercase tracking-widest border border-slate-200/60 dark:border-slate-700/60">
                                    {selectedSectorStats.stockCount} Companies
                                </span>
                            </div>
                        </div>
                    </div>
                </div>

                {/* 2. STATS GRID */}
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
                    {/* Sector Overview */}
                    <Card className="md:col-span-1">
                        <div className="flex items-center gap-3 mb-6">
                            <div className="w-10 h-10 bg-blue-50 dark:bg-blue-500/10 text-blue-600 dark:text-blue-400 rounded-2xl flex items-center justify-center border border-blue-100 dark:border-blue-500/20 shadow-sm shrink-0"><PieChart size={18} /></div>
                            <h3 className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-widest">Sector Overview</h3>
                        </div>
                        <div className="space-y-6">
                            <div className="grid grid-cols-2 gap-4">
                                <div>
                                    <div className="text-3xl font-display font-black text-slate-900 dark:text-white tabular-nums"><MobileFitLine max={22}>{selectedSectorStats.stockCount}</MobileFitLine></div>
                                    <div className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-1">Active Stocks</div>
                                </div>
                                <div>
                                    <div className="text-3xl font-display font-black text-slate-400 dark:text-slate-500 tabular-nums"><MobileFitLine max={22}>{selectedSectorStats.allocationPercent.toFixed(1)}%</MobileFitLine></div>
                                    <div className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-1">Portfolio Alloc.</div>
                                </div>
                            </div>
                            <div className="h-px bg-slate-100 dark:bg-slate-800 w-full"></div>
                            <div className="grid grid-cols-2 gap-4">
                                <div>
                                    <div className="text-sm font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums"><MobileFitLine max={14}>Rs. {formatCurrency(selectedSectorStats.totalCostBasis)}</MobileFitLine></div>
                                    <div className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">Total Invested</div>
                                </div>
                                <div>
                                    <div className="text-sm font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums"><MobileFitLine max={14}>Rs. {formatCurrency(selectedSectorStats.currentValue)}</MobileFitLine></div>
                                    <div className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">Current Value</div>
                                </div>
                            </div>
                        </div>
                    </Card>

                    {/* Sector Performance */}
                    <Card className="md:col-span-1">
                        <div className="flex items-center gap-3 mb-6">
                            <div className="w-10 h-10 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 rounded-2xl flex items-center justify-center border border-emerald-100 dark:border-emerald-500/20 shadow-sm shrink-0"><TrendingUp size={18} /></div>
                            <h3 className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-widest">Performance</h3>
                        </div>
                        <div className="space-y-6">
                            <div>
                                <div className={`text-3xl font-display font-black tabular-nums ${getColorClass(selectedSectorStats.lifetimeNet)}`}><MobileFitLine max={22}>
                                    {formatGain(selectedSectorStats.lifetimeNet)}
                                </MobileFitLine></div>
                                <div className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-1">Lifetime Net Return</div>
                            </div>
                            <div className="h-px bg-slate-100 dark:bg-slate-800 w-full"></div>
                            <div className="grid grid-cols-2 gap-4 bg-slate-50/80 dark:bg-slate-800/40 p-3.5 rounded-2xl border border-slate-200/60 dark:border-slate-700/60">
                                <div>
                                    <div className={`text-sm font-mono font-bold tabular-nums ${getColorClass(selectedSectorStats.realizedPL)}`}><MobileFitLine max={14}>
                                        {formatGain(selectedSectorStats.realizedPL)}
                                    </MobileFitLine></div>
                                    <div className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-0.5">Realized</div>
                                </div>
                                <div>
                                    <div className={`text-sm font-mono font-bold tabular-nums ${getColorClass(selectedSectorStats.unrealizedPL)}`}><MobileFitLine max={14}>
                                        {formatGain(selectedSectorStats.unrealizedPL)}
                                    </MobileFitLine></div>
                                    <div className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-0.5">Unrealized</div>
                                </div>
                            </div>
                        </div>
                    </Card>

                    {/* Sector Income */}
                    <Card className="md:col-span-1">
                        <div className="flex items-center gap-3 mb-6">
                            <div className="w-10 h-10 bg-indigo-50 dark:bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 rounded-2xl flex items-center justify-center border border-indigo-100 dark:border-indigo-500/20 shadow-sm shrink-0"><Coins size={18} /></div>
                            <h3 className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-widest">Income & Fees</h3>
                        </div>
                        <div className="space-y-6">
                            <div>
                                <div className="text-3xl font-display font-black text-indigo-600 dark:text-indigo-400 tabular-nums"><MobileFitLine max={22}>+{formatCurrency(selectedSectorStats.netDividends)}</MobileFitLine></div>
                                <div className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-1">Net Dividends</div>
                            </div>
                            <div className="h-px bg-slate-100 dark:bg-slate-800 w-full"></div>
                            <div>
                                <div className="text-xl font-display font-black text-rose-500 dark:text-rose-400 tabular-nums"><MobileFitLine max={18}>-{formatCurrency(selectedSectorStats.feesPaid)}</MobileFitLine></div>
                                <div className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-0.5">Total Fees Paid</div>
                            </div>
                            <div className="flex justify-between items-center text-xs font-bold text-slate-500 dark:text-slate-400">
                                <span>Yield on Cost:</span>
                                <span className="font-mono text-indigo-600 dark:text-indigo-400 tabular-nums">{selectedSectorStats.dividendYieldOnCost.toFixed(2)}%</span>
                            </div>
                        </div>
                    </Card>
                </div>

                {/* 3. HOLDINGS LIST FOR SECTOR */}
                <div className="bg-white dark:bg-slate-900 border border-slate-200/60 dark:border-slate-800/60 rounded-3xl overflow-hidden shadow-card dark:shadow-card-dark">
                    <div className="p-6 border-b border-slate-200/60 dark:border-slate-800">
                        <h3 className="font-display font-black text-xl text-slate-900 dark:text-white tracking-tight">Sector Holdings</h3>
                    </div>
                    <div className="overflow-x-auto custom-scrollbar">
                        <ResponsiveTable className="w-full text-sm min-w-[900px] whitespace-nowrap border-collapse">
                            <thead className="bg-slate-50/95 dark:bg-slate-900/95 backdrop-blur-md text-left sticky top-0 z-10 border-b border-slate-200 dark:border-slate-800 text-[10px] uppercase text-slate-500 dark:text-slate-400 font-bold tracking-widest">
                                <tr>
                                    <th className="px-6 py-3.5">Ticker</th>
                                    <th className="px-6 py-3.5 text-right">Qty</th>
                                    <th className="px-6 py-3.5 text-right">Avg Price</th>
                                    <th className="px-6 py-3.5 text-right">Current</th>
                                    <th className="px-6 py-3.5 text-right">Total Cost</th>
                                    <th className="px-6 py-3.5 text-right">Market Value</th>
                                    <th className="px-6 py-3.5 text-right">% of Sector</th>
                                    <th className="px-6 py-3.5 text-right">Total P&L</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                                {selectedSectorStats.tickers.map(ticker => {
                                    const stockStats = allTickerStats.find(s => s.ticker === ticker);
                                    if (!stockStats) return null;
                                    
                                    const percentOfSector = selectedSectorStats.currentValue > 0 
                                        ? (stockStats.currentValue / selectedSectorStats.currentValue) * 100 
                                        : 0;

                                    return (
                                        <tr 
                                            key={ticker} 
                                            className="even:bg-slate-50/50 dark:even:bg-slate-800/20 hover:bg-slate-100/60 dark:hover:bg-slate-800/60 cursor-pointer transition-colors group" 
                                            onClick={() => switchToStockMode(ticker)}
                                        >
                                            <td className="px-6 py-3.5 font-display font-black text-slate-900 dark:text-white flex items-center gap-2.5">
                                                <div className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-xs font-bold text-slate-500 dark:text-slate-400 group-hover:bg-blue-50 group-hover:text-blue-600 dark:group-hover:bg-blue-500/10 transition-colors">
                                                    {ticker.substring(0, 2)}
                                                </div>
                                                {ticker}
                                            </td>
                                            <td className="px-6 py-3.5 text-right font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums">{stockStats.ownedQty.toLocaleString()}</td>
                                            <td className="px-6 py-3.5 text-right font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">{formatDecimal(stockStats.currentAvgPrice)}</td>
                                            <td className="px-6 py-3.5 text-right font-mono text-xs font-bold text-slate-900 dark:text-slate-100 tabular-nums">{formatDecimal(stockStats.currentPrice)}</td>
                                            <td className="px-6 py-3.5 text-right text-slate-500 dark:text-slate-400 font-mono text-xs tabular-nums">{formatCurrency(stockStats.totalCostBasis)}</td>
                                            <td className="px-6 py-3.5 text-right font-bold text-slate-900 dark:text-slate-100 font-mono text-xs tabular-nums">{formatCurrency(stockStats.currentValue)}</td>
                                            <td className="px-6 py-3.5 text-right">
                                                <div className="flex items-center justify-end gap-2.5">
                                                    <span className="text-xs font-bold font-mono text-slate-700 dark:text-slate-300 tabular-nums">{percentOfSector.toFixed(1)}%</span>
                                                    <div className="w-16 h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden shadow-inner">
                                                        <div className="h-full bg-blue-500 transition-all duration-300" style={{ width: `${Math.min(percentOfSector, 100)}%` }}></div>
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="px-6 py-3.5 text-right">
                                                <div className={`font-mono font-bold tabular-nums text-sm ${getColorClass(stockStats.totalNetReturn)}`}><MobileFitLine max={14}>
                                                    {formatGain(stockStats.totalNetReturn)}
                                                </MobileFitLine></div>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </ResponsiveTable>
                    </div>
                </div>
            </div>
        )}

        {/* --- ACTIVITY TABLE --- */}
        {(selectedTicker || selectedSector) && !isSelectionNotFound && (analysisMode !== 'STOCK' || detailTab === 'position') && !(selectedTicker && !canSeePositions(selectedTicker)) && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200/60 dark:border-slate-800/60 rounded-3xl overflow-hidden shadow-card dark:shadow-card-dark mt-8">
                <div className="p-6 border-b border-slate-200/60 dark:border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-4 bg-white dark:bg-slate-900">
                    <div className="flex items-center gap-3"> 
                      <div className="w-10 h-10 bg-slate-100 dark:bg-slate-800 rounded-2xl flex items-center justify-center text-slate-500 dark:text-slate-400 shrink-0">
                        <History size={20} /> 
                      </div>
                      <h3 className="font-display font-black text-xl text-slate-900 dark:text-white tracking-tight">Activity Log</h3> 
                    </div>
                    <button onClick={handleExportActivity} className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/60 px-4 py-2.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-700 transition-all shadow-sm hover:-translate-y-0.5"> <Download size={14} /> Export CSV </button>
                </div>
                <div className="trade-entry-note mx-4 sm:mx-6 mt-4 flex items-start gap-3 rounded-2xl border-2 border-amber-400 dark:border-amber-500/60 bg-amber-50 dark:bg-amber-500/15 px-4 py-4 text-sm leading-snug text-amber-950 dark:text-amber-50 shadow-sm">
                  <Lightbulb size={20} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-300" />
                  <span><b className="font-black">Enter each trade separately.</b> Record every fill on its own — especially intraday buys and sells — in the order it happened (BUY before SELL). Same-day buys are matched first. Combining several fills into one row blurs FIFO, average cost and Lifetime ROI.</span>
                </div>
                {hasSeqWarnings && (
                  <div className="mx-6 mt-4 flex items-start gap-2 rounded-xl border border-amber-200 dark:border-amber-500/20 bg-amber-50/70 dark:bg-amber-500/10 px-4 py-3 text-[11px] leading-snug text-amber-800 dark:text-amber-300">
                    <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                    <span><b>Out-of-sequence trade.</b> A SELL below is recorded before the BUY that covers it on the same day. Enter transactions in the order they happened — for same-day trades, add the BUY before the SELL — so FIFO, gains and holdings stay correct.</span>
                  </div>
                )}
                <div className="overflow-x-auto custom-scrollbar">
                    <MobileDataTable desktopResponsive summaryColumns={[1,10,0,2]} className="w-full text-left text-sm whitespace-nowrap min-w-[1000px] border-collapse">
                        <thead className="bg-slate-50/95 dark:bg-slate-900/95 backdrop-blur-md text-[10px] uppercase text-slate-500 dark:text-slate-400 font-bold tracking-widest border-b border-slate-200 dark:border-slate-800 sticky top-0 z-10">
                            <tr> 
                              <th className="px-6 py-3.5">Date</th> 
                              <th className="px-4 py-3.5">Ticker</th> 
                              <th className="px-4 py-3.5">Type</th> 
                              <th className="px-4 py-3.5 text-right">Qty</th> 
                              <th className="px-4 py-3.5 text-right text-slate-700 dark:text-slate-300" title="Effective Buy Rate or Cost Basis">Avg Buy Price</th> 
                              <th className="px-4 py-3.5 text-right text-slate-700 dark:text-slate-300" title="Effective Sell Rate or Current Market Price">Sell / Current</th> 
                              <th className="px-4 py-3.5 text-right opacity-80">Comm</th> 
                              <th className="px-4 py-3.5 text-right opacity-80">Tax</th> 
                              <th className="px-4 py-3.5 text-right opacity-80">CDC</th> 
                              <th className="px-4 py-3.5 text-right opacity-80">Other</th> 
                              <th className="px-6 py-3.5 text-right">Net Amount</th> 
                              <th className="px-6 py-3.5 text-right text-emerald-600 dark:text-emerald-400 bg-emerald-50/50 dark:bg-emerald-500/10">Realized Gain</th> 
                              <th className="px-6 py-3.5 text-right text-blue-600 dark:text-blue-400 bg-blue-50/50 dark:bg-blue-500/10">Unrealized Gain</th> 
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                            {paginatedActivity.map((t, i) => {
                                const net = t.type === 'BUY' ? -((t.quantity * t.price) + (t.commission||0) + (t.tax||0) + (t.cdcCharges||0) + (t.otherFees||0)) : t.type === 'SELL' ? (t.quantity * t.price) - ((t.commission||0) + (t.tax||0) + (t.cdcCharges||0) + (t.otherFees||0)) : (t.quantity * t.price) - (t.tax||0); 
                                return (
                                    <tr key={`${t.id}-${i}`} className="even:bg-slate-50/50 dark:even:bg-slate-800/20 hover:bg-slate-100/60 dark:hover:bg-slate-800/60 transition-colors group">
                                        <td className="px-6 py-3.5 text-slate-500 dark:text-slate-400 font-mono text-xs tabular-nums">{t.date}</td>
                                        <td className="px-4 py-3.5 font-display font-black text-slate-900 dark:text-white">{t.ticker}</td>
                                        <td className="px-4 py-3.5"> 
                                            <span className={`text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-md border shadow-sm ${t.type === 'BUY' ? 'bg-emerald-50 text-emerald-600 border-emerald-200/60 dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-500/20' : t.type === 'SELL' ? 'bg-rose-50 text-rose-600 border-rose-200/60 dark:bg-rose-500/10 dark:text-rose-400 dark:border-rose-500/20' : 'bg-indigo-50 text-indigo-600 border-indigo-200/60 dark:bg-indigo-500/10 dark:text-indigo-400 dark:border-indigo-500/20'}`}>
                                              {t.type}
                                            </span>{(t as any).seqWarning && (
                                              <span className="inline-flex items-center align-middle ml-1.5">
                                                <span className="relative group/w inline-flex">
                                                  <AlertTriangle size={13} className="text-amber-500 cursor-help" />
                                                  <span className="pointer-events-none absolute left-0 top-full mt-1 w-64 z-50 opacity-0 group-hover/w:opacity-100 transition-opacity duration-150 bg-slate-900 text-white text-[10px] font-medium leading-snug rounded-lg px-2.5 py-2 shadow-xl normal-case tracking-normal">
                                                    This SELL is recorded before the BUY that covers it on the same day. Click Fix to move it right after the buy.
                                                  </span>
                                                </span>
                                                {onFixSequence && (
                                                  <button onClick={() => onFixSequence(t.id)} className="ml-1.5 text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded border border-amber-300 text-amber-700 bg-amber-50 hover:bg-amber-100 dark:border-amber-500/30 dark:text-amber-300 dark:bg-amber-500/10 transition-colors" title="Move this SELL after the same-day BUY">Fix</button>
                                                )}
                                              </span>
                                            )} 
                                        </td>
                                        <td className="px-4 py-3.5 text-right font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums">{t.quantity.toLocaleString()}</td>
                                        <td className="px-4 py-3.5 text-right font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">{t.type === 'DIVIDEND' ? '-' : formatDecimal(t.avgBuyPrice)}</td>
                                        <td className={`px-4 py-3.5 text-right font-mono text-xs font-bold tabular-nums ${t.type === 'SELL' ? 'text-emerald-600 dark:text-emerald-400' : t.type === 'BUY' ? 'text-rose-500 dark:text-rose-400' : 'text-indigo-600 dark:text-indigo-400'}`}>{formatDecimal(t.sellOrCurrentPrice)}</td>
                                        <td className="px-4 py-3.5 text-right text-rose-500 dark:text-rose-400 font-mono text-[10px] tabular-nums">{(t.commission || 0).toLocaleString()}</td>
                                        <td className="px-4 py-3.5 text-right text-rose-500 dark:text-rose-400 font-mono text-[10px] tabular-nums">{(t.tax || 0).toLocaleString()}</td>
                                        <td className="px-4 py-3.5 text-right text-rose-500 dark:text-rose-400 font-mono text-[10px] tabular-nums">{(t.cdcCharges || 0).toLocaleString()}</td>
                                        <td className="px-4 py-3.5 text-right text-rose-500 dark:text-rose-400 font-mono text-[10px] tabular-nums">{(t.otherFees || 0).toLocaleString()}</td>
                                        <td className={`px-6 py-3.5 text-right font-bold font-mono tabular-nums ${getColorClass(net)}`}> {formatGain(net)} </td>
                                        <td className={`px-6 py-3.5 text-right font-mono text-xs font-bold bg-emerald-50/30 dark:bg-emerald-900/10 tabular-nums ${t.gainType === 'REALIZED' ? getColorClass(t.gain) : 'text-slate-400'}`}>{t.gainType === 'REALIZED' ? formatGain(t.gain) : '-'}</td>
                                        <td className={`px-6 py-3.5 text-right font-mono text-xs font-bold bg-blue-50/30 dark:bg-blue-900/10 tabular-nums ${t.gainType === 'UNREALIZED' ? getColorClass(t.gain) : 'text-slate-400'}`}>{t.gainType === 'UNREALIZED' ? ( <> {formatGain(t.gain)} {t.remainingQty && t.remainingQty < t.quantity && ( <span className="block text-[8px] opacity-60 font-sans font-normal text-slate-500 dark:text-slate-400 mt-0.5"> (On {t.remainingQty.toLocaleString()}) </span> )} </> ) : '-'}</td>
                                    </tr>
                                );
                            })}
                        </tbody>
                        <tfoot className="bg-slate-50/90 dark:bg-slate-800/90 text-xs font-bold text-slate-900 dark:text-slate-100 border-t-2 border-slate-200 dark:border-slate-700 shadow-inner">
                            <tr>
                              <td colSpan={10} className="px-6 py-4 text-right text-[10px] uppercase tracking-widest text-slate-500 dark:text-slate-400">Grand Total (Visible)</td>
                              <td className={`px-6 py-4 text-right font-mono tabular-nums ${getColorClass(activityTotals.netAmount)}`}>{formatGain(activityTotals.netAmount)}</td>
                              <td className={`px-6 py-4 text-right font-mono tabular-nums ${getColorClass(activityTotals.realized)}`}>{formatGain(activityTotals.realized)}</td>
                              <td className={`px-6 py-3 text-right font-mono tabular-nums ${getColorClass(activityTotals.unrealized)}`}>{formatGain(activityTotals.unrealized)}</td>
                            </tr>
                        </tfoot>
                    </MobileDataTable>
                </div>
                {paginatedActivity.length > 0 && (
                    <div className="p-5 border-t border-slate-200/60 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col sm:flex-row justify-between items-center gap-4">
                        <div className="flex items-center gap-3"> 
                            <span className="text-[10px] font-bold uppercase tracking-widest text-slate-500 dark:text-slate-400">Rows:</span> 
                            <select value={activityRowsPerPage} onChange={(e) => { setActivityRowsPerPage(Number(e.target.value)); setActivityPage(1); }} className="bg-slate-50 dark:bg-slate-800 border border-slate-200/60 dark:border-slate-700/60 rounded-lg text-xs py-1.5 px-2 outline-none focus:border-emerald-500 text-slate-700 dark:text-slate-300 font-bold cursor-pointer transition-colors shadow-sm"> <option value={25}>25</option> <option value={50}>50</option> <option value={100}>100</option> </select> 
                        </div>
                        <div className="flex items-center gap-5"> 
                            <span className="text-xs font-bold text-slate-500 dark:text-slate-400 tabular-nums"> {(activityPage - 1) * activityRowsPerPage + 1}-{Math.min(activityPage * activityRowsPerPage, currentRows.length)} of {currentRows.length} </span> 
                            <div className="flex gap-1.5"> 
                                <button onClick={() => setActivityPage(p => Math.max(1, p - 1))} disabled={activityPage === 1} className="p-1.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-30 disabled:cursor-not-allowed transition-all text-slate-600 dark:text-slate-300 shadow-sm"><ChevronLeft size={16} /></button> 
                                <button onClick={() => setActivityPage(p => Math.min(totalActivityPages, p + 1))} disabled={activityPage === totalActivityPages || totalActivityPages === 0} className="p-1.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-30 disabled:cursor-not-allowed transition-all text-slate-600 dark:text-slate-300 shadow-sm"><ChevronRight size={16} /></button> 
                            </div> 
                        </div>
                    </div>
                )}
            </div>
        )}

        {/* --- EMPTY STATE --- */}
        {!selectedTicker && !selectedSector && (
            <div className="flex flex-col items-center justify-center py-20 border border-dashed border-slate-200 dark:border-slate-800 rounded-3xl bg-slate-50/50 dark:bg-slate-900/30"> 
                <div className="w-20 h-20 bg-slate-100 dark:bg-slate-800 rounded-full flex items-center justify-center mb-5 text-slate-400 dark:text-slate-500 shadow-inner"> 
                    <BarChart3 size={36} /> 
                </div> 
                <h3 className="text-xl font-display font-black text-slate-800 dark:text-slate-100 mb-2 tracking-tight">No {analysisMode === 'STOCK' ? 'Stock' : 'Sector'} Selected</h3> 
                <p className="text-slate-500 dark:text-slate-400 font-medium text-sm">Use the search bar above to analyze individual performance metrics.</p> 
            </div>
        )}

        {/* --- SELECTED BUT NOT FOUND STATE --- */}
        {isSelectionNotFound && (
            <div className="flex flex-col items-center justify-center py-20 border border-dashed border-slate-200 dark:border-slate-800 rounded-3xl bg-slate-50/50 dark:bg-slate-900/30 animate-in fade-in zoom-in-95"> 
                <div className="w-20 h-20 bg-amber-50 dark:bg-amber-500/10 rounded-full flex items-center justify-center mb-5 text-amber-500 shadow-inner border border-amber-200/60 dark:border-amber-500/20"> 
                    <AlertCircle size={36} /> 
                </div> 
                <h3 className="text-xl font-display font-black text-slate-800 dark:text-slate-100 mb-2 tracking-tight">
                    {analysisMode === 'STOCK' ? `Stock "${selectedTicker}" Not Found` : `Sector "${selectedSector}" Not Found`}
                </h3> 
                <p className="text-slate-500 dark:text-slate-400 max-w-md text-center text-sm font-medium leading-relaxed">
                    This selection exists in your overall history but is not present in the currently active portfolio.
                    <br/><br/>
                    Try switching portfolios or enabling "Combined" view in the top header.
                </p> 
                <button 
                    onClick={() => {
                        setSearchTerm('');
                        if (analysisMode === 'STOCK') { setSelectedTicker(null); localStorage.removeItem('psx_last_analyzed_ticker'); }
                        else { setSelectedSector(null); localStorage.removeItem('psx_last_analyzed_sector'); }
                    }}
                    className="mt-6 px-6 py-2.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-bold transition-all shadow-sm"
                >
                    Clear Selection
                </button>
            </div>
        )}
      </div>
    </div>
  );
};
