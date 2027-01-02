// Session-local collection of explicitly dictated recipe facts. Nothing saved until a reviewed recipe proposal is confirmed.
export const recipeCaptureIntents=['recipe_capture_begin','recipe_capture_add','recipe_capture_correct','recipe_capture_review','recipe_capture_prepare'];
const norm=s=>String(s||'').trim().toLowerCase().replace(/\s+/g,' ');
export const captureMissing=d=>[...(!d.quantity||!d.unit?['Yield']:[]),...(!d.items.length?['Ingredients']:[]),...(!d.steps.length?['Method']:[])];
export function captureSummary(d){return {name:d.name,quantity:d.quantity,unit:d.unit,items:d.items.map(i=>({...i})),steps:[...d.steps],notes:d.notes,missing:captureMissing(d)};}
export function captureRecipe(a,draft,uuid=()=>crypto.randomUUID()){
 if(a.intent==='recipe_capture_begin'&&draft)return {message:'A recipe draft is already open. Continue it or discard it before starting another.'};
 if(a.intent!=='recipe_capture_begin'&&!draft)return {message:'Start a recipe by telling me its name first.'};
 if(a.intent==='recipe_capture_review')return {draft,message:'Current recipe capture is on screen. Nothing saved.'};
 if(a.intent==='recipe_capture_prepare'){
  const missing=captureMissing(draft);if(missing.length)return {message:'Still needed: '+missing.join(', ')+'. Nothing saved.'};
  return {command:{intent:'recipe_draft',name:draft.name,quantity:draft.quantity,unit:draft.unit,items:draft.items,steps:draft.steps,...(draft.notes?{notes:draft.notes}:{})},message:'Review the complete recipe before saving.'};
 }
 const d=draft?{...draft,items:draft.items.map(x=>({...x})),steps:[...draft.steps]}:{id:uuid(),name:a.name,quantity:null,unit:null,items:[],steps:[],notes:''};
 if(a.intent==='recipe_capture_correct'){
  if(a.ingredient){
   const matches=d.items.map((x,i)=>norm(x.name)===norm(a.ingredient)?i:-1).filter(i=>i>=0);
   if(matches.length!==1)return {message:'Use the exact ingredient name in this draft.'};
   const i=matches[0];d.items[i]={...d.items[i],quantity:a.quantity,unit:a.unit||d.items[i].unit};
  }else if(a.step!=null){
   if(a.step>d.steps.length)return {message:'Step '+a.step+' does not exist in this draft.'};
   d.steps[a.step-1]=a.instruction;
  }else if(a.quantity!=null){d.quantity=a.quantity;d.unit=a.unit||d.unit;if(!d.unit)return {message:'Specify the yield unit.'};}
  else if(a.notes)d.notes=a.notes;
 }else{
  if(a.quantity!=null){d.quantity=a.quantity;d.unit=a.unit;}
  for(const i of a.items||[]){if(d.items.some(x=>norm(x.name)===norm(i.name)))return {message:'“'+i.name+'” already exists. Correct its quantity instead of adding it again.'};d.items.push({...i});}
  d.steps.push(...(a.steps||[]));
  if(a.notes)d.notes=[d.notes,a.notes].filter(Boolean).join('\n');
 }
 if(d.items.length>50||d.steps.length>60||d.notes.length>4000)return {message:'Draft limit reached. Review the captured recipe.'};
 return {draft:d,message:d.name+' · '+d.items.length+' ingredients, '+d.steps.length+' steps. '+(captureMissing(d).length?'Still needed: '+captureMissing(d).join(', ')+'.':'Ready for review.')+' Nothing saved.'};
}
export function localRecipeCaptureCommand(text,active=false){
 const s=String(text).trim().replace(/[.!?]+$/,'');
 let m=s.match(/^(?:start|begin|dictate) (?:a |new )?recipe (?:for |called )?(.+)$/i);
 if(m)return {intent:'recipe_capture_begin',name:m[1]};
 if(!active)return null;
 if(/^(?:review|show) (?:my |the |current )?recipe(?: draft)?$/i.test(s))return {intent:'recipe_capture_review'};
 if(/^(?:save|prepare|finish) (?:my |the |this )?recipe(?: draft)?$/i.test(s))return {intent:'recipe_capture_prepare'};
 m=s.match(/^(?:yield(?: is|:)?|makes|serves)\s+(\d+(?:\.\d+)?)\s+([a-z ]+)$/i);
 if(m)return {intent:'recipe_capture_add',quantity:Number(m[1]),unit:m[2]};
 m=s.match(/^(?:add ingredient|ingredient:?|add)\s+(\d+(?:\.\d+)?)\s+(fl oz|[a-z]+)\s+(?:of\s+)?(.+)$/i);
 if(m&&!/\b(?:to|into|in) (?:my |the )?(?:inventory|stock)\b/i.test(m[3]))return {intent:'recipe_capture_add',items:[{quantity:Number(m[1]),unit:m[2],name:m[3]}]};
 m=s.match(/^(?:add step|next step|step:)\s+(.+)$/i);
 if(m)return {intent:'recipe_capture_add',steps:[m[1]]};
 m=s.match(/^change (.+?) to (\d+(?:\.\d+)?)\s+(fl oz|[a-z]+)$/i);
 if(m)return {intent:'recipe_capture_correct',ingredient:m[1],quantity:Number(m[2]),unit:m[3]};
 m=s.match(/^change step (\d+) to (.+)$/i);
 if(m)return {intent:'recipe_capture_correct',step:Number(m[1]),instruction:m[2]};
 return null;
}
