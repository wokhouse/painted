import { PAINTS } from './engine.js';
import { createDaub } from './daub.js';

export function bottles(container,choose) {
  return PAINTS.map((p,index)=>{
    const button=document.createElement('button');
    button.type='button';
    button.className='bottle';
    button.dataset.pid=p.id;
    button.setAttribute('aria-label',p.name);
    const {canvas:blob,setScoops}=createDaub(p.hex,index);
    blob.className='splat';
    blob.setAttribute('aria-hidden','true');
    button.append(blob);
    let count=0;
    const update=countNow=>{
      count=countNow;
      setScoops(count);
    };
    button.onpointerdown=e=>{
      if(e.isPrimary && e.button===0 && !button.disabled) setScoops(count+.55);
    };
    button.onpointerup=button.onpointercancel=button.onpointerleave=()=>setScoops(count);
    button.onclick=()=>{
      if(choose) choose(p.id,button);
      else update(count+1);
    };
    container.append(button);
    return {id:p.id,button,setScoops:update};
  });
}
