(() => {
 const frame=document.getElementById('phoneFrame');
 const stage=document.querySelector('.phone-stage');
 let phoneWidth=411,phoneRatio=19.5;
 let scaleMode="auto",percent=100;
 function fitPhone(){
  const availableHeight=Math.max(100,window.innerHeight-40);
  const availableWidth=Math.max(100,stage.clientWidth-40);
  const scale=scaleMode==="auto"?Math.min(1,availableHeight/(phoneWidth*phoneRatio/9+20),availableWidth/(phoneWidth+20)):percent/100;
  frame.style.zoom=String(scale);
  stage.classList.toggle("manual-scale",scaleMode==="percent");
 }
 const storageKey=(document.documentElement.dataset.previewKey||'android-preview-template')+':gesture';
 const gestureColor=document.getElementById('gestureColor');
 const gestureBar=document.querySelector('.android-gesture-bar');
 function applyGestureColor(){
  const color=gestureColor.value;gestureBar.style.backgroundColor=color;
  const rgb=[1,3,5].map(i=>parseInt(color.slice(i,i+2),16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
  const light=rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722;
  gestureBar.querySelector('i').style.backgroundColor=light>.179?'#333333':'#dddddd';
  try{localStorage.setItem(storageKey,color)}catch{}
 }
 try{const saved=localStorage.getItem(storageKey);if([...gestureColor.options].some(o=>o.value===saved))gestureColor.value=saved}catch{}
 gestureColor.addEventListener('change',applyGestureColor);applyGestureColor();
 const scaleSelect=document.getElementById('scaleSelect');
 scaleSelect.addEventListener('change',()=>{
  scaleMode=scaleSelect.value==='auto'?'auto':'percent';
  if(scaleMode==='percent')percent=Number(scaleSelect.value);
  fitPhone();
 });
 document.querySelectorAll('[data-ratio]').forEach(button=>button.addEventListener('click',()=>{
  phoneRatio=Number(button.dataset.ratio);frame.style.aspectRatio='9 / '+phoneRatio;
  document.querySelectorAll('[data-ratio]').forEach(item=>{item.classList.toggle('is-active',item===button);item.setAttribute('aria-pressed',String(item===button))});fitPhone();
 }));
 window.addEventListener('resize',fitPhone);
 new ResizeObserver(fitPhone).observe(stage);
 fitPhone();
})();