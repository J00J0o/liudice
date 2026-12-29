import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {api,action,startTestApp,SseClient} from './helpers.js';
import {createTable,normalizeRoomCode} from '../public/js/engine.js';
import {bestSelection} from '../public/js/scoring.js';
const python=process.platform==='win32'?'python':'python3';
const pythonOK=spawnSync(python,['--version'],{timeout:1500}).status===0;
const who=p=>({roomCode:p.roomCode,token:p.token});
test('四位码保留前导零，可输入全角数字，同码不会覆盖已建房间',()=>{
 const t=createTable({assignedCode:'0007'});
 try{
   const host=t.handleCreate({autoName:true});
   assert.equal(host.roomCode,'0007');
   assert.equal(normalizeRoomCode(' ０００７ '),'0007');
   assert.equal(t.handleJoin({roomCode:'０００７',autoName:true}).state.players.length,2);
   for(const roomCode of ['007','abc4',7,'00700','9e03','1-23'])
     assert.throws(()=>t.handleJoin({roomCode,autoName:true}),{code:'INVALID_ROOM_CODE'});
   assert.throws(()=>t.handleCreate({autoName:true}),{code:'ROOM_LIMIT'});
   assert.equal(t.handleRejoin(who(host)).state.players.length,2);
 } finally{ t.dispose(); }
});
test('每个连接限制误输频率，创建和加入各自独立',async t=>{
 const {baseUrl}=await startTestApp(t,{joinRate:2,assignedCode:'0999'});
 for(let i=0;i<2;i++)assert.equal((await api(baseUrl,'/api/join',{roomCode:'0001',autoName:true})).status,404);
 assert.equal((await api(baseUrl,'/api/join',{roomCode:'0001',autoName:true})).status,429);
 assert.equal((await api(baseUrl,'/api/create',{autoName:true})).json.roomCode,'0999');
});
async function openPython(t){
 const file=fileURLToPath(new URL('../phone/Lan.py',import.meta.url));
 const service=spawn(python,['-B','-u',file,'--loopback','--port','0','--no-browser'],{stdio:['ignore','pipe','pipe']});
 let log='',timer;
 service.stderr.on('data',d=>log+=d);
 t.after(async()=>{clearTimeout(timer);if(service.exitCode===null&&service.signalCode===null){service.kill();await once(service,'exit');}assert.equal(log,'');});
 const baseUrl=await new Promise((resolve,reject)=>{
   let out='';
   timer=setTimeout(()=>reject(Error('No local server '+log)),5000);
   service.once('error',reject);
   service.once('exit',()=>reject(Error(log)));
   service.stdout.on('data',d=>{
     out+=d;const match=out.match(/Local: (http:\/\/127\.0\.0\.1:\d+)\//);
     if(match){clearTimeout(timer);resolve(match[1]);}
   });
 });
 return {baseUrl};
}
for(const mobile of [false,true])test((mobile?'手机 Python':'网址 Node')+' · 10 人入座、同步掷骰、刷新恢复、房主让位与离开',
 {skip:mobile&&!pythonOK?'需要本机 Python 3':false,timeout:28000},async t=>{
  const {baseUrl:u}=mobile?await openPython(t):await startTestApp(t);
  const page=await api(u,'/');
  assert.equal(page.status,200);
  if(mobile){
    const html=readFileSync(new URL('../play.html',import.meta.url),'utf8');
    assert.equal(page.text,html.replace('<html data-standalone ','<html '));
    assert.equal((await api(u,'/phone/Lan.py')).status,404);
  }
  assert.deepEqual((await api(u,'/api/local-addresses')).json.origins,[]);
  const host=(await api(u,'/api/create',{autoName:true,targetScore:2000})).json;
  assert.equal(host.ok,true);
  assert.match(host.roomCode,/^\d{4}$/);
  assert.equal((await api(u,'/api/stream')).status,404);
  assert.equal((await api(u,'/api/stream',{roomCode:host.roomCode,token:'wrong'})).status,403);
  const originCheck=await fetch(u+'/api/join',{method:'POST',headers:{Origin:'https://unrelated.invalid','Content-Type':'application/json'},body:'{}'});
  assert.equal(originCheck.status,403);
  const seats=[host],streams=[];
  try{
    const hs=await new SseClient(u,host).connect();
    streams.push(hs);
    for(let i=1;i<10;i++){
      const seat=(await api(u,'/api/join',{autoName:true,roomCode:host.roomCode})).json;
      assert.equal(seat.ok,true);
      seats.push(seat);
      streams.push(await new SseClient(u,seat).connect());
    }
    const lobby=await hs.waitForState(s=>s.players.length===10&&s.players.every(p=>p.online));
    assert.equal(new Set(lobby.players.map(p=>p.name)).size,10);
    assert.equal((await api(u,'/api/join',{autoName:true,roomCode:host.roomCode})).json.code,'FULL');
    for(const s of seats)assert.ok(!JSON.stringify(lobby).includes(s.token));
    assert.equal((await action(u,seats[1],{type:'start'})).status,403);
    const state=(await action(u,host,{type:'start'})).json.state;
    const turn=seats.find(p=>p.playerId===state.currentPlayerId);
    const waiting=seats.find(p=>p!==turn);
    assert.equal((await action(u,waiting,{type:'roll'})).json.code,'NOT_YOUR_TURN');
    const roll=(await action(u,turn,{type:'roll'})).json.state;
    assert.match(roll.rollSeed,/^[0-9a-f]{16}$/);
    const faces=roll.bust?.roll||roll.currentRoll;
    assert.equal(faces.length,6);
    await Promise.all(streams.map(async stream=>{
      const shared=await stream.waitForState(s=>s.rollSeq===roll.rollSeq);
      assert.deepEqual(shared.bust?.roll||shared.currentRoll,faces);
      assert.equal(shared.rollSeed,roll.rollSeed);
    }));
    const restored=(await api(u,'/api/rejoin',who(turn))).json;
    assert.equal(restored.playerId,turn.playerId);
    assert.equal(restored.state.rollSeed,roll.rollSeed);
    if(roll.phase==='select'){
      assert.equal((await action(u,turn,{type:'keep',indices:[0,0]})).json.code,'BAD_SELECTION');
      const pick=bestSelection(faces);
      const bank=(await action(u,turn,{type:'keep',then:'bank',indices:pick.indices})).json.state;
      assert.equal(bank.players.find(p=>p.id===turn.playerId).score,pick.score);
      assert.notEqual(bank.currentPlayerId,turn.playerId);
    }else assert.equal(bestSelection(faces).score,0);
    const kicked=seats.at(-1);
    assert.equal((await action(u,host,{type:'kick',playerId:kicked.playerId})).json.ok,true);
    await streams.at(-1).waitForEvent(e=>e.event==='kicked');
    assert.equal((await api(u,'/api/rejoin',who(kicked))).status,403);
    await api(u,'/api/leave',who(host));
    const after=await streams[1].waitForState(s=>s.players.length===8&&s.hostId===seats[1].playerId);
    assert.ok(after.players[0].isHost);
    for(const seat of seats.slice(1,-1))await api(u,'/api/leave',who(seat));
    assert.equal((await api(u,'/api/health')).json.rooms,0);
  }finally{await Promise.all(streams.map(s=>s.close()));}
});
