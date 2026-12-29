import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('独立离线文件只提供同机双人与隐藏试掷，不再携带扫码或直连模块',()=>{
  const app=fs.readFileSync(new URL('../public/js/app.js',import.meta.url),'utf8');
  const html=fs.readFileSync(new URL('../play.html',import.meta.url),'utf8');
  assert.doesNotMatch(app,/peer\.js|signal\.js|scanner\.js|decoder\.js|qr\.js/);
  assert.doesNotMatch(app,/PhoneTable|readSignal|qrMark|cameraReader|machine-code|配对|扫码|二维码|回执/);
  assert.doesNotMatch(app,/auto-pick|autoPickScoringDice|最优组合|看最后一搏|一键试玩/);
  assert.match(app,/data-action="toggle-die"/);
  assert.doesNotMatch(app,/data-screen="practice"/);
  assert.match(app,/#practice/);
  assert.doesNotMatch(app,/粘贴朋友分享的网址|serverUrl|serverForm|beginDirect|leaveDirect/);
  assert.match(app,/离线同机版/);
  assert.match(app,/welcomeCode/);
  assert.match(html,/同机双人/);
  assert.doesNotMatch(html,/二维码|扫码|配对|machine-code|machineCode|jsQR|QRCode|decodeQR|PhoneTable/);
  assert.doesNotMatch(html,/data:video\/mp4|<script[^>]* src=|<link[^>]+href="https?:\/\//i);
  assert.doesNotMatch(html,/["'](?:stun|turn):/i);
});

test('在线首页直接展示四位房间码入口，不再需要离线配对入口',()=>{
  const app=fs.readFileSync(new URL('../public/js/app.js',import.meta.url),'utf8');
  assert.match(app,/牌桌大厅/);
  assert.match(app,/创建房间/);
  assert.match(app,/输入房间码/);
  assert.match(app,/welcomeCode/);
  assert.match(app,/joinForm/);
  assert.doesNotMatch(app,/offline-entrance[^`]*创建房间|choice\('host'|choice\('guest'/);
});
