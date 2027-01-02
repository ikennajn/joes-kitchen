import test from 'node:test';import assert from 'node:assert/strict';import * as p from '../operations/domain.mjs';
test('Thursday 11:59:59 Pacific and midnight in winter and summer',()=>{assert.equal(p.deliveryForOrder('2027-01-08T07:59:59Z'),'2027-01-11');assert.equal(p.deliveryForOrder('2027-01-08T08:00:00Z'),'2027-01-18');assert.equal(p.deliveryForOrder('2027-07-09T06:59:59Z'),'2027-07-12');assert.equal(p.deliveryForOrder('2027-07-09T07:00:00Z'),'2027-07-19');assert.equal(p.deliveryForOrder('2027-01-11T20:00:00Z'),'2027-01-18');});
const valid={id:'order',name:'#100',createdAt:'2027-01-07T20:00:00Z',updatedAt:'2027-01-07T20:00:01Z',displayFinancialStatus:'PAID',displayFulfillmentStatus:'UNFULFILLED',tags:[],lineItems:{nodes:[{id:'line1',title:'Rice plate',currentQuantity:2,variant:{id:'v1'},product:{productType:'Meal Prep'}},{id:'line2',title:'Jollof',variantTitle:'Full Pan',currentQuantity:1,variant:{id:'v2'},product:{productType:'Catering'}}],pageInfo:{hasNextPage:false}}};
test('split mixed orders without inventing catering dates or tray yields',()=>{const rows=p.normalizeShopifyOrder(valid);assert.equal(rows.length,2);assert.equal(rows[0].assigned_date,'2027-01-11');assert.equal(rows[0].confirmed,true);assert.equal(rows[1].assigned_date,null);assert.equal(rows[1].confirmed,false);assert.equal(rows[1].lines[0].unit,'order unit');});
test('ignore test and ineligible orders, reject incomplete lines',()=>{assert.deepEqual(p.normalizeShopifyOrder({...valid,tags:['jk-test']}),[]);assert.ok(p.normalizeShopifyOrder({...valid,cancelledAt:'2027-01-07T22:00:00Z'}).every(r=>!r.source_eligible));assert.ok(p.normalizeShopifyOrder({...valid,displayFulfillmentStatus:'PARTIALLY_FULFILLED'}).every(r=>!r.source_eligible));assert.throws(()=>p.normalizeShopifyOrder({...valid,lineItems:{...valid.lineItems,pageInfo:{hasNextPage:true}}}));});
test('cycle/horizon exclude unconfirmed and delivered; distinguish override',()=>{const [meal,cat]=p.normalizeShopifyOrder(valid);const rows=[meal,{...cat,confirmed:true,date_override:'2027-01-16'},{...meal,workflow_status:'delivered'}];assert.equal(p.mealCycle(rows,'2027-01-11').length,1);assert.equal(p.horizonOrders(rows,'2027-01-10',14).length,2);});
test('recipe scale uses published yield, links, and no unverified conversion',()=>{const lines=[{key:'v1',quantity:4,title:'Rice'},{key:'v2',quantity:1,title:'Tray'}],maps=[{line_key:'v1',recipe_id:'r1',yield_units_per_order_unit:1}],recipes=[{id:'r1',current_version_id:'rv1'}],versions=[{id:'rv1',status:'published',yield_quantity:8,yield_unit:'servings'}],ingredients=[{recipe_version_id:'rv1',quantity:4,unit:'lb',inventory_item_id:'i1',ingredient_name:'Rice'},{recipe_version_id:'rv1',quantity:8,unit:'g',inventory_item_id:'i1',ingredient_name:'Rice'}];const plan=p.ingredientPlan(lines,maps,recipes,versions,ingredients);assert.deepEqual(plan.items.map(x=>x.quantity),[2,4]);assert.equal(plan.unmapped.length,1);assert.equal(p.shortage(2,null),null);assert.equal(p.shortage(2,1),1);assert.equal(p.shortage(2,8),0);});
test('verified delivery fees and reward tokens do not count as food; custom dishes remain reviewable',()=>{
 const custom=(id,title,product=null)=>({id,title,currentQuantity:1,product});
 const order={...valid,lineItems:{nodes:[valid.lineItems.nodes[0],custom('fee','Delivery fee'),custom('rush','Rush Delivery Fee — $15',{productType:'Service',tags:['_rush-fee']}),custom('reward','Stamp card reward',{productType:'Reward',tags:['jk-reward-token']}),custom('side','Side of plantain',{productType:'Reward',tags:['jk-reward-side']}),custom('dish','Curry goat')],pageInfo:{hasNextPage:false}}};
 const rows=p.normalizeShopifyOrder(order);assert.equal(rows.length,2);assert.deepEqual(rows.find(r=>r.kind==='unclassified').lines.map(l=>l.title),['Side of plantain','Curry goat']);assert.equal(rows.find(r=>r.kind==='meal_prep').lines.length,1);
});
test('operator classification of custom Shopify groups survives resync',()=>{
 const incoming={source:'shopify',source_key:'order:unclassified',kind:'unclassified',lines:[{key:'dish',quantity:2,unit:'unknown'}]};
 const previous={...incoming,kind:'catering',confirmed:true};
 assert.equal(p.canClassify(previous),true);const row=p.preserveClassification(previous,incoming);assert.equal(row.kind,'catering');assert.equal(row.lines[0].unit,'order unit');
 assert.equal(p.canClassify({...previous,source_key:'order:meal_prep'}),false);
});

test('guide drafts match only exact meal-prep variants and never infer a catering yield',()=>{
 const base={id:'wrap',recipe_id:'r',status:'draft',description:'Guide 2027-01-01 | Sample Wrap Plate | Regular | 3 | linear',yield_quantity:8,yield_unit:'wraps',notes:'REVIEW: Confirm tortilla.'};
 const drafts=p.guideDrafts([base,{...base,id:'healthy',description:'Guide 2027-01-01 | Sample Wrap Plate | Healthy | 3 | linear'},{...base,id:'published',status:'published'}]);
 assert.equal(drafts.length,2);
 assert.equal(p.guideForLine({title:'Sample Wrap Plate',variant:'',unit:'portion'},drafts).id,'wrap');
 assert.equal(p.guideForLine({title:'Sample Wrap Plate',variant:'Healthy',unit:'portion'},drafts).id,'healthy');
 assert.equal(p.guideForLine({title:'Sample Wrap Plate',variant:'Large',unit:'portion'},drafts),null);
 assert.equal(p.guideForLine({title:'Sample Wrap Plate',variant:'Regular',unit:'order unit'},drafts),null);
 assert.equal(p.guideForLine({title:'Sample Wrap Plate',variant:'Regular',unit:'portion'},[drafts[0],drafts[0]]),null);
 const preview=p.guidePreview(drafts[0],1,[{recipe_version_id:'wrap',ingredient_name:'Sample filling',quantity:450,unit:'g'}]);
 assert.equal(preview.items[0].quantity,168.75);
});
test('guide reference batches and unresolved versions are not scaled, and drafts cannot authorize shopping calculations',()=>{
 const base={id:'d',status:'draft',description:'Guide 2027-01-01 | Sample Rice Plate | Regular | 1 | batch',yield_quantity:20,yield_unit:'plates',notes:'REVIEW: Choose a batch.'};
 const items=[{recipe_version_id:'d',ingredient_name:'Sample rice',quantity:12,unit:'cup'}];
 const d=p.guideDrafts([base])[0];
 assert.equal(p.guidePreview(d,3,items).items[0].quantity,12);
 assert.deepEqual(p.guidePreview({...d,mode:'unresolved'},3,items).items,[]);
 assert.equal(p.ingredientPlan([{key:'x',quantity:3}],[{line_key:'x',recipe_id:'r',yield_units_per_order_unit:1}],[{id:'r',current_version_id:'d'}],[base],items).unmapped.length,1);
});

test('shared prep aggregates across variants, subtracts measured prepared and raw stock, never inventory packs',()=>{
 const draft=(id,title,variant,yield_quantity)=>({id,status:'draft',description:'Guide 2027-01-01 | '+title+' | '+variant+' | 1 | linear',yield_quantity,notes:'REVIEW: sample'});
 const component=(meta,yield_quantity=100)=>({id:meta.key,status:'draft',description:'Guide component 2027-01-01 | '+meta.key,notes:'COMPONENT: '+JSON.stringify(meta)+'\n\nreference',yield_quantity});
 const c=component({key:'sample',name:'Shared filling',unit:'g',mode:'ratio',rules:[{kind:'ingredient',name:'Cooked filling',unit:'g'}],raw:{name:'Raw filling',unit:'g',perUnit:2},inventory:['Filling 10lb']});
 const versions=[draft('a','Plate A','Regular',2),draft('b','Plate B','Healthy',4),c];
 const ingredients=[{recipe_version_id:'a',ingredient_name:'Cooked filling',quantity:200,unit:'g'},{recipe_version_id:'b',ingredient_name:'Cooked filling',quantity:400,unit:'g'}];
 const lines=[{title:'Plate A',variant:'Regular',unit:'portion',quantity:2},{title:'Plate B',variant:'Healthy',unit:'portion',quantity:1},{title:'Plate A',variant:'Regular',unit:'order unit',quantity:5}];
 const noChecks=p.sharedPrepPlan(lines,versions,ingredients,[],'2027-01-04');
 assert.equal(noChecks.rows[0].required,300);assert.equal(noChecks.rows[0].make,null);assert.equal(noChecks.rows[0].rawNeeded,null);assert.equal(noChecks.uncovered.length,1);
 const checks=[{plan_date:'2027-01-04',ingredient_key:'guide-prep:sample|g',quantity:100},{plan_date:'2027-01-04',ingredient_key:'guide-raw:sample|g',quantity:50},{plan_date:'2027-01-03',ingredient_key:'guide-prep:sample|g',quantity:500}];
 const result=p.sharedPrepPlan(lines,versions,ingredients,checks,'2027-01-04').rows[0];assert.equal(result.make,200);assert.equal(result.rawNeeded,400);assert.equal(result.rawShortage,350);
});
test('shared batches, unknown yields and optional spice jars remain separate and do not scale nonlinear batches',()=>{
 const linear={id:'a',status:'draft',description:'Guide 2027-01-01 | Sample plate | Regular | 1 | linear',yield_quantity:2},batch={id:'b',status:'draft',description:'Guide 2027-01-01 | Sample rice | Regular | 1 | batch',yield_quantity:20};
 const c=(key,mode,rule,raw,yield_quantity,optional=false)=>({id:key,status:'draft',description:'Guide component 2027-01-01 | '+key,notes:'COMPONENT: '+JSON.stringify({key,name:key,unit:'cup',mode,rules:[rule],raw,optional}),yield_quantity});
 const versions=[linear,batch,c('broth','batch',{kind:'ingredient',name:'Broth',unit:'cup'},{name:'Bones',unit:'g',perBatch:100},10),c('tripe','unknown',{kind:'ingredient',name:'Tripe',unit:'cup'},null,null),c('stock','review',{kind:'ingredient',name:'Stock',unit:'cup'},null,null),c('jar','jar',{kind:'plate',title:'Sample plate',variant:'Regular',quantity:.5},null,10,true)];
 const ingredients=[{recipe_version_id:'a',ingredient_name:'Broth',quantity:6,unit:'cup',preparation_note:'ESTIMATE'},{recipe_version_id:'a',ingredient_name:'Tripe',quantity:2,unit:'cup'},{recipe_version_id:'b',ingredient_name:'Stock',quantity:5,unit:'cup'}];
 const lines=[{title:'Sample plate',variant:'Regular',unit:'portion',quantity:4},{title:'Sample rice',variant:'Regular',unit:'portion',quantity:1}];
 const checks=['broth','tripe','jar','stock'].map(key=>({plan_date:'x',ingredient_key:'guide-prep:'+key+'|cup',quantity:0}));
 const rows=p.sharedPrepPlan(lines,versions,ingredients,checks,'x').rows;const get=k=>rows.find(r=>r.key===k);
 assert.equal(get('broth').required,12);assert.equal(get('broth').batches,2);assert.equal(get('broth').rawNeeded,200);assert.equal(get('broth').sources[0].estimated,true);
 assert.equal(get('tripe').rawNeeded,null);assert.equal(get('stock').make,null);assert.equal(get('stock').blocked.length,1);assert.equal(get('jar').required,2);assert.equal(get('jar').optional,true);
});

test('weekly schedule uses Pacific delivery-cycle days, real demand, and date-scoped completion',()=>{
 const monday='2027-01-04',today='2027-01-01';
 const order=(id,lines,kind='meal_prep',extras={})=>({id,kind,assigned_date:monday,lines,confirmed:true,source_eligible:true,workflow_status:'confirmed',...extras});
 const line=(key,title,quantity,variant='Regular')=>({key,title,quantity,variant,unit:'portion'});
 const orders=[order('a',[line('rasta','Rasta Pasta Plate',3)]),order('b',[line('jollof','Jollof Rice Plate',2,'Chicken')]),order('c',[line('efo','The Efo Plate',1)]),order('d',[line('other','Catering tray',100)],'catering'),order('e',[line('bad','Cancelled dish',100)],'meal_prep',{workflow_status:'cancelled'})];
 const schedule=p.productionSchedule({cycle:monday,today,orders});
 assert.equal(schedule.portions,6);assert.equal(schedule.activeOrders,3);
 assert.deepEqual(schedule.groups.map(g=>g.date),['2026-12-31','2027-01-01','2027-01-03','2027-01-04']);
 assert.equal(schedule.tasks.find(t=>t.id==='cutoff').done,true);
 const daily=p.dailySchedule(schedule,today);assert.equal(daily.items[0].id,'roster');assert.ok(daily.items.length<=3);
 const cook=schedule.tasks.filter(t=>t.id.startsWith('cook-'));
 assert.deepEqual(cook.map(t=>t.title),['Cook Jollof Rice Plate','Cook The Efo Plate','Cook Rasta Pasta Plate']);
 const rasta=cook.at(-1),checked={cycle_date:monday,task_key:rasta.key,completed:true};
 assert.equal(p.productionSchedule({cycle:monday,today,orders,tasks:[checked]}).tasks.find(t=>t.key===rasta.key).done,true);
 assert.equal(p.productionSchedule({cycle:monday,today,orders,tasks:[{...checked,cycle_date:'2027-01-11'}]}).tasks.find(t=>t.key===rasta.key).done,false);
 const changed=orders.map(o=>o.id==='a'?{...o,lines:[line('rasta','Rasta Pasta Plate',4)]}:o);
 const newCook=p.productionSchedule({cycle:monday,today,orders:changed,tasks:[checked]}).tasks.find(t=>t.title===rasta.title);
 assert.notEqual(newCook.key,rasta.key);assert.equal(newCook.done,false);
 assert.equal(p.productionSchedule({cycle:monday,today,orders:[]}).tasks.length,1);
 assert.equal(p.productionSchedule({cycle:monday,today:'2026-12-31',orders}).tasks.find(t=>t.id==='cutoff').done,false);
});
test('schedule makes stock review actionable and only adds shared prep after usable stock is confirmed',()=>{
 const cycle='2027-01-04',today='2027-01-01';
 const orders=[{id:'a',kind:'meal_prep',assigned_date:cycle,confirmed:true,source_eligible:true,workflow_status:'confirmed',lines:[{key:'plate',title:'Sample Plate',variant:'Regular',quantity:2,unit:'portion'}]}];
 const versions=[{id:'d',status:'draft',description:'Guide 2027-01-01 | Sample Plate | Regular | 1 | linear',yield_quantity:2},{id:'c',status:'draft',description:'Guide component 2027-01-01 | filling',notes:'COMPONENT: '+JSON.stringify({key:'filling',name:'Filling',unit:'g',mode:'ratio',rules:[{kind:'ingredient',name:'Cooked filling',unit:'g'}],raw:{name:'Raw filling',unit:'g',perUnit:2}})}];
 const ingredients=[{id:'i',recipe_version_id:'d',ingredient_name:'Cooked filling',quantity:200,unit:'g'}];
 const input={cycle,today,orders,versions,ingredients};
 const before=p.productionSchedule(input);assert.ok(before.tasks.some(t=>t.id==='stock'&&t.kind==='action'));assert.ok(!before.tasks.some(t=>t.id==='component-filling'));
 const prepared={plan_date:cycle,ingredient_key:'guide-prep:filling|g',quantity:50};
 const after=p.productionSchedule({...input,checks:[prepared]});const prep=after.tasks.find(t=>t.id==='component-filling');assert.equal(prep.date,'2027-01-03');assert.match(prep.detail,/150 g/);
 const covered=p.productionSchedule({...input,checks:[{...prepared,quantity:200}]});assert.ok(!covered.tasks.some(t=>t.id==='component-filling'));assert.ok(!covered.tasks.some(t=>t.id==='stock'));assert.ok(covered.tasks.some(t=>t.id==='recipes'));
 const next=p.dailySchedule(before,'2026-12-29');assert.equal(next.nextDate,'2027-01-01');
});
test('purchasing groups by linked preferred store and never deducts package counts',()=>{
 const inv=[{id:'a',name:'Rice',unit:'bags',current_qty:2,par_level:3,store:'Restaurant Depot'},{id:'b',name:'Oil',unit:'ml',current_qty:400,par_level:500,store:'Costco'},{id:'c',name:'Peppers',unit:'ct',current_qty:1,par_level:2}];
 const req=[{key:'a|g',inventoryId:'a',name:'Rice',unit:'g',quantity:900},{key:'b|ml',inventoryId:'b',name:'Oil',unit:'ml',quantity:550},{key:'c|ct',inventoryId:'c',name:'Peppers',unit:'ct',quantity:4},{key:'d|g',name:'Unlinked',unit:'g',quantity:10}];
 const rows=p.purchaseRows(req,inv,[{plan_date:'2027-01-04',ingredient_key:'b|ml',quantity:400}], '2027-01-04');
 assert.deepEqual(rows.map(r=>r.buy),[null,150,null,null]);
 assert.deepEqual(rows.map(r=>r.candidate),[null,400,null,null]);
 assert.deepEqual(p.groupStores(rows).map(g=>g.store),['Costco','Restaurant Depot','No store assigned']);
 assert.deepEqual(p.replenishmentCandidates(inv).map(i=>i.restock),[1,100,1]);
 assert.equal(p.recordedStockCandidate(req[1],{...inv[1],id:'other'}),null);
 assert.equal(p.recordedStockCandidate(req[1],{...inv[1],current_qty:null}),null);
 assert.equal(p.recordedStockCandidate(req[1],{...inv[1],unit:'l'}),null);
 assert.equal(p.purchaseRows(req,inv,[{plan_date:'2027-01-11',ingredient_key:'b|ml',quantity:400}],'2027-01-04')[1].buy,null);
});
test('historical demand excludes active orders, refunds and unknown weeks',()=>{
 const base={kind:'meal_prep',source:'shopify',source_state:'PAID/FULFILLED',source_eligible:false,confirmed:false,workflow_status:'confirmed',lines:[{key:'a',title:'Rice',unit:'portion',quantity:3}]};
 const rows=[{...base,id:'1',assigned_date:'2026-12-07'},{...base,id:'2',assigned_date:'2026-12-21',lines:[{...base.lines[0],quantity:5}]},{...base,id:'3',assigned_date:'2027-01-04'},{...base,id:'4',assigned_date:'2026-12-14',source_state:'REFUNDED/FULFILLED'},{...base,id:'5',assigned_date:'2026-12-28',workflow_status:'cancelled'}];
 const h=p.demandHistory(rows,'2027-01-01');assert.equal(h.observedWeeks,2);assert.equal(h.orderCount,2);assert.equal(h.recurring[0].weeklyAverage,4);
 assert.equal(p.demandHistory([],'2027-01-01').rows.length,0);
});
test('new inventory counts invalidate older ingredient checks without changing prepared stock',()=>{
 const checks=[{ingredient_key:'a|g',checked_at:'2027-01-01T10:00:00Z'},{ingredient_key:'a|lb',checked_at:'2027-01-01T13:00:00Z'},{ingredient_key:'guide-prep:goat|g'}];
 assert.deepEqual(p.currentPlanChecks(checks,[{id:'a',last_verified_at:'2027-01-01T12:00:00Z'}]),checks.slice(1));
 assert.equal(p.stockCountValue(''),null);assert.equal(p.stockCountValue('-1'),null);assert.equal(p.stockCountValue('0'),0);
});
test('physical count uses existing audited RPC with absolute quantity and rejects invalid inputs',async()=>{
 const {recordInventoryCount}=await import('../operations/data.mjs');let called=0;const db={rpc:async(name,args)=>{called++;assert.equal(name,'apply_inventory_adjustment');assert.equal(args.p_transaction_type,'physical_count');assert.equal(args.p_mode,'absolute');assert.equal(args.p_quantity,0);return {data:{inventory_item_id:'a',transaction_id:'tx',quantity_after:0},error:null};}};
 await assert.rejects(recordInventoryCount(db,'a',''));assert.equal(called,0);
 await recordInventoryCount(db,'a','0');assert.equal(called,1);
});
test('receipt OCR suggestions require review, cannot invent pack quantity or accept unresolved lines',()=>{
 const inv=[{id:'a',name:'Rice',pack_size:2},{id:'b',name:'Pasta',pack_size:1}];
 const raw=[{name:'RICE',raw:'RCE',qty:2,price:4},{name:'Unknown',raw:'PASTA X',qty:null,price:null}];
 const rows=p.receiptReviewItems(raw,'Costco',inv,[{store:'Costco',raw_name:'PASTA X',inventory_id:'b'}]);
 assert.deepEqual(rows.map(l=>l.inventoryId),['a','b']);
 assert.equal(p.receiptReady(rows,inv),false);
 assert.equal(p.receiptLineValid({...rows[0],action:'match'},inv),true);
 assert.equal(p.receiptLineValid({...rows[1],action:'match'},inv),false);
 assert.equal(p.receiptReady([{...rows[0],action:'match'},{...rows[1],action:'skip'}],inv),true);
 assert.equal(p.receiptReady(rows.map(l=>({...l,action:'skip'})),inv),false);
 assert.throws(()=>p.receiptReviewItems([],'',inv));
});
test('voice routing uses bounded intent schema, ambiguity and explicit units',()=>{
 assert.deepEqual(p.kitchenIntent('How much rice do I have?'),{intent:'stock',name:'rice'});
 assert.deepEqual(p.kitchenIntent('Scale Rasta pasta for 12 portions'),{intent:'recipe',name:'Rasta pasta',quantity:12,unit:'portions'});
 assert.deepEqual(p.kitchenIntent('I have 2 bags of rice'),{intent:'count',name:'rice',quantity:2,unit:'bags'});
 assert.equal(p.validKitchenIntent({intent:'delete',name:'rice'}),null);
 assert.equal(p.validKitchenIntent({intent:'count',name:'rice',quantity:2}),null);
 assert.equal(p.validKitchenIntent({intent:'count',name:'rice',quantity:-1,unit:'bags'}),null);
 assert.equal(p.sameKitchenUnit('bag','bags'),true);
 assert.equal(p.sameKitchenUnit('bags','ct'),false);
 assert.equal(p.matchKitchenName([{name:'Rice'},{name:'Fried rice'}],'rice',i=>i.name).length,1);
 assert.equal(p.matchKitchenName([{name:'Brown rice'},{name:'White rice'}],'rice',i=>i.name).length,2);
});
test('recipe library separates published amounts and guide batch references',()=>{
 const recipes=[{id:'r',name:'Rice',current_version_id:'v'}],versions=[{id:'v',recipe_id:'r',status:'published',yield_quantity:4,yield_unit:'portions'},{id:'g',recipe_id:'r',status:'draft',description:'Guide 2027-01-01 | Rice Plate | Chicken | 1 | batch',yield_quantity:10,yield_unit:'portions'}];
 const items=[{recipe_version_id:'v',ingredient_name:'rice',quantity:200,unit:'g'},{recipe_version_id:'g',ingredient_name:'rice',quantity:300,unit:'g'}];
 const entries=p.recipeLibrary(recipes,versions);
 assert.equal(entries.length,2);
 assert.equal(p.recipeAmounts(entries.find(e=>e.id==='v'),8,items).items[0].quantity,400);
 assert.equal(p.recipeAmounts(entries.find(e=>e.id==='g'),20,items).items[0].quantity,300);
});

test('low stock report includes all below-par and zero items, separates unknown quantities and missing targets',()=>{
 const inv=[{id:'1',name:'Rice',unit:'lb',current_qty:1,par_level:3,quantity_source:'counted',last_verified_at:'2027-01-01T12:00:00Z'},
 {id:'2',name:'Oil',unit:'oz',current_qty:0,par_level:null},
 {id:'3',name:'Pasta',unit:'lb',current_qty:2,par_level:2},
 {id:'4',name:'Chicken',unit:'lb',current_qty:null,par_level:5},
 {id:'5',name:'Onions',unit:'lb',current_qty:8,par_level:null},
 {id:'6',name:'Eggs',unit:'ct',current_qty:2,par_level:12,quantity_source:'estimated'}];
 const r=p.lowStockReport(inv,'2027-01-02');
 assert.deepEqual(r.items.map(x=>x.id),['2','6','1']);assert.equal(r.out,1);assert.equal(r.unverified,2);
 assert.equal(r.items.find(x=>x.id==='1').restock,2);assert.equal(r.items[0].restock,null);
 assert.deepEqual(r.needsCount.map(x=>x.id),['4']);assert.deepEqual(r.noTarget.map(x=>x.id),['2','5']);
 for(const cmd of ['What are all the items that are running low?','Show me low stock','What do I need to restock?','Anything below par?','What is out of stock?'])assert.deepEqual(p.kitchenIntent(cmd),{intent:'low_stock'});
 assert.deepEqual(p.validKitchenIntent({intent:'low_stock'}),{intent:'low_stock'});
});
