// Original leather tooling. The felt and the raised rim are cached separately.
// No downloaded textures, shaders, fonts or GPU requirements.
import {clamp, generator, project} from './motion.js';
const PI=Math.PI,TAU=2*PI;
const gold=['#623619','#eeb663','#ffedb1','#af6c29','#fae8a0','#b5702d','#6b3919'];
function gradient(c,x,y,u,v,colors) {
  const g=c.createLinearGradient(x,y,u,v);
  colors.forEach((a,i)=>g.addColorStop(i/(colors.length-1),a));return g;
}
function radial(c,x,y,r,colors){
  const g=c.createRadialGradient(x,y,0,x,y,r);
  colors.forEach((a,i)=>g.addColorStop(i/(colors.length-1),a));return g;
}
function paint(c,fill,stroke,width=1){
  if(fill){c.fillStyle=fill;c.fill()}
  if(stroke){c.strokeStyle=stroke;c.lineWidth=width;c.stroke()}
}
function circle(c,x,y,r,fill,stroke,width=1){
  c.beginPath();c.arc(x,y,r,0,TAU);paint(c,fill,stroke,width);
}
function line(c,pts,stroke,width=1) {
  c.beginPath();c.moveTo(pts[0],pts[1]);
  for(let k=2;k<pts.length;k+=2)c.lineTo(pts[k],pts[k+1]);
  paint(c,null,stroke,width);
}
function shape(c,pts,fill,stroke,width=1){
  c.beginPath();c.moveTo(pts[0],pts[1]);
  for(let k=2;k<pts.length;k+=2)c.lineTo(pts[k],pts[k+1]);
  c.closePath();paint(c,fill,stroke,width);
}
function star(c,x,y,r,color,ratio=.29) {
  const m=r*ratio;
  shape(c,[x,y-r,x+m,y-m,x+r,y,x+m,y+m,x,y+r,x-m,y+m,x-r,y,x-m,y-m],color);
}
function rounded(c,w,h,r,inset=0){
  c.beginPath();
  const x=-w/2+inset,y=-h/2+inset,a=w-2*inset,b=h-2*inset;
  const radius=Math.max(0,Math.min(a/2,b/2,r-inset));
  if(c.roundRect)c.roundRect(x,y,a,b,radius);
  else {
    c.moveTo(x+radius,y);c.arcTo(x+a,y,x+a,y+b,radius);
    c.arcTo(x+a,y+b,x,y+b,radius);c.arcTo(x,y+b,x,y,radius);
    c.arcTo(x,y,x+a,y,radius);c.closePath();
  }
}
function plate(w,h,px,draw){
  const el=document.createElement('canvas');
  el.width=Math.round(w*px);el.height=Math.round(h*px);
  const c=el.getContext('2d');
  c.setTransform(el.width/w,0,0,el.height/h,el.width/2,el.height/2);
  draw(c);return el;
}
function sheriff(c,r) {
  c.save();c.scale(r/100,r/100);
  const ink='#f5b772',cut='#411611';
  // Rope border, embossed six-point marshal's badge, horseshoe and nails.
  circle(c,0,0,96,null,ink,1.3);
  circle(c,0,0,91,null,ink,.8);
  circle(c,0,0,86,null,ink,.7);
  c.save();
  for(let i=0;i<108;i++){
    line(c,[-1.75,-91,1.75,-96],ink,1.5);
    if(i%3===0)line(c,[0,-82,0,-(i%6?77:72)],ink,.9);
    c.rotate(TAU/108);
  }
  c.restore();
  for(let i=0;i<6;i++){
    shape(c,[0,-76,-21,-35,0,-26],ink);
    shape(c,[0,-76,21,-35,0,-26],cut,ink,1);
    circle(c,0,-75,5.3,cut,ink,1.5);
    circle(c,-1,-76,2.1,ink);
    line(c,[-20,-35,-36,-22],ink,1.6);
    c.save();c.rotate(PI/6);
    star(c,0,-62,8,ink);
    c.restore();c.rotate(PI/3);
  }
  circle(c,0,0,42,cut,ink,1.8);
  circle(c,0,0,37,null,ink,1);
  for(let i=0;i<24;i++){
    circle(c,0,-39.5,.82,ink);c.rotate(TAU/24);
  }
  c.beginPath();c.moveTo(-23,-16);c.lineTo(-17,-18);c.bezierCurveTo(-31,25,31,25,17,-18);
  c.lineTo(23,-16);c.bezierCurveTo(44,40,-44,40,-23,-16);c.closePath();paint(c,ink);
  for(const d of [-1,1]) {
    shape(c,[d*15,-19,d*24,-21,d*26,-16,d*16,-14],ink);
    for(const [x,y] of [[21,-10],[22,0],[19,10],[11,18]])circle(c,d*x,y,1.8,cut);
  }
  star(c,0,-5,12,ink,.4);c.restore();
}
function tooling(c,x,y,scale) {
  c.save();c.translate(x,y);c.scale(scale,scale);
  const ink='#e6a15f',cut='#391209';
  c.strokeStyle=ink;c.lineWidth=1.25;
  c.beginPath();c.moveTo(0,0);c.bezierCurveTo(25,-4,38,-41,15,-44);c.bezierCurveTo(-3,-47,1,-25,12,-30);c.bezierCurveTo(20,-36,10,-38,9,-35);c.stroke();
  c.beginPath();c.moveTo(2,-1);c.bezierCurveTo(18,-16,18,-27,34,-34);c.bezierCurveTo(62,-48,57,-22,43,-24);c.bezierCurveTo(35,-24,41,-34,46,-29);c.stroke();
  for (const [a,b,theta] of [[6,-7,-.48],[24,-24,.05],[28,-14,.97],[34,-35,.1],[15,-43,-.87]]){
    c.save();c.translate(a,b);c.rotate(theta);
    c.beginPath();c.moveTo(0,0);c.quadraticCurveTo(-10,-6,-4,-20);c.quadraticCurveTo(6,-9,0,0);paint(c,ink);
    line(c,[0,0,-3,-14],cut,.9);
    c.restore();
  }
  c.restore();
}
function jewel(c,x,y,r) {
  c.save(); c.translate(x,y);c.rotate(PI/4);
  const metal=gradient(c,-r,-r,r,r,gold);
  const stone=radial(c,-r*.22,-r*.27,r,['#fff7c7','#5ad7ba','#175950','#0d181a']);
  rounded(c,r*2,r*2,r*.5);paint(c,metal,'#100d0a',.8);
  rounded(c,r*1.5,r*1.5,r*.34);paint(c,stone,'#652b0d',.48);
  shape(c,[-.68*r,-.54*r,.43*r,-.6*r,-.41*r,.09*r],'#fbfffc7a');
  c.restore();
}
function fabric(c,m) {
  const {w,h,rim}=m,rad=rim*2.25;
  const random=generator('rawhide');
  rounded(c,w,h,rad,3);c.clip();
  c.fillStyle=radial(c,-w*.09,-h*.14,Math.hypot(w,h)*.56,['#98422c','#893222','#692016','#48150f','#220e0c']);
  c.fillRect(-w/2,-h/2,w,h);
  const nap=document.createElement('canvas');
  nap.width=nap.height=104;
  const nc=nap.getContext('2d');
  const img=nc.createImageData(104,104);
  for(let i=0;i<img.data.length;i+=4){
    const light=random()>.52;
    img.data[i]=light?214:0;img.data[i+1]=light?175:15;img.data[i+2]=light?148:13;
    img.data[i+3]=random()*(light?25:60);
  }
  nc.putImageData(img,0,0);
  c.save();c.scale(.65,.65);c.fillStyle=c.createPattern(nap,'repeat');c.fillRect(-w,-h,2*w,2*h);c.restore();
  c.save();c.globalAlpha=.245;sheriff(c,Math.min(h*.365,w*.31));c.restore();
  const edge=rim+9;
  rounded(c,w,h,rad,edge-1.65);paint(c,null,'#290a088f',1.4);
  rounded(c,w,h,rad,edge);paint(c,null,'#e0a35966',1.15);
  c.setLineDash([3.4,3.4]);rounded(c,w,h,rad,edge+4.5);paint(c,null,'#ffd49375',1.08);c.setLineDash([]);
  const k=clamp(Math.min(h/360,w/510),.48,1.3);
  for(const i of [-1,1])for(const j of [-1,1]){
    c.save();c.scale(i,j);c.translate(-w/2+edge+10,-h/2+edge+10);
    c.globalAlpha=.41;
    c.rotate(PI*.75);
    tooling(c,0,0,k);
    c.scale(-1,1);tooling(c,0,0,k);
    star(c,0,-25*k,7*k,'#ffce77');
    c.restore();
  }
  if(w>h*1.5){
    for(const d of [-1,1]){
      c.save();c.scale(d,1);c.translate(h*.39,0);
      let len=w/2-h*.39-edge-19;
      if(len>16){
        c.globalAlpha=.35;
        line(c,[0,0,len,0],'#efad66',1);
        star(c,len*.5,0,Math.min(11,len*.17),'#ffc885');
        if(len>62)for(const side of [-1,1]){
          c.save();c.scale(1,side);tooling(c,len*.5+5,-3,Math.min(.9,len*.006));c.scale(-1,1);tooling(c,-len*.5+5,-3,Math.min(.9,len*.006));c.restore();
        }
      }
      c.restore();
    }
  }
  // Raised rail casts a soft contact shadow on velvet.
  for(let k=0;k<16;k++){
    rounded(c,w,h,rad,rim);
    paint(c,null,'rgba(0,11,13,'+(.138*Math.exp(-k*.18))+')',k*3+3);
  }
}
function trim(c,m){
  const {w,h,rim}=m,rad=rim*2.25;
  const brass=gradient(c,-w*.48,-h*.45,w*.48,h*.42,['#ad7034','#fff2b8','#c7853b','#835029','#f7ca72','#fff4c7','#955026','#fae398']);
  const wood=gradient(c,-w/2,-h*.2,w/2,h*.7,['#3d150e','#854127','#381610','#582316','#31120d','#7b4229','#361209']);
  const band=(i,width,material)=>{
    rounded(c,w,h,rad,i);
    paint(c,null,material,width);
  };
  band(.5*rim,rim,'#160e0b');
  band(rim*.5,.87*rim,brass);
  band(rim*.5,.73*rim,wood);
  for(let i=0;i<8;i++){
    band((.2+i*.081)*rim,.56,i%2?'#c8894335':'#180e0f50');
  }
  band(.11*rim,.92,'#ffeaac');
  band(.26*rim,.73,'#ffdf8eac');
  band(.74*rim,.8,'#ffd583cc');
  band(.88*rim,1.28,'#76411e');
  band(.92*rim,1.2,'#ffedb8');
  const inlay=gradient(c,-rim,-rim,rim,rim,gold);
  for(const y of [-1,1]){
    c.save();c.scale(1,y);c.translate(0,-h/2+rim*.49);
    const plateW=Math.min(w*.33,7.6*rim);
    shape(c,[-plateW/2,0,-plateW*.38,-rim*.41,plateW*.38,-rim*.41,plateW/2,0,plateW*.38,rim*.41,-plateW*.38,rim*.41],'#241410',brass,1.1);
    if(y===1){
      c.fillStyle='#fbe3a4';c.font='bold '+Math.max(7,rim*.55)+'px Georgia,serif';c.textAlign='center';c.textBaseline='middle';
      c.fillText('F A R K L E',0,.4);
    }else{
      for(const i of [-1,1]){
        line(c,[i*rim*.7,0,i*plateW*.34,0],brass,.68);
        star(c,i*plateW*.32,0,rim*.18,brass);
      }
      jewel(c,0,0,rim*.47);
    }
    for(const i of [-1,1]) {
      c.save();c.scale(i,1);
      const span=w/2-rad-plateW/2;
      for(let n=1;n<5;n++){
        const x=plateW/2+span*n/5;
        shape(c,[x-rim*.26,0,x,-rim*.12,x+rim*.26,0,x,rim*.12],brass);
      }
      c.restore();
    }
    c.restore();
  }
  for(const x of [-1,1]){
    c.save();c.scale(x,1);c.translate(-w/2+rim/2,0);
    shape(c,[0,-rim*2,.35*rim,-rim, .35*rim,rim,0,rim*2,-.35*rim,rim,-.35*rim,-rim],'#41190d',inlay);
    jewel(c,0,0,rim*.33);
    c.restore();
  }
  for(const i of [-1,1])for(const j of [-1,1]){
    c.save();c.scale(i,j);c.translate(-w/2+rad,-h/2+rad);
    const k=rim;
    c.beginPath();c.arc(0,0,rad-1,PI,1.5*PI);
    c.lineTo(k*.7,-rad+1);c.lineTo(k*1.35,-rad+.5*k);c.lineTo(k*.55,-rad+k);
    c.arc(0,0,rad-k,1.5*PI,PI,true);
    c.lineTo(-rad+k,.55*k);c.lineTo(-rad+k*.5,1.35*k);c.lineTo(-rad+1,.7*k);c.closePath();
    paint(c,inlay,'#663412',.7);
    c.beginPath();c.arc(0,0,rad-k*.52,PI,1.5*PI);paint(c,null,'#6b3a1d',k*.4);
    jewel(c,-k*1.23,-k*1.23,k*.5);
    for(const [x,y] of [[-k*1.75,k*.56],[k*.56,-k*1.75]]){
      circle(c,x,y,k*.143,'#532a16','#fff3ba',.7);
      circle(c,x-.5,y-.6,k*.075,'#eec47c');
    }
    c.restore();
  }
}

export function buildTray(m) {
  const {w,h,rim}=m;
  const px=clamp(Math.sqrt(1530000/(w*h)),1.25,2.9);
  const floor=plate(w,h,px,c=>fabric(c,m));
  const rail=plate(w,h,px,c=>trim(c,m));
  return function drawBoard(c,cam){
    const layer=(image,z,pad=0)=>{
      const p=project(cam,0,0,z);
      const ww=(w-pad*2)*p.ratio,hh=(h-pad*2)*p.ratio;
      c.drawImage(image,p.x-ww/2,p.y-hh/2,ww,hh);
    };
    const depth=rim*.72;
    const pad=depth*(w/2)/cam.f+1;
    layer(floor,0,2);
    // The rail no longer needs to be blitted when pushed out of view.
    const center=project(cam,0,0,depth);
    const r=center.ratio,safe=rim*2.28+pad;
    if(Math.abs(center.x-w/2)+w/2>(w/2-safe)*r ||
       Math.abs(center.y-h/2)+h/2>(h/2-safe)*r)layer(rail,depth,pad);
  };
}

const faceMaps = new Map();
const marks = {
  1:[[0,0]],2:[[-1,-1],[1,1]],3:[[-1,-1],[0,0],[1,1]],
  4:[[-1,-1],[1,-1],[-1,1],[1,1]],5:[[-1,-1],[1,-1],[0,0],[-1,1],[1,1]],
  6:[[-1,-1],[-1,0],[-1,1],[1,-1],[1,0],[1,1]]
};
function faceTexture(number) {
  if(faceMaps.has(number))return faceMaps.get(number);
  const red=number===1||number===5;
  const tex=plate(200,200,1.1,c=>{
    // Bone, chased brass, double hairline and inset enamel.
    rounded(c,200,200,36);paint(c,gradient(c,-90,-85,95,93,['#ffefbd','#fffdf1','#f7d798','#d99744']));
    rounded(c,192,192,33);paint(c,gradient(c,-25,-98,52,98,gold),'#794219',2);
    rounded(c,181,181,29);paint(c,radial(c,-37,-69,185,['#fffef2','#ffefc8','#ffe4a9','#f3c978']),'#fff2ca',3);
    rounded(c,169,169,24);paint(c,null,'#ac6925a1',1.7);
    for(let k=0;k<4;k++){
      star(c,0,-83,6,'#ad7225');
      line(c,[-37,-79,-13,-79,-7,-82],'#c68b42',1.5);
      line(c,[37,-79,13,-79,7,-82],'#c68b42',1.5);
      c.rotate(PI/2);
    }
    if(number===1){
      for(let k=0;k<24;k++){
        const len=k%3===0?74:55;
        shape(c,[0,-len,-5,-37,5,-37],k%3===0?'#9c561f':'#d5a361');
        c.rotate(PI/12);
      }
      circle(c,0,0,48,null,'#bc7839',2.3);
      circle(c,0,0,44,null,'#bc7839',1.8);
    }
    for(const [ix,iy] of marks[number]){
      const x=ix*49,y=iy*49,r=number===1?34:18.7;
      const g=gradient(c,x,y-r,x,y+r,['#78441c','#c6954d','#ffeeca','#fff9dd']);
      circle(c,x,y+1,r+4,g,'#ae6d2d',1.2);
      const enamel=radial(c,x+r*.15,y+r*.27,r*1.23,red?
        ['#ec5935','#bb2415','#851508','#47070a']:['#45495a','#252329','#17151c','#060506']);
      circle(c,x,y,r,enamel,red?'#6a1d0b':'#24190d',1.5);
      circle(c,x-r*.34,y-r*.41,r*.17,'#fff2d490');
      c.beginPath();c.arc(x,y,r*.76,.57,2.1);paint(c,null,'#ffe5c562',2.6);
    }
  });
  faceMaps.set(number,tex);return tex;
}

// Columns of the oriented die. Signed axis numbers encode each face's local U, V and normal.
const sides = [[1,2,3],[1,-3,2],[-3,2,1],[3,2,-1],[1,3,-2],[-1,2,-3]];
function basisVector(mat,i) {
  const k=Math.abs(i)-1,d=Math.sign(i);return [d*mat[k],d*mat[k+3],d*mat[k+6]];
}
function hull(points){
  points.sort((a,b)=>a.x-b.x||a.y-b.y);
  const result=[];
  for(let pass=0;pass<2;pass++){
    const first=result.length;
    for (const p of points){
      while(result.length-first>=2){
        const a=result.at(-2),b=result.at(-1);
        if ((b.x-a.x)*(p.y-a.y)-(p.x-a.x)*(b.y-a.y)>0)break;
        result.pop();
      }
      result.push(p);
    }
    result.pop();points.reverse();
  }
  return result;
}
const ring=Array.from({length:22},(_,i)=>[Math.cos(i*TAU/22),Math.sin(i*TAU/22)]);

export function drawShadow(c,cam,d,size,selected=false){
  const p=project(cam,d.x,d.y),s=size*p.ratio;
  const dist=d.lift/size+(selected?.16:0);
  c.save();
  c.translate(p.x+s*(.075+dist*.24),p.y+s*(.115+dist*.29));
  c.scale(s*(1+dist*.29),s*(1+dist*.16));
  c.globalAlpha=1/(1+dist*.81);
  c.fillStyle=radial(c,0,0,.88,['#0f0301ec','#120500b8','#1608035c','#13060600']);
  c.fillRect(-1,-1,2,2);
  c.rotate(Math.atan2(d.basis[3],d.basis[0]));
  rounded(c,.93,.94,.19);paint(c,'rgba(20,7,4,'+(.46/(1+dist*8))+')');
  c.restore();
}

export function drawDie(c,cam,d,size,selected=false){
  const {x,y,basis:b}=d;
  const z=d.z+(selected?size*.07:0);
  const center=project(cam,x,y,z), S=size*center.ratio;
  const body=[],a=size*.325;
  for(const i of [-a,a])for(const j of [-a,a])for(const k of [-a,a]){
    const pt=project(cam,x+b[0]*i+b[1]*j+b[2]*k,y+b[3]*i+b[4]*j+b[5]*k,z+b[6]*i+b[7]*j+b[8]*k);
    const r=size*.175*pt.ratio;
    for(const [u,v] of ring)body.push({x:pt.x+r*u,y:pt.y+r*v});
  }
  const outline=hull(body);
  c.save();
  c.beginPath();
  for(const pt of outline)c.lineTo(pt.x,pt.y);
  c.closePath();
  const bevel=gradient(c,center.x-S*.32,center.y-S*.66,center.x+S*.32,center.y+S*.66,
    ['#b87734','#fff5c6','#f7bd61','#fee4a5','#e8a74f','#995320','#4d210c']);
  paint(c,bevel,'#451e09bb',Math.max(.6,S*.014));c.clip();
  for(let i=0;i<6;i++){
    const side=sides[i],n=basisVector(b,side[2]);
    const r=size/2,wx=x+n[0]*r,wy=y+n[1]*r,wz=z+n[2]*r;
    const eye=cam.height-wz;
    const front=n[2]+(cam.x-wx)/eye*n[0]+((cam.y-wy)+cam.height*(cam.tilt??.145))/eye*n[1];
    if(front<=.006)continue;
    const u=basisVector(b,side[0]),v=basisVector(b,side[1]);
    const p=project(cam,wx,wy,wz);
    const f=size*.936*p.ratio/200;
    const ax=(p.x-cam.w*.5)/cam.f,ay=(p.y-cam.h*.5)/cam.f-(cam.tilt??.145);
    c.save();
    c.transform((u[0]+ax*u[2])*f,(u[1]+ay*u[2])*f,(v[0]+ax*v[2])*f,(v[1]+ay*v[2])*f,p.x,p.y);
    c.drawImage(faceTexture(i+1),-100,-100,200,200);
    const light=clamp(.83*n[2]-.36*n[0]-.43*n[1]);
    rounded(c,200,200,36);paint(c,'rgba(43,14,3,'+(.60*clamp(1-light/.86))+')');
    if(light>.89) {
      rounded(c,200,200,36);paint(c,'rgba(255,249,213,'+((light-.89)*2.1)+')');
    }
    c.restore();
  }
  c.restore();
  return {x:center.x,y:center.y,w:S};
}
