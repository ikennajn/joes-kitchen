-- Additive per-order quote draft, separate from orders and stock.
begin;
create table public.operations_catering_quotes (
 id uuid primary key default gen_random_uuid(),
 household_id uuid not null default public.current_household_id() references public.households(id),
 order_id uuid not null references public.operations_orders(id) on delete cascade,
 order_signature text not null check(length(order_signature) between 1 and 100000),
 inputs jsonb not null check(jsonb_typeof(inputs)='object' and octet_length(inputs::text)<=100000),
 snapshot jsonb not null check(jsonb_typeof(snapshot)='object' and octet_length(snapshot::text)<=200000),
 updated_at timestamptz not null default now(),
 unique(household_id,order_id)
);
create index operations_catering_quotes_order on public.operations_catering_quotes(order_id);
alter table public.operations_catering_quotes enable row level security;
revoke all on public.operations_catering_quotes from public, anon, authenticated;
grant select,insert,update on public.operations_catering_quotes to authenticated;
create policy catering_quotes_household on public.operations_catering_quotes for all to authenticated
using (household_id=(select public.current_household_id()) and exists(select 1 from public.operations_orders o where o.id=order_id and o.household_id=operations_catering_quotes.household_id))
with check (household_id=(select public.current_household_id()) and exists(select 1 from public.operations_orders o where o.id=order_id and o.household_id=operations_catering_quotes.household_id and o.kind='catering' and o.workflow_status<>'cancelled'));
commit;
