const {test}=require('node:test');const assert=require('node:assert/strict');const handler=require('../api/operations-shopify.js');
function res(){return {code:0,headers:{},payload:null,setHeader(k,v){this.headers[k]=v;},status(n){this.code=n;return this;},json(v){this.payload=v;return this;}}}
test('only POST is accepted; responses are not cached',async()=>{const r=res();await handler({method:'GET',headers:{}},r);assert.equal(r.code,405);assert.equal(r.headers['Cache-Control'],'no-store');});
test('anonymous request is rejected before Shopify access',async()=>{const r=res();await handler({method:'POST',headers:{}},r);assert.equal(r.code,403);});
test('owner without configured Shopify token receives setup message',async()=>{const savedFetch=global.fetch;const keys=['SHOPIFY_SHOP_DOMAIN','SHOPIFY_ADMIN_ACCESS_TOKEN','SHOPIFY_API_VERSION','SHOPIFY_CLIENT_ID','SHOPIFY_CLIENT_SECRET'];const old=Object.fromEntries(keys.map(k=>[k,process.env[k]]));for(const k of keys)delete process.env[k];global.fetch=async url=>({ok:true,json:async()=>url.includes('/auth/v1/user')?{id:'demo-owner'}:[{household_id:'demo'}]});try{const r=res();await handler({method:'POST',headers:{authorization:'Bearer sample-not-real'}},r);assert.equal(r.code,503);assert.match(r.payload.message,/not configured/);}finally{global.fetch=savedFetch;for(const k of keys)if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k];}});
test('owner obtains application token server-side and reads orders without returning credentials',async()=>{
 const savedFetch=global.fetch,env={SHOPIFY_SHOP_DOMAIN:'example.myshopify.com',SHOPIFY_API_VERSION:'2026-10',SHOPIFY_CLIENT_ID:'fake-client-id',SHOPIFY_CLIENT_SECRET:'fake-client-secret'};
 const old=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));Object.assign(process.env,env);
 const calls=[];global.fetch=async(url,opts)=>{calls.push(String(url));if(String(url).includes('/auth/v1/user'))return{ok:true,json:async()=>({id:'demo-owner'})};if(String(url).includes('/rest/v1/household_members'))return{ok:true,json:async()=>[{household_id:'demo'}]};if(String(url).endsWith('/admin/oauth/access_token')){assert.equal(opts.body.get('grant_type'),'client_credentials');assert.equal(opts.body.get('client_secret'),'fake-client-secret');return{ok:true,json:async()=>({access_token:'mock-runtime-token',expires_in:86400})};}if(String(url).endsWith('/graphql.json')){assert.equal(opts.headers['X-Shopify-Access-Token'],'mock-runtime-token');return{ok:true,json:async()=>({data:{orders:{nodes:[],pageInfo:{hasNextPage:false}}}})};}throw new Error('Unexpected request');};
 try{const r=res();await handler({method:'POST',headers:{authorization:'Bearer sample-not-real'}},r);assert.equal(r.code,200);assert.deepEqual(r.payload.orders,[]);assert.ok(calls.some(x=>x.endsWith('/admin/oauth/access_token')));assert.doesNotMatch(JSON.stringify(r.payload),/fake-client-secret|mock-runtime-token/);const second=res();await handler({method:'POST',headers:{authorization:'Bearer sample-not-real'}},second);assert.equal(second.code,200);assert.equal(calls.filter(x=>x.endsWith('/admin/oauth/access_token')).length,1);}finally{global.fetch=savedFetch;for(const k of Object.keys(env))if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k];}
});

async function withShopifyMock(graphql,fn){
 const savedFetch=global.fetch;const keys=['SHOPIFY_SHOP_DOMAIN','SHOPIFY_API_VERSION','SHOPIFY_ADMIN_ACCESS_TOKEN','SHOPIFY_CLIENT_ID','SHOPIFY_CLIENT_SECRET'];const old=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
 Object.assign(process.env,{SHOPIFY_SHOP_DOMAIN:'example.myshopify.com',SHOPIFY_API_VERSION:'2026-10',SHOPIFY_ADMIN_ACCESS_TOKEN:'test-token'});delete process.env.SHOPIFY_CLIENT_ID;delete process.env.SHOPIFY_CLIENT_SECRET;
 global.fetch=async(url,opts)=>{if(url.includes('/auth/v1/user'))return {ok:true,json:async()=>({id:'test-owner'})};if(url.includes('/rest/v1/household_members'))return {ok:true,json:async()=>[{household_id:'a'}]};assert.ok(url.endsWith('/graphql.json'));return {ok:true,json:async()=>graphql(JSON.parse(opts.body))};};
 try{await fn()}finally{global.fetch=savedFetch;for(const key of keys)if(old[key]===undefined)delete process.env[key];else process.env[key]=old[key];}
}
const sampleLine=(id,title='Rice')=>({id,title,currentQuantity:1,variant:{id:'variant-'+id},product:{productType:'Meal Prep',tags:['meal-prep']}});
const sampleOrder=(id,lines,more=false)=>({id,name:'#test-'+id,createdAt:'2027-01-01T12:00:00Z',updatedAt:'2027-01-01T12:00:00Z',displayFinancialStatus:'PAID',displayFulfillmentStatus:'UNFULFILLED',test:false,tags:[],lineItems:{nodes:lines,pageInfo:{hasNextPage:more,endCursor:more?'line-next':null}}});
const authenticated={method:'POST',headers:{authorization:'Bearer test-owner'}};
test('smaller order batches and nested line pagination return every item once',async()=>{
 const calls=[];
 await withShopifyMock(({query,variables})=>{calls.push(variables);if(query.includes('OpsOrderLines')){assert.equal(variables.after,'line-next');return {data:{order:{lineItems:{nodes:[sampleLine('b')],pageInfo:{hasNextPage:false}}}}};}
 assert.equal(variables.first,10);assert.match(query,/lineItems\(first:15\)/);
 if(!variables.after)return {data:{orders:{nodes:[sampleOrder('1',[sampleLine('a')],true)],pageInfo:{hasNextPage:true,endCursor:'order-next'}}}};
 assert.equal(variables.after,'order-next');return {data:{orders:{nodes:[sampleOrder('2',[sampleLine('c')])],pageInfo:{hasNextPage:false}}}};
 },async()=>{const r=res();await handler(authenticated,r);assert.equal(r.code,200);assert.equal(r.payload.orders.length,2);assert.equal(r.payload.orders[0].lines.length,2);assert.deepEqual(r.payload.seenOrderIds,['1','2']);assert.equal(calls.length,3);});
});
test('Shopify rejection after a successful page does not send partial order data',async()=>{
 await withShopifyMock(({variables})=>variables.after?{errors:[{message:'Access denied',extensions:{code:'ACCESS_DENIED'}}]}:{data:{orders:{nodes:[sampleOrder('1',[sampleLine('a')])],pageInfo:{hasNextPage:true,endCursor:'next'}}}},async()=>{
 const r=res();await handler(authenticated,r);assert.equal(r.code,502);assert.equal(r.payload.code,'ACCESS_DENIED');assert.match(r.payload.message,/protected customer data/);assert.equal(r.payload.orders,undefined);
 });
});

const kitchen='bfaa0845-3c7e-46d6-99e0-52a9244384ae';
const localOrder='00000000-0000-4000-8000-000000000001',shopifyOrder='gid://shopify/Order/123';
async function withCustomerMock({household=kitchen,rows=[{source_key:shopifyOrder+':meal_prep'}],shopify},fn){
 const before=global.fetch,keys=['SHOPIFY_SHOP_DOMAIN','SHOPIFY_API_VERSION','SHOPIFY_ADMIN_ACCESS_TOKEN','SHOPIFY_CLIENT_ID','SHOPIFY_CLIENT_SECRET'],old=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
 Object.assign(process.env,{SHOPIFY_SHOP_DOMAIN:'example.myshopify.com',SHOPIFY_API_VERSION:'2026-10',SHOPIFY_ADMIN_ACCESS_TOKEN:'test-token'});delete process.env.SHOPIFY_CLIENT_ID;delete process.env.SHOPIFY_CLIENT_SECRET;
 const calls=[];global.fetch=async(url,opts)=>{calls.push(url);if(url.includes('/auth/v1/user'))return{ok:true,json:async()=>({id:'owner'})};if(url.includes('/rest/v1/household_members'))return{ok:true,json:async()=>[{household_id:household}]};if(url.includes('/rest/v1/operations_orders')){const q=new URL(url).searchParams;assert.equal(q.get('id'),'eq.'+localOrder);assert.equal(q.get('household_id'),'eq.'+kitchen);assert.equal(q.get('source'),'eq.shopify');return{ok:true,json:async()=>rows};}assert.ok(url.endsWith('/graphql.json'));const payload=JSON.parse(opts.body);assert.match(payload.query,/OpsCustomer/);assert.deepEqual(payload.variables,{id:shopifyOrder});return{ok:true,json:async()=>shopify};};
 try{await fn(calls)}finally{global.fetch=before;for(const key of keys)if(old[key]===undefined)delete process.env[key];else process.env[key]=old[key];}
}
const detailsRequest={...authenticated,body:{action:'customer',orderId:localOrder}};
test('customer lookup is restricted to the verified kitchen owner and local order',async()=>{
 await withCustomerMock({household:'other-kitchen'},async calls=>{const r=res();await handler(detailsRequest,r);assert.equal(r.code,404);assert.equal(calls.length,2);});
 await withCustomerMock({rows:[]},async calls=>{const r=res();await handler(detailsRequest,r);assert.equal(r.code,404);assert.ok(!calls.some(x=>x.endsWith('/graphql.json')));});
 await withCustomerMock({rows:[{source_key:'malformed:meal_prep'}]},async calls=>{const r=res();await handler(detailsRequest,r);assert.equal(r.code,404);assert.ok(!calls.some(x=>x.endsWith('/graphql.json')));});
});
test('customer lookup returns only needed contact fields, no credentials or billing details',async()=>{
 await withCustomerMock({shopify:{data:{order:{id:shopifyOrder,email:'sample@example.com',phone:null,shippingAddress:{name:'Sample customer',phone:'555-0100',address1:'Sample street',city:'Seattle',provinceCode:'WA',zip:'00000',country:'United States'},billingAddress:{name:'Private billing name'}}}}},async()=>{const r=res();await handler(detailsRequest,r);assert.equal(r.code,200);assert.equal(r.headers['Cache-Control'],'no-store');assert.deepEqual(r.payload.customer,{recipient:'Sample customer',email:'sample@example.com',phone:'555-0100',address:['Sample street','Seattle WA 00000','United States']});assert.doesNotMatch(JSON.stringify(r.payload),/test-token|Private billing name/);});
});
test('missing customer fields are returned as missing, not inferred; denied access returns no partial data',async()=>{
 await withCustomerMock({shopify:{data:{order:{id:shopifyOrder,email:null,phone:null,shippingAddress:null}}}},async()=>{const r=res();await handler(detailsRequest,r);assert.equal(r.code,200);assert.deepEqual(r.payload.customer,{recipient:null,email:null,phone:null,address:[]});});
 await withCustomerMock({shopify:{errors:[{message:'Access denied',extensions:{code:'ACCESS_DENIED'}}],data:{order:{id:shopifyOrder,email:'sample@example.com'}}}},async()=>{const r=res();await handler(detailsRequest,r);assert.equal(r.code,403);assert.equal(r.payload.customer,undefined);assert.match(r.payload.message,/Level 2/);});
});

test('financial report is restricted to the verified kitchen household',async()=>{
 await withCustomerMock({household:'other-kitchen'},async calls=>{const r=res();await handler({...authenticated,body:{action:'financials'}},r);assert.equal(r.code,403);assert.equal(calls.length,2);});
});
test('financial endpoint aggregates full order payments, mixed groups once, and returns no order PII',async()=>{
 const before=global.fetch,keys=['SHOPIFY_SHOP_DOMAIN','SHOPIFY_API_VERSION','SHOPIFY_ADMIN_ACCESS_TOKEN','SHOPIFY_CLIENT_ID','SHOPIFY_CLIENT_SECRET'],old=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
 Object.assign(process.env,{SHOPIFY_SHOP_DOMAIN:'example.myshopify.com',SHOPIFY_API_VERSION:'2026-10',SHOPIFY_ADMIN_ACCESS_TOKEN:'test-token'});delete process.env.SHOPIFY_CLIENT_ID;delete process.env.SHOPIFY_CLIENT_SECRET;
 const a={...sampleOrder('1',[{...sampleLine('a'),variant:{id:'variant-a',price:'15'}}],true),createdAt:new Date().toISOString(),netPaymentSet:{shopMoney:{amount:'120.25',currencyCode:'USD'}},email:'private@example.test'};
 let deny=false,calls=0;
 global.fetch=async(url,opts)=>{if(url.includes('/auth/v1/user'))return{ok:true,json:async()=>({id:'owner'})};if(url.includes('/rest/v1/household_members'))return{ok:true,json:async()=>[{household_id:kitchen}]};
  assert.ok(url.endsWith('/graphql.json'));const {query}=JSON.parse(opts.body);calls++;
  if(query.includes('OpsPaymentLines'))return {ok:true,json:async()=>deny?{errors:[{message:'Access denied',extensions:{code:'ACCESS_DENIED'}}]}:{data:{order:{lineItems:{nodes:[{...sampleLine('b'),product:{productType:'Catering'},variant:{id:'variant-b',price:'60'}}],pageInfo:{hasNextPage:false}}}}}};
  assert.match(query,/netPaymentSet/);assert.match(query,/variant\{id price\}/);return {ok:true,json:async()=>({data:{shop:{currencyCode:'USD'},orders:{nodes:[a],pageInfo:{hasNextPage:false}}}})};
 };
 try{const r=res();await handler({...authenticated,body:{action:'financials'}},r);assert.equal(r.code,200);assert.equal(calls,2);assert.equal(r.payload.financials.daily[0].net,12025);assert.equal(r.payload.financials.daily[0].byKind.mixed.net,12025);assert.equal(r.payload.financials.daily[0].orders,1);assert.equal(r.payload.financials.prices.length,2);assert.doesNotMatch(JSON.stringify(r.payload),/private@example|test-token|#test-/);deny=true;const failed=res();await handler({...authenticated,body:{action:'financials'}},failed);assert.equal(failed.code,502);assert.equal(failed.payload.financials,undefined);}finally{global.fetch=before;for(const key of keys)if(old[key]===undefined)delete process.env[key];else process.env[key]=old[key];}
});
