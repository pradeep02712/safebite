create table restaurants (
  id          text primary key,
  name        text not null,
  city        text not null,
  cuisine     text not null,
  lat         double precision not null,
  lng         double precision not null,
  rating      real not null,
  open_hours  text not null,
  is_open     boolean not null,
  price_band  smallint not null check (price_band between 1 and 4)
);
create index restaurants_city_idx on restaurants (city);

create table dishes (
  id             text primary key,
  restaurant_id  text not null references restaurants (id),
  name           text not null,
  veg_type       text not null check (veg_type in ('veg', 'egg', 'nonveg')),
  jain_friendly  boolean not null,
  spice_level    smallint not null check (spice_level between 0 and 5),
  allergens      text[] not null,
  price          integer not null check (price > 0),
  prep_minutes   integer not null check (prep_minutes > 0),
  rating         real not null
);
create index dishes_restaurant_idx on dishes (restaurant_id);

create table users (
  id             uuid primary key default gen_random_uuid(),
  -- Null for the throwaway users created by the evaluation endpoint, which cannot log in.
  email          text unique check (email = lower(email)),
  password_hash  text,
  diet           text not null check (diet in ('veg', 'jain', 'eggetarian', 'nonveg')),
  allergens      text[] not null default '{}',
  city           text not null,
  address        text,
  lat            double precision,
  lng            double precision,
  budget         integer check (budget > 0),
  created_at     timestamptz not null default now(),
  check ((email is null) = (password_hash is null)),
  check ((lat is null) = (lng is null))
);

create table tokens (
  -- SHA-256 of the token. The token itself is shown once and never stored.
  hash        text primary key,
  user_id     uuid not null references users (id) on delete cascade,
  kind        text not null check (kind in ('session', 'mcp')),
  expires_at  timestamptz not null,
  created_at  timestamptz not null default now()
);
create index tokens_user_idx on tokens (user_id);
