/**
 * 落日骰馆 · Farkle 服务端
 *  - 零第三方依赖：node:http + SSE 实时推送
 *  - 服务端权威对局状态，内存房间，重启后清空
 *  - 所有规则判定复用 public/js/scoring.js
 */
import {localBrowser,lanOrigins} from './lan.js';
import http from 'node:http';
import {promisify} from 'node:util';
import {gzip} from 'node:zlib';
const deflateFile=promisify(gzip);
import {isIP} from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import {createTable,GameError,normalizeRoomCode} from './public/js/engine.js';
export {GameError};
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');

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

function envInt(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

export function createApp(overrides = {}) {
  const table=createTable({
    roomLimit: envInt("ROOM_LIMIT", 1000),
    turnTimeoutMs: envInt('TURN_TIMEOUT_MS', 60_000),
    bustDelayMs: envInt('BUST_DELAY_MS', 3_600),
    offlineGraceMs: envInt('OFFLINE_GRACE_MS', 12_000),
    cleanupIdleMs: envInt('ROOM_IDLE_MS', 30 * 60_000),
    ...overrides
  });
  const {rooms,config,publicState,commit,sendSseState,logEvent,currentPlayer,scheduleForPhase,shortenDeadlineForOffline,
    clearHostTimer,scheduleHostMigration,deleteRoom,handleCreate,handleJoin,handleRejoin,handleLeave,handleActionRequest}=table;
  function handleStream(req, res, body) {
    const code = normalizeRoomCode(body.roomCode);
    const token = body.token;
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

    if([...room.streams].filter(s=>s.playerId===player.id).length>=4){
      throw new GameError('同一座位打开了过多页面，请关闭旧标签页',429,'STREAM_LIMIT');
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

  const compressed=new Map();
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
      const compressible=stat.size>860&&stat.size<1000000&&['.html','.css','.js','.svg'].includes(ext);
      const gzip=compressible&&String(req.headers['accept-encoding']||'').split(',').some(value=>
        /^gzip(?:\s*;\s*q\s*=\s*(?!0(?:\.0*)?$)[\d.]+)?$/i.test(value.trim()));
      const fingerprint=`${stat.size}-${stat.mtimeMs}-${gzip?'gzip':'raw'}`;
      const etag='W/"'+fingerprint+'"';
      headers.ETag=etag;headers.Vary='Accept-Encoding';
      headers['X-Frame-Options']='SAMEORIGIN';
      if (ext === '.html') headers['Referrer-Policy'] = 'no-referrer';
      if(req.headers['if-none-match']===etag){
        res.writeHead(304,{ETag:etag,Vary:'Accept-Encoding','Cache-Control':'no-cache'});
        res.end();return;
      }
      if(gzip){
        let entry=compressed.get(filePath);
        if(entry?.fingerprint!==fingerprint){
          const data=fs.promises.readFile(filePath).then(deflateFile);
          entry={fingerprint,data};compressed.set(filePath,entry);
        }
        entry.data.then(data=>{
          if(res.destroyed)return;
          headers['Content-Encoding']='gzip';
          headers['Content-Length']=data.length;
          res.writeHead(200,headers);
          res.end(req.method==='HEAD'?undefined:data);
        }).catch(()=>{
          compressed.delete(filePath);if(!res.headersSent)notFound(res);else res.destroy();
        });
        return;
      }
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

  // Limit short-code discovery attempts without storing user activity on disk.
  // Only honour a provider's forwarding header under an explicit proxy setting.
  const buckets=new Map();
  function admit(req,path){
    if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')){
      throw new GameError('请使用游戏页面加入',415,'BAD_TYPE');
    }
    if(req.headers.origin){
      let host='';
      try{host=new URL(req.headers.origin).host;}catch{}
      if(!host||host.toLowerCase()!==String(req.headers.host).toLowerCase())
        throw new GameError('请在同一个大厅操作',403,'BAD_ORIGIN');
    }
    const forwarded=String(req.headers['x-forwarded-for']||'').split(',').at(-1).trim();
    const who=process.env.TRUST_PROXY==='1'&&isIP(forwarded)?forwarded:req.socket.remoteAddress;
    const group=path==='/api/create'?'create':path==='/api/join'?'join':'game';
    const quota=group==='join'?(config.joinRate??45):group==='create'?24:900;
    const key=group+'_'+who,now=Date.now();
    let b=buckets.get(key);
    if(!b||now>=b.until){
      if(buckets.size>=4096)buckets.delete(buckets.keys().next().value);
      b={count:0,until:now+60000};buckets.set(key,b);
    }
    if(++b.count>quota)throw new GameError('操作太频繁，请稍后再试',429,'RATE_LIMIT');
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      const pathname = url.pathname;

      // Only a local browser with a loopback Host may obtain the machine's LAN URLs.
      // There is no external discovery and neither credentials nor public IPs are returned.
      if(pathname==='/api/local-addresses' && req.method==='GET'){
        const origins=localBrowser(req)?lanOrigins(server.address()):[];
        sendJson(res,200,{ok:true,origins});
        return;
      }
      if (pathname === '/api/health' && req.method === 'GET') {
        sendJson(res, 200, { ok: true, rooms: rooms.size, uptimeSeconds: Math.round(process.uptime()) });
        return;
      }
      if (pathname.startsWith('/api/')) {
        if (req.method === 'POST') {
          admit(req,pathname);
          const body = await readJson(req);
          if(pathname==='/api/stream'){handleStream(req,res,body);return;}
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
    for(const [key,b] of buckets)if(now>=b.until)buckets.delete(key);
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
    internals: table.internals,
    dispose,
  };
}
