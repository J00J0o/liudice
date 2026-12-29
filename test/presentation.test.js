import test from 'node:test';
import assert from 'node:assert/strict';
import {metrics,makePlan,arrange,sample,project,recoil,rollTime,LAST,MULTI} from '../public/js/motion.js';
import {startLocal,localAction} from '../public/js/passplay.js';
import {lanOrigins,localBrowser} from '../lan.js';
import {qrMark} from '../public/js/qr.js';
import {createRng} from './helpers.js';

const sizes=[[258,160],[300,193],[322,185],[340,302],[355,289],[370,328],[392,346],[507,249],[720,428],[823,460]];
test('普通投掷保持完整视角，先散落，后按点数升序排列，重号保留原始下标',()=>{
  const faces=[5,1,2,1,5,1];
  const order=arrange(faces);
  assert.deepEqual(order.map(n=>n.index),[1,3,5,2,0,4]);
  assert.deepEqual(faces,[5,1,2,1,5,1]);
  for(const [w,h] of sizes){
    const m=metrics(w,h);
    for(let n=2;n<=6;n++){
      const input=faces.slice(0,n);
      const plan=makePlan(m,input,'A378-24');
      assert.ok(plan.total<2000);
      assert.ok(plan.total===rollTime(n));
      const land=sample(plan,MULTI.land);
      assert.deepEqual(land,sample(plan,MULTI.gather));
      assert.notDeepEqual(land,sample(makePlan(m,input,'A378-25'),MULTI.land));
      for(const t of [0,280,MULTI.land,MULTI.gather+25,rollTime(n)]){
        const {cam}=sample(plan,t);
        assert.equal(cam.height,cam.f);
        assert.equal(cam.x,0);
        assert.equal(cam.y,0);
      }
      const {dice,cam}=sample(plan,plan.total);
      const rows=dice.sort((a,b)=>a.y-b.y||a.x-b.x);
      assert.deepEqual(rows.map(d=>d.index),arrange(input).map(d=>d.index));
      for(let i=0;i<rows.length;i++){
        const a=rows[i],p=project(cam,a.x,a.y,a.z);
        assert.ok(Math.min(p.x,w-p.x,p.y,h-p.y)>Math.max(22,m.size*.5));
        if(i&&a.y===rows[i-1].y)assert.ok(a.x-rows[i-1].x>=43.99);
      }
    }
  }
});

test('最后一骰从远景逐步推进，整个滚动过程中立方体的八个顶点都在镜头内',()=>{
  for(const [w,h] of sizes){
    const m=metrics(w,h),half=m.size/2;
    for(let k=0;k<18;k++){
      const plan=makePlan(m,[1+k%6],'TST-'+k);
      assert.ok(plan.total>rollTime(6)+900);
      let lens=m.f;
      for(let ms=0;ms<=LAST.stop;ms+=20){
        const {cam,dice:[d]}=sample(plan,ms),b=d.basis;
        assert.ok(cam.height<=lens);
        if(ms<=LAST.wide)assert.deepEqual([cam.height,cam.x,cam.y],[cam.f,0,0]);
        lens=cam.height;
        for(const i of [-half,half])for(const j of [-half,half])for(const l of [-half,half]){
          const p=project(cam,d.x+b[0]*i+b[1]*j+b[2]*l,d.y+b[3]*i+b[4]*j+b[5]*l,d.z+b[6]*i+b[7]*j+b[8]*l);
          assert.ok(p.x>=0&&p.x<=w&&p.y>=0&&p.y<=h,`${w}x${h} ${k} ${ms} ms (${p.x},${p.y})`);
        }
      }
      const {cam,dice:[die]}=sample(plan,LAST.stop);
      assert.ok(cam.f/cam.height>1.6);
      assert.ok(Math.abs(project(cam,die.x,die.y,die.z).x-w/2)<1);
      assert.deepEqual(sample(plan,LAST.stop),sample(plan,LAST.stop+1500));
      const norm=[die.basis[8],die.basis[7],die.basis[6],-die.basis[6],-die.basis[7],-die.basis[8]];
      assert.ok(norm[die.face-1]>.999);
    }
  }
});

test('同机双人和联机共用计分，五颗计分后投一颗，结算、空掷、连击及再来一局',()=>{
  let s=startLocal(['红岩','银杉'],2000);
  const rng=createRng([5,1,2,1,5,1,5,5,1,2,1,5,1,2,1,2,3,4,5,6,1,1,1,1,1,1]);
  const move=(type,indices,then)=>s=localAction(s,{type,indices,then},rng);
  move('roll');
  assert.throws(()=>move('keep',[1,1],'roll'));
  assert.throws(()=>move('keep',[2],'roll'));
  move('keep',[0,1,3,4,5],'roll');
  assert.equal(s.turnScore,1100);
  assert.equal(s.diceRemaining,1);
  move('roll');move('keep',[0],'bank');
  assert.equal(s.players[0].score,1150);
  assert.equal(s.currentPlayerId,'seat1');
  move('roll');move('keep',[0,1,3,4,5],'roll');move('roll');
  assert.equal(s.phase,'bust');
  assert.equal(s.bust.lost,1100);
  move('pass');
  assert.equal(s.currentPlayerId,'seat0');
  move('roll');move('keep',[0,1,2,3,4,5],'roll');
  assert.equal(s.hotDice,true);
  assert.equal(s.diceRemaining,6);
  move('roll');move('keep',[0,1,2,3,4,5],'bank');
  assert.equal(s.state,'finished');
  assert.equal(s.winnerId,'seat0');
  move('rematch');
  assert.equal(s.state,'playing');
  assert.deepEqual(s.players.map(p=>p.score),[0,0]);
});

test('邀请只用本机提供的局域网地址，网卡不可读时仍可进入游戏',()=>{
  const interfaces=()=>({wifi:['10.1.2.3','127.0.0.1','192.168.0.5','10.1.2.3','203.0.113.5'].map(address=>({family:'IPv4',address}))});
  const all={address:'0.0.0.0',port:3000};
  const urls=lanOrigins(all,interfaces);
  assert.deepEqual(urls,['http://10.1.2.3:3000','http://192.168.0.5:3000']);
  assert.deepEqual(lanOrigins(all,()=>{throw Error('denied');}),[]);
  assert.deepEqual(lanOrigins({address:'127.0.0.1',port:3000},interfaces),[]);
  assert.match(qrMark(urls[1]+'/?room=FF5G'),/^<svg/);
  const request=(remoteAddress,host)=>({socket:{remoteAddress},headers:{host}});
  assert.ok(localBrowser(request('127.0.0.1','localhost:3000')));
  assert.ok(!localBrowser(request('192.168.0.5','localhost:3000')));
  assert.ok(!localBrowser(request('127.0.0.1','remote.test')));
});

test('最后一搏快速出手、砸盘、撞边回弹，碰撞声和短促回震跟随接触时刻',()=>{
  const m=metrics(370,328),plan=makePlan(m,[5],'saloon-7');
  const at=t=>sample(plan,t).dice[0],a=at(0),b=at(135);
  assert.ok(Math.hypot(b.x-a.x,b.y-a.y)>100);
  const floor=plan.contacts.find(c=>c.kind==='floor');
  const rail=plan.contacts.find(c=>c.kind==='rail');
  assert.ok(floor.t<LAST.wide*.37&&floor.t<rail.t&&rail.t<LAST.wide);
  assert.equal(at(floor.t).lift,0);
  // With 3D contact the first rail is allowed to interrupt a low bounce.
  assert.ok(at(rail.t).lift>=0);
  assert.ok(plan.contacts.some(c=>c.kind==='roll'&&c.t>floor.t));
  assert.ok(plan.dice[0].path[floor.step].vz>0);
  assert.ok(at(rail.t-5).vy<0&&at(rail.t+5).vy>0);
  for(const c of [floor,rail]){
    assert.ok(plan.cues.some(q=>q.kind===c.kind&&q.t===c.t));
    assert.ok(Math.abs(recoil(plan,c.t+12).y)>1);
  }
  for(const ms of [0,100,LAST.wide,LAST.stop]){
    assert.deepEqual(recoil(plan,ms),{x:0,y:0});
  }
});

test('多骰错峰落地、相撞和反弹，重复采样及低帧率不会改变运动结果',()=>{
  const faces=[5,1,2,1,5,1],m=metrics(370,328);
  const p=makePlan(m,faces,'saloon-7'),copy=makePlan(m,faces,'saloon-7');
  const hits=p.contacts.filter(c=>c.kind==='floor');
  assert.equal(new Set(hits.map(c=>c.i)).size,6);
  assert.ok(new Set(hits.map(c=>c.k)).size>=3);
  for(const k of ['knock','rail'])assert.ok(p.contacts.some(c=>c.kind===k));
  for(const cue of p.cues.filter(c=>['floor','rail','knock'].includes(c.kind))){
    assert.ok(p.contacts.some(c=>c.t===cue.t&&c.kind===cue.kind));
  }
  for(let t=0;t<=MULTI.land;t+=8)sample(p,t);
  assert.deepEqual(sample(p,392),sample(copy,392));
  assert.deepEqual(p.cues,copy.cues);
  for(const [w,h] of sizes){
    const m=metrics(w,h);
    for(let key=0;key<10;key++){
      const plan=makePlan(m,faces,'cast-'+key);
      for(let t=0;t<=MULTI.land;t+=8){
        const {x,y}=recoil(plan,t);
        assert.ok(Math.max(Math.abs(x),Math.abs(y))<=2.25);
      }
      const {dice}=sample(plan,MULTI.land);
      for(const d of dice)for(const e of dice)if(d.index<e.index){
        // Two flush faces may really touch. Test the support of the rounded
        // squares on axes from BOTH cubes instead of requiring an artificial gap.
        const axes=[d,e].flatMap(body=>[0,1,2].filter(i=>Math.abs(body.basis[6+i])<.5).map(i=>[body.basis[i],body.basis[3+i]]));
        const support=(v,x,y)=>.175+.325*[0,1,2].reduce((a,i)=>a+Math.abs(v.basis[i]*x+v.basis[i+3]*y),0);
        const separation=Math.max(...axes.map(([x,y])=>Math.abs((e.x-d.x)*x+(e.y-d.y)*y)/m.size-support(d,x,y)-support(e,x,y)));
        // Rounded corner/corner intersections also have a separating diagonal.
        assert.ok(separation>-.116);
        assert.ok(Math.hypot(e.x-d.x,e.y-d.y)>=m.size*.993);
      }
      assert.deepEqual(recoil(plan,MULTI.land),{x:0,y:0});
    }
  }
});
