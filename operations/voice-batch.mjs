// A review-only batch over existing audited stock writes and versioned order writes.
// There is no transaction spanning multiple rows: stop on first uncertain write.
import {matchKitchenName,sameKitchenUnit} from './domain.mjs';
export const batchIntents=['inventory_batch','order_update_batch'];
export const isVoiceBatch=r=>r?.type==='inventory_batch'||r?.type==='order_update_batch';
const error=message=>({message});
export function batchProposal(a,ctx,prepare){
 const uuid=ctx.uuid||(()=>crypto.randomUUID()),lines=[];
 for(const c of a.changes){
  let r;
  if(a.intent==='inventory_batch'&&c.mode==='count'){
   const matches=matchKitchenName(ctx.state.inventory,c.name,i=>i.name);
   if(matches.length!==1)return error(c.name+': choose one exact inventory item. Nothing queued.');
   const i=matches[0];if(!sameKitchenUnit(c.unit,i.unit))return error(c.name+': recorded unit is '+i.unit+'. Nothing queued.');
   const before=i.current_qty==null?null:Number(i.current_qty);
   if(before!==null&&!Number.isFinite(before))return error(c.name+': invalid recorded stock.');
   r={type:'count',id:uuid(),itemId:i.id,unit:i.unit,before,quantity:c.quantity,version:i.updated_at??null,title:i.name,summary:'Set physical stock count'};
  }else{
   const {mode,...fields}=c;
   const outcome=prepare(a.intent==='inventory_batch'?{...fields,mode,intent:'inventory_adjust'}:{...fields,intent:'order_update'},ctx);
   if(!outcome.proposal)return error(c.name+': '+outcome.message+' Nothing queued.');
   r=outcome.proposal;
  }
  if(lines.some(l=>l.itemId&&l.itemId===r.itemId||l.orderId&&l.orderId===r.orderId))return error('The same record appears twice. Give one final change per record. Nothing queued.');
  lines.push(r);
 }
 return {proposal:{id:uuid(),type:a.intent,lines,title:a.intent==='inventory_batch'?'Inventory updates':'Order updates',summary:'Review '+lines.length+' changes'},message:lines.length+' changes ready for review. Nothing saved.'};
}
export function batchTargets(r){
 if(!r)return [];
 if(isVoiceBatch(r)||r.type==='purchase_batch')return r.lines.flatMap(batchTargets);
 if(r.type==='batch')return r.orders.map(x=>'order:'+x.id);
 return [...(r.itemId?['stock:'+r.itemId]:[]),...(r.orderId?['order:'+r.orderId]:[])];
}
export function voiceBatchConflict(a,b){
 if(!isVoiceBatch(a)&&!isVoiceBatch(b))return false;
 const ids=new Set(batchTargets(a));return batchTargets(b).some(id=>ids.has(id));
}
export function batchLineCurrent(r,state,orderSnapshot){
 if(r.itemId){
  const i=state.inventory.find(x=>x.id===r.itemId);
  return !!i&&sameKitchenUnit(i.unit,r.unit)&&(i.current_qty==null?null:Number(i.current_qty))===r.before&&(i.updated_at??null)===r.version;
 }
 const o=state.orders.find(x=>x.id===r.orderId);return !!o&&orderSnapshot(o)===r.expected;
}
export async function executeBatch(lines,verify,write){
 // Preflight every line before any write. Recheck each row immediately before its write.
 for(const l of lines)if(!await verify(l,false))return {saved:[],failed:l.title,notAttempted:lines.length,stale:true};
 const saved=[];
 for(let ix=0;ix<lines.length;ix++){
  const l=lines[ix];
  try{if(!await verify(l,true))return {saved,failed:l.title,notAttempted:lines.length-ix,stale:true};}
  catch{return {saved,failed:l.title,notAttempted:lines.length-ix,stale:true};}
  try{await write(l);saved.push(l.title);}
  catch{return {saved,failed:l.title,notAttempted:lines.length-ix-1,uncertain:true};}
 }
 return {saved,notAttempted:0};
}
// Strict shortcuts: each quantity and unit must be present, no prices or implicit units.
// Other phrasing is handled by the signed-in model route.
export function localBatchCommand(text){
 const s=String(text).trim().replace(/[.!?]+$/,'');
 const o=s.match(/^mark\s+((?:#?(?:\d+|DEMO-\d+|EXT-[a-f0-9]{8})\s*(?:,\s*|(?:and\s+)))+#?(?:\d+|DEMO-\d+|EXT-[a-f0-9]{8}))\s+(confirmed|preparing|ready|out for delivery|delivered|cancelled)$/i);
 if(o)return {intent:'order_update_batch',changes:o[1].split(/\s*,\s*|\s+and\s+/i).map(name=>({name:name.trim(),status:o[2].toLowerCase().replaceAll(' ','_')}))};
 const m=s.match(/^(count|use|waste)\s+(.+)$/i);
 if(!m||!/\band\b|,/.test(m[2])||/\$|\b(?:dollars|for|price|each)\b/i.test(m[2]))return null;
 const mode=m[1].toLowerCase(),parts=m[2].split(/\s*,\s*(?:and\s+)?|\s+and\s+/i),changes=[];
 for(const part of parts){const x=part.match(/^(\d+(?:\.\d+)?)\s+(fl oz|[a-z]+)\s+(?:of\s+)?(.+)$/i);if(!x)return null;changes.push({mode,name:x[3],quantity:Number(x[1]),unit:x[2]});}
 return {intent:'inventory_batch',changes};
}
