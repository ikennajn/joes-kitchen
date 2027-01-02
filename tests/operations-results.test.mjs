import test from 'node:test';
import assert from 'node:assert/strict';
import {renderVoiceResult,renderVoiceReview} from '../operations/voice-results.mjs';
import {KitchenRealtime} from '../operations/realtime.mjs';
const render=(kind,fields={},action)=>renderVoiceResult({title:'Test <unsafe>',text:'Plain fallback',action,presentation:{kind,...fields}});
test('stock and recipe cards display source quantities and hide secondary details',()=>{
 const s=render('stock',{quantity:0,unit:'lb',counted:false,par:5,store:'Store'},'stock');
 assert.match(s,/Recorded stock<\/span><strong>0 lb/);assert.match(s,/Not a verified current physical count/);
 assert.match(s,/data-voice-disclosure="stock-details"><summary>/);assert.doesNotMatch(s,/<unsafe>/);
 const r=render('recipe',{scaled:true,quantity:12,unit:'portion',published:true,items:Array.from({length:7},(_,i)=>({ingredient_name:'Ingredient '+i,quantity:i+1,unit:'g'}))},'recipe');
 assert.match(r,/Scaled yield<\/span><strong>12 portion/);assert.match(r,/Show 3 more/);assert.match(r,/data-voice-action="recipe"/);
});
test('shopping, tasks, orders and insights show separate metrics and actionable next steps',()=>{
 const s=render('shopping',{shortages:[{name:'Rice',buy:2,unit:'lb',store:'Store'}],unchecked:3,unmapped:2},'shopping');
 assert.match(s,/To buy<\/span><strong>1/);assert.match(s,/Stock checks<\/span><strong>3/);assert.match(s,/Recipe links<\/span><strong>2/);assert.match(s,/Rice/);
 assert.match(render('tasks',{items:[{title:'Prep',date:'Jan 4',detail:'Chop'}]},'production'),/Prep/);
 assert.match(render('order',{status:'Ready',date:'Jan 4',type:'Meal prep',confirmed:true,items:[{title:'Pasta',quantity:2}]},'open-order'),/Order items \(1\)/);
 assert.match(render('insights',{summary:{plannedPortions:20,confirmedOrders:4,observedWeeks:1,historicalOrders:5,historicalPortions:25},items:['2 checks']},'insights'),/Open Business insights for payments and verified ingredient cost estimates/);
});
test('review cards keep writes explicit and show only one pending proposal',()=>{
 const r={type:'inventory',id:'a',title:'Rice',summary:'Record purchase',before:1,delta:2,unit:'lb'};
 const s=renderVoiceReview([r,{...r,id:'b'}]);assert.match(s,/2 pending/);assert.match(s,/Before<\/span><strong>1 lb/);assert.match(s,/After<\/span><strong>3 lb/);assert.match(s,/data-voice-apply="a"/);assert.doesNotMatch(s,/data-voice-apply="b"/);
 const draft=renderVoiceReview([{type:'recipe_draft',id:'r',title:'Recipe',summary:'Draft',detail:'2 portions',ingredients:[{ingredient_name:'Rice',quantity:4,unit:'g'}],steps:[{instruction:'Cook'}]}]);assert.match(draft,/data-voice-disclosure="review-recipe"><summary>/);assert.match(draft,/Save draft/);
});
test('completed spoken replies without tools become text, canceled and tool narration do not',()=>{
 const replies=[];const s=new KitchenRealtime({query:()=>({message:'Local result'}),status:()=>{},ended:()=>{},reply:t=>replies.push(t)});
 s.send=()=>{};const emit=x=>s.event(JSON.stringify(x));
 const transcript=(id,t)=>emit({type:'response.output_audio_transcript.done',response_id:id,item_id:'i',content_index:0,transcript:t});
 const done=(id,status='completed',output=[])=>emit({type:'response.done',response:{id,status,output}});
 try{transcript('1','A useful reply');done('1');done('1');transcript('2','Interrupted');done('2','cancelled');
 emit({type:'input_audio_buffer.speech_started'});done('3','completed',[{type:'function_call',name:'kitchen_query',call_id:'one',arguments:JSON.stringify({intent:'inventory',name:'Rice'})}]);transcript('4','Tool narration');done('4');
 emit({type:'input_audio_buffer.speech_started'});transcript('5','Follow-up');done('5');assert.deepEqual(replies,['A useful reply','Follow-up']);}finally{s.stop();}
});
test('low stock module includes every row and discloses gaps without implying verified quantities',()=>{
 const items=Array.from({length:10},(_,i)=>({name:'Stock '+i,onHand:i?1:0,target:3,unit:'lb',restock:i?2:3,counted:i>0}));
 const s=render('low-stock',{items,out:1,unverified:1,total:12,needsCount:[{name:'Unknown',onHand:null,unit:'lb'}],noTarget:[{name:'No target',onHand:7,unit:'lb'}]},'low-stock');
 assert.match(s,/Low stock<\/span><strong>10/);assert.match(s,/Out of stock<\/span><strong>1/);assert.match(s,/Show 5 more/);assert.match(s,/Stock 9/);assert.match(s,/Inventory gaps/);assert.match(s,/Count needs verification/);assert.match(s,/data-voice-action="low-stock"/);
});
