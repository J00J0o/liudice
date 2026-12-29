import {makePlan,metrics,MULTI,sample} from './public/js/motion.js';
const n=6,N=Number(process.argv[2])||250,m=metrics(370,284);
let sparse=0,oneSide=0,footprint=0,ax=0,ay=0,dist=0,far=0,contacts=0,edge=0,win=0,left=0,right=0,miss=0,steps=0,clump=0,close=0;
let grid=Array.from({length:4},()=>Array(6).fill(0)),ms=[];
for(let i=0;i<N;i++){
 const s=performance.now();
 const plan=makePlan(m,[1,1,2,3,5,6],'toss-lab'+i);
 ms.push(performance.now()-s);
 if(!plan.settled)miss++;
 const {dice}=sample(plan,MULTI.land);
 contacts+=plan.contacts.filter(c=>c.kind==='knock').length;
 steps+=plan.steps;
 if(dice.every(d=>d.y<.3*m.size))clump++;
 if(dice.every(d=>Math.abs(d.x)>1*m.size))close++;
 let cx=0,cy=0;
 for(let d of dice){
   const x=d.x/m.size,y=d.y/m.size;
   ax+=x;ay+=y;cx+=x;cy+=y;
   grid[Math.min(3,Math.max(0,Math.floor((y+2.6)/5.2*4)))][Math.min(5,Math.max(0,Math.floor((x+3.75)/7.5*6)))]++;
   if(y>0)win++;if(x<0)left++;else right++;
   if(Math.abs(x)>3.4||Math.abs(y)>2.2)edge++;
 }
 dist+=Math.hypot(cx/6,cy/6);
 const spread=['x','y'].map(prop=>(Math.max(...dice.map(d=>d[prop]))-Math.min(...dice.map(d=>d[prop])))/m.size);
 const f=spread[0]*spread[1];
 footprint+=f;
 if(f<10)sparse++;
 if(['x','y'].some(prop=>[-1,1].some(sign=>dice.every(d=>d[prop]*sign<0))))oneSide++;

}
const f=v=>+(v/N/n).toFixed(3);
ms.sort((a,b)=>a-b);
console.log({N,narrow:+(sparse/N).toFixed(2),oneSide:+(oneSide/N).toFixed(2),footprint:+(footprint/N).toFixed(2),x:f(ax),y:f(ay),right:f(right),bottom:f(win),nearEdge:f(edge),allFar:clump/N,offCentre:+(dist/N).toFixed(3),contact:contacts/N,steps:steps/N,miss,t50:+ms[Math.floor(N*.50)].toFixed(1),t95:+ms[Math.floor(N*.95)].toFixed(1),grid});
