const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const admin = require('firebase-admin');

// Inicialização do Firebase Admin via variável de ambiente ou arquivo local
function initFirebaseAdmin() {
    if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
        const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
        admin.initializeApp({
            credential: admin.credential.cert(serviceAccount)
        });
        console.log('Firebase Admin inicializado via FIREBASE_SERVICE_ACCOUNT_JSON');
        return;
    }

    const localKeyPath = path.join(__dirname, 'serviceAccountKey.json');
    if (fs.existsSync(localKeyPath)) {
        const serviceAccount = JSON.parse(fs.readFileSync(localKeyPath, 'utf8'));
        admin.initializeApp({
            credential: admin.credential.cert(serviceAccount)
        });
        console.log('Firebase Admin inicializado via serviceAccountKey.json');
        return;
    }

    console.error(
        'ERRO: Credenciais não encontradas. Defina FIREBASE_SERVICE_ACCOUNT_JSON ou coloque serviceAccountKey.json em notification-server/.'
    );
    process.exit(1);
}

initFirebaseAdmin();

const db = admin.firestore();
const messaging = admin.messaging();
const serverStartTime = admin.firestore.Timestamp.now();

// Cache para evitar envio duplicado do mesmo evento
const processedEvents = new Map();
function markProcessed(key) {
    const now = Date.now();
    if (processedEvents.has(key)) return false;
    processedEvents.set(key, now);
    if (processedEvents.size > 2000) {
        for (const [k, ts] of processedEvents.entries()) {
            if (now - ts > 5 * 60 * 1000) processedEvents.delete(k);
        }
    }
    return true;
}

function buildNotificationBody(lastMessage) {
    if (!lastMessage) return 'Nova mensagem';
    if (lastMessage.type === 'image') return lastMessage.description ? `📷 ${lastMessage.description}` : '📷 Enviou uma foto';
    if (lastMessage.type === 'video') return lastMessage.description ? `🎬 ${lastMessage.description}` : '🎬 Enviou um vídeo';
    if (lastMessage.type === 'audio') return '🎙️ Enviou uma mensagem de voz';
    if (lastMessage.type && lastMessage.type !== 'text') return `📎 ${lastMessage.fileName || 'Enviou um arquivo'}`;
    return (lastMessage.text || 'Nova mensagem').slice(0, 180);
}

async function sendPushToRecipients({ chatId, title, body, senderEmail, recipientEmails }) {
    if (!recipientEmails.length) return;

    const tokenToOwner = new Map();

    await Promise.all(recipientEmails.map(async (email) => {
        try {
            const userDoc = await db.collection('users').doc(email.toLowerCase()).get();
            if (!userDoc.exists) return;
            const userData = userDoc.data() || {};

            // Ignora se o destinatário bloqueou o remetente
            const blocked = Array.isArray(userData.blocked) ? userData.blocked.map((b) => b.toLowerCase()) : [];
            if (blocked.includes(senderEmail.toLowerCase())) return;

            const tokens = new Set();
            if (userData.deviceTokens && typeof userData.deviceTokens === 'object') {
                Object.values(userData.deviceTokens).forEach((t) => t && tokens.add(t));
            } else if (Array.isArray(userData.fcmTokens)) {
                userData.fcmTokens.forEach((t) => t && tokens.add(t));
            } else if (userData.fcmToken) {
                tokens.add(userData.fcmToken);
            }

            tokens.forEach((t) => tokenToOwner.set(t, email.toLowerCase()));
        } catch (err) {
            console.error(`Erro ao buscar tokens de ${email}:`, err.message);
        }
    }));

    const allTokens = Array.from(tokenToOwner.keys());
    if (!allTokens.length) return;

    // Envia data-only para Web (o Service Worker exibe UMA única notificação com o botão "Abrir chat")
    // e mantém notification dentro de android para push nativo no Capacitor.
    const message = {
        tokens: allTokens,
        data: {
            chatId: String(chatId),
            title: String(title),
            body: String(body),
            senderEmail: String(senderEmail)
        },
        android: {
            priority: 'high',
            notification: {
                title: String(title),
                body: String(body),
                channelId: 'high_messages',
                sound: 'default',
                icon: 'ic_stat_famly',
                color: '#00a884'
            }
        },
        webpush: {
            headers: {
                Urgency: 'high'
            },
            fcmOptions: {
                link: `/chat.html#${encodeURIComponent(chatId)}`
            }
        }
    };

    try {
        const response = await messaging.sendEachForMulticast(message);
        console.log(`[PUSH] chat=${chatId} enviados=${response.successCount} falhas=${response.failureCount}`);

        // Limpa tokens inválidos ou expirados do Firestore
        const cleanupPromises = [];
        response.responses.forEach((resp, idx) => {
            if (!resp.success && resp.error) {
                const code = resp.error.code;
                if (
                    code === 'messaging/registration-token-not-registered' ||
                    code === 'messaging/invalid-registration-token'
                ) {
                    const badToken = allTokens[idx];
                    const ownerEmail = tokenToOwner.get(badToken);
                    if (ownerEmail) {
                        cleanupPromises.push(
                            db.collection('users').doc(ownerEmail).update({
                                fcmTokens: admin.firestore.FieldValue.arrayRemove(badToken)
                            }).catch(() => {})
                        );
                    }
                }
            }
        });
        if (cleanupPromises.length) await Promise.all(cleanupPromises);
    } catch (err) {
        console.error('[PUSH] Erro ao enviar multicast:', err.message);
    }
}

function startFirestoreWatchers() {
    // 1. Chats individuais
    db.collection('chats')
        .where('updatedAt', '>', serverStartTime)
        .onSnapshot((snapshot) => {
            snapshot.docChanges().forEach((change) => {
                if (change.type !== 'added' && change.type !== 'modified') return;
                const data = change.doc.data() || {};
                const lastMsg = data.lastMessage;
                if (!lastMsg || !lastMsg.senderEmail) return;

                const eventKey = `chat:${change.doc.id}:${lastMsg.clientTs || ''}`;
                if (!markProcessed(eventKey)) return;

                const senderEmail = lastMsg.senderEmail.toLowerCase();
                const participants = Array.isArray(data.participants) ? data.participants : [];
                const recipients = participants
                    .map((p) => String(p).toLowerCase())
                    .filter((p) => p && p !== senderEmail);

                sendPushToRecipients({
                    chatId: change.doc.id,
                    title: lastMsg.senderName || senderEmail,
                    body: buildNotificationBody(lastMsg),
                    senderEmail,
                    recipientEmails: recipients
                });
            });
        }, (err) => {
            console.error('Erro no watcher de chats:', err.message);
        });

    // 2. Grupos
    db.collection('groups')
        .where('updatedAt', '>', serverStartTime)
        .onSnapshot((snapshot) => {
            snapshot.docChanges().forEach((change) => {
                if (change.type !== 'added' && change.type !== 'modified') return;
                const data = change.doc.data() || {};
                const lastMsg = data.lastMessage;
                if (!lastMsg || !lastMsg.senderEmail) return;

                const eventKey = `group:${change.doc.id}:${lastMsg.clientTs || ''}`;
                if (!markProcessed(eventKey)) return;

                const senderEmail = lastMsg.senderEmail.toLowerCase();
                const members = Array.isArray(data.members) ? data.members : [];
                const recipients = members
                    .map((m) => String(m).toLowerCase())
                    .filter((m) => m && m !== senderEmail);

                const groupTitle = data.name || 'Grupo';
                const senderFirst = (lastMsg.senderName || senderEmail).split(' ')[0];

                sendPushToRecipients({
                    chatId: change.doc.id,
                    title: groupTitle,
                    body: `${senderFirst}: ${buildNotificationBody(lastMsg)}`,
                    senderEmail,
                    recipientEmails: recipients
                });
            });
        }, (err) => {
            console.error('Erro no watcher de grupos:', err.message);
        });

    console.log('Watchers do Firestore ativos! Aguardando novas mensagens...');
}

// Servidor HTTP simples para health check (Render / Railway / Fly.io)
const PORT = process.env.PORT || 3000;
const server = http.createServer((req, res) => {
    if (req.url === '/health' || req.url === '/') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok', service: 'famly-notification-server' }));
        return;
    }
    res.writeHead(404);
    res.end();
});

server.listen(PORT, () => {
    console.log(`Health check rodando na porta ${PORT}`);
    startFirestoreWatchers();
});
