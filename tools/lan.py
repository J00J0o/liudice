"""落日骰馆 · Local Wi-Fi room service (Python 3.9+, standard library).
Run only on a trusted private LAN, never expose this HTTP server to the Internet.
The build script attaches a gzipped copy of the game page and a score lookup.
It decodes them as data, never evaluates any code supplied in a request.
"""
import argparse
import base64
import gzip
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from ipaddress import IPv4Address, IPv4Network
import json
import queue
import re
import secrets
import socket
import threading
import time
import webbrowser

LIMITS = dict(minPlayers=2, maxPlayers=10, minTarget=1000, maxTarget=100000)
TURN, GRACE, BUST = 60000, 12000, 3600
NAMES = '红岩 银杉 荒原 疾风 星尘 暮鸦 金砂 烈马 沙棘 孤松 河谷 远山 铜铃 松鸦 晨露 蓝岭'.split()
NETWORKS = tuple(map(IPv4Network, ('10.0.0.0/8','172.16.0.0/12','192.168.0.0/16','169.254.0.0/16','127.0.0.0/8')))
ROOMS = {}
BUCKETS = {}
LOCK = threading.RLock()

def now():
    return time.time_ns() // 1_000_000

def is_private(ip):
    try:
        return any(IPv4Address(ip) in net for net in NETWORKS)
    except (ValueError, TypeError):
        return False

def addresses(port):
    items = []
    try:
        # UDP route lookup only. No packet is sent.
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as route:
            route.connect(('192.0.2.1', 9))
            items.append(route.getsockname()[0])
    except OSError:
        pass
    try:
        items.extend(socket.gethostbyname_ex(socket.gethostname())[2])
    except OSError:
        pass
    return ['http://{}:{}'.format(ip, port) for ip in dict.fromkeys(items)
            if is_private(ip) and not ip.startswith('127.')]

class Fault(Exception):
    def __init__(self, code, msg, status=400):
        super().__init__(msg)
        self.code, self.status = code, status

def check(value, code, msg, status=400):
    if not value:
        raise Fault(code, msg, status)

def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':')).encode('utf-8')

def packet(event, obj):
    return b'event: ' + event.encode('ascii') + b'\ndata: ' + encode(obj) + b'\n\n'

def offer(channel, data):
    if channel.full():
        try:
            channel.get_nowait()
        except queue.Empty:
            pass
    channel.put_nowait(data)

def score(faces):
    return SCORES.get(''.join(map(str, sorted(faces))), 0)

def auto_pick(faces):
    high, best = 0, []
    for mask in range(1, 1 << len(faces)):
        kept = [i for i in range(len(faces)) if (1 << i) & mask]
        pts = score([faces[i] for i in kept])
        if pts and (pts, len(kept)) > (high, len(best)):
            high, best = pts, kept
    return best

def target(value):
    if isinstance(value, str) and re.fullmatch(r'[0-9]{1,6}', value.strip()):
        value = int(value)
    check(type(value) is int and 1000 <= value <= 100000,
          'INVALID_TARGET', '目标总分应在 1,000 到 100,000 之间')
    return value

def nickname(body, seats):
    taken = {p.name.lower() for p in seats}
    name = body.get('name')
    if not name and body.get('autoName') is True:
        return secrets.choice([n for n in NAMES if n not in taken])
    check(isinstance(name, str) and not re.search(r'[\x00-\x1f\x7f-\x9f\ud800-\udfff]', name),
          'INVALID_NAME', '请输入有效昵称')
    name = ' '.join(name.split())
    check(0 < len(name) <= 12, 'INVALID_NAME', '昵称长度为 1 到 12 个字符')
    check(name.lower() not in taken, 'NAME_TAKEN', '这个昵称已有人使用', 409)
    return name

class Seat:
    def __init__(self, name):
        self.id, self.token, self.name = secrets.token_hex(6), secrets.token_hex(18), name
        self.score = 0
        self.streams = set()
        self.absent = now()

    def public(self, host_id):
        return dict(id=self.id, name=self.name, score=self.score,
                    online=bool(self.streams), isHost=self.id == host_id)

class Room:
    def __init__(self, body):
        owner = Seat(nickname(body, []))
        points = 10000 if body.get('targetScore') in (None, '') else target(body['targetScore'])
        check(len(ROOMS) < 64, 'ROOM_LIMIT', '本机房间已满，请稍后再试', 503)
        start = secrets.randbelow(10000)
        self.code = next(c for c in (str((start+i)%10000).zfill(4) for i in range(10000)) if c not in ROOMS)
        self.seats, self.host, self.goal = [owner], owner, points
        self.state, self.version, self.seq, self.seed = 'lobby', 0, 0, None
        self.last_seen, self.log, self.event_no = now(), [], 0
        self.index, self.winner, self.deadline = 0, None, None
        self.reset()
        self.event('join', owner.name+' 创建了房间')
        self.commit()
        ROOMS[self.code] = self

    @property
    def current(self):
        return self.seats[self.index] if self.state == 'playing' else None

    def reset(self):
        self.phase = 'await_roll' if self.state == 'playing' else None
        self.total, self.left, self.faces, self.hot, self.bust = 0, 6, [], False, None
        self.schedule()

    def schedule(self):
        player = self.current
        if not player:
            self.deadline = None
        else:
            delay = BUST if self.phase == 'bust' else TURN if player.streams else GRACE
            self.deadline = now()+delay

    def public(self):
        return dict(roomCode=self.code, state=self.state, hostId=self.host.id,
                    targetScore=self.goal, limits=LIMITS, turnTimeoutMs=TURN, bustDelayMs=BUST,
                    phase=self.phase, currentPlayerId=self.current.id if self.current else None,
                    turnIndex=self.index, turnScore=self.total, diceRemaining=self.left,
                    currentRoll=self.faces.copy(), rollSeq=self.seq, rollSeed=self.seed, hotDice=self.hot,
                    winnerId=self.winner, bust=self.bust, deadline=self.deadline, now=now(),
                    version=self.version, players=[p.public(self.host.id) for p in self.seats],
                    log=self.log.copy(), lastEvent=self.log[-1] if self.log else None)

    def event(self, kind, text):
        self.event_no += 1
        self.log.append(dict(id=self.event_no, ts=now(), kind=kind, text=text))
        self.log = self.log[-12:]

    def commit(self):
        self.version += 1
        state = self.public()
        payload = packet('state', state)
        for p in self.seats:
            for channel in p.streams:
                offer(channel, (payload, False))
        return state

    def join(self, body):
        check(self.state != 'playing','IN_PROGRESS','对局进行中，请等本局结束后再加入',409)
        check(self.state != 'finished','FINISHED','请等待房主返回大厅',409)
        check(len(self.seats) < 10,'FULL','房间已满，最多 10 人',409)
        p = Seat(nickname(body,self.seats))
        self.seats.append(p)
        self.event('join',p.name+' 加入了房间')
        self.commit()
        return p

    def remove(self, p, kicked=False):
        slot = self.seats.index(p)
        self.seats.pop(slot)
        for ch in p.streams:
            offer(ch, (packet('kicked' if kicked else 'left',
                    dict(message='你已被房主移出房间' if kicked else '你已离开房间')), True))
        p.streams.clear()
        if not self.seats:
            ROOMS.pop(self.code, None)
            return
        self.event('kick' if kicked else 'leave',p.name+(' 被房主移出' if kicked else ' 离开了房间'))
        if self.host is p:
            self.host = next((s for s in self.seats if s.streams),self.seats[0])
            self.event('info', self.host.name+' 成为新房主')
        if self.state == 'playing':
            if len(self.seats) < 2:
                self.index = 0
                self.win(self.seats[0])
            elif self.index == slot:
                self.index %= len(self.seats)
                self.reset()
            elif self.index > slot:
                self.index -= 1
        else:
            self.index %= len(self.seats)

    def win(self, p):
        self.state, self.winner = 'finished', p.id
        self.reset()
        self.event('win',p.name+' 赢得对局！')

    def advance(self):
        self.index = (self.index+1)%len(self.seats)
        self.reset()

    def roll(self):
        check(self.phase == 'await_roll', 'BAD_PHASE','当前无法投掷',409)
        self.seq += 1
        self.seed = secrets.token_hex(8)
        self.faces = [1+secrets.randbelow(6) for _ in range(self.left)]
        self.hot = False
        self.event('roll',self.current.name+' 掷出 '+' '.join(map(str,self.faces)))
        if auto_pick(self.faces):
            self.phase = 'select'
        else:
            p = self.current
            self.bust = dict(playerId=p.id,playerName=p.name,lost=self.total,roll=self.faces)
            self.total, self.faces, self.left, self.phase = 0, [], 6, 'bust'
            self.event('bust',p.name+' 空掷，本轮得分归零')
        self.schedule()

    def keep(self, ids, after):
        check(self.phase == 'select','BAD_PHASE','现在没有可保留的骰子',409)
        check(after in ('roll','bank'),'BAD_REQUEST','未知操作')
        check(isinstance(ids,list) and 0 < len(ids) <= len(self.faces)
              and all(type(i) is int and 0 <= i < len(self.faces) for i in ids)
              and len(set(ids)) == len(ids),'BAD_SELECTION','请选择有效的骰子')
        points = score([self.faces[i] for i in ids])
        check(points,'INVALID_COMBINATION','所选骰子不能全部计分')
        self.total += points
        self.hot = len(ids) == len(self.faces)
        self.left = 6 if self.hot else self.left-len(ids)
        self.faces, self.phase = [], 'await_roll'
        self.event('keep',self.current.name+' 保留 '+str(len(ids))+' 颗骰子 +'+str(points)+' 分')
        if after == 'bank':
            self.bank()
        else:
            self.schedule()

    def bank(self):
        check(self.total > 0,'NOTHING_TO_BANK','本轮还没有可存分数',409)
        p = self.current
        p.score += self.total
        self.event('bank',p.name+' 存下 '+str(self.total)+' 分')
        if p.score >= self.goal:
            self.win(p)
        else:
            self.advance()

    def act(self, p, body):
        op = body.get('type')
        if op in ('setTarget','start','kick','toLobby','rematch'):
            check(p is self.host,'NOT_HOST','只有房主可以操作',403)
            if op == 'kick':
                victim = next((s for s in self.seats if s.id == body.get('playerId')),None)
                check(victim,'PLAYER_NOT_FOUND','该玩家已离开',404)
                check(victim is not p,'CANNOT_KICK_SELF','不能移除自己')
                self.remove(victim,True)
            elif op == 'setTarget':
                check(self.state == 'lobby','BAD_STATE','请在大厅修改目标分',409)
                self.goal = target(body.get('targetScore'))
                self.event('info','目标改为 '+str(self.goal)+' 分')
            else:
                check(self.state == ('lobby' if op == 'start' else 'finished'),
                      'BAD_STATE','当前不能进行此操作',409)
                lobby = op == 'toLobby'
                check(lobby or len(self.seats) >= 2,'NOT_ENOUGH_PLAYERS','至少两人才能开始',409)
                self.state = 'lobby' if lobby else 'playing'
                self.index = 0 if lobby else secrets.randbelow(len(self.seats))
                self.winner, self.log = None, []
                for s in self.seats:
                    s.score = 0
                self.reset()
                self.event('info' if lobby else 'start','返回大厅' if lobby else self.current.name+' 先手')
        elif op in ('roll','bank','keep'):
            check(self.current,'NOT_PLAYING','对局尚未开始',409)
            check(p is self.current,'NOT_YOUR_TURN','还没轮到你',409)
            check(self.phase != 'bust','BUSTED','本轮已空掷',409)
            if op == 'roll':
                self.roll()
            elif op == 'keep':
                self.keep(body.get('indices'),body.get('then','roll'))
            else:
                self.bank()
        else:
            raise Fault('UNKNOWN_ACTION','未知操作')
        return self.commit()

    def tick(self, ms):
        if not any(p.streams for p in self.seats) and ms-self.last_seen > 1800000:
            ROOMS.pop(self.code,None)
            return
        changed = False
        if not self.host.streams and ms-self.host.absent >= GRACE:
            online = next((p for p in self.seats if p.streams),None)
            if online:
                self.host = online
                self.event('info',online.name+' 成为新房主')
                changed = True
        if self.deadline is not None and ms >= self.deadline:
            if self.phase == 'bust':
                self.advance()
            elif self.phase == 'select':
                self.keep(auto_pick(self.faces),'bank')
            elif self.total:
                self.bank()
            else:
                self.roll()
            changed = True
        if changed:
            self.commit()

    def subscribe(self, p):
        check(len(p.streams)<4,'STREAM_LIMIT','请关闭多余的页面',429)
        ch = queue.Queue(maxsize=24)
        p.streams.add(ch)
        if len(p.streams) == 1:
            if self.current is p and self.phase != 'bust':
                self.schedule()
            self.commit()
        else:
            offer(ch,(packet('state',self.public()),False))
        return (self,p,ch)

    def unsubscribe(self,p,ch):
        if ch not in p.streams:
            return
        p.streams.remove(ch)
        if not p.streams:
            p.absent = self.last_seen = now()
            if self.current is p and self.phase != 'bust':
                self.deadline = min(self.deadline,p.absent+GRACE)
            self.commit()

def dispatch(op, body):
    if op == 'create':
        room = Room(body)
        seat = room.host
    else:
        code = body.get('roomCode')
        code = code.strip().translate(str.maketrans('０１２３４５６７８９','0123456789')) if isinstance(code,str) else ''
        room = ROOMS.get(code)
        seat = next((p for p in room.seats if p.token == body.get('token')),None) if room else None
        if op == 'leave':
            if seat:
                room.last_seen = now()
                room.remove(seat)
                if room.seats:
                    room.commit()
            return {}
        if op == 'join':
            check(re.fullmatch(r'[0-9]{4}',code),'INVALID_ROOM_CODE','请输入四位数字房间码')
            check(room,'ROOM_NOT_FOUND','未找到房间，请核对数字和大厅网址',404)
            if seat is None:
                seat = room.join(body)
        else:
            check(room,'ROOM_GONE','房间不存在或已失效',404)
            check(seat,'NOT_IN_ROOM','你已不在房间中',403)
    room.last_seen = now()
    if op == 'action':
        return {'state':room.act(seat,body)}
    if op == 'stream':
        return room.subscribe(seat)
    return dict(roomCode=room.code,token=seat.token,playerId=seat.id,state=room.public())

def tick_loop(stopped):
    while not stopped.wait(.15):
        with LOCK:
            ms = now()
            for room in list(ROOMS.values()):
                room.tick(ms)
            for key in list(BUCKETS):
                if BUCKETS[key][0] < ms:
                    del BUCKETS[key]

def rate(ip,op):
    category = op if op in ('create','join') else 'play'
    key = (ip,category)
    until,count = BUCKETS.get(key,(now()+60000,0))
    check(count < {'create':24,'join':45,'play':900}[category],
          'RATE_LIMIT','操作太频繁，请稍后再试',429)
    BUCKETS[key] = (until,count+1)

class Server(ThreadingHTTPServer):
    request_queue_size = 48
    daemon_threads = True
    allow_reuse_address = False
    def verify_request(self, request, address):
        request.settimeout(12)
        return is_private(address[0])

class Handler(BaseHTTPRequestHandler):
    # One request per connection. The stream runs until disconnect or leave.
    protocol_version = 'HTTP/1.0'
    server_version = 'SaloonLAN/4'
    sys_version = ''
    def log_message(self,*args):
        pass

    def respond(self,status,kind,data=None,compressed=False):
        self.send_response(status)
        self.send_header('Content-Type',kind)
        self.send_header('Cache-Control','no-store, no-transform')
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Referrer-Policy','no-referrer')
        self.send_header('X-Frame-Options','DENY')
        if compressed:
            self.send_header('Content-Encoding','gzip')
        if data is not None:
            self.send_header('Content-Length',str(len(data)))
        self.end_headers()
        if data is not None and self.command != 'HEAD':
            self.wfile.write(data)

    def reply(self,status,payload):
        self.respond(status,'application/json; charset=utf-8',encode(payload))

    def validate(self):
        host = self.headers.get('Host','').lower()
        name = host.split(':')[0]
        check((name == 'localhost' or is_private(name)) and
              host == name+':'+str(self.server.server_port),'BAD_HOST','请打开启动器显示的网址',403)
        origin = self.headers.get('Origin','http://'+host)
        check(origin.lower() == 'http://'+host,'BAD_ORIGIN','请在同一大厅操作',403)
        return name

    def do_GET(self):
        try:
            host = self.validate()
            path = self.path.split('?',1)[0]
            if path in ('/','/index.html'):
                packed = 'gzip' in self.headers.get('Accept-Encoding','').lower()
                self.respond(200,'text/html; charset=utf-8',PAGE_GZ if packed else PAGE,packed)
            elif path == '/api/health':
                self.reply(200,dict(ok=True,rooms=len(ROOMS)))
            elif path == '/api/local-addresses':
                local = host in ('localhost','127.0.0.1') and self.client_address[0]=='127.0.0.1'
                self.reply(200,dict(ok=True,origins=self.server.origins if local else []))
            else:
                self.reply(404,dict(ok=False,code='NOT_FOUND'))
        except Fault as err:
            self.reply(err.status,dict(ok=False,error=str(err),code=err.code))
    do_HEAD = do_GET

    def do_POST(self):
        try:
            self.validate()
            check(self.path in ['/api/'+s for s in ('create','join','action','stream','leave','rejoin')],
                  'NOT_FOUND','接口不存在',404)
            op = self.path[5:]
            check(self.headers.get_content_type() == 'application/json','BAD_TYPE','请通过大厅操作',415)
            length = self.headers.get('Content-Length','')
            check(length.isascii() and length.isdigit() and len(length)<=6 and 0<int(length)<=16384,
                  'TOO_LARGE','请求长度不正确',413)
            try:
                body = json.loads(self.rfile.read(int(length)).decode('utf-8'))
            except (ValueError,RecursionError):
                raise Fault('BAD_JSON','请求格式不正确')
            check(isinstance(body,dict),'BAD_JSON','请求格式不正确')
            with LOCK:
                rate(self.client_address[0],op)
                result = dispatch(op,body)
            if op == 'stream':
                self.stream(*result)
            else:
                self.reply(200,dict(ok=True,**result))
        except Fault as err:
            self.reply(err.status,dict(ok=False,error=str(err),code=err.code))
        except (OSError,TimeoutError):
            pass

    def stream(self,room,p,ch):
        try:
            self.respond(200,'text/event-stream; charset=utf-8')
            while True:
                try:
                    data,stop = ch.get(timeout=3)
                except queue.Empty:
                    data,stop = b': hb\n\n',False
                self.wfile.write(data)
                self.wfile.flush()
                if stop:
                    break
        except OSError:
            pass
        finally:
            with LOCK:
                room.unsubscribe(p,ch)

def open_lobby(url):
    try:
        import ui  # Pythonista: keep both the server and WebView in the foreground.
    except ImportError:
        try:
            webbrowser.open(url)
        except Exception:
            pass
        return None
    if not hasattr(ui, 'WebView'):
        return None
    view = ui.WebView()
    view.name = '落日骰馆'
    view.load_url(url)
    view.present('fullscreen')
    return view

def main():
    parser = argparse.ArgumentParser(description='Sunset Saloon - trusted LAN only')
    parser.add_argument('--loopback',action='store_true')
    parser.add_argument('--no-browser',action='store_true')
    parser.add_argument('--port',type=int)
    args = parser.parse_args()
    ip = '127.0.0.1' if args.loopback else '0.0.0.0'
    ports = range(18743,18748) if args.port is None else [args.port]
    for port in ports:
        try:
            app = Server((ip,port),Handler)
            break
        except OSError:
            if port == ports[-1]:
                raise
    port = app.server_port
    app.origins = [] if args.loopback else addresses(port)
    url = 'http://127.0.0.1:'+str(port)+'/'
    print('Local: '+url,flush=True)
    for addr in app.origins:
        print('Wi-Fi: '+addr+'/',flush=True)
    print('Trusted Wi-Fi only. Keep this running. Ctrl+C to close.',flush=True)
    stopped = threading.Event()
    threading.Thread(target=tick_loop,args=(stopped,),daemon=True).start()
    runner = threading.Thread(target=app.serve_forever,daemon=True)
    runner.start()
    try:
        view = None if args.no_browser else open_lobby(url)
        if view is not None:
            view.wait_modal()
        else:
            while runner.is_alive():
                runner.join(.5)
    except KeyboardInterrupt:
        pass
    finally:
        stopped.set()
        app.shutdown()
        app.server_close()

# Generated game resources. The page and scoring data are never read from disk at runtime.
if __name__ == '__main__':
    resources = json.loads(gzip.decompress(base64.b64decode(ASSETS)))
    SCORES = resources['scores']
    PAGE = resources['page'].encode('utf-8')
    PAGE_GZ = gzip.compress(PAGE,compresslevel=5)
    del resources
    main()
