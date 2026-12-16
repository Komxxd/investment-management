import { DailyCandle } from '../prices/data-storage.service';

export type IndicatorType =
  | 'price'
  | 'changePct'
  | 'rsi'
  | 'rsiBullishDiv'
  | 'rsiBearishDiv'
  | 'dma50'
  | 'dma200'
  | 'ema20'
  | 'ema50'
  | 'ema200'
  | 'macd'
  | 'macdSignal'
  | 'macdHist'
  | 'bbUpper'
  | 'bbMiddle'
  | 'bbLower'
  | 'bbBandwidth'
  | 'bbPercentB'
  | 'vwap'
  | 'volume'
  | 'avgVolume'
  | 'obv'
  | 'obvSignal';

export interface StrategyCondition {
  id: string;
  leftIndicator: IndicatorType;
  operator:
    | '<'
    | '<='
    | '>'
    | '>='
    | '=='
    | 'CROSSINGOVER'
    | 'CROSSINGUNDER'
    | 'BULLISH_DIVERGENCE'
    | 'BEARISH_DIVERGENCE';
  rightType: 'value' | 'indicator';
  rightValue?: number | string;
  rightIndicator?: IndicatorType;
  connector?: 'AND' | 'OR';
}

export interface StrategyRule {
  id?: string;
  name?: string;
  scope?: 'global' | 'stock';
  targetSymbol?: string;
  action: 'BUY' | 'SELL';
  sizingType: 'QTY' | 'VALUE' | 'INCREASE_PCT' | 'DECREASE_PCT';
  sizingValue: number | string;
  conditions: StrategyCondition[];
  entryConditions?: StrategyCondition[];
  entrySizingType?: 'QTY' | 'VALUE' | 'INCREASE_PCT' | 'DECREASE_PCT';
  entrySizingValue?: number | string;
  exitConditions?: StrategyCondition[];
  exitSizingType?: 'QTY' | 'VALUE' | 'INCREASE_PCT' | 'DECREASE_PCT';
  exitSizingValue?: number | string;
  stopLossPct?: number | string;
  takeProfitPct?: number | string;
  enabled?: boolean;
  frequency?: string;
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

export interface BarMarketData {
  index: number;
  date: string; // YYYY-MM-DD
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  changePercent: number; // Daily % change from previous close
  indicators: BarIndicators;
}

export interface BacktestSignal {
  barIndex: number;
  date: string;
  action: 'BUY' | 'SELL';
  price: number; // Bar close price when signal triggered
  reason: string;
  ruleName?: string;
  rule?: StrategyRule;
}

export interface BacktestTrade {
  id: string;
  symbol: string;
  action?: 'BUY' | 'SELL';
  entryDate: string;
  entryPrice: number;
  exitDate?: string;
  exitPrice?: number;
  qty: number;
  totalCost: number;
  totalProceeds?: number;
  pnl?: number;            // Realized profit / loss in currency (₹)
  pnlPercent?: number;     // Realized profit / loss in %
  holdingPeriodDays?: number;
  status: 'OPEN' | 'CLOSED';
  entryReason: string;
  exitReason?: string;
}

export interface InitialInvestmentInfo {
  date: string;
  time?: string;
  action?: string; // e.g. 'Initial Entry'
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
  open: number;
  high: number;
  low: number;
  close: number;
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
  benchmarkEquity: number;  // Buy & hold benchmark performance from initial capital
  drawdownPercent: number;  // % drawdown from all-time-high equity up to this day
  action?: string;          // 'Initial Entry' | 'Condition Met' | undefined
  conditionMatched?: boolean;
  actionReason?: string;
}

export interface SimulationOptions {
  initialCapital?: number;   // Default 100,000
  slippagePct?: number;      // e.g. 0.0005 (0.05%)
  feePct?: number;           // Transaction cost / tax fee percentage (e.g. 0.001 = 0.1%)
  nominalStartDate?: string; // Backtest simulation start date (skips warmup bars)
  nominalEndDate?: string;   // Backtest simulation end date
}

export interface PortfolioBacktestConfig {
  portfolioId?: string;
  portfolioName?: string;
  mode: 'ONE_TIME' | 'SIP';
  startDate?: string;
  endDate?: string;
  timeframe?: 'hour' | 'day';
  initialCapital?: number;
  stockCapitals?: Record<string, number>;
  sipAmount?: number;
  frequency?: 'monthly' | 'weekly' | 'daily';
  sipDay?: number;
  sipTime?: string;
}

export interface SimulationResult {
  symbol: string;
  initialCapital: number;
  finalEquity: number;
  cash: number;
  holdingsValue: number;
  heldQty: number;
  initialInvestment?: InitialInvestmentInfo;
  trades: BacktestTrade[];
  equityCurve: DailyEquityPoint[];
  stocksData?: Record<string, DailyEquityPoint[]>;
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



