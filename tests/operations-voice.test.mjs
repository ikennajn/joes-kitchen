import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {KitchenRealtime,parseTool} from '../operations/realtime.mjs';
const handler=createRequire(import.meta.url)('../api/operations-voice.js');
const kitchen='bfaa0845-3c7e-46d6-99e0-52a9244384ae';
const sdp='v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n';
function res(){return {headers:{},setHeader(k,v){this.headers[k]=v},status(c){this.code=c;return this},json(v){this.body=v;return this}}}
test('realtime endpoint restricts owner and payload and sends only fixed session/SDP',async()=>{
 const before=global.fetch,key=process.env.OPENAI_API_KEY;
 process.env.OPENAI_API_KEY='test-secret-not-real';
 let calls=[],household=kitchen,providerStatus=200;
 global.fetch=async(url,opts)=>{calls.push({url,opts});
  if(url.includes('/auth/v1/user'))return {ok:true,json:async()=>({id:'mock-owner'})};
  if(url.includes('/household_members'))return {ok:true,json:async()=>[{household_id:household}]};
  assert.equal(url,'https://api.openai.com/v1/realtime/calls');
  assert.equal(opts.headers.Authorization,'Bearer test-secret-not-real');
  assert.equal(opts.body.get('sdp'),sdp);
  const config=JSON.parse(opts.body.get('session'));
  assert.equal(config.model,'gpt-realtime-2.1-mini');assert.deepEqual(config.output_modalities,['audio']);
  assert.equal(config.tools.length,1);assert.equal(config.tools[0].name,'kitchen_query');assert.ok(config.tools[0].parameters.properties.intent.enum.includes('low_stock'));assert.match(config.instructions,/always call low_stock/);assert.ok(config.tools[0].parameters.properties.intent.enum.includes('inventory_batch'));assert.ok(config.tools[0].parameters.properties.intent.enum.includes('order_update_batch'));assert.ok(config.tools[0].parameters.properties.changes.items.properties.mode.enum.includes('count'));
  assert.doesNotMatch(JSON.stringify(config),/mock-owner|test-secret-not-real|customer@example/);
  return {ok:providerStatus===200,status:providerStatus,text:async()=>sdp};
 };
 try{
  let r=res();await handler({method:'GET',headers:{}},r);assert.equal(r.code,405);
  r=res();await handler({method:'POST',headers:{},body:{sdp}},r);assert.equal(r.code,403);assert.equal(calls.length,0);
  const req={method:'POST',headers:{authorization:'Bearer session-token'},body:{sdp}};
  household='other';r=res();await handler(req,r);assert.equal(r.code,403);assert.equal(calls.length,2);
  household=kitchen;r=res();await handler({...req,body:{sdp,customer:'customer@example.com'}},r);assert.equal(r.code,400);
  delete process.env.OPENAI_API_KEY;r=res();await handler(req,r);assert.equal(r.code,503);
  process.env.OPENAI_API_KEY='test-secret-not-real';r=res();await handler(req,r);assert.equal(r.code,200);assert.deepEqual(r.body,{sdp});assert.equal(r.headers['Cache-Control'],'no-store');
  assert.equal(calls.filter(c=>c.url.startsWith('https://api.openai.com')).length,1);
  r=res();await handler(req,r);assert.equal(r.code,429);
 }finally{global.fetch=before;if(key===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=key;}
});
const call=(arguments_,id='call_1',name='kitchen_query')=>({type:'function_call',name,call_id:id,arguments:JSON.stringify(arguments_)});
test('realtime tool input rejects arbitrary actions and invalid values',()=>{
 assert.deepEqual(parseTool(call({intent:'stock',name:'Rice'})),{intent:'stock',name:'Rice'});
 assert.deepEqual(parseTool(call({intent:'low_stock'})),{intent:'low_stock'});
 for(const v of [{intent:'write'},{intent:'stock',name:'rice',customer:'x'},{intent:'count',quantity:-1},{intent:'count',quantity:'10'},{intent:'recipe_step',step:0}])assert.equal(parseTool(call(v)),null);
 assert.equal(parseTool(call({intent:'stock'},'c','custom_db_query')),null);
});
test('realtime session requests one mic and sends only allowlisted tool results; stop closes hardware',async()=>{
 let stopped=0,closed=0,paused=0,queried=0,ended=[],messages=[],statuses=[],peer;
 const track={stop(){stopped++}},stream={getTracks:()=>[track],getAudioTracks:()=>[track]};
 class Peer{constructor(){peer=this;this.channel={readyState:'open',send:v=>messages.push(JSON.parse(v)),close(){closed++}}}addTrack(){}createDataChannel(){return this.channel}async createOffer(){return {sdp}}async setLocalDescription(o){this.localDescription=o}async setRemoteDescription(o){this.remote=o}close(){closed++}}
 const audio={play:async()=>{},pause(){paused++}};
 const voice=new KitchenRealtime({connect:async offer=>{assert.equal(offer,sdp);return sdp;},query:a=>{queried++;return {message:'Recorded stock: 1 lb',requiresTap:a.intent==='count'}},status:s=>statuses.push(s),ended:s=>ended.push(s),env:{navigator:{mediaDevices:{getUserMedia:async opts=>{assert.equal(opts.video,false);return stream;}}},RTCPeerConnection:Peer,document:{createElement:()=>audio}}});
 await voice.start();peer.channel.onopen();
 const event=JSON.stringify({type:'response.done',response:{status:'completed',output:[call({intent:'count',name:'Rice',quantity:2,unit:'lb'})]}});
 voice.event(event);voice.event(event);
 assert.equal(queried,1);assert.equal(messages.length,2);assert.equal(messages[0].item.type,'function_call_output');assert.equal(JSON.parse(messages[0].item.output).requiresTap,true);
 assert.equal(messages[1].type,'response.create');
 voice.stop('done');voice.stop('again');assert.equal(stopped,1);assert.equal(closed,2);assert.equal(paused,1);assert.deepEqual(ended,['done']);
});
test('closing before microphone permission resolves stops late audio tracks',async()=>{
 let resolve,stops=0;const voice=new KitchenRealtime({status(){},ended(){},env:{navigator:{mediaDevices:{getUserMedia:()=>new Promise(r=>resolve=r)}}}});
 const start=voice.start();voice.stop();resolve({getTracks:()=>[{stop(){stops++}}]});await start;assert.equal(stops,1);
});

test('hands-free microphone stays muted while responding and resumes after playback',async()=>{
 const messages=[],statuses=[],track={enabled:true,stop(){}};
 const v=new KitchenRealtime({mode:'handsfree',query:()=>({message:'ok'}),status:s=>statuses.push(s),ended(){}});
 v.stream={getAudioTracks:()=>[track],getTracks:()=>[track]};v.channel={readyState:'open',send:s=>messages.push(JSON.parse(s)),close(){}};
 const event=e=>v.event(JSON.stringify(e));
 try{
  v.ready();assert.equal(track.enabled,true);
  await event({type:'input_audio_buffer.speech_stopped'});assert.equal(track.enabled,false);
  await event({type:'response.created',response:{id:'a'}});
  await event({type:'output_audio_buffer.started',response_id:'a'});
  await event({type:'input_audio_buffer.speech_started'});assert.equal(track.enabled,false);assert.equal(statuses.at(-1),'Speaking…');
  await event({type:'response.done',response:{id:'a',status:'completed',output:[{type:'message',content:[{type:'output_audio'}]}]}});
  assert.equal(track.enabled,false);
  await event({type:'output_audio_buffer.stopped',response_id:'a'});assert.equal(track.enabled,true);assert.equal(statuses.at(-1),'Listening…');
 }finally{v.stop();}
});
test('tap to talk sends no live mic between explicit turns and commits only after send',async()=>{
 const messages=[],track={enabled:true,stop(){}},v=new KitchenRealtime({mode:'tap',status(){},ended(){}});
 v.stream={getAudioTracks:()=>[track],getTracks:()=>[track]};v.channel={readyState:'open',send:s=>messages.push(JSON.parse(s)),close(){}};
 const event=e=>v.event(JSON.stringify(e));
 try{
  v.ready();assert.equal(track.enabled,false);await event({type:'input_audio_buffer.speech_started'});assert.equal(track.enabled,false);
  v.beginTap();assert.equal(track.enabled,false);assert.equal(messages.at(-1).type,'input_audio_buffer.clear');
  await event({type:'input_audio_buffer.cleared'});assert.equal(track.enabled,true);assert.equal(v.phase,'recording');
  v.recordedAt=Date.now()-1000;v.finishTap();assert.equal(track.enabled,false);await new Promise(r=>setTimeout(r,300));assert.equal(messages.at(-1).type,'input_audio_buffer.commit');
  await event({type:'input_audio_buffer.committed'});assert.equal(messages.at(-1).type,'response.create');
  await event({type:'response.created',response:{id:'manual'}});
  await event({type:'response.done',response:{id:'manual',status:'completed',output:[]}});
  assert.equal(v.phase,'ready');assert.equal(track.enabled,false);
  v.beginTap();await event({type:'input_audio_buffer.cleared'});v.finishTap();assert.equal(track.enabled,false);assert.equal(messages.at(-1).type,'input_audio_buffer.clear');
 }finally{v.stop();}
});
test('API enables provider noise filtering and offers true manual turn detection',async()=>{
 const old=global.fetch,key=process.env.OPENAI_API_KEY;process.env.OPENAI_API_KEY='test-key';let user=0,configs=[];
 global.fetch=async(url,opts)=>{
  if(url.includes('/auth/v1/user'))return {ok:true,json:async()=>({id:'voice-mode-'+user})};
  if(url.includes('/household_members'))return {ok:true,json:async()=>[{household_id:kitchen}]};
  configs.push(JSON.parse(opts.body.get('session')));return {ok:true,text:async()=>sdp};
 };
 try{
  for(const voiceMode of ['handsfree','tap']){user++;const r=res();await handler({method:'POST',headers:{authorization:'Bearer token'},body:{sdp,voiceMode}},r);assert.equal(r.code,200);}
  assert.equal(configs[0].audio.input.noise_reduction.type,'near_field');assert.equal(configs[0].audio.input.turn_detection.interrupt_response,false);assert.ok(configs[0].audio.input.turn_detection.threshold>=.8);assert.ok(configs[0].audio.input.turn_detection.silence_duration_ms>=1000);
  assert.equal(configs[1].audio.input.turn_detection,null);
  const r=res();await handler({method:'POST',headers:{authorization:'Bearer token'},body:{sdp,voiceMode:'other'}},r);assert.equal(r.code,400);
 }finally{global.fetch=old;if(key===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=key;}
});
test('typed and realtime planning context accepts only a valid selected Monday and a bounded section',async()=>{
 const previous=global.fetch,key=process.env.OPENAI_API_KEY;process.env.OPENAI_API_KEY='mock-key';
 let providerCalls=0;
 global.fetch=async(url,opts)=>{
  if(url.includes('/auth/v1/user'))return {ok:true,json:async()=>({id:'plan-context-test-owner'})};
  if(url.includes('/household_members'))return {ok:true,json:async()=>[{household_id:kitchen}]};
  providerCalls++;
  if(url.endsWith('/responses')){
   const body=JSON.parse(opts.body);assert.match(body.instructions,/Active planning context: 2027-01-04/);
   assert.ok(body.tools[0].parameters.properties.intent.enum.includes('cycle_plan'));assert.ok(body.tools[0].parameters.properties.section.enum.includes('stock'));
   return {ok:true,json:async()=>({output:[{type:'function_call',name:'kitchen_query',arguments:JSON.stringify({intent:'cycle_plan',section:'shopping',date:'2027-01-04'})}]})};
  }
  assert.match(JSON.parse(opts.body.get('session')).instructions,/Active planning context: 2027-01-04/);
  return {ok:true,text:async()=>sdp};
 };
 try{
  const base={method:'POST',headers:{authorization:'Bearer session-token'}};
  const typed={command:'What do I need to buy?',today:'2027-01-02',cycle:'2027-01-04'};
  let r=res();await handler({...base,body:{...typed,planCycle:'2027-01-05'}},r);assert.equal(r.code,400);
  r=res();await handler({...base,body:{...typed,planCycle:'2027-01-11'}},r);assert.equal(r.code,400);
  r=res();await handler({...base,body:{sdp,planCycle:'2027-01-05'}},r);assert.equal(r.code,400);assert.equal(providerCalls,0);
  r=res();await handler({...base,body:{...typed,planCycle:'2027-01-04'}},r);assert.equal(r.code,200);assert.equal(r.body.command.intent,'cycle_plan');
  r=res();await handler({...base,body:{sdp,planCycle:'2027-01-04'}},r);assert.equal(r.code,200);assert.equal(providerCalls,2);
 }finally{global.fetch=previous;if(key===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=key;}
});
