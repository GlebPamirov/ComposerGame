/**
 * Модуль работы с аудиофайлами (Audio Clips) и база для инструмента Sampler: sampler.js
 * - Поддержка загрузки MP3 / WAV через проводник (при выборе тембра Audio) и Drag & Drop в окно секвенсора
 * - Отрисовка гребёнки волн (Waveform Comb) в цвет дорожки строго на заднем плане (под нотами Piano Roll)
 * - Плавная (без привязки к сетке) недеструктивная обрезка начала и конца клипа с фиксированным якорем originSlot
 * - Свободный визуальный перенос клипа по вертикали без изменения высоты тона (pitch)
 * - Разрезание клипа ("Разрезать" в ПКМ и на мини-панели) на 2 независимые части с возможностью полного восстановления краёв
 * - Прохождение звука через всю цепочку из 14 эффектов дорожки (в реальном времени и при экспорте в MP3)
 * - Экономия ОЗУ: бинарные исходники хранятся только в IndexedDB (0 байт base64 в RAM), переиспользование PIXI.Graphics,
 *   кэш GPU-текстур заголовков, Viewport Culling зубцов волны и безопасный сборщик неиспользуемых AudioBuffer
 * - Архитектурная основа для хроматического инструмента Sampler (транспонирование сэмпла по клавишам Piano Roll)
 */

class AudioSampleManager {
    constructor(editor, engine) {
        this.editor = editor;
        this.engine = engine;

        // Хранилище декодированных источников в ОЗУ (БЕЗ хранения тяжелых строк base64!):
        // sourceId -> { id, fileName, mimeType, driveFileId, audioBuffer, peaks, durationSec }
        this.sources = new Map();

        // Клипы по дорожкам: trackId -> Array<AudioClip>
        // Структура AudioClip: { id, trackId, sourceId, name, originSlot, visualMidi, trimStartSlot, trimEndSlot, gain }
        this.clipsByTrack = {};

        // Защитный набор ID источников на время асинхронного импорта (чтобы pruneUnusedSources их не трогал)
        this._importingSourceIds = new Set();

        // Активные проигрываемые WebAudio-источники (для мгновенной остановки по кнопке Stop)
        this.activePlaybackNodes = new Set();

        // Состояние выделения и интерактивного перетаскивания на холсте
        this.selectedClip = null;
        this.interaction = null;

        // Постоянные переиспользуемые слои PixiJS (без утечек видеопамяти!)
        this.waveformLayer = null;
        this.waveGraphics = null;
        this.titlesSubLayer = null;
        this._titleTextureCache = new Map(); // text -> PIXI.Texture
        this._sharedDecodeCtx = null;
        this._scrollWaveTimer = null;

        this.floatingBarEl = null;
        this.audioContextMenuEl = null;

        this.dbPromise = this.initIndexedDB();
        this.initHiddenFileInput();
        this.initDragAndDropOnWorkspace();
        this.initFloatingToolbar();
        this.initAudioContextMenu();
        this.installEditorHooks();
    }

    // --- ЛОКАЛЬНЫЙ КЭШ АУДИОБУФЕРОВ В INDEXEDDB (ХРАНИМ БИНАРНЫЙ ARRAYBUFFER НА ДИСКЕ, А НЕ В ОЗУ!) ---

    initIndexedDB() {
        return new Promise((resolve) => {
            if (!window.indexedDB) return resolve(null);
            const req = indexedDB.open('AmadeusAudioSamplesDB', 1);
            req.onupgradeneeded = (e) => {
                const db = e.target.result;
                if (!db.objectStoreNames.contains('samples')) {
                    db.createObjectStore('samples', { keyPath: 'id' });
                }
            };
            req.onsuccess = (e) => resolve(e.target.result);
            req.onerror = () => resolve(null);
        });
    }

    /**
     * Сохраняет бинарный ArrayBuffer (или обновляет driveFileId) в IndexedDB на диске ПК,
     * чтобы не держать тяжелые исходники MP3/WAV и строки base64 в оперативной памяти вкладки.
     */
    async saveSourceToIDB(sourceMeta, rawArrayBuffer = null, legacyBase64 = null) {
        const db = await this.dbPromise;
        if (!db) return;
        try {
            let existing = null;
            if (!rawArrayBuffer && !legacyBase64) {
                existing = await this.loadSourceFromIDB(sourceMeta.id);
            }
            const record = {
                id: sourceMeta.id,
                fileName: sourceMeta.fileName || existing?.fileName || 'Sample.mp3',
                mimeType: sourceMeta.mimeType || existing?.mimeType || 'audio/mpeg',
                driveFileId: sourceMeta.driveFileId || existing?.driveFileId || '',
                arrayBuffer: rawArrayBuffer ? rawArrayBuffer.slice(0) : (existing?.arrayBuffer || null)
            };
            // Поддержка миграции старых записей, если передан base64 без arrayBuffer
            if (!record.arrayBuffer && (legacyBase64 || existing?.base64)) {
                record.arrayBuffer = this.base64ToArrayBuffer(legacyBase64 || existing.base64);
            }
            if (!record.arrayBuffer) return;

            await new Promise((resolve) => {
                const tx = db.transaction('samples', 'readwrite');
                tx.objectStore('samples').put(record);
                tx.oncomplete = () => resolve(true);
                tx.onerror = () => resolve(false);
            });
        } catch (e) {
            console.warn('[Sampler] Не удалось сохранить сэмпл в IndexedDB:', e);
        }
    }

    async loadSourceFromIDB(sourceId) {
        const db = await this.dbPromise;
        if (!db) return null;
        return new Promise((resolve) => {
            try {
                const tx = db.transaction('samples', 'readonly');
                const req = tx.objectStore('samples').get(sourceId);
                req.onsuccess = () => resolve(req.result || null);
                req.onerror = () => resolve(null);
            } catch (e) {
                resolve(null);
            }
        });
    }

    /**
     * Сборщик мусора ОЗУ: выгружает из this.sources тяжелые AudioBuffer тех сэмплов,
     * которые больше не используются ни на одной дорожке и ни в одном из 10 шагов истории Undo!
     */
    pruneUnusedSources() {
        const activeSourceIds = new Set(this._importingSourceIds);

        // 1. Текущие аудиоклипы на дорожках
        Object.values(this.clipsByTrack || {}).forEach(arr => {
            (arr || []).forEach(c => { if (c?.sourceId) activeSourceIds.add(c.sourceId); });
        });

        // 2. Текущие дорожки в режиме Sampler
        Object.values(this.editor.instrumentTypes || {}).forEach(inst => {
            if (inst?.samplerSourceId) activeSourceIds.add(inst.samplerSourceId);
        });

        // 3. Снимки в короткой истории Undo/Redo (10 шагов)
        (this.editor.history || []).forEach(snap => {
            if (snap && snap.audioClips) {
                Object.values(snap.audioClips).forEach(arr => {
                    (arr || []).forEach(c => { if (c?.sourceId) activeSourceIds.add(c.sourceId); });
                });
            }
        });

        Array.from(this.sources.keys()).forEach(srcId => {
            if (!activeSourceIds.has(srcId)) {
                this.sources.delete(srcId);
            }
        });
    }

    clearAllTracksAudio() {
        this.stopAllAudioPlayback();
        this.clipsByTrack = {};
        this.selectedClip = null;
        this.hideFloatingToolbar();
        this.pruneUnusedSources();
    }

    // --- КОНВЕРТАЦИЯ ВРЕМЕНИ МЕЖДУ СЕКУНДАМИ И СЛОТАМИ (1/32) ---

    getSecondsPerSlot() {
        const bpm = Math.max(20, Math.min(300, parseFloat(document.getElementById('input-bpm')?.value) || 120));
        const timeSigVal = document.getElementById('select-time-sig')?.value || '4/4';
        const beatType = parseInt(timeSigVal.split('/')[1], 10) || 4;
        const slotsPerBeat = 32 / beatType;
        return (60 / bpm) / slotsPerBeat;
    }

    getSourceTotalSlots(sourceId) {
        const src = this.sources.get(sourceId);
        if (!src || !src.audioBuffer) return 32;
        return src.audioBuffer.duration / this.getSecondsPerSlot();
    }

    getClipBounds(clip) {
        const totalSlots = this.getSourceTotalSlots(clip.sourceId);
        const trimL = Math.max(0, Math.min(totalSlots - 0.25, clip.trimStartSlot || 0));
        const trimR = Math.max(0, Math.min(totalSlots - trimL - 0.25, clip.trimEndSlot || 0));
        const visibleStart = clip.originSlot + trimL;
        const visibleEnd = clip.originSlot + totalSlots - trimR;
        return {
            totalSlots,
            trimStartSlot: trimL,
            trimEndSlot: trimR,
            visibleStart,
            visibleEnd,
            visibleDuration: Math.max(0.25, visibleEnd - visibleStart)
        };
    }

    // --- ВЫЧИСЛЕНИЕ ПИКОВ ГРЕБЁНКИ ВОЛН (WAVEFORM COMB) ---

    computeWaveformPeaks(audioBuffer, numBars = 600) {
        const ch0 = audioBuffer.getChannelData(0);
        const ch1 = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : null;
        const totalSamples = ch0.length;
        const blockSize = Math.max(1, Math.floor(totalSamples / numBars));
        const peaks = new Float32Array(numBars);

        let maxPeak = 0.001;
        for (let i = 0; i < numBars; i++) {
            const start = i * blockSize;
            const end = Math.min(totalSamples, start + blockSize);
            let localMax = 0;
            const stride = Math.max(1, Math.floor((end - start) / 64));
            for (let s = start; s < end; s += stride) {
                const amp = ch1 ? (Math.abs(ch0[s]) + Math.abs(ch1[s])) * 0.5 : Math.abs(ch0[s]);
                if (amp > localMax) localMax = amp;
            }
            peaks[i] = localMax;
            if (localMax > maxPeak) maxPeak = localMax;
        }

        for (let i = 0; i < numBars; i++) {
            peaks[i] = Math.min(1, peaks[i] / maxPeak);
        }
        return peaks;
    }

    // --- ЗАГРУЗКА ФАЙЛА ЧЕРЕЗ ПРОВОДНИК И DRAG & DROP ---

    initHiddenFileInput() {
        let input = document.getElementById('amadeus-audio-file-input');
        if (!input) {
            input = document.createElement('input');
            input.type = 'file';
            input.id = 'amadeus-audio-file-input';
            input.accept = '.mp3,.wav,audio/mpeg,audio/wav,audio/x-wav';
            input.style.display = 'none';
            document.body.appendChild(input);
        }
        this.fileInputEl = input;

        input.onchange = async (e) => {
            const file = e.target.files?.[0];
            input.value = '';
            if (!file) return;

            const targetTrack = this._pendingBrowseTrackId || this.findOrCreateAudioTrack(file.name);
            this._pendingBrowseTrackId = null;
            await this.importAudioFileToTrack(file, targetTrack, 0);
        };
    }

    promptAudioFileForTrack(trackId, mode = 'audio') {
        this._pendingBrowseTrackId = trackId;
        this._pendingBrowseMode = mode; // 'audio' | 'sampler'
        if (this.fileInputEl) {
            this.fileInputEl.click();
        }
    }

    initDragAndDropOnWorkspace() {
        const workspace = document.getElementById('workspace') || document.body;

        workspace.addEventListener('dragover', (e) => {
            if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'copy';
                workspace.classList.add('audio-drag-over');
            }
        });

        workspace.addEventListener('dragleave', (e) => {
            if (!workspace.contains(e.relatedTarget)) {
                workspace.classList.remove('audio-drag-over');
            }
        });

        workspace.addEventListener('drop', async (e) => {
            workspace.classList.remove('audio-drag-over');
            const files = Array.from(e.dataTransfer?.files || []);
            const audioFiles = files.filter(f =>
                /\.(mp3|wav)$/i.test(f.name) || f.type === 'audio/mpeg' || f.type.includes('wav')
            );
            if (audioFiles.length === 0) return;

            e.preventDefault();
            e.stopPropagation();

            let dropSlot = 0;
            const canvas = this.editor.app?.view;
            if (canvas) {
                const rect = canvas.getBoundingClientRect();
                if (e.clientX >= rect.left) {
                    dropSlot = Math.max(0, (e.clientX - rect.left) / this.editor.config.cellW);
                }
            }

            for (const file of audioFiles) {
                const targetTrackId = this.resolveDropAudioTrack(file.name);
                await this.importAudioFileToTrack(file, targetTrackId, dropSlot);
            }
        });
    }

    resolveDropAudioTrack(fileName) {
        const activeId = this.editor.activeTrack;
        if (activeId && this.editor.instrumentTypes[activeId]?.timbre === 'audio') {
            return activeId;
        }
        const existingAudioTrack = Object.keys(this.editor.instrumentTypes || {}).find(
            id => this.editor.instrumentTypes[id]?.timbre === 'audio'
        );
        if (existingAudioTrack) {
            this.editor.selectTrack(existingAudioTrack);
            return existingAudioTrack;
        }
        return this.findOrCreateAudioTrack(fileName);
    }

    findOrCreateAudioTrack(fileName) {
        this.editor.instrumentCounter++;
        const cleanName = (fileName || `Аудио ${this.editor.instrumentCounter}`).replace(/\.(mp3|wav)$/i, '').slice(0, 22);
        const newId = 'audio_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
        const defaultColors = [0x1ABC9C, 0x3498DB, 0x9B59B6, 0xE67E22, 0x2ECC71, 0xE74C3C];
        const color = defaultColors[(this.editor.instrumentCounter - 1) % defaultColors.length];

        this.editor.instrumentTypes[newId] = {
            name: cleanName,
            color: color,
            volume: 100,
            muted: false,
            timbre: 'audio'
        };
        this.editor.tracks[newId] = [];
        this.clipsByTrack[newId] = [];

        this.editor.addInstrumentToUI(newId, cleanName, color);
        this.editor.selectTrack(newId);
        return newId;
    }

    arrayBufferToBase64(buffer) {
        let binary = '';
        const bytes = new Uint8Array(buffer);
        const chunkSize = 0x8000;
        for (let i = 0; i < bytes.length; i += chunkSize) {
            binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
        }
        return btoa(binary);
    }

    base64ToArrayBuffer(base64) {
        const binaryString = atob(base64);
        const len = binaryString.length;
        const bytes = new Uint8Array(len);
        for (let i = 0; i < len; i++) {
            bytes[i] = binaryString.charCodeAt(i);
        }
        return bytes.buffer;
    }

    _getDecodeContext() {
        if (Tone.context && Tone.context.rawContext) {
            return Tone.context.rawContext;
        }
        if (!this._sharedDecodeCtx) {
            const Ctx = window.AudioContext || window.webkitAudioContext;
            this._sharedDecodeCtx = new Ctx();
        }
        return this._sharedDecodeCtx;
    }

    async importAudioFileToTrack(file, trackId, startSlot = 0) {
        const sourceId = 'src_' + Date.now() + '_' + Math.floor(Math.random() * 10000);
        this._importingSourceIds.add(sourceId);

        try {
            if (Tone.context.state !== 'running') {
                await Tone.start();
            }
            if (this.engine) this.engine.ensureAudioEngineReady();

            const arrayBuf = await file.arrayBuffer();
            const mimeType = file.type || (file.name.toLowerCase().endsWith('.wav') ? 'audio/wav' : 'audio/mpeg');

            // 1. Сохраняем независимую копию бинарного буфера на диск в IndexedDB (0 байт base64 в ОЗУ!)
            await this.saveSourceToIDB(
                { id: sourceId, fileName: file.name, mimeType, driveFileId: '' },
                arrayBuf.slice(0)
            );

            // 2. Декодируем копию буфера (защита от detached ArrayBuffer)
            const rawCtx = this._getDecodeContext();
            const audioBuffer = await rawCtx.decodeAudioData(arrayBuf.slice(0));
            const peaks = this.computeWaveformPeaks(audioBuffer, 600);

            const sourceObj = {
                id: sourceId,
                fileName: file.name,
                mimeType,
                driveFileId: '',
                audioBuffer,
                peaks,
                durationSec: audioBuffer.duration
            };

            const inst = this.engine ? this.engine.ensureTrackMeta(trackId) : this.editor.instrumentTypes[trackId];

            // Режим инструмента Sampler: привязываем сэмпл к хроматическим клавишам дорожки
            if ((inst && inst.timbre === 'sampler') || this._pendingBrowseMode === 'sampler') {
                this._pendingBrowseMode = null;
                this.sources.set(sourceId, sourceObj);
                inst.samplerSourceId = sourceId;
                inst.samplerRootMidi = 60; // C4
                if (this.engine) this.engine.setTrackTimbre(trackId, 'sampler');
                this._importingSourceIds.delete(sourceId);
                this.pruneUnusedSources();
                this.editor.renderNotes();
                return;
            }

            if (this.engine && inst.timbre !== 'audio') {
                this.engine.setTrackTimbre(trackId, 'audio');
            }

            if (!this.clipsByTrack[trackId]) this.clipsByTrack[trackId] = [];

            const newClip = {
                id: 'clip_' + Date.now() + '_' + Math.floor(Math.random() * 10000),
                trackId,
                sourceId,
                name: file.name.replace(/\.(mp3|wav)$/i, ''),
                originSlot: Math.max(0, startSlot),
                visualMidi: 60,
                trimStartSlot: 0,
                trimEndSlot: 0,
                gain: 1.0
            };

            // ВАЖНО: Сначала сохраняем предыдущее состояние для Undo, и ТОЛЬКО ПОТОМ регистрируем буфер и клип,
            // чтобы сборщик pruneUnusedSources внутри saveState() не удалил только что загруженный звук!
            this.editor.saveState(true);

            this.sources.set(sourceId, sourceObj);
            this.clipsByTrack[trackId].push(newClip);
            this.selectedClip = newClip;
            this._importingSourceIds.delete(sourceId);

            this.editor.selectTrack(trackId);
            this.editor.renderNotes();
        } catch (err) {
            this._importingSourceIds.delete(sourceId);
            console.error('[Sampler] Ошибка декодирования аудиофайла:', err);
            alert('Не удалось декодировать аудиофайл. Убедитесь, что это корректный MP3 или WAV.');
        }
    }

    // --- НЕДЕСТРУКТИВНОЕ РАЗРЕЗАНИЕ АУДИОКЛИПА (SPLIT) ---

    splitClipAtSlot(clip, splitSlot) {
        if (!clip) return false;
        const bounds = this.getClipBounds(clip);

        if (splitSlot <= bounds.visibleStart + 0.5 || splitSlot >= bounds.visibleEnd - 0.5) {
            alert('Укажите точку разреза внутри видимой области аудиоволны.');
            return false;
        }

        const trackClips = this.clipsByTrack[clip.trackId] || [];
        const idx = trackClips.indexOf(clip);
        if (idx === -1) return false;

        this.editor.saveState();

        const leftTrimEnd = (clip.originSlot + bounds.totalSlots) - splitSlot;
        const rightTrimStart = splitSlot - clip.originSlot;

        const leftClip = {
            ...clip,
            id: 'clip_' + Date.now() + '_L',
            trimStartSlot: bounds.trimStartSlot,
            trimEndSlot: Math.max(0, leftTrimEnd)
        };

        const rightClip = {
            ...clip,
            id: 'clip_' + Date.now() + '_R',
            trimStartSlot: Math.max(0, rightTrimStart),
            trimEndSlot: bounds.trimEndSlot
        };

        trackClips.splice(idx, 1, leftClip, rightClip);
        this.selectedClip = rightClip;
        this.editor.renderNotes();
        return true;
    }

    deleteClip(clip) {
        if (!clip) return;
        const arr = this.clipsByTrack[clip.trackId];
        if (!arr) return;
        this.editor.saveState();
        this.clipsByTrack[clip.trackId] = arr.filter(c => c !== clip);
        if (this.selectedClip === clip) {
            this.selectedClip = null;
            this.hideFloatingToolbar();
        }
        this.pruneUnusedSources();
        this.editor.renderNotes();
    }

    resetClipTrims(clip) {
        if (!clip) return;
        this.editor.saveState();
        clip.trimStartSlot = 0;
        clip.trimEndSlot = 0;
        this.editor.renderNotes();
    }

    // --- Перенос аудиотрека по вертикали редактора ---

    getClipVerticalBounds(clip) {
        const totalH = this.editor.config.numNotes * this.editor.config.cellH;
        const bandHeight = Math.max(110, this.editor.config.cellH * 7);
        const visualMidi = (clip && clip.visualMidi !== undefined) ? clip.visualMidi : 60;
        const rowFloat = (this.editor.config.baseNote + this.editor.config.numNotes - 1) - visualMidi;
        const rawCenterY = rowFloat * this.editor.config.cellH + (this.editor.config.cellH / 2);
        const bandTopY = Math.max(24, Math.min(totalH - bandHeight - 10, rawCenterY - bandHeight / 2));
        const bandCenterY = bandTopY + bandHeight / 2;

        return { bandTopY, bandCenterY, bandHeight };
    }

    /**
     * Кэширование GPU-текстуры заголовка клипа (0 утечек Canvas-памяти при перетаскивании!)
     */
    _getCachedTitleTexture(titleStr) {
        if (!this.editor.app || !this.editor.app.renderer) return null;
        if (!this._titleTextureCache.has(titleStr)) {
            if (this._titleTextureCache.size > 60) {
                const oldestKey = this._titleTextureCache.keys().next().value;
                const oldTex = this._titleTextureCache.get(oldestKey);
                if (oldTex) oldTex.destroy(true);
                this._titleTextureCache.delete(oldestKey);
            }
            const tempText = new PIXI.Text(titleStr, {
                fontFamily: 'Segoe UI, sans-serif',
                fontSize: 10,
                fontWeight: 'bold',
                fill: 0xFFFFFF
            });
            tempText.resolution = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
            const tex = this.editor.app.renderer.generateTexture(tempText);
            tempText.destroy();
            this._titleTextureCache.set(titleStr, tex);
        }
        return this._titleTextureCache.get(titleStr);
    }

    // --- ОТРИСОВКА ГРЕБЁНКИ ВОЛН НА ЗАДНЕМ ПЛАНЕ PIXIJS (БЕЗ АЛЛОКАЦИЙ НОВЫХ GRAPHICS + VIEWPORT CULLING) ---

    renderAudioWaveforms() {
        if (!this.editor.notesLayer) return;

        if (!this.waveformLayer || this.waveformLayer.destroyed) {
            this.waveformLayer = new PIXI.Container();
            this.waveGraphics = new PIXI.Graphics();
            this.titlesSubLayer = new PIXI.Container();
            this.waveformLayer.addChild(this.waveGraphics, this.titlesSubLayer);
        }

        // Всегда удерживаем слой гребёнки на самом заднем плане (индекс 0 — строго ПОД нотами Piano Roll!)
        if (this.waveformLayer.parent !== this.editor.notesLayer) {
            this.editor.notesLayer.addChildAt(this.waveformLayer, 0);
        } else if (this.editor.notesLayer.getChildIndex(this.waveformLayer) !== 0) {
            this.editor.notesLayer.setChildIndex(this.waveformLayer, 0);
        }

        const g = this.waveGraphics;
        g.clear();

        const oldSprites = this.titlesSubLayer.removeChildren();
        for (let i = 0; i < oldSprites.length; i++) {
            oldSprites[i].destroy({ children: true, texture: false, baseTexture: false });
        }

        const cellW = this.editor.config.cellW;
        const editorContainer = document.getElementById('editor-container');
        const viewWidth = (editorContainer && editorContainer.clientWidth > 0)
            ? editorContainer.clientWidth
            : (window.innerWidth || 1400);
        const scrollLeft = editorContainer ? editorContainer.scrollLeft : 0;
        const viewLeft = Math.max(0, scrollLeft - 450);
        const viewRight = scrollLeft + viewWidth + 450;

        const trackKeys = Object.keys(this.clipsByTrack);
        for (let t = 0; t < trackKeys.length; t++) {
            const trackId = trackKeys[t];
            const clips = this.clipsByTrack[trackId];
            if (!clips || clips.length === 0) continue;

            const inst = this.editor.instrumentTypes[trackId];
            if (!inst) continue;

            const isActiveTrack = (this.editor.activeTrack === trackId);
            const trackColor = inst.color !== undefined ? inst.color : 0x1ABC9C;
            const baseAlpha = inst.muted ? 0.14 : (isActiveTrack ? 0.78 : 0.30);

            for (let c = 0; c < clips.length; c++) {
                const clip = clips[c];
                const src = this.sources.get(clip.sourceId);
                if (!src || !src.peaks) continue;

                const bounds = this.getClipBounds(clip);
                const xStart = bounds.visibleStart * cellW;
                const xEnd = bounds.visibleEnd * cellW;

                if (xEnd < viewLeft || xStart > viewRight) continue;

                const { bandTopY, bandCenterY, bandHeight } = this.getClipVerticalBounds(clip);
                const widthPx = Math.max(4, xEnd - xStart);
                const isSelected = (this.selectedClip === clip && isActiveTrack);

                // 1. Чистая гребёнка волн (без прямоугольной рамки и фоновой заливки)
                const stepPx = 4;
                const barWidth = 2;
                const fullStartPx = clip.originSlot * cellW;
                const fullWidthPx = Math.max(1, bounds.totalSlots * cellW);
                const peaks = src.peaks;
                const maxHalfAmp = (bandHeight * 0.44);

                const drawFromX = Math.max(xStart, viewLeft);
                const drawToX = Math.min(xEnd - barWidth, viewRight);
                const firstBarX = Math.ceil(drawFromX / stepPx) * stepPx;

                if (firstBarX <= drawToX) {
                    g.lineStyle(0);
                    g.beginFill(trackColor, baseAlpha);

                    for (let px = firstBarX; px <= drawToX; px += stepPx) {
                        const relNorm = (px - fullStartPx) / fullWidthPx;
                        if (relNorm < 0 || relNorm > 1) continue;

                        const peakIdx = Math.min(peaks.length - 1, Math.max(0, Math.floor(relNorm * peaks.length)));
                        const amp = peaks[peakIdx];
                        const h = Math.max(3, amp * maxHalfAmp * 2);
                        const yBar = bandCenterY - h / 2;

                        g.drawRoundedRect(px, yBar, barWidth, h, 1);
                    }
                    g.endFill();
                }

                // Центральная осевая нить волны
                g.lineStyle(1, trackColor, baseAlpha * 0.4);
                g.moveTo(Math.max(xStart, viewLeft), bandCenterY);
                g.lineTo(Math.min(xEnd, viewRight), bandCenterY);

                // 2. Служебные вертикальные полоски обрезки начала и конца (для активной дорожки)
                if (isActiveTrack) {
                    const handleColor = isSelected ? 0xFFFFFF : trackColor;
                    const handleW = isSelected ? 3 : 2;

                    g.lineStyle(0);
                    g.beginFill(handleColor, isSelected ? 0.95 : 0.75);
                    if (xStart >= viewLeft && xStart <= viewRight) {
                        g.drawRect(xStart, bandTopY, handleW, bandHeight);
                    }
                    if (xEnd >= viewLeft && xEnd <= viewRight) {
                        g.drawRect(xEnd - handleW, bandTopY, handleW, bandHeight);
                    }
                    g.endFill();
                }

                // 3. Подпись имени аудиоклипа через закэшированный GPU-спрайт
                if (widthPx > 55) {
                    const tex = this._getCachedTitleTexture(`🎵 ${clip.name}`);
                    if (tex) {
                        const titleSprite = new PIXI.Sprite(tex);
                        titleSprite.alpha = isActiveTrack ? 0.85 : 0.4;
                        titleSprite.x = Math.max(xStart + 8, viewLeft + 8);
                        titleSprite.y = bandTopY + 2;
                        if (titleSprite.x + tex.width <= xEnd) {
                            this.titlesSubLayer.addChild(titleSprite);
                        } else {
                            titleSprite.destroy({ texture: false, baseTexture: false });
                        }
                    }
                }
            }
        }

        const selectedY = this.selectedClip ? this.getClipVerticalBounds(this.selectedClip).bandTopY : 40;
        this.updateFloatingToolbarPosition(selectedY);
    }

    // --- ПЛАВАЮЩАЯ МИНИ-ПАНЕЛЬ КНОПОК ПРИ НАЖАТИИ НА ГРЕБЁНКУ И КОНТЕКСТНОЕ МЕНЮ ---

    initFloatingToolbar() {
        let bar = document.getElementById('audio-clip-floating-bar');
        if (!bar) {
            bar = document.createElement('div');
            bar.id = 'audio-clip-floating-bar';
            bar.className = 'audio-clip-floating-bar';
            bar.style.display = 'none';
            bar.innerHTML = `
                <span class="ac-bar-title" id="ac-bar-name">Аудио</span>
                <button type="button" id="ac-btn-split-playhead" title="Разрезать аудиоклип по текущей линии курсора (Playhead)">✂️ Разрезать по курсору</button>
                <button type="button" id="ac-btn-restore" title="Сбросить обрезку краёв и восстановить полную длину файла">↔ Восстановить края</button>
                <button type="button" id="ac-btn-replace" title="Загрузить другой аудиофайл">📂 Заменить</button>
                <button type="button" id="ac-btn-delete" class="danger" title="Удалить этот фрагмент">🗑</button>
            `;
            const container = document.getElementById('editor-container') || document.body;
            container.appendChild(bar);
        }
        this.floatingBarEl = bar;

        bar.addEventListener('mousedown', (e) => e.stopPropagation());

        document.getElementById('ac-btn-split-playhead').onclick = (e) => {
            e.stopPropagation();
            if (!this.selectedClip) return;
            const bounds = this.getClipBounds(this.selectedClip);
            const playheadSlot = this.editor.currentStep;
            const splitTarget = (playheadSlot > bounds.visibleStart + 0.5 && playheadSlot < bounds.visibleEnd - 0.5)
                ? playheadSlot
                : (bounds.visibleStart + bounds.visibleEnd) / 2;
            this.splitClipAtSlot(this.selectedClip, splitTarget);
        };

        document.getElementById('ac-btn-restore').onclick = (e) => {
            e.stopPropagation();
            if (this.selectedClip) this.resetClipTrims(this.selectedClip);
        };

        document.getElementById('ac-btn-replace').onclick = (e) => {
            e.stopPropagation();
            this.promptAudioFileForTrack(this.editor.activeTrack, 'audio');
        };

        document.getElementById('ac-btn-delete').onclick = (e) => {
            e.stopPropagation();
            if (this.selectedClip) this.deleteClip(this.selectedClip);
        };
    }

    updateFloatingToolbarPosition(bandTopY) {
        if (!this.floatingBarEl) return;
        if (!this.selectedClip || this.selectedClip.trackId !== this.editor.activeTrack) {
            this.floatingBarEl.style.display = 'none';
            return;
        }

        const bounds = this.getClipBounds(this.selectedClip);
        const canvasOffsetLeft = this.editor.app?.view?.offsetLeft || 240;
        const leftPx = canvasOffsetLeft + bounds.visibleStart * this.editor.config.cellW;
        const topPx = Math.max(4, bandTopY - 34);

        const nameEl = document.getElementById('ac-bar-name');
        if (nameEl) nameEl.textContent = this.selectedClip.name;

        this.floatingBarEl.style.left = `${leftPx}px`;
        this.floatingBarEl.style.top = `${topPx}px`;
        this.floatingBarEl.style.display = 'flex';
    }

    hideFloatingToolbar() {
        if (this.floatingBarEl) this.floatingBarEl.style.display = 'none';
    }

    initAudioContextMenu() {
        let menu = document.getElementById('audio-clip-context-menu');
        if (!menu) {
            menu = document.createElement('div');
            menu.id = 'audio-clip-context-menu';
            menu.className = 'piano-roll-context-menu';
            document.body.appendChild(menu);
        }
        this.audioContextMenuEl = menu;

        window.addEventListener('click', () => {
            if (this.audioContextMenuEl) this.audioContextMenuEl.style.display = 'none';
        });
    }

    showAudioClipContextMenu(clientX, clientY, clip, splitSlotAtCursor) {
        const menu = this.audioContextMenuEl;
        if (!menu) return;
        menu.innerHTML = '';

        const addItem = (label, fn) => {
            const div = document.createElement('div');
            div.className = 'menu-item';
            div.innerHTML = `<span>${label}</span>`;
            div.onclick = (e) => {
                e.stopPropagation();
                menu.style.display = 'none';
                fn();
            };
            menu.appendChild(div);
        };

        addItem('✂️ Разрезать здесь', () => this.splitClipAtSlot(clip, splitSlotAtCursor));
        addItem('↔ Восстановить исходные края', () => this.resetClipTrims(clip));
        addItem('📋 Дублировать аудиоклип справа', () => {
            this.editor.saveState();
            const b = this.getClipBounds(clip);
            const clone = {
                ...clip,
                id: 'clip_' + Date.now() + '_dup',
                originSlot: clip.originSlot + b.visibleDuration
            };
            this.clipsByTrack[clip.trackId].push(clone);
            this.selectedClip = clone;
            this.editor.renderNotes();
        });

        const divider = document.createElement('div');
        divider.className = 'menu-divider';
        menu.appendChild(divider);

        addItem('🗑️ Удалить фрагмент', () => this.deleteClip(clip));

        menu.style.display = 'block';
        menu.style.left = `${Math.min(clientX, window.innerWidth - 220)}px`;
        menu.style.top = `${Math.min(clientY, window.innerHeight - 160)}px`;
    }

    // --- ПЕРЕХВАТ МЫШИ И СИНХРОНИЗАЦИЯ С РЕДАКТОРОМ PIANO ROLL ---

    findClipHitOnActiveTrack(xPx, yPx) {
        const trackId = this.editor.activeTrack;
        if (!trackId || this.editor.instrumentTypes[trackId]?.timbre !== 'audio') return null;

        const clips = this.clipsByTrack[trackId] || [];
        if (clips.length === 0) return null;

        const cellW = this.editor.config.cellW;
        for (let i = clips.length - 1; i >= 0; i--) {
            const clip = clips[i];
            const { bandTopY, bandHeight } = this.getClipVerticalBounds(clip);
            if (yPx < bandTopY || yPx > bandTopY + bandHeight) continue;

            const b = this.getClipBounds(clip);
            const x1 = b.visibleStart * cellW;
            const x2 = b.visibleEnd * cellW;

            if (xPx >= x1 - 6 && xPx <= x2 + 6) {
                const edgeZone = 10;
                let hitZone = 'body';
                if (Math.abs(xPx - x1) <= edgeZone) hitZone = 'trim-left';
                else if (Math.abs(xPx - x2) <= edgeZone) hitZone = 'trim-right';
                return { clip, hitZone, exactSlot: xPx / cellW };
            }
        }
        return null;
    }

    installEditorHooks() {
        // 1. Встраиваем перерисовку гребёнки волн в renderNotes (всегда под нотами)
        const origRenderNotes = this.editor.renderNotes.bind(this.editor);
        this.editor.renderNotes = (skipRebuildIndex) => {
            // Сначала проверяем, не выходит ли длинный аудиофайл за текущую длину сетки холста
            let maxAudioSlot = 0;
            Object.values(this.clipsByTrack).forEach(arr => {
                (arr || []).forEach(c => {
                    const endS = this.getClipBounds(c).visibleEnd;
                    if (endS > maxAudioSlot) maxAudioSlot = endS;
                });
            });
            if (maxAudioSlot + 64 > this.editor.config.gridSize) {
                this.editor.config.gridSize = Math.ceil((maxAudioSlot + 128) / 32) * 32;
                this.editor.resizeCanvas();
                this.editor.updateGrid();
            }

            origRenderNotes(skipRebuildIndex);
            this.renderAudioWaveforms();
        };

        // 1.1. Плавная догрузка видимого участка зубцов аудиоволны при скролле длинных треков
        const editorContainer = document.getElementById('editor-container');
        if (editorContainer) {
            editorContainer.addEventListener('scroll', () => {
                const hasClips = Object.values(this.clipsByTrack).some(arr => arr && arr.length > 0);
                if (!hasClips) return;
                clearTimeout(this._scrollWaveTimer);
                this._scrollWaveTimer = setTimeout(() => {
                    this.renderAudioWaveforms();
                }, 60);
            });
        }

        // 2. Встраиваем сохранение/отмену состояния аудиоклипов в Undo / Redo
        const origSaveState = this.editor.saveState.bind(this.editor);
        this.editor.saveState = (force) => {
            origSaveState(force);
            const topState = this.editor.history[this.editor.historyIndex];
            if (topState) {
                topState.audioClips = JSON.parse(JSON.stringify(this.clipsByTrack || {}));
            }
            this.pruneUnusedSources();
        };

        const origApplyState = this.editor.applyState.bind(this.editor);
        this.editor.applyState = (state) => {
            if (state && state.audioClips) {
                this.clipsByTrack = JSON.parse(JSON.stringify(state.audioClips));
                this.selectedClip = null;
            }
            origApplyState(state);
        };

        // 3. Обработка кликов, плавной обрезки краёв и контекстного меню "Разрезать" на холсте
        const canvas = this.editor.app?.view;
        if (canvas) {
            canvas.addEventListener('mousedown', (e) => {
                if (this.editor.instrumentTypes[this.editor.activeTrack]?.timbre !== 'audio') {
                    if (this.selectedClip) {
                        this.selectedClip = null;
                        this.hideFloatingToolbar();
                    }
                    return;
                }

                const rect = canvas.getBoundingClientRect();
                const x = e.clientX - rect.left;
                const y = e.clientY - rect.top;
                const hit = this.findClipHitOnActiveTrack(x, y);

                if (!hit) {
                    if (e.button === 0) {
                        e.stopImmediatePropagation();
                        this.selectedClip = null;
                        this.renderAudioWaveforms();
                    }
                    return;
                }

                e.stopImmediatePropagation();
                e.preventDefault();

                this.selectedClip = hit.clip;
                this.renderAudioWaveforms();

                if (e.button === 2) {
                    this.showAudioClipContextMenu(e.clientX, e.clientY, hit.clip, hit.exactSlot);
                    return;
                }

                if (e.button === 0) {
                    this.editor.saveState();
                    this.interaction = {
                        mode: hit.hitZone,
                        clip: hit.clip,
                        startMouseX: e.clientX,
                        startMouseY: e.clientY,
                        initialOrigin: hit.clip.originSlot,
                        initialVisualMidi: (hit.clip.visualMidi !== undefined) ? hit.clip.visualMidi : 60,
                        initialTrimStart: hit.clip.trimStartSlot || 0,
                        initialTrimEnd: hit.clip.trimEndSlot || 0
                    };
                }
            }, true);

            window.addEventListener('mousemove', (e) => {
                if (this.interaction) {
                    const dxSlots = (e.clientX - this.interaction.startMouseX) / this.editor.config.cellW;
                    const clip = this.interaction.clip;
                    const totalSlots = this.getSourceTotalSlots(clip.sourceId);

                    if (this.interaction.mode === 'trim-left') {
                        const maxTrimStart = totalSlots - (clip.trimEndSlot || 0) - 0.5;
                        clip.trimStartSlot = Math.max(0, Math.min(maxTrimStart, this.interaction.initialTrimStart + dxSlots));
                    } else if (this.interaction.mode === 'trim-right') {
                        const maxTrimEnd = totalSlots - (clip.trimStartSlot || 0) - 0.5;
                        clip.trimEndSlot = Math.max(0, Math.min(maxTrimEnd, this.interaction.initialTrimEnd - dxSlots));
                    } else if (this.interaction.mode === 'body') {
                        const minOrigin = -(clip.trimStartSlot || 0);
                        clip.originSlot = Math.max(minOrigin, this.interaction.initialOrigin + dxSlots);

                        const dyRows = (e.clientY - this.interaction.startMouseY) / this.editor.config.cellH;
                        const minMidi = this.editor.config.baseNote + 3;
                        const maxMidi = this.editor.config.baseNote + this.editor.config.numNotes - 4;
                        clip.visualMidi = Math.max(minMidi, Math.min(maxMidi, this.interaction.initialVisualMidi - dyRows));
                    }

                    this.renderAudioWaveforms();
                    return;
                }

                if (this.editor.instrumentTypes[this.editor.activeTrack]?.timbre === 'audio') {
                    const rect = canvas.getBoundingClientRect();
                    const x = e.clientX - rect.left;
                    const y = e.clientY - rect.top;
                    const hit = this.findClipHitOnActiveTrack(x, y);
                    if (hit && (hit.hitZone === 'trim-left' || hit.hitZone === 'trim-right')) {
                        canvas.style.cursor = 'ew-resize';
                    } else if (hit) {
                        canvas.style.cursor = 'grab';
                    } else {
                        canvas.style.cursor = 'default';
                    }
                } else if (canvas.style.cursor === 'ew-resize' || canvas.style.cursor === 'grab') {
                    canvas.style.cursor = 'default';
                }
            });

            window.addEventListener('mouseup', () => {
                this.interaction = null;
            });
        }
    }

    // --- ВОСПРОИЗВЕДЕНИЕ В РЕАЛЬНОМ ВРЕМЕНИ (ЧЕРЕЗ ВСЕ 14 ЭФФЕКТОВ ДОРОЖКИ!) ---

    startRealtimeAudioPlayback(fromStepSlot = 0) {
        this.stopAllAudioPlayback();
        if (!this.engine) return;

        const secPerSlot = this.getSecondsPerSlot();
        const transportPosSec = fromStepSlot * secPerSlot;
        const rawCtx = Tone.context.rawContext;
        const now = Tone.now();

        Object.keys(this.clipsByTrack).forEach(trackId => {
            const inst = this.editor.instrumentTypes[trackId];
            if (!inst || inst.muted || inst.volume === 0) return;

            const clips = this.clipsByTrack[trackId] || [];
            if (clips.length === 0) return;

            const chain = this.engine.getOrCreateTrackChain(trackId);
            chain.syncModulators();

            const trackVolFactor = (inst.volume ?? 100) / 100;

            clips.forEach(clip => {
                const srcObj = this.sources.get(clip.sourceId);
                if (!srcObj || !srcObj.audioBuffer) return;

                const bounds = this.getClipBounds(clip);
                const clipVisStartSec = bounds.visibleStart * secPerSlot;
                const clipVisEndSec = bounds.visibleEnd * secPerSlot;
                const trimOffsetSec = bounds.trimStartSlot * secPerSlot;

                if (clipVisEndSec <= transportPosSec) return;

                let startWhen = now;
                let bufferOffset = trimOffsetSec;
                let playDuration = clipVisEndSec - clipVisStartSec;

                if (transportPosSec > clipVisStartSec) {
                    const elapsedInClip = transportPosSec - clipVisStartSec;
                    bufferOffset += elapsedInClip;
                    playDuration -= elapsedInClip;
                } else {
                    startWhen = now + (clipVisStartSec - transportPosSec);
                }

                if (playDuration <= 0.01 || bufferOffset >= srcObj.audioBuffer.duration) return;
                playDuration = Math.min(playDuration, srcObj.audioBuffer.duration - bufferOffset);

                const bufSrc = rawCtx.createBufferSource();
                bufSrc.buffer = srcObj.audioBuffer;

                const clipGain = rawCtx.createGain();
                const targetGain = Math.min(2.0, (clip.gain ?? 1.0) * trackVolFactor * 0.9);
                clipGain.gain.setValueAtTime(0.0001, startWhen);
                clipGain.gain.linearRampToValueAtTime(targetGain, startWhen + 0.004);
                clipGain.gain.setValueAtTime(targetGain, Math.max(startWhen + 0.004, startWhen + playDuration - 0.005));
                clipGain.gain.linearRampToValueAtTime(0.0001, startWhen + playDuration);

                bufSrc.connect(clipGain);
                Tone.connect(clipGain, chain.input);

                const record = { bufSrc, clipGain };
                this.activePlaybackNodes.add(record);

                bufSrc.onended = () => {
                    this.activePlaybackNodes.delete(record);
                    try {
                        bufSrc.disconnect();
                        clipGain.disconnect();
                    } catch (e) {}
                };

                bufSrc.start(startWhen, bufferOffset, playDuration);
            });
        });
    }

    stopAllAudioPlayback() {
        this.activePlaybackNodes.forEach(({ bufSrc, clipGain }) => {
            try { bufSrc.stop(); } catch (e) {}
            try { bufSrc.disconnect(); clipGain.disconnect(); } catch (e) {}
        });
        this.activePlaybackNodes.clear();
    }

    /**
     * Хроматическое воспроизведение загруженного аудиофайла дорожки по нотам Piano Roll (режим Sampler)
     */
    triggerChromaticallyOnSamplerTrack(trackId, midiPitch, durationSec, time, velocity = 0.85, chain = null) {
        const inst = this.editor.instrumentTypes[trackId];
        if (!inst || !inst.samplerSourceId) return;

        const srcObj = this.sources.get(inst.samplerSourceId);
        if (!srcObj || !srcObj.audioBuffer) return;

        const targetChain = chain || this.engine.getOrCreateTrackChain(trackId, time);
        const rawCtx = Tone.context.rawContext;
        const now = time !== undefined ? time : Tone.now();
        const rootMidi = inst.samplerRootMidi || 60;
        const playbackRate = Math.pow(2, (midiPitch - rootMidi) / 12);

        const bufSrc = rawCtx.createBufferSource();
        bufSrc.buffer = srcObj.audioBuffer;
        bufSrc.playbackRate.setValueAtTime(playbackRate, now);

        const env = rawCtx.createGain();
        const peakGain = Math.min(1.8, velocity * 0.9);
        const dur = Math.max(0.05, durationSec || 0.4);
        env.gain.setValueAtTime(0.001, now);
        env.gain.linearRampToValueAtTime(peakGain, now + 0.005);
        env.gain.setValueAtTime(peakGain, now + dur);
        env.gain.exponentialRampToValueAtTime(0.0008, now + dur + 0.08);

        bufSrc.connect(env);
        Tone.connect(env, targetChain.input);

        bufSrc.onended = () => {
            try { bufSrc.disconnect(); env.disconnect(); } catch (e) {}
        };
        bufSrc.start(now);
        bufSrc.stop(now + dur + 0.09);
    }

    // --- ЭКСПОРТ / ИМПОРТ В ОБЛАКО GOOGLE DRIVE (ПАПКА "Samples") И MUSICXML ---

    async syncAllSamplesToGoogleDrive(gasUrl, userName) {
        if (!gasUrl || !navigator.onLine) return;
        const usedSourceIds = new Set();

        Object.values(this.clipsByTrack).forEach(arr => {
            (arr || []).forEach(c => usedSourceIds.add(c.sourceId));
        });
        Object.values(this.editor.instrumentTypes || {}).forEach(inst => {
            if (inst?.samplerSourceId) usedSourceIds.add(inst.samplerSourceId);
        });

        for (const srcId of usedSourceIds) {
            const src = this.sources.get(srcId);
            if (!src || src.driveFileId) continue;

            const cached = await this.loadSourceFromIDB(srcId);
            let transientBase64 = null;
            if (cached?.arrayBuffer) {
                transientBase64 = this.arrayBufferToBase64(cached.arrayBuffer);
            } else if (cached?.base64) {
                transientBase64 = cached.base64;
            }
            if (!transientBase64) continue;

            try {
                const response = await fetch(gasUrl, {
                    method: 'POST',
                    mode: 'cors',
                    redirect: 'follow',
                    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                    body: JSON.stringify({
                        action: 'uploadAudioSample',
                        userName: userName || 'Ученик',
                        fileName: src.fileName || `${srcId}.mp3`,
                        mimeType: src.mimeType || 'audio/mpeg',
                        base64Data: transientBase64
                    })
                });
                transientBase64 = null;
                const res = await response.json();
                if (res && res.success && res.fileId) {
                    src.driveFileId = res.fileId;
                    await this.saveSourceToIDB(src);
                }
            } catch (err) {
                transientBase64 = null;
                console.warn('[Sampler] Ошибка загрузки сэмпла в папку Samples на Диске:', err);
            }
        }
    }

    serializeForProjectMeta() {
        const sourcesMeta = [];
        const usedIds = new Set();

        Object.values(this.clipsByTrack).forEach(arr => (arr || []).forEach(c => usedIds.add(c.sourceId)));
        Object.values(this.editor.instrumentTypes || {}).forEach(inst => {
            if (inst?.samplerSourceId) usedIds.add(inst.samplerSourceId);
        });

        usedIds.forEach(id => {
            const s = this.sources.get(id);
            if (s) {
                sourcesMeta.push({
                    id: s.id,
                    fileName: s.fileName,
                    mimeType: s.mimeType,
                    driveFileId: s.driveFileId || ''
                });
            }
        });

        return {
            sourcesMeta,
            clipsByTrack: this.clipsByTrack
        };
    }

    async restoreFromProjectMeta(audioMeta, oldToNewTrackKeyMap = null) {
        if (!audioMeta) return;

        this.clipsByTrack = {};
        const savedClipsMap = audioMeta.clipsByTrack || {};

        Object.keys(savedClipsMap).forEach(oldTrackKey => {
            const newTrackKey = oldToNewTrackKeyMap ? (oldToNewTrackKeyMap[oldTrackKey] || oldTrackKey) : oldTrackKey;
            if (!this.editor.tracks[newTrackKey]) return;

            this.clipsByTrack[newTrackKey] = (savedClipsMap[oldTrackKey] || []).map(c => ({
                ...c,
                trackId: newTrackKey
            }));
        });

        const gasUrl = window.teacherService?.gasUrl || window.userService?.gasUrl || '';
        const sourcesList = audioMeta.sourcesMeta || [];
        const decodeCtx = this._getDecodeContext();

        for (const sMeta of sourcesList) {
            this._importingSourceIds.add(sMeta.id);

            if (this.sources.has(sMeta.id)) {
                const existing = this.sources.get(sMeta.id);
                if (sMeta.driveFileId && !existing.driveFileId) {
                    existing.driveFileId = sMeta.driveFileId;
                }
                this._importingSourceIds.delete(sMeta.id);
                continue;
            }

            let rawBuffer = null;
            let mimeType = sMeta.mimeType || 'audio/mpeg';

            // Шаг А: локальный IndexedDB
            const cached = await this.loadSourceFromIDB(sMeta.id);
            if (cached?.arrayBuffer) {
                rawBuffer = cached.arrayBuffer.slice(0);
                mimeType = cached.mimeType || mimeType;
            } else if (cached?.base64) {
                rawBuffer = this.base64ToArrayBuffer(cached.base64);
                mimeType = cached.mimeType || mimeType;
            }
            // Шаг Б: скачивание из папки Samples на Google Диске по driveFileId
            else if (sMeta.driveFileId && gasUrl && navigator.onLine) {
                try {
                    console.log('[Sampler] Скачивание сэмпла с Google Диска, ID:', sMeta.driveFileId);
                    const resp = await fetch(gasUrl, {
                        method: 'POST',
                        mode: 'cors',
                        redirect: 'follow',
                        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                        body: JSON.stringify({
                            action: 'getAudioSample',
                            fileId: sMeta.driveFileId
                        })
                    });
                    const res = await resp.json();
                    if (res && res.success && res.base64Data) {
                        rawBuffer = this.base64ToArrayBuffer(res.base64Data);
                        mimeType = res.mimeType || mimeType;
                        await this.saveSourceToIDB(
                            { id: sMeta.id, fileName: sMeta.fileName || 'Sample.mp3', mimeType, driveFileId: sMeta.driveFileId },
                            rawBuffer.slice(0)
                        );
                    }
                } catch (err) {
                    console.warn('[Sampler] Ошибка сети при скачивании сэмпла с Диска:', err);
                }
            }

            if (rawBuffer) {
                try {
                    const audioBuffer = await decodeCtx.decodeAudioData(rawBuffer.slice(0));
                    const peaks = this.computeWaveformPeaks(audioBuffer, 600);
                    const restoredSrc = {
                        id: sMeta.id,
                        fileName: sMeta.fileName || 'Sample.mp3',
                        mimeType,
                        driveFileId: sMeta.driveFileId || '',
                        audioBuffer,
                        peaks,
                        durationSec: audioBuffer.duration
                    };
                    this.sources.set(sMeta.id, restoredSrc);
                } catch (decErr) {
                    console.warn('[Sampler] Ошибка декодирования сэмпла:', decErr);
                }
            }

            this._importingSourceIds.delete(sMeta.id);
        }

        this.selectedClip = null;
        this.pruneUnusedSources();
        this.editor.renderNotes();
    }
}

window.AudioSampleManager = AudioSampleManager;
