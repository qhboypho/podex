import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import '../app-core.js';
import '../selection-geometry.js';
const C=globalThis.FormCore;
const source=readFileSync(new URL('../app.js',import.meta.url),'utf8');
function harness(grouped=false) {
  const handlers={},stageHandlers={};
  let scene=C.addTextItem(C.createScene(),{content:'A',x:30,y:40});
  if(grouped){scene=C.addIconItem(scene,{x:50,y:40});scene.layerGroups=[{id:'g',side:'front',name:'Info',keys:[`text:${scene.textItems[0].id}`,`icon:${scene.iconItems[0].id}`]}];}
  const no=()=>{};
  const stage={addEventListener:(name,fn)=>stageHandlers[name]=fn,setPointerCapture:no,hasPointerCapture:()=>true,releasePointerCapture:no,classList:{remove:no}};
  const s={scene,FormSelectionGeometry:globalThis.FormSelectionGeometry,Core:C,workspaceTool:'select',workspaceBooting:false,
    brushState:{active:false},selectionSpace:false,selectionGesture:null,selectionClickUntil:0,multiSelectKeys:new Set(),pendingMaskAssets:null,pendingMaskRestore:null,
    element:{stageWell:stage,artboard:{getBoundingClientRect:()=>({left:0,top:0,width:400,height:400})}},
    window:{addEventListener:(name,fn)=>handlers[name]=fn},render:no,markDirty:no,showToast:no,syncWorkspaceTools:no,copyWorkspaceArtworkAssets:no,
    marqueeBox:null,artworkSelected:false,baseSelected:false,inlineTextEdit:null,
    selectableLayers:()=>[...C.getTextItems(s.scene),...C.getIconItems(s.scene)],
    selectedLayers:()=>s.selectableLayers().filter(i=>s.multiSelectKeys.has(`${i.type}:${i.id}`)),
    setLayerSelection:keys=>{s.multiSelectKeys=new Set(keys);},
    expandLayerGroups:keys=>new Set(grouped?s.scene.layerGroups[0].keys:keys)};
  vm.createContext(s);
  vm.runInContext(source.slice(source.indexOf('  function attachMarqueeSelection()'),source.indexOf('  const decorKeyOf')),s);
  s.attachMarqueeSelection();
  const hit={dataset:{decorType:'text',decorId:String(scene.textItems[0].id)},classList:{contains:()=>true}};
  const target={dataset:{},closest:selector=>selector==='.decor-hit,.artwork-overlay'?hit:null};
  const event=(x=120,y=160)=>({target,button:0,altKey:true,pointerId:1,clientX:x,clientY:y,preventDefault:no,stopImmediatePropagation:no});
  return {s,handlers,stageHandlers,event};
}
test('Alt click does not duplicate; dragging creates one copy and moves only that copy',()=>{
  const h=harness();
  h.stageHandlers.pointerdown(h.event());
  assert.equal(h.s.scene.textItems.length,1);
  h.handlers.pointermove(h.event(160,200));
  h.handlers.pointermove(h.event(200,240));
  assert.equal(h.s.scene.textItems.length,2);
  assert.equal(h.s.scene.textItems[0].x,30);
  assert.equal(h.s.scene.textItems[1].x,50);
  assert.equal(h.s.scene.textItems[1].y,60);
  h.handlers.pointerup(h.event(200,240));
  assert.equal(h.s.selectionGesture,null);
});
test('Alt-drag duplicates a folder and cancellation restores the original scene',()=>{
  const h=harness(true),original=h.s.scene;
  h.stageHandlers.pointerdown(h.event());
  h.handlers.pointermove(h.event(160,200));
  assert.equal(h.s.scene.layerGroups.length,2);
  assert.equal(h.s.scene.textItems.length,2);
  assert.equal(h.s.scene.iconItems.length,2);
  h.handlers.pointercancel(h.event());
  assert.equal(h.s.scene,original);
  assert.equal(h.s.multiSelectKeys.size,0);
});
