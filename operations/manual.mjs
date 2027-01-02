// Non-AI workflow validation. All writes go through existing household-scoped records.
import * as p from './domain.mjs';
import {voiceProposal} from './voice-workflow.mjs';
const norm=x=>String(x??'').trim().toLowerCase().replace(/\s+/g,' ');
const clean=(x,n)=>String(x??'').trim().slice(0,n);
const dateOK=d=>typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d+'T12:00:00Z').toISOString().slice(0,10)===d;
export function externalBooking(d,orders=[],uuid=()=>crypto.randomUUID()){
 if(!['meal_prep','catering'].includes(d.kind)||!dateOK(d.date)||!clean(d.label,120)||!['text','phone','other'].includes(d.source))throw Error('Enter a booking name, order type, source and valid fulfillment date.');
 const lines=[];
 for(const raw of d.items||[]){
  const title=clean(raw.title,120),variant=clean(raw.variant,80);
  if(!title&&!variant)continue;
  const quantity=Number(raw.quantity);
  if(!title||!Number.isSafeInteger(quantity)||quantity<=0||quantity>100000)throw Error('Each order item needs a dish and a positive whole quantity.');
  const unit=d.kind==='meal_prep'?'portion':'order unit';
  // Reuse only an unambiguous existing menu key for the exact dish, variant and kind.
  const variantKey=v=>d.kind==='meal_prep'?(norm(v)||'regular'):norm(v);
  const matches=new Set(orders.filter(o=>o.kind===d.kind).flatMap(o=>o.lines||[]).filter(l=>norm(l.title)===norm(title)&&variantKey(l.variant)===variantKey(variant)&&l.unit===unit&&l.key).map(l=>l.key));
  const key=matches.size===1?[...matches][0]:'external:'+d.kind+':'+JSON.stringify([norm(title),variantKey(variant)]);
  lines.push({title,variant,quantity,unit,key});
 }
 if(d.confirmed&&!lines.length)throw Error('Add at least one dish before confirming for planning.');
 const id=uuid();
 return {id,source:d.source,source_key:'external:'+id,kind:d.kind,label:clean(d.label,120),date_override:d.date,confirmed:!!d.confirmed,source_eligible:true,workflow_status:'confirmed',notes:clean(d.notes,4000),lines};
}
export function fulfillmentOrders(orders,kind,monday,today){
 return orders.filter(o=>o.kind===kind&&o.confirmed&&o.source_eligible!==false&&o.workflow_status!=='cancelled'&&p.activeDate(o)&&(kind==='meal_prep'?p.activeDate(o)===monday:(p.activeDate(o)>=today&&p.activeDate(o)<=p.addDays(today,13))||(p.activeDate(o)<today&&o.workflow_status!=='delivered'))).sort((a,b)=>p.activeDate(a).localeCompare(p.activeDate(b)));
}
// Version the check against the original item and quantity. A changed order must be checked again.
function fingerprint(value){let h=2166136261;for(const c of JSON.stringify(value)){h=Math.imul(h^c.charCodeAt(0),16777619);}return (h>>>0).toString(36);}
export function packingRows(order,tasks){
 const date=p.activeDate(order);
 if(!date||!order.confirmed||order.source_eligible===false||order.workflow_status==='cancelled')return [];
 return (order.lines||[]).map((l,index)=>({l,index})).filter(({l})=>Number.isSafeInteger(Number(l.quantity))&&Number(l.quantity)>0).map(({l,index})=>{
  const key='packing:v1:'+order.id+':'+index+':'+fingerprint([order.kind,l.key,l.title,l.variant,l.unit,Number(l.quantity)]);
  return {key,date,title:l.title,variant:l.variant||'',quantity:Number(l.quantity),done:!!tasks.find(t=>t.cycle_date===date&&t.task_key===key)?.completed};
 });
}
export function manualAdjustment(item,mode,value,uuid=()=>crypto.randomUUID()){
 const quantity=p.stockCountValue(value),before=p.stockCountValue(item?.current_qty);
 if(!item||!item.unit||before==null||quantity==null||quantity<=0||quantity>1000000||!['purchase','use','waste'].includes(mode))throw Error('Enter a positive amount in the recorded stock unit. Unknown stock needs a physical count first.');
 const delta=mode==='purchase'?quantity:-quantity;
 if(before+delta<0)throw Error('Not enough recorded stock. Check the physical count first.');
 return {id:uuid(),itemId:item.id,title:item.name,mode,unit:item.unit,before,delta,version:item.updated_at??null,after:before+delta};
}
// The recipe draft builder is local and deterministic; it does not call any AI provider.
export function manualRecipeProposal(input,state,uuid=()=>crypto.randomUUID()){
 const name=clean(input.name,120),unit=clean(input.unit,30),quantity=p.stockCountValue(input.quantity);
 const items=(input.items||[]).filter(i=>clean(i.name,120)||clean(i.unit,30)||String(i.quantity??'').trim()).map(i=>({name:clean(i.name,120),quantity:p.stockCountValue(i.quantity),unit:clean(i.unit,30)}));
 const steps=String(input.method||'').split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
 if(state.recipes.some(r=>norm(r.name)===norm(name)))throw Error('A recipe with that name already exists. Choose a new name, or revise it from its details.');
 const result=voiceProposal({intent:'recipe_draft',name,quantity,unit,items,steps,...(clean(input.notes,4000)?{notes:clean(input.notes,4000)}:{})},{state,uuid});
 if(!result.proposal)throw Error('Enter a recipe name, positive yield, complete ingredients with units, and at least one method step.');
 return result.proposal;
}
