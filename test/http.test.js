import test from 'node:test';
import assert from 'node:assert/strict';
import { api, rawGet, startTestApp } from './helpers.js';

test('静态资源、健康检查、错误响应与路径安全', async (t) => {
  const { baseUrl } = await startTestApp(t);

  // 首页与静态文件
  let res = await fetch(`${baseUrl}/`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/html/);
  const html = await res.text();
  assert.match(html, /六骰/);
  assert.match(html, /\/js\/app\.js/);
  assert.match(html, /\/css\/style\.css/);

  res = await fetch(`${baseUrl}/js/scoring.js`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /javascript/);
  assert.match(await res.text(), /export function scoreExact/);

  res = await fetch(`${baseUrl}/js/app.js`);
  assert.equal(res.status, 200);
  res = await fetch(`${baseUrl}/css/style.css`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/css/);

  res = await fetch(`${baseUrl}/does-not-exist.txt`);
  assert.equal(res.status, 404);

  // 健康检查
  res = await fetch(`${baseUrl}/api/health`);
  assert.equal(res.status, 200);
  let json = await res.json();
  assert.equal(json.ok, true);
  assert.equal(json.rooms, 0);

  // 未知接口
  res = await api(baseUrl, '/api/unknown');
  assert.equal(res.status, 404);
  assert.equal(res.json.code, 'NOT_FOUND');
  res = await fetch(`${baseUrl}/api/create`);
  assert.equal(res.status, 404);

  // JSON 校验
  res = await api(baseUrl, '/api/create', '{bad json');
  assert.equal(res.status, 400);
  assert.equal(res.json.code, 'BAD_JSON');
  res = await api(baseUrl, '/api/create', '[]');
  assert.equal(res.status, 400);
  assert.equal(res.json.code, 'BAD_JSON');

  // 路径穿越无法读取 public 目录之外的 server.js
  const traversalPaths = [
    '/..%2fserver.js',
    '/%2e%2e%2fserver.js',
    '/..%5cserver.js',
    '/js/..%2f..%2fserver.js',
    '/js/%2e%2e/%2e%2e/server.js',
    '/%252e%252e%252fserver.js',
  ];
  for (const path of traversalPaths) {
    const raw = await rawGet(baseUrl, path);
    assert.equal(raw.status, 404, path);
    assert.ok(!raw.text.includes('createApp'), path);
  }
  // 正常的带编码路径仍可访问
  const encoded = await rawGet(baseUrl, '/%6a%73/scoring.js');
  assert.equal(encoded.status, 200);

  // 创建房间后健康检查计数增加
  const created = await api(baseUrl, '/api/create', { name: '房主', targetScore: 3000 });
  assert.equal(created.status, 200);
  res = await fetch(`${baseUrl}/api/health`);
  json = await res.json();
  assert.equal(json.rooms, 1);

  // token / 房间码错误
  res = await api(baseUrl, '/api/rejoin', { roomCode: 'ZZZZ', token: 'x' });
  assert.equal(res.status, 404);
  assert.equal(res.json.code, 'ROOM_GONE');
  res = await api(baseUrl, '/api/action', {
    roomCode: created.json.roomCode,
    token: 'wrong-token',
    type: 'start',
  });
  assert.equal(res.status, 403);
  assert.equal(res.json.code, 'NOT_IN_ROOM');
  res = await api(baseUrl, '/api/action', { roomCode: 'ZZZZ', token: 'wrong-token', type: 'start' });
  assert.equal(res.status, 404);
  assert.equal(res.json.code, 'ROOM_GONE');
  res = await api(baseUrl, '/api/leave', { roomCode: 'ZZZZ', token: 'x' });
  assert.equal(res.status, 200);
  assert.equal(res.json.ok, true);

  // SSE 握手校验
  const watch=(roomCode,token)=>fetch(`${baseUrl}/api/stream`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({roomCode,token})});
  let stream = await watch('ZZZZ','x');
  assert.equal(stream.status, 404);
  json = await stream.json();
  assert.equal(json.code, 'ROOM_GONE');
  stream = await watch(created.json.roomCode,'wrong');
  assert.equal(stream.status, 403);
  json = await stream.json();
  assert.equal(json.code, 'NOT_IN_ROOM');

  // 带有效 token 走 /api/join 恢复座位（不会重复创建玩家）
  const resumed = await api(baseUrl, '/api/join', {
    roomCode: created.json.roomCode,
    token: created.json.token,
    name: '任意昵称',
  });
  assert.equal(resumed.status, 200);
  assert.equal(resumed.json.playerId, created.json.playerId);
  assert.equal(resumed.json.state.players.length, 1);
});

test('默认配置（不注入随机数源）也能正常掷骰', async (t) => {
  const { app, baseUrl } = await startTestApp(t);
  assert.equal(typeof app.config.rng, 'function');
  assert.notEqual(app.config.rng, Math.random);

  const host = await api(baseUrl, '/api/create', { name: '房主', targetScore: 5000 });
  assert.equal(host.status, 200);
  const guest = await api(baseUrl, '/api/join', { roomCode: host.json.roomCode, name: '客人' });
  assert.equal(guest.status, 200);

  const started = await api(baseUrl, '/api/action', {
    roomCode: host.json.roomCode,
    token: host.json.token,
    type: 'start',
  });
  assert.equal(started.status, 200);
  const starter = started.json.state.currentPlayerId === host.json.playerId ? host.json : guest.json;

  const rolled = await api(baseUrl, '/api/action', {
    roomCode: host.json.roomCode,
    token: starter.token,
    type: 'roll',
  });
  assert.equal(rolled.status, 200);
  assert.ok(['select', 'bust'].includes(rolled.json.state.phase));
  if (rolled.json.state.phase === 'select') {
    assert.equal(rolled.json.state.currentRoll.length, 6);
    assert.ok(rolled.json.state.currentRoll.every((face) => face >= 1 && face <= 6));
  }
});
