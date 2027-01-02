// Voice command validation and deterministic proposals. No I/O here.
import * as p from './domain.mjs';
import {cycleSections,isMondayDate} from './cycle-assistant.mjs';
import {batchIntents,batchProposal} from './voice-batch.mjs';
import {recipeCaptureIntents} from './recipe-capture.mjs';
import {purchaseDraftIntents} from './purchase-batch.mjs';
import {readIntents,writeIntents} from './assistant-extensions.mjs';
import {orderRef,recipeChange} from './voice-insights.mjs';
export const voiceIntents=['cycle_plan','today','shopping','low_stock','orders','recipe','recipe_step','stock','count','inventory_adjust','order_lookup','order_update','order_create','batch_ready','task_update','stock_check','recipe_draft','recipe_ingredient_edit','recipe_step_edit','recipe_publish','business_insights','attention','customer_update','quote_draft','priced_purchase',...batchIntents,...recipeCaptureIntents,...purchaseDraftIntents,...readIntents,...writeIntents];
const fields=['intent','name','quantity','unit','step','mode','date','status','kind','confirmed','source','items','steps','notes','completed','ingredient','instruction','version','days','price','store','changes','section'];
const str=(x,max=120)=>typeof x==='string'&&!!x.trim()&&x.length<=max;
const qty=(x,min=0)=>typeof x==='number'&&Number.isFinite(x)&&x>=min&&x<=1000000;
const validDate=x=>str(x,10)&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&!Number.isNaN(Date.parse(x))&&new Date(x+'T12:00:00Z').toISOString().slice(0,10)===x;
const kinds=['meal_prep','catering','unclassified'];
const statuses=['confirmed','preparing','ready','out_for_delivery','delivered','cancelled'];
export function validateVoiceCommand(a){
 if(!a||typeof a!=='object'||Array.isArray(a)||!voiceIntents.includes(a.intent)||Object.keys(a).some(k=>!fields.includes(k)))return null;
 if(a.intent==='cycle_plan'){
  if(Object.keys(a).some(k=>!['intent','section','date'].includes(k))||a.section!==undefined&&!cycleSections.includes(a.section)||a.date!==undefined&&!isMondayDate(a.date))return null;
  return a;
 }
 if(a.section!==undefined)return null;
 if(batchIntents.includes(a.intent)){
  if(Object.keys(a).some(k=>!['intent','changes'].includes(k))||!Array.isArray(a.changes)||a.changes.length<2||a.changes.length>20)return null;
  for(const c of a.changes){
   if(!c||typeof c!=='object'||Array.isArray(c))return null;
   if(a.intent==='inventory_batch'){
    if(Object.keys(c).some(k=>!['name','quantity','unit','mode'].includes(k))||!str(c.name)||!str(c.unit,30)||!['count','purchase','use','waste'].includes(c.mode)||!qty(c.quantity,c.mode==='count'?0:0.000001))return null;
   }else if(Object.keys(c).some(k=>!['name','status','date','kind','confirmed'].includes(k))||!validateVoiceCommand({...c,intent:'order_update'}))return null;
  }
  return a;
 }
 if(a.changes!==undefined)return null;
 for(const [k,max] of [['name',120],['unit',30],['notes',4000],['ingredient',120],['instruction',1200],['store',120]])if(a[k]!=null&&!str(a[k],max))return null;
 if(a.days!=null&&(![7,14,30].includes(a.days)||a.intent==='financials'&&a.days===14))return null;
 if(a.price!=null&&(!qty(a.price,0.000001)||Math.abs(a.price*100-Math.round(a.price*100))>0.000001))return null;
 if(['recipe_cost','catering_estimate',...writeIntents].includes(a.intent)&&!str(a.name))return null;
 if(writeIntents.includes(a.intent)&&(!str(a.unit,30)||!qty(a.quantity,a.intent==='set_package_cost'?0.000001:0)||a.intent==='set_package_cost'&&!qty(a.price,0.000001)))return null;
 if(a.intent==='catering_estimate'&&!/^#?(?:\d+|DEMO-\d+|EXT-[0-9a-f]{8})$/i.test(a.name))return null;
 if(a.intent==='priced_purchase'&&(!str(a.name)||!str(a.unit,30)||!qty(a.quantity,0.000001)||!qty(a.price,0.000001)))return null;
 if(a.quantity!=null&&!qty(a.quantity))return null;
 if(a.date!=null&&!validDate(a.date))return null;
 if(a.status!=null&&!statuses.includes(a.status))return null;
 if(a.kind!=null&&!kinds.includes(a.kind))return null;
 for(const k of ['confirmed','completed'])if(a[k]!=null&&typeof a[k]!=='boolean')return null;
 if(a.intent==='recipe_step'&&(!Number.isInteger(a.step)||a.step<1||a.step>200))return null;
 if(a.intent==='inventory_adjust'&&(!str(a.name)||!str(a.unit,30)||!qty(a.quantity,0.000001)||!['purchase','use','waste'].includes(a.mode)))return null;
 if(a.intent==='stock_check'&&(!str(a.name)||!str(a.unit,30)||!qty(a.quantity)))return null;
 if(a.intent==='task_update'&&(!str(a.name)||typeof a.completed!=='boolean'))return null;
 if(['order_lookup','order_update','customer_update'].includes(a.intent)&&(!str(a.name,40)||!/^#?(?:\d+|DEMO-\d+|EXT-[0-9a-f]{8})$/i.test(a.name)))return null;
 if(a.version!=null&&(!Number.isInteger(a.version)||a.version<1||a.version>1000000))return null;
 if(a.intent==='recipe_ingredient_edit'&&(!str(a.name)||!str(a.ingredient)||!str(a.unit,30)||!qty(a.quantity,0.000001)))return null;
 if(a.intent==='recipe_step_edit'&&(!str(a.name)||!str(a.instruction,1200)||!Number.isInteger(a.step)||a.step<1||a.step>200))return null;
 if(a.intent==='recipe_publish'&&!str(a.name))return null;
 if(a.intent==='order_update'&&a.status==null&&a.date==null&&a.kind==null&&a.confirmed==null)return null;
 if(['recipe_draft','order_create'].includes(a.intent)){
  if(!Array.isArray(a.items)||!a.items.length||a.items.length>50||a.items.some(i=>!i||typeof i!=='object'||Array.isArray(i)||Object.keys(i).some(k=>!['name','quantity','unit'].includes(k))||!str(i.name)||!qty(i.quantity,0.000001)||!str(i.unit,30)))return null;
 }
 if(['purchase_batch','purchase_add'].includes(a.intent)){
  if(!Array.isArray(a.items)||!a.items.length||a.items.length>20||a.items.some(i=>!i||typeof i!=='object'||Array.isArray(i)||Object.keys(i).some(k=>!['name','quantity','unit','total_price'].includes(k))||!str(i.name)||!str(i.unit,30)||!qty(i.quantity,0.000001)||!qty(i.total_price,0.000001)||Math.abs(i.total_price*100-Math.round(i.total_price*100))>0.000001))return null;
 }
 if(a.intent==='purchase_correct'&&a.price==null&&a.quantity==null&&!a.store&&!a.date)return null;
 if(a.intent==='purchase_correct'&&a.quantity!=null&&!qty(a.quantity,0.000001))return null;
 if(a.intent==='purchase_remove'&&!str(a.name))return null;
 if(['recipe_capture_begin','recipe_capture_add'].includes(a.intent)){
  if(a.intent==='recipe_capture_begin'&&!str(a.name))return null;
  if(a.quantity!=null&&(!qty(a.quantity,0.000001)||!str(a.unit,30)))return null;
  if(a.items!=null&&(!Array.isArray(a.items)||!a.items.length||a.items.length>50||a.items.some(i=>!i||typeof i!=='object'||Array.isArray(i)||Object.keys(i).some(k=>!['name','quantity','unit'].includes(k))||!str(i.name)||!str(i.unit,30)||!qty(i.quantity,0.000001))))return null;
  if(a.steps!=null&&(!Array.isArray(a.steps)||!a.steps.length||a.steps.length>60||a.steps.some(s=>!str(s,1200))))return null;
  if(a.intent==='recipe_capture_add'&&a.quantity==null&&!a.items&&!a.steps&&!a.notes)return null;
 }
 if(a.intent==='recipe_capture_correct'){
  if(a.ingredient){if(a.step!=null||a.notes||!qty(a.quantity,0.000001)||!str(a.unit,30))return null;}
  else if(a.step!=null){if(a.quantity!=null||a.notes||!Number.isInteger(a.step)||a.step<1||a.step>60||!str(a.instruction,1200))return null;}
  else if(a.quantity!=null){if(a.notes||!qty(a.quantity,0.000001)||!str(a.unit,30))return null;}
  else if(!a.notes)return null;
 }
 if(a.intent==='quote_draft'){
  if(!Array.isArray(a.items)||!a.items.length||a.items.length>30||a.items.some(i=>!i||typeof i!=='object'||Array.isArray(i)||Object.keys(i).some(k=>!['name','quantity','unit','unit_price'].includes(k))||!str(i.name)||!Number.isInteger(i.quantity)||!qty(i.quantity,1)||!str(i.unit,30)||!qty(i.unit_price)||Math.abs(i.unit_price*100-Math.round(i.unit_price*100))>0.000001))return null;
 }
 if(a.intent==='order_create'&&(!validDate(a.date)||!['meal_prep','catering'].includes(a.kind)||!['text','phone','other'].includes(a.source)||typeof a.confirmed!=='boolean'||a.items.some(i=>!Number.isInteger(i.quantity))||a.name!=null||a.notes!=null))return null;
 if(a.intent==='recipe_draft'&&(!str(a.name)||!qty(a.quantity,0.000001)||!str(a.unit,30)||!Array.isArray(a.steps)||!a.steps.length||a.steps.length>60||a.steps.some(s=>!str(s,1200))))return null;
 return a;
}
const exact=(s)=>String(s||'').trim().toLowerCase();
const moneyless=n=>Number(n).toLocaleString('en-US',{maximumFractionDigits:6});
const error=message=>({message});
const orderNumber=orderRef;
const snap=o=>JSON.stringify([o.updated_at??null,o.kind,o.confirmed,o.workflow_status,p.activeDate(o),o.source_eligible, o.lines]);
export function voiceProposal(raw,{state,cycle,schedule,shopping,uuid=()=>crypto.randomUUID()}){
 const a=validateVoiceCommand(raw);if(!a)return error('Incomplete or invalid request. Ask for the missing details.');
 if(batchIntents.includes(a.intent))return batchProposal(a,{state,cycle,schedule,shopping,uuid},voiceProposal);
 if(a.intent==='inventory_adjust'){
  const items=p.matchKitchenName(state.inventory,a.name,i=>i.name);if(items.length!==1)return error(items.length?'Multiple stock items match. Ask which exact item.':'No matching inventory item.');
  const i=items[0],before=Number(i.current_qty),delta=a.mode==='purchase'?a.quantity:-a.quantity;
  if(!p.sameKitchenUnit(a.unit,i.unit))return error('Recorded unit is '+i.unit+'. Ask for a quantity in that unit; no conversion.');
  if(i.current_qty==null||!Number.isFinite(before)||before+delta<0)return error('Recorded balance is unknown or insufficient. Ask for a physical count first.');
  return {proposal:{type:'inventory',id:uuid(),itemId:i.id,unit:i.unit,before,delta,mode:a.mode,version:i.updated_at??null,title:i.name,detail:moneyless(before)+' → '+moneyless(before+delta)+' '+i.unit,summary:a.mode==='purchase'?'Record purchase':a.mode==='waste'?'Record waste':'Record usage'},message:'Review the '+a.mode+' adjustment on screen. Nothing saved.'};
 }
 if(['recipe_ingredient_edit','recipe_step_edit','recipe_publish'].includes(a.intent))return recipeChange(a,{state,uuid});
 if(['order_lookup','order_update','customer_update'].includes(a.intent)){
  const matches=state.orders.filter(o=>orderNumber(o)&&exact(orderNumber(o).replace(/^#/,''))===exact(a.name.replace(/^#/,''))&&(!a.kind||o.kind===a.kind||p.canClassify(o)&&a.intent==='order_update'));
  if(matches.length!==1)return error(matches.length?'Order is split into multiple groups. Specify meal prep or catering.':'Order number not found.');
  const o=matches[0],label=orderNumber(o);
  if(a.intent==='customer_update')return {message:'Customer update prepared for review on screen. No message sent.',customerOrder:o.id};
  if(a.intent==='order_lookup')return {message:label+' · '+o.kind+' · '+(p.activeDate(o)||'date needed')+' · '+o.workflow_status+' · '+(o.confirmed?'confirmed':'not confirmed'),openOrder:o.id};
  if(o.source_eligible===false)return error('This order is excluded by its source. Review it manually.');
  const patch={};
  if(a.kind&&a.kind!==o.kind){if(!p.canClassify(o))return error('This Shopify order type cannot be changed here.');patch.kind=a.kind;patch.lines=p.unitsForKind(o.lines,a.kind);}
  if(a.date)patch.date_override=a.date;
  if(a.confirmed!=null)patch.confirmed=a.confirmed;
  if(a.status)patch.workflow_status=a.status;
  if((patch.confirmed??o.confirmed)&&((patch.kind??o.kind)==='unclassified'||!(patch.date_override||p.activeDate(o))))return error('Choose a type and fulfillment date before confirming.');
  if(a.status&&a.status!=='cancelled'&&(!((patch.confirmed??o.confirmed))||!(patch.date_override||p.activeDate(o))))return error('Confirm this order and date before updating fulfillment status.');
  const changes=[a.status&&o.workflow_status+' → '+a.status,a.date&&'Date: '+a.date,a.kind&&'Type: '+a.kind,a.confirmed!=null&&('Planning: '+(a.confirmed?'confirmed':'not confirmed'))].filter(Boolean);
  return {proposal:{type:'order',id:uuid(),orderId:o.id,expected:snap(o),version:o.updated_at??null,patch,title:label,detail:changes.join(' · '),summary:'Update Operations order'},message:'Order update proposed. No Shopify change or customer message.'};
 }
 if(a.intent==='order_create'){
  const id=uuid(),lines=a.items.map(i=>({title:i.name,quantity:i.quantity,variant:a.kind==='catering'?i.unit:'',unit:a.kind==='meal_prep'?'portion':'order unit',key:'external:'+exact(i.name)+'|'+exact(i.unit)}));
  if(a.kind==='meal_prep'&&a.items.some(i=>!p.sameKitchenUnit(i.unit,'portion')&&!p.sameKitchenUnit(i.unit,'plate')))return error('Meal prep quantities must be plates or portions.');
  const row={id,source:a.source,source_key:'external:'+id,label:'Voice '+(a.kind==='catering'?'catering':'meal prep')+' · '+a.date+' · '+id.slice(0,6),kind:a.kind,date_override:a.date,confirmed:a.confirmed,source_eligible:true,workflow_status:'confirmed',lines};
  return {proposal:{type:'new_order',id,row,title:'New '+a.kind.replace('_',' '),detail:a.date+' · '+lines.map(l=>l.quantity+' × '+l.title+(l.variant?' '+l.variant:'')).join('; ')+' · '+(a.confirmed?'Confirmed':'Needs review'),summary:'Save external order'},message:'Review the booking on screen. No customer details required.'};
 }
 if(a.intent==='batch_ready'){
  if(a.date&&a.date!==cycle)return error('Choose the intended Monday in the app before marking its batch ready.');
  const rows=p.mealCycle(state.orders,cycle).filter(o=>['confirmed','preparing'].includes(o.workflow_status));
  if(!rows.length)return error('No eligible orders in this Monday batch.');
  return {proposal:{type:'batch',id:uuid(),cycle,orders:rows.map(o=>({id:o.id,expected:snap(o),version:o.updated_at??null})),title:'Monday '+cycle,detail:rows.length+' eligible order groups → Ready',summary:'Mark batch ready'},message:'Review the batch update. No Shopify changes or messages.'};
 }
 if(a.intent==='task_update'){
  const tasks=p.matchKitchenName(schedule.tasks.filter(t=>t.kind==='manual'),a.name,t=>t.title).filter(t=>!a.date||t.date===a.date);
  if(tasks.length!==1)return error('No unique manual task. Ask for the exact task and date.');
  const t=tasks[0];return {proposal:{type:'task',id:uuid(),cycle,key:t.key,previous:t.done,completed:a.completed,title:t.title,detail:t.date+' · '+(a.completed?'Mark complete':'Reopen'),summary:'Update prep checklist'},message:'Review the checklist change.'};
 }
 if(a.intent==='stock_check'){
  if(a.date&&a.date!==cycle)return error('Open that Monday plan before recording its usable stock.');
  const rows=p.matchKitchenName(shopping,a.name,r=>r.i.name);
  if(rows.length!==1||!p.sameKitchenUnit(a.unit,rows[0].i.unit))return error('Choose one shopping ingredient in its recorded unit.');
  const r=rows[0];return {proposal:{type:'check',id:uuid(),cycle,key:r.i.key,quantity:a.quantity,unit:r.i.unit,previous:r.check?.quantity??null,title:r.i.name,detail:'Verified for '+cycle+': '+a.quantity+' '+r.i.unit,summary:'Save shopping stock check'},message:'Review the planning stock check; it does not alter inventory balances.'};
 }
 if(a.intent==='recipe_draft'){
  const exacts=state.recipes.filter(r=>exact(r.name)===exact(a.name));
  if(exacts.length>1)return error('Several recipes share that name. Choose a unique name.');
  const versionId=uuid(),recipeId=exacts[0]?.id||uuid(),processId=uuid(),isNew=!exacts.length;
  const ingredients=a.items.map((i,n)=>({id:uuid(),ingredient_name:i.name,quantity:i.quantity,unit:i.unit,position:n,inventory_item_id:state.inventory.filter(x=>exact(x.name)===exact(i.name)&&p.sameKitchenUnit(x.unit,i.unit)).length===1?state.inventory.find(x=>exact(x.name)===exact(i.name)&&p.sameKitchenUnit(x.unit,i.unit)).id:null}));
  const steps=a.steps.map((instruction,position)=>({id:uuid(),instruction,position}));
  const versionNumber=Math.max(0,...state.versions.filter(v=>v.recipe_id===recipeId).map(v=>v.version_number||0))+1;
  return {proposal:{type:'recipe_draft',id:versionId,recipeId,isNew,processId,versionNumber,title:exacts[0]?.name||a.name,detail:a.quantity+' '+a.unit+' · '+ingredients.length+' ingredients · '+steps.length+' steps',summary:'Save recipe draft',quantity:a.quantity,unit:a.unit,ingredients,steps,notes:a.notes||''},message:'Recipe draft captured. Review quantities and method on screen. This will not replace a published recipe.'};
 }
 return error('Unsupported workflow request.');
}
export const orderSnapshot=snap;
