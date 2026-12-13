// firebase-messaging-sw.js - Service Worker de Produção (PWA + FCM)
importScripts('https://www.gstatic.com/firebasejs/9.0.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/9.0.0/firebase-messaging-compat.js');
importScripts('./firebase-config.js');

firebase.initializeApp(self.FAMLY_FIREBASE_CONFIG);

const messaging = firebase.messaging();

const CACHE_NAME = 'famlychat-v2';
const APP_SHELL_URLS = [
    './',
    './index.html',
    './chat.html',
    './style.css',
    './firebase-config.js',
    './app.js',
    './capacitor-setup.js',
    './live-update.js',
    './worker.js',
    './manifest.json',
    './icon.png'
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then((cache) => cache.addAll(APP_SHELL_URLS))
            .then(() => self.skipWaiting())
            .catch((err) => console.warn('[SW] Falha ao pré-cachear shell:', err))
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(
                keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
            ))
            .then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;

    const url = new URL(req.url);

    // Nunca interceptar APIs externas (Firebase, Cloudinary, CDNs)
    if (url.origin !== self.location.origin) {
        return;
    }

    // Network-First para documentos HTML/JS/CSS/JSON (garante atualizações imediatas em produção)
    const isAppShell =
        req.mode === 'navigate' ||
        url.pathname.endsWith('.html') ||
        url.pathname.endsWith('.js') ||
        url.pathname.endsWith('.css') ||
        url.pathname.endsWith('.json');

    if (isAppShell) {
        event.respondWith(
            fetch(req)
                .then((networkRes) => {
                    if (networkRes && networkRes.status === 200) {
                        const clone = networkRes.clone();
                        caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
                    }
                    return networkRes;
                })
                .catch(() => caches.match(req))
        );
        return;
    }

    // Cache-First para imagens e ícones locais
    event.respondWith(
        caches.match(req).then((cached) => {
            if (cached) return cached;
            return fetch(req).then((networkRes) => {
                if (networkRes && networkRes.status === 200 && networkRes.type === 'basic') {
                    const clone = networkRes.clone();
                    caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
                }
                return networkRes;
            });
        })
    );
});

messaging.onBackgroundMessage((payload) => {
    const title = payload.data?.title || payload.notification?.title || 'FamlyChat';
    const body = payload.data?.body || payload.notification?.body || 'Nova mensagem';
    const chatId = payload.data?.chatId || '';

    const notificationOptions = {
        body,
        icon: './icon.png',
        badge: './icons/icon-96.png',
        tag: chatId || 'famly-msg',
        data: payload.data || {},
        requireInteraction: false,
        renotify: true,
        vibrate: [150, 80, 150],
        actions: [{ action: 'open_chat', title: 'Abrir chat' }]
    };

    return self.registration.showNotification(title, notificationOptions);
});

self.addEventListener('notificationclick', (event) => {
    event.notification.close();

    const chatId = event.notification?.data?.chatId || '';
    const targetUrl = new URL('./chat.html', self.location.origin).href;

    event.waitUntil(
        clients.matchAll({ type: 'window', includeUncontrolled: true })
            .then((clientList) => {
                for (const client of clientList) {
                    if (client.url.startsWith(targetUrl) && 'focus' in client) {
                        if (chatId) {
                            client.postMessage({ type: 'navigate', chatId });
                        }
                        return client.focus();
                    }
                }
                if (clients.openWindow) {
                    const dest = chatId ? `./chat.html#${encodeURIComponent(chatId)}` : './chat.html';
                    return clients.openWindow(dest);
                }
            })
    );
});
