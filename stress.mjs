import {makePlan,metrics,sample,project,LAST,MULTI} from './public/js/motion.js';
import {HZ,GRAVITY} from './public/js/rigid.js';
function gap(d,e,s){
  let g=1e3;
  for(const i of [-.325,.325])for(const j of [-.325,.325]){
    const x=(d.x-e.x)/s+Math.cos(d.yaw)*i-Math.sin(d.yaw)*j,y=(d.y-e.y)/s+Math.sin(d.yaw)*i+Math.cos(d.yaw)*j;
    const rx=Math.cos(e.yaw)*x+Math.sin(e.yaw)*y,ry=-Math.sin(e.yaw)*x+Math.cos(e.yaw)*y;
    g=Math.min(g,Math.hypot(Math.max(0,Math.abs(rx)-.325),Math.max(0,Math.abs(ry)-.325))-.35);
  }
  return g;
}
const N=Number(process.argv[2]||300);
const sizes=[[258,160],[370,270],[540,390],[720,428],[823,460],[380,340],[440,390],[340,175],[1080,750]];
for (const n of [1,6,2,3,4,5]){
let low=1e6,dmin=1e6,gmin=1e6,energy=0,stuck=0,clipped=0,hit=0,rail=0,knocks=0,flights=0,late=0,spikes=0,ex='',longest=0,settle=0;
const times=[];
for(let i=0;i<N;i++){
 const m=metrics(...sizes[i%sizes.length]),key='physics-qa-'+i;
 const start=performance.now(),p=makePlan(m,Array.from({length:n},(_,j)=>1+((j+i)%6)),key);
 times.push(performance.now()-start);
 if(!p.settled)stuck++;
 if(p.contacts.some(c=>c.kind==='knock'))hit++;
 knocks+=p.contacts.filter(c=>c.kind==='knock').length;
 rail+=p.contacts.filter(c=>c.kind==='rail').length;
 const rest=sample(p,n===1?LAST.stop:MULTI.land);
 for(const d of rest.dice){
  const yaw=p.dice[d.index].yaw;
  for(const e of rest.dice)if(e.index!==d.index){
    const g=gap({...d,yaw},{...e,yaw:p.dice[e.index].yaw},m.size);
    gmin=Math.min(gmin,g); if(g<-.006)spikes++;
  }
  const b=d.basis;
  const norm=[b[8],b[7],b[6],-b[6],-b[7],-b[8]];
  if(norm[d.face-1]<.9999)throw Error('result');
 }
 let maxE=0,E0;
 for(let k=0;k<=p.steps;k++){
   let E=0;
   for(const d of p.dice){
     const b=d.path[k];
     E+=(b.vx**2+b.vy**2+b.vz**2)/2+(b.wx**2+b.wy**2+b.wz**2)/(2*6.42)+(b.z-.5)*GRAVITY;
   }
   if(!k)E0=E;
   maxE=Math.max(maxE,E/E0);
 }
 energy=Math.max(energy,maxE);
 const speedStep=n===1?10:8;
 let edge=999;
 for(let t=0;t<=(n===1?LAST.stop:MULTI.land);t+=speedStep){
  const {dice,cam}=sample(p,t);
  for(const d of dice){
    const b=d.basis;
    for(let k=0;k<8;k++){
      const x=m.size*(k&1?.5:-.5),y=m.size*(k&2?.5:-.5),z=m.size*(k&4?.5:-.5);
      const point=project(cam,d.x+b[0]*x+b[1]*y+b[2]*z,d.y+b[3]*x+b[4]*y+b[5]*z,d.z+b[6]*x+b[7]*y+b[8]*z);
      const a=Math.min(point.x,cam.w-point.x,point.y,cam.h-point.y);
      if(a<low){ex=[key,m.w,m.h,t,d.index];low=a;}
      edge=Math.min(edge,a);
    }
    for(let b of dice)if(d.index<b.index)dmin=Math.min(dmin,Math.hypot(d.x-b.x,d.y-b.y,d.z-b.z)/m.size);
  }
 }
 if(edge<0)clipped++;
}
times.sort((a,b)=>a-b);
console.log(JSON.stringify({n,N,stuck,clipped,spikes,low,ex,energy,gmin,dmin,hit,rails:rail/N,knocks:knocks/N,t50:times[Math.floor(N*.5)],t95:times[Math.floor(N*.95)],worst:times.at(-1)}));
}
