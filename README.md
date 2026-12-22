# SafeBite

Genie, the AI ordering assistant for Twiggy. Order food in plain language from any MCP-capable assistant or
from the web app, with diet, allergen and spending rules enforced in code.

**Status:** early development. Accounts, profiles, the dataset and the safety rules are in place; ordering, the
MCP tools and the web app come next.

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
