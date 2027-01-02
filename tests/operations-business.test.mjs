import test from 'node:test';import assert from 'node:assert/strict';
import {paymentSnapshot,paymentPeriod,receiptPeriod,dishEconomics,demandOutlook,quotePipeline} from '../operations/business.mjs';
import {demoData} from '../operations/demo.mjs';
import {quoteSignature} from '../operations/catering.mjs';
const today='2027-01-02',line=(kind,id='jollof',price='15')=>({title:'Rice',product:{productType:kind},variant:{id,price}}),order=(id,amount,lines,date='2027-01-01T12:00:00Z')=>({id,createdAt:date,netPaymentSet:{shopMoney:{amount,currencyCode:'USD'}},lineItems:{nodes:lines}});
test('payment cohort counts mixed orders once, includes negative refunds, excludes test and earlier days',()=>{
 const r=paymentSnapshot([order('1','100',[line('Meal Prep')]),order('2','200',[line('Meal Prep'),line('Catering','catering')]),order('3','-10',[line('Catering','catering')]),{...order('4','999',[]),test:true},order('5','200',[],'2026-12-01T00:00:00Z')],'USD',today);
 const p=paymentPeriod(r,today,7);assert.equal(p.net,29000);assert.equal(p.orders,3);assert.equal(p.byKind.mixed.net,20000);assert.equal(p.byKind.catering.net,-1000);assert.equal(p.byKind.meal_prep.net,10000);assert.equal(p.daily.length,7);assert.deepEqual(r.prices,[{id:'jollof',price:1500},{id:'catering',price:1500}]);
 assert.equal(paymentPeriod(r,'2027-01-03',7),null);
});
test('payment report rejects missing amounts, duplicates and mixed currency',()=>{
 const a=order('1','10',[]);assert.throws(()=>paymentSnapshot([a,a],'USD',today));assert.throws(()=>paymentSnapshot([a],'CAD',today));assert.throws(()=>paymentSnapshot([{...a,netPaymentSet:null}],'USD',today));
});
test('receipts exclude drafts and undated records and expose incomplete totals',()=>{
 const base={purchase_date:'2027-01-01',status:'confirmed',store_guess:'Store'};const r=receiptPeriod([{...base,id:'1',total:12.5},{...base,id:'1',total:12.5},{...base,id:'2',total:null},{...base,id:'3',status:'voided',total:99},{...base,id:'4',purchase_date:null,total:15}],today,30);assert.equal(r.known,1250);assert.equal(r.count,2);assert.equal(r.missing,1);assert.equal(r.undated,1);assert.equal(r.stores[0].cents,1250);assert.equal(receiptPeriod(null,today,7),null);
});
test('dish economics uses measured, current unit costs, missing costs remain unknown',()=>{
 const state=demoData('2027-01-04'),r=dishEconomics(state,[{id:'jollof',price:1500},{id:'goat',price:1800}]);assert.equal(r.find(x=>x.key==='jollof').cost,220);assert.equal(r.find(x=>x.key==='jollof').contribution,1280);assert.equal(r.find(x=>x.key==='goat').margin,null);
});
test('forecast needs two observed weeks and averages across all observed cycles; quote stale changes excluded',()=>{
 const state=demoData('2027-01-04'),a=state.orders[0],b=state.orders[1];
 state.orders.push({...a,id:'hist-a',source_key:'hist-a',assigned_date:'2026-12-21',source_state:'PAID/FULFILLED',workflow_status:'delivered'});
 assert.equal(demandOutlook(state,today).forecast,null);
 state.orders.push({...b,id:'hist-b',source_key:'hist-b',assigned_date:'2026-12-28',source_state:'PAID/FULFILLED',workflow_status:'delivered'});
 const h=demandOutlook(state,today);assert.equal(h.baseline.find(x=>x.key==='jollof').quantity,2.5);assert.equal(h.baseline.find(x=>x.key==='rasta').quantity,3.5);assert.ok(h.forecast.items.length);
 const catering=state.orders.find(x=>x.kind==='catering');state.cateringQuotes=[{order_id:catering.id,order_signature:quoteSignature(catering),snapshot:{foodComplete:true,revenue:25000}}];assert.equal(quotePipeline(state,today).known,25000);catering.lines[0].quantity++;assert.equal(quotePipeline(state,today).priced,0);
});

test('dashboard shows real metrics and charts before opening detail disclosures',async()=>{
 const {renderBusinessInsights}=await import('../operations/business-ui.mjs');
 const state=demoData('2027-01-04'),snapshot=paymentSnapshot([order('1','100',[line('Meal Prep')]),order('2','-15',[line('Catering','catering')])],'USD',today);
 const receipt=[{id:'1',purchase_date:'2027-01-01',status:'confirmed',store_guess:'Sample shop',total:12.5}];
 const html=renderBusinessInsights(state,today,7,snapshot,receipt,{},true);
 assert.match(html,/bi-kpi-grid[\s\S]*Shopify net payments<\/span><strong>\$85.00/);
 assert.match(html,/Recorded purchases<\/span><strong>\$12.50/);
 assert.match(html,/class="bi-chart" role="img" aria-label="Daily net payments/);
 assert.match(html,/class="bi-mix" role="img" aria-label="Meal prep: 1 orders, Catering: 1 orders/);
 assert.match(html,/Payment trend/);assert.match(html,/Purchase trend/);assert.match(html,/Menu performance/);assert.match(html,/Sample data/);
 assert.doesNotMatch(html,/<details[^>]*\bopen\b/);
 const unavailable=renderBusinessInsights(state,today,30,null,null,{paymentError:'Access unavailable'},false);
 assert.match(unavailable,/Shopify net payments<\/span><strong>—/);assert.match(unavailable,/Access unavailable/);assert.doesNotMatch(unavailable,/class="bi-chart" role="img"/);
});
