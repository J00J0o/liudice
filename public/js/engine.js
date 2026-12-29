// Room rules for the Node service and for direct phone hosts.
import {scoreExact,bestSelection,DICE_SIDES} from './scoring.js';
export function randomKey(count){
  const bytes=globalThis.crypto.getRandomValues(new Uint8Array(count));
  return Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join('');
}
function randomInt(n){
  const a=new Uint32Array(1);
  const bound=Math.floor(4294967296/n)*n;
  do{globalThis.crypto.getRandomValues(a);}while(a[0]>=bound);
  return a[0]%n;
}
// Default die source: CSPRNG with rejection sampling, kept in the same 0..1
// contract as an injected test RNG so deterministic tests stay reproducible.
function secureRng(){
  return (randomInt(DICE_SIDES)+0.5)/DICE_SIDES;
}
// A room code is a short address, never a player's seat credential.
export function newRoomCode(){
  return String(randomInt(10_000)).padStart(4,'0');
}
export function guestName(players) {
  const names=['红岩','银杉','荒原','疾风','星尘','暮鸦','金砂','烈马','沙棘','孤松','河谷','远山','铜铃','松鸦','晨露','蓝岭'];
  const offset=randomInt(names.length);
  for(let i=0;i<names.length;i++){
    const value=names[(offset+i)%names.length];
    if(!players.some(p=>p.name===value))return value;
  }
  throw new GameError('房间已满',409,'FULL');
}
const ROOM_LOG_LIMIT = 12;

/** 业务错误：带 HTTP 状态码与稳定错误码，由 HTTP 层转换为 JSON */
export class GameError extends Error {
  constructor(message, status = 400, code = 'BAD_REQUEST') {
    super(message);
    this.name = 'GameError';
    this.status = status;
    this.code = code;
  }
}

function formatNumber(value) {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function normalizeRoomCode(raw) {
  return typeof raw === 'string' ? raw.trim().replace(/[０-９]/g, d=>String(d.charCodeAt(0)-65296)) : '';
}

export function validateName(raw) {
  if (typeof raw !== 'string') throw new GameError('请输入昵称', 400, 'INVALID_NAME');
  // 先在原始输入上禁止控制字符、换行等（换行会被 \s 折叠成空格，必须先拦截）
  if (/[\u0000-\u001f\u007f-\u009f]/.test(raw)) {
    throw new GameError('昵称包含不可用字符', 400, 'INVALID_NAME');
  }
  const name = raw.trim().replace(/\s+/g, ' ');
  const length = Array.from(name).length;
  if (length < 1) throw new GameError('请输入昵称', 400, 'INVALID_NAME');
  if (length > 12) throw new GameError('昵称最多 12 个字符', 400, 'INVALID_NAME');
  return name;
}

/**
 * 创建应用（不自动监听端口，便于测试与嵌入）。
 * @param {object} [overrides] 可覆盖配置：turnTimeoutMs / bustDelayMs / offlineGraceMs / cleanupIdleMs / rng
 */
export function createTable(overrides = {}) {
  const config = {
    turnTimeoutMs: 60_000,
    bustDelayMs: 3_600,
    offlineGraceMs: 12_000,
    cleanupIdleMs: 30 * 60_000,
    minPlayers: 2,
    maxPlayers: 10,
    minTarget: 1000,
    maxTarget: 100_000,
    defaultTarget: 10_000,
    rng: secureRng,
    ...overrides,
  };

  /** @type {Map<string, any>} */
  const rooms = new Map();

  // ---------------------------------------------------------------- 工具

  function makeId() {
    return randomKey(4);
  }

  function makeToken() {
    return randomKey(18);
  }

  function randomFace() {
    const raw = Number(config.rng());
    const normalized = Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 0;
    return 1 + Math.min(DICE_SIDES - 1, Math.floor(normalized * DICE_SIDES));
  }

  function currentPlayer(room) {
    return room.players[room.turnIndex] ?? null;
  }

  function requireHost(room, player) {
    if (room.hostId !== player.id) {
      throw new GameError('只有房主可以进行此操作', 403, 'NOT_HOST');
    }
  }

  function assertPlaying(room) {
    if (room.state !== 'playing') throw new GameError('对局尚未开始', 409, 'NOT_PLAYING');
  }

  function assertTurn(room, player, { allowBust = false } = {}) {
    assertPlaying(room);
    const current = currentPlayer(room);
    if (!current) throw new GameError('当前没有行动玩家', 409, 'NO_PLAYER');
    if (current.id !== player.id) throw new GameError('还没轮到你行动', 409, 'NOT_YOUR_TURN');
    if (!allowBust && room.phase === 'bust') {
      throw new GameError('本轮已空掷，马上轮到下一位', 409, 'BUSTED');
    }
  }

  function logEvent(room, kind, text) {
    const event = { id: (room.eventSeq += 1), ts: Date.now(), kind, text };
    room.lastEvent = event;
    room.log.push(event);
    if (room.log.length > ROOM_LOG_LIMIT) room.log.splice(0, room.log.length - ROOM_LOG_LIMIT);
  }

  // ---------------------------------------------------------------- 状态

  function publicState(room) {
    return {
      roomCode: room.code,
      state: room.state,
      hostId: room.hostId,
      targetScore: room.targetScore,
      limits: {
        minPlayers: config.minPlayers,
        maxPlayers: config.maxPlayers,
        minTarget: config.minTarget,
        maxTarget: config.maxTarget,
      },
      turnTimeoutMs: config.turnTimeoutMs,
      bustDelayMs: config.bustDelayMs,
      phase: room.phase,
      currentPlayerId: room.state === 'playing' ? (currentPlayer(room)?.id ?? null) : null,
      turnIndex: room.turnIndex,
      turnScore: room.turnScore,
      diceRemaining: room.diceRemaining,
      currentRoll: [...room.currentRoll],
      rollSeq: room.rollSeq,
      rollSeed: room.rollSeed,
      hotDice: room.hotDice,
      winnerId: room.winnerId,
      bust: room.bust ? { ...room.bust, roll: [...room.bust.roll] } : null,
      deadline: room.deadline,
      now: Date.now(),
      version: room.version,
      players: room.players.map((p) => ({
        id: p.id,
        name: p.name,
        score: p.score,
        online: p.online,
        isHost: p.id === room.hostId,
      })),
      log: room.log,
      lastEvent: room.lastEvent,
    };
  }

  function sendSseState(res, state) {
    try {
      res.write(`event: state\ndata: ${JSON.stringify(state)}\n\n`);
    } catch {
      /* 连接已断开，由 close 回调清理 */
    }
  }

  /** 版本号 +1，并向房间内所有 SSE 连接广播 */
  function commit(room) {
    room.version += 1;
    room.updatedAt = Date.now();
    const state = publicState(room);
    if(config.direct){
      // Only publish a copy. The authoritative seats and tokens stay on the host.
      const snapshot={...state,log:state.log.slice(-4)};
      try {config.publish?.(snapshot);} catch(err){console.warn('同步失败',err);}
      return snapshot;
    }
    const payload = `event: state\ndata: ${JSON.stringify(state)}\n\n`;
    for (const stream of [...room.streams]) {
      try {
        stream.res.write(payload);
      } catch {
        room.streams.delete(stream);
        try {
          stream.res.end();
        } catch {
          /* ignore */
        }
      }
    }
    return state;
  }

  // ---------------------------------------------------------------- 计时器

  function clearRoomTimer(room) {
    if (room.timer) {
      clearTimeout(room.timer);
      room.timer = null;
    }
  }

  function clearHostTimer(room) {
    if (room.hostTimer) {
      clearTimeout(room.hostTimer);
      room.hostTimer = null;
    }
  }

  /**
   * 房主断线后不立即转让：给一个宽限期（刷新、短暂切网后重连仍保留房主）。
   * 宽限期满仍无人接管时，再把房主交给另一位在线玩家。
   */
  function scheduleHostMigration(room, player) {
    clearHostTimer(room);
    if (room.hostId !== player.id) return;
    room.hostTimer = setTimeout(() => {
      room.hostTimer = null;
      if (!rooms.has(room.code) || room.hostId !== player.id) return;
      const stillHost = room.players.find((p) => p.id === player.id);
      if (!stillHost || stillHost.online) return;
      const nextHost = room.players.find((p) => p.id !== player.id && p.online);
      if (!nextHost) return;
      room.hostId = nextHost.id;
      logEvent(room, 'info', `${nextHost.name} 成为新房主`);
      commit(room);
    }, Math.max(0, config.offlineGraceMs));
    if (typeof room.hostTimer.unref === 'function') room.hostTimer.unref();
  }

  function armRoomTimer(room, delayMs, fn) {
    clearRoomTimer(room);
    room.timer = setTimeout(() => {
      room.timer = null;
      if (!rooms.has(room.code)) return;
      try {
        fn();
      } catch (error) {
        console.error('[timer] 定时任务执行失败:', error);
      }
    }, Math.max(0, delayMs));
    if (typeof room.timer.unref === 'function') room.timer.unref();
  }

  /** 根据当前阶段重新设置房间唯一计时器 */
  function scheduleForPhase(room) {
    clearRoomTimer(room);
    if (room.state !== 'playing') {
      room.deadline = null;
      return;
    }
    if (room.phase === 'bust') {
      room.deadline = Date.now() + config.bustDelayMs;
      armRoomTimer(room, config.bustDelayMs, () => {
        if (room.state !== 'playing' || room.phase !== 'bust') return;
        advanceTurn(room);
        commit(room);
      });
      return;
    }
    // 当前玩家离线时，每个行动阶段都只给较短的离线托管时限
    const current = currentPlayer(room);
    const delay = current && !current.online ? Math.min(config.turnTimeoutMs, config.offlineGraceMs) : config.turnTimeoutMs;
    room.deadline = Date.now() + delay;
    armRoomTimer(room, delay, () => {
      if (room.state !== 'playing') return;
      autoTurn(room);
      commit(room);
    });
  }

  /** 当前行动玩家掉线时缩短其行动时限；上线时由 scheduleForPhase 恢复 */
  function shortenDeadlineForOffline(room, player) {
    if (room.state !== 'playing') return;
    if (room.phase !== 'await_roll' && room.phase !== 'select') return;
    const current = currentPlayer(room);
    if (!current || current.id !== player.id) return;
    const shortened = Date.now() + config.offlineGraceMs;
    if (room.deadline == null || shortened < room.deadline) {
      room.deadline = shortened;
      armRoomTimer(room, config.offlineGraceMs, () => {
        if (room.state !== 'playing') return;
        autoTurn(room);
        commit(room);
      });
    }
  }

  // ---------------------------------------------------------------- 房间与玩家

  function createRoom(targetScore) {
    let code = '';
    // Random start + full traversal on collision. No duplicate or overwritten room.
    if(rooms.size < Math.min(10000,config.roomLimit??10000)){
      const start=Number(config.assignedCode??newRoomCode());
      for(let n=0; n<(config.assignedCode===undefined?10000:1); n++){
        const candidate=String((start+n)%10000).padStart(4,'0');
        if(!rooms.has(candidate)){code=candidate;break;}
      }
    }
    if (!code) throw new GameError('房间数量已达上限，请稍后再试', 503, 'ROOM_LIMIT');
    const now = Date.now();
    const room = {
      code,
      createdAt: now,
      updatedAt: now,
      lastHumanActivity: now,
      version: 0,
      state: 'lobby',
      targetScore,
      hostId: null,
      players: [],
      phase: null,
      turnIndex: 0,
      turnScore: 0,
      diceRemaining: 6,
      currentRoll: [],
      rollSeq: 0,
      rollSeed: null,
      hotDice: false,
      winnerId: null,
      deadline: null,
      bust: null,
      eventSeq: 0,
      lastEvent: null,
      log: [],
      streams: new Set(),
      timer: null,
      hostTimer: null,
      startedAt: null,
      finishedAt: null,
    };
    rooms.set(code, room);
    return room;
  }

  function addPlayer(room, name) {
    let id;
    do {
      id = makeId();
    } while (room.players.some((p) => p.id === id));
    const player = {
      id,
      token: makeToken(),
      name,
      score: 0,
      online: !!config.direct,
      offlineSince: null,
      joinedAt: Date.now(),
    };
    room.players.push(player);
    return player;
  }

  function findRoomAndPlayer(roomCode, token, { notInRoomMessage = '你不在这个房间中' } = {}) {
    const room = rooms.get(normalizeRoomCode(roomCode));
    if (!room) throw new GameError('房间不存在或已失效', 404, 'ROOM_GONE');
    const player = typeof token === 'string' && token ? room.players.find((p) => p.token === token) : null;
    if (!player) throw new GameError(notInRoomMessage, 403, 'NOT_IN_ROOM');
    return { room, player };
  }

  function deleteRoom(room) {
    clearRoomTimer(room);
    clearHostTimer(room);
    for (const stream of [...room.streams]) {
      try {
        stream.res.end();
      } catch {
        /* ignore */
      }
    }
    room.streams.clear();
    rooms.delete(room.code);
  }

  /**
   * 移除玩家（主动离开 / 被踢 / 离线清理）。
   * 负责：SSE 通知、房主迁移、对局中轮转修正与人数不足结算。
   */
  function removePlayer(room, player, reason = 'leave') {
    const index = room.players.findIndex((p) => p.id === player.id);
    if (index === -1) return;
    room.players.splice(index, 1);
    player.online = false;

    // 关闭该玩家的所有 SSE 连接；先移除再通知，避免 close 回调重复处理
    for (const stream of [...room.streams]) {
      if (stream.playerId !== player.id) continue;
      room.streams.delete(stream);
      try {
        const eventName = reason === 'kick' ? 'kicked' : 'left';
        const message = reason === 'kick' ? '你已被房主移出房间' : '你已离开房间';
        stream.res.write(`event: ${eventName}\ndata: ${JSON.stringify({ message })}\n\n`);
      } catch {
        /* ignore */
      }
      try {
        stream.res.end();
      } catch {
        /* ignore */
      }
    }

    if (reason === 'kick') logEvent(room, 'kick', `${player.name} 被房主移出房间`);
    else logEvent(room, 'leave', `${player.name} 离开了房间`);

    if (room.hostId === player.id) {
      clearHostTimer(room);
      const nextHost = room.players.find((p) => p.online) || room.players[0] || null;
      room.hostId = nextHost ? nextHost.id : null;
      if (nextHost) logEvent(room, 'info', `${nextHost.name} 成为新房主`);
    }

    if (room.state === 'playing') {
      if (room.players.length < config.minPlayers) {
        const last = room.players[0];
        if (last) {
          finishGame(room, last, `人数不足，${last.name} 赢得对局`);
        } else {
          clearRoomTimer(room);
          room.deadline = null;
        }
      } else if (index === room.turnIndex) {
        room.turnIndex = index % room.players.length;
        resetTurnState(room);
        scheduleForPhase(room);
      } else if (index < room.turnIndex) {
        room.turnIndex -= 1;
      }
    } else if (room.turnIndex >= room.players.length) {
      room.turnIndex = 0;
    }
    room.lastHumanActivity = Date.now();
  }

  // ---------------------------------------------------------------- 对局流程

  function resetTurnState(room) {
    room.phase = 'await_roll';
    room.turnScore = 0;
    room.diceRemaining = DICE_SIDES;
    room.currentRoll = [];
    room.bust = null;
    room.hotDice = false;
  }

  function advanceTurn(room) {
    if (room.players.length === 0) return;
    room.turnIndex = (room.turnIndex + 1) % room.players.length;
    resetTurnState(room);
    scheduleForPhase(room);
  }

  function finishGame(room, winner, message) {
    clearRoomTimer(room);
    room.state = 'finished';
    room.phase = null;
    room.deadline = null;
    room.winnerId = winner.id;
    room.currentRoll = [];
    room.turnScore = 0;
    room.bust = null;
    room.hotDice = false;
    room.finishedAt = Date.now();
    logEvent(room, 'win', message || `${winner.name} 赢得对局！`);
  }

  function startNewGame(room) {
    if (room.players.length < config.minPlayers) {
      throw new GameError(`至少需要 ${config.minPlayers} 名玩家才能开始`, 409, 'NOT_ENOUGH_PLAYERS');
    }
    if (room.players.length > config.maxPlayers) {
      throw new GameError(`最多支持 ${config.maxPlayers} 名玩家`, 409, 'TOO_MANY_PLAYERS');
    }
    for (const p of room.players) p.score = 0;
    room.log = [];
    room.lastEvent = null;
    room.winnerId = null;
    room.currentRoll = [];
    room.bust = null;
    room.state = 'playing';
    room.turnIndex = randomInt(room.players.length);
    resetTurnState(room);
    room.startedAt = Date.now();
    room.finishedAt = null;
    room.lastHumanActivity = Date.now();
    const starter = currentPlayer(room);
    logEvent(room, 'start', `对局开始！目标 ${formatNumber(room.targetScore)} 分，${starter.name} 先手`);
    scheduleForPhase(room);
  }

  function applyRoll(room, player, { auto = false } = {}) {
    assertTurn(room, player);
    if (room.phase !== 'await_roll') {
      throw new GameError('现在不能掷骰子', 409, 'BAD_PHASE');
    }
    let count = Math.min(DICE_SIDES, Math.max(1, room.diceRemaining));
    const roll = Array.from({ length: count }, () => randomFace());
    room.rollSeq += 1;
    room.rollSeed = randomKey(8);
    room.currentRoll = roll;
    room.hotDice = false;
    const prefix = auto ? '超时托管 · ' : '';
    logEvent(room, 'roll', `${prefix}${player.name} 掷出 ${roll.join(' ')}`);

    const preview = bestSelection(roll);
    if (preview.score === 0) {
      const lost = room.turnScore;
      room.turnScore = 0;
      room.phase = 'bust';
      room.currentRoll = [];
      room.diceRemaining = DICE_SIDES;
      room.bust = { playerId: player.id, playerName: player.name, lost, roll: [...roll] };
      logEvent(room, 'bust', `${prefix}${player.name} 空掷！没有可计分的骰子，本轮 ${formatNumber(lost)} 分归零`);
    } else {
      room.phase = 'select';
      room.bust = null;
    }
    scheduleForPhase(room);
  }

  function normalizeIndices(raw, length) {
    if (!Array.isArray(raw) || raw.length === 0) {
      throw new GameError('请先选择要保留的骰子', 400, 'BAD_SELECTION');
    }
    if (raw.length > DICE_SIDES) throw new GameError('骰子选择无效', 400, 'BAD_SELECTION');
    const seen = new Set();
    const result = [];
    for (const value of raw) {
      if (!Number.isInteger(value) || value < 0 || value >= length) {
        throw new GameError('骰子选择无效，请重新选择', 400, 'BAD_SELECTION');
      }
      if (seen.has(value)) throw new GameError('骰子选择无效，请重新选择', 400, 'BAD_SELECTION');
      seen.add(value);
      result.push(value);
    }
    return result;
  }

  function applyKeep(room, player, rawIndices, then = 'roll', { auto = false } = {}) {
    assertTurn(room, player);
    if (room.phase !== 'select') {
      throw new GameError('现在没有可保留的骰子', 409, 'BAD_PHASE');
    }
    if (then !== 'roll' && then !== 'bank') {
      throw new GameError('未知操作', 400, 'BAD_REQUEST');
    }
    const indices = normalizeIndices(rawIndices, room.currentRoll.length);
    const faces = indices.map((i) => room.currentRoll[i]);
    const points = scoreExact(faces);
    if (!points) {
      throw new GameError('所选骰子不能全部计分，请检查组合', 400, 'INVALID_COMBINATION');
    }

    room.turnScore += points;
    room.diceRemaining -= indices.length;
    let hot = false;
    if (room.diceRemaining <= 0) {
      room.diceRemaining = DICE_SIDES;
      hot = true;
      room.hotDice = true;
    }
    room.currentRoll = [];
    room.bust = null;
    room.phase = 'await_roll';
    logEvent(
      room,
      'keep',
      `${auto ? '超时托管 · ' : ''}${player.name} 保留 ${indices.length} 颗骰子 +${formatNumber(points)} 分${hot ? '，连击！全部骰子已计分，重投将重掷 6 颗' : ''}（本轮 ${formatNumber(room.turnScore)} 分）`
    );

    if (then === 'bank') {
      applyBank(room, player, { auto, skipAssert: true });
    } else {
      scheduleForPhase(room);
    }
  }

  function applyBank(room, player, { auto = false, skipAssert = false } = {}) {
    if (!skipAssert) assertTurn(room, player);
    if (room.phase !== 'await_roll' && room.phase !== 'select') {
      throw new GameError('现在不能存分', 409, 'BAD_PHASE');
    }
    if (room.turnScore <= 0) {
      throw new GameError('本轮还没有可存的分数', 409, 'NOTHING_TO_BANK');
    }
    const amount = room.turnScore;
    room.turnScore = 0;
    player.score += amount;
    room.currentRoll = [];
    room.bust = null;
    room.hotDice = false;
    logEvent(
      room,
      'bank',
      `${auto ? '超时托管 · ' : ''}${player.name} 存下 ${formatNumber(amount)} 分，总分 ${formatNumber(player.score)} 分`
    );
    if (player.score >= room.targetScore) {
      finishGame(room, player, `${player.name} 率先达到 ${formatNumber(room.targetScore)} 分，赢得对局！`);
    } else {
      advanceTurn(room);
    }
  }

  /** 超时托管：还没掷就掷；已掷则把本次允许托管的分数存入总分；已存过本轮分则直接存分 */
  function autoTurn(room) {
    if (room.state !== 'playing') return;
    const player = currentPlayer(room);
    if (!player) return;
    if (room.phase === 'await_roll') {
      if (room.turnScore > 0) applyBank(room, player, { auto: true });
      else applyRoll(room, player, { auto: true });
    } else if (room.phase === 'select') {
      const pick = bestSelection(room.currentRoll);
      if (pick.score > 0) {
        applyKeep(room, player, pick.indices, 'bank', { auto: true });
      } else {
        advanceTurn(room);
      }
    } else if (room.phase === 'bust') {
      advanceTurn(room);
    }
  }

  // ---------------------------------------------------------------- 操作分发

  function applyAction(room, player, body) {
    const type = body?.type;
    switch (type) {
      case 'start': {
        requireHost(room, player);
        if (room.state !== 'lobby') throw new GameError('当前不能开始对局', 409, 'BAD_STATE');
        startNewGame(room);
        break;
      }
      case 'setTarget': {
        requireHost(room, player);
        if (room.state !== 'lobby') throw new GameError('只能在大厅修改目标总分', 409, 'BAD_STATE');
        const value = typeof body.targetScore === 'string' && body.targetScore.trim() !== ''
          ? Number(body.targetScore)
          : body.targetScore;
        if (!Number.isInteger(value) || value < config.minTarget || value > config.maxTarget) {
          throw new GameError(`目标总分需为 ${config.minTarget} ~ ${config.maxTarget} 之间的整数`, 400, 'INVALID_TARGET');
        }
        room.targetScore = value;
        logEvent(room, 'info', `房主将目标总分设为 ${formatNumber(value)} 分`);
        break;
      }
      case 'kick': {
        requireHost(room, player);
        const target = room.players.find((p) => p.id === body.playerId);
        if (!target) throw new GameError('该玩家已不在房间', 404, 'PLAYER_NOT_FOUND');
        if (target.id === player.id) throw new GameError('不能移除自己', 400, 'CANNOT_KICK_SELF');
        removePlayer(room, target, 'kick');
        break;
      }
      case 'roll': {
        applyRoll(room, player);
        break;
      }
      case 'keep': {
        applyKeep(room, player, body.indices, body.then ?? 'roll');
        break;
      }
      case 'bank': {
        applyBank(room, player);
        break;
      }
      case 'rematch': {
        requireHost(room, player);
        if (room.state !== 'finished') throw new GameError('当前不能再来一局', 409, 'BAD_STATE');
        startNewGame(room);
        break;
      }
      case 'toLobby': {
        requireHost(room, player);
        if (room.state !== 'finished') throw new GameError('当前不能返回大厅', 409, 'BAD_STATE');
        clearRoomTimer(room);
        room.state = 'lobby';
        room.phase = null;
        room.deadline = null;
        room.bust = null;
        room.currentRoll = [];
        room.turnScore = 0;
        room.diceRemaining = DICE_SIDES;
        room.hotDice = false;
        room.winnerId = null;
        room.turnIndex = 0;
        room.finishedAt = null;
        for (const p of room.players) p.score = 0;
        logEvent(room, 'info', '房主回到了大厅，可以邀请新玩家了');
        break;
      }
      default:
        throw new GameError('未知操作', 400, 'UNKNOWN_ACTION');
    }
    return commit(room);
  }

  // ---------------------------------------------------------------- HTTP 接口实现

  function handleCreate(body) {
    const name = body.autoName===true && !body.name ? guestName([]) : validateName(body.name);
    const rawTarget = body.targetScore;
    const targetScore =
      rawTarget === undefined || rawTarget === null || rawTarget === ''
        ? config.defaultTarget
        : Number(rawTarget);
    if (!Number.isInteger(targetScore) || targetScore < config.minTarget || targetScore > config.maxTarget) {
      throw new GameError(`目标总分需为 ${config.minTarget} ~ ${config.maxTarget} 之间的整数`, 400, 'INVALID_TARGET');
    }
    const room = createRoom(targetScore);
    const player = addPlayer(room, name);
    room.hostId = player.id;
    logEvent(room, 'join', `${name} 创建了房间`);
    const state = commit(room);
    return { roomCode: room.code, token: player.token, playerId: player.id, state };
  }

  function handleJoin(body) {
    const code = normalizeRoomCode(body.roomCode);
    if (!/^\d{4}$/.test(code)) {
      throw new GameError('请输入 4 位数字房间码', 400, 'INVALID_ROOM_CODE');
    }
    const room = rooms.get(code);
    if (!room) throw new GameError('未找到这个房间，请核对数字和大厅网址', 404, 'ROOM_NOT_FOUND');

    // 带有效 token 的请求视为重连/恢复座位
    if (typeof body.token === 'string' && body.token) {
      const existing = room.players.find((p) => p.token === body.token);
      if (existing) {
        return { roomCode: room.code, token: existing.token, playerId: existing.id, state: publicState(room) };
      }
    }

    if (room.state === 'playing') {
      throw new GameError('对局进行中，请等本局结束后再加入', 409, 'IN_PROGRESS');
    }
    if (room.state === 'finished') {
      throw new GameError('本局已结束，请等待房主开启下一局', 409, 'FINISHED');
    }
    if (room.players.length >= config.maxPlayers) {
      throw new GameError(`房间已满（最多 ${config.maxPlayers} 人）`, 409, 'FULL');
    }
    const name = body.autoName===true && !body.name ? guestName(room.players) : validateName(body.name);
    if (room.players.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
      throw new GameError('这个昵称已经被使用了，换一个吧', 409, 'NAME_TAKEN');
    }
    const player = addPlayer(room, name);
    logEvent(room, 'join', `${name} 加入了房间`);
    const state = commit(room);
    return { roomCode: room.code, token: player.token, playerId: player.id, state };
  }

  function handleRejoin(body) {
    const { room, player } = findRoomAndPlayer(body.roomCode, body.token, {
      notInRoomMessage: '房间已失效或你已被移出，请重新创建或加入',
    });
    return { roomCode: room.code, token: player.token, playerId: player.id, state: publicState(room) };
  }

  function handleLeave(body) {
    const room = rooms.get(normalizeRoomCode(body.roomCode));
    if (!room) return {};
    const player = typeof body.token === 'string' ? room.players.find((p) => p.token === body.token) : null;
    if (!player) return {};
    removePlayer(room, player, 'leave');
    if (room.players.length === 0) {
      deleteRoom(room);
    } else {
      commit(room);
    }
    return {};
  }

  function handleActionRequest(body) {
    const { room, player } = findRoomAndPlayer(body.roomCode, body.token);
    const state = applyAction(room, player, body);
    return { state };
  }


  function setPresent(room,playerId,online) {
    const player=room.players.find(p=>p.id===playerId);
    if(!player||player.online===online)return publicState(room);
    player.online=online;
    player.offlineSince=online?null:Date.now();
    if(!online)shortenDeadlineForOffline(room,player);
    else if(room.phase!=='bust'&&room.state==='playing'&&currentPlayer(room)===player)scheduleForPhase(room);
    return commit(room);
  }
  function dispose(){
    for(const room of [...rooms.values()])deleteRoom(room);
  }
  return {rooms,config,publicState,commit,sendSseState,logEvent,currentPlayer,scheduleForPhase,shortenDeadlineForOffline,
    clearHostTimer,scheduleHostMigration,deleteRoom,handleCreate,handleJoin,handleRejoin,handleLeave,handleActionRequest,
    setPresent,internals:{applyAction,startNewGame,advanceTurn,autoTurn},dispose};
}
