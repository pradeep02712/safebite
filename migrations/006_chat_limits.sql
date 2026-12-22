-- Limits the user stated in this conversation, such as {"max_total": 300}. They hold until changed, lifted or ordered.
alter table chats add column limits jsonb not null default '{}';
