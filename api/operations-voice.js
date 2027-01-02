// Owner-only WebRTC setup. Ikenna authorized OpenAI processing of mic audio,
// transcripts and relevant recipe/inventory/planning results, excluding customer PII.
// The server sends only SDP and a fixed session policy; no DB records or auth tokens.
const SUPABASE_URL=process.env.SUPABASE_URL||'https://tcpblqxybtcpkfsultxd.supabase.co';
const PUBLISHABLE=process.env.SUPABASE_PUBLISHABLE_KEY||'sb_publishable_4jSNU5t3x1n6hqC4H0MRAw_ZN4v0Jub';
const KITCHEN='bfaa0845-3c7e-46d6-99e0-52a9244384ae';
const lastStarts=new Map();
const sessionConfig={
 type:'realtime',model:'gpt-realtime-2.1-mini',output_modalities:['audio'],max_output_tokens:800,
 instructions:'You are the Joe’s Kitchen owner’s concise spoken operations assistant. Use kitchen_query for every factual question about stored recipes, inventory, or plans. Never invent quantities, convert units yourself, or present a draft as approved. Ask for a recipe variant if ambiguous. For cooking instructions use recipe_step with a step number; do not invent missing steps. The app performs deterministic scaling. An absolute physical count requires item, quantity and recorded unit, and an explicit statement that this is what is physically on hand. A purchase is not an absolute count; clarify rather than replacing stock. Count proposals are not saved until the owner taps confirmation in the app. Never claim a write succeeded. No customer contact information or order-level personal data; do not ask for or repeat it. Keep replies brief and allow interruption.',
 audio:{input:{turn_detection:{type:'server_vad',threshold:0.6,prefix_padding_ms:300,silence_duration_ms:650,create_response:true,interrupt_response:true}},output:{voice:'marin'}},
 tools:[{type:'function',name:'kitchen_query',description:'Read only the requested kitchen data or propose an absolute stock count for visual confirmation. No writes.',parameters:{type:'object',properties:{intent:{type:'string',enum:['today','shopping','orders','recipe','recipe_step','stock','count']},name:{type:'string',description:'Recorded recipe or inventory name; omit for aggregate planning.'},quantity:{type:'number',description:'Requested yield or absolute physical count.'},unit:{type:'string'},step:{type:'integer',description:'One-based recipe method step.'}},required:['intent'],additionalProperties:false}}],tool_choice:'auto'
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
