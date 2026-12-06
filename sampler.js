/**
 * Модуль работы с аудиофайлами (Audio Clips) и база для инструмента Sampler: sampler.js
 * - Поддержка загрузки MP3 / WAV через проводник (при выборе тембра Audio) и Drag & Drop в окно секвенсора
 * - Отрисовка гребёнки волн (Waveform Comb) в цвет дорожки строго на заднем плане (под нотами Piano Roll)
 * - Плавная (без привязки к сетке) недеструктивная обрезка начала и конца клипа с фиксированным якорем originSlot
 * - Разрезание клипа ("Разрезать" в ПКМ и на мини-панели) на 2 независимые части с возможностью полного восстановления краёв
 * - Прохождение звука через всю цепочку из 14 эффектов дорожки (в реальном времени и при экспорте в MP3)
 * - Кэширование аудио в IndexedDB + выгрузка в подпапку "Samples" ученика на Google Диске со ссылками в MusicXML
 * - Архитектурная основа для хроматического инструмента Sampler (транспонирование сэмпла по клавишам Piano Roll)
 */

class AudioSampleManager {
    constructor(editor, engine) {
        this.editor = editor;
        this.engine = engine;

        // Хранилище декодированных источников: sourceId -> { id, fileName, mimeType, base64, driveFileId, audioBuffer, peaks, durationSec }
        this.sources = new Map();

        // Клипы по дорожкам: trackId -> Array<AudioClip>
        // Структура AudioClip: { id, trackId, sourceId, name, originSlot, trimStartSlot, trimEndSlot, gain }
        this.clipsByTrack = {};

        // Активные проигрываемые WebAudio-источники (для мгновенной остановки по кнопке Stop)
        this.activePlaybackNodes = new Set();

        // Состояние выделения и интерактивного перетаскивания на холсте
        this.selectedClip = null;
        this.interaction = null; // { mode: 'trim-left' | 'trim-right' | 'move', clip, startMouseX, initialOrigin, initialTrimStart, initialTrimEnd }

        // Слой PixiJS на самом заднем плане и плавающая панель действий над выбранным клипом
        this.waveformLayer = null;
        this.floatingBarEl = null;
        this.audioContextMenuEl = null;

        this.dbPromise = this.initIndexedDB();
        this.initHiddenFileInput();
        this.initDragAndDropOnWorkspace();
        this.initFloatingToolbar();
        this.initAudioContextMenu();
        this.installEditorHooks();
    }

    // --- ЛОКАЛЬНЫЙ КЭШ АУДИОБУФЕРОВ В INDEXEDDB (БЕЗ ЛИМИТА 5 МБ LOCALSTORAGE) ---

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

    async saveSourceToIDB(sourceObj) {
        const db = await this.dbPromise;
        if (!db || !sourceObj.base64) return;
        try {
            const tx = db.transaction('samples', 'readwrite');
            tx.objectStore('samples').put({
                id: sourceObj.id,
                fileName: sourceObj.fileName,
                mimeType: sourceObj.mimeType,
                base64: sourceObj.base64,
                driveFileId: sourceObj.driveFileId || ''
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

    // --- КОНВЕРТАЦИЯ ВРЕМЕНИ МЕЖДУ СЕКУНДАМИ И СЛОТАМИ (1/32) ---

    getSecondsPerSlot() {
        const bpm = Math.max(20, Math.min(300, parseFloat(document.getElementById('input-bpm')?.value) || 120));
        const timeSigVal = document.getElementById('select-time-sig')?.value || '4/4';
        const beatType = parseInt(timeSigVal.split('/')[1], 10) || 4;
        // 1 четверть = 60 / bpm сек; в размере X/4 одна четверть = 8 слотов по 1/32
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
            // Шаг прореживания для мгновенного анализа даже длинных 5-минутных треков
            const stride = Math.max(1, Math.floor((end - start) / 64));
            for (let s = start; s < end; s += stride) {
                const amp = ch1 ? (Math.abs(ch0[s]) + Math.abs(ch1[s])) * 0.5 : Math.abs(ch0[s]);
                if (amp > localMax) localMax = amp;
            }
            peaks[i] = localMax;
            if (localMax > maxPeak) maxPeak = localMax;
        }

        // Нормализация до 0..1 для выразительной гребёнки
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

    /**
     * Открывает системный проводник для выбора MP3 / WAV файла на указанную дорожку
     */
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
            // Игнорируем перетаскивание карточек инструментов внутри левой панели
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

            // Вычисляем слот времени под курсором мыши (или 0, если бросили на левую панель)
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

    /**
     * Правило выбора дорожки при перетаскивании файла мышкой:
     * 1) Если сейчас активна дорожка типа Audio — добавляем на неё;
     * 2) Иначе если в проекте уже есть хотя бы одна дорожка типа Audio — добавляем на неё и делаем активной;
     * 3) Иначе автоматически создаём новую дорожку Audio!
     */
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

    async importAudioFileToTrack(file, trackId, startSlot = 0) {
        try {
            if (Tone.context.state !== 'running') {
                await Tone.start();
            }
            if (this.engine) this.engine.ensureAudioEngineReady();

            const arrayBuf = await file.arrayBuffer();
            const base64 = this.arrayBufferToBase64(arrayBuf);
            const rawCtx = Tone.context.rawContext;
            const audioBuffer = await rawCtx.decodeAudioData(arrayBuf.slice(0));

            const sourceId = 'src_' + Date.now() + '_' + Math.floor(Math.random() * 10000);
            const peaks = this.computeWaveformPeaks(audioBuffer, 600);

            const sourceObj = {
                id: sourceId,
                fileName: file.name,
                mimeType: file.type || (file.name.toLowerCase().endsWith('.wav') ? 'audio/wav' : 'audio/mpeg'),
                base64,
                driveFileId: '',
                audioBuffer,
                peaks,
                durationSec: audioBuffer.duration
            };

            this.sources.set(sourceId, sourceObj);
            await this.saveSourceToIDB(sourceObj);

            const inst = this.engine ? this.engine.ensureTrackMeta(trackId) : this.editor.instrumentTypes[trackId];

            // Задел для будущего инструмента Sampler: если дорожка в режиме 'sampler', привязываем сэмпл к клавишам!
            if (inst && inst.timbre === 'sampler' || this._pendingBrowseMode === 'sampler') {
                this._pendingBrowseMode = null;
                inst.samplerSourceId = sourceId;
                inst.samplerRootMidi = 60; // C4
                if (this.engine) this.engine.setTrackTimbre(trackId, 'sampler');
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
                trimStartSlot: 0,
                trimEndSlot: 0,
                gain: 1.0
            };

            this.editor.saveState();
            this.clipsByTrack[trackId].push(newClip);
            this.selectedClip = newClip;

            this.editor.selectTrack(trackId);
            this.editor.renderNotes();
        } catch (err) {
            console.error('[Sampler] Ошибка декодирования аудиофайла:', err);
            alert('Не удалось декодировать аудиофайл. Убедитесь, что это корректный MP3 или WAV.');
        }
    }

    // --- НЕДЕСТРУКТИВНОЕ РАЗРЕЗАНИЕ АУДИОКЛИПА (SPLIT) ---

    /**
     * Разрезает аудиоклип в точке splitSlot на две независимые части.
     * Обе части ссылаются на один и тот же полный аудиофайл и имеют одинаковый originSlot,
     * поэтому перетаскивание краёв любой части позволяет восстановить обрезанный звук!
     */
    splitClipAtSlot(clip, splitSlot) {
        if (!clip) return false;
        const bounds = this.getClipBounds(clip);

        // Проверяем, что линия разреза проходит внутри видимой части клипа с минимальным отступом
        if (splitSlot <= bounds.visibleStart + 0.5 || splitSlot >= bounds.visibleEnd - 0.5) {
            alert('Укажите точку разреза внутри видимой области аудиоволны.');
            return false;
        }

        const trackClips = this.clipsByTrack[clip.trackId] || [];
        const idx = trackClips.indexOf(clip);
        if (idx === -1) return false;

        this.editor.saveState();

        // Левая половина: начало прежнее, правый срез ровно в точке splitSlot
        const leftTrimEnd = (clip.originSlot + bounds.totalSlots) - splitSlot;
        // Правая половина: левый срез ровно в точке splitSlot, конец прежний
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
        const visualMidi = (clip && clip.visualMidi !== undefined) ? clip.visualMidi : 60; // По умолчанию по центру (C4)
        const rowFloat = (this.editor.config.baseNote + this.editor.config.numNotes - 1) - visualMidi;
        const rawCenterY = rowFloat * this.editor.config.cellH + (this.editor.config.cellH / 2);
        const bandTopY = Math.max(24, Math.min(totalH - bandHeight - 10, rawCenterY - bandHeight / 2));
        const bandCenterY = bandTopY + bandHeight / 2;

        return { bandTopY, bandCenterY, bandHeight };
    }
	
	// --- ОТРИСОВКА ГРЕБЁНКИ ВОЛН НА ЗАДНЕМ ПЛАНЕ PIXIJS ---
    renderAudioWaveforms() {
        if (!this.editor.notesLayer) return;

        // Гарантируем, что слой аудиоволн всегда находится на самом дне (индекс 0 — строго ПОД нотами Piano Roll!)
        if (!this.waveformLayer || this.waveformLayer.destroyed) {
            this.waveformLayer = new PIXI.Container();
        }
        this.waveformLayer.removeChildren();
        this.editor.notesLayer.addChildAt(this.waveformLayer, 0);

        const cellW = this.editor.config.cellW;
        const totalH = this.editor.config.numNotes * this.editor.config.cellH;

        // Полоса гребёнки располагается в удобной центральной зоне октавы C4 (строки вокруг C4),
        // чтобы она всегда была перед глазами при открытии проекта, но оставалась прозрачным фоном под нотами
        ////const c4Row = (this.editor.config.baseNote + this.editor.config.numNotes - 1) - 60;
        ////const bandHeight = Math.max(110, this.editor.config.cellH * 7);
        ////const bandCenterY = c4Row * this.editor.config.cellH + (this.editor.config.cellH / 2);
        ////const bandTopY = Math.max(24, Math.min(totalH - bandHeight - 10, bandCenterY - bandHeight / 2));

        const g = new PIXI.Graphics();
        this.waveformLayer.addChild(g);

        const trackKeys = Object.keys(this.clipsByTrack);
        trackKeys.forEach(trackId => {
            const clips = this.clipsByTrack[trackId];
            if (!clips || clips.length === 0) return;

            const inst = this.editor.instrumentTypes[trackId];
            if (!inst) return;

            const isActiveTrack = (this.editor.activeTrack === trackId);
            const trackColor = inst.color !== undefined ? inst.color : 0x1ABC9C;
            const baseAlpha = inst.muted ? 0.14 : (isActiveTrack ? 0.78 : 0.30);

            clips.forEach(clip => {
                const src = this.sources.get(clip.sourceId);
                if (!src || !src.peaks) return;

                const bounds = this.getClipBounds(clip);
                const { bandTopY, bandCenterY, bandHeight } = this.getClipVerticalBounds(clip);
                const xStart = bounds.visibleStart * cellW;
                const xEnd = bounds.visibleEnd * cellW;
                const widthPx = Math.max(4, xEnd - xStart);
                const isSelected = (this.selectedClip === clip && isActiveTrack);

                // 1. Чистая гребёнка волн (без прямоугольной рамки и фоновой заливки)
                const stepPx = 4;
                const barWidth = 2;
                const fullStartPx = clip.originSlot * cellW;
                const fullWidthPx = Math.max(1, bounds.totalSlots * cellW);
                const peaks = src.peaks;
                const maxHalfAmp = (bandHeight * 0.44);

                g.lineStyle(0);
                g.beginFill(trackColor, baseAlpha);

                const firstBarX = Math.ceil(xStart / stepPx) * stepPx;
                for (let px = firstBarX; px <= xEnd - barWidth; px += stepPx) {
                    const relNorm = (px - fullStartPx) / fullWidthPx;
                    if (relNorm < 0 || relNorm > 1) continue;

                    const peakIdx = Math.min(peaks.length - 1, Math.max(0, Math.floor(relNorm * peaks.length)));
                    const amp = peaks[peakIdx];
                    const h = Math.max(3, amp * maxHalfAmp * 2);
                    const yBar = bandCenterY - h / 2;

                    g.drawRoundedRect(px, yBar, barWidth, h, 1);
                }
                g.endFill();

                // Центральная осевая нить волны
                g.lineStyle(1, trackColor, baseAlpha * 0.4);
                g.moveTo(xStart, bandCenterY);
                g.lineTo(xEnd, bandCenterY);

                // 2. Служебные вертикальные полоски обрезки начала и конца (для активной дорожки)
                if (isActiveTrack) {
                    const handleColor = isSelected ? 0xFFFFFF : trackColor;
                    const handleW = isSelected ? 3 : 2;

                    g.lineStyle(0);
                    g.beginFill(handleColor, isSelected ? 0.95 : 0.75);
                    // Левая полоска обрезки
                    g.drawRect(xStart, bandTopY, handleW, bandHeight);
                    // Правая полоска обрезки
                    g.drawRect(xEnd - handleW, bandTopY, handleW, bandHeight);
                    g.endFill();
                }

                // Подпись имени аудиоклипа
                if (widthPx > 55) {
                    const titleText = new PIXI.Text(`🎵 ${clip.name}`, {
                        fontFamily: 'Segoe UI, sans-serif',
                        fontSize: 10,
                        fontWeight: 'bold',
                        fill: 0xFFFFFF
                    });
                    titleText.alpha = isActiveTrack ? 0.85 : 0.4;
                    titleText.x = xStart + 8;
                    titleText.y = bandTopY + 2;
                    this.waveformLayer.addChild(titleText);
                }
            });
		});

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
            // Если курсор Playhead внутри клипа — режем по нему, иначе ровно посередине клипа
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
        this.editor.renderNotes = () => {
            origRenderNotes();
            this.renderAudioWaveforms();

            // Обновляем максимальный размер холста, если аудиофайл длиннее текущих нот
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
        };

        // 2. Встраиваем сохранение/отмену состояния аудиоклипов в Undo / Redo
        const origSaveState = this.editor.saveState.bind(this.editor);
        this.editor.saveState = () => {
            origSaveState();
            const topState = this.editor.history[this.editor.historyIndex];
            if (topState) {
                topState.audioClips = JSON.parse(JSON.stringify(this.clipsByTrack || {}));
            }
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
                    // На дорожке типа Audio блокируем случайное рисование MIDI-кирпичиков в пустом месте
                    if (e.button === 0) {
                        e.stopImmediatePropagation();
                        this.selectedClip = null;
                        this.renderAudioWaveforms();
                    }
                    return;
                }

                // Попали в гребёнку аудиоклипа — перехватываем событие у Piano Roll!
                e.stopImmediatePropagation();
                e.preventDefault();

                this.selectedClip = hit.clip;
                this.renderAudioWaveforms();

                if (e.button === 2) {
                    // ПКМ только для аудиофайла — открываем меню с опцией "Разрезать"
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
            }, true); // capture = true, чтобы сработать раньше стандартного рисовальщика нот

            window.addEventListener('mousemove', (e) => {
                if (this.interaction) {
                    const dxSlots = (e.clientX - this.interaction.startMouseX) / this.editor.config.cellW;
                    const clip = this.interaction.clip;
                    const totalSlots = this.getSourceTotalSlots(clip.sourceId);

                    if (this.interaction.mode === 'trim-left') {
                        // Плавная (дробная, не по сетке!) сдвижка левой шторки обрезки; сам файл (originSlot) стоит на месте!
                        const maxTrimStart = totalSlots - (clip.trimEndSlot || 0) - 0.5;
                        clip.trimStartSlot = Math.max(0, Math.min(maxTrimStart, this.interaction.initialTrimStart + dxSlots));
                    } else if (this.interaction.mode === 'trim-right') {
                        // Плавная сдвижка правой шторки обрезки (при движении вправо после разреза восстанавливает звук!)
                        const maxTrimEnd = totalSlots - (clip.trimStartSlot || 0) - 0.5;
                        clip.trimEndSlot = Math.max(0, Math.min(maxTrimEnd, this.interaction.initialTrimEnd - dxSlots));
                    } else if (this.interaction.mode === 'body') {
                        // Перемещение клипа по горизонтали (время) и по вертикали (только визуально, без смены pitch)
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

                // Меняем курсор на <-> при наведении на вертикальные линии обрезки аудиоклипа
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

    /**
     * Запускает все аудиоклипы с текущей позиции транспорта (при нажатии Play, в т.ч. с середины клипа!)
     */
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

                if (clipVisEndSec <= transportPosSec) return; // Клип уже позади курсора

                let startWhen = now;
                let bufferOffset = trimOffsetSec;
                let playDuration = clipVisEndSec - clipVisStartSec;

                if (transportPosSec > clipVisStartSec) {
                    // Курсор стоит прямо посреди аудиоклипа — стартуем мгновенно с нужной секунды внутри файла!
                    const elapsedInClip = transportPosSec - clipVisStartSec;
                    bufferOffset += elapsedInClip;
                    playDuration -= elapsedInClip;
                } else {
                    // Клип начнётся в будущем через (clipVisStartSec - transportPosSec) секунд
                    startWhen = now + (clipVisStartSec - transportPosSec);
                }

                if (playDuration <= 0.01 || bufferOffset >= srcObj.audioBuffer.duration) return;
                playDuration = Math.min(playDuration, srcObj.audioBuffer.duration - bufferOffset);

                const bufSrc = rawCtx.createBufferSource();
                bufSrc.buffer = srcObj.audioBuffer;

                // Мягкий микро-фейд 4 мс на краях срезки, чтобы при разрезании никогда не было щелчков!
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
     * Задел для инструмента Sampler: хроматическое воспроизведение загруженного аудиофайла дорожки по нотам Piano Roll
     */
    triggerChromaticallyOnSamplerTrack(trackId, midiPitch, durationSec, time, velocity = 0.85, chain = null) {
        const inst = this.editor.instrumentTypes[trackId];
        if (!inst || !inst.samplerSourceId) return;

        const srcObj = this.sources.get(inst.samplerSourceId);
        if (!srcObj || !srcObj.audioBuffer) return;

        const targetChain = chain || this.engine.getOrCreateTrackChain(trackId, time);
        const rawCtx = Tone.context.rawContext;
        const now = time !== undefined ? time : Tone.now();
        const rootMidi = inst.samplerRootMidi || 60; // C4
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

    /**
     * Перед сохранением проекта на Google Диск выгружает все ещё не сохранённые сэмплы
     * в папку "Samples" внутри папки ученика и проставляет каждому сэмплу driveFileId.
     */
    async syncAllSamplesToGoogleDrive(gasUrl, userName) {
        if (!gasUrl) return;
        const usedSourceIds = new Set();

        Object.values(this.clipsByTrack).forEach(arr => {
            (arr || []).forEach(c => usedSourceIds.add(c.sourceId));
        });
        Object.values(this.editor.instrumentTypes || {}).forEach(inst => {
            if (inst?.samplerSourceId) usedSourceIds.add(inst.samplerSourceId);
        });

        for (const srcId of usedSourceIds) {
            const src = this.sources.get(srcId);
            if (!src || src.driveFileId || !src.base64) continue;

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
                        base64Data: src.base64
                    })
                });
                const res = await response.json();
                if (res && res.success && res.fileId) {
                    src.driveFileId = res.fileId;
                    await this.saveSourceToIDB(src);
                }
            } catch (err) {
                console.warn('[Sampler] Ошибка загрузки сэмпла в папку Samples на Диске:', err);
            }
        }
    }

    /**
     * Формирует лёгкие метаданные клипов и ссылок на файлы в папке Samples для вшивания в тег MusicXML
     */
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

    /**
     * Восстанавливает аудиоклипы при открытии проекта из кэша или из файла MusicXML
     * (сначала проверяет быстрый IndexedDB, а если открыли на другом ПК или учителем — скачивает из папки Samples с Google Диска!)
     */
    async restoreFromProjectMeta(audioMeta, oldToNewTrackKeyMap = null) {
        if (!audioMeta) return;

        // 1. Сразу привязываем структуру клипов к новым ID дорожек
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

        // Надёжно определяем URL скрипта GAS (даже если открывает Учитель)
        const gasUrl = window.teacherService?.gasUrl || window.userService?.gasUrl || '';
        const sourcesList = audioMeta.sourcesMeta || [];

        // Контекст для декодирования аудио (работает даже если основной AudioContext ещё в suspended!)
        const decodeCtx = Tone.context?.rawContext || new (window.AudioContext || window.webkitAudioContext)();

        for (const sMeta of sourcesList) {
            if (this.sources.has(sMeta.id)) {
                // Обновляем driveFileId, если он пришел из XML
                const existing = this.sources.get(sMeta.id);
                if (sMeta.driveFileId && !existing.driveFileId) {
                    existing.driveFileId = sMeta.driveFileId;
                }
                continue;
            }

            let base64 = null;
            let mimeType = sMeta.mimeType || 'audio/mpeg';

            // Шаг А: локальный IndexedDB
            const cached = await this.loadSourceFromIDB(sMeta.id);
            if (cached && cached.base64) {
                base64 = cached.base64;
                mimeType = cached.mimeType || mimeType;
            }
            // Шаг Б: скачивание из папки Samples на Google Диске по driveFileId
            else if (sMeta.driveFileId && gasUrl) {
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
                        base64 = res.base64Data;
                        mimeType = res.mimeType || mimeType;
                    } else {
                        console.warn('[Sampler] Ответ GAS при чтении сэмпла:', res);
                    }
                } catch (err) {
                    console.warn('[Sampler] Ошибка сети при скачивании сэмпла с Диска:', err);
                }
            } else {
                console.warn('[Sampler] У сэмпла отсутствует driveFileId (проверь вызов syncAllSamplesToGoogleDrive при сохранении учеником):', sMeta);
            }

            if (base64) {
                try {
                    const arrayBuf = this.base64ToArrayBuffer(base64);
                    const audioBuffer = await decodeCtx.decodeAudioData(arrayBuf.slice(0));
                    const peaks = this.computeWaveformPeaks(audioBuffer, 600);
                    const restoredSrc = {
                        id: sMeta.id,
                        fileName: sMeta.fileName || 'Sample.mp3',
                        mimeType,
                        base64,
                        driveFileId: sMeta.driveFileId || '',
                        audioBuffer,
                        peaks,
                        durationSec: audioBuffer.duration
                    };
                    this.sources.set(sMeta.id, restoredSrc);
                    await this.saveSourceToIDB(restoredSrc);
                } catch (decErr) {
                    console.warn('[Sampler] Ошибка декодирования сэмпла:', decErr);
                }
            }
        }

        this.selectedClip = null;
        this.editor.renderNotes();
    }
}

window.AudioSampleManager = AudioSampleManager;