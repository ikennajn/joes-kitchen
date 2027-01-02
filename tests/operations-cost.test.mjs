import test from 'node:test';
import assert from 'node:assert/strict';
import {catalogFields,costBasisFields,convertCostQuantity,recipeCostReport} from '../operations/costing.mjs';
import {renderRecipeCost,renderCatalogForm} from '../operations/cost-ui.mjs';
import {demoData} from '../operations/demo.mjs';
import {recipeLibrary,recipeAmounts} from '../operations/domain.mjs';
test('cost quantities convert only compatible physical dimensions and explicit counts',()=>{
 assert.equal(convertCostQuantity(1,'lb','g'),453.59237);
 assert.equal(convertCostQuantity(2,'cups','tbsp'),32);
 assert.equal(convertCostQuantity(3,'ct','piece'),3);
 assert.equal(convertCostQuantity(2,'lb','cup'),null);
 assert.equal(convertCostQuantity(1,'bags','lb'),null);
 assert.equal(convertCostQuantity(1,'oz','fl oz'),null);
});
test('catalog metadata cannot reinterpret quantities or stock units',()=>{
 const input={name:'Rice',unit:'lb',par_level:'5',pack_size:'1',price:'10',store:'Store',category:'Pantry'};
 const fresh=catalogFields(input);assert.equal(fresh.current_qty,0);assert.equal(fresh.quantity_source,'unverified');assert.equal(fresh.unit,'lb');
 const edited=catalogFields({...input,unit:'kg'},{unit:'lb'});assert.ok(!('unit' in edited));assert.ok(!('current_qty' in edited));assert.ok(!('quantity_source' in edited));
 assert.throws(()=>catalogFields({...input,pack_size:0}),/positive package/);
 assert.doesNotMatch(renderCatalogForm({name:'Rice',unit:'lb'}),/name="unit"/);
});
test('cost report requires verified package measurements, handles missing/incompatible data without reporting a total',()=>{
 const inventory=[{id:'rice',name:'Rice',unit:'ct',price:20,pack_size:1},{id:'oil',name:'Oil',unit:'ct',price:10,pack_size:1}];
 const items=[{id:'a',ingredient_name:'Rice',inventory_item_id:'rice',quantity:2,unit:'lb'},{id:'b',ingredient_name:'Oil',quantity:1,unit:'cup'}];
 let r=recipeCostReport(items,inventory,[]);assert.equal(r.complete,false);assert.equal(r.known.length,0);
 const rice=costBasisFields({package_quantity:10,package_unit:'lb',package_price:20},'rice');
 r=recipeCostReport(items,inventory,[rice]);assert.equal(r.subtotal,4);assert.equal(r.complete,false);assert.equal(r.missing.length,1);
 const oil=costBasisFields({package_quantity:16,package_unit:'fl oz',package_price:10},'oil');
 r=recipeCostReport(items,inventory,[rice,oil]);assert.equal(r.complete,true);assert.equal(r.subtotal,9);
 r=recipeCostReport(items,inventory,[rice,{...oil,package_unit:'lb'}]);assert.equal(r.missing[0].reason,'Incompatible measurement units');
 assert.throws(()=>costBasisFields({package_quantity:1,package_unit:'bags',package_price:20},'rice'),/supported unit/);
 assert.throws(()=>costBasisFields({package_quantity:1,package_unit:'lb',package_price:0},'rice'),/positive package price/);
});
test('ambiguous names require explicit link, and cost link does not change original ingredient record',()=>{
 const ingredient={id:'a',ingredient_name:'Rice',quantity:1,unit:'lb'},inventory=[{id:'1',name:'Rice'},{id:'2',name:'rice'}],bases=[{inventory_item_id:'2',package_quantity:2,package_unit:'lb',package_price:5}];
 assert.equal(recipeCostReport([ingredient],inventory,bases).missing[0].reason,'Choose inventory item');
 const r=recipeCostReport([ingredient],inventory,bases,[{recipe_ingredient_id:'a',inventory_item_id:'2'}]);
 assert.equal(r.subtotal,2.5);assert.equal(ingredient.inventory_item_id,undefined);
});
test('demo recipe cost correctly scales and distinguishes missing prices',()=>{
 const s=demoData('2027-01-04'),entries=recipeLibrary(s.recipes,s.versions),j=entries.find(x=>x.id==='v-jollof'),g=entries.find(x=>x.id==='v-goat');
 const a=recipeAmounts(j,10,s.ingredients),b=recipeAmounts(j,20,s.ingredients);
 assert.equal(recipeCostReport(a.items,s.inventory,s.costBases).subtotal,22);
 assert.equal(recipeCostReport(b.items,s.inventory,s.costBases).subtotal,44);
 const html=renderRecipeCost(j,a,10,s,{yieldUnit:'portions'});assert.match(html,/\$22\.00 · \$2\.20 \/ portions/);assert.match(html,/<details class="card disclosure cost-card" >/);
 const missing=renderRecipeCost(g,recipeAmounts(g,10,s.ingredients),10,s);assert.match(missing,/known · 1 missing/);assert.match(missing,/full cost is not available/);
});
