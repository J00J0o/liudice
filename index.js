/**
 * 启动入口：node index.js
 */
import os from 'node:os';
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
  console.log('\n  🎲 六骰 · FARKLE 已启动');
  console.log(`  本机访问：   http://localhost:${port}`);
  if (host === '0.0.0.0' || host === '::') {
    for (const list of Object.values(os.networkInterfaces())) {
      for (const item of list || []) {
        if (item.family === 'IPv4' && !item.internal) {
          console.log(`  局域网访问： http://${item.address}:${port}`);
        }
      }
    }
  }
  console.log('  同一 Wi-Fi 下可用局域网地址加入；跨网络对战请部署到公网或使用内网穿透。');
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
