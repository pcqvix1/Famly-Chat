// ============================================================================
// FAMLYCHAT - PRODUÇÃO (Web + PWA + Capacitor)
// ============================================================================
(function () {
    'use strict';

    const FilePicker = window.Capacitor?.Plugins?.FilePicker;
    const FileOpener = window.Capacitor?.Plugins?.FileOpener;
    const Filesystem = window.Capacitor?.Plugins?.Filesystem;
    const Directory = {
        Documents: 'DOCUMENTS',
        Data: 'DATA',
        Library: 'LIBRARY',
        Cache: 'CACHE',
        External: 'EXTERNAL',
        ExternalStorage: 'EXTERNAL_STORAGE'
    };

    const firebaseConfig = window.FAMLY_FIREBASE_CONFIG;
    if (!firebase.apps.length) {
        firebase.initializeApp(firebaseConfig);
    }
    const auth = firebase.auth();
    const db = firebase.firestore();

    const CLOUDINARY_CLOUD_NAME = window.FAMLY_CLOUDINARY_CONFIG?.cloudName || 'dqn28emva';
    const CLOUDINARY_UPLOAD_PRESET = window.FAMLY_CLOUDINARY_CONFIG?.uploadPreset || 'famly_chat';
    const MAX_FILE_SIZE_BYTES = (window.FAMLY_CLOUDINARY_CONFIG?.maxFileSizeMB || 25) * 1024 * 1024;
    const VAPID_KEY = window.FAMLY_VAPID_KEY;

    const DEVICE_ID_KEY = 'famly_device_id';
    const MUTED_CHATS_KEY = 'mutedChats';
    const HEARTBEAT_INTERVAL = 10000;
    const ONLINE_THRESHOLD = 18000;
    const MESSAGES_BATCH_SIZE = 50;

    // DOM Elements
    const sidebar = document.getElementById('sidebar');
    const chatMain = document.getElementById('chat-main');
    const welcomeScreen = document.getElementById('welcome-screen');
    const chatContainer = document.getElementById('chat-container');
    const conversationList = document.getElementById('conversation-list');
    const chatMessages = document.getElementById('chat-messages');
    const messageForm = document.getElementById('message-form');
    const messageInput = document.getElementById('message-input');
    const btnRecord = document.getElementById('btn-record');
    const btnSend = document.getElementById('btn-send');
    const btnBack = document.getElementById('btn-back');
    const btnMenu = document.getElementById('btn-menu');
    const mainMenu = document.getElementById('main-menu');
    const btnChatMenu = document.getElementById('btn-chat-menu');
    const chatMenu = document.getElementById('chat-menu');
    const settingsPanel = document.getElementById('settings-panel');
    const userAvatar = document.getElementById('user-avatar');
    const userName = document.getElementById('user-name');
    const chatName = document.getElementById('chat-name');
    const chatStatus = document.getElementById('chat-status');
    const chatAvatar = document.getElementById('chat-avatar');
    const onlineIndicator = document.getElementById('online-indicator');
    const attachmentPreview = document.getElementById('attachment-preview');
    const replyPreview = document.getElementById('reply-preview');
    const searchInput = document.getElementById('search-input');
    const themeSwitch = document.getElementById('menu-theme');
    const typingIndicator = document.getElementById('typing-indicator');
    const typingText = document.getElementById('typing-text');
    const uploadProgress = document.getElementById('upload-progress');

    const modalMessageOptions = document.getElementById('modal-message-options');
    const modalContactInfo = document.getElementById('modal-contact-info');
    const modalMedia = document.getElementById('modal-media');
    const modalProfileEdit = document.getElementById('modal-profile-edit');
    const modalEditMessage = document.getElementById('modal-edit-message');
    const modalAddGroupMember = document.getElementById('modal-add-group-member');
    const modalBlockedUsers = document.getElementById('modal-blocked-users');

    // App State
    let currentUser = null;
    let currentUserData = null;
    let currentChatId = null;
    let currentChatPartnerEmail = null;
    let currentChatType = null; // 'chat' | 'group'

    let unsubscribeFromMessages = null;
    let unsubscribeFromPresence = null;
    let unsubscribeFromTyping = null;
    let unsubscribeUsersDoc = null;
    let unsubscribeGroupsQuery = null;
    let unsubscribeChatsQuery = null;
    let contactPresenceListeners = {};
    let groupListeners = {};
    let conversationMetaListeners = {};
    const knownChatPartners = new Set();

    let mediaRecorder = null;
    let audioChunks = [];
    let audioStream = null;
    let attachmentFile = null;
    let attachmentType = null;

    let selectedMessageDocRef = null;
    let selectedMessageText = '';
    let selectedMessageData = null;
    let replyToMessage = null;

    let presenceInterval = null;
    let presenceHooksInitialized = false;
    let typingTimeout = null;
    let isTypingSent = false;
    let conversationsLoaded = false;

    let mutedChats = {};
    try {
        mutedChats = JSON.parse(localStorage.getItem(MUTED_CHATS_KEY) || '{}') || {};
    } catch (e) {
        mutedChats = {};
    }

    const userCache = new Map();
    const avatarCache = new Map();

    // ============================================================================
    // UTILITÁRIOS SEGUROS
    // ============================================================================

    function escapeHtml(text) {
        if (text === null || text === undefined) return '';
        const div = document.createElement('div');
        div.textContent = String(text);
        return div.innerHTML;
    }

    function sanitizeUrl(url) {
        if (!url || typeof url !== 'string') return '';
        try {
            const parsed = new URL(url, window.location.origin);
            if (parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'data:' || parsed.protocol === 'blob:') {
                return parsed.href;
            }
        } catch (e) {
            return '';
        }
        return '';
    }

    function sanitizeFieldKey(email) {
        return String(email || '').replace(/[.@$/\[\]#]/g, '_');
    }

    function getDeviceId() {
        let id = localStorage.getItem(DEVICE_ID_KEY);
        if (!id) {
            id = (crypto.randomUUID && crypto.randomUUID()) || `dev-${Date.now()}-${Math.random().toString(16).slice(2)}`;
            localStorage.setItem(DEVICE_ID_KEY, id);
        }
        return id;
    }

    function getInitials(name) {
        if (!name) return '?';
        const parts = String(name).trim().split(/\s+/);
        if (parts.length >= 2) {
            return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
        }
        return parts[0].substring(0, 2).toUpperCase();
    }

    function getCachedAvatar(email, name) {
        const key = email || name || '?';
        if (avatarCache.has(key)) return avatarCache.get(key);
        const initials = escapeHtml(getInitials(name || email));
        avatarCache.set(key, initials);
        return initials;
    }

    function renderAvatarHTML(photoURL, email, name) {
        const safeUrl = sanitizeUrl(photoURL);
        if (safeUrl) {
            return `<img src="${escapeHtml(safeUrl)}" alt="${escapeHtml(name || 'Avatar')}" loading="lazy">`;
        }
        return getCachedAvatar(email, name);
    }

    function getChatId(email1, email2) {
        return [String(email1).toLowerCase(), String(email2).toLowerCase()].sort().join('_');
    }

    function getResourceType(fileType) {
        if (!fileType) return 'raw';
        if (fileType.includes('image')) return 'image';
        if (fileType.includes('video')) return 'video';
        if (fileType.includes('audio')) return 'video';
        return 'raw';
    }

    function formatTime(timestamp) {
        if (!timestamp) return '';
        const date = timestamp.toDate ? timestamp.toDate() : new Date(timestamp);
        if (Number.isNaN(date.getTime())) return '';
        return date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    }

    function formatDateLabel(date) {
        const now = new Date();
        const isToday = date.toDateString() === now.toDateString();
        if (isToday) return 'Hoje';

        const yesterday = new Date(now);
        yesterday.setDate(now.getDate() - 1);
        if (date.toDateString() === yesterday.toDateString()) return 'Ontem';

        return date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
    }

    function formatSmartDate(date) {
        const now = new Date();
        const timeStr = date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
        if (date.toDateString() === now.toDateString()) return `visto hoje às ${timeStr}`;

        const yesterday = new Date(now);
        yesterday.setDate(now.getDate() - 1);
        if (date.toDateString() === yesterday.toDateString()) return `visto ontem às ${timeStr}`;

        const dateStr = date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
        return `visto em ${dateStr}`;
    }

    function formatLastSeen(timestamp) {
        if (!timestamp) return 'Desconhecido';
        const date = timestamp.toDate ? timestamp.toDate() : new Date(timestamp);
        if (Number.isNaN(date.getTime())) return 'Desconhecido';
        return formatSmartDate(date);
    }

    function getPresenceState(userData) {
        if (!userData || !userData.lastSeen) {
            return { isOnline: false, label: 'visto por último: desconhecido' };
        }
        const lastSeenDate = userData.lastSeen.toDate ? userData.lastSeen.toDate() : new Date(userData.lastSeen);
        const diff = Date.now() - lastSeenDate.getTime();
        if (userData.isOnline === false) {
            return { isOnline: false, label: formatSmartDate(lastSeenDate) };
        }
        if (diff < ONLINE_THRESHOLD) {
            return { isOnline: true, label: 'online' };
        }
        return { isOnline: false, label: formatSmartDate(lastSeenDate) };
    }

    function debounce(func, wait) {
        let timeout;
        return function (...args) {
            clearTimeout(timeout);
            timeout = setTimeout(() => func.apply(this, args), wait);
        };
    }

    function throttle(func, limit) {
        let inThrottle = false;
        return function (...args) {
            if (!inThrottle) {
                func.apply(this, args);
                inThrottle = true;
                setTimeout(() => { inThrottle = false; }, limit);
            }
        };
    }

    let toastTimer = null;
    function showToast(message, type = 'success') {
        const toast = document.getElementById('toast');
        const toastMessage = document.getElementById('toast-message');
        if (!toast || !toastMessage) return;

        const oldCopyBtn = toast.querySelector('.toast-copy-btn');
        if (oldCopyBtn) oldCopyBtn.remove();

        const icon = toast.querySelector('i');
        toastMessage.textContent = message;
        toast.className = 'toast ' + type;
        if (icon) {
            icon.className = type === 'success'
                ? 'bi bi-check-circle-fill'
                : type === 'info'
                    ? 'bi bi-info-circle-fill'
                    : 'bi bi-exclamation-circle-fill';
        }

        toast.classList.add('show');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => toast.classList.remove('show'), 3200);
    }

    async function getCachedUserData(email, forceRefresh = false) {
        if (!email) return null;
        if (!forceRefresh && userCache.has(email)) {
            return userCache.get(email);
        }
        const doc = await db.collection('users').doc(email).get();
        if (doc.exists) {
            const data = { email: doc.id, ...doc.data() };
            userCache.set(email, data);
            return data;
        }
        return null;
    }

    function linkifyText(rawText) {
        const escaped = escapeHtml(rawText || '');
        return escaped
            .replace(/\n/g, '<br>')
            .replace(/(https?:\/\/[^\s<]+)/g, (match) => {
                return `<a href="${match}" target="_blank" rel="noopener noreferrer">${match}</a>`;
            });
    }

    function isMobileDevice() {
        return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
    }

    // ============================================================================
    // TEMA & MODAIS
    // ============================================================================

    function initTheme() {
        const savedTheme = localStorage.getItem('theme') || 'dark';
        document.body.setAttribute('data-theme', savedTheme);
        updateThemeIcon();
    }

    function updateThemeIcon() {
        if (!themeSwitch) return;
        const icon = themeSwitch.querySelector('i');
        const text = themeSwitch.querySelector('span');
        if (!icon || !text) return;

        if (document.body.getAttribute('data-theme') === 'dark') {
            icon.className = 'bi bi-sun-fill';
            text.textContent = 'Modo claro';
        } else {
            icon.className = 'bi bi-moon-fill';
            text.textContent = 'Modo escuro';
        }
    }

    function closeAllModals() {
        document.querySelectorAll('.modal-overlay').forEach((m) => m.classList.remove('show'));
        if (mainMenu) mainMenu.classList.remove('show');
        if (chatMenu) chatMenu.classList.remove('show');
        if (settingsPanel) settingsPanel.classList.remove('show');
    }

    function toggleMobileView(showChat) {
        if (window.innerWidth <= 768 && sidebar && chatMain) {
            if (showChat) {
                sidebar.classList.add('hidden');
                chatMain.classList.remove('hidden');
            } else {
                sidebar.classList.remove('hidden');
                chatMain.classList.add('hidden');
            }
        }
    }

    // ============================================================================
    // NOTIFICAÇÕES (WEB + CAPACITOR)
    // ============================================================================

    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('./firebase-messaging-sw.js').catch((err) => {
            console.warn('[SW] Falha ao registrar:', err);
        });

        navigator.serviceWorker.addEventListener('message', (event) => {
            if (event.data?.type === 'navigate' && event.data.chatId) {
                openChatById(event.data.chatId);
            }
        });
    }

    async function saveDeviceToken(user, token, platform) {
        if (!token || !user?.email) return;
        const email = user.email.toLowerCase();
        const deviceId = getDeviceId();
        const payload = {
            token,
            platform,
            deviceId,
            userAgent: navigator.userAgent,
            updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
            lastLogin: firebase.firestore.FieldValue.serverTimestamp()
        };

        const safeDeviceKey = sanitizeFieldKey(deviceId);
        await db.collection('users').doc(email).collection('devices').doc(deviceId).set(payload, { merge: true });
        await db.collection('users').doc(email).set({
            fcmToken: token,
            deviceTokens: {
                [safeDeviceKey]: token
            }
        }, { merge: true });
    }

    async function syncNotificationToken(user) {
        if (!user) return;
        const email = user.email.toLowerCase();

        if (window.isCapacitor) {
            window.addEventListener('native-token-ready', async (event) => {
                const token = event.detail?.token;
                if (token) {
                    await saveDeviceToken(user, token, 'native');
                }
            }, { once: true });

            if (window.initNativeNotifications) {
                window.initNativeNotifications();
            }
            return;
        }

        if (!('Notification' in window) || !firebase.messaging.isSupported()) {
            return;
        }

        try {
            if (Notification.permission === 'default') {
                await Notification.requestPermission();
            }
            if (Notification.permission !== 'granted') return;

            const messaging = firebase.messaging();
            let token = await messaging.getToken({ vapidKey: VAPID_KEY });

            if (token) {
                const tokenDoc = await db.collection('fcm_tokens_map').doc(token).get();
                if (tokenDoc.exists && tokenDoc.data().userId && tokenDoc.data().userId !== email) {
                    try {
                        await messaging.deleteToken();
                        token = await messaging.getToken({ vapidKey: VAPID_KEY });
                    } catch (e) {
                        console.warn('[FCM] Erro ao rotacionar token:', e);
                    }
                }

                if (token) {
                    await db.collection('fcm_tokens_map').doc(token).set({
                        userId: email,
                        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
                    });
                    await saveDeviceToken(user, token, 'web');
                }
            }
        } catch (e) {
            console.warn('[FCM] Web notify indisponível:', e.message);
        }
    }

    let webForegroundInit = false;
    function initWebForegroundNotifications() {
        if (webForegroundInit || window.isCapacitor) return;
        if (!('Notification' in window) || !firebase.messaging.isSupported()) return;
        if (Notification.permission === 'denied') return;

        webForegroundInit = true;
        try {
            const messaging = firebase.messaging();
            messaging.onMessage((payload) => {
                // Não exibe notificação dentro do app quando o usuário já está com a tela aberta e em foco
                if (document.visibilityState === 'visible' && document.hasFocus()) return;

                const chatId = payload.data?.chatId;
                if (chatId && mutedChats[chatId]) return;

                const title = payload.data?.title || payload.notification?.title || 'FamlyChat';
                const body = payload.data?.body || payload.notification?.body || 'Nova mensagem';

                if (Notification.permission === 'granted') {
                    const options = {
                        body,
                        tag: chatId || 'famly-msg',
                        renotify: true,
                        data: { chatId, url: './chat.html' },
                        icon: './icon.png',
                        badge: './icons/icon-96.png',
                        actions: [{ action: 'open_chat', title: 'Abrir chat' }]
                    };
                    if ('serviceWorker' in navigator) {
                        navigator.serviceWorker.ready
                            .then((reg) => reg.showNotification(title, options))
                            .catch(() => {});
                    } else {
                        const n = new Notification(title, options);
                        n.onclick = () => {
                            window.focus();
                            if (chatId) openChatById(chatId);
                            n.close();
                        };
                    }
                }
            });
        } catch (e) {
            console.warn('Erro ao iniciar notificações em primeiro plano:', e);
        }
    }

    function openChatById(chatId) {
        if (!chatId) return;
        const chatEl = document.querySelector(`.conversation-item[data-id="${CSS.escape(chatId)}"]`);
        if (chatEl) {
            chatEl.click();
            return;
        }
        const retry = () => {
            const el = document.querySelector(`.conversation-item[data-id="${CSS.escape(chatId)}"]`);
            if (el) {
                el.click();
                window.removeEventListener('conversations-loaded', retry);
            }
        };
        window.addEventListener('conversations-loaded', retry);
    }

    // ============================================================================
    // PRESENÇA (HEARTBEAT)
    // ============================================================================

    let cachedIdToken = null;
    let capacitorPresenceAttached = false;

    function refreshCachedIdToken() {
        if (!currentUser || typeof currentUser.getIdToken !== 'function') return;
        currentUser.getIdToken().then((token) => {
            cachedIdToken = token;
        }).catch(() => {});
    }

    function updatePresenceHeartbeat() {
        if (!currentUser) return;
        refreshCachedIdToken();
        db.collection('users').doc(currentUser.email.toLowerCase()).update({
            lastSeen: firebase.firestore.FieldValue.serverTimestamp(),
            isOnline: true
        }).catch(() => {});
    }

    function sendOfflineKeepalive(email) {
        try {
            const projectId = window.FAMLY_FIREBASE_CONFIG?.projectId;
            if (!projectId || !cachedIdToken || !email) return;
            const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/users/${encodeURIComponent(email)}?updateMask.fieldPaths=isOnline&updateMask.fieldPaths=lastSeen`;
            fetch(url, {
                method: 'PATCH',
                keepalive: true,
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${cachedIdToken}`
                },
                body: JSON.stringify({
                    fields: {
                        isOnline: { booleanValue: false },
                        lastSeen: { timestampValue: new Date().toISOString() }
                    }
                })
            }).catch(() => {});
        } catch (e) { /* ignore */ }
    }

    function setOfflineStatus() {
        if (!currentUser) return;
        const email = currentUser.email.toLowerCase();
        sendOfflineKeepalive(email);
        return db.collection('users').doc(email).update({
            isOnline: false,
            lastSeen: firebase.firestore.FieldValue.serverTimestamp()
        }).catch(() => {});
    }

    function startPresenceTracking() {
        if (!currentUser) return;
        updatePresenceHeartbeat();
        if (presenceInterval) clearInterval(presenceInterval);
        presenceInterval = setInterval(() => {
            if (document.visibilityState === 'visible') {
                updatePresenceHeartbeat();
            }
        }, HEARTBEAT_INTERVAL);
    }

    function stopPresenceTracking() {
        if (presenceInterval) clearInterval(presenceInterval);
        presenceInterval = null;
        setOfflineStatus();
    }

    function attachCapacitorPresenceListeners() {
        if (capacitorPresenceAttached) return;
        if (!window.isCapacitor || !window.Capacitor?.Plugins?.App) return;
        capacitorPresenceAttached = true;

        const AppPlugin = window.Capacitor.Plugins.App;
        AppPlugin.addListener('appStateChange', ({ isActive }) => {
            if (isActive) {
                startPresenceTracking();
            } else {
                stopPresenceTracking();
            }
        });
        AppPlugin.addListener('pause', () => {
            stopPresenceTracking();
        });
        AppPlugin.addListener('resume', () => {
            startPresenceTracking();
        });
    }

    function refreshAllVisiblePresenceUI() {
        if (!currentUser) return;
        knownChatPartners.forEach((partnerEmail) => {
            const cached = userCache.get(partnerEmail);
            if (cached) updateContactPresenceUI(cached);
        });
        if (currentChatType === 'chat' && currentChatPartnerEmail && chatStatus) {
            const partnerData = userCache.get(currentChatPartnerEmail);
            if (partnerData) {
                const presence = getPresenceState(partnerData);
                if (presence.isOnline) {
                    chatStatus.innerHTML = '<span class="online-dot"></span> online';
                } else {
                    chatStatus.textContent = presence.label;
                }
            }
        }
    }

    function initPresenceHooks() {
        if (presenceHooksInitialized) return;
        presenceHooksInitialized = true;

        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') {
                startPresenceTracking();
            } else {
                stopPresenceTracking();
            }
        });

        window.addEventListener('pagehide', () => stopPresenceTracking());
        document.addEventListener('freeze', () => stopPresenceTracking());
        window.addEventListener('beforeunload', () => setOfflineStatus());
        window.addEventListener('offline', () => {
            if (presenceInterval) clearInterval(presenceInterval);
        });
        window.addEventListener('online', () => startPresenceTracking());

        attachCapacitorPresenceListeners();
        if (window.capacitorReady && typeof window.capacitorReady.then === 'function') {
            window.capacitorReady.then(() => attachCapacitorPresenceListeners());
        } else {
            window.addEventListener('capacitor-ready', attachCapacitorPresenceListeners, { once: true });
        }

        setInterval(refreshAllVisiblePresenceUI, 10000);
    }

    initPresenceHooks();

    // ============================================================================
    // AUTENTICAÇÃO
    // ============================================================================

    function cleanupAllListeners() {
        if (unsubscribeFromMessages) { unsubscribeFromMessages(); unsubscribeFromMessages = null; }
        if (unsubscribeFromPresence) { unsubscribeFromPresence(); unsubscribeFromPresence = null; }
        if (unsubscribeFromTyping) { unsubscribeFromTyping(); unsubscribeFromTyping = null; }
        if (unsubscribeUsersDoc) { unsubscribeUsersDoc(); unsubscribeUsersDoc = null; }
        if (unsubscribeGroupsQuery) { unsubscribeGroupsQuery(); unsubscribeGroupsQuery = null; }
        if (unsubscribeChatsQuery) { unsubscribeChatsQuery(); unsubscribeChatsQuery = null; }
        Object.values(contactPresenceListeners).forEach((unsub) => unsub && unsub());
        contactPresenceListeners = {};
        Object.values(groupListeners).forEach((unsub) => unsub && unsub());
        groupListeners = {};
        Object.values(conversationMetaListeners).forEach((unsub) => unsub && unsub());
        conversationMetaListeners = {};
        knownChatPartners.clear();
    }

    auth.onAuthStateChanged(async (user) => {
        if (!user) {
            stopPresenceTracking();
            cleanupAllListeners();
            if (!window.location.pathname.includes('index.html') && window.location.pathname !== '/') {
                window.location.href = 'index.html';
            }
            return;
        }

        if (window.location.pathname.includes('index.html') || window.location.pathname === '/') {
            window.location.href = 'chat.html';
            return;
        }

        currentUser = user;
        const userEmail = user.email.toLowerCase();

        const userDocRef = db.collection('users').doc(userEmail);
        const userDoc = await userDocRef.get();
        let userData = userDoc.exists ? userDoc.data() : null;

        if (!userDoc.exists) {
            userData = {
                name: user.displayName || userEmail.split('@')[0],
                email: userEmail,
                photoURL: null,
                status: 'Olá! Estou usando o FamlyChat',
                contacts: [],
                blocked: [],
                createdAt: firebase.firestore.FieldValue.serverTimestamp(),
                lastSeen: firebase.firestore.FieldValue.serverTimestamp(),
                isOnline: true
            };
            await userDocRef.set(userData);
        }

        currentUserData = { email: userEmail, ...userData };
        userCache.set(userEmail, currentUserData);

        updateHeaderAndSettingsProfile(currentUserData);
        startPresenceTracking();
        syncNotificationToken(user);
        initWebForegroundNotifications();
        loadConversations();
        initTheme();

        const chatIdFromHash = decodeURIComponent(window.location.hash.substring(1) || '');
        const pendingChat = chatIdFromHash || localStorage.getItem('pending_chat_redirect');
        if (pendingChat) {
            localStorage.removeItem('pending_chat_redirect');
            setTimeout(() => openChatById(pendingChat), 800);
            if (chatIdFromHash) {
                history.replaceState(null, '', window.location.pathname);
            }
        }
    });

    window.addEventListener('push-received', () => {
        // Notificações em primeiro plano dentro do app desativadas: o chat já atualiza em tempo real
    });

    window.addEventListener('open-pending-chat', (event) => {
        if (event.detail?.chatId) openChatById(event.detail.chatId);
    });

    function updateHeaderAndSettingsProfile(data) {
        const displayName = data.name || currentUser?.displayName || 'Usuário';
        if (userName) userName.textContent = displayName;
        if (userAvatar) userAvatar.innerHTML = renderAvatarHTML(data.photoURL, data.email, displayName);

        const settingsName = document.getElementById('settings-name');
        const settingsEmail = document.getElementById('settings-email');
        const settingsAvatar = document.getElementById('settings-avatar');
        const settingsStatus = document.getElementById('settings-status');

        if (settingsName) settingsName.textContent = displayName;
        if (settingsEmail) settingsEmail.textContent = data.email || currentUser?.email || '';
        if (settingsStatus) settingsStatus.textContent = data.status || '';
        if (settingsAvatar) settingsAvatar.innerHTML = renderAvatarHTML(data.photoURL, data.email, displayName);
    }

    // ============================================================================
    // CONVERSAS (CONTATOS + GRUPOS)
    // ============================================================================

    function saveMutedChats() {
        localStorage.setItem(MUTED_CHATS_KEY, JSON.stringify(mutedChats));
    }

    function isCurrentChatMuted() {
        return !!(currentChatId && mutedChats[currentChatId]);
    }

    function updateChatMenuLabels() {
        const muteEl = document.getElementById('chat-menu-mute');
        if (muteEl && currentChatId) {
            const muted = isCurrentChatMuted();
            muteEl.querySelector('i').className = muted ? 'bi bi-bell' : 'bi bi-bell-slash';
            muteEl.querySelector('span').textContent = muted ? 'Reativar notificações' : 'Silenciar notificações';
        }

        const blockEl = document.getElementById('chat-menu-block');
        const leaveEl = document.getElementById('chat-menu-leave');
        if (blockEl) {
            blockEl.style.display = currentChatType === 'chat' ? 'flex' : 'none';
            if (currentChatType === 'chat' && currentChatPartnerEmail) {
                const isBlocked = (currentUserData?.blocked || []).includes(currentChatPartnerEmail);
                blockEl.querySelector('span').textContent = isBlocked ? 'Desbloquear contato' : 'Bloquear contato';
            }
        }
        if (leaveEl) {
            leaveEl.style.display = currentChatType === 'group' ? 'flex' : 'none';
        }
    }

    function getKnownContactEmails() {
        const myEmail = currentUser?.email?.toLowerCase() || '';
        const blockedSet = new Set((currentUserData?.blocked || []).map((e) => e.toLowerCase()));
        const combined = new Set();
        (currentUserData?.contacts || []).forEach((e) => {
            const lower = e.toLowerCase();
            if (lower && lower !== myEmail && !blockedSet.has(lower)) combined.add(lower);
        });
        knownChatPartners.forEach((e) => {
            const lower = e.toLowerCase();
            if (lower && lower !== myEmail && !blockedSet.has(lower)) combined.add(lower);
        });
        return Array.from(combined);
    }

    function formatConversationTime(date) {
        if (!date || Number.isNaN(date.getTime())) return '';
        const now = new Date();
        if (date.toDateString() === now.toDateString()) {
            return date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
        }
        const yesterday = new Date(now);
        yesterday.setDate(now.getDate() - 1);
        if (date.toDateString() === yesterday.toDateString()) {
            return 'Ontem';
        }
        return date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
    }

    function formatLastMessagePreview(msg, myEmail) {
        if (!msg) return '';
        const isMe = (msg.senderEmail || '').toLowerCase() === myEmail;
        const prefix = isMe ? 'Você: ' : (currentChatType === 'group' || msg.senderName ? '' : '');
        let body = '';
        if (msg.type === 'image') body = '📷 Foto';
        else if (msg.type === 'video') body = '🎬 Vídeo';
        else if (msg.type === 'audio') body = '🎙️ Áudio';
        else if (msg.type && msg.type !== 'text') body = `📎 ${msg.fileName || 'Arquivo'}`;
        else body = msg.text || '';
        return `${prefix}${body}`.trim();
    }

    function parseClearedAtMs(data, myKey) {
        const clearedVal = data?.clearedAt;
        if (clearedVal) {
            const raw = (typeof clearedVal === 'object' && typeof clearedVal.toDate !== 'function' && !(clearedVal instanceof Date) && myKey)
                ? clearedVal[myKey]
                : clearedVal;
            if (raw) {
                if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
                const d = typeof raw.toDate === 'function' ? raw.toDate() : new Date(raw);
                if (!Number.isNaN(d.getTime())) return d.getTime();
            }
        }
        if (typeof data?.clearedAtClientTs === 'number' && Number.isFinite(data.clearedAtClientTs)) {
            return data.clearedAtClientTs;
        }
        return 0;
    }

    function getMessageTimestampMs(msg, docCreateTime = null) {
        if (!msg) return 0;
        if (msg.createdAt) {
            if (typeof msg.createdAt.toDate === 'function') {
                const t = msg.createdAt.toDate().getTime();
                if (!Number.isNaN(t)) return t;
            } else if (msg.createdAt instanceof Date) {
                const t = msg.createdAt.getTime();
                if (!Number.isNaN(t)) return t;
            } else if (typeof msg.createdAt === 'number' && Number.isFinite(msg.createdAt)) {
                return msg.createdAt;
            } else {
                const t = new Date(msg.createdAt).getTime();
                if (!Number.isNaN(t)) return t;
            }
        }
        if (typeof msg.clientTs === 'number' && Number.isFinite(msg.clientTs)) {
            return msg.clientTs;
        }
        if (docCreateTime && typeof docCreateTime.toDate === 'function') {
            const t = docCreateTime.toDate().getTime();
            if (!Number.isNaN(t)) return t;
        }
        return Date.now();
    }

    const sortConversationList = debounce(() => {
        if (!conversationList) return;
        const currentOrder = Array.from(conversationList.querySelectorAll('.conversation-item'));
        if (currentOrder.length <= 1) return;

        const items = [...currentOrder].sort((a, b) => {
            const aUnread = parseInt(a.dataset.unreadCount || '0', 10) > 0 ? 1 : 0;
            const bUnread = parseInt(b.dataset.unreadCount || '0', 10) > 0 ? 1 : 0;
            if (aUnread !== bUnread) return bUnread - aUnread;

            const aTs = parseInt(a.dataset.lastMessageTs || '0', 10);
            const bTs = parseInt(b.dataset.lastMessageTs || '0', 10);
            if (aTs !== bTs) return bTs - aTs;

            return (a.dataset.name || '').localeCompare(b.dataset.name || '');
        });

        const orderChanged = items.some((item, idx) => item !== currentOrder[idx]);
        if (!orderChanged) return;

        items.forEach((item) => conversationList.appendChild(item));
    }, 80);

    function subscribeConversationMeta(collectionName, convId) {
        if (!currentUser || !convId) return;
        if (conversationMetaListeners[convId]) {
            conversationMetaListeners[convId]();
        }
        const myEmail = currentUser.email.toLowerCase();
        const myKey = sanitizeFieldKey(myEmail);
        let convClearedAtMs = 0;
        let lastSnapshot = null;

        const applyMetaSnapshot = () => {
            if (!lastSnapshot) return;
            const item = conversationList.querySelector(`.conversation-item[data-id="${CSS.escape(convId)}"]`);
            if (!item) return;

            const previewEl = item.querySelector('.conversation-preview');
            const timeEl = item.querySelector('.conversation-time');
            const badgeEl = item.querySelector('.unread-badge');

            const visibleDocs = [];
            lastSnapshot.forEach((doc) => {
                const data = doc.data() || {};
                const msgTs = getMessageTimestampMs(data, doc.createTime);
                if (!convClearedAtMs || msgTs > convClearedAtMs) {
                    visibleDocs.push({ data, msgTs });
                }
            });

            if (visibleDocs.length === 0) {
                item.dataset.unreadCount = '0';
                item.dataset.lastMessageTs = '0';
                if (previewEl) {
                    delete previewEl.dataset.hasLastMessage;
                    if (collectionName === 'chats') previewEl.textContent = '';
                }
                if (timeEl) timeEl.textContent = '';
                if (badgeEl) badgeEl.style.display = 'none';
                sortConversationList();
                return;
            }

            visibleDocs.sort((a, b) => b.msgTs - a.msgTs);
            const latestMsg = visibleDocs[0].data;
            const lastTs = visibleDocs[0].msgTs;
            const lastDate = new Date(lastTs);

            let unreadCount = 0;
            visibleDocs.forEach(({ data }) => {
                const sender = (data.senderEmail || '').toLowerCase();
                const readBy = Array.isArray(data.readBy) ? data.readBy.map((e) => e.toLowerCase()) : [];
                if (sender && sender !== myEmail && !readBy.includes(myEmail)) {
                    unreadCount += 1;
                }
            });

            item.dataset.unreadCount = String(unreadCount);
            item.dataset.lastMessageTs = String(lastTs);

            if (previewEl && latestMsg) {
                previewEl.dataset.hasLastMessage = '1';
                const isMe = (latestMsg.senderEmail || '').toLowerCase() === myEmail;
                let textPreview = formatLastMessagePreview(latestMsg, myEmail);
                if (!isMe && collectionName === 'groups' && latestMsg.senderName) {
                    textPreview = `${latestMsg.senderName.split(' ')[0]}: ${textPreview}`;
                }
                previewEl.textContent = textPreview;
            }

            if (timeEl) {
                timeEl.textContent = !Number.isNaN(lastDate.getTime()) ? formatConversationTime(lastDate) : '';
            }

            if (badgeEl) {
                if (unreadCount > 0) {
                    badgeEl.textContent = unreadCount >= 20 ? '20+' : String(unreadCount);
                    badgeEl.style.display = 'inline-block';
                } else {
                    badgeEl.style.display = 'none';
                }
            }

            sortConversationList();
        };

        const unsubDoc = db.collection(collectionName).doc(convId).onSnapshot((doc) => {
            if (!doc.exists) return;
            convClearedAtMs = parseClearedAtMs(doc.data(), myKey);
            applyMetaSnapshot();
        }, () => {});

        const unsubMsgs = db.collection(collectionName)
            .doc(convId)
            .collection('messages')
            .orderBy('createdAt', 'desc')
            .limit(20)
            .onSnapshot((snapshot) => {
                lastSnapshot = snapshot;
                applyMetaSnapshot();
            }, () => {});

        conversationMetaListeners[convId] = () => {
            unsubDoc();
            unsubMsgs();
        };
    }

    function updateContactPresenceUI(contactData) {
        if (!contactData || !contactData.email || !currentUser) return;
        const chatId = getChatId(currentUser.email, contactData.email);
        const item = conversationList.querySelector(`.conversation-item[data-id="${CSS.escape(chatId)}"]`);
        if (!item) return;

        const presence = getPresenceState(contactData);
        const wrapper = item.querySelector('.avatar-wrapper');
        const existingDot = item.querySelector('.online-indicator');

        if (presence.isOnline) {
            if (!existingDot && wrapper) {
                const dot = document.createElement('div');
                dot.className = 'online-indicator';
                wrapper.appendChild(dot);
            }
        } else if (existingDot) {
            existingDot.remove();
        }

        const previewEl = item.querySelector('.conversation-preview');
        if (previewEl && !previewEl.dataset.hasLastMessage) {
            previewEl.textContent = presence.isOnline ? 'online' : presence.label;
        }
    }

    function renderContact(contact) {
        const contactEmail = (contact.email || '').toLowerCase();
        if (!contactEmail || !currentUser) return;
        if ((currentUserData?.blocked || []).includes(contactEmail)) {
            removeContact(contactEmail);
            return;
        }

        const chatId = getChatId(currentUser.email, contactEmail);
        let item = conversationList.querySelector(`.conversation-item[data-id="${CSS.escape(chatId)}"]`);
        const isNew = !item;

        if (!item) {
            item = document.createElement('div');
            item.className = 'conversation-item';
            item.dataset.email = contactEmail;
            item.dataset.type = 'chat';
            item.dataset.id = chatId;
            conversationList.appendChild(item);

            item.addEventListener('click', () => {
                document.querySelectorAll('.conversation-item').forEach((i) => i.classList.remove('active'));
                item.classList.add('active');
                startChat(contactEmail, item.dataset.name);
            });
        }

        knownChatPartners.add(contactEmail);
        const displayName = contact.name || contactEmail;
        item.dataset.name = displayName;
        item.classList.toggle('muted', !!mutedChats[chatId]);

        if (isNew) {
            item.innerHTML = `
                <div class="avatar-wrapper">
                    <div class="avatar">${renderAvatarHTML(contact.photoURL, contactEmail, displayName)}</div>
                </div>
                <div class="conversation-info">
                    <div class="conversation-name">${escapeHtml(displayName)}</div>
                    <div class="conversation-preview"></div>
                </div>
                <div class="conversation-meta">
                    <span class="conversation-time"></span>
                    <span class="unread-badge" style="display: none;"></span>
                </div>
            `;
        } else {
            const avatarEl = item.querySelector('.avatar');
            const nameEl = item.querySelector('.conversation-name');
            if (avatarEl) avatarEl.innerHTML = renderAvatarHTML(contact.photoURL, contactEmail, displayName);
            if (nameEl) nameEl.textContent = displayName;
        }

        updateContactPresenceUI(contact);

        if (isNew) {
            subscribeConversationMeta('chats', chatId);
            if (contactPresenceListeners[contactEmail]) {
                contactPresenceListeners[contactEmail]();
            }
            contactPresenceListeners[contactEmail] = db.collection('users').doc(contactEmail).onSnapshot((doc) => {
                if (!doc.exists) return;
                const data = { email: doc.id, ...doc.data() };
                userCache.set(doc.id, data);
                const target = conversationList.querySelector(`.conversation-item[data-id="${CSS.escape(chatId)}"]`);
                if (target && data.name) {
                    target.dataset.name = data.name;
                    const nameEl = target.querySelector('.conversation-name');
                    if (nameEl) nameEl.textContent = data.name;
                }
                updateContactPresenceUI(data);
            });
        }
    }

    function removeContact(email) {
        if (!currentUser) return;
        const chatId = getChatId(currentUser.email, email);
        const item = conversationList.querySelector(`.conversation-item[data-id="${CSS.escape(chatId)}"]`);
        if (item) item.remove();
        knownChatPartners.delete(email.toLowerCase());
        if (contactPresenceListeners[email]) {
            contactPresenceListeners[email]();
            delete contactPresenceListeners[email];
        }
        if (conversationMetaListeners[chatId]) {
            conversationMetaListeners[chatId]();
            delete conversationMetaListeners[chatId];
        }
    }

    function renderGroup(group) {
        const groupId = group.id;
        let item = conversationList.querySelector(`.conversation-item[data-id="${CSS.escape(groupId)}"]`);
        const isNew = !item;

        if (!item) {
            item = document.createElement('div');
            item.className = 'conversation-item';
            item.dataset.type = 'group';
            item.dataset.id = groupId;
            conversationList.appendChild(item);

            item.addEventListener('click', () => {
                document.querySelectorAll('.conversation-item').forEach((i) => i.classList.remove('active'));
                item.classList.add('active');
                startGroupChat(groupId, item.dataset.name);
            });
        }

        const groupName = group.name || 'Grupo';
        item.dataset.name = groupName;
        item.classList.toggle('muted', !!mutedChats[groupId]);

        const avatarContent = group.photoURL
            ? `<img src="${escapeHtml(sanitizeUrl(group.photoURL))}" alt="${escapeHtml(groupName)}">`
            : getCachedAvatar(null, groupName);

        if (isNew) {
            item.innerHTML = `
                <div class="avatar group-avatar">${avatarContent}</div>
                <div class="conversation-info">
                    <div class="conversation-name">
                        ${escapeHtml(groupName)}
                        <span class="badge">Grupo</span>
                    </div>
                    <div class="conversation-preview">${(group.members || []).length} membros</div>
                </div>
                <div class="conversation-meta">
                    <span class="conversation-time"></span>
                    <span class="unread-badge" style="display: none;"></span>
                </div>
            `;
        } else {
            const avatarEl = item.querySelector('.group-avatar');
            const nameEl = item.querySelector('.conversation-name');
            const previewEl = item.querySelector('.conversation-preview');
            if (avatarEl) avatarEl.innerHTML = avatarContent;
            if (nameEl) nameEl.innerHTML = `${escapeHtml(groupName)} <span class="badge">Grupo</span>`;
            if (previewEl && !previewEl.dataset.hasLastMessage) {
                previewEl.textContent = `${(group.members || []).length} membros`;
            }
        }

        if (isNew) {
            subscribeConversationMeta('groups', groupId);
            if (groupListeners[groupId]) groupListeners[groupId]();
            groupListeners[groupId] = db.collection('groups').doc(groupId).onSnapshot((doc) => {
                if (doc.exists) {
                    const data = { id: doc.id, ...doc.data() };
                    if (!(data.members || []).includes(currentUser.email.toLowerCase())) {
                        const groupItem = conversationList.querySelector(`.conversation-item[data-id="${CSS.escape(doc.id)}"]`);
                        if (groupItem) groupItem.remove();
                        if (groupListeners[doc.id]) {
                            groupListeners[doc.id]();
                            delete groupListeners[doc.id];
                        }
                        return;
                    }
                    renderGroup(data);
                    if (currentChatId === doc.id && currentChatType === 'group') {
                        chatName.textContent = data.name || 'Grupo';
                        chatStatus.textContent = `${(data.members || []).length} participantes`;
                    }
                } else {
                    const groupItem = conversationList.querySelector(`.conversation-item[data-id="${CSS.escape(doc.id)}"]`);
                    if (groupItem) groupItem.remove();
                    if (groupListeners[doc.id]) {
                        groupListeners[doc.id]();
                        delete groupListeners[doc.id];
                    }
                }
            });
        }
    }

    function checkEmptyState() {
        setTimeout(() => {
            const hasItems = conversationList.querySelectorAll('.conversation-item').length > 0;
            const emptyEl = conversationList.querySelector('.empty-state');
            if (!hasItems) {
                if (!emptyEl) {
                    conversationList.innerHTML = `
                        <div class="empty-state">
                            <i class="bi bi-chat-dots"></i>
                            <h3>Nenhuma conversa</h3>
                            <p>Adicione contatos ou crie um grupo para começar a conversar</p>
                        </div>
                    `;
                }
            } else if (emptyEl) {
                emptyEl.remove();
            }
        }, 120);
    }

    async function loadConversations() {
        if (!conversationList || !currentUser) return;

        if (unsubscribeUsersDoc) unsubscribeUsersDoc();
        if (unsubscribeGroupsQuery) unsubscribeGroupsQuery();
        if (unsubscribeChatsQuery) unsubscribeChatsQuery();

        if (!conversationsLoaded) {
            conversationList.innerHTML = '<div class="loading-state"><div class="spinner"></div><p>Carregando conversas...</p></div>';
        }

        const userEmail = currentUser.email.toLowerCase();
        let currentContactEmails = new Set(Object.keys(contactPresenceListeners));

        unsubscribeUsersDoc = db.collection('users').doc(userEmail).onSnapshot(async (userDoc) => {
            if (!userDoc.exists) return;
            const userData = { email: userDoc.id, ...userDoc.data() };
            currentUserData = userData;
            userCache.set(userEmail, userData);
            updateHeaderAndSettingsProfile(userData);

            const blockedSet = new Set(userData.blocked || []);
            const newContactEmails = new Set(
                (userData.contacts || []).map((e) => e.toLowerCase()).filter((e) => !blockedSet.has(e))
            );

            for (const email of newContactEmails) {
                if (!currentContactEmails.has(email)) {
                    const contactData = await getCachedUserData(email);
                    if (contactData) renderContact(contactData);
                }
            }

            for (const email of currentContactEmails) {
                if (!newContactEmails.has(email)) {
                    removeContact(email);
                }
            }

            currentContactEmails = newContactEmails;
            const loadingEl = conversationList.querySelector('.loading-state');
            if (loadingEl) loadingEl.remove();
            checkEmptyState();
        });

        unsubscribeChatsQuery = db.collection('chats')
            .where('participants', 'array-contains', userEmail)
            .onSnapshot(async (snapshot) => {
                const loadingEl = conversationList.querySelector('.loading-state');
                if (loadingEl) loadingEl.remove();

                const blockedSet = new Set(currentUserData?.blocked || []);
                for (const change of snapshot.docChanges()) {
                    if (change.type === 'added' || change.type === 'modified') {
                        const data = change.doc.data() || {};
                        const participants = (data.participants || []).map((p) => p.toLowerCase());
                        const partnerEmail = participants.find((p) => p !== userEmail);
                        if (partnerEmail && !blockedSet.has(partnerEmail)) {
                            const chatId = getChatId(userEmail, partnerEmail);
                            const existingItem = conversationList.querySelector(`.conversation-item[data-id="${CSS.escape(chatId)}"]`);
                            if (!existingItem) {
                                const contactData = await getCachedUserData(partnerEmail);
                                if (contactData) renderContact(contactData);
                            }
                        }
                    }
                }
                checkEmptyState();
            });

        unsubscribeGroupsQuery = db.collection('groups')
            .where('members', 'array-contains', userEmail)
            .onSnapshot((snapshot) => {
                const loadingEl = conversationList.querySelector('.loading-state');
                if (loadingEl) loadingEl.remove();

                snapshot.docChanges().forEach((change) => {
                    const group = { id: change.doc.id, ...change.doc.data() };
                    if (change.type === 'added' || change.type === 'modified') {
                        renderGroup(group);
                    } else if (change.type === 'removed') {
                        const item = conversationList.querySelector(`.conversation-item[data-id="${CSS.escape(group.id)}"]`);
                        if (item) item.remove();
                        if (groupListeners[group.id]) {
                            groupListeners[group.id]();
                            delete groupListeners[group.id];
                        }
                    }
                });
                checkEmptyState();
            });

        if (!conversationsLoaded) {
            conversationsLoaded = true;
            window.dispatchEvent(new CustomEvent('conversations-loaded'));
        }
    }

    // ============================================================================
    // ABRIR CHAT / GRUPO + TYPING + PRESENÇA
    // ============================================================================

    function resetActiveChatListeners() {
        if (unsubscribeFromMessages) { unsubscribeFromMessages(); unsubscribeFromMessages = null; }
        if (unsubscribeFromPresence) { unsubscribeFromPresence(); unsubscribeFromPresence = null; }
        if (unsubscribeFromTyping) { unsubscribeFromTyping(); unsubscribeFromTyping = null; }
        if (chatMessages._scrollHandler) {
            chatMessages.removeEventListener('scroll', chatMessages._scrollHandler);
            chatMessages._scrollHandler = null;
        }
        if (typingIndicator) typingIndicator.classList.remove('show');
        clearTypingStatus();
        closeChatSearchBar();
    }

    async function startChat(partnerEmail, partnerName) {
        resetActiveChatListeners();

        currentChatPartnerEmail = partnerEmail.toLowerCase();
        currentChatId = getChatId(currentUser.email, currentChatPartnerEmail);
        currentChatType = 'chat';

        chatAvatar.classList.remove('group-avatar');
        chatName.textContent = partnerName || currentChatPartnerEmail;

        const contactData = await getCachedUserData(currentChatPartnerEmail);
        if (contactData?.name) {
            chatName.textContent = contactData.name;
        }
        chatAvatar.innerHTML = renderAvatarHTML(contactData?.photoURL, currentChatPartnerEmail, chatName.textContent);

        unsubscribeFromPresence = db.collection('users').doc(currentChatPartnerEmail).onSnapshot((doc) => {
            const data = doc.data();
            if (data) userCache.set(currentChatPartnerEmail, { email: doc.id, ...data });

            const presence = getPresenceState(data);
            if (presence.isOnline) {
                chatStatus.textContent = 'online';
                chatStatus.classList.add('online');
                onlineIndicator.style.display = 'block';
            } else {
                chatStatus.textContent = presence.label;
                chatStatus.classList.remove('online');
                onlineIndicator.style.display = 'none';
            }
        });

        subscribeTypingIndicator('chats', currentChatId);

        welcomeScreen.style.display = 'none';
        chatContainer.style.display = 'flex';
        toggleMobileView(true);
        loadMessages('chats');
        clearAttachmentPreview();
        updateChatMenuLabels();
    }

    async function startGroupChat(groupId, groupName) {
        resetActiveChatListeners();

        currentChatPartnerEmail = null;
        currentChatId = groupId;
        currentChatType = 'group';

        chatAvatar.classList.add('group-avatar');
        chatName.textContent = groupName || 'Grupo';
        chatAvatar.innerHTML = getCachedAvatar(null, groupName);
        chatStatus.textContent = 'Grupo';
        chatStatus.classList.remove('online');
        onlineIndicator.style.display = 'none';

        db.collection('groups').doc(groupId).get().then((doc) => {
            if (doc.exists && currentChatId === groupId) {
                const g = doc.data();
                chatName.textContent = g.name || groupName;
                chatStatus.textContent = `${(g.members || []).length} participantes`;
                if (g.photoURL) {
                    chatAvatar.innerHTML = renderAvatarHTML(g.photoURL, null, g.name);
                }
            }
        }).catch(() => {});

        subscribeTypingIndicator('groups', groupId);

        welcomeScreen.style.display = 'none';
        chatContainer.style.display = 'flex';
        toggleMobileView(true);
        loadMessages('groups');
        clearAttachmentPreview();
        updateChatMenuLabels();
    }

    let activeChatClearedAtMs = 0;

    function applySharedClearToOpenChat(newClearedMs) {
        if (!newClearedMs || newClearedMs <= activeChatClearedAtMs) return;
        activeChatClearedAtMs = newClearedMs;
        if (!chatMessages) return;

        chatMessages.querySelectorAll('.message').forEach((el) => {
            const ts = parseInt(el.dataset.ts || '0', 10);
            if (!ts || ts <= newClearedMs) {
                el.remove();
            }
        });
        if (chatMessages.querySelectorAll('.message').length === 0) {
            chatMessages.querySelectorAll('.date-separator').forEach((sep) => sep.remove());
            showEmptyMessagesState();
        }
    }

    function subscribeTypingIndicator(collectionName, docId) {
        if (!typingIndicator || !currentUser) return;
        const myKey = sanitizeFieldKey(currentUser.email.toLowerCase());
        activeChatClearedAtMs = 0;

        unsubscribeFromTyping = db.collection(collectionName).doc(docId).onSnapshot((doc) => {
            if (!doc.exists || currentChatId !== docId) return;
            const data = doc.data() || {};

            const remoteClearedMs = parseClearedAtMs(data, myKey);
            if (remoteClearedMs > activeChatClearedAtMs) {
                applySharedClearToOpenChat(remoteClearedMs);
            }

            const typingMap = data.typing || {};
            const now = Date.now();
            const activeTypers = Object.entries(typingMap)
                .filter(([key, val]) => key !== myKey && val && val.active && (now - (val.ts || 0) < 6000))
                .map(([, val]) => val.name || 'Alguém');

            if (activeTypers.length > 0) {
                if (typingText) {
                    typingText.textContent = currentChatType === 'group'
                        ? `${activeTypers[0]} está digitando`
                        : 'digitando';
                }
                typingIndicator.classList.add('show');
            } else {
                typingIndicator.classList.remove('show');
            }
        }, () => {});
    }

    function setTypingStatus(isTyping) {
        if (!currentChatId || !currentUser) return;
        const collectionName = currentChatType === 'chat' ? 'chats' : 'groups';
        const myKey = sanitizeFieldKey(currentUser.email.toLowerCase());
        const myName = currentUserData?.name || currentUser.displayName || currentUser.email.split('@')[0];

        db.collection(collectionName).doc(currentChatId).set({
            typing: {
                [myKey]: {
                    active: isTyping,
                    name: myName,
                    ts: Date.now()
                }
            }
        }, { merge: true }).catch(() => {});
    }

    function clearTypingStatus() {
        clearTimeout(typingTimeout);
        if (isTypingSent) {
            isTypingSent = false;
            setTypingStatus(false);
        }
    }

    // ============================================================================
    // MENSAGENS (TEMPO REAL, PAGINAÇÃO, EDIÇÃO, EXCLUSÃO, READ RECEIPTS)
    // ============================================================================

    async function loadMessages(collectionName) {
        const chatIdAtStart = currentChatId;
        chatMessages.innerHTML = '<div class="loading-state"><div class="spinner"></div></div>';

        const myKey = sanitizeFieldKey(currentUser.email.toLowerCase());
        try {
            const parentDoc = await db.collection(collectionName).doc(chatIdAtStart).get();
            if (parentDoc.exists) {
                const fetchedClearedMs = parseClearedAtMs(parentDoc.data(), myKey);
                if (fetchedClearedMs > activeChatClearedAtMs) {
                    activeChatClearedAtMs = fetchedClearedMs;
                }
            }
        } catch (e) { /* ignore */ }

        if (currentChatId !== chatIdAtStart) return;

        const isAfterClearedAt = (msg, docCreateTime = null) => {
            if (!activeChatClearedAtMs) return true;
            return getMessageTimestampMs(msg, docCreateTime) > activeChatClearedAtMs;
        };

        const insertMessageInOrder = (el, msgTs) => {
            const existingMsgs = chatMessages.querySelectorAll('.message[data-ts]');
            for (const existing of existingMsgs) {
                const existingTs = parseInt(existing.dataset.ts || '0', 10);
                if (existingTs > msgTs) {
                    chatMessages.insertBefore(el, existing);
                    return;
                }
            }
            chatMessages.appendChild(el);
        };

        let oldestDoc = null;
        let isLoadingOlder = false;
        let hasMore = true;
        let initialSnapshotDone = false;

        const loadOlderMessages = async () => {
            if (isLoadingOlder || !hasMore || !oldestDoc || currentChatId !== chatIdAtStart) return;
            isLoadingOlder = true;

            try {
                const snapshot = await db.collection(collectionName)
                    .doc(chatIdAtStart)
                    .collection('messages')
                    .orderBy('createdAt', 'desc')
                    .startAfter(oldestDoc)
                    .limit(MESSAGES_BATCH_SIZE)
                    .get();

                if (currentChatId !== chatIdAtStart) return;
                if (snapshot.empty) {
                    hasMore = false;
                    return;
                }

                oldestDoc = snapshot.docs[snapshot.docs.length - 1];
                if (snapshot.size < MESSAGES_BATCH_SIZE) hasMore = false;

                const olderMessages = [];
                snapshot.forEach((doc) => {
                    const raw = doc.data() || {};
                    const msgTs = getMessageTimestampMs(raw, doc.createTime);
                    const createdAt = new Date(msgTs);
                    const msgObj = { id: doc.id, ...raw, createdAt, _ts: msgTs };
                    if (isAfterClearedAt(msgObj, doc.createTime)) {
                        olderMessages.push(msgObj);
                    }
                });
                olderMessages.sort((a, b) => a._ts - b._ts || a.id.localeCompare(b.id));

                const prevScrollHeight = chatMessages.scrollHeight;
                const prevScrollTop = chatMessages.scrollTop;

                const fragment = document.createDocumentFragment();
                olderMessages.forEach((msg) => {
                    if (!chatMessages.querySelector(`.message[data-id="${CSS.escape(msg.id)}"]`)) {
                        const el = renderMessage(msg, msg.id, collectionName, true);
                        if (el) fragment.appendChild(el);
                    }
                });

                chatMessages.prepend(fragment);
                lazyLoadImages(chatMessages);

                const newScrollHeight = chatMessages.scrollHeight;
                chatMessages.scrollTop = prevScrollTop + (newScrollHeight - prevScrollHeight);
            } catch (e) {
                console.error('Erro ao carregar mensagens antigas:', e);
            } finally {
                isLoadingOlder = false;
            }
        };

        const scrollHandler = throttle(() => {
            if (chatMessages.scrollTop < 250 && hasMore && !isLoadingOlder) {
                loadOlderMessages();
            }
        }, 200);

        chatMessages.addEventListener('scroll', scrollHandler);
        chatMessages._scrollHandler = scrollHandler;

        unsubscribeFromMessages = db.collection(collectionName)
            .doc(chatIdAtStart)
            .collection('messages')
            .orderBy('createdAt', 'desc')
            .limit(MESSAGES_BATCH_SIZE)
            .onSnapshot((snapshot) => {
                if (currentChatId !== chatIdAtStart) return;

                const loadingEl = chatMessages.querySelector('.loading-state');
                if (loadingEl) loadingEl.remove();

                if (!initialSnapshotDone) {
                    initialSnapshotDone = true;
                    if (snapshot.empty) {
                        hasMore = false;
                        showEmptyMessagesState();
                        return;
                    }

                    oldestDoc = snapshot.docs[snapshot.docs.length - 1];
                    if (snapshot.size < MESSAGES_BATCH_SIZE) hasMore = false;

                    const initialMessages = [];
                    snapshot.forEach((doc) => {
                        const raw = doc.data() || {};
                        const msgTs = getMessageTimestampMs(raw, doc.createTime);
                        const createdAt = new Date(msgTs);
                        const msgObj = { id: doc.id, ...raw, createdAt, _ts: msgTs };
                        if (isAfterClearedAt(msgObj, doc.createTime)) {
                            initialMessages.push(msgObj);
                        }
                    });
                    if (initialMessages.length === 0) {
                        hasMore = false;
                        showEmptyMessagesState();
                        return;
                    }
                    initialMessages.sort((a, b) => a._ts - b._ts || a.id.localeCompare(b.id));

                    const fragment = document.createDocumentFragment();
                    let lastDateKey = '';
                    initialMessages.forEach((msg) => {
                        const msgDate = msg.createdAt instanceof Date ? msg.createdAt : new Date(msg.createdAt);
                        const dateKey = Number.isNaN(msgDate.getTime()) ? '' : msgDate.toDateString();
                        if (dateKey && dateKey !== lastDateKey) {
                            lastDateKey = dateKey;
                            fragment.appendChild(createDateSeparator(msgDate));
                        }
                        const el = renderMessage(msg, msg.id, collectionName, true);
                        if (el) fragment.appendChild(el);
                        markMessageAsReadIfNeeded(collectionName, chatIdAtStart, msg);
                    });

                    chatMessages.appendChild(fragment);
                    lazyLoadImages(chatMessages);
                    chatMessages.scrollTop = chatMessages.scrollHeight;
                    return;
                }

                // Atualizações incrementais em tempo real (added, modified, removed)
                const changes = snapshot.docChanges().map((change) => {
                    const raw = change.doc.data() || {};
                    const msgTs = getMessageTimestampMs(raw, change.doc.createTime);
                    return {
                        change,
                        messageId: change.doc.id,
                        msgTs,
                        message: { id: change.doc.id, ...raw, createdAt: new Date(msgTs), _ts: msgTs }
                    };
                });

                // Sort added changes chronologically so batch arrivals never invert order
                changes.sort((a, b) => a.msgTs - b.msgTs || a.messageId.localeCompare(b.messageId));

                changes.forEach(({ change, messageId, msgTs, message }) => {
                    if (change.type === 'added') {
                        if (!isAfterClearedAt(message, change.doc.createTime)) return;
                        const emptyEl = chatMessages.querySelector('.message-empty-state');
                        if (emptyEl) emptyEl.remove();

                        if (!chatMessages.querySelector(`.message[data-id="${CSS.escape(messageId)}"]`)) {
                            const tempMatch = message.clientMsgId
                                ? chatMessages.querySelector(`.message[data-client-msg-id="${CSS.escape(message.clientMsgId)}"]`)
                                : null;
                            const wasNearBottom = chatMessages.scrollHeight - chatMessages.scrollTop - chatMessages.clientHeight < 120;
                            const el = renderMessage(message, messageId, collectionName, true);
                            if (el) {
                                if (tempMatch) {
                                    tempMatch.replaceWith(el);
                                } else {
                                    insertMessageInOrder(el, msgTs);
                                    if (wasNearBottom || (message.senderEmail || '').toLowerCase() === currentUser.email.toLowerCase()) {
                                        smoothScrollToBottom(chatMessages, 180);
                                    }
                                }
                                lazyLoadImages(el);
                            }
                            markMessageAsReadIfNeeded(collectionName, chatIdAtStart, message);
                        }
                    } else if (change.type === 'modified') {
                        const existing = chatMessages.querySelector(`.message[data-id="${CSS.escape(messageId)}"]`);
                        if (existing) {
                            const updatedEl = renderMessage(message, messageId, collectionName, true);
                            if (updatedEl) {
                                existing.replaceWith(updatedEl);
                                lazyLoadImages(updatedEl);
                            }
                        }
                        markMessageAsReadIfNeeded(collectionName, chatIdAtStart, message);
                    } else if (change.type === 'removed') {
                        const existing = chatMessages.querySelector(`.message[data-id="${CSS.escape(messageId)}"]`);
                        if (existing) existing.remove();
                        if (chatMessages.querySelectorAll('.message').length === 0) {
                            showEmptyMessagesState();
                        }
                    }
                });
            }, (error) => {
                console.error('Erro no listener de mensagens:', error);
                const loadingEl = chatMessages.querySelector('.loading-state');
                if (loadingEl) loadingEl.remove();
            });
    }

    function createDateSeparator(date) {
        const sep = document.createElement('div');
        sep.className = 'date-separator';
        sep.innerHTML = `<span>${escapeHtml(formatDateLabel(date))}</span>`;
        return sep;
    }

    function showEmptyMessagesState() {
        if (!chatMessages.querySelector('.message-empty-state')) {
            const empty = document.createElement('div');
            empty.className = 'message-empty-state';
            empty.textContent = 'Nenhuma mensagem ainda. Envie a primeira mensagem!';
            chatMessages.appendChild(empty);
        }
    }

    function markMessageAsReadIfNeeded(collectionName, chatId, msg) {
        if (!currentUser || !msg || msg.optimistic) return;
        if (document.visibilityState !== 'visible' || !document.hasFocus()) return;
        const myEmail = currentUser.email.toLowerCase();
        if (msg.senderEmail?.toLowerCase() === myEmail) return;
        const readBy = Array.isArray(msg.readBy) ? msg.readBy.map((e) => e.toLowerCase()) : [];
        if (readBy.includes(myEmail)) return;

        const el = chatMessages?.querySelector(`.message[data-id="${CSS.escape(msg.id)}"]`);
        if (el) delete el.dataset.unread;

        db.collection(collectionName)
            .doc(chatId)
            .collection('messages')
            .doc(msg.id)
            .update({
                readBy: firebase.firestore.FieldValue.arrayUnion(myEmail)
            })
            .catch(() => {});
    }

    function markOpenChatAsRead() {
        if (!currentUser || !currentChatId || !chatMessages) return;
        if (document.visibilityState !== 'visible' || !document.hasFocus()) return;
        const collectionName = currentChatType === 'chat' ? 'chats' : 'groups';
        const myEmail = currentUser.email.toLowerCase();
        const unreadEls = chatMessages.querySelectorAll('.message.received[data-unread="1"]');
        unreadEls.forEach((el) => {
            const msgId = el.dataset.id;
            if (!msgId || msgId.startsWith('temp_')) return;
            delete el.dataset.unread;
            db.collection(collectionName)
                .doc(currentChatId)
                .collection('messages')
                .doc(msgId)
                .update({
                    readBy: firebase.firestore.FieldValue.arrayUnion(myEmail)
                })
                .catch(() => {});
        });
    }

    window.addEventListener('focus', markOpenChatAsRead);
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
            markOpenChatAsRead();
        }
    });

    function renderMessage(message, messageId, collectionName, returnElementOnly = false) {
        const myEmail = currentUser.email.toLowerCase();
        const isSent = (message.senderEmail || '').toLowerCase() === myEmail;
        const messageEl = document.createElement('div');
        messageEl.className = `message ${isSent ? 'sent' : 'received'}`;
        if (message.optimistic) messageEl.classList.add('message-optimistic');
        messageEl.dataset.id = messageId;
        messageEl.dataset.ts = String(message._ts || getMessageTimestampMs(message));
        if (message.clientMsgId) messageEl.dataset.clientMsgId = message.clientMsgId;
        if (!isSent) {
            const readBy = Array.isArray(message.readBy) ? message.readBy.map((e) => e.toLowerCase()) : [];
            if (!readBy.includes(myEmail)) {
                messageEl.dataset.unread = '1';
            }
        }

        let contentHTML = '';

        if (message.replyTo) {
            contentHTML += `
                <div class="quoted-message">
                    <div class="quoted-sender">${escapeHtml(message.replyTo.senderName || 'Mensagem')}</div>
                    <div class="quoted-text">${escapeHtml(message.replyTo.text || '')}</div>
                </div>
            `;
        }

        const mediaUrl = sanitizeUrl(message.text);

        if (message.type === 'image') {
            if (message.optimistic && !mediaUrl) {
                contentHTML += `<div class="message-text"><i class="bi bi-hourglass-split"></i> Enviando imagem...</div>`;
            } else {
                const filename = extractFilenameFromUrl(mediaUrl, message.description, 'imagem', message.fileName);
                contentHTML += `<img data-src="${escapeHtml(mediaUrl)}" alt="Imagem" class="message-image lazy" data-image-url="${escapeHtml(mediaUrl)}" data-filename="${escapeHtml(filename)}">`;
            }
        } else if (message.type === 'video') {
            if (message.optimistic && !mediaUrl) {
                contentHTML += `<div class="message-text"><i class="bi bi-hourglass-split"></i> Enviando vídeo...</div>`;
            } else {
                contentHTML += `<video src="${escapeHtml(mediaUrl)}" controls preload="metadata"></video>`;
            }
        } else if (message.type === 'audio') {
            if (message.optimistic && !mediaUrl) {
                contentHTML += `<div class="message-text"><i class="bi bi-hourglass-split"></i> Enviando áudio...</div>`;
            } else {
                contentHTML += `<div class="audio-player-wrapper"><audio src="${escapeHtml(mediaUrl)}" controls preload="metadata"></audio></div>`;
            }
        } else if (message.type && message.type !== 'text') {
            if (message.optimistic && !mediaUrl) {
                contentHTML += `<div class="message-text"><i class="bi bi-hourglass-split"></i> Enviando arquivo...</div>`;
            } else {
                const filename = message.fileName || extractFilenameFromUrl(mediaUrl, null, 'arquivo', message.fileName);
                const displayName = escapeHtml(filename);
                const buttonLabel = isMobileDevice() ? 'Abrir' : 'Baixar';
                contentHTML += `
                    <div class="file-attachment">
                        <div class="file-icon"><i class="bi bi-file-earmark"></i></div>
                        <div class="file-info">
                            <div class="file-name">${displayName}</div>
                            <button type="button" class="download-link" data-file-url="${escapeHtml(mediaUrl)}" data-filename="${escapeHtml(filename)}">
                                <i class="bi bi-download"></i> ${buttonLabel}
                            </button>
                        </div>
                    </div>
                `;
            }
        } else {
            contentHTML += `<div class="message-text">${linkifyText(message.text || '')}</div>`;
        }

        if (message.description && message.type !== 'text') {
            contentHTML += `<div class="message-caption" style="margin-top: 4px; font-size: 13px;">${linkifyText(message.description)}</div>`;
        }

        const senderHTML = !isSent && currentChatType === 'group'
            ? `<div class="sender">${escapeHtml(message.senderName || 'Desconhecido')}</div>`
            : '';

        const editedBadge = message.edited ? '<span class="edited-badge">editada</span>' : '';

        let statusHTML = '';
        if (isSent) {
            if (message.optimistic) {
                statusHTML = '<i class="bi bi-clock message-status" style="font-size: 12px;"></i>';
            } else {
                const readBy = Array.isArray(message.readBy) ? message.readBy : [];
                const isRead = readBy.some((e) => e.toLowerCase() !== myEmail);
                statusHTML = isRead
                    ? '<i class="bi bi-check2-all message-status read"></i>'
                    : '<i class="bi bi-check2-all message-status"></i>';
            }
        }

        messageEl.innerHTML = `
            ${senderHTML}
            ${contentHTML}
            <div class="message-footer">
                ${editedBadge}
                <span class="message-time">${formatTime(message.createdAt)}</span>
                ${statusHTML}
            </div>
        `;

        if (!message.optimistic) {
            const openOptions = () => openMessageOptions(message, messageId, collectionName);
            messageEl.addEventListener('dblclick', openOptions);
            messageEl.addEventListener('contextmenu', (e) => {
                e.preventDefault();
                openOptions();
            });

            let pressTimer;
            messageEl.addEventListener('touchstart', (e) => {
                if (e.touches.length === 1) {
                    pressTimer = setTimeout(() => openOptions(), 500);
                }
            }, { passive: true });
            messageEl.addEventListener('touchend', () => clearTimeout(pressTimer));
            messageEl.addEventListener('touchmove', () => clearTimeout(pressTimer));
        }

        messageEl.querySelectorAll('.message-image').forEach((img) => {
            img.style.cursor = 'pointer';
            img.addEventListener('click', (e) => {
                e.stopPropagation();
                openImageViewer(img.dataset.imageUrl, img.dataset.filename);
            });
            img.addEventListener('error', () => {
                const fallback = document.createElement('div');
                fallback.className = 'image-error-fallback';
                fallback.innerHTML = '<i class="bi bi-image-alt"></i> Não foi possível carregar a imagem';
                img.replaceWith(fallback);
            });
        });

        messageEl.querySelectorAll('.download-link').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                downloadFile(btn.dataset.fileUrl, btn.dataset.filename);
            });
        });

        if (returnElementOnly) return messageEl;
        chatMessages.appendChild(messageEl);
        return messageEl;
    }

    function lazyLoadImages(container) {
        const lazyImages = container.querySelectorAll('img.lazy[data-src]');
        if (!lazyImages.length) return;

        const loadImg = (img) => {
            if (!img.dataset.src) return;
            img.src = img.dataset.src;
            img.removeAttribute('data-src');
            img.onload = () => img.classList.add('loaded');
            if (img.complete) img.classList.add('loaded');
        };

        if (!('IntersectionObserver' in window)) {
            lazyImages.forEach(loadImg);
            return;
        }

        const observer = new IntersectionObserver((entries, obs) => {
            entries.forEach((entry) => {
                if (entry.isIntersecting) {
                    loadImg(entry.target);
                    obs.unobserve(entry.target);
                }
            });
        }, { rootMargin: '200px' });

        lazyImages.forEach((img) => observer.observe(img));
    }

    function smoothScrollToBottom(element, duration = 220) {
        const start = element.scrollTop;
        const end = element.scrollHeight - element.clientHeight;
        const change = end - start;
        if (Math.abs(change) < 4) {
            element.scrollTop = end;
            return;
        }
        const startTime = performance.now();

        function animate(now) {
            const elapsed = now - startTime;
            const p = Math.min(elapsed / duration, 1);
            const ease = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
            element.scrollTop = start + change * ease;
            if (p < 1) requestAnimationFrame(animate);
        }

        requestAnimationFrame(animate);
    }

    // ============================================================================
    // OPÇÕES DE MENSAGEM (RESPONDER, COPIAR, EDITAR, EXCLUIR)
    // ============================================================================

    function openMessageOptions(message, messageId, collectionName) {
        selectedMessageData = message;
        selectedMessageDocRef = db.collection(collectionName).doc(currentChatId).collection('messages').doc(messageId);
        selectedMessageText = message.text || '';

        const isSent = (message.senderEmail || '').toLowerCase() === currentUser.email.toLowerCase();
        const optEdit = document.getElementById('opt-edit');
        const optDelete = document.getElementById('opt-delete');
        const optCopy = document.getElementById('opt-copy');

        if (optEdit) optEdit.style.display = isSent && message.type === 'text' ? 'flex' : 'none';
        if (optDelete) optDelete.style.display = isSent ? 'flex' : 'none';
        if (optCopy) optCopy.style.display = message.type === 'text' ? 'flex' : 'none';

        if (modalMessageOptions) modalMessageOptions.classList.add('show');
    }

    document.getElementById('opt-reply')?.addEventListener('click', () => {
        const data = selectedMessageData;
        closeAllModals();
        if (data) setReplyTo(data);
    });

    document.getElementById('opt-copy')?.addEventListener('click', async () => {
        const text = selectedMessageText;
        closeAllModals();
        try {
            await navigator.clipboard.writeText(text);
            showToast('Texto copiado');
        } catch (e) {
            showToast('Não foi possível copiar', 'error');
        }
    });

    document.getElementById('opt-edit')?.addEventListener('click', () => {
        closeAllModals();
        const editInput = document.getElementById('edit-message-text');
        if (modalEditMessage && editInput) {
            editInput.value = selectedMessageText;
            modalEditMessage.classList.add('show');
            setTimeout(() => editInput.focus(), 50);
        }
    });

    document.getElementById('opt-delete')?.addEventListener('click', async () => {
        const ref = selectedMessageDocRef;
        closeAllModals();
        if (!ref) return;
        if (confirm('Tem certeza que deseja excluir esta mensagem?')) {
            try {
                await ref.delete();
                showToast('Mensagem excluída');
            } catch (e) {
                showToast('Erro ao excluir mensagem', 'error');
            }
        }
    });

    document.getElementById('close-message-options')?.addEventListener('click', closeAllModals);
    document.getElementById('close-edit-message')?.addEventListener('click', closeAllModals);
    document.getElementById('cancel-edit-message')?.addEventListener('click', closeAllModals);

    document.getElementById('save-edit-message')?.addEventListener('click', async () => {
        const editInput = document.getElementById('edit-message-text');
        const newText = editInput ? editInput.value.trim() : '';
        if (!newText) {
            showToast('A mensagem não pode estar vazia', 'error');
            return;
        }
        try {
            await selectedMessageDocRef.update({
                text: newText,
                edited: true,
                updatedAt: firebase.firestore.FieldValue.serverTimestamp()
            });
            showToast('Mensagem editada');
            closeAllModals();
        } catch (e) {
            showToast('Erro ao editar mensagem', 'error');
        }
    });

    function setReplyTo(message) {
        replyToMessage = message;
        let replyText = message.text || '';
        if (message.type !== 'text') {
            const label = message.type.charAt(0).toUpperCase() + message.type.slice(1);
            replyText = message.description ? `[${label}] ${message.description}` : `[${label}]`;
        }
        const myEmail = currentUser.email.toLowerCase();
        const senderName = (message.senderEmail || '').toLowerCase() === myEmail
            ? 'Você'
            : (message.senderName || message.senderEmail);

        document.getElementById('reply-to-name').textContent = senderName;
        document.getElementById('reply-to-text').textContent = replyText.substring(0, 120);
        replyPreview.classList.add('show');
        messageInput?.focus();
    }

    document.getElementById('btn-cancel-reply')?.addEventListener('click', () => {
        replyToMessage = null;
        replyPreview.classList.remove('show');
    });

    // ============================================================================
    // COMPRESSÃO, UPLOAD E ENVIO DE MENSAGENS
    // ============================================================================

    async function compressImage(file, maxWidth = 1280, quality = 0.82) {
        return new Promise((resolve) => {
            if (!file.type.startsWith('image/') || file.type === 'image/gif') {
                resolve(file);
                return;
            }
            const reader = new FileReader();
            reader.onload = (event) => {
                const img = new Image();
                img.onload = () => {
                    const canvas = document.createElement('canvas');
                    let { width, height } = img;
                    if (width > maxWidth) {
                        height = Math.round((height * maxWidth) / width);
                        width = maxWidth;
                    }
                    canvas.width = width;
                    canvas.height = height;
                    canvas.getContext('2d').drawImage(img, 0, 0, width, height);
                    canvas.toBlob((blob) => {
                        if (!blob) { resolve(file); return; }
                        resolve(new File([blob], file.name.replace(/\.[^.]+$/, '.jpg'), {
                            type: 'image/jpeg',
                            lastModified: Date.now()
                        }));
                    }, 'image/jpeg', quality);
                };
                img.onerror = () => resolve(file);
                img.src = event.target.result;
            };
            reader.onerror = () => resolve(file);
            reader.readAsDataURL(file);
        });
    }

    function displayAttachmentPreview(file, type) {
        if (file.size > MAX_FILE_SIZE_BYTES) {
            showToast(`Arquivo excede o limite de ${MAX_FILE_SIZE_BYTES / (1024 * 1024)} MB`, 'error');
            return;
        }
        attachmentFile = file;
        attachmentType = type;

        const icons = { audio: '🎙️', image: '🖼️', video: '🎬' };
        document.getElementById('attachment-icon').textContent = icons[type] || '📎';
        document.getElementById('attachment-name').textContent = type === 'audio' ? 'Gravação de áudio' : file.name;
        document.getElementById('attachment-size').textContent = `${Math.max(1, Math.round(file.size / 1024))} KB`;

        attachmentPreview.classList.add('show');
        if (messageInput) messageInput.placeholder = 'Adicione uma legenda...';
    }

    function clearAttachmentPreview() {
        attachmentFile = null;
        attachmentType = null;
        if (attachmentPreview) attachmentPreview.classList.remove('show');
        if (messageInput) messageInput.placeholder = 'Digite uma mensagem';
        if (uploadProgress) {
            uploadProgress.style.display = 'none';
            uploadProgress.value = 0;
        }
        if (audioStream) {
            audioStream.getTracks().forEach((t) => t.stop());
            audioStream = null;
        }
        if (btnRecord) {
            btnRecord.classList.remove('recording');
            btnRecord.innerHTML = '<i class="bi bi-mic-fill"></i>';
        }
    }

    document.getElementById('btn-remove-attachment')?.addEventListener('click', clearAttachmentPreview);

    const btnAttachment = document.getElementById('btn-attachment');
    const attachmentMenu = document.getElementById('attachment-menu');
    const fileUploadPhoto = document.getElementById('file-upload-photo');
    const fileUploadDoc = document.getElementById('file-upload-doc');

    btnAttachment?.addEventListener('click', (e) => {
        e.stopPropagation();
        attachmentMenu?.classList.toggle('show');
    });

    document.addEventListener('click', (e) => {
        if (attachmentMenu?.classList.contains('show')) {
            if (!btnAttachment.contains(e.target) && !attachmentMenu.contains(e.target)) {
                attachmentMenu.classList.remove('show');
            }
        }
    });

    document.getElementById('attach-photo')?.addEventListener('click', async () => {
        attachmentMenu?.classList.remove('show');
        if (window.isCapacitor && FilePicker) {
            await pickMediaNative();
        } else {
            fileUploadPhoto?.click();
        }
    });

    document.getElementById('attach-doc')?.addEventListener('click', async () => {
        attachmentMenu?.classList.remove('show');
        if (window.isCapacitor && FilePicker) {
            await pickFilesNative();
        } else {
            fileUploadDoc?.click();
        }
    });

    fileUploadPhoto?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        let processed = file;
        if (file.size > 1024 * 1024 && file.type.startsWith('image/')) {
            showToast('Otimizando imagem...', 'info');
            processed = await compressImage(file);
        }
        const type = getResourceType(processed.type) === 'video' ? 'video' : 'image';
        displayAttachmentPreview(processed, type);
        e.target.value = '';
    });

    fileUploadDoc?.addEventListener('change', (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const rType = getResourceType(file.type);
        const type = rType === 'raw' ? 'file' : rType;
        displayAttachmentPreview(file, type);
        e.target.value = '';
    });

    async function pickMediaNative() {
        try {
            const result = await FilePicker.pickImages({ limit: 1, readData: true });
            const file = result.files?.[0];
            if (!file) return;
            const blob = await fetch(`data:${file.mimeType};base64,${file.data}`).then((r) => r.blob());
            const nativeFile = new File([blob], file.name || `image_${Date.now()}.jpg`, { type: file.mimeType });
            displayAttachmentPreview(nativeFile, 'image');
        } catch (error) {
            if (error?.message !== 'pickImages canceled') {
                console.error('Erro ao selecionar mídia:', error);
            }
        }
    }

    async function pickFilesNative() {
        try {
            const result = await FilePicker.pickFiles({ limit: 1, readData: true });
            const file = result.files?.[0];
            if (!file) return;
            const blob = await fetch(`data:${file.mimeType};base64,${file.data}`).then((r) => r.blob());
            const nativeFile = new File([blob], file.name || `arquivo_${Date.now()}`, { type: file.mimeType });
            const rType = getResourceType(nativeFile.type);
            displayAttachmentPreview(nativeFile, rType === 'raw' ? 'file' : rType);
        } catch (error) {
            console.error('Erro ao selecionar arquivo:', error);
        }
    }

    // Gravação de áudio
    btnRecord?.addEventListener('click', () => {
        if (mediaRecorder && mediaRecorder.state === 'recording') {
            stopRecording(true);
        } else {
            startRecording();
        }
    });

    function startRecording() {
        if (!currentChatId) {
            showToast('Selecione uma conversa primeiro', 'error');
            return;
        }
        if (!navigator.mediaDevices?.getUserMedia) {
            showToast('Gravação de áudio não suportada neste navegador', 'error');
            return;
        }
        navigator.mediaDevices.getUserMedia({ audio: true })
            .then((stream) => {
                audioStream = stream;
                mediaRecorder = new MediaRecorder(stream);
                audioChunks = [];
                mediaRecorder.start();

                btnRecord.classList.add('recording');
                btnRecord.innerHTML = '<i class="bi bi-stop-fill"></i>';
                if (messageInput) messageInput.placeholder = '🎙️ Gravando... clique para parar';

                mediaRecorder.ondataavailable = (e) => {
                    if (e.data.size > 0) audioChunks.push(e.data);
                };
                mediaRecorder.onstop = () => {
                    if (audioStream) {
                        audioStream.getTracks().forEach((t) => t.stop());
                        audioStream = null;
                    }
                    if (audioChunks.length > 0) {
                        const audioBlob = new Blob(audioChunks, { type: 'audio/webm' });
                        const audioFile = new File([audioBlob], `audio_${Date.now()}.webm`, { type: 'audio/webm' });
                        displayAttachmentPreview(audioFile, 'audio');
                    }
                    audioChunks = [];
                };
            })
            .catch(() => {
                showToast('Permissão de microfone negada', 'error');
            });
    }

    function stopRecording(keepAudio) {
        if (mediaRecorder && mediaRecorder.state === 'recording') {
            if (!keepAudio) audioChunks = [];
            mediaRecorder.stop();
        }
        btnRecord?.classList.remove('recording');
        if (btnRecord) btnRecord.innerHTML = '<i class="bi bi-mic-fill"></i>';
    }

    function uploadFileViaWorker(file, type, text) {
        return new Promise((resolve, reject) => {
            if (window.Worker) {
                const worker = new Worker('worker.js');
                worker.onmessage = (e) => {
                    worker.terminate();
                    if (e.data?.success && e.data?.data?.secure_url) {
                        resolve(e.data.data);
                    } else {
                        reject(new Error(e.data?.error || 'Falha no upload'));
                    }
                };
                worker.onerror = (err) => {
                    worker.terminate();
                    reject(new Error(err?.message || 'Erro no worker de upload'));
                };
                worker.postMessage({ file, type, text });
            } else {
                const formData = new FormData();
                formData.append('file', file);
                formData.append('upload_preset', CLOUDINARY_UPLOAD_PRESET);
                formData.append('cloud_name', CLOUDINARY_CLOUD_NAME);

                fetch(`https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/${getResourceType(file.type)}/upload`, {
                    method: 'POST',
                    body: formData
                })
                    .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
                    .then(({ ok, d }) => {
                        if (!ok || d.error || !d.secure_url) {
                            reject(new Error(d?.error?.message || 'Falha no upload'));
                        } else {
                            resolve(d);
                        }
                    })
                    .catch(reject);
            }
        });
    }

    async function uploadAndSend(file, type, text) {
        const chatIdAtSend = currentChatId;
        const collectionName = currentChatType === 'chat' ? 'chats' : 'groups';
        const myEmail = currentUser.email.toLowerCase();
        const senderName = currentUserData?.name || currentUser.displayName || myEmail.split('@')[0];

        const clientTs = Date.now();
        const tempId = `temp_upload_${clientTs}_${Math.random().toString(16).slice(2)}`;
        const optimisticMessage = {
            id: tempId,
            clientMsgId: tempId,
            clientTs,
            text: '',
            type,
            senderEmail: myEmail,
            senderName,
            createdAt: new Date(clientTs),
            readBy: [myEmail],
            optimistic: true,
            fileName: file.name,
            description: text || null
        };

        const emptyEl = chatMessages.querySelector('.message-empty-state');
        if (emptyEl) emptyEl.remove();

        const messageEl = renderMessage(optimisticMessage, tempId, collectionName, true);
        if (messageEl) {
            chatMessages.appendChild(messageEl);
            smoothScrollToBottom(chatMessages, 180);
        }

        const pendingReply = replyToMessage;
        replyToMessage = null;
        replyPreview?.classList.remove('show');
        if (messageInput) {
            messageInput.value = '';
            messageInput.style.height = 'auto';
        }
        clearAttachmentPreview();

        if (uploadProgress) {
            uploadProgress.style.display = 'block';
            uploadProgress.value = 35;
        }
        btnSend.disabled = true;

        try {
            const data = await uploadFileViaWorker(file, type, text);
            if (uploadProgress) uploadProgress.value = 90;

            const messageData = {
                text: data.secure_url,
                type,
                fileName: file.name,
                senderEmail: myEmail,
                senderName,
                description: text || null,
                clientTs,
                clientMsgId: tempId,
                createdAt: firebase.firestore.FieldValue.serverTimestamp(),
                readBy: [myEmail]
            };

            if (pendingReply) {
                messageData.replyTo = {
                    senderName: pendingReply.senderName || 'Mensagem',
                    text: (pendingReply.text || '').substring(0, 120)
                };
            }

            await db.collection(collectionName).doc(chatIdAtSend).collection('messages').add(messageData);

            const metaPayload = {
                updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
                lastMessage: {
                    senderEmail: myEmail,
                    senderName,
                    type,
                    fileName: file.name || null,
                    description: text || null,
                    clientTs: Date.now()
                }
            };
            if (collectionName === 'chats' && currentChatPartnerEmail) {
                metaPayload.participants = [myEmail, currentChatPartnerEmail].sort();
            }
            await db.collection(collectionName).doc(chatIdAtSend).set(metaPayload, { merge: true });

            showToast(type === 'image' ? 'Imagem enviada' : 'Arquivo enviado');
        } catch (err) {
            console.error('Erro no upload:', err);
            showToast('Erro ao enviar arquivo', 'error');
            const tempEl = chatMessages.querySelector(`.message[data-id="${CSS.escape(tempId)}"]`);
            if (tempEl) {
                tempEl.classList.add('message-failed');
                tempEl.insertAdjacentHTML('beforeend', '<div class="message-error">Falha ao enviar. Toque para tentar novamente.</div>');
                tempEl.addEventListener('click', () => {
                    tempEl.remove();
                    uploadAndSend(file, type, text);
                }, { once: true });
            }
        } finally {
            if (uploadProgress) {
                uploadProgress.style.display = 'none';
                uploadProgress.value = 0;
            }
            btnSend.disabled = false;
        }
    }

    async function sendTextMessage(text, pendingReply = null) {
        const chatIdAtSend = currentChatId;
        const collectionName = currentChatType === 'chat' ? 'chats' : 'groups';
        const myEmail = currentUser.email.toLowerCase();
        const senderName = currentUserData?.name || currentUser.displayName || myEmail.split('@')[0];

        const emptyEl = chatMessages.querySelector('.message-empty-state');
        if (emptyEl) emptyEl.remove();

        const clientTs = Date.now();
        const tempId = `temp_${clientTs}_${Math.random().toString(16).slice(2)}`;
        const optimisticMessage = {
            id: tempId,
            clientMsgId: tempId,
            clientTs,
            text,
            type: 'text',
            senderEmail: myEmail,
            senderName,
            createdAt: new Date(clientTs),
            readBy: [myEmail],
            optimistic: true
        };

        const messageEl = renderMessage(optimisticMessage, tempId, collectionName, true);
        if (messageEl) {
            chatMessages.appendChild(messageEl);
            smoothScrollToBottom(chatMessages, 180);
        }

        try {
            const messageData = {
                text,
                type: 'text',
                senderEmail: myEmail,
                senderName,
                clientTs,
                clientMsgId: tempId,
                createdAt: firebase.firestore.FieldValue.serverTimestamp(),
                readBy: [myEmail]
            };

            if (pendingReply) {
                messageData.replyTo = {
                    senderName: pendingReply.senderName || 'Mensagem',
                    text: (pendingReply.text || '').substring(0, 120)
                };
            }

            await db.collection(collectionName).doc(chatIdAtSend).collection('messages').add(messageData);

            const metaPayload = {
                updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
                lastMessage: {
                    senderEmail: myEmail,
                    senderName,
                    type: 'text',
                    text: text.substring(0, 200),
                    clientTs: Date.now()
                }
            };
            if (collectionName === 'chats' && currentChatPartnerEmail) {
                metaPayload.participants = [myEmail, currentChatPartnerEmail].sort();
            }
            await db.collection(collectionName).doc(chatIdAtSend).set(metaPayload, { merge: true });
        } catch (e) {
            console.error('Erro ao enviar:', e);
            const tempEl = chatMessages.querySelector(`.message[data-id="${CSS.escape(tempId)}"]`);
            if (tempEl) {
                tempEl.classList.add('message-failed');
                tempEl.insertAdjacentHTML('beforeend', '<div class="message-error">Falha ao enviar. Toque para tentar novamente.</div>');
                tempEl.addEventListener('click', () => {
                    tempEl.remove();
                    sendTextMessage(text, pendingReply);
                }, { once: true });
            }
            showToast('Erro ao enviar mensagem', 'error');
        }
    }

    messageForm?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!currentChatId) {
            showToast('Selecione uma conversa primeiro', 'error');
            return;
        }

        clearTypingStatus();
        const text = messageInput.value.trim();

        if (attachmentFile) {
            await uploadAndSend(attachmentFile, attachmentType, text);
            return;
        }

        if (!text) return;

        const pendingReply = replyToMessage;
        replyToMessage = null;
        replyPreview?.classList.remove('show');
        messageInput.value = '';
        messageInput.style.height = 'auto';

        await sendTextMessage(text, pendingReply);
    });

    if (messageInput) {
        messageInput.addEventListener('input', () => {
            messageInput.style.height = 'auto';
            messageInput.style.height = `${Math.min(messageInput.scrollHeight, 96)}px`;

            if (!currentChatId) return;
            if (!isTypingSent && messageInput.value.trim().length > 0) {
                isTypingSent = true;
                setTypingStatus(true);
            }
            clearTimeout(typingTimeout);
            typingTimeout = setTimeout(() => {
                clearTypingStatus();
            }, 3000);
        });

        messageInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                messageForm?.dispatchEvent(new Event('submit', { cancelable: true }));
            }
        });
    }

    // ============================================================================
    // DOWNLOAD & VISUALIZADOR DE IMAGENS
    // ============================================================================

    function extractFilenameFromUrl(url, description, fileType, originalName) {
        try {
            if (originalName) return originalName;
            const cleanPart = (url || '').split('/').pop().split('?')[0];
            if (cleanPart.includes('_')) {
                const parts = cleanPart.split('_');
                parts.shift();
                const fname = parts.join('_');
                if (fname) return decodeURIComponent(fname);
            }
            if (description) {
                const hasExt = description.includes('.');
                if (!hasExt && cleanPart.includes('.')) {
                    return `${description}.${cleanPart.split('.').pop()}`;
                }
                return description;
            }
            const ext = cleanPart.includes('.') ? cleanPart.split('.').pop() : 'file';
            return `${fileType || 'arquivo'}_${Date.now()}.${ext}`;
        } catch (e) {
            return `arquivo_${Date.now()}.file`;
        }
    }

    async function downloadFile(url, filename) {
        const safeUrl = sanitizeUrl(url);
        if (!safeUrl) {
            showToast('URL de arquivo inválida', 'error');
            return;
        }
        const safeName = (filename || `arquivo_${Date.now()}`).replace(/[\\/:*?"<>|]/g, '_');
        const fsPlugin = window.Capacitor?.Plugins?.Filesystem || Filesystem;
        const openerPlugin = window.Capacitor?.Plugins?.FileOpener || FileOpener;

        try {
            showToast('Baixando...', 'info');
            const response = await fetch(safeUrl);
            if (!response.ok) {
                throw new Error(`HTTP ${response.status}`);
            }
            const blob = await response.blob();

            if (window.isCapacitor && fsPlugin) {
                const base64Data = await new Promise((resolve, reject) => {
                    const reader = new FileReader();
                    reader.onerror = reject;
                    reader.onload = () => resolve(reader.result);
                    reader.readAsDataURL(blob);
                });
                let savedFile;
                let savedLabel = `Downloads/${safeName}`;
                try {
                    savedFile = await fsPlugin.writeFile({
                        path: `Download/${safeName}`,
                        data: base64Data.split(',')[1],
                        directory: Directory.ExternalStorage,
                        recursive: true
                    });
                } catch (extErr) {
                    savedLabel = `Documentos/${safeName}`;
                    savedFile = await fsPlugin.writeFile({
                        path: safeName,
                        data: base64Data.split(',')[1],
                        directory: Directory.Documents,
                        recursive: true
                    });
                }
                showToast(`Salvo em ${savedLabel}`, 'success');
                if (openerPlugin && typeof openerPlugin.openFile === 'function') {
                    openerPlugin.openFile({ path: savedFile.uri }).catch(() => {});
                }
                return;
            }

            if (window.isCapacitor && typeof navigator.share === 'function') {
                const fileObj = new File([blob], safeName, { type: blob.type || 'application/octet-stream' });
                if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [fileObj] })) {
                    await navigator.share({ files: [fileObj], title: safeName });
                    return;
                }
            }

            const blobUrl = window.URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.style.display = 'none';
            a.href = blobUrl;
            a.download = safeName;
            document.body.appendChild(a);
            a.click();
            setTimeout(() => {
                window.URL.revokeObjectURL(blobUrl);
                document.body.removeChild(a);
            }, 150);
        } catch (e) {
            if (e?.name === 'AbortError') return;
            console.error('Erro ao baixar arquivo:', e);
            showToast('Erro ao baixar arquivo', 'error');
        }
    }

    function openImageViewer(imageUrl, filename) {
        const viewer = document.getElementById('image-viewer');
        const img = document.getElementById('image-viewer-img');
        const downloadBtn = document.getElementById('download-image-viewer');
        const safeUrl = sanitizeUrl(imageUrl);
        if (!viewer || !img || !safeUrl) return;

        img.src = safeUrl;
        img.alt = filename || 'Imagem';
        viewer.classList.add('show');

        if (downloadBtn) {
            downloadBtn.onclick = () => {
                downloadFile(safeUrl, filename || extractFilenameFromUrl(safeUrl, null, 'imagem'));
            };
        }
    }

    function closeImageViewer() {
        document.getElementById('image-viewer')?.classList.remove('show');
    }

    document.getElementById('close-image-viewer')?.addEventListener('click', closeImageViewer);
    document.getElementById('image-viewer')?.addEventListener('click', (e) => {
        if (e.target.id === 'image-viewer') closeImageViewer();
    });

    // ============================================================================
    // NAVEGAÇÃO, MENUS E BUSCA DE MENSAGENS
    // ============================================================================

    function closeActiveChatToList() {
        toggleMobileView(false);
        welcomeScreen.style.display = 'flex';
        chatContainer.style.display = 'none';
        resetActiveChatListeners();
        currentChatId = null;
        currentChatPartnerEmail = null;
        currentChatType = null;
        document.querySelectorAll('.conversation-item').forEach((i) => i.classList.remove('active'));
    }

    btnBack?.addEventListener('click', closeActiveChatToList);

    const registerAndroidBackButton = () => {
        if (!window.isCapacitor || !window.Capacitor?.Plugins?.App) return;
        window.Capacitor.Plugins.App.addListener('backButton', () => {
            const imageViewer = document.getElementById('image-viewer');
            if (imageViewer?.classList.contains('show')) {
                imageViewer.classList.remove('show');
                return;
            }
            const openModal = document.querySelector('.modal-overlay.show');
            if (openModal) {
                openModal.classList.remove('show');
                return;
            }
            if (settingsPanel?.classList.contains('show')) {
                settingsPanel.classList.remove('show');
                return;
            }
            const searchBar = document.getElementById('chat-search-bar');
            if (searchBar && searchBar.style.display !== 'none') {
                document.getElementById('btn-search-close')?.click();
                return;
            }
            if (currentChatId) {
                closeActiveChatToList();
                return;
            }
            window.Capacitor.Plugins.App.exitApp();
        });
    };

    if (window.capacitorReady && typeof window.capacitorReady.then === 'function') {
        window.capacitorReady.then(registerAndroidBackButton);
    } else {
        window.addEventListener('capacitor-ready', registerAndroidBackButton, { once: true });
    }

    btnMenu?.addEventListener('click', (e) => {
        e.stopPropagation();
        mainMenu?.classList.toggle('show');
        chatMenu?.classList.remove('show');
    });

    btnChatMenu?.addEventListener('click', (e) => {
        e.stopPropagation();
        updateChatMenuLabels();
        chatMenu?.classList.toggle('show');
        mainMenu?.classList.remove('show');
    });

    document.addEventListener('click', (e) => {
        if (mainMenu && e.target !== btnMenu && !mainMenu.contains(e.target)) {
            mainMenu.classList.remove('show');
        }
        if (chatMenu && e.target !== btnChatMenu && !chatMenu.contains(e.target)) {
            chatMenu.classList.remove('show');
        }
    });

    // ÚNICO listener de tema
    themeSwitch?.addEventListener('click', () => {
        const currentTheme = document.body.getAttribute('data-theme');
        const newTheme = currentTheme === 'dark' ? 'light' : 'dark';
        document.body.setAttribute('data-theme', newTheme);
        localStorage.setItem('theme', newTheme);
        updateThemeIcon();
        mainMenu?.classList.remove('show');
    });

    // ÚNICO listener de logout
    document.getElementById('menu-logout')?.addEventListener('click', async () => {
        mainMenu?.classList.remove('show');
        if (!confirm('Tem certeza que deseja sair?')) return;
        try {
            stopPresenceTracking();
            cleanupAllListeners();
            await new Promise((r) => setTimeout(r, 300));
            await auth.signOut();
            window.location.href = 'index.html';
        } catch (e) {
            window.location.href = 'index.html';
        }
    });

    document.getElementById('menu-settings')?.addEventListener('click', () => {
        settingsPanel?.classList.add('show');
        mainMenu?.classList.remove('show');
    });

    document.getElementById('user-profile-btn')?.addEventListener('click', () => {
        settingsPanel?.classList.add('show');
    });

    document.getElementById('btn-close-settings')?.addEventListener('click', () => {
        settingsPanel?.classList.remove('show');
    });

    // Busca na sidebar
    searchInput?.addEventListener('input', debounce((e) => {
        const query = e.target.value.toLowerCase().trim();
        document.querySelectorAll('.conversation-item').forEach((item) => {
            const name = (item.dataset.name || '').toLowerCase();
            item.style.display = name.includes(query) ? 'flex' : 'none';
        });
    }, 200));

    // Busca de mensagens no chat
    const chatSearchBar = document.getElementById('chat-search-bar');
    const chatSearchInput = document.getElementById('chat-search-input');
    const chatSearchCount = document.getElementById('chat-search-count');
    let searchHits = [];
    let currentHitIdx = -1;

    function closeChatSearchBar() {
        if (chatSearchBar) chatSearchBar.style.display = 'none';
        if (chatSearchInput) chatSearchInput.value = '';
        if (chatSearchCount) chatSearchCount.textContent = '';
        searchHits = [];
        currentHitIdx = -1;
        chatMessages?.querySelectorAll('.message.search-hit').forEach((m) => m.classList.remove('search-hit'));
    }

    function runMessageSearch(term) {
        chatMessages?.querySelectorAll('.message.search-hit').forEach((m) => m.classList.remove('search-hit'));
        searchHits = [];
        currentHitIdx = -1;

        const q = (term || '').trim().toLowerCase();
        if (!q || !chatMessages) {
            if (chatSearchCount) chatSearchCount.textContent = '';
            return;
        }

        chatMessages.querySelectorAll('.message').forEach((msgEl) => {
            const textEl = msgEl.querySelector('.message-text');
            if (textEl && textEl.textContent.toLowerCase().includes(q)) {
                searchHits.push(msgEl);
            }
        });

        if (searchHits.length > 0) {
            currentHitIdx = searchHits.length - 1;
            focusSearchHit();
        } else if (chatSearchCount) {
            chatSearchCount.textContent = '0/0';
        }
    }

    function focusSearchHit() {
        chatMessages?.querySelectorAll('.message.search-hit').forEach((m) => m.classList.remove('search-hit'));
        if (!searchHits.length) return;
        const target = searchHits[currentHitIdx];
        target.classList.add('search-hit');
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        if (chatSearchCount) {
            chatSearchCount.textContent = `${currentHitIdx + 1}/${searchHits.length}`;
        }
    }

    document.getElementById('btn-search-messages')?.addEventListener('click', () => {
        if (!currentChatId) return;
        if (chatSearchBar) {
            const isOpen = chatSearchBar.style.display === 'flex';
            if (isOpen) {
                closeChatSearchBar();
            } else {
                chatSearchBar.style.display = 'flex';
                chatSearchInput?.focus();
            }
        }
    });

    chatSearchInput?.addEventListener('input', debounce((e) => runMessageSearch(e.target.value), 200));
    document.getElementById('btn-search-prev')?.addEventListener('click', () => {
        if (!searchHits.length) return;
        currentHitIdx = (currentHitIdx - 1 + searchHits.length) % searchHits.length;
        focusSearchHit();
    });
    document.getElementById('btn-search-next')?.addEventListener('click', () => {
        if (!searchHits.length) return;
        currentHitIdx = (currentHitIdx + 1) % searchHits.length;
        focusSearchHit();
    });
    document.getElementById('btn-search-close')?.addEventListener('click', closeChatSearchBar);

    // ============================================================================
    // ADICIONAR CONTATO & CRIAR GRUPO
    // ============================================================================

    document.getElementById('btn-new-chat')?.addEventListener('click', () => {
        const modal = document.getElementById('modal-add-contact');
        const err = document.getElementById('add-contact-error');
        const input = document.getElementById('add-contact-email');
        if (err) err.classList.remove('show');
        if (input) input.value = '';
        modal?.classList.add('show');
        mainMenu?.classList.remove('show');
        setTimeout(() => input?.focus(), 50);
    });

    document.getElementById('close-add-contact')?.addEventListener('click', closeAllModals);
    document.getElementById('cancel-add-contact')?.addEventListener('click', closeAllModals);

    document.getElementById('confirm-add-contact')?.addEventListener('click', async () => {
        const emailInput = document.getElementById('add-contact-email');
        const errorEl = document.getElementById('add-contact-error');
        if (!emailInput || !errorEl) return;

        const email = emailInput.value.trim().toLowerCase();
        const myEmail = currentUser.email.toLowerCase();

        if (!email || email === myEmail || !email.includes('@')) {
            errorEl.textContent = 'Digite um email válido diferente do seu.';
            errorEl.classList.add('show');
            return;
        }

        try {
            const contactDoc = await db.collection('users').doc(email).get();
            if (!contactDoc.exists) {
                errorEl.textContent = 'Este usuário não está registrado no FamlyChat.';
                errorEl.classList.add('show');
                return;
            }

            await db.collection('users').doc(myEmail).update({
                contacts: firebase.firestore.FieldValue.arrayUnion(email),
                blocked: firebase.firestore.FieldValue.arrayRemove(email)
            });

            const newChatId = getChatId(myEmail, email);
            await db.collection('chats').doc(newChatId).set({
                participants: [myEmail, email].sort(),
                updatedAt: firebase.firestore.FieldValue.serverTimestamp()
            }, { merge: true });

            showToast(`${contactDoc.data().name || email} adicionado!`);
            closeAllModals();
        } catch (e) {
            errorEl.textContent = 'Erro ao adicionar contato.';
            errorEl.classList.add('show');
        }
    });

    document.getElementById('menu-new-group')?.addEventListener('click', async () => {
        mainMenu?.classList.remove('show');
        const contacts = getKnownContactEmails();

        const contactsContainer = document.getElementById('contacts-for-group');
        const errorEl = document.getElementById('create-group-error');
        const groupNameInput = document.getElementById('group-name-input');
        if (errorEl) errorEl.classList.remove('show');
        if (groupNameInput) groupNameInput.value = '';

        if (!contactsContainer) return;

        if (contacts.length === 0) {
            contactsContainer.innerHTML = '<p style="color: var(--text-muted); font-size: 13px;">Adicione contatos primeiro.</p>';
        } else {
            contactsContainer.innerHTML = '';
            for (const email of contacts) {
                const contactData = await getCachedUserData(email);
                if (contactData) {
                    const row = document.createElement('div');
                    row.className = 'contact-list-item';
                    row.innerHTML = `
                        <input type="checkbox" value="${escapeHtml(email)}">
                        <div class="avatar small">${renderAvatarHTML(contactData.photoURL, email, contactData.name)}</div>
                        <span>${escapeHtml(contactData.name || email)}</span>
                    `;
                    row.addEventListener('click', (e) => {
                        if (e.target.tagName !== 'INPUT') {
                            const cb = row.querySelector('input[type="checkbox"]');
                            if (cb) cb.checked = !cb.checked;
                        }
                    });
                    contactsContainer.appendChild(row);
                }
            }
        }

        document.getElementById('modal-create-group')?.classList.add('show');
    });

    document.getElementById('close-create-group')?.addEventListener('click', closeAllModals);
    document.getElementById('cancel-create-group')?.addEventListener('click', closeAllModals);

    document.getElementById('confirm-create-group')?.addEventListener('click', async () => {
        const groupNameInput = document.getElementById('group-name-input');
        const errorEl = document.getElementById('create-group-error');
        if (!groupNameInput || !errorEl) return;

        const groupName = groupNameInput.value.trim();
        if (!groupName) {
            errorEl.textContent = 'Digite um nome para o grupo.';
            errorEl.classList.add('show');
            return;
        }

        const myEmail = currentUser.email.toLowerCase();
        const selectedMembers = new Set([myEmail]);
        document.querySelectorAll('#contacts-for-group input[type="checkbox"]:checked').forEach((cb) => {
            selectedMembers.add(cb.value.toLowerCase());
        });

        if (selectedMembers.size < 2) {
            errorEl.textContent = 'Selecione pelo menos 1 membro.';
            errorEl.classList.add('show');
            return;
        }

        const membersArray = Array.from(selectedMembers).sort();

        try {
            const docRef = await db.collection('groups').add({
                name: groupName,
                members: membersArray,
                admin: myEmail,
                photoURL: null,
                createdAt: firebase.firestore.FieldValue.serverTimestamp()
            });

            showToast(`Grupo "${groupName}" criado!`);
            closeAllModals();
            startGroupChat(docRef.id, groupName);
        } catch (e) {
            errorEl.textContent = 'Erro ao criar grupo.';
            errorEl.classList.add('show');
        }
    });

    // ============================================================================
    // INFO DO CONTATO / GRUPO & GERENCIAMENTO DE GRUPO
    // ============================================================================

    async function openContactOrGroupInfo() {
        if (!currentChatId) {
            showToast('Selecione uma conversa primeiro', 'error');
            return;
        }
        chatMenu?.classList.remove('show');

        const nameEl = document.getElementById('contact-info-name');
        const statusEl = document.getElementById('contact-info-status');
        const emailEl = document.getElementById('contact-info-email');
        const lastSeenEl = document.getElementById('contact-info-last-seen');
        const avatarEl = document.getElementById('contact-info-avatar');
        const individualSection = document.getElementById('individual-info-section');
        const groupSection = document.getElementById('group-info-section');
        const membersList = document.getElementById('contact-info-members');
        const btnEditGroupPhoto = document.getElementById('btn-edit-group-photo');
        const btnEditGroupName = document.getElementById('btn-edit-group-name');
        const editGroupNameRow = document.getElementById('edit-group-name-row');
        const btnAddGroupMember = document.getElementById('btn-add-group-member');
        if (editGroupNameRow) editGroupNameRow.style.display = 'none';

        if (!nameEl || !avatarEl) return;

        if (currentChatType === 'chat' && currentChatPartnerEmail) {
            if (individualSection) individualSection.style.display = 'block';
            if (groupSection) groupSection.style.display = 'none';
            if (btnEditGroupPhoto) btnEditGroupPhoto.style.display = 'none';
            if (btnEditGroupName) btnEditGroupName.style.display = 'none';
            if (btnAddGroupMember) btnAddGroupMember.style.display = 'none';

            try {
                const contactData = await getCachedUserData(currentChatPartnerEmail, true);
                nameEl.textContent = contactData?.name || currentChatPartnerEmail;
                statusEl.textContent = contactData?.status || '';
                emailEl.textContent = contactData?.email || currentChatPartnerEmail;
                lastSeenEl.textContent = formatLastSeen(contactData?.lastSeen);
                avatarEl.innerHTML = renderAvatarHTML(contactData?.photoURL, currentChatPartnerEmail, nameEl.textContent);
            } catch (e) {
                showToast('Erro ao carregar contato', 'error');
            }
        } else if (currentChatType === 'group') {
            if (individualSection) individualSection.style.display = 'none';
            if (groupSection) groupSection.style.display = 'block';

            try {
                const doc = await db.collection('groups').doc(currentChatId).get();
                if (!doc.exists) return;
                const data = doc.data();
                const myEmail = currentUser.email.toLowerCase();
                const isAdmin = (data.admin || '').toLowerCase() === myEmail;

                nameEl.textContent = data.name || 'Grupo';
                statusEl.textContent = `${(data.members || []).length} participantes`;
                avatarEl.innerHTML = data.photoURL
                    ? renderAvatarHTML(data.photoURL, null, data.name)
                    : getCachedAvatar(null, data.name || 'Grupo');

                if (btnEditGroupPhoto) btnEditGroupPhoto.style.display = isAdmin ? 'flex' : 'none';
                if (btnEditGroupName) btnEditGroupName.style.display = isAdmin ? 'inline-flex' : 'none';
                if (btnAddGroupMember) btnAddGroupMember.style.display = isAdmin ? 'flex' : 'none';

                if (membersList) {
                    membersList.innerHTML = '';
                    for (const email of data.members || []) {
                        const contactData = await getCachedUserData(email);
                        const displayName = contactData?.name || email;
                        const isMemberAdmin = (data.admin || '').toLowerCase() === email.toLowerCase();

                        const item = document.createElement('div');
                        item.className = 'contact-list-item';
                        item.style.cursor = 'default';
                        item.innerHTML = `
                            <div class="avatar small">${renderAvatarHTML(contactData?.photoURL, email, displayName)}</div>
                            <div style="flex: 1; min-width: 0;">
                                <div style="font-size: 14px; font-weight: 500;">
                                    ${escapeHtml(displayName)}
                                    ${isMemberAdmin ? '<span class="admin-badge">Admin</span>' : ''}
                                </div>
                                <div style="font-size: 12px; color: var(--text-muted);">${escapeHtml(email)}</div>
                            </div>
                        `;

                        if (isAdmin && email.toLowerCase() !== myEmail) {
                            const actions = document.createElement('div');
                            actions.className = 'member-item-actions';

                            const removeBtn = document.createElement('button');
                            removeBtn.className = 'member-action-btn danger';
                            removeBtn.title = 'Remover do grupo';
                            removeBtn.innerHTML = '<i class="bi bi-person-dash-fill"></i>';
                            removeBtn.addEventListener('click', async () => {
                                if (!confirm(`Remover ${displayName} do grupo?`)) return;
                                await db.collection('groups').doc(currentChatId).update({
                                    members: firebase.firestore.FieldValue.arrayRemove(email)
                                });
                                showToast(`${displayName} removido`);
                                openContactOrGroupInfo();
                            });
                            actions.appendChild(removeBtn);
                            item.appendChild(actions);
                        }

                        membersList.appendChild(item);
                    }
                }
            } catch (e) {
                showToast('Erro ao carregar grupo', 'error');
            }
        }

        modalContactInfo?.classList.add('show');
    }

    document.getElementById('chat-menu-info')?.addEventListener('click', openContactOrGroupInfo);
    document.getElementById('chat-header-info-btn')?.addEventListener('click', openContactOrGroupInfo);
    document.getElementById('close-contact-info')?.addEventListener('click', closeAllModals);
    document.getElementById('close-contact-info-footer')?.addEventListener('click', closeAllModals);

    document.getElementById('btn-edit-group-name')?.addEventListener('click', () => {
        const row = document.getElementById('edit-group-name-row');
        const input = document.getElementById('edit-group-name-input');
        const nameEl = document.getElementById('contact-info-name');
        if (!row || !input) return;
        const isVisible = row.style.display === 'flex';
        row.style.display = isVisible ? 'none' : 'flex';
        if (!isVisible) {
            input.value = nameEl?.textContent || '';
            input.focus();
        }
    });

    document.getElementById('save-group-name-btn')?.addEventListener('click', async () => {
        if (currentChatType !== 'group' || !currentChatId) return;
        const input = document.getElementById('edit-group-name-input');
        const newName = input?.value.trim() || '';
        if (!newName) {
            showToast('Digite um nome válido para o grupo', 'error');
            return;
        }
        try {
            await db.collection('groups').doc(currentChatId).update({ name: newName });
            const nameEl = document.getElementById('contact-info-name');
            if (nameEl) nameEl.textContent = newName;
            if (chatName) chatName.textContent = newName;
            const row = document.getElementById('edit-group-name-row');
            if (row) row.style.display = 'none';
            showToast('Nome do grupo atualizado!');
        } catch (err) {
            showToast('Erro ao atualizar nome do grupo', 'error');
        }
    });

    document.getElementById('btn-edit-group-photo')?.addEventListener('click', () => {
        document.getElementById('group-photo-upload')?.click();
    });

    document.getElementById('group-photo-upload')?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file || currentChatType !== 'group' || !currentChatId) return;
        e.target.value = '';

        try {
            showToast('Atualizando foto do grupo...', 'info');
            const compressed = await compressImage(file, 600, 0.85);
            const data = await uploadFileViaWorker(compressed, 'image', '');
            await db.collection('groups').doc(currentChatId).update({ photoURL: data.secure_url });
            chatAvatar.innerHTML = renderAvatarHTML(data.secure_url, null, chatName.textContent);
            document.getElementById('contact-info-avatar').innerHTML = renderAvatarHTML(data.secure_url, null, chatName.textContent);
            showToast('Foto do grupo atualizada!');
        } catch (err) {
            showToast('Erro ao atualizar foto do grupo', 'error');
        }
    });

    document.getElementById('btn-add-group-member')?.addEventListener('click', async () => {
        if (currentChatType !== 'group' || !currentChatId) return;
        const container = document.getElementById('available-contacts-for-group');
        if (!container) return;

        const groupDoc = await db.collection('groups').doc(currentChatId).get();
        const existingMembers = new Set((groupDoc.data()?.members || []).map((m) => m.toLowerCase()));
        const myContacts = getKnownContactEmails();
        const available = myContacts.filter((c) => !existingMembers.has(c.toLowerCase()));

        container.innerHTML = '';
        if (available.length === 0) {
            container.innerHTML = '<p style="color: var(--text-muted); font-size: 13px;">Todos os seus contatos já estão neste grupo.</p>';
        } else {
            for (const email of available) {
                const contactData = await getCachedUserData(email);
                const displayName = contactData?.name || email;
                const row = document.createElement('div');
                row.className = 'contact-list-item';
                row.innerHTML = `
                    <div class="avatar small">${renderAvatarHTML(contactData?.photoURL, email, displayName)}</div>
                    <div style="flex: 1;">
                        <div>${escapeHtml(displayName)}</div>
                        <div style="font-size: 12px; color: var(--text-muted);">${escapeHtml(email)}</div>
                    </div>
                    <i class="bi bi-plus-circle-fill" style="color: var(--primary); font-size: 18px;"></i>
                `;
                row.addEventListener('click', async () => {
                    await db.collection('groups').doc(currentChatId).update({
                        members: firebase.firestore.FieldValue.arrayUnion(email.toLowerCase())
                    });
                    showToast(`${displayName} adicionado ao grupo!`);
                    modalAddGroupMember?.classList.remove('show');
                    openContactOrGroupInfo();
                });
                container.appendChild(row);
            }
        }

        modalAddGroupMember?.classList.add('show');
    });

    document.getElementById('close-add-group-member')?.addEventListener('click', () => modalAddGroupMember?.classList.remove('show'));
    document.getElementById('cancel-add-group-member')?.addEventListener('click', () => modalAddGroupMember?.classList.remove('show'));

    // ============================================================================
    // MÍDIA, SILENCIAR, LIMPAR, BLOQUEAR, SAIR DO GRUPO
    // ============================================================================

    document.getElementById('chat-menu-media')?.addEventListener('click', async () => {
        if (!currentChatId) return;
        chatMenu?.classList.remove('show');

        const photosEl = document.getElementById('media-photos');
        const audiosEl = document.getElementById('media-audios');
        const docsEl = document.getElementById('media-docs');
        const linksEl = document.getElementById('media-links');
        if (!photosEl || !audiosEl || !docsEl || !linksEl) return;

        photosEl.innerHTML = '<div class="loading-state"><div class="spinner"></div></div>';
        audiosEl.innerHTML = '';
        docsEl.innerHTML = '';
        linksEl.innerHTML = '';

        const collectionName = currentChatType === 'chat' ? 'chats' : 'groups';
        try {
            const snapshot = await db.collection(collectionName)
                .doc(currentChatId)
                .collection('messages')
                .orderBy('createdAt', 'desc')
                .limit(500)
                .get();

            const photoItems = [];
            const audioItems = [];
            const docItems = [];
            const linkItems = [];

            snapshot.forEach((doc) => {
                const msg = doc.data();
                if (!msg) return;
                if (msg.type === 'image' || msg.type === 'video') photoItems.push(msg);
                else if (msg.type === 'audio') audioItems.push(msg);
                else if (msg.type && msg.type !== 'text') docItems.push(msg);

                if (msg.type === 'text' && typeof msg.text === 'string' && /https?:\/\/[^\s]+/.test(msg.text)) {
                    linkItems.push(msg);
                }
            });

            if (photoItems.length) {
                photosEl.innerHTML = photoItems.map((m) => {
                    const safeUrl = sanitizeUrl(m.text);
                    const filename = extractFilenameFromUrl(safeUrl, m.description, m.type, m.fileName);
                    if (m.type === 'image') {
                        return `<img src="${escapeHtml(safeUrl)}" alt="mídia" class="media-gallery-image" data-image-url="${escapeHtml(safeUrl)}" data-filename="${escapeHtml(filename)}">`;
                    }
                    return `<video src="${escapeHtml(safeUrl)}" controls></video>`;
                }).join('');

                photosEl.querySelectorAll('.media-gallery-image').forEach((img) => {
                    img.style.cursor = 'pointer';
                    img.addEventListener('click', () => openImageViewer(img.dataset.imageUrl, img.dataset.filename));
                });
            } else {
                photosEl.innerHTML = '<p style="color: var(--text-muted); font-size: 13px;">Nenhuma mídia encontrada.</p>';
            }

            audiosEl.innerHTML = audioItems.length
                ? audioItems.map((m) => `<div class="media-list-item"><i class="bi bi-mic-fill"></i><audio src="${escapeHtml(sanitizeUrl(m.text))}" controls></audio></div>`).join('')
                : '<p style="color: var(--text-muted); font-size: 13px;">Nenhum áudio encontrado.</p>';

            if (docItems.length) {
                docsEl.innerHTML = docItems.map((m) => {
                    const safeUrl = sanitizeUrl(m.text);
                    const filename = m.fileName || extractFilenameFromUrl(safeUrl, null, 'documento', m.fileName);
                    return `
                        <div class="media-list-item">
                            <i class="bi bi-file-earmark"></i>
                            <span>${escapeHtml(filename)}</span>
                            <button type="button" class="media-download-btn" data-file-url="${escapeHtml(safeUrl)}" data-filename="${escapeHtml(filename)}">
                                <i class="bi bi-download"></i>
                            </button>
                        </div>
                    `;
                }).join('');
                docsEl.querySelectorAll('.media-download-btn').forEach((btn) => {
                    btn.addEventListener('click', () => downloadFile(btn.dataset.fileUrl, btn.dataset.filename));
                });
            } else {
                docsEl.innerHTML = '<p style="color: var(--text-muted); font-size: 13px;">Nenhum documento encontrado.</p>';
            }

            linksEl.innerHTML = linkItems.length
                ? linkItems.map((m) => `<div class="media-list-item"><i class="bi bi-link-45deg"></i><div>${linkifyText(m.text)}</div></div>`).join('')
                : '<p style="color: var(--text-muted); font-size: 13px;">Nenhum link encontrado.</p>';
        } catch (e) {
            photosEl.innerHTML = '<p style="color: var(--danger); font-size: 13px;">Erro ao carregar mídia.</p>';
        }

        modalMedia?.classList.add('show');
    });

    document.getElementById('close-media')?.addEventListener('click', closeAllModals);
    document.getElementById('close-media-footer')?.addEventListener('click', closeAllModals);

    document.getElementById('chat-menu-mute')?.addEventListener('click', () => {
        if (!currentChatId) return;
        chatMenu?.classList.remove('show');

        if (isCurrentChatMuted()) {
            delete mutedChats[currentChatId];
            showToast('Notificações reativadas');
        } else {
            mutedChats[currentChatId] = true;
            showToast('Conversa silenciada');
        }
        saveMutedChats();
        updateChatMenuLabels();
        const item = conversationList.querySelector(`.conversation-item[data-id="${CSS.escape(currentChatId)}"]`);
        if (item) item.classList.toggle('muted', isCurrentChatMuted());
    });

    document.getElementById('chat-menu-clear')?.addEventListener('click', async () => {
        if (!currentChatId || !currentUser) return;
        chatMenu?.classList.remove('show');
        if (!confirm('Tem certeza que deseja limpar todas as mensagens desta conversa para todos?')) return;

        const collectionName = currentChatType === 'chat' ? 'chats' : 'groups';
        const myEmail = currentUser.email.toLowerCase();
        const nowTs = Date.now();
        try {
            await db.collection(collectionName).doc(currentChatId).set({
                clearedAt: firebase.firestore.FieldValue.serverTimestamp(),
                clearedAtClientTs: nowTs,
                clearedBy: myEmail,
                lastMessage: null
            }, { merge: true });
            applySharedClearToOpenChat(nowTs);
            showToast('Conversa limpa para todos');
        } catch (e) {
            console.error('Erro ao limpar conversa:', e);
            showToast('Erro ao limpar conversa', 'error');
        }
    });

    document.getElementById('chat-menu-block')?.addEventListener('click', async () => {
        if (!currentChatId || currentChatType !== 'chat' || !currentChatPartnerEmail) return;
        chatMenu?.classList.remove('show');

        const myEmail = currentUser.email.toLowerCase();
        const isBlocked = (currentUserData?.blocked || []).includes(currentChatPartnerEmail);

        if (!confirm(isBlocked ? 'Desbloquear este contato?' : 'Deseja bloquear este contato?')) return;

        try {
            await db.collection('users').doc(myEmail).set({
                blocked: isBlocked
                    ? firebase.firestore.FieldValue.arrayRemove(currentChatPartnerEmail)
                    : firebase.firestore.FieldValue.arrayUnion(currentChatPartnerEmail)
            }, { merge: true });

            if (!isBlocked) {
                resetActiveChatListeners();
                currentChatId = null;
                currentChatPartnerEmail = null;
                currentChatType = null;
                chatContainer.style.display = 'none';
                welcomeScreen.style.display = 'flex';
                toggleMobileView(false);
                showToast('Contato bloqueado');
            } else {
                showToast('Contato desbloqueado');
            }
        } catch (e) {
            showToast('Erro ao atualizar bloqueio', 'error');
        }
    });

    document.getElementById('chat-menu-leave')?.addEventListener('click', async () => {
        if (!currentChatId || currentChatType !== 'group') return;
        chatMenu?.classList.remove('show');
        if (!confirm('Tem certeza que deseja sair deste grupo?')) return;

        try {
            await db.collection('groups').doc(currentChatId).update({
                members: firebase.firestore.FieldValue.arrayRemove(currentUser.email.toLowerCase())
            });
            resetActiveChatListeners();
            currentChatId = null;
            currentChatPartnerEmail = null;
            currentChatType = null;
            chatContainer.style.display = 'none';
            welcomeScreen.style.display = 'flex';
            toggleMobileView(false);
            showToast('Você saiu do grupo');
        } catch (e) {
            showToast('Erro ao sair do grupo', 'error');
        }
    });

    // ============================================================================
    // CONFIGURAÇÕES: AVATAR, PERFIL E BLOQUEADOS
    // ============================================================================

    document.getElementById('btn-edit-avatar')?.addEventListener('click', () => {
        document.getElementById('avatar-upload')?.click();
    });

    document.getElementById('avatar-upload')?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file || !currentUser) return;
        e.target.value = '';

        try {
            showToast('Atualizando foto...', 'info');
            const processed = await compressImage(file, 600, 0.85);
            const data = await uploadFileViaWorker(processed, 'image', '');
            const myEmail = currentUser.email.toLowerCase();

            await db.collection('users').doc(myEmail).update({ photoURL: data.secure_url });
            await currentUser.updateProfile({ photoURL: data.secure_url });

            if (currentUserData) {
                currentUserData.photoURL = data.secure_url;
                userCache.set(myEmail, currentUserData);
                updateHeaderAndSettingsProfile(currentUserData);
            }
            showToast('Foto atualizada!');
        } catch (err) {
            showToast('Erro ao atualizar foto', 'error');
        }
    });

    document.getElementById('settings-profile-edit')?.addEventListener('click', async () => {
        if (!currentUser) return;
        settingsPanel?.classList.remove('show');

        const nameInput = document.getElementById('profile-name-input');
        const statusInput = document.getElementById('profile-status-input');
        const emailInput = document.getElementById('profile-email-input');
        const passInput = document.getElementById('profile-password-input');
        const errorEl = document.getElementById('profile-edit-error');

        const userData = await getCachedUserData(currentUser.email.toLowerCase(), true);
        if (nameInput) nameInput.value = userData?.name || currentUser.displayName || '';
        if (statusInput) statusInput.value = userData?.status || '';
        if (emailInput) emailInput.value = currentUser.email.toLowerCase();
        if (passInput) passInput.value = '';
        errorEl?.classList.remove('show');

        modalProfileEdit?.classList.add('show');
    });

    document.getElementById('close-profile-edit')?.addEventListener('click', closeAllModals);
    document.getElementById('cancel-profile-edit')?.addEventListener('click', closeAllModals);

    document.getElementById('save-profile-edit')?.addEventListener('click', async () => {
        if (!currentUser) return;
        const nameInput = document.getElementById('profile-name-input');
        const statusInput = document.getElementById('profile-status-input');
        const passInput = document.getElementById('profile-password-input');
        const errorEl = document.getElementById('profile-edit-error');

        const name = nameInput?.value.trim() || '';
        const status = statusInput?.value.trim() || 'Olá! Estou usando o FamlyChat';
        const newPassword = passInput?.value.trim() || '';

        if (!name || name.length < 2) {
            errorEl.textContent = 'O nome deve ter pelo menos 2 caracteres.';
            errorEl.classList.add('show');
            return;
        }
        if (newPassword && newPassword.length < 6) {
            errorEl.textContent = 'A nova senha deve ter pelo menos 6 caracteres.';
            errorEl.classList.add('show');
            return;
        }

        try {
            await currentUser.updateProfile({ displayName: name });
            if (newPassword) {
                await currentUser.updatePassword(newPassword);
            }
            const myEmail = currentUser.email.toLowerCase();
            await db.collection('users').doc(myEmail).update({ name, status });

            if (currentUserData) {
                currentUserData.name = name;
                currentUserData.status = status;
                userCache.set(myEmail, currentUserData);
                updateHeaderAndSettingsProfile(currentUserData);
            }

            showToast('Dados da conta atualizados');
            closeAllModals();
        } catch (e) {
            errorEl.textContent = e.code === 'auth/requires-recent-login'
                ? 'Para alterar a senha, faça login novamente antes desta ação.'
                : 'Erro ao salvar dados da conta.';
            errorEl.classList.add('show');
        }
    });

    document.getElementById('settings-blocked-users')?.addEventListener('click', async () => {
        if (!currentUser) return;
        settingsPanel?.classList.remove('show');
        const listEl = document.getElementById('blocked-users-list');
        if (!listEl) return;

        const blocked = currentUserData?.blocked || [];
        listEl.innerHTML = '';
        if (blocked.length === 0) {
            listEl.innerHTML = '<p style="color: var(--text-muted); font-size: 13px;">Nenhum contato bloqueado.</p>';
        } else {
            for (const email of blocked) {
                const c = await getCachedUserData(email);
                const displayName = c?.name || email;
                const row = document.createElement('div');
                row.className = 'contact-list-item';
                row.style.cursor = 'default';
                row.innerHTML = `
                    <div class="avatar small">${renderAvatarHTML(c?.photoURL, email, displayName)}</div>
                    <div style="flex: 1;">
                        <div>${escapeHtml(displayName)}</div>
                        <div style="font-size: 12px; color: var(--text-muted);">${escapeHtml(email)}</div>
                    </div>
                    <button type="button" class="btn btn-secondary" style="padding: 6px 12px; font-size: 12px;">Desbloquear</button>
                `;
                row.querySelector('button').addEventListener('click', async () => {
                    await db.collection('users').doc(currentUser.email.toLowerCase()).update({
                        blocked: firebase.firestore.FieldValue.arrayRemove(email)
                    });
                    row.remove();
                    showToast(`${displayName} desbloqueado`);
                    if (listEl.children.length === 0) {
                        listEl.innerHTML = '<p style="color: var(--text-muted); font-size: 13px;">Nenhum contato bloqueado.</p>';
                    }
                });
                listEl.appendChild(row);
            }
        }

        modalBlockedUsers?.classList.add('show');
    });

    document.getElementById('close-blocked-users')?.addEventListener('click', closeAllModals);
    document.getElementById('cancel-blocked-users')?.addEventListener('click', closeAllModals);

    // Fechar modais ao clicar fora ou pressionar Escape
    document.querySelectorAll('.modal-overlay').forEach((modal) => {
        modal.addEventListener('click', (e) => {
            if (e.target === modal) closeAllModals();
        });
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            closeAllModals();
            closeImageViewer();
        }
    });
})();
