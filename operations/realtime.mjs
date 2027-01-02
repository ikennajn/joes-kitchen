import {validateVoiceCommand} from './voice-workflow.mjs';
// Live voice only after a deliberate tap. No background recording or customer queries.
// Fixed 5-minute session and 90-second inactivity guard are client safeguards, not billing caps.
export const SESSION_MS=300000,IDLE_MS=90000;
export function parseTool(item){
 if(item?.type!=='function_call'||item.name!=='kitchen_query'||typeof item.call_id!=='string'||item.call_id.length>200||typeof item.arguments!=='string'||item.arguments.length>45000)return null;
 try{return validateVoiceCommand(JSON.parse(item.arguments));}catch{return null;}
}
export class KitchenRealtime{
 constructor({connect,query,status,ended,reply,mode='handsfree',env=globalThis}){Object.assign(this,{connect,query,status,ended,reply,env,mode});this.phase='connecting';this.playing=false;this.finalResponse=false;this.playbackEnded=false;this.micOpen=false;this.closed=false;this.seen=new Set();this.calls=0;this.transcripts=new Map();this.responded=new Set();this.toolTurn=false;}
 async start(){
  this.status('Connecting…');this.deadline=setTimeout(()=>this.stop('Five-minute session ended. Tap to continue.'),SESSION_MS);
  try{
   this.stream=await this.env.navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:false},video:false});
   if(this.closed){this.stream.getTracks().forEach(t=>t.stop());return;}
   this.setMic(false);this.peer=new this.env.RTCPeerConnection();
   this.audio=this.env.document.createElement('audio');this.audio.autoplay=true;this.audio.playsInline=true;
   this.peer.ontrack=e=>{if(!this.closed){this.audio.srcObject=e.streams[0];this.audio.play().catch(()=>this.status('Audio paused. Tap Enable sound.'));}};
   this.peer.onconnectionstatechange=()=>{if(['failed','closed','disconnected'].includes(this.peer.connectionState)&&!this.closed)this.stop('Connection ended. Tap to reconnect.');};
   this.stream.getAudioTracks().forEach(t=>this.peer.addTrack(t,this.stream));
   this.channel=this.peer.createDataChannel('oai-events');
   this.channel.onopen=()=>{if(!this.closed){clearTimeout(this.connectTimer);this.ready();}};
   this.channel.onmessage=e=>{if(!this.closed)this.event(e.data);};
   this.channel.onclose=()=>{if(!this.closed)this.stop('Connection ended. Tap to reconnect.');};
   this.connectTimer=setTimeout(()=>this.stop('Connection timed out. Tap to retry.'),30000);
   const offer=await this.peer.createOffer();if(this.closed)return;
   await this.peer.setLocalDescription(offer);if(this.closed)return;
   const sdp=await this.connect(this.peer.localDescription.sdp);if(this.closed)return;
   await this.peer.setRemoteDescription({type:'answer',sdp});
  }catch(e){if(!this.closed)this.stop(e?.name==='NotAllowedError'?'Microphone permission denied. You can type instead.':e?.message||'Voice connection unavailable.');}
 }
 touch(){clearTimeout(this.idle);this.idle=setTimeout(()=>this.stop('Paused after inactivity. Tap to talk again.'),IDLE_MS);}
 send(event){if(!this.closed&&this.channel?.readyState==='open')this.channel.send(JSON.stringify(event));}
 resumeAudio(){this.audio?.play().then(()=>this.status(this.phase==='responding'?'Speaking…':this.mode==='tap'?'Tap to speak':'Listening…')).catch(()=>this.status('Audio paused. Tap Enable sound.'));}
 setMic(enabled){this.micOpen=!!enabled&&!this.closed;for(const track of this.stream?.getAudioTracks()||[])track.enabled=this.micOpen;}
 setPhase(phase,message){this.phase=phase;this.status(message);}
 ready(){
  if(this.closed)return;clearTimeout(this.turnTimer);clearTimeout(this.flushTimer);this.finalResponse=false;this.playbackEnded=false;this.playing=false;
  this.setMic(this.mode==='handsfree');this.setPhase('ready',this.mode==='tap'?'Tap to speak':'Listening…');this.touch();
 }
 beginTap(){
  if(this.closed||this.mode!=='tap'||this.phase!=='ready'||this.channel?.readyState!=='open')return;
  this.toolTurn=false;this.setMic(false);this.setPhase('arming','Preparing microphone…');this.send({type:'input_audio_buffer.clear'});
  this.turnTimer=setTimeout(()=>this.stop('Microphone did not become ready. Tap to reconnect.'),5000);this.touch();
 }
 finishTap(){
  if(this.closed||this.mode!=='tap'||this.phase!=='recording')return;
  const duration=Date.now()-this.recordedAt;this.setMic(false);clearTimeout(this.turnTimer);
  if(duration<450){this.send({type:'input_audio_buffer.clear'});this.ready();this.status('Tap to speak · give yourself a moment');return;}
  this.setPhase('committing','Thinking…');this.touch();
  // WebRTC audio and control use different channels. Allow the final audio packets to arrive.
  this.flushTimer=setTimeout(()=>{if(this.closed||this.phase!=='committing')return;this.send({type:'input_audio_buffer.commit'});this.turnTimer=setTimeout(()=>this.stop('Audio could not be submitted. Tap to reconnect.'),6000);},250);
 }
 async event(raw){
  let e;try{e=JSON.parse(raw);}catch{return;}
  if(this.closed)return;
  if(e.type==='input_audio_buffer.cleared'&&this.mode==='tap'&&this.phase==='arming'){
   clearTimeout(this.turnTimer);this.recordedAt=Date.now();this.setMic(true);this.setPhase('recording','Listening · tap to send');this.touch();this.turnTimer=setTimeout(()=>this.stop('Recording limit reached. Unsubmitted turn discarded. Tap to reconnect.'),60000);return;
  }
  if(e.type==='input_audio_buffer.committed'&&this.mode==='tap'&&this.phase==='committing'){
   clearTimeout(this.turnTimer);this.setPhase('responding','Thinking…');this.send({type:'response.create'});return;
  }
  if(e.type==='input_audio_buffer.speech_started'&&this.mode==='handsfree'&&this.micOpen){this.toolTurn=false;this.touch();this.setPhase('ready','Listening…');}
  if(e.type==='input_audio_buffer.speech_stopped'&&this.mode==='handsfree'&&this.micOpen){this.setMic(false);this.touch();this.setPhase('responding','Thinking…');}
  if(e.type==='response.created'){this.responseId=e.response?.id||null;this.setMic(false);this.finalResponse=false;this.playbackEnded=false;this.setPhase('responding','Thinking…');}
  if(e.type==='output_audio_buffer.started'&&(!this.responseId||!e.response_id||e.response_id===this.responseId)){this.setMic(false);this.playing=true;this.playbackEnded=false;this.touch();this.setPhase('responding','Speaking…');}
  if(e.type==='output_audio_buffer.stopped'&&(!this.responseId||!e.response_id||e.response_id===this.responseId)){this.playing=false;this.playbackEnded=true;this.touch();if(this.finalResponse)this.ready();}

  if(e.type==='error'){this.stop('Voice service returned an error. Tap to retry or type a command.');return;}
  if(e.type==='response.output_audio_transcript.done'&&typeof e.response_id==='string'&&typeof e.transcript==='string'){
   if(this.transcripts.size<20){const chunks=this.transcripts.get(e.response_id)||new Map();chunks.set(String(e.item_id)+':'+e.content_index,e.transcript.slice(0,6000));this.transcripts.set(e.response_id,chunks);}return;
  }
  if(e.type!=='response.done')return;
  const id=e.response?.id,chunks=this.transcripts.get(id);this.transcripts.delete(id);
  if(id&&this.responded.has(id))return;
  if(id){this.responded.add(id);if(this.responded.size>100)this.responded.delete(this.responded.values().next().value);}
  this.touch();
  if(e.response?.status==='failed'){this.stop('Voice response failed. Try again or type a command.');return;}
  if(e.response?.status!=='completed'){this.finalResponse=true;if(!this.playing)this.ready();return;}
  let sent=false;
  for(const item of e.response.output||[]){
   if(item.type!=='function_call'||typeof item.call_id!=='string'||this.seen.has(item.call_id))continue;
   this.toolTurn=true;this.seen.add(item.call_id);
   if(++this.calls>20){this.stop('Session limit reached. Tap to continue.');return;}
   const args=parseTool(item);let output={message:'Unsupported request. Ask again.'};
   if(args){try{const value=this.query(args);output=value&&typeof value.then==='function'?await value:value;if(this.closed)return;}catch{output={message:'Kitchen information unavailable. Do not guess.'};}}
   this.send({type:'conversation.item.create',item:{type:'function_call_output',call_id:item.call_id,output:JSON.stringify(output)}});sent=true;
  }
  if(sent){this.finalResponse=false;this.setMic(false);this.send({type:'response.create'});}else{
   const spoken=[...(chunks?.values()||[])].join('\n').trim();
   if(spoken&&!this.toolTurn)this.reply?.(spoken.slice(0,6000));
   this.finalResponse=true;const hasAudio=(e.response?.output||[]).some(x=>(x.content||[]).some(c=>['audio','output_audio'].includes(c.type)));if(!this.playing&&(!hasAudio||this.playbackEnded))this.ready();
  }
 }
 stop(message=''){
  if(this.closed)return;this.closed=true;clearTimeout(this.deadline);clearTimeout(this.idle);clearTimeout(this.connectTimer);clearTimeout(this.turnTimer);clearTimeout(this.flushTimer);this.setMic(false);
  this.stream?.getTracks().forEach(t=>t.stop());try{this.channel?.close();}catch{}try{this.peer?.close();}catch{}
  if(this.audio){this.audio.pause();this.audio.srcObject=null;}
  this.ended(message);
 }
}
