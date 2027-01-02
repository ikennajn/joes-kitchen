import test from 'node:test';
import assert from 'node:assert/strict';
import {assistantRead,assistantWrite,localAssistantCommand,readIntents,writeIntents} from '../operations/assistant-extensions.mjs';
import {voiceIntents,validateVoiceCommand} from '../operations/voice-workflow.mjs';
import {renderVoiceResult,renderVoiceReview} from '../operations/voice-results.mjs';
import {paymentSnapshot} from '../operations/business.mjs';
import {createRequire} from 'node:module';
const handler=createRequire(import.meta.url)('../api/operations-voice.js');
const today='2027-01-02',state={inventory:[{id:'rice',name:'Rice',current_qty:1,unit:'lb',par_level:3,updated_at:'t'}],recipes:[{id:'r',name:'Jollof',current_version_id:'v'}],versions:[{id:'v',recipe_id:'r',status:'published',yield_quantity:4,yield_unit:'portions'}],ingredients:[{id:'i',recipe_version_id:'v',ingredient_name:'Rice',inventory_item_id:'rice',quantity:2,unit:'lb'}],costBases:[{inventory_item_id:'rice',package_quantity:10,package_unit:'lb',package_price:20}],orders:[{id:'a',source:'shopify',label:'#100',kind:'catering',confirmed:true,date_override:'2027-01-04',workflow_status:'confirmed',source_eligible:true,lines:[]},{id:'12345678-1234-1234-1234-123456789012',source:'text',label:'PRIVATE CUSTOMER NAME',kind:'meal_prep',confirmed:true,date_override:'2027-01-04',workflow_status:'confirmed',source_eligible:true,lines:[]}],links:[],costLinks:[],cateringQuotes:[]};
const context={state,today,cycle:'2027-01-04'};
test('extended read modules and write intents are allowlisted',()=>{
 for(const i of [...readIntents,...writeIntents])assert.ok(voiceIntents.includes(i));
 assert.equal(validateVoiceCommand({intent:'set_package_cost',name:'Rice',quantity:10,unit:'lb',price:0}),null);
 assert.equal(validateVoiceCommand({intent:'set_restock_target',name:'Rice',quantity:-1,unit:'lb'}),null);
 assert.equal(validateVoiceCommand({intent:'order_list',days:99}),null);
 assert.deepEqual(localAssistantCommand('Financials last 7 days'),{intent:'financials',days:7});
});
test('recipe cost scales verified package basis and distinguishes missing costs',()=>{
 const a={intent:'recipe_cost',name:'Jollof',quantity:8,unit:'portions'};
 let r=assistantRead(a,context);assert.match(r.text,/Ingredient cost: \$8.00/);assert.match(r.text,/Missing costs: 0/);
 r=assistantRead(a,{...context,state:{...state,costBases:[]}});assert.match(r.text,/Incomplete cost/);assert.match(r.text,/Missing costs: 1/);
 assert.match(renderVoiceResult(r),/data-result-module="report"/);
});
test('order lists only safe references and respect filters',()=>{
 let r=assistantRead({intent:'order_list'},context);assert.match(r.text,/#EXT-12345678/);assert.doesNotMatch(JSON.stringify(r),/PRIVATE CUSTOMER NAME/);
 r=assistantRead({intent:'order_list',kind:'catering'},context);assert.match(r.text,/Order groups: 1/);assert.match(r.text,/#100/);assert.doesNotMatch(r.text,/EXT-/);
});
test('financials use received payments and distinguish unavailable data',()=>{
 const finance=paymentSnapshot([{id:'1',createdAt:'2027-01-02T15:00:00Z',netPaymentSet:{shopMoney:{currencyCode:'USD',amount:'49.75'}},lineItems:{nodes:[]}}],'USD',today);
 let r=assistantRead({intent:'financials',days:7},{...context,finance,receipts:[]});assert.match(r.text,/Shopify net payments: \$49.75/);assert.match(r.text,/not profit/);
 r=assistantRead({intent:'financials'},context);assert.match(r.text,/Shopify net payments: Unavailable/);
});
test('inventory proposals do not mutate and show reviewed package/target amounts',()=>{
 const before=JSON.stringify(state);
 let r=assistantWrite({intent:'set_restock_target',name:'Rice',quantity:5,unit:'lb'},context);assert.equal(r.proposal.before,3);assert.match(renderVoiceReview([r.proposal]),/5 lb/);
 r=assistantWrite({intent:'set_package_cost',name:'Rice',quantity:25,unit:'lb',price:40},context);assert.match(renderVoiceReview([r.proposal]),/\$40.00/);assert.equal(r.proposal.previous.package_price,20);assert.equal(JSON.stringify(state),before);
 assert.match(assistantWrite({intent:'set_restock_target',name:'Rice',quantity:5,unit:'kg'},context).message,/recorded stock unit/);
});
test('typed routing is owner only, sends no records, validates provider tool arguments',async()=>{
 const old=global.fetch,key=process.env.OPENAI_API_KEY;process.env.OPENAI_API_KEY='test-key';
 let providerCalls=0;
 global.fetch=async(url,opt)=>{
  if(url.includes('/auth/v1/user'))return {ok:true,json:async()=>({id:'typed-owner'})};
  if(url.includes('/household_members'))return {ok:true,json:async()=>[{household_id:'bfaa0845-3c7e-46d6-99e0-52a9244384ae'}]};
  assert.equal(url,'https://api.openai.com/v1/responses');providerCalls++;const b=JSON.parse(opt.body);assert.equal(b.store,false);assert.equal(b.input,'How are my sales?');assert.ok(b.tools[0].parameters.properties.intent.enum.includes('financials'));assert.doesNotMatch(opt.body,/typed-owner|PRIVATE CUSTOMER NAME|session-token/);
  return {ok:true,json:async()=>({output:[{type:'function_call',name:'kitchen_query',arguments:JSON.stringify({intent:'financials',days:7})}]})};
 };
 const res=()=>({setHeader(){},status(code){this.code=code;return this},json(body){this.body=body;return this}});
 try{const req={method:'POST',headers:{authorization:'Bearer session-token'},body:{command:'How are my sales?',today,cycle:context.cycle}};let r=res();await handler({...req,headers:{}},r);assert.equal(r.code,403);assert.equal(providerCalls,0);r=res();await handler(req,r);assert.equal(r.code,200);assert.deepEqual(r.body,{command:{intent:'financials',days:7}});assert.equal(providerCalls,1);}finally{global.fetch=old;if(key===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=key;}
});
