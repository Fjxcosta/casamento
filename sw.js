// Service worker do app instalável (PWA).
// Regras:
//  - A página (index.html) é sempre buscada na REDE primeiro: toda publicação
//    no GitHub chega ao app na próxima abertura com internet. A cópia em cache
//    só é usada sem conexão.
//  - Ícones, imagem do login e manifesto: cache primeiro (mudam raramente).
//  - Nada de outros domínios é guardado: Supabase, CDN e fontes passam direto,
//    então dados do casamento nunca ficam no cache do aparelho.
const VERSAO = 'casamento-pwa-v4';
const ESTATICOS = ['./', './index.html', './manifest.webmanifest', './assets/login-igreja.jpg',
  './icones/icone-192.png', './icones/icone-512.png', './icones/icone-maskable-512.png',
  './icones/apple-touch-icon.png', './icones/favicon-32.png', './icones/monograma-pf.png'];

self.addEventListener('install', evento => {
  evento.waitUntil(caches.open(VERSAO).then(cache => cache.addAll(ESTATICOS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', evento => {
  evento.waitUntil(
    caches.keys()
      .then(nomes => Promise.all(nomes.filter(n => n !== VERSAO).map(n => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', evento => {
  const req = evento.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;   // Supabase, CDN, fontes: sem cache

  if (req.mode === 'navigate') {
    evento.respondWith(
      fetch(req)
        .then(resposta => {
          if (resposta.ok) { const copia = resposta.clone(); caches.open(VERSAO).then(c => c.put('./index.html', copia)); }
          return resposta;
        })
        .catch(() => caches.match('./index.html'))
    );
    return;
  }
  evento.respondWith(
    caches.match(req).then(emCache => emCache || fetch(req).then(resposta => {
      if (resposta.ok) { const copia = resposta.clone(); caches.open(VERSAO).then(c => c.put(req, copia)); }
      return resposta;
    }))
  );
});

// Notificação enviada pelo servidor (função avisos-parcelas), mesmo com o app fechado.
self.addEventListener('push', evento => {
  let msg = {};
  try { msg = evento.data ? evento.data.json() : {}; }
  catch (erro) { msg = { corpo: evento.data ? evento.data.text() : '' }; }
  evento.waitUntil(self.registration.showNotification(msg.titulo || 'Casamento Paula & Fábio', {
    body: msg.corpo || 'Há parcelas do casamento para conferir.',
    tag: msg.tag || 'parcelas', icon: 'icones/icone-192.png', badge: 'icones/icone-192.png', lang: 'pt-BR'
  }));
});

// Toque na notificação de vencimento: abre (ou traz para frente) o app.
self.addEventListener('notificationclick', evento => {
  evento.notification.close();
  evento.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(janelas => {
      const aberta = janelas.find(j => j.url.startsWith(self.registration.scope));
      return aberta ? aberta.focus() : self.clients.openWindow('./');
    })
  );
});
