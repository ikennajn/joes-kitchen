// Deterministic business summaries and versioned recipe changes.
import * as p from './domain.mjs';
const norm=x=>String(x||'').trim().toLowerCase();
export const voiceMarker='[operations_voice_draft_v1]';
export const pendingMarker='[operations_voice_pending_v1] ';
export function orderRef(o){return o.source==='shopify'||/^#DEMO-\d+$/i.test(o.label)?(/^#(?:\d+|DEMO-\d+)$/i.test(o.label)?o.label:null):o.id&&/^[0-9a-f-]{36}$/i.test(o.id)?'#EXT-'+o.id.slice(0,8):null;}
export function businessSummary({state,cycle,today,schedule,shopping,unmapped=0}){
 const history=p.demandHistory(state.orders,today);
 const portions=history.rows.reduce((n,x)=>n+x.total,0);
 const future=p.horizonOrders(state.orders,today);
 const restock=p.replenishmentCandidates(state.inventory);
 const unverified=state.inventory.filter(i=>i.quantity_source!=='counted').length;
 return {today,cycle,confirmedOrders:schedule.activeOrders,plannedPortions:schedule.portions,upcomingCatering:future.filter(o=>o.kind==='catering').length,
  observedWeeks:history.observedWeeks,historyWindowWeeks:history.windowWeeks,historicalOrders:history.orderCount,historicalPortions:portions,
  averagePortionsPerObservedWeek:history.observedWeeks?Math.round(portions/history.observedWeeks*10)/10:null,
  belowPar:restock.length,inventoryItems:state.inventory.length,notPhysicallyCounted:unverified,
  shortages:shopping.filter(r=>r.buy>0).length,stockChecksNeeded:shopping.filter(r=>r.buy===null).length,
  recipeLinksNeeded:unmapped,ordersNeedingReview:p.reviewOrders(state.orders).length,pendingTasks:schedule.tasks.filter(t=>t.kind==='manual'&&!t.done).length,financialsAvailable:false};
}
export function attentionItems(summary){
 const items=[];
 if(summary.ordersNeedingReview)items.push(summary.ordersNeedingReview+' orders need review');
 if(summary.recipeLinksNeeded)items.push(summary.recipeLinksNeeded+' recipe links need review');
 if(summary.stockChecksNeeded)items.push(summary.stockChecksNeeded+' ingredients need stock checks');
 if(summary.shortages)items.push(summary.shortages+' confirmed ingredient shortages');
 if(summary.belowPar)items.push(summary.belowPar+' inventory items below par');
 if(summary.pendingTasks)items.push(summary.pendingTasks+' outstanding production checklist tasks');
 if(summary.upcomingCatering)items.push(summary.upcomingCatering+' upcoming confirmed catering bookings');
 return items;
}
function recipeParts(state,id){
 const ingredients=state.ingredients.filter(x=>x.recipe_version_id===id).sort((a,b)=>(a.position??0)-(b.position??0));
 const processes=(state.recipeProcesses||[]).filter(x=>x.recipe_version_id===id).sort((a,b)=>(a.position??0)-(b.position??0));
 const pos=new Map(processes.map((x,i)=>[x.id,i]));
 const steps=(state.recipeSteps||[]).filter(x=>x.recipe_version_id===id).sort((a,b)=>(pos.get(a.process_id)??0)-(pos.get(b.process_id)??0)||(a.position??0)-(b.position??0));
 return {ingredients,processes,steps};
}
export function recipeSnapshot(state,id){
 const v=state.versions.find(x=>x.id===id);
 return JSON.stringify([v,recipeParts(state,id)]);
}
export function recipeChange(a,{state,uuid=()=>crypto.randomUUID()}){
 const bad=message=>({message});
 const recipes=state.recipes.filter(r=>norm(r.name)===norm(a.name));
 if(recipes.length!==1)return bad('Use the exact name of one existing recipe.');
 const r=recipes[0];
 if(r.status==='archived')return bad('Archived recipes need manual review.');
 const entries=p.recipeLibrary(state.recipes,state.versions).filter(e=>e.recipeId===r.id&&!e.guide);
 const targets=a.version!=null?entries.filter(e=>Number(e.version.version_number)===a.version):a.intent==='recipe_publish'?entries.filter(e=>(e.version.status==='draft'||e.version.status==='published'&&e.id!==r.current_version_id)&&String(e.version.notes||'').startsWith(voiceMarker)):entries.filter(e=>e.id===r.current_version_id);
 if(targets.length!==1)return bad('Specify the recipe version number; no unique eligible version.');
 const e=targets[0],v=e.version,parts=recipeParts(state,v.id);
 if(!Number.isFinite(Number(v.yield_quantity))||Number(v.yield_quantity)<=0||!v.yield_unit||!parts.ingredients.length||!parts.steps.length||!parts.processes.length||parts.steps.some(s=>!parts.processes.some(x=>x.id===s.process_id))||parts.ingredients.some(i=>!Number.isFinite(Number(i.quantity))||Number(i.quantity)<=0||!i.unit))return bad('Recipe is incomplete or unresolved. Dictate a complete new draft instead.');
 if(a.intent==='recipe_publish'){
  if(!['draft','published'].includes(v.status)||v.status==='published'&&v.id===r.current_version_id||!String(v.notes||'').startsWith(voiceMarker))return bad('Only a completed Operations voice draft can be published here.');
  return {proposal:{type:'recipe_publish',id:uuid(),versionId:v.id,recipeId:r.id,expectedCurrent:r.current_version_id??null,expected:recipeSnapshot(state,v.id),title:r.name,detail:'Version '+v.version_number+' · '+v.yield_quantity+' '+v.yield_unit+' · '+parts.ingredients.length+' ingredients · '+parts.steps.length+' steps. This becomes the active recipe for linked menu items.',summary:'Publish reviewed recipe',ingredients:parts.ingredients,steps:parts.steps,notes:String(v.notes).replace(voiceMarker,'').trim()},message:'Review the complete recipe and confirm publication. It can change future purchasing quantities.'};
 }
 if(e.mode!=='linear'&&!String(v.notes||'').startsWith(voiceMarker))return bad('This is a reference recipe. Dictate a complete separate draft rather than changing a source reference.');
 const processes=parts.processes.map(x=>({id:uuid(),name:x.name,position:x.position??0,notes:x.notes??null,old:x.id}));
 const ingredients=parts.ingredients.map(x=>({id:uuid(),ingredient_name:x.ingredient_name,quantity:Number(x.quantity),unit:x.unit,position:x.position??0,inventory_item_id:x.inventory_item_id??null,measurement_dimension:x.measurement_dimension||'other',preparation_note:x.preparation_note??null}));
 const steps=parts.steps.map(x=>({id:uuid(),process_id:processes.find(y=>y.old===x.process_id).id,position:x.position??0,instruction:x.instruction,notes:x.notes??null,expected_duration_seconds:x.expected_duration_seconds??null,temperature_value:x.temperature_value??null,temperature_unit:x.temperature_unit??null}));
 let detail;
 if(a.intent==='recipe_ingredient_edit'){
  const matches=ingredients.filter(i=>norm(i.ingredient_name)===norm(a.ingredient));
  if(matches.length!==1||!p.sameKitchenUnit(matches[0].unit,a.unit))return bad('Choose one exact recorded ingredient and its original unit.');
  const i=matches[0];detail=i.ingredient_name+': '+i.quantity+' → '+a.quantity+' '+i.unit;i.quantity=a.quantity;
 }else if(a.intent==='recipe_step_edit'){
  const s=steps[a.step-1];if(!s)return bad('Recorded step number not found.');
  detail='Step '+a.step+' → '+a.instruction;s.instruction=a.instruction;
 }else return bad('Unsupported correction.');
 return {proposal:{type:'recipe_draft',id:uuid(),recipeId:r.id,isNew:false,processId:processes[0].id,processes:processes.map(({old,...x})=>x),versionNumber:Math.max(0,...state.versions.filter(x=>x.recipe_id===r.id).map(x=>Number(x.version_number)||0))+1,title:r.name,detail,summary:'Save revised recipe draft',sourceVersionId:v.id,expectedSource:recipeSnapshot(state,v.id),quantity:Number(v.yield_quantity),unit:v.yield_unit,ingredients,steps,notes:String(v.notes||'').replace(voiceMarker,'').trim()},message:'Correction proposed as a separate draft. The active recipe stays unchanged.'};
}

export function cateringQuote(a){
 const lines=a.items.map(x=>({...x,unitCents:Math.round(x.unit_price*100),lineCents:Math.round(x.unit_price*100)*x.quantity}));
 const totalCents=lines.reduce((n,x)=>n+x.lineCents,0);
 if(!Number.isSafeInteger(totalCents)||totalCents>1000000000)return null;
 const cash=n=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(n/100);
 const text=['Joe’s Kitchen — Catering estimate',...(a.date?['Event date: '+a.date]:[]),'',...lines.map(x=>x.quantity+' × '+x.name+' ('+x.unit+') @ '+cash(x.unitCents)+' = '+cash(x.lineCents)),'','Food subtotal: '+cash(totalCents),'Taxes, delivery and other fees not included unless separately agreed.'].join('\n');
 return {lines,totalCents,text};
}
