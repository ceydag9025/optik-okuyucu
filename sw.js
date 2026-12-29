const CACHE_NAME = 'optik-okuyucu-v4';
const APP_FILES = [
  './', './index.html', './style.css', './app.js', './scanner.js',
  './form-layout.js', './form.html', './manifest.json', './icons/icon-192.png', './icons/icon-512.png'
];
self.addEventListener('install',event=>{
  event.waitUntil(caches.open(CACHE_NAME).then(cache=>cache.addAll(APP_FILES)).then(()=>self.skipWaiting()));
});
self.addEventListener('activate',event=>{
  event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key!==CACHE_NAME).map(key=>caches.delete(key)))).then(()=>self.clients.claim()));
});
self.addEventListener('fetch',event=>{
  const request=event.request;
  if(request.method!=='GET') return;
  const url=new URL(request.url);
  if(url.hostname==='docs.opencv.org'){
    event.respondWith(caches.open(CACHE_NAME).then(async cache=>{
      try{const response=await fetch(request);if(response.ok)cache.put(request,response.clone());return response;}
      catch{return (await cache.match(request))||Response.error();}
    }));
    return;
  }
  if(url.origin!==self.location.origin) return;
  event.respondWith(caches.match(request).then(cached=>cached||fetch(request).then(response=>{
    if(response.ok){const copy=response.clone();caches.open(CACHE_NAME).then(cache=>cache.put(request,copy));}
    return response;
  }).catch(()=>caches.match('./index.html'))));
});
