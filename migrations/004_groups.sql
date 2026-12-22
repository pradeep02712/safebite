-- A shared order. Friends join by link, without an account, and add their own dishes to the host's cart.
create table groups (
  -- Unguessable, because knowing it is what lets a friend join.
  id          text primary key,
  host_id     uuid not null references users (id) on delete cascade,
  -- Set when the order is placed. Until then the group is open.
  order_id    text references orders (id) on delete cascade,
  created_at  timestamptz not null default now()
);
create unique index groups_one_open_idx on groups (host_id) where order_id is null;

create table group_friends (
  id          uuid primary key default gen_random_uuid(),
  group_id    text not null references groups (id) on delete cascade,
  name        text not null,
  diet        text not null check (diet in ('veg', 'jain', 'eggetarian', 'nonveg')),
  allergens   text[] not null default '{}',
  token_hash  text not null unique
);
create unique index group_friends_name_idx on group_friends (group_id, lower(name));

-- Null for dishes the host or Genie added for everyone. Removing a friend removes their dishes.
alter table cart_items add column friend_id uuid references group_friends (id) on delete cascade;
alter table cart_items drop constraint cart_items_pkey;
create unique index cart_items_owner_idx on cart_items (user_id, dish_id, friend_id) nulls not distinct;
