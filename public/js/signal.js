// Local WebRTC data only. Dict compression preserves each browser's SDP, even
// when two phones run different browser engines. No third-party rendezvous.
const tokens=[
  'm=application 9 UDP/DTLS/SCTP webrtc-datachannel','a=extmap-allow-mixed',
  ' IN IP4 127.0.0.1',' IN IP4 0.0.0.0','c=IN IP4 0.0.0.0','a=group:BUNDLE 0',
  'a=group:BUNDLE ','a=msid-semantic:','a=setup:actpass','a=setup:active',
  'a=ice-options:trickle','a=sctp-port:5000','a=max-message-size:',
  'a=fingerprint:sha-256 ','a=ice-ufrag:','a=ice-pwd:','a=sendrecv',
  'a=candidate:',' typ host',' generation 0',' network-cost ',' network-id ',
  'a=end-of-candidates','a=mid:0',' 1 udp ',' 1 UDP ',' ufrag ','.local ',
  'v=0\r\no=','s=-\r\nt=0 0','\r\n',' UDP/DTLS/SCTP webrtc-datachannel',
  'a=fingerprint:sha-384 ','a=fingerprint:sha-512 ','m=application ','a=sctp-port:','a=msid-semantic:WMS *',
  'c=IN IP4 ','a=ice-options:trickle renomination','a=ice-options:','a=setup:passive',' 2 IN IP4 127.0.0.1'
];
function encode(value){
  return btoa(value).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}
function decode(value){
  return atob(value.replace(/-/g,'+').replace(/_/g,'/'));
}
function isLan(host){
  if(/^[a-z0-9-]{1,90}\.local\.?$/i.test(host))return true;
  if(/^(f[cd]|fe[89ab])[a-f0-9:]+$/i.test(host)&&host.includes(':'))return true;
  const a=host.split('.').map(Number);
  if(a.length!==4||a.some(n=>!Number.isInteger(n)||n<0||n>255)||a.join('.')!==host)return false;
  return a[0]===10||a[0]===192&&a[1]===168||a[0]===172&&a[1]>=16&&a[1]<=31||
    a[0]===169&&a[1]===254||a[0]===100&&a[1]>=64&&a[1]<=127||a[0]===127;
}
function isHost(line){
  const fields=line.trim().split(/ +/);
  return fields.length>=8&&fields[0].startsWith('a=candidate:')&&fields[1]==='1'&&fields[2].toLowerCase()==='udp'&&
    fields[6]==='typ'&&fields[7]==='host'&&isLan(fields[4])&&/^\d{1,5}$/.test(fields[5])&&
    Number(fields[5])>0&&Number(fields[5])<=65535;
}
function localSdp(raw){
  if(typeof raw!=='string'||raw.length>12000||/[^\x20-\x7e\r\n]/.test(raw))throw Error('连接信息格式不正确');
  const lines=raw.split(/\r?\n/).filter(Boolean);
  const data=lines.filter(l=>l.startsWith('m='));
  if(data.length!==1||!/^m=application \d+ (UDP\/)?DTLS\/SCTP (webrtc-datachannel|\d+)$/.test(data[0])||
    !lines.includes('v=0')||!lines.some(l=>l.startsWith('a=fingerprint:'))||
    !lines.some(l=>l.startsWith('a=ice-pwd:'))||!lines.some(l=>l.startsWith('a=ice-ufrag:'))){
    throw Error('这不是本游戏的直连信息');
  }
  let count=0;
  const safe=lines.filter(line=>{
    if(/^a=candidate:/i.test(line))return isHost(line)&&++count<=6;
    return !/^a=remote-candidates:/i.test(line);
  });
  if(!count)throw Error('未取得局域网地址。请连接同一 Wi-Fi，允许本地网络访问，用支持 WebRTC 的浏览器重新打开。');
  return safe.join('\r\n')+'\r\n';
}
export function packSignal(description,desk,key){
  // Store binary fields once, outside the dictionary. Restore their exact bytes on receipt.
  const items=[];
  let raw=localSdp(description.sdp).replace(/(a=fingerprint:sha-(?:256|384|512) )((?:[0-9a-f]{2}:){31,63}[0-9a-f]{2})/gi,(_,label,hex)=>{
    items.push(String.fromCharCode(...hex.split(':').map(s=>parseInt(s,16))));
    return label+'\xfe';
  });
  tokens.forEach((token,n)=>raw=raw.split(token).join(String.fromCharCode(128+n)));
  const header=items.map(bytes=>String.fromCharCode(bytes.length)+bytes).join('')+'\x00';
  return 'SD3'+(description.type==='offer'?'O':'A')+'.'+desk+'.'+key+'.'+encode(header+raw);
}
export function readSignal(input,expect){
  const value=String(input||'').trim().replace(/\s+/g,'');
  const m=/^SD3([OA])\.([0-9a-f]{16})\.([0-9a-f]{12})\.([a-zA-Z0-9_-]{20,6000})$/.exec(value);
  if(!m)throw Error('请扫描落日骰馆的二维码，或粘贴完整连接码');
  const type=m[1]==='O'?'offer':'answer';
  if(type!==expect)throw Error(expect==='offer'?'请扫描房主的邀请，不是回执':'请扫描朋友生成的回执');
  let sdp;
  try {
    const buffer=decode(m[4]),items=[];
    let off=0;
    while(buffer.charCodeAt(off)>0){
      const n=buffer.charCodeAt(off++);
      if(![32,48,64].includes(n)||off+n>=buffer.length||items.length>=6)throw Error();
      items.push(Array.from(buffer.slice(off,off+n),x=>x.charCodeAt(0).toString(16).toUpperCase().padStart(2,'0')).join(':'));
      off+=n;
    }
    sdp=buffer.slice(off+1).replace(/[\x80-\xfd]/g,s=>tokens[s.charCodeAt(0)-128]||'\x01')
      .replace(/\xfe/g,()=>items.shift()||'\x01');
    if(items.length)throw Error();
  }catch{throw Error('连接码不完整，请重新扫码');}
  return {desk:m[2],key:m[3],description:{type,sdp:localSdp(sdp)}};
}
export function canConnect(){
  if(!window.RTCPeerConnection||!globalThis.crypto?.getRandomValues)return '当前窗口没有开放 WebRTC。请用支持 JavaScript 和 WebRTC 的浏览器打开。';
  return '';
}
export function newPeer(){
  const message=canConnect();
  if(message)throw Error(message);
  return new RTCPeerConnection({iceServers:[],iceCandidatePoolSize:0});
}
export async function gather(pc,offer){
  // Capture events as well as the final description. Some embedded WebKit
  // versions omit candidates in the SDP returned by localDescription.
  const collected=new Set();
  let finish,settle,guard;
  const completed=new Promise(resolve=>{finish=resolve;});
  const check=()=>{
    if(pc.iceGatheringState==='complete'||pc.signalingState==='closed')finish();
  };
  const got=e=>{
    if(!e.candidate)return finish();
    const candidate='a='+e.candidate.candidate;
    if(isHost(candidate)){
      collected.add(candidate);
      clearTimeout(settle);
      settle=setTimeout(finish,1050);
    }
  };
  pc.addEventListener('icegatheringstatechange',check);
  pc.addEventListener('icecandidate',got);
  try{
    const description=offer?await pc.createOffer():await pc.createAnswer();
    await pc.setLocalDescription(description);
    guard=setTimeout(finish,6500);
    check();
    await completed;
  }finally{
    clearTimeout(guard);clearTimeout(settle);
    pc.removeEventListener('icegatheringstatechange',check);
    pc.removeEventListener('icecandidate',got);
  }
  if(pc.signalingState==='closed'||!pc.localDescription)throw Error('本次配对已取消');
  const {type,sdp}=pc.localDescription;
  const lines=sdp.split(/\r?\n/).filter(Boolean);
  if(!lines.some(isHost)&&collected.size){
    const i=lines.indexOf('a=end-of-candidates');
    lines.splice(i<0?lines.length:i,0,...collected);
  }
  return {type,sdp:lines.join('\r\n')+'\r\n'};
}

