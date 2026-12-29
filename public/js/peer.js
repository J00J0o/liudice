import {createTable, randomKey, validateName} from './engine.js';
import {packSignal,readSignal,canConnect,newPeer,gather} from './signal.js';

// Each channel is bound to the seat issued by this host. A client can never
// name a different actor or submit a score, random roll or game snapshot.
const joinTimeout=180000;
const cutState=s=>({...s,log:(s.log||[]).slice(-4)});
const roomCopy=s=>JSON.parse(JSON.stringify(cutState(s)));
function validatePublic(s){
  if(!s||!Array.isArray(s.players)||s.players.length>10||!s.players.length||
    !s.players.every(p=>typeof p.name==='string'&&p.name.length<=32&&/^[0-9a-f]{8}$/.test(p.id)&&Number.isFinite(p.score))||
    !/^[A-Z0-9]{4}$/.test(s.roomCode)||!Number.isInteger(s.version)||
    !['lobby','playing','finished'].includes(s.state)||!Number.isInteger(s.diceRemaining)||s.diceRemaining<0||s.diceRemaining>6||
    !Array.isArray(s.log)||!s.limits||s.limits.maxPlayers!==10)throw Error('对方版本不一致，请使用同一版游戏');
  for(const faces of [s.currentRoll,s.bust?.roll||[]]){
    if(!Array.isArray(faces)||faces.length>6||!faces.every(n=>Number.isInteger(n)&&n>=1&&n<=6))throw Error('骰子数据异常');
  }
  return s;
}
function wire(dc,message){
  if(!dc||dc.readyState!=='open'||dc.bufferedAmount>192*1024)return false;
  try{dc.send(JSON.stringify(message));return true;}catch{return false;}
}
function closeLink(link){
  if(!link||link.closed)return;
  link.closed=true;
  clearTimeout(link.expiry);clearTimeout(link.lost);
  try{link.dc?.close();}catch{}
  try{link.pc.close();}catch{}
}
export class PhoneTable {
  constructor(ui){
    this.ui=ui;
    this.members=new Map();
    this.requests=new Map();
    this.clock=0;
    this.pending=null;
    this.closed=false;
    this.isHost=false;
    this.active=null;
  }
  host(name,targetScore){
    const problem=canConnect();
    if(problem)throw Error(problem);
    this.isHost=true;
    this.desk=randomKey(8);
    this.core=createTable({direct:true,publish:state=>this.broadcast(state)});
    const owner=this.core.handleCreate({name,targetScore});
    this.room=this.core.rooms.get(owner.roomCode);
    this.owner=owner.playerId;
    this.secret=owner.token;
    return {...owner,state:roomCopy(owner.state)};
  }
  broadcast(state){
    if(!this.room||this.closed)return;
    const snapshot=roomCopy(state);
    for(const [id,link] of this.members){
      if(!snapshot.players.some(p=>p.id===id)){
        this.members.delete(id);
        wire(link.dc,{k:'bye',why:'座位已移除'});
        setTimeout(()=>closeLink(link),140);
      }else wire(link.dc,{k:'state',state:snapshot});
    }
    queueMicrotask(()=>{if(!this.closed)this.ui.state(snapshot);});
  }
  cancelPair(){
    const pending=this.pending;
    this.pending=null;
    closeLink(pending);
  }
  abortPair(link,message){
    if(link!==this.pending||this.closed)return;
    this.cancelPair();
    this.ui.fail(message);
  }
  monitor(link){
    const pc=link.pc;
    link.expiry=setTimeout(()=>this.abortPair(link,'邀请码已过期，请重新生成后配对。'),joinTimeout);
    const observe=()=>{
      if(link.closed||this.closed)return;
      const state=pc.connectionState||pc.iceConnectionState;
      if(state==='closed'||state==='failed'){
        this.lost(link);
      }else if(state==='disconnected'){
        if(!link.lost)link.lost=setTimeout(()=>this.lost(link),18000);
        if(this.active===link)this.ui.network(false);
      }else if(state==='connected'||state==='completed'){
        clearTimeout(link.lost);link.lost=null;
        if(this.active===link){
          this.ui.network(true);
          wire(link.dc,{k:'sync'});
        }
      }
    };
    pc.onconnectionstatechange=observe;
    pc.oniceconnectionstatechange=observe;
  }
  lost(link){
    if(link.closed||this.closed)return;
    if(this.pending===link)return this.abortPair(link,'直连未成功。确认同一 Wi-Fi、允许局域网访问，关闭访客网络隔离后重试。');
    closeLink(link);
    if(this.isHost&&this.members.get(link.id)===link){
      this.members.delete(link.id);
      this.core.setPresent(this.room,link.id,false);
      this.ui.missing(link.name);
    }else if(this.active===link){
      this.active=null;
      this.ui.exit('和房主的连接已中断。请让房主重新邀请，重新配对可恢复座位。',true);
    }
  }
  bind(link,dc){
    if(this.closed||link.closed||link.dc||dc.label!=='saloon3'){dc.close();return;}
    link.dc=dc;
    dc.onclose=()=>this.lost(link);
    dc.onerror=()=>this.lost(link);
    dc.onmessage=event=>{
      if(link.closed||this.closed)return;
      if(typeof event.data!=='string'||event.data.length>(this.isHost?2500:24000))return this.lost(link);
      try{
        const data=JSON.parse(event.data);
        if(!data||typeof data.k!=='string')throw Error('连接信息不完整');
        if(this.isHost)this.fromGuest(link,data);
        else this.fromHost(link,data);
      }catch{
        this.lost(link);
      }
    };
    if(!this.isHost){
      const hello=()=>{
        if(link.intro||link.closed||link!==this.pending)return;
        link.intro=true;
        wire(dc,{k:'hello',key:link.key,name:link.name,token:this.ui.seat(this.desk)?.token||''});
      };
      dc.onopen=hello;
      if(dc.readyState==='open')hello();
    }
  }
  async offer(){
    this.cancelPair();
    const pc=newPeer(),key=randomKey(6);
    const link=this.pending={pc,key};
    this.monitor(link);
    try{
      this.bind(link,pc.createDataChannel('saloon3',{ordered:true}));
      const desc=await gather(pc,true);
      if(this.pending!==link)return;
      return packSignal(desc,this.desk,key);
    }catch(err){
      if(this.pending===link){this.cancelPair();throw err;}
    }
  }
  async answer(code,name){
    const offer=readSignal(code,'offer');
    const clean=validateName(name);
    this.cancelPair();
    this.desk=offer.desk;
    const pc=newPeer();
    const link=this.pending={pc,key:offer.key,name:clean};
    this.monitor(link);
    pc.ondatachannel=e=>this.bind(link,e.channel);
    try{
      await pc.setRemoteDescription(offer.description);
      const desc=await gather(pc,false);
      if(link!==this.pending)return;
      return packSignal(desc,this.desk,link.key);
    }catch(err){
      if(this.pending===link){this.cancelPair();throw err;}
    }
  }
  async confirm(code){
    const answer=readSignal(code,'answer');
    const link=this.pending;
    if(!link||answer.desk!==this.desk||answer.key!==link.key)throw Error('这张回执属于另一张邀请，请让朋友扫当前二维码。');
    if(link.confirmed)throw Error('已经收到回执，正在等待直连');
    await link.pc.setRemoteDescription(answer.description);
    link.confirmed=true;
    clearTimeout(link.expiry);
    link.expiry=setTimeout(()=>this.abortPair(link,'连接超时。请确认两台手机在同一网络，互相可见，重试时使用新码。'),22000);
  }
  fromGuest(link,msg){
    if(this.pending===link){
      if(msg.k!=='hello'||msg.key!==link.key)return;
      let member;
      try{
        const before=this.room.players.find(p=>p.token===msg.token&&p.id!==this.owner);
        if(before&&this.members.has(before.id))throw Error('这个座位已经在线，请先离开旧连接');
        if(before){
          this.core.setPresent(this.room,before.id,true);
          member=this.core.handleRejoin({roomCode:this.room.code,token:before.token});
        }else{
          member=this.core.handleJoin({roomCode:this.room.code,name:msg.name});
        }
      }catch(e){
        wire(link.dc,{k:'reject',why:e.message});
        setTimeout(()=>this.abortPair(link,'对方未能入座。请换用不同昵称或确认对局状态后重新邀请。'),180);
        return;
      }
      this.pending=null;clearTimeout(link.expiry);
      link.id=member.playerId;link.token=member.token;
      link.name=this.room.players.find(p=>p.id===link.id).name;
      this.members.set(link.id,link);
      wire(link.dc,{k:'welcome',data:{...member,state:roomCopy(member.state)}});
      this.ui.joined(link.name);
      return;
    }
    if(!link.id||this.members.get(link.id)!==link)return;
    const auth={roomCode:this.room.code,token:link.token};
    if(msg.k==='leave'){
      this.members.delete(link.id);this.core.handleLeave(auth);
      closeLink(link);return;
    }
    if(msg.k==='sync'){
      wire(link.dc,{k:'state',state:cutState(this.core.publicState(this.room))});return;
    }
    if(msg.k!=='do'||!Number.isSafeInteger(msg.id)||msg.id<1||msg.id<=(link.seen||0))return;
    link.seen=msg.id;
    try{
      const {type,indices,then}=msg.action;
      if(!['roll','bank','keep'].includes(type))throw Error('只有房主能管理房间');
      if(msg.seq!==this.room.rollSeq||msg.ver>this.room.version||msg.turn!==this.room.turnIndex)throw Error('回合已变化，已同步最新牌桌');
      const {state}=this.core.handleActionRequest({...auth,type,indices,then});
      wire(link.dc,{k:'ack',id:msg.id,state:cutState(state)});
    }catch(e){
      wire(link.dc,{k:'ack',id:msg.id,error:e.message,code:e.code,state:cutState(this.core.publicState(this.room))});
    }
  }
  fromHost(link,msg){
    if(msg.k==='reject'&&this.pending===link)return this.abortPair(link,String(msg.why).slice(0,98));
    if(msg.k==='welcome'&&this.pending===link){
      const data=msg.data;
      validatePublic(data.state);
      if(!data.state.players.some(p=>p.id===data.playerId)||!/^[0-9a-f]{36}$/.test(data.token))throw Error('座位信息不完整');
      clearTimeout(link.expiry);this.pending=null;
      this.active=link;
      this.ui.ready(data);
      return;
    }
    if(this.active!==link)return;
    if(msg.k==='bye')return this.ui.exit(String(msg.why).slice(0,90),false);
    if(msg.k==='state'){this.ui.state(validatePublic(msg.state));return;}
    if(msg.k==='ack'){
      const slot=this.requests.get(msg.id);if(!slot)return;
      const state=validatePublic(msg.state);
      this.requests.delete(msg.id);clearTimeout(slot.timer);
      if(msg.error){
        this.ui.state(state);
        slot.reject(Object.assign(Error(String(msg.error).slice(0,96)),{code:msg.code}));return;
      }
      slot.resolve({state});
    }
  }
  async request(path,body,st){
    if(this.closed)throw Error('牌桌已经关闭');
    if(this.isHost){
      const auth={roomCode:this.room.code,token:this.secret};
      if(path==='/api/rejoin')return this.core.handleRejoin(auth);
      if(path!=='/api/action')throw Error('无法识别的房间操作');
      const data=this.core.handleActionRequest({...body,...auth});
      return {state:roomCopy(data.state)};
    }
    if(path==='/api/rejoin'){
      wire(this.active?.dc,{k:'sync'});return {};
    }
    if(path!=='/api/action'||!this.active)throw Error('暂时无法连接房主');
    const dc=this.active.dc;
    const id=++this.clock;
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{
        this.requests.delete(id);
        wire(dc,{k:'sync'});
        reject(Error('暂未收到房主回应，正在同步牌桌'));
      },6500);
      this.requests.set(id,{resolve,reject,timer});
      const action={type:body.type,indices:body.indices,then:body.then};
      if(!wire(dc,{k:'do',id,action,ver:st.version,seq:st.rollSeq,turn:st.turnIndex})){
        clearTimeout(timer);this.requests.delete(id);
        reject(Error('连接暂时中断，请确认房主仍在游戏中'));
      }
    });
  }
  resume(){
    if(this.closed)return;
    if(this.active)wire(this.active.dc,{k:'sync'});
    if(this.isHost&&this.room)this.broadcast(this.core.publicState(this.room));
  }
  shutdown(explicit=false){
    if(this.closed)return;
    this.closed=true;
    this.cancelPair();
    if(this.active){
      const guest=this.active;
      if(explicit)wire(guest.dc,{k:'leave'});
      setTimeout(()=>closeLink(guest),100);
    }
    for(const link of this.members.values()){
      wire(link.dc,{k:'bye',why:'房主已解散牌桌'});
      setTimeout(()=>closeLink(link),120);
    }
    this.members.clear();
    for(const {timer,reject} of this.requests.values()){
      clearTimeout(timer);reject(Error('已离开本桌'));
    }
    this.requests.clear();this.core?.dispose();
  }
}

