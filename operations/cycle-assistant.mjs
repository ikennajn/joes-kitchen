// Derive a single read-only cycle plan from the same calculations used by Production and Shopping.
import * as p from './domain.mjs';
export const cycleSections=['overview','shopping','stock','prep','menu','review'];
export function isMondayDate(v){
 return typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T12:00:00Z'))&&new Date(v+'T12:00:00Z').toISOString().slice(0,10)===v&&new Date(v+'T12:00:00Z').getUTCDay()===1;
}
const label=l=>l.title+(l.variant?' · '+l.variant:'');
export function buildCyclePlan(state,cycle,today,section='overview'){
 if(!isMondayDate(cycle))throw Error('Choose a Monday delivery date.');
 const active=p.mealCycle(state.orders,cycle),lines=p.aggregateLines(active),checks=p.currentPlanChecks(state.checks,state.inventory);
 const requirements=p.ingredientPlan(lines,state.links,state.recipes,state.versions,state.ingredients);
 const rows=p.purchaseRows(requirements.items,state.inventory,checks,cycle);
 const schedule=p.productionSchedule({cycle,today,orders:state.orders,versions:state.versions,ingredients:state.ingredients,links:state.links,recipes:state.recipes,checks,tasks:state.tasks});
 const shared=p.sharedPrepPlan(lines,state.versions,state.ingredients,checks,cycle);
 const review=p.reviewOrders(state.orders).filter(o=>p.activeDate(o)===cycle||!p.activeDate(o));
 const catering=p.horizonOrders(state.orders,cycle,1).filter(o=>o.kind==='catering').length;
 const underway=active.filter(o=>['ready','out_for_delivery'].includes(o.workflow_status)).length;
 const stock=rows.filter(r=>r.buy===null).map(r=>({name:r.i.name,unit:r.i.unit,required:r.i.quantity,candidate:r.candidate,estimate:r.candidate==null?null:p.shortage(r.i.quantity,r.candidate),source:r.inv?.quantity_source||null,store:r.store}));
 const onHand=rows.filter(r=>r.buy===0).map(r=>({name:r.i.name,unit:r.i.unit,required:r.i.quantity,checked:Number(r.check.quantity)}));
 const toBuy=p.groupStores(rows.filter(r=>r.buy>0)).map(g=>({store:g.store,items:g.items.map(r=>({name:r.i.name,quantity:r.buy,unit:r.i.unit,required:r.i.quantity,checked:Number(r.check.quantity)}))}));
 const prep=schedule.groups.map(g=>({date:g.date,tasks:g.tasks.filter(t=>!t.done).map(t=>({title:t.title,detail:t.detail,kind:t.kind,overdue:g.date<today}))})).filter(g=>g.tasks.length);
 const gaps=requirements.unmapped.map(l=>({name:label(l),quantity:l.quantity,reason:l.reason}));
 const sharedChecks=shared.rows.filter(c=>!c.optional&&!c.blocked.length&&(c.make===null||c.rawNeeded>0&&c.rawShortage===null)).map(c=>({name:c.name,required:c.required,unit:c.unit,reason:c.make===null?'Check usable prepared stock':'Check usable raw stock'}));
 const blockers=[];
 if(review.length)blockers.push(review.length+' order group(s) dated for Monday or undated need review.');
 if(gaps.length)blockers.push(gaps.length+' menu line(s) need an approved recipe or measured yield.');
 if(stock.length)blockers.push(stock.length+' ingredient(s) need usable stock confirmation.');
 if(sharedChecks.length)blockers.push(sharedChecks.length+' shared prep component(s) need stock review.');
 if(underway)blockers.push(underway+' order group(s) already ready or out for delivery. Requirements reflect the full active cycle, not remaining cooking.');
 const shoppingComplete=!!lines.length&&!gaps.length&&!stock.length&&!review.length&&!underway&&!sharedChecks.length;
 const note=catering?catering+' confirmed catering order group(s) on this date are separate from this meal prep plan.':'Meal prep only; catering remains separate.';
 return {kind:'cycle-plan',cycle,section,orders:active.length,portions:schedule.portions,menu:lines.map(l=>({name:label(l),quantity:l.quantity,unit:l.unit})),stock,toBuy,buyCount:toBuy.reduce((n,g)=>n+g.items.length,0),covered:onHand.length,onHand,prep,taskCount:prep.reduce((n,g)=>n+g.tasks.length,0),gaps,reviewCount:review.length,catering,underway,sharedChecks,blockers,shoppingComplete,note};
}
export function cyclePlanResult(d){
 const status=d.blockers.length?d.blockers.join(' '):d.orders?'No current planning gaps flagged.':'No confirmed active meal prep orders for this Monday.';
 const focus=d.section==='shopping'?d.buyCount+' confirmed shortages. '+d.toBuy.flatMap(g=>g.items.map(i=>i.name+': '+i.quantity+' '+i.unit)).slice(0,3).join('; '):d.section==='stock'?d.stock.length+' ingredients need stock confirmation. '+d.stock.slice(0,3).map(i=>i.name).join(', '):d.section==='prep'?d.taskCount+' open schedule items. '+d.prep.flatMap(g=>g.tasks.map(t=>t.title)).slice(0,3).join('; '):d.section==='menu'?d.portions+' portions. '+d.menu.slice(0,3).map(i=>i.name+': '+i.quantity).join('; '):d.section==='review'?status:'';
 const text=(focus?'Monday '+d.cycle+': '+focus+'. Full details on screen. '+(d.section==='shopping'&&!d.shoppingComplete?'List incomplete. Resolve planning gaps. ':'')+d.note:'Monday '+d.cycle+': '+d.orders+' confirmed active meal prep order groups, '+d.portions+' portions. '+d.buyCount+' confirmed ingredient shortages, '+d.stock.length+' ingredient stock checks, '+d.taskCount+' open schedule items. '+status+' '+d.note)+' Based on loaded Operations records.';
 return {title:'Monday plan',text,action:'production',presentation:d};
}
// Bounded, non-PII tool result; complete lists remain in the local UI.
export function cyclePlanTool(d){
 const summary={cycle:d.cycle,orders:d.orders,portions:d.portions,buyCount:d.buyCount,stockChecks:d.stock.length,recipeGaps:d.gaps.length,reviewOrders:d.reviewCount,sharedChecks:d.sharedChecks.length,pendingTasks:d.taskCount,cateringSeparate:d.catering,alreadyReadyOrOut:d.underway,shoppingComplete:d.shoppingComplete};
 const data={shopping:d.toBuy.flatMap(g=>g.items.map(i=>({name:i.name,quantity:i.quantity,unit:i.unit,store:g.store}))).slice(0,12),stock:[...d.stock.map(i=>({name:i.name,required:i.required,unit:i.unit,recordedCandidate:i.candidate,estimatedGap:i.estimate,confirmed:false})),...d.onHand.map(i=>({name:i.name,required:i.required,unit:i.unit,checked:i.checked,confirmed:true}))].slice(0,12),prep:d.prep.flatMap(g=>g.tasks.map(t=>({date:g.date,title:t.title}))).slice(0,12),menu:d.menu.slice(0,12),review:d.gaps.slice(0,12)};
 return {message:cyclePlanResult(d).text,summary,...(d.section==='overview'?{}:{items:data[d.section]||[]}),note:'Full details on screen. Recorded candidate quantities are not confirmed usable stock. Do not infer missing quantities or present a partial shopping list as complete.'};
}
export function localCycleCommand(text,{today,cycle,active=false}={}){
 const s=String(text).trim().replace(/[.!?]+$/,'').toLowerCase();
 if(today&&/^(?:look at|review|check|show|plan)\b/.test(s)&&/\borders?\b/.test(s)&&/\bmonday\b/.test(s)&&/\b(?:ingredients?|stock|inventory)\b/.test(s)&&/\b(?:buy|shopping)\b/.test(s)&&/\b(?:prep|schedule)\b/.test(s)&&!/(?:\d{4}-\d{2}-\d{2}|\b(?:mark|cancel|record|change|update|waste|add|confirm)\b)/.test(s))return {intent:'cycle_plan',section:'overview',date:active?cycle:p.upcomingMonday(today)};
 const explicit=/^(?:plan|production plan|meal prep plan) for (\d{4}-\d{2}-\d{2})$/.exec(s);
 if(explicit)return {intent:'cycle_plan',section:'overview',date:explicit[1]};
 const full=/^(?:show |build |make |create |organize |refresh |review |give me )?(?:my |the |a )?(?:monday plan|weekly plan|production plan|meal prep plan|plan for monday)(?: for (\d{4}-\d{2}-\d{2}))?$/.exec(s);
 if(full)return {intent:'cycle_plan',section:'overview',...(full[1]?{date:full[1]}:/monday/.test(s)&&today&&!active?{date:p.upcomingMonday(today)}:{})};
 // Deliberately limited shortcuts; compound requests and other dates go through AI.
 if(/^(?:plan|prepare|organize) (?:for )?(?:this |next )?monday$/.test(s)&&today)return {intent:'cycle_plan',section:'overview',date:/next monday/.test(s)&&p.upcomingMonday(today)===today?p.addDays(today,7):p.upcomingMonday(today)};
 if(!active)return null;
 // The owner must explicitly identify a planning check; never turn an ordinary physical count into a planning-only write.
 const check=s.match(/^(?:confirm|check|record) (\d+(?:\.\d+)?) (fl oz|[a-z]+) (?:of )?(.+?) for (?:this|the|my) (?:monday )?plan$/i)||s.match(/^for (?:this|the|my) (?:monday )?plan,? i have (\d+(?:\.\d+)?) (fl oz|[a-z]+) (?:of )?(.+)$/i);
 if(check)return {intent:'stock_check',name:check[3],quantity:Number(check[1]),unit:check[2],date:cycle};
 const task=s.match(/^mark (?:task )?(.+?) (complete|done|incomplete|open)$/i);
 if(task&&!/^#?\d|^orders?\b/i.test(task[1]))return {intent:'task_update',name:task[1],completed:['complete','done'].includes(task[2])};
 const options=[
  ['shopping',/^(?:what (?:do|should) (?:i|we) (?:need to )?(?:buy|shop for)|(?:show |review )?(?:the |my )?(?:shopping list|confirmed shortages|what to buy))$/],
  ['stock',/^(?:what (?:stock|ingredients) (?:do i need to check|needs? checking)|(?:show |review )?(?:my |the )?(?:stock checks|stock to check|ingredients to check)|what needs checking)$/],
  ['prep',/^(?:show |review )?(?:my |the )?(?:prep schedule|prep plan|schedule|remaining tasks|what should i prep)$/],
  ['menu',/^(?:show |review )?(?:my |the )?(?:menu|what to cook|planned portions|how many portions|what am i cooking)$/],
  ['review',/^(?:show |review )?(?:my |the )?(?:planning gaps|recipe gaps|recipe links|blockers|what needs review)$/],
  ['overview',/^(?:refresh|update|show|return to) (?:the |my |this )?plan$/]
 ];
 const section=options.find(([,re])=>re.test(s))?.[0];
 return section?{intent:'cycle_plan',section,date:cycle}:null;
}
