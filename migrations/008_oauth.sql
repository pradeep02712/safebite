-- Assistants that registered themselves to sign users in with OAuth, such as Claude.ai or ChatGPT connectors.
create table oauth_clients (
  id             text primary key,
  name           text not null,
  redirect_uris  text[] not null,
  created_at     timestamptz not null default now()
);

-- One-time codes, given to the assistant after the user agrees, and exchanged once for a token.
create table oauth_codes (
  -- SHA-256 of the code. The code itself is only ever in the redirect.
  hash            text primary key,
  client_id       text not null references oauth_clients (id) on delete cascade,
  user_id         uuid not null references users (id) on delete cascade,
  redirect_uri    text not null,
  -- PKCE: SHA-256 of the verifier the assistant must show when it exchanges the code.
  code_challenge  text not null,
  expires_at      timestamptz not null
);
