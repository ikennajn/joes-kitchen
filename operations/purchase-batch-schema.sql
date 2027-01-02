-- One reviewed shopping trip: all measured lines, a single receipt and cost bases, one transaction.
begin;
create or replace function public.operations_record_purchase_batch(p_id uuid,p_lines jsonb,p_date date,p_store text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 h uuid:=public.current_household_id();
 i public.inventory%rowtype;
 b public.operations_cost_bases%rowtype;
 r public.session_receipts%rowtype;
 l record;
 v_store text:=coalesce(nullif(trim(p_store),''),'Other');
 v_unit text; v_packages numeric; v_total numeric:=0;
 v_count integer; v_receipt_lines jsonb:='[]'::jsonb; v_items jsonb:='[]'::jsonb;
 v_sorted jsonb; v_result jsonb; v_after numeric;
begin
 if h is null or auth.uid() is null or not exists(select 1 from public.household_members m where m.household_id=h and m.user_id=auth.uid() and m.role='owner') then raise exception 'Kitchen owner access required'; end if;
 if p_id is null or p_date is null or p_date>(now() at time zone 'America/Los_Angeles')::date or length(v_store)>120 or jsonb_typeof(p_lines) is distinct from 'array' then raise exception 'Invalid purchase facts'; end if;
 v_count:=jsonb_array_length(p_lines);
 if v_count<1 or v_count>20 then raise exception 'Shopping trip must contain 1 to 20 items'; end if;
 if exists(select 1 from jsonb_array_elements(p_lines) x where jsonb_typeof(x) is distinct from 'object' or not (x ?& array['item_id','quantity','unit','total','expected_qty','expected_version','expected_pack','expected_cost_version'])) then raise exception 'Incomplete purchase line'; end if;
 if (select count(distinct (x->>'item_id')::uuid) from jsonb_array_elements(p_lines) x)<>v_count then raise exception 'Duplicate or missing inventory item'; end if;
 select jsonb_agg(x order by (x->>'item_id')::uuid) into v_sorted from jsonb_array_elements(p_lines) x;
 -- Acquire all inventory rows in consistent order. A duplicate retry serializes with the first write.
 perform id from public.inventory where household_id=h and id in(select (x->>'item_id')::uuid from jsonb_array_elements(v_sorted) x) order by id for update;
 if (select count(*) from public.inventory where household_id=h and id in(select (x->>'item_id')::uuid from jsonb_array_elements(v_sorted) x))<>v_count then raise exception 'Inventory item not found'; end if;
 select * into r from public.session_receipts where household_id=h and id=p_id;
 if found then
  if r.status='confirmed' and r.is_manual and r.purchase_date=p_date and r.store_guess=v_store
   and r.review_items->0->>'operations_batch_id'=p_id::text
   and (select jsonb_agg(x->'operations_batch_input' order by (x->>'inventoryId')::uuid) from jsonb_array_elements(r.review_items) x)=v_sorted
  then return jsonb_build_object('receipt_id',p_id,'count',v_count,'total',r.total,'already_recorded',true); end if;
  raise exception 'Purchase reference already exists';
 end if;
 for l in select * from jsonb_to_recordset(v_sorted) as x(item_id uuid,quantity numeric,unit text,total numeric,expected_qty numeric,expected_version timestamptz,expected_pack numeric,expected_cost_version timestamptz) loop
  if l.quantity is null or l.quantity<0.000001 or l.quantity>1000000 or l.total is null or l.total<=0 or l.total>1000000 or l.total<>round(l.total,2) then raise exception 'Invalid purchase line'; end if;
  select * into i from public.inventory where household_id=h and id=l.item_id;
  if i.current_qty is distinct from l.expected_qty or i.updated_at is distinct from l.expected_version or coalesce(i.pack_size,1) is distinct from l.expected_pack or i.unit is distinct from l.unit then raise exception 'Inventory changed since review'; end if;
  select * into b from public.operations_cost_bases where household_id=h and inventory_item_id=i.id for update;
  if b.updated_at is distinct from l.expected_cost_version then raise exception 'Cost basis changed since review'; end if;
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

  v_packages:=round(l.quantity/coalesce(i.pack_size,1),10);
  if v_packages<=0 or v_packages*coalesce(i.pack_size,1)<>l.quantity then raise exception 'Recorded pack size cannot represent measured purchase'; end if;
  v_total:=v_total+l.total;
  v_receipt_lines:=v_receipt_lines||jsonb_build_array(jsonb_build_object('action','match','inventoryId',i.id,'qty',v_packages,'price',l.total/v_packages,'applyPrice',false,'operations_batch_id',p_id,'operations_batch_input',(select x from jsonb_array_elements(v_sorted) x where (x->>'item_id')::uuid=i.id),'measuredQuantity',l.quantity,'measuredUnit',l.unit,'costUnit',v_unit));
  -- Update each verified cost only after validation, and within the same receipt transaction.
  if b.id is null then insert into public.operations_cost_bases(household_id,inventory_item_id,package_quantity,package_unit,package_price,store) values(h,i.id,l.quantity,v_unit,l.total,v_store);
  else
   update public.operations_cost_bases set package_quantity=l.quantity,package_unit=v_unit,package_price=l.total,store=v_store,updated_at=clock_timestamp() where household_id=h and inventory_item_id=i.id and updated_at=l.expected_cost_version;
   if not found then raise exception 'Cost basis changed since review'; end if;
  end if;
 end loop;
 if v_total>1000000 then raise exception 'Combined purchase total is too large'; end if;
 insert into public.shopping_sessions(id,household_id,status,started_at,ended_at,notes_summary,total_spent,actual_total,item_count,receipt_count)
 values(p_id,h,'completed',now(),now(),'Operations manual shopping trip',v_total,v_total,v_count,1);
 insert into public.session_receipts(id,household_id,session_id,store_guess,total,purchase_date,status,is_manual,item_count,raw_items,review_items)
 values(p_id,h,p_id,v_store,v_total,p_date,'needs_review',true,v_count,'[]'::jsonb,v_receipt_lines);
 v_result:=public.confirm_receipt_review(p_id,v_receipt_lines);
 if (v_result->>'updated')::integer is distinct from v_count or jsonb_array_length(v_result->'purchase_ids') is distinct from v_count then raise exception 'Purchase verification failed'; end if;
 for l in select * from jsonb_to_recordset(v_sorted) as x(item_id uuid,quantity numeric,expected_qty numeric) loop
  select current_qty into v_after from public.inventory where household_id=h and id=l.item_id;
  if v_after is distinct from l.expected_qty+l.quantity then raise exception 'Purchase verification failed'; end if;
  v_items:=v_items||jsonb_build_array(jsonb_build_object('inventory_item_id',l.item_id,'quantity_after',v_after));
 end loop;
 return jsonb_build_object('receipt_id',p_id,'count',v_count,'total',v_total,'items',v_items,'already_recorded',false);
end;
$$;
revoke all on function public.operations_record_purchase_batch(uuid,jsonb,date,text) from public,anon,authenticated;
grant execute on function public.operations_record_purchase_batch(uuid,jsonb,date,text) to authenticated;
commit;
