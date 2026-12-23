-- Limits from the latest searches, such as {"max_price": 300}. A preview mentions a dish that breaks one. Cleared with the cart.
alter table carts add column search_limits jsonb not null default '{}';
