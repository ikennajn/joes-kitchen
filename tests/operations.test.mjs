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
