// Cost calculations use measured package contents, never inventory counts as recipe weights.
export const costUnits=['g','kg','mg','lb','oz','ml','l','fl oz','cup','tbsp','tsp','qt','gal','piece'];
const aliases={'grams':'g','gram':'g','kilogram':'kg','kilograms':'kg','pound':'lb','pounds':'lb','lbs':'lb','ounces':'oz','ounce':'oz','milliliters':'ml','millilitres':'ml','liter':'l','liters':'l','litre':'l','litres':'l','cups':'cup','tablespoon':'tbsp','tablespoons':'tbsp','teaspoon':'tsp','teaspoons':'tsp','quarts':'qt','gallons':'gal','pieces':'piece','each':'piece','ct':'piece','count':'piece','fl oz':'fl oz','floz':'fl oz'};
const factors={g:['mass',1],kg:['mass',1000],mg:['mass',.001],lb:['mass',453.59237],oz:['mass',28.349523125],ml:['volume',1],l:['volume',1000],'fl oz':['volume',29.5735295625],cup:['volume',236.5882365],tbsp:['volume',14.78676478125],tsp:['volume',4.92892159375],qt:['volume',946.352946],gal:['volume',3785.411784],piece:['count',1]};
const norm=x=>String(x??'').trim().toLowerCase().replace(/\s+/g,' ');
const clean=(v,n)=>String(v??'').trim().slice(0,n);
const numeric=v=>v==null||String(v).trim()===''||!Number.isFinite(Number(v))?null:Number(v);
const validNum=(v,min,max)=>{const n=numeric(v);return n!=null&&n>=min&&n<=max?n:null};
export function costUnit(unit){const key=norm(unit);return factors[key]?key:aliases[key]||null;}
export function convertCostQuantity(quantity,from,to){
 const a=factors[costUnit(from)],b=factors[costUnit(to)],n=numeric(quantity);
 return a&&b&&a[0]===b[0]&&n!=null&&n>=0?n*a[1]/b[1]:null;
}
export function catalogFields(input,existing=null){
 const name=clean(input.name,120),unit=existing?.unit||clean(input.unit,30),par_level=validNum(input.par_level,0,1000000000),pack_size=validNum(input.pack_size,.000001,1000000000),price=validNum(input.price,0,100000000);
 if(!name||!unit||par_level==null||pack_size==null||price==null)throw Error('Enter a name, stock unit, valid target, positive package size and non-negative package price.');
 const fields={name,category:clean(input.category,80)||'Other',store:clean(input.store,120)||'Other',storage_location:clean(input.storage_location,120)||'Unassigned',par_level,pack_size,price,note:clean(input.note,1000)};
 return existing?fields:{...fields,unit,current_qty:0,quantity_source:'unverified'};
}
export function costBasisFields(input,itemId){
 const package_quantity=validNum(input.package_quantity,.000001,1000000000),package_price=validNum(input.package_price,.000001,100000000),package_unit=costUnit(input.package_unit);
 if(!itemId||package_quantity==null||package_price==null||!package_unit)throw Error('Enter a positive package price and verified amount of a supported unit.');
 return {inventory_item_id:itemId,package_quantity,package_price,package_unit,store:clean(input.store,120)};
}
export function findCostItem(ingredient,inventory,links=[]){
 const override=links.find(l=>l.recipe_ingredient_id===ingredient.id);
 const id=override?.inventory_item_id||ingredient.inventory_item_id;
 if(id)return inventory.find(i=>i.id===id)||null;
 // Exact names only; multiple catalog rows must be explicitly resolved.
 const matches=inventory.filter(i=>norm(i.name)===norm(ingredient.ingredient_name));
 return matches.length===1?matches[0]:null;
}
export function recipeCostReport(items,inventory,bases=[],links=[]){
 const rows=items.map(ingredient=>{
  const item=findCostItem(ingredient,inventory,links);
  if(!item)return {ingredient,item:null,basis:null,cost:null,reason:'Choose inventory item'};
  const basis=bases.find(b=>b.inventory_item_id===item.id);
  if(!basis)return {ingredient,item,basis:null,cost:null,reason:'Set verified package cost'};
  const qty=convertCostQuantity(ingredient.quantity,ingredient.unit,basis.package_unit),pack=Number(basis.package_quantity),price=Number(basis.package_price);
  if(qty==null)return {ingredient,item,basis,cost:null,reason:'Incompatible measurement units'};
  if(!Number.isFinite(pack)||pack<=0||!Number.isFinite(price)||price<=0)return {ingredient,item,basis,cost:null,reason:'Set verified package cost'};
  return {ingredient,item,basis,cost:qty/pack*price,reason:null};
 });
 const missing=rows.filter(r=>r.cost==null),known=rows.filter(r=>r.cost!=null);
 return {rows,missing,known,subtotal:known.reduce((n,r)=>n+r.cost,0),complete:rows.length>0&&!missing.length};
}
