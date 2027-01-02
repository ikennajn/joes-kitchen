const LA='America/Los_Angeles';
const dateFmt=new Intl.DateTimeFormat('en-CA',{timeZone:LA,year:'numeric',month:'2-digit',day:'2-digit'});
export function localDay(at=new Date()){const d=Object.fromEntries(dateFmt.formatToParts(new Date(at)).map(x=>[x.type,x.value]));return `${d.year}-${d.month}-${d.day}`;}
export function addDays(day,n){const d=new Date(`${day}T12:00:00Z`);d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);}
export function upcomingMonday(day=localDay()){const n=new Date(day+'T12:00:00Z').getUTCDay();return addDays(day,(8-n)%7);}
export function deliveryForOrder(at){const day=localDay(at),mon=upcomingMonday(day);return day>addDays(mon,-4)?addDays(mon,7):mon;}
export function cycleState(mon,day=localDay()){return {cutoff:addDays(mon,-4),closed:day>addDays(mon,-4)};}
const normalize=v=>String(v||'').trim().toLowerCase();
// Exclude verified non-food products and exact custom fee lines. Reward food and event dishes remain reviewable.
export function isNonFoodLine(line){const type=normalize(line.product?.productType),tags=(line.product?.tags||[]).map(normalize),title=normalize(line.title);return type==='service'||tags.includes('_rush-fee')||tags.includes('jk-reward-token')||(!line.product&&['delivery','delivery fee','rush fee'].includes(title));}
export function classifyLine(line){const typ=normalize(line.product?.productType),tags=(line.product?.tags||[]).map(normalize),attributes=(line.customAttributes||[]).map(x=>x.key);if(typ==='catering'||tags.includes('catering'))return 'catering';if(typ==='meal prep'||tags.includes('meal-prep')||attributes.includes('_meal_prep'))return 'meal_prep';return 'unclassified';}
export function normalizeShopifyOrder(order){
 if(order.test||(order.tags||[]).some(t=>normalize(t)==='jk-test'))return [];
 if(order.lineItems?.pageInfo?.hasNextPage)throw new Error('An order has more than 100 lines; import requires complete line pagination.');
 const groups={};for(const line of order.lineItems?.nodes||[]){if(isNonFoodLine(line))continue;const kind=classifyLine(line),qty=Number(line.currentQuantity);if(!Number.isFinite(qty)||qty<0)throw new Error('Invalid line quantity');(groups[kind]??=[]).push({key:line.variant?.id||`line:${line.id}`,title:line.title,variant:line.variantTitle||'',quantity:qty,unit:kind==='meal_prep'?'portion':kind==='catering'?'order unit':'unknown'});}
 return Object.entries(groups).map(([kind,lines])=>{const financial=order.displayFinancialStatus,fulfillment=order.displayFulfillmentStatus;const eligible=financial==='PAID'&&fulfillment==='UNFULFILLED'&&!order.cancelledAt&&lines.some(l=>l.quantity>0);return {source:'shopify',source_key:`${order.id}:${kind}`,label:order.name,kind,source_created_at:order.createdAt,source_updated_at:order.updatedAt,source_state:order.cancelledAt?'CANCELLED':`${financial}/${fulfillment}`,source_eligible:eligible,assigned_date:kind==='meal_prep'?deliveryForOrder(order.createdAt):null,lines,confirmed:kind==='meal_prep'&&eligible};});
}
export function canClassify(order){return order.source!=='shopify'||String(order.source_key).endsWith(':unclassified');}
export function unitsForKind(lines,kind){return lines.map(l=>({...l,unit:kind==='meal_prep'?'portion':kind==='catering'?'order unit':'unknown'}));}
export function preserveClassification(previous,incoming){if(incoming.kind==='unclassified'&&canClassify(previous)&&['meal_prep','catering'].includes(previous.kind)){return {...incoming,kind:previous.kind,lines:unitsForKind(incoming.lines,previous.kind)};}return incoming;}
export function activeDate(order){return order.date_override||order.assigned_date||null;}
export function isPlannable(order){return !!order.confirmed&&order.source_eligible!==false&&order.kind!=='unclassified'&&!!activeDate(order)&&!['delivered','cancelled'].includes(order.workflow_status);}
export function mealCycle(orders,mon){return orders.filter(o=>o.kind==='meal_prep'&&activeDate(o)===mon&&isPlannable(o));}
export function horizonOrders(orders,from,days=14){const end=addDays(from,days-1);return orders.filter(o=>isPlannable(o)&&activeDate(o)>=from&&activeDate(o)<=end);}
export function reviewOrders(orders){return orders.filter(o=>!['delivered','cancelled'].includes(o.workflow_status)&&((o.source_eligible!==false&&(!o.confirmed||!activeDate(o)||o.kind==='unclassified'))||String(o.source_state||'').includes('PARTIALLY_FULFILLED')));}
export function aggregateLines(orders){const result=new Map();for(const o of orders){if(!isPlannable(o))continue;for(const l of o.lines||[]){const qty=Number(l.quantity);if(!Number.isFinite(qty)||qty<=0)continue;const row=result.get(l.key)||{key:l.key,title:l.title,variant:l.variant||'',unit:l.unit,quantity:0};row.quantity+=qty;result.set(l.key,row);}}return [...result.values()].sort((a,b)=>a.title.localeCompare(b.title));}
const nround=n=>Math.round((n+Number.EPSILON)*10000)/10000;
export function ingredientPlan(lines,maps,recipes,versions,ingredients){
 const needed=new Map(),unmapped=[];const rm=new Map(recipes.map(x=>[x.id,x])),vm=new Map(versions.map(x=>[x.id,x])),mm=new Map(maps.map(x=>[x.line_key,x]));
 for(const line of lines){const m=mm.get(line.key),recipe=m&&rm.get(m.recipe_id),version=recipe&&vm.get(recipe.current_version_id),factor=Number(m?.yield_units_per_order_unit),yieldQty=Number(version?.yield_quantity);const ri=ingredients.filter(x=>x.recipe_version_id===version?.id);
  if(!m||!recipe||!version||version.status!=='published'||!(factor>0)||!(yieldQty>0)||!version.yield_unit||!ri.length){unmapped.push({...line,reason:!m?'Recipe not linked':'Published recipe or yield missing'});continue;}
  for(const i of ri){const qty=Number(i.quantity)*line.quantity*factor/yieldQty;if(!Number.isFinite(qty)||qty<0)continue;const key=(i.inventory_item_id||`name:${normalize(i.ingredient_name)}`)+'|'+normalize(i.unit);const row=needed.get(key)||{key,name:i.ingredient_name,unit:i.unit,inventoryId:i.inventory_item_id,quantity:0};row.quantity+=qty;needed.set(key,row);}
 }
 return {items:[...needed.values()].map(x=>({...x,quantity:nround(x.quantity)})).sort((a,b)=>a.name.localeCompare(b.name)),unmapped};
}
export function shortage(required,onHand){if(onHand===null||onHand===undefined||onHand==='')return null;const quantity=Number(onHand);return Number.isFinite(quantity)&&quantity>=0?nround(Math.max(0,required-quantity)):null;}
export const workflow=['confirmed','preparing','ready','out_for_delivery','delivered'];
export function messageFor(o){const d=activeDate(o)||'your scheduled date';return {confirmed:`Your Joe’s Kitchen order is confirmed for ${d}.`,preparing:'We’re preparing your Joe’s Kitchen order.',ready:'Your meals have been prepared and packaged.',out_for_delivery:'Your order is on its way!',delivered:'Your order has been delivered. Thank you for choosing Joe’s Kitchen!'}[o.workflow_status]||'Order update pending.';}

// Guide snapshots are draft versions in the existing private recipe database.
// They are NEVER used by ingredientPlan until a separate approved recipe is published and linked.
export function guideDrafts(versions){
 return versions.filter(v=>v.status==='draft'&&String(v.description||'').startsWith('Guide 2027-01-01 | ')).map(v=>{
  const [marker,title,variant,factor,mode]=v.description.split(' | ');
  return {...v,title,variant,factor:Number(factor),mode,review:String(v.notes||'').split('\n')[0].replace(/^REVIEW: /,'')};
 }).filter(v=>v.title&&v.variant&&Number.isFinite(v.factor)&&v.factor>0&&['linear','batch','unresolved'].includes(v.mode));
}
export function guideForLine(line,drafts){
 if(line.unit!=='portion')return null;
 const variant=normalize(line.variant)||'regular';
 const matches=drafts.filter(v=>normalize(v.title)===normalize(line.title)&&normalize(v.variant)===variant);
 return matches.length===1?matches[0]:null;
}
export function guidePreview(draft,quantity,ingredients){
 const yieldQty=Number(draft.yield_quantity),ordered=Number(quantity);
 if(draft.mode==='unresolved'||!(yieldQty>0)||!(ordered>0))return {mode:'unresolved',items:[]};
 const multiplier=draft.mode==='batch'?1:ordered*draft.factor/yieldQty;
 const items=ingredients.filter(i=>i.recipe_version_id===draft.id).sort((a,b)=>(a.position??0)-(b.position??0)).map(i=>({...i,quantity:nround(Number(i.quantity)*multiplier)}));
 return {mode:draft.mode,items,batchYield:yieldQty,ordered,multiplier};
}
