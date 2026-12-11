const version = 'ert-shell-v20'
const shell = ['/', '/app.js', '/db.js', '/styles.css', '/manifest.webmanifest', '/icon.svg', '/ert-logo.webp']
self.addEventListener('install', event => event.waitUntil(caches.open(version).then(cache => cache.addAll(shell))))
self.addEventListener('activate', event => event.waitUntil(caches.keys().then(keys =>
  Promise.all(keys.filter(key => key.startsWith('ert-shell-') && key !== version).map(key => caches.delete(key))))))
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url)
  if (url.origin !== self.location.origin || event.request.method !== 'GET' || url.search || !shell.includes(url.pathname)) return
  event.respondWith(fetch(event.request).catch(() => caches.open(version).then(cache => cache.match(url.pathname))))
})
