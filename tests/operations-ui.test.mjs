import test from 'node:test';
import assert from 'node:assert/strict';

// Exercise demo-mode HTML rendering and delegated navigation without a real browser.
// This checks what is disclosed by default, not visual appearance or live persistence.
test('demo screens disclose order and fulfillment controls only on request',async()=>{
 const nodes=new Map(),events={};
 const previous={document:globalThis.document,location:globalThis.location,window:globalThis.window};
 globalThis.location={search:'?demo=1'};
 globalThis.window={scrollTo(){}};
 globalThis.document={
  getElementById(id){if(!nodes.has(id))nodes.set(id,{innerHTML:'',textContent:'',hidden:false,addEventListener(){},classList:{add(){}}});return nodes.get(id)},
  addEventListener(type,fn){events[type]=fn}
 };
 try{
  await import('../operations/app.mjs');
  const screen=nodes.get('screen'),click=dataset=>events.click({target:{closest:()=>({dataset})}});
  assert.match(screen.innerHTML,/Good morning, Ikenna/);
  click({voiceAction:'open'});
  assert.match(screen.innerHTML,/Ask your kitchen/);
  click({voiceExample:'How much rice do I have?'});
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.match(screen.innerHTML,/Recorded stock: 1 lb/);
  click({voiceAction:'close'});
  assert.match(screen.innerHTML,/<strong>6<\/strong><span>Orders/);
  assert.match(screen.innerHTML,/daily-plan/);
  assert.match(screen.innerHTML,/View full plan/);
  click({nav:'orders'});
  assert.doesNotMatch(screen.innerHTML,/data-order-details=/);
  assert.doesNotMatch(screen.innerHTML,/class="order-items"/);
  click({detail:'a'});
  assert.match(screen.innerHTML,/data-order-details="a"/);
  assert.match(screen.innerHTML,/Jollof Rice Plate/);
  assert.match(screen.innerHTML,/data-customer="a" aria-expanded="false"/);
  assert.doesNotMatch(screen.innerHTML,/sample@example.com/);
  const panel={innerHTML:'',hidden:true,isConnected:true},attrs={'aria-expanded':'false'},customerButton={dataset:{customer:'a'},nextElementSibling:panel,getAttribute:k=>attrs[k],setAttribute:(k,v)=>attrs[k]=v};
  events.click({target:{closest:()=>customerButton}});
  assert.equal(panel.hidden,false);assert.match(panel.innerHTML,/sample@example.com/);
  events.click({target:{closest:()=>customerButton}});
  assert.equal(panel.hidden,true);assert.equal(panel.innerHTML,'');
  click({detail:'a'});
  assert.doesNotMatch(screen.innerHTML,/data-order-details=/);
  click({nav:'capture'});
  assert.match(screen.innerHTML,/<details class="disclosure" id="captureMenu">/);
  assert.match(screen.innerHTML,/Notes &amp; source/);
  click({nav:'production'});
  assert.match(screen.innerHTML,/Preparation checklist/);
  click({nav:'recipes'});
  assert.match(screen.innerHTML,/Find a recipe/);
  assert.match(screen.innerHTML,/Jollof rice &amp; chicken/);
  click({recipeId:'v-jollof'});
  assert.match(screen.innerHTML,/Scale to/);
  click({nav:'production'});
  assert.match(screen.innerHTML,/Meal prep order cutoff/);
  const scheduleKey=screen.innerHTML.match(/data-task="([^"]+)"/)?.[1];
  assert.ok(scheduleKey);
  events.change({target:{dataset:{task:scheduleKey},checked:true}});
  await new Promise(resolve=>queueMicrotask(resolve));
  assert.ok(screen.innerHTML.includes('data-task="'+scheduleKey+'" checked'));
  assert.match(screen.innerHTML,/1 of .* checked/);
  assert.match(screen.innerHTML,/<details class="disclosure"><summary>/);
  click({nav:'shopping'});
  assert.match(screen.innerHTML,/To buy/);
  assert.match(screen.innerHTML,/<details class="disclosure stock-row"><summary>/);
  assert.match(screen.innerHTML,/data-stock=/);
  assert.match(screen.innerHTML,/Restaurant Depot/);
  assert.match(screen.innerHTML,/Pantry &amp; supply restock/);
  assert.match(screen.innerHTML,/not added to order list/);
  assert.match(screen.innerHTML,/data-use-stock=/);
  assert.match(screen.innerHTML,/Plan ahead/);
  click({shoppingMode:"inventory"});
  assert.match(screen.innerHTML,/Save physical count/);
  assert.match(screen.innerHTML,/data-inventory-count=/);
  click({inventoryFilter:"all"});
  assert.match(screen.innerHTML,/Dry pasta/);
  click({shoppingMode:"list"});
  assert.match(screen.innerHTML,/To buy/);
  click({receiptAction:"open"});
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.match(screen.innerHTML,/Take photo/);
  assert.match(screen.innerHTML,/Choose from photos/);
  assert.doesNotMatch(screen.innerHTML,/Confirm receipt &amp; update inventory/);
  click({receiptAction:"back"});
  assert.match(screen.innerHTML,/To buy/);
  click({nav:'fulfillment'});
  assert.doesNotMatch(screen.innerHTML,/data-status=/);
  click({detail:'a'});
  assert.match(screen.innerHTML,/data-status="a"/);
  assert.match(screen.innerHTML,/data-customer="a" aria-expanded="false"/);
  click({message:'a'});
  assert.match(screen.innerHTML,/Message preview · not sent/);
  click({nav:'home'});
  assert.match(screen.innerHTML,/Needs your attention/);
 }finally{Object.assign(globalThis,previous)}
});
