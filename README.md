# Prism — Portfolio Research, Indicators, and Strategy Modeling

Prism is a full-stack quantitative investment management, portfolio accounting, technical analysis, and backtesting platform. It combines deterministic **First-In-First-Out (FIFO)** tax-lot accounting, automated **corporate actions** adjustment, a local incremental **technical indicator** engine, a bias-free **multi-engine backtester**, and an autonomous **multi-market strategy monitor** across Indian (`NSE`/`BSE`) and US (`NASDAQ`/`NYSE`) equities.

---

## Table of Contents

- [Key Features](#key-features)
- [Tech Stack](#tech-stack)
- [Architecture Overview](#architecture-overview)
- [Project Structure](#project-structure)
- [Prerequisites](#prerequisites)
- [Environment Variables](#environment-variables)
- [Getting Started](#getting-started)
- [Available Scripts](#available-scripts)
- [API Reference Summary](#api-reference-summary)
- [Deployment (Vercel)](#deployment-vercel)
- [Notes & Scope](#notes--scope)

---

## Key Features

### 1. Multi-Portfolio & FIFO Tax-Lot Accounting
- **Separate Active & Closed Ledgers:** Track open holdings (`stocks`) and realized exits (`sold_stocks`) independently across multiple portfolios, plus combined cross-portfolio stats.
- **Deterministic FIFO Matching:** Matches sell orders chronologically against open buy lots while prorating brokerage and government taxes into net realized and unrealized P&L.
- **Money-Weighted Return (XIRR):** Calculates annualized XIRR per holding and per portfolio using an iterative **Newton-Raphson** numerical solver (`server/src/modules/calculations/xirr.service.ts`) with divergence and singularity guards.
- **Workspace Productivity:**
  - One-click **Equal-Weight Rebalancer** (prioritizing `SELL` allocations before `BUY` orders).
  - Bulk **Excel (`.xlsx`)** import and export.
  - Drag-and-drop KPI card and table column ordering (`@dnd-kit`).
  - Soft-delete **Recycle Bin** with portfolio restore and duplication support.
  - Instant **INR (`₹`) / USD (`$`)** currency toggle backed by live `USDINR=X` exchange rates.

### 2. Automated Corporate Actions
- **Cost-Basis & Share Adjustments:** Dynamically applies **Stock Splits**, **Bonus Issues**, and **Cash Dividends** chronologically in the FIFO event stream (`pnl.service.ts`), preserving total acquisition cost while diluting per-share cost basis where applicable.
- **Scheduled Sync:** Automated daily corporate action sync at **8:00 AM IST** (`Asia/Kolkata`) via `node-cron` (or Vercel Cron at `/api/cron/sync-corp-actions`).

### 3. Quantitative Indicator Engine & Incremental Cache
- **Dual-Tier Disk Cache (`server/src/modules/prices/data-storage.service.ts`):** Persists historical OHLCV bars locally in `server/data/daydata/` and `server/data/hourdata/` and performs delta-only network syncs to minimize latency and API throttling.
- **Warmup Window Handling:** Automatically prepends **300 calendar days** (daily) or **45 days** (hourly) so long-window indicators are fully initialized at the start of any evaluation range.
- **Supported Indicators:**
  - **Momentum:** Wilder's RSI(14), Bullish & Bearish RSI Divergence detection, MACD (12, 26, 9) Line, Signal & Histogram.
  - **Trend:** Simple Moving Averages (`DMA 50`, `DMA 200`) and Exponential Moving Averages (`EMA 20`, `EMA 50`, `EMA 200`).
  - **Volatility & Volume:** Bollinger Bands (20, 2) with Upper/Middle/Lower bands, Bandwidth, and `%B`; VWAP; On-Balance Volume (`OBV`), 20-day OBV Signal, and 20-day Average Volume.

### 4. Multi-Engine Backtesting & Risk Analytics
- **Engine 01 — Rule-Based Strategy Backtest (`simulator.service.ts`):**
  - Multi-condition builder with `AND` / `OR` logical connectors, threshold comparisons, `CROSSINGOVER` / `CROSSINGUNDER`, and RSI divergence operators.
  - Flexible sizing (`QTY`, `VALUE`, `INCREASE_PCT`, `DECREASE_PCT`) plus Stop-Loss % and Take-Profit % guards.
  - **Look-Ahead Bias Prevention:** Evaluates signals on bar $t$ Close and executes `PendingOrder` fills at bar $t+1$ Open with configurable slippage and transaction fees (max 1 execution/day).
- **Engine 02 — Monthly Portfolio SIP Simulator (`portfolio-simulator.service.ts`):** Tests recurring capital deployment across selected portfolio stocks on configurable days (1–28) and market times using 60-minute candles, with automatic holiday fallback.
- **Engine 03 — One-Time Allocation Simulator:** Simulates lump-sum equal-weight deployment over multi-year daily historical candles.
- **Institutional Metrics (`metrics.service.ts`):** Net Profit, Total Return %, CAGR (365.25-day standard), Alpha vs. Buy & Hold benchmark, Maximum Drawdown (MDD %) & Underwater Duration, Sharpe Ratio, Sortino Ratio, Calmar Ratio, Beta, Win Rate %, Profit Factor, and Market Exposure %.

### 5. Autonomous Multi-Market Strategy Monitor
- **1-Minute Strategy Evaluator (`strategy-monitor.service.ts`):** Evaluates active saved rules against live prices and rolling indicators via `node-cron`.
- **Timezone-Aware Market Sessions:** Routes `.NS`/`.BO` symbols to `Asia/Kolkata` trading hours and US equities to `America/New_York` trading hours.
- **Concurrency & Audit Controls:** Uses an atomic `isEvaluating` lock, enforces daily trigger guards, and writes execution records and signal logs (`strategy_executions`, `strategy_logs`).

### 6. Equity Research & Market Context
- Interactive historical price charts (`1D`, `5D`, `1M`, `6M`, `1Y`, `5Y`).
- Quarterly financial statements (Income Statement, Balance Sheet, Cash Flow), Operating & Free Cash Flow metrics, EPS Surprise history, Dividend/Earnings calendars, institutional ownership, and company news.
- Live configurable regional market ticker (`India`, `USA`, `Europe`, `Asia`).

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 19, TypeScript, Vite 8, React Router v7, Tailwind CSS v4, Recharts, `@dnd-kit`, Axios, Lucide React, SheetJS (`xlsx`) |
| **Backend** | Node.js, Express 5, TypeScript (`tsx`), Zod, `node-cron`, `express-rate-limit`, `morgan`, `cookie-parser`, `cors` |
| **Database & Auth** | Supabase (PostgreSQL + Row-Level Security), JWT + HTTP-only cookies, `bcryptjs` |
| **Market Data** | `yahoo-finance2` + local JSON candle store (`daydata` / `hourdata`) |

---

## Architecture Overview

```text
+---------------------------------------------------------------+
|                Client SPA (React 19 + Vite)                   |
|  Landing · Portfolios · FIFO Ledger · Research · Strategy ·   |
|  Backtest Config & Results · Market Ticker · Settings         |
+-------------------------------+-------------------------------+
                                | REST API (/api/*) + JWT/Cookie
                                v
+---------------------------------------------------------------+
|               Backend Server (Express 5 + TS)                 |
|  - Auth & Rate Limiting (apiLimiter / authLimiter / simLimiter)
|  - Calculations (FIFO P&L, Newton-Raphson XIRR, Historical)   |
|  - Prices & Indicators (Incremental Cache, RSI/MACD/BB/VWAP)  |
|  - Backtest Engines (Rule-Based, SIP, One-Time, Risk Metrics) |
|  - Cron Daemons (8:00 AM IST Corp Actions, 1-min Monitor)     |
+---------------+-------------------------------+---------------+
                |                               |
   User JWT RLS / Service Role        Disk Cache + Yahoo Finance
                v                               v
+-------------------------------+   +---------------------------+
|     Supabase PostgreSQL       |   |  server/data/{day,hour}   |
|  portfolios, stocks,          |   |  & yahoo-finance2 API     |
|  sold_stocks, strategies,     |   +---------------------------+
|  strategy_logs, executions    |
+-------------------------------+
```

---

## Project Structure

```text
investment-management/
├── package.json                     # Root workspace scripts (concurrently dev, build)
├── client/                          # React 19 + Vite frontend
│   ├── index.html
│   ├── vite.config.ts               # Vite proxy (/api -> http://localhost:5001) & manual chunking
│   ├── vercel.json                  # SPA rewrite rules
│   └── src/
│       ├── app/                     # App shell, router, Auth/Currency/Settings/Theme providers
│       ├── components/              # BrandMark, AppLayout, GlobalSearch, MarketTicker, modals
│       ├── features/
│       │   ├── auth/                # Login/Signup & password policy validation
│       │   ├── landing/             # Landing page & interactive workspace preview
│       │   ├── portfolio/           # Dashboards, FIFO rows, strategy builder, backtest UI
│       │   ├── settings/            # User preferences modal
│       │   └── stocks/              # StockDetails page, trade/rebalance/corp-action modals
│       ├── services/                # Axios & API client wrappers
│       └── utils/                   # XIRR helper, password policy, lazy loading
└── server/                          # Express 5 + TypeScript backend
    ├── api/                         # Serverless entry wrapper for Vercel
    ├── vercel.json                  # Vercel rewrites & daily corporate action cron
    └── src/
        ├── server.ts                # Express app, tiered rate limiters, route mounting, cron init
        ├── config/                  # CORS allowlist & Supabase client factories
        ├── cron/                    # node-cron scheduler (corp action sync & strategy monitor)
        ├── middleware/              # JWT auth & optional auth middleware
        ├── modules/
        │   ├── analysis/            # Fundamentals, financials, charts, news
        │   ├── auth/                # Signup, login, password reset, session endpoints
        │   ├── backtest/            # Rule simulator, portfolio SIP/lump-sum, rolling indicators, metrics
        │   ├── calculations/        # FIFO P&L, XIRR solver, historical portfolio stats
        │   ├── corporate-actions/   # Splits/dividends fetcher & auto-sync service
        │   ├── portfolios/          # CRUD, soft-delete restore, duplicate
        │   ├── prices/              # Live quotes, SSE/streams, FX rates, disk candle cache, indicators
        │   ├── search/              # Global ticker search
        │   ├── settings/            # User settings controller/routes
        │   ├── sold-stocks/         # Closed trades ledger CRUD & bulk import
        │   ├── stocks/              # Active holdings & corporate action rows CRUD & bulk import
        │   └── strategies/          # Strategy rules, 1-min monitor daemon, execution & signal logs
        ├── scripts/                 # Standalone indicator verification scripts (tsx)
        └── shared/                  # Shared backend TypeScript interfaces
```

---

## Prerequisites

- **Node.js** `v20+` (recommended LTS) and **npm**
- A **Supabase** project with PostgreSQL tables (`portfolios`, `stocks`, `sold_stocks`, `portfolio_strategies`, `strategy_executions`, `strategy_logs`, user settings, and RLS policies configured)

---

## Environment Variables

Create `.env` files in both `server/` and `client/` (both are ignored by `.gitignore`).

### `server/.env`

| Variable | Required | Description |
| :--- | :---: | :--- |
| `PORT` | No | Express server port (defaults to `5001`) |
| `SUPABASE_URL` | Yes | Supabase project URL (`VITE_SUPABASE_URL` is also supported as fallback) |
| `SUPABASE_ANON_KEY` | Yes | Supabase anonymous/public key (`VITE_SUPABASE_ANON_KEY` fallback supported) |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes | Supabase service role key for background cron syncs & strategy monitoring |
| `CLIENT_URL` | Production | Comma-separated exact allowed frontend origin(s) for CORS & auth redirects |
| `ALLOWED_ORIGIN_PATTERNS` | No | Optional comma-separated regex patterns for dynamic preview origins (e.g., Vercel previews) |
| `NODE_ENV` | No | Set to `production` in production environments |

### `client/.env`

| Variable | Required | Description |
| :--- | :---: | :--- |
| `VITE_API_URL` | No | Backend base URL (optional locally when using Vite's `/api` proxy to `http://localhost:5001`) |
| `VITE_SUPABASE_URL` | If used client-side | Supabase project URL |
| `VITE_SUPABASE_ANON_KEY` | If used client-side | Supabase anonymous/public key |

---

## Getting Started

1. **Install dependencies** in the root, `server`, and `client` directories:
   ```bash
   npm install
   npm install --prefix server
   npm install --prefix client
   ```

2. **Configure environment variables** in `server/.env` and `client/.env` as listed above.

3. **Run both backend and frontend concurrently** from the repository root:
   ```bash
   npm run dev
   ```
   - Frontend runs at `http://localhost:5173` (Vite proxies `/api` requests to `http://localhost:5001`).
   - Backend API runs at `http://localhost:5001` with `GET /api/health` returning server status and uptime.

---

## Available Scripts

### Root (`package.json`)
- `npm run dev` — Starts both `server` (`tsx watch`) and `client` (`vite`) concurrently.
- `npm run dev:server` — Starts only the Express backend in watch mode.
- `npm run dev:client` — Starts only the Vite frontend dev server.
- `npm run build` — Installs client dependencies and builds the frontend bundle.

### Client (`client/package.json`)
- `npm run dev --prefix client` — Starts Vite dev server.
- `npm run build --prefix client` — Type-checks (`tsc -b`) and builds production assets via Vite.
- `npm run lint --prefix client` — Runs ESLint across the client codebase.
- `npm run preview --prefix client` — Previews the built frontend bundle locally.

### Server (`server/package.json` & `server/src/scripts/`)
- `npm run dev --prefix server` — Runs `tsx watch src/server.ts`.
- `npm run build --prefix server` — Compiles TypeScript to `server/dist/`.
- `npm run start --prefix server` — Starts the compiled `dist/server.js`.
- Indicator verification scripts (run inside `server/`):
  ```bash
  npx tsx src/scripts/verify-real-indicators.ts
  npx tsx src/scripts/test-rsi.ts
  npx tsx src/scripts/test-macd.ts
  npx tsx src/scripts/test-bollinger.ts
  npx tsx src/scripts/test-ema.ts
  npx tsx src/scripts/test-vwap.ts
  npx tsx src/scripts/test-obv.ts
  ```

---

## API Reference Summary

All endpoints are mounted under `/api`:

| Prefix | Purpose |
| :--- | :--- |
| `/api/health` | Service health check and uptime |
| `/api/auth` | Signup, login, logout, password reset, current user (`/me`) |
| `/api/portfolios` | Portfolio CRUD, soft-delete restore (`/:id/restore`), and duplicate (`/:id/duplicate`) |
| `/api/stocks` | Open buy lots & corporate action entries CRUD and `/bulk` import |
| `/api/sold-stocks` | Realized exit trades CRUD and `/bulk` import |
| `/api/calculations` | Portfolio summary, dashboard stats, and historical valuation curves |
| `/api/prices` | Live quotes, indicator computation, SSE streams, symbol search |
| `/api/exchange-rate` | Live/cached `USD/INR` currency conversion rate |
| `/api/search` | Global equity symbol search |
| `/api/analysis` | Fundamental analysis, financial statements, and historical charts |
| `/api/corporate-actions` | Single/bulk corporate actions lookup & `/api/cron/sync-corp-actions` |
| `/api/strategies` | Strategy rule CRUD, toggle, manual `/evaluate`, `/logs`, `/executions`, and `/backtest` |
| `/api/backtest` | Available data range, rule-based simulation (`/run`), and portfolio SIP/lump-sum (`/portfolio/run`) |
| `/api/settings` | User preferences retrieval and updates |

---

## Deployment (Vercel)

Both `client/` and `server/` include `vercel.json` configurations:
- **`client/vercel.json`:** Rewrites all routes to `/index.html` for React Router SPA navigation.
- **`server/vercel.json`:** Rewrites all traffic to `/api` and schedules a daily Vercel Cron job (`30 2 * * *` UTC) calling `/api/cron/sync-corp-actions`.
- **Serverless vs. Persistent Daemon Note:** In `server/src/server.ts`, `initCronJobs()` is skipped when `process.env.VERCEL` is set because serverless functions do not run persistent `node-cron` loops. To run the 1-minute live strategy monitor (`evaluateAndExecuteActiveStrategies`), deploy the backend on a persistent Node.js host or trigger `POST /api/strategies/evaluate` externally on a schedule.

---

## Notes & Scope
- **Data Dependency:** Market quotes, historical OHLCV candles, fundamentals, and corporate action feeds rely on `yahoo-finance2`.
- **Execution Scope:** Automated strategy monitoring updates Prism's portfolio ledger and audit tables (`strategy_executions`, `strategy_logs`); live brokerage order routing is not connected.

---

**Created by Komal Kumari and Krtitika Mishra(https://github.com/itzkritz)**
