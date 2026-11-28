# TradePilot V8

TradePilot is a mobile-first investment companion with a local trade journal. Serve this directory over HTTP to preview it, for example with `python -m http.server 3000`. The static files also run under the existing GitHub Pages repository path. No build step or account is required for the core preview.

## What V8 retains and changes

| V7 | V8 |
| --- | --- |
| Published briefing, conditional research and source links | Keep the research. Separate reported developments from the outlook. Show the publication date and age. |
| Routes for scanner, desk, news, charts, planner and calendar | Four primary destinations. Give Markets a symbol route, put the calendar one tap from Today, and make position recording a secondary action. |
| TradingView iframe widgets | Use native charts for the ECB reference rate and Coinbase BTC/EUR candles. Provide symbol-specific TradingView links for other instruments. |
| Unverified CALL and PUT candidates | Label them bullish or bearish underlying-stock setups. Put actual shares in the separate family strategy. Dates, triggers and risks sit inside the idea. |
| Browser trade journal, saved research and idea watches | Read the original storage keys without migration or rewriting on startup. Keep exports compatible with V7 and include watches in V8 exports. Use the same browser and origin to see existing records. A preview on a different origin has its own storage. |
| Client scanner, standalone projections and manual AI handoff | Leave these out of the main flow. Revisit discovery after reliable data and coverage are in place. The local briefing assistant remains explicitly rule-based. |

## Design references

- [Trade Republic](https://traderepublic.com/en-de) influenced the restrained typography, persistent four-item navigation and positions-first journal. TradePilot uses an original visual identity.
- [TradingView](https://www.tradingview.com/chart/) influenced the symbol-first chart, period controls and on-demand detail. V8 keeps a lightweight line chart and links to the external workbench.
- [Investing.com](https://www.investing.com/economic-calendar/) influenced release-time prominence and the roadmap for expected versus actual results. V8 shows the next relevant release and its implications.
- [Finviz](https://finviz.com/) influenced discovery by price action, volume and sector. Those signals belong in a future normalized ranking service, with the evidence behind each idea available on demand.

## Data and coverage

- [ECB](https://data.ecb.europa.eu/) is the source for the daily EUR/USD reference rate. It is not an executable FX price. [Coinbase Exchange](https://docs.cdp.coinbase.com/exchange/reference/exchangerestapi_getproductcandles) supplies completed hourly and daily BTC/EUR candles for its own venue. Both endpoints were checked for browser CORS access. They can be replaced independently in `market-data.js`.
- For supported equities, an optional personal [Twelve Data](https://twelvedata.com/pricing) key enables dated history. A prior-date filter avoids treating a potentially incomplete same-day bar as a close. The token stays in page memory and is sent directly to Twelve Data with the requested symbol. The app does not transmit positions or watchlists. The free plan has a small credit budget and limited exchange coverage. Check exchange entitlements and terms before assuming German, European, index or redistribution coverage. Without a supported feed, the app shows a compact external chart link. No account is required to use that fallback.
- The briefing and calendar are published snapshots, with the included event dates checked against the [BLS schedule](https://www.bls.gov/schedule/2026/12_sched_list.htm). V8 handles weekends in Munich time and shows observation dates. A comprehensive exchange holiday calendar, live equities, automatic news analysis and post-release analysis require a feed. Four-day and three-hour chart age thresholds are display indicators, not venue-calendar or delay guarantees.
- V8 reads stored plans and bids as user-entered data. It calculates estimated or realized trade P&L from recorded EUR prices and fees. It does not project an unverified warrant price, verify a broker listing or execute orders.

## Next releases

1. **Establish equity and event coverage.** Validate a representative US, Xetra and Amsterdam symbol set against a replaceable feed, including delayed and end-of-day coverage, venue schedules, rate limits, and display rights. Bootstrap with Twelve Data Basic where covered and official BLS, Fed and ECB schedules. Add issuer announcements and another provider only when coverage or licensing requires it. Validate an issuer's product data and an independent broker availability source before surfacing an exact Optionsschein. Mark broker availability unknown if it cannot be checked.
2. **Add a private ingestion service.** Keep the static client. Prototype [Cloudflare Workers](https://developers.cloudflare.com/workers/platform/pricing/) with Cron Triggers and [D1](https://developers.cloudflare.com/d1/platform/pricing/) once approved. Normalize observations into timestamped prices, events and research. Start with a bounded watch universe. Generate versioned briefings and material-change revisions per strategy. A personal-scale prototype can fit the free quotas, subject to CPU and provider limits. Paid Workers starts at US$5/month if required. Quote licensing or usage may cost extra. Provider keys belong in server secrets; private holdings require authentication and consent before leaving this device.
3. **Add genuine AI with evidence.** Summarize retrieved facts, cite sources and express uncertainty. Allow opt-in watchlist and position context. Validate every tool result against the price and instrument schema, rate-limit requests and cap model spend. OpenAI API usage is separately billed by usage, with model choice and spending ceiling subject to owner approval. Start with briefs and contextual Q&A before evaluating suggested trade scenarios. For verified warrants, use quoted product prices and model scenarios with spread, fees, volatility, decay and full-loss risk.
4. **Add proactive monitoring and push.** Evaluate triggers only against fresh eligible data, deduplicate changes and use Munich session hours and quiet hours. Add a manifest, service worker and opt-in Web Push when the scheduled service works. On iPhone, [Web Push supports installed Home Screen web apps](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/). Test installation and real delivery before claiming notifications work.
