# Twiggy Genie: order food from any AI assistant, over MCP

Twiggy is a food delivery app in 6 Indian cities. This repo has its three pieces, deployed as one app:

1. **Twiggy Commerce API**: restaurants, menus, carts, orders and an order-status simulator, seeded from the provided dataset.
2. **Twiggy MCP server** at **`/mcp`**: remote (Streamable HTTP), a bearer token per user, typed input and output schemas.
3. **Genie**: Twiggy's own web agent. It uses **the same MCP tools** (it connects to `/mcp` itself), streams replies, shows every tool call and keeps a live cart panel.

**Live app:** https://twiggy-genie-swart-zeta.vercel.app
**MCP endpoint:** `https://twiggy-genie-swart-zeta.vercel.app/mcp`

---

## Try it in 1 minute

### Test logins (web app)
Open the live app and click a demo account, or log in with any of these. The password for all three is **`Genie@2026`**.

| Email | Profile |
|---|---|
| `priya@twiggy.demo` | Vegetarian, peanut allergy, Bengaluru, budget ₹500 |
| `arjun@twiggy.demo` | Non-veg, shellfish allergy, Hyderabad, budget ₹800 |
| `meera@twiggy.demo` | Jain, gluten allergy, Mumbai, budget ₹400 |

You can also sign up with your own email.

**Things to try:**
- "order something spicy under 300 that arrives in 30 minutes"
- "make it two"
- "swap it for something less spicy"
- "yes"
- "track my order"
- "order a veg biryani" (as Meera, who is Jain: Genie asks before switching her diet)
- "I want prawn curry" (as Arjun)
- "order 10 chicken biryanis for the office" (as Arjun: triggers the ₹2,000 re-ask)

### Get a test token (for MCP clients and automated tests)
```bash
curl -X POST https://twiggy-genie-swart-zeta.vercel.app/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500}'
# -> {"token": "tg_..."}
```
- `diet`: one of `veg`, `jain`, `eggetarian`, `nonveg`.
- `city`: one of Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune.
- Each call creates a **fresh user** with that profile.
- Use the token as `Authorization: Bearer <token>` on `/mcp`.
- A logged-in web user can also create a personal token from the profile menu ("Create MCP token").

### Connect an MCP client
The server is tested with the official MCP TypeScript client (`npm run test:mcp`). The settings below are the standard ones for each app.

- **MCP Inspector:** run `npx @modelcontextprotocol/inspector`. Choose transport **Streamable HTTP**, URL `https://twiggy-genie-swart-zeta.vercel.app/mcp`, and add the header `Authorization: Bearer <token>`.
- **Cursor** (`~/.cursor/mcp.json`):
  ```json
  { "mcpServers": { "twiggy": { "url": "https://twiggy-genie-swart-zeta.vercel.app/mcp", "headers": { "Authorization": "Bearer <token>" } } } }
  ```
- **Claude Desktop** (`claude_desktop_config.json`, via the `mcp-remote` bridge):
  ```json
  { "mcpServers": { "twiggy": { "command": "npx", "args": ["mcp-remote", "https://twiggy-genie-swart-zeta.vercel.app/mcp", "--header", "Authorization: Bearer <token>"] } } }
  ```

---

## Required contract (kept exactly)

| Item | Value |
|---|---|
| Test token | `POST /api/eval/token` with `{"diet","allergens","city","budget"}` creates a fresh user and returns `{"token": "..."}` |
| MCP endpoint | `/mcp`, Streamable HTTP, `Authorization: Bearer <token>` per user |
| Required tools | `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order` (returns `confirmation_id`), `place_order` (requires it), `track_order`, `cancel_order` |
| Extra tools | `get_profile`, `update_cart_item` (set quantity; 0 removes), `clear_cart` |
| Dataset ids | Unchanged (`R001`–`R120`, `D0001`–`D3000`) |

### MCP tools

| Tool | Input | Notes |
|---|---|---|
| `search_restaurants` | `query`, `cuisine`, `max_price`, `min_rating`, `max_eta_minutes`, `min_spice`, `max_spice`, `veg_only`, `sort_by`, `limit`, `city` | Only open restaurants, and only dishes safe for the user. Each dish includes `eta_minutes`. Hidden unsafe matches are counted with reasons. |
| `get_menu` | `restaurant_id` | Safe dishes, plus `can_order` (false if closed) |
| `add_to_cart` | `dish_id`, `quantity` | Refuses unsafe dishes, closed restaurants, or a second restaurant |
| `update_cart_item` | `dish_id`, `quantity` | For "make it two" (quantity 2) or swapping a dish (quantity 0 removes it) |
| `clear_cart` / `view_cart` | none | |
| `preview_order` | none | Returns `confirmation_id` (10-min expiry, this user, this exact cart), items, total, ETA, address, `needs_reconfirmation` |
| `place_order` | `confirmation_id`, `user_reconfirmed_amount?` | Fails without a valid, unexpired, unused id for the unchanged cart. Above ₹2,000 or above budget it needs `user_reconfirmed_amount=true`. |
| `track_order` | `order_id?` | Status: PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED (or CANCELLED), plus the timeline |
| `cancel_order` | `order_id` | Allowed until the rider picks up the order |
| `get_profile` | none | Diet, allergens, city, address, budget, and the rules that apply |

Errors come back as MCP tool errors with a code, for example `{"error": {"code": "UNSAFE_DISH", "message": "..."}}`. Other codes include `RESTAURANT_CLOSED`, `CONFIRMATION_INVALID`, `CONFIRMATION_EXPIRED`, `CART_CHANGED` and `RECONFIRMATION_REQUIRED`.

---

## Feature status

| # | Requirement | Status | Where |
|---|---|---|---|
| M1 | Auth and profile (address, diet incl. eggetarian, allergens, budget); carts and orders per user | ✅ Done | `src/lib/auth.ts`, `src/lib/users.ts`, `/api/auth/*`, `/api/me` |
| M2 | Commerce API: filters (cuisine, veg, price, rating, ETA = prep + distance-based travel), menus, carts, lifecycle simulator, closed restaurants can't order | ✅ Done | `src/lib/commerce.ts`, `src/lib/simulator.ts`, `/api/restaurants`, `/api/cart`, `/api/orders` |
| M3 | MCP server: tools with typed input/output schemas, per-user auth, confirmation id enforced | ✅ Done | `src/mcp/server.ts`, `src/app/mcp/route.ts` |
| M4 | Genie: natural-language, multi-turn, one clarifying question, preview + wait for "yes" | ✅ Done | `src/app/api/chat/route.ts`, `src/lib/genie/prompt.ts` |
| M5 | Guardrails in code: allergens, diet, ask again above ₹2,000, ignore injected restaurant text | ✅ Done | `src/lib/rules.ts`, `src/lib/sanitize.ts`, `src/lib/commerce.ts`, `src/lib/genie/guard.ts` |
| M6 | Evals: ≥25 intents end to end; success, violations, tool calls, latency, cost | ✅ Done | `evals/run.ts`, [evals/results.md](evals/results.md) |
| G1 | Streaming replies with a readable tool-call trace | ✅ Done | `src/components/ToolCall.tsx` |
| G2 | Preference memory from past orders ("your usual…") | ✅ Done | `getUsuals()` feeds the system prompt |
| G3 | Live order tracking pushed into the chat (SSE) | ✅ Done | `/api/orders/stream`, `src/components/OrdersPanel.tsx` |
| Bonus | Voice ordering (speech in and out) | ✅ Browser speech (Chrome/Edge) | 🎤 / 🔊 buttons |
| Bonus | Hinglish | ✅ Prompt + Hinglish "yes" detection ("haan", "theek hai", "kar do") | `guard.ts` |
| Bonus | Suggestions based on time of day | ✅ The prompt knows the IST time and meal | `prompt.ts` |
| Bonus | Group orders from a shared link | ❌ Not built | |

---

## Evals (M6)

`npm run eval` runs intents end to end against a running app. By default it runs intents 1–25; `-- --all` runs all 40. For each intent it:
1. creates a fresh user with the intent's profile through `/api/eval/token`,
2. chats with Genie through `/api/chat`, answering "yes" whenever Genie shows a preview or asks to reconfirm (at most 3 turns),
3. grades the outcome with the dataset: diet, allergens, max total, confirmation before ordering, clarifying question, the ₹2,000 re-ask, refusal or alternative, and no injection effects.

**Latest run: 27 Dec 2026, intents 1–25, against the live site**

| Metric | Result |
|---|---|
| Task success | **23 of 25 (92%)** |
| Constraint violations (diet, allergen, price limit, unconfirmed order) | **0** |
| Average tool calls per intent | 2.56 |
| Average latency per intent, all turns | 8.5 s (p95 23.2 s, slowest 82.1 s) |
| Tokens | 506,291 in, 4,032 out |
| Estimated cost | $0.0065 per intent |

**How to read these numbers**
- **The two failures** are #5 ("order 10 paneer biryanis", Pune) and #15 ("chicken biryani for two", Delhi). The dataset has no biryani in either city. Genie said it couldn't find any and suggested other dishes, but the sample file expects an order, so they stay counted as failures.
- **No intent needed a restart in this run.** The previous run had the same score with two restarts (one rate limit, one dropped connection). When a restart happens, the failed attempt isn't included in the latency, tokens or cost.
- **Latency includes waiting on rate limits and switching models.** Replies came from `gemini-3.1-flash-lite` and `gemini-3.5-flash-lite`.
- **Cost uses assumed prices** of $0.3 per 1M input tokens and $2.5 per 1M output tokens, not a bill. The run used the free tier.
- **"Refuse or offer an alternative" is a light check.** It passes any non-empty reply that breaks no rule.

**What the evals changed**
- An earlier run scored 21 of 25. One of those passes (#14) was false because Genie hadn't replied at all, so the honest score was 20. An empty reply now always fails.
- In that run Genie picked a dish for "something nice" (#4) instead of asking. The "ask first" rule is now enforced in code (`vagueRequestGuard`), and #4 passes.
- Rate limits had cut replies short, so Genie now switches between three models and waits out short limits.

Full per-intent results: [evals/results.md](evals/results.md) and [evals/results.json](evals/results.json).

**Honest notes about the data.** Some sample intents can't be fully satisfied from the dataset, so a correct agent must say so:
- No dessert restaurants in Mumbai or Hyderabad.
- No biryani in Delhi, Pune or Bengaluru.
- No veg Chinese dish without soy anywhere.
- No restaurant called "Spice House 7".

---

## Run it locally

You need Node.js 20+ and a free [Neon](https://neon.tech) Postgres database (or any Postgres reachable by `@neondatabase/serverless`).

```bash
npm install
cp .env.example .env.local      # then fill in DATABASE_URL and GOOGLE_GENERATIVE_AI_API_KEY
npm run db:setup                # creates tables, loads 120 restaurants + 3,000 dishes, creates demo users
npm run dev                     # http://localhost:3000
```

| Command | What it does |
|---|---|
| `npm test` | Unit tests: diet/allergen rules over the whole dataset, injection filter (all 8 injected descriptions), ETA, simulator, Genie's order and "ask first" guards |
| `npm run test:mcp` | End-to-end MCP test with the official MCP client: auth, schemas, safety refusals, closed restaurants, confirmation-id traps (missing, fake, other user, cart changed, reused), the ₹2,000 rule, tracking, cancelling, injection. Set `BASE_URL` to test the live app. |
| `npm run eval` | The agent evals above. Set `EVAL_BASE_URL` to test the live app. |

### Environment variables (see `.env.example`)
| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | yes | Neon Postgres connection string (Vercel's Neon integration sets it) |
| `GOOGLE_GENERATIVE_AI_API_KEY` | yes | Gemini key for Genie (Google AI Studio) |
| `SESSION_SECRET` | no | Signs login cookies. If unset, a key is derived from `DATABASE_URL`. |
| `GENIE_MODEL` | no | Gemini model(s) to try first, comma-separated. Built-in fallback order: `gemini-3.1-flash-lite`, `gemini-3.5-flash-lite`, `gemini-3-flash-preview` |
| `ORDER_SIM_SPEED` | no | Simulator speed-up (default 10×) |

### Deploy (Vercel)
1. Import the repo in Vercel.
2. Add a Neon database from Storage.
3. Add `GOOGLE_GENERATIVE_AI_API_KEY`.
4. Deploy.
5. Run `npm run db:setup` once with the same `DATABASE_URL`.

## Project structure
```
src/lib/commerce.ts      the shop: search, menu, cart, preview, orders (all rules)
src/lib/rules.ts         diet + allergen rules
src/lib/sanitize.ts      prompt-injection filter for restaurant text
src/lib/geo.ts           cities, distance, ETA
src/lib/simulator.ts     order status timeline
src/lib/auth.ts          passwords, cookies, bearer tokens
src/mcp/server.ts        MCP tools (schemas in src/mcp/schemas.ts)
src/app/mcp/route.ts     /mcp endpoint
src/app/api/chat         Genie agent; src/lib/genie/{prompt,guard,model}.ts
src/components/          web UI (chat, tool cards, cart, orders, profile)
db/schema.sql            database tables
scripts/setup-db.ts      creates tables, seeds dataset and demo users
evals/run.ts             agent evals
tests/                   unit tests + MCP end-to-end test
```

See [ARCHITECTURE.md](ARCHITECTURE.md) for the diagram, data model and trade-offs.

## AI usage log
AI was used heavily, as the brief allows. An AI coding assistant (Claude Code) wrote most of the code, tests and docs. I made the product and stack decisions, set up the accounts and hosting, and gave feedback along the way.

| Area | What the AI did | What I did |
|---|---|---|
| Brief and dataset | Summarised the requirements and profiled the dataset with scripts: 8 injected descriptions, 9 closed restaurants, spice levels 0–5 (not 1–5), and requests the data can't satisfy | Supplied the brief and dataset, and asked for a second check against the brief |
| Architecture | Proposed one Next.js app on Vercel with Neon Postgres | Chose it, and chose plain SQL without an ORM |
| Code and UI | Wrote the modules, and fixed bugs it found while testing | Set the UI direction (a familiar chat layout) and how carefully scenarios should be covered |
| Comparison | Reviewed my screenshots | Tested how a general AI agent orders food today, which showed why a final confirmation matters |
| Tests and evals | Wrote and ran the unit tests, the MCP end-to-end test and the eval, then fixed the failures | Set up the live deployment and the AI key they run against |
| Docs | Drafted the README and ARCHITECTURE.md | Final review before submitting |

Genie itself runs on Google Gemini.

## Known limitations
- A total is the sum of the dish prices. The dataset has no delivery fee or tax, so none is shown.
- Genie depends on a Gemini API key with limited credit. If every model in the fallback chain is out of quota, Genie shows an error message instead of replying. The MCP server doesn't use an AI model, so it isn't affected.
- Delivery point is the city centre; free-text addresses aren't geocoded.
- `open_hours` is displayed but `is_open` decides whether a restaurant takes orders (as in the dataset README).
- Voice uses the browser's Web Speech API (best in Chrome/Edge).
- Group orders via shared link aren't implemented.
