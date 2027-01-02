import {validateVoiceCommand} from './voice-workflow.mjs';
// Live voice only after a deliberate tap. No background recording or customer queries.
// Fixed 5-minute session and 90-second inactivity guard are client safeguards, not billing caps.
export const SESSION_MS=300000,IDLE_MS=90000;
export function parseTool(item){
 if(item?.type!=='function_call'||item.name!=='kitchen_query'||typeof item.call_id!=='string'||item.call_id.length>200||typeof item.arguments!=='string'||item.arguments.length>45000)return null;
 try{return validateVoiceCommand(JSON.parse(item.arguments));}catch{return null;}
}
export class KitchenRealtime{
 constructor({connect,query,status,ended,reply,env=globalThis}){Object.assign(this,{connect,query,status,ended,reply,env});this.closed=false;this.seen=new Set();this.calls=0;this.transcripts=new Map();this.responded=new Set();this.toolTurn=false;}
 async start(){
  this.status('Connecting…');this.deadline=setTimeout(()=>this.stop('Five-minute session ended. Tap to continue.'),SESSION_MS);
  try{
   this.stream=await this.env.navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false});
   if(this.closed){this.stream.getTracks().forEach(t=>t.stop());return;}
   this.peer=new this.env.RTCPeerConnection();
   this.audio=this.env.document.createElement('audio');this.audio.autoplay=true;this.audio.playsInline=true;
   this.peer.ontrack=e=>{if(!this.closed){this.audio.srcObject=e.streams[0];this.audio.play().catch(()=>this.status('Audio paused. Tap Enable sound.'));}};
   this.peer.onconnectionstatechange=()=>{if(['failed','closed','disconnected'].includes(this.peer.connectionState)&&!this.closed)this.stop('Connection ended. Tap to reconnect.');};
   this.stream.getAudioTracks().forEach(t=>this.peer.addTrack(t,this.stream));
   this.channel=this.peer.createDataChannel('oai-events');
   this.channel.onopen=()=>{if(!this.closed){clearTimeout(this.connectTimer);this.touch();this.status('Listening…');}};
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
 resumeAudio(){this.audio?.play().then(()=>this.status('Listening…')).catch(()=>this.status('Audio paused. Tap Enable sound.'));}
 async event(raw){
  let e;try{e=JSON.parse(raw);}catch{return;}
  if(e.type==='input_audio_buffer.speech_started'){this.toolTurn=false;this.touch();this.status('Listening…');}
  if(e.type==='input_audio_buffer.speech_stopped'){this.touch();this.status('Thinking…');}
  if(e.type==='output_audio_buffer.started'){this.touch();this.status('Speaking…');}
  if(e.type==='output_audio_buffer.stopped'){this.touch();this.status('Listening…');}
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
  if(e.response?.status!=='completed')return;
  let sent=false;
  for(const item of e.response.output||[]){
   if(item.type!=='function_call'||typeof item.call_id!=='string'||this.seen.has(item.call_id))continue;
   this.toolTurn=true;this.seen.add(item.call_id);
   if(++this.calls>20){this.stop('Session limit reached. Tap to continue.');return;}
   const args=parseTool(item);let output={message:'Unsupported request. Ask again.'};
   if(args){try{const value=this.query(args);output=value&&typeof value.then==='function'?await value:value;if(this.closed)return;}catch{output={message:'Kitchen information unavailable. Do not guess.'};}}
   this.send({type:'conversation.item.create',item:{type:'function_call_output',call_id:item.call_id,output:JSON.stringify(output)}});sent=true;
  }
  if(sent)this.send({type:'response.create'});else{
   const spoken=[...(chunks?.values()||[])].join('\n').trim();
   if(spoken&&!this.toolTurn)this.reply?.(spoken.slice(0,6000));
   this.status('Listening…');
  }
 }
 stop(message=''){
  if(this.closed)return;this.closed=true;clearTimeout(this.deadline);clearTimeout(this.idle);clearTimeout(this.connectTimer);
  this.stream?.getTracks().forEach(t=>t.stop());try{this.channel?.close();}catch{}try{this.peer?.close();}catch{}
  if(this.audio){this.audio.pause();this.audio.srcObject=null;}
  this.ended(message);
 }
}
