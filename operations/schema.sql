-- Applied as operations_v1_additive_tables on 2027-01-01 after local PostgreSQL 17 validation.
-- Extends existing household boundary, never changes old schema or inventory balances.
begin;
create table public.operations_orders (
 id uuid primary key default gen_random_uuid(), household_id uuid not null default public.current_household_id() references public.households(id),
 source text not null check (source in ('shopify','text','phone','other')),
 source_key text not null check (btrim(source_key)<>''), label text not null check (btrim(label)<>''),
 kind text not null check (kind in ('meal_prep','catering','unclassified')),
 assigned_date date, date_override date, source_created_at timestamptz, source_updated_at timestamptz,
 source_state text, source_eligible boolean not null default true, confirmed boolean not null default false,
 workflow_status text not null default 'confirmed' check(workflow_status in ('confirmed','preparing','ready','out_for_delivery','delivered','cancelled')),
 lines jsonb not null default '[]'::jsonb check(jsonb_typeof(lines)='array'), notes text,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique (household_id, source_key)
);
create index operations_orders_household_assigned on public.operations_orders(household_id, assigned_date);
create index operations_orders_household_override on public.operations_orders(household_id, date_override);
create table public.operations_recipe_links (
 id uuid primary key default gen_random_uuid(), household_id uuid not null default public.current_household_id() references public.households(id),
 line_key text not null check(btrim(line_key)<>''), recipe_id uuid not null,
 yield_units_per_order_unit numeric not null check(yield_units_per_order_unit>0),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(household_id,line_key), foreign key(household_id,recipe_id) references public.recipes(household_id,id) on delete cascade
);
create index operations_links_household_recipe on public.operations_recipe_links(household_id,recipe_id);
create table public.operations_stock_checks (
 id uuid primary key default gen_random_uuid(), household_id uuid not null default public.current_household_id() references public.households(id),
 plan_date date not null, ingredient_key text not null, quantity numeric not null check(quantity>=0),
 checked_at timestamptz not null default now(), unique(household_id,plan_date,ingredient_key)
);
create table public.operations_tasks (
 id uuid primary key default gen_random_uuid(), household_id uuid not null default public.current_household_id() references public.households(id),
 cycle_date date not null, task_key text not null, completed boolean not null default false, updated_at timestamptz not null default now(), unique(household_id,cycle_date,task_key)
);
do $$ declare t text; begin foreach t in array array['operations_orders','operations_recipe_links','operations_stock_checks','operations_tasks'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('revoke all on table public.%I from public, anon, authenticated',t);
 execute format('grant select, insert, update, delete on table public.%I to authenticated',t);
 execute format('create policy %I on public.%I for all to authenticated using (household_id = (select public.current_household_id())) with check (household_id = (select public.current_household_id()))',t||'_household',t);
end loop; end $$;
commit;
