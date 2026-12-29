import {cacheThrow,hasThrow} from './motion.js';
// A blocked worker, a restrictive CSP or a slow startup simply use the same
// synchronous solver. No extra server call and no simulation in the frame loop.
let worker=null,disabled=false,active=null,sequence=0;
function finish(){
  if(!active)return;
  clearTimeout(active.timer);active.resolve();active=null;
}
function fallback(){
  finish();
  worker?.terminate();worker=null;
  disabled=true;
}
export function warmSolver(){
  if(disabled||worker||typeof Worker!=='function')return;
  try{
    const local=document.getElementById('dice-worker');
    if(local){
      const url=URL.createObjectURL(new Blob([local.textContent],{type:'text/javascript'}));
      try{worker=new Worker(url);}finally{URL.revokeObjectURL(url);}
    }else{
      worker=new Worker('/js/solver.js',{type:'module'});
    }
    worker.onmessage=({data})=>{
      if(!active||active.id!==data.id)return;
      if(active.key===data.key&&active.n===data.n&&data.run?.bodies?.length===data.n)
        cacheThrow(data.n,data.key,data.run);
      finish();
    };
    worker.onerror=e=>{e.preventDefault();fallback();};
    worker.onmessageerror=fallback;
  }catch{fallback();}
}
export async function prepareThrow(n,key){
  if(!key||hasThrow(n,key))return;
  warmSolver();
  if(!worker)return;
  finish();
  return new Promise(resolve=>{
    const id=++sequence;
    active={id,n,key,resolve,timer:setTimeout(fallback,360)};
    try{worker.postMessage({id,n,key});}catch{fallback();}
  });
}
