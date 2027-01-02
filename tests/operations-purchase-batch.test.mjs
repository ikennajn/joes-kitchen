import test from 'node:test';
import assert from 'node:assert/strict';
import {purchaseBatchProposal,localPurchaseDraftCommand} from '../operations/purchase-batch.mjs';
import {purchaseProposal} from '../operations/purchase.mjs';
import {validateVoiceCommand} from '../operations/voice-workflow.mjs';
import {renderVoiceReview} from '../operations/voice-results.mjs';
import {recordPurchaseBatch} from '../operations/data.mjs';
const today='2027-01-02',state={inventory:[{id:'rice',name:'Rice',current_qty:1,unit:'lb',pack_size:1,updated_at:'v'},{id:'chicken',name:'Chicken',current_qty:5,unit:'lb',pack_size:1,updated_at:'c'},{id:'peppers',name:'Bell peppers',current_qty:2,unit:'lb',pack_size:1,updated_at:'p'}],costBases:[]};
const ctx={state,today,uuid:()=>crypto.randomUUID()};
const a={intent:'purchase_batch',items:[{name:'Rice',quantity:25,unit:'lb',total_price:40},{name:'Chicken',quantity:5,unit:'lb',total_price:15}],store:'Costco'};
test('batch compiles one trip with two measured lines and exact cents, no mutations',()=>{
 const original=JSON.stringify(state),r=purchaseBatchProposal(a,ctx).proposal;
 assert.equal(r.lines.length,2);assert.equal(r.total,55);assert.equal(r.store,'Costco');assert.equal(r.lines[0].before,1);
 assert.match(renderVoiceReview([r]),/Confirm shopping trip/);assert.match(renderVoiceReview([r]),/\$55.00/);assert.match(renderVoiceReview([r]),/Ingredient cost changes/);
 assert.equal(JSON.stringify(state),original);
});
test('follow-up modifies one pending draft and keeps same reference',()=>{
 let r=purchaseBatchProposal(a,ctx).proposal;
 const id=r.id;r=purchaseBatchProposal({intent:'purchase_add',items:[{name:'Bell peppers',quantity:2,unit:'lb',total_price:7}]},ctx,r).proposal;
 assert.equal(r.total,62);assert.equal(r.id,id);assert.equal(r.lines.length,3);
 r=purchaseBatchProposal({intent:'purchase_correct',name:'Rice',price:38},ctx,r).proposal;
 assert.equal(r.total,60);assert.equal(r.id,id);
 r=purchaseBatchProposal({intent:'purchase_remove',name:'Chicken'},ctx,r).proposal;assert.equal(r.total,45);assert.equal(r.lines.length,2);
 assert.match(purchaseBatchProposal({intent:'purchase_correct',price:20},ctx,r).message,/exact item/);
 assert.match(purchaseBatchProposal({intent:'purchase_add',store:'Other',items:a.items},ctx,r).message,/separate trip/);
 assert.match(purchaseBatchProposal({intent:'purchase_correct',name:'Rice',price:10},ctx,{...r,attempted:true}).message,/may already be saved/);
});
test('single purchase can become trip; duplicates, ambiguous quantities and prices rejected',()=>{
 const one=purchaseProposal({name:'Rice',quantity:25,unit:'lb',price:40},ctx).proposal;
 const r=purchaseBatchProposal({intent:'purchase_add',items:[a.items[1]]},ctx,one).proposal;assert.equal(r.id,one.id);assert.equal(r.total,55);
 assert.match(purchaseBatchProposal({intent:'purchase_add',items:[a.items[0]]},ctx,r).message,/already includes/);
 for(const bad of [{...a,items:[{name:'Rice',quantity:25,unit:'lb'}]},{...a,items:[{...a.items[0],total_price:3.555}]},{...a,items:[{...a.items[0],unit_price:1.5}]},{intent:'purchase_correct',name:'Rice',quantity:0}])assert.equal(validateVoiceCommand(bad),null);
 assert.ok(validateVoiceCommand(a));
});
test('natural language fast paths support trip, addition, correction and review',()=>{
 const parsed=localPurchaseDraftCommand('I bought 25 lb rice for $40 and 5 lb chicken for $15 from Costco');
 assert.equal(parsed.intent,'purchase_batch');assert.equal(parsed.items.length,2);assert.equal(parsed.store,'Costco');
 assert.deepEqual(localPurchaseDraftCommand('and 2 lb bell peppers for $7'),{intent:'purchase_add',items:[{name:'bell peppers',quantity:2,unit:'lb',total_price:7}]});
 assert.deepEqual(localPurchaseDraftCommand('actually rice was $38'),{intent:'purchase_correct',name:'rice',price:38});
 assert.deepEqual(localPurchaseDraftCommand('review my shopping trip'),{intent:'purchase_review'});
});
test('batch sends one RPC with per-line snapshots and verifies every returned balance',async()=>{
 const r=purchaseBatchProposal(a,ctx).proposal;let calls=0;
 const answer={receipt_id:r.id,count:2,total:55,items:[{inventory_item_id:'rice',quantity_after:26},{inventory_item_id:'chicken',quantity_after:10}]};
 await recordPurchaseBatch({rpc(name,args){calls++;assert.equal(name,'operations_record_purchase_batch');assert.equal(args.p_lines.length,2);return Promise.resolve({data:answer,error:null});}},r);assert.equal(calls,1);
 await assert.rejects(()=>recordPurchaseBatch({rpc:()=>Promise.resolve({data:{...answer,items:[answer.items[0]]},error:null})},r),/not be verified/);
 await recordPurchaseBatch({rpc:()=>Promise.resolve({data:{receipt_id:r.id,count:2,total:55,already_recorded:true},error:null})},r);
});
