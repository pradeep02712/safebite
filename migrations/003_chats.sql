-- One running conversation per user. Starting a new chat replaces it.
create table chats (
  user_id     uuid primary key references users (id) on delete cascade,
  turns       jsonb not null default '[]',
  -- The preview the user was just asked about. Any other message withdraws it.
  pending     jsonb,
  -- Allergens mentioned in this conversation. They add to the profile and never relax it.
  avoiding    text[] not null default '{}',
  updated_at  timestamptz not null default now()
);
