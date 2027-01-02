// Structured local results. Never render model-generated markup.
const e=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const amount=(v,u)=>v==null?'Unknown':Number(v).toLocaleString('en-US',{maximumFractionDigits:3})+' '+u;
const cash=v=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(v/100);
const metric=(label,value)=>'<div class="vr-metric"><span>'+e(label)+'</span><strong>'+e(value)+'</strong></div>';
const metrics=(...m)=>'<div class="vr-metrics">'+m.join('')+'</div>';
const line=(name,value,detail='')=>'<div class="vr-line"><div><strong>'+e(name)+'</strong>'+(detail?'<small>'+e(detail)+'</small>':'')+'</div>'+(value!==''?'<span>'+e(value)+'</span>':'')+'</div>';
const disclosure=(title,html,key,open=false)=>'<details class="disclosure vr-disclosure" data-voice-disclosure="'+e(key)+'"'+(open?' open':'')+'><summary>'+e(title)+'</summary><div class="disclosure-body">'+html+'</div></details>';
const list=(rows,key,limit=4)=>rows.slice(0,limit).join('')+(rows.length>limit?disclosure('Show '+(rows.length-limit)+' more',rows.slice(limit).join(''),key):'');
const note=s=>'<p class="vr-note">'+e(s)+'</p>';
const hero=(label,value,sub='')=>'<div class="vr-hero"><span>'+e(label)+'</span><strong>'+e(value)+'</strong>'+(sub?'<small>'+e(sub)+'</small>':'')+'</div>';
const transition=(before,after)=>'<div class="vr-transition">'+metric('Before',before)+'<span aria-hidden="true">→</span>'+metric('After',after)+'</div>';
const labels={'inventory-list':'Open inventory','recipe-list':'Open recipes','order-list':'Open orders','catering-estimate':'Open estimate',recipe:'Open recipe',stock:'Open stock item','low-stock':'Review low stock',shopping:'Open shopping list',production:'Open production plan','open-order':'Open order','customer-update':'Review customer message','copy-quote':'Copy estimate',count:'Confirm stock count'};
export function renderVoiceResult(r,{speaker='',chevron=''}={}){
 if(!r)return '';
 const d=r.presentation||{},kind=d.kind||'text';
 let content='';
 switch(kind){
 case 'report':content=(d.metrics.length?metrics(...d.metrics.map(x=>metric(x.label,x.value))):'')+(d.rows.length?list(d.rows.map(x=>line(x.name,x.value,x.detail)),'report-rows',5):'')+(d.note?note(d.note):'');break;
 case 'stock':content=hero('Recorded stock',amount(d.quantity,d.unit),d.counted?'Last recorded physical count':'Not a verified current physical count')+(d.par!=null||d.store||d.verified?disclosure('Stock details',(d.par!=null?line('Par level',amount(d.par,d.unit)):'')+(d.store?line('Store',d.store):'')+(d.verified?line('Last verified',d.verified):''),'stock-details'):'')+(d.warning?note(d.warning):'');break;
 case 'low-stock':{
  const row=i=>'<div class="vr-low-row"><div class="vr-header"><strong>'+e(i.name)+'</strong><span class="chip warn">'+(i.onHand===0?'Out of stock':'Below par')+'</span></div><div class="vr-low-values">'+metric('On hand',amount(i.onHand,i.unit))+metric('Target',i.target==null?'Not set':amount(i.target,i.unit))+'</div>'+note((i.restock>0?'Restock '+amount(i.restock,i.unit)+' to target · ':'')+(i.counted?'Recent recorded count':'Count needs verification'))+(i.store?'<small class="muted">'+e(i.store)+'</small>':'')+'</div>';
  content=metrics(metric('Low stock',d.items.length),metric('Out of stock',d.out))+(d.items.length?list(d.items.map(row),'low-items',5):note(d.total?'No recorded items below par or at zero.':'No inventory items loaded.'))+(d.needsCount.length||d.noTarget.length?disclosure('Inventory gaps',note('These records cannot all be assessed against a stock target.')+(d.needsCount.length?'<h3>Unknown quantities ('+d.needsCount.length+')</h3>'+list(d.needsCount.map(i=>line(i.name,'Unknown')),'needs-count'):'')+(d.noTarget.length?'<h3>No par target ('+d.noTarget.length+')</h3>'+list(d.noTarget.map(i=>line(i.name,amount(i.onHand,i.unit))),'no-target'):''),'stock-gaps'):'')+note('Based on recorded inventory, not the order shopping list. '+(d.unverified?d.unverified+' flagged items need a recent physical count.':''));
  break;
 }
 case 'recipe':content=hero(d.scaled?'Scaled yield':'Reference yield',d.quantity>0?amount(d.quantity,d.unit):'Not recorded',d.published?'Published recipe':'Draft reference')+(d.warning?note(d.warning):'')+'<h3>Ingredients</h3>'+(d.items.length?list(d.items.map(x=>line(x.ingredient_name,amount(x.quantity,x.unit),x.preparation_note)),'ingredients'):note('No resolved ingredient amounts.'))+(d.steps?note(d.steps+' recorded method steps · Open recipe for cooking guide.'):'');break;
 case 'step':content=hero('Cooking guide',d.step?'Step '+d.index+' of '+d.total:'Step unavailable')+(d.step?'<p class="vr-instruction">'+e(d.step.instruction)+'</p>'+(d.step.notes?note(d.step.notes):''):note('No recorded step '+d.index+'. '+d.total+' steps available.'));break;
 case 'shopping':content=metrics(metric('To buy',d.shortages.length),metric('Stock checks',d.unchecked),metric('Recipe links',d.unmapped))+(d.shortages.length?'<h3>Confirmed shortages</h3>'+list(d.shortages.map(x=>line(x.name,amount(x.buy,x.unit),x.store)),'shortages'):note('No confirmed shortages recorded.'))+(d.unchecked||d.unmapped?note('Complete stock checks and recipe links before treating this as a complete shopping list.'):'');break;
 case 'tasks':content=d.items.length?list(d.items.map(t=>line(t.title,t.date,t.detail)),'tasks',3):note('No pending tasks for this delivery cycle.');break;
 case 'orders':content=metrics(metric('Confirmed orders',d.orders),metric('Portions',d.portions))+note('Delivery cycle · '+d.date);break;
 case 'order':content=metrics(metric('Status',d.status),metric('Fulfillment',d.date))+note(d.type+' · '+(d.confirmed?'Confirmed for planning':'Needs planning review'))+(d.items.length?disclosure('Order items ('+d.items.length+')',d.items.map(x=>line(x.title,'× '+x.quantity,x.variant)).join(''),'order-items'):'');break;
 case 'customer':content=hero('Order',d.label,d.status)+note('Message prepared for review. Nothing has been sent.');break;
 case 'insights':content=(d.attentionOnly?'':metrics(metric('Next Monday portions',d.summary.plannedPortions),metric('Confirmed orders',d.summary.confirmedOrders))+disclosure('Recorded history',metrics(metric('Orders',d.summary.historicalOrders),metric('Portions',d.summary.historicalPortions))+note(d.summary.observedWeeks+' observed weeks · Missing weeks are not treated as zero.'),'history'))+'<h3>Needs attention</h3>'+(d.items.length?list(d.items.map(s=>line(s,'')),'attention'):note('No flagged work in this plan.'))+note('Open Business insights for payments and verified ingredient cost estimates.');break;
 case 'quote':content=hero('Food subtotal',cash(d.quote.totalCents),'Estimate · not sent or saved')+list(d.quote.lines.map(x=>line(x.name,cash(x.lineCents),x.quantity+' × '+x.unit+' @ '+cash(x.unitCents))),'quote')+note('Taxes, delivery and other fees are not included.')+disclosure('Full copyable estimate','<pre class="quote-text">'+e(r.text)+'</pre>','quote-text');break;
 case 'count':content=transition(amount(r.previous,r.unit),amount(r.quantity,r.unit))+note(d.name+' · Confirm only if this is the actual physical count. No inventory change yet.');break;
 case 'saved':content='<span class="chip good">Saved</span>'+note(r.text);break;
 default:content='<p class="vr-response">'+e(r.text)+'</p>';
 }
 if(r.options?.length)content+='<div class="voice-options">'+r.options.map(i=>'<button class="task" data-voice-choice="'+e(i.id)+'"><span class="task-text"><strong>'+e(i.label)+'</strong></span>'+chevron+'</button>').join('')+'</div>';
 return '<section class="card voice-result" data-result-module="'+e(kind)+'" aria-live="polite"><div class="vr-header"><h2>'+e(r.title)+'</h2><button class="quiet vr-read" data-voice-action="read" aria-label="Read aloud" title="Read aloud">'+speaker+'</button></div>'+content+(r.action==='insights'?'<button class="primary" data-nav="insights">View insights</button>':labels[r.action]?'<button class="primary" data-voice-action="'+e(r.action)+'">'+e(labels[r.action])+'</button>':'')+'</section>';
}
export function renderVoiceReview(pending,busy=false){
 if(!pending.length)return '';
 const r=pending[0];let content='';
 if(r.type==='inventory'||r.type==='count')content=transition(amount(r.before,r.unit),amount(r.type==='count'?r.quantity:r.before+r.delta,r.unit))+note(r.type==='count'?'Physical count':'Recorded balance adjustment · estimated stock');
 else if(r.type==='restock_target')content=transition(amount(r.before,r.unit),amount(r.quantity,r.unit))+note('Restock target only. Stock is unchanged.');
 else if(r.type==='package_cost')content=transition(r.previous?cash(Math.round(r.previous.package_price*100))+' / '+amount(r.previous.package_quantity,r.previous.package_unit):'Not set',cash(Math.round(r.basis.package_price*100))+' / '+amount(r.basis.package_quantity,r.basis.package_unit))+note('Verified package cost only. Stock is unchanged.');
 else if(r.type==='check')content=transition(amount(r.previous,r.unit),amount(r.quantity,r.unit))+note('Shopping check for '+r.cycle+' · Inventory balance is unchanged.');
 else if(r.type==='task')content=transition(r.previous?'Complete':'Open',r.completed?'Complete':'Open')+note('Production checklist · '+r.cycle);
 else if(r.type==='batch')content=hero('Eligible order groups',r.orders.length,'Mark ready · '+r.cycle)+note('No Shopify changes or customer messages.');
 else if(r.type==='order')content=note(r.detail)+note('Operations only · No Shopify changes or customer messages.');
 else if(r.type==='new_order')content=note(r.row.date_override+' · '+(r.row.confirmed?'Confirmed for planning':'Needs review'))+list(r.row.lines.map(x=>line(x.title,'× '+x.quantity,x.variant)),'review-order');
 else if(['recipe_draft','recipe_publish'].includes(r.type))content=note(r.detail)+disclosure('Ingredients ('+r.ingredients.length+') & method ('+r.steps.length+')',r.ingredients.map(i=>line(i.ingredient_name,amount(i.quantity,i.unit),i.preparation_note)).join('')+'<ol>'+r.steps.map(t=>'<li>'+e(t.instruction)+'</li>').join('')+'</ol>'+(r.notes?note(r.notes):''),'review-recipe',r.type==='recipe_publish')+note(r.type==='recipe_publish'?'Publication changes the active recipe for linked menu items.':'Saved as a draft, not a replacement for the active recipe.');
 else content=note(r.detail);
 return '<section class="card voice-review" data-review-module="'+e(r.type)+'"><div class="vr-header"><h2>Review changes</h2><span class="chip warn">'+pending.length+' pending</span></div><div class="voice-proposal"><span class="muted">'+e(r.summary)+'</span><h3>'+e(r.title)+'</h3>'+content+'<div class="row-actions"><button class="quiet" data-voice-dismiss="'+e(r.id)+'" '+(busy?'disabled':'')+'>Discard</button><button class="primary" data-voice-apply="'+e(r.id)+'" '+(busy?'disabled':'')+'>'+(r.type==='recipe_draft'?'Save draft':r.type==='recipe_publish'?'Publish recipe':'Confirm')+'</button></div></div></section>';
}
