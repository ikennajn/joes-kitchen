-- Add one owner-authorized atomic RPC; no additional ledger, table or historical data changes.
begin;
create or replace function public.operations_record_priced_purchase(
 p_id uuid,p_item_id uuid,p_quantity numeric,p_unit text,p_total numeric,p_date date,p_store text,
 p_expected_qty numeric,p_expected_version timestamptz,p_expected_pack numeric,p_expected_cost_version timestamptz
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 h uuid:=public.current_household_id();
 i public.inventory%rowtype;
 b public.operations_cost_bases%rowtype;
 r public.session_receipts%rowtype;
 v_store text:=coalesce(nullif(trim(p_store),''),'Other');
 v_unit text;
 v_packages numeric;
 v_result jsonb;
 v_line jsonb;
 v_before numeric;
 v_after numeric;
begin
 if h is null or auth.uid() is null or not exists(select 1 from public.household_members m where m.household_id=h and m.user_id=auth.uid() and m.role='owner') then raise exception 'Kitchen owner access required'; end if;
 if p_id is null or p_item_id is null or p_quantity is null or p_quantity<0.000001 or p_quantity>1000000
 or p_total is null or p_total<=0 or p_total>1000000 or p_total<>round(p_total,2)
 or p_date is null or p_date>(now() at time zone 'America/Los_Angeles')::date or length(v_store)>120 then raise exception 'Invalid purchase facts'; end if;
 select * into i from public.inventory where household_id=h and id=p_item_id for update;
 if not found then raise exception 'Inventory item not found'; end if;
 -- Same id is safe to retry, including after a lost network response. Never replay different input.
 select * into r from public.session_receipts where household_id=h and id=p_id;
 if found then
  if r.status='confirmed' and r.is_manual and r.review_items->0->>'operations_purchase_id'=p_id::text
    and r.review_items->0->>'inventoryId'=p_item_id::text and (r.review_items->0->>'measuredQuantity')::numeric=p_quantity
    and r.review_items->0->>'measuredUnit'=p_unit and r.total=p_total and r.purchase_date=p_date and r.store_guess=v_store
  then return jsonb_build_object('receipt_id',p_id,'inventory_item_id',p_item_id,'already_recorded',true); end if;
  raise exception 'Purchase reference already exists';
 end if;
 if i.current_qty is distinct from p_expected_qty or i.updated_at is distinct from p_expected_version
 or coalesce(i.pack_size,1) is distinct from p_expected_pack or i.unit is distinct from p_unit then raise exception 'Inventory changed since review'; end if;
 select * into b from public.operations_cost_bases where household_id=h and inventory_item_id=p_item_id for update;
 if b.updated_at is distinct from p_expected_cost_version then raise exception 'Cost basis changed since review'; end if;
 -- Only known measurement aliases, in the exact inventory unit; no cross-dimension inference.
 v_unit:=case lower(trim(i.unit))
  when 'gram' then 'g' when 'grams' then 'g' when 'kilogram' then 'kg' when 'kilograms' then 'kg'
  when 'pound' then 'lb' when 'pounds' then 'lb' when 'lbs' then 'lb'
  when 'ounce' then 'oz' when 'ounces' then 'oz' when 'milliliters' then 'ml' when 'millilitres' then 'ml'
  when 'liter' then 'l' when 'liters' then 'l' when 'litre' then 'l' when 'litres' then 'l'
  when 'cups' then 'cup' when 'tablespoon' then 'tbsp' when 'tablespoons' then 'tbsp'
  when 'teaspoon' then 'tsp' when 'teaspoons' then 'tsp' when 'quarts' then 'qt' when 'gallons' then 'gal'
  when 'pieces' then 'piece' when 'each' then 'piece' when 'ct' then 'piece' when 'count' then 'piece' when 'floz' then 'fl oz'
  else lower(trim(i.unit)) end;
 if v_unit not in ('g','kg','mg','lb','oz','ml','l','fl oz','cup','tbsp','tsp','qt','gal','piece') or coalesce(i.pack_size,1)<=0 then raise exception 'Verified measurement and valid pack size required'; end if;
 v_packages:=round(p_quantity/coalesce(i.pack_size,1),10);
 if v_packages<=0 or v_packages*coalesce(i.pack_size,1)<>p_quantity then raise exception 'Recorded pack size cannot represent measured purchase'; end if;
 v_before:=i.current_qty;
 -- A manual one-item receipt uses the same audited purchase history as scanning.
 -- No raw receipt alias or inventory catalog package price is overwritten.
 v_line:=jsonb_build_object('action','match','inventoryId',i.id,'qty',v_packages,'price',p_total/v_packages,'applyPrice',false,
 'operations_purchase_id',p_id,'measuredQuantity',p_quantity,'measuredUnit',p_unit);
 insert into public.shopping_sessions(id,household_id,status,started_at,ended_at,notes_summary,total_spent,actual_total,item_count,receipt_count)
 values(p_id,h,'completed',now(),now(),'Operations manual purchase',p_total,p_total,1,1);
 insert into public.session_receipts(id,household_id,session_id,store_guess,total,purchase_date,status,is_manual,item_count,raw_items,review_items)
 values(p_id,h,p_id,v_store,p_total,p_date,'needs_review',true,1,'[]'::jsonb,jsonb_build_array(v_line));
 v_result:=public.confirm_receipt_review(p_id,jsonb_build_array(v_line));
 select current_qty into v_after from public.inventory where household_id=h and id=i.id;
 if v_after is distinct from v_before+p_quantity or (v_result->>'updated')::integer is distinct from 1 or jsonb_array_length(v_result->'purchase_ids') is distinct from 1 then raise exception 'Purchase verification failed'; end if;
 if b.id is null then
  insert into public.operations_cost_bases(household_id,inventory_item_id,package_quantity,package_unit,package_price,store)
  values(h,i.id,p_quantity,v_unit,p_total,v_store);
 else
  update public.operations_cost_bases set package_quantity=p_quantity,package_unit=v_unit,package_price=p_total,store=v_store,updated_at=clock_timestamp()
  where household_id=h and inventory_item_id=i.id and updated_at=p_expected_cost_version;
  if not found then raise exception 'Cost basis changed since review'; end if;
 end if;
 return jsonb_build_object('receipt_id',p_id,'inventory_item_id',i.id,'quantity_before',v_before,'quantity_after',v_after,'total',p_total,'purchase_date',p_date,'already_recorded',false);
end;
$$;
revoke all on function public.operations_record_priced_purchase(uuid,uuid,numeric,text,numeric,date,text,numeric,timestamptz,numeric,timestamptz) from public,anon,authenticated;
grant execute on function public.operations_record_priced_purchase(uuid,uuid,numeric,text,numeric,date,text,numeric,timestamptz,numeric,timestamptz) to authenticated;
commit;
