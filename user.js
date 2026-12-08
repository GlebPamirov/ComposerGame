function openModal(id) {
    const m = document.getElementById(id);
    if (m) m.style.display = 'flex';
}
function closeModal(id) {
    const m = document.getElementById(id);
    if (m) m.style.display = 'none';
}

async function handleLogin() {
    const name = document.getElementById('loginName').value;
    const pass = document.getElementById('loginPassword').value;
    if (!name || !pass) return alert('Введите имя и пароль');

    const res = await userService.login(name, pass);
    if (res.success) {
        alert('Приветствуем, ' + userService.currentUser.name + '!');
        closeModal('authModal');
    } else {
        alert('Ошибка: ' + res.message);
    }
}

function handleLogout() {
    userService.logout();
    closeModal('authModal');
    alert('Вы вышли из системы');
}

async function openStudio() {
    if (window.userService) {
        window.userService.openStudio();
    }
}

async function loadSelectedLesson() {
    if (window.userService) {
        await window.userService.loadSelectedLesson();
    }
}

async function saveStudioProject() {
    if (window.userService) {
        await window.userService.saveStudioProject();
    }
}


class UserService {
    constructor() {
        this.gasUrl = 'https://script.google.com/macros/s/AKfycbxYYVmJbKbEw6V0wNmXFLwzb_5qrKAlrpFSlJZhtovxL8GIiZIkEFxu-ZwVcnLBhr4c/exec';
        this.currentUser = this._safeReadJson('app_user', null);
        this.cachedTasks = this._safeReadJson('daw_cached_tasks_list', []);
        this.cachedUserProjects = this._safeReadJson(this._getUserProjectsCacheKey(), []);
        this.cachedSubmissions = this._safeReadJson(this._getUserSubmissionsCacheKey(), []);
        this.cachedDictationStats = this.loadLocalDictationStats();
        this.currentTaskId = ''; // Храним task_id открытого задания
        this._isFlushingQueue = false;
        this.syncDbPromise = this.initOfflineSyncDB();
    }

    init() {
        this.updateUI();
        this.bindEvents();
        this.bindNetworkListeners();
        this.ensureUserTasksModal();
        // Фоновая предзагрузка заданий, личных работ и отправка оффлайн-очереди при наличии сети
        this.preloadData();
        if (navigator.onLine) {
            this.flushOfflineQueue();
        }
    }

    // --- ЛОКАЛЬНАЯ БАЗА INDEXEDDB ДЛЯ ОФФЛАЙН-ОЧЕРЕДИ И КЭША ФАЙЛОВ УРОКОВ (0 НАГРУЗКИ НА ОЗУ) ---

    initOfflineSyncDB() {
        return new Promise((resolve) => {
            if (!window.indexedDB) return resolve(null);
            const req = indexedDB.open('AmadeusOfflineSyncDB', 1);
            req.onupgradeneeded = (e) => {
                const db = e.target.result;
                if (!db.objectStoreNames.contains('pending_projects')) {
                    db.createObjectStore('pending_projects', { keyPath: 'queueId' });
                }
                if (!db.objectStoreNames.contains('cached_xml_files')) {
                    db.createObjectStore('cached_xml_files', { keyPath: 'fileId' });
                }
            };
            req.onsuccess = (e) => resolve(e.target.result);
            req.onerror = () => resolve(null);
        });
    }

    _safeReadJson(key, fallbackVal) {
        try {
            const raw = localStorage.getItem(key);
            return raw ? JSON.parse(raw) : fallbackVal;
        } catch (e) {
            return fallbackVal;
        }
    }

    _safeWriteJson(key, val) {
        try {
            localStorage.setItem(key, JSON.stringify(val));
        } catch (e) {}
    }

    _getUserProjectsCacheKey() {
        const uid = (this.currentUser && this.currentUser.id) ? String(this.currentUser.id) : 'guest';
        return `daw_cached_projects_${uid}`;
    }

    _getUserSubmissionsCacheKey() {
        const uid = (this.currentUser && this.currentUser.id) ? String(this.currentUser.id) : 'guest';
        return `daw_cached_submissions_${uid}`;
    }

    async cacheXmlFileLocally(fileId, content) {
        if (!fileId || !content) return;
        const db = await this.syncDbPromise;
        if (!db) return;
        try {
            const tx = db.transaction('cached_xml_files', 'readwrite');
            const store = tx.objectStore('cached_xml_files');
            store.put({ fileId: String(fileId), content, updatedAt: Date.now() });

            // Ограничиваем локальный кэш уроков 30 последними файлами, чтобы не раздувать диск
            const allReq = store.getAll();
            allReq.onsuccess = () => {
                const items = allReq.result || [];
                if (items.length > 30) {
                    items.sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0));
                    const toDelete = items.slice(0, items.length - 30);
                    toDelete.forEach(old => store.delete(old.fileId));
                }
            };
        } catch (e) {}
    }

    async getCachedXmlFileLocally(fileId) {
        if (!fileId) return null;
        const db = await this.syncDbPromise;
        if (!db) return null;
        return new Promise((resolve) => {
            try {
                const tx = db.transaction('cached_xml_files', 'readonly');
                const req = tx.objectStore('cached_xml_files').get(String(fileId));
                req.onsuccess = () => resolve(req.result ? req.result.content : null);
                req.onerror = () => resolve(null);
            } catch (e) {
                resolve(null);
            }
        });
    }

    async enqueueOfflineProject(projectPayload) {
        const db = await this.syncDbPromise;
        if (!db) return false;
        return new Promise((resolve) => {
            try {
                const tx = db.transaction('pending_projects', 'readwrite');
                tx.objectStore('pending_projects').put(projectPayload);
                tx.oncomplete = () => resolve(true);
                tx.onerror = () => resolve(false);
            } catch (e) {
                resolve(false);
            }
        });
    }

    async getAllPendingProjects() {
        const db = await this.syncDbPromise;
        if (!db) return [];
        return new Promise((resolve) => {
            try {
                const tx = db.transaction('pending_projects', 'readonly');
                const req = tx.objectStore('pending_projects').getAll();
                req.onsuccess = () => resolve(req.result || []);
                req.onerror = () => resolve([]);
            } catch (e) {
                resolve([]);
            }
        });
    }

    async removePendingProject(queueId) {
        const db = await this.syncDbPromise;
        if (!db) return;
        return new Promise((resolve) => {
            try {
                const tx = db.transaction('pending_projects', 'readwrite');
                tx.objectStore('pending_projects').delete(queueId);
                tx.oncomplete = () => resolve(true);
                tx.onerror = () => resolve(false);
            } catch (e) {
                resolve(false);
            }
        });
    }

    bindNetworkListeners() {
        window.addEventListener('online', () => {
            console.log('[PWA Sync] Соединение восстановлено. Запуск фоновой синхронизации...');
            this.updateUI();
            this.flushOfflineQueue();
            this.preloadData();
        });

        window.addEventListener('offline', () => {
            console.log('[PWA Sync] Переход в автономный оффлайн-режим.');
            this.updateUI();
        });
    }

    /**
     * Фоновая досылка всех оффлайн-проектов, аудиосэмплов и статистики диктантов при появлении интернета
     */
    async flushOfflineQueue() {
        if (!navigator.onLine || this._isFlushingQueue) return;
        this._isFlushingQueue = true;

        try {
            // 1. Досылаем отложенную статистику диктанта, если она менялась оффлайн
            const pendingDictKey = `${this.getDictationCacheKey()}_dirty`;
            if (localStorage.getItem(pendingDictKey) === '1' && this.currentUser && this.currentUser.id) {
                const localStats = this.loadLocalDictationStats();
                const dictRes = await this._sendDictationStatsToServer(localStats);
                if (dictRes && dictRes.success) {
                    localStorage.removeItem(pendingDictKey);
                    console.log('[PWA Sync] Оффлайн-статистика диктанта успешно синхронизирована с БД.');
                }
            }

            // 2. Досылаем отложенные сохраненные проекты ученика (вместе с выгрузкой аудиосэмплов в папку Samples!)
            const pendingProjects = await this.getAllPendingProjects();
            if (pendingProjects.length > 0) {
                for (const item of pendingProjects) {
                    let xmlToUpload = item.xmlData;

                    // Если в проекте были локальные сэмплы без driveFileId — выгружаем их сейчас и обновляем тег в XML
                    if (window.audioSampleManager) {
                        xmlToUpload = await this._patchOfflineXmlSamplesIfNeeded(xmlToUpload, item.userName);
                    }

                    const res = await this._postStudentProjectToServer(
                        item.userId,
                        item.userName,
                        item.title,
                        item.comment,
                        xmlToUpload,
                        item.taskId
                    );

                    if (res && res.success) {
                        await this.removePendingProject(item.queueId);
                        console.log('[PWA Sync] Оффлайн-проект успешно выгружен на Google Диск:', item.title);
                    }
                }
                this.loadUserProjectsFromDrive();
            }
        } catch (err) {
            console.warn('[PWA Sync] Фоновая синхронизация отложена:', err);
        } finally {
            this._isFlushingQueue = false;
        }
    }

    /**
     * Если проект сохранялся оффлайн с новыми MP3/WAV сэмплами, при появлении сети выгружает эти сэмплы
     * из IndexedDB в папку Samples ученика и вписывает полученные driveFileId внутрь сохраненного MusicXML
     */
    async _patchOfflineXmlSamplesIfNeeded(xmlText, userName) {
        if (!xmlText || !window.audioSampleManager) return xmlText;
        const match = xmlText.match(/<miscellaneous-field name="amadeus-daw-fx">([^<]+)<\/miscellaneous-field>/);
        if (!match || !match[1]) return xmlText;

        try {
            const parsed = JSON.parse(decodeURIComponent(match[1]));
            const sourcesList = parsed?.audioMeta?.sourcesMeta;
            if (!Array.isArray(sourcesList) || sourcesList.length === 0) return xmlText;

            let modified = false;
            const mgr = window.audioSampleManager;

            for (const sMeta of sourcesList) {
                if (sMeta.driveFileId) continue;

                const cached = await mgr.loadSourceFromIDB(sMeta.id);
                let transientBase64 = null;
                if (cached?.arrayBuffer) {
                    transientBase64 = mgr.arrayBufferToBase64(cached.arrayBuffer);
                } else if (cached?.base64) {
                    transientBase64 = cached.base64;
                }
                if (!transientBase64) continue;

                const response = await fetch(this.gasUrl, {
                    method: 'POST',
                    mode: 'cors',
                    redirect: 'follow',
                    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                    body: JSON.stringify({
                        action: 'uploadAudioSample',
                        userName: userName || 'Ученик',
                        fileName: sMeta.fileName || `${sMeta.id}.mp3`,
                        mimeType: sMeta.mimeType || 'audio/mpeg',
                        base64Data: transientBase64
                    })
                });
                transientBase64 = null;

                const res = await response.json();
                if (res && res.success && res.fileId) {
                    sMeta.driveFileId = res.fileId;
                    modified = true;

                    const inRam = mgr.sources.get(sMeta.id);
                    if (inRam) inRam.driveFileId = res.fileId;
                    await mgr.saveSourceToIDB({ id: sMeta.id, fileName: sMeta.fileName, mimeType: sMeta.mimeType, driveFileId: res.fileId });
                }
            }

            if (modified) {
                const updatedEncoded = encodeURIComponent(JSON.stringify(parsed));
                return xmlText.replace(
                    /<miscellaneous-field name="amadeus-daw-fx">[^<]+<\/miscellaneous-field>/,
                    `<miscellaneous-field name="amadeus-daw-fx">${updatedEncoded}</miscellaneous-field>`
                );
            }
        } catch (e) {
            console.warn('[PWA Sync] Не удалось обновить ссылки сэмплов в оффлайн-XML:', e);
        }
        return xmlText;
    }

    preloadData() {
        if (!navigator.onLine) return;
        this.loadTasksFromDrive();
        if (this.currentUser) {
            this.loadUserProjectsFromDrive();
            this.loadDictationStats();
            if (String(this.currentUser.id) === '1' && window.teacherService) {
                window.teacherService.preloadSubmissions();
            }
        }
    }

    getDictationCacheKey() {
        const uid = (this.currentUser && this.currentUser.id) ? String(this.currentUser.id) : 'guest';
        return `daw_dictation_stats_${uid}`;
    }

    getDictationMasteryKey() {
        const uid = (this.currentUser && this.currentUser.id) ? String(this.currentUser.id) : 'guest';
        return `daw_dictation_mastery_${uid}`;
    }

    loadLocalDictationStats() {
        let base = { level: 1, count: 0, percent: 0, perfectCount: 0, subTier: 0 };
        try {
            const raw = localStorage.getItem(this.getDictationCacheKey());
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && typeof parsed === 'object') {
                    base.level = Math.max(1, Math.min(100, parseInt(parsed.level, 10) || 1));
                    base.count = Math.max(0, parseInt(parsed.count, 10) || 0);
                    base.percent = Math.max(0, Math.min(100, Math.round(parseFloat(parsed.percent) || 0)));
                    if (parsed.perfectCount !== undefined) {
                        base.perfectCount = Math.max(0, Math.min(5, parseInt(parsed.perfectCount, 10) || 0));
                    }
                    if (parsed.subTier !== undefined) {
                        base.subTier = Math.max(-2, Math.min(2, parseInt(parsed.subTier, 10) || 0));
                    }
                }
            }

            // Синхронизируем с локальным ключом мастерства из dictation.js (если он свежее)
            const rawMastery = localStorage.getItem(this.getDictationMasteryKey());
            if (rawMastery) {
                const mParsed = JSON.parse(rawMastery);
                if (mParsed && parseInt(mParsed.level, 10) === base.level) {
                    base.perfectCount = Math.max(0, Math.min(5, parseInt(mParsed.perfectCount, 10) || 0));
                    base.subTier = Math.max(-2, Math.min(2, parseInt(mParsed.subTier, 10) || 0));
                }
            }
        } catch (e) {}
        return base;
    }

    saveLocalDictationStats(stats, syncMasteryStorage = false) {
        const existing = this.loadLocalDictationStats();
        const level = Math.max(1, Math.min(100, parseInt(stats.level, 10) || 1));
        const count = Math.max(0, parseInt(stats.count, 10) || 0);
        const percent = Math.max(0, Math.min(100, Math.round(parseFloat(stats.percent) || 0)));

        const perfectCount = stats.perfectCount !== undefined
            ? Math.max(0, Math.min(5, parseInt(stats.perfectCount, 10) || 0))
            : (existing.level === level ? existing.perfectCount : 0);

        const subTier = stats.subTier !== undefined
            ? Math.max(-2, Math.min(2, parseInt(stats.subTier, 10) || 0))
            : (existing.level === level ? existing.subTier : 0);

        const clean = { level, count, percent, perfectCount, subTier };
        this.cachedDictationStats = clean;

        try {
            localStorage.setItem(this.getDictationCacheKey(), JSON.stringify(clean));

            if (syncMasteryStorage) {
                let prevScore = null;
                try {
                    const prevM = JSON.parse(localStorage.getItem(this.getDictationMasteryKey()));
                    if (prevM && prevM.lastScore !== undefined) prevScore = prevM.lastScore;
                } catch (err) {}

                localStorage.setItem(this.getDictationMasteryKey(), JSON.stringify({
                    level: clean.level,
                    perfectCount: clean.perfectCount,
                    subTier: clean.subTier,
                    lastScore: prevScore
                }));
            }
        } catch (e) {}

        return clean;
    }

    async loadDictationStats() {
        this.cachedDictationStats = this.loadLocalDictationStats();

        if (!this.currentUser || !this.currentUser.id || !navigator.onLine) {
            return { success: true, stats: this.cachedDictationStats };
        }

        // Если локальная статистика менялась оффлайн и еще не отправлена — не перетираем её старыми данными с сервера!
        const pendingDictKey = `${this.getDictationCacheKey()}_dirty`;
        if (localStorage.getItem(pendingDictKey) === '1') {
            await this.flushOfflineQueue();
            return { success: true, stats: this.cachedDictationStats };
        }

        try {
            const response = await fetch(this.gasUrl, {
                method: 'POST',
                mode: 'cors',
                redirect: 'follow',
                headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                body: JSON.stringify({
                    action: 'getDictationStats',
                    userId: this.currentUser.id,
                    userName: this.currentUser.name || ''
                })
            });
            const res = await response.json();
            if (res && res.success && res.stats) {
                const synced = this.saveLocalDictationStats(res.stats, true);
                return { success: true, stats: synced };
            }
        } catch (e) {
            console.warn('[Dictation] Не удалось загрузить статистику с сервера, используется локальный кэш:', e);
        }

        return { success: true, stats: this.cachedDictationStats };
    }

    async _sendDictationStatsToServer(clean, sessionScore) {
        const response = await fetch(this.gasUrl, {
            method: 'POST',
            mode: 'cors',
            redirect: 'follow',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({
                action: 'updateDictationStats',
                userId: this.currentUser.id,
                userName: this.currentUser.name || '',
                dictation_level: clean.level,
                dictaion_numbers: clean.count,
                dictaion_percent: clean.percent,
                perfectCount: clean.perfectCount,
                subTier: clean.subTier,
                sessionScore: sessionScore
            })
        });
        return await response.json();
    }

    async saveDictationStats(statsUpdate) {
        let masteryPerfect = statsUpdate.perfectCount;
        let masterySubTier = statsUpdate.subTier;

        try {
            const rawMastery = localStorage.getItem(this.getDictationMasteryKey());
            if (rawMastery) {
                const mParsed = JSON.parse(rawMastery);
                if (mParsed) {
                    if (masteryPerfect === undefined && mParsed.perfectCount !== undefined) {
                        masteryPerfect = mParsed.perfectCount;
                    }
                    if (masterySubTier === undefined && mParsed.subTier !== undefined) {
                        masterySubTier = mParsed.subTier;
                    }
                }
            }
        } catch (e) {}

        const clean = this.saveLocalDictationStats({
            ...statsUpdate,
            perfectCount: masteryPerfect,
            subTier: masterySubTier
        }, false);

        if (!this.currentUser || !this.currentUser.id) {
            return { success: true, stats: clean, localOnly: true };
        }

        const pendingDictKey = `${this.getDictationCacheKey()}_dirty`;

        if (!navigator.onLine) {
            try { localStorage.setItem(pendingDictKey, '1'); } catch (e) {}
            return { success: true, stats: clean, queuedOffline: true };
        }

        try {
            const res = await this._sendDictationStatsToServer(clean, statsUpdate.sessionScore);
            if (res && res.success) {
                localStorage.removeItem(pendingDictKey);
                if (res.stats) {
                    this.saveLocalDictationStats(res.stats, true);
                }
            }
            return res;
        } catch (e) {
            try { localStorage.setItem(pendingDictKey, '1'); } catch (err) {}
            console.warn('[Dictation] Сеть недоступна, статистика поставлена в очередь синхронизации.');
            return { success: true, stats: clean, queuedOffline: true };
        }
    }

    bindEvents() {
        const authBtn = document.getElementById('authModalBtn') || document.getElementById('btn-auth');
        if (authBtn) {
            authBtn.addEventListener('click', (e) => {
                e.preventDefault();
                this.openModal('authModal');
            });
        }

        document.getElementById('btn-close-modal')?.addEventListener('click', () => this.closeModal('authModal'));
        document.getElementById('btn-submit-login')?.addEventListener('click', () => this.handleLogin());
        document.getElementById('btn-submit-logout')?.addEventListener('click', () => this.handleLogout());

        document.getElementById('btn-studio')?.addEventListener('click', () => {
            if (this.currentUser && String(this.currentUser.id) === '1') {
                window.teacherService?.openTeacherPanel();
            } else {
                this.openStudio();
            }
        });
        document.getElementById('btn-close-studio-modal')?.addEventListener('click', () => this.closeModal('studioModal'));
        document.getElementById('btn-load-lesson')?.addEventListener('click', () => this.loadSelectedLesson());
        document.getElementById('btn-load-user-project')?.addEventListener('click', () => this.loadSelectedUserProject());
        document.getElementById('btn-save-studio-project')?.addEventListener('click', () => this.saveStudioProject());

        document.querySelectorAll('.exercise-btn').forEach(btn => {
            btn.addEventListener('click', (e) => this.handleExerciseClick(e.currentTarget.dataset.type));
        });

        document.querySelectorAll('.game-btn').forEach(btn => {
            btn.addEventListener('click', (e) => this.handleGameClick(e.currentTarget.dataset.type));
        });
    }

    ensureUserTasksModal() {
        if (document.getElementById('userTasksModal')) return;

        const modal = document.createElement('div');
        modal.id = 'userTasksModal';
        modal.style.cssText = 'display:none; position:fixed; top:0; left:0; width:100%; height:100%; background:rgba(10, 12, 16, 0.8); backdrop-filter:blur(6px); z-index:99999; align-items:center; justify-content:center;';

        modal.innerHTML = `
            <div style="background:#1e222d; color:#e1e6ed; border:1px solid #2d3345; box-shadow:0 20px 50px rgba(0, 0, 0, 0.7); border-radius:12px; max-width:850px; width:92%; max-height:85vh; overflow-y:auto; padding:24px; position:relative; font-family:var(--font-main, sans-serif);">
                <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid #2d3345; padding-bottom:12px; margin-bottom:16px;">
                    <h3 id="user-tasks-modal-title" style="margin:0; font-size:18px; color:#ffffff; font-weight:600;">Список выполненных и отправленных работ</h3>
                    <button id="btn-close-user-tasks" style="background:none; border:none; font-size:24px; cursor:pointer; color:#8c9ba5; line-height:1; transition:color 0.2s ease;">&times;</button>
                </div>
                <div id="user-tasks-table-container">
                    <!-- Таблица работ -->
                </div>
            </div>
        `;

        document.body.appendChild(modal);

        document.getElementById('btn-close-user-tasks')?.addEventListener('click', () => {
            modal.style.display = 'none';
        });
    }

    openModal(id) {
        const m = document.getElementById(id);
        if (m) m.style.display = 'flex';
    }

    closeModal(id) {
        const m = document.getElementById(id);
        if (m) m.style.display = 'none';
    }

    async login(name, password) {
        if (!navigator.onLine) {
            return { success: false, message: 'Для входа в новый аккаунт требуется подключение к интернету' };
        }
        try {
            console.log('[Auth] Отправка запроса авторизации для:', name);
            const response = await fetch(this.gasUrl, {
                method: 'POST',
                mode: 'cors',
                redirect: 'follow',
                headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                body: JSON.stringify({ action: 'login', name, password })
            });

            const result = await response.json();
            if (result.success) {
                console.log('[Auth] Успешный вход:', result.user);
                this.currentUser = result.user;
                localStorage.setItem('app_user', JSON.stringify(this.currentUser));
                this.cachedUserProjects = this._safeReadJson(this._getUserProjectsCacheKey(), []);
                this.cachedSubmissions = this._safeReadJson(this._getUserSubmissionsCacheKey(), []);
                this.cachedDictationStats = this.loadLocalDictationStats();
                this.updateUI();

                this.preloadData();
                this.flushOfflineQueue();

                return { success: true };
            } else {
                console.warn('[Auth] Ошибка авторизации:', result.message);
                return { success: false, message: result.message };
            }
        } catch (err) {
            console.error('[Auth] Ошибка соединения:', err);
            return { success: false, message: 'Ошибка подключения к серверу' };
        }
    }

    logout() {
        console.log('[Auth] Выход из системы пользователя:', this.currentUser?.name);
        this.currentUser = null;
        this.cachedUserProjects = [];
        this.cachedSubmissions = [];
        this.currentTaskId = '';
        localStorage.removeItem('app_user');
        this.cachedDictationStats = this.loadLocalDictationStats();
        this.updateUI();
    }

    async handleLogin() {
        const name = document.getElementById('loginName')?.value;
        const pass = document.getElementById('loginPassword')?.value;
        if (!name || !pass) {
            alert('Введите имя пользователя и пароль');
            return;
        }

        const res = await this.login(name, pass);
        if (res.success) {
            console.log(`[Auth] Приветствуем, ${this.currentUser.name}!`);
            this.closeModal('authModal');
        } else {
            alert('Ошибка входа: ' + (res.message || 'Неверные данные'));
        }
    }

    handleLogout() {
        this.logout();
        this.closeModal('authModal');
        console.log('[Auth] Вы успешно вышли из системы');
    }

    updateUI() {
        const authBtn = document.getElementById('authModalBtn') || document.getElementById('btn-auth');
        const studioBtn = document.getElementById('btn-studio');
        const offlineSuffix = navigator.onLine ? '' : ' • Оффлайн';

        if (this.currentUser) {
            const isTeacher = String(this.currentUser.id) === '1';

            if (authBtn) {
                authBtn.innerText = `${this.currentUser.name}${isTeacher ? ' (Учитель)' : ''}${offlineSuffix}`;
            }
            if (studioBtn) {
                studioBtn.style.display = 'inline-block';
                studioBtn.innerText = isTeacher ? 'Меню учителя' : 'Режим обучения';
            }
        } else {
            if (authBtn) authBtn.innerText = `Авторизация${offlineSuffix}`;
            if (studioBtn) studioBtn.style.display = 'none';
        }
    }

    async openStudio() {
        this.openModal('studioModal');

        // 1. Мгновенно отображаем закэшированные списки (работает даже оффлайн!)
        this.renderTasksSelect();
        this.renderUserProjectsSelect();

        if (!navigator.onLine) {
            this.renderOfflineProgressSummary();
            return;
        }

        // 2. При наличии интернета обновляем данные с сервера
        const tasksPromise = this.loadTasksFromDrive().then(() => this.renderTasksSelect());
        let projectsPromise = Promise.resolve();

        if (this.currentUser) {
            projectsPromise = this.loadUserProjectsFromDrive().then(() => this.renderUserProjectsSelect());
            this.loadDictationStats();
        }

        await Promise.all([tasksPromise, projectsPromise]);
        this.updateProgressAndAchievements(this.cachedTasks || []);
    }

    renderTasksSelect() {
        const selectTask = document.getElementById('select-lessons-list');
        if (!selectTask) return;

        if (this.cachedTasks && this.cachedTasks.length > 0) {
            selectTask.innerHTML = '<option value="">-- Выберите задание --</option>';
            this.cachedTasks.forEach(task => {
                const opt = document.createElement('option');
                opt.value = task.id;
                opt.dataset.fileId = task.fileId;
                opt.innerText = task.name;
                selectTask.appendChild(opt);
            });
        } else {
            selectTask.innerHTML = `<option value="">${navigator.onLine ? 'Задания не найдены' : 'Оффлайн (нет кэша заданий)'}</option>`;
        }
    }

    renderUserProjectsSelect() {
        const selectUserProjects = document.getElementById('select-user-projects-list');
        if (!selectUserProjects) return;

        if (!this.currentUser) {
            selectUserProjects.innerHTML = '<option value="">Требуется авторизация</option>';
            return;
        }

        if (this.cachedUserProjects && this.cachedUserProjects.length > 0) {
            selectUserProjects.innerHTML = '<option value="">-- Выберите вашу работу --</option>';
            this.cachedUserProjects.forEach(file => {
                const opt = document.createElement('option');
                opt.value = file.id;
                opt.innerText = file.name;
                selectUserProjects.appendChild(opt);
            });
        } else {
            selectUserProjects.innerHTML = '<option value="">Сохраненные работы не найдены</option>';
        }
    }

    async loadTasksFromDrive() {
        if (!navigator.onLine) return { success: true, tasks: this.cachedTasks };
        try {
            const response = await fetch(this.gasUrl, {
                method: 'POST',
                mode: 'cors',
                redirect: 'follow',
                headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                body: JSON.stringify({ action: 'getTasksFromDrive' })
            });
            const res = await response.json();
            if (res.success && res.tasks) {
                this.cachedTasks = res.tasks;
                this._safeWriteJson('daw_cached_tasks_list', res.tasks);
            }
            return res;
        } catch (e) {
            console.error('[Drive] Ошибка загрузки заданий:', e);
            return { success: false, tasks: this.cachedTasks };
        }
    }

    async loadUserProjectsFromDrive() {
        if (!this.currentUser) return { success: false, files: [] };
        if (!navigator.onLine) return { success: true, files: this.cachedUserProjects };
        try {
            const response = await fetch(this.gasUrl, {
                method: 'POST',
                mode: 'cors',
                redirect: 'follow',
                headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                body: JSON.stringify({
                    action: 'getUserSavedProjects',
                    userId: this.currentUser.id,
                    userName: this.currentUser.name
                })
            });
            const res = await response.json();
            if (res.success && res.files) {
                this.cachedUserProjects = res.files;
                this._safeWriteJson(this._getUserProjectsCacheKey(), res.files);
            }
            return res;
        } catch (e) {
            console.error('[Drive] Ошибка загрузки личных работ:', e);
            return { success: false, files: this.cachedUserProjects };
        }
    }

    async loadFileContent(fileId) {
        if (navigator.onLine) {
            try {
                const response = await fetch(this.gasUrl, {
                    method: 'POST',
                    mode: 'cors',
                    redirect: 'follow',
                    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                    body: JSON.stringify({ action: 'getFileContent', fileId })
                });
                const res = await response.json();
                if (res && res.success && res.content) {
                    await this.cacheXmlFileLocally(fileId, res.content);
                    return res;
                }
            } catch (err) {
                console.warn('[Studio] Сеть недоступна, пробуем открыть локальную копию файла:', fileId);
            }
        }

        const cachedContent = await this.getCachedXmlFileLocally(fileId);
        if (cachedContent) {
            return { success: true, content: cachedContent, fromOfflineCache: true };
        }
        return { success: false, message: 'Файл еще не сохранен в оффлайн-кэше этого компьютера.' };
    }

    async loadSelectedLesson() {
        const select = document.getElementById('select-lessons-list');
        if (!select || !select.value) return alert('Выберите задание из списка');

        const selectedOption = select.options[select.selectedIndex];
        this.currentTaskId = select.value;

        const fileId = selectedOption.dataset.fileId || select.value;
        await this.applyFileToEditor(fileId);
    }

    async loadSelectedUserProject() {
        const select = document.getElementById('select-user-projects-list');
        const fileId = select?.value;
        if (!fileId) return alert('Выберите личную работу из списка');

        this.currentTaskId = '';
        await this.applyFileToEditor(fileId);
    }

    async applyFileToEditor(fileId) {
        const editorInstance = window.editor || (typeof editor !== 'undefined' ? editor : null);
        if (!editorInstance) {
            alert('Ошибка: Редактор нот не найден на странице');
            return;
        }

        console.log('[Studio] Загрузка файла ID:', fileId);
        const res = await this.loadFileContent(fileId);

        if (res.success && res.content) {
            // ВАЖНО: Вызываем глобальный window.importMusicXML, чтобы сработал мост эффектов и папки Samples!
            const importerFn = (typeof window.importMusicXML === 'function')
                ? window.importMusicXML
                : (typeof importMusicXML === 'function' ? importMusicXML : null);

            if (importerFn) {
                importerFn(res.content, editorInstance);

                this.closeModal('studioModal');
                const teacherModal = document.getElementById('teacherModal');
                if (teacherModal) teacherModal.style.display = 'none';
            } else {
                alert('Ошибка: Функция importMusicXML не доступна');
            }
        } else {
            alert('Не удалось получить содержимое файла: ' + (res.message || 'проверьте подключение к сети'));
        }
    }

    async saveStudioProject() {
        const titleInput = document.getElementById('studio-project-title') || document.getElementById('track-title-input');
        const commentInput = document.getElementById('studio-project-comment');
        const taskSelect = document.getElementById('select-lessons-list');

        const rawTitle = titleInput ? titleInput.value.trim() : '';
        const comment = commentInput ? commentInput.value.trim() : '';
        const taskId = this.currentTaskId || (taskSelect ? taskSelect.value : '');

        if (!rawTitle) return alert('Введите название работы');

        const userName = (this.currentUser && this.currentUser.name)
            ? this.currentUser.name.trim()
            : 'Ученик';

        const title = rawTitle.startsWith(`${userName} - `) ? rawTitle : `${userName} - ${rawTitle}`;

        const editorInstance = window.editor || (typeof editor !== 'undefined' ? editor : null);
        if (!editorInstance) return alert('Редактор не найден');

        const btn = document.getElementById('btn-save-studio-project');
        if (btn) {
            btn.innerText = 'Сохранение...';
            btn.disabled = true;
        }

        let xmlData = '';
        try {
            // Если мы онлайн — сразу выгружаем новые аудиосэмплы в подпапку Samples ученика
            if (navigator.onLine && window.audioSampleManager) {
                await window.audioSampleManager.syncAllSamplesToGoogleDrive(this.gasUrl, userName);
            }

            // ВАЖНО: Вызываем глобальный window.buildMusicXMLString, чтобы вшить метаданные эффектов и ссылки Samples!
            const builderFn = (typeof window.buildMusicXMLString === 'function')
                ? window.buildMusicXMLString
                : (typeof buildMusicXMLString === 'function' ? buildMusicXMLString : null);

            if (builderFn) {
                xmlData = builderFn(editorInstance, title);
            } else {
                throw new Error('Функция buildMusicXMLString не найдена');
            }
        } catch (e) {
            console.error('[Studio] Ошибка сборки XML:', e);
            if (btn) {
                btn.innerText = 'Сохранить';
                btn.disabled = false;
            }
            return alert('Ошибка при формировании нотного файла');
        }

        if (!xmlData || xmlData.trim() === '') {
            if (btn) {
                btn.innerText = 'Сохранить';
                btn.disabled = false;
            }
            return alert('Не удалось сформировать нотный файл.');
        }

        // Параллельно обновляем локальный автокэш редактора
        if (typeof editorInstance.saveProjectToCache === 'function') {
            editorInstance.saveProjectToCache(true);
        }

        console.log('[Studio] Сохранение проекта под именем:', title, 'с taskId:', taskId);
        const res = await this.saveStudentProject(title, comment, xmlData, taskId);

        if (btn) {
            btn.innerText = 'Сохранить';
            btn.disabled = false;
        }

        if (res.success) {
            alert(res.message || 'Проект успешно сохранен!');
            this.closeModal('studioModal');
            if (navigator.onLine) {
                this.loadUserProjectsFromDrive();
            }
        } else {
            alert('Ошибка сохранения: ' + (res.message || 'Неизвестная ошибка'));
        }
    }

    async _postStudentProjectToServer(userId, userName, title, comment, xmlData, taskId) {
        const response = await fetch(this.gasUrl, {
            method: 'POST',
            mode: 'cors',
            redirect: 'follow',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({
                action: 'saveStudentProject',
                userId: userId,
                userName: userName,
                title: title,
                comment: comment,
                fileData: xmlData,
                taskId: taskId
            })
        });
        return await response.json();
    }

    async saveStudentProject(title, comment, xmlData, taskId = '') {
        const userId = this.currentUser ? this.currentUser.id : null;
        const userName = this.currentUser ? this.currentUser.name : 'Аноним';

        if (!navigator.onLine) {
            const queued = await this.enqueueOfflineProject({
                queueId: 'proj_' + Date.now(),
                userId,
                userName,
                title,
                comment,
                xmlData,
                taskId,
                createdAt: Date.now()
            });
            return queued
                ? { success: true, message: 'Вы оффлайн: проект надёжно сохранён на ПК и автоматически отправится в облако при появлении интернета!' }
                : { success: false, message: 'Не удалось сохранить оффлайн-копию проекта' };
        }

        try {
            return await this._postStudentProjectToServer(userId, userName, title, comment, xmlData, taskId);
        } catch (e) {
            console.warn('[Studio] Обрыв сети при отправке, переводим проект в оффлайн-очередь:', e);
            const queued = await this.enqueueOfflineProject({
                queueId: 'proj_' + Date.now(),
                userId,
                userName,
                title,
                comment,
                xmlData,
                taskId,
                createdAt: Date.now()
            });
            if (queued) {
                return {
                    success: true,
                    message: 'Связь с сервером прервалась — проект сохранён локально и автоматически синхронизируется при появлении сети!'
                };
            }
            return { success: false, message: 'Ошибка сети при отправке файла' };
        }
    }

    renderOfflineProgressSummary() {
        const progressContainer = document.getElementById('progress-status-container');
        const achievementsContainer = document.getElementById('achievements-container');
        if (!this.currentUser) return;

        const doneCount = (this.cachedSubmissions || []).filter(s => String(s.isCompleted).trim() === '1').length;
        const totalCount = (this.cachedTasks || []).length;

        if (progressContainer) {
            progressContainer.innerHTML = `
                <div class="progress-summary" style="margin-bottom:12px; font-weight:600; color:#e2e8f0; font-size:15px;">
                    Оффлайн-кэш: сдано ${doneCount} из ${totalCount}
                </div>
                <button id="btn-open-user-tasks-modal" style="padding:8px 16px; background:#2196F3; color:#ffffff; border:none; border-radius:6px; cursor:pointer; font-weight:bold; font-size:13px;">📋 Просмотр заданий</button>
            `;
            document.getElementById('btn-open-user-tasks-modal')?.addEventListener('click', () => this.openUserTasksModal());
        }

        if (achievementsContainer) {
            achievementsContainer.innerHTML = `
                <div class="badges-grid">
                    <div class="badge-card ${doneCount >= 1 ? 'unlocked' : 'locked'}"><div class="badge-icon">🎵</div><div class="badge-title">Первый шаг</div></div>
                    <div class="badge-card ${doneCount >= 5 ? 'unlocked' : 'locked'}"><div class="badge-icon">🎼</div><div class="badge-title">Знаток</div></div>
                    <div class="badge-card ${doneCount >= 10 ? 'unlocked' : 'locked'}"><div class="badge-icon">👑</div><div class="badge-title">Маэстро</div></div>
                </div>
            `;
        }
    }

    async updateProgressAndAchievements(allTasks) {
        const progressContainer = document.getElementById('progress-status-container');
        const achievementsContainer = document.getElementById('achievements-container');

        if (!this.currentUser) {
            if (progressContainer) progressContainer.innerHTML = '<em>Авторизуйтесь для просмотра прогресса</em>';
            if (achievementsContainer) achievementsContainer.innerHTML = '<em>Авторизуйтесь для просмотра наград</em>';
            return;
        }

        try {
            const response = await fetch(this.gasUrl, {
                method: 'POST',
                mode: 'cors',
                redirect: 'follow',
                headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                body: JSON.stringify({ action: 'getUserProgress', userId: this.currentUser.id })
            });
            const data = await response.json();

            const completedTaskNames = data.completedTasks || [];
            const revisionTaskNames = data.revisionTasks || [];
            this.cachedSubmissions = data.submissions || [];
            this._safeWriteJson(this._getUserSubmissionsCacheKey(), this.cachedSubmissions);

            const taskItems = (allTasks || []).map(task => {
                const taskName = task.name;
                const taskId = task.id;
                let status = 'pending';

                if (completedTaskNames.includes(taskName) || (taskId && completedTaskNames.includes(taskId))) {
                    status = 'done';
                } else if (revisionTaskNames.includes(taskName) || (taskId && revisionTaskNames.includes(taskId))) {
                    status = 'revision';
                } else {
                    const foundSub = this.cachedSubmissions.find(s =>
                        (s.taskId && taskId && s.taskId === taskId) ||
                        (s.taskName && (s.taskName === taskName || s.taskName.includes(taskName)))
                    );

                    if (foundSub) {
                        const comp = String(foundSub.isCompleted).trim();
                        if (comp === '1') status = 'done';
                        else if (comp === '-1') status = 'revision';
                    }
                }
                return { id: taskId, name: taskName, status };
            });

            const doneCount = taskItems.filter(t => t.status === 'done').length;
            const totalCount = (allTasks || []).length;

            if (progressContainer) {
                let html = `<div class="progress-summary" style="margin-bottom:12px; font-weight:600; color:#e2e8f0; font-size:15px;">Выполнено ${doneCount} из ${totalCount} заданий</div>`;
                html += `<button id="btn-open-user-tasks-modal" style="padding:8px 16px; background:#2196F3; color:#ffffff; border:none; border-radius:6px; cursor:pointer; font-weight:bold; font-size:13px; transition:background 0.2s;">📋 Просмотр заданий</button>`;
                progressContainer.innerHTML = html;

                document.getElementById('btn-open-user-tasks-modal')?.addEventListener('click', () => {
                    this.openUserTasksModal();
                });
            }

            if (achievementsContainer) {
                let badgesHtml = '<div class="badges-grid">';
                badgesHtml += `<div class="badge-card ${doneCount >= 1 ? 'unlocked' : 'locked'}">
                    <div class="badge-icon">🎵</div>
                    <div class="badge-title">Первый шаг</div>
                </div>`;
                badgesHtml += `<div class="badge-card ${doneCount >= 5 ? 'unlocked' : 'locked'}">
                    <div class="badge-icon">🎼</div>
                    <div class="badge-title">Знаток</div>
                </div>`;
                badgesHtml += `<div class="badge-card ${doneCount >= 10 ? 'unlocked' : 'locked'}">
                    <div class="badge-icon">👑</div>
                    <div class="badge-title">Маэстро</div>
                </div>`;
                badgesHtml += '</div>';
                achievementsContainer.innerHTML = badgesHtml;
            }

        } catch (e) {
            console.error('[Progress] Не удалось обновить прогресс, выводим локальный кэш:', e);
            this.renderOfflineProgressSummary();
        }
    }

    openUserTasksModal() {
        this.ensureUserTasksModal();

        const modal = document.getElementById('userTasksModal');
        const titleElem = document.getElementById('user-tasks-modal-title');
        const tableContainer = document.getElementById('user-tasks-table-container');

        if (titleElem && this.currentUser) {
            titleElem.innerText = `Все работы ученика: ${this.currentUser.name}`;
        }

        const studentWorks = this.cachedSubmissions || [];

        if (studentWorks.length === 0) {
            tableContainer.innerHTML = '<div style="padding:20px; text-align:center; color:#94a3b8;">У вас пока нет сохраненных или сданных работ.</div>';
        } else {
            let tableHtml = `
                <div id="student-history-table-container" style="overflow-x: auto; max-height: 60vh;">
                    <table style="width: 100%; border-collapse: collapse; font-size: 13px; text-align: left;">
                        <thead>
                            <tr>
                                <th style="padding: 10px;">Название</th>
                                <th style="padding: 10px;">Комм. ученика</th>
                                <th style="padding: 10px;">Комм. учителя</th>
                                <th style="padding: 10px; text-align: center;">Статус</th>
                                <th style="padding: 10px; text-align: center;">Баллы</th>
                                <th style="padding: 10px; text-align: center;">Награда</th>
                                <th style="padding: 10px; text-align: center;">Действие</th>
                            </tr>
                        </thead>
                        <tbody>
            `;

            studentWorks.forEach((sub, idx) => {
                const comp = String(sub.isCompleted).trim();
                let statusText = '<span style="color:#f59e0b; font-weight:600;">На проверке</span>';

                if (comp === '1') {
                    statusText = '<span style="color:#10b981; font-weight:600;">✔ Выполнено</span>';
                } else if (comp === '-1') {
                    statusText = '<span style="color:#ef4444; font-weight:600;">✖ Доработать</span>';
                }

                tableHtml += `
                    <tr>
                        <td style="padding: 10px;">${this.escapeHtml(sub.taskName || 'Без названия')}</td>
                        <td style="padding: 10px; color:#94a3b8;">${this.escapeHtml(sub.userComment || '—')}</td>
                        <td style="padding: 10px; color:#cbd5e1;">${this.escapeHtml(sub.teacherComment || '—')}</td>
                        <td style="padding: 10px; text-align: center;">${statusText}</td>
                        <td style="padding: 10px; text-align: center;">${sub.points !== undefined && sub.points !== '' ? sub.points + ' б.' : '—'}</td>
                        <td style="padding: 10px; text-align: center;">${this.escapeHtml(sub.reward || '—')}</td>
                        <td style="padding: 10px; text-align: center;">
                            <button class="btn-open-work-file btn-load-user-work" data-index="${idx}" style="padding: 6px 12px; border: none; border-radius: 6px; cursor: pointer;">Загрузить</button>
                        </td>
                    </tr>
                `;
            });

            tableHtml += `
                        </tbody>
                    </table>
                </div>
            `;

            tableContainer.innerHTML = tableHtml;

            tableContainer.querySelectorAll('.btn-load-user-work').forEach(btn => {
                btn.addEventListener('click', async (e) => {
                    const idx = e.target.getAttribute('data-index');
                    if (idx === null || !this.cachedSubmissions[idx]) return;

                    const sub = this.cachedSubmissions[idx];

                    let rawUrlOrId = sub.fileUrl ||
                                     sub.fileId ||
                                     sub.driveUrl ||
                                     sub.id ||
                                     sub.file ||
                                     sub.driveId ||
                                     sub.file_id;

                    if (!rawUrlOrId && sub.taskName) {
                        const foundProject = this.cachedUserProjects.find(p => p.name === sub.taskName || sub.taskName.includes(p.name));
                        if (foundProject) {
                            rawUrlOrId = foundProject.id || foundProject.fileId;
                        }
                    }

                    if (!rawUrlOrId && (sub.taskId || sub.taskName)) {
                        const foundTask = this.cachedTasks.find(t => t.id === sub.taskId || t.name === sub.taskName);
                        if (foundTask) {
                            rawUrlOrId = foundTask.fileId || foundTask.id;
                        }
                    }

                    if (!rawUrlOrId) {
                        alert('У этой работы отсутствует прикрепленный файл или ссылка!');
                        return console.error('[User] Поле файла пустое в объекте:', sub);
                    }

                    let fileId = rawUrlOrId;
                    const match = String(rawUrlOrId).match(/\/d\/([a-zA-Z0-9_-]+)/) ||
                                  String(rawUrlOrId).match(/id=([a-zA-Z0-9_-]+)/);
                    if (match && match[1]) {
                        fileId = match[1];
                    }

                    if (modal) modal.style.display = 'none';
                    await this.applyFileToEditor(fileId);
                });
            });
        }

        if (modal) modal.style.display = 'flex';
    }

    handleExerciseClick(type) {
        console.log(`[Exercise] Запущено упражнение: ${type}`);
        this.closeModal('studioModal');

        if (type === 'dictation' && window.dictationManager) {
            window.dictationManager.openSettingsModal();
        }
    }

    handleGameClick(type) {
        console.log(`[Game] Запущена игра: ${type}`);
        this.closeModal('studioModal');
    }

    escapeHtml(str) {
        if (!str) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }
}

const userService = new UserService();
window.userService = userService;
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => userService.init());
} else {
    userService.init();
}
