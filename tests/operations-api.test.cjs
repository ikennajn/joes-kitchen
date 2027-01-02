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
