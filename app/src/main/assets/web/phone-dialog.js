/* 同文档手机内模态层。复用一个 dialog，不进入浏览器 top layer。 */
(() => {
 const records=new WeakMap();
 function open(dialog,root=dialog.closest('#phoneApp')){
  if(!root||!root.contains(dialog))throw new Error('弹窗必须位于手机容器内');
  if(dialog.open)return;
  if(root.querySelector('dialog[open]'))throw new Error('请先关闭当前弹窗');
  let state=records.get(dialog);
  if(!state){
   const layer=document.createElement('div');layer.className='phone-dialog-layer';layer.hidden=true;root.append(layer);layer.append(dialog);
   state={layer,root,previous:null,inert:[]};records.set(dialog,state);
   layer.addEventListener('click',e=>{if(e.target===layer)dialog.close()});
   dialog.addEventListener('close',()=>{layer.hidden=true;state.inert.forEach(([el,value])=>el.inert=value);state.inert=[];if(state.previous?.isConnected)state.previous.focus({preventScroll:true})});
   dialog.addEventListener('keydown',e=>{
    if(e.key==='Escape'){e.preventDefault();dialog.close();return}
    if(e.key!=='Tab')return;
    const focusable=[...dialog.querySelectorAll('button,input,select,textarea,a[href],[tabindex="0"]')].filter(el=>!el.disabled&&el.getClientRects().length);
    const first=focusable[0],last=focusable.at(-1);
    if(!first){e.preventDefault();dialog.focus();return}
    if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus()}
    else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}
   });
  }
  state.previous=document.activeElement;state.inert=[...root.children].filter(el=>el!==state.layer).map(el=>[el,el.inert]);state.inert.forEach(([el])=>el.inert=true);
  state.layer.hidden=false;dialog.setAttribute('aria-modal','true');dialog.setAttribute('tabindex','-1');dialog.show();(dialog.querySelector('button,input,select,textarea')||dialog).focus({preventScroll:true});
 }
 window.PhoneDialogs={open,close:dialog=>dialog.close()};
})();
