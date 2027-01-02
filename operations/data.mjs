import {preserveClassification,stockCountValue} from './domain.mjs';
const URL='https://tcpblqxybtcpkfsultxd.supabase.co';
const KEY='sb_publishable_4jSNU5t3x1n6hqC4H0MRAw_ZN4v0Jub'; // Existing public client key; RLS controls all private records.
export function client(){if(!window.supabase)throw new Error('Authentication library failed to load. Reload to retry.');return window.supabase.createClient(URL,KEY,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});}
async function result(promise){const {data,error}=await promise;if(error)throw new Error(error.message);return data;}
// Explicitly page rather than silently using the Data API's default limit.
async function all(db,table,columns='*',order='id'){const rows=[];for(let from=0;from<50000;from+=500){const batch=await result(db.from(table).select(columns).order(order).range(from,from+499));rows.push(...batch);if(batch.length<500)return rows;}throw new Error(`Too many ${table} records for this view. Narrow your selection.`);}
export async function loadData(db){const [orders,links,recipes,versions,ingredients,inventory,checks,tasks,recipeSteps,recipeProcesses]=await Promise.all([all(db,'operations_orders'),all(db,'operations_recipe_links'),all(db,'recipes','id,name,status,current_version_id'),all(db,'recipe_versions','id,recipe_id,status,yield_quantity,yield_unit,description,notes,version_number'),all(db,'recipe_ingredients','id,recipe_version_id,inventory_item_id,ingredient_name,quantity,unit,preparation_note,position'),all(db,'inventory','id,name,current_qty,unit,store,par_level,last_verified_at,quantity_source,storage_location,category,pack_size,updated_at'),all(db,'operations_stock_checks'),all(db,'operations_tasks'),all(db,'recipe_steps','id,recipe_version_id,process_id,position,instruction,expected_duration_seconds,notes'),all(db,'recipe_processes','id,recipe_version_id,position,name')]);return {orders,links,recipes,versions,ingredients,inventory,checks,tasks,recipeSteps,recipeProcesses};}
export async function requireMember(db,user){const rows=await result(db.from('household_members').select('household_id,role').eq('user_id',user.id));if(rows.length!==1)throw new Error('Exactly one existing kitchen membership is required. Sign in with your Joe’s Kitchen account.');return rows[0];}
export async function saveOrder(db,row){return result(db.from('operations_orders').insert(row).select().single());}
export async function patchOrder(db,id,patch){return result(db.from('operations_orders').update({...patch,updated_at:new Date().toISOString()}).eq('id',id).select().single());}
export async function saveLink(db,row){return result(db.from('operations_recipe_links').upsert({...row,updated_at:new Date().toISOString()},{onConflict:'household_id,line_key'}).select().single());}
export async function saveCheck(db,row){return result(db.from('operations_stock_checks').upsert({...row,checked_at:new Date().toISOString()},{onConflict:'household_id,plan_date,ingredient_key'}).select().single());}
export async function saveTask(db,row){return result(db.from('operations_tasks').upsert({...row,updated_at:new Date().toISOString()},{onConflict:'household_id,cycle_date,task_key'}).select().single());}
export async function syncShopify(db,householdId,current){const {data,error}=await db.auth.getSession();if(error||!data.session)throw new Error('Sign in first.');const response=await fetch('/api/operations-shopify',{method:'POST',headers:{Authorization:`Bearer ${data.session.access_token}`,'Content-Type':'application/json'},body:'{}'});const payload=await response.json().catch(()=>({}));if(!response.ok)throw new Error(payload.message||'Shopify sync is unavailable.');const rows=payload.orders||[],seen=new Set(payload.seenOrderIds||[]),incoming=new Set(rows.map(x=>x.source_key)),existing=new Map(current.map(x=>[x.source_key,x]));let inserts=0,updates=0;
 for(const row of rows){const old=existing.get(row.source_key);if(old){const {confirmed,...owned}=preserveClassification(old,row);await patchOrder(db,old.id,owned);updates++;}else{await saveOrder(db,{...row,household_id:householdId});inserts++;}}
 for(const old of current){if(old.source==='shopify'&&seen.has(old.source_key.slice(0,old.source_key.lastIndexOf(':')))&&!incoming.has(old.source_key)){await patchOrder(db,old.id,{source_eligible:false,source_state:'REMOVED_OR_EXCLUDED'});updates++;}}
 return {inserts,updates};}

// Fetch only when the owner opens the customer panel; never save these details to local storage or Supabase.
export async function loadCustomer(db,orderId){
 const {data,error}=await db.auth.getSession();if(error||!data.session)throw new Error('Sign in first.');
 const response=await fetch('/api/operations-shopify',{method:'POST',cache:'no-store',headers:{Authorization:`Bearer ${data.session.access_token}`,'Content-Type':'application/json'},body:JSON.stringify({action:'customer',orderId})});
 const payload=await response.json().catch(()=>({}));if(!response.ok||!payload.customer)throw new Error(payload.message||'Customer details are unavailable.');
 return payload.customer;
}

// Reuse the inventory app's audited physical-count transaction.
export async function recordInventoryCount(db,itemId,quantity){
 const count=stockCountValue(quantity);if(!itemId||count===null)throw new Error('Enter a valid non-negative physical count.');
 const receipt=await result(db.rpc('apply_inventory_adjustment',{p_inventory_item_id:itemId,p_transaction_type:'physical_count',p_quantity:count,p_mode:'absolute',p_reason:'Physical count from Operations',p_metadata:{source:'operations'}}));
 if(receipt?.inventory_item_id!==itemId||Number(receipt.quantity_after)!==count||!receipt.transaction_id)throw new Error('Count result could not be verified. Refresh stock before retrying.');
 return receipt;
}

export async function receiptContext(db){
 const [sessions,receipts,aliases]=await Promise.all([
  result(db.from('shopping_sessions').select('id,status,started_at').eq('status','active').order('started_at',{ascending:false}).limit(2)),
  result(db.from('session_receipts').select('id,session_id,status,photo_url,store_guess,purchase_date,total,review_items,processing_error,uploaded_at').order('uploaded_at',{ascending:false}).limit(40)),
  all(db,'receipt_aliases','id,store,raw_name,inventory_id')
 ]);
 if(sessions.length>1)throw new Error('More than one shopping run is active. Resolve that before scanning.');
 return {session:sessions[0]||null,receipts,aliases};
}
export async function startReceiptSession(db){return result(db.from('shopping_sessions').insert({status:'active'}).select('id,status,started_at').single());}
export async function uploadReceiptPhoto(db,household,session,hash,blob){
 const path=household+'/'+session+'/'+hash+'.jpg';
 await result(db.storage.from('receipts').upload(path,blob,{upsert:false,contentType:'image/jpeg'}));return path;
}
export async function createReceiptDraft(db,session,path,date){return result(db.from('session_receipts').insert({session_id:session,photo_url:path,purchase_date:date,status:'draft',raw_items:[],review_items:[],item_count:0}).select().single());}
export async function updateReceiptDraft(db,id,patch){return result(db.from('session_receipts').update(patch).eq('id',id).in('status',['draft','needs_review','failed']).select().single());}
export async function scanReceiptImage(db,base64){
 const {data,error}=await db.auth.getSession();if(error||!data.session)throw new Error('Sign in first.');
 const resp=await fetch('/api/receipt-ocr',{method:'POST',headers:{Authorization:'Bearer '+data.session.access_token,'Content-Type':'application/json'},body:JSON.stringify({image:base64,mediaType:'image/jpeg',mode:'receipt'})});
 const payload=await resp.json().catch(()=>({}));if(!resp.ok)throw new Error(payload.error||'Receipt scanning is unavailable.');return payload;
}
export async function receiptPhotoUrl(db,path){if(!path||/^https?:/i.test(path))return null;return (await result(db.storage.from('receipts').createSignedUrl(path,600))).signedUrl;}
export async function confirmReceipt(db,id,lines){return result(db.rpc('confirm_receipt_review',{p_receipt_id:id,p_review_items:lines}));}
