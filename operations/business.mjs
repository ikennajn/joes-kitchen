import * as p from './domain.mjs';
import {recipeCostReport} from './costing.mjs';
import {quoteSignature} from './catering.mjs';
export const money=c=>c==null?'—':new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(c/100);
export const periodStart=(today,days)=>p.addDays(today,1-days);
function cents(value){
 if(value==null||String(value).trim()==='')return null;
 const n=Number(value),c=Math.round(n*100);
 return Number.isFinite(n)&&Number.isSafeInteger(c)&&Math.abs(n*100-c)<0.001?c:null;
}
export const paymentKinds=['meal_prep','catering','mixed','other'];
// Server-side: one record per actual Shopify order. Do not duplicate totals across food groups.
export function paymentSnapshot(orders,currency,today,days=30){
 if(currency!=='USD')throw Error('Only USD shop-currency reporting is supported.');
 const start=periodStart(today,days),daily=new Map(),seen=new Set(),prices=new Map();
 for(const o of orders){
  if(!o.id||seen.has(o.id))throw Error('Duplicate or missing order identifier.');seen.add(o.id);
  if(o.test||(o.tags||[]).some(t=>String(t).trim().toLowerCase()==='jk-test'))continue;
  const date=p.localDay(o.createdAt);if(date<start||date>today)continue;
  const m=o.netPaymentSet?.shopMoney,c=cents(m?.amount);
  if(m?.currencyCode!=='USD'||c===null)throw Error('Incomplete USD payment amount.');
  const kinds=new Set((o.lineItems?.nodes||[]).filter(l=>!p.isNonFoodLine(l)).map(p.classifyLine));
  const kind=kinds.size===1&&['meal_prep','catering'].includes([...kinds][0])?[...kinds][0]:kinds.size>1?'mixed':'other';
  const row=daily.get(date)||{date,net:0,orders:0,byKind:Object.fromEntries(paymentKinds.map(k=>[k,{net:0,orders:0}]))};
  row.net+=c;row.orders++;row.byKind[kind].net+=c;row.byKind[kind].orders++;daily.set(date,row);
  for(const l of o.lineItems?.nodes||[]){const id=l.variant?.id,price=cents(l.variant?.price);if(!id||price===null||price<0||p.isNonFoodLine(l))continue;if(prices.has(id)&&prices.get(id)!==price)prices.set(id,null);else if(!prices.has(id))prices.set(id,price);}
 }
 return {start,end:today,daily:[...daily.values()].sort((a,b)=>a.date.localeCompare(b.date)),prices:[...prices].filter(([,price])=>price!==null).map(([id,price])=>({id,price}))};
}
export function paymentPeriod(snapshot,today,days){
 if(!snapshot||snapshot.end!==today||snapshot.start>periodStart(today,days))return null;
 const start=periodStart(today,days),daily=Array.from({length:days},(_,i)=>{const date=p.addDays(start,i);return snapshot.daily.find(x=>x.date===date)||{date,net:0,orders:0,byKind:{}};});
 const byKind=Object.fromEntries(paymentKinds.map(k=>[k,{net:daily.reduce((n,r)=>n+(r.byKind[k]?.net||0),0),orders:daily.reduce((n,r)=>n+(r.byKind[k]?.orders||0),0)}]));
 return {daily,net:daily.reduce((n,r)=>n+r.net,0),orders:daily.reduce((n,r)=>n+r.orders,0),byKind};
}
export function receiptPeriod(receipts,today,days){
 if(!Array.isArray(receipts))return null;
 const start=periodStart(today,days),seen=new Set(),stores=new Map(),daily=new Map();let known=0,missing=0,undated=0,count=0;
 for(const r of receipts){if(r.status!=='confirmed'||!r.id||seen.has(r.id))continue;seen.add(r.id);
  if(!r.purchase_date){undated++;continue;}if(r.purchase_date<start||r.purchase_date>today)continue;
  count++;const c=cents(r.total);if(c===null||c<0){missing++;continue;}
  known+=c;const store=String(r.store_guess||'Unknown store').trim()||'Unknown store';stores.set(store,(stores.get(store)||0)+c);daily.set(r.purchase_date,(daily.get(r.purchase_date)||0)+c);
 }
 return {known,missing,undated,count,stores:[...stores].map(([name,cents])=>({name,cents})).sort((a,b)=>b.cents-a.cents),daily:[...daily].map(([date,cents])=>({date,cents}))};
}
export function dishEconomics(state,prices=[]){
 const lookup=new Map(prices.map(r=>[r.id,r.price])),rows=[];
 const mealLines=new Map();
 for(const o of state.orders)if(o.kind==='meal_prep'&&o.workflow_status!=='cancelled')for(const l of o.lines||[])if(l.key&&l.unit==='portion'&&Number(l.quantity)>0)mealLines.set(l.key,l);
 for(const l of mealLines.values()){
  const link=state.links.find(m=>m.line_key===l.key),recipe=link&&state.recipes.find(r=>r.id===link.recipe_id),v=recipe&&state.versions.find(v=>v.id===recipe.current_version_id&&v.status==='published'),factor=Number(link?.yield_units_per_order_unit),yieldQty=Number(v?.yield_quantity);
  let cost=null,reason='Published recipe or yield missing';
  if(v&&factor>0&&yieldQty>0){const items=state.ingredients.filter(i=>i.recipe_version_id===v.id).map(i=>({...i,quantity:i.quantity==null?null:Number(i.quantity)*factor/yieldQty}));const r=recipeCostReport(items,state.inventory,state.costBases||[],state.costLinks||[]);if(r.complete){cost=Math.round(r.subtotal*100);reason=null;}else reason=items.length?r.missing.length+' ingredient costs missing':'Recipe ingredients missing';}
  const price=lookup.get(l.key)??null;rows.push({key:l.key,title:l.title,variant:l.variant||'',cost,price,contribution:cost!==null&&price!==null?price-cost:null,margin:cost!==null&&price>0?(price-cost)/price*100:null,reason});
 }
 return rows.sort((a,b)=>a.title.localeCompare(b.title)||a.variant.localeCompare(b.variant));
}
export function quotePipeline(state,today){
 const end=p.addDays(today,13);const upcoming=p.horizonOrders(state.orders,today).filter(o=>o.kind==='catering'&&p.activeDate(o)<=end);
 let known=0,priced=0,stale=0;const rows=[];
 for(const o of upcoming){const q=(state.cateringQuotes||[]).find(q=>q.order_id===o.id);const sig=quoteSignature(o);if(!q||q.order_signature!==sig||q.snapshot?.revenue==null||!q.snapshot.foodComplete){if(q)stale++;rows.push({label:o.label,date:p.activeDate(o),revenue:null});continue;}known+=q.snapshot.revenue;priced++;rows.push({label:o.label,date:p.activeDate(o),revenue:q.snapshot.revenue});}
 return {known,priced,stale,total:upcoming.length,rows};
}
export function demandOutlook(state,today){
 const h=p.demandHistory(state.orders,today);
 const popular=[...h.rows].sort((a,b)=>b.total-a.total||a.title.localeCompare(b.title));
 const baseline=h.observedWeeks>=2?popular.map(l=>({key:l.key,title:l.title,variant:l.variant,unit:'portion',quantity:l.total/h.observedWeeks})):null;
 const forecast=baseline?p.ingredientPlan(baseline,state.links,state.recipes,state.versions,state.ingredients):null;
 return {history:h,popular,baseline,forecast};
}
