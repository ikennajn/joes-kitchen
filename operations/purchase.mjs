// One explicitly priced, measured purchase: stock, expense, latest verified cost basis.
import * as p from './domain.mjs';
import {costUnit,costBasisFields} from './costing.mjs';
export function purchaseProposal(a,{state,today,uuid=()=>crypto.randomUUID()}){
 const matches=p.matchKitchenName(state.inventory,a.name,i=>i.name);
 if(matches.length!==1)return {message:matches.length?'Choose the exact inventory item.':'No matching inventory item. Create it in inventory first.'};
 const i=matches[0],qty=a.quantity,total=a.price,date=a.date||today,unit=costUnit(i.unit),before=Number(i.current_qty),pack=Number(i.pack_size??1);
 if(!unit||!p.sameKitchenUnit(a.unit,i.unit))return {message:'Use the recorded stock unit ('+i.unit+') and a verified measured amount. Pack or bag counts cannot establish ingredient weight or volume.'};
 if(!Number.isFinite(before)||i.current_qty==null||before<0||!(pack>0))return {message:'Verify stock balance and package size first.'};
 if(!Number.isFinite(qty)||qty<=0||qty>1000000||!Number.isFinite(total)||total<=0||total>1000000||Math.abs(total*100-Math.round(total*100))>0.000001||!date||date>today)return {message:'Provide a positive measured quantity, total USD price, and purchase date no later than today.'};
 const packages=qty/pack;
 if(!(packages>0)||Math.abs(Math.round(packages*1e10)/1e10*pack-qty)>1e-9)return {message:'The quantity cannot be represented using the recorded pack size. Review the inventory pack size first.'};
 const store=String(a.store||'').trim().slice(0,120)||'Other';
 const prior=(state.costBases||[]).find(b=>b.inventory_item_id===i.id)||null;
 const basis=costBasisFields({package_quantity:qty,package_price:total,package_unit:unit,store},i.id);
 return {proposal:{type:'priced_purchase',id:uuid(),itemId:i.id,title:i.name,unit:i.unit,before,quantity:qty,total,date,store,pack,version:i.updated_at??null,previous:prior,basis,summary:'Record purchase'},message:'Review the stock increase, purchase expense and latest ingredient cost together. Nothing saved.'};
}
export function localPurchaseCommand(text){
 const s=String(text).trim().replace(/[.!?]+$/,'');
 const m=s.match(/^(?:i (?:just )?bought|bought|record purchase of)\s+(\d+(?:\.\d+)?)\s+(fl oz|[\w]+)\s+(?:of\s+)?(.+?)\s+for\s+\$(\d+(?:\.\d{1,2})?)(?:\s+(?:at|from)\s+(.+))?$/i);
 if(!m)return null;
 return {intent:'priced_purchase',quantity:Number(m[1]),unit:m[2],name:m[3],price:Number(m[4]),...(m[5]?{store:m[5]}:{})};
}
