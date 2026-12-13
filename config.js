// SolRisk configuration.
//
// COINGECKO_API_KEY — optional, LOCAL USE ONLY.
//   Leave empty to use the public CoinGecko endpoints (no key, rate-limited).
//   For a local demo you may paste your own key here and set
//   COINGECKO_PLAN to match it: "demo" keys go to api.coingecko.com with
//   the x-cg-demo-api-key header; Analyst/Pro keys go to
//   pro-api.coingecko.com with the x-cg-pro-api-key header.
//   NEVER commit or deploy a real key: this is a static front-end, so any
//   key shipped in it is public. CoinGecko's hackathon terms say a shared
//   or published key may be revoked and takes the entry out of the running.
//   The submitted repo and live demo therefore ship with this slot EMPTY.
window.SOLRISK_CONFIG = {
  COINGECKO_API_KEY: "",
  COINGECKO_PLAN: "demo", // "demo" | "pro" — must match the key above
  // COINGECKO_API_BASE: optional override; derived from COINGECKO_PLAN if unset.
  SOLANA_RPC_URL: "https://api.mainnet-beta.solana.com",
  // Fallback RPCs, tried in order when the previous one fails (network, CORS
  // or RPC error). Verified 2026-12-10: api.mainnet-beta.solana.com answers
  // `access-control-allow-origin: *` for http(s) origins but NOT for null
  // origins (file://), while solana-rpc.publicnode.com answers `*` for any
  // origin — so the fallback keeps wallet analysis working from file:// too.
  SOLANA_RPC_URLS: [
    "https://api.mainnet-beta.solana.com",
    "https://solana-rpc.publicnode.com",
  ],
  // CoinGecko public-API courtesy delay between calls (ms).
  CG_MIN_INTERVAL_MS: 1200,
  // Cache CoinGecko price responses for this long (ms).
  CG_CACHE_MS: 60000,
};
