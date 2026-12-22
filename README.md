# SafeBite

Genie, the AI ordering assistant for Twiggy. Order food in plain language from any MCP-capable assistant or
from the web app, with diet, allergen and spending rules enforced in code.

**Status:** early development. The authenticated MCP endpoint is in place; accounts, ordering tools and the web
app come next.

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

## Checks

```sh
npm run typecheck
npm test
```

`npm test` needs the local database running.
