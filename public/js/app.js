/* 六骰 · Farkle 前端单页应用（零依赖 ES Module） */
import { scoreExact, SCORE_GUIDE, bestSelection } from './scoring.js';

const appEl = document.getElementById('app');
const modalRoot = document.getElementById('modalRoot');
const toastRoot = document.getElementById('toastRoot');

const ROOM_KEY_PREFIX = 'liudice:room:';
const CURRENT_KEY = 'liudice:current';
const SOUND_KEY = 'liudice:sound';

const TARGET_PRESETS = [5000, 10000, 15000, 20000];
const LOG_ICONS = {
  join: '👋',
  leave: '🚪',
  kick: '👢',
  info: 'ℹ️',
  start: '🎬',
  roll: '🎲',
  keep: '✋',
  bank: '💰',
  bust: '💥',
  win: '🏆',
};
const CONFETTI_COLORS = ['#ffc55f', '#55e2c2', '#ff7466', '#9a93ff', '#fff2c9', '#6fb9ff'];

/* 骰盘里每颗骰子都由一个真正的 3D 立方体组成：六个面固定渲染，
   通过旋转立方体把目标点数朝向镜头。相对面点数之和为 7。 */
const DIE_FACES = [
  ['front', 1],
  ['back', 6],
  ['right', 3],
  ['left', 4],
  ['top', 5],
  ['bottom', 2],
];
const FACE_PIPS = {
  1: [[2, 2]],
  2: [[1, 1], [3, 3]],
  3: [[1, 1], [2, 2], [3, 3]],
  4: [[1, 1], [3, 1], [1, 3], [3, 3]],
  5: [[1, 1], [3, 1], [2, 2], [1, 3], [3, 3]],
  6: [[1, 1], [3, 1], [1, 2], [3, 2], [1, 3], [3, 3]],
};
const FACE_ROTATION = {
  1: [0, 0],
  2: [90, 0],
  3: [0, -90],
  4: [0, 90],
  5: [-90, 0],
  6: [0, 180],
};
const ROLL_TIMING = Object.freeze({
  launch: 560,
  settle: 440,
  scatterHold: 260,
  gather: 470,
  stagger: 32,
});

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
  rollAnimSeq: 0,
  pendingState: null,
  selected: new Set(),
  selectionKey: '',
  maxLogId: 0,
  dismissedWinKey: null,
  rulesOpen: false,
  soundOn: loadSoundPref(),
  welcome: { tab: 'create', name: '', joinCode: '', target: 10000, error: '' },
  resume: null,
  targetDraft: null,
};

/* ---------------------------------------------------------------- 基础工具 */

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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

function formatClock(ts) {
  const date = new Date(ts);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function hueFor(id) {
  let hash = 0;
  for (const ch of String(id || '')) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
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
  const stored = storageGet(window.localStorage, SOUND_KEY);
  return stored !== 'off';
}

function validCreds(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const roomCode = String(raw.roomCode || '').trim().toUpperCase();
  const token = String(raw.token || '');
  if (!/^[A-Z0-9]{4}$/.test(roomCode) || !token) return null;
  return {
    roomCode,
    token,
    playerId: String(raw.playerId || ''),
    name: String(raw.name || '').slice(0, 24),
  };
}

function loadCreds(roomCode) {
  const raw = storageGet(window.sessionStorage, `${ROOM_KEY_PREFIX}${roomCode}`);
  if (!raw) return null;
  try {
    return validCreds(JSON.parse(raw));
  } catch {
    return null;
  }
}

function loadCurrent() {
  const raw = storageGet(window.sessionStorage, CURRENT_KEY);
  if (!raw) return null;
  try {
    return validCreds(JSON.parse(raw));
  } catch {
    return null;
  }
}

function saveCreds(creds) {
  const payload = JSON.stringify(creds);
  storageSet(window.sessionStorage, `${ROOM_KEY_PREFIX}${creds.roomCode}`, payload);
  storageSet(window.sessionStorage, CURRENT_KEY, payload);
}

function clearSavedRoom(roomCode) {
  storageRemove(window.sessionStorage, `${ROOM_KEY_PREFIX}${roomCode}`);
  const current = loadCurrent();
  if (!current || current.roomCode === roomCode) storageRemove(window.sessionStorage, CURRENT_KEY);
}

function setUrlRoom(roomCode) {
  const url = new URL(window.location.href);
  if (roomCode) url.searchParams.set('room', roomCode);
  else url.searchParams.delete('room');
  const query = url.searchParams.toString();
  window.history.replaceState(null, '', `${url.pathname}${query ? `?${query}` : ''}${url.hash}`);
}

async function post(path, body) {
  let res;
  try {
    res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    });
  } catch {
    const error = new Error('连不上服务器，请检查网络后重试');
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
  if (!res.ok || !data.ok) {
    const error = new Error(data.error || `请求失败（${res.status}）`);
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

function getAudio() {
  if (!S.soundOn) return null;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  try {
    if (!audioCtx) audioCtx = new AC();
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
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
    osc.connect(gain).connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.03);
  } catch {
    /* ignore audio errors */
  }
}

function rattle() {
  const ctx = getAudio();
  if (!ctx) return;
  try {
    if (!noiseBuf) {
      const len = Math.floor(ctx.sampleRate * 0.12);
      noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i += 1) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    }
    const t0 = ctx.currentTime;
    for (let i = 0; i < 5; i += 1) {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 700 + i * 260;
      filter.Q.value = 0.8;
      const gain = ctx.createGain();
      const start = t0 + i * 0.055;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.16, start + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.09);
      src.connect(filter).connect(gain).connect(ctx.destination);
      src.start(start);
      src.stop(start + 0.11);
    }
  } catch {
    /* ignore audio errors */
  }
}

function playEventSound(kind) {
  if (!S.soundOn) return;
  switch (kind) {
    case 'roll':
      rattle();
      break;
    case 'keep':
      tone(620, 0, 0.08, 'triangle', 0.035);
      break;
    case 'bank':
      tone(660, 0, 0.12, 'sine', 0.05);
      tone(880, 0.09, 0.17, 'sine', 0.05);
      break;
    case 'bust':
      tone(260, 0, 0.28, 'sawtooth', 0.045, 90);
      tone(170, 0.16, 0.3, 'square', 0.03, 64);
      break;
    case 'win':
      [523.25, 659.25, 783.99, 1046.5].forEach((freq, index) => {
        tone(freq, index * 0.11, 0.32, 'triangle', 0.055);
      });
      tone(1318.5, 0.44, 0.55, 'sine', 0.04);
      break;
    default:
      break;
  }
}

function updateSoundButtons() {
  document.querySelectorAll('[data-action="sound"]').forEach((btn) => {
    btn.classList.toggle('off', !S.soundOn);
    btn.setAttribute('aria-label', S.soundOn ? '关闭音效' : '开启音效');
    btn.innerHTML = `<span aria-hidden="true">${S.soundOn ? '🔊' : '🔇'}</span><span class="icon-btn-label">${S.soundOn ? '音效 开' : '音效 关'}</span>`;
  });
}

function toggleSound() {
  S.soundOn = !S.soundOn;
  storageSet(window.localStorage, SOUND_KEY, S.soundOn ? 'on' : 'off');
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

function maxLogIdOf(state) {
  return (state?.log || []).reduce((max, entry) => Math.max(max, entry.id || 0), 0);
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
    S.clockSkew = Date.now() - newState.now;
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

  S.state = newState;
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
  S.pendingState = null;
}

function scheduleReconnect() {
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
  const es = new EventSource(`/api/stream?room=${encodeURIComponent(room)}&token=${encodeURIComponent(token)}`);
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
    if (S.rolling) {
      if (!S.state || next.version > S.state.version) S.pendingState = next;
      return;
    }
    if (shouldAnimateIncomingRoll(next)) {
      updateConnectionUI();
      startObservedRoll(next, rollFacesOf(next));
      return;
    }
    acceptState(next);
    updateConnectionUI();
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
  const labels = { online: '已连接', connecting: '连接中', reconnecting: '重连中' };
  el.className = `conn-badge ${S.streamStatus}`;
  el.textContent = labels[S.streamStatus] || '连接中';
}

function handleEvicted(message) {
  const oldRoom = S.creds?.roomCode || '';
  const oldName = S.creds?.name || S.welcome.name || '';
  closeStream();
  stopRolling();
  S.rolling = false;
  S.busy = false;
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
  S.pendingState = null;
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
  if (S.busy || !S.creds) return;
  if (!window.confirm('确定要离开房间吗？')) return;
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
  S.welcome = { tab: 'create', name: creds.name || '', joinCode: '', target: 10000, error: '' };
  setUrlRoom(null);
  renderWelcome();
  renderModal();
  toast(networkFailed ? '已离开房间（网络异常，座位稍后自动清理）' : '已离开房间');
}

async function handleCreate() {
  if (S.busy) return;
  syncWelcomeFromDom();
  const name = S.welcome.name.trim();
  if (!name) {
    S.welcome.error = '先给自己起个昵称吧';
    renderWelcome();
    return;
  }
  S.busy = true;
  S.welcome.error = '';
  try {
    const data = await post('/api/create', { name, targetScore: Number(S.welcome.target) });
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
  const code = S.welcome.joinCode.trim().toUpperCase();
  if (!name) {
    S.welcome.error = '先给自己起个昵称吧';
    renderWelcome();
    return;
  }
  if (!/^[A-Z0-9]{4}$/.test(code)) {
    S.welcome.error = '请输入 4 位房间码';
    renderWelcome();
    return;
  }
  S.busy = true;
  S.welcome.error = '';
  try {
    const data = await post('/api/join', { roomCode: code, name });
    S.busy = false;
    const me = data.state?.players?.find((p) => p.id === data.playerId);
    enterRoom({ roomCode: data.roomCode || code, token: data.token, playerId: data.playerId, name: me?.name || name }, data.state);
  } catch (err) {
    S.busy = false;
    S.welcome.error = err.message;
    renderWelcome();
  }
}

function syncWelcomeFromDom() {
  const nameEl = document.getElementById('welcomeName');
  if (nameEl) S.welcome.name = nameEl.value;
  const codeEl = document.getElementById('welcomeCode');
  if (codeEl) S.welcome.joinCode = normalizeCodeInput(codeEl.value);
}

function normalizeCodeInput(value) {
  return String(value || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 4);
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

function pipsMarkup(face) {
  return (FACE_PIPS[face] || FACE_PIPS[1])
    .map(([col, row]) => `<span class="pip" style="--col:${col};--row:${row}"></span>`)
    .join('');
}

function cubeFacesMarkup() {
  return DIE_FACES.map(
    ([side, face]) =>
      `<span class="die-face face-${side}" data-face="${face}">${pipsMarkup(face)}</span>`
  ).join('');
}

function faceTransform(face, tilt = 0) {
  const [rx, ry] = FACE_ROTATION[face] || FACE_ROTATION[1];
  return `rotateX(${rx}deg) rotateY(${ry}deg) rotateZ(${tilt}deg)`;
}

function orderedRoll(roll = []) {
  return roll
    .map((face, index) => ({ face: Number(face), index }))
    .sort((a, b) => a.face - b.face || a.index - b.index);
}

const DIE_TONE_COUNT = 6;

/** 每局每次掷骰给每颗骰子分配稳定但随机的色系，选骰重绘时颜色不会跳变。 */
function dieToneOf(rollSeq, index) {
  const seq = (Number(rollSeq) || 0) + 1;
  const raw = Math.sin(seq * 12.9898 + (index + 1) * 78.233) * 43758.5453;
  return Math.floor((raw - Math.floor(raw)) * DIE_TONE_COUNT);
}

function rollFacesOf(state) {
  if (!state) return [];
  if (state.phase === 'select' && Array.isArray(state.currentRoll)) return state.currentRoll.map(Number);
  if (state.phase === 'bust' && state.bust && Array.isArray(state.bust.roll)) return state.bust.roll.map(Number);
  return [];
}

function rollInitialPose(index) {
  return {
    rx: ((index * 97 + 43) % 360) - 180,
    ry: ((index * 67 + 119) % 360) - 180,
    rz: ((index * 53 + 17) % 121) - 60,
  };
}

function renderCube(face, { tilt = 0, faceUp = true } = {}) {
  return `<span class="die-cube" style="transform:${faceTransform(faceUp ? face : 1, tilt)}" aria-hidden="true">${cubeFacesMarkup()}</span>`;
}

function renderStaticTray(roll, { interactive = false, bust = false, label = '骰盘', rollSeq = 0 } = {}) {
  const dice = orderedRoll(roll)
    .map(({ face, index }, slot) => {
      const tone = `tone-${dieToneOf(rollSeq, index)}`;
      if (interactive) {
        const selected = S.selected.has(index);
        return `<button type="button" class="tray-die ${tone} is-interactive${selected ? ' selected' : ''}" data-action="toggle-die" data-index="${index}" data-face="${face}" data-slot="${slot}" aria-label="${face} 点骰子，${selected ? '已选中，点击取消' : '点击选中'}" aria-pressed="${selected}">
          <span class="tray-die-shadow" aria-hidden="true"></span>
          <span class="die-cube" style="transform:${faceTransform(face)}" aria-hidden="true">${cubeFacesMarkup()}</span>
          <span class="tray-check" aria-hidden="true">✓</span>
        </button>`;
      }
      return `<div class="tray-die ${tone} is-static" data-slot="${slot}" data-face="${face}" aria-hidden="true">
        <span class="tray-die-shadow" aria-hidden="true"></span>
        <span class="die-cube" style="transform:${faceTransform(face)}" aria-hidden="true">${cubeFacesMarkup()}</span>
      </div>`;
    })
    .join('');
  return `<div class="dice-tray${bust ? ' is-bust' : ''}" role="group" aria-label="${esc(label)}">
    <span class="tray-mark" aria-hidden="true">FARKLE</span>
    ${dice}
  </div>`;
}

function renderGhostTray(count) {
  const ghosts = Array.from(
    { length: Math.max(0, count) },
    (_, slot) =>
      `<div class="tray-die is-ghost" data-slot="${slot}" aria-hidden="true"><span class="tray-slot"></span></div>`
  ).join('');
  return `<div class="dice-tray is-ghost-tray" role="group" aria-label="骰盘，等待投掷">
    <span class="tray-mark" aria-hidden="true">FARKLE</span>
    ${ghosts}
  </div>`;
}

function renderRollingTray(count, rollId, rollSeq = 0) {
  const dice = Array.from({ length: Math.max(1, count) }, (_, index) => {
    const pose = rollInitialPose(index);
    const transform = `rotateX(${pose.rx}deg) rotateY(${pose.ry}deg) rotateZ(${pose.rz}deg)`;
    return `<div class="tray-die tone-${dieToneOf(rollSeq, index)} is-rolling" data-roll-index="${index}" aria-hidden="true">
      <span class="tray-die-shadow" aria-hidden="true"></span>
      <span class="die-cube" data-rx="${pose.rx}" data-ry="${pose.ry}" data-rz="${pose.rz}" style="transform:${transform}">${cubeFacesMarkup()}</span>
    </div>`;
  }).join('');
  return `<div class="dice-tray is-rolling" data-roll-id="${rollId}" role="group" aria-label="正在掷骰子">
    <span class="tray-mark" aria-hidden="true">FARKLE</span>
    ${dice}
  </div>`;
}

function finalRowPositions(count, trayWidth, dieSize) {
  if (!count) return [];
  let gap = count > 1 ? Math.max(2, Math.min(12, trayWidth * 0.012)) : 0;
  const maxSpan = Math.max(dieSize, trayWidth - dieSize * 0.44);
  const needed = count * dieSize + (count - 1) * gap;
  if (needed > maxSpan && count > 1) {
    gap = Math.max(0, (maxSpan - count * dieSize) / (count - 1));
  }
  const span = count * dieSize + (count - 1) * gap;
  const startCenter = -span / 2 + dieSize / 2;
  return Array.from({ length: count }, (_, slot) => ({
    x: startCenter + slot * (dieSize + gap),
    y: 0,
  }));
}

function layoutStaticTray(tray) {
  if (!tray || tray.classList.contains('is-rolling')) return;
  const dice = [...tray.querySelectorAll('.tray-die[data-slot]')];
  if (!dice.length) return;
  const rect = tray.getBoundingClientRect();
  const width = tray.clientWidth || rect.width;
  const dieSize = parseFloat(getComputedStyle(dice[0]).width) || dice[0].offsetWidth;
  if (!width || !dieSize) return;
  const positions = finalRowPositions(dice.length, width, dieSize);
  dice.forEach((el) => {
    const slot = Number(el.dataset.slot);
    const pos = positions[slot] || { x: 0, y: 0 };
    el.style.setProperty('--x', `${pos.x.toFixed(2)}px`);
    el.style.setProperty('--y', `${pos.y.toFixed(2)}px`);
  });
  tray.dataset.dieSize = dieSize.toFixed(2);
}

function prefersReducedMotion() {
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function scatterDicePlan(count, tray, dieSize) {
  const width = tray.clientWidth || tray.getBoundingClientRect().width;
  const height = tray.clientHeight || tray.getBoundingClientRect().height;
  const style = getComputedStyle(tray);
  const radius = Math.max(
    0,
    (parseFloat(style.borderTopLeftRadius) || Math.min(width, height) * 0.12) -
      (parseFloat(style.borderLeftWidth) || 0)
  );
  const halfBox = dieSize / 2 + 4;
  const maxX = Math.max(0, width / 2 - halfBox);
  const maxY = Math.max(0, height / 2 - halfBox);
  const fits = (x, y) => {
    const ax = Math.abs(x);
    const ay = Math.abs(y);
    if (ax > width / 2 - halfBox || ay > height / 2 - halfBox) return false;
    const inCornerX = ax > width / 2 - radius;
    const inCornerY = ay > height / 2 - radius;
    if (!inCornerX || !inCornerY) return true;
    const dx = ax + halfBox - (width / 2 - radius);
    const dy = ay + halfBox - (height / 2 - radius);
    return dx * dx + dy * dy <= radius * radius;
  };
  const plan = [];
  for (let i = 0; i < count; i += 1) {
    let best = null;
    let bestMin = -1;
    for (let t = 0; t < 36; t += 1) {
      const x = (Math.random() * 2 - 1) * maxX;
      const y = (Math.random() * 2 - 1) * maxY;
      if (!fits(x, y)) continue;
      let minDist = plan.length ? Infinity : dieSize * 4;
      for (const other of plan) {
        minDist = Math.min(minDist, Math.hypot(x - other.x, y - other.y));
      }
      if (minDist > bestMin) {
        bestMin = minDist;
        best = { x, y };
      }
      if (minDist > dieSize * 1.4) break;
    }
    if (!best) {
      for (let t = 0; t < 200; t += 1) {
        const x = (Math.random() * 2 - 1) * maxX;
        const y = (Math.random() * 2 - 1) * maxY;
        if (fits(x, y)) {
          best = { x, y };
          break;
        }
      }
    }
    if (!best) best = { x: 0, y: 0 };
    plan.push({ x: best.x, y: best.y, tilt: (Math.random() * 2 - 1) * 7 });
  }
  return plan;
}

function launchKeyframes(start, land, dieSize, phase) {
  const frames = [];
  const steps = 14;
  for (let k = 0; k <= steps; k += 1) {
    const t = k / steps;
    const ease = 1 - Math.pow(1 - t, 3);
    const x = start.x + (land.x - start.x) * ease + Math.sin(t * Math.PI * 2 + phase) * dieSize * 0.15 * (1 - t);
    const hop = -Math.abs(Math.sin(t * Math.PI * 2.5 + phase * 0.7)) * dieSize * 0.34 * (1 - t) * (1 - t * 0.25);
    const y = start.y + (land.y - start.y) * ease + hop;
    const pop = 0.86 + 0.14 * ease + Math.sin(Math.PI * Math.max(0, Math.min(1, (t - 0.58) / 0.42))) * 0.02;
    frames.push({
      transform: `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) scale(${pop.toFixed(3)})`,
      offset: t,
    });
  }
  return frames;
}

function startCubeSpin(cube, index) {
  const rx = Number(cube.dataset.rx) || 0;
  const ry = Number(cube.dataset.ry) || 0;
  const rz = Number(cube.dataset.rz) || 0;
  const dirX = (index % 2 === 0 ? 1 : -1) * (1 + Math.floor(Math.random() * 2));
  const dirY = (Math.random() < 0.5 ? 1 : -1) * (1 + Math.floor(Math.random() * 2));
  const dirZ = Math.random() < 0.5 ? 1 : -1;
  return cube.animate(
    [
      { transform: `rotateX(${rx}deg) rotateY(${ry}deg) rotateZ(${rz}deg)` },
      {
        transform: `rotateX(${rx + 360 * dirX}deg) rotateY(${ry + 360 * dirY}deg) rotateZ(${rz + 180 * dirZ}deg)`,
      },
    ],
    { duration: 360 + Math.random() * 140, iterations: Infinity, easing: 'linear' }
  );
}

function mountRollingTray(tray) {
  const roll = S.rollAnim;
  if (!roll || !tray || tray.dataset.rollMounted === String(roll.id)) return;
  const dice = [...tray.querySelectorAll('.tray-die.is-rolling')];
  if (!dice.length) return;
  const rect = tray.getBoundingClientRect();
  const width = tray.clientWidth || rect.width;
  const height = tray.clientHeight || rect.height;
  const dieSize = parseFloat(getComputedStyle(dice[0]).width) || dice[0].offsetWidth;
  if (!width || !height || !dieSize) return;
  tray.dataset.rollMounted = String(roll.id);
  const trayRect = { width, height };
  if (prefersReducedMotion()) {
    const positions = finalRowPositions(dice.length, trayRect.width, dieSize);
    dice.forEach((el, index) => {
      const pos = positions[index] || { x: 0, y: 0 };
      el.style.transform = `translate3d(${pos.x.toFixed(2)}px, ${pos.y.toFixed(2)}px, 0)`;
    });
    roll.visual = { reduced: true, tray, trayRect, dieSize, visuals: [] };
    return;
  }
  const plan = scatterDicePlan(dice.length, tray, dieSize);
  const startY = trayRect.height / 2 - dieSize * 0.8;
  const mountedAt = performance.now();
  const visuals = dice.map((el, index) => {
    const land = plan[index] || { x: 0, y: 0, tilt: 0 };
    const start = {
      x: (Math.random() * 2 - 1) * Math.min(trayRect.width * 0.16, dieSize * 1.6),
      y: startY + (Math.random() * 2 - 1) * dieSize * 0.12,
    };
    const cube = el.querySelector('.die-cube');
    const wrapperAnim = el.animate(launchKeyframes(start, land, dieSize, Math.random() * Math.PI * 2), {
      duration: ROLL_TIMING.launch,
      easing: 'linear',
      fill: 'both',
    });
    const spin = startCubeSpin(cube, index);
    return { el, cube, land, wrapperAnim, spin };
  });
  roll.visual = { tray, trayRect, dieSize, mountedAt, visuals };
}

function matrixForTransform(el, transform) {
  const previous = el.style.transform;
  el.style.transform = transform;
  const matrix = getComputedStyle(el).transform;
  el.style.transform = previous;
  return matrix;
}

async function completeRollAnimation(roll, finalFaces) {
  const visual = roll.visual;
  if (!visual) {
    await sleep(ROLL_TIMING.launch);
    return true;
  }
  if (visual.reduced) return true;
  const launchRemaining = Math.max(0, ROLL_TIMING.launch - (performance.now() - visual.mountedAt));
  if (launchRemaining > 0) await sleep(launchRemaining);
  if (S.rollAnim !== roll || !document.contains(visual.tray)) return false;

  // 骰子落地后，把旋转中的立方体减速停到对应点数朝向，并带一点回弹。
  const settled = visual.visuals.map((item, index) => {
    const startMatrix = getComputedStyle(item.cube).transform;
    item.spin.cancel();
    const face = finalFaces[index] ?? 1;
    const tilt = item.land.tilt || 0;
    const finalTiltTransform = faceTransform(face, tilt);
    const finalMatrix = matrixForTransform(item.cube, finalTiltTransform);
    const overshoot = `${finalTiltTransform} rotateX(${((Math.random() * 2 - 1) * 16).toFixed(2)}deg) rotateY(${((Math.random() * 2 - 1) * 18).toFixed(2)}deg)`;
    const overshootMatrix = matrixForTransform(item.cube, overshoot);
    item.cube.style.transform = startMatrix;
    item.settleAnim = item.cube.animate(
      [
        { transform: startMatrix, offset: 0, easing: 'cubic-bezier(0.25, 0.6, 0.3, 1)' },
        { transform: overshootMatrix, offset: 0.7, easing: 'cubic-bezier(0.3, 0.6, 0.35, 1)' },
        { transform: finalMatrix, offset: 1 },
      ],
      { duration: ROLL_TIMING.settle, fill: 'both' }
    );
    return item.settleAnim.finished.catch(() => {});
  });
  await Promise.all(settled);
  if (S.rollAnim !== roll) return false;

  visual.visuals.forEach((item, index) => {
    item.cube.style.transform = faceTransform(finalFaces[index] ?? 1, item.land.tilt || 0);
    try {
      item.settleAnim.cancel();
    } catch {
      /* ignore */
    }
  });
  await sleep(ROLL_TIMING.scatterHold);
  if (S.rollAnim !== roll) return false;

  // 停稳展示片刻后，让每颗骰子飞回骰盘中央，并按点数从小到大排好、摆正。
  const positions = finalRowPositions(visual.visuals.length, visual.trayRect.width, visual.dieSize);
  const slotByIndex = new Map(orderedRoll(finalFaces).map((die, slot) => [die.index, slot]));
  const tasks = visual.visuals.map((item, index) => {
    const slot = slotByIndex.has(index) ? slotByIndex.get(index) : index;
    const dest = positions[slot] || { x: 0, y: 0 };
    const { x: fromX, y: fromY } = item.land;
    item.el.style.transform = `translate3d(${fromX.toFixed(2)}px, ${fromY.toFixed(2)}px, 0)`;
    try {
      item.wrapperAnim.cancel();
    } catch {
      /* ignore */
    }
    const delay = slot * ROLL_TIMING.stagger;
    const midX = fromX + (dest.x - fromX) * 0.55;
    const midY = fromY + (dest.y - fromY) * 0.55 - visual.dieSize * 0.22;
    const face = finalFaces[index] ?? 1;
    const tilt = item.land.tilt || 0;
    item.gatherAnim = item.el.animate(
      [
        { transform: `translate3d(${fromX.toFixed(2)}px, ${fromY.toFixed(2)}px, 0)`, offset: 0 },
        { transform: `translate3d(${midX.toFixed(2)}px, ${midY.toFixed(2)}px, 0)`, offset: 0.55 },
        { transform: `translate3d(${dest.x.toFixed(2)}px, ${dest.y.toFixed(2)}px, 0)`, offset: 1 },
      ],
      { duration: ROLL_TIMING.gather, delay, easing: 'cubic-bezier(0.22, 0.75, 0.24, 1)', fill: 'both' }
    );
    item.straightenAnim = item.cube.animate(
      [
        { transform: faceTransform(face, tilt) },
        { transform: faceTransform(face, 0) },
      ],
      { duration: ROLL_TIMING.gather, delay, easing: 'cubic-bezier(0.25, 0.7, 0.3, 1)', fill: 'both' }
    );
    return item.gatherAnim.finished.catch(() => {});
  });
  await Promise.all(tasks);
  return S.rollAnim === roll;
}

function mountDiceTrays() {
  document.querySelectorAll('.dice-tray').forEach((tray) => {
    if (tray.classList.contains('is-rolling')) mountRollingTray(tray);
    else layoutStaticTray(tray);
  });
}

let trayLayoutFrame = 0;

function scheduleTrayLayout() {
  if (typeof window.requestAnimationFrame !== 'function') return;
  if (trayLayoutFrame) window.cancelAnimationFrame(trayLayoutFrame);
  trayLayoutFrame = window.requestAnimationFrame(() => {
    trayLayoutFrame = 0;
    mountDiceTrays();
  });
}

function stopRolling() {
  const roll = S.rollAnim;
  if (roll?.visual?.visuals) {
    for (const item of roll.visual.visuals) {
      for (const key of ['wrapperAnim', 'spin', 'settleAnim', 'gatherAnim', 'straightenAnim']) {
        try {
          item[key]?.cancel();
        } catch {
          /* ignore */
        }
      }
    }
  }
  S.rollAnim = null;
}

/** 动画期间 SSE 可能已送来更新的一版状态；动画结束后优先采用最新版本，避免停在旧局面。 */
function takeLatestState(fallback) {
  const pending = S.pendingState;
  S.pendingState = null;
  if (pending && (!fallback || pending.version > fallback.version)) return pending;
  return fallback;
}

async function doRoll() {
  if (S.busy || S.rolling || !S.creds || !S.state) return;
  const st = S.state;
  if (st.state !== 'playing' || st.phase !== 'await_roll' || st.currentPlayerId !== S.creds.playerId) return;
  const count = Math.max(1, Math.min(6, st.diceRemaining || 6));
  const token = S.creds.token;
  const roomCode = S.creds.roomCode;
  const roll = {
    id: (S.rollAnimSeq = (S.rollAnimSeq || 0) + 1),
    count,
    rollSeq: (Number(st.rollSeq) || 0) + 1,
    observer: false,
    startedAt: performance.now(),
  };
  S.busy = true;
  S.rolling = true;
  S.selected = new Set();
  S.rollAnim = roll;
  render();
  const stillAlive = () => S.rollAnim === roll && S.creds && S.creds.token === token && S.creds.roomCode === roomCode;
  try {
    const data = await post('/api/action', { roomCode, token, type: 'roll' });
    if (!stillAlive()) return;
    const faces = rollFacesOf(data.state);
    if (!faces.length) throw new Error('服务器没有返回骰子点数');
    const completed = await completeRollAnimation(roll, faces);
    if (!stillAlive() || completed === false) return;
    stopRolling();
    S.rolling = false;
    S.busy = false;
    acceptState(takeLatestState(data.state));
  } catch (err) {
    if (!stillAlive()) return;
    stopRolling();
    S.rolling = false;
    S.busy = false;
    S.pendingState = null;
    handleActionError(err);
    render();
  } finally {
    if (S.rollAnim === roll) {
      stopRolling();
      S.rolling = false;
      S.busy = false;
    }
  }
}

function shouldAnimateIncomingRoll(next) {
  const prev = S.state;
  if (!prev || !next || !S.creds || S.rolling) return false;
  if (prev.state !== 'playing' || next.state !== 'playing') return false;
  if (next.version <= prev.version) return false;
  if (next.currentPlayerId === S.creds.playerId) return false;
  if (prev.currentPlayerId !== next.currentPlayerId) return false;
  if (next.rollSeq === prev.rollSeq) return false;
  if (next.phase !== 'select' && next.phase !== 'bust') return false;
  return rollFacesOf(next).length > 0;
}

function startObservedRoll(next, faces) {
  if (!S.creds) return;
  const token = S.creds.token;
  const roll = {
    id: (S.rollAnimSeq = (S.rollAnimSeq || 0) + 1),
    count: faces.length,
    rollSeq: Number(next.rollSeq) || 0,
    observer: true,
    startedAt: performance.now(),
  };
  S.rollAnim = roll;
  S.rolling = true;
  S.busy = true;
  S.selected = new Set();
  render();
  completeRollAnimation(roll, faces)
    .then((ok) => {
      if (S.rollAnim !== roll) return;
      stopRolling();
      S.rolling = false;
      S.busy = false;
      if (!S.creds || S.creds.token !== token) {
        render();
        return;
      }
      if (ok === false) {
        resyncFromServer();
        return;
      }
      acceptState(takeLatestState(next));
    })
    .catch(() => {
      if (S.rollAnim !== roll) return;
      stopRolling();
      S.rolling = false;
      S.busy = false;
      if (S.creds && S.creds.token === token) acceptState(takeLatestState(next));
    });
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
  } finally {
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

function autoPickScoringDice() {
  if (S.busy || S.rolling || !S.state || !S.creds) return;
  const st = S.state;
  if (st.state !== 'playing' || st.phase !== 'select' || st.currentPlayerId !== S.creds.playerId) return;
  const best = bestSelection(st.currentRoll);
  if (!best.indices.length) return;
  S.selected = new Set(best.indices);
  updateSelectionUI();
}

function updateSelectionUI() {
  if (!S.state) return;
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
    controls.innerHTML = renderControls(S.state, getPlayer(S.state.currentPlayerId), myTurn);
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
    if (pickedAll && !existing) stage.insertAdjacentHTML('afterbegin', renderComboBanner());
    else if (!pickedAll && existing) existing.remove();
    const taskEl = stage.closest('.board')?.querySelector('.dice-task');
    if (taskEl) taskEl.textContent = pickedAll ? '连击！重投将重掷 6 颗' : '点选要计分的骰子';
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
  if (!window.confirm(`确定把「${target.name}」移出房间吗？`)) return;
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
  const url = new URL(window.location.href);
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

function render() {
  if (!S.creds || !S.state) {
    renderWelcome();
    renderModal();
    return;
  }
  const state = S.state;
  document.title =
    state.state === 'playing' && state.currentPlayerId === S.creds.playerId
      ? `轮到你 · 六骰 Farkle`
      : `${state.roomCode} · 六骰 Farkle`;
  appEl.innerHTML = state.state === 'lobby' ? renderLobby() : renderGame();
  updateConnectionUI();
  mountDiceTrays();
  scrollLogToBottom();
  renderModal();
  tick();
}

function renderTopbar({ showConn = false, showLeave = false } = {}) {
  return `<header class="topbar">
    <div class="brand">
      <span class="die mini" data-face="5" aria-hidden="true"></span>
      <span class="brand-name">六骰 <small>FARKLE</small></span>
    </div>
    <div class="topbar-right">
      ${showConn ? '<span class="conn-badge connecting" data-conn>连接中</span>' : ''}
      <button class="icon-btn ${S.soundOn ? '' : 'off'}" type="button" data-action="sound" aria-label="${S.soundOn ? '关闭音效' : '开启音效'}"><span aria-hidden="true">${S.soundOn ? '🔊' : '🔇'}</span><span class="icon-btn-label">${S.soundOn ? '音效 开' : '音效 关'}</span></button>
      <button class="icon-btn" type="button" data-action="rules"><span aria-hidden="true">📖</span>规则</button>
      ${showLeave ? '<button class="icon-btn" type="button" data-action="leave">离开</button>' : ''}
    </div>
  </header>`;
}

function renderWelcome() {
  document.title = '六骰 · Farkle 多人骰子对战';
  const welcome = S.welcome;
  const tab = welcome.tab === 'join' ? 'join' : 'create';
  const showResume = S.resume && S.resume.roomCode;

  const hero = `<section class="hero" aria-label="游戏介绍">
    <span class="hero-tag">打开即玩 · 无需注册</span>
    <h1 class="hero-title">六骰</h1>
    <p class="hero-sub">FARKLE · 多人骰子对战</p>
    <p class="hero-desc">经典法尔克（Farkle）六骰玩法。轮流掷骰、挑出计分组合，在空掷前<strong>见好就收</strong>，率先达到目标总分的人赢下牌桌。</p>
    <div class="hero-dice-field" aria-hidden="true">
      <div class="die hero-die d1" data-face="4" style="--die-size: 86px"></div>
      <div class="die hero-die d2" data-face="5" style="--die-size: 106px"></div>
      <div class="die hero-die d3" data-face="1" style="--die-size: 78px"></div>
      <div class="die hero-die d4" data-face="6" style="--die-size: 84px"></div>
    </div>
    <ul class="hero-features">
      <li>2–10 人同房轮流对决</li>
      <li>任意设备打开浏览器即玩</li>
      <li>空掷清零 · 连击重掷</li>
    </ul>
  </section>`;

  const tabs = `<div class="tabs" role="tablist" aria-label="创建或加入房间">
    <button type="button" class="tab-btn ${tab === 'create' ? 'active' : ''}" role="tab" aria-selected="${tab === 'create'}" data-action="welcome-tab" data-tab="create">创建房间</button>
    <button type="button" class="tab-btn ${tab === 'join' ? 'active' : ''}" role="tab" aria-selected="${tab === 'join'}" data-action="welcome-tab" data-tab="join">加入房间</button>
  </div>`;

  const nameField = `<div class="field">
    <label class="field-label" for="welcomeName">你的昵称 <small>最多 12 个字</small></label>
    <input id="welcomeName" class="text-input" name="name" type="text" maxlength="12" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="例如：骰神小六" value="${esc(welcome.name)}" />
  </div>`;

  const createForm = `<form id="createForm" class="entry-form" autocomplete="off">
    ${nameField}
    <div class="field">
      <span class="field-label">目标总分 <small>开局前房主可调整</small></span>
      <div class="target-chips" role="group" aria-label="选择目标总分">
        ${TARGET_PRESETS.map(
          (value) =>
            `<button type="button" class="chip ${Number(welcome.target) === value ? 'active' : ''}" data-action="welcome-target" data-target="${value}" aria-pressed="${Number(welcome.target) === value}">${formatNum(value)}</button>`
        ).join('')}
      </div>
    </div>
    <button type="submit" class="btn primary big submit-btn">创建房间</button>
    <p class="entry-note">创建后把邀请链接或 4 位房间码发给朋友，2 人即可开局</p>
  </form>`;

  const joinForm = `<form id="joinForm" class="entry-form" autocomplete="off">
    ${nameField}
    <div class="field">
      <label class="field-label" for="welcomeCode">房间码 <small>向房主索取 4 位房间码</small></label>
      <input id="welcomeCode" class="text-input code-input" name="roomCode" type="text" maxlength="4" inputmode="text" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="例如 A3K9" value="${esc(welcome.joinCode)}" />
    </div>
    <button type="submit" class="btn primary big submit-btn">加入房间</button>
    <p class="entry-note">也可以直接点开朋友发来的邀请链接</p>
  </form>`;

  appEl.innerHTML = `${renderTopbar()}
    <main class="welcome">
      ${hero}
      <section class="panel entry-card" aria-label="${tab === 'create' ? '创建房间' : '加入房间'}">
        <h2 class="entry-heading">${tab === 'create' ? '开一桌，等朋友来战' : '加入牌桌，掷出好运气'}</h2>
        <p class="entry-sub">${tab === 'create' ? '起个名字、选好目标分，房间立刻开好。' : '输入房主分享的房间码，加入后等待开局。'}</p>
        ${
          showResume
            ? `<div class="resume-card">
                <div class="resume-info"><strong>继续上次的房间 ${esc(S.resume.roomCode)}</strong>${esc(S.resume.name || '玩家')} · 点击回到牌桌</div>
                <button type="button" class="btn primary small" data-action="resume">继续</button>
              </div>`
            : ''
        }
        ${tabs}
        ${welcome.error ? `<p class="form-error" role="alert">${esc(welcome.error)}</p>` : ''}
        ${tab === 'create' ? createForm : joinForm}
        <div class="entry-footer">
          <span>第一次玩法尔克？</span>
          <button type="button" class="link-btn" data-action="rules">玩法与计分规则 →</button>
        </div>
      </section>
    </main>`;
}

function renderLobby() {
  const state = S.state;
  const meId = S.creds.playerId;
  const isHost = state.hostId === meId;
  const players = state.players;
  const minPlayers = state.limits.minPlayers;
  const missing = Math.max(0, minPlayers - players.length);
  const inviteUrl = inviteUrlFor(state.roomCode);

  const playerRows = players
    .map((player) => {
      const tags = [];
      if (player.isHost) tags.push('<span class="badge gold">房主</span>');
      if (player.id === meId) tags.push('<span class="badge me">我</span>');
      const canKick = isHost && player.id !== meId;
      return `<li class="lobby-player ${player.id === meId ? 'me' : ''}">
        <span class="avatar" style="--hue:${hueFor(player.id)}" aria-hidden="true">${esc(initialOf(player.name))}</span>
        <div class="lobby-player-main"><span class="lobby-player-name" title="${esc(player.name)}">${esc(player.name)}</span>${tags.join('')}</div>
        <span class="online-state ${player.online ? 'on' : 'off'}">${player.online ? '在线' : '离线'}</span>
        ${canKick ? `<button type="button" class="btn tiny danger" data-action="kick" data-player-id="${esc(player.id)}">移出</button>` : ''}
      </li>`;
    })
    .join('');

  const waitingRow =
    players.length < state.limits.maxPlayers
      ? `<li class="lobby-waiting">还差牌友？把邀请链接或房间码发给朋友，最多 ${state.limits.maxPlayers} 人同桌。</li>`
      : '';

  const presetButtons = TARGET_PRESETS.filter(
    (value) => value >= state.limits.minTarget && value <= state.limits.maxTarget
  )
    .map(
      (value) =>
        `<button type="button" class="chip ${state.targetScore === value ? 'active' : ''}" data-action="set-target" data-target="${value}" aria-pressed="${state.targetScore === value}">${formatNum(value)} 分</button>`
    )
    .join('');

  const settings = isHost
    ? `<div class="target-presets" role="group" aria-label="常用目标分">${presetButtons}</div>
       <form id="targetForm" class="target-custom" autocomplete="off">
         <input id="targetCustom" class="text-input" type="number" inputmode="numeric" min="${state.limits.minTarget}" max="${state.limits.maxTarget}" step="1000" value="${esc(S.targetDraft ?? String(state.targetScore))}" aria-label="自定义目标总分" placeholder="自定义目标分" />
         <button type="submit" class="btn small outline-gold">应用</button>
       </form>
       <p class="start-hint">可设 ${formatNum(state.limits.minTarget)} ~ ${formatNum(state.limits.maxTarget)} 分之间的整数</p>`
    : `<p class="start-hint">只有房主可以修改目标总分。</p>`;

  const startArea = isHost
    ? `<button type="button" class="btn primary big" data-action="start-game" ${missing > 0 ? 'disabled' : ''}>${missing > 0 ? `还差 ${missing} 位玩家` : '开始对局'}</button>
       <p class="start-hint">${missing > 0 ? `至少 ${minPlayers} 人可以开局，把房间分享给朋友吧。` : '人齐了就可以开始，所有人都会同步进入牌桌。'}</p>`
    : `<p class="wait-note">等待房主开始对局…</p>
       <p class="start-hint">当前 ${players.length} 人，至少 ${minPlayers} 人即可开局。</p>`;

  return `<div class="room-view">
    ${renderTopbar({ showConn: true, showLeave: true })}
    <main class="lobby">
      <section class="panel lobby-head">
        <div class="lobby-head-main">
          <div class="eyebrow">房间已就绪 · 等待牌友入座</div>
          <div class="room-code-row">
            <button type="button" class="room-code" data-action="copy-code" title="点击复制房间码" aria-label="房间码 ${esc(state.roomCode)}，点击复制">${esc(state.roomCode)}</button>
            <button type="button" class="btn small ghost" data-action="copy-code">复制房间码</button>
          </div>
          <div class="share-box">
            <input class="share-input" type="text" readonly value="${esc(inviteUrl)}" aria-label="邀请链接" />
            <button type="button" class="btn small primary" data-action="copy-link">复制邀请链接</button>
          </div>
          <p class="hint">好友打开邀请链接后输入昵称即可加入；也可以直接告诉对方 4 位房间码。若链接以 <strong>127.0.0.1</strong> 或 <strong>localhost</strong> 开头，同一 Wi-Fi 下的手机无法打开，请换成电脑的局域网 IP 或部署到公网。</p>
        </div>
        <div class="lobby-count" aria-label="当前人数">
          <strong>${players.length}<span> / ${state.limits.maxPlayers}</span></strong>
          <small>已入座</small>
        </div>
      </section>

      <div class="lobby-grid">
        <section class="panel lobby-panel" aria-labelledby="lobbyPlayersTitle">
          <h2 class="section-title" id="lobbyPlayersTitle">牌桌座位 <small>${players.length} 人在线候场</small></h2>
          <ul class="lobby-players">${playerRows}${waitingRow}</ul>
        </section>

        <section class="panel lobby-panel settings-block" aria-labelledby="lobbySettingsTitle">
          <h2 class="section-title" id="lobbySettingsTitle">对局设置 <small>${isHost ? '你是房主' : '仅房主可操作'}</small></h2>
          <div>
            <div class="eyebrow">TARGET SCORE</div>
            <div class="target-show">${formatNum(state.targetScore)}<small>分 · 率先达到者获胜</small></div>
          </div>
          ${settings}
          <div class="settings-divider"></div>
          <div class="start-area">${startArea}</div>
        </section>
      </div>

      <section class="panel lobby-rules" aria-label="玩法简介">
        <p><strong>快速了解玩法：</strong>每回合首次点「投掷」掷骰，之后点「重投」继续；点选要计分的骰子后，可以继续「重投」或「结算」存分。没有可计分的骰子会「空掷」，本轮累计清零；选完全部可选骰子、没有剩余骰子时触发「连击」，重投会重掷全部 6 颗。</p>
        <button type="button" class="link-btn" data-action="rules">查看完整规则与计分表 →</button>
      </section>
    </main>
  </div>`;
}

function renderPlayerCard(player, state, meId) {
  const isCurrent = state.state === 'playing' && state.currentPlayerId === player.id;
  const isWinner = state.state === 'finished' && state.winnerId === player.id;
  const tags = [];
  if (player.id === state.hostId) tags.push('<span class="mini-badge gold">房主</span>');
  if (player.id === meId) tags.push('<span class="mini-badge me">我</span>');
  if (isWinner) tags.push('<span class="mini-badge win">胜</span>');
  if (!player.online) tags.push('<span class="mini-badge offline">离线</span>');
  const pct = state.targetScore > 0 ? Math.min(100, Math.max(0, (player.score / state.targetScore) * 100)) : 0;
  return `<div class="player-card ${player.id === meId ? 'me' : ''} ${isCurrent ? 'current' : ''} ${isWinner ? 'winner' : ''} ${player.online ? '' : 'offline'}">
    <span class="avatar" style="--hue:${hueFor(player.id)}" aria-hidden="true">${esc(initialOf(player.name))}</span>
    <div class="player-card-main">
      <div class="player-name-row"><span class="player-name" title="${esc(player.name)}">${esc(player.name)}</span>${tags.join('')}</div>
      <div class="score-line"><span class="score-value">${formatNum(player.score)}</span><span class="score-unit">分</span>${isCurrent ? '<span class="turn-tag">行动中</span>' : ''}</div>
      <div class="score-bar" role="presentation"><span style="width:${pct.toFixed(1)}%"></span></div>
    </div>
  </div>`;
}

function timerLabelFor(state) {
  if (!state || state.state !== 'playing') return '';
  if (state.phase === 'bust') return '即将轮到下一位';
  const current = getPlayer(state.currentPlayerId);
  if (current && current.online === false) return '离线托管倒计时';
  if (state.currentPlayerId === S.creds?.playerId) return '剩余思考时间';
  return '等待行动';
}

function phaseTaskFor(state) {
  if (state.state !== 'playing') return '';
  if (state.phase === 'bust') return '本轮空掷，等待下一位';
  if (state.phase === 'select') return '点选要计分的骰子';
  const current = getPlayer(state.currentPlayerId);
  if (current && current.online === false) return '离线托管中，倒计时结束将自动行动';
  if (state.hotDice) return '连击！全部骰子已计分，可重掷全部 6 颗';
  if (state.turnScore > 0) return '已累计分数，可重投或直接结算';
  return '点「投掷」掷出骰子，开始本轮';
}

function renderComboBanner(sub = '全部骰子计分 · 重投将重掷 6 颗') {
  return `<div class="combo-banner" role="status">
      <span class="combo-title">连击</span>
      <span class="combo-sub">${esc(sub)}</span>
    </div>`;
}

function renderStage(state, current, myTurn) {
  if (state.state === 'finished') {
    const winner = getPlayer(state.winnerId);
    return `<div class="dice-stage">
      <div class="win-stage">
        <span class="win-stage-icon" aria-hidden="true">🏆</span>
        <h3 class="win-stage-title">${esc(winner?.name || '胜者')} 获胜</h3>
        <p class="win-stage-sub">最终 ${formatNum(winner?.score || 0)} 分 · 目标 ${formatNum(state.targetScore)} 分</p>
      </div>
    </div>`;
  }

  if (S.rolling) {
    const count = Math.max(1, Math.min(6, S.rollAnim?.count || state.diceRemaining || 6));
    const rollSeq = Number(S.rollAnim?.rollSeq) || state.rollSeq || 0;
    const caption = myTurn ? '骰子正在骰盘中翻滚，稍等它们停稳…' : `观看 ${esc(current?.name || '对手')} 掷骰子…`;
    return `<div class="dice-stage">
      ${renderRollingTray(count, S.rollAnim?.id || 'roll', rollSeq)}
      <p class="stage-caption">${caption}</p>
    </div>`;
  }

  if (state.phase === 'bust' && state.bust) {
    const lostText =
      state.bust.lost > 0 ? `本轮累计的 ${formatNum(state.bust.lost)} 分全部清零` : '没有可以计分的骰子';
    return `<div class="dice-stage">
      <div class="bust-banner">
        <span class="bust-title">空掷</span>
        <span class="bust-sub">${esc(state.bust.playerName)} · ${lostText}</span>
      </div>
      ${renderStaticTray(state.bust.roll, { bust: true, label: '空掷的骰子', rollSeq: state.rollSeq })}
      <p class="stage-caption">没有可以计分的组合，本轮空掷。马上轮到下一位玩家…</p>
    </div>`;
  }

  if (state.phase === 'select') {
    const canPick = myTurn;
    const pickedAll =
      canPick && state.currentRoll.length > 0 && S.selected.size === state.currentRoll.length && scoreExact(state.currentRoll) > 0;
    const tray = renderStaticTray(state.currentRoll, {
      interactive: canPick,
      label: canPick ? '本次投掷的骰子，点击选中保留' : '本次投掷的骰子',
      rollSeq: state.rollSeq,
    });
    const caption = canPick
      ? '点击骰盘里的骰子选出能计分的组合；选中的每一颗骰子都必须参与计分。'
      : `观看 ${esc(current?.name || '对手')} 选择骰子…`;
    return `<div class="dice-stage">
      ${pickedAll ? renderComboBanner() : ''}
      ${tray}
      <p class="stage-caption">${caption}</p>
    </div>`;
  }

  const ghostCount = Math.max(0, Math.min(6, state.diceRemaining || 6));
  let caption;
  if (myTurn) {
    if (state.hotDice) caption = '连击！全部骰子已计分，点「重投」将重掷全部 6 颗。';
    else if (state.turnScore > 0) caption = `已累计 ${formatNum(state.turnScore)} 分。点「重投」继续掷剩下的 ${state.diceRemaining} 颗，或点「结算」直接存分。`;
    else caption = '点「投掷」掷出骰子开始。单方块、三同点、顺子、三对等都能得分。';
  } else {
    const offline = current && current.online === false;
    caption = offline
      ? `${current.name} 暂时离线，倒计时结束后将由系统自动托管。`
      : `等待 ${current?.name || '对手'} 掷骰子…`;
  }
  return `<div class="dice-stage">
    ${state.hotDice ? renderComboBanner('全部骰子已计分 · 重投重掷 6 颗') : ''}
    ${renderGhostTray(ghostCount)}
    <p class="stage-caption">${esc(caption)}</p>
  </div>`;
}

function renderActionOrbs({
  rerollAction,
  settleAction,
  rerollMeta,
  settleMeta,
  canReroll,
  canSettle,
  rerollLabel = '重投',
  solo = false,
}) {
  const rerollIcon = `<svg class="orb-icon" viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <path d="M52 24C45 12 31 8 19 13 8 18 2 29 3 42" fill="none" stroke="currentColor" stroke-width="8" stroke-linecap="round"/>
      <path d="M47 29l5-14-15-4" fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M12 40c7 12 21 16 33 11 11-5 17-16 16-29" fill="none" stroke="currentColor" stroke-width="8" stroke-linecap="round"/>
      <path d="M17 35l-5 14 15 4" fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`;
  const settleIcon = `<svg class="orb-icon" viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <path d="M10 34l14 14 30-32" fill="none" stroke="currentColor" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`;
  const settleButton = settleAction
    ? `<button type="button" class="action-orb settle" data-action="${settleAction}" ${canSettle ? '' : 'disabled'}>
        <span class="orb-ring"><span class="orb-glass">${settleIcon}</span></span>
        <span class="orb-name">结算</span>
        <span class="orb-meta">${esc(settleMeta)}</span>
      </button>`
    : '';
  return `<div class="action-orbs${solo ? ' solo' : ''}" role="group" aria-label="骰子操作">
      <button type="button" class="action-orb reroll" data-action="${rerollAction}" ${canReroll ? '' : 'disabled'}>
        <span class="orb-ring"><span class="orb-glass">${rerollIcon}</span></span>
        <span class="orb-name">${esc(rerollLabel)}</span>
        <span class="orb-meta">${esc(rerollMeta)}</span>
      </button>
      ${settleButton}
    </div>`;
}

function renderControls(state, current, myTurn) {
  if (state.state === 'finished') {
    return `<p class="wait-note">本局已经结束，等待房主开启下一局。</p>`;
  }

  if (state.phase === 'bust') {
    return `<div class="empty-roll-controls" data-state="empty-roll">
        <span class="empty-roll-badge">空掷</span>
        <p class="bust-note">${esc(state.bust?.playerName || current?.name || '玩家')} 本轮没有可计分的骰子，本轮累计分清零。展示结束后自动进入下一位玩家的回合。</p>
      </div>`;
  }

  if (state.phase === 'await_roll') {
    if (!myTurn) {
      const offlineNote = current && current.online === false ? ' · 对方离线，稍后自动托管' : '';
      return `<p class="wait-note">等待 ${esc(current?.name || '对手')} 行动${offlineNote}</p>`;
    }
    const canBank = state.turnScore > 0;
    const remaining = Math.max(1, Math.min(6, state.diceRemaining || 6));
    const firstRoll = !state.hotDice && state.turnScore === 0 && remaining === 6;
    if (firstRoll) {
      return `<div class="roll-controls first-roll">
        ${renderActionOrbs({
          rerollAction: 'roll',
          rerollLabel: '投掷',
          rerollMeta: S.rolling ? '骰子飞舞中…' : '6 颗骰子',
          canReroll: !S.rolling,
          solo: true,
        })}
        <p class="control-hint">点「投掷」掷出 6 颗骰子，开始本轮。</p>
      </div>`;
    }
    let rerollMeta;
    if (S.rolling) rerollMeta = '骰子飞舞中…';
    else if (state.hotDice && state.diceRemaining === 6) rerollMeta = '重掷全部 6 颗';
    else if (remaining === 6 && state.turnScore === 0) rerollMeta = '投掷 6 颗';
    else rerollMeta = `投掷剩下的 ${remaining} 颗`;
    const settleMeta = canBank ? `+${formatNum(state.turnScore)} 分` : '暂无可结算分';
    const hint = state.hotDice
      ? `<strong>连击！全部骰子已计分。</strong>点「重投」重掷全部 6 颗，或点「结算」收下 <strong>${formatNum(state.turnScore)}</strong> 分。`
      : state.turnScore > 0
        ? `已累计 <strong>${formatNum(state.turnScore)}</strong> 分：点「重投」继续投掷剩下的 ${remaining} 颗，或点「结算」直接存分。`
        : '点「投掷」掷出 6 颗骰子开始。掷出得分组合后，选择骰子即可继续重投或结算。';
    return `<div class="roll-controls">
        ${renderActionOrbs({
          rerollAction: 'roll',
          settleAction: 'bank',
          rerollMeta,
          settleMeta,
          canReroll: !S.rolling,
          canSettle: canBank && !S.rolling,
        })}
        <p class="control-hint">${hint}</p>
      </div>`;
  }

  const n = S.selected.size;
  if (!myTurn) {
    return `<div class="selection-panel">
      <div class="selection-info"><span class="selection-count">轮到 ${esc(current?.name || '对手')} 选择</span></div>
      <p class="wait-note">对方正在挑选计分骰子…</p>
    </div>`;
  }

  const indices = selectedIndices();
  const preview = scoreExact(indices.map((i) => state.currentRoll[i]));
  const valid = n > 0 && preview > 0;
  const total = state.turnScore + preview;
  let previewClass = 'muted';
  let previewText = '点选骰子来计分';
  if (n > 0) {
    if (preview > 0) {
      previewClass = 'ok';
      previewText = `这组可计 +${formatNum(preview)} 分`;
    } else {
      previewClass = 'bad';
      previewText = '这组选择没法全部计分，换一换试试';
    }
  }
  const remaining = Math.max(0, state.currentRoll.length - n);
  let hint;
  if (valid) {
    hint =
      remaining === 0
        ? `<strong>连击！</strong>这次掷出的骰子全部计分。点「重投」将重掷全部 6 颗；点「结算」把本轮累计 <strong>${formatNum(total)}</strong> 分收入总分。`
        : `点「重投」继续投掷剩下的 ${remaining} 颗；点「结算」把本轮累计 <strong>${formatNum(total)}</strong> 分收入总分。`;
  } else if (n > 0) {
    hint = '这组选择没法全部计分，换一换；选中的每一颗骰子都要参与计分。';
  } else {
    hint = '点选能计分的骰子；选中的每一颗骰子都要参与计分。';
  }
  const rerollMeta = valid ? (remaining === 0 ? '重掷全部 6 颗' : `投掷剩下 ${remaining} 颗`) : '先选得分骰子';
  const settleMeta = valid ? `+${formatNum(total)} 分` : '先选得分骰子';
  return `<div class="selection-panel">
      <div class="selection-info">
        <span class="selection-count">已选 ${n} / ${state.currentRoll.length} 颗</span>
        <span class="selection-preview ${previewClass}" data-selection-preview>${previewText}</span>
        <button type="button" class="pick-best-btn" data-action="auto-pick">帮我选最优组合</button>
      </div>
      ${renderActionOrbs({
        rerollAction: 'keep-roll',
        settleAction: 'keep-bank',
        rerollMeta,
        settleMeta,
        canReroll: valid,
        canSettle: valid,
      })}
      <p class="control-hint">${hint}</p>
    </div>`;
}

function renderLog(state) {
  const entries = state.log || [];
  if (!entries.length) return '<div class="log-empty">对局开始后，这里会记录每一次掷骰与得分。</div>';
  return entries
    .slice(-80)
    .map((entry) => {
      const icon = LOG_ICONS[entry.kind] || '•';
      return `<div class="log-item kind-${esc(entry.kind)}">
        <span class="log-icon" aria-hidden="true">${icon}</span>
        <span class="log-text">${esc(entry.text)}</span>
        <span class="log-time">${formatClock(entry.ts)}</span>
      </div>`;
    })
    .join('');
}

function scrollLogToBottom() {
  const list = document.getElementById('logList');
  if (list) list.scrollTop = list.scrollHeight;
}

function renderWinnerBanner(state) {
  const winner = getPlayer(state.winnerId);
  const isHost = state.hostId === S.creds?.playerId;
  return `<div class="win-banner panel">
    <span>🏆 ${esc(winner?.name || '胜者')} 以 ${formatNum(winner?.score || 0)} 分获胜！</span>
    <div class="win-banner-actions">
      <button type="button" class="btn small ghost" data-action="show-win">查看结算</button>
      ${isHost ? '<button type="button" class="btn small primary" data-action="rematch">再来一局</button><button type="button" class="btn small ghost" data-action="to-lobby">返回大厅</button>' : ''}
    </div>
  </div>`;
}

function renderGame() {
  const state = S.state;
  const meId = S.creds.playerId;
  const current = getPlayer(state.currentPlayerId);
  const myTurn = state.state === 'playing' && state.currentPlayerId === meId;
  const isHost = state.hostId === meId;
  const finished = state.state === 'finished';
  const showBanner = finished && S.dismissedWinKey === finishedKeyOf(state);
  const winner = finished ? getPlayer(state.winnerId) : null;

  let eyebrow = 'TABLE';
  let title = `${esc(current?.name || '等待')} 的回合`;
  if (finished) {
    eyebrow = 'SETTLEMENT';
    title = `${esc(winner?.name || '胜者')} 获胜`;
  } else if (state.phase === 'bust') {
    eyebrow = 'EMPTY ROLL';
    title = `${esc(current?.name || '玩家')} 空掷了`;
  } else if (myTurn) {
    eyebrow = 'YOUR TURN';
    title = '轮到你了';
  } else if (current) {
    title = `${esc(current.name)} 的回合`;
  }

  const showTimer = state.state === 'playing' && state.deadline != null;
  const timer = showTimer
    ? `<div class="timer" data-timer>
        <div class="timer-track"><div class="timer-fill" data-timer-fill></div></div>
        <div class="timer-label"><span data-timer-label>${esc(timerLabelFor(state))}</span> · <b data-timer-seconds>--</b>s</div>
      </div>`
    : '';

  const boardClass = `${myTurn ? 'is-myturn' : ''} ${state.phase === 'bust' ? 'is-bust' : ''}`.trim();

  return `<div class="room-view">
    ${renderTopbar({ showConn: true, showLeave: true })}
    <main class="game-layout">
      <aside class="panel scoreboard" aria-label="玩家计分板">
        <div class="section-title"><span>牌桌玩家</span><span class="target-note">目标 ${formatNum(state.targetScore)} 分</span></div>
        <div class="players-stack">${state.players.map((player) => renderPlayerCard(player, state, meId)).join('')}</div>
      </aside>

      <section class="board-column">
        ${showBanner ? renderWinnerBanner(state) : ''}
        <div class="panel board ${boardClass}">
          <div class="board-head">
            <div>
              <div class="eyebrow">${eyebrow}</div>
              <h2 class="turn-title">${title}</h2>
            </div>
            ${timer}
          </div>

          <div class="turn-score-row">
            <div>
              <span class="score-label">本轮累计</span>
              <strong class="turn-score ${state.hotDice ? 'hot' : ''}" data-turn-score>${formatNum(state.turnScore)}</strong>
            </div>
            <div class="dice-meta">
              ${state.hotDice ? '<span class="hot-badge">🔥 连击 · 可重掷 6 颗</span>' : ''}
              ${state.state === 'playing' ? `<span class="dice-count">待掷 ${state.diceRemaining} 颗</span><span class="dice-task">${esc(phaseTaskFor(state))}</span>` : ''}
            </div>
          </div>

          ${renderStage(state, current, myTurn)}

          <div id="turnControls" class="turn-controls">${renderControls(state, current, myTurn)}</div>
        </div>

        <div class="panel log-panel">
          <div class="section-title"><span>对局动态</span><small>${state.players.length} 位玩家</small></div>
          <div class="log-list" id="logList" role="log" aria-live="polite">${renderLog(state)}</div>
        </div>
      </section>
    </main>
  </div>`;
}

/* ---------------------------------------------------------------- 弹窗 */

function renderRulesModal() {
  const guide = SCORE_GUIDE.map(
    (item) =>
      `<div class="score-row"><span class="score-row-label">${esc(item.label)}</span><span class="score-row-score">${esc(typeof item.score === 'number' ? formatNum(item.score) : item.score)}</span></div>`
  ).join('');
  return `<div class="modal-backdrop" data-backdrop="rules">
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="rulesTitle">
      <button type="button" class="modal-close" data-action="close-rules" aria-label="关闭规则">×</button>
      <div class="eyebrow">HOW TO PLAY</div>
      <h2 class="modal-title" id="rulesTitle">Farkle 法尔克 · 六骰玩法</h2>
      <p class="modal-sub">2–10 人轮流掷骰，攒高分、见好就收，率先达到目标总分的人获胜。</p>

      <div class="rules-section">
        <h3>回合流程</h3>
        <ol class="rules-steps">
          <li>轮到你时，每个回合首次点<strong>「投掷」</strong>掷出最多 <strong>6 颗骰子</strong>；之后继续投掷点「重投」。</li>
          <li>点击骰子选出能计分的组合；选中的每一颗骰子都必须参与计分。</li>
          <li>选好后点<strong>「重投」</strong>：保留选中的骰子并继续投掷剩下的骰子；如果所有可选骰子都被选中、<strong>没有剩余骰子</strong>，触发<strong>「连击」</strong>，重投会重掷全部 6 颗。</li>
          <li>点<strong>「结算」</strong>：把选中的骰子和本轮已累计的分数一起存入总分，轮到下一位。已经累计得分后，也可以直接结算。</li>
          <li>如果掷出的骰子<strong>没有任何计分组合</strong>，显示<strong>空掷</strong>：本轮累计的分数全部清零，轮到下一位。</li>
          <li>率先达到目标总分（默认 10,000 分）的玩家获胜。</li>
        </ol>
      </div>

      <div class="rules-section">
        <h3>计分速查</h3>
        <div class="score-guide">${guide}</div>
        <p class="rules-note"><strong>组合说明：</strong>只有同一次掷出的骰子可以组合计分；一次掷出多组时分数相加（例如 1、1、5 = 250 分）。选中的每颗骰子都必须参与计分。顺子 1-2-3-4-5 = 500 分、2-3-4-5-6 = 750 分、1-2-3-4-5-6 = 1500 分；三对（三个不同点数的对子，如 2-2-4-4-6-6）= 1000 分。四同点、五同点、六同点分别按三同点的 2、4、8 倍计分。</p>
      </div>

      <div class="modal-actions rules-actions">
        <button type="button" class="btn primary" data-action="close-rules">知道了，开始玩</button>
      </div>
    </div>
  </div>`;
}

function renderConfetti() {
  let pieces = '';
  for (let i = 0; i < 20; i += 1) {
    const x = (i * 53 + 9) % 100;
    const delay = (((i * 37) % 100) / 100) * 1.8;
    const dur = 2.7 + ((i * 29) % 12) / 10;
    const driftPx = (i % 2 === 0 ? 1 : -1) * (20 + ((i * 13) % 70));
    const rot = 420 + ((i * 47) % 620);
    const col = CONFETTI_COLORS[i % CONFETTI_COLORS.length];
    pieces += `<i class="confetti" style="--x:${x}%;--delay:${delay.toFixed(2)}s;--d:${dur.toFixed(2)}s;--drift:${driftPx}px;--rot:${rot}deg;--col:${col}"></i>`;
  }
  return `<div class="confetti-layer" aria-hidden="true">${pieces}</div>`;
}

function renderWinModal(state) {
  const winner = getPlayer(state.winnerId);
  const isHost = state.hostId === S.creds?.playerId;
  const sorted = [...state.players].sort((a, b) => b.score - a.score);
  const ranking = sorted
    .map(
      (player, index) => `<div class="rank-row ${index === 0 ? 'top' : ''}">
        <span class="rank-no">${index + 1}</span>
        <span class="avatar small" style="--hue:${hueFor(player.id)}" aria-hidden="true">${esc(initialOf(player.name))}</span>
        <span class="rank-name">${esc(player.name)}${player.id === S.creds?.playerId ? '<em>我</em>' : ''}</span>
        <span class="rank-score">${formatNum(player.score)}</span>
      </div>`
    )
    .join('');
  const hostActions = isHost
    ? `<button type="button" class="btn primary big" data-action="rematch">再来一局</button>
       <button type="button" class="btn ghost" data-action="to-lobby">返回大厅</button>`
    : `<p class="wait-note">等待房主开启下一局…</p>`;
  return `${renderConfetti()}
  <div class="modal-backdrop win-backdrop" data-backdrop="win">
    <div class="modal win-card" role="dialog" aria-modal="true" aria-labelledby="winTitle">
      <span class="win-crown" aria-hidden="true">🏆</span>
      <div class="eyebrow">目标 ${formatNum(state.targetScore)} 分达成</div>
      <h2 class="win-title" id="winTitle">${esc(winner?.name || '胜者')} 获胜！</h2>
      <p class="win-sub">${winner?.id === S.creds?.playerId ? '漂亮的一局，骰运站在你这边。' : '本局结束，下一局再战。'}</p>
      <div class="ranking">${ranking}</div>
      <div class="modal-actions">
        ${hostActions}
        <button type="button" class="btn ghost" data-action="dismiss-win">看看牌桌</button>
      </div>
    </div>
  </div>`;
}

function renderModal() {
  let html = '';
  if (S.rulesOpen) html = renderRulesModal();
  else if (S.state?.state === 'finished' && S.creds && S.dismissedWinKey !== finishedKeyOf(S.state)) {
    html = renderWinModal(S.state);
  }
  modalRoot.innerHTML = html;
  document.body.classList.toggle('modal-open', Boolean(html));
}

/* ---------------------------------------------------------------- 计时与事件 */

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
  if (secondsEl) secondsEl.textContent = String(seconds);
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
      leaveRoom();
      break;
    case 'resume':
      if (S.resume) resumeWithCreds(S.resume);
      break;
    case 'welcome-tab': {
      syncWelcomeFromDom();
      S.welcome.tab = actionEl.dataset.tab === 'join' ? 'join' : 'create';
      S.welcome.error = '';
      renderWelcome();
      break;
    }
    case 'welcome-target': {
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
      kickPlayer(actionEl.dataset.playerId);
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
    case 'auto-pick':
      autoPickScoringDice();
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
      act({ type: 'rematch' });
      break;
    case 'to-lobby':
      act({ type: 'toLobby' });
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
  document.addEventListener('click', (event) => {
    const actionEl = event.target.closest('[data-action]');
    if (actionEl) {
      if (actionEl.disabled) return;
      handleActionClick(actionEl);
      return;
    }
    if (event.target.classList?.contains('modal-backdrop') && S.rulesOpen) {
      S.rulesOpen = false;
      renderModal();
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
    } else if (target.id === 'targetCustom') {
      S.targetDraft = target.value;
    }
  });

  appEl.addEventListener('submit', (event) => {
    event.preventDefault();
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    if (form.id === 'createForm') handleCreate();
    else if (form.id === 'joinForm') handleJoin();
    else if (form.id === 'targetForm') {
      const input = document.getElementById('targetCustom');
      setTargetValue(input ? input.value : S.targetDraft);
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && S.rulesOpen) {
      S.rulesOpen = false;
      renderModal();
    }
  });

  window.addEventListener('online', () => {
    if (S.creds && S.streamStatus === 'reconnecting' && !S.reconnectTimer) scheduleReconnect();
  });
}

/* ---------------------------------------------------------------- 启动 */

function init() {
  bindEvents();
  window.addEventListener('resize', scheduleTrayLayout);
  window.addEventListener('orientationchange', () => {
    window.setTimeout(scheduleTrayLayout, 120);
  });
  const params = new URLSearchParams(window.location.search);
  const rawRoom = normalizeCodeInput(params.get('room') || '');
  const urlRoom = /^[A-Z0-9]{4}$/.test(rawRoom) ? rawRoom : '';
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

setInterval(tick, 200);
init();
