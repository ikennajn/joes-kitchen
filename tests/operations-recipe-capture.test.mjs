import test from 'node:test';
import assert from 'node:assert/strict';
import {captureRecipe,captureSummary,localRecipeCaptureCommand} from '../operations/recipe-capture.mjs';
import {validateVoiceCommand,voiceProposal} from '../operations/voice-workflow.mjs';
import {renderRecipeCapture} from '../operations/voice-results.mjs';
test('recipe capture collects facts, corrects quantities, and requires completeness before review',()=>{
 let d=captureRecipe({intent:'recipe_capture_begin',name:'Pepper sauce'},null).draft;const id=d.id;
 assert.match(captureRecipe({intent:'recipe_capture_prepare'},d).message,/Yield/);
 d=captureRecipe({intent:'recipe_capture_add',quantity:4,unit:'portions'},d).draft;
 d=captureRecipe({intent:'recipe_capture_add',items:[{name:'Peppers',quantity:2,unit:'lb'}]},d).draft;
 assert.match(captureRecipe({intent:'recipe_capture_add',items:[{name:'Peppers',quantity:3,unit:'lb'}]},d).message,/already exists/);
 d=captureRecipe({intent:'recipe_capture_correct',ingredient:'Peppers',quantity:3,unit:'lb'},d).draft;
 d=captureRecipe({intent:'recipe_capture_add',steps:['Blend the peppers.','Simmer.']},d).draft;
 d=captureRecipe({intent:'recipe_capture_correct',step:2,instruction:'Simmer gently.'},d).draft;
 assert.equal(d.id,id);assert.equal(d.items[0].quantity,3);assert.equal(d.steps[1],'Simmer gently.');assert.deepEqual(captureSummary(d).missing,[]);
 assert.match(renderRecipeCapture(d),/Ready to review/);
 const cmd=captureRecipe({intent:'recipe_capture_prepare'},d).command;assert.ok(validateVoiceCommand(cmd));
 const r=voiceProposal(cmd,{state:{recipes:[],versions:[],inventory:[]}});assert.equal(r.proposal.type,'recipe_draft');assert.equal(r.proposal.ingredients[0].quantity,3);
});
test('capture validation disallows missing amounts and arbitrary fields',()=>{
 assert.equal(validateVoiceCommand({intent:'recipe_capture_add',items:[{name:'Rice',unit:'lb'}]}),null);
 assert.equal(validateVoiceCommand({intent:'recipe_capture_correct',ingredient:'Rice',quantity:0,unit:'lb'}),null);
 assert.equal(validateVoiceCommand({intent:'recipe_capture_correct',step:1}),null);
 assert.equal(validateVoiceCommand({intent:'recipe_capture_begin',name:'Rice',customer:'name'}),null);
 assert.deepEqual(localRecipeCaptureCommand('Start recipe for Jollof rice'),{intent:'recipe_capture_begin',name:'Jollof rice'});
 assert.deepEqual(localRecipeCaptureCommand('Add 2 lb rice',true),{intent:'recipe_capture_add',items:[{quantity:2,unit:'lb',name:'rice'}]});
 assert.equal(localRecipeCaptureCommand('Add 2 lb rice to inventory',true),null);
 assert.deepEqual(localRecipeCaptureCommand('save the recipe',true),{intent:'recipe_capture_prepare'});
});
