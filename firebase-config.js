// Configuração centralizada do Firebase (Web + PWA + Service Worker)
(function (globalScope) {
    'use strict';

    globalScope.FAMLY_FIREBASE_CONFIG = {
        apiKey: "AIzaSyANjWULYll8KXkKaofhZf-_7UdPQjp7Tf0",
        authDomain: "famly-8f61d.firebaseapp.com",
        projectId: "famly-8f61d",
        storageBucket: "famly-8f61d.firebasestorage.app",
        messagingSenderId: "977105798054",
        appId: "1:977105798054:web:31f6e74b18d6670b9cc567",
        measurementId: "G-0HHXK30GW8"
    };

    globalScope.FAMLY_CLOUDINARY_CONFIG = {
        cloudName: "dqn28emva",
        uploadPreset: "famly_chat",
        maxFileSizeMB: 25
    };

    globalScope.FAMLY_VAPID_KEY =
        "BEQytQ4RClE8O3WQAUJ_gafF95L2rA-1vSAOyvkLu-8Id8M0hlEMHVyvg7_frwKdT5XTm0a94J1wKLznEtfk4CQ";
})(typeof self !== 'undefined' ? self : window);
