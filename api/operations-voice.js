// Owner-only WebRTC setup. Ikenna authorized OpenAI processing of mic audio,
// transcripts and relevant recipe/inventory/planning results, excluding customer PII.
// The server sends only SDP and a fixed session policy; no DB records or auth tokens.
const SUPABASE_URL=process.env.SUPABASE_URL||'https://tcpblqxybtcpkfsultxd.supabase.co';
const PUBLISHABLE=process.env.SUPABASE_PUBLISHABLE_KEY||'sb_publishable_4jSNU5t3x1n6hqC4H0MRAw_ZN4v0Jub';
const KITCHEN='bfaa0845-3c7e-46d6-99e0-52a9244384ae';
const lastStarts=new Map();
const sessionConfig={
 type:'realtime',model:'gpt-realtime-2.1-mini',output_modalities:['audio'],max_output_tokens:2400,
 instructions:'You are Joe’s Kitchen’s concise operations copilot. Use kitchen_query for stored facts and for any proposed app change. Never invent quantities or convert units. Use inventory_adjust for a purchase, usage or waste DELTA in the recorded unit; count only for explicitly counted total on hand. Ask if unclear. For order updates use the exact numeric Shopify order reference and kind if split; no customer details, names, addresses, emails or phone numbers. Order updates are internal only, not Shopify edits or customer messages. New external orders use date, source, kind, confirmed and menu quantities, never customer identifiers. For tasks and stock checks use recorded names. For recipe dictation, listen across turns, ask for missing yield, units or method; when asked to save, call recipe_draft with ALL explicitly dictated ingredients, quantities, units and steps; do not invent missing details. Drafts never replace published versions. Recipe_step reads recorded instructions. Use tools only for requested operations. Every proposed change requires a tap on a local review card; never say it is saved before the owner confirms. Keep spoken responses brief. Do not ask for or repeat customer personal information.',
 audio:{input:{turn_detection:{type:'server_vad',threshold:0.6,prefix_padding_ms:300,silence_duration_ms:650,create_response:true,interrupt_response:true}},output:{voice:'marin'}},
 tools:[{type:'function',name:'kitchen_query',description:'Read selected kitchen information or prepare a local action for owner review. No direct writes.',parameters:{type:'object',properties:{intent:{type:'string',enum:['today','shopping','orders','recipe','recipe_step','stock','count','inventory_adjust','order_lookup','order_update','order_create','batch_ready','task_update','stock_check','recipe_draft']},name:{type:'string',description:'Recorded item, recipe, task, or numeric order reference. Omit for new external orders.'},quantity:{type:'number',description:'Recipe yield, physical count, or adjustment amount.'},unit:{type:'string'},step:{type:'integer'},mode:{type:'string',enum:['purchase','use','waste']},date:{type:'string',description:'Explicit ISO YYYY-MM-DD date in Pacific time'},status:{type:'string',enum:['confirmed','preparing','ready','out_for_delivery','delivered','cancelled']},kind:{type:'string',enum:['meal_prep','catering','unclassified']},confirmed:{type:'boolean'},source:{type:'string',enum:['text','phone','other']},completed:{type:'boolean'},items:{type:'array',items:{type:'object',properties:{name:{type:'string'},quantity:{type:'number'},unit:{type:'string'}},required:['name','quantity','unit'],additionalProperties:false}},steps:{type:'array',items:{type:'string'}},notes:{type:'string',description:'Recipe notes only, no customer details.'}},required:['intent'],additionalProperties:false}}],tool_choice:'auto'
};
async function owner(authorization){
 if(typeof authorization!=='string'||!authorization.startsWith('Bearer '))return null;
 const headers={apikey:PUBLISHABLE,Authorization:authorization,Accept:'application/json'};
 const r=await fetch(SUPABASE_URL+'/auth/v1/user',{headers,cache:'no-store'});if(!r.ok)return null;
 const u=await r.json();if(!u?.id)return null;
 const query=new URLSearchParams({select:'household_id',user_id:'eq.'+u.id,role:'eq.owner'});
 const m=await fetch(SUPABASE_URL+'/rest/v1/household_members?'+query,{headers,cache:'no-store'});if(!m.ok)return null;
 const rows=await m.json();return Array.isArray(rows)&&rows.length===1&&rows[0].household_id===KITCHEN?u.id:null;
}
module.exports=async(req,res)=>{
 res.setHeader('Cache-Control','no-store');
 if(req.method!=='POST'){res.setHeader('Allow','POST');return res.status(405).json({message:'Use POST'});}
 try{
  const user=await owner(req.headers.authorization);
  if(!user)return res.status(403).json({message:'Kitchen owner authentication required.'});
  let body=req.body;if(typeof body==='string'){try{body=JSON.parse(body)}catch{return res.status(400).json({message:'Invalid voice request.'});}}
  if(!body||Object.keys(body).length!==1||typeof body.sdp!=='string'||body.sdp.length>40000||!body.sdp.startsWith('v=0')||!body.sdp.includes('m=audio')||!body.sdp.includes('m=application'))return res.status(400).json({message:'Invalid audio session offer.'});
  if(!process.env.OPENAI_API_KEY)return res.status(503).json({message:'OpenAI voice is not configured for this deployment.'});
  const now=Date.now(),previous=lastStarts.get(user)||0;
  if(now-previous<5000)return res.status(429).json({message:'Wait a few seconds before starting another voice session.'});
  lastStarts.set(user,now);
  const form=new FormData();form.set('sdp',body.sdp);form.set('session',JSON.stringify(sessionConfig));
  const r=await fetch('https://api.openai.com/v1/realtime/calls',{method:'POST',headers:{Authorization:'Bearer '+process.env.OPENAI_API_KEY},body:form,signal:AbortSignal.timeout(20000)});
  if(!r.ok){console.warn('Operations voice session provider status',r.status);return res.status(r.status===429?429:502).json({message:r.status===429?'Voice usage or rate limit reached. Check OpenAI billing or try later.':r.status===401||r.status===403?'OpenAI did not authorize the voice session. Check the API key and model access.':'OpenAI could not start a voice session. Try again or type a command.'});}
  const sdp=await r.text();if(!sdp.startsWith('v=0')||sdp.length>50000)return res.status(502).json({message:'Invalid voice session response.'});
  return res.status(200).json({sdp});
 }catch{return res.status(502).json({message:'Voice connection unavailable. Try again or type a command.'});}
};
