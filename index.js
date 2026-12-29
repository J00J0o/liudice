/**
 * 启动入口：node index.js
 */
import {lanOrigins} from './lan.js';
import { createApp } from './server.js';

const app = createApp();
const port = Number(process.env.PORT) || 3000;
const host = process.env.HOST || '0.0.0.0';

app.server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`\n端口 ${port} 已被占用，请换一个端口，例如：PORT=3001 npm start\n`);
  } else {
    console.error('服务启动失败：', error);
  }
  process.exitCode = 1;
});

app.server.listen(port, host, () => {
  console.log('\n  🎲 落日骰馆 · FARKLE 已启动');
  const urlHost=host==='0.0.0.0'||host==='::'?'localhost':host.includes(':')?'['+host+']':host;
  console.log(`  本机访问：   http://${urlHost}:${port}`);
  const origins=lanOrigins(app.server.address());
  for(const address of origins) console.log('  局域网访问：',address);
  if(!origins.length&&(host==='0.0.0.0'||host==='::'))console.log('  未自动检测到可分享的地址。可手动打开 http://电脑的局域网IP:'+port+' 后建房。');
  console.log('  同一 Wi-Fi 的手机打开局域网地址，建房后输入四个数字入座。');
  console.log('  房间保存在内存中，重启服务会清空进行中的对局。\n');
});

let closing = false;
function shutdown(signal) {
  if (closing) return;
  closing = true;
  console.log(`\n收到 ${signal}，正在关闭服务...`);
  app.dispose();
  app.server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
