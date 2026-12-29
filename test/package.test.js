import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {computeThrow,makePlan,metrics} from '../public/js/motion.js';
import {startTestApp} from './helpers.js';

test('单文件的计算线程和网页版复算一致，离线文件不引用外部脚本',()=>{
 const raw=readFileSync(new URL('../play.html',import.meta.url),'utf8');
 const js=raw.match(/<script id="dice-worker" type="text\/plain">([\s\S]+?)<\/script>/)[1];
 assert.doesNotMatch(raw,/<script\s+[^>]*src=|rel="modulepreload"|import\('\.\/decoder\.js'\)/);
 const out=[];
 const self={postMessage:data=>out.push(structuredClone(data))};
 vm.runInNewContext(js,{self},{timeout:1000});
 for(const n of [6,1,4]){
   const key='worker-'+n;
   self.onmessage({data:{id:n,key,n}});
   const {run,id}=out.pop();
   assert.equal(id,n);
   const desktop=computeThrow(n,key);
   assert.deepEqual(run.contacts,desktop.contacts);
   assert.deepEqual(run.bodies.map(b=>b.frames),desktop.bodies.map(b=>b.frames));
 }
});
test('六骰来自各个方位，不会固定靠一条盘边或聚成一团',()=>{
 const m=metrics(370,270),x=[],y=[];
 let oneSide=0;
 for(let i=0;i<120;i++){
   const p=makePlan(m,[1,2,3,4,5,6],'toss-lab'+i);
   const rest=p.dice.map(d=>d.path.at(-1));
   assert.ok(p.settled);
   if(['x','y'].some(prop=>[-1,1].some(sign=>rest.every(d=>d[prop]*sign<0))))oneSide++;
   for(const d of rest){x.push(d.x);y.push(d.y);}
 }
 for(const axis of [x,y]){
   const freq=axis.filter(v=>v>0).length/axis.length;
   assert.ok(freq>.38&&freq<.62);
 }
 assert.ok(oneSide<60);
});
test('已压缩的联机首屏可重新验证缓存，扫码模块按需加载',async t=>{
 const {baseUrl}=await startTestApp(t);
 const r=await fetch(baseUrl+'/js/app.js',{headers:{'Accept-Encoding':'gzip'}});
 assert.equal(r.headers.get('content-encoding'),'gzip');
 const etag=r.headers.get('etag');
 const bytes=Number(r.headers.get('content-length'));
 const app=await r.text();
 assert.equal(app,readFileSync(new URL('../public/js/app.js',import.meta.url),'utf8'));
 assert.ok(bytes<32000);
 const check=await fetch(baseUrl+'/js/app.js',{headers:{'Accept-Encoding':'gzip','If-None-Match':etag}});
 assert.equal(check.status,304);
 const raw=await fetch(baseUrl+'/js/app.js',{headers:{'Accept-Encoding':'gzip;q=0'}});
 assert.equal(raw.headers.get('content-encoding'),null);
 assert.equal(await raw.text(),app);
 const scanner=await (await fetch(baseUrl+'/js/scanner.js')).text();
 assert.doesNotMatch(scanner,/^import .+decoder\.js/m);
 assert.match(scanner,/await import\('\.\/decoder\.js'\)/);
});

