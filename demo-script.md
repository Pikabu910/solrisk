# SolRisk — demo video script / storyboard (max 3 min)

Recording is a REMAINING step — this is only the script. Record a screen
capture with voiceover; no AI-generated presenter.

## 0:00–0:15 — Hook (show the app)
- "This is SolRisk — a Solana portfolio risk desk. Paste any wallet, and it
  tells you how risky that portfolio actually is, using live CoinGecko prices
  and real on-chain balances."

## 0:15–1:00 — Wallet risk analysis (Section 1)
- Click "Load sample portfolio".
- Point at the risk panel: total value, 24h P&L, risk score + label,
  concentration (HHI), top holding, stablecoin share.
- Point at the allocation bar and the verdict sentence.
- Say: "Balances come from Solana mainnet RPC; every price and 24h change
  comes from the CoinGecko API."
- Paste a real wallet address and click "Analyze wallet" to show it works on
  any address (use a public/demo address, not a personal one).

## 1:00–1:45 — Market board + watchlist (Section 2)
- Scroll to the top-25 Solana tokens by market cap (CoinGecko data).
- Star two tokens to show the watchlist updating.
- Use the search box ("jupiter") to show CoinGecko search.

## 1:45–2:30 — Paper trading (Section 3)
- Buy 0.5 SOL (paper) at the live CoinGecko price; show virtual cash drop
  and the position row with live unrealized P&L.
- Say: "Paper trading only — virtual cash, no wallet connection, no real
  transactions."

## 2:30–3:00 — Close
- Show the README / code briefly: "Open source, static site, no backend.
  CoinGecko API is the core data source; Solana mainnet is the source of
  balances."
- End card: repo URL + "Data by CoinGecko".

## Shots to capture
1. Risk panel after sample portfolio loads (hero shot).
2. Holdings table with prices/24h changes.
3. Market board + watchlist.
4. Paper trade buy + position with P&L.
