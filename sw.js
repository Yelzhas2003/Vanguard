/* Vanguard: служебный файл отключён. Удаляет старый кэш и сам себя, чтобы приложение всегда грузилось напрямую с сайта. */
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',e=>{e.waitUntil((async()=>{
  try{const k=await caches.keys();await Promise.all(k.map(x=>caches.delete(x)))}catch(_){}
  try{await self.registration.unregister()}catch(_){}
  try{const cl=await self.clients.matchAll({type:'window'});cl.forEach(c=>{try{c.navigate(c.url)}catch(_){}})}catch(_){}
})())});
