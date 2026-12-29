import test from 'node:test';
import assert from 'node:assert/strict';
import { api, action, createRng, startTestApp, SseClient } from './helpers.js';
import { bestSelection } from '../public/js/scoring.js';

test('完整对局：全部计分重掷、存分、空掷、获胜与再来一局', async (t) => {
  const rng = createRng([
    1, 1, 5, 2, 2, 2, // 首发：两组单 1 + 单 5 + 三个 2 = 450，六颗全计分 → 可重掷全部
    5, 2, 3, 4, 6, 6, // 重掷 6 颗：只保留单 5
    2, 3, 4, 6, 6, 2, // 对手：空掷
    1, 1, 1, 1, 1, 1, // 首发：六个 1 = 8000
  ]);
  const { baseUrl } = await startTestApp(t, {
    rng,
    turnTimeoutMs: 60_000,
    bustDelayMs: 40,
    offlineGraceMs: 5000,
  });

  const created = await api(baseUrl, '/api/create', { name: '甲', targetScore: 2000 });
  assert.equal(created.status, 200);
  const host = created.json;
  assert.match(host.roomCode, /^\d{4}$/);
  assert.equal(host.state.state, 'lobby');
  assert.equal(host.state.players.length, 1);
  assert.equal(host.state.players[0].score, 0);
  assert.equal(host.state.hostId, host.playerId);
  assert.equal(host.state.players[0].isHost, true);
  assert.equal(host.state.targetScore, 2000);

  // 只有 1 人不能开局
  const soloStart = await action(baseUrl, host, { type: 'start' });
  assert.equal(soloStart.status, 409);
  assert.equal(soloStart.json.code, 'NOT_ENOUGH_PLAYERS');

  // 房间码大小写不敏感
  const joined = await api(baseUrl, '/api/join', { roomCode: host.roomCode.toLowerCase(), name: '乙' });
  assert.equal(joined.status, 200);
  const guest = joined.json;
  assert.equal(guest.state.players.length, 2);
  assert.equal(guest.state.players[1].name, '乙');
  assert.equal(guest.state.players[1].isHost, false);

  const guestStart = await action(baseUrl, guest, { type: 'start' });
  assert.equal(guestStart.status, 403);
  assert.equal(guestStart.json.code, 'NOT_HOST');

  const hostClient = await new SseClient(baseUrl, host).connect();
  assert.equal(hostClient.status, 200);
  const hostOnline = await hostClient.waitForState(
    (s) => s.players.find((p) => p.id === host.playerId)?.online === true
  );
  assert.equal(hostOnline.players.find((p) => p.id === host.playerId).isHost, true);

  const guestClient = await new SseClient(baseUrl, guest).connect();
  assert.equal(guestClient.status, 200);
  const bothOnline = await guestClient.waitForState((s) => s.players.every((p) => p.online));
  assert.equal(bothOnline.players.length, 2);

  const started = await action(baseUrl, host, { type: 'start' });
  assert.equal(started.status, 200);
  let state = started.json.state;
  assert.equal(state.state, 'playing');
  assert.equal(state.phase, 'await_roll');
  assert.equal(state.winnerId, null);
  assert.deepEqual(state.players.map((p) => p.score), [0, 0]);
  assert.ok(state.currentPlayerId === host.playerId || state.currentPlayerId === guest.playerId);
  assert.equal(state.log.at(-1).kind, 'start');
  assert.match(state.log.at(-1).text, /目标 2,000 分/);
  await hostClient.waitForState((s) => s.version === state.version);
  await guestClient.waitForState((s) => s.version === state.version);

  // 对局进行中不能加入
  const lateJoin = await api(baseUrl, '/api/join', { roomCode: host.roomCode, name: '丙' });
  assert.equal(lateJoin.status, 409);
  assert.equal(lateJoin.json.code, 'IN_PROGRESS');

  const starter = state.currentPlayerId === host.playerId ? host : guest;
  const other = starter === host ? guest : host;
  const starterClient = starter === host ? hostClient : guestClient;
  const otherClient = starter === host ? guestClient : hostClient;
  const starterId = starter.playerId;

  // 第一次掷骰
  let res = await action(baseUrl, starter, { type: 'roll' });
  assert.equal(res.status, 200);
  state = res.json.state;
  assert.equal(state.phase, 'select');
  assert.deepEqual(state.currentRoll, [1, 1, 5, 2, 2, 2]);
  assert.equal(state.turnScore, 0);
  assert.equal(state.diceRemaining, 6);
  assert.equal(state.currentPlayerId, starterId);
  assert.equal(state.log.at(-1).kind, 'roll');
  let otherState = await otherClient.waitForState((s) => s.version === state.version);
  assert.deepEqual(otherState.currentRoll, [1, 1, 5, 2, 2, 2]);

  // 非当前玩家不能操作
  const wrongTurn = await action(baseUrl, other, { type: 'roll' });
  assert.equal(wrongTurn.status, 409);
  assert.equal(wrongTurn.json.code, 'NOT_YOUR_TURN');

  // 选择里混入不计分的 2 → 整组无效
  const badKeep = await action(baseUrl, starter, { type: 'keep', indices: [0, 1, 2, 3], then: 'roll' });
  assert.equal(badKeep.status, 400);
  assert.equal(badKeep.json.code, 'INVALID_COMBINATION');

  // 保留全部六颗：450 分并触发全骰计分，可重掷全部 6 颗
  res = await action(baseUrl, starter, { type: 'keep', indices: [0, 1, 2, 3, 4, 5], then: 'roll' });
  assert.equal(res.status, 200);
  state = res.json.state;
  assert.equal(state.phase, 'await_roll');
  assert.equal(state.turnScore, 450);
  assert.equal(state.diceRemaining, 6);
  assert.equal(state.hotDice, true);
  assert.deepEqual(state.currentRoll, []);
  assert.equal(state.currentPlayerId, starterId);
  assert.equal(state.log.at(-1).kind, 'keep');
  assert.match(state.log.at(-1).text, /连击！全部骰子已计分/);
  assert.match(state.log.at(-1).text, /\+450 分/);
  otherState = await otherClient.waitForState((s) => s.version === state.version);
  assert.equal(otherState.hotDice, true);

  // 全部计分后重新掷满 6 颗
  res = await action(baseUrl, starter, { type: 'roll' });
  assert.equal(res.status, 200);
  state = res.json.state;
  assert.equal(state.phase, 'select');
  assert.deepEqual(state.currentRoll, [5, 2, 3, 4, 6, 6]);
  assert.equal(state.hotDice, false);
  assert.equal(state.diceRemaining, 6);

  // 保留单颗 5 并直接存分 → 450 + 50 = 500，轮到对手
  res = await action(baseUrl, starter, { type: 'keep', indices: [0], then: 'bank' });
  assert.equal(res.status, 200);
  state = res.json.state;
  assert.equal(state.state, 'playing');
  assert.equal(state.players.find((p) => p.id === starterId).score, 500);
  assert.equal(state.players.find((p) => p.id === other.playerId).score, 0);
  assert.equal(state.currentPlayerId, other.playerId);
  assert.equal(state.phase, 'await_roll');
  assert.equal(state.turnScore, 0);
  assert.equal(state.diceRemaining, 6);
  assert.equal(state.hotDice, false);
  assert.equal(state.log.at(-1).kind, 'bank');
  assert.match(state.log.at(-1).text, /存下 500 分/);
  await starterClient.waitForState((s) => s.version === state.version);
  await otherClient.waitForState((s) => s.version === state.version);

  // 对手掷出无法计分的组合 → 空掷
  res = await action(baseUrl, other, { type: 'roll' });
  assert.equal(res.status, 200);
  state = res.json.state;
  assert.equal(state.phase, 'bust');
  assert.equal(state.currentPlayerId, other.playerId);
  assert.equal(state.turnScore, 0);
  assert.equal(state.bust.playerId, other.playerId);
  assert.equal(state.bust.playerName, state.players.find((p) => p.id === other.playerId).name);
  assert.equal(state.bust.lost, 0);
  assert.deepEqual(state.bust.roll, [2, 3, 4, 6, 6, 2]);
  assert.equal(state.log.at(-1).kind, 'bust');
  assert.match(state.log.at(-1).text, /空掷！没有可计分的骰子/);
  const bustVersion = state.version;

  const duringBust = await action(baseUrl, other, { type: 'roll' });
  assert.equal(duringBust.status, 409);
  assert.equal(duringBust.json.code, 'BUSTED');

  // 空掷展示结束后自动轮到下一位
  const afterBust = await starterClient.waitForState(
    (s) => s.version > bustVersion && s.currentPlayerId === starterId && s.phase === 'await_roll' && s.bust === null,
    2000
  );
  assert.equal(afterBust.turnScore, 0);
  assert.equal(afterBust.diceRemaining, 6);
  assert.equal(afterBust.players.find((p) => p.id === other.playerId).score, 0);
  await otherClient.waitForState((s) => s.version === afterBust.version, 2000);

  // 最后一掷：六个 1 = 8000；保留并存入后达到 8500 分获胜
  res = await action(baseUrl, starter, { type: 'roll' });
  assert.equal(res.status, 200);
  state = res.json.state;
  assert.deepEqual(state.currentRoll, [1, 1, 1, 1, 1, 1]);
  assert.equal(bestSelection(state.currentRoll).score, 8000);

  res = await action(baseUrl, starter, { type: 'keep', indices: [0, 1, 2, 3, 4, 5], then: 'bank' });
  assert.equal(res.status, 200);
  state = res.json.state;
  assert.equal(state.state, 'finished');
  assert.equal(state.winnerId, starterId);
  assert.equal(state.players.find((p) => p.id === starterId).score, 8500);
  assert.equal(state.players.find((p) => p.id === other.playerId).score, 0);
  assert.equal(state.phase, null);
  assert.equal(state.log.at(-1).kind, 'win');
  assert.match(state.log.at(-1).text, /率先达到 2,000 分/);
  const finishedVersion = state.version;
  await otherClient.waitForState((s) => s.version === finishedVersion, 2000);

  // 终局后不能继续操作
  const afterFinish = await action(baseUrl, starter, { type: 'roll' });
  assert.equal(afterFinish.status, 409);
  assert.equal(afterFinish.json.code, 'NOT_PLAYING');

  // 终局后不能加入新玩家
  const lateJoin2 = await api(baseUrl, '/api/join', { roomCode: host.roomCode, name: '丙' });
  assert.equal(lateJoin2.status, 409);
  assert.equal(lateJoin2.json.code, 'FINISHED');

  // 只有房主能再来一局
  const guestRematch = await action(baseUrl, guest, { type: 'rematch' });
  assert.equal(guestRematch.status, 403);
  assert.equal(guestRematch.json.code, 'NOT_HOST');
  const rematch = await action(baseUrl, host, { type: 'rematch' });
  assert.equal(rematch.status, 200);
  state = rematch.json.state;
  assert.equal(state.state, 'playing');
  assert.equal(state.winnerId, null);
  assert.deepEqual(state.players.map((p) => p.score), [0, 0]);
  assert.equal(state.targetScore, 2000);
  assert.equal(state.phase, 'await_roll');
  assert.equal(state.log.length, 1);
  assert.equal(state.log[0].kind, 'start');
  assert.ok(state.currentPlayerId === host.playerId || state.currentPlayerId === guest.playerId);

  await hostClient.close();
  await guestClient.close();
});

test('留骰校验、存分规则与轮转', async (t) => {
  const rng = createRng([
    1, 2, 3, 4, 6, 6, // 首发：只有 1 能计分
    5, 5, 2, 3, 4, 6, // 对手：两颗 5 可一起保留
  ]);
  const { baseUrl } = await startTestApp(t, {
    rng,
    turnTimeoutMs: 60_000,
    bustDelayMs: 1000,
    offlineGraceMs: 60_000,
  });

  const host = (await api(baseUrl, '/api/create', { name: '甲', targetScore: 1000 })).json;
  const guest = (await api(baseUrl, '/api/join', { roomCode: host.roomCode, name: '乙' })).json;
  const started = await action(baseUrl, host, { type: 'start' });
  assert.equal(started.status, 200);
  const state0 = started.json.state;
  assert.equal(state0.state, 'playing');
  const starter = state0.currentPlayerId === host.playerId ? host : guest;
  const other = starter === host ? guest : host;

  // 开局还没掷骰，不能直接存分；“本轮得分”为 0
  let res = await action(baseUrl, starter, { type: 'bank' });
  assert.equal(res.status, 409);
  assert.equal(res.json.code, 'NOTHING_TO_BANK');
  res = await action(baseUrl, starter, { type: 'keep', indices: [0], then: 'roll' });
  assert.equal(res.status, 409);
  assert.equal(res.json.code, 'BAD_PHASE');

  // 不是自己的回合
  res = await action(baseUrl, other, { type: 'roll' });
  assert.equal(res.status, 409);
  assert.equal(res.json.code, 'NOT_YOUR_TURN');
  res = await action(baseUrl, other, { type: 'keep', indices: [0], then: 'roll' });
  assert.equal(res.status, 409);
  assert.equal(res.json.code, 'NOT_YOUR_TURN');
  res = await action(baseUrl, other, { type: 'bank' });
  assert.equal(res.status, 409);
  assert.equal(res.json.code, 'NOT_YOUR_TURN');

  // 当前玩家掷骰
  res = await action(baseUrl, starter, { type: 'roll' });
  assert.equal(res.status, 200);
  let state = res.json.state;
  assert.equal(state.phase, 'select');
  assert.deepEqual(state.currentRoll, [1, 2, 3, 4, 6, 6]);

  const invalidKeeps = [
    [{ indices: [], then: 'roll' }, 'BAD_SELECTION'],
    [{ indices: [0, 0], then: 'roll' }, 'BAD_SELECTION'],
    [{ indices: [6], then: 'roll' }, 'BAD_SELECTION'],
    [{ indices: [-1], then: 'roll' }, 'BAD_SELECTION'],
    [{ indices: ['0'], then: 'roll' }, 'BAD_SELECTION'],
    [{ indices: '0', then: 'roll' }, 'BAD_SELECTION'],
    [{ indices: [1], then: 'roll' }, 'INVALID_COMBINATION'],
    [{ indices: [0, 1], then: 'roll' }, 'INVALID_COMBINATION'],
    [{ indices: [5], then: 'roll' }, 'INVALID_COMBINATION'],
    [{ indices: [2, 3, 4, 5], then: 'roll' }, 'INVALID_COMBINATION'],
    [{ indices: [0], then: 'dance' }, 'BAD_REQUEST'],
  ];
  for (const [payload, code] of invalidKeeps) {
    const bad = await action(baseUrl, starter, { type: 'keep', ...payload });
    assert.equal(bad.status, 400, JSON.stringify(payload));
    assert.equal(bad.json.code, code, JSON.stringify(payload));
  }

  // 成功操作之后的校验错误不应改变任何状态
  res = await action(baseUrl, starter, { type: 'roll' });
  assert.equal(res.status, 409);
  assert.equal(res.json.code, 'BAD_PHASE');
  res = await action(baseUrl, starter, { type: 'bank' });
  assert.equal(res.status, 409);
  assert.equal(res.json.code, 'NOTHING_TO_BANK');
  res = await action(baseUrl, other, { type: 'keep', indices: [0], then: 'roll' });
  assert.equal(res.status, 409);
  assert.equal(res.json.code, 'NOT_YOUR_TURN');

  // 只保留单颗 1 → 本轮 100 分，剩 5 颗待掷，可以不继续掷而直接存分
  res = await action(baseUrl, starter, { type: 'keep', indices: [0], then: 'roll' });
  assert.equal(res.status, 200);
  state = res.json.state;
  assert.equal(state.phase, 'await_roll');
  assert.equal(state.turnScore, 100);
  assert.equal(state.diceRemaining, 5);
  assert.equal(state.hotDice, false);
  assert.deepEqual(state.currentRoll, []);
  assert.equal(state.currentPlayerId, starter.playerId);
  assert.equal(state.players.find((p) => p.id === starter.playerId).score, 0);
  assert.equal(state.log.at(-1).kind, 'keep');
  assert.match(state.log.at(-1).text, /\+100 分/);

  res = await action(baseUrl, other, { type: 'roll' });
  assert.equal(res.status, 409);
  assert.equal(res.json.code, 'NOT_YOUR_TURN');
  res = await action(baseUrl, starter, { type: 'farkle-dance' });
  assert.equal(res.status, 400);
  assert.equal(res.json.code, 'UNKNOWN_ACTION');

  res = await action(baseUrl, starter, { type: 'bank' });
  assert.equal(res.status, 200);
  state = res.json.state;
  assert.equal(state.currentPlayerId, other.playerId);
  assert.equal(state.players.find((p) => p.id === starter.playerId).score, 100);
  assert.equal(state.turnScore, 0);
  assert.equal(state.diceRemaining, 6);
  assert.equal(state.phase, 'await_roll');
  assert.equal(state.log.at(-1).kind, 'bank');

  // 原玩家不能再操作
  res = await action(baseUrl, starter, { type: 'roll' });
  assert.equal(res.status, 409);
  assert.equal(res.json.code, 'NOT_YOUR_TURN');
  res = await action(baseUrl, other, { type: 'bank' });
  assert.equal(res.status, 409);
  assert.equal(res.json.code, 'NOTHING_TO_BANK');

  // 对手掷出两颗 5：一起保留 = 100 分；混入不计分的 2 则整组无效
  res = await action(baseUrl, other, { type: 'roll' });
  assert.equal(res.status, 200);
  state = res.json.state;
  assert.deepEqual(state.currentRoll, [5, 5, 2, 3, 4, 6]);
  res = await action(baseUrl, other, { type: 'keep', indices: [0, 1, 2], then: 'bank' });
  assert.equal(res.status, 400);
  assert.equal(res.json.code, 'INVALID_COMBINATION');
  res = await action(baseUrl, other, { type: 'keep', indices: [0, 1], then: 'bank' });
  assert.equal(res.status, 200);
  state = res.json.state;
  assert.equal(state.state, 'playing');
  assert.equal(state.players.find((p) => p.id === other.playerId).score, 100);
  assert.equal(state.players.find((p) => p.id === starter.playerId).score, 100);
  assert.equal(state.currentPlayerId, starter.playerId);
  assert.equal(state.turnScore, 0);
  assert.equal(state.diceRemaining, 6);
});

test('大厅设置、人数上限、踢人与离开、房主迁移', async (t) => {
  const { baseUrl } = await startTestApp(t, {
    turnTimeoutMs: 60_000,
    bustDelayMs: 1000,
    offlineGraceMs: 250,
  });
  const host = (await api(baseUrl, '/api/create', { name: '甲' })).json;
  assert.equal(host.state.targetScore, 10000);
  assert.equal(host.state.limits.maxPlayers, 10);
  assert.equal(host.state.limits.minPlayers, 2);
  assert.equal(host.state.limits.minTarget, 1000);
  assert.equal(host.state.limits.maxTarget, 100000);

  // 参数校验
  let res = await api(baseUrl, '/api/create', { name: '' });
  assert.equal(res.status, 400);
  assert.equal(res.json.code, 'INVALID_NAME');
  res = await api(baseUrl, '/api/create', { name: '一二三四五六七八九十十一十二十三' });
  assert.equal(res.status, 400);
  assert.equal(res.json.code, 'INVALID_NAME');
  res = await api(baseUrl, '/api/create', { name: 'ab\ncd' });
  assert.equal(res.status, 400);
  assert.equal(res.json.code, 'INVALID_NAME');
  res = await api(baseUrl, '/api/create', { name: '甲', targetScore: 500 });
  assert.equal(res.status, 400);
  assert.equal(res.json.code, 'INVALID_TARGET');
  res = await api(baseUrl, '/api/create', { name: '甲', targetScore: 100001 });
  assert.equal(res.status, 400);
  assert.equal(res.json.code, 'INVALID_TARGET');
  res = await api(baseUrl, '/api/create', { name: '甲', targetScore: 1234.5 });
  assert.equal(res.status, 400);
  assert.equal(res.json.code, 'INVALID_TARGET');
  res = await api(baseUrl, '/api/join', { roomCode: host.roomCode==='0019'?'0020':'0019', name: '乙' });
  assert.equal(res.status, 404);
  assert.equal(res.json.code, 'ROOM_NOT_FOUND');
  res = await api(baseUrl, '/api/join', { roomCode: 'ab', name: '乙' });
  assert.equal(res.status, 400);
  assert.equal(res.json.code, 'INVALID_ROOM_CODE');

  // 昵称首尾空白会被去掉，默认目标分可换成自定义分值
  res = await api(baseUrl, '/api/create', { name: '  阿骰  ', targetScore: 25000 });
  assert.equal(res.status, 200);
  assert.equal(res.json.state.players[0].name, '阿骰');
  assert.equal(res.json.state.targetScore, 25000);

  // 重名（大小写不敏感）
  res = await api(baseUrl, '/api/join', { roomCode: host.roomCode, name: 'ALICE' });
  assert.equal(res.status, 200);
  const alice = res.json;
  res = await api(baseUrl, '/api/join', { roomCode: host.roomCode, name: 'alice' });
  assert.equal(res.status, 409);
  assert.equal(res.json.code, 'NAME_TAKEN');

  // 目标分只有房主可以设置，且在大厅里可随时修改
  res = await action(baseUrl, alice, { type: 'setTarget', targetScore: 6000 });
  assert.equal(res.status, 403);
  assert.equal(res.json.code, 'NOT_HOST');
  res = await action(baseUrl, host, { type: 'setTarget', targetScore: 6000 });
  assert.equal(res.status, 200);
  assert.equal(res.json.state.targetScore, 6000);
  assert.equal(res.json.state.log.at(-1).kind, 'info');
  res = await action(baseUrl, host, { type: 'setTarget', targetScore: 999 });
  assert.equal(res.status, 400);
  assert.equal(res.json.code, 'INVALID_TARGET');
  res = await action(baseUrl, host, { type: 'setTarget', targetScore: '8000' });
  assert.equal(res.status, 200);
  assert.equal(res.json.state.targetScore, 8000);
  res = await action(baseUrl, host, { type: 'kick', playerId: host.playerId });
  assert.equal(res.status, 400);
  assert.equal(res.json.code, 'CANNOT_KICK_SELF');

  // 填满 10 人
  const extraPlayers = [];
  for (let index = 3; index <= 10; index += 1) {
    const joined = await api(baseUrl, '/api/join', { roomCode: host.roomCode, name: `玩家${index}` });
    assert.equal(joined.status, 200, joined.text);
    extraPlayers.push(joined.json);
  }
  let state = extraPlayers.at(-1).state;
  assert.equal(state.players.length, 10);
  res = await api(baseUrl, '/api/join', { roomCode: host.roomCode, name: '玩家11' });
  assert.equal(res.status, 409);
  assert.equal(res.json.code, 'FULL');

  // 房主上线，踢出 ALICE，所有在线连接收到更新
  const hostClient = await new SseClient(baseUrl, host).connect();
  assert.equal(hostClient.status, 200);
  await hostClient.waitForState((s) => s.players.find((p) => p.id === host.playerId)?.online === true);
  const kickTarget = state.players.find((p) => p.name === 'ALICE');
  res = await action(baseUrl, host, { type: 'kick', playerId: kickTarget.id });
  assert.equal(res.status, 200);
  state = res.json.state;
  assert.equal(state.players.length, 9);
  assert.ok(!state.players.some((p) => p.id === kickTarget.id));
  assert.equal(state.log.at(-1).kind, 'kick');
  assert.match(state.log.at(-1).text, /ALICE 被房主移出房间/);
  await hostClient.waitForState((s) => s.version === state.version);

  // 被踢玩家无法操作、无法重连、SSE 也被拒绝
  res = await action(baseUrl, alice, { type: 'roll' });
  assert.equal(res.status, 403);
  assert.equal(res.json.code, 'NOT_IN_ROOM');
  res = await api(baseUrl, '/api/rejoin', { roomCode: alice.roomCode, token: alice.token });
  assert.equal(res.status, 403);
  assert.equal(res.json.code, 'NOT_IN_ROOM');
  const kickedClient = await new SseClient(baseUrl, alice).connect();
  assert.equal(kickedClient.status, 403);
  assert.equal(kickedClient.errorBody.code, 'NOT_IN_ROOM');

  // 主动离开
  const leaving = extraPlayers[0]; // 玩家3
  res = await api(baseUrl, '/api/leave', { roomCode: leaving.roomCode, token: leaving.token });
  assert.equal(res.status, 200);
  state = await hostClient.waitForState((s) => s.players.length === 8);
  assert.ok(!state.players.some((p) => p.id === leaving.playerId));
  assert.equal(state.log.at(-1).kind, 'leave');
  assert.match(state.log.at(-1).text, /玩家3 离开了房间/);
  // 离开接口是幂等的
  res = await api(baseUrl, '/api/leave', { roomCode: leaving.roomCode, token: leaving.token });
  assert.equal(res.status, 200);
  res = await action(baseUrl, leaving, { type: 'roll' });
  assert.equal(res.status, 403);
  assert.equal(res.json.code, 'NOT_IN_ROOM');
  // 同名的玩家可以重新加入（旧座位已移除）
  res = await api(baseUrl, '/api/join', { roomCode: host.roomCode, name: '玩家3' });
  assert.equal(res.status, 200);
  const rejoined = res.json;
  assert.equal(res.json.state.players.length, 9);

  // 房主短暂掉线（例如刷新页面）在宽限期内重连：保留房主身份
  await hostClient.close();
  await new Promise((resolve) => setTimeout(resolve, 60));
  const hostRefreshClient = await new SseClient(baseUrl, host).connect();
  assert.equal(hostRefreshClient.status, 200);
  const hostRefreshState = await hostRefreshClient.waitForState(
    (s) => s.players.find((p) => p.id === host.playerId)?.online === true
  );
  assert.equal(hostRefreshState.hostId, host.playerId);
  assert.equal(hostRefreshState.players.find((p) => p.id === host.playerId).isHost, true);

  // 房主离线超过宽限期：接任者已在线时，房主自动转给在线玩家
  const successor = extraPlayers[2]; // 玩家5
  const successorClient = await new SseClient(baseUrl, successor).connect();
  await successorClient.waitForState(
    (s) => s.players.find((p) => p.id === successor.playerId)?.online === true
  );
  await hostRefreshClient.close();
  const migrated = await successorClient.waitForState(
    (s) => s.hostId === successor.playerId && s.players.find((p) => p.id === host.playerId)?.online === false
  );
  assert.equal(migrated.players.find((p) => p.id === successor.playerId).isHost, true);
  assert.equal(migrated.players.find((p) => p.id === host.playerId).isHost, false);
  assert.match(migrated.log.at(-1).text, /玩家5 成为新房主/);

  // 原房主重连后回到原座位，但不会夺回房主
  const reconnect = await api(baseUrl, '/api/rejoin', { roomCode: host.roomCode, token: host.token });
  assert.equal(reconnect.status, 200);
  assert.equal(reconnect.json.state.hostId, successor.playerId);
  assert.equal(reconnect.json.state.players.find((p) => p.id === host.playerId).isHost, false);
  const hostClient2 = await new SseClient(baseUrl, host).connect();
  const hostBack = await hostClient2.waitForState(
    (s) => s.players.find((p) => p.id === host.playerId)?.online === true
  );
  assert.equal(hostBack.hostId, successor.playerId);
  res = await action(baseUrl, host, { type: 'setTarget', targetScore: 9000 });
  assert.equal(res.status, 403);
  assert.equal(res.json.code, 'NOT_HOST');
  res = await action(baseUrl, successor, { type: 'setTarget', targetScore: 9000 });
  assert.equal(res.status, 200);
  assert.equal(res.json.state.targetScore, 9000);
  await hostClient2.waitForState((s) => s.version === res.json.state.version);

  // 新房主可以踢出另一个玩家，且被踢者即使不在线也保持被移除
  const victim = extraPlayers[3]; // 玩家6
  res = await action(baseUrl, successor, { type: 'kick', playerId: victim.playerId });
  assert.equal(res.status, 200);
  assert.ok(!res.json.state.players.some((p) => p.id === victim.playerId));
  res = await api(baseUrl, '/api/rejoin', { roomCode: victim.roomCode, token: victim.token });
  assert.equal(res.status, 403);
  assert.equal(res.json.code, 'NOT_IN_ROOM');
  // 重新加入过一个玩家后，房间已有 9 人，还能再加入 1 人，满 10 后再加入被拒
  res = await api(baseUrl, '/api/join', { roomCode: host.roomCode, name: '新玩家' });
  assert.equal(res.status, 200);
  assert.equal(res.json.state.players.length, 9);
  res = await api(baseUrl, '/api/join', { roomCode: host.roomCode, name: '新玩家2' });
  assert.equal(res.json.state.players.length, 10);
  res = await api(baseUrl, '/api/join', { roomCode: host.roomCode, name: '新玩家3' });
  assert.equal(res.status, 409);
  assert.equal(res.json.code, 'FULL');

  await successorClient.close();
  await hostClient2.close();
  assert.equal(rejoined.state.roomCode, host.roomCode);
});

test('超时托管：自动掷骰、自动存分、空掷后自动轮转', async (t) => {
  const rng = createRng(
    [
      1, 2, 3, 4, 6, 6, // 首发第一次自动掷骰
      2, 3, 4, 6, 6, 2, // 对手自动掷骰 → 空掷
    ],
    { fallback: 2 }
  );
  const { baseUrl } = await startTestApp(t, {
    rng,
    turnTimeoutMs: 120,
    bustDelayMs: 60,
    offlineGraceMs: 5000,
  });

  const host = (await api(baseUrl, '/api/create', { name: '甲', targetScore: 1000 })).json;
  const guest = (await api(baseUrl, '/api/join', { roomCode: host.roomCode, name: '乙' })).json;
  const hostClient = await new SseClient(baseUrl, host).connect();
  const guestClient = await new SseClient(baseUrl, guest).connect();
  await hostClient.waitForState((s) => s.players.every((p) => p.online));
  await guestClient.waitForState((s) => s.players.every((p) => p.online));

  const start = await action(baseUrl, host, { type: 'start' });
  assert.equal(start.status, 200);
  const started = start.json.state;
  const starterId = started.currentPlayerId;
  const starter = starterId === host.playerId ? host : guest;
  const other = starter === host ? guest : host;
  const starterClient = starter === host ? hostClient : guestClient;
  const otherClient = starter === host ? guestClient : hostClient;

  // 超时自动掷骰，得到可计分结果（选择阶段）
  const autoRoll = await otherClient.waitForState(
    (s) => s.currentPlayerId === starterId && s.phase === 'select' && s.version > started.version,
    3000
  );
  assert.deepEqual(autoRoll.currentRoll, [1, 2, 3, 4, 6, 6]);
  assert.equal(autoRoll.turnScore, 0);
  assert.match(autoRoll.log.at(-1).text, /^超时托管 · /);
  assert.equal(autoRoll.log.at(-1).kind, 'roll');

  // 再次超时：自动保留最高分组合并直接存分（单颗 1 = 100），轮到对手
  const autoBank = await starterClient.waitForState(
    (s) =>
      s.currentPlayerId === other.playerId &&
      s.players.find((p) => p.id === starterId).score === 100 &&
      s.version > autoRoll.version,
    3000
  );
  assert.equal(autoBank.phase, 'await_roll');
  assert.equal(autoBank.turnScore, 0);
  assert.equal(autoBank.diceRemaining, 6);
  assert.ok(autoBank.log.some((e) => e.kind === 'keep' && /^超时托管 · /.test(e.text)));
  assert.ok(autoBank.log.some((e) => e.kind === 'bank' && /^超时托管 · /.test(e.text)));
  assert.ok(autoBank.log.at(-1).text.includes('存下 100 分'));
  await otherClient.waitForState((s) => s.version === autoBank.version, 3000);

  // 对手超时自动掷骰 → 空掷；展示时间结束后自动轮到首发玩家
  const autoBust = await starterClient.waitForState(
    (s) => s.currentPlayerId === other.playerId && s.phase === 'bust' && s.version > autoBank.version,
    3000
  );
  assert.deepEqual(autoBust.bust.roll, [2, 3, 4, 6, 6, 2]);
  assert.equal(autoBust.bust.lost, 0);
  assert.match(autoBust.log.at(-1).text, /^超时托管 · .*空掷！/);

  const backToStarter = await starterClient.waitForState(
    (s) =>
      s.version > autoBust.version &&
      s.currentPlayerId === starterId &&
      s.phase === 'await_roll' &&
      s.bust === null,
    3000
  );
  assert.equal(backToStarter.players.find((p) => p.id === other.playerId).score, 0);
  assert.equal(backToStarter.players.find((p) => p.id === starterId).score, 100);

  await hostClient.close();
  await guestClient.close();
});

test('断线重连：行动玩家离线后缩短时限由托管接管，重连恢复在线', async (t) => {
  const rng = createRng(
    [
      1, 2, 3, 4, 6, 6, // 离线玩家被托管的第一次掷骰
      5, 2, 3, 4, 6, 6, // 重连后另一位玩家的手动掷骰
    ],
    { fallback: 2 }
  );
  const { baseUrl } = await startTestApp(t, {
    rng,
    turnTimeoutMs: 5000,
    bustDelayMs: 60,
    offlineGraceMs: 80,
  });

  const host = (await api(baseUrl, '/api/create', { name: '甲', targetScore: 1000 })).json;
  const guest = (await api(baseUrl, '/api/join', { roomCode: host.roomCode, name: '乙' })).json;
  const hostClient = await new SseClient(baseUrl, host).connect();
  const guestClient = await new SseClient(baseUrl, guest).connect();
  await hostClient.waitForState((s) => s.players.every((p) => p.online));
  await guestClient.waitForState((s) => s.players.every((p) => p.online));

  const started = (await action(baseUrl, host, { type: 'start' })).json.state;
  const starterId = started.currentPlayerId;
  const starter = starterId === host.playerId ? host : guest;
  const other = starter === host ? guest : host;
  const starterClient = starter === host ? hostClient : guestClient;
  const otherClient = starter === host ? guestClient : hostClient;

  // 当前行动玩家掉线
  await starterClient.close();

  const offlineState = await otherClient.waitForState(
    (s) =>
      s.version > started.version &&
      s.players.find((p) => p.id === starterId)?.online === false
  );
  assert.ok(offlineState.players.some((p) => p.id === other.playerId && p.online === true));

  // 离线时限（80ms）内被托管：自动掷骰并得到选择阶段
  const autoRoll = await otherClient.waitForState(
    (s) =>
      s.currentPlayerId === starterId &&
      s.phase === 'select' &&
      s.players.find((p) => p.id === starterId)?.online === false,
    3000
  );
  assert.deepEqual(autoRoll.currentRoll, [1, 2, 3, 4, 6, 6]);

  // 仍是同一个离线时限内：自动保留 1 并存分 100，轮转到在线玩家
  const handedOver = await otherClient.waitForState(
    (s) =>
      s.currentPlayerId === other.playerId &&
      s.players.find((p) => p.id === starterId).score === 100 &&
      s.players.find((p) => p.id === starterId).online === false,
    3000
  );
  assert.equal(handedOver.phase, 'await_roll');
  assert.equal(handedOver.turnScore, 0);
  assert.ok(handedOver.log.some((e) => e.kind === 'bank' && /^超时托管 · /.test(e.text)));

  // 原玩家用同一 token 重连：在线状态恢复，分数保留
  const starterReconnect = new SseClient(baseUrl, starter).connect();
  const reconnectedClient = await starterReconnect;
  assert.equal(reconnectedClient.status, 200);
  const backOnline = await reconnectedClient.waitForState(
    (s) => s.players.find((p) => p.id === starterId)?.online === true
  );
  assert.equal(backOnline.currentPlayerId, other.playerId);
  assert.equal(backOnline.players.find((p) => p.id === starterId).score, 100);
  assert.equal(backOnline.state, 'playing');

  // 重连后对手（当前玩家）仍可正常手动行动，且队列里是第二组点数
  const roll = await action(baseUrl, other, { type: 'roll' });
  assert.equal(roll.status, 200);
  assert.deepEqual(roll.json.state.currentRoll, [5, 2, 3, 4, 6, 6]);

  await otherClient.close();
  await reconnectedClient.close();
});
