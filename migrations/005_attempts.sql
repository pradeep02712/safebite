-- Rate limits and "one message at a time". Kept here because the app may run as several copies that share no memory.
create table attempts (
  -- A hash, so no email or network address is stored for this.
  key       text primary key,
  count     int not null,
  reset_at  timestamptz not null
);
create index attempts_reset_at_idx on attempts (reset_at);
