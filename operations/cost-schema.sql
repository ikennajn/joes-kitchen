-- Additive costing metadata only. Existing inventory, recipes, purchase logs unchanged.
begin;
create table public.operations_cost_bases (
 id uuid primary key default gen_random_uuid(),
 household_id uuid not null default public.current_household_id() references public.households(id),
 inventory_item_id uuid not null,
 package_quantity numeric not null check(package_quantity>0 and package_quantity<=1000000000),
 package_unit text not null check(package_unit in ('g','kg','mg','lb','oz','ml','l','fl oz','cup','tbsp','tsp','qt','gal','piece')),
 package_price numeric not null check(package_price>0 and package_price<=100000000),
 store text not null default '' check(length(store)<=120),
 updated_at timestamptz not null default now(),
 unique(household_id,inventory_item_id),
 foreign key(household_id,inventory_item_id) references public.inventory(household_id,id) on delete cascade
);
create table public.operations_ingredient_cost_links (
 id uuid primary key default gen_random_uuid(),
 household_id uuid not null default public.current_household_id() references public.households(id),
 recipe_ingredient_id uuid not null,
 inventory_item_id uuid not null,
 updated_at timestamptz not null default now(),
 unique(household_id,recipe_ingredient_id),
 foreign key(household_id,recipe_ingredient_id) references public.recipe_ingredients(household_id,id) on delete cascade,
 foreign key(household_id,inventory_item_id) references public.inventory(household_id,id) on delete cascade
);
create index operations_cost_links_inventory on public.operations_ingredient_cost_links(household_id,inventory_item_id);
do $$ declare t text; begin foreach t in array array['operations_cost_bases','operations_ingredient_cost_links'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('revoke all on table public.%I from public, anon, authenticated',t);
 execute format('grant select, insert, update, delete on public.%I to authenticated',t);
 execute format('create policy %I on public.%I for all to authenticated using (household_id = (select public.current_household_id())) with check (household_id = (select public.current_household_id()))',t||'_household',t);
end loop; end $$;
commit;
