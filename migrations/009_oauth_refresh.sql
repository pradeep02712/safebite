-- Lets an assistant renew its short access token without asking the user to log in again. Each one works once.
create table oauth_refresh_tokens (
  -- SHA-256 of the token. The token itself is only ever given to the assistant.
  hash        text primary key,
  -- Every token that came from the same sign-in. If a used one is shown again, all of them stop working.
  sign_in     uuid not null,
  client_id   text not null references oauth_clients (id) on delete cascade,
  user_id     uuid not null references users (id) on delete cascade,
  used_at     timestamptz,
  expires_at  timestamptz not null
);
create index oauth_refresh_tokens_sign_in_idx on oauth_refresh_tokens (sign_in);
create index oauth_refresh_tokens_user_idx on oauth_refresh_tokens (user_id);
