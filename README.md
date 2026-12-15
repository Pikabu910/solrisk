# SolRisk — Solana Portfolio Risk Desk

A Solana trading tool for the **CoinGecko Long Tail Hackathon** (track: Trading & Financial Markets).
Paste any Solana wallet address and get a live risk breakdown — balances read
on-chain from Solana mainnet, prices from the CoinGecko API — plus a Solana
market board and a paper-trading simulator. No wallet connection, no real
funds, no real transactions.

Live demo: https://raw.githack.com/Pikabu910/solrisk/main/index.html
(or serve this folder with any static server — see below).

## Setup

```bash
# 1. Serve the folder (any static server works)
python3 -m http.server 8000
# or: npx serve .

# 2. Open http://localhost:8000
```

No build step, no dependencies, no backend. Works in any modern browser.

### API key (optional)

The app works out of the box on CoinGecko's public endpoints (no key,
rate-limited), and the deployed demo ships that way on purpose: this is a
static front-end, so any key embedded in it would be public. For a local
run only, you may paste your own key into `config.js`
(`COINGECKO_API_KEY`) and set `COINGECKO_PLAN` to match — `"demo"` keys
use `api.coingecko.com` + `x-cg-demo-api-key`, Analyst/Pro keys use
`pro-api.coingecko.com` + `x-cg-pro-api-key`. **Never commit or deploy a
real key**; CoinGecko may revoke a shared/published key.

## How CoinGecko API is used

CoinGecko is the core data source — every price in the app comes from it:

| Feature | Endpoint |
|---|---|
| Portfolio prices + 24h change | `GET /simple/token_price/solana` (batched by contract address, `include_24hr_change`, `include_market_cap`) |
| Top Solana tokens board | `GET /coins/markets?category=solana-ecosystem` (market cap, price, 24h/7d change, volume) |
| Token search | `GET /search?query=` |
| Watchlist refresh | `GET /coins/markets?ids=…` |
| Paper-trade execution prices | `GET /simple/price?ids=…&vs_currencies=usd` |

All responses are cached for 60s and throttled (min 1.2s between calls) to
stay inside the public rate limit. A 429 shows a clear message and suggests
adding an API key. Price data is attributed to CoinGecko wherever it is
shown ("Price data by CoinGecko", with a link).

## How Solana is used

- **Wallet analysis:** `getBalance` + `getTokenAccountsByOwner` (SPL Token
  program, `jsonParsed`) against the public Solana mainnet RPC
  (`https://api.mainnet-beta.solana.com`, fallback
  `https://solana-rpc.publicnode.com` — tried in order) read any wallet's SOL
  and SPL token balances. The fallback exists because the main RPC answers
  `access-control-allow-origin: *` only for http(s) origins, while PublicNode
  answers `*` for any origin (verified 2026-12-10). Balances are public
  on-chain data; nothing is stored or sent anywhere except the public RPC and
  CoinGecko endpoints.
- **Risk metrics:** computed client-side from the on-chain balances +
  CoinGecko prices — total value, 24h P&L, HHI concentration index, top-holding
  share, stablecoin share, weighted 24h volatility, and a 0–100 risk score.
- **Paper trading:** simulated buys/sells at live CoinGecko prices with
  $10,000 virtual cash, stored only in the browser (localStorage). No wallet
  connection, no signing, no real transactions.
- Mainnet data is used throughout; no testnet needed because nothing is
  transacted.

## Screenshots

![Wallet risk analysis with sample portfolio](https://images.bulkpublish.com/original/1797321791415-385da9fdb6592e54.png)

![Top Solana tokens market board](https://images.bulkpublish.com/original/1797321892447-bdf57a5f0a6f394f.png)

![Paper trading simulator](https://images.bulkpublish.com/original/1797321915887-94cc62d6a021fbcc.png)

Full page: [shot2-full-page.png](https://images.bulkpublish.com/original/1797321937951-fb0e5b95ee969a9a.png) (captured with headless Chrome
against the live app, live CoinGecko prices).

## Demo video

Script/storyboard: `demo-script.md` (max 3 min). Recording is a remaining
step — the video is not generated here.

## License

MIT — see `LICENSE`.
