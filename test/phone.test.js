import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createTable} from '../public/js/engine.js';
import {PhoneTable} from '../public/js/peer.js';
import {readSignal,packSignal,gather} from '../public/js/signal.js';
import {qrMark} from '../public/js/qr.js';
import {decodeQR} from '../public/js/decoder.js';
const venue='0001112223334445',key='112233445566';
const example='a=candidate:1 1 udp 2122260223 c2bd5574-acf1-4d2d-afc4-8323abcd3333.local 54001 typ host generation 0';
function offer(candidate=example){
  const fingerprint=Array.from({length:32},(_,i)=>i.toString(16).toUpperCase().padStart(2,'0')).join(':');
  return {type:'offer',sdp:['v=0','o=- 33891402708654685 2 IN IP4 127.0.0.1','s=-','t=0 0','a=group:BUNDLE 0',
    'a=extmap-allow-mixed','a=msid-semantic: WMS','m=application 9 UDP/DTLS/SCTP webrtc-datachannel',
    'c=IN IP4 0.0.0.0','a=ice-ufrag:desk','a=ice-pwd:local-room-test-only-1234','a=ice-options:trickle',
    'a=fingerprint:sha-256 '+fingerprint,'a=setup:actpass','a=mid:0','a=sctp-port:5000','a=max-message-size:262144',
    candidate,'a=end-of-candidates',''].filter(Boolean).join('\r\n')+'\r\n'};
}
test('手机邀请可在浏览器间往返，保留本地候选和原始安全参数',()=>{
  for(const address of ['192.168.1.15','10.24.3.14','172.31.200.10','169.254.7.1','fd00::12','name.local']){
    const initial=offer(example.replace(/\S+\.local/,address));
    const encoded=packSignal(initial,venue,key);
    const entry=readSignal(encoded,'offer');
    assert.equal(entry.desk,venue);assert.equal(entry.key,key);
    assert.deepEqual(entry.description,initial);
    assert.throws(()=>readSignal(encoded,'answer'));
  }
  assert.throws(()=>packSignal(offer(example.replace(/\S+\.local/,'203.0.113.1')),venue,key));
  assert.throws(()=>packSignal(offer(example.replace('typ host','typ relay')),venue,key));
  assert.throws(()=>readSignal('https://example.invalid','offer'));
  assert.throws(()=>packSignal(offer('m=audio 9 RTP/AVP 0\r\n'+example),venue,key));
});
test('只提供事件候选的浏览器也能配对',async()=>{
  const pc=Object.assign(new EventTarget(),{
    iceGatheringState:'new',signalingState:'stable',
    async createOffer(){return offer('');},
    async setLocalDescription(desc){
      this.localDescription=desc;
      const event=new Event('icecandidate');
      event.candidate={candidate:example.slice(2)};
      this.dispatchEvent(event);
      this.iceGatheringState='complete';
      this.dispatchEvent(new Event('icegatheringstatechange'));
    }
  });
  const desc=await gather(pc,true);
  assert.ok(desc.sdp.includes(example));
  assert.ok(readSignal(packSignal(desc,venue,key),'offer').description.sdp.includes(example));
});
test('邀请二维码由包内解码器识别，无网络请求',()=>{
  const code=packSignal(offer(),venue,key);
  const svg=qrMark(code);
  const w=+svg.match(/viewBox="0 0 (\d+) /)[1]*6;
  const rgba=new Uint8ClampedArray(w*w*4).fill(255);
  for(const [,x,y] of svg.matchAll(/M(\d+) (\d+)h1v1h-1z/g)){
    for(let j=0;j<6;j++)for(let k=0;k<6;k++){
      const addr=((+y*6+j)*w+(+x*6+k))*4;
      rgba.fill(0,addr,addr+3);
    }
  }
  assert.equal(decodeQR(rgba,w,w).data,code);
});
test('手机房主与九名玩家，手选计分、座位恢复及满员限制',t=>{
  const events=[];
  const table=createTable({direct:true,publish:s=>events.push(s),rng:()=>0.01});
  t.after(()=>table.dispose());
  const owner=table.handleCreate({name:'黑岩',targetScore:2000});
  const roomCode=owner.roomCode;
  const seats=[owner];
  for(let k=1;k<10;k++)seats.push(table.handleJoin({roomCode,name:'西风'+k}));
  assert.throws(()=>table.handleJoin({roomCode,name:'第11人'}),/房间已满/);
  const action=(user,type,opt={})=>table.handleActionRequest({roomCode,token:user.token,type,...opt}).state;
  assert.throws(()=>action(seats[1],'start'),/房主/);
  const first=action(owner,'start');
  const active=seats.find(v=>v.playerId===first.currentPlayerId);
  const roll=action(active,'roll');
  assert.deepEqual(roll.currentRoll,[1,1,1,1,1,1]);
  const bank=action(active,'keep',{indices:[0],then:'bank'});
  assert.equal(bank.players.find(p=>p.id===active.playerId).score,100);
  const room=table.rooms.get(roomCode);
  table.setPresent(room,active.playerId,false);
  table.setPresent(room,active.playerId,true);
  const after=table.handleRejoin({roomCode,token:active.token}).state;
  assert.equal(after.players.find(p=>p.id===active.playerId).score,100);
  assert.ok(events.every(e=>e.players.every(p=>p.online===true||p.online===false)&&!JSON.stringify(e).includes(owner.token)));
  assert.ok(events.every(e=>e.log.length<=4));
});
test('过期回执不能复用到新座位',async()=>{
  const table=new PhoneTable({});
  table.desk=venue;table.pending={key:'eeeeeeaaaaaa'};
  await assert.rejects(table.confirm(packSignal({...offer(),type:'answer'},venue,key)),/另一张邀请/);
});
test('正式版手动选骰，独立文件不加载远程资源',()=>{
  const app=fs.readFileSync(new URL('../public/js/app.js',import.meta.url),'utf8');
  const html=fs.readFileSync(new URL('../play.html',import.meta.url),'utf8');
  assert.doesNotMatch(app,/auto-pick|autoPickScoringDice|最优组合|看最后一搏|一键试玩/);
  assert.match(app,/data-action="toggle-die"/);
  assert.doesNotMatch(app,/data-screen="practice"/);
  assert.match(app,/#practice/);
  assert.match(app,/choice\('host','create','创建房间'/);
  assert.match(app,/choice\('guest','scan','加入房间'/);
  assert.doesNotMatch(app,/粘贴朋友分享的网址/);
  assert.match(app,/class="server-hall"/);
  assert.match(html,/同机双人/);assert.match(html,/创建房间/);assert.match(html,/加入房间/);
  assert.match(html,/不用先填网址/);
  assert.doesNotMatch(html,/data:video\/mp4|<script[^>]* src=|<link[^>]+href="https?:\/\//i);
  assert.doesNotMatch(html,/["\'](?:stun|turn):/i);
});
