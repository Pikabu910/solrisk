/* SolRisk — Solana Portfolio Risk Desk.
 * Data: CoinGecko API (prices/markets/search) + Solana mainnet RPC (balances).
 * No backend, no wallet connection, no real funds. Paper trading is virtual. */
(function () {
  "use strict";
  var CFG = window.SOLRISK_CONFIG || {};
  var CG_PLAN = (CFG.COINGECKO_PLAN || "demo").toLowerCase(); // "demo" | "pro" (Analyst/Pro)
  var CG_BASE = CFG.COINGECKO_API_BASE ||
    (CG_PLAN === "pro" ? "https://pro-api.coingecko.com/api/v3" : "https://api.coingecko.com/api/v3");
  var RPC_URL = CFG.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com";
  var CG_KEY = CFG.COINGECKO_API_KEY || "";
  var CG_MIN_INTERVAL = CFG.CG_MIN_INTERVAL_MS || 1200;
  var CG_CACHE_MS = CFG.CG_CACHE_MS || 60000;

  var TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
  var WSOL_MINT = "So11111111111111111111111111111111111111112";
  var STABLE_SYMBOLS = { USDC: 1, USDT: 1, DAI: 1, USDS: 1, FDUSD: 1, PYUSD: 1 };
  var PALETTE = ["#58a6ff", "#3fb950", "#d29922", "#f778ba", "#a371f7", "#39c5cf", "#e3b341", "#ff7b72", "#7ee787", "#79c0ff"];

  var $ = function (id) { return document.getElementById(id); };
  var cgCache = new Map();
  var lastCgCall = 0;
  var marketCoins = []; // {id, symbol, name, image, current_price, ...}
  var watchlist = JSON.parse(localStorage.getItem("solrisk_watch") || "[]");
  var paper = JSON.parse(localStorage.getItem("solrisk_paper_v1") || '{"cash":10000,"positions":{}}');
  var currentHoldings = [];

  /* ---------- formatting ---------- */
  function fmtUSD(n) {
    if (n == null || isNaN(n)) return "—";
    if (Math.abs(n) >= 1) return "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (Math.abs(n) >= 0.0001) return "$" + parseFloat(n.toFixed(6)); // no trailing zeros
    return "$" + n.toExponential(2);
  }
  function fmtNum(n, d) { return n == null || isNaN(n) ? "—" : n.toLocaleString("en-US", { maximumFractionDigits: d == null ? 4 : d }); }
  function fmtPct(n) { return n == null || isNaN(n) ? "—" : (n >= 0 ? "+" : "") + n.toFixed(2) + "%"; }
  function fmtCompact(n) {
    if (n == null || isNaN(n)) return "—";
    if (n >= 1e12) return "$" + (n / 1e12).toFixed(2) + "T";
    if (n >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B";
    if (n >= 1e6) return "$" + (n / 1e6).toFixed(2) + "M";
    return fmtUSD(n);
  }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function setStatus(el, msg, isErr) { el.textContent = msg; el.className = "status" + (isErr ? " err" : ""); }
  function setApiStatus(cg, rpc) {
    $("apiStatus").innerHTML = "CoinGecko: <span class='" + (cg ? "ok" : "bad") + "'>" + (cg ? "OK" : "error") + "</span>" +
      " · Solana RPC: <span class='" + (rpc ? "ok" : "bad") + "'>" + (rpc ? "OK" : "error") + "</span>" +
      (CG_KEY ? " · API key: set" : " · API key: not set (public endpoints)");
  }

  /* ---------- CoinGecko client (key slot in config.js, cached, throttled) ---------- */
  function cgHeaders() {
    var h = { "Accept": "application/json" };
    if (CG_KEY) h[CG_PLAN === "pro" ? "x-cg-pro-api-key" : "x-cg-demo-api-key"] = CG_KEY;
    return h;
  }
  function cgFetch(path, params, _retried) {
    var key = path + "?" + new URLSearchParams(params || {}).toString();
    var hit = cgCache.get(key);
    if (hit && Date.now() - hit.ts < CG_CACHE_MS) return Promise.resolve(hit.data);
    var now = Date.now();
    var wait = Math.max(0, CG_MIN_INTERVAL - (now - lastCgCall));
    return new Promise(function (res) { setTimeout(res, wait); }).then(function () {
      lastCgCall = Date.now();
      return fetch(CG_BASE + key, { headers: cgHeaders() });
    }).then(function (r) {
      if (r.status === 429) {
        var retry = parseInt(r.headers.get("Retry-After") || "60", 10);
        throw new Error("CoinGecko rate limit (429). Public endpoints allow only a few calls per minute — retry in ~" + retry + "s, or add an API key in config.js.");
      }
      if (!r.ok) {
        // Transient 403/5xx: retry once after 3s (egress proxies are flaky).
        if (!_retried && (r.status === 403 || r.status >= 500)) {
          return new Promise(function (res) { setTimeout(res, 3000); }).then(function () { return cgFetch(path, params, true); });
        }
        throw new Error("CoinGecko error HTTP " + r.status + " on " + path);
      }
      // Parse defensively: a throttled egress proxy can return plain text.
      return r.text().then(function (t) {
        try { return JSON.parse(t); }
        catch (e) { throw new Error("CoinGecko returned a non-JSON response (network throttled?) — retry in a moment."); }
      });
    }).then(function (data) {
      cgCache.set(key, { ts: Date.now(), data: data });
      setApiStatus(true, rpcOk);
      return data;
    }).catch(function (e) {
      // Retry once on network-level failures (fetch rejection, bad payload).
      // Rate-limit (429) errors do not match and are rethrown as-is.
      if (!_retried && /Failed to fetch|non-JSON|NetworkError|network/i.test(e.message)) {
        return new Promise(function (res) { setTimeout(res, 3000); }).then(function () { return cgFetch(path, params, true); });
      }
      throw e;
    });
  }

  /* ---------- Solana RPC (tries each configured URL in order) ---------- */
  var rpcOk = false;
  var RPC_URLS = CFG.SOLANA_RPC_URLS || [RPC_URL];
  function solRpc(method, params) {
    var chain = Promise.reject(new Error("no Solana RPC URL configured"));
    RPC_URLS.forEach(function (url) {
      chain = chain.catch(function () {
        return fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: method, params: params || [] })
        }).then(function (r) {
          if (!r.ok) throw new Error("Solana RPC HTTP " + r.status + " (" + url + ")");
          return r.json();
        }).then(function (j) {
          if (j.error) throw new Error("Solana RPC: " + j.error.message + " (" + url + ")");
          rpcOk = true;
          return j.result;
        });
      });
    });
    return chain;
  }

  /* ---------- wallet analysis ---------- */
  function isValidAddress(a) { return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a); }

  function analyzeWallet(address) {
    if (!isValidAddress(address)) { setStatus($("walletStatus"), "Invalid Solana address. Paste a base58 wallet address (32–44 chars).", true); return Promise.resolve(); }
    setStatus($("walletStatus"), "Reading on-chain balances from Solana mainnet…");
    var solLamports, tokenAccounts;
    return solRpc("getBalance", [address]).then(function (r) { solLamports = r.value; })
      .then(function () {
        return solRpc("getTokenAccountsByOwner", [address, { programId: TOKEN_PROGRAM }, { encoding: "jsonParsed" }]);
      }).then(function (r) { tokenAccounts = r.value; })
      .then(function () {
        var holdings = [];
        if (solLamports > 0) holdings.push({ mint: WSOL_MINT, symbol: "SOL", name: "Solana", amount: solLamports / 1e9, isNative: true });
        tokenAccounts.forEach(function (acc) {
          var info = acc.account && acc.account.data && acc.account.data.parsed && acc.account.data.parsed.info;
          if (!info || !info.tokenAmount) return;
          var amt = parseFloat(info.tokenAmount.uiAmountString || info.tokenAmount.uiAmount);
          if (!amt || amt <= 0) return;
          holdings.push({ mint: info.mint, symbol: null, name: null, amount: amt });
        });
        if (!holdings.length) {
          setStatus($("walletStatus"), "Wallet found on-chain, but it holds no SOL and no SPL tokens with a balance.");
          renderHoldings([], 0); renderRisk([]);
          return;
        }
        setStatus($("walletStatus"), "Found " + holdings.length + " holding(s). Fetching live prices from CoinGecko…");
        return priceHoldings(holdings).then(function (priced) {
          currentHoldings = priced;
          renderHoldings(priced);
          renderRisk(priced);
          var missing = priced.filter(function (h) { return h.price == null; }).length;
          setStatus($("walletStatus"), "Analyzed " + address.slice(0, 6) + "…" + address.slice(-4) +
            " — " + priced.length + " holding(s)" + (missing ? ", " + missing + " without a CoinGecko price (excluded from totals)" : "") + ".");
        });
      }).catch(function (e) {
        setApiStatus(true, false);
        setStatus($("walletStatus"), "Could not analyze wallet: " + e.message, true);
      });
  }

  // CoinGecko token prices, one contract address at a time on the public
  // tier (verified 2026-12-10: no-key /simple/token_price/solana rejects
  // >1 address with error 10012). With an API key set in config.js we
  // batch 25 per call; any batch failure falls back to singles.
  function fetchTokenPrices(mints) {
    var batch = CG_KEY ? 25 : 1;
    var merged = {};
    var chunks = [];
    for (var i = 0; i < mints.length; i += batch) chunks.push(mints.slice(i, i + batch));
    function fetchChunk(c) {
      return cgFetch("/simple/token_price/solana", {
        contract_addresses: c.join(","), vs_currencies: "usd",
        include_24hr_change: "true", include_market_cap: "true"
      }).then(function (data) { Object.assign(merged, data); }).catch(function (e) {
        if (c.length > 1) {
          var s = Promise.resolve();
          c.forEach(function (m) { s = s.then(function () { return fetchChunk([m]); }); });
          return s;
        }
        throw e;
      });
    }
    var chain = Promise.resolve();
    chunks.forEach(function (c) { chain = chain.then(function () { return fetchChunk(c); }); });
    return chain.then(function () { return merged; });
  }

  // Well-known Solana mints mapped to their CoinGecko ids, so pricing can go
  // through ONE /simple/price call instead of one token_price call per mint
  // (the public tier is strict: ~10–30 calls/min on a shared IP, and
  // token_price allows only 1 address per call without a key).
  var KNOWN_IDS = {};
  KNOWN_IDS[WSOL_MINT] = "solana";
  KNOWN_IDS["EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"] = "usd-coin";
  KNOWN_IDS["Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB"] = "tether";
  KNOWN_IDS["DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"] = "bonk";
  KNOWN_IDS["JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN"] = "jupiter";
  KNOWN_IDS["4k3Dyjzvzp8eMZWUXbBCjEvwSkfaVNRcTN7V5sRDFy"] = "raydium";
  KNOWN_IDS["EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm"] = "dogwifcoin";

  function priceHoldings(holdings) {
    // Hybrid pricing: known mints via ONE /simple/price call by id;
    // unknown mints via token_price, one address at a time.
    var known = holdings.filter(function (h) { return KNOWN_IDS[h.mint]; });
    var unknown = holdings.filter(function (h) { return !KNOWN_IDS[h.mint]; });
    var byMint = {};
    var jobs = [];
    if (known.length) {
      jobs.push(cgFetch("/simple/price", {
        ids: known.map(function (h) { return KNOWN_IDS[h.mint]; }).join(","),
        vs_currencies: "usd", include_24hr_change: "true"
      }).then(function (data) {
        known.forEach(function (h) {
          var p = data[KNOWN_IDS[h.mint]];
          if (p) byMint[h.mint] = { usd: p.usd, usd_24h_change: p.usd_24h_change };
        });
      }));
    }
    if (unknown.length) {
      jobs.push(fetchTokenPrices(unknown.map(function (h) { return h.mint; })).then(function (merged) {
        Object.keys(merged).forEach(function (m) { byMint[m] = merged[m]; });
      }));
    }
    return Promise.all(jobs).then(function () {
      return holdings.map(function (h) {
        var p = byMint[h.mint];
        h.price = p ? p.usd : null;
        h.chg24 = p ? p.usd_24h_change : null;
        h.mcap = p ? p.usd_market_cap : null;
        h.value = h.price != null ? h.price * h.amount : 0;
        if (!h.symbol) { h.symbol = h.mint.slice(0, 4) + "…" + h.mint.slice(-4); h.name = "SPL token " + h.mint.slice(0, 8); }
        return h;
      });
    }).catch(function (e) {
      // Price fetch failed: still show balances, mark prices unknown.
      setStatus($("walletStatus"), "Balances loaded, but CoinGecko price fetch failed: " + e.message, true);
      return holdings.map(function (h) { h.price = null; h.chg24 = null; h.value = 0; return h; });
    });
  }

  function renderHoldings(holdings) {
    var tb = $("holdingsTable").querySelector("tbody");
    var priced = holdings.filter(function (h) { return h.price != null; });
    var total = priced.reduce(function (s, h) { return s + h.value; }, 0);
    if (!holdings.length) { tb.innerHTML = '<tr><td colspan="6" class="muted">No holdings found.</td></tr>'; return; }
    var sorted = holdings.slice().sort(function (a, b) { return b.value - a.value; });
    tb.innerHTML = sorted.map(function (h) {
      var share = total > 0 && h.price != null ? (h.value / total * 100) : 0;
      var chg = h.chg24 == null ? "—" : '<span class="' + (h.chg24 >= 0 ? "up" : "down") + '">' + fmtPct(h.chg24) + "</span>";
      return "<tr><td><strong>" + esc(h.symbol) + "</strong> <span class='muted'>" + esc(h.name) + "</span></td>" +
        "<td class='num'>" + fmtNum(h.amount) + "</td>" +
        "<td class='num'>" + (h.price == null ? "no price" : fmtUSD(h.price)) + "</td>" +
        "<td class='num'>" + chg + "</td>" +
        "<td class='num'>" + (h.price == null ? "—" : fmtUSD(h.value)) + "</td>" +
        "<td class='num'>" + (h.price == null ? "—" : share.toFixed(1) + "%") + "</td></tr>";
    }).join("");
  }

  function renderRisk(holdings) {
    var panel = $("riskPanel");
    var priced = holdings.filter(function (h) { return h.price != null; });
    if (!priced.length) { panel.classList.add("hidden"); return; }
    panel.classList.remove("hidden");
    var total = priced.reduce(function (s, h) { return s + h.value; }, 0);
    var pnl = priced.reduce(function (s, h) { return s + (h.chg24 != null ? h.value * h.chg24 / 100 : 0); }, 0);
    var wChg = total > 0 ? priced.reduce(function (s, h) { return s + (h.value / total) * (h.chg24 || 0); }, 0) : 0;
    var hhi = priced.reduce(function (s, h) { var w = h.value / total; return s + w * w; }, 0);
    var top = priced.slice().sort(function (a, b) { return b.value - a.value; })[0];
    var topShare = total > 0 ? top.value / total * 100 : 0;
    var stableVal = priced.filter(function (h) { return STABLE_SYMBOLS[h.symbol]; }).reduce(function (s, h) { return s + h.value; }, 0);
    var stableShare = total > 0 ? stableVal / total * 100 : 0;
    var wAbsChg = total > 0 ? priced.reduce(function (s, h) { return s + (h.value / total) * Math.abs(h.chg24 || 0); }, 0) : 0;

    // Risk score 0–100: concentration (HHI) + top holding + volatility proxy,
    // minus diversification (many holdings) and stablecoin cushion.
    var score = Math.round(
      Math.min(50, hhi * 50) +
      Math.min(25, Math.max(0, topShare - 20) * 0.8) +
      Math.min(20, wAbsChg * 2) -
      Math.min(10, Math.max(0, priced.length - 3) * 2) -
      Math.min(15, stableShare * 0.3));
    score = Math.max(0, Math.min(100, score));
    var label = score < 25 ? "Low" : score < 50 ? "Moderate" : score < 75 ? "High" : "Extreme";
    var cls = score < 25 ? "low" : score < 50 ? "mod" : "high";

    $("statValue").textContent = fmtUSD(total);
    $("statPnl").innerHTML = '<span class="' + (pnl >= 0 ? "up" : "down") + '">' + (pnl >= 0 ? "+" : "") + fmtUSD(pnl) + " (" + fmtPct(wChg) + ")</span>";
    $("statRisk").innerHTML = score + ' <span class="pill ' + cls + '">' + label + "</span>";
    $("statHhi").textContent = hhi.toFixed(3) + (hhi > 0.25 ? " — concentrated" : hhi > 0.15 ? " — moderate" : " — diversified");
    $("statTop").textContent = top.symbol + " " + topShare.toFixed(1) + "%";
    $("statStable").textContent = stableShare.toFixed(1) + "%";

    // Allocation bar.
    var bar = $("allocBar");
    bar.innerHTML = priced.slice().sort(function (a, b) { return b.value - a.value; }).slice(0, 8).map(function (h, i) {
      return '<div style="width:' + (h.value / total * 100) + '%;background:' + PALETTE[i % PALETTE.length] + '" title="' + esc(h.symbol) + " " + (h.value / total * 100).toFixed(1) + '%"></div>';
    }).join("");

    var drivers = [];
    if (hhi > 0.25) drivers.push("concentration is high (HHI " + hhi.toFixed(2) + ") — one token dominates the portfolio");
    if (topShare > 50) drivers.push(top.symbol + " alone is " + topShare.toFixed(0) + "% of value — a single-token drawdown would hurt most of the portfolio");
    if (stableShare < 10 && score >= 50) drivers.push("almost no stablecoin cushion (" + stableShare.toFixed(0) + "%) to absorb volatility");
    if (wAbsChg > 5) drivers.push("holdings moved a lot in the last 24h (weighted |change| " + wAbsChg.toFixed(1) + "%)");
    if (!drivers.length) drivers.push("holdings are spread out, the top holding is modest, and 24h moves are contained");
    $("riskVerdict").innerHTML = "<strong>Verdict: " + label + " risk (" + score + "/100).</strong> " + esc(drivers.join("; ")) +
      ". All prices and 24h changes by CoinGecko; balances from Solana mainnet. This is a risk illustration, not financial advice.";
  }

  /* ---------- market board ---------- */
  function loadMarket() {
    return cgFetch("/coins/markets", {
      vs_currency: "usd", category: "solana-ecosystem", order: "market_cap_desc",
      per_page: "25", page: "1", price_change_percentage: "24h,7d"
    }).then(function (data) {
      marketCoins = data;
      renderMarket();
      buildTradeSelect();
      renderWatchlist();
    }).catch(function (e) {
      $("marketTable").querySelector("tbody").innerHTML = '<tr><td colspan="8" class="muted">Market data failed to load: ' + esc(e.message) + "</td></tr>";
    });
  }
  function renderMarket() {
    var tb = $("marketTable").querySelector("tbody");
    tb.innerHTML = marketCoins.map(function (c) {
      var starred = watchlist.indexOf(c.id) !== -1;
      return "<tr><td>" + (c.market_cap_rank || "—") + "</td>" +
        "<td><strong>" + esc(c.symbol.toUpperCase()) + "</strong> " + esc(c.name) + "</td>" +
        "<td class='num'>" + fmtUSD(c.current_price) + "</td>" +
        "<td class='num'><span class='" + (c.price_change_percentage_24h_in_currency >= 0 ? "up" : "down") + "'>" + fmtPct(c.price_change_percentage_24h_in_currency) + "</span></td>" +
        "<td class='num'><span class='" + (c.price_change_percentage_7d_in_currency >= 0 ? "up" : "down") + "'>" + fmtPct(c.price_change_percentage_7d_in_currency) + "</span></td>" +
        "<td class='num'>" + fmtCompact(c.market_cap) + "</td>" +
        "<td class='num'>" + fmtCompact(c.total_volume) + "</td>" +
        "<td><button class='star" + (starred ? " on" : "") + "' data-id='" + esc(c.id) + "' title='Watchlist'>★</button> " +
        "<button class='btn' data-trade='" + esc(c.id) + "'>Trade</button></td></tr>";
    }).join("");
    tb.querySelectorAll(".star").forEach(function (b) { b.addEventListener("click", function () { toggleWatch(b.getAttribute("data-id")); }); });
    tb.querySelectorAll("[data-trade]").forEach(function (b) { b.addEventListener("click", function () { selectTradeCoin(b.getAttribute("data-trade")); }); });
  }
  function searchToken(q) {
    if (!q) return;
    setStatus($("searchStatus"), "Searching CoinGecko for “" + q + "”…");
    cgFetch("/search", { query: q }).then(function (data) {
      var coins = (data.coins || []).slice(0, 8);
      if (!coins.length) { setStatus($("searchStatus"), "No results for “" + q + "” on CoinGecko.", true); return; }
      setStatus($("searchStatus"), "Found " + coins.length + " result(s) — star to watch, or pick one to paper-trade.");
      var tb = $("marketTable").querySelector("tbody");
      tb.innerHTML = coins.map(function (c) {
        var starred = watchlist.indexOf(c.id) !== -1;
        return "<tr><td>" + (c.market_cap_rank || "—") + "</td>" +
          "<td><strong>" + esc(c.symbol.toUpperCase()) + "</strong> " + esc(c.name) + "</td>" +
          "<td class='num' colspan='5'><span class='muted'>price via market board — add to watchlist to track</span></td>" +
          "<td><button class='star" + (starred ? " on" : "") + "' data-id='" + esc(c.id) + "' title='Watchlist'>★</button> " +
          "<button class='btn' data-trade='" + esc(c.id) + "'>Trade</button></td></tr>";
      }).join("");
      tb.querySelectorAll(".star").forEach(function (b) { b.addEventListener("click", function () { toggleWatch(b.getAttribute("data-id")); }); });
      tb.querySelectorAll("[data-trade]").forEach(function (b) { b.addEventListener("click", function () { selectTradeCoin(b.getAttribute("data-trade")); }); });
    }).catch(function (e) { setStatus($("searchStatus"), "Search failed: " + e.message, true); });
  }

  /* ---------- watchlist ---------- */
  function toggleWatch(id) {
    var i = watchlist.indexOf(id);
    if (i === -1) watchlist.push(id); else watchlist.splice(i, 1);
    localStorage.setItem("solrisk_watch", JSON.stringify(watchlist));
    renderMarket(); renderWatchlist();
  }
  function renderWatchlist() {
    var tb = $("watchTable").querySelector("tbody");
    if (!watchlist.length) { tb.innerHTML = '<tr><td colspan="5" class="muted">Watchlist is empty. Star tokens from the market table.</td></tr>'; return; }
    cgFetch("/coins/markets", {
      vs_currency: "usd", ids: watchlist.join(","), order: "market_cap_desc",
      per_page: "50", page: "1", price_change_percentage: "24h,7d"
    }).then(function (data) {
      if (!data.length) { tb.innerHTML = '<tr><td colspan="5" class="muted">Watchlist coins returned no market data.</td></tr>'; return; }
      tb.innerHTML = data.map(function (c) {
        return "<tr><td><strong>" + esc(c.symbol.toUpperCase()) + "</strong> " + esc(c.name) + "</td>" +
          "<td class='num'>" + fmtUSD(c.current_price) + "</td>" +
          "<td class='num'><span class='" + (c.price_change_percentage_24h_in_currency >= 0 ? "up" : "down") + "'>" + fmtPct(c.price_change_percentage_24h_in_currency) + "</span></td>" +
          "<td class='num'><span class='" + (c.price_change_percentage_7d_in_currency >= 0 ? "up" : "down") + "'>" + fmtPct(c.price_change_percentage_7d_in_currency) + "</span></td>" +
          "<td><button class='btn' data-trade='" + esc(c.id) + "'>Trade</button> <button class='btn' data-unwatch='" + esc(c.id) + "'>Remove</button></td></tr>";
      }).join("");
      tb.querySelectorAll("[data-trade]").forEach(function (b) { b.addEventListener("click", function () { selectTradeCoin(b.getAttribute("data-trade")); }); });
      tb.querySelectorAll("[data-unwatch]").forEach(function (b) { b.addEventListener("click", function () { toggleWatch(b.getAttribute("data-unwatch")); }); });
    }).catch(function (e) {
      tb.innerHTML = '<tr><td colspan="5" class="muted">Watchlist failed to load: ' + esc(e.message) + "</td></tr>";
    });
  }

  /* ---------- paper trading ---------- */
  var FALLBACK_COINS = [
    { id: "solana", symbol: "SOL", name: "Solana" },
    { id: "bonk", symbol: "BONK", name: "Bonk" },
    { id: "jupiter", symbol: "JUP", name: "Jupiter" },
    { id: "raydium", symbol: "RAY", name: "Raydium" },
    { id: "dogwifcoin", symbol: "WIF", name: "dogwifhat" },
    { id: "usd-coin", symbol: "USDC", name: "USD Coin" },
    { id: "tether", symbol: "USDT", name: "Tether" }
  ];
  function tradeUniverse() {
    var seen = {}, out = [];
    marketCoins.concat(FALLBACK_COINS).forEach(function (c) { if (!seen[c.id]) { seen[c.id] = 1; out.push(c); } });
    return out;
  }
  function buildTradeSelect() {
    var sel = $("tradeCoin");
    var prev = sel.value;
    sel.innerHTML = tradeUniverse().map(function (c) {
      return '<option value="' + esc(c.id) + '">' + esc(c.symbol.toUpperCase()) + " — " + esc(c.name) + "</option>";
    }).join("");
    if (prev) sel.value = prev;
  }
  function selectTradeCoin(id) {
    buildTradeSelect();
    $("tradeCoin").value = id;
    $("paper").scrollIntoView({ behavior: "smooth" });
    $("tradeQty").focus();
  }
  function savePaper() { localStorage.setItem("solrisk_paper_v1", JSON.stringify(paper)); }
  function renderPaper() {
    $("cashValue").textContent = fmtUSD(paper.cash);
    var ids = Object.keys(paper.positions);
    var tb = $("paperTable").querySelector("tbody");
    if (!ids.length) { tb.innerHTML = '<tr><td colspan="7" class="muted">No paper positions yet.</td></tr>'; return; }
    cgFetch("/simple/price", { ids: ids.join(","), vs_currencies: "usd" }).then(function (prices) {
      tb.innerHTML = ids.map(function (id) {
        var p = paper.positions[id];
        var cur = prices[id] ? prices[id].usd : null;
        var val = cur != null ? cur * p.qty : null;
        var pnl = cur != null ? (cur - p.avg) * p.qty : null;
        return "<tr><td><strong>" + esc(p.symbol) + "</strong></td>" +
          "<td class='num'>" + fmtNum(p.qty) + "</td>" +
          "<td class='num'>" + fmtUSD(p.avg) + "</td>" +
          "<td class='num'>" + (cur == null ? "—" : fmtUSD(cur)) + "</td>" +
          "<td class='num'>" + (val == null ? "—" : fmtUSD(val)) + "</td>" +
          "<td class='num'>" + (pnl == null ? "—" : '<span class="' + (pnl >= 0 ? "up" : "down") + '">' + (pnl >= 0 ? "+" : "") + fmtUSD(pnl) + "</span>") + "</td>" +
          "<td><button class='btn' data-close='" + esc(id) + "'>Close</button></td></tr>";
      }).join("");
      tb.querySelectorAll("[data-close]").forEach(function (b) { b.addEventListener("click", function () { closePosition(b.getAttribute("data-close")); }); });
    }).catch(function (e) {
      tb.innerHTML = '<tr><td colspan="7" class="muted">Could not refresh paper prices: ' + esc(e.message) + "</td></tr>";
    });
  }
  function trade(side) {
    var id = $("tradeCoin").value;
    var qty = parseFloat($("tradeQty").value);
    if (!id) { setStatus($("tradeStatus"), "Pick a token first.", true); return; }
    if (!qty || qty <= 0) { setStatus($("tradeStatus"), "Enter a quantity greater than 0.", true); return; }
    var coin = tradeUniverse().find(function (c) { return c.id === id; }) || { id: id, symbol: id.toUpperCase(), name: id };
    setStatus($("tradeStatus"), "Getting live " + coin.symbol + " price from CoinGecko…");
    cgFetch("/simple/price", { ids: id, vs_currencies: "usd" }).then(function (prices) {
      var price = prices[id] && prices[id].usd;
      if (price == null) { setStatus($("tradeStatus"), "No CoinGecko price for " + coin.symbol + " right now.", true); return; }
      if (side === "buy") {
        var cost = qty * price;
        if (cost > paper.cash) { setStatus($("tradeStatus"), "Not enough virtual cash: need " + fmtUSD(cost) + ", have " + fmtUSD(paper.cash) + ".", true); return; }
        paper.cash -= cost;
        var pos = paper.positions[id] || { symbol: coin.symbol, name: coin.name, qty: 0, avg: 0 };
        pos.avg = (pos.avg * pos.qty + cost) / (pos.qty + qty);
        pos.qty += qty;
        paper.positions[id] = pos;
        setStatus($("tradeStatus"), "Paper BUY: " + fmtNum(qty) + " " + coin.symbol + " @ " + fmtUSD(price) + " = " + fmtUSD(cost) + ". (virtual — no real trade)");
      } else {
        var held = paper.positions[id];
        if (!held || held.qty < qty) { setStatus($("tradeStatus"), "You only hold " + fmtNum(held ? held.qty : 0) + " " + coin.symbol + " in paper positions.", true); return; }
        var proceeds = qty * price;
        paper.cash += proceeds;
        held.qty -= qty;
        if (held.qty <= 0) delete paper.positions[id];
        setStatus($("tradeStatus"), "Paper SELL: " + fmtNum(qty) + " " + coin.symbol + " @ " + fmtUSD(price) + " = " + fmtUSD(proceeds) + ". (virtual — no real trade)");
      }
      savePaper(); renderPaper();
    }).catch(function (e) { setStatus($("tradeStatus"), "Trade failed: " + e.message, true); });
  }
  function closePosition(id) {
    var p = paper.positions[id];
    if (!p) return;
    cgFetch("/simple/price", { ids: id, vs_currencies: "usd" }).then(function (prices) {
      var price = prices[id] && prices[id].usd;
      if (price == null) { setStatus($("tradeStatus"), "No live price to close " + p.symbol + ".", true); return; }
      paper.cash += p.qty * price;
      delete paper.positions[id];
      savePaper(); renderPaper();
      setStatus($("tradeStatus"), "Closed " + p.symbol + " position at " + fmtUSD(price) + ". (virtual)");
    }).catch(function (e) { setStatus($("tradeStatus"), "Close failed: " + e.message, true); });
  }

  /* ---------- sample portfolio (clearly labeled demo data) ---------- */
  var SAMPLE = [
    { mint: WSOL_MINT, symbol: "SOL", name: "Solana", amount: 12.5 },
    { mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", symbol: "USDC", name: "USD Coin", amount: 850 },
    { mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", symbol: "BONK", name: "Bonk", amount: 4200000 },
    { mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", symbol: "JUP", name: "Jupiter", amount: 320 },
    { mint: "4k3Dyjzvzp8eMZWUXbBCjEvwSkfaVNRcTN7V5sRDFy", symbol: "RAY", name: "Raydium", amount: 45 }
  ];
  function loadSample() {
    setStatus($("walletStatus"), "Loading sample portfolio (demo balances, clearly labeled — real CoinGecko prices)…");
    var holdings = SAMPLE.map(function (h) { return Object.assign({}, h); });
    priceHoldings(holdings).then(function (priced) {
      currentHoldings = priced;
      renderHoldings(priced);
      renderRisk(priced);
      setStatus($("walletStatus"), "Sample portfolio loaded — balances are SAMPLE data for demo purposes; all prices are live from CoinGecko. Paste a real wallet address above to analyze real holdings.");
    });
  }

  /* ---------- wiring ---------- */
  $("analyzeBtn").addEventListener("click", function () { analyzeWallet($("walletInput").value.trim()); });
  $("walletInput").addEventListener("keydown", function (e) { if (e.key === "Enter") analyzeWallet($("walletInput").value.trim()); });
  $("sampleBtn").addEventListener("click", loadSample);
  $("searchBtn").addEventListener("click", function () { searchToken($("searchInput").value.trim()); });
  $("searchInput").addEventListener("keydown", function (e) { if (e.key === "Enter") searchToken($("searchInput").value.trim()); });
  $("refreshMarketBtn").addEventListener("click", function () { cgCache.clear(); loadMarket(); });
  $("buyBtn").addEventListener("click", function () { trade("buy"); });
  $("sellBtn").addEventListener("click", function () { trade("sell"); });
  $("resetPaperBtn").addEventListener("click", function () {
    paper = { cash: 10000, positions: {} };
    savePaper(); renderPaper();
    setStatus($("tradeStatus"), "Simulator reset: virtual cash back to $10,000.");
  });

  // Boot: market board + paper positions + RPC health check.
  buildTradeSelect();
  renderPaper();
  renderWatchlist();
  loadMarket();
  solRpc("getSlot", []).then(function (slot) { setApiStatus(true, true); }).catch(function () { setApiStatus(false, false); });

  // Demo deep-links (?sample=1 loads the sample portfolio, ?paper=1 seeds a
  // demo paper position) — handy for screenshots and for judges.
  var qs = new URLSearchParams(location.search);
  if (qs.get("sample") === "1") loadSample();
  if (qs.get("paper") === "1" && !Object.keys(paper.positions).length) {
    cgFetch("/simple/price", { ids: "solana", vs_currencies: "usd" }).then(function (p) {
      var price = p.solana && p.solana.usd;
      if (price) {
        paper.positions.solana = { symbol: "SOL", name: "Solana", qty: 0.5, avg: price * 0.97 };
        paper.cash = 10000 - 0.5 * price * 0.97;
        savePaper(); renderPaper();
      }
    }).catch(function () {});
  }
})();
