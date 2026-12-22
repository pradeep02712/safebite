create table carts (
  user_id          uuid primary key references users (id) on delete cascade,
  -- Allergens mentioned while ordering. They add to the profile and never relax it.
  extra_allergens  text[] not null default '{}'
);

create table cart_items (
  user_id   uuid not null references carts (user_id) on delete cascade,
  dish_id   text not null references dishes (id),
  quantity  integer not null check (quantity between 1 and 20),
  primary key (user_id, dish_id)
);

create table orders (
  id             text primary key,
  user_id        uuid not null references users (id) on delete cascade,
  restaurant_id  text not null references restaurants (id),
  -- What was agreed, copied so later menu changes cannot alter it.
  items          jsonb not null,
  total          integer not null check (total > 0),
  address        text not null,
  eta_minutes    integer not null,
  placed_at      timestamptz not null default now(),
  -- The simulator derives the status from these two columns and cancelled_at.
  stage_seconds  integer not null check (stage_seconds > 0),
  cancelled_at   timestamptz
);
create index orders_user_idx on orders (user_id, placed_at desc);

create table confirmations (
  id          text primary key,
  user_id     uuid not null references users (id) on delete cascade,
  -- Fingerprint of the cart, prices, address and dietary rules that were previewed.
  cart_hash   text not null,
  total       integer not null,
  expires_at  timestamptz not null,
  order_id    text unique references orders (id) on delete cascade
);
create index confirmations_user_idx on confirmations (user_id);
