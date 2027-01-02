import * as p from './domain.mjs';
import {money,paymentPeriod,receiptPeriod,dishEconomics,quotePipeline,demandOutlook} from './business.mjs';
import {recipeCostReport,costBasisFields} from './costing.mjs';
import {orderRef} from './voice-insights.mjs';
export const readIntents=['inventory_list','recipe_list','recipe_cost','order_list','financials','menu_performance','catering_pipeline','purchasing_outlook','dish_economics','catering_estimate'];
export const writeIntents=['set_restock_target','set_package_cost'];
const amount=(n,u)=>n==null?'Unknown':Number(Number(n).toFixed(3))+' '+u;
const label=e=>e.title+(e.variant?' · '+e.variant:'');
const metric=(label,value)=>({label,value});
const row=(name,value,detail='')=>({name,value,detail});
const report=(title,metrics,rows,note,action='insights',id)=>({title,text:[title,...metrics.map(m=>m.label+': '+m.value),...rows.slice(0,8).map(r=>r.name+': '+r.value),note].filter(Boolean).join('. '),action,id,presentation:{kind:'report',metrics,rows,note}});
export function assistantRead(a,{state,today,cycle,finance,receipts}){
 const entries=p.recipeLibrary(state.recipes,state.versions);
 switch(a.intent){
 case 'inventory_list':return report('Inventory',[metric('Items',state.inventory.length)],state.inventory.map(i=>row(i.name,amount(i.current_qty,i.unit),i.par_level==null?'No target':'Target '+amount(i.par_level,i.unit))),'Recorded balances; not necessarily physical counts.','inventory-list');
 case 'recipe_list':return report('Recipe library',[metric('Recipes & variants',entries.length)],entries.map(e=>row(label(e),e.version.status,'Yield '+amount(e.version.yield_quantity,e.version.yield_unit))),'Drafts are not active production recipes.','recipe-list');
 case 'recipe_cost':{
  const matches=p.matchKitchenName(entries,a.name,label);if(matches.length!==1)return report('Recipe cost',[],[],matches.length?'More than one recipe matches. Specify the variant.':'No matching recipe.','recipe-list');
  const e=matches[0],base=e.guide?Number(e.version.yield_quantity)/e.version.factor:Number(e.version.yield_quantity),unit=p.recipeScaleUnit(e),q=a.quantity??base;
  if(!(q>0)||a.quantity!=null&&(e.mode!=='linear'||a.unit&&!p.sameKitchenUnit(a.unit,unit)))return report('Recipe cost',[],[],'Cannot scale this recipe to that yield. Ask for its reference batch.','recipe-list');
  const items=p.recipeAmounts(e,q,state.ingredients).items,r=recipeCostReport(items,state.inventory,state.costBases||[],state.costLinks||[]);
  return {...report(label(e)+' · ingredient cost',[metric(r.complete?'Ingredient cost':'Known subtotal',money(Math.round(r.subtotal*100))),metric('Yield',amount(q,unit)),metric('Missing costs',r.missing.length)],r.rows.map(x=>row(x.ingredient.ingredient_name,x.cost==null?'Unknown':money(Math.round(x.cost*100)),x.reason||'')),(r.complete?'Ingredient cost only; excludes labor, overhead and packaging.':'Incomplete cost; do not treat as total.')+' '+e.version.status+' recipe.','recipe',e.id),quantity:q};
 }
 case 'order_list':{
  const days=a.days||14,end=p.addDays(today,days-1),rows=state.orders.filter(o=>{const d=p.activeDate(o);return (!a.kind||o.kind===a.kind)&&(!a.status||o.workflow_status===a.status)&&(!a.date?d&&d>=today&&d<=end:d===a.date)&&o.source_eligible!==false&&(a.status||!['cancelled','delivered'].includes(o.workflow_status));});
  // Never expose manual labels/customer data to AI. Only public-safe order references.
  return report('Orders',[metric('Order groups',rows.length),metric('Confirmed',rows.filter(o=>o.confirmed).length)],rows.map(o=>row(orderRef(o)||'External order',o.workflow_status.replaceAll('_',' '),p.activeDate(o)+' · '+o.kind.replaceAll('_',' '))),(a.date||today+' to '+end)+' · '+(a.kind||'All types')+' · Eligible records only.','order-list');
 }
 case 'financials':{
  const days=a.days||30,f=paymentPeriod(finance,today,days),r=receiptPeriod(receipts,today,days);
  return report('Business · last '+days+' days',[metric('Shopify net payments',f?money(f.net):'Unavailable'),metric('Shopify orders',f?f.orders:'Unavailable'),metric('Recorded purchases',r?money(r.known):'Unavailable')],f?Object.entries(f.byKind).map(([k,v])=>row(k.replaceAll('_',' '),money(v.net),v.orders+' orders')):[],'Net payments are not profit. Receipts cover confirmed recorded purchases only.'+(r?' '+r.missing+' receipts missing amounts; '+r.undated+' undated.':' Receipt data unavailable.'));
 }
 case 'menu_performance':{
  const d=demandOutlook(state,today);return report('Menu demand',[metric('Observed weeks',d.history.observedWeeks)],d.popular.map(x=>row(x.title+(x.variant?' · '+x.variant:''),x.total+' portions')),'Recorded historical meal prep demand, not all-time sales. Missing weeks are not treated as zero.');
 }
 case 'catering_pipeline':{
  const q=quotePipeline(state,today);
  return report('Catering · next 14 days',[metric('Upcoming',q.total),metric('Priced',q.priced),metric('Estimated revenue',q.priced?money(q.known):'Unavailable')],[],'Saved current estimates only; not received payments. '+q.stale+' stale or incomplete estimates.');
 }
 case 'purchasing_outlook':{
  const d=demandOutlook(state,today);return report('Purchasing outlook',[metric('Observed weeks',d.history.observedWeeks),metric('Missing recipe links',d.forecast?.unmapped.length??'—')],(d.forecast?.items||[]).map(x=>row(x.name,amount(x.quantity,x.unit))),'Historical weekly demand estimate, not a stock-adjusted shopping list. '+(d.forecast?'Review recipe links and stock before purchasing.':'At least two observed weeks are required.'));
 }
 case 'dish_economics':{
  const rows=dishEconomics(state,finance?.prices||[]),known=rows.filter(r=>r.contribution!==null);return report('Dish economics',[metric('Costed & priced',known.length),metric('Menu items',rows.length)],rows.map(r=>row(r.title+(r.variant?' · '+r.variant:''),r.contribution==null?'Incomplete':money(r.contribution)+' contribution',r.reason||'Current price '+money(r.price)+' · ingredients '+money(r.cost))),'Current list prices minus verified ingredient costs; not realized profit.');
 }
 case 'catering_estimate':{
  const matches=state.orders.filter(o=>o.kind==='catering'&&orderRef(o)?.replace(/^#/,'').toLowerCase()===a.name.replace(/^#/,'').toLowerCase());
  if(matches.length!==1)return report('Catering estimate',[],[],'Choose an exact catering order reference.','order-list');
  const o=matches[0];return report('Catering estimate',[metric('Order',orderRef(o))],[],'Open the existing order estimate to review prices and expenses. Nothing changed.','catering-estimate',o.id);
 }
 }
}
export function assistantWrite(a,{state,uuid=()=>crypto.randomUUID()}){
 const matches=p.matchKitchenName(state.inventory,a.name,i=>i.name);
 if(matches.length!==1)return {message:matches.length?'Specify the exact stock item.':'No matching stock item.'};
 const i=matches[0],common={id:uuid(),itemId:i.id,title:i.name,version:i.updated_at??null};
 if(a.intent==='set_restock_target'){
  if(!p.sameKitchenUnit(a.unit,i.unit))return {message:'Use the recorded stock unit: '+i.unit+'.'};
  return {proposal:{...common,type:'restock_target',before:i.par_level??null,quantity:a.quantity,unit:i.unit,summary:'Set restock target'},message:'Review restock target. Stock is unchanged.'};
 }
 let basis;try{basis=costBasisFields({package_quantity:a.quantity,package_price:a.price,package_unit:a.unit},i.id);}catch(e){return {message:e.message};}
 const prior=(state.costBases||[]).find(b=>b.inventory_item_id===i.id);
 return {proposal:{...common,type:'package_cost',basis:{...basis,store:prior?.store||i.store||''},previous:prior??null,summary:'Set verified package cost'},message:'Review package measurement and price. Stock is unchanged.'};
}
// Deterministic examples and fast paths. Unrecognized owner requests go to AI tool routing.
export function localAssistantCommand(text){
 const s=String(text).trim().replace(/[?!]+$/,'');
 if(/^(show |list )?(all |my )?(inventory|stock items)$/i.test(s))return {intent:'inventory_list'};
 if(/^(show |list )?(all |my )?recipes$/i.test(s))return {intent:'recipe_list'};
 if(/^(show |list )?(upcoming |all )?(meal prep |catering )?orders$/i.test(s))return {intent:'order_list',...(/meal prep/i.test(s)?{kind:'meal_prep'}:/catering/i.test(s)?{kind:'catering'}:{})};
 if(/^(business insights|how is business|financials|sales|revenue|how much did i make)(?: (?:in the |last )?(?:last )?(7|30) days)?$/i.test(s))return {intent:'financials',days:/\b7 days\b/.test(s)?7:30};
 if(/^(menu performance|most popular dishes|best selling dishes)$/i.test(s))return {intent:'menu_performance'};
 if(/^catering pipeline$/i.test(s))return {intent:'catering_pipeline'};
 if(/^purchasing outlook$/i.test(s))return {intent:'purchasing_outlook'};
 if(/^dish economics$/i.test(s))return {intent:'dish_economics'};
 let m=s.match(/^(?:cost of|recipe cost for) (.+)$/i);if(m)return {intent:'recipe_cost',name:m[1]};
 m=s.match(/^open (?:catering )?estimate (#[0-9]+|[0-9]+|DEMO-\d+|EXT-[0-9a-f]{8})$/i);if(m)return {intent:'catering_estimate',name:m[1]};
 m=s.match(/^set (?:restock target|par) for (.+) to (\d+(?:\.\d+)?) (.+)$/i);if(m)return {intent:'set_restock_target',name:m[1],quantity:Number(m[2]),unit:m[3]};
 m=s.match(/^set package cost for (.+) to \$(\d+(?:\.\d+)?) for (\d+(?:\.\d+)?) (.+)$/i);if(m)return {intent:'set_package_cost',name:m[1],price:Number(m[2]),quantity:Number(m[3]),unit:m[4]};
 return null;
}
