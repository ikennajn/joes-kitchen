import test from 'node:test';
import assert from 'node:assert/strict';
import {purchaseProposal,localPurchaseCommand} from '../operations/purchase.mjs';
import {validateVoiceCommand} from '../operations/voice-workflow.mjs';
import {renderVoiceReview} from '../operations/voice-results.mjs';
import {recordPricedPurchase} from '../operations/data.mjs';
const today='2027-01-02',state={inventory:[{id:'rice',name:'Rice',current_qty:1,unit:'lb',pack_size:1,updated_at:'v'}],costBases:[{inventory_item_id:'rice',package_quantity:10,package_unit:'lb',package_price:20,updated_at:'b'}]};
const request={intent:'priced_purchase',name:'Rice',quantity:25,unit:'lb',price:40,store:'Costco'};
const ctx={state,today,uuid:()=> 'purchase-id'};
test('priced purchase builds one non-mutating review for stock, spend and cost',()=>{
 const before=JSON.stringify(state),r=purchaseProposal(request,ctx).proposal;
 assert.equal(r.before,1);assert.equal(r.quantity,25);assert.equal(r.total,40);assert.equal(r.basis.package_quantity,25);assert.equal(r.basis.package_price,40);assert.equal(r.previous.updated_at,'b');assert.equal(r.date,today);
 const html=renderVoiceReview([r]);assert.match(html,/Confirm purchase/);assert.match(html,/26 lb/);assert.match(html,/Recorded purchase expense/);assert.match(html,/New ingredient cost/);assert.equal(JSON.stringify(state),before);
});
test('purchase requires measured matching unit, explicit price, date and unique item',()=>{
 for(const a of [{...request,price:0},{...request,quantity:0},{...request,price:1.505},{...request,store:'a'.repeat(121)},{...request,customer:'X'}])assert.equal(validateVoiceCommand(a),null);
 assert.ok(validateVoiceCommand(request));
 assert.match(purchaseProposal({...request,unit:'kg'},ctx).message,/recorded stock unit/);
 assert.match(purchaseProposal({...request,date:'2027-01-03'},ctx).message,/date/);
 assert.match(purchaseProposal({...request,name:'Missing'},ctx).message,/No matching/);
 assert.deepEqual(localPurchaseCommand('I bought 25 lb rice for $40 from Costco'),{...request,name:'rice'});
});
test('purchase uses one idempotent RPC and verifies response',async()=>{
 const p=purchaseProposal(request,ctx).proposal;let calls=0;
 const db={rpc(name,args){calls++;assert.equal(name,'operations_record_priced_purchase');assert.equal(args.p_id,p.id);assert.equal(args.p_expected_version,'v');assert.equal(args.p_expected_cost_version,'b');return Promise.resolve({data:{receipt_id:p.id,inventory_item_id:p.itemId,quantity_after:26,total:40},error:null});}};
 await recordPricedPurchase(db,p);assert.equal(calls,1);
 await assert.rejects(()=>recordPricedPurchase({rpc:()=>Promise.resolve({data:{receipt_id:p.id,inventory_item_id:p.itemId,quantity_after:2,total:40},error:null})},p));
 await recordPricedPurchase({rpc:()=>Promise.resolve({data:{receipt_id:p.id,inventory_item_id:p.itemId,already_recorded:true},error:null})},p);
});
