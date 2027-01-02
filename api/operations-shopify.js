// Read-only Shopify order import. The Admin token stays on the server.
const SUPABASE_URL=process.env.SUPABASE_URL||'https://tcpblqxybtcpkfsultxd.supabase.co';
const PUBLISHABLE=process.env.SUPABASE_PUBLISHABLE_KEY||'sb_publishable_4jSNU5t3x1n6hqC4H0MRAw_ZN4v0Jub';
async function owner(authorization){if(!authorization?.startsWith('Bearer '))return false;const headers={apikey:PUBLISHABLE,Authorization:authorization,Accept:'application/json'};const res=await fetch(`${SUPABASE_URL}/auth/v1/user`,{headers});if(!res.ok)return false;const u=await res.json();if(!u?.id)return false;const membership=await fetch(`${SUPABASE_URL}/rest/v1/household_members?select=household_id&user_id=eq.${encodeURIComponent(u.id)}&role=eq.owner`,{headers});if(!membership.ok)return false;const rows=await membership.json();return rows.length===1?rows[0].household_id:false;}
// Dev Dashboard apps for the merchant's own organization exchange credentials server-side.
let cachedToken=null;
async function adminToken(domain){
 const id=process.env.SHOPIFY_CLIENT_ID,secret=process.env.SHOPIFY_CLIENT_SECRET;
 if(!id||!secret)return process.env.SHOPIFY_ADMIN_ACCESS_TOKEN||null;
 if(cachedToken?.domain===domain&&cachedToken.id===id&&cachedToken.expires>Date.now())return cachedToken.token;
 const response=await fetch(`https://${domain}/admin/oauth/access_token`,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Accept:'application/json'},body:new URLSearchParams({grant_type:'client_credentials',client_id:id,client_secret:secret})});
 if(!response.ok)throw new Error('Shopify app authentication failed. Verify app installation and credentials.');
 const body=await response.json(),seconds=Number(body.expires_in);
 if(typeof body.access_token!=='string'||!body.access_token||!Number.isFinite(seconds)||seconds<=0)throw new Error('Shopify returned invalid token metadata.');
 cachedToken={domain,id,token:body.access_token,expires:Date.now()+Math.max(0,seconds-300)*1000};
 return cachedToken.token;
}
// Smaller independent pages avoid the requested-cost limit on nested connections.
const LINE_FIELDS='id title variantTitle currentQuantity variant{id} product{id productType tags} customAttributes{key}';
const QUERY=`query OpsOrders($first:Int!,$after:String,$filter:String!){orders(first:$first,after:$after,sortKey:CREATED_AT,reverse:true,query:$filter){nodes{id name createdAt updatedAt test displayFinancialStatus displayFulfillmentStatus cancelledAt tags lineItems(first:15){nodes{${LINE_FIELDS}} pageInfo{hasNextPage endCursor}}}pageInfo{hasNextPage endCursor}}}`;
// Only the verified Joe's Kitchen household can retrieve Level 2 customer data.
const KITCHEN_HOUSEHOLD='bfaa0845-3c7e-46d6-99e0-52a9244384ae';
const CUSTOMER_QUERY=`query OpsCustomer($id:ID!){order(id:$id){id email phone shippingAddress{name phone address1 address2 city provinceCode zip country}}}`;
async function customerOrderId(authorization,household,id){
 if(household!==KITCHEN_HOUSEHOLD||typeof id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))return null;
 const query=new URLSearchParams({select:'source_key',id:'eq.'+id,household_id:'eq.'+household,source:'eq.shopify',limit:'1'});
 const r=await fetch(SUPABASE_URL+'/rest/v1/operations_orders?'+query,{headers:{apikey:PUBLISHABLE,Authorization:authorization,Accept:'application/json'},cache:'no-store'});
 if(!r.ok)return null;
 const rows=await r.json(),match=rows.length===1&&/^((?:gid:\/\/shopify\/Order\/)\d+):(?:meal_prep|catering|unclassified)$/.exec(rows[0].source_key);
 return match?match[1]:null;
}
const clean=v=>typeof v==='string'&&v.trim()?v.trim():null;
function customerDetails(order){
 const a=order.shippingAddress;
 return {recipient:clean(a?.name),email:clean(order.email),phone:clean(order.phone)||clean(a?.phone),address:a?[clean(a.address1),clean(a.address2),[clean(a.city),clean(a.provinceCode),clean(a.zip)].filter(Boolean).join(' '),clean(a.country)].filter(Boolean):[]};
}
const FIN_LINE_FIELDS=LINE_FIELDS.replace('variant{id}','variant{id price}');
const FIN_QUERY=`query OpsPayments($first:Int!,$after:String,$filter:String!){shop{currencyCode} orders(first:$first,after:$after,sortKey:CREATED_AT,reverse:true,query:$filter){nodes{id createdAt test tags netPaymentSet{shopMoney{amount currencyCode}} lineItems(first:15){nodes{${FIN_LINE_FIELDS}} pageInfo{hasNextPage endCursor}}}pageInfo{hasNextPage endCursor}}}`;
const FIN_LINES=`query OpsPaymentLines($id:ID!,$after:String!){order(id:$id){lineItems(first:50,after:$after){nodes{${FIN_LINE_FIELDS}} pageInfo{hasNextPage endCursor}}}}`;
const LINE_QUERY=`query OpsOrderLines($id:ID!,$after:String!){order(id:$id){lineItems(first:50,after:$after){nodes{${LINE_FIELDS}} pageInfo{hasNextPage endCursor}}}}`;
class ImportError extends Error {constructor(category,message){super(message);this.category=category;}}
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function errorCategory(body){
 const errors=body?.errors||[];
 const codes=errors.map(e=>String(e.extensions?.code||'').toUpperCase());
 const messages=errors.map(e=>String(e.message||'').toLowerCase());
 if(codes.includes('MAX_COST_EXCEEDED')||messages.some(m=>m.includes('query cost')&&m.includes('exceed')))return 'QUERY_COST';
 if(codes.includes('THROTTLED'))return 'THROTTLED';
 if(codes.includes('ACCESS_DENIED')||messages.some(m=>m.includes('access denied')||m.includes('protected customer data')||m.includes('not approved to access')))return 'ACCESS_DENIED';
 if(body?.extensions?.search?.some(x=>x.warnings?.length))return 'SEARCH_WARNING';
 return 'QUERY_REJECTED';
}
function safeDiagnostic(body){
 const errors=Array.isArray(body?.errors)?body.errors:[];
 return {codes:errors.map(e=>String(e.extensions?.code||'UNKNOWN').replace(/[^A-Z0-9_]/gi,'').slice(0,50)),fields:errors.map(e=>Array.isArray(e.path)?e.path.filter(p=>typeof p==='string'&&/^[A-Za-z_][A-Za-z0-9_]*$/.test(p)).join('.'):null),requestedCost:Number(body?.extensions?.cost?.requestedQueryCost)||null,searchWarnings:Boolean(body?.extensions?.search?.some(x=>x.warnings?.length))};
}
async function graphql(domain,version,token,query,variables){
 for(let attempt=0;attempt<3;attempt++){
  const response=await fetch(`https://${domain}/admin/api/${version}/graphql.json`,{method:'POST',headers:{'Content-Type':'application/json','X-Shopify-Access-Token':token},body:JSON.stringify({query,variables})});
  if(response.status===429&&attempt<2){await delay(1000*(attempt+1));continue;}
  if(!response.ok){console.warn('Shopify HTTP status',response.status);throw new ImportError(response.status===401||response.status===403?'ACCESS_DENIED':'HTTP_ERROR','Shopify returned an unsuccessful response.');}
  const body=await response.json();
  if(!body.errors?.length&&!body.extensions?.search?.some(x=>x.warnings?.length)&&body.data)return body.data;
  const category=errorCategory(body);console.warn('Shopify query rejection',category,safeDiagnostic(body));
  if(category==='THROTTLED'&&attempt<2){
   const cost=body.extensions?.cost,requested=Number(cost?.requestedQueryCost),available=Number(cost?.throttleStatus?.currentlyAvailable),restore=Number(cost?.throttleStatus?.restoreRate);
   const wait=Number.isFinite(requested)&&Number.isFinite(available)&&restore>0?Math.ceil(Math.max(0,requested-available)/restore*1000)+200:1000;
   if(wait>8000)throw new ImportError('THROTTLED','Shopify rate limit reached.');
   await delay(Math.max(200,wait));continue;
  }
  throw new ImportError(category,'Shopify order query could not be completed.');
 }
 throw new ImportError('THROTTLED','Shopify rate limit reached.');
}
function validateConnection(connection){
 if(!Array.isArray(connection?.nodes)||typeof connection.pageInfo?.hasNextPage!=='boolean')throw new ImportError('INCOMPLETE_RESPONSE','Shopify returned incomplete pagination data.');
 return connection;
}
function nextCursor(connection,previous){
 const cursor=connection.pageInfo.endCursor;
 if(typeof cursor!=='string'||!cursor||cursor===previous)throw new ImportError('INCOMPLETE_RESPONSE','Shopify returned an invalid page cursor.');
 return cursor;
}
async function completeLines(order,request,lineQuery=LINE_QUERY){
 let connection=validateConnection(order.lineItems),nodes=[...connection.nodes],cursor=null;
 for(let page=0;connection.pageInfo.hasNextPage;page++){
  if(page>=100)throw new ImportError('ORDER_TOO_LARGE','An order exceeds the supported line-item limit.');
  cursor=nextCursor(connection,cursor);
  const data=await request(lineQuery,{id:order.id,after:cursor});
  connection=validateConnection(data.order?.lineItems);nodes.push(...connection.nodes);
 }
 if(new Set(nodes.map(l=>l.id)).size!==nodes.length)throw new ImportError('INCOMPLETE_RESPONSE','Shopify repeated an order line during pagination.');
 return {...order,lineItems:{nodes,pageInfo:{hasNextPage:false}}};
}
const customerMessages={
 ACCESS_DENIED:'Shopify denied order access. Check the app’s read_orders and read_products permissions and protected customer data access.',
 QUERY_COST:'Shopify rejected the query size. Please report this error so we can reduce the import batch further.',
 THROTTLED:'Shopify is temporarily rate-limiting imports. Wait a moment and try again.',
 SEARCH_WARNING:'Shopify rejected the order date filter. No orders were imported.',
 AUTHENTICATION:'Shopify app authentication failed. Check the app installation and Vercel credentials.',
 INCOMPLETE_RESPONSE:'Shopify returned an incomplete order response. No orders were imported.',
 ORDER_TOO_LARGE:'An order has more line items than this import supports.',
 QUERY_REJECTED:'Shopify rejected the order query. Please report this error so we can check the deployment logs.'
};
module.exports=async(req,res)=>{
 res.setHeader('Cache-Control','no-store');
 if(req.method!=='POST'){res.setHeader('Allow','POST');return res.status(405).json({message:'Use POST'});}
 try{
  const household=await owner(req.headers.authorization);
  if(!household)return res.status(403).json({message:'Kitchen owner authentication required.'});
  let body=req.body||{};if(typeof body==='string'){try{body=JSON.parse(body)}catch{return res.status(400).json({message:'Invalid request.'});}}
  const customerRequest=body?.action==='customer',financeRequest=body?.action==='financials';
  if(financeRequest&&household!==KITCHEN_HOUSEHOLD)return res.status(403).json({message:'Joe’s Kitchen owner authentication required.'});
  if(body?.action&&!customerRequest&&!financeRequest)return res.status(400).json({message:'Unknown action.'});
  let customerId;
  if(customerRequest){
   customerId=await customerOrderId(req.headers.authorization,household,body.orderId);
   if(!customerId)return res.status(404).json({message:'Shopify order not found or not accessible.'});
  }
  const domain=process.env.SHOPIFY_SHOP_DOMAIN,version=process.env.SHOPIFY_API_VERSION;
  if(!domain||!version||!(process.env.SHOPIFY_ADMIN_ACCESS_TOKEN||(process.env.SHOPIFY_CLIENT_ID&&process.env.SHOPIFY_CLIENT_SECRET)))return res.status(503).json({message:'Shopify Admin API credentials are not configured for this deployment.'});
  if(!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i.test(domain)||!/^20\d{2}-(01|04|07|10)$/.test(version))return res.status(503).json({message:'Shopify shop domain or API version is not valid.'});
  let token;try{token=await adminToken(domain);}catch{throw new ImportError('AUTHENTICATION','Shopify app authentication failed.');}
  const {normalizeShopifyOrder}=await import('../operations/domain.mjs');
  const request=(query,variables)=>graphql(domain,version,token,query,variables);
  if(customerRequest){
   try{
    const data=await request(CUSTOMER_QUERY,{id:customerId});
    if(!data.order||data.order.id!==customerId)return res.status(404).json({message:'Shopify order is no longer available.'});
    return res.status(200).json({customer:customerDetails(data.order)});
   }catch(e){
    if(e instanceof ImportError&&e.category==='ACCESS_DENIED')return res.status(403).json({message:'Shopify has not granted access to all requested customer fields. Check Level 2 name, address, email and phone permissions.'});
    return res.status(502).json({message:'Customer details could not be loaded. Try again.'});
   }
  }
  if(financeRequest){
   const {localDay}=await import('../operations/domain.mjs'),{paymentSnapshot,periodStart}=await import('../operations/business.mjs');
   const today=localDay(),start=periodStart(today,30),filter=`created_at:>='${start}T00:00:00Z'`;
   let after=null,currency=null,rows=[],seen=new Set();
   for(let page=0;page<100;page++){
    const payload=await request(FIN_QUERY,{first:10,after,filter}),batch=validateConnection(payload.orders);
    if(payload.shop?.currencyCode!=='USD')throw new ImportError('FINANCIAL_UNAVAILABLE','USD shop currency required.');
    currency=payload.shop.currencyCode;
    for(const order of batch.nodes){if(!order.id||seen.has(order.id))throw new ImportError('INCOMPLETE_RESPONSE','Duplicate order during pagination.');seen.add(order.id);rows.push(await completeLines(order,request,FIN_LINES));}
    if(!batch.pageInfo.hasNextPage)return res.status(200).json({financials:paymentSnapshot(rows,currency,today)});
    after=nextCursor(batch,after);
   }
   return res.status(422).json({message:'Financial window too large. No partial totals returned.'});
  }
  const from=new Date(Date.now()-59*86400000).toISOString(),filter=`created_at:>='${from}'`;
  let after=null,orders=[],seenOrderIds=[];
  for(let page=0;page<100;page++){
   const data=await request(QUERY,{first:10,after,filter}),batch=validateConnection(data.orders);
   for(const order of batch.nodes){if(seenOrderIds.includes(order.id))throw new ImportError('INCOMPLETE_RESPONSE','Shopify repeated an order during pagination.');seenOrderIds.push(order.id);orders.push(...normalizeShopifyOrder(await completeLines(order,request)));}
   if(!batch.pageInfo.hasNextPage)return res.status(200).json({orders,seenOrderIds,windowStart:from});
   after=nextCursor(batch,after);
  }
  return res.status(422).json({message:'Order window too large. No partial import returned.'});
 }catch(e){const category=e instanceof ImportError?e.category:'UNEXPECTED';console.error('operations sync failed',category);return res.status(502).json({message:customerMessages[category]||(req.body?.action==='financials'?'Could not load Shopify payments. No partial totals returned.':'Could not complete Shopify import. No partial results were returned.'),code:category});}
};
