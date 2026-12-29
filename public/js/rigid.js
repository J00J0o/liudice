// Rigid body simulation. Length = one 18 mm die; mass = one die; z faces the camera.
// Geometry matches atelier.js: a box of half extent .325 swept by a ball of radius .175.
// Fixed step makes all viewers consume the very same contacts, including after rotation.
export const WALL_X=4.25;
export const WALL_Y=3.10;
export const GRAVITY=9.81/.018;
export const HZ=400;
const DT=1/HZ,C=.325,R=.175,INERTIA_INV=6.42, DIAM=2*R, SKIN=.001;
const min=Math.min,max=Math.max,abs=Math.abs,sqrt=Math.sqrt;
const pin=(n,lo,hi)=>max(lo,min(hi,n));
const norm2=(x,y,z)=>x*x+y*y+z*z;
const edges=[];
for(let i=0;i<8;i++)for(let axis=0;axis<3;axis++)if(!(i&(1<<axis)))edges.push([i,axis]);
function rotation(q){
  const [x,y,z,w]=q;
  return [1-2*(y*y+z*z),2*(x*y-z*w),2*(x*z+y*w),2*(x*y+z*w),1-2*(x*x+z*z),2*(y*z-x*w),2*(x*z-y*w),2*(y*z+x*w),1-2*(x*x+y*y)];
}
function normalized(x,y,z,w){
  const inv=1/sqrt(x*x+y*y+z*z+w*w);
  return [x*inv,y*inv,z*inv,w*inv];
}
function advance(b){
  b.vx*=.99965;b.vy*=.99965;b.vz-=GRAVITY*DT;
  b.x+=b.vx*DT;b.y+=b.vy*DT;b.z+=b.vz*DT;
  const [x,y,z,w]=b.q;
  const a=b.wx*.5*DT,h=b.wy*.5*DT,c=b.wz*.5*DT;
  // World-space angular velocity multiplied on the left.
  b.q=normalized(x+a*w+h*z-c*y,y+h*w+c*x-a*z,z+c*w+a*y-h*x,w-a*x-h*y-c*z);
  b.wx*=.9985;b.wy*=.9985;b.wz*=.9985;
  b.m=rotation(b.q);
  b.grounded=false;
  updateCorners(b);
}
function updateCorners(b) {
  const m=b.m;
  for(let i=0;i<8;i++){
    const x=i&1?C:-C,y=i&2?C:-C,z=i&4?C:-C,t=b.corners[i];
    t.x=m[0]*x+m[1]*y+m[2]*z;t.y=m[3]*x+m[4]*y+m[5]*z;t.z=m[6]*x+m[7]*y+m[8]*z;
  }
}
function launch(random,n) {
  const bodies=[],side=random()<.5?-1:1;
  const single=n===1;
  const stream=(random()-.5)*20,spread=1.60+random()*.29;
  const shift=(random()-.5)*1.45, speed=33+random()*10;
  const split=n===2?2:Math.ceil(n/2);
  // The cup can enter from any seat around the table. Every die starts
  // inside the lip, with a shared throw direction and its own release jitter.
  const lane=single?0:Math.floor(random()*4);
  const across=lane===1||lane===3;
  const pace=single?1:.98+random()*.32;
  const drift=single?0:(random()-.5)*25;
  for(let i=0;i<n;i++){
    const back=i>=split;
    const row=(back?i-split:i)-((back?n-split:split)-1)*.5;
    const lateral=single?0:row*spread+shift*(across?.52:1)+.08*(random()-.5);
    const depth=single?0:(back||n<3?2.22:.61)+(across?1.04:0)+.10*(random()-.5);
    let x=single?-side*(.98+random()*2.11):lateral;
    let y=single?1.95+random()*.31:depth;
    const z=single?1.56+random()*.64:1.18+random()*.56+(back?.22:0);
    let vx=single?side*(19+random()*28):drift*.32+stream*.5+1.6*x+(random()-.5)*49;
    let vy=single?-(46+random()*12+3*side):-(speed*pace*(back?.56:1.10)+25*(random()-.5));
    if(across){[x,y]=[-y,x];[vx,vy]=[-vy,vx];}
    if(lane>=2){x=-x;y=-y;vx=-vx;vy=-vy;}
    const vz=(random()-.55)*8;
    // Uniform rotations; no anchoring a face to a preset flight path.
    const u=random(),p=random()*Math.PI*2,t=random()*Math.PI*2;
    const q=[sqrt(1-u)*Math.sin(p),sqrt(1-u)*Math.cos(p),sqrt(u)*Math.sin(t),sqrt(u)*Math.cos(t)].map(k=>Math.round(k*1e12)/1e12);
    const m=rotation(q);
    const b={id:i,x,y,z,vx,vy,vz,wx:-vy*(single?.35+random()*.76:(random()-.28)*1.89)+(random()-.5)*14,
      wy:vx*(single?.48+random()*.88:(random()-.27)*2.10)+(random()-.5)*29,wz:(random()-.5)*59,
      m,q,grounded:false,first:true,quiet:0,asleep:false,corners:Array.from({length:8},()=>({x:0,y:0,z:0})),
      material:.93+.14*random(),frames:[]};
    updateCorners(b);
    bodies.push(b);
  }
  return bodies;
}
function relativeSpeed(a,b,ax,ay,az,bx,by,bz,nx,ny,nz) {
  let x=a.vx+a.wy*az-a.wz*ay,y=a.vy+a.wz*ax-a.wx*az,z=a.vz+a.wx*ay-a.wy*ax;
  if(b){
    x-=b.vx+b.wy*bz-b.wz*by;y-=b.vy+b.wz*bx-b.wx*bz;z-=b.vz+b.wx*by-b.wy*bx;
  }
  return x*nx+y*ny+z*nz;
}
function mass(ax,ay,az,bx,by,bz,x,y,z,paired){
  const dx=ay*z-az*y,dy=az*x-ax*z,dz=ax*y-ay*x;
  const ex=by*z-bz*y,ey=bz*x-bx*z,ez=bx*y-by*x;
  return 1/((paired?2:1)+INERTIA_INV*(dx*dx+dy*dy+dz*dz+ex*ex+ey*ey+ez*ez));
}
function impulse(b,x,y,z,ix,iy,iz){
  b.vx+=ix;b.vy+=iy;b.vz+=iz;
  b.wx+=(y*iz-z*iy)*INERTIA_INV;
  b.wy+=(z*ix-x*iz)*INERTIA_INV;
  b.wz+=(x*iy-y*ix)*INERTIA_INV;
}
// Contact normal points from B (or the tray) toward A. Coefficients of restitution
// are used once per new impact; steady support is inelastic to avoid micro-bouncing.
function add(list,a,b,x,y,z,nx,ny,nz,kind,e,mu){
  const ax=x-a.x,ay=y-a.y,az=z-a.z,bx=b?x-b.x:0,by=b?y-b.y:0,bz=b?z-b.z:0;
  const vn=relativeSpeed(a,b,ax,ay,az,bx,by,bz,nx,ny,nz);
  const target=vn< -3.65?-vn*e:0;
  const inv=mass(ax,ay,az,bx,by,bz,nx,ny,nz,b);
  list.push({a,b,x,y,z,nx,ny,nz,ax,ay,az,bx,by,bz,kind,mu,inv,target,speed:-vn,jn:0,fx:0,fy:0,fz:0});
}
// Sequential impulses with a Coulomb cone. Friction transfers slip to spin;
// glancing hits torque both cubes instead of swapping their centre velocities.
function solve(h) {
  const {a,b,ax,ay,az,bx,by,bz,nx,ny,nz}=h;
  const vn=relativeSpeed(a,b,ax,ay,az,bx,by,bz,nx,ny,nz);
  const next=max(0,h.jn+(h.target-vn)*h.inv);
  const j=next-h.jn;
  h.jn=next;
  if(j){
    impulse(a,ax,ay,az,j*nx,j*ny,j*nz);
    if(b)impulse(b,bx,by,bz,-j*nx,-j*ny,-j*nz);
  }
  if(!next&&!h.fx&&!h.fy&&!h.fz)return;
  let x=a.vx+a.wy*az-a.wz*ay,y=a.vy+a.wz*ax-a.wx*az,z=a.vz+a.wx*ay-a.wy*ax;
  if(b){
    x-=b.vx+b.wy*bz-b.wz*by;
    y-=b.vy+b.wz*bx-b.wx*bz;
    z-=b.vz+b.wx*by-b.wy*bx;
  }
  const n=x*nx+y*ny+z*nz;
  x-=n*nx;y-=n*ny;z-=n*nz;
  const speed=sqrt(x*x+y*y+z*z);
  if(speed<1e-7&&next)return;
  const scale=speed?mass(ax,ay,az,bx,by,bz,x/speed,y/speed,z/speed,b):0;
  let fx=h.fx-x*scale,fy=h.fy-y*scale,fz=h.fz-z*scale;
  const mag=sqrt(fx*fx+fy*fy+fz*fz);
  if(mag>h.mu*next){
    const k=h.mu*next/mag;
    fx*=k;fy*=k;fz*=k;
  }
  const ix=fx-h.fx,iy=fy-h.fy,iz=fz-h.fz;
  h.fx=fx;h.fy=fy;h.fz=fz;
  impulse(a,ax,ay,az,ix,iy,iz);
  if(b)impulse(b,bx,by,bz,-ix,-iy,-iz);
}
function plane(list,b,nx,ny,nz,d,kind,e,mu){
  const m=b.m;
  const r=R+C*(abs(nx*m[0]+ny*m[3]+nz*m[6])+abs(nx*m[1]+ny*m[4]+nz*m[7])+abs(nx*m[2]+ny*m[5]+nz*m[8]));
  const penetration=r-d-(b.x*nx+b.y*ny+b.z*nz);
  if(penetration< -SKIN)return;
  if(penetration>0){
    b.x+=nx*penetration;b.y+=ny*penetration;b.z+=nz*penetration;
  }
  if(!list)return;
  if(nz)b.grounded=true;
  for(const v of b.corners){
    if(v.x*nx+v.y*ny+v.z*nz+r-R>.008)continue;
    add(list,b,null,b.x+v.x-nx*R,b.y+v.y-ny*R,b.z+v.z-nz*R,nx,ny,nz,kind,e*b.material,mu);
  }
}
function tray(list,b){
  if(b.z<.75)plane(list,b,0,0,1,0,'floor',.44,.20);
  if(abs(b.x)>WALL_X-.75)plane(list,b,b.x>0?-1:1,0,0,WALL_X,'rail',.73,.11);
  if(abs(b.y)>WALL_Y-.75)plane(list,b,0,b.y>0?-1:1,0,WALL_Y,'rail',.73,.11);
  if(abs(b.x)>WALL_X-1.20&&abs(b.y)>WALL_Y-1.20){
    // A short bevel keeps a die from entering the wooden corner join.
    const k=Math.SQRT1_2;
    plane(list,b,b.x>0?-k:k,b.y>0?-k:k,0,(WALL_X+WALL_Y-.32)*k,'rail',.54,.18);
  }
}
// Distance of the two inner boxes, not of their projected centres. The closest
// features of disjoint boxes are either a vertex and a face, or two edges.
function vertices(a,b,g,dir){
  const m=b.m;
  for(const v of a.corners){
    const x=a.x+v.x-b.x,y=a.y+v.y-b.y,z=a.z+v.z-b.z;
    const rx=pin(m[0]*x+m[3]*y+m[6]*z,-C,C);
    const ry=pin(m[1]*x+m[4]*y+m[7]*z,-C,C);
    const rz=pin(m[2]*x+m[5]*y+m[8]*z,-C,C);
    const dx=x-m[0]*rx-m[1]*ry-m[2]*rz,dy=y-m[3]*rx-m[4]*ry-m[5]*rz,dz=z-m[6]*rx-m[7]*ry-m[8]*rz;
    const dd=dx*dx+dy*dy+dz*dz;
    if(dd>=g.dd)continue;
    g.dd=dd;g.nx=dir*dx;g.ny=dir*dy;g.nz=dir*dz;
    g.x=b.x+x-dx*.5;g.y=b.y+y-dy*.5;g.z=b.z+z-dz*.5;
  }
}
function edgePairs(a,b,g){
  const m=a.m,n=b.m;
  for(let i=0;i<12;i++){
    const v=a.corners[edges[i][0]],p=edges[i][1];
    const x=a.x+v.x,y=a.y+v.y,z=a.z+v.z;
    const u=m[p],h=m[p+3],w=m[p+6];
    for(let j=0;j<12;j++){
      const t=b.corners[edges[j][0]],q=edges[j][1];
      const r=n[q],s=n[q+3],f=n[q+6];
      const dot=u*r+h*s+w*f,det=1-dot*dot;
      if(det<1e-8)continue;
      const X=b.x+t.x-x,Y=b.y+t.y-y,Z=b.z+t.z-z;
      const along=X*u+Y*h+Z*w,other=X*r+Y*s+Z*f;
      const onA=(along-dot*other)/det;
      if(onA<=0||onA>=2*C)continue;
      const onB=dot*onA-other;
      if(onB<=0||onB>=2*C)continue;
      const dx=u*onA-r*onB-X,dy=h*onA-s*onB-Y,dz=w*onA-f*onB-Z;
      const dd=dx*dx+dy*dy+dz*dz;
      if(dd>=g.dd)continue;
      g.dd=dd;g.nx=dx;g.ny=dy;g.nz=dz;
      g.x=x+u*onA-dx*.5;g.y=y+h*onA-dy*.5;g.z=z+w*onA-dz*.5;
    }
  }
}
function collide(list,a,b){
  const x=a.x-b.x,y=a.y-b.y,z=a.z-b.z;
  if(x*x+y*y+z*z>2.20)return;
  const g={dd:(DIAM+SKIN)**2,nx:0,ny:0,nz:0,x:0,y:0,z:0};
  vertices(a,b,g,1);vertices(b,a,g,-1);edgePairs(a,b,g);
  if(g.dd>DIAM*DIAM)return;
  const d=sqrt(g.dd),inv=d>1e-7?1/d:1/sqrt(x*x+y*y+z*z||1);
  const nx=(d>1e-7?g.nx:x)*inv,ny=(d>1e-7?g.ny:y)*inv,nz=(d>1e-7?g.nz:z)*inv;
  const lift=(DIAM-d)*.5;
  a.x+=nx*lift;a.y+=ny*lift;a.z+=nz*lift;
  b.x-=nx*lift;b.y-=ny*lift;b.z-=nz*lift;
  if(!list)return;
  a.asleep=false;b.asleep=false;
  add(list,a,b,g.x,g.y,g.z,nx,ny,nz,'knock',.48,.15);
}

function frame(b,k) {
  b.frames.push({k,x:b.x,y:b.y,z:b.z,q:b.q,vx:b.vx,vy:b.vy,vz:b.vz,wx:b.wx,wy:b.wy,wz:b.wz});
}
function recordImpact(h,k,out,recent){
  let {kind,a,b,jn,speed}=h;
  if(speed<3.8||jn<1.25)return;
  if(kind==='floor'){
    if(!a.first)kind='roll';
    a.first=false;
  }
  const key=kind+a.id+':'+(b?.id??'');
  if(k-(recent[key]??-30)<7)return;
  recent[key]=k;
  out.push({k,kind,x:h.x,y:h.y,z:h.z,nx:h.nx,ny:h.ny,nz:h.nz,i:a.id,j:b?.id,
    impulse:jn,speed,power:pin((.28*speed+.72*jn)/27,.15,1.14)});
}
function rest(b){
  const m=b.m;
  const alignment=max(abs(m[6]),abs(m[7]),abs(m[8]));
  const barelyMoving=norm2(b.vx,b.vy,b.vz)<.20&&norm2(b.wx,b.wy,b.wz)<1.35;
  if(b.grounded){
    // Felt rolling resistance and torsional friction at the supporting face.
    b.wx*=.977;b.wy*=.977;b.wz*=.967;
  }
  b.quiet=b.grounded&&alignment>.9995&&barelyMoving?b.quiet+1:0;
  if(b.quiet>=6){
    b.asleep=true;
    b.vx=b.vy=b.vz=b.wx=b.wy=b.wz=0;
  }
}
export function simulate(random,n){
  const bodies=launch(random,n),contacts=[],recent=Object.create(null),constraints=[];
  for(const b of bodies)frame(b,0);
  let k=0;
  while(k<440){
    k++;constraints.length=0;
    for(const b of bodies)if(!b.asleep)advance(b);
    for(let i=0;i<n;i++)for(let j=i+1;j<n;j++){
      const a=bodies[i],b=bodies[j];
      if(!a.asleep||!b.asleep)collide(constraints,a,b);
    }
    for(const b of bodies)if(!b.asleep)tray(constraints,b);
    for(let i=0;i<6;i++)for(let j=0;j<constraints.length;j++)solve(constraints[j]);
    // When another die pushes a neighbour against a rail, resolve remaining
    // interpenetration separately, without creating a second bounce or sound.
    if(constraints.length>1&&constraints.some(h=>h.b)){
      for(let pass=0;pass<2;pass++){
        for(let i=0;i<n;i++)for(let j=i+1;j<n;j++)collide(null,bodies[i],bodies[j]);
        for(const b of bodies)tray(null,b);
      }
    }
    for(const h of constraints)recordImpact(h,k,contacts,recent);
    for(const b of bodies){
      if(!b.asleep)rest(b);
      frame(b,k);
    }
    if(bodies.every(b=>b.asleep))break;
  }
  const settled=bodies.every(b=>b.asleep);
  return {bodies,contacts,steps:k,settled};
}
export function rotationAt(q,r,u){
  const d=q[0]*r[0]+q[1]*r[1]+q[2]*r[2]+q[3]*r[3];
  const t=d<0?-u:u,v=1-u;
  return rotation(normalized(v*q[0]+t*r[0],v*q[1]+t*r[1],v*q[2]+t*r[2],v*q[3]+t*r[3]));
}

