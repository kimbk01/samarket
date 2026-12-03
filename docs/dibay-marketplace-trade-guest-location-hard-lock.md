# DIBAY Marketplace Trade Guest Location HARD LOCK

**HARD LOCK (2026-08-22).** Do not reopen guest nationwide browse. Next change is a **separate cut only**.

## Baseline

```text
DIBAY MARKETPLACE TRADE GUEST LOCATION

GUEST UNSET /market HYDRATE:
confirmed guest + address-defaults 401/403 → location=all (ALL)

GUEST CONFIRMATION (not blind 401):
anonymous boot OR terminal guest — NOT recoverable boot race

GUEST HEADER AFTER HYDRATE:
전체 (not 지역을 확인하는 중… stuck)

GUEST FEED:
location=all nationwide fetch enabled

LOGGED-IN UNSET HYDRATE:
master CITY first; no master → ALL; LGU fail → ALL

TRANSIENT address-defaults !ok (not 401/403), network error, timeout, national-lgu 5xx:
UNSET + bounded retry (1s, 2s, 4s) → then hydrate `failed` → list error + 다시 시도
— no silent ALL, no endless loading (OWNER 2026-10-16)

AUTH STILL RESTORING (401/403 without guest proof):
before boot settles → boot-ready retry; after boot settled → same bounded retry → `failed`

CATEGORY SURFACE (/market?category=…) without location:
same hydrate as HOME (PostListByCategory) — no endless loading on deep link / refresh

RESET (↺ / 필터 전체 초기화) while address lookup fails:
UNSET href (hydrate retries) — never a fake ALL

MIGRATION:
NO

CUT A–J / UI-1–6 / P0–P5:
PRESERVED

FINAL:
TRADE GUEST LOCATION LOCKED
```

## Product contract (KEEP)

```text
/m market with no location query (UNSET)
  guest  → after boot anonymous (or terminal guest), hydrate writes location=all
  member → master CITY (+ distance 전체) or ALL when no master / LGU fail

401 alone is NOT guest proof:
  recoverable boot / session restore → UNSET + boot retry (stores CUT-B1 parity)

Explicit location=all remains the only ALL authority in URL parse,
but confirmed guest hydrate MUST commit ALL onto the URL on first entry.
```

## Authority

- `lib/trade/location/trade-marketplace-address-defaults-hydrate-scope.ts` — guest 401/403 → ALL SSOT
- `lib/trade/location/resolve-trade-marketplace-default-city.ts` — hydrate caller
- `lib/trade/location/use-trade-marketplace-location-hydrate.ts` — URL replace
- `lib/trade/marketplace/client-location-fetch.ts` — unset blocks fetch until hydrate commits
- `resolveTradeMarketplaceMasterHydrateOutcome` — `resolved` (CITY | ALL) · `pending_auth` · `transient_error` (OWNER 2026-10-16)
- `TRADE_MARKETPLACE_HYDRATE_RETRY_DELAYS_MS` + hook `failed` / `retry` — bounded recovery, then error UI

## DO NOT (without a new cut)

- Map guest address-defaults 401/403 back to UNSET **without** guest confirmation
- Treat raw 401 as ALL during recoverable boot (logged-in master seed regression)
- Show "지역을 확인하는 중…" as the steady guest browse state
- Block guest feed fetch while UNSET without committing ALL
- Map a transient address/LGU lookup failure to ALL ("no address") or leave UNSET loading forever
- Unbounded polling of address-defaults (retry stays bounded; then explicit error + user retry)
- Remove or bypass `tradeMarketplaceHydrateScopeBeforeMasterResolution` in hydrate
- Reopen master-seed work (13daf285b) to break guest ALL parity

## CUT LOC-PREVIEW (Owner 「PR C 구현」 2026-12-03)

```text
COLD /market UNSET (member) — before hydrate commits:
  draw DEVICE-CACHED list (getPostsForHome local cache, ≤24h) of the LAST CONFIRMED master CITY
  header title = saved city name (instead of 「…」)
  NO request with the saved city — fetch stays blocked until hydrate commits (unchanged)
  hydrate stays the ONLY authority for URL/location:
    same city  → list refreshes in place
    other city → identity transition (list cleared + loaded for the confirmed city)
    hydrate failed → existing error + retry (preview hidden)

COLD /market UNSET (guest DOCUMENT request — no login cookie, `x-dibay-guest-document`) — 목록 서버 첫 목록 M (Owner 「M 마켓 진행」 2026-12-03):
  draw SERVER SEED = guest default list (latest · ALL, `resolveDefaultTradeHomePostsSeedForServerComponent`) as preview
  identity = ALL (guest hydrate commits ALL) → same identity → list refreshes in place, NO 「loading」 flash on the first load
  NOT primed into the client list cache (cache key has no viewer) · never used once a member id is known
  NO request while UNSET (unchanged) · server HTML = hydration first render (device preview only after hydration)

SAVE: only when UNSET hydrate commits a member master CITY (not user-picked cities)
CLEAR: addresses-updated event · logout wipe (ephemeral localStorage) · other user id
GUEST: never saved (guest hydrate commits ALL)
```

- Why: OS process kill drops every session-scoped location key → cold `/market` showed a white spinner + 「…」 until `/api/me/address-defaults` returned (device recording 12-03 11:38, `docs/audit/resume-network-recovery-audit-2026-12-03.md` §2-4).
- Authority: `lib/trade/location/trade-last-confirmed-city.ts` (store) · `use-trade-marketplace-location-hydrate.ts` (save on commit, clear on address change) · `components/home/HomeProductList.tsx` `unsetPreview` (draw only) · `TradeHeaderLocationPinButton.tsx` (title) · guest seed: `app/(main)/market/page.tsx` (seed) · `lib/trade/location/trade-unset-preview.ts` `buildGuestSeedUnsetPreview` · `lib/seo/guest-list-seed-request.ts` (target request).

## Verification

```bash
npx vitest run lib/trade/location/__tests__/trade-marketplace-guest-location-hydrate.test.ts
npx vitest run lib/trade/marketplace/__tests__/marketplace-browse-wiring-contract.test.ts
npx vitest run lib/trade/location/__tests__/trade-marketplace-hydrate-outcome.test.tsx
npx vitest run lib/posts/__tests__/trade-browse-location-tiers-contract.test.ts
npx vitest run lib/trade/location/__tests__/trade-last-confirmed-city.test.ts
```
