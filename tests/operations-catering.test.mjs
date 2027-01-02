import test from 'node:test';
import assert from 'node:assert/strict';
import {cateringReport,quoteDefaults,quoteSignature} from '../operations/catering.mjs';
import {renderCateringReview,renderCateringEdit} from '../operations/catering-ui.mjs';
import {demoData} from '../operations/demo.mjs';
const setup=()=>{const state=demoData('2027-01-04'),o=state.orders.find(o=>o.id==='g');state.links.push({line_key:'catering-rice',recipe_id:'jollof',yield_units_per_order_unit:20});return {state,o,input:quoteDefaults(o,state)};};
test('catering estimate derives recipe yield and measured package costs and excludes tax from margin',()=>{
 const {state,o,input}=setup();Object.assign(input,{labor:'20',packaging:'5',delivery:'0',overhead:'0',service:'10',tax:'8',margin:'40',client:'Test client'});input.lines[0].price='100';
 const r=cateringReport(o,input,state);
 assert.equal(r.rows[0].ingredient,4400);assert.equal(r.estimatedCost,6900);assert.equal(r.revenue,11000);assert.equal(r.total,11800);assert.equal(r.profit,4100);assert.equal(r.suggested,11500);
 assert.match(r.proposal,/Estimated total: \$118.00/);assert.doesNotMatch(r.proposal,/profit|margin|ingredient cost|\$69\.00/i);
});
test('missing costs and blank sales are not zero; explicit zero expense is valid',()=>{
 const {state,o,input}=setup();state.costBases=[];let r=cateringReport(o,input,state);assert.equal(r.total,null);assert.equal(r.proposal,null);assert.equal(r.profit,null);
 input.lines[0].price='90';input.lines[0].manual='30';Object.assign(input,{labor:'0',packaging:'0',delivery:'0',overhead:'0'});r=cateringReport(o,input,state);
 assert.equal(r.profit,6000);assert.match(r.proposal,/Tax not included/);assert.equal(r.rows[0].source,'manual');
});
test('stale order changes reset quote prices and copy requires a saved review',()=>{
 const {state,o,input}=setup();input.lines[0].price='99';const saved={inputs:input,order_signature:quoteSignature(o)};
 assert.equal(quoteDefaults(o,state,saved).lines[0].price,'99');o.lines[0].quantity=2;assert.equal(quoteDefaults(o,state,saved).lines[0].price,'');
 const r=cateringReport(o,input,state);assert.doesNotMatch(renderCateringReview(r,false),/Copy saved proposal/);assert.match(renderCateringReview(r,true),/Copy saved proposal/);assert.match(renderCateringEdit(o,input,state,saved,true),/Order changed/);
});
test('invalid prices, factors, margins, cancelled orders rejected',()=>{
 const {state,o,input}=setup();input.lines[0].price='-1';assert.throws(()=>cateringReport(o,input,state));input.lines[0].price='1.001';assert.throws(()=>cateringReport(o,input,state));input.lines[0].price='10';input.lines[0].factor='0';assert.throws(()=>cateringReport(o,input,state));input.lines[0].factor='20';input.margin='100';assert.throws(()=>cateringReport(o,input,state));input.margin='';o.workflow_status='cancelled';assert.throws(()=>cateringReport(o,input,state));
});
