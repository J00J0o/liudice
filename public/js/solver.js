import {computeThrow} from './motion.js';
// Nothing identifying a person or a room is sent to this local worker.
self.onmessage=({data:{id,n,key}})=>{
  const run=computeThrow(n,key);
  self.postMessage({id,n,key,run});
};
