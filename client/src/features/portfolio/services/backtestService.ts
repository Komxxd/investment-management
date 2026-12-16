import { api } from '../../../services/api/client';
import type { StrategyRule } from '../components/StrategyBuilderModal';

export interface BacktestTrade {
  id: string;
  symbol: string;
  action: 'BUY' | 'SELL';
  entryDate: string;
  entryPrice: number;
  exitDate?: string;
  exitPrice?: number;
  qty: number;
  totalCost: number;
  totalProceeds?: number;
  pnl?: number;
  pnlPercent?: number;
  holdingPeriodDays?: number;
  status: 'OPEN' | 'CLOSED';
  entryReason: string;
  exitReason?: string;
}

export interface BarIndicators {
  rsi: number | null;
  dma50: number | null;
  dma200: number | null;
  ema20?: number | null;
  ema50?: number | null;
  ema200?: number | null;
  rsiDivergence?: 'BULLISH' | 'BEARISH' | null;
  rsiBullishDiv?: number | null;
  rsiBearishDiv?: number | null;
  macd?: number | null;
  macdSignal?: number | null;
  macdHist?: number | null;
  bbUpper?: number | null;
  bbMiddle?: number | null;
  bbLower?: number | null;
  bbBandwidth?: number | null;
  bbPercentB?: number | null;
  vwap?: number | null;
  avgVolume?: number | null;
  obv?: number | null;
  obvSignal?: number | null;
}

export interface InitialInvestmentInfo {
  date: string;
  time?: string;
  action?: string;
  open: number;
  high: number;
  low: number;
  close: number;
  invested: number;
  qty: number;
  execPrice: number;
  cashRemaining: number;
  initialCapital: number;
  changePercent?: number;
  indicators?: BarIndicators;
}

export interface DailyEquityPoint {
  date: string;
  time?: string;
  open?: number;
  high?: number;
  low?: number;
  close?: number;
  changePercent?: number;
  indicators?: BarIndicators;
  equity: number;
  cash: number;
  holdingsValue: number;
  heldQty: number;
  invested?: number;
  unrealizedPnl?: number;
  realizedPnl?: number;
  totalPnl?: number;
  stockClose: number;
  benchmarkEquity: number;
  drawdownPercent: number;
  action?: string;
  conditionMatched?: boolean;
  actionReason?: string;
}

export interface BacktestSummaryMetrics {
  initialCapital: number;
  finalEquity: number;
  peakEquity?: number;
  peakEquityDate?: string;
  netProfit: number;
  totalReturnPct: number;
  cagrPct: number;
  benchmarkReturnPct: number;
  benchmarkCagrPct: number;
  alphaPct: number;
  maxDrawdownPct: number;
  maxDrawdownValue?: number;
  maxDrawdownStartDate?: string;
  maxDrawdownEndDate?: string;
  winRatePct: number;
  profitFactor: number | null;
  sharpeRatio: number | null;
  sortinoRatio: number | null;
  totalTrades: number;
  closedTrades: number;
  winningTrades: number;
  losingTrades: number;
  avgTradePnl: number;
  avgWin: number;
  avgLoss: number;
  winLossRatio: number | null;
  marketExposurePct: number;
  tradingDays: number;
  startDate: string;
  endDate: string;
  calmarRatio?: number | null;
  beta?: number | null;
  maxDrawdownDurationDays?: number;
}

export interface BacktestResponse {
  symbol: string;
  summary: BacktestSummaryMetrics;
  initialInvestment?: InitialInvestmentInfo;
  trades: BacktestTrade[];
  equityCurve: DailyEquityPoint[];
  stocksData?: Record<string, DailyEquityPoint[]>;
}

export interface BacktestRequest {
  symbol: string;
  rules: StrategyRule[];
  timeframe?: 'hour' | 'day';
  strategyId?: string;
  years?: number;
  startDate?: string;
  endDate?: string;
  initialCapital?: number;
  slippagePct?: number;
  feePct?: number;
}

/**
 * Executes a full backtest on the backend for a given symbol and set of strategy rules.
 */
export async function runBacktest(request: BacktestRequest): Promise<BacktestResponse> {
  return api.post('/api/backtest/run', { timeframe: 'hour', ...request });
}

export interface PortfolioBacktestStockInput {
  id?: string;
  portfolio_id?: string;
  symbol: string;
  quantity?: number;
  entry_price?: number;
}

export interface PortfolioBacktestRequest {
  portfolioId: string;
  portfolioName?: string;
  mode: 'ONE_TIME' | 'SIP';
  startDate?: string;
  endDate?: string;
  timeframe?: 'hour' | 'day';
  initialCapital?: number; // for ONE_TIME (total across selected stocks)
  stockCapitals?: Record<string, number>; // optional per-stock capital overrides for ONE_TIME
  sipAmount?: number;     // for SIP
  frequency?: 'monthly' | 'weekly' | 'daily';
  sipDay?: number;        // day of month (e.g. 5)
  sipTime?: string;       // execution time (e.g. '09:15')
  stocks?: PortfolioBacktestStockInput[];
}

/**
 * Executes a full portfolio backtest on the backend across all constituent stocks
 * using either a One-Time lump sum or recurring SIP.
 */
export async function runPortfolioBacktest(request: PortfolioBacktestRequest): Promise<BacktestResponse> {
  const timeframe = request.mode === 'ONE_TIME' ? 'day' : (request.timeframe || 'hour');
  return api.post('/api/backtest/portfolio/run', { ...request, timeframe });
}

export interface BacktestDataRange {
  symbol: string;
  totalCandles: number;
  warmupBars: number;
  dataStartDate: string;
  dataEndDate: string;
  backtestableStartDate: string;
  backtestableEndDate: string;
  availableDates: string[];
}

/**
 * Retrieves the available historical candle range and the backtestable window
 * excluding the warmup buffer for a given symbol.
 */
export async function getBacktestDataRange(
  symbol: string,
  timeframe: 'hour' | 'day' = 'hour',
  skipWarmup: boolean = false
): Promise<BacktestDataRange> {
  const qWarmup = skipWarmup ? '&skipWarmup=true' : '';
  return api.get(`/api/backtest/data-range?symbol=${encodeURIComponent(symbol)}&timeframe=${timeframe}${qWarmup}`);
}
