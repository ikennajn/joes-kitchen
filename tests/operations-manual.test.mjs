import test from 'node:test';
import assert from 'node:assert/strict';
import {externalBooking,fulfillmentOrders,packingRows,manualAdjustment,manualRecipeProposal} from '../operations/manual.mjs';
import {demoData} from '../operations/demo.mjs';
import {recordStockAdjustment} from '../operations/data.mjs';
import {mealCycle,ingredientPlan,aggregateLines} from '../operations/domain.mjs';
const monday='2027-01-04',state=()=>demoData(monday),id=()=>crypto.randomUUID();
test('text meal prep booking uses exact menu mapping and participates in production; catering units never mix',()=>{
 const s=state(),base={label:'External',date:monday,source:'text',confirmed:true,items:[{title:'Jollof Rice Plate',variant:'Chicken',quantity:'2'}]};
 const o=externalBooking({...base,kind:'meal_prep'},s.orders,id);
 assert.equal(o.lines[0].unit,'portion');assert.equal(o.lines[0].key,'jollof');assert.equal(mealCycle([...s.orders,o],monday).length,7);
 const c=externalBooking({...base,kind:'catering'},s.orders,id);assert.equal(c.lines[0].unit,'order unit');assert.notEqual(c.lines[0].key,'jollof');
 assert.throws(()=>externalBooking({...base,kind:'meal_prep',items:[]},s.orders,id),/at least one/);
 assert.throws(()=>externalBooking({...base,kind:'meal_prep',items:[{title:'Rice',quantity:0}]},s.orders,id),/positive whole/);
 assert.throws(()=>externalBooking({...base,kind:'meal_prep',date:'2027-02-31'},s.orders,id),/valid fulfillment/);
});
test('catering horizon includes overdue open bookings, not past delivered or unconfirmed; packing check is scoped to line and date',()=>{
 const s=state(),c=s.orders.at(-1),old={...c,id:'old',assigned_date:'2026-12-31'},done={...old,id:'done',workflow_status:'delivered'},draft={...c,id:'draft',confirmed:false};
 assert.deepEqual(fulfillmentOrders([...s.orders,old,done,draft],'catering',monday,'2027-01-02').map(x=>x.id),['old','g']);
 const [r]=packingRows(c,[]);assert.equal(r.done,false);
 const saved=[{cycle_date:r.date,task_key:r.key,completed:true}];assert.equal(packingRows(c,saved)[0].done,true);
 assert.equal(packingRows({...c,lines:[{...c.lines[0],quantity:2}]},saved)[0].done,false);
 assert.equal(packingRows({...c,date_override:'2027-01-10'},saved)[0].done,false);
});
test('manual stock delta validates recorded units, rejects unknown/negative outcomes, and uses audited RPC with manual provenance',async()=>{
 const i=state().inventory[0];const r=manualAdjustment(i,'purchase',2,id);assert.equal(r.after,3);assert.equal(r.delta,2);
 assert.throws(()=>manualAdjustment(i,'use',2,id),/Not enough/);assert.throws(()=>manualAdjustment({...i,current_qty:null},'purchase',1,id),/physical count/);
 let args;await recordStockAdjustment({rpc:async(name,a)=>{args=a;assert.equal(name,'apply_inventory_adjustment');return {data:{inventory_item_id:i.id,quantity_delta:2,quantity_after:3,transaction_id:'txn'}};}},r);
 assert.equal(args.p_metadata.source,'operations_manual');assert.equal(args.p_mode,'delta');assert.equal(args.p_quantity,2);
});
test('manual recipe validates complete measured draft, uses existing inventory match, never publishes automatically',()=>{
 const s=state(),input={name:'New rice',quantity:'4',unit:'portions',items:[{name:'Rice',quantity:'2',unit:'lb'}],method:'Wash rice\nCook rice'};
 const r=manualRecipeProposal(input,s,id);assert.equal(r.type,'recipe_draft');assert.equal(r.isNew,true);assert.equal(r.ingredients[0].inventory_item_id,'rice');assert.equal(r.steps.length,2);assert.equal(s.recipes.length,3);
 assert.throws(()=>manualRecipeProposal({...input,name:'Rasta pasta'},s,id),/already exists/);
 assert.throws(()=>manualRecipeProposal({...input,method:''},s,id),/complete ingredients/);
});
