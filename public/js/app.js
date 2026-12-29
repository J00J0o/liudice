import {PhoneTable} from './peer.js';
import {canConnect,readSignal} from './signal.js';
import {cameraReader,scanFile} from './scanner.js';
import {validateName,randomKey} from './engine.js';
import {qrMark} from './qr.js';
/* 落日骰馆 · Farkle */
import {scoreExact,SCORE_GUIDE} from './scoring.js';
import {arrange,rollTime,MULTI} from './motion.js';
import {drawTable} from './table.js';
import {prepareThrow,warmSolver} from './prepare.js';
import {icon,flourish,sunset} from './marks.js';
import {startLocal,localAction} from './passplay.js';

const standalone=document.documentElement.hasAttribute('data-standalone');
let storage;
try{storage=window.sessionStorage;}catch{}

const appEl = document.getElementById('app');
const modalRoot = document.getElementById('modalRoot');
const toastRoot = document.getElementById('toastRoot');

const ROOM_KEY_PREFIX = 'saloon4:room:';
const CURRENT_KEY = 'saloon4:current';
const SOUND_KEY = 'liudice:sound';

const TARGET_PRESETS = [2000, 5000, 10000, 15000];

const S = {
  state: null,
  creds: null,
  es: null,
  streamGen: 0,
  streamStatus: 'connecting',
  reconnectTimer: null,
  reconnectAttempt: 0,
  clockSkew: 0,
  deadlineTotal: 0,
  busy: false,
  rolling: false,
  rollAnim: null,
  local:false,direct:null,
  waiting:[],
  selected: new Set(),
  selectionKey: '',
  maxLogId: 0,
  dismissedWinKey: null,
  rulesOpen: false,
  soundOn: loadSoundPref(),
  welcome: { tab: 'create', mode:'online', name2:'', name: '', joinCode: '', target: 10000, error: '' },
  resume: null,
  targetDraft: null,
};

/* ---------------------------------------------------------------- 基础工具 */


function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatNum(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '0';
  return Math.round(number)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function hueFor(id) {
  let hash = 0;
  for (const ch of String(id || '')) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  if(id==='seat0')return 12;
  if(id==='seat1')return 166;
  return hash % 360;
}

function initialOf(name) {
  const chars = Array.from(String(name || '').trim());
  return chars[0] || '骰';
}

function storageGet(storage, key) {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(storage, key, value) {
  try {
    storage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function storageRemove(storage, key) {
  try {
    storage.removeItem(key);
  } catch {
    /* ignore */
  }
}

function loadSoundPref() {
  let stored; try {stored = storageGet(window.localStorage, SOUND_KEY);} catch {}
  return stored !== 'off';
}

function validCreds(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const roomCode = String(raw.roomCode || '').trim().toUpperCase();
  const token = String(raw.token || '');
  if (!/^\d{4}$/.test(roomCode) || !token) return null;
  return {
    roomCode,
    token,
    playerId: String(raw.playerId || ''),
    name: String(raw.name || '').slice(0, 24),
  };
}

function loadCreds(roomCode) {
  const raw = storageGet(storage, `${ROOM_KEY_PREFIX}${roomCode}`);
  if (!raw) return null;
  try {
    return validCreds(JSON.parse(raw));
  } catch {
    return null;
  }
}

function loadCurrent() {
  const raw = storageGet(storage, CURRENT_KEY);
  if (!raw) return null;
  try {
    return validCreds(JSON.parse(raw));
  } catch {
    return null;
  }
}

function saveCreds(creds) {
  const payload = JSON.stringify(creds);
  storageSet(storage, `${ROOM_KEY_PREFIX}${creds.roomCode}`, payload);
  storageSet(storage, CURRENT_KEY, payload);
}

function clearSavedRoom(roomCode) {
  storageRemove(storage, `${ROOM_KEY_PREFIX}${roomCode}`);
  const current = loadCurrent();
  if (!current || current.roomCode === roomCode) storageRemove(storage, CURRENT_KEY);
}

function setUrlRoom(roomCode) {
  const url = new URL(window.location.href);
  if (roomCode) url.searchParams.set('room', roomCode);
  else url.searchParams.delete('room');
  const query = url.searchParams.toString();
  window.history.replaceState(null, '', `${url.pathname}${query ? `?${query}` : ''}${url.hash}`);
}

async function post(path, body) {
  if(S.direct)return S.direct.request(path,body,S.state);
  if(S.local){
    if(path!=='/api/action')throw Error('请先离开同机对局');
    return {state:localAction(S.state,body)};
  }
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),16000);
  let res;
  try {
    res = await fetch(path, {
      signal:controller.signal,
      cache:'no-store',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    });
  } catch {
    clearTimeout(timeout);
    const error = new Error(controller.signal.aborted?'大厅连接超时，请稍后重试':'连不上大厅，请检查网址和网络后重试');
    error.status = 0;
    error.code = 'NETWORK';
    throw error;
  }
  let data = {};
  try {
    data = await res.json();
  } catch {
    /* ignore non-json */
  }
  clearTimeout(timeout);
  if (!res.ok || !data.ok) {
    const error = new Error(data.error || (res.status===404||res.ok?'该网址没有运行联机服务，请打开开桌程序给出的网址':`请求失败（${res.status}）`));
    error.status = res.status;
    error.code = data.code || 'UNKNOWN';
    throw error;
  }
  return data;
}

function toast(message, type = '') {
  if (!message) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`.trim();
  el.textContent = message;
  toastRoot.appendChild(el);
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 260);
  }, 2700);
}

/* ---------------------------------------------------------------- 音效 */

let audioCtx = null;
let noiseBuf = null;
let soundBus = null;

function getAudio() {
  if (!S.soundOn) return null;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  try {
    if (!audioCtx) {
      const ctx = new AC();
      soundBus = ctx.createGain();
      soundBus.connect(ctx.destination);
      audioCtx = ctx;
    }
    if (audioCtx.state === 'suspended' || audioCtx.state === 'interrupted') audioCtx.resume().catch(() => {});
    return audioCtx;
  } catch {
    return null;
  }
}

function tone(freq, start, dur, type = 'sine', vol = 0.05, slideTo = null) {
  const ctx = getAudio();
  if (!ctx) return;
  try {
    const t0 = ctx.currentTime + start;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(vol, t0 + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain).connect(soundBus);
    osc.start(t0);
    osc.stop(t0 + dur + 0.03);
  } catch {
    /* ignore audio errors */
  }
}

// 短噪声模拟绒面擦过和硬质棱角碰撞。音频时钟调度，动画不等待音频。
function diceFoley(stage, count, power) {
  const ctx = getAudio();
  if (!ctx || ctx.state !== 'running' || document.hidden) return;
  try {
    if (!noiseBuf) {
      noiseBuf = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.24), ctx.sampleRate);
      const samples = noiseBuf.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    const now = ctx.currentTime;
    function hit(delay, hz, length, volume, q = 1.1) {
      const t = now + delay;
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(hz * (0.92 + 0.16 * Math.random()), t);
      filter.frequency.exponentialRampToValueAtTime(hz * 0.62, t + length);
      filter.Q.value = q;
      const out = ctx.createGain();
      out.gain.setValueAtTime(0, t);
      out.gain.linearRampToValueAtTime(volume, t + Math.min(0.009, length * 0.07));
      out.gain.exponentialRampToValueAtTime(0.0001, t + length);
      src.connect(filter).connect(out).connect(soundBus);
      src.start(t, Math.random() * 0.03, length);
    }
    function clack(t, level) {
      hit(t, 3150, 0.035, 0.48 * level, 1.7);
      hit(t, 810, 0.080, 0.68 * level, 2.6);
      hit(t, 275, 0.115, 0.64 * level, 1.4);
    }
    // Short, non-tonal wooden body resonance beneath the sharp ivory click.
    // The high partial keeps small phone speakers articulate.
    function wood(t,hz,seconds,gain){
      const start=now+t;
      const o=ctx.createOscillator(),env=ctx.createGain();
      o.frequency.setValueAtTime(hz*(.948+Math.random()*.10),start);
      o.frequency.exponentialRampToValueAtTime(hz*.62,start+seconds*.55);
      env.gain.setValueAtTime(.0001,start);
      env.gain.linearRampToValueAtTime(gain,start+.0013);
      env.gain.exponentialRampToValueAtTime(.0001,start+seconds);
      o.connect(env).connect(soundBus);o.start(start);o.stop(start+seconds+.01);
    }
    const level=power??({roll:.4,soft:.24,settle:.61}[stage]||.7);
    if(stage==='launch'){
      hit(0,1800,.152,.39,.61);
      hit(.019,740,.126,.32,.66);
      clack(.006,.55);
      if(count>1)clack(.042,.39);
    }else if(stage==='slide'){
      hit(0,1250,.19,.21,.6);
      hit(.092,720,.18,.19,.7);
    }else if(stage==='floor'){
      wood(0,197,.144,.174*level);
      wood(.001,461,.055,.066*level);
      clack(0,level);
      hit(.001,1780,.046,.48*level,1.2);
    }else if(stage==='rail'){
      wood(0,318,.102,.118*level);
      wood(.004,152,.12,.088*level);
      clack(0,level*1.12);
      hit(.002,4090,.023,.53*level,1.15);
    }else if(stage==='knock'){
      hit(0,3980,.026,.87*level,1.72);
      hit(0,1400,.041,.66*level,1.37);
      if(count>1)clack(.014,level*.5);
    }else{
      clack(0,level);
      if(stage==='settle')wood(0,251,.086,.071*level);
      if(stage==='roll'&&level>.38)hit(.011,634,.082,.28*level,.71);
    }

  } catch { /* 无音频设备时仅播放画面 */ }
}

function playEventSound(kind) {
  if (!S.soundOn) return;
  if(kind==='bank'||kind==='win')diceFoley('settle',2);
  if(kind==='bust')tone(128,0,.17,'sine',.042,66);
  if(kind==='keep')diceFoley('soft',1);
}

function updateSoundButtons() {
  document.querySelectorAll('[data-action="sound"]').forEach((btn) => {
    btn.classList.toggle('off', !S.soundOn);
    btn.setAttribute('aria-label', S.soundOn ? '关闭音效' : '开启音效');
    btn.innerHTML=soundMark();
  });
}

function toggleSound() {
  S.soundOn = !S.soundOn;
  try {storageSet(window.localStorage, SOUND_KEY, S.soundOn ? 'on' : 'off');} catch {}
  if (!S.soundOn && soundBus) {
    // 断开旧总线，重新开启时不会听到已排程的尾音。
    try {
      soundBus.disconnect();
      soundBus = audioCtx.createGain();
      soundBus.connect(audioCtx.destination);
    } catch { /* 静音失败也不打断对局 */ }
  }
  updateSoundButtons();
  if (S.soundOn) {
    getAudio();
    tone(760, 0, 0.09, 'sine', 0.04);
  }
  toast(S.soundOn ? '音效已开启' : '音效已关闭');
}

/* ---------------------------------------------------------------- 连接与状态 */

function getPlayer(id) {
  return S.state?.players.find((p) => p.id === id) || null;
}

function selectKeyOf(state) {
  if (!state || state.state !== 'playing' || state.phase !== 'select') return '';
  return `${state.rollSeq}:${state.currentRoll.join(',')}`;
}

function finishedKeyOf(state = S.state) {
  if (!state || state.state !== 'finished') return '';
  const winEntry = [...(state.log || [])].reverse().find((entry) => entry.kind === 'win');
  return winEntry ? `win:${winEntry.id}` : `winner:${state.winnerId}`;
}

function acceptState(newState, { silent = false, force = false } = {}) {
  if (!newState) return;
  const prev = S.state;
  if (!force && prev && newState.version <= prev.version) {
    return;
  }

  S.clockSkew = Date.now() - newState.now;
  S.deadlineTotal = newState.deadline ? Math.max(1, newState.deadline - newState.now) : 0;

  const entries = newState.log || [];
  const maxId = entries.reduce((max, entry) => Math.max(max, entry.id || 0), 0);
  const fresh = entries.filter((entry) => (entry.id || 0) > S.maxLogId);
  S.maxLogId = Math.max(S.maxLogId, maxId);
  if (!silent && prev && fresh.length) {
    const lastFresh = fresh[fresh.length - 1];
    playEventSound(lastFresh.kind);
  }

  const nextSelectionKey = selectKeyOf(newState);
  if (nextSelectionKey !== S.selectionKey) {
    S.selectionKey = nextSelectionKey;
    S.selected = new Set();
  }
  if (newState.state === 'playing' && prev && prev.state === 'finished') {
    S.dismissedWinKey = null;
    S.rulesOpen = false;
  }
  if (
    newState.state !== 'lobby' ||
    (prev && newState.state === 'lobby' && prev.targetScore !== newState.targetScore)
  ) {
    S.targetDraft = null;
  }

  clearTimeout(S.holdRender);
  S.state = newState;
  if(newState.state!==prev?.state||(S.panel?.kind==='kick'&&!getPlayer(S.panel.id)))S.panel=null;
  if(S.local){
    S.creds.playerId=newState.currentPlayerId;
    clearTimeout(S.passTimer);
    if(newState.phase==='bust')S.passTimer=setTimeout(()=>{
      if(S.local&&S.state===newState)acceptState(localAction(newState,{type:'pass'}));
    },1500);
  }
  if(!S.local&&prev?.phase==='select'&&newState.phase==='await_roll'
     &&prev.currentPlayerId===newState.currentPlayerId&&newState.currentPlayerId!==S.creds.playerId){
    S.holdRender=setTimeout(render,115);
    return;
  }
  // 保留和投掷是两条请求。同一回合直接衔接，不插入等待投掷的空盘。
  if (S.chaining && S.chaining === S.creds?.token && newState.phase === 'await_roll'
      && newState.currentPlayerId === S.creds.playerId) return;
  render();
}

function closeStream() {
  S.streamGen += 1;
  if (S.reconnectTimer) {
    clearTimeout(S.reconnectTimer);
    S.reconnectTimer = null;
  }
  if (S.es) {
    const es = S.es;
    S.es = null;
    try {
      es.close();
    } catch {
      /* ignore */
    }
  }
  S.waiting=[];
  clearTimeout(S.holdRender);
  clearTimeout(S.passTimer);
}

function scheduleReconnect() {
  if(S.direct)return;
  if (S.reconnectTimer || !S.creds) return;
  const target = { ...S.creds };
  const delay = Math.min(4000, 800 + S.reconnectAttempt * 500);
  S.reconnectAttempt += 1;
  S.reconnectTimer = setTimeout(async () => {
    S.reconnectTimer = null;
    if (!S.creds || S.creds.roomCode !== target.roomCode || S.creds.token !== target.token) return;
    try {
      const data = await post('/api/rejoin', { roomCode: target.roomCode, token: target.token });
      if (!S.creds || S.creds.token !== target.token) return;
      S.streamStatus = 'connecting';
      acceptState(data.state, { silent: false });
      connectStream();
    } catch (err) {
      if (!S.creds || S.creds.token !== target.token) return;
      if (err.status === 403 || err.status === 404 || err.code === 'ROOM_GONE' || err.code === 'NOT_IN_ROOM') {
        handleEvicted(err.message);
      } else {
        S.streamStatus = 'reconnecting';
        updateConnectionUI();
        scheduleReconnect();
      }
    }
  }, delay);
}

// Server-sent events over a POST stream. The permanent seat token stays in
// the request body, never in a URL, history, a copied invitation or a proxy log.
function openRoomStream(roomCode,token){
  const sub=new EventTarget(),abort=new AbortController();
  let cancelled=false,watchdog;
  sub.close=()=>{cancelled=true;clearTimeout(watchdog);abort.abort();};
  const arm=ms=>{clearTimeout(watchdog);watchdog=setTimeout(()=>abort.abort(),ms);};
  async function read(){
    arm(16000);
    try{
      const res=await fetch('/api/stream',{method:'POST',signal:abort.signal,cache:'no-store',
        headers:{'Content-Type':'application/json','Accept':'text/event-stream'},
        body:JSON.stringify({roomCode,token})});
      if(!res.ok||!res.body||!res.headers.get('content-type')?.includes('text/event-stream'))throw Error('stream');
      if(cancelled)return;
      const reader=res.body.getReader(),decoder=new TextDecoder();
      sub.onopen?.();arm(48000);
      let text='';
      while(!cancelled){
        const {value,done}=await reader.read();
        if(done)break;
        arm(48000);
        text=(text+decoder.decode(value,{stream:true})).replace(/\r\n/g,'\n');
        if(text.length>262144)throw Error('frame too large');
        let end;
        while((end=text.indexOf('\n\n'))>=0){
          const frame=text.slice(0,end);text=text.slice(end+2);
          const kind=/^event:\s*(state|left|kicked)$/m.exec(frame)?.[1];
          const data=/^data: ?(.+)$/m.exec(frame)?.[1];
          if(kind&&data&&!cancelled)sub.dispatchEvent(new MessageEvent(kind,{data}));
        }
      }
    }catch{}finally{
      clearTimeout(watchdog);
      if(!cancelled)sub.onerror?.();
    }
  }
  queueMicrotask(read);
  return sub;
}

function connectStream() {
  if (!S.creds) return;
  if (S.es) {
    const old = S.es;
    S.es = null;
    try {
      old.close();
    } catch {
      /* ignore */
    }
  }
  const gen = (S.streamGen += 1);
  const room = S.creds.roomCode;
  const token = S.creds.token;
  const es = openRoomStream(room,token);
  S.es = es;
  const isCurrent = () => gen === S.streamGen && S.es === es;

  es.onopen = () => {
    if (!isCurrent()) return;
    S.streamStatus = 'online';
    S.reconnectAttempt = 0;
    updateConnectionUI();
  };

  es.addEventListener('state', (event) => {
    if (!isCurrent()) return;
    let next;
    try {
      next = JSON.parse(event.data);
    } catch {
      return;
    }
    S.streamStatus = 'online';
    next.receivedAt=Date.now();
    received(next);
  });

  es.addEventListener('kicked', (event) => {
    if (!isCurrent()) return;
    let message = '你已被房主移出房间';
    try {
      message = JSON.parse(event.data).message || message;
    } catch {
      /* ignore */
    }
    handleEvicted(message);
  });

  es.addEventListener('left', (event) => {
    if (!isCurrent()) return;
    let message = '你已离开房间';
    try {
      message = JSON.parse(event.data).message || message;
    } catch {
      /* ignore */
    }
    handleEvicted(message);
  });

  es.onerror = () => {
    if (!isCurrent()) return;
    try {
      es.close();
    } catch {
      /* ignore */
    }
    S.es = null;
    S.streamStatus = 'reconnecting';
    updateConnectionUI();
    scheduleReconnect();
  };
}

function updateConnectionUI() {
  const el = document.querySelector('[data-conn]');
  if (!el) return;
  const labels = { online:S.direct?'直连':'已连接', connecting: '连接中', reconnecting: '重连中' };
  el.className = `conn-badge ${S.streamStatus}`;
  el.textContent = labels[S.streamStatus] || '连接中';
}

function handleEvicted(message) {
  if(S.direct)return leaveDirect(message,true);
  const oldRoom = S.creds?.roomCode || '';
  const oldName = S.creds?.name || S.welcome.name || '';
  closeStream();
  stopRolling();
  S.rolling = false;
  S.busy = false;
  S.panel=null;
  if (oldRoom) clearSavedRoom(oldRoom);
  S.creds = null;
  S.state = null;
  S.maxLogId = 0;
  S.dismissedWinKey = null;
  S.rulesOpen = false;
  S.targetDraft = null;
  S.resume = null;
  S.welcome.tab = oldRoom ? 'join' : 'create';
  S.welcome.joinCode = oldRoom;
  S.welcome.name = oldName;
  S.welcome.error = message || '你已不在房间中';
  setUrlRoom(null);
  renderWelcome();
  renderModal();
  toast(message || '你已不在房间中', 'error');
}

/* ---------------------------------------------------------------- 会话进入与离开 */

function resetRoomTransient() {
  stopRolling();
  S.rolling = false;
  S.busy = false;
  S.panel=null;
  S.waiting=[];
  clearTimeout(S.holdRender);
  clearTimeout(S.passTimer);
  S.selected = new Set();
  S.selectionKey = '';
  S.maxLogId = 0;
  S.dismissedWinKey = null;
  S.rulesOpen = false;
  S.targetDraft = null;
  S.reconnectAttempt = 0;
  S.streamStatus = 'connecting';
  S.resume = null;
}

function enterRoom(creds, state) {
  S.local=false;
  closeStream();
  resetRoomTransient();
  S.creds = creds;
  S.state = null;
  saveCreds(creds);
  setUrlRoom(creds.roomCode);
  acceptState(state, { silent: true, force: true });
  connectStream();
}

function renderLoading(message) {
  appEl.innerHTML = `<div class="boot-screen"><div class="boot-die">⚄</div><p>${esc(message)}</p></div>`;
}

async function resumeWithCreds(rawCreds) {
  const creds = validCreds(rawCreds);
  if (!creds || S.busy) return false;
  S.busy = true;
  try {
    const data = await post('/api/rejoin', { roomCode: creds.roomCode, token: creds.token });
    S.busy = false;
    const me = data.state?.players?.find((p) => p.id === (creds.playerId || data.playerId));
    const playerId = data.playerId || me?.id || creds.playerId;
    const name = me?.name || creds.name || '';
    enterRoom({ roomCode: creds.roomCode, token: creds.token, playerId, name }, data.state);
    return true;
  } catch (err) {
    S.busy = false;
    const gone = err.status === 403 || err.status === 404 || err.code === 'ROOM_GONE' || err.code === 'NOT_IN_ROOM';
    if (gone) {
      clearSavedRoom(creds.roomCode);
      S.resume = null;
      const urlRoom = new URLSearchParams(window.location.search).get('room');
      if (urlRoom && urlRoom.trim().toUpperCase() === creds.roomCode) setUrlRoom(null);
    } else {
      S.resume = creds;
    }
    S.welcome.tab = 'join';
    S.welcome.joinCode = creds.roomCode;
    S.welcome.name = S.welcome.name || creds.name || '';
    S.welcome.error = err.message || '暂时无法回到房间，请稍后重试';
    renderWelcome();
    return false;
  }
}

async function leaveRoom() {
  if(S.direct)return leaveDirect();
  if (!S.creds)return;
  if(S.local){returnHome();return;}
  if(S.busy&&!S.rolling){toast('请等待本次操作完成');return;}
  if(S.rolling){stopRolling();S.rolling=false;S.waiting=[];}
  const creds = { ...S.creds };
  S.busy = true;
  closeStream();
  let networkFailed = false;
  try {
    await post('/api/leave', { roomCode: creds.roomCode, token: creds.token });
  } catch {
    networkFailed = true;
  }
  S.busy = false;
  clearSavedRoom(creds.roomCode);
  S.creds = null;
  S.state = null;
  S.maxLogId = 0;
  S.dismissedWinKey = null;
  S.rulesOpen = false;
  S.targetDraft = null;
  S.resume = null;
  S.panel=null;
  S.welcome = { tab: 'create', mode:'online', name2:'', name: creds.name || '', joinCode: '', target: 10000, error: '' };
  setUrlRoom(null);
  renderWelcome();
  renderModal();
  toast(networkFailed ? '已离开房间（网络异常，座位稍后自动清理）' : '已离开房间');
}

async function handleCreate() {
  if(S.busy)return;
  if(S.welcome.screen==='local')return startPassPlay();
  syncWelcomeFromDom();
  const name = S.welcome.name.trim();
  S.busy = true;
  S.welcome.error = '';
  try {
    waitingEntry();
    const data = await post('/api/create', { name, autoName: !name, targetScore: Number(S.welcome.target) });
    S.busy = false;
    const me = data.state?.players?.find((p) => p.id === data.playerId);
    enterRoom({ roomCode: data.roomCode, token: data.token, playerId: data.playerId, name: me?.name || name }, data.state);
  } catch (err) {
    S.busy = false;
    S.welcome.error = err.message;
    renderWelcome();
  }
}

async function handleJoin() {
  if (S.busy) return;
  syncWelcomeFromDom();
  const name = S.welcome.name.trim();
  const code = S.welcome.joinCode;
  if (!/^\d{4}$/.test(code)) {
    S.welcome.error = '请输入四位数字房间码';
    renderWelcome();
    document.getElementById('welcomeCode')?.focus();
    return;
  }
  S.busy = true;
  S.welcome.error = '';
  try {
    waitingEntry();
    const data = await post('/api/join', { roomCode: code, name, autoName: !name });
    S.busy = false;
    const me = data.state?.players?.find((p) => p.id === data.playerId);
    enterRoom({ roomCode: data.roomCode || code, token: data.token, playerId: data.playerId, name: me?.name || name }, data.state);
  } catch (err) {
    S.busy = false;
    S.welcome.error = err.message;
    renderWelcome();
    const input=document.getElementById(err.code==='NAME_TAKEN'?'welcomeName':'welcomeCode');
    input?.focus();input?.select();
  }
}

function syncWelcomeFromDom() {
  const nameEl = document.getElementById('welcomeName');
  if (nameEl) S.welcome.name = nameEl.value;
  const p2=document.getElementById('welcomeName2');
  if(p2)S.welcome.name2=p2.value;
  const addr=document.getElementById('serverUrl');
  if(addr)S.welcome.server=addr.value;
  const codeEl = document.getElementById('welcomeCode');
  if (codeEl) S.welcome.joinCode = normalizeCodeInput(codeEl.value);
}

function normalizeCodeInput(value) {
  return String(value || '').replace(/[０-９]/g,c=>String(c.charCodeAt(0)-65296)).replace(/\D/g,'').slice(0,4);
}

/* ---------------------------------------------------------------- 对局操作 */

async function act(payload) {
  if (S.busy || !S.creds) return null;
  S.busy = true;
  try {
    const data = await post('/api/action', {
      roomCode: S.creds.roomCode,
      token: S.creds.token,
      ...payload,
    });
    if (data.state) acceptState(data.state);
    return data;
  } catch (err) {
    handleActionError(err);
    return null;
  } finally {
    S.busy = false;
  }
}

function handleActionError(err) {
  if (!err) return;
  if (err.code === 'ROOM_GONE' || err.code === 'NOT_IN_ROOM') {
    handleEvicted(err.message);
    return;
  }
  toast(err.message || '操作失败，请稍后再试', 'error');
  if (['NOT_YOUR_TURN', 'BAD_PHASE', 'BUSTED', 'NOT_PLAYING', 'BAD_STATE', 'PLAYER_NOT_FOUND'].includes(err.code)) {
    resyncFromServer();
  }
}

async function resyncFromServer() {
  if (!S.creds) return;
  const token = S.creds.token;
  try {
    const data = await post('/api/rejoin', { roomCode: S.creds.roomCode, token });
    if (S.creds && S.creds.token === token && data.state) {
      if (!S.state || data.state.version > S.state.version) acceptState(data.state);
    }
  } catch (err) {
    if (err.status === 403 || err.status === 404 || err.code === 'ROOM_GONE' || err.code === 'NOT_IN_ROOM') {
      handleEvicted(err.message);
    }
  }
}

/* ---------------------------------------------------------------- 骰盘与 3D 骰子 */

function rollFacesOf(state) {
  if(state?.phase==='select')return state.currentRoll.map(Number);
  if(state?.phase==='bust')return (state.bust?.roll||[]).map(Number);
  return [];
}

// 按点数排列可聚焦按钮，原始下标仍与服务端的投掷数组一致。
function trayMarkup(faces, count, interactive, label, classes=''){
  const targets=arrange(faces).map(({face,index},slot)=>{
    const selected=S.selected.has(index);
    const attrs=`data-index="${index}" data-slot="${slot}" data-face="${face}"`;
    if(!interactive)return `<div class="tray-die is-static" ${attrs} role="img" aria-label="${face} 点"></div>`;
    return `<button type="button" class="tray-die is-interactive ${selected?'selected':''}" ${attrs} data-action="toggle-die" aria-pressed="${selected}" aria-label="${face} 点骰子，${selected?'已选中，点击取消':'点击选中'}"><span class="tray-check">${icon('check')}</span></button>`;
  }).join('');
  return `<div class="dice-tray ${classes} ${count===1?'last-die':''}" data-count="${count}" role="group" aria-label="${esc(label)}"><canvas aria-hidden="true"></canvas><canvas aria-hidden="true"></canvas>${targets}</div>`;
}

function prefersReducedMotion(){
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

let trayLayoutFrame=0;
function revealActivePlayer(){
  const row=appEl.querySelector('.players-stack.many');
  if(!row||row.scrollWidth<=row.clientWidth)return;
  const card=row.querySelector('.player-card.current,.player-card.winner');
  if(!card)return;
  const outer=row.getBoundingClientRect(),inner=card.getBoundingClientRect();
  if(inner.right>outer.right+.5)row.scrollLeft+=Math.ceil(inner.right-outer.right);
  else if(inner.left<outer.left-.5)row.scrollLeft-=Math.ceil(outer.left-inner.left);
}
function scheduleTrayLayout(){
  if(trayLayoutFrame)return;
  trayLayoutFrame=requestAnimationFrame(()=>{trayLayoutFrame=0;mountDiceTrays();revealActivePlayer();});
}
let watchedTray;
const resizeTray=window.ResizeObserver?new ResizeObserver(scheduleTrayLayout):null;
function mountDiceTrays(){
  const tray=appEl.querySelector('.dice-tray');
  if(tray!==watchedTray){
    resizeTray?.disconnect();
    if(tray)resizeTray?.observe(tray);
    watchedTray=tray;
  }
  if(!tray)return;
  const roll=S.rolling && S.rollAnim;
  if(roll&&!roll.faces)return; // Keep previous image until the authoritative throw arrives.
  const faces=roll?roll.faces:practice?practice.faces:rollFacesOf(S.state);
  const key=roll?.rollSeed||practice?.rollSeed||S.state?.rollSeed||((S.local?S.creds.token:S.creds?.roomCode)+'-'+(roll?.rollSeq||S.state?.rollSeq||0));
  const t=roll?roll.elapsed:5000;
  const keep=practice?.keep&&faces.length>1;
  return drawTable(tray,faces,key,keep?Math.min(t,MULTI.land):t,S.selected,faces.length?'game':'empty');
}

async function completeRollAnimation(roll,faces,draw=mountDiceTrays,alive=()=>S.rollAnim===roll) {
  roll.receivedAt=performance.now();
  if(!document.hidden&&!prefersReducedMotion())await prepareThrow(faces.length,roll.rollSeed);
  if(!alive())return false;
  roll.faces=faces;
  roll.count=faces.length;
  roll.elapsed=0;
  const total=roll.keep?MULTI.gather:rollTime(faces.length);
  const reduced=prefersReducedMotion();
  let lastSoundTime=-1;
  return new Promise(resolve=>{
    const finish=ok=>{
      if(!roll.finish)return;
      clearTimeout(roll.timer);
      cancelAnimationFrame(roll.frame);
      roll.finish=null;
      resolve(ok);
    };
    roll.finish=finish;
    if(document.hidden||reduced) {
      if(reduced&&!document.hidden)diceFoley('settle',roll.count);
      return finish(true);
    }
    const paint=now=>{
      if(!alive())return finish(false);
      if(document.hidden)return finish(true);
      const t=roll.elapsed=Math.min(total,Math.max(0,now-roll.startedAt));
      const cues=draw()||[];
      // The solver, renderer and sound all consume the same contact times.
      // On a slow display play just the strongest recent contact of this frame.
      let sound=null;
      for(const e of cues){
        if(e.t>t||(roll.keep&&e.t>=MULTI.gather))break;
        if(e.t>lastSoundTime&&t-e.t<100&&(!sound||e.power>sound.power))sound=e;
      }
      lastSoundTime=t;
      if(sound)diceFoley(sound.kind,roll.count,sound.power);
      if(t>=total)return finish(true);
      roll.frame=requestAnimationFrame(paint);
    };
    roll.startedAt=performance.now();
    roll.timer=setTimeout(()=>finish(true),total+280);
    paint(roll.startedAt);
    // Do not skip impact frames when a low-powered device is preparing the model.
    roll.startedAt=performance.now();
  });
}

function stopRolling(){
  S.rollAnim?.finish?.(false);
  S.rollAnim=null;
}
function received(next){
  if(!next||!S.creds)return;
  if(S.rolling){
    const pending=S.waiting;
    if(next.version>(pending.at(-1)?.version??S.state?.version??-1))pending.push(next);
    return;
  }
  if(shouldAnimateIncomingRoll(next))startObservedRoll(next,rollFacesOf(next));
  else acceptState(next);
  updateConnectionUI();
}

// Never throw away a second player's roll when their phone finished the first animation sooner.
function finishRoll(roll,state){
  const waiting=S.waiting;
  S.waiting=[];
  stopRolling();
  S.rolling=false;
  S.busy=false;
  const now=Date.now();
  if(state)acceptState({...state,now:state.now+Math.max(0,Math.round(performance.now()-(roll.receivedAt??roll.startedAt)))});
  for(const next of waiting)if(next.version>(S.state?.version??-1)){
    received({...next,now:next.now+Math.max(0,now-(next.receivedAt||now))});
  }
}

async function doRoll(){
  if(S.busy||S.rolling||!S.creds||!S.state)return;
  const st=S.state;
  if(st.state!=='playing'||st.phase!=='await_roll'||st.currentPlayerId!==S.creds.playerId)return;
  const {token,roomCode}=S.creds;
  const roll={count:st.diceRemaining,rollSeq:st.rollSeq+1,observer:false};
  S.busy=S.rolling=true;
  S.rollAnim=roll;
  S.selected.clear();
  render();
  const alive=()=>S.rollAnim===roll && S.creds?.token===token && S.creds.roomCode===roomCode;
  try{
    const data=await post('/api/action',{roomCode,token,type:'roll'});
    if(!alive())return;
    const faces=rollFacesOf(data.state);
    if(!faces.length)throw new Error('没有收到骰子点数');
    roll.rollSeq=data.state.rollSeq;
    roll.rollSeed=data.state.rollSeed;
    if(await completeRollAnimation(roll,faces) && alive())finishRoll(roll,data.state);
  }catch(err){
    if(!alive())return;
    finishRoll(roll,null);
    handleActionError(err);
    render();
  }
}

function shouldAnimateIncomingRoll(next){
  const prev=S.state;
  return prev?.state==='playing' && next.state==='playing' && next.version>prev.version &&
    prev.currentPlayerId===next.currentPlayerId && next.rollSeq!==prev.rollSeq && rollFacesOf(next).length;
}
async function startObservedRoll(next,faces){
  const roll={count:faces.length,rollSeq:next.rollSeq,rollSeed:next.rollSeed,observer:true};
  S.rollAnim=roll;
  S.rolling=S.busy=true;
  S.selected.clear();
  render();
  try{await completeRollAnimation(roll,faces);}
  finally{if(S.rollAnim===roll)finishRoll(roll,next);}
}


function selectedIndices() {
  const st = S.state;
  if (!st || st.phase !== 'select') return [];
  return [...S.selected].filter((i) => Number.isInteger(i) && i >= 0 && i < st.currentRoll.length).sort((a, b) => a - b);
}

async function keepAndRoll() {
  if (S.busy || S.rolling || !S.creds || !S.state) return;
  const st = S.state;
  if (st.state !== 'playing' || st.phase !== 'select' || st.currentPlayerId !== S.creds.playerId) return;
  const indices = selectedIndices();
  if (!indices.length) return;
  const preview = scoreExact(indices.map((i) => st.currentRoll[i]));
  if (preview <= 0) {
    toast('这组骰子没法全部计分，换一组试试', 'error');
    return;
  }
  const token = S.creds.token;
  S.busy = true;
  S.chaining = token;
  try {
    const data = await post('/api/action', {
      roomCode: S.creds.roomCode,
      token,
      type: 'keep',
      indices,
      then: 'roll',
    });
    S.busy = false;
    if (!S.creds || S.creds.token !== token) return;
    if (data.state) acceptState(data.state);
    if (S.state && S.state.state === 'playing' && S.state.phase === 'await_roll' && S.state.currentPlayerId === S.creds.playerId) {
      await doRoll();
    }
  } catch (err) {
    S.busy = false;
    handleActionError(err);
    render();
  } finally {
    S.chaining = null;
    S.busy = false;
  }
}

async function keepAndBank() {
  if (S.busy || S.rolling || !S.creds || !S.state) return;
  const st = S.state;
  if (st.state !== 'playing' || st.phase !== 'select' || st.currentPlayerId !== S.creds.playerId) return;
  const indices = selectedIndices();
  if (!indices.length) return;
  const preview = scoreExact(indices.map((i) => st.currentRoll[i]));
  if (preview <= 0) {
    toast('这组骰子没法全部计分，换一组试试', 'error');
    return;
  }
  await act({ type: 'keep', indices, then: 'bank' });
}

function toggleDie(index) {
  if (S.busy || S.rolling || !S.state || !S.creds) return;
  const st = S.state;
  if (st.state !== 'playing' || st.phase !== 'select' || st.currentPlayerId !== S.creds.playerId) return;
  if (!Number.isInteger(index) || index < 0 || index >= st.currentRoll.length) return;
  if (S.selected.has(index)) S.selected.delete(index);
  else S.selected.add(index);
  updateSelectionUI();
}

function updateSelectionUI() {
  if (!S.state) return;
  mountDiceTrays();
  document.querySelectorAll('[data-action="toggle-die"]').forEach((el) => {
    const index = Number(el.dataset.index);
    const selected = S.selected.has(index);
    el.classList.toggle('selected', selected);
    el.setAttribute('aria-pressed', String(selected));
    el.setAttribute('aria-label', `${el.dataset.face} 点骰子，${selected ? '已选中，点击取消' : '点击选中'}`);
  });
  const myTurn = S.state.currentPlayerId === S.creds?.playerId;
  const controls = document.getElementById('turnControls');
  if (controls) {
    updateView(controls, renderControls(S.state, getPlayer(S.state.currentPlayerId), myTurn));
  }
  const stage = document.querySelector('.board .dice-stage');
  if (stage) {
    const pickedAll =
      S.state.phase === 'select' &&
      myTurn &&
      S.state.currentRoll.length > 0 &&
      S.selected.size === S.state.currentRoll.length &&
      scoreExact(S.state.currentRoll) > 0;
    const existing = stage.querySelector('.combo-banner');
    if (pickedAll && !existing) stage.insertAdjacentHTML('beforeend', renderComboBanner());
    else if (!pickedAll && existing) existing.remove();

  }
}

async function setTargetValue(value) {
  if (S.busy) return;
  const number = Number(value);
  if (!Number.isInteger(number) || number < S.state.limits.minTarget || number > S.state.limits.maxTarget) {
    toast(`目标总分需为 ${formatNum(S.state.limits.minTarget)} ~ ${formatNum(S.state.limits.maxTarget)} 之间的整数`, 'error');
    return;
  }
  const result = await act({ type: 'setTarget', targetScore: number });
  if (result) {
    S.targetDraft = null;
    if (S.state?.state === 'lobby') render();
  }
}

function kickPlayer(playerId) {
  if (!S.state || S.busy) return;
  if (S.state.hostId !== S.creds?.playerId) return;
  const target = getPlayer(playerId);
  if (!target) return;
  act({ type: 'kick', playerId });
}

function copyText(text, successMessage) {
  const fallback = () => {
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      if (ok) {
        toast(successMessage, 'ok');
        return true;
      }
    } catch {
      /* ignore */
    }
    toast('复制失败，请手动选择文本复制', 'error');
    return false;
  };
  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(text).then(
      () => toast(successMessage, 'ok'),
      () => fallback()
    );
  } else {
    fallback();
  }
}

function inviteUrlFor(roomCode) {
  const url = new URL(publicOrigins[originIndex]||window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('room', roomCode);
  return url.toString();
}

function copyInviteLink() {
  const code = S.state?.roomCode || S.welcome.joinCode;
  if (!code) return;
  copyText(inviteUrlFor(code), '邀请链接已复制，发给朋友吧');
}

/* ---------------------------------------------------------------- 渲染：通用 */

// 仅在对局画面内同步节点，保留牌桌、滚动位置、按钮焦点和计时条。
function updateView(root, html) {
  const template = document.createElement('template');
  template.innerHTML = html;
  function sync(parent, next) {
    const nodes = [...next.childNodes];
    nodes.forEach((node, i) => {
      const old = parent.childNodes[i];
      if (!old) return parent.append(node);
      if (old.nodeName !== node.nodeName || old.namespaceURI !== node.namespaceURI) {
        old.replaceWith(node);
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) {
        if (old.nodeValue !== node.nodeValue) old.nodeValue = node.nodeValue;
        return;
      }
      if(old.nodeName==='CANVAS')return;
      if(old.dataset.qrcode&&old.dataset.qrcode===node.dataset.qrcode)return;
      if(old.nodeName==='INPUT'&&node.id!==old.id){old.replaceWith(node);return;}
      if(old.nodeName==='INPUT'&&node.id==='targetCustom'&&S.targetDraft===null)old.value=node.value;
      if(old.nodeName==='INPUT'&&node.hasAttribute('readonly'))old.value=node.value;
      if (old.hasAttribute('data-timer') && node.hasAttribute('data-timer')) return;
      if (old.isEqualNode(node)) return;
      for (const attr of [...old.attributes]) {
        if(!node.hasAttribute(attr.name)){
          if(old.classList.contains('dice-tray')&&['data-zoom','data-frame'].includes(attr.name))continue;
          old.removeAttribute(attr.name);
        }
      }
      for (const {name, value} of node.attributes) {
        if (old.getAttribute(name) !== value) old.setAttribute(name, value);
      }
      sync(old, node);
    });
    while (parent.childNodes.length > nodes.length) parent.lastChild.remove();
  }
  sync(root, template.content);
}

function render() {
  if (!S.creds || !S.state) {
    renderWelcome();
    renderModal();
    return;
  }
  const state = S.state;
  document.title=(state.state==='playing'&&state.currentPlayerId===S.creds.playerId&&!S.local?'轮到你':state.roomCode)+' · 落日骰馆';
  const lobby=state.state==='lobby';
  const html=lobby?renderLobby():renderGame();
  if(appEl.querySelector(lobby?'.lobby':'.game-layout'))updateView(appEl,html);
  else appEl.innerHTML=html;
  updateConnectionUI();
  mountDiceTrays();
  if(!lobby)revealActivePlayer();
  renderModal();
  tick();
}
function soundMark(){
  return icon(S.soundOn?'sound':'mute')+`<span class="icon-btn-label">${S.soundOn?'音效':'静音'}</span>`;
}

function renderTopbar({showConn=false,showLeave=false}={}){
  return `<header class="topbar">
    <div class="brand">${icon('hat')}<span>落日骰馆</span></div>
    ${showConn?S.local?'<span class="conn-badge local">同机双人</span>':`<span class="conn-badge connecting" data-conn>连接中</span>`:''}
    <div class="topbar-right">
      <button class="icon-btn ${S.soundOn?'':'off'}" type="button" data-action="sound" aria-label="${S.soundOn?'关闭音效':'开启音效'}">${soundMark()}</button>
      <button class="icon-btn" type="button" data-action="rules">${icon('book')}规则</button>
      ${showLeave?`<button class="icon-btn" type="button" data-action="leave">${icon('exit')}离开</button>`:''}
    </div></header>`;
}

function rowButton(path,kind,label,attrs,css=''){
  return `<button type="button" class="btn ${css}" data-action="${path}" ${attrs||''}>${icon(kind)}<span>${label}</span></button>`;
}

function presetGroup(value,action){
  return `<div class="target-presets" role="group" aria-label="目标分">${TARGET_PRESETS.map(n=>
    `<button type="button" class="chip ${value===n?'active':''}" data-action="${action}" data-target="${n}" aria-pressed="${value===n}">${formatNum(n)}</button>`).join('')}</div>`;
}

function goOnline(){
  syncWelcomeFromDom();
  const value=S.welcome.server?.trim()||'';
  try {
    if(!value||/\s/.test(value)||(/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(value)&&!/^https?:\/\//i.test(value)))throw Error();
    const bare=!/^https?:\/\//i.test(value);
    const url=new URL(bare?'https://'+value:value);
    if(bare&&isPrivateAddress(url.hostname))url.protocol='http:';
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw Error();
    const room=normalizeCodeInput(url.searchParams.get('room'));
    url.hash='';url.search='';url.pathname='/';
    if(room.length===4)url.searchParams.set('room',room);
    try{localStorage.setItem('saloon4:address',url.origin);}catch{}
    location.assign(url.toString());
  }catch{
    S.welcome.error='请填写有效的大厅网址，例如 http://192.168.1.8:3000';
    renderWelcome();
  }
}

function startPassPlay(){
  syncWelcomeFromDom();
  const names=[S.welcome.name.trim()||'红岩',S.welcome.name2?.trim()||'银杉'];
  if(names[0]===names[1]){
    S.welcome.error='两个座位请使用不同的昵称';
    renderWelcome();return;
  }
  closeStream();
  resetRoomTransient();
  S.local=true;
  S.state=null;
  const table=startLocal(names,S.welcome.target);
  S.creds={playerId:table.currentPlayerId,roomCode:table.roomCode,token:'local-'+Math.random()};
  acceptState(table);
}

function returnHome(){
  if(S.local){S.welcome.screen='home';S.welcome.mode='online';}
  closeStream();
  resetRoomTransient();
  S.state=S.creds=null;
  S.local=false;
  S.welcome.error='';
  S.welcome.tab='create';
  render();
}

// One native keyboard field, four stamped digits.
function paintCodeInput(){
  const el=document.getElementById('welcomeCode');
  if(!el)return;
  document.querySelectorAll('.code-slots b').forEach((cell,i)=>{
    cell.textContent=el.value[i]||'';
    cell.classList.toggle('next',i===el.value.length);
  });
  const button=document.getElementById('joinNow');
  button.disabled=S.busy||el.value.length!==4;
  button.setAttribute('aria-label',el.value.length===4?'加入房间 '+el.value:'输入四位房间码后加入');
}
// A private rehearsal uses the actual tray and the same sampler as a scored turn.
// The replay key and faces stay in this page. No room is created.
let practice=null;
function renderPractice(){
  document.title='试掷 · 落日骰馆';
  if(!practice)practice={faces:[],rollSeed:'',keep:true};
  const {faces,keep}=practice;
  const count=faces.length;
  const result=count?'点数　'+[...faces].sort((a,b)=>a-b).join(' · '):'选一种投法，看看骰子会停在哪里';
  updateView(appEl,`<div class="trial">${renderTopbar()}
    <main class="practice-board">
      <section class="practice-felt">
        ${trayMarkup(faces,count,false,'试掷骰盘')}
        <p role="status" class="practice-result">${result}</p>
      </section>
      <section class="panel practice-panel">
        <div class="inn-cap"><span>试掷</span>${flourish()}<small>不计分</small></div>
        <div class="action-orbs">
          ${actionButton('throw','dice','掷六颗','看碰撞与回弹',true,'try-six')}
          ${actionButton('settle','star','最后一搏','单骰特写',true,'try-last')}
        </div>
        <label class="keep-felt"><input type="checkbox" id="keepFelt" ${keep?'checked':''}>保留自然落点，暂停自动排序</label>
        <div class="inn-links">
          <button type="button" class="inn-back" data-action="try-replay" ${count?'':'disabled'}>${icon('refresh')}重看刚才</button>
          <button type="button" class="inn-back" data-action="screen" data-screen="home">${icon('exit')}返回大厅</button>
        </div>
      </section>
    </main></div>`);
  mountDiceTrays();
}
async function rehearse(n){
  if(S.creds||S.rolling||!practice||(!n&&!practice.faces.length))return;
  const target=practice;
  if(n){
    target.faces=Array.from({length:n},()=>1+Math.floor(Math.random()*6));
    target.rollSeed=randomKey(8);
  }
  const roll={rollSeed:target.rollSeed,count:target.faces.length,keep:target.keep&&target.faces.length>1};
  S.rolling=true;S.rollAnim=roll;
  const label=appEl.querySelector('.practice-result');
  label.textContent=roll.count===1?'最后一搏…':'骰子翻滚中…';
  appEl.querySelectorAll('.practice-panel .orb,#keepFelt,[data-action="try-replay"]').forEach(e=>e.disabled=true);
  try{await completeRollAnimation(roll,target.faces);}
  finally{
    if(S.rollAnim===roll){
      stopRolling();S.rolling=false;
      if(practice===target)renderPractice();
    }
  }
}
function renderWelcome(){
  if(S.welcome.screen==='practice')return renderPractice();
  if(standalone||S.welcome.screen==='local')return phoneWelcome();
  const w=S.welcome;
  document.title='落日骰馆 · 四位码联机';
  const code=normalizeCodeInput(w.joinCode);
  const nav=(screen,mark,label)=>`<button type="button" class="inn-back" data-action="screen" data-screen="${screen}">${icon(mark)}${label}</button>`;
  const onlineLobby=`<div class="inn-desk rapid">
    <div class="inn-cap"><span>牌桌大厅</span>${flourish()}<small>2–10 人</small></div>
    ${S.resume?rowButton('resume','refresh','回到房间 '+esc(S.resume.roomCode),'','resume'):''}
    <label class="saloon-name">${icon('hat')}<span>昵称</span>
      <input id="welcomeName" type="text" placeholder="留空随机取名" value="${esc(w.name)}" autocomplete="off" maxlength="12" autocorrect="off" enterkeyhint="next" aria-label="昵称，留空随机取名">
    </label>
    <form id="createForm">
      <button class="entry entry-gold raise-table" type="submit" ${S.busy?'disabled':''}>
        <span class="entry-glyph">${icon('create')}</span><span class="entry-copy"><b>创建房间</b><small>生成四位码，邀请朋友</small></span>
        <span class="entry-arrow" aria-hidden="true">›</span>
      </button>
    </form>
    <div class="brass-rule"><span>输入房间码</span></div>
    <form class="code-form" id="joinForm" autocomplete="off">
      <label class="code-stamp">
        <span class="code-slots" aria-hidden="true"><b></b><b></b><b></b><b></b></span>
        <input class="room-entry" id="welcomeCode" type="text" inputmode="numeric" enterkeyhint="go" maxlength="4" pattern="[0-9]{4}" value="${esc(code)}" autocorrect="off" spellcheck="false" autocomplete="off" aria-label="四位数字房间码">
      </label>
      <button type="submit" id="joinNow" class="entry entry-jade">${icon('join')}<span>加入</span></button>
    </form>
    <p id="joinStatus" role="status" class="${w.error?'error':'hint'}" ${!w.error&&!S.busy?'hidden':''}>${esc(w.error||(S.busy?'正在连接牌桌…':''))}</p>
    <div class="inn-links">${nav('local','pair','同机双人')}${nav('about','book','联机帮助')}</div>
  </div>`;
  const guide=`<div class="inn-desk how-to"><div class="eyebrow">SUNSET SALOON · 4.0</div>
    <h2>四个数字，围坐一桌</h2><p><b>房主</b>　点「创建房间」，把四位房间码告诉朋友。在房间里设定目标分，至少两人在线就能开局。</p>
    <p><b>朋友</b>　打开同一个大厅网址，输入四个数字后点「加入」。也能点邀请链接直接填好房间码。</p>
    <p><b>大厅网址</b>　由运行开桌程序的设备或已部署的网站提供，不是朋友随意给的私人链接。直接打开同一个网址后，输入四位房间码就能加入；同一 Wi-Fi 下可打开房主显示的局域网网址，使用互联网网址时大家不必在同一网络。</p>
    <details><summary>输对了房间码，仍然找不到房间</summary><p>核对大厅网址，切勿把 localhost 或 127.0.0.1 发给朋友。开局后新玩家不能加入。刷新原标签页可以尝试恢复原座位。</p></details>
    <p class="hint">房间码只有四位，请只告诉朋友。开局前请核对名单。</p>${nav('home','hat','返回大厅')}</div>`;
  updateView(appEl,`<div class="welcome frontier instant">${renderTopbar()}
    <main class="home"><div class="poster">${sunset()}
      <div class="poster-title"><div>✦　SUNSET SALOON　✦</div><h1>落日骰馆</h1>${flourish()}</div>
      <p>六颗骰子，见好就收，还是再搏一把？</p></div>
      <section class="panel desk">${w.screen==='about'?guide:onlineLobby}</section></main></div>`);
  paintCodeInput();mountDiceTrays();
}
function waitingEntry(){
  const line=document.getElementById('joinStatus');
  if(!line)return;
  line.textContent='正在连接牌桌…';
  line.className='hint';line.hidden=false;
  for(const el of document.querySelectorAll('.rapid input, .rapid button')) el.disabled=true;
}
function roomInvitation(state){
  const source=publicOrigins[originIndex];
  const local=source&&isPrivateAddress(new URL(source).hostname);
  return `<section class="panel code-ticket">
    <div class="code-face">
      <div class="ticket-legend">${icon('star')} 房间码 ${icon('star')}</div>
      <button type="button" class="stamp-number" data-action="copy-code" aria-label="复制房间码 ${esc(state.roomCode)}">${esc(state.roomCode)}</button>
    </div>
    <div class="code-tools">
      ${source?`<p class="room-destination">${local?'同一 Wi-Fi 下打开':'朋友打开'} <b>${esc(source)}</b></p>
        <p class="slot-advice">输入上面的四位数字，点「加入」</p>`:
        '<p class="room-destination">朋友打开同一个大厅网址，输入四位码加入。</p><p class="slot-advice">本机地址不能分享，请使用启动器显示的局域网网址。</p>'}
      <div class="send-actions">${rowButton('copy-code','copy','复制房间码','','small')}
        ${source?rowButton('copy-link','link','复制邀请链接','','small jade-send'):''}
        ${publicOrigins.length>1?rowButton('next-ip','refresh','切换地址','','tiny'):''}</div>
    </div>
  </section>`;
}
function isPrivateAddress(host){
  return /^(?:localhost$|127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|.*\.local$)/i.test(host);
}


const loopback=['localhost','[::1]','0.0.0.0'].includes(location.hostname)||/^127\./.test(location.hostname);
let publicOrigins=[],originIndex=0;

async function loadInvitation(){
  if(standalone)return;
  if(loopback){
    try {
      const res=await fetch('/api/local-addresses');
      const data=await res.json();
      if(res.ok&&Array.isArray(data.origins))publicOrigins=data.origins;
    }catch{}
  }else publicOrigins=[location.origin];
  if(S.state?.state==='lobby')render();
}

function renderLobby(){
  const state=S.state;
  const host=state.hostId===S.creds.playerId;
  const missing=Math.max(0,state.limits.minPlayers-state.players.filter(p=>p.online).length);
  const rows=state.players.map(p=>`<li class="lobby-player">
    <span class="avatar" style="--hue:${hueFor(p.id)}">${esc(initialOf(p.name))}</span>
    <span class="nick">${esc(p.name)}</span>
    ${p.isHost?'<span class="tag">房主</span>':''}
    ${p.id===S.creds.playerId?'<span class="tag jade">我</span>':''}
    <span class="online-state ${p.online?'on':''}">${p.online?'在线':'离线'}</span>
    ${host&&p.id!==S.creds.playerId?rowButton('kick','remove','移出',`data-player-id="${esc(p.id)}"`,'tiny danger'):''}</li>`).join('');
  return `<div class="room-view">${renderTopbar({showConn:true,showLeave:true})}
    <main class="lobby">
      ${S.direct?directInvitation(state,host):roomInvitation(state)}
      <section class="panel saloon-list"><h2>${icon('players')}入座玩家 <small>${state.players.length} / ${state.limits.maxPlayers} 人</small></h2>
        <ul>${rows}</ul></section>
      <section class="panel setup"><h2>${icon('cup')}本桌目标 <small>先到者胜</small></h2>
        <div class="target-show">${formatNum(state.targetScore)} <small>分</small></div>
        ${host?`${presetGroup(state.targetScore,'set-target')}
          <form id="targetForm" class="target-custom">
            <input id="targetCustom" class="text-input" type="number" inputmode="numeric" min="${state.limits.minTarget}" max="${state.limits.maxTarget}" step="1" value="${esc(S.targetDraft??String(state.targetScore))}" aria-label="自定义目标总分">
            ${'<button type="submit" class="btn small">'+icon('check')+'应用</button>'}
          </form>${rowButton('start-game','dice',missing?'还差 '+missing+' 位玩家':'开始对局',missing?'disabled':'','primary start-game')}`:
          `<p class="wait-note">${icon('clock')}等待房主开始对局</p>`}
      </section>
    </main></div>`;
}


function renderPlayerCard(p,state,me){
  const current=state.state==='playing'&&state.currentPlayerId===p.id;
  const winner=state.state==='finished'&&state.winnerId===p.id;
  const pct=Math.min(100,p.score/state.targetScore*100).toFixed(1);
  return `<div class="player-card ${current?'current':''} ${winner?'winner':''}">
    <span class="avatar" style="--hue:${hueFor(p.id)}">${esc(initialOf(p.name))}</span>
    <div class="player-info">
      <div class="player-name-row"><span class="player-name" title="${esc(p.name)}">${esc(p.name)}</span>
      ${!S.local&&p.id===me?'<b class="tag jade">我</b>':''}${!p.online?'<b class="tag">离线</b>':''}${winner?icon('cup'):''}</div>
      <span class="score-value">${formatNum(p.score)}</span>
      <div class="score-bar"><span style="width:${pct}%"></span></div>
    </div></div>`;
}

function renderStage(st,current,mine){
  const done=st.state==='finished';
  const bust=st.phase==='bust'&&!S.rolling;
  const faces=S.rolling?[]:rollFacesOf(st);
  const count=S.rolling?S.rollAnim.count:faces.length||st.diceRemaining;
  const canPick=mine&&st.phase==='select'&&!S.rolling;
  let caption,message='',extra='';
  if(done){
    caption='本局已结束';
    extra=`<div class="win-stage">${icon('cup')}</div>`;
  }else if(S.rolling){
    caption=count===1?'最后一搏':'掷骰中';
    message=count===1?'本轮累计 '+formatNum(st.turnScore)+' 分':'骰子翻滚中…';
  }else if(bust){
    caption='空掷';
    message=st.bust.lost?'空掷 · 本轮 '+formatNum(st.bust.lost)+' 分归零':'空掷 · 没有计分组合';
  }else if(faces.length){
    caption=canPick?'点击计分骰，再点一次取消':'本次投掷结果';
    message=canPick?(count===1?'最后一骰 · 点选后可结算或连击':'点选要计分的骰子，再点一次取消'):'等待 '+current.name+' 选骰';
  }else{
    caption='等待投掷';
    message=st.hotDice?'连击 · 可重掷全部 6 颗':st.turnScore?'继续重投，或结算本轮分数':'单颗 1、5 可计分，也可凑三同点或顺子';
  }
  const cls=S.rolling?'is-rolling':bust?'is-bust':!faces.length?'is-ghost-tray':'';
  const combo=canPick&&S.selected.size===faces.length&&scoreExact(faces)>0;
  return `<div class="dice-stage">
    ${trayMarkup(faces,count,canPick,caption,cls)}
    <div class="stage-caption ${bust?'bust-banner':''}" role="status">${esc(message)}</div>
    ${extra}${combo?renderComboBanner():''}
    </div>`;
}

function renderComboBanner(){
  return `<div role="status" class="combo-banner">${icon('star')}连击 · 可重掷全部 6 颗</div>`;
}

function actionButton(type,mark,title,meta,enabled,action){
  return `<button type="button" class="orb ${type}" data-action="${action}" ${enabled?'':'disabled'}>
    <span class="coin">${icon(mark)}</span><span class="orb-copy"><strong>${title}</strong><small>${meta}</small></span>
  </button>`;
}

function renderControls(st,current,mine){
  const wait=(name,text)=>`<div class="wait-note">${icon(name)}<span>${esc(text)}</span></div>`;
  if(st.state==='finished')return rowButton('show-win','cup','查看结算','','primary');
  if(S.rolling)return `<div class="rolling-note ${S.rollAnim.count===1?'last-shot':''}">${flourish()}<b>${S.rollAnim.count===1?'最后一骰':'等待骰子停稳'}</b>${flourish()}</div>`;
  if(st.phase==='bust')return `<div class="empty-roll-controls" data-state="empty-roll">${wait('clock','即将轮到下一位玩家')}</div>`;
  if(!mine)return `<div class="spectating">${icon('hat')}<div>
     <strong>${esc(current.name)}${current.online?' 的回合':' 已离线'}</strong>
     <small>${current.online?'已得 '+formatNum(current.score)+' 分 · 距目标 '+formatNum(Math.max(0,st.targetScore-current.score))+' 分':'倒计时结束后自动行动'}</small>
   </div></div>`;
  if(st.phase==='await_roll'&&!st.turnScore&&!st.hotDice){
    return `<div class="action-orbs first-roll">${actionButton('throw','dice','投掷','6 颗骰子',true,'roll')}</div>`;
  }
  const selecting=st.phase==='select';
  const picked=selectedIndices();
  const pts=selecting?scoreExact(picked.map(i=>st.currentRoll[i])):0;
  const ok=selecting?pts>0:st.turnScore>0;
  const left=selecting?st.currentRoll.length-picked.length:st.diceRemaining;
  const total=st.turnScore+pts;
  const sub=!ok?'先选计分骰':left===0||st.hotDice?'重掷全部 6 颗':left===1?'最后 1 颗':'剩余 '+left+' 颗';
  const preview=pts>0?'+'+formatNum(pts)+' 分':picked.length?'组合无效':'点选骰子计分';
  return `<div class="selection-panel">
    <div class="selection-info">
      ${selecting?`<span class="selection-count">${icon('check')}已选 ${picked.length} / ${st.currentRoll.length}</span>
      <strong class="selection-preview ${picked.length&&!pts?'bad':''}" data-selection-preview>${preview}</strong>`:'已存入本轮累计'}
    </div>
    <div class="action-orbs">
      ${actionButton('reroll','refresh','重投',sub,ok,selecting?'keep-roll':'roll')}
      ${actionButton('settle','bank','结算',ok?'+'+formatNum(total)+' 分':'先选计分骰',ok,selecting?'keep-bank':'bank')}
    </div>
    </div>`;
}

function renderGame(){
  const st=S.state,me=S.creds.playerId,current=getPlayer(st.currentPlayerId);
  const mine=st.state==='playing'&&st.currentPlayerId===me,done=st.state==='finished';
  const count=S.rolling?S.rollAnim.count:rollFacesOf(st).length||st.diceRemaining;
  const title=done?(getPlayer(st.winnerId)?.name||'胜者')+' 获胜':mine&&!S.local?'轮到你了':(current?.name||'玩家')+' 的回合';
  const timer=!done&&st.deadline!=null?`<div class="timer" data-timer>
    <div class="timer-track"><div class="timer-fill" data-timer-fill></div></div>
    <div class="timer-label">${icon('clock')}<span data-timer-label>剩余时间</span> <b data-timer-seconds>--</b> 秒</div>
    </div>`:'';
  return `<div class="room-view">
    ${renderTopbar({showConn:true,showLeave:true})}
    <main class="game-layout">
      <section class="board ${mine?'is-myturn':''} ${st.phase==='bust'?'is-bust':''}">
        <div class="board-head">
          <div class="turn-who"><div class="eyebrow">${done?'FINAL SCORE':mine?'YOUR TURN':'AT THE TABLE'}</div><h2 class="turn-title">${esc(title)}</h2></div>
          <div class="turn-context">${timer}<span class="dice-count">${done?'已结束':(S.rolling?'投掷中':st.phase==='await_roll'?'待掷':'盘中')+' '+count+' 颗'}</span></div>
          <div class="turn-sum"><span class="score-label">本轮累计</span><strong class="turn-score" data-turn-score>${formatNum(st.turnScore)}</strong></div>
        </div>
        ${renderStage(st,current,mine)}
        <div id="turnControls" class="turn-controls">${renderControls(st,current,mine)}</div>
      </section>
      <aside class="panel scoreboard" aria-label="玩家计分板">
        <div class="section-title">${icon('cup')}<span>${S.local?'计分板':'房间 '+esc(st.roomCode)}</span>${S.direct?.isHost&&st.players.some(p=>!p.online)?'<button class="ranks-link" type="button" data-action="phone-invite">邀请重连</button>':''}<span class="target-note">目标 ${formatNum(st.targetScore)} 分</span>${st.players.length>2?`<button class="ranks-link" data-action="standings">${icon('players')}排行</button>`:''}</div>
        <div class="players-stack ${st.players.length>2?'many':''}">${st.players.map(p=>renderPlayerCard(p,st,me)).join('')}</div>
      </aside>
    </main></div>`;
}

function renderRulesModal(){
  const guide=SCORE_GUIDE.map(({label,score})=>`<div class="score-row"><span>${esc(label.replace('单方块','单骰'))}</span><strong>${esc(typeof score==='number'?formatNum(score):score)}</strong></div>`).join('');
  return `<div class="modal-backdrop" data-backdrop="rules"><section class="panel modal" role="dialog" aria-modal="true" aria-labelledby="rulesTitle">
    <button type="button" class="icon-btn modal-close" data-action="close-rules" aria-label="关闭规则">${icon('cross')}关闭</button>
    <div class="eyebrow">SALOON RULES</div><h2 class="modal-title" id="rulesTitle">${icon('book')}牌桌规则</h2>
    <p>轮流掷骰，最先达到目标总分的人获胜。单颗 1 计 100 分，单颗 5 计 50 分。</p>
    <div class="rules-steps">
      <p>${icon('dice')}<span><strong>投掷</strong>　掷出六颗骰子。停稳后按点数升序排列，点选可计分的组合。</span></p>
      <p>${icon('refresh')}<span><strong>重投</strong>　保留所选的分数，重掷剩下的骰子。若全选并计分，触发连击，可再掷六颗。</span></p>
      <p>${icon('bank')}<span><strong>结算</strong>　把本轮累计和新选的分数一起存入总分，换下一位。</span></p>
      <p>${icon('cross')}<span><strong>空掷</strong>　掷不出任何计分组合，本轮累计清零，换下一位。</span></p>
    </div>
    <h3>计分速查</h3><div class="score-guide">${guide}</div>
    <p>同一次掷出的骰子才能组合。每颗被选中的骰子都要计分，多组得分相加。例如 1、1、5 合计 250 分。</p>
    ${rowButton('close-rules','check','知道了','','primary')}
    </section></div>`;
}

function renderWinModal(st){
  const host=S.local||st.hostId===S.creds?.playerId;
  const alone=!S.local&&st.players.length<st.limits.minPlayers;
  const another=alone?
    '<p>其他玩家已离开，回到大厅可以重新邀请朋友。</p>'+rowButton('to-lobby','hat','返回大厅','','primary'):
    rowButton('rematch','refresh','再来一局','','primary')+rowButton('to-lobby','hat','返回大厅');
  const winner=getPlayer(st.winnerId);
  const ranks=[...st.players].sort((a,b)=>b.score-a.score).map((p,i)=>
    `<div class="rank-row"><b>${i+1}</b><span class="nick">${esc(p.name)}</span><strong>${formatNum(p.score)} 分</strong></div>`).join('');
  return `<div class="modal-backdrop win-backdrop" data-backdrop="win">
    <section class="panel modal win-card" role="dialog" aria-modal="true" aria-labelledby="winTitle">
      ${icon('cup')}<div class="eyebrow">SALOON CHAMPION</div>
      <h2 id="winTitle">${esc(winner?.name||'赢家')} 获胜</h2>${flourish()}
      <div class="ranking">${ranks}</div>
      <div class="modal-actions">
       ${host?another:'<p>等待房主开启下一局</p>'}
       ${rowButton('dismiss-win','dice','看看牌桌')}
      </div>
    </section></div>`;
}

function openPanel(kind,id){
  if(!S.creds)return;
  S.panel={kind,id};
  renderModal();
}
function closePanel(){
  S.panel=null;
  S.rulesOpen=false;
  renderModal();
}
function renderPanel(){
  const {kind,id}=S.panel;
  const st=S.state;
  if(kind==='standings'){
    const rows=[...st.players].sort((a,b)=>b.score-a.score).map((p,i)=>
      `<div class="rank-row"><b>${i+1}</b><span class="nick">${esc(p.name)}</span>${st.currentPlayerId===p.id?'<span class="tag jade">行动中</span>':''}<strong>${formatNum(p.score)} 分</strong></div>`).join('');
    return `<div class="modal-backdrop" data-backdrop="standings"><section class="modal panel standings" role="dialog" aria-modal="true" aria-labelledby="ranksTitle">
      <button type="button" class="icon-btn modal-close" data-action="close-panel">${icon('cross')}关闭</button>
      <div class="eyebrow">SCOREBOARD</div><h2 class="modal-title" id="ranksTitle">${icon('cup')}本桌排行</h2>
      <div class="hint">目标 ${formatNum(st.targetScore)} 分 · ${st.players.length} 位玩家</div>
      <div class="ranking">${rows}</div>${rowButton('close-panel','dice','返回牌桌','','primary')}
    </section></div>`;
  }
  const leaving=kind==='leave';
  const question=leaving?(S.direct?.isHost?'解散这张牌桌？':'离开这张牌桌？'):'移出这位玩家？';
  const detail=leaving?(S.direct?.isHost?'这台手机是房主。离开会断开所有玩家的连接并清空本局进度。':S.local?'本机的对局进度会清空。':'离开后将放弃当前座位和得分。'):`「${esc(getPlayer(id)?.name)}」将离开房间。`;
  return `<div class="modal-backdrop" data-backdrop="decision"><section class="modal panel decision" role="dialog" aria-modal="true" aria-labelledby="decisionTitle">
    ${icon('hat')}<h2 id="decisionTitle">${question}</h2>
    <p>${detail}</p>${flourish()}
    <div class="decisions">${rowButton('close-panel','dice','取消')}${rowButton('confirm-panel',leaving?'exit':'remove',leaving?'离开':'移出','','danger')}</div>
  </section></div>`;
}

let lastFocused;
function renderModal(){
  let html='';
  if(S.rulesOpen)html=renderRulesModal();
  else if(S.panel&&S.state)html=renderPanel();
  else if(S.state?.state==='finished'&&S.creds&&S.dismissedWinKey!==finishedKeyOf(S.state))html=renderWinModal(S.state);
  const old=modalRoot.querySelector('[data-backdrop]')?.dataset.backdrop;
  if(!old && html)lastFocused=document.activeElement;
  updateView(modalRoot,html);
  document.body.classList.toggle('modal-open',Boolean(html));
  appEl.inert=Boolean(html);
  const modal=modalRoot.querySelector('[data-backdrop]');
  if(modal&&old!==modal.dataset.backdrop)modal.querySelector('button')?.focus({preventScroll:true});
  else if(old&&!modal&&lastFocused?.isConnected)lastFocused.focus({preventScroll:true});
}


function tick() {
  const state = S.state;
  const timer = document.querySelector('[data-timer]');
  if (!state || !timer || state.state !== 'playing' || state.deadline == null) return;
  const nowServer = Date.now() - S.clockSkew;
  const remaining = state.deadline - nowServer;
  const seconds = Math.max(0, Math.ceil(remaining / 1000));
  const pct = S.deadlineTotal > 0 ? Math.max(0, Math.min(100, (remaining / S.deadlineTotal) * 100)) : 0;
  const fill = timer.querySelector('[data-timer-fill]');
  const secondsEl = timer.querySelector('[data-timer-seconds]');
  const labelEl = timer.querySelector('[data-timer-label]');
  if (fill) fill.style.width = `${pct.toFixed(1)}%`;
  if (secondsEl && secondsEl.textContent !== String(seconds)) secondsEl.textContent = String(seconds);
  timer.classList.toggle('low', remaining <= 10000 && remaining > 0);
  if (labelEl) {
    const current = getPlayer(state.currentPlayerId);
    let label = state.phase === 'bust'
      ? '即将轮到下一位'
      : current && current.online === false
        ? '离线托管倒计时'
        : state.currentPlayerId === S.creds?.playerId
          ? '剩余思考时间'
          : '等待行动';
    if (remaining <= 0) label = '即将自动执行';
    if (labelEl.textContent !== label) labelEl.textContent = label;
  }
}

function handleActionClick(actionEl) {
  const action = actionEl.dataset.action;
  switch (action) {
    case 'try-six':rehearse(6);break;
    case 'try-last':rehearse(1);break;
    case 'try-replay':rehearse(0);break;
    case 'screen':goScreen(actionEl.dataset.screen);break;
    case 'phone-invite':if(S.direct?.isHost)showPair(S.direct);break;
    case 'mode':
      if(S.busy)return;
      syncWelcomeFromDom();
      S.welcome.mode=actionEl.dataset.mode;
      S.welcome.error='';
      renderWelcome();
      break;
    case 'next-ip':
      originIndex=(originIndex+1)%publicOrigins.length;
      render();
      break;
    case 'sound':
      toggleSound();
      break;
    case 'rules':
      S.rulesOpen = true;
      renderModal();
      break;
    case 'close-rules':
      S.rulesOpen = false;
      renderModal();
      break;
    case 'leave':
      openPanel('leave');
      break;
    case 'standings':
      openPanel('standings');
      break;
    case 'close-panel':
      closePanel();
      break;
    case 'confirm-panel': {
      const prompt=S.panel;
      if(!prompt)return;
      closePanel();
      if(prompt.kind==='leave'){
        leaveRoom();
      }else if(prompt.kind==='kick')kickPlayer(prompt.id);
      break;
    }
    case 'resume':
      if (S.resume) resumeWithCreds(S.resume);
      break;
    case 'welcome-tab': {
      if(S.busy)return;
      syncWelcomeFromDom();
      S.welcome.tab = actionEl.dataset.tab === 'join' ? 'join' : 'create';
      S.welcome.error = '';
      renderWelcome();
      break;
    }
    case 'welcome-target': {
      if(S.busy)return;
      syncWelcomeFromDom();
      const value = Number(actionEl.dataset.target);
      if (TARGET_PRESETS.includes(value)) S.welcome.target = value;
      renderWelcome();
      break;
    }
    case 'copy-code':
      copyText(S.state?.roomCode || S.welcome.joinCode, '房间码已复制');
      break;
    case 'copy-link':
      copyInviteLink();
      break;
    case 'kick':
      openPanel('kick',actionEl.dataset.playerId);
      break;
    case 'start-game':
      act({ type: 'start' });
      break;
    case 'set-target': {
      const value = Number(actionEl.dataset.target);
      if (Number.isFinite(value)) setTargetValue(value);
      break;
    }
    case 'toggle-die':
      toggleDie(Number(actionEl.dataset.index));
      break;
    case 'roll':
      doRoll();
      break;
    case 'bank':
      act({ type: 'bank' });
      break;
    case 'keep-roll':
      keepAndRoll();
      break;
    case 'keep-bank':
      keepAndBank();
      break;
    case 'rematch':
      if(S.local||S.state?.players.length>=S.state?.limits?.minPlayers)act({ type: 'rematch' });
      break;
    case 'to-lobby':
      if(S.local)returnHome();else act({ type: 'toLobby' });
      break;
    case 'dismiss-win':
      S.dismissedWinKey = finishedKeyOf();
      render();
      break;
    case 'show-win':
      S.dismissedWinKey = null;
      render();
      break;
    default:
      break;
  }
}

function bindEvents() {
  const unlock = () => { if (S.soundOn && audioCtx?.state !== 'running') getAudio(); };
  for (const event of ['pointerdown', 'touchend', 'keydown', 'click']) {
    document.addEventListener(event, unlock, { capture: true, passive: true });
  }
  document.addEventListener('click', (event) => {
    const actionEl = event.target.closest('[data-action]');
    if (actionEl) {
      if (actionEl.disabled) return;
      handleActionClick(actionEl);
      return;
    }
    if(event.target.classList?.contains('modal-backdrop')){
      if(S.rulesOpen||S.panel)closePanel();
    }
  });

  appEl.addEventListener('paste',event=>{
    if(event.target.id!=='welcomeCode'||!event.clipboardData)return;
    const raw=event.clipboardData.getData('text').trim();
    const digits=raw.replace(/[０-９]/g,c=>String(c.charCodeAt(0)-65296));
    const found=digits.match(/^(?:(?:房间码[：: ]*|https?:\/\/[^\s]+[?&]room=))?(\d{4})$/i);
    if(!found&&/^\d{1,3}$/.test(digits))return;
    event.preventDefault();
    if(!found){toast('请粘贴四位数字房间码','error');return;}
    event.target.value=found[1];
    event.target.dispatchEvent(new Event('input',{bubbles:true}));
  });
  appEl.addEventListener('keydown',event=>{
    if(event.key==='Enter'&&event.target.id==='welcomeName'&&document.getElementById('welcomeCode')){
      event.preventDefault();document.getElementById('welcomeCode').focus();
    }
  });
  appEl.addEventListener('input', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    if (target.id === 'welcomeName') {
      S.welcome.name = target.value;
    } else if (target.id === 'welcomeCode') {
      const next = normalizeCodeInput(target.value);
      if (target.value !== next) target.value = next;
      S.welcome.joinCode = next;
      S.welcome.error='';
      const status=document.getElementById('joinStatus');
      if(status)status.hidden=true;
      paintCodeInput();
    } else if (target.id === 'targetCustom') {
      S.targetDraft = target.value;
    }
  });

  appEl.addEventListener('submit', (event) => {
    event.preventDefault();
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    if(form.id==='directForm')beginDirect(S.welcome.screen==='host');
    else if(form.id==='serverForm')goOnline();
    else if (form.id === 'createForm') handleCreate();
    else if (form.id === 'joinForm') handleJoin();
    else if (form.id === 'targetForm') {
      const input = document.getElementById('targetCustom');
      setTargetValue(input ? input.value : S.targetDraft);
    }
  });

  document.addEventListener('keydown', (event) => {
    if(event.key==='Escape'&&pair)closePair();
    else if(event.key==='Escape'&&(S.rulesOpen||S.panel))closePanel();
  });

  window.addEventListener('pagehide',()=>{
    if(S.creds&&!S.direct&&!S.local)closeStream();
  });
  window.addEventListener('pageshow',e=>{
    if(e.persisted&&S.creds&&!S.direct&&!S.local&&!S.es)scheduleReconnect();
  });
  window.addEventListener('online', () => {
    if (S.creds && S.streamStatus === 'reconnecting' && !S.reconnectTimer) scheduleReconnect();
  });
}

/* ---------------------------------------------------------------- 启动 */

// Pairing has its own persistent surface. An incoming score update must never
// replace a QR code, a camera view, a focused field or the underlying tray.
const pairingRoot=document.createElement('div');
pairingRoot.id='pairing';
document.body.appendChild(pairingRoot);
let pair=null;
function closeReader(){
  pair?.stop?.();
  if(pair)pair.stop=null;
}
function closePair(cancel=true){
  if(!pair)return;
  closeReader();
  const job=pair;
  pair=null;
  if(cancel){
    job.desk.cancelPair();
    if(!job.host&&job.desk!==S.direct)job.desk.shutdown();
  }
  pairingRoot.replaceChildren();
  appEl.inert=false;
  document.body.classList.remove('pairing');
  if(job.back?.isConnected)job.back.focus({preventScroll:true});
}
function showPair(desk,name=''){
  closePair();
  pair={desk,host:desk.isHost,name,stage:desk.isHost?'wait':'scan',back:document.activeElement,code:'',run:0};
  document.body.classList.add('pairing');
  appEl.inert=true;
  if(!desk.isHost)paintPair();
  else makeInvite();
}
function setPairNote(text,bad=true){
  const el=pairingRoot.querySelector('[data-pair-note]');
  if(el){el.textContent=text;el.classList.toggle('bad',bad);el.hidden=!text;if(bad&&text)el.scrollIntoView({block:'nearest'});}
}
function failPair(text){
  if(!pair)return;
  closeReader();pair.stage='fail';pair.code='';paintPair();
  setPairNote(text);
}
function paintPair(){
  if(!pair)return;
  closeReader();
  const {host,stage,code}=pair;
  const showCode=stage==='invite'||stage==='answer';
  const scan=stage==='scan'||stage==='invite';
  const button=(job,shape,label,kind='')=>`<button type="button" class="btn ${kind}" data-pair="${job}">${icon(shape)}<span>${label}</span></button>`;
  const step=host?'房主 · '+(stage==='connecting'?'连接中':'邀请朋友'):'玩家 · '+(stage==='answer'?'出示回执':'加入房间');
  const title=stage==='fail'?'暂未连接':stage==='wait'?(host?'正在生成邀请':'正在生成回执'):stage==='connecting'?'正在连接两台手机':stage==='invite'?'让朋友扫这张邀请':stage==='answer'?'让房主扫这张回执':'扫描房主的邀请';
  const text=stage==='invite'?'朋友用游戏里的「加入房间」扫码。等对方出示回执，再扫回执。':stage==='answer'?'房主在邀请页点「扫回执」。请保持此页打开，连上后会自动入座。':stage==='scan'?'确认连着同一 Wi-Fi。也可从相册选二维码，或粘贴房主发来的邀请。':stage==='connecting'?'请让两部手机都停留在游戏里。':stage==='wait'?'正在查找本机的局域网地址…':'';
  pairingRoot.innerHTML=`<div class="modal-backdrop pair-back">
    <section class="panel pair-card ${showCode?'has-code':''}" role="dialog" aria-modal="true" aria-labelledby="pairTitle">
      <div class="pair-instructions">
        <div class="pair-head"><span class="eyebrow">${step}</span>
          <button data-pair="cancel" class="icon-btn">${icon('cross')}关闭</button>
        </div>
        <h2 id="pairTitle">${title}</h2>
        ${text?`<p class="pair-hint">${text}</p>`:''}
      </div>
      ${showCode?`<div class="ticket">
        <div class="machine-code" role="img" aria-label="${host?'邀请':'回执'}二维码"></div>
        <div class="ticket-tag"><span>一人一码 · 3 分钟内配对</span>${button('copy','copy',host?'复制邀请':'复制回执','tiny')}</div>
        <textarea class="pair-copy" hidden readonly aria-label="完整连接码"></textarea>
      </div>`:''}
      <div class="pair-bottom">
        <div data-pair-note role="alert" class="pair-note" hidden></div>
        ${scan?`<div class="pair-inputs">
          <div class="scan-actions">
            ${button('camera','scan',host?'扫回执':'扫邀请','primary')}
            ${button('photo','photo','相册')}
          </div>
          <div class="scan-box" hidden>
            <video muted autoplay playsinline></video>
            <button class="icon-btn" type="button" data-pair="stop">${icon('cross')}关闭相机</button>
          </div>
          <input type="file" accept="image/*" data-photo hidden>
          <input type="file" accept="image/*" capture="environment" data-camera hidden>
          <details class="pair-text">
            <summary>粘贴${host?'回执':'邀请'}码</summary>
            <textarea class="text-input" data-pair-code aria-label="粘贴连接码" placeholder="粘贴以 SD3${host?'A':'O'} 开头的整段文字" autocorrect="off" spellcheck="false" maxlength="7500"></textarea>
            ${button('apply','check',host?'确认连接':'生成回执','small')}
          </details>
        </div>`:''}
        ${stage==='fail'?button('retry','refresh',host?'重新邀请':'重新扫码','primary'):''}
        ${stage==='answer'||stage==='connecting'?'<p class="waiting-direct">等待连接 · 请勿锁屏或切换网络</p>':''}
        ${stage==='answer'||stage==='invite'?button('retry','refresh',host?'换一张邀请':'重扫邀请','small again'):''}
      </div>
    </section></div>`;
  if(showCode){
    const slot=pairingRoot.querySelector('.machine-code');
    try{slot.innerHTML=qrMark(code);}
    catch{slot.textContent='连接信息较长，请复制文字码';slot.classList.add('code-long');}
    pairingRoot.querySelector('.pair-copy').value=code;
  }
  pairingRoot.querySelector('[data-pair=cancel]')?.focus({preventScroll:true});
}
async function makeInvite(){
  const job=pair,run=++job.run;
  job.stage='wait';job.code='';paintPair();
  try{
    const code=await job.desk.offer();
    if(!code||job!==pair||run!==pair.run)return;
    job.code=code;job.stage='invite';paintPair();
  }catch(e){if(job===pair&&run===pair.run)failPair(friendly(e));}
}
function friendly(e){
  return e?.name==='Error'||e?.name==='GameError'?e.message:'此浏览器未能建立直连。请更换网络或浏览器，确认允许本地网络访问。';
}
async function submitSignal(code){
  const job=pair;
  if(!job||job.busy||!['scan','invite'].includes(job.stage))return;
  closeReader();
  const view=pairingRoot.querySelector('.scan-box');
  if(view)view.hidden=true;
  const run=++job.run;
  job.busy=true;
  try{
    if(job.host){
      await job.desk.confirm(code);
      if(job===pair&&run===job.run){job.stage='connecting';paintPair();}
    }else{
      readSignal(code,'offer');
      job.stage='wait';paintPair();
      const answer=await job.desk.answer(code,job.name);
      if(job!==pair||run!==job.run||!answer)return;
      job.code=answer;job.stage='answer';paintPair();
    }
  }catch(e){
    if(job!==pair||run!==job.run)return;
    if(!job.host&&job.stage==='wait'){job.stage='scan';paintPair();}
    setPairNote(friendly(e));
  }finally{job.busy=false;}
}
pairingRoot.addEventListener('click',async event=>{
  const key=event.target.closest('[data-pair]')?.dataset.pair;
  if(!pair||!key)return;
  const job=pair;
  if(key==='cancel')return closePair();
  if(key==='apply')return submitSignal(pairingRoot.querySelector('[data-pair-code]').value);
  if(key==='copy'){
    const t=pairingRoot.querySelector('.pair-copy');
    const manual=()=>{t.hidden=false;t.focus();t.select();t.setSelectionRange(0,t.value.length);};
    try{
      if(navigator.clipboard?.writeText)await navigator.clipboard.writeText(job.code);
      else{manual();if(!document.execCommand('copy'))throw Error('copy');t.hidden=true;}
      if(job===pair)setPairNote(job.host?'邀请已复制，请发给这一位朋友。':'回执已复制，请发给房主。',false);
    }catch{if(job===pair){manual();setPairNote('请长按已选文字，手动复制。',false);}}
  }
  if(key==='retry'&&!job.busy){
    job.desk.cancelPair();job.run++;
    if(job.host)makeInvite();
    else{job.stage='scan';job.code='';paintPair();}
  }
  const box=pairingRoot.querySelector('.scan-box');
  if(['camera','photo','stop'].includes(key)){
    closeReader();box.hidden=true;
    if(key==='photo'){pairingRoot.querySelector('[data-photo]').click();return;}
    if(key==='stop')return;
    if(!navigator.mediaDevices?.getUserMedia){pairingRoot.querySelector('[data-camera]').click();return;}
    setPairNote('请把二维码完整放进取景框。',false);
    box.hidden=false;box.scrollIntoView({block:'nearest'});
    job.stop=cameraReader(box.querySelector('video'),submitSignal,message=>{
      if(pair===job){box.hidden=true;setPairNote(message);}
    });
  }
});
pairingRoot.addEventListener('change',async event=>{
  const file=event.target.files?.[0],job=pair;
  if(!file||!job)return;
  event.target.value='';
  setPairNote('正在识别图片…',false);
  try{const code=await scanFile(file);if(pair===job)submitSignal(code);}
  catch(e){if(pair===job)setPairNote(friendly(e));}
});


let stayAwake;
const sessionSeats=new Map();
async function wakeTable(){
  if(!S.direct||document.hidden||!navigator.wakeLock||stayAwake)return;
  try{
    const lock=await navigator.wakeLock.request('screen');
    if(!S.direct||document.hidden)return lock.release();
    stayAwake=lock;
    lock.addEventListener('release',()=>{if(stayAwake===lock)stayAwake=null;});
  }catch{}
}
function leaveDirect(message='',resume=false){
  const desk=S.direct;
  if(!desk)return;
  if(!resume&&!desk.isHost){sessionSeats.delete(desk.desk);storageRemove(storage,'saloon3:'+desk.desk);}
  closePair();S.direct=null;
  desk.shutdown(!resume);
  stayAwake?.release().catch(()=>{});stayAwake=null;
  S.welcome.screen=resume?'guest':'home';
  S.welcome.tab='create';
  S.welcome.mode='online';
  S.welcome.name=S.creds?.name||S.welcome.name;
  resetRoomTransient();returnHome();
  if(message){
    S.welcome.error=message;
    if(resume)renderWelcome();
    else toast(message);
  }
}
function setUpPhone(){
  const desk=new PhoneTable({
    state(next){
      if(S.direct!==desk)return;
      next.receivedAt=Date.now();received(next);
    },
    seat(id){
      if(sessionSeats.has(id))return sessionSeats.get(id);
      try{return JSON.parse(storageGet(storage,'saloon3:'+id));}catch{return null;}
    },
    ready(data){
      if(pair?.desk!==desk)return;
      sessionSeats.set(desk.desk,{token:data.token});
      storageSet(storage,'saloon3:'+desk.desk,JSON.stringify({token:data.token}));
      closePair(false);enterDirect(desk,data);
      toast('已入座 · '+data.roomCode);
    },
    missing(name){if(S.direct===desk)toast(name+' 暂时离线，可重新邀请恢复座位');},
    joined(name){
      if(S.direct!==desk)return;
      if(pair?.desk===desk)closePair(false);
      toast(name+' 已连接');
    },
    fail(message){if(pair?.desk===desk)failPair(message);},
    exit(text,resume){if(S.direct===desk)leaveDirect(text,resume);},
    network(online){
      if(S.direct!==desk)return;
      S.streamStatus=online?'online':'reconnecting';
      updateConnectionUI();
    }
  });
  return desk;
}
function enterDirect(desk,data){
  closeStream();resetRoomTransient();
  S.local=false;S.direct=desk;S.state=null;
  const me=data.state.players.find(p=>p.id===data.playerId);
  S.creds={playerId:me.id,roomCode:data.roomCode,token:data.token,name:me.name};
  S.streamStatus='online';
  S.welcome.error='';
  acceptState(data.state,{silent:true,force:true});
  wakeTable();
}
function beginDirect(host){
  if(S.creds||S.busy)return;
  syncWelcomeFromDom();
  const desk=setUpPhone();
  try{
    const name=validateName(S.welcome.name);
    const problem=canConnect();
    if(problem)throw Error(problem);
    if(host){
      const data=desk.host(name,S.welcome.target);
      enterDirect(desk,data);
      showPair(desk);
    }else showPair(desk,name);
  }catch(e){
    desk.shutdown();
    S.welcome.error=friendly(e);renderWelcome();
  }
}
function directInvitation(state,host){
  const full=state.players.filter(p=>p.online).length>=state.limits.maxPlayers;
  return `<section class="panel camp-invite">
    <div class="eyebrow">${host?'手机房主':'手机直连'} · ${state.players.filter(p=>p.online).length} 人在线</div>
    <div class="camp-name">${icon('hat')}牌桌 ${esc(state.roomCode)}</div>
    ${host?rowButton('phone-invite','scan',full?'已满座':'邀请朋友',full?'disabled':'','primary'):
      '<p class="hint">已与房主建立直连，请等待开局。</p>'}
    <p class="hint">${host?'每位朋友单独配对。房主请保持前台，刷新、关页或离开都会解散牌桌。':'请保持游戏在前台。如果中断，可让房主再次邀请，在同一页面重新配对。'}</p>
    <p class="camp-note">四位编号仅用于核对牌桌。</p>
  </section>`;
}
appEl.addEventListener('change',event=>{
  if(event.target.id==='keepFelt'&&practice&&!S.rolling){
    practice.keep=event.target.checked;
    mountDiceTrays();
  }
});
function goScreen(next){
  if(practice&&next!=='practice'){
    stopRolling();S.rolling=false;practice=null;
  }
  if(S.busy||S.creds)return;
  syncWelcomeFromDom();
  S.welcome.screen=next;S.welcome.error='';
  S.welcome.tab='create';S.welcome.mode=next==='local'?'local':'online';
  renderWelcome();
}
function phoneWelcome(){
  const w=S.welcome,screen=w.screen||'home';
  const host=screen==='host',guest=screen==='guest',local=screen==='local';
  const choice=(screen,mark,name,sub,accent='')=>`<button type="button" data-action="screen" data-screen="${screen}" class="entry ${accent}">
    <span class="entry-glyph">${icon(mark)}</span>
    <span class="entry-copy"><b>${name}</b><small>${sub}</small></span>
    <span class="entry-arrow" aria-hidden="true">›</span></button>`;
  const nav=(screen,mark,label)=>`<button type="button" data-action="screen" class="inn-back" data-screen="${screen}">${icon(mark)}${label}</button>`;
  const field=(id,title,ph,val)=>`<label class="field"><span>${title}</span><input type="text" autocomplete="off" autocorrect="off" maxlength="12" class="text-input" id="${id}" value="${esc(val||'')}" placeholder="${ph}"></label>`;
  const advice=host?'建房后让朋友扫你的邀请，再扫对方的回执。对局时请保持本页在前台。':
    guest?'打开房主出示的邀请，生成回执给房主扫。也支持相册和粘贴连接码。':'两人轮流使用这台设备，不需要网络。昵称可留空。';
  const err=w.error?`<p class="error" role="alert">${esc(w.error)}</p>`:'';
  let right;
  if(screen==='home'||screen==='direct'){
    let saved='';try{saved=localStorage.getItem('saloon4:address')||'';}catch{}
    right=`<div class="inn-desk offline-entrance">
      <div class="inn-cap"><span>联机房间</span>${flourish()}<small>免服务器</small></div>
      ${choice('host','create','创建房间','同一 Wi-Fi · 扫码邀请朋友入座','entry-gold')}
      ${choice('guest','scan','加入房间','扫房主邀请 · 出示回执','entry-jade')}
      ${choice('local','pair','同机双人','共用屏幕 · 轮流投掷','entry-compact')}
      <p class="hint">不用先填网址。房主点「创建房间」，朋友点「加入房间」扫码即可。</p>
      <details class="server-hall" ${saved||w.error?'open':''}>
        <summary>使用四位码联机大厅（需已有大厅网址）</summary>
        <p class="hint">电脑运行 Start.cmd 或手机运行 Lan.py 开桌程序时，程序会显示大厅网址；已部署的网站则直接打开站点。只打开本文件时，用上面的扫码直连即可，无需填写。</p>
        <form id="serverForm" class="welcome-form">
          <label class="field"><span>大厅网址</span><input id="serverUrl" aria-label="大厅网址" class="text-input" inputmode="url" autocomplete="off" autocapitalize="off" placeholder="例如 http://192.168.1.8:3000" value="${esc(w.server||saved)}"></label>
          ${err}
          <button type="submit" class="btn primary">${icon('net')}打开四位码大厅</button>
        </form>
      </details>
      <div class="inn-links">${nav('guide','book','直连帮助')}</div>
    </div>`;
  }else if(screen==='guide'){
    right=`<div class="inn-desk how-to"><div class="eyebrow">SUNSET SALOON · 4.0</div>
      <h2>围坐一桌</h2>
      <p><b>入口</b>　主界面的「创建房间」「加入房间」是同一 Wi-Fi 下的免服务器直连，不用填写网址。四位码联机大厅需要先有大厅网址，它来自开桌程序或已部署的网站，不是朋友的私人链接。</p>
      <p><b>① 同一网络</b>　每人打开这份游戏，连同一 Wi-Fi，并允许本地网络访问。热点需允许设备互访。</p>
      <p><b>② 一人一码</b>　房主创建房间。朋友选「加入房间」扫邀请，房主再扫朋友的回执。下一位使用新邀请。</p>
      <p><b>③ 开局</b>　两人入座就能开始。房主保持前台，刷新或离开会解散整桌。断线后可让房主重新邀请，用原页面配对恢复座位。</p>
      <details><summary>扫码受限或连接超时</summary>
      <p>可选二维码截图或粘贴整段连接码。只发给正在加入的朋友，3 分钟内有效。二维码在本机识别。</p>
      <p>请避开访客 Wi-Fi，确认允许局域网访问。文件预览不兼容时，可用完整版中的手机启动器在本机浏览器打开。</p>
      </details>
      <details><summary>检查本机</summary>
      <p>直连功能 · ${canConnect()||'当前窗口提供 WebRTC 接口。实际连通情况以配对为准。'}</p>
      <p>扫码方式 · ${navigator.mediaDevices?.getUserMedia?'相机、':'拍照、'}相册、粘贴。</p>
      <p>离线资源 · ${location.protocol==='file:'?'已保存在本机文件中':document.documentElement.dataset.cached==='ready'?'浏览器已缓存':'本页打开后，不需要继续连接加载页'}</p>
      <p>隐私 · 摄像头只在你主动扫码时开启。识别在本机完成，游戏不上传照片，不请求麦克风权限。</p>
      </details>${nav('home','hat','返回大厅')}</div>`;
  }else{
    const heading=host?'创建房间':guest?'加入房间':'同机双人';
    right=`<form id="${local?'createForm':'directForm'}" class="welcome-form" autocomplete="off">
      <div class="inn-title">${icon(local?'pair':guest?'scan':'create')}<h2>${heading}</h2></div>
      <div class="${local?'name-pair':'names'}">
      ${field('welcomeName',local?'一号座':'你的昵称',local?'红岩':'输入昵称',w.name)}
      ${local?field('welcomeName2','二号座','银杉',w.name2):''}</div>
      ${guest?'':`<div class="field"><span>目标分　<small>先到者胜</small></span>${presetGroup(w.target,'welcome-target')}</div>`}
      ${err}<p class="help">${advice}</p>
      <button id="directGo" class="submit-btn btn primary" type="submit">${icon(guest?'scan':host?'create':'dice')}${guest?'接收邀请':host?'建房并邀请':'开始同机对局'}</button>
      ${nav('home','hat','返回大厅')}
    </form>`;
  }
  const label=local?'两人同机，轮流出手。':'各用手机联机，或同机轮流投掷';
  const page=`<div class="welcome frontier">${renderTopbar()}
    <main class="home"><div class="poster">${sunset()}
      <div class="poster-title"><div>✦　SUNSET SALOON　✦</div><h1>落日骰馆</h1>${flourish()}</div>
      <p>${label}</p></div><section class="panel desk">${right}</section></main></div>`;
  updateView(appEl,page);mountDiceTrays();
}


function init() {
  bindEvents();
  const params = new URLSearchParams(window.location.search);
  const devPractice=location.hash.toLowerCase()==='#practice'||params.get('dev')==='practice';
  if(devPractice && !params.get('room'))S.welcome.screen='practice';
  window.addEventListener('resize', scheduleTrayLayout);
  window.addEventListener('orientationchange', () => {
    window.setTimeout(scheduleTrayLayout, 120);
  });
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden&&pair?.stop){closeReader();const box=pairingRoot.querySelector('.scan-box');if(box)box.hidden=true;}
    if(!document.hidden&&S.direct){S.direct.resume();wakeTable();}
    if(document.hidden)S.rollAnim?.finish?.(true);
    else scheduleTrayLayout();
  });
  if(standalone){
    window.addEventListener('beforeunload',event=>{
      if(!S.direct?.isHost)return;
      event.preventDefault();event.returnValue='';
    });
    renderWelcome();return;
  }
  loadInvitation();
  const rawRoom=(params.get('room')||'').trim();
  const urlRoom = /^[0-9０-９]{4}$/.test(rawRoom) ? normalizeCodeInput(rawRoom) : '';
  const current = loadCurrent();

  if (urlRoom) {
    S.welcome.tab = 'join';
    S.welcome.joinCode = urlRoom;
    const saved = loadCreds(urlRoom);
    if (saved) {
      S.welcome.name = saved.name || current?.name || '';
      renderLoading(`正在回到房间 ${urlRoom}…`);
      resumeWithCreds(saved);
      return;
    }
    if (current) {
      S.resume = current;
      S.welcome.name = current.name || '';
    }
    renderWelcome();
    return;
  }

  if (current) {
    S.resume = current;
    S.welcome.name = current.name || '';
  }
  renderWelcome();
}

if('requestIdleCallback' in window)window.requestIdleCallback(warmSolver,{timeout:1000});
else setTimeout(warmSolver,250);
setInterval(tick, 200);
init();
