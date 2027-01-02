import test from 'node:test';
import assert from 'node:assert/strict';
import {voiceProposal,validateVoiceCommand,orderSnapshot} from '../operations/voice-workflow.mjs';
import {demoData} from '../operations/demo.mjs';
import {recipeLibrary,productionSchedule} from '../operations/domain.mjs';
import {recordVoiceAdjustment,saveVoiceRecipeDraft} from '../operations/data.mjs';
const cycle='2027-01-04';
function context(){const state=demoData(cycle);let n=0;return {state,cycle,schedule:productionSchedule({cycle,today:'2027-01-01',...state}),shopping:[{i:{key:'rice|lb',name:'Rice',unit:'lb'},check:{quantity:1}}],uuid:()=> 'fake-'+(++n)};}
test('inventory proposals preserve delta vs total and validate actual recorded units',()=>{
 const c=context();
 let r=voiceProposal({intent:'inventory_adjust',mode:'purchase',name:'Rice',quantity:3,unit:'lb'},c).proposal;
 assert.equal(r.before,1);assert.equal(r.delta,3);assert.equal(c.state.inventory[0].current_qty,1);
 assert.equal(voiceProposal({intent:'inventory_adjust',mode:'use',name:'Rice',quantity:3,unit:'lb'},c).proposal,undefined);
 assert.equal(voiceProposal({intent:'inventory_adjust',mode:'purchase',name:'Rice',quantity:3,unit:'kg'},c).proposal,undefined);
 r=voiceProposal({intent:'inventory_adjust',mode:'waste',name:'Rice',quantity:.5,unit:'lb'},c).proposal;assert.equal(r.delta,-.5);
});
test('order lookup and status proposal excludes personal fields and source-ineligible records',()=>{
 const c=context();c.state.orders[0].notes='PRIVATE NAME AND NUMBER';
 const lookup=voiceProposal({intent:'order_lookup',name:'DEMO-01'},c);assert.match(lookup.message,/#DEMO-01/);assert.doesNotMatch(lookup.message,/PRIVATE/);
 const r=voiceProposal({intent:'order_update',name:'DEMO-01',status:'ready'},c).proposal;assert.deepEqual(r.patch,{workflow_status:'ready'});assert.equal(r.expected,orderSnapshot(c.state.orders[0]));assert.equal(c.state.orders[0].workflow_status,'confirmed');
 c.state.orders[0].source_eligible=false;assert.equal(voiceProposal({intent:'order_update',name:'DEMO-01',status:'ready'},c).proposal,undefined);
 assert.equal(validateVoiceCommand({intent:'order_update',name:'Customer Name',status:'ready'}),null);
});
test('external order captures only non-identifying fields and explicit valid date and quantities',()=>{
 const c=context(),a={intent:'order_create',date:cycle,source:'text',kind:'catering',confirmed:true,items:[{name:'Jollof rice',quantity:2,unit:'full tray'}]};
 const r=voiceProposal(a,c).proposal;assert.equal(r.row.lines[0].variant,'full tray');assert.equal(r.row.source,'text');assert.equal(r.row.confirmed,true);
 assert.equal(validateVoiceCommand({...a,name:'Customer Name'}),null);assert.equal(validateVoiceCommand({...a,date:'2027-02-30'}),null);
});
test('batch, checklist and shopping stock review are scoped to current plan',()=>{
 const c=context();assert.equal(voiceProposal({intent:'batch_ready'},c).proposal.orders.length,6);
 assert.equal(voiceProposal({intent:'batch_ready',date:'2027-01-11'},c).proposal,undefined);
 const t=c.schedule.tasks.find(t=>t.kind==='manual');
 assert.equal(voiceProposal({intent:'task_update',name:t.title,completed:true},c).proposal.key,t.key);
 assert.equal(voiceProposal({intent:'stock_check',name:'Rice',quantity:2,unit:'lb'},c).proposal.previous,1);
});
test('recipe dictation creates separate draft version, retains ingredient quantities and steps',()=>{
 const c=context(),a={intent:'recipe_draft',name:'Rasta pasta',quantity:10,unit:'portions',items:[{name:'Rice',quantity:2,unit:'lb'}],steps:['Cook according to recipe.']};
 const r=voiceProposal(a,c).proposal;assert.equal(r.isNew,false);assert.equal(r.recipeId,'rasta');assert.equal(r.versionNumber,1+Math.max(0,...c.state.versions.filter(v=>v.recipe_id==='rasta').map(v=>v.version_number||0)));assert.equal(r.ingredients[0].inventory_item_id,'rice');
 assert.equal(c.state.recipes.find(x=>x.id==='rasta').current_version_id,'v-rasta');
 assert.equal(validateVoiceCommand({...a,steps:[]}),null);
 c.state.versions.push({id:'draft',recipe_id:'rasta',status:'draft',notes:'[operations_voice_draft_v1]\n',version_number:2});
 assert.ok(recipeLibrary(c.state.recipes,c.state.versions).some(e=>e.id==='draft'&&e.mode==='reference'));
});
test('voice adjustment calls audited delta RPC, not direct stock update',async()=>{
 const p={id:'proposal',itemId:'rice',delta:-2,mode:'waste'};let called;
 const db={rpc:async(name,args)=>{called={name,args};return {data:{inventory_item_id:'rice',quantity_delta:-2,quantity_after:4,transaction_id:'txn'}}}};
 await recordVoiceAdjustment(db,p);assert.equal(called.name,'apply_inventory_adjustment');assert.equal(called.args.p_mode,'delta');assert.equal(called.args.p_transaction_type,'waste');assert.equal(called.args.p_quantity,-2);
 await assert.rejects(()=>recordVoiceAdjustment(db,{...p,delta:2}));
});
test('recipe persistence resumes a staged draft and never changes existing current version',async()=>{
 const c=context(),p=voiceProposal({intent:'recipe_draft',name:'Rasta pasta',quantity:10,unit:'portions',items:[{name:'Dry pasta',quantity:2,unit:'lb'}],steps:['Stir the sauce.']},c).proposal;
 const tables={recipes:[{id:'rasta',household_id:'house',name:'Rasta pasta',current_version_id:'v-rasta'}],recipe_versions:[],recipe_ingredients:[],recipe_processes:[],recipe_steps:[]};
 let fail=true;const calls=[];
 const db={from(table){let op='select',payload,filters=[];const q={select(){return q},eq(k,v){filters.push([k,v]);return q},is(k,v){filters.push([k,v]);return q},insert(v){op='insert';payload=v;return q},upsert(v,options){assert.equal(options.ignoreDuplicates,true);op='upsert';payload=v;return q},update(v){op='update';payload=v;return q},maybeSingle(){return execute(true)},single(){return execute(true)},then(resolve,reject){return execute(false).then(resolve,reject)}};async function execute(single){calls.push([table,op]);
 if(table==='recipe_steps'&&op==='upsert'&&fail){fail=false;return {error:{message:'simulated network failure'}};}
 const rows=tables[table];let result;
 if(op==='insert'||op==='upsert'){for(const x of Array.isArray(payload)?payload:[payload])if(!rows.some(r=>r.id===x.id))rows.push({...x,updated_at:'t0'});result=rows.filter(r=>(Array.isArray(payload)?payload:[payload]).some(x=>x.id===r.id));}
 else {result=rows.filter(r=>filters.every(([k,v])=>r[k]===v));if(op==='update')for(const r of result)Object.assign(r,payload);}
 return {data:single?result[0]||null:result,error:null};}return q;}};
 await assert.rejects(()=>saveVoiceRecipeDraft(db,p,'house'),/simulated network/);
 assert.match(tables.recipe_versions[0].notes,/operations_voice_pending/);assert.equal(tables.recipe_ingredients.length,1);
 await saveVoiceRecipeDraft(db,p,'house');
 assert.match(tables.recipe_versions[0].notes,/operations_voice_draft/);assert.equal(tables.recipe_ingredients.length,1);assert.equal(tables.recipe_steps.length,1);assert.equal(tables.recipes[0].current_version_id,'v-rasta');
 assert.equal(calls.filter(x=>x[0]==='recipes'&&x[1]==='update').length,0);
});

import {businessSummary,attentionItems,recipeChange,cateringQuote,orderRef} from '../operations/voice-insights.mjs';
import {publishVoiceRecipeDraft} from '../operations/data.mjs';
test('insights report observed demand, never invent revenue or missing weeks',()=>{
 const c=context();const x=businessSummary({...c,today:'2027-01-01',unmapped:3});
 assert.equal(x.plannedPortions,27);assert.equal(x.observedWeeks,0);assert.equal(x.averagePortionsPerObservedWeek,null);assert.equal(x.financialsAvailable,false);assert.match(attentionItems(x).join(' '),/3 recipe links/);
});
test('recipe correction preserves all source ingredients, process metadata and original publish pointer',()=>{
 const c=context(),v=c.state.versions.find(v=>v.id==='v-rasta');v.recipe_id='rasta';v.version_number=1;
 c.state.recipeProcesses=[{id:'method',recipe_version_id:v.id,name:'Sauce',position:0,notes:'Stir'}];
 c.state.recipeSteps=[{id:'step',recipe_version_id:v.id,process_id:'method',instruction:'Mix',position:0,temperature_value:160,temperature_unit:'f',expected_duration_seconds:60}];
 const r=recipeChange({intent:'recipe_ingredient_edit',name:'Rasta pasta',ingredient:'Dry pasta',quantity:4,unit:'lb'},c).proposal;
 assert.equal(r.ingredients.find(i=>i.ingredient_name==='Dry pasta').quantity,4);assert.equal(r.steps[0].temperature_value,160);assert.equal(r.processes[0].notes,'Stir');assert.equal(r.steps[0].process_id,r.processes[0].id);assert.equal(c.state.recipes.find(x=>x.id==='rasta').current_version_id,'v-rasta');
 assert.equal(recipeChange({intent:'recipe_ingredient_edit',name:'Rasta pasta',ingredient:'Dry pasta',quantity:4,unit:'kg'},c).proposal,undefined);
 assert.equal(recipeChange({intent:'recipe_publish',name:'Rasta pasta'},c).proposal,undefined);
 v.status='draft';v.notes='[operations_voice_draft_v1]\n';
 const publish=recipeChange({intent:'recipe_publish',name:'Rasta pasta'},c).proposal;assert.equal(publish.versionId,v.id);assert.equal(publish.expectedCurrent,v.id);
});
test('publication stages reviewed version then moves active pointer, retaining old version',async()=>{
 const rows={recipes:[{id:'r',household_id:'h',current_version_id:'old',status:'published'}],recipe_versions:[{id:'old',status:'published'},{id:'v',recipe_id:'r',household_id:'h',status:'draft',notes:'[operations_voice_draft_v1]\n',updated_at:'t'}]};const log=[];
 const db={from(table){let f=[],patch;const q={select(){return q},eq(k,v){f.push([k,v]);return q},is(k,v){f.push([k,v]);return q},update(x){patch=x;return q},async single(){const row=rows[table].find(x=>f.every(([k,v])=>x[k]===v));if(!row)return {error:{message:'stale'}};if(patch){log.push(table);Object.assign(row,patch);}return {data:{...row}};}};return q;}};
 await publishVoiceRecipeDraft(db,{recipeId:'r',versionId:'v',expectedCurrent:'old'},'h');
 assert.deepEqual(log,['recipe_versions','recipes']);assert.equal(rows.recipes[0].current_version_id,'v');assert.equal(rows.recipe_versions[0].status,'published');
 await assert.rejects(()=>publishVoiceRecipeDraft(db,{recipeId:'r',versionId:'v',expectedCurrent:'old'},'h'),/changed/);
});
test('quote uses explicitly entered unit prices in integer cents and rejects unknown prices',()=>{
 const a={intent:'quote_draft',items:[{name:'Jollof',unit:'full tray',quantity:2,unit_price:110.25},{name:'Chicken',unit:'tray',quantity:1,unit_price:95}]};
 assert.ok(validateVoiceCommand(a));const q=cateringQuote(a);assert.equal(q.totalCents,31550);assert.match(q.text,/\$315.50/);assert.match(q.text,/Taxes, delivery/);assert.equal(validateVoiceCommand({...a,items:[{name:'Jollof',quantity:2,unit:'tray'}]}),null);
});
test('customer message proposal exposes no contact info; external order has anonymous reference',()=>{
 const c=context();c.state.orders[0].notes='Private recipient and contact';const r=voiceProposal({intent:'customer_update',name:'DEMO-01'},c);assert.equal(r.customerOrder,'a');assert.doesNotMatch(r.message,/Private/);
 const o={id:'12345678-0000-4000-8000-000000000000',source:'text',label:'Private customer'};assert.equal(orderRef(o),'#EXT-12345678');
});
