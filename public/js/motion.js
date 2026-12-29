import {simulate,rotationAt,HZ,WALL_X,WALL_Y} from './rigid.js';
// World units are CSS pixels at the original viewing distance. z = 0 is the felt.
// Camera movement changes projection for every layer, including the raised wood.
// Keep the natural roll, the ascending gather and the final-die push in one place.
export const MULTI = { land: 1120, gather: 1240, slide: 360, stagger: 24 };
export const LAST = { wide: 620, stop: 3400 };
export const rollTime = n => n === 1 ? LAST.stop : MULTI.gather + MULTI.slide + MULTI.stagger * (n - 1);
export const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const mix = (a,b,t) => t<=0 ? a : t>=1 ? b : a+(b-a)*t;
export const smooth = x => { const t=clamp(x); return t*t*(3-2*t); };
const TAU = 2 * Math.PI;
export function generator(key) {
  let seed=17;
  for (const ch of String(key)) seed = (Math.imul(31, seed) + ch.charCodeAt(0)) >>> 0;
  // Warm up so adjacent roll numbers do not all start on the same side.
  const next = () => ((seed = (Math.imul(1664525,seed)+1013904223)>>>0)/4294967296);
  for (let i=0;i<6;i++) next();
  return next;
}

export function arrange(faces) {
  return faces.map((face,index)=>({face,index})).sort((a,b)=>a.face-b.face||a.index-b.index);
}

export function metrics(w,h) {
  const rim = Math.max(12,Math.min(h*.069,w*.053));
  const size=Math.min((w-2*rim-4)/(2*WALL_X),(h-2*rim-4)/(2*WALL_Y));
  const boardW=2*(size*WALL_X+rim+2),boardH=2*(size*WALL_Y+rim+2);
  const f=Math.max(1200,7*w,8*h);
  return {w,h,rim,size,f,avail:size*(2*WALL_X-.32),boardW,boardH};
}

// Same dimensions for the final animation frame and the accessible selection buttons.
export function slots(m,n) {
  const {avail,size:s} = m;
  const cols = n > 3 && avail/n < 44 ? Math.ceil(n/2) : n;
  const pitch = Math.min(avail/cols,Math.max(46,s*1.49));
  return Array.from({length:n},(_,i)=>{
    const row = Math.floor(i/cols), inRow = Math.min(cols,n-row*cols);
    return {x: (i%cols-(inRow-1)/2)*pitch,
      y: s*.09 + (cols===n ? 0 : (row-.5)*Math.max(45,s*1.83)),pitch};
  });
}


// Physical clock to display clock. Only the final-die replay uses a speed ramp.
// Every position, height and rotation is taken from the same fixed-step solve.
const capTime=single=>single?LAST.stop-135:MULTI.land;
function progress(u,single) {
  return single?.405*(1-(1-u)**7)+.595*u:u;
}
function displayAt(f,single) {
  if(!single)return MULTI.land*f;
  let lo=0,hi=1;
  for(let i=0;i<33;i++){
    const mid=(lo+hi)*.5;
    if(progress(mid,true)<f)lo=mid;else hi=mid;
  }
  return capTime(true)*(lo+hi)*.5;
}
const transpose=m=>[m[0],m[3],m[6],m[1],m[4],m[7],m[2],m[5],m[8]];
const cubeTop=m=>{
  const n=[m[8],m[7],m[6],-m[6],-m[7],-m[8]];
  return 1+n.indexOf(Math.max(...n));
};
// The flat support face gets a final check before we commit to the replay.
// Horizontal sections of these rounded cubes are Minkowski sums of two
// squares and a disk. The closest corners must be two bevel radii apart.
function flatClearance(run){
  const boxes=run.bodies.map(b=>{
    const m=b.m,axis=Math.abs(m[6])<.5?0:1;
    const angle=Math.atan2(m[3+axis],m[axis]);
    return {c:Math.cos(angle),s:Math.sin(angle),x:b.x,y:b.y};
  });
  for(const a of boxes)for(const b of boxes)if(a!==b){
    if((a.x-b.x)**2+(a.y-b.y)**2>2.2)continue;
    for(const i of [-.325,.325])for(const j of [-.325,.325]){
      const x=a.x-b.x+a.c*i-a.s*j, y=a.y-b.y+a.s*i+a.c*j;
      const dx=Math.max(0,Math.abs(b.c*x+b.s*y)-.325),dy=Math.max(0,Math.abs(b.c*y-b.s*x)-.325);
      if(dx*dx+dy*dy<.35**2)return false;
    }
  }
  return true;
}
let previous;
export function cacheThrow(n,key,run){previous={n,key,run};}
export function hasThrow(n,key){return previous?.n===n&&previous.key===key;}
export function computeThrow(n,key){
  if(hasThrow(n,key))return previous.run;
  // A real throw can leave a cube leaning against a neighbour. Reject only
  // the animation of a cocked throw. Results have already been scored remotely.
  const rand=generator('felt4:'+key);
  let run,backup;
  for(let i=0;i<8;i++){
    run=simulate(rand,n);
    if(!run.settled||!flatClearance(run))continue;
    if(!run.contacts.some(c=>c.kind==='rail'&&c.z>1.62))break;
    backup??=run;
    if(i>=4)break;
  }
  if(backup&&(!run.settled||!flatClearance(run)))run=backup;
  cacheThrow(n,key,run);
  return run;
}
export function makePlan(m,faces,key){
  const n=faces.length;
  const plan={m,dice:[],total:rollTime(n),single:n===1,contacts:[],cues:[]};
  if(!n)return plan;
  const run=computeThrow(n,key),s=m.size,single=plan.single;
  const targets=slots(m,n),order=arrange(faces);
  plan.steps=run.steps;
  plan.physicalTime=run.steps/HZ;
  plan.settled=run.settled;
  for(const body of run.bodies){
    const index=body.id,face=faces[index],slot=order.findIndex(a=>a.index===index);
    // Cube symmetry: choose a single, fixed labelling of the physical model
    // before the first frame. No face changes during flight or at touchdown.
    const natural=cubeTop(body.m),inverse=transpose(faceUp(natural));
    const aligned=multiply(body.m,inverse);
    const angle=Math.atan2(aligned[3],aligned[0]);
    const quarter=Math.round(angle/(Math.PI*.5))*(Math.PI*.5);
    const right=multiply(inverse,faceUp(face,-quarter));
    const yaw=angle-quarter;
    plan.dice.push({face,index,slot,dest:targets[slot],right,yaw,path:body.frames});
  }
  for(const c of run.contacts){
    const t=displayAt(c.k/run.steps,single);
    plan.contacts.push({...c,t,x:c.x*s,y:c.y*s,z:c.z*s,
      step:c.k,body:c.i,other:c.j});
  }
  plan.cues=buildCues(plan);
  return plan;
}
function buildCues(plan){
  const sounds=[{t:0,kind:'launch',power:.83}];
  for(const c of plan.contacts){
    const prev=sounds.at(-1);
    if(c.t-prev.t<(plan.single?15:31)){
      if(prev.kind!=='launch'&&c.power>prev.power)sounds[sounds.length-1]={...c};
    }else sounds.push({...c});
  }
  sounds.push({t:capTime(plan.single)+6,kind:'settle',power:.51});
  if(!plan.single)sounds.push({t:MULTI.gather,kind:'slide',power:.35},{t:plan.total-44,kind:'soft',power:.26});
  return sounds;
}


// Object-to-world basis, right handed with x right, y down, z toward the viewer.
function axisRotation(x,y,z,a) {
  const c=Math.cos(a),s=Math.sin(a),v=1-c;
  return [c+x*x*v,x*y*v-z*s,x*z*v+y*s, y*x*v+z*s,c+y*y*v,y*z*v-x*s, z*x*v-y*s,z*y*v+x*s,c+z*z*v];
}
export function multiply(a,b){
  const out=[];
  for (let i=0;i<9;i+=3) for(let j=0;j<3;j++) out.push(a[i]*b[j]+a[i+1]*b[j+3]+a[i+2]*b[j+6]);
  return out;
}
const rx=a=>axisRotation(1,0,0,a),ry=a=>axisRotation(0,1,0,a),rz=a=>axisRotation(0,0,1,a);
const pose=[null,rx(0),rx(TAU/4),ry(-TAU/4),ry(TAU/4),rx(-TAU/4),ry(TAU/2)];
export function faceUp(face,yaw=0,tilt=0){
  return multiply(multiply(rz(yaw),rx(tilt)),pose[face]);
}

function sampleDie(plan,d,t){
  const {m:{size:s},single}=plan,{path,dest,slot,index,face}=d;
  const u=clamp(t/capTime(single));
  const k=progress(u,single)*plan.steps,j=Math.min(plan.steps-1,Math.floor(k)),frac=k-j;
  const a=path[j],b=path[j+1];
  const slide=single?0:smooth((t-MULTI.gather-slot*MULTI.stagger)/MULTI.slide);
  const x=mix(a.x,b.x,frac)*s,y=mix(a.y,b.y,frac)*s;
  const rate=plan.physicalTime/capTime(single)*(single?2.835*(1-u)**6+.595:1);
  const vx=rate*s*mix(a.vx,b.vx,frac),vy=rate*s*mix(a.vy,b.vy,frac);
  // The last few low-energy samples settle to the supporting face, removing
  // microscopic solver jitter. Transport to the scoring rail happens later.
  const flat=smooth((k-plan.steps+6)/6);
  const still=faceUp(face,d.yaw*(1-slide));
  let basis=still;
  if(flat!==1){
    basis=multiply(rotationAt(a.q,b.q,frac),d.right);
    if(flat>0){
      // Align the normal by a tiny world rotation while preserving an orthonormal basis.
      const ref=multiply(basis,transpose(still));
      const sinX=ref[7]-ref[5],sinY=ref[2]-ref[6],sinZ=ref[3]-ref[1];
      const len=Math.hypot(sinX,sinY,sinZ);
      if(len>1e-10)basis=multiply(axisRotation(sinX/len,sinY/len,sinZ/len,(1-flat)*Math.atan2(len,ref[0]+ref[4]+ref[8]-1)),still);
    }
  }
  const support=(.175+.325*(Math.abs(basis[6])+Math.abs(basis[7])+Math.abs(basis[8])))*s;
  let lift=Math.max(0,mix(a.z,b.z,frac)*s-support)*(1-flat);
  if(lift<1e-5)lift=0;
  if(slide>0&&slide<1)lift=Math.sin(Math.PI*slide)*(.19+.10*(slot%3))*s;
  return {x:mix(x,dest.x,slide),y:mix(y,dest.y,slide),z:support+lift,lift,basis,face,index,slot,vx,vy};
}


// The tray reacts to the impulse for a fraction of a second. Controls and
// camera zoom stay absolutely still, and secondary taps do not shake the table.
export function recoil(plan,ms){
  let x=0,y=0;
  for(const c of plan.contacts){
    const dt=ms-c.t;
    if(dt<0||dt>96||c.power<.64||(c.kind!=='floor'&&c.kind!=='rail'))continue;
    const impulse=c.power*Math.sin(dt*Math.PI/32)*Math.exp(-dt/31)*(1-dt/96);
    if(c.kind==='floor')y+=impulse*2.6;
    else{x-=impulse*4*c.nx;y-=impulse*4*c.ny;}
  }
  const limit=clamp(plan.m.size*.051,1.2,2.25);
  return {x:clamp(x,-limit,limit),y:clamp(y,-limit,limit)};
}


export function sample(plan,ms) {
  const {w,h,f,size}=plan.m;
  const dice=plan.dice.map(d=>sampleDie(plan,d,ms));
  const cam={x:0,y:0,f,height:f,w,h,tilt:.077};
  if(plan.single && ms>LAST.wide){
    const t=smooth((ms-LAST.wide)/(LAST.stop-LAST.wide));
    const hero=dice[0];
    cam.tilt=mix(.077,.145,t);
    const zoom=Math.min(h*.435/size,w*.38/size,3.05);
    // A physical dolly, with constant focal length. The lip, floor, die top and
    // shadow have different depths. Keep the entire tumbling cube in view.
    cam.height=mix(f,size+f/zoom,t);
    const scale=f/cam.height;
    const follow=1-((1-t)/scale)**1.5;
    cam.x=hero.x*follow;
    cam.y=(hero.y-size*.105)*follow;
  }
  return {cam,dice};
}

export function project(cam,x,y,z=0){
  const ratio=cam.f/(cam.height-z);
  return {x:cam.w/2+(x-cam.x)*ratio, y:cam.h/2+(y-cam.y-z*(cam.tilt??.145))*ratio,ratio};
}
