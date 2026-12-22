# SafeBite

Genie, the AI ordering assistant for Twiggy. Order food in plain language from any MCP-capable assistant or
from the web app, with diet, allergen and spending rules enforced in code.

**Status:** early development. Accounts, safety rules, search, carts and ordering work over the web API; the MCP
tools and the web app come next.

## Run locally

Requires Node 22+ and Docker.

```sh
npm install
cp .env.example .env
npm run db:up
npm run db:setup
npm run dev
```

The server listens on http://localhost:8787. `GET /healthz` reports whether the database is reachable.

## Accounts API

Requests and responses are JSON. Signing up or logging in sets an `HttpOnly` session cookie.

| Route | Purpose |
|---|---|
| `POST /api/auth/signup` | Create an account: `email`, `password`, `profile` |
| `POST /api/auth/login`, `POST /api/auth/logout` | Start or end a session |
| `GET /api/profile`, `PATCH /api/profile` | Read or change diet, allergens, city, address, location, budget |
| `POST /api/mcp-token` | Get the bearer token for `/mcp`. Replaces any earlier one |

An assistant's token cannot change the profile, so an assistant cannot remove a user's allergens.

## Commerce API

These routes accept the session cookie or `Authorization: Bearer <assistant token>`.

| Route | Purpose |
|---|---|
| `GET /api/restaurants` | Search by `query`, `cuisine`, `veg_only`, `max_price`, `min_rating`, `max_eta_minutes`, `min_spice`, `max_spice` |
| `GET /api/restaurants/:id/menu` | Full menu, marking what this user cannot have and why |
| `GET /api/cart`, `POST /api/cart/items` | View or change the cart |
| `DELETE /api/cart` | Start over. Website session only |
| `POST /api/orders/preview` | Check the cart and get a confirmation id |
| `POST /api/orders` | Place the order with that id |
| `GET /api/orders`, `GET /api/orders/:id` | Past orders and live status |
| `POST /api/orders/:id/cancel` | Cancel before preparation starts |

How it behaves:

- **Search explains empty results.** It says whether a dish is not sold in the city, closed, unsafe for this user or
  outside the filters, and offers safe alternatives.
- **Delivery estimate** = preparation time + travel at 25 km/h in a straight line. Without a saved position, travel is
  measured from the city centre.
- **Closed restaurants** are those with `is_open: false`, as the dataset defines. `open_hours` is shown for information.
- **Confirmation ids** last 10 minutes, belong to one user, and stop working if the cart, prices, address or dietary
  profile change. Sending one twice returns the same order.
- **Above ₹2,000, or above the user's budget,** the order also needs the exact total confirmed.
- **Order status** advances every 30 seconds: PLACED, ACCEPTED, PREPARING, OUT_FOR_DELIVERY, DELIVERED. It is worked
  out from the clock, so restarts do not affect it.

## Safety rules

Diet, allergen and quantity rules live in `src/safety` and never depend on the language model.

- Everyday words are understood: `peanuts`, `milk` and `prawns` map to the dataset's labels, and `nuts` covers
  both peanuts and tree nuts.
- Allergies the data cannot confirm, such as sesame, are refused at sign-up instead of being ignored.
- The dataset has no fish label, so dishes named as fish are labelled at import.
- Some restaurant descriptions contain prompt injections. Descriptions are never imported.

Allergen data comes from the restaurants. People with severe allergies should confirm with the restaurant.

## Checks

```sh
npm run typecheck
npm test
```

`npm test` needs the local database running.
