import { Router } from 'express';
import { optionalAuthMiddleware } from '../../middleware/auth';
import { getAnonClient } from '../../config/supabase';
import { ensureHistoricalCandles, readLocalCandles } from '../prices/data-storage.service';
import { computeRollingIndicators } from './rolling-indicators.service';
import { runSimulation } from './simulator.service';
import { simulatePortfolio } from './portfolio-simulator.service';
import { computeBacktestMetrics } from './metrics.service';
import { StrategyRule, BacktestResponse } from './types';

const router = Router();

/**
 * GET /api/backtest/data-range?symbol=RELIANCE.NS
 * Returns the exact historical candle range and the backtestable date window
 * after excluding the warmup buffer (200 trading bars for DMA200/RSI14).
 */
router.get('/data-range', optionalAuthMiddleware, async (req: any, res: any) => {
  try {
    const symbol = (req.query.symbol as string) || (req.query.targetSymbol as string);
    const timeframe = ((req.query.timeframe as string) || 'hour') as 'day' | 'hour';
    if (!symbol || typeof symbol !== 'string') {
      return res.status(400).json({ error: 'Stock symbol parameter is required.' });
    }

    let candles = readLocalCandles(symbol, timeframe);
    if (candles.length === 0) {
      candles = await ensureHistoricalCandles(symbol, {
        timeframe,
        years: timeframe === 'hour' ? 2 : 5,
      });
    }

    if (!candles || candles.length === 0) {
      return res.status(404).json({ error: `No historical data available for ${symbol}.` });
    }

    const toDateOnly = (d: string) => (d ? (d.includes(' ') ? d.split(' ')[0] : d.split('T')[0]) : d);

    const totalCandles = candles.length;
    const dataStartDate = toDateOnly(candles[0].date);
    const dataEndDate = toDateOnly(candles[totalCandles - 1].date);

    // Buffer: For daily data, standard warmup is 200 bars (for DMA200/RSI14)
    // For hourly data or One-Time investment mode, no warmup buffer is needed
    const isOneTime = req.query.mode === 'ONE_TIME' || req.query.skipWarmup === 'true';
    const warmupBars =
      timeframe === 'hour' || isOneTime
        ? 0
        : totalCandles >= 200
          ? 200
          : Math.min(50, Math.max(14, Math.floor(totalCandles / 3)));
    const backtestableCandles = candles.slice(warmupBars);
    const backtestableStartDate = toDateOnly(backtestableCandles[0]?.date || dataStartDate);
    const backtestableEndDate = dataEndDate;

    // Deduplicate dates so each calendar date appears only once (no duplicate hours or time strings)
    const availableDates = Array.from(new Set(backtestableCandles.map((c) => toDateOnly(c.date))));

    return res.json({
      symbol,
      totalCandles,
      warmupBars,
      dataStartDate,
      dataEndDate,
      backtestableStartDate,
      backtestableEndDate,
      availableDates,
    });
  } catch (err: any) {
    console.error('[Backtest Data-Range Error]:', err);
    return res.status(500).json({ error: err.message || 'Failed to get data range.' });
  }
});

/**
 * POST /api/backtest/run (or POST /api/strategies/backtest)
 * Executes a full backtest on historical daily candles.
 */
router.post('/run', optionalAuthMiddleware, async (req: any, res: any) => {
  try {
    const {
      symbol,
      rules,
      timeframe = 'hour',
      strategyId,
      strategy_id,
      years = 2,
      startDate,
      start_date,
      endDate,
      end_date,
      initialCapital,
      initial_capital,
      slippagePct = 0,
      slippage_pct,
      feePct = 0,
      fee_pct,
    } = req.body;

    if (!symbol || typeof symbol !== 'string') {
      return res.status(400).json({ error: 'Valid stock symbol is required.' });
    }

    let finalRules: StrategyRule[] = Array.isArray(rules) ? rules : [];

    // If strategyId was passed instead of inline rules, load from Supabase
    const targetStrategyId = strategy_id || strategyId;
    if (finalRules.length === 0 && targetStrategyId) {
      const client = req.supabase || getAnonClient();
      const { data: stratRow, error } = await client
        .from('portfolio_strategies')
        .select('*')
        .eq('id', targetStrategyId)
        .single();

      if (!error && stratRow) {
        let entryConditions: any[] = [];
        let exitConditions: any[] = [];
        let exitSizingType: 'QTY' | 'VALUE' | 'INCREASE_PCT' | 'DECREASE_PCT' = 'DECREASE_PCT';
        let exitSizingValue = 100;
        let stopLossPct = '';
        let takeProfitPct = '';

        if (Array.isArray(stratRow.conditions)) {
          if (stratRow.action === 'SELL') {
            exitConditions = stratRow.conditions;
          } else {
            entryConditions = stratRow.conditions;
          }
        } else if (stratRow.conditions && typeof stratRow.conditions === 'object') {
          entryConditions = Array.isArray(stratRow.conditions.entry) ? stratRow.conditions.entry : [];
          exitConditions = Array.isArray(stratRow.conditions.exit) ? stratRow.conditions.exit : [];
          exitSizingType = stratRow.conditions.exitSizingType || 'DECREASE_PCT';
          exitSizingValue = stratRow.conditions.exitSizingValue ?? 100;
          stopLossPct = stratRow.conditions.stopLossPct ?? '';
          takeProfitPct = stratRow.conditions.takeProfitPct ?? '';
        }

        finalRules = [
          {
            id: stratRow.id,
            name: stratRow.name,
            action: stratRow.action || 'BUY',
            sizingType: stratRow.sizing_type || 'QTY',
            sizingValue: stratRow.sizing_value || 10,
            conditions: entryConditions.length > 0 ? entryConditions : exitConditions,
            entryConditions,
            entrySizingType: stratRow.sizing_type || 'QTY',
            entrySizingValue: stratRow.sizing_value || 10,
            exitConditions,
            exitSizingType: exitSizingType,
            exitSizingValue,
            stopLossPct,
            takeProfitPct,
            enabled: stratRow.enabled ?? true,
          },
        ];
      }
    }

    if (finalRules.length === 0) {
      return res.status(400).json({ error: 'At least one strategy rule with conditions is required.' });
    }

    const finalTimeframe = (timeframe === 'day' ? 'day' : 'hour') as 'day' | 'hour';
    const finalYears = Number(years) || (finalTimeframe === 'hour' ? 2 : 3);
    const finalStartDate = start_date || startDate;
    const finalEndDate = end_date || endDate;
    const finalCapital = Number(initial_capital !== undefined ? initial_capital : (initialCapital !== undefined ? initialCapital : 0));
    const finalSlippage = Number(slippage_pct !== undefined ? slippage_pct : (slippagePct ?? 0));
    const finalFee = Number(fee_pct !== undefined ? fee_pct : (feePct ?? 0));

    // 1. Fetch historical candles with warmup period (under hourdata or daydata)
    const candles = await ensureHistoricalCandles(symbol, {
      timeframe: finalTimeframe,
      years: finalTimeframe === 'hour' ? Math.min(2, finalYears) : finalYears,
      startDate: finalStartDate,
      endDate: finalEndDate,
    });

    if (!candles || candles.length < 50) {
      return res.status(404).json({
        error: `Insufficient historical data available for ${symbol} to perform a backtest.`,
      });
    }

    // 2. Fetch daily candles for baseline if timeframe is 'hour'
    let dailyCandles: any = undefined;
    if (finalTimeframe === 'hour') {
      try {
        dailyCandles = await ensureHistoricalCandles(symbol, {
          timeframe: 'day',
          years: Math.max(3, finalYears + 1),
        });
      } catch (err: any) {
        console.warn('[Backtest] Could not load daily candles for provisional indicators:', err.message);
      }
    }

    // 3. Compute rolling indicators (provisional daily indicators on hourly bars)
    const bars = computeRollingIndicators(candles, dailyCandles);

    // 4. Determine nominal simulation start date
    let nominalStartStr = finalStartDate;
    if (!nominalStartStr) {
      const today = new Date();
      const nStart = new Date();
      nStart.setFullYear(today.getFullYear() - finalYears);
      nominalStartStr = nStart.toISOString().split('T')[0];
    }

    // 5. Expand finalRules into paired entry (BUY) and exit (SELL) rules
    const executableRules: StrategyRule[] = [];
    for (const r of finalRules) {
      const rawConds: any = r.conditions;
      let entryConds: any[] = [];
      let exitConds: any[] = [];

      if (Array.isArray(r.entryConditions) && r.entryConditions.length > 0) {
        entryConds = r.entryConditions;
      } else if (rawConds && Array.isArray(rawConds.entry) && rawConds.entry.length > 0) {
        entryConds = rawConds.entry;
      } else if (r.action !== 'SELL' && Array.isArray(r.conditions) && r.conditions.length > 0) {
        entryConds = r.conditions;
      }

      if (Array.isArray(r.exitConditions) && r.exitConditions.length > 0) {
        exitConds = r.exitConditions;
      } else if (rawConds && Array.isArray(rawConds.exit) && rawConds.exit.length > 0) {
        exitConds = rawConds.exit;
      } else if (r.action === 'SELL' && Array.isArray(r.conditions) && r.conditions.length > 0) {
        exitConds = r.conditions;
      }

      const entrySizingType = r.entrySizingType || (rawConds && rawConds.entrySizingType) || r.sizingType || 'QTY';
      const entrySizingValue = r.entrySizingValue !== undefined && r.entrySizingValue !== ''
        ? r.entrySizingValue
        : ((rawConds && rawConds.entrySizingValue !== undefined && rawConds.entrySizingValue !== '')
          ? rawConds.entrySizingValue
          : (r.sizingValue || 10));

      const exitSizingType = r.exitSizingType || (rawConds && rawConds.exitSizingType) || 'DECREASE_PCT';
      const exitSizingValue = r.exitSizingValue !== undefined && r.exitSizingValue !== ''
        ? r.exitSizingValue
        : ((rawConds && rawConds.exitSizingValue !== undefined && rawConds.exitSizingValue !== '')
          ? rawConds.exitSizingValue
          : 100);

      const stopLossPct = r.stopLossPct ?? (rawConds && rawConds.stopLossPct);
      const takeProfitPct = r.takeProfitPct ?? (rawConds && rawConds.takeProfitPct);

      if (entryConds.length > 0 || r.action !== 'SELL') {
        executableRules.push({
          ...r,
          id: `${r.id || 'rule'}_entry`,
          name: `${r.name || 'Strategy'} (Entry)`,
          action: 'BUY' as const,
          sizingType: entrySizingType,
          sizingValue: entrySizingValue,
          conditions: entryConds,
          stopLossPct,
          takeProfitPct,
        });
      }

      const hasExitRisk = (stopLossPct !== undefined && stopLossPct !== '' && stopLossPct !== null) ||
        (takeProfitPct !== undefined && takeProfitPct !== '' && takeProfitPct !== null);
      if (exitConds.length > 0 || hasExitRisk || r.action === 'SELL') {
        executableRules.push({
          ...r,
          id: `${r.id || 'rule'}_exit`,
          name: `${r.name || 'Strategy'} (Exit)`,
          action: 'SELL' as const,
          sizingType: exitSizingType,
          sizingValue: exitSizingValue,
          conditions: exitConds,
          stopLossPct,
          takeProfitPct,
        });
      }

      if (entryConds.length === 0 && exitConds.length === 0 && Array.isArray(r.conditions) && r.conditions.length > 0) {
        executableRules.push(r);
      }
    }

    // 5. Run simulation
    const simResult = runSimulation(symbol, bars, executableRules.length > 0 ? executableRules : finalRules, {
      initialCapital: finalCapital,
      slippagePct: finalSlippage,
      feePct: finalFee,
      nominalStartDate: nominalStartStr,
      nominalEndDate: finalEndDate,
    });

    // 5. Compute summary metrics
    const summary = computeBacktestMetrics(simResult);

    const cleanDate = (d: string | undefined) => (d ? (d.includes(' ') ? d.split(' ')[0] : d.split('T')[0]) : '');

    const response: BacktestResponse = {
      symbol,
      summary: {
        ...summary,
        startDate: cleanDate(summary.startDate),
        endDate: cleanDate(summary.endDate),
      },
      initialInvestment: simResult.initialInvestment
        ? {
          ...simResult.initialInvestment,
          date: cleanDate(simResult.initialInvestment.date),
          time: simResult.initialInvestment.time,
        }
        : undefined,
      trades: simResult.trades.map((t) => ({
        ...t,
        entryDate: cleanDate(t.entryDate),
        exitDate: cleanDate(t.exitDate),
      })),
      equityCurve: simResult.equityCurve.map((pt) => ({
        ...pt,
        date: cleanDate(pt.date),
        time: pt.time,
      })),
    };

    return res.json(response);
  } catch (err: any) {
    console.error('[Backtest Route Error]:', err);
    return res.status(500).json({ error: err.message || 'Failed to execute backtest.' });
  }
});

/**
 * POST /api/backtest/portfolio/run
 * Executes a full portfolio backtest using either:
 * - SIP: Recurring investment at specified date and time
 * - ONE_TIME: Lump-sum investment (Buy & Hold) between start and end date
 */
router.post('/portfolio/run', optionalAuthMiddleware, async (req: any, res: any) => {
  try {
    const {
      portfolioId,
      portfolio_id,
      portfolioName,
      portfolio_name,
      mode = 'ONE_TIME',
      startDate,
      start_date,
      endDate,
      end_date,
      timeframe = 'hour',
      initialCapital = 100000,
      initial_capital,
      stockCapitals,
      stock_capitals,
      sipAmount = 10000,
      sip_amount,
      frequency = 'monthly',
      sipDay = 5,
      sip_day,
      sipTime = '09:15',
      sip_time,
      stocks: passedStocks,
    } = req.body;

    const targetPortfolioId = portfolio_id || portfolioId;
    let portfolioStocks = Array.isArray(passedStocks) ? passedStocks : [];

    // If stocks were not passed directly in body, query database
    if (portfolioStocks.length === 0 && targetPortfolioId) {
      const client = req.supabase || getAnonClient();
      const { data: dbStocks, error } = await client
        .from('stocks')
        .select('*')
        .eq('portfolio_id', targetPortfolioId);

      if (!error && Array.isArray(dbStocks)) {
        portfolioStocks = dbStocks;
      }
    }

    if (portfolioStocks.length === 0) {
      return res.status(400).json({
        error: 'No stocks provided or found for this portfolio. Please add stocks to the portfolio first.',
      });
    }

    const finalMode = mode === 'SIP' ? 'SIP' : 'ONE_TIME';
    const finalTimeframe = finalMode === 'ONE_TIME' ? 'day' : (timeframe === 'day' ? 'day' : 'hour');
    const finalStartDate = start_date || startDate;
    const finalEndDate = end_date || endDate;
    const finalCapital = Number(initial_capital ?? initialCapital) || 100000;
    const finalSipAmount = Number(sip_amount || sipAmount) || 10000;
    const finalSipDay = Number(sip_day || sipDay) || 5;
    const finalSipTime = sip_time || sipTime || '09:15';
    const finalName = portfolio_name || portfolioName || 'Portfolio';

    const rawStockCapitals = stock_capitals ?? stockCapitals;
    let normalizedStockCapitals: Record<string, number> | undefined;
    if (rawStockCapitals && typeof rawStockCapitals === 'object' && !Array.isArray(rawStockCapitals)) {
      normalizedStockCapitals = {};
      for (const [rawSym, rawAmt] of Object.entries(rawStockCapitals)) {
        const sym = String(rawSym).trim().toUpperCase();
        const amt = Number(rawAmt);
        if (sym && Number.isFinite(amt) && amt >= 0) {
          normalizedStockCapitals[sym] = amt;
        }
      }
      if (Object.keys(normalizedStockCapitals).length === 0) {
        normalizedStockCapitals = undefined;
      }
    }

    const result = await simulatePortfolio(portfolioStocks, {
      portfolioId: targetPortfolioId,
      portfolioName: finalName,
      mode: finalMode,
      startDate: finalStartDate,
      endDate: finalEndDate,
      timeframe: finalTimeframe,
      initialCapital: finalCapital,
      stockCapitals: finalMode === 'ONE_TIME' ? normalizedStockCapitals : undefined,
      sipAmount: finalSipAmount,
      frequency,
      sipDay: finalSipDay,
      sipTime: finalSipTime,
    });

    return res.json(result);
  } catch (err: any) {
    console.error('[Portfolio Backtest Error]:', err);
    return res.status(500).json({ error: err.message || 'Failed to execute portfolio backtest.' });
  }
});

// Alias POST / to /run
router.post('/', optionalAuthMiddleware, async (req: any, res: any) => {
  return (router as any).handle({ ...req, url: '/run' }, res);
});

export default router;
