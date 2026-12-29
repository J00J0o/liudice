// Self-contained installer. Only this game's named static files are cached.
const version='saloon-pocket-4.0.0';
const assets=['index.html','saloon.webmanifest','saloon-192.png','saloon-512.png','saloon-180.png'];
const url=name=>new URL(name,self.registration.scope).href;
const cacheKey=version+'@'+self.registration.scope;
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const store=await caches.open(cacheKey);
  await store.addAll(assets.map(name=>new Request(url(name),{cache:'reload'})));
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const name of await caches.keys())if(name.startsWith('saloon-pocket-')&&name.endsWith('@'+self.registration.scope)&&name!==cacheKey)await caches.delete(name);
  await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
  if(event.request.method!=='GET')return;
  const target=new URL(event.request.url);
  target.search='';target.hash='';
  const key=target.href===url('./')?url('index.html'):target.href;
  if(!assets.some(name=>url(name)===key))return;
  event.respondWith((async()=>{const cached=await (await caches.open(cacheKey)).match(key);return cached||fetch(event.request);})());
});
