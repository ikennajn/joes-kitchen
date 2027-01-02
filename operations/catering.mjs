import {recipeCostReport} from './costing.mjs';
import {activeDate} from './domain.mjs';
const clean=(v,max)=>String(v??'').trim().slice(0,max);
export const quoteMoney=c=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(c/100);
export const expenseKeys=['labor','packaging','delivery','overhead'];
const number=v=>v==null||String(v).trim()===''?null:Number(v);
function amount(v,label){const n=number(v);if(n===null)return null;if(!Number.isFinite(n)||n<0||n>1000000||Math.abs(n*100-Math.round(n*100))>0.00001)throw Error(label+' must be a non-negative dollar amount with up to two decimals.');return Math.round(n*100);}
export const quoteLines=o=>(o?.lines||[]).filter(l=>Number(l.quantity)>0);
export function quoteSignature(o){return JSON.stringify([o.id,o.kind,o.label,activeDate(o),quoteLines(o).map(l=>[l.key,l.title,l.variant||'',l.unit,Number(l.quantity)])]);}
export function quoteDefaults(o,state,saved){
 if(saved?.order_signature===quoteSignature(o))return structuredClone(saved.inputs);
 return {lines:quoteLines(o).map(l=>{const m=state.links.find(x=>x.line_key===l.key);return {price:'',recipe:m?.recipe_id||'',factor:m?.yield_units_per_order_unit??'',manual:''};}),labor:'',packaging:'',delivery:'',overhead:'',service:'',tax:'',margin:'',client:'',terms:''};
}
export function cateringReport(o,input,state){
 if(o.kind!=='catering'||o.workflow_status==='cancelled')throw Error('Choose an active catering order.');
 const lines=quoteLines(o);if(!lines.length||lines.length>100||input.lines.length!==lines.length)throw Error('Add up to 100 order lines before preparing a quote.');
 const rows=lines.map((l,i)=>{
  const a=input.lines[i],quantity=Number(l.quantity),price=amount(a.price,'Selling price'),manual=amount(a.manual,'Manual ingredient cost');
  if(!Number.isSafeInteger(quantity)||quantity<1||quantity>100000)throw Error('Check order quantities.');
  let ingredient=null,known=0,missing=0,reason='Choose a published recipe and yield',source=null;
  const recipe=state.recipes.find(r=>r.id===a.recipe),v=recipe&&state.versions.find(v=>v.id===recipe.current_version_id&&v.status==='published'),factor=number(a.factor);
  if(factor!==null&&(!Number.isFinite(factor)||factor<=0||factor>100000))throw Error('Recipe yield per order unit must be positive.');
  if(manual!==null){ingredient=manual*quantity;known=ingredient;reason='Manual estimate';source='manual';}
  else if(v&&factor>0&&Number(v.yield_quantity)>0){
   const items=state.ingredients.filter(x=>x.recipe_version_id===v.id).map(x=>({...x,quantity:x.quantity==null?null:Number(x.quantity)*quantity*factor/Number(v.yield_quantity)}));
   const r=recipeCostReport(items,state.inventory,state.costBases||[],state.costLinks||[]);
   known=Math.round(r.subtotal*100);missing=r.missing.length;
   if(r.complete){ingredient=known;source='recipe';reason=recipe.name;}else reason=items.length?missing+' ingredient cost(s) missing':'Recipe has no ingredients';
  }
  const sales=price===null?null:price*quantity;
  if([ingredient,known,sales].some(n=>n!==null&&(!Number.isSafeInteger(n)||n<0||n>10000000000)))throw Error('Quote amount is too large.');
  return {title:clean(l.title,120),variant:clean(l.variant,80),unit:clean(l.unit,30),quantity,price,sales,ingredient,known,missing,reason,source};
 });
 const expenses=Object.fromEntries(expenseKeys.map(k=>[k,amount(input[k],k)]));
 const service=amount(input.service,'Additional customer charge')??0,tax=amount(input.tax,'Tax');
 const margin=number(input.margin);if(margin!==null&&(!Number.isFinite(margin)||margin<0||margin>=100))throw Error('Target margin must be at least 0 and below 100%.');
 const foodComplete=rows.every(r=>r.sales!==null),costComplete=rows.every(r=>r.ingredient!==null)&&expenseKeys.every(k=>expenses[k]!==null);
 const food=rows.reduce((n,r)=>n+(r.sales??0),0),knownCost=rows.reduce((n,r)=>n+r.known,0)+expenseKeys.reduce((n,k)=>n+(expenses[k]??0),0);
 const revenue=foodComplete?food+service:null,estimatedCost=costComplete?knownCost:null,profit=costComplete&&foodComplete?revenue-estimatedCost:null;
 const actualMargin=profit!==null&&revenue>0?profit/revenue*100:null;
 const suggested=costComplete&&margin!==null?Math.ceil(estimatedCost/(1-margin/100)):null;
 const total=revenue===null?null:revenue+(tax??0);
 const client=clean(input.client,120),terms=clean(input.terms,2000),date=activeDate(o);
 const proposal=foodComplete&&date?['Joe’s Kitchen — Catering estimate',...(client?['Prepared for: '+client]:[]),'Event date: '+date,'',...rows.map(r=>r.quantity+' × '+r.title+(r.variant?' ('+r.variant+')':'')+' @ '+quoteMoney(r.price)+' = '+quoteMoney(r.sales)),'','Food subtotal: '+quoteMoney(food),...(service?['Additional services: '+quoteMoney(service)]:[]),tax===null?'Tax not included; final total subject to applicable tax.':'Tax: '+quoteMoney(tax),(tax===null?'Estimated total before tax: ':'Estimated total: ')+quoteMoney(total),...(terms?['',terms]:[]),'Estimate only — subject to confirmation.'].join('\n'):null;
 return {rows,expenses,service,tax,food,foodComplete,costComplete,knownCost,revenue,estimatedCost,profit,actualMargin,suggested,total,proposal};
}
