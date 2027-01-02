import {preserveClassification,stockCountValue} from './domain.mjs';
const URL='https://tcpblqxybtcpkfsultxd.supabase.co';
const KEY='sb_publishable_4jSNU5t3x1n6hqC4H0MRAw_ZN4v0Jub'; // Existing public client key; RLS controls all private records.
export function client(){if(!window.supabase)throw new Error('Authentication library failed to load. Reload to retry.');return window.supabase.createClient(URL,KEY,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});}
async function result(promise){const {data,error}=await promise;if(error)throw new Error(error.message);return data;}
// Explicitly page rather than silently using the Data API's default limit.
async function all(db,table,columns='*',order='id'){const rows=[];for(let from=0;from<50000;from+=500){const batch=await result(db.from(table).select(columns).order(order).range(from,from+499));rows.push(...batch);if(batch.length<500)return rows;}throw new Error(`Too many ${table} records for this view. Narrow your selection.`);}
export async function loadData(db){const [orders,links,recipes,versions,ingredients,inventory,checks,tasks,recipeSteps,recipeProcesses,costBases,costLinks,cateringQuotes]=await Promise.all([all(db,'operations_orders'),all(db,'operations_recipe_links'),all(db,'recipes','id,name,status,current_version_id'),all(db,'recipe_versions','id,recipe_id,status,yield_quantity,yield_unit,description,notes,version_number'),all(db,'recipe_ingredients','id,recipe_version_id,inventory_item_id,ingredient_name,quantity,unit,measurement_dimension,preparation_note,position'),all(db,'inventory','id,name,current_qty,unit,store,par_level,last_verified_at,quantity_source,storage_location,category,pack_size,price,note,updated_at'),all(db,'operations_stock_checks'),all(db,'operations_tasks'),all(db,'recipe_steps','id,recipe_version_id,process_id,position,instruction,expected_duration_seconds,temperature_value,temperature_unit,notes'),all(db,'recipe_processes','id,recipe_version_id,position,name,notes'),all(db,'operations_cost_bases'),all(db,'operations_ingredient_cost_links'),all(db,'operations_catering_quotes')]);return {orders,links,recipes,versions,ingredients,inventory,checks,tasks,recipeSteps,recipeProcesses,costBases,costLinks,cateringQuotes};}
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

// Voice deltas use the same row-locked transaction and audit trail as existing inventory.
export async function recordVoiceAdjustment(db,p){return recordStockAdjustment(db,p,'operations_voice');}
export async function recordStockAdjustment(db,p,source='operations_manual'){
 if(!p.itemId||!Number.isFinite(p.delta)||p.delta===0||!['purchase','use','waste'].includes(p.mode)||(p.mode==='purchase')!==(p.delta>0))throw new Error('Invalid adjustment.');
 const receipt=await result(db.rpc('apply_inventory_adjustment',{p_inventory_item_id:p.itemId,p_transaction_type:p.mode==='waste'?'waste':'manual_adjustment',p_quantity:p.delta,p_mode:'delta',p_reason:(source==='operations_voice'?'Voice: ':'Operations: ')+p.mode,p_metadata:{source,proposal_id:p.id}}));
 if(receipt?.inventory_item_id!==p.itemId||Number(receipt.quantity_delta)!==p.delta||!receipt.transaction_id)throw new Error('Adjustment outcome could not be verified. Refresh inventory before trying again.');
 return receipt;
}
export async function patchVoiceOrder(db,id,version,patch){
 let q=db.from('operations_orders').update({...patch,updated_at:new Date().toISOString()}).eq('id',id);
 if(version)q=q.eq('updated_at',version);
 return result(q.select().single());
}
// Read only the reviewed record immediately before its batch write. RLS still applies.
export async function readVoiceBatchTarget(db,l){
 if(l.itemId)return {inventory:[await result(db.from('inventory').select('id,current_qty,unit,updated_at').eq('id',l.itemId).maybeSingle())].filter(Boolean),orders:[]};
 return {inventory:[],orders:[await result(db.from('operations_orders').select('*').eq('id',l.orderId).maybeSingle())].filter(Boolean)};
}
// Existing recipe tables only. Stable IDs make retries safe; incomplete versions retain
// captured content in notes and are not displayed as completed drafts or made current.
export async function saveVoiceRecipeDraft(db,p,household){
 const processes=p.processes||[{id:p.processId,name:'Method',position:0}],draftContent={ingredients:p.ingredients,steps:p.steps,notes:p.notes,processId:p.processId,...(p.processes?{processes:p.processes}:{})};
 const versionId=p.id,marker='[operations_voice_pending_v1] ',finalMarker='[operations_voice_draft_v1]\n';
 const find=(table,id)=>result(db.from(table).select('*').eq('id',id).maybeSingle());
 let recipe=await find('recipes',p.recipeId);
 if(!recipe&&p.isNew)recipe=await result(db.from('recipes').insert({id:p.recipeId,household_id:household,name:p.title,status:'draft'}).select().single());
 if(!recipe||recipe.household_id!==household||recipe.name!==p.title)throw new Error('Recipe changed. Review the draft again.');
 let version=await find('recipe_versions',versionId);
 if(!version)version=await result(db.from('recipe_versions').insert({id:versionId,household_id:household,recipe_id:p.recipeId,version_number:p.versionNumber,status:'draft',yield_quantity:p.quantity,yield_unit:p.unit,notes:marker+JSON.stringify(draftContent)}).select().single());
 if(version.household_id!==household||version.recipe_id!==p.recipeId||version.status!=='draft')throw new Error('Recipe version changed.');
 if(!String(version.notes).startsWith(finalMarker)){
  if(!String(version.notes).startsWith(marker))throw new Error('Recipe draft was edited elsewhere. Review it manually.');
  const pending=JSON.parse(version.notes.slice(marker.length));
  if(JSON.stringify(pending)!==JSON.stringify(draftContent))throw new Error('Draft contents changed. Review it manually.');
  const insert=async(table,rows)=>result(db.from(table).upsert(rows,{onConflict:'id',ignoreDuplicates:true}));
  await insert('recipe_ingredients',p.ingredients.map(i=>({...i,household_id:household,recipe_version_id:versionId})));
  await insert('recipe_processes',processes.map(x=>({...x,household_id:household,recipe_version_id:versionId})));
  await insert('recipe_steps',p.steps.map(s=>({...s,household_id:household,recipe_version_id:versionId,process_id:s.process_id||p.processId})));
  const [ings,steps]=await Promise.all([result(db.from('recipe_ingredients').select('id,ingredient_name,quantity,unit').eq('recipe_version_id',versionId)),result(db.from('recipe_steps').select('id,instruction').eq('recipe_version_id',versionId))]);
  if(ings.length!==p.ingredients.length||steps.length!==p.steps.length||!p.ingredients.every(i=>ings.some(x=>x.id===i.id&&x.ingredient_name===i.ingredient_name&&Number(x.quantity)===i.quantity&&x.unit===i.unit))||!p.steps.every(s=>steps.some(x=>x.id===s.id&&x.instruction===s.instruction)))throw new Error('Draft is incomplete. Retry this same review card; do not create another.');
  version=await result(db.from('recipe_versions').update({notes:finalMarker+p.notes}).eq('id',versionId).eq('status','draft').eq('updated_at',version.updated_at).select().single());
 }
 // A new recipe gets a current DRAFT pointer only after all children are verified.
 // For an existing recipe the published/current pointer remains unchanged.
 if(p.isNew&&!recipe.current_version_id)await result(db.from('recipes').update({current_version_id:versionId}).eq('id',p.recipeId).is('current_version_id',null).select().single());
 return version;
}

// Stage publication first, then compare-and-swap the active recipe pointer. Historical
// published versions are retained; a failed pointer update leaves an inactive version.
export async function publishVoiceRecipeDraft(db,p,household){
 const r=await result(db.from('recipes').select('id,household_id,current_version_id,status').eq('id',p.recipeId).single());
 if(r.household_id!==household||r.status==='archived'||(r.current_version_id??null)!==p.expectedCurrent)throw new Error('Active recipe changed; review again.');
 const v=await result(db.from('recipe_versions').select('id,recipe_id,household_id,status,notes,updated_at').eq('id',p.versionId).single());
 if(v.household_id!==household||v.recipe_id!==r.id||!String(v.notes||'').startsWith('[operations_voice_draft_v1]')||!['draft','published'].includes(v.status))throw new Error('Only reviewed voice drafts can be activated.');
 if(v.status==='draft')await result(db.from('recipe_versions').update({status:'published',published_at:new Date().toISOString()}).eq('id',v.id).eq('status','draft').eq('updated_at',v.updated_at).select().single());
 let q=db.from('recipes').update({current_version_id:v.id,status:'published'}).eq('id',r.id).eq('status',r.status);
 q=p.expectedCurrent?q.eq('current_version_id',p.expectedCurrent):q.is('current_version_id',null);
 const saved=await result(q.select().single());if(saved.current_version_id!==v.id)throw new Error('Active recipe pointer not verified.');
 return saved;
}

// Catalog metadata never writes stock balances or changes an existing inventory unit.
export async function createCatalogItem(db,row,household){return result(db.from('inventory').insert({...row,household_id:household}).select().single());}
export async function saveCatalogMetadata(db,item,fields){
 const allowed=['name','category','store','storage_location','par_level','pack_size','price','note'];
 if(Object.keys(fields).some(k=>!allowed.includes(k)))throw Error('Invalid catalog fields.');
 let q=db.from('inventory').update({...fields,updated_at:new Date().toISOString()}).eq('id',item.id);
 q=item.updated_at?q.eq('updated_at',item.updated_at):q.is('updated_at',null);
 return result(q.select().single());
}
export async function saveCostBasis(db,row,household){return result(db.from('operations_cost_bases').upsert({...row,household_id:household,updated_at:new Date().toISOString()},{onConflict:'household_id,inventory_item_id'}).select().single());}
export async function saveIngredientCostLink(db,row,household){return result(db.from('operations_ingredient_cost_links').upsert({...row,household_id:household,updated_at:new Date().toISOString()},{onConflict:'household_id,recipe_ingredient_id'}).select().single());}

export async function saveCateringQuote(db,row,household,expected){
 const value={...row,household_id:household,updated_at:new Date().toISOString()};
 if(!expected)return result(db.from('operations_catering_quotes').insert(value).select().single());
 const saved=await result(db.from('operations_catering_quotes').update(value).eq('order_id',row.order_id).eq('household_id',household).eq('updated_at',expected).select().maybeSingle());
 if(!saved)throw Error('Another session changed this draft. Reopen the order to review it.');
 return saved;
}

// Insights fetches receipt metadata only, never images or customer information.
export async function loadReceiptSummaries(db){
 return all(db,'session_receipts','id,status,purchase_date,total,store_guess');
}
export async function loadShopifyFinancials(db){
 const {data,error}=await db.auth.getSession();if(error||!data.session)throw Error('Sign in first.');
 const r=await fetch('/api/operations-shopify',{method:'POST',cache:'no-store',headers:{Authorization:'Bearer '+data.session.access_token,'Content-Type':'application/json'},body:JSON.stringify({action:'financials'})});
 const payload=await r.json().catch(()=>({}));if(!r.ok||!payload.financials)throw Error(payload.message||'Shopify payments unavailable.');
 return payload.financials;
}

export async function saveVoiceCostBasis(db,row,household,previous){
 const value={...row,household_id:household,updated_at:new Date().toISOString()};
 const table=db.from('operations_cost_bases');
 if(!previous)return result(table.insert(value).select().single());
 let q=table.update(value).eq('household_id',household).eq('inventory_item_id',row.inventory_item_id);
 q=previous.updated_at?q.eq('updated_at',previous.updated_at):q.is('updated_at',null);
 return result(q.select().single());
}

// A returned SQL rejection or a missing RPC is definitive; a lost/invalid response is not.
async function purchaseResult(promise){
 const {data,error}=await promise;
 if(error){const e=new Error(error.message);e.purchaseRejected=['P0001','PGRST202','42501','22023','22P02','23502','23505','23514'].includes(error.code);throw e;}
 return data;
}
export async function recordPricedPurchase(db,p){
 const saved=await purchaseResult(db.rpc('operations_record_priced_purchase',{p_id:p.id,p_item_id:p.itemId,p_quantity:p.quantity,p_unit:p.unit,p_total:p.total,p_date:p.date,p_store:p.store,p_expected_qty:p.before,p_expected_version:p.version,p_expected_pack:p.pack,p_expected_cost_version:p.previous?.updated_at??null}));
 if(saved?.receipt_id!==p.id||saved?.inventory_item_id!==p.itemId||!saved.already_recorded&&(!Number.isFinite(Number(saved.quantity_after))||Math.abs(Number(saved.quantity_after)-(p.before+p.quantity))>1e-8||Number(saved.total)!==p.total))throw Error('Purchase result could not be verified.');
 return saved;
}

export async function recordPurchaseBatch(db,p){
 const lines=p.lines.map(l=>({item_id:l.itemId,quantity:l.quantity,unit:l.unit,total:l.total,expected_qty:l.before,expected_version:l.version,expected_pack:l.pack,expected_cost_version:l.previous?.updated_at??null}));
 const saved=await purchaseResult(db.rpc('operations_record_purchase_batch',{p_id:p.id,p_lines:lines,p_date:p.date,p_store:p.store}));
 if(saved?.receipt_id!==p.id||saved?.count!==p.lines.length||Number(saved.total)!==p.total||(!saved.already_recorded&&(!Array.isArray(saved.items)||saved.items.length!==lines.length||p.lines.some(l=>!saved.items.some(x=>x.inventory_item_id===l.itemId&&Number.isFinite(Number(x.quantity_after))&&Math.abs(Number(x.quantity_after)-(l.before+l.quantity))<=1e-8)))))throw Error('Shopping trip result could not be verified.');
 return saved;
}
