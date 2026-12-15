# Prices in the PoE2 Tracker: design

## Why
While shopping, the player sees prices in chaos while holding exalted, and can't tell if they can afford something, or what their own drops are worth. They use PoE Overlay II's price check today; they want the tracker (their one app) to do it, so they can "just play".

## Goals
1. **Item price check**: Ctrl+C on an item in game → tracker shows similar listings and their prices.
2. **Currency values**: live league rates; any price shown also reads in exalted.
3. **Stash listings**: the player's public stash items (listed on trade) with their asking price next to what similar items sell for.

## Non-goals / anti-goals
- No login, session cookie or password handling. Ever.
- No keystroke injection into the game (we only read what the player copies).
- Never hammer the trade API: respect its rate-limit headers; queue, don't burst.
- No made-up prices: if there is no data, say "no listings found".

## Constraints (checked 2026-12-12)
- poe.ninja `/poe2/api/economy/exchange/current/overview?league=…&type=Currency` gives rates; core primary is exalted (1 chaos = 2.24 ex today). Hourly data.
- Official trade search `POST https://www.pathofexile.com/api/trade2/search/poe2/<league>` and `GET …/trade2/fetch/<ids>?query=<id>` work without login. Limits from headers: search 5/10s, 15/60s, 30/300s; fetch 12/4s, 16/12s. Stats list at `/api/trade2/data/stats`.
- The game puts the item's text on the clipboard on Ctrl+C ("Item Class: …" block format).
- App is Electron (main.js) + local Node server (server.js) + plain JS page (public/app.js).

## Approaches
- **A (picked)**: Electron main polls the clipboard; when it holds PoE item text, the server parses it and prices it. Price data fetched by the server, cached, rate-limited. Shown in a small always-on-top popup window plus the page.
- B: global hotkey that sends Ctrl+C to the game: rejected, injecting keys is fragile and not needed.
- C: overlay drawn over the game window: rejected, too much for the gain; the popup does the job.

## Design
- **lib/prices.js** (server): `parseItem(text)` → {class, rarity, name, base, ilvl, mods[] with numbers}; `rates()` cached 30 min from poe.ninja; `toEx(amount, currency)`; `priceCheck(item)`:
  - currency/stackable: from rates.
  - unique: trade search by name.
  - rare/magic/normal: trade search by base type + the item's matched explicit mods (stat ids from the trade stats list, min = 80% of the item's value), online, sorted by price; fetch the first 10.
  - one queue for all trade calls; obeys `x-rate-limit-*-state`; on 429 waits `Retry-After`.
- **server.js**: `POST /api/price {text}`, `GET /api/rates`, `GET /api/stash` (account from settings), results also pushed over SSE.
- **main.js**: clipboard poll every 400 ms; new text starting with "Item Class:" → POST to server → show a small frameless always-on-top popup near the mouse for ~12 s (click to keep).
- **Page**: new Prices tab: currency table (value in ex and chaos), last 10 price checks, stash list. Settings gets "Trade account name" (player types it; e.g. Name#1234).
- **Popup content**: item name; "Cheapest similar: 1 chaos (≈2.2 ex)"; 5 cheapest listings (price, key mods); "no listings found" when empty; what mods it searched on.

## Left to the builder
Exact popup styling; which mods to drop when a search returns 0 (drop lowest-tier first, max 2 retries).
