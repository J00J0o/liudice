/**
 * 六骰 · Farkle 服务端
 *  - 零第三方依赖：node:http + SSE 实时推送
 *  - 服务端权威对局状态，内存房间，重启后清空
 *  - 所有规则判定复用 public/js/scoring.js
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { scoreExact, bestSelection, DICE_SIDES } from './public/js/scoring.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_LOG_LIMIT = 120;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

/** 业务错误：带 HTTP 状态码与稳定错误码，由 HTTP 层转换为 JSON */
export class GameError extends Error {
  constructor(message, status = 400, code = 'BAD_REQUEST') {
    super(message);
    this.name = 'GameError';
    this.status = status;
    this.code = code;
  }
}

function envInt(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

function formatNumber(value) {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function normalizeRoomCode(raw) {
  return typeof raw === 'string' ? raw.trim().toUpperCase() : '';
}

function validateName(raw) {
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
export function createApp(overrides = {}) {
  const config = {
    turnTimeoutMs: envInt('TURN_TIMEOUT_MS', 60_000),
    bustDelayMs: envInt('BUST_DELAY_MS', 3_600),
    offlineGraceMs: envInt('OFFLINE_GRACE_MS', 12_000),
    cleanupIdleMs: envInt('ROOM_IDLE_MS', 30 * 60_000),
    minPlayers: 2,
    maxPlayers: 10,
    minTarget: 1000,
    maxTarget: 100_000,
    defaultTarget: 10_000,
    // 默认使用操作系统级 CSPRNG：randomInt 采用拒绝采样避免取模偏差，
    // 六个返回值映射到 1..6 点，每个点数概率严格为 1/6。
    // 测试可注入确定性的 rng，仅用于复现特定骰面组合。
    rng: () => crypto.randomInt(0, DICE_SIDES) / DICE_SIDES,
    ...overrides,
  };

  /** @type {Map<string, any>} */
  const rooms = new Map();

  // ---------------------------------------------------------------- 工具

  function makeId() {
    return crypto.randomBytes(4).toString('hex');
  }

  function makeToken() {
    return crypto.randomBytes(18).toString('hex');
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
    for (let attempt = 0; attempt < 1000; attempt += 1) {
      code = Array.from({ length: 4 }, () => CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)]).join('');
      if (!rooms.has(code)) break;
      code = '';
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
      online: false,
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
    room.turnIndex = crypto.randomInt(room.players.length);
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

  /** 超时托管：还没掷就掷；已掷则把最优组合全部存分；已存过本轮分则直接存分 */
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
    const name = validateName(body.name);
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
    if (!/^[A-Z0-9]{4,6}$/.test(code)) {
      throw new GameError('请输入 4 位房间码', 400, 'INVALID_ROOM_CODE');
    }
    const room = rooms.get(code);
    if (!room) throw new GameError('房间不存在，请检查房间码', 404, 'ROOM_NOT_FOUND');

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
    const name = validateName(body.name);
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

  function handleStream(req, res, url) {
    const code = normalizeRoomCode(url.searchParams.get('room') || '');
    const token = url.searchParams.get('token') || '';
    const room = rooms.get(code);
    if (!room) {
      sendJson(res, 404, { ok: false, error: '房间不存在或已失效，请重新创建或加入', code: 'ROOM_GONE' });
      return;
    }
    const player = room.players.find((p) => p.token === token);
    if (!player) {
      sendJson(res, 403, { ok: false, error: '你已不在这个房间中', code: 'NOT_IN_ROOM' });
      return;
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    res.write('retry: 2500\n\n');
    if (typeof res.socket?.setNoDelay === 'function') res.socket.setNoDelay(true);

    const stream = { res, playerId: player.id };
    room.streams.add(stream);
    room.lastHumanActivity = Date.now();

    const wasOnline = player.online;
    if (!wasOnline) {
      player.online = true;
      player.offlineSince = null;
      if (room.hostId === player.id) clearHostTimer(room);

      // 当前行动玩家回来了：恢复完整行动时限
      if (room.state === 'playing' && room.phase !== 'bust' && currentPlayer(room)?.id === player.id) {
        scheduleForPhase(room);
      }
      // 房主已离线超过宽限期时，新上线的玩家接任房主
      const host = room.players.find((p) => p.id === room.hostId);
      const hostAbsentLongEnough =
        host && host.offlineSince != null && Date.now() - host.offlineSince >= config.offlineGraceMs;
      if (room.hostId !== player.id && (!host || hostAbsentLongEnough)) {
        clearHostTimer(room);
        room.hostId = player.id;
        logEvent(room, 'info', `${player.name} 成为新房主`);
      }
      commit(room);
    } else {
      // 同一玩家的第二个标签页：只补发当前状态
      sendSseState(res, publicState(room));
    }

    res.on('close', () => {
      if (!room.streams.has(stream)) return; // 已被 leave/kick/deleteRoom 处理
      room.streams.delete(stream);
      const current = room.players.find((p) => p.id === player.id);
      if (!current) return;
      const stillOnline = [...room.streams].some((s) => s.playerId === current.id);
      if (stillOnline) return;

      current.online = false;
      current.offlineSince = Date.now();
      room.lastHumanActivity = Date.now();

      if (room.hostId === current.id) {
        scheduleHostMigration(room, current);
      }
      shortenDeadlineForOffline(room, current);
      commit(room);
    });
  }

  // ---------------------------------------------------------------- HTTP 基础

  function sendJson(res, status, payload) {
    if (res.writableEnded) return;
    const body = JSON.stringify(payload);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(body),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    res.end(body);
  }

  async function readJson(req) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 16 * 1024) {
        throw new GameError('请求内容过大', 413, 'TOO_LARGE');
      }
      chunks.push(chunk);
    }
    if (size === 0) return {};
    try {
      const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('not an object');
      }
      return parsed;
    } catch {
      throw new GameError('请求格式不正确', 400, 'BAD_JSON');
    }
  }

  function notFound(res) {
    const body = '404 · 这里什么也没有';
    res.writeHead(404, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Length': Buffer.byteLength(body),
      'Cache-Control': 'no-store',
    });
    res.end(body);
  }

  function serveStatic(req, res, pathname) {
    let decoded;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      return notFound(res);
    }
    if (decoded.includes('\0')) return notFound(res);
    if (decoded === '/') decoded = '/index.html';
    const relative = decoded.replace(/^\/+/, '');
    const filePath = path.resolve(PUBLIC_DIR, relative);
    if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
      return notFound(res);
    }
    fs.stat(filePath, (err, stat) => {
      if (err || !stat.isFile()) return notFound(res);
      const ext = path.extname(filePath).toLowerCase();
      const headers = {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Content-Length': stat.size,
        'Cache-Control': 'no-cache',
        'X-Content-Type-Options': 'nosniff',
      };
      if (ext === '.html') headers['Referrer-Policy'] = 'no-referrer';
      res.writeHead(200, headers);
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      const fileStream = fs.createReadStream(filePath);
      fileStream.on('error', () => {
        try {
          res.destroy();
        } catch {
          /* ignore */
        }
      });
      fileStream.pipe(res);
    });
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      const pathname = url.pathname;

      if (pathname === '/api/health' && req.method === 'GET') {
        sendJson(res, 200, { ok: true, rooms: rooms.size, uptimeSeconds: Math.round(process.uptime()) });
        return;
      }
      if (pathname === '/api/stream' && req.method === 'GET') {
        handleStream(req, res, url);
        return;
      }
      if (pathname.startsWith('/api/')) {
        if (req.method === 'POST') {
          const body = await readJson(req);
          let result;
          switch (pathname) {
            case '/api/create':
              result = handleCreate(body);
              break;
            case '/api/join':
              result = handleJoin(body);
              break;
            case '/api/rejoin':
              result = handleRejoin(body);
              break;
            case '/api/leave':
              result = handleLeave(body);
              break;
            case '/api/action':
              result = handleActionRequest(body);
              break;
            default:
              sendJson(res, 404, { ok: false, error: '接口不存在', code: 'NOT_FOUND' });
              return;
          }
          sendJson(res, 200, { ok: true, ...result });
          return;
        }
        sendJson(res, 404, { ok: false, error: '接口不存在', code: 'NOT_FOUND' });
        return;
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        sendJson(res, 405, { ok: false, error: '方法不允许', code: 'METHOD_NOT_ALLOWED' });
        return;
      }
      serveStatic(req, res, pathname);
    } catch (error) {
      if (res.headersSent) {
        try {
          res.end();
        } catch {
          /* ignore */
        }
        return;
      }
      if (error instanceof GameError) {
        sendJson(res, error.status, { ok: false, error: error.message, code: error.code });
      } else {
        console.error('[http] 未处理的错误:', error);
        sendJson(res, 500, { ok: false, error: '服务器开小差了，请稍后再试', code: 'INTERNAL' });
      }
    }
  });

  // 心跳：保持代理/浏览器不断开 SSE，同时探活
  const heartbeat = setInterval(() => {
    for (const room of rooms.values()) {
      for (const stream of [...room.streams]) {
        try {
          stream.res.write(`: hb ${Date.now()}\n\n`);
        } catch {
          room.streams.delete(stream);
          try {
            stream.res.end();
          } catch {
            /* ignore */
          }
        }
      }
    }
  }, 20_000);
  if (typeof heartbeat.unref === 'function') heartbeat.unref();

  // 定期清理长期无人连接的空房间
  const sweeper = setInterval(() => {
    const now = Date.now();
    for (const room of [...rooms.values()]) {
      const idle = room.streams.size === 0 && now - room.lastHumanActivity > config.cleanupIdleMs;
      if (idle || room.players.length === 0) deleteRoom(room);
    }
  }, 60_000);
  if (typeof sweeper.unref === 'function') sweeper.unref();

  function dispose() {
    clearInterval(heartbeat);
    clearInterval(sweeper);
    for (const room of [...rooms.values()]) deleteRoom(room);
    rooms.clear();
  }

  return {
    server,
    rooms,
    config,
    publicState,
    // 供测试或嵌入使用的内部工具
    internals: { applyAction, startNewGame, advanceTurn, autoTurn },
    dispose,
  };
}
