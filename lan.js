// LAN invitation addresses. Do not enumerate interfaces for requests from other hosts.
import os from 'node:os';
const privateIp=ip=>/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
export function lanOrigins(bound,interfaces=os.networkInterfaces){
  if(!['0.0.0.0','::'].includes(bound?.address))return [];
  try{
    const list=Object.values(interfaces()).flat().filter(n=>n&&n.family==='IPv4'&&!n.internal&&privateIp(n.address));
    return [...new Set(list.map(n=>'http://'+n.address+':'+bound.port))];
  }catch{
    // Restricted devices may allow playing but deny network interface enumeration.
    return [];
  }
}

export function localBrowser(req) {
  return ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)&&
    /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.headers.host||'');
}
