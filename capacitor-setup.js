// ==========================================
// CAPACITOR SETUP - PRODUÇÃO (SEM IMPORTS)
// ==========================================

(async function () {
    'use strict';

    window.isCapacitor = typeof Capacitor !== 'undefined' && typeof Capacitor.isNativePlatform === 'function' && Capacitor.isNativePlatform();

    if (!window.isCapacitor) {
        window.capacitorReady = Promise.resolve(false);
        return;
    }

    await new Promise((resolve) => {
        if (Capacitor.isPluginAvailable('App')) {
            resolve();
        } else {
            setTimeout(resolve, 100);
        }
    });

    let pushListenersInitialized = false;

    window.takePicture = async function () {
        try {
            if (!Capacitor.isPluginAvailable('Camera')) {
                throw new Error('Plugin Camera não disponível');
            }
            const photo = await Capacitor.Plugins.Camera.getPhoto({
                quality: 85,
                allowEditing: false,
                resultType: 'Uri',
                source: 'CAMERA'
            });
            return photo.webPath;
        } catch (error) {
            console.error('Erro ao tirar foto:', error);
            return null;
        }
    };

    window.pickFile = async function () {
        try {
            if (!Capacitor.isPluginAvailable('Camera')) {
                throw new Error('Plugin Camera não disponível');
            }
            const photo = await Capacitor.Plugins.Camera.getPhoto({
                quality: 85,
                allowEditing: false,
                resultType: 'Uri',
                source: 'PHOTOS'
            });
            return photo.webPath;
        } catch (error) {
            console.error('Erro ao escolher arquivo:', error);
            return null;
        }
    };

    window.vibrate = async function () {
        try {
            if (!Capacitor.isPluginAvailable('Haptics')) return;
            await Capacitor.Plugins.Haptics.impact({ style: 'MEDIUM' });
        } catch (error) {
            console.error('Erro ao vibrar:', error);
        }
    };

    window.initNativeNotifications = async function () {
        if (!Capacitor.isPluginAvailable('PushNotifications')) {
            return;
        }

        try {
            const PushNotifications = Capacitor.Plugins.PushNotifications;
            const permResult = await PushNotifications.requestPermissions();
            if (permResult.receive !== 'granted') {
                return;
            }

            if (Capacitor.getPlatform && Capacitor.getPlatform() === 'android' && PushNotifications.createChannel) {
                try {
                    await PushNotifications.createChannel({
                        id: 'high_messages',
                        name: 'Mensagens',
                        description: 'Notificações de mensagens',
                        importance: 5,
                        visibility: 1,
                        sound: 'default',
                        vibration: true,
                        lights: true,
                        lightColor: '#00a884'
                    });
                } catch (channelErr) {
                    console.warn('Não foi possível criar canal de notificação:', channelErr);
                }
            }

            if (!pushListenersInitialized) {
                pushListenersInitialized = true;

                await PushNotifications.addListener('registration', (token) => {
                    window.dispatchEvent(new CustomEvent('native-token-ready', {
                        detail: { token: token.value }
                    }));
                });

                await PushNotifications.addListener('registrationError', (error) => {
                    console.error('Erro FCM nativo:', error);
                });

                await PushNotifications.addListener('pushNotificationReceived', (notification) => {
                    window.vibrate();
                    window.dispatchEvent(new CustomEvent('push-received', {
                        detail: notification
                    }));
                });

                await PushNotifications.addListener('pushNotificationActionPerformed', (action) => {
                    const chatId = action?.notification?.data?.chatId;
                    if (chatId) {
                        localStorage.setItem('pending_chat_redirect', chatId);
                        if (window.location.pathname.includes('chat.html')) {
                            window.dispatchEvent(new CustomEvent('open-pending-chat', { detail: { chatId } }));
                        } else {
                            window.location.href = `chat.html#${encodeURIComponent(chatId)}`;
                        }
                    }
                });

                if (Capacitor.isPluginAvailable('App')) {
                    await Capacitor.Plugins.App.addListener('resume', async () => {
                        try {
                            await PushNotifications.removeAllDeliveredNotifications();
                        } catch (e) { /* ignore */ }
                    });
                }
            }

            await PushNotifications.register();
        } catch (error) {
            console.error('Erro nas notificações nativas:', error);
        }
    };

    window.capacitorReady = Promise.resolve(true);
    window.dispatchEvent(new Event('capacitor-ready'));
})();
