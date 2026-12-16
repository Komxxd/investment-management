import { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import {
  X,
  Play,
  Briefcase,
  Calendar,
  Clock,
  Coins,
  Repeat,
  Loader2,
  AlertCircle,
  Tag,
  Check,
  Search,
} from 'lucide-react';
import { runPortfolioBacktest } from '../services/backtestService';
import type { StrategyRule } from './StrategyBuilderModal';
import { BacktestDateRangePicker } from './BacktestDateRangePicker';
import { saveBacktestSession } from './backtest/backtestSessionStorage';

interface PortfolioBacktestModalProps {
  isOpen: boolean;
  onClose: () => void;
  portfolio: {
    id: string;
    name: string;
  };
  initialMode?: 'SIP' | 'ONE_TIME';
  stocks: Array<{ id: string; portfolio_id: string; symbol: string; quantity: number; entry_price: number }>;
  currencySymbol?: string;
  onBacktestCompleted?: () => void;
}

const EXECUTION_TIMES = [
  { value: '09:15', label: '09:15 AM' },
  { value: '10:15', label: '10:15 AM' },
  { value: '11:15', label: '11:15 AM' },
  { value: '12:15', label: '12:15 PM' },
  { value: '13:15', label: '01:15 PM' },
  { value: '14:15', label: '02:15 PM' },
  { value: '15:15', label: '03:15 PM' },
];

const QUICK_EQUAL_SPLIT_TOTALS = [50000, 100000, 250000, 500000];
const DEFAULT_ONE_TIME_TOTAL = 100000;

/**
 * Splits a target total equally into integer capital amounts per symbol, assigning remainder to the first stock.
 */
function buildEqualCapitalsMap(symbols: string[], total: number): Record<string, string> {
  const result: Record<string, string> = {};
  if (symbols.length === 0) return result;
  const safeTotal = Math.max(0, Math.round(total));
  const base = Math.floor(safeTotal / symbols.length);
  const remainder = safeTotal - base * symbols.length;
  symbols.forEach((sym, idx) => {
    result[sym] = String(idx === 0 ? base + remainder : base);
  });
  return result;
}

function parseCapitalValue(raw: string | undefined): number {
  if (!raw) return 0;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function getErrorMessage(err: unknown, fallback: string): string {
  if (err && typeof err === 'object') {
    const axiosErr = err as { response?: { data?: { error?: string } }; message?: string };
    if (axiosErr.response?.data?.error) return axiosErr.response.data.error;
    if (axiosErr.message) return axiosErr.message;
  }
  return fallback;
}

export function PortfolioBacktestModal({
  isOpen,
  onClose,
  portfolio,
  initialMode = 'SIP',
  stocks = [],
  currencySymbol = '₹',
  onBacktestCompleted,
}: PortfolioBacktestModalProps) {
  const navigate = useNavigate();

  const [mode, setMode] = useState<'SIP' | 'ONE_TIME'>(initialMode);
  const [isRunning, setIsRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // One-time investment inputs
  const [oneTimeStartDate, setOneTimeStartDate] = useState<string>('');
  const [oneTimeEndDate, setOneTimeEndDate] = useState<string>('');

  // SIP inputs
  const [sipAmount, setSipAmount] = useState<number>(10000);
  const [sipDay, setSipDay] = useState<number>(5);
  const [sipTime, setSipTime] = useState<string>('09:15');
  const [sipStartDate, setSipStartDate] = useState<string>('');
  const [sipEndDate, setSipEndDate] = useState<string>('');

  // Constituent stocks in this portfolio
  const portfolioStocks = useMemo(() => {
    return stocks.filter((s) => s.portfolio_id === portfolio.id);
  }, [stocks, portfolio.id]);

  // Unique constituent stock symbols in this portfolio
  const constituentSymbols = useMemo(() => {
    return Array.from(new Set(portfolioStocks.map((s) => s.symbol.trim().toUpperCase())));
  }, [portfolioStocks]);

  // Selected constituent stocks for backtesting (defaults to all)
  const [selectedSymbols, setSelectedSymbols] = useState<Set<string>>(
    () => new Set(constituentSymbols)
  );
  // Explicit per-stock initial capital allocations for One-Time mode
  const [stockCapitals, setStockCapitals] = useState<Record<string, string>>(() =>
    buildEqualCapitalsMap(constituentSymbols, DEFAULT_ONE_TIME_TOTAL)
  );
  const [stockSearchQuery, setStockSearchQuery] = useState<string>('');

  // Keep selectedSymbols and stockCapitals initialized if portfolio stocks load asynchronously
  useEffect(() => {
    if (!isOpen || constituentSymbols.length === 0) return;
    let cancelled = false;
    Promise.resolve().then(() => {
      if (cancelled) return;
      setSelectedSymbols((prev) => (prev.size === 0 ? new Set(constituentSymbols) : prev));
      setStockCapitals((prev) => {
        const missing = constituentSymbols.filter((sym) => prev[sym] === undefined);
        if (missing.length === 0) return prev;
        if (Object.keys(prev).length === 0) {
          return buildEqualCapitalsMap(constituentSymbols, DEFAULT_ONE_TIME_TOTAL);
        }
        const perDefault = Math.floor(DEFAULT_ONE_TIME_TOTAL / Math.max(1, constituentSymbols.length));
        const next = { ...prev };
        for (const sym of missing) {
          next[sym] = String(perDefault);
        }
        return next;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [constituentSymbols, isOpen]);

  // Toggle selection of a stock symbol
  const toggleStock = (symbol: string) => {
    setSelectedSymbols((prev) => {
      const next = new Set(prev);
      if (next.has(symbol)) {
        next.delete(symbol);
      } else {
        next.add(symbol);
      }
      return next;
    });
  };

  const selectAllStocks = () => {
    setSelectedSymbols(new Set(constituentSymbols));
  };

  const deselectAllStocks = () => {
    setSelectedSymbols(new Set());
  };

  const handleStockCapitalChange = (symbol: string, rawValue: string) => {
    // Allow clearing field while typing; clamp negative numbers to 0
    if (rawValue === '') {
      setStockCapitals((prev) => ({ ...prev, [symbol]: '' }));
      return;
    }
    const parsed = Number(rawValue);
    if (!Number.isFinite(parsed)) return;
    setStockCapitals((prev) => ({ ...prev, [symbol]: parsed < 0 ? '0' : rawValue }));
  };

  const handleDistributeEqually = (targetTotal: number) => {
    const activeSymbols = constituentSymbols.filter((sym) => selectedSymbols.has(sym));
    if (activeSymbols.length === 0) return;
    const equalMap = buildEqualCapitalsMap(activeSymbols, targetTotal);
    setStockCapitals((prev) => ({ ...prev, ...equalMap }));
  };

  // Filtered symbols by search query
  const filteredDisplaySymbols = useMemo(() => {
    if (!stockSearchQuery.trim()) return constituentSymbols;
    const q = stockSearchQuery.toLowerCase().trim();
    return constituentSymbols.filter((s) => s.toLowerCase().includes(q));
  }, [constituentSymbols, stockSearchQuery]);

  // Subset of portfolioStocks matching the selected symbols
  const targetStocksToBacktest = useMemo(() => {
    return portfolioStocks.filter((s) => selectedSymbols.has(s.symbol.trim().toUpperCase()));
  }, [portfolioStocks, selectedSymbols]);

  // Map of numeric initial capital per selected symbol & total sum for One-Time mode
  const selectedCapitalsMap = useMemo(() => {
    const map: Record<string, number> = {};
    for (const sym of constituentSymbols) {
      if (selectedSymbols.has(sym)) {
        map[sym] = parseCapitalValue(stockCapitals[sym]);
      }
    }
    return map;
  }, [constituentSymbols, selectedSymbols, stockCapitals]);

  const totalOneTimeCapital = useMemo(() => {
    let sum = 0;
    for (const val of Object.values(selectedCapitalsMap)) {
      sum += val;
    }
    return parseFloat(sum.toFixed(2));
  }, [selectedCapitalsMap]);

  const fundedStocksCount = useMemo(() => {
    return Object.values(selectedCapitalsMap).filter((v) => v > 0).length;
  }, [selectedCapitalsMap]);

  const representativeSymbol = useMemo(() => {
    if (mode === 'ONE_TIME') {
      const funded = constituentSymbols.find((sym) => (selectedCapitalsMap[sym] || 0) > 0);
      if (funded) return funded;
    }
    return targetStocksToBacktest[0]?.symbol || constituentSymbols[0] || 'RELIANCE.NS';
  }, [mode, constituentSymbols, selectedCapitalsMap, targetStocksToBacktest]);

  const handleStartDateChange = (val: string) => {
    if (mode === 'SIP') {
      setSipStartDate(val);
    } else {
      setOneTimeStartDate(val);
    }
  };

  const handleEndDateChange = (val: string) => {
    if (mode === 'SIP') {
      setSipEndDate(val);
    } else {
      setOneTimeEndDate(val);
    }
  };

  if (!isOpen) return null;

  const handleRunBacktest = async () => {
    if (portfolioStocks.length === 0) {
      setError('This portfolio does not have any stocks configured. Please add stocks to this portfolio first.');
      return;
    }

    if (targetStocksToBacktest.length === 0) {
      setError('Please select at least one stock to backtest.');
      return;
    }

    if (mode === 'ONE_TIME' && totalOneTimeCapital <= 0) {
      setError('Please assign an initial capital greater than 0 to at least one selected stock.');
      return;
    }

    setIsRunning(true);
    setError(null);

    try {
      const effectiveInitialCapital = mode === 'ONE_TIME' ? totalOneTimeCapital : DEFAULT_ONE_TIME_TOTAL;
      const res = await runPortfolioBacktest({
        portfolioId: portfolio.id,
        portfolioName: portfolio.name,
        mode,
        startDate: mode === 'SIP' ? sipStartDate : oneTimeStartDate,
        endDate: mode === 'SIP' ? sipEndDate : oneTimeEndDate,
        timeframe: mode === 'ONE_TIME' ? 'day' : 'hour',
        initialCapital: effectiveInitialCapital,
        stockCapitals: mode === 'ONE_TIME' ? selectedCapitalsMap : undefined,
        sipAmount,
        frequency: 'monthly',
        sipDay,
        sipTime,
        stocks: targetStocksToBacktest,
      });

      // Virtual rule representing this portfolio backtest for the results page
      const isPartialSelection = selectedSymbols.size < constituentSymbols.length;
      const virtualRuleName = isPartialSelection
        ? `${portfolio.name} (${mode === 'SIP' ? 'SIP' : 'One-Time'} · ${selectedSymbols.size} Stocks)`
        : `${portfolio.name} (${mode === 'SIP' ? 'SIP' : 'One-Time'})`;

      const virtualRule: StrategyRule = {
        id: `portfolio-${portfolio.id}-${mode}`,
        name: virtualRuleName,
        scope: 'global',
        targetSymbol: portfolio.name,
        action: 'BUY',
        sizingType: 'VALUE',
        sizingValue: mode === 'SIP' ? sipAmount : totalOneTimeCapital,
        enabled: true,
        frequency: 'daily',
        createdAt: new Date().toISOString(),
        conditions: [],
        portfolioId: portfolio.id,
      };

      const backtestSession = {
        result: res,
        rule: virtualRule,
        portfolioId: portfolio.id,
        mode,
        portfolioConfig: {
          mode,
          initialCapital: effectiveInitialCapital,
          stockCapitals: mode === 'ONE_TIME' ? selectedCapitalsMap : undefined,
          sipAmount,
          sipDay,
          sipTime,
          timeframe: mode === 'ONE_TIME' ? 'day' : 'hour',
          startDate: mode === 'SIP' ? sipStartDate : oneTimeStartDate,
          endDate: mode === 'SIP' ? sipEndDate : oneTimeEndDate,
          portfolioName: portfolio.name,
          constituents: Array.from(selectedSymbols),
        },
        timestamp: Date.now(),
      };

      saveBacktestSession(backtestSession);

      if (onBacktestCompleted) {
        onBacktestCompleted();
      }

      onClose();
      navigate(`/portfolio/${portfolio.id}/backtest/results`, { state: backtestSession });
    } catch (err: unknown) {
      console.error('[Portfolio Backtest Error]:', err);
      setError(getErrorMessage(err, 'Failed to execute portfolio backtest.'));
    } finally {
      setIsRunning(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-4 bg-black/70 backdrop-blur-xs animate-in fade-in duration-150">
      <div className="w-full max-w-2xl lg:max-w-3xl bg-surface border border-divider rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh] text-primary">
        {/* Modal Header */}
        <div className="px-5 py-3.5 border-b border-divider flex items-center justify-between gap-3 shrink-0 bg-surface">
          <div className="space-y-0.5 min-w-0">
            <div className="flex items-center gap-2">
              <div className="p-1.5 rounded-lg bg-surface-hover border border-divider text-primary shrink-0">
                <Briefcase className="w-4 h-4" />
              </div>
              <h2 className="text-sm sm:text-base font-bold text-primary truncate">
                Backtest: {portfolio.name}
              </h2>
            </div>
            <p className="text-xs text-secondary truncate">
              {mode === 'ONE_TIME'
                ? 'Assign custom initial capital to each stock for One-Time simulation'
                : 'Simulate recurring SIP portfolio investments across constituent assets'}
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-secondary hover:text-primary hover:bg-surface-hover transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Body: 2-Column Responsive Grid */}
        <div className="p-4 sm:p-5 overflow-y-auto min-h-0 flex-1 text-xs space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5 items-start">
            {/* Left Column: Investment Parameters & Constituent Stocks */}
            <div className="space-y-4">
              {/* Options Switcher: SIP vs One-Time */}
              <div className="space-y-1.5">
                <label className="text-[10px] font-bold uppercase tracking-wider text-secondary">
                  Investment Mode
                </label>
                <div className="grid grid-cols-2 p-1 bg-background border border-divider rounded-xl gap-1">
                  <button
                    type="button"
                    onClick={() => setMode('SIP')}
                    className={`py-2 px-3 rounded-lg font-semibold text-xs transition-all flex items-center justify-center gap-2 cursor-pointer ${
                      mode === 'SIP'
                        ? 'bg-primary text-background shadow-xs font-bold'
                        : 'text-secondary hover:text-primary hover:bg-surface-hover'
                    }`}
                  >
                    <Repeat className="w-3.5 h-3.5" />
                    <span>SIP (Recurring)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setMode('ONE_TIME')}
                    className={`py-2 px-3 rounded-lg font-semibold text-xs transition-all flex items-center justify-center gap-2 cursor-pointer ${
                      mode === 'ONE_TIME'
                        ? 'bg-primary text-background shadow-xs font-bold'
                        : 'text-secondary hover:text-primary hover:bg-surface-hover'
                    }`}
                  >
                    <Coins className="w-3.5 h-3.5" />
                    <span>One-Time Investment</span>
                  </button>
                </div>
              </div>

              {/* Mode-Specific Parameters */}
              {mode === 'SIP' ? (
                <div className="space-y-3.5">
                  {/* SIP Installment Amount */}
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-semibold text-secondary flex items-center justify-between">
                      <span>SIP Amount per Installment</span>
                      <span className="font-mono text-primary font-bold">
                        {currencySymbol}
                        {sipAmount.toLocaleString()}
                      </span>
                    </label>
                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-secondary font-mono font-bold">
                        {currencySymbol}
                      </span>
                      <input
                        type="number"
                        min="500"
                        step="500"
                        value={sipAmount}
                        onChange={(e) => setSipAmount(Math.max(100, Number(e.target.value)))}
                        className="w-full pl-8 pr-3 py-1.5 bg-background border border-divider rounded-xl font-mono text-xs text-primary focus:outline-none focus:border-primary transition-colors"
                      />
                    </div>
                    {/* Quick amount chips */}
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {[5000, 10000, 25000, 50000].map((amt) => (
                        <button
                          key={amt}
                          type="button"
                          onClick={() => setSipAmount(amt)}
                          className={`px-2 py-0.5 rounded-lg text-[10px] font-mono font-semibold border transition-colors cursor-pointer ${
                            sipAmount === amt
                              ? 'bg-primary/10 text-primary border-primary'
                              : 'bg-background border-divider text-secondary hover:text-primary hover:bg-surface-hover'
                          }`}
                        >
                          {currencySymbol}
                          {amt.toLocaleString()}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Execution Day and Time Inputs */}
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <label className="text-[10px] uppercase font-bold tracking-wider text-secondary flex items-center gap-1">
                        <Calendar className="w-3 h-3 text-primary" />
                        <span>Monthly Date</span>
                      </label>
                      <select
                        value={sipDay}
                        onChange={(e) => setSipDay(Number(e.target.value))}
                        className="w-full px-2.5 py-1.5 bg-background border border-divider rounded-xl text-xs font-mono text-primary focus:outline-none focus:border-primary transition-colors cursor-pointer"
                      >
                        {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
                          <option key={d} value={d}>
                            {d}
                            {d === 1 ? 'st' : d === 2 ? 'nd' : d === 3 ? 'rd' : 'th'} of month
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-1">
                      <label className="text-[10px] uppercase font-bold tracking-wider text-secondary flex items-center gap-1">
                        <Clock className="w-3 h-3 text-primary" />
                        <span>Execution Time</span>
                      </label>
                      <select
                        value={sipTime}
                        onChange={(e) => setSipTime(e.target.value)}
                        className="w-full px-2.5 py-1.5 bg-background border border-divider rounded-xl text-xs font-mono text-primary focus:outline-none focus:border-primary transition-colors cursor-pointer"
                      >
                        {EXECUTION_TIMES.map((t) => (
                          <option key={t.value} value={t.value}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="p-3 rounded-xl bg-background border border-divider space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-[11px] font-semibold text-primary">
                        Total Initial Capital
                      </div>
                      <div className="text-[10px] text-secondary">
                        Sum across {fundedStocksCount}/{selectedSymbols.size} selected stocks
                      </div>
                    </div>
                    <div className="text-base font-mono font-bold text-primary">
                      {currencySymbol}
                      {totalOneTimeCapital.toLocaleString()}
                    </div>
                  </div>

                  {/* Quick Equal Split Preset Helper */}
                  <div className="pt-2 border-t border-divider/60 flex flex-wrap items-center gap-1">
                    <span className="text-[10px] text-secondary mr-1">Split equally:</span>
                    {QUICK_EQUAL_SPLIT_TOTALS.map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        disabled={selectedSymbols.size === 0}
                        onClick={() => handleDistributeEqually(amt)}
                        className="px-2 py-0.5 rounded-lg text-[10px] font-mono font-semibold border border-divider bg-surface hover:bg-surface-hover text-secondary hover:text-primary transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                        title={`Distribute ${currencySymbol}${amt.toLocaleString()} equally across selected stocks`}
                      >
                        {currencySymbol}
                        {amt.toLocaleString()}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Constituent Assets Selection & Per-Stock Capital Allocation */}
              <div className="p-3 rounded-xl bg-background border border-divider space-y-2">
                <div className="flex items-center justify-between gap-2 text-secondary">
                  <span className="font-semibold text-[11px] flex items-center gap-1.5 text-primary">
                    <Tag className="w-3 h-3 text-primary" />
                    <span>
                      {mode === 'ONE_TIME'
                        ? `Stock Capital Allocation (${selectedSymbols.size}/${constituentSymbols.length})`
                        : `Constituent Stocks (${selectedSymbols.size}/${constituentSymbols.length} Selected)`}
                    </span>
                  </span>

                  {constituentSymbols.length > 0 && (
                    <div className="flex items-center gap-2 text-[10px]">
                      {selectedSymbols.size === constituentSymbols.length ? (
                        <button
                          type="button"
                          onClick={deselectAllStocks}
                          className="text-secondary hover:text-primary transition-colors cursor-pointer underline underline-offset-2"
                        >
                          Deselect All
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={selectAllStocks}
                          className="text-primary hover:opacity-80 transition-opacity font-semibold cursor-pointer underline underline-offset-2"
                        >
                          Select All
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Filter Search Input (visible if portfolio has more than 3 stocks) */}
                {constituentSymbols.length > 3 && (
                  <div className="relative">
                    <Search className="w-3 h-3 text-secondary absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={stockSearchQuery}
                      onChange={(e) => setStockSearchQuery(e.target.value)}
                      placeholder="Filter stocks..."
                      className="w-full pl-7 pr-6 py-1 text-xs bg-surface border border-divider rounded-lg text-primary placeholder:text-secondary/50 focus:outline-none focus:border-primary transition-colors font-mono"
                    />
                    {stockSearchQuery && (
                      <button
                        type="button"
                        onClick={() => setStockSearchQuery('')}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-secondary hover:text-primary p-0.5 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                )}

                {constituentSymbols.length > 0 ? (
                  filteredDisplaySymbols.length > 0 ? (
                    mode === 'ONE_TIME' ? (
                      <div className="space-y-1.5 max-h-56 overflow-y-auto pr-0.5 pt-0.5">
                        {filteredDisplaySymbols.map((symbol) => {
                          const isSelected = selectedSymbols.has(symbol);
                          const numericCap = selectedCapitalsMap[symbol] ?? 0;
                          const weightPct =
                            isSelected && totalOneTimeCapital > 0
                              ? (numericCap / totalOneTimeCapital) * 100
                              : 0;

                          return (
                            <div
                              key={symbol}
                              className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border transition-colors ${
                                isSelected
                                  ? 'bg-surface border-divider'
                                  : 'bg-surface/40 border-divider/60 opacity-60'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => toggleStock(symbol)}
                                className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                                title={isSelected ? `Exclude ${symbol}` : `Include ${symbol}`}
                              >
                                <span
                                  className={`w-3.5 h-3.5 rounded flex items-center justify-center shrink-0 transition-colors ${
                                    isSelected
                                      ? 'bg-primary text-background'
                                      : 'border border-divider bg-background'
                                  }`}
                                >
                                  {isSelected && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                                </span>
                                <span className="text-[11px] font-mono font-bold text-primary truncate">
                                  {symbol}
                                </span>
                              </button>

                              {isSelected ? (
                                <div className="flex items-center gap-2 shrink-0">
                                  <span className="text-[10px] font-mono text-secondary tabular-nums w-11 text-right">
                                    {weightPct.toFixed(1)}%
                                  </span>
                                  <div className="relative w-28">
                                    <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[11px] font-mono text-secondary pointer-events-none">
                                      {currencySymbol}
                                    </span>
                                    <input
                                      type="number"
                                      min="0"
                                      step="1000"
                                      aria-label={`Initial capital for ${symbol}`}
                                      value={stockCapitals[symbol] ?? ''}
                                      onChange={(e) => handleStockCapitalChange(symbol, e.target.value)}
                                      placeholder="0"
                                      className="w-full pl-5 pr-2 py-1 rounded-lg bg-background border border-divider font-mono text-[11px] text-right text-primary focus:outline-none focus:border-primary transition-colors"
                                    />
                                  </div>
                                </div>
                              ) : (
                                <span className="text-[10px] text-secondary italic shrink-0">
                                  Excluded
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="flex flex-wrap gap-1 max-h-28 overflow-y-auto pt-0.5">
                        {filteredDisplaySymbols.map((symbol) => {
                          const isSelected = selectedSymbols.has(symbol);
                          return (
                            <button
                              key={symbol}
                              type="button"
                              onClick={() => toggleStock(symbol)}
                              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg text-[11px] font-mono font-semibold border transition-all cursor-pointer shadow-2xs select-none ${
                                isSelected
                                  ? 'bg-primary text-background border-primary shadow-xs'
                                  : 'bg-surface/50 border-divider text-secondary opacity-60 hover:opacity-100 hover:border-divider-hover'
                              }`}
                              title={isSelected ? `Click to exclude ${symbol}` : `Click to include ${symbol}`}
                            >
                              <span
                                className={`w-3 h-3 rounded flex items-center justify-center shrink-0 text-[9px] ${
                                  isSelected
                                    ? 'bg-background text-primary'
                                    : 'border border-divider bg-background/50'
                                }`}
                              >
                                {isSelected && <Check className="w-2 h-2 stroke-[3]" />}
                              </span>
                              <span>{symbol}</span>
                            </button>
                          );
                        })}
                      </div>
                    )
                  ) : (
                    <p className="text-[11px] text-secondary italic py-1">
                      No stocks match &quot;{stockSearchQuery}&quot;
                    </p>
                  )
                ) : (
                  <p className="text-[11px] text-danger italic">
                    No stocks added to this portfolio yet.
                  </p>
                )}

                {constituentSymbols.length > 0 && selectedSymbols.size === 0 && (
                  <div className="p-1.5 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-500 text-[10px] font-medium flex items-center gap-1.5">
                    <AlertCircle className="w-3 h-3 shrink-0" />
                    <span>Select at least 1 stock to run this backtest.</span>
                  </div>
                )}

                {mode === 'ONE_TIME' && selectedSymbols.size > 0 && totalOneTimeCapital <= 0 && (
                  <div className="p-1.5 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-500 text-[10px] font-medium flex items-center gap-1.5">
                    <AlertCircle className="w-3 h-3 shrink-0" />
                    <span>Assign initial capital greater than 0 to at least one stock.</span>
                  </div>
                )}
              </div>
            </div>

            {/* Right Column: Date Range Picker with embedded Month Calendar */}
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-secondary">
                <Calendar className="w-3.5 h-3.5 text-primary" />
                <span className="text-[10px] font-bold uppercase tracking-wider text-primary">
                  Simulation Date Range
                </span>
              </div>
              <BacktestDateRangePicker
                fromDate={mode === 'SIP' ? sipStartDate : oneTimeStartDate}
                toDate={mode === 'SIP' ? sipEndDate : oneTimeEndDate}
                onChangeFromDate={handleStartDateChange}
                onChangeToDate={handleEndDateChange}
                targetSymbol={representativeSymbol}
                timeframe={mode === 'ONE_TIME' ? 'day' : 'hour'}
                skipWarmup={mode === 'ONE_TIME'}
                fromLabel="From Date"
                toLabel="To Date"
              />
            </div>
          </div>

          {/* Error Message */}
          {error && (
            <div className="p-3 rounded-xl bg-danger/10 border border-danger/30 text-danger flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="text-[11px]">{error}</span>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="p-4 sm:p-5 border-t border-divider flex items-center justify-between gap-3 shrink-0 bg-surface">
          <button
            type="button"
            onClick={onClose}
            disabled={isRunning}
            className="px-4 py-2 rounded-xl border border-divider hover:bg-surface-hover text-secondary hover:text-primary transition-colors text-xs font-semibold cursor-pointer"
          >
            Cancel
          </button>

          <button
            type="button"
            onClick={handleRunBacktest}
            disabled={
              isRunning ||
              portfolioStocks.length === 0 ||
              selectedSymbols.size === 0 ||
              (mode === 'ONE_TIME' && totalOneTimeCapital <= 0)
            }
            className="px-5 py-2 rounded-xl bg-primary text-background hover:opacity-90 transition-opacity text-xs font-semibold shadow-xs flex items-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isRunning ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Simulating Portfolio...</span>
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>
                  Run {mode === 'SIP' ? 'SIP' : 'One-Time'} Backtest
                  {selectedSymbols.size > 0 && selectedSymbols.size < constituentSymbols.length
                    ? ` (${selectedSymbols.size} Selected)`
                    : ''}
                </span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
