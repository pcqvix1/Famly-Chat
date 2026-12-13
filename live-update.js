/**
 * FAMLY CHAT - LIVE UPDATE MANAGER (SELF-HOSTED NO FIREBASE HOSTING - CAPACITOR 9 / @capgo/capacitor-updater)
 */
(async function () {
    'use strict';

    if (!window.isCapacitor) {
        return;
    }

    const CapacitorUpdater = window.Capacitor?.Plugins?.CapacitorUpdater;
    if (!CapacitorUpdater) {
        return;
    }

    const OTA_MANIFEST_URL = 'https://famly-8f61d.web.app/ota/version.json';
    const STORAGE_KEY = 'famly_ota_bundle_id';
    let isChecking = false;

    // Obrigatório em todo boot para confirmar que o bundle abriu sem falhas (evita rollback automático)
    if (typeof CapacitorUpdater.notifyAppReady === 'function') {
        CapacitorUpdater.notifyAppReady().catch(() => {});
    }

    let otaToastTimer = null;

    function copyTextToClipboard(text) {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            return navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
        }
        return Promise.resolve(fallbackCopy(text));
    }

    function fallbackCopy(text) {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try {
            document.execCommand('copy');
        } finally {
            ta.remove();
        }
    }

    function showToast(message, type = 'success', copyPayload = null) {
        const toast = document.getElementById('toast');
        const toastMessage = document.getElementById('toast-message');
        if (!toast || !toastMessage) return;

        const oldBtn = toast.querySelector('.toast-copy-btn');
        if (oldBtn) oldBtn.remove();

        const icon = toast.querySelector('i');
        toastMessage.textContent = message;
        toast.className = 'toast ' + type;
        if (icon) {
            icon.className = type === 'success'
                ? 'bi bi-check-circle-fill'
                : type === 'error'
                    ? 'bi bi-exclamation-circle-fill'
                    : 'bi bi-info-circle-fill';
        }

        if (copyPayload) {
            const copyBtn = document.createElement('button');
            copyBtn.type = 'button';
            copyBtn.className = 'toast-copy-btn';
            copyBtn.textContent = 'Copiar erro';
            copyBtn.addEventListener('click', async () => {
                await copyTextToClipboard(copyPayload);
                copyBtn.textContent = 'Copiado!';
            });
            toast.appendChild(copyBtn);
        }

        toast.classList.add('show');
        clearTimeout(otaToastTimer);
        otaToastTimer = setTimeout(() => toast.classList.remove('show'), copyPayload ? 12000 : 3200);
    }

    async function getCurrentBundleVersion() {
        try {
            const info = await CapacitorUpdater.current();
            const ver = info?.bundle?.version;
            if (ver && ver !== 'builtin') return ver;
        } catch (e) { /* ignore */ }
        return localStorage.getItem(STORAGE_KEY) || 'original';
    }

    async function checkAndUpdate(silent = true) {
        if (isChecking) return;
        isChecking = true;

        try {
            if (!silent) {
                showToast('Verificando atualizações...', 'info');
            }

            const res = await fetch(`${OTA_MANIFEST_URL}?t=${Date.now()}`, { cache: 'no-store' });
            if (!res.ok) {
                throw new Error(`HTTP ${res.status}`);
            }

            const remote = await res.json();
            const targetVersion = remote?.version || remote?.bundleId;
            const downloadUrl = remote?.url;

            if (!targetVersion || !downloadUrl) {
                if (!silent) showToast('Você já está na versão mais recente', 'success');
                return;
            }

            const currentVersion = await getCurrentBundleVersion();
            if (currentVersion === targetVersion) {
                if (!silent) {
                    showToast('Você já está na versão mais recente', 'success');
                }
                return;
            }

            if (!silent) {
                showToast('Baixando atualização...', 'info');
            }

            const headRes = await fetch(downloadUrl, { method: 'HEAD', cache: 'no-store' });
            if (!headRes.ok) {
                throw new Error(`HTTP ${headRes.status} ao acessar o pacote ZIP (${downloadUrl})`);
            }

            if (!remote?.checksum) {
                throw new Error('Manifesto OTA sem checksum SHA-256.');
            }

            const bundle = await CapacitorUpdater.download({
                url: downloadUrl,
                version: targetVersion,
                checksum: remote.checksum
            });

            localStorage.setItem(STORAGE_KEY, targetVersion);

            if (!silent) {
                showToast('Atualização aplicada!', 'success');
            }

            await CapacitorUpdater.set(bundle);
        } catch (error) {
            console.error('Erro ao atualizar OTA:', error);
            if (!silent) {
                const errMsg = error?.message || String(error || 'Erro desconhecido');
                const details = [
                    `Erro OTA: ${errMsg}`,
                    error?.code ? `Code: ${error.code}` : null,
                    `URL: ${OTA_MANIFEST_URL}`,
                    `Capacitor: ${Boolean(window.isCapacitor)}`,
                    error?.stack ? `Stack: ${error.stack}` : null
                ].filter(Boolean).join('\n');
                showToast(`Erro ao verificar atualizações: ${errMsg}`, 'error', details);
            }
        } finally {
            isChecking = false;
        }
    }

    async function getCurrentVersion() {
        try {
            const version = await getCurrentBundleVersion();
            return { id: version, version };
        } catch (error) {
            console.error('Erro ao obter versão:', error);
            return { id: 'original', version: '1.0.0' };
        }
    }

    async function resetToOriginal() {
        try {
            const confirmed = confirm('Deseja reverter para a versão original do APK?');
            if (!confirmed) return;

            showToast('Revertendo...', 'info');
            localStorage.removeItem(STORAGE_KEY);
            await CapacitorUpdater.reset();
        } catch (error) {
            console.error('Erro ao reverter:', error);
            showToast('Erro ao reverter', 'error');
        }
    }

    setTimeout(() => checkAndUpdate(true), 3000);
    setInterval(() => checkAndUpdate(true), 3600000);

    if (window.Capacitor?.Plugins?.App) {
        window.Capacitor.Plugins.App.addListener('appStateChange', ({ isActive }) => {
            if (isActive) {
                checkAndUpdate(true);
            }
        });
    }

    window.LiveUpdateManager = {
        checkForUpdates: () => checkAndUpdate(false),
        getCurrentVersion,
        resetToOriginal
    };
})();
