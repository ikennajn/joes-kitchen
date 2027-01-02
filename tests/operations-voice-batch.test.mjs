import test from 'node:test';
import assert from 'node:assert/strict';
import {localBatchCommand,voiceBatchConflict,batchLineCurrent,executeBatch} from '../operations/voice-batch.mjs';
import {voiceProposal,validateVoiceCommand,orderSnapshot} from '../operations/voice-workflow.mjs';
import {renderVoiceReview} from '../operations/voice-results.mjs';
import {demoData} from '../operations/demo.mjs';
const context=()=>({state:demoData('2027-01-04'),cycle:'2027-01-04',uuid:(()=>{let i=0;return ()=>String(++i)})()});
test('bulk counts are explicit, can count unknown and zero, and keep a single review',()=>{
 const ctx=context();ctx.state.inventory[0].current_qty=null;
 const cmd=localBatchCommand('count 0 lb rice and 3 lb chicken');
 assert.ok(validateVoiceCommand(cmd));const {proposal:r}=voiceProposal(cmd,ctx);
 assert.equal(r.lines.length,2);assert.equal(r.lines[0].before,null);assert.equal(r.lines[0].quantity,0);assert.equal(ctx.state.inventory[0].current_qty,null);
 assert.match(renderVoiceReview([r]),/Confirm 2 changes/);
 assert.match(renderVoiceReview([r]),/Unknown/);
 assert.ok(voiceBatchConflict(r,{type:'priced_purchase',itemId:'rice'}));
 assert.ok(voiceBatchConflict(r,{type:'purchase_batch',lines:[{itemId:'chicken'}]}));
 assert.equal(voiceBatchConflict(r,{type:'inventory',itemId:'goat'}),false);
 assert.ok(batchLineCurrent(r.lines[0],ctx.state,orderSnapshot));ctx.state.inventory[0].current_qty=0;assert.equal(batchLineCurrent(r.lines[0],ctx.state,orderSnapshot),false);
});
test('batch requests reject unknown units, duplicates, ambiguous matches, arbitrary fields and invalid quantities',()=>{
 const ctx=context();
 for(const input of ['count 2 kg rice and 3 lb chicken','count 2 lb rice and 3 lb rice','use 2 lb rice and 3 lb chicken','count 2 lb missing and 3 lb chicken'])assert.equal(voiceProposal(localBatchCommand(input),ctx).proposal,undefined);
 const cmd=localBatchCommand('count 2 lb rice and 3 lb chicken');
 assert.equal(validateVoiceCommand({...cmd,notes:'other'}),null);
 assert.equal(validateVoiceCommand({...cmd,changes:[{...cmd.changes[0],customer:'x'},cmd.changes[1]]}),null);
 assert.equal(validateVoiceCommand({...cmd,changes:[{...cmd.changes[0],quantity:-1},cmd.changes[1]]}),null);
 assert.equal(localBatchCommand('count 2 lb rice and chicken'),null);
 assert.equal(localBatchCommand('use 2 lb rice and 3 lb chicken for $12'),null);
});
test('selected order updates respect existing eligibility and detect overlapping Monday batch',()=>{
 const ctx=context();const cmd=localBatchCommand('mark #DEMO-02 and #DEMO-03 ready');
 assert.ok(validateVoiceCommand(cmd));const {proposal:r}=voiceProposal(cmd,ctx);
 assert.deepEqual(r.lines.map(x=>x.patch.workflow_status),['ready','ready']);
 assert.equal(ctx.state.orders[1].workflow_status,'confirmed');assert.ok(voiceBatchConflict(r,{type:'batch',orders:[{id:'b'}]}));
 assert.match(renderVoiceReview([r]),/No Shopify changes/i);
 ctx.state.orders[2].source_eligible=false;assert.equal(voiceProposal(cmd,ctx).proposal,undefined);
});
test('batch execution stops before writes if any line stale, and reports partial or uncertain outcome',async()=>{
 const lines=['Rice','Chicken','Peppers'].map(title=>({title})),writes=[];
 let r=await executeBatch(lines,async l=>l.title!=='Chicken',async l=>writes.push(l.title));
 assert.equal(r.stale,true);assert.equal(r.notAttempted,3);assert.deepEqual(writes,[]);
 r=await executeBatch(lines,async()=>true,async l=>{if(l.title==='Chicken')throw Error('network');writes.push(l.title)});
 assert.deepEqual(r,{saved:['Rice'],failed:'Chicken',notAttempted:1,uncertain:true});assert.deepEqual(writes,['Rice']);
 r=await executeBatch(lines,async(l,immediate)=>!immediate||l.title!=='Chicken',async()=>{});
 assert.deepEqual(r,{saved:['Rice'],failed:'Chicken',notAttempted:2,stale:true});
});
test('pre-write read is restricted to the individual stock or order record',async()=>{
 const {readVoiceBatchTarget}=await import('../operations/data.mjs');
 const queries=[],db={from(table){return {select(columns){return {eq(key,id){return {async maybeSingle(){queries.push({table,columns,key,id});return {data:{id},error:null}}}}}}}}};
 assert.deepEqual(await readVoiceBatchTarget(db,{itemId:'rice'}),{inventory:[{id:'rice'}],orders:[]});
 assert.deepEqual(await readVoiceBatchTarget(db,{orderId:'b'}),{inventory:[],orders:[{id:'b'}]});
 assert.deepEqual(queries,[{table:'inventory',columns:'id,current_qty,unit,updated_at',key:'id',id:'rice'},{table:'operations_orders',columns:'*',key:'id',id:'b'}]);
});
