// 同机双人只保留一张内存牌桌，和联机服共用同一个计分模块。
import {scoreExact, bestSelection} from './scoring.js';

export function startLocal(names,targetScore) {
  const players=names.map((name,i)=>({id:'seat'+i,name,online:true,score:0}));
  return {
    players, roomCode:'同机双人', state:'playing', phase:'await_roll', targetScore,
    version:1, now:Date.now(), log:[], rollSeq:0, turnScore:0, diceRemaining:6,
    currentRoll:[], currentPlayerId:players[0].id, hotDice:false, bust:null
  };
}

function pass(s) {
  Object.assign(s,{currentPlayerId:s.players.find(p=>p.id!==s.currentPlayerId).id,turnScore:0,
    currentRoll:[],hotDice:false,diceRemaining:6,bust:null,phase:'await_roll'});
}

export function localAction(state,action,rng=Math.random) {
  const s={...state,version:state.version+1,now:Date.now(),players:state.players.map(p=>({...p}))};
  const player=s.players.find(p=>p.id===s.currentPlayerId);
  const check=ok=>{if(!ok)throw new Error('当前不能进行这项操作');};
  let kind=action.type;
  if(kind==='rematch'){
    check(s.state==='finished');
    return {...startLocal(s.players.map(p=>p.name),s.targetScore),version:s.version,rollSeq:s.rollSeq};
  }
  check(s.state==='playing');
  if(kind==='pass'){
    check(s.phase==='bust');
    pass(s);
  }else if(kind==='roll'){
    check(s.phase==='await_roll');
    s.rollSeq++;
    s.rollSeed=Array.from(globalThis.crypto.getRandomValues(new Uint32Array(2))).join('-');
    s.hotDice=false;
    s.currentRoll=Array.from({length:s.diceRemaining},()=>1+Math.floor(rng()*6));
    s.phase='select';
    if(!bestSelection(s.currentRoll).score) {
      s.bust={roll:s.currentRoll,lost:s.turnScore,playerName:player.name,playerId:player.id};
      s.turnScore=0;s.currentRoll=[];s.diceRemaining=6;s.phase=kind='bust';
    }
  }else{
    if(kind==='keep'){
      const ids=action.indices;
      check(s.phase==='select'&&Array.isArray(ids)&&ids.length&&new Set(ids).size===ids.length&&
        ids.every(i=>Number.isInteger(i)&&i>=0&&i<s.currentRoll.length)&&['roll','bank'].includes(action.then));
      const score=scoreExact(ids.map(i=>s.currentRoll[i]));
      if(!score)throw new Error('请重新选择计分骰');
      s.turnScore+=score;
      s.hotDice=ids.length===s.currentRoll.length;
      s.diceRemaining=s.hotDice?6:s.currentRoll.length-ids.length;
      s.phase='await_roll';s.currentRoll=[];
    }else check(kind==='bank'&&s.phase==='await_roll'&&s.turnScore>0);
    if(action.then==='bank'||kind==='bank'){
      player.score+=s.turnScore;
      kind='bank';
      if(player.score>=s.targetScore){
        s.winnerId=s.hostId=player.id;s.state=s.phase='finished';kind='win';s.turnScore=0;
      }else pass(s);
    }
  }
  s.log=[{kind,id:s.version}];
  return s;
}
