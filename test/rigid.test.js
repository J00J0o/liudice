import test from "node:test";
import assert from "node:assert/strict";
import {simulate,HZ,GRAVITY,WALL_X,WALL_Y,rotationAt} from '../public/js/rigid.js';
import {generator,makePlan,metrics,sample,LAST,MULTI} from '../public/js/motion.js';
const near=(v,expected,eps=1e-7)=>assert.ok(Math.abs(v-expected)<eps,v+' ~ '+expected);
const faces=[2,4,3,5,5,1];
const K=b=>(b.vx*b.vx+b.vy*b.vy+b.vz*b.vz+(b.wx*b.wx+b.wy*b.wy+b.wz*b.wz)/6.42)*.5+(b.z-.5)*GRAVITY;
test('自由落体、四元数归一化、盘边及地板几何约束和机械能',()=>{
  for(let n=1;n<=6;n++){
    for(let i=0;i<6;i++){
      const {bodies,steps}=simulate(generator('lab-'+i),n);
      let energy=bodies.reduce((s,b)=>s+K(b.frames[0]),0);
      for(let j=0;j<=steps;j++){
        let sum=0;
        for(const {frames} of bodies){
          const a=frames[j],q=a.q;
          near(Math.hypot(...q),1);
          if(j===1)near(a.vz-frames[0].vz,-GRAVITY/HZ);
          const m=rotationAt(q,q,0);
          const support=i=>.175+.325*(Math.abs(m[i])+Math.abs(m[i+1])+Math.abs(m[i+2]));
          assert.ok(Math.abs(a.x)+support(0)<=WALL_X+.000001);
          assert.ok(Math.abs(a.y)+support(3)<=WALL_Y+.000001);
          assert.ok(a.z>=support(6)-.000001);
          sum+=K(a);
        }
        assert.ok(sum<=energy*1.001);
      }
    }
  }
});
test('空中斜撞交换动量，接触点产生额外旋转',()=>{
  let verified=0;
  for(let a=0;a<25;a++){
    const p=simulate(generator('contact-'+a),2);
    const first=p.contacts.find(c=>c.kind==='knock');
    if(!first)continue;
    const k=first.k,[u,v]=p.bodies.map(b=>b.frames);
    if([u[k],v[k]].some(b=>b.z<.8||Math.abs(b.x)>WALL_X-.8||Math.abs(b.y)>WALL_Y-.8))continue;
    for(const f of ['vx','vy'])near(u[k][f]+v[k][f],.99965*(u[k-1][f]+v[k-1][f]));
    near(u[k].vz+v[k].vz,u[k-1].vz+v[k-1].vz-2*GRAVITY/HZ);
    assert.ok(['wx','wy','wz'].some(k1=>Math.abs(u[k][k1]-u[k-1][k1]*.9985)>.02));
    assert.ok(K(u[k])+K(v[k])<K(u[k-1])+K(v[k-1]));
    verified++;
  }
  assert.ok(verified>0);
});
test('同一局的不同屏幕复现相同碰撞，改变点数不会改变物理轨迹',()=>{
  const m=metrics(370,268);
  for(const n of [1,2,6]){
    const key='shared-'+n,p=makePlan(m,faces.slice(0,n),key);
    const diff=makePlan(m,faces.slice(0,n),key+'a');
    const r=makePlan(metrics(735,340),Array(n).fill(6),key);
    assert.notDeepEqual(p.dice[0].path.at(-1),diff.dice[0].path.at(-1));
    for(let i=0;i<n;i++)assert.deepEqual(p.dice[i].path,r.dice[i].path);
    const impacts=plan=>plan.contacts.map(c=>[c.t,c.i,c.j,c.kind,c.impulse]);
    assert.deepEqual(impacts(p),impacts(r));
    const end=n===1?LAST.stop:MULTI.land;
    const top=m=>[m[8],m[7],m[6],-m[6],-m[7],-m[8]];
    for(const t of [end-3,end]){
      for(const d of sample(p,t).dice)assert.ok(top(d.basis)[d.face-1]>.999);
      for(const d of sample(r,t).dice)assert.ok(top(d.basis)[5]>.999);
    }
  }
});
test('相同点数也有不同初速、落点、转轴和碰撞次数',()=>{
  const samples=Array.from({length:64},(_,i)=>makePlan(metrics(310,248),[5],'dice-'+i));
  for(const f of [p=>p.dice[0].path[0].vx,p=>p.dice[0].path[0].wx,p=>p.dice[0].path.at(-1).y]){
    assert.equal(new Set(samples.map(f)).size,64);
  }
  assert.ok(new Set(samples.map(p=>p.contacts.length)).size>=5);
  assert.ok(samples.some(p=>p.dice[0].path.at(-1).x>1));
  assert.ok(samples.some(p=>p.dice[0].path.at(-1).x< -1));
});
