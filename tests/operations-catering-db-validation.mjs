import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const {PGlite}=await import(process.argv[2]||'@electric-sql/pglite');const db=new PGlite();
const [a,b,ua,ub,oa,ob,meal]=Array.from({length:7},(_,i)=>'00000000-0000-4000-8000-00000000000'+(i+1));
try{
 await db.exec(`create role anon;create role authenticated;create schema auth;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 grant usage on schema auth,public to anon,authenticated;
 create table households(id uuid primary key);
 create table household_members(household_id uuid references households,user_id uuid,primary key(household_id,user_id));
 alter table household_members enable row level security;grant select on household_members to authenticated;
 create policy self on household_members for select to authenticated using(user_id=(select auth.uid()));
 create function public.current_household_id() returns uuid language sql stable set search_path='' as $$select household_id from public.household_members where user_id=(select auth.uid()) limit 1$$;
 create table operations_orders(id uuid primary key,household_id uuid not null references households,kind text not null,workflow_status text not null);
 alter table operations_orders enable row level security;grant select on operations_orders to authenticated;
 create policy member on operations_orders for select to authenticated using(household_id=(select public.current_household_id()));
 insert into households values ('${a}'),('${b}');insert into household_members values ('${a}','${ua}'),('${b}','${ub}');
 insert into operations_orders values ('${oa}','${a}','catering','confirmed'),('${ob}','${b}','catering','confirmed'),('${meal}','${a}','meal_prep','confirmed');`);
 await db.exec(await readFile(new URL('../operations/catering-schema.sql',import.meta.url),'utf8'));
 const role=async u=>db.exec("reset role;set role authenticated;select set_config('request.jwt.claim.sub','"+u+"',false)");
 const insert=id=>db.query("insert into operations_catering_quotes(order_id,order_signature,inputs,snapshot) values ($1,'test','{}','{}')",[id]);
 await role(ua);await insert(oa);await assert.rejects(()=>insert(ob));await assert.rejects(()=>insert(meal));await assert.rejects(()=>insert(oa));await assert.rejects(()=>db.query("update operations_catering_quotes set order_id=$1",[ob]));await assert.rejects(()=>db.query("update operations_catering_quotes set household_id=$1",[b]));await assert.rejects(()=>db.query("update operations_catering_quotes set inputs='[]'"));
 await db.query("update operations_catering_quotes set inputs='{"+'"test":true'+"}'");await role(ub);assert.equal((await db.query('select * from operations_catering_quotes')).rows.length,0);assert.equal((await db.query("update operations_catering_quotes set order_signature='wrong' returning id")).rows.length,0);await insert(ob);
 await db.exec('reset role;set role anon');await assert.rejects(()=>db.query('select * from operations_catering_quotes'));await role('');assert.equal((await db.query('select * from operations_catering_quotes')).rows.length,0);await assert.rejects(()=>insert(oa));
 await db.exec('reset role');assert.equal((await db.query('select count(*)::int n from operations_orders')).rows[0].n,3);console.log('Catering quote isolation, invalid payload, cross-household, meal prep, duplicate, anonymous and null-claim checks passed on '+(await db.query('select version()')).rows[0].version);
}finally{await db.close();}
