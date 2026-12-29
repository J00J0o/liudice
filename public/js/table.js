// Two display surfaces let the static felt stay cached except while the camera moves.
import {metrics, makePlan, sample, slots, MULTI, LAST, project, clamp, recoil} from './motion.js';
import {buildTray, drawDie, drawShadow} from './atelier.js';

function canvasContext(canvas,w,h) {
  const px=Math.min(window.devicePixelRatio||1,2.5,Math.sqrt(1590000/(w*h)));
  const width=Math.round(w*px),height=Math.round(h*px);
  if (canvas.width!==width||canvas.height!==height) {
    canvas.width=width;canvas.height=height;
  }
  const c=canvas.getContext('2d');
  c.setTransform(width/w,0,0,height/h,0,0);
  return c;
}

// Sparse flecks kicked out of the suede. The rim emits them back into the
// tray, while a floor hit scatters them around the contact patch.
function drawDust(c,cam,plan,time){
  if(time>(plan.single?LAST.stop-200:MULTI.land+30))return;
  const {size:s}=plan.m;
  c.save();
  for(const e of plan.contacts){
    const u=(time-e.t)/147;
    if(u<=0||u>=1||e.power<.57||e.kind==='roll')continue;
    const rail=e.kind==='rail',floor=e.kind==='floor';
    const count=plan.single?9:floor?4:3;
    const angle=Math.atan2(e.ny,e.nx),phase=e.x*.032+e.y*.04+e.t*.925;
    for(let i=0;i<count;i++){
      const k=Math.sin(phase+9.313*i);
      const a=rail?angle+((i+.5)/count-.5)*2.81+.12*k:phase+i*2.4;
      const v=1-(1-u)**2;
      const r=s*((floor?.45:0)+v*(.54+.26*k)*e.power);
      const x=e.x+r*Math.cos(a),y=e.y+r*Math.sin(a);
      const p=project(cam,x,y,Math.max(0,e.z||0)*(1-u)+s*(.15+.06*k)*4*u*(1-u));
      const length=s*(.04+.063*(1-u))*(1+.4*k)*p.ratio;
      c.strokeStyle=i%3?'#ffd397':'#e5a96a';
      c.lineWidth=Math.max(.58,s*.027*p.ratio);
      c.globalAlpha=.61*(1-u)**1.55;
      c.beginPath();c.moveTo(p.x,p.y);
      c.lineTo(p.x-length*Math.cos(a),p.y-length*Math.sin(a));c.stroke();
    }
  }
  c.restore();
}

// A short directional highlight at release. Its length follows actual speed.
// No compositing of old frames, so slow devices never accumulate ghost dice.
function drawRush(c,cam,d,s,time){
  const rush=MULTI.land*248/805;
  if(time>=rush)return;
  const speed=Math.hypot(d.vx,d.vy),v=clamp(speed*38/s-.31)*clamp((rush-time)/(rush*95/248));
  if(v<.1)return;
  const p=project(cam,d.x,d.y,d.z);
  c.save();c.translate(p.x,p.y);c.rotate(Math.atan2(d.vy,d.vx));
  c.scale(p.ratio*s,p.ratio*s);
  for(const side of [-1,1]){
    const edge=side*(.31+.044*Math.sin(d.index*9+side));
    const len=v*(side===1?.86:.55);
    const g=c.createLinearGradient(-.46-len,0,-.42,0);
    g.addColorStop(0,'#ed9f4c00');g.addColorStop(1,'#ffdf97');
    c.globalAlpha=.39*v;c.fillStyle=g;
    c.beginPath();c.moveTo(-.46-len,edge);c.lineTo(-.35,edge-.033);
    c.lineTo(-.35,edge+.033);c.closePath();c.fill();
  }
  c.restore();
}


let cache=null;
export function drawTable(el,faces,key,time,selected,mode='game') {
  const w=el.clientWidth,h=el.clientHeight;
  if(!w||!h)return;
  if(!cache||cache.m.w!==w||cache.m.h!==h){
    const m=metrics(w,h);
    cache={m,board:buildTray({...m,w:m.boardW,h:m.boardH})};
  }
  const m=cache.m;
  const [back,front]=el.querySelectorAll('canvas');
  const sprite=canvasContext(front,w,h);
  const sceneId=[key,faces.join(),mode].join('/');
  if(cache.id!==sceneId) {
    cache.id=sceneId;
    cache.plan=makePlan(m,faces,key);
  }
  const plan=cache.plan;
  const {cam,dice}=sample(plan,time);
  if(time<(plan.single?LAST.stop-460:MULTI.land-5)){
    const impact=recoil(plan,time);
    cam.x-=impact.x;cam.y-=impact.y;
  }
  const outer=canvasContext(back,w,h);
  const cameraId=[cam.x,cam.y,cam.height,back.width,back.height].join('/');
  if (cache.back!==back||cache.cameraId!==cameraId) {
    outer.clearRect(0,0,w,h);
    cache.board(outer,cam);
    cache.back=back;cache.cameraId=cameraId;
  }
  sprite.clearRect(0,0,w,h);
  if(mode==='empty'){
    el.dataset.zoom='1.000';el.dataset.frame='ready';
    return;
  }
  const picked=d=>!!selected?.has(d.index);
  for(const d of dice)drawShadow(sprite,cam,d,m.size,picked(d));
  drawDust(sprite,cam,plan,time);
  for(const d of dice)drawRush(sprite,cam,d,m.size,time);
  const hit=[];
  for(const d of dice.sort((a,b)=>a.z-b.z||a.y-b.y)){
    hit[d.index]=drawDie(sprite,cam,d,m.size,picked(d));
  }
  if (time>=plan.total) {
    const pitch=slots(m,faces.length)[0]?.pitch||m.size;
    for(const node of el.querySelectorAll('[data-index]')){
      const p=hit[Number(node.dataset.index)];
      if(!p)continue;
      const size=Math.max(Math.min(44,pitch),p.w+4);
      node.style.setProperty('--edge',p.w+'px');
      node.style.width=node.style.height=size+'px';
      node.style.left=p.x+'px';node.style.top=p.y+'px';
    }
  }
  el.dataset.zoom=(cam.f/cam.height).toFixed(3);
  el.dataset.frame=plan.single ? time<LAST.wide?'wide':time<LAST.stop?'push':'close' :
    time<MULTI.land?'rolling':time<MULTI.gather?'landed':time<plan.total?'sorting':'sorted';
  return plan.cues;
}
