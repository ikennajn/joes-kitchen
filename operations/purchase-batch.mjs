import * as p from './domain.mjs';
import {purchaseProposal,localPurchaseCommand} from './purchase.mjs';
export const purchaseDraftIntents=['purchase_batch','purchase_add','purchase_correct','purchase_remove','purchase_review'];
export const isPurchaseDraft=r=>['priced_purchase','purchase_batch'].includes(r?.type);
const lineOf=r=>({name:r.title,quantity:r.quantity,unit:r.unit,price:r.total});
const draftLines=r=>r?.type==='purchase_batch'?r.lines:r?.type==='priced_purchase'?[r]:[];
export function purchaseBatchProposal(a,ctx,prior=null){
 const {today,state,uuid=()=>crypto.randomUUID()}=ctx;
 if(prior?.attempted)return {message:'This purchase may already be saved. Retry the same confirmation or verify your receipt history before starting another.'};
 const editing=['purchase_add','purchase_correct','purchase_remove','purchase_review'].includes(a.intent);
 if(editing&&!prior)return {message:'There is no open purchase draft. Start a shopping trip first.'};
 if(a.intent==='purchase_review')return {review:prior,message:'Your current purchase draft is on screen. Nothing saved.'};
 let items=editing?draftLines(prior).map(lineOf):[],store=a.store??(editing?prior.store:undefined),date=a.date??(editing?prior.date:today);
 if(a.intent==='purchase_batch'||a.intent==='purchase_add'){
  if(!Array.isArray(a.items)||!a.items.length)return {message:'Include each item, measured quantity, unit and total paid.'};
  if(editing&&(a.store&&a.store!==prior.store||a.date&&a.date!==prior.date))return {message:'The open draft is for '+prior.store+' on '+prior.date+'. Start a separate trip or explicitly correct its store or date.'};
  items.push(...a.items.map(i=>({name:i.name,quantity:i.quantity,unit:i.unit,price:i.total_price})));
 }else if(['purchase_correct','purchase_remove'].includes(a.intent)){
  const hasLine=a.name||a.quantity!=null||a.unit||a.price!=null||a.intent==='purchase_remove';
  if(hasLine){
   const match=a.name?p.matchKitchenName(items,a.name,i=>i.name):items.length===1?items:[];
   if(match.length!==1)return {message:'Specify the exact item in the open purchase.'};
   const index=items.indexOf(match[0]);
   if(a.intent==='purchase_remove')items.splice(index,1);
   else items[index]={...items[index],...(a.quantity!=null?{quantity:a.quantity}:{}),...(a.unit?{unit:a.unit}:{}),...(a.price!=null?{price:a.price}:{})};
  }
 }
 if(!items.length)return {message:'Discard the draft to remove the final item.'};
 if(items.length>20)return {message:'A shopping trip can contain up to 20 different items.'};
 const lines=[];
 for(const item of items){
  const result=purchaseProposal({...item,date,store},{state,today,uuid});
  if(!result.proposal)return {message:item.name+': '+result.message};
  if(lines.some(l=>l.itemId===result.proposal.itemId))return {message:'The draft already includes '+result.proposal.title+'. Correct its combined measured quantity and total instead of adding a duplicate.'};
  lines.push(result.proposal);
 }
 const cents=lines.reduce((n,l)=>n+Math.round(l.total*100),0);
 if(!Number.isSafeInteger(cents)||cents>100000000)return {message:'Combined purchase total is too large.'};
 const r={type:'purchase_batch',id:editing?prior.id:uuid(),title:'Shopping trip',summary:'Record '+lines.length+' purchases',lines,total:cents/100,date,store:lines[0].store};
 return {proposal:r,message:lines.length+' items · $'+r.total.toFixed(2)+' total. Review the shopping trip. Nothing saved.'};
}
// Exact local follow-up commands. Other natural-language wording routes through the AI.
export function localPurchaseDraftCommand(text){
 const s=String(text).trim().replace(/[.!?]+$/,'');
 if(/^(?:show|review|list) (?:my |the |current )?(?:purchase|shopping trip|purchase draft)$/i.test(s))return {intent:'purchase_review'};
 let m=s.match(/^remove (.+?) from (?:the |my )?(?:purchase|shopping trip|draft)$/i);
 if(m)return {intent:'purchase_remove',name:m[1]};
 m=s.match(/^(?:actually[,]?\s+)?(.+?) (?:was|cost) \$(\d+(?:\.\d{1,2})?)$/i);
 if(m)return {intent:'purchase_correct',...(/^it$/i.test(m[1])?{}:{name:m[1]}),price:Number(m[2])};
 m=s.match(/^change (.+?) (?:price|total) to \$(\d+(?:\.\d{1,2})?)$/i);
 if(m)return {intent:'purchase_correct',name:m[1],price:Number(m[2])};
 m=s.match(/^change (?:the )?(?:purchase )?store to (.+)$/i);
 if(m)return {intent:'purchase_correct',store:m[1]};
 const append=/^(?:and|also|add to (?:the |my )?(?:purchase|shopping trip))\s+/i.test(s);
 const prefix=append?/^(?:and|also|add to (?:the |my )?(?:purchase|shopping trip))\s+(?:i bought\s+)?/i:/^(?:i (?:just )?bought|bought|record purchase of)\s+/i;
 if(!prefix.test(s))return null;
 const rest=s.replace(prefix,''),store=rest.match(/\s+(?:at|from)\s+([^$,;]+)$/i);
 const body=store?rest.slice(0,store.index):rest;
 // Split only after a price, so "mac and cheese" can remain an item name.
 const parts=body.split(/(?<=\d)(?:,\s*(?:and\s+)?|;\s*|\s+and\s+)(?=\d)/i);
 if(!append&&parts.length<2)return null;
 const items=parts.map(x=>localPurchaseCommand('bought '+x));
 if(items.some(x=>!x))return null;
 return {intent:append?'purchase_add':'purchase_batch',items:items.map(x=>({name:x.name,quantity:x.quantity,unit:x.unit,total_price:x.price})),...(store?{store:store[1]}:{})};
}
