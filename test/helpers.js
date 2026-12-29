import http from 'node:http';
import { createApp } from '../server.js';

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 把骰子点数序列转成 RNG 序列（0.5/6、1.5/6 ... 分别掷出 1..6） */
export function createRng(sequence, { fallback = 2 } = {}) {
  const queue = [...sequence];
  return () => {
    const next = queue.length ? queue.shift() : fallback;
    return (next - 0.5) / 6;
  };
}

export async function startTestApp(t, overrides = {}) {
  const app = createApp(overrides);
  await new Promise((resolve, reject) => {
    app.server.once('error', reject);
    app.server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = app.server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  t.after(async () => {
    app.dispose();
    await new Promise((resolve) => app.server.close(() => resolve()));
  });
  return { app, baseUrl, port };
}

export async function api(baseUrl, path, body, method) {
  const hasBody = body !== undefined;
  // undici can trip on gzip responses from the HTTP/1.0 Python LAN server;
  // tests do not need compression, so request the plain body.
  const headers = { 'Accept-Encoding': 'identity' };
  if (hasBody) headers['Content-Type'] = 'application/json';
  const response = await fetch(baseUrl + path, {
    method: method || (hasBody ? 'POST' : 'GET'),
    headers,
    body: hasBody ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
  });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* 非 JSON 响应（静态文件等） */
  }
  return { status: response.status, json, text, headers: response.headers };
}

export function action(baseUrl, creds, payload) {
  return api(baseUrl, '/api/action', { roomCode: creds.roomCode, token: creds.token, ...payload });
}

export class SseClient {
  constructor(baseUrl, creds) {
    this.baseUrl = baseUrl;
    this.creds = creds;
    this.events = [];
    this.cursor = 0;
    this.status = null;
    this.errorBody = null;
    this.closed = false;
  }

  async connect() {
    this.controller = new AbortController();
    const url = `${this.baseUrl}/api/stream`;
    this.response = await fetch(url, {
      signal: this.controller.signal,
      method:'POST',headers: { Accept: 'text/event-stream', 'Content-Type': 'application/json' },
      body: JSON.stringify({roomCode:this.creds.roomCode,token:this.creds.token}),
    });
    this.status = this.response.status;
    if (!this.response.ok) {
      this.errorBody = await this.response.json().catch(() => null);
      return this;
    }
    this.reader = this.response.body.getReader();
    this.pumpPromise = this.pump();
    return this;
  }

  async pump() {
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      for (;;) {
        const { done, value } = await this.reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
        let index;
        while ((index = buffer.indexOf('\n\n')) !== -1) {
          const raw = buffer.slice(0, index);
          buffer = buffer.slice(index + 2);
          this.handleBlock(raw);
        }
      }
    } catch (error) {
      if (error?.name !== 'AbortError') this.readError = error;
    }
    this.finished = true;
  }

  handleBlock(raw) {
    let event = 'message';
    let data = '';
    for (const line of raw.split('\n')) {
      if (line.startsWith(':')) continue;
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) {
        const chunk = line.slice(5);
        data += chunk.startsWith(' ') ? chunk.slice(1) : chunk;
      }
    }
    if (!data) return;
    let payload;
    try {
      payload = JSON.parse(data);
    } catch {
      payload = data;
    }
    this.events.push({ event, data: payload });
  }

  async waitForEvent(predicate, timeoutMs = 3000) {
    const start = Date.now();
    for (;;) {
      while (this.cursor < this.events.length) {
        const entry = this.events[this.cursor];
        this.cursor += 1;
        if (predicate(entry)) return entry;
      }
      if (Date.now() - start > timeoutMs) {
        const seen = this.events.map((e) => `${e.event}:${e.data?.version ?? ''}`).join(', ');
        throw new Error(`SSE waitForEvent timeout after ${timeoutMs}ms; events: [${seen}]`);
      }
      await sleep(10);
    }
  }

  waitForState(predicate, timeoutMs = 3000) {
    return this.waitForEvent(
      (entry) => entry.event === 'state' && predicate(entry.data),
      timeoutMs
    ).then((entry) => entry.data);
  }

  async close() {
    this.closed = true;
    if (this.controller) this.controller.abort();
    if (this.pumpPromise) await this.pumpPromise.catch(() => {});
  }
}

/** 发送原始 HTTP GET（不经过 WHATWG URL 的点段归一化），用于路径穿越测试 */
export function rawGet(baseUrl, rawPath) {
  const { hostname, port } = new URL(baseUrl);
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname, port, path: rawPath, method: 'GET' }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        text += chunk;
      });
      res.on('end', () => resolve({ status: res.statusCode, text }));
    });
    req.on('error', reject);
    req.end();
  });
}
