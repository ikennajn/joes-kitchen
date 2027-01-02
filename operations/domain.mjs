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
  if(!m||!recipe||!version||version.status!=='published'||!Number.isFinite(factor)||!(factor>0)||!Number.isFinite(yieldQty)||!(yieldQty>0)||!version.yield_unit||!ri.length){unmapped.push({...line,reason:!m?'Recipe not linked':'Published recipe or yield missing'});continue;}
  if(ri.some(i=>i.quantity==null||String(i.quantity).trim()===''||!Number.isFinite(Number(i.quantity))||Number(i.quantity)<0||!Number.isFinite(Number(i.quantity)*line.quantity*factor/yieldQty)||!String(i.unit||'').trim()||!String(i.ingredient_name||'').trim())){unmapped.push({...line,reason:'Recipe ingredient amount or unit missing'});continue;}
  for(const i of ri){const qty=Number(i.quantity)*line.quantity*factor/yieldQty;if(!Number.isFinite(qty)||qty<0)continue;const key=(i.inventory_item_id||`name:${normalize(i.ingredient_name)}`)+'|'+normalize(i.unit);const row=needed.get(key)||{key,name:i.ingredient_name,unit:i.unit,inventoryId:i.inventory_item_id,quantity:0};row.quantity+=qty;needed.set(key,row);}
 }
 return {items:[...needed.values()].map(x=>({...x,quantity:nround(x.quantity)})).sort((a,b)=>a.name.localeCompare(b.name)),unmapped};
}
export function shortage(required,onHand){if(onHand===null||onHand===undefined||onHand==='')return null;const quantity=Number(onHand);return Number.isFinite(quantity)&&quantity>=0?nround(Math.max(0,required-quantity)):null;}
export const workflow=['confirmed','preparing','ready','out_for_delivery','delivered'];
export function messageFor(o){const d=activeDate(o)||'your scheduled date';return {confirmed:`Your Joe’s Kitchen order is confirmed for ${d}.`,preparing:'We’re preparing your Joe’s Kitchen order.',ready:o.kind==='catering'?'Your catering order is ready.':'Your meals have been prepared and packaged.',out_for_delivery:'Your order is on its way!',delivered:'Your order has been delivered. Thank you for choosing Joe’s Kitchen!'}[o.workflow_status]||'Order update pending.';}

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

// Shared prep definitions are private draft recipes, not hard-coded formulae.
export function guideComponents(versions){
 const seen=new Set(),duplicates=new Set(),out=[];
 for(const v of versions){
  if(v.status!=='draft'||!String(v.description||'').startsWith('Guide component 2027-01-01 | '))continue;
  const first=String(v.notes||'').split('\n')[0];if(!first.startsWith('COMPONENT: '))continue;
  let c;try{c=JSON.parse(first.slice(11))}catch{continue}
  if(!c||typeof c.key!=='string'||!/^[a-z0-9-]+$/.test(c.key)||v.description.split(' | ')[1]!==c.key||typeof c.name!=='string'||typeof c.unit!=='string'||!['ratio','batch','unknown','review','jar'].includes(c.mode)||!Array.isArray(c.rules)||!c.rules.length)continue;
  if(seen.has(c.key))duplicates.add(c.key);seen.add(c.key);
  out.push({...c,versionId:v.id,yieldQuantity:Number(v.yield_quantity),sourceNotes:String(v.notes||'').split('\n').slice(2).join('\n')});
 }
 return out.filter(c=>!duplicates.has(c.key));
}
function componentRuleMatches(rule,line,draft,ingredient){
 if(!rule||!draft)return false;
 if(rule.title&&normalize(rule.title)!==normalize(line.title))return false;
 if(rule.variant&&normalize(rule.variant)!==normalize(draft.variant))return false;
 return rule.kind==='plate'?!ingredient:rule.kind==='ingredient'&&!!ingredient&&normalize(rule.name)===normalize(ingredient.ingredient_name)&&normalize(rule.unit)===normalize(ingredient.unit);
}
export function sharedPrepPlan(lines,versions,ingredients,checks,date){
 const drafts=guideDrafts(versions),components=guideComponents(versions),uncovered=[],rows=[];
 const matched=lines.map(line=>({line,draft:guideForLine(line,drafts)}));
 for(const {line,draft} of matched)if(!draft||draft.mode!=='linear')uncovered.push({...line,reason:!draft?'No exact guide draft':draft.mode==='batch'?'Choose batch size':'Resolve recipe version'});
 for(const c of components){
  let required=0;const sources=[],blocked=[];
  for(const {line,draft} of matched){
   if(!draft||!(Number(line.quantity)>0))continue;
   const ii=ingredients.filter(i=>i.recipe_version_id===draft.id);
   const plateRules=c.rules.filter(r=>componentRuleMatches(r,line,draft,null));
   const ingredientRows=ii.filter(i=>c.rules.some(r=>componentRuleMatches(r,line,draft,i)));
   if(!plateRules.length&&!ingredientRows.length)continue;
   if(draft.mode!=='linear'||c.mode==='review'||!(Number(draft.yield_quantity)>0)){blocked.push(line.title);continue;}
   const amount=plateRules.reduce((sum,r)=>sum+(Number(r.quantity)>0?Number(r.quantity)*Number(line.quantity):0),0)+ingredientRows.reduce((sum,i)=>sum+(Number(i.quantity)>0?Number(i.quantity)*Number(line.quantity)*draft.factor/Number(draft.yield_quantity):0),0);
   if(amount>0){required+=amount;sources.push({name:line.title,variant:draft.variant,quantity:nround(amount),estimated:ingredientRows.some(i=>/estimate|approximate/i.test(i.preparation_note||''))});}
  }
  if(!required&&!blocked.length)continue;
  required=nround(required);
  const stockKey='guide-prep:'+c.key+'|'+c.unit,rawKey=c.raw?'guide-raw:'+c.key+'|'+c.raw.unit:null;
  const check=checks.find(s=>s.plan_date===date&&s.ingredient_key===stockKey), rawCheck=checks.find(s=>s.plan_date===date&&s.ingredient_key===rawKey);
  const make=blocked.length?null:shortage(required,check?.quantity);
  let rawNeeded=null,batches=null;
  if(make!==null&&c.raw&&typeof c.raw.unit==='string'){
   if(c.mode==='ratio'&&Number(c.raw.perUnit)>0)rawNeeded=nround(make*Number(c.raw.perUnit));
   if(c.mode==='batch'&&c.yieldQuantity>0&&Number(c.raw.perBatch)>0){batches=Math.ceil(make/c.yieldQuantity);rawNeeded=nround(batches*Number(c.raw.perBatch));}
  }
  const rawShortage=rawNeeded===null?null:rawNeeded===0?0:shortage(rawNeeded,rawCheck?.quantity);
  rows.push({...c,required,sources,blocked,stockKey,rawKey,check,rawCheck,make,rawNeeded,rawShortage,batches});
 }
 return {rows,uncovered,matched:matched.length-uncovered.length};
}

// Order-driven weekly checklist. Completion belongs to the selected cycle and
// the actual work it represented; an order-quantity change reopens affected work.
function scheduleFingerprint(value){
 const s=JSON.stringify(value);let a=2166136261,b=2246822519;
 for(let i=0;i<s.length;i++){const n=s.charCodeAt(i);a=Math.imul(a^n,16777619);b=Math.imul(b^n,3266489917);}
 return (a>>>0).toString(16).padStart(8,'0')+(b>>>0).toString(16).padStart(8,'0');
}
export function productionSchedule({cycle,today,orders=[],versions=[],ingredients=[],links=[],recipes=[],checks=[],tasks=[]}){
 const active=mealCycle(orders,cycle),lines=aggregateLines(active),drafts=guideDrafts(versions),shared=sharedPrepPlan(lines,versions,ingredients,checks,cycle),purchase=ingredientPlan(lines,links,recipes,versions,ingredients);
 const days=[-4,-3,-1,0].map(n=>addDays(cycle,n)),groups=days.map(date=>({date,tasks:[]}));
 const [thu,fri,sun,mon]=days;
 const lineSig=l=>[l.key,l.title,l.variant,l.quantity,guideForLine(l,drafts)?.id||null,links.find(m=>m.line_key===l.key)?.recipe_id||null,recipes.find(r=>r.id===links.find(m=>m.line_key===l.key)?.recipe_id)?.current_version_id||null];
 const signature=ls=>ls.map(lineSig).sort((a,b)=>String(a[0]).localeCompare(String(b[0])));
 const roster=active.map(o=>[o.id,o.lines.map(l=>[l.key,l.quantity,l.variant||'']).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))) ]).sort((a,b)=>String(a[0]).localeCompare(String(b[0])));
 const qty=(n,u)=>Number(n).toLocaleString('en-US',{maximumFractionDigits:2})+' '+u;
 const add=(date,id,title,detail,nav,kind,identity=[],autoDone=false)=>{
  const key='schedule:v1:'+id+':'+scheduleFingerprint(identity);
  const done=kind==='manual'?tasks.some(t=>t.cycle_date===cycle&&t.task_key===key&&t.completed===true):autoDone;
  groups.find(g=>g.date===date).tasks.push({key,id,date,title,detail,nav,kind,done});
 };
 const manual=(date,id,title,detail,nav,identity)=>add(date,id,title,detail,nav,'manual',identity);
 const action=(date,id,title,detail,nav)=>add(date,id,title,detail,nav,'action');
 add(thu,'cutoff','Meal prep order cutoff','Thursday at 11:59 PM Pacific','orders','milestone',[],today>thu);
 if(!lines.length)return {groups:groups.filter(g=>g.tasks.length),tasks:groups.flatMap(g=>g.tasks),activeOrders:active.length,portions:0};
 const allSig=signature(lines),portions=lines.reduce((n,l)=>n+l.quantity,0);
 manual(fri,'roster','Confirm delivery roster',active.length+' orders · '+portions+' portions','orders',roster);
 if(purchase.unmapped.length)action(fri,'recipes','Review recipe links',purchase.unmapped.length+' menu item(s) need an approved recipe or yield.','production');
 const missingChecks=purchase.items.filter(i=>shortage(i.quantity,checks.find(c=>c.plan_date===cycle&&c.ingredient_key===i.key)?.quantity)===null).length;
 const componentChecks=shared.rows.filter(c=>!c.optional&&!c.blocked.length&&(c.make===null||c.rawNeeded>0&&c.rawShortage===null)).length;
 if(missingChecks+componentChecks>0)action(fri,'stock','Check available stock',componentChecks+' shared component(s) · '+missingChecks+' approved ingredient(s) to check','shopping');
 const uncertainBatches=shared.uncovered.filter(l=>l.reason==='Choose batch size');
 if(uncertainBatches.length)manual(fri,'batch-review','Choose reference batch sizes',uncertainBatches.map(l=>l.title).join(', ')+' · confirm actual demand before preparing','production',signature(uncertainBatches));
 manual(fri,'shopping','Review and finish shopping',purchase.unmapped.length?'Draft requirements only; resolve missing recipe amounts before relying on the list.':'Check your purchasing list and confirm supplies.','shopping',allSig);
 // Guide-specific prep is proposed for the day before; no storage/shelf-life assumptions.
 const forTitles=ts=>lines.filter(l=>ts.includes(normalize(l.title)));
 const addPrep=(id,title,ls,detail)=>{if(ls.length)manual(sun,id,title,detail+' · '+ls.map(l=>l.title).join(', '),'production',signature(ls));};
 for(const c of shared.rows.filter(c=>!c.optional&&!c.blocked.length)){
  if(c.make===null)continue;
  if(c.make>0)manual(sun,'component-'+c.key,'Prepare '+c.name.toLowerCase(),qty(c.make,c.unit)+' draft shortage · check the recipe notes first.','production',[c.key,c.required,c.make,c.sources.map(s=>[s.name,s.variant,s.quantity])]);
 }
 addPrep('chicken','Prepare chicken and marinades',forTitles(['jollof rice plate','rasta pasta plate','butter wrap plate']),'Confirm prep and storage timing; keep components separate as needed');
 addPrep('produce','Prep vegetables and sauces',forTitles(['rasta pasta plate','beef alfredo plate','the efo plate','the ofada plate','goatmeat stirfry plate','the seafood plate','butter wrap plate','jollof rice plate']),'Use your approved recipe amounts');
 const jars=shared.rows.filter(c=>c.optional);
 if(jars.length)manual(sun,'jars','Check optional spice jars',jars.map(c=>c.name+' · '+qty(c.required,c.unit)).join(' / ')+' · use instead of individual dry spices','production',jars.map(c=>[c.key,c.required]));
 const healthy=lines.filter(l=>normalize(l.variant)==='healthy');
 addPrep('healthy','Review Healthy recipe prep',healthy,'Confirm the correct variant before prepping');
 const rank=['jollof rice plate','the efo plate','the ofada plate','goatmeat stirfry plate','rasta pasta plate','beef alfredo plate','the seafood plate','butter wrap plate'];
 const buckets=new Map();
 for(const l of lines){const k=normalize(l.title),arr=buckets.get(k)||[];arr.push(l);buckets.set(k,arr);}
 const ordered=[...buckets.entries()].sort(([a],[b])=>{const i=rank.indexOf(a),j=rank.indexOf(b);return (i<0?rank.length:i)-(j<0?rank.length:j)||a.localeCompare(b);});
 for(const [key,ls] of ordered){
  const info=ls.map(l=>l.quantity+' '+(l.variant||'Regular')).join(' · ');
  const note=key==='jollof rice plate'?' · confirm base batch and goat stock first':key==='the efo plate'||key==='the ofada plate'?' · use shared prepared meats as planned':key==='rasta pasta plate'?' · choose jar or individual spices':'';
  manual(mon,'cook-'+scheduleFingerprint(key),'Cook '+ls[0].title,info+note,'production',signature(ls));
 }
 manual(mon,'pack','Portion and label orders',portions+' portions · verify against '+active.length+' delivery orders','fulfillment',roster);
 action(mon,'fulfill','Review delivery statuses','Use Fulfillment to track each order; no status is changed by the checklist.','fulfillment');
 return {groups:groups.filter(g=>g.tasks.length),tasks:groups.flatMap(g=>g.tasks),activeOrders:active.length,portions};
}
export function dailySchedule(schedule,today,limit=3){
 const pending=schedule.tasks.filter(t=>!t.done),due=pending.filter(t=>t.date<=today),future=pending.filter(t=>t.date>today);
 const nextDate=future[0]?.date;
 return {due:due.length,items:(due.length?due:future.filter(t=>t.date===nextDate)).slice(0,limit),nextDate:due.length?null:nextDate||null};
}

// Inventory remains the source of reference counts, stores and par levels.
// Package counts must never be interpreted as recipe ingredient quantities.
const inventoryPhysicalUnits=new Set(['g','kg','mg','lb','lbs','oz','ml','l','fl oz','cup','cups','tbsp','tsp','qt','gal']);
export function recordedStockCandidate(item,inv){
 if(!inv||item.inventoryId!==inv.id||!inventoryPhysicalUnits.has(normalize(item.unit))||normalize(item.unit)!==normalize(inv.unit)||inv.current_qty==null||inv.current_qty===''||!Number.isFinite(Number(inv.current_qty))||Number(inv.current_qty)<0)return null;
 return Number(inv.current_qty);
}
export function purchaseRows(requirements,inventory,checks,date){
 const refs=new Map(inventory.map(i=>[i.id,i]));
 return requirements.map((i,n)=>{const inv=refs.get(i.inventoryId),check=checks.find(c=>c.plan_date===date&&c.ingredient_key===i.key);return {i,n,inv,check,buy:shortage(i.quantity,check?.quantity),store:String(inv?.store||'').trim()||'No store assigned',candidate:recordedStockCandidate(i,inv)};});
}
export function groupStores(rows){
 const grouped=new Map();
 for(const row of rows){const store=String(row.store||'').trim()||'No store assigned';if(!grouped.has(store))grouped.set(store,[]);grouped.get(store).push(row);}
 return [...grouped].sort(([a],[b])=>a==='No store assigned'?1:b==='No store assigned'?-1:a.localeCompare(b)).map(([store,items])=>({store,items}));
}
export function replenishmentCandidates(inventory){
 return inventory.filter(i=>i.current_qty!=null&&i.current_qty!==''&&i.par_level!=null&&i.par_level!==''&&Number.isFinite(Number(i.current_qty))&&Number(i.current_qty)>=0&&Number.isFinite(Number(i.par_level))&&Number(i.par_level)>Number(i.current_qty)).map(i=>({...i,restock:nround(Number(i.par_level)-Number(i.current_qty)),store:String(i.store||'').trim()||'No store assigned'}));
}

// Low stock is based on recorded par targets, not estimated recipe requirements.
export function lowStockReport(inventory,today=localDay()){
 const num=v=>v==null||String(v).trim()===''||!Number.isFinite(Number(v))||Number(v)<0?null:Number(v);
 const items=[],needsCount=[],noTarget=[];
 for(const i of inventory){
  const onHand=num(i.current_qty),target=num(i.par_level),unit=i.unit||'units';
  const counted=i.quantity_source==='counted'&&!!i.last_verified_at&&!Number.isNaN(Date.parse(i.last_verified_at))&&localDay(i.last_verified_at)>=addDays(today,-7)&&localDay(i.last_verified_at)<=today;
  const row={id:i.id,name:i.name,unit,onHand,target,restock:onHand!=null&&target!=null?Math.max(0,nround(target-onHand)):null,store:String(i.store||'').trim(),counted};
  if(onHand===0||(onHand!=null&&target!=null&&onHand<target))items.push(row);
  if(onHand==null)needsCount.push(row);
  if(target==null)noTarget.push(row);
 }
 items.sort((a,b)=>Number(b.onHand===0)-Number(a.onHand===0)||String(a.name).localeCompare(String(b.name)));
 return {items,needsCount,noTarget,total:inventory.length,out:items.filter(i=>i.onHand===0).length,unverified:items.filter(i=>!i.counted).length};
}

// Missing delivery weeks are unknown, not zero demand.
export function demandHistory(orders,referenceDay,windowWeeks=8){
 const end=upcomingMonday(referenceDay),start=addDays(end,-windowWeeks*7),weeks=new Set(),dishes=new Map(),seen=new Set();let orderCount=0;
 for(const o of orders){
  const date=activeDate(o),identity=o.source_key||o.id;
  if(!identity||seen.has(identity)||o.kind!=='meal_prep'||!date||date<start||date>=end||date>=referenceDay||upcomingMonday(date)!==date||o.workflow_status==='cancelled')continue;
  const historical=o.source==='shopify'?o.source_state==='PAID/FULFILLED'||o.source_state==='PAID/UNFULFILLED'&&o.workflow_status==='delivered'&&o.confirmed&&o.source_eligible!==false:o.workflow_status==='delivered'&&o.confirmed&&o.source_eligible!==false;
  if(!historical)continue;
  const lines=(o.lines||[]).filter(l=>l.unit==='portion'&&l.key&&Number.isFinite(Number(l.quantity))&&Number(l.quantity)>0);
  if(!lines.length)continue;
  seen.add(identity);weeks.add(date);orderCount++;
  for(const l of lines){const d=dishes.get(l.key)||{key:l.key,title:l.title,variant:l.variant||'',total:0,weeks:new Set()};d.total+=Number(l.quantity);d.weeks.add(date);dishes.set(l.key,d);}
 }
 const rows=[...dishes.values()].map(d=>({...d,weeks:d.weeks.size,weeklyAverage:nround(d.total/weeks.size)})).sort((a,b)=>b.weeks-a.weeks||b.total-a.total||a.title.localeCompare(b.title));
 return {start,end,observedWeeks:weeks.size,windowWeeks,orderCount,rows,recurring:rows.filter(d=>d.weeks>=2)};
}
export function stockCountValue(value){if(value==null||String(value).trim()==='')return null;const n=Number(value);return Number.isFinite(n)&&n>=0?n:null;}

// A subsequent physical count invalidates earlier linked plan checks. Prepared
// component checks remain independent since their units describe a different state.
export function currentPlanChecks(checks,inventory){
 const refs=new Map(inventory.map(i=>[i.id,i]));
 return checks.filter(c=>{const id=String(c.ingredient_key||'').split('|')[0],inv=refs.get(id);if(!inv)return true;const stamps=[Date.parse(inv.last_verified_at),Date.parse(inv.updated_at)].filter(Number.isFinite);const verified=stamps.length?Math.max(...stamps):NaN,checked=Date.parse(c.checked_at);return !Number.isFinite(verified)||Number.isFinite(checked)&&checked>=verified;});
}

// OCR is untrusted. Suggest only exact unique aliases or names; require review.
export function receiptReviewItems(items,store,inventory,aliases=[]){
 if(!Array.isArray(items)||!items.length||items.length>150)throw new Error('No readable items, or too many items. Try a clearer receipt.');
 return items.map(line=>{
  const name=String(line?.name||line?.raw||'').trim().slice(0,200),raw=String(line?.raw||name).trim().slice(0,300);
  if(!name)throw new Error('A receipt item is missing its name.');
  const ids=[...new Set(aliases.filter(a=>normalize(a.store)===normalize(store)&&normalize(a.raw_name)===normalize(raw)&&inventory.some(i=>i.id===a.inventory_id)).map(a=>a.inventory_id))];
  const exact=inventory.filter(i=>normalize(i.name)===normalize(name));
  const suggestion=ids.length===1?ids[0]:ids.length===0&&exact.length===1?exact[0].id:'';
  const quantity=line.qty==null||line.qty===''?null:Number(line.qty),price=line.price==null||line.price===''?null:Number(line.price);
  return {name,raw,qty:Number.isFinite(quantity)&&quantity>0?quantity:null,price:Number.isFinite(price)&&price>=0?price:null,action:'decide',inventoryId:suggestion,applyPrice:false};
 });
}
export function receiptLineValid(line,inventory){
 if(line.action==='skip')return true;
 const inv=inventory.find(i=>i.id===line.inventoryId);
 return line.action==='match'&&!!inv&&Number(inv.pack_size??1)>0&&line.qty!==null&&line.qty!==''&&Number.isFinite(Number(line.qty))&&Number(line.qty)>0&&line.price!==null&&line.price!==''&&Number.isFinite(Number(line.price))&&Number(line.price)>=0;
}
export function receiptReady(lines,inventory){return Array.isArray(lines)&&lines.length>0&&lines.some(l=>l.action==='match')&&lines.every(l=>receiptLineValid(l,inventory));}

// Recipe library uses original version records plus the guide's separately labelled drafts.
export function recipeLibrary(recipes,versions){
 const guide=guideDrafts(versions),guideIds=new Set(guide.map(v=>v.id)),components=new Set(guideComponents(versions).map(c=>c.versionId));
 const entries=recipes.map(r=>({r,v:versions.find(v=>v.id===r.current_version_id)})).filter(({v})=>v&&!guideIds.has(v.id)).map(({r,v})=>({id:v.id,recipeId:r.id,title:r.name,variant:'',version:v,mode:components.has(v.id)?'reference':v.status==='published'?'linear':'reference'}));
 const voices=versions.filter(v=>['draft','published'].includes(v.status)&&String(v.notes||'').startsWith('[operations_voice_draft_v1]')&&!entries.some(e=>e.id===v.id)).map(v=>({id:v.id,recipeId:v.recipe_id,title:recipes.find(r=>r.id===v.recipe_id)?.name,variant:(v.status==='published'?'Inactive version · v':'Draft · v')+v.version_number,version:v,mode:'reference'})).filter(e=>e.title);
 return [...entries,...voices,...guide.map(v=>({id:v.id,recipeId:v.recipe_id,title:v.title,variant:v.variant,version:v,mode:v.mode,guide:true}))].sort((a,b)=>a.title.localeCompare(b.title)||a.variant.localeCompare(b.variant));
}
export function recipeAmounts(entry,quantity,ingredients){
 const v=entry.version,yieldQty=Number(v.yield_quantity),q=Number(quantity);
 if(entry.guide){if(entry.mode==='unresolved')return {items:[],mode:'unresolved'};return guidePreview(v,q>0?q:yieldQty/v.factor,ingredients);}
 const rows=ingredients.filter(i=>i.recipe_version_id===v.id).sort((a,b)=>(a.position??0)-(b.position??0));
 if(entry.mode!=='linear'||!(yieldQty>0)||!(q>0))return {mode:'reference',items:rows};
 return {mode:'linear',items:rows.map(i=>({...i,quantity:nround(Number(i.quantity)*q/yieldQty)}))};
}
export function kitchenIntent(text){
 const q=String(text||'').trim().replace(/[?.!]+$/,'');
 if(!q)return null;
 if(/^(what (should|do) i (cook|prep|prepare)( today)?|what('?s| is) (next|on the plan)|today('?s)? (plan|tasks)|what do i need to do( today)?)$/i.test(q))return {intent:'today'};
 if(/^(what (do i need to buy|should i buy)|shopping list|show (my )?shopping list)$/i.test(q))return {intent:'shopping'};
 if(/\b(low[ -]stock|running (?:low|out)|below (?:par|target)|out of stock|needs? restock(?:ing)?|need(?:s)? to restock|restock list|what (?:is|are) low|what(?:'s| is) running low)\b/i.test(q))return {intent:'low_stock'};
 let m=q.match(/^(?:scale|show|make)\s+(.+?)\s+for\s+(\d+(?:\.\d+)?)\s*(portions?|servings?|plates?|wraps?|g|kg|lb|oz|cups?)?$/i);
 if(m)return {intent:'recipe',name:m[1],quantity:Number(m[2]),...(m[3]?{unit:m[3]}:{})};
 m=q.match(/^(?:recipe for|show recipe for|show me the recipe for|open recipe|how (?:do i|to) make)\s+(.+)$/i);
 if(m)return {intent:'recipe',name:m[1]};
 m=q.match(/^(?:how much|how many)\s+(.+?)\s+(?:do i have|is on hand|are on hand|is left|are left)$/i)||q.match(/^(?:check stock of|stock of|inventory for)\s+(.+)$/i);
 if(m)return {intent:'stock',name:m[1]};
 m=q.match(/^(?:count|record|set stock to|i have)\s+(\d+(?:\.\d+)?)\s+([a-z]+)\s+(?:of\s+)?(.+)$/i);
 if(m)return {intent:'count',quantity:Number(m[1]),unit:m[2],name:m[3]};
 return null;
}
export function validKitchenIntent(v){
 if(!v||!['today','shopping','low_stock','recipe','stock','count'].includes(v.intent))return null;
 if(['today','shopping','low_stock'].includes(v.intent))return {intent:v.intent};
 if(typeof v.name!=='string'||!v.name.trim()||v.name.length>120)return null;
 const out={intent:v.intent,name:v.name.trim()};
 if(v.quantity!=null){if(typeof v.quantity!=='number'||!Number.isFinite(v.quantity)||v.quantity<0||v.quantity>1000000)return null;out.quantity=v.quantity;}
 if(v.intent==='recipe'){if(out.quantity===0)return null;if(typeof v.unit==='string'&&v.unit.trim()&&v.unit.length<=30)out.unit=v.unit.trim();}
 if(v.intent==='count'){if(out.quantity==null||typeof v.unit!=='string'||!v.unit.trim()||v.unit.length>30)return null;out.unit=v.unit.trim();}
 return out;
}
export function matchKitchenName(rows,name,label){
 const norm=s=>normalize(s).replace(/[^a-z0-9 ]/g,' ').replace(/\s+/g,' ').trim(),q=norm(name);
 if(!q)return [];
 const exact=rows.filter(i=>norm(label(i))===q);
 return exact.length?exact:rows.filter(i=>norm(label(i)).includes(q));
}

export function recipeScaleUnit(entry){return entry.guide?'portions':entry.version.yield_unit||'yield units';}
export function sameKitchenUnit(a,b){const unit=x=>normalize(x).replace(/s$/,'');return !!a&&!!b&&unit(a)===unit(b);}
