const DAW_CONFIG = {
    cellW: 5,         // 1/32 длительность = 5px (четверть = 40px, как и раньше!)
    cellH: 20,        // Высота одной ноты
    minCellW: 3,      // Минимальная ширина (максимальное отдаление)
    maxCellW: 40,     // Максимальная ширина (максимальное приближение)
    inCellH: 8,       // Минимальная высота ноты (px)
    maxCellH: 50,     // Максимальная высота ноты (px)
    baseNote: 12,     // C1
    numNotes: 84,     // 7 октав
    gridSize: 1024,   // Всего 1/32 слотов в сетке
    keyWidth: 0,
    maxHistorySteps: 10 // Строгий лимит истории Undo/Redo для экономии ОЗУ
};

const INSTRUMENT_TYPES = {
    'piano': { name: 'Piano', color: 0x4A90E2 },
    //'flute': { name: 'Flute', color: 0x4CAF50 },
    //'cello': { name: 'Cello', color: 0xE33569 }
};

// Константы наименований нот для подписей в пианоролле
const NOTE_NAMES_LATIN = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const NOTE_NAMES_RU = ['до', 'до#', 'ре', 'ре#', 'ми', 'фа', 'фа#', 'соль', 'соль#', 'ля', 'ля#', 'си'];

class PianoRoll {
    constructor() {
        this.config = DAW_CONFIG;
        this.instrumentTypes = INSTRUMENT_TYPES;

        this.tracks = {
            'piano': [],
        };
        this.activeTrack = 'piano';
        this.selectedDuration = 0.25;
        this.baseDuration = 0.25;
        this.hasDotted = false;
        this.instrumentCounter = 1;

        this.notes = this.notes || [];
        this.groups = this.groups || [];
        this.history = [];
        this.historyIndex = -1;
        this._lastSaveTime = 0;

        this.selectedNotes = new Set();
        this.isSelecting = false;
        this.isMultiDragging = false;
        this.selectionStart = { x: 0, y: 0 };
        this.hasMovedSelection = false;

        this.isPlaying = false;
        this.isRecording = false;
        this.isMetronomeOn = false;
        this.currentStep = 0;

        this.resizingNote = null;
        this.dragStartData = null;
        this.resizeSide = null;

        // Индекс нот O(1) для аудио-движка и кэши WebGL-текстур (без утечек Canvas!)
        this._stepNotesIndex = new Map();      // step -> Array<{ trackKey, note }>
        this._labelTextureCache = new Map();   // label_fontSize -> PIXI.Texture
        this._measureTextureCache = new Map(); // measureNum -> PIXI.Texture

        this.harmonyManager = new HarmonyManager(this);

        // Инициализация менеджеров
        this.keyboardManager = new KeyboardManager(this);
        this.chordManager = new ChordManager(this);

        // Отрисовка и настройка
        this.setupDragAndDrop();
        this.initApp();
        this.initAudio();

        // Звуковой движок тембров/эффектов, драм-машина и сэмплер аудио
        if (typeof InstrumentEngine !== 'undefined') {
            this.instrumentEngine = new InstrumentEngine(this);
            window.instrumentEngine = this.instrumentEngine;
        }
        if (typeof DrumMachineUI !== 'undefined' && this.instrumentEngine) {
            this.drumMachine = new DrumMachineUI(this, this.instrumentEngine);
            window.drumMachine = this.drumMachine;
        }
        if (typeof AudioSampleManager !== 'undefined' && this.instrumentEngine) {
            this.audioSampleManager = new AudioSampleManager(this, this.instrumentEngine);
            window.audioSampleManager = this.audioSampleManager;
        }
		
		if (typeof SynthPluginManager !== 'undefined' && this.instrumentEngine) {
            this.synthPlugin = new SynthPluginManager(this, this.instrumentEngine);
            window.synthPlugin = this.synthPlugin;
        }
		
		if (typeof MidiKeyboardManager !== 'undefined' && this.instrumentEngine) {
            this.midiKeyboard = new MidiKeyboardManager(this, this.instrumentEngine);
            window.midiKeyboard = this.midiKeyboard;
        }

        this.renderInitialInstruments();

        this.setupListeners();
        this.updateGrid();

        // Автоматическое центрирование на Первой октаве (C4) при старте
        this.scrollToFirstOctave();

        this.noteLabelMode = 0; // 0 = Выкл, 1 = Латиница (C4), 2 = Русские (до)
        this.initToolbarButtons();

        // Подсказка ноты при наведении мыши
        this.hoverTimer = null;
        this.hoveredNote = null;
        this.tooltipEl = null;
        this.initHoverTooltip();

        // Список групп и состояние исчезающих плашек
        this.groups = [];
        this.groupCounter = 0;
        this._groupHideTimers = {};
        this._visibleGroupIds = new Set();
        this._groupPixiOverlays = {};

        // Контекстное меню и буфер обмена
        this.clipboard = null;
        this.contextMenuEl = null;
        this.contextMenuTarget = null;

        this.harmonyAnalyzer = new HarmonyAnalyzer(this);
        this.initContextMenu();

        // Меню в стиле Cubase и автосохранение в кэш
        this.initCubaseMenu();
        const isDictationStarted = (window.dictationManager && window.dictationManager.initDictationPageIfNeeded(this));
        if (!isDictationStarted) {
            this.loadProjectFromCache();
        }
        this.startAutoSaveTimer();

        // Первичный снимок состояния
        this.saveState(true);
    }

    // --- СИСТЕМА СОХРАНЕНИЯ В КЭШ (LOCALSTORAGE) И МЕНЮ CUBASE ---

    getCurrentUserId() {
        try {
            const savedUser = JSON.parse(localStorage.getItem('app_user'));
            if (savedUser && savedUser.id) return String(savedUser.id);
        } catch (e) {}
        return localStorage.getItem('daw_auth_user_id') || 'guest_user';
    }

    startAutoSaveTimer() {
        setInterval(() => {
            this.saveProjectToCache(true);
        }, 60000);
    }

    getFormattedProjectTitle() {
        let title = document.getElementById('track-title-input')?.value?.trim() || 'Без названия';
        let userName = '';

        if (typeof userService !== 'undefined' && userService && userService.currentUser && userService.currentUser.name) {
            userName = userService.currentUser.name;
        } else if (typeof currentUser !== 'undefined' && currentUser && currentUser.name) {
            userName = currentUser.name;
        } else {
            try {
                const savedUser = JSON.parse(localStorage.getItem('app_user'));
                if (savedUser && savedUser.name) userName = savedUser.name;
            } catch (e) {
                userName = localStorage.getItem('daw_auth_user_name') || '';
            }
        }

        userName = userName ? userName.trim() : '';
        if (userName && userName.toLowerCase() !== 'гость') {
            if (title.startsWith(`${userName} - `)) {
                title = title.replace(`${userName} - `, '');
            }
            title = `${userName} - ${title}`;
        }

        return title;
    }

    exportLightweightProject() {
        const bpm = document.getElementById('input-bpm')?.value || 120;
        const timeSig = document.getElementById('select-time-sig')?.value || '4/4';
        const title = this.getFormattedProjectTitle();

        const cleanTracks = {};
        Object.keys(this.tracks).forEach(trackKey => {
            cleanTracks[trackKey] = (this.tracks[trackKey] || []).map(n => ({
                pitch: n.pitch,
                start: n.start,
                duration: n.duration,
                dotted: !!n.dotted,
                velocity: (n.velocity !== undefined) ? n.velocity : 100
            }));
        });

        const cleanGroups = (this.groups || []).map(g => ({
            id: g.id,
            name: g.name,
            color: g.color,
            analysisRoot: g.analysisRoot,
            analysisScale: g.analysisScale,
            analysisEnabled: g.analysisEnabled,
            notePointers: g.notes.map(n => ({ pitch: n.pitch, start: n.start, duration: n.duration }))
        }));

        return {
            version: '1.1',
            timestamp: Date.now(),
            userId: this.getCurrentUserId(),
            title: title,
            bpm: parseInt(bpm, 10),
            timeSig: timeSig,
            activeTrack: this.activeTrack,
            instrumentTypes: this.instrumentTypes,
            tracks: cleanTracks,
            groups: cleanGroups,
            audioMeta: this.audioSampleManager ? this.audioSampleManager.serializeForProjectMeta() : null
        };
    }

    saveProjectToCache(isAutoSave = false) {
        try {
            const userId = this.getCurrentUserId();
            const projectData = this.exportLightweightProject();

            const titleInput = document.getElementById('track-title-input');
            if (titleInput && projectData.title) {
                titleInput.value = projectData.title;
            }

            const cacheKey = `daw_project_cache_${userId}`;
            localStorage.setItem(cacheKey, JSON.stringify(projectData));

            if (!isAutoSave) {
                alert('Проект успешно сохранен в кэше браузера!');
            } else {
                console.log(`[Autosave ${new Date().toLocaleTimeString()}] Проект сохранен.`);
            }
        } catch (e) {
            console.error('Ошибка сохранения в localStorage:', e);
        }
    }

    loadProjectFromCache() {
        try {
            const userId = this.getCurrentUserId();
            const cacheKey = `daw_project_cache_${userId}`;
            const rawData = localStorage.getItem(cacheKey);

            if (!rawData) return false;

            const project = JSON.parse(rawData);
            if (!project || !project.tracks) return false;

            this.tracks = project.tracks || {};

            if (!project.version || project.version === '1.0') {
                Object.values(project.tracks || {}).forEach(arr => {
                    arr.forEach(n => { n.start *= 2; n.duration *= 2; });
                });
                (project.groups || []).forEach(g => {
                    (g.notePointers || []).forEach(p => { p.start *= 2; p.duration *= 2; });
                });
            }

            this.instrumentTypes = project.instrumentTypes || { 'piano': { name: 'Piano', color: 0x4A90E2 } };
            this.activeTrack = project.activeTrack || Object.keys(this.tracks)[0] || 'piano';

            if (project.title && document.getElementById('track-title-input')) {
                document.getElementById('track-title-input').value = project.title;
            }
            if (project.bpm && document.getElementById('input-bpm')) {
                document.getElementById('input-bpm').value = project.bpm;
                if (typeof Tone !== 'undefined' && Tone.Transport) Tone.Transport.bpm.value = project.bpm;
            }
            if (project.timeSig && document.getElementById('select-time-sig')) {
                document.getElementById('select-time-sig').value = project.timeSig;
            }

            const allNotes = Object.values(this.tracks).flat();
            this.groups = (project.groups || []).map(g => {
                const groupNotes = [];
                (g.notePointers || []).forEach(ptr => {
                    const found = allNotes.find(n => n.pitch === ptr.pitch && n.start === ptr.start && n.duration === ptr.duration);
                    if (found) groupNotes.push(found);
                });
                return { ...g, notes: groupNotes };
            });

            if (this.instrumentEngine) {
                this.instrumentEngine.pruneOrphanedTrackChains();
            }

            this.renderInitialInstruments();
            this.updateGrid();
            this.renderNotes();

            if (project.audioMeta && this.audioSampleManager) {
                this.audioSampleManager.restoreFromProjectMeta(project.audioMeta);
            }

            return true;
        } catch (e) {
            console.error('Ошибка загрузки проекта из кэша:', e);
            return false;
        }
    }

    clearProject() {
        if (confirm('Вы уверены, что хотите очистить весь проект? Все несохраненные изменения будут потеряны.')) {
            this.saveState(true);

            // Полностью освобождаем WebAudio-цепочки старых дорожек и аудиоклипы из ОЗУ
            if (this.audioSampleManager) {
                this.audioSampleManager.clearAllTracksAudio();
            }
            if (this.instrumentEngine) {
                this.instrumentEngine.disposeAllTrackChains();
            }

            this.tracks = { 'piano': [] };
            this.instrumentTypes = { 'piano': { name: 'Piano', color: 0x4A90E2 } };
            this.groups = [];
            this.activeTrack = 'piano';
            this.renderInitialInstruments();
            this.renderNotes();

            const userId = this.getCurrentUserId();
            localStorage.removeItem(`daw_project_cache_${userId}`);
        }
    }

    initCubaseMenu() {
        const fileBtn = document.getElementById('cubase-file-menu-btn');
        const fileDropdown = document.getElementById('cubase-file-dropdown');
        if (!fileBtn || !fileDropdown) return;

        fileBtn.onclick = (e) => {
            e.stopPropagation();
            fileDropdown.classList.toggle('show');
        };

        window.addEventListener('click', () => {
            fileDropdown.classList.remove('show');
        });

        document.getElementById('menu-item-save')?.addEventListener('click', () => {
            this.saveProjectToCache(false);
        });

        document.getElementById('menu-item-clear')?.addEventListener('click', () => {
            this.clearProject();
        });

        document.getElementById('menu-item-export-xml')?.addEventListener('click', () => {
            if (typeof exportMusicXML === 'function') exportMusicXML(this);
        });

        document.getElementById('menu-item-export-midi')?.addEventListener('click', () => {
            if (typeof exportMIDI === 'function') exportMIDI(this);
        });

        document.getElementById('menu-item-export-audio')?.addEventListener('click', () => {
            if (typeof exportAudioMP3 === 'function') exportAudioMP3(this);
        });

        document.getElementById('menu-item-import')?.addEventListener('click', () => {
            const input = document.createElement('input');
            input.type = 'file';
            input.accept = '.xml,.musicxml,.mid,.midi,.bin';

            input.onchange = (e) => {
                const file = e.target.files[0];
                if (!file) return;

                if (file.name.endsWith('.xml') || file.name.endsWith('.musicxml')) {
                    const reader = new FileReader();
                    reader.onload = (evt) => window.importMusicXML(evt.target.result, this);
                    reader.readAsText(file);
                } else if (file.name.endsWith('.mid') || file.name.endsWith('.midi')) {
                    const reader = new FileReader();
                    reader.onload = (evt) => {
                        try {
                            const arrayBuffer = evt.target.result;
                            if (typeof importMIDI === 'function') {
                                if (this.instrumentEngine) this.instrumentEngine.disposeAllTrackChains();
                                if (this.audioSampleManager) this.audioSampleManager.clearAllTracksAudio();
                                importMIDI(arrayBuffer, this);
                            }
                        } catch (error) {
                            console.error('Ошибка при парсинге MIDI:', error);
                            alert('Не удалось прочитать MIDI-файл. Возможно, файл поврежден.');
                        }
                    };
                    reader.readAsArrayBuffer(file);
                } else {
                    const reader = new FileReader();
                    reader.onload = (evt) => {
                        const arrayBuffer = evt.target.result;
                        if (typeof importBinaryFile === 'function') {
                            importBinaryFile(arrayBuffer, this);
                        }
                    };
                    reader.readAsArrayBuffer(file);
                }
            };
            input.click();
        });
    }

    // --- ЗУМ И ХОЛСТ ---

    zoom(zoomIn, isVertical = false, mouseX = 0, mouseY = 0) {
        const container = document.getElementById('editor-container');
        if (!container) return;

        const scrollLeft = container.scrollLeft;
        const scrollTop = container.scrollTop;
        const pointX = scrollLeft + mouseX;
        const pointY = scrollTop + mouseY;

        const zoomFactor = zoomIn ? 1.15 : 0.85;

        if (isVertical) {
            const oldH = this.config.cellH;
            let newH = Math.round(oldH * zoomFactor);
            if (zoomIn && newH <= oldH) newH = oldH + 1;
            if (!zoomIn && newH >= oldH) newH = oldH - 1;

            const minH = this.config.inCellH || this.config.minCellH || 8;
            const maxH = this.config.maxCellH || 50;

            newH = Math.max(minH, Math.min(maxH, newH));
            if (oldH === newH) return;

            this.config.cellH = newH;
            this.resizeCanvas();
            container.scrollTop = (pointY * (newH / oldH)) - mouseY;
        } else {
            const oldW = this.config.cellW;
            let newW = Math.round(oldW * zoomFactor);
            if (zoomIn && newW <= oldW) newW = oldW + 1;
            if (!zoomIn && newW >= oldW) newW = oldW - 1;

            const minW = this.config.minCellW || 3;
            const maxW = this.config.maxCellW || 40;

            newW = Math.max(minW, Math.min(maxW, newW));
            if (oldW === newW) return;

            this.config.cellW = newW;
            this.resizeCanvas();
            container.scrollLeft = (pointX * (newW / oldW)) - mouseX;
        }

        this.updateGrid();
        this.renderNotes();
    }

    resizeCanvas() {
        const totalWidth = this.config.gridSize * this.config.cellW;
        const totalHeight = this.config.numNotes * this.config.cellH;

        if (this.app && this.app.renderer) {
            this.app.renderer.resize(totalWidth, totalHeight);

            if (this.app.view) {
                this.app.view.style.width = `${totalWidth}px`;
                this.app.view.style.height = `${totalHeight}px`;
            }
        }
    }

    scrollToFirstOctave() {
        const container = document.getElementById('editor-container');
        if (!container) return;

        const c4NoteIndex = (this.config.baseNote + this.config.numNotes - 1) - 60;
        const c4PixelY = c4NoteIndex * this.config.cellH;

        const containerHeight = container.clientHeight;
        const targetScrollTop = c4PixelY - (containerHeight / 2) + (this.config.cellH / 2);

        container.scrollTop = Math.max(0, targetScrollTop);
    }

    // --- ИНСТРУМЕНТЫ И ТРЕКИ ---

    renderInitialInstruments() {
        const list = document.getElementById('instruments-list');
        if (list) list.innerHTML = '';

        Object.keys(this.instrumentTypes).forEach(id => {
            const inst = this.instrumentTypes[id];
            this.addInstrumentToUI(id, inst.name, inst.color);
        });

        this.selectTrack(this.activeTrack);
    }

    selectTrack(id) {
        this.switchToSingleNoteMode();
        document.querySelectorAll('.inst-item').forEach(b => b.classList.remove('active'));

        const activeEl = document.querySelector(`.inst-item[data-type="${id}"]`);
        if (activeEl) activeEl.classList.add('active');

        this.activeTrack = id;
        this.selectedNotes.clear();

        if (this.harmonyManager) {
            this.harmonyManager.muteSoundOnTrackChange();
        }

        if (window.dictationManager) {
            window.dictationManager.onTrackSelected(id, this);
        }

        this.renderNotes();
    }

    addInstrumentToUI(id, name, color) {
        const list = document.getElementById('instruments-list');
        if (!list) return;

        if (!this.instrumentTypes[id]) {
            this.instrumentTypes[id] = { name, color };
        }
		
        const inst = this.instrumentEngine
            ? this.instrumentEngine.ensureTrackMeta(id)
            : this.instrumentTypes[id];

        if (inst.volume === undefined) inst.volume = 100;
        if (inst.muted === undefined) inst.muted = false;
        if (!inst.timbre) inst.timbre = 'piano';


        const item = document.createElement('div');
        item.className = `inst-item ${inst.muted ? 'muted-track' : ''}`;
        item.dataset.type = id;
        item.draggable = true;

        const hexColorStr = '#' + (color || 0x4A90E2).toString(16).padStart(6, '0');
        const volIcon = (inst.muted || inst.volume === 0) ? '🔇' : '🔊';
        const timbreLabel = this.instrumentEngine
            ? this.instrumentEngine.getTimbreShortLabel(inst.timbre)
            : '🎹 Пианино';
        const isDrum = this.instrumentEngine ? this.instrumentEngine.isDrumTrack(id) : false;
		
        item.innerHTML = `
            <div class="inst-row-top">
                <span class="inst-drag-handle" title="Перетащите для изменения порядка">⋮⋮</span>
                <span class="inst-name" title="Кликните для переименования">${name}</span>
                <input type="color" class="inst-color-picker" value="${hexColorStr}" title="Изменить цвет">
            </div>

            <div class="inst-row-tools">
                <button type="button" class="inst-tool-btn inst-timbre-btn" title="Выбрать тембр инструмента">${timbreLabel}</button>
                <button type="button" class="inst-tool-btn inst-open-drums-btn" style="display: ${isDrum ? 'inline-flex' : 'none'};" title="Открыть секвенсор драм-машины">🥁 Бит</button>
                <button type="button" class="inst-tool-btn inst-fx-btn" title="Эквалайзер и эффекты дорожки">🎛 Эффект</button>
            </div>

            <div class="inst-row-fader">
                <button type="button" class="inst-vol-btn ${inst.muted ? 'muted' : ''}" title="Вкл/Выкл звук дорожки (${inst.volume}%)">${volIcon}</button>
                <input type="range" class="inst-vol-slider" min="0" max="100" step="1" value="${inst.volume}" title="Громкость: ${inst.volume}%">
                <span class="inst-vol-val">${inst.volume}%</span>
            </div>
        `;

        // Выбор активной дорожки при клике по свободному месту карточки
        item.onclick = (e) => {
            if (e.target.closest('button') || e.target.closest('input')) {
                return;
            }
            this.selectTrack(id);
        };

        // Кнопка "Тембр"
        const timbreBtn = item.querySelector('.inst-timbre-btn');
        timbreBtn.onclick = (e) => {
            e.stopPropagation();
            this.selectTrack(id);
            if (this.instrumentEngine) {
                this.instrumentEngine.openTimbrePopup(id, timbreBtn);
            }
        };

        // Быстрая кнопка открытия сетки Драм-машины
        const openDrumsBtn = item.querySelector('.inst-open-drums-btn');
        openDrumsBtn.onclick = (e) => {
            e.stopPropagation();
            this.selectTrack(id);
            if (this.drumMachine) {
                this.drumMachine.openForTrack(id);
            }
        };

        // Кнопка "Эффект"
        const fxBtn = item.querySelector('.inst-fx-btn');
        fxBtn.onclick = (e) => {
            e.stopPropagation();
            this.selectTrack(id);
            if (this.instrumentEngine) {
                this.instrumentEngine.openEffectsPopup(id, fxBtn);
            }
        };

        // Кнопка Динамика / Mute слева от фейдера
        const volBtn = item.querySelector('.inst-vol-btn');
        const volSlider = item.querySelector('.inst-vol-slider');
        const volValSpan = item.querySelector('.inst-vol-val');

        volSlider.value = Math.min(100, inst.volume);
        this.updateVolumeBtnUI(volBtn, item, inst, volSlider, volValSpan);

        volBtn.onclick = (e) => {
            e.stopPropagation();
            inst.muted = !inst.muted;
            this.updateVolumeBtnUI(volBtn, item, inst, volSlider, volValSpan);
            this.renderNotes();
        };

        // Горизонтальный фейдер громкости (с разгоном до 150%)
        let isDraggingFader = false;
        const updateVolFromPointer = (clientX) => {
            const rect = volSlider.getBoundingClientRect();
            const ratio = (clientX - rect.left) / Math.max(1, rect.width);

            let newVol;
            if (ratio <= 1) {
                newVol = Math.round(Math.max(0, ratio) * 100);
            } else {
                const extraPx = clientX - rect.right;
                const boost = Math.min(50, Math.round((extraPx / 60) * 50));
                newVol = 100 + boost;
            }

            inst.volume = Math.max(0, Math.min(150, newVol));
            if (inst.volume > 0 && inst.muted) inst.muted = false;
            this.updateVolumeBtnUI(volBtn, item, inst, volSlider, volValSpan);
        };

        volSlider.addEventListener('mousedown', (e) => {
            e.stopPropagation();
            item.draggable = false;
            isDraggingFader = true;
            updateVolFromPointer(e.clientX);

            const onMove = (moveEvt) => {
                if (!isDraggingFader) return;
                updateVolFromPointer(moveEvt.clientX);
            };
            const onUp = () => {
                isDraggingFader = false;
                item.draggable = true;
                window.removeEventListener('mousemove', onMove);
                window.removeEventListener('mouseup', onUp);
            };

            window.addEventListener('mousemove', onMove);
            window.addEventListener('mouseup', onUp);
        });

        volSlider.oninput = (e) => {
            e.stopPropagation();
            if (!isDraggingFader) {
                inst.volume = Math.max(0, Math.min(100, parseInt(e.target.value, 10) || 0));
                this.updateVolumeBtnUI(volBtn, item, inst, volSlider, volValSpan);
            }
        };

        volSlider.addEventListener('mouseup', () => { item.draggable = true; });
        volSlider.addEventListener('mouseleave', () => { item.draggable = true; });

        // Переименование дорожки кликом по имени
        const nameSpan = item.querySelector('.inst-name');
        nameSpan.onclick = (e) => {
            e.stopPropagation();

            const currentName = nameSpan.innerText;
            const input = document.createElement('input');
            input.type = 'text';
            input.value = currentName;
            input.className = 'inst-name-input';

            nameSpan.replaceWith(input);
            input.focus();
            input.select();

            const saveName = () => {
                const newName = input.value.trim() || currentName;
                nameSpan.innerText = newName;
                if (this.instrumentTypes[id]) {
                    this.instrumentTypes[id].name = newName;
                }
                input.replaceWith(nameSpan);
            };

            input.onblur = saveName;
            input.onkeydown = (evt) => {
                if (evt.key === 'Enter') saveName();
            };
        };

        // Выбор цвета дорожки
        const colorPicker = item.querySelector('.inst-color-picker');
        colorPicker.oninput = (e) => {
            const newColorHex = parseInt(e.target.value.replace('#', ''), 16);
            if (this.instrumentTypes[id]) {
                this.instrumentTypes[id].color = newColorHex;
            }
            this.renderNotes();
        };

        item.ondragstart = (e) => {
            if (document.activeElement === volSlider) {
                e.preventDefault();
                return;
            }
            item.classList.add('dragging');
            e.dataTransfer.effectAllowed = 'move';
        };

        item.ondragend = () => {
            item.classList.remove('dragging');
        };

        list.appendChild(item);

        item.oncontextmenu = (e) => {
            e.preventDefault();
            e.stopPropagation();
            this.showInstrumentContextMenu(e.clientX, e.clientY, id);
        };
    }

    updateVolumeBtnUI(volBtn, itemEl, inst, volSlider = null, volValSpan = null) {
        const isMuted = inst.muted || inst.volume === 0;
        volBtn.textContent = isMuted ? '🔇' : '🔊';
        volBtn.classList.toggle('muted', isMuted);
        itemEl.classList.toggle('muted-track', inst.muted);
        volBtn.title = `Вкл/Выкл звук (${inst.volume}%)`;

        if (volSlider) {
            volSlider.value = Math.min(100, inst.volume);
            volSlider.title = `Громкость: ${inst.volume}% (тяните правее для форсажа до 150%)`;
        }
        if (volValSpan) {
            volValSpan.textContent = `${inst.volume}%`;
            volValSpan.classList.toggle('overdrive-boost', inst.volume > 100);
        }
    }

    setupDragAndDrop() {
        const list = document.getElementById('instruments-list');
        if (!list) return;

        list.ondragover = (e) => {
            e.preventDefault();
            const draggingItem = list.querySelector('.dragging');
            if (!draggingItem) return;

            const siblings = [...list.querySelectorAll('.inst-item:not(.dragging)')];
            const nextSibling = siblings.find(sibling => {
                const box = sibling.getBoundingClientRect();
                return e.clientY <= box.top + box.height / 2;
            });

            if (nextSibling) {
                list.insertBefore(draggingItem, nextSibling);
            } else {
                list.appendChild(draggingItem);
            }
        };
    }

    getOrderedTracks() {
        const list = document.getElementById('instruments-list');
        if (!list) return Object.keys(this.tracks);

        const orderedIds = [];
        list.querySelectorAll('.inst-item').forEach(el => {
            const id = el.dataset.type;
            if (id && this.tracks[id]) {
                orderedIds.push(id);
            }
        });
        return orderedIds;
    }

    updateGridSize() {
        let maxEndSlot = 0;

        Object.keys(this.tracks).forEach(trackKey => {
            const notes = this.tracks[trackKey] || [];
            for (let i = 0; i < notes.length; i++) {
                const endSlot = notes[i].start + notes[i].duration;
                if (endSlot > maxEndSlot) maxEndSlot = endSlot;
            }
        });

        const timeSigVal = document.getElementById('select-time-sig')?.value || '4/4';
        const [beatsStr, beatTypeStr] = timeSigVal.split('/');
        const beats = parseInt(beatsStr) || 4;
        const beatType = parseInt(beatTypeStr) || 4;
        const slotsPerMeasure = beats * (32 / beatType);

        const requiredMeasures = Math.max(32, Math.ceil(maxEndSlot / slotsPerMeasure) + 8);
        const newGridSize = requiredMeasures * slotsPerMeasure;

        if (this.config.gridSize !== newGridSize) {
            this.config.gridSize = newGridSize;
            this.resizeCanvas();
        }

        this.updateGrid();
    }

    switchToSingleNoteMode() {
        const singleBtn = document.querySelector('.chord-circle[data-chord="single"]')
                       || document.querySelector('[data-chord="single"]')
                       || document.querySelector('[data-chord="1"]')
                       || Array.from(document.querySelectorAll('.chord-circle, .chord-btn, .tri-btn')).find(el => el.innerText.trim() === '1');

        if (singleBtn) {
            singleBtn.click();
        } else {
            document.querySelectorAll('.tri-btn, .chord-btn, .chord-circle, [data-chord], [data-triad]').forEach(b => {
                b.classList.remove('active');
            });

            if (this.chordManager) {
                this.chordManager.currentChord = 'single';
                this.chordManager.selectedChord = 'single';
                this.chordManager.selectedChordType = 'single';
                this.chordManager.chordType = 'single';
                if (typeof this.chordManager.setChord === 'function') {
                    this.chordManager.setChord('single');
                }
            }
        }
    }

    getChordIntervals(chordType) {
        if (this.chordManager && typeof this.chordManager.getIntervals === 'function') {
            return this.chordManager.getIntervals(chordType);
        }
        return [0, 4, 7];
    }

    applyChordToSelectedNotes(chordType) {
        if (!this.selectedNotes || this.selectedNotes.size === 0) return false;
        if (chordType === 'single' || chordType === '1') return false;

        const intervals = this.getChordIntervals(chordType);
        if (!intervals || intervals.length <= 1) return false;

        this.saveState();

        const maxPitch = this.config.baseNote + this.config.numNotes - 1;
        const currentTrack = this.tracks[this.activeTrack];
        const newSelectedNotes = new Set(this.selectedNotes);
        const previewPitches = [];

        this.selectedNotes.forEach(baseNote => {
            intervals.forEach(interval => {
                if (interval === 0) return;

                const targetPitch = baseNote.pitch + interval;
                if (targetPitch <= maxPitch) {
                    const existing = currentTrack.find(n => n.pitch === targetPitch && n.start === baseNote.start);
                    if (!existing) {
                        const newNote = {
                            pitch: targetPitch,
                            start: baseNote.start,
                            duration: baseNote.duration,
                            dotted: baseNote.dotted || false,
                            velocity: baseNote.velocity || 70
                        };
                        currentTrack.push(newNote);
                        newSelectedNotes.add(newNote);
                        this.autoAddNoteToNearbyGroup(newNote);
                        previewPitches.push(targetPitch);
                    }
                }
            });
        });

        this.selectedNotes = newSelectedNotes;
        this.renderNotes();

        if (previewPitches.length > 0) {
            this.playChordPreviewByPitches(previewPitches.slice(0, 8));
        }

        return true;
    }

    initApp() {
        const container = document.getElementById('editor-container');
        if (!container) return;

        if (this.app) {
            this.app.destroy(true, { children: true });
            container.innerHTML = '';
        }

        const totalWidth = this.config.gridSize * this.config.cellW;
        const totalHeight = this.config.numNotes * this.config.cellH;

        this.app = new PIXI.Application({
            width: totalWidth,
            height: totalHeight,
            backgroundAlpha: 0,
            antialias: true,
            autoDensity: true,
            resolution: Math.min(2, Math.max(1, window.devicePixelRatio || 1)) // Ограничиваем до 2x на 3x/4x экранах для экономии VRAM
        });

        const canvas = this.app.view;
        canvas.style.display = 'block';
        canvas.style.position = 'relative';
        canvas.style.zIndex = '1';
        canvas.style.pointerEvents = 'auto';
        canvas.style.width = `${totalWidth}px`;
        canvas.style.height = `${totalHeight}px`;

        container.appendChild(canvas);

        // Иерархия постоянных переиспользуемых слоев (0 аллокаций новых PIXI.Graphics при перерисовке!)
        this.notesLayer = new PIXI.Container();
        this.harmonyHighlightGraphics = new PIXI.Graphics();
        this.bgGraphics = new PIXI.Graphics();
        this.groupGlowGraphics = new PIXI.Graphics();
        this.groupEdgesSubLayer = new PIXI.Container();
        this.activeGraphics = new PIXI.Graphics();
        this.labelsSubLayer = new PIXI.Container();
        this.dynamicUiSubLayer = new PIXI.Container(); // Плашки групп и названия аккордов (корректно очищаются через destroy)

        this.notesLayer.addChild(
            this.harmonyHighlightGraphics,
            this.bgGraphics,
            this.groupGlowGraphics,
            this.groupEdgesSubLayer,
            this.activeGraphics,
            this.labelsSubLayer,
            this.dynamicUiSubLayer
        );

        this.measuresLayer = new PIXI.Container();
        this.measuresBgGraphics = new PIXI.Graphics();
        this.measuresLabelsLayer = new PIXI.Container();
        this.measuresLayer.addChild(this.measuresBgGraphics, this.measuresLabelsLayer);

        this.selectionGraphics = new PIXI.Graphics();
        this.playhead = new PIXI.Graphics();

        this.app.stage.addChild(this.notesLayer, this.measuresLayer, this.selectionGraphics, this.playhead);
        this.updatePlayhead(0);
    }

    initAudio() {
        try {
            Tone.context.lookAhead = 0.08; // 80 мс упреждающего планирования без проглатывания нот
        } catch (e) {}

        // Метроном создается лениво только при включении
        this.metronomeClick = null;
        Tone.Transport.bpm.value = 120;
        this._lastScheduledStep = -1;

        Tone.Transport.scheduleRepeat((time) => {
            const currentTicks = Tone.Transport.ticks;
            const ppq = Tone.Transport.PPQ;
            const step = Math.floor(currentTicks / (ppq / 8));

            if (step === this._lastScheduledStep) return;
            this._lastScheduledStep = step;
            this.currentStep = step;

            const progressPx = step * this.config.cellW;
            Tone.Draw.schedule(() => {
                this.updatePlayhead(progressPx);
            }, time);

            if (this.isMetronomeOn && step % 8 === 0) {
                if (!this.metronomeClick) {
                    this.metronomeClick = new Tone.MembraneSynth({
                        octaves: 4,
                        pitchDecay: 0.02,
                        envelope: { attack: 0.001, decay: 0.08, sustain: 0, release: 0.02 }
                    }).toDestination();
                }
                const pitch = step % 32 === 0 ? "C5" : "C4";
                this.metronomeClick.triggerAttackRelease(pitch, "32n", time, 0.6);
            }

            const stepDurSec = Tone.Transport.toSeconds("32n");
            const bucket = this._stepNotesIndex ? this._stepNotesIndex.get(step) : null;

            if (bucket && bucket.length > 0) {
                for (let i = 0; i < bucket.length; i++) {
                    const { trackKey, note } = bucket[i];

                    if (trackKey === 'harmony' && this.harmonyManager && this.harmonyManager.isMuted) {
                        continue;
                    }

                    const trackInst = this.instrumentTypes[trackKey];
                    if (trackInst && (trackInst.muted || trackInst.volume === 0)) {
                        continue;
                    }

                    const trackVolumeFactor = trackInst ? (trackInst.volume ?? 100) / 100 : 1.0;
                    const durationSec = stepDurSec * note.duration;
                    const finalVel = ((note.velocity ?? 100) / 127) * trackVolumeFactor;

                    if (this.instrumentEngine) {
                        this.instrumentEngine.triggerTrackNote(trackKey, note.pitch, durationSec, time, finalVel);
                    }
                }
            }
        }, "32n");
    }

    playNotePreview(pitch, velocity = 100) {
        if (Tone.context.state !== 'running') Tone.start();
        const trackInst = this.instrumentTypes[this.activeTrack];
        const trackVolFactor = trackInst ? (trackInst.volume ?? 100) / 100 : 1.0;
        const normVel = Math.max(0.1, (velocity / 127) * trackVolFactor);

        if (this.instrumentEngine) {
            const durSec = Tone.Transport.toSeconds("32n") * 2;
            this.instrumentEngine.triggerTrackNote(this.activeTrack, pitch, durSec, undefined, normVel);
        } else if (this.synth) {
            const freq = Tone.Frequency(pitch, "midi").toFrequency();
            this.synth.triggerAttackRelease(freq, "32n", undefined, normVel);
        }
    }

    getSnapStepSlots() {
        if (this.baseDuration >= 0.25) {
            return 8;
        }
        return Math.max(1, Math.round(this.selectedDuration / 0.03125));
    }

    updateGrid() {
        const timeSigVal = document.getElementById('select-time-sig')?.value || '4/4';
        const [beatsStr, beatTypeStr] = timeSigVal.split('/');
        const beats = parseInt(beatsStr) || 4;
        const beatType = parseInt(beatTypeStr) || 4;

        const beatWidthPx = (32 / beatType) * this.config.cellW;
        const measureWidthPx = beats * beatWidthPx;

        const snapStepSlots = this.getSnapStepSlots();
        const snapPx = snapStepSlots * this.config.cellW;

        const rowH = this.config.cellH;
        const octaveH = rowH * 12;

        const container = document.getElementById('editor-container');
        if (container) {
            container.style.backgroundSize = `
                ${measureWidthPx}px 100%,
                ${beatWidthPx}px 100%,
                ${snapPx}px 100%,
                100% ${rowH}px,
                100% ${octaveH}px
            `;
            container.style.backgroundAttachment = 'local';
        }

        this.renderMeasureNumbers();
    }

    _getCachedMeasureTexture(measureNum) {
        if (!this.app || !this.app.renderer) return null;
        if (!this._measureTextureCache.has(measureNum)) {
            const txt = new PIXI.Text(String(measureNum), {
                fontSize: 10,
                fill: '#4A90E2',
                fontWeight: 'bold',
                fontFamily: 'Segoe UI, sans-serif'
            });
            txt.resolution = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
            const tex = this.app.renderer.generateTexture(txt);
            txt.destroy();
            this._measureTextureCache.set(measureNum, tex);
        }
        return this._measureTextureCache.get(measureNum);
    }

    renderMeasureNumbers() {
        if (!this.measuresLayer || !this.measuresBgGraphics) return;

        // Уничтожаем только легкие спрайты прошлого кадра, сохраняя закэшированные текстуры цифр тактов в GPU!
        const oldLabels = this.measuresLabelsLayer.removeChildren();
        for (let i = 0; i < oldLabels.length; i++) {
            oldLabels[i].destroy({ children: true, texture: false, baseTexture: false });
        }

        const timeSigVal = document.getElementById('select-time-sig')?.value || '4/4';
        const [beatsStr, beatTypeStr] = timeSigVal.split('/');
        const beats = parseInt(beatsStr) || 4;
        const beatType = parseInt(beatTypeStr) || 4;

        const slotsPerBeat = 32 / beatType;
        const beatsPerMeasure = beats * slotsPerBeat;
        const measureWidthPx = beatsPerMeasure * this.config.cellW;
        const totalMeasures = Math.ceil(this.config.gridSize / beatsPerMeasure);

        this.measuresBgGraphics.clear();
        this.measuresBgGraphics.beginFill(0x1e1e1e, 0.85);
        this.measuresBgGraphics.drawRect(0, 0, this.config.gridSize * this.config.cellW, 18);
        this.measuresBgGraphics.endFill();

        const container = document.getElementById('editor-container');
        const viewLeft = container ? Math.max(0, container.scrollLeft - 450) : 0;
        const viewRight = container ? (container.scrollLeft + container.clientWidth + 450) : Infinity;

        const firstM = Math.max(0, Math.floor(viewLeft / Math.max(1, measureWidthPx)));
        const lastM = Math.min(totalMeasures - 1, Math.ceil(viewRight / Math.max(1, measureWidthPx)));

        for (let m = firstM; m <= lastM; m++) {
            const tex = this._getCachedMeasureTexture(m + 1);
            if (tex) {
                const spr = new PIXI.Sprite(tex);
                spr.x = m * measureWidthPx + 4;
                spr.y = 2;
                this.measuresLabelsLayer.addChild(spr);
            }
        }
    }

    updatePlayhead(x) {
        this.playhead.clear();
        this.playhead.lineStyle(2, 0xff0000, 1);
        this.playhead.moveTo(x, 0);
        this.playhead.lineTo(x, this.config.numNotes * this.config.cellH);
    }

    bindEvent(id, event, callback) {
        const el = document.getElementById(id);
        if (el) el.addEventListener(event, callback);
    }

    bindAll(selector, event, callback) {
        document.querySelectorAll(selector).forEach(el => {
            el.addEventListener(event, callback);
        });
    }

    setupListeners() {
        if (this.chordManager) {
            this.chordManager.initUI();
        }

        this.app.view.addEventListener('contextmenu', e => e.preventDefault());

        const container = document.getElementById('editor-container');
        if (container) {
            this._lastRenderedScrollLeft = 0;

            container.addEventListener('scroll', () => {
                this.clearHoverTooltip();
                if (this.measuresLayer) {
                    this.measuresLayer.y = container.scrollTop;
                }
                // Если прокрутили по горизонтали достаточно далеко — плавно дорисовываем ноты и такты видимого окна
                if (Math.abs(container.scrollLeft - this._lastRenderedScrollLeft) > 220) {
                    clearTimeout(this._scrollCullTimer);
                    this._scrollCullTimer = setTimeout(() => {
                        this._lastRenderedScrollLeft = container.scrollLeft;
                        this.renderMeasureNumbers();
                        this.renderNotes(true); // skipRebuildIndex = true (ноты не менялись, экономим CPU!)
                    }, 50);
                }
            });

            container.addEventListener('wheel', (e) => {
                e.preventDefault();

                const rect = container.getBoundingClientRect();
                const mouseX = e.clientX - rect.left;
                const mouseY = e.clientY - rect.top;

                if (e.ctrlKey) {
                    const zoomIn = e.deltaY < 0;
                    const isVertical = e.altKey;
                    this.zoom(zoomIn, isVertical, mouseX, mouseY);
                    return;
                }

                if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
                    container.scrollLeft += e.deltaX || e.deltaY;
                } else {
                    container.scrollTop += e.deltaY;
                }
            }, { passive: false });

            // Поддержка жестов для Safari (macOS / iPad)
            container.addEventListener('gesturestart', (e) => {
                e.preventDefault();
            });

            container.addEventListener('gesturechange', (e) => {
                e.preventDefault();
                const rect = container.getBoundingClientRect();
                const mouseX = e.clientX - rect.left;
                const mouseY = e.clientY - rect.top;

                const zoomIn = e.scale > 1;
                this.zoom(zoomIn, false, mouseX, mouseY);
            });
        }

        window.addEventListener('resize', () => {
            this.updateGridSize();
        });

        document.querySelectorAll('.tri-btn, .chord-btn, .chord-circle, [data-chord], [data-triad]').forEach(btn => {
            btn.addEventListener('click', () => {
                const chordType = btn.dataset.chord || btn.dataset.triad || btn.dataset.type || btn.innerText.trim();
                if (this.selectedNotes && this.selectedNotes.size > 0) {
                    this.applyChordToSelectedNotes(chordType);
                }
            });
        });

        this.bindEvent('btn-play', 'click', async () => {
            await Tone.start();
            if (this.instrumentEngine) {
                this.instrumentEngine.ensureAudioEngineReady();
                await this.instrumentEngine.decodeAllPendingBuffers();
                Object.keys(this.tracks).forEach(tid => this.instrumentEngine.getOrCreateTrackChain(tid));
            }
            Tone.Transport.start();
            if (this.audioSampleManager) {
                this.audioSampleManager.startRealtimeAudioPlayback(this.currentStep);
            }
            this.isPlaying = true;
            document.getElementById('btn-play')?.classList.add('active');
        });

        this.bindEvent('btn-stop', 'click', () => {
            Tone.Transport.stop();
            if (this.audioSampleManager) {
                this.audioSampleManager.stopAllAudioPlayback();
            }
            Tone.Transport.seconds = 0;
            this.currentStep = 0;
            this._lastScheduledStep = -1;
            this.updatePlayhead(0);
            this.isPlaying = false;
            document.getElementById('btn-play')?.classList.remove('active');
            document.getElementById('btn-record')?.classList.remove('active');
        });

        this.bindEvent('btn-to-start', 'click', () => {
            Tone.Transport.seconds = 0;
            this.currentStep = 0;
            this._lastScheduledStep = -1;
            this.updatePlayhead(0);
        });

        this.bindEvent('btn-record', 'click', (e) => {
            this.isRecording = !this.isRecording;
            e.currentTarget.classList.toggle('active', this.isRecording);
        });

        this.bindEvent('btn-step-next', 'click', () => {
            this.currentStep++;
            this.updatePlayhead(this.currentStep * this.config.cellW);
        });

        this.bindEvent('input-bpm', 'change', (e) => {
            const bpm = Math.max(20, Math.min(300, parseInt(e.target.value) || 120));
            Tone.Transport.bpm.value = bpm;
        });

        this.bindEvent('select-time-sig', 'change', () => {
            this.updateGrid();
        });

        this.bindEvent('btn-metronome', 'click', (e) => {
            this.isMetronomeOn = !this.isMetronomeOn;
            e.currentTarget.classList.toggle('active', this.isMetronomeOn);
        });

        this.bindEvent('btn-undo', 'click', () => {
            this.undo();
        });

        this.bindEvent('btn-redo', 'click', () => {
            this.redo();
        });

        document.querySelectorAll('.dur-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                this.switchToSingleNoteMode();

                document.querySelectorAll('.dur-btn').forEach(b => {
                    b.classList.remove('active');
                    if (b.dataset.baseText) b.innerText = b.dataset.baseText;
                });

                e.currentTarget.classList.add('active');
                this.baseDuration = parseFloat(e.currentTarget.dataset.dur);
                this.selectedDuration = this.baseDuration;
                this.hasDotted = false;

                this.updateGrid();
            });

            btn.addEventListener('dblclick', (e) => {
                e.preventDefault();
                this.switchToSingleNoteMode();

                const target = e.currentTarget;

                if (!target.dataset.baseText) {
                    target.dataset.baseText = target.innerText.replace('.', '');
                }

                if (this.hasDotted && this.baseDuration === parseFloat(target.dataset.dur)) {
                    this.selectedDuration = this.baseDuration;
                    this.hasDotted = false;
                    target.innerText = target.dataset.baseText;
                } else {
                    document.querySelectorAll('.dur-btn').forEach(b => {
                        b.classList.remove('active');
                        if (b.dataset.baseText) b.innerText = b.dataset.baseText;
                    });

                    target.classList.add('active');
                    this.baseDuration = parseFloat(target.dataset.dur);
                    this.selectedDuration = this.baseDuration * 1.5;
                    this.hasDotted = true;
                    target.innerText = target.dataset.baseText + '.';
                }

                this.updateGrid();
            });
        });

        this.bindAll('.inst-square', 'click', (e) => {
            this.switchToSingleNoteMode();
            document.querySelectorAll('.inst-square').forEach(b => b.classList.remove('active'));
            e.currentTarget.classList.add('active');
            this.activeTrack = e.currentTarget.dataset.type;
            this.selectedNotes.clear();
            this.renderNotes();
        });

        this.bindEvent('add-inst-btn', 'click', () => {
            this.instrumentCounter++;
            const name = `Инструмент ${this.instrumentCounter}`;
            const id = 'inst_' + Date.now();

            const defaultColors = [0x9B59B6, 0xE67E22, 0x1ABC9C, 0xE74C3C, 0x34495E, 0xF1C40F, 0x2ECC71];
            const color = defaultColors[(this.instrumentCounter - 1) % defaultColors.length];

            this.instrumentTypes[id] = { name: name, color: color };
            this.tracks[id] = [];

            this.addInstrumentToUI(id, name, color);
            this.selectTrack(id);
        });

        this.bindEvent('btn-export-xml', 'click', () => exportMusicXML(this));

        this.bindEvent('btn-import-xml', 'click', () => {
            const fileInput = document.createElement('input');
            fileInput.type = 'file';
            fileInput.accept = '.xml,.musicxml';

            fileInput.onchange = (e) => {
                const file = e.target.files[0];
                if (file) {
                    const reader = new FileReader();
                    reader.onload = (evt) => {
                        window.importMusicXML(evt.target.result, this);
                    };
                    reader.readAsText(file);
                }
            };

            fileInput.click();
        });

        // --- ОБРАБОТКА МЫШИ: КЛИКИ, ВЫДЕЛЕНИЕ И ГРУППОВОЙ ПЕРЕНОС ---
        this.app.view.onmousedown = async (e) => {
            const rect = this.app.view.getBoundingClientRect();
            const x = e.clientX - rect.left;
            const y = e.clientY - rect.top;

            const clickedOnBadge = this.groups.some(group => {
                if (!this._visibleGroupIds || !this._visibleGroupIds.has(group.id)) return false;

                const activeTrackNotes = this.tracks[this.activeTrack] || [];
                const validNotes = group.notes.filter(n => activeTrackNotes.includes(n));
                if (validNotes.length === 0) return false;

                const minStart = Math.min(...validNotes.map(n => n.start));
                const firstNotes = validNotes.filter(n => n.start === minStart);
                const topFirstNote = firstNotes.reduce((a, b) => (a.pitch >= b.pitch ? a : b), firstNotes[0]);

                const x1 = topFirstNote.start * this.config.cellW;
                const firstRowIdx = (this.config.numNotes - 1) - (topFirstNote.pitch - this.config.baseNote);
                const y1 = firstRowIdx * this.config.cellH;
                const badgeY = Math.max(22, y1 - 18 - 4);
                const textureY = Math.max(2, badgeY - 17 - 3);

                return x >= x1 && x <= x1 + 180 && y >= textureY && y <= badgeY + 18;
            });

            if (clickedOnBadge || e._badgeClicked) return;

            await Tone.start();

            const timeSlot = Math.floor(x / this.config.cellW);
            const noteIndex = Math.floor(y / this.config.cellH);
            const pitch = this.config.baseNote + (this.config.numNotes - 1 - noteIndex);

            const activeNotes = this.tracks[this.activeTrack] || [];
            const foundNote = activeNotes.find(n =>
                n.pitch === pitch && timeSlot >= n.start && timeSlot < n.start + n.duration
            );

            this.clearHoverTooltip();

            if (e.button === 0) { // ЛКМ
                if (foundNote) {
                    if (!this.selectedNotes.has(foundNote)) {
                        if (!e.shiftKey) this.selectedNotes.clear();
                        this.selectedNotes.add(foundNote);
                    } else if (e.shiftKey) {
                        this.selectedNotes.delete(foundNote);
                        this.renderNotes();
                        return;
                    }

                    // 1. Двойной клик для удаления ноты
                    if (e.detail === 2) {
                        this.saveState();
                        if (this.selectedNotes.has(foundNote)) {
                            this.selectedNotes.forEach(note => this.removeNoteObject(note));
                            this.selectedNotes.clear();
                        } else {
                            this.removeNoteObject(foundNote);
                        }
                        this.renderNotes();
                        return;
                    }

                    this.playNotePreview(foundNote.pitch, foundNote.velocity ?? 100);

                    // 2. Удлинение за левый или правый край ноты
                    const noteStartX = foundNote.start * this.config.cellW;
                    const noteEndX = (foundNote.start + foundNote.duration) * this.config.cellW;
                    const isRightEdge = x > noteEndX - 6;
                    const isLeftEdge = x < noteStartX + 6;

                    if (isRightEdge || isLeftEdge) {
                        this.saveState();
                        this.resizingNote = foundNote;
                        this.resizeSide = isRightEdge ? 'right' : 'left';
                        this.resizeStartData = {
                            startSlot: timeSlot,
                            notes: Array.from(this.selectedNotes).map(n => ({
                                note: n,
                                originalStart: n.start,
                                originalDuration: n.duration
                            }))
                        };
                        this.renderNotes();
                        return;
                    }

                    // 3. Режим Громкости (Velocity)
                    if (this.isVelocityMode) {
                        this.isChangingVelocity = true;
                        this.saveState();
                        this.velocityStartData = {
                            startY: e.clientY,
                            notes: Array.from(this.selectedNotes).map(n => ({
                                note: n,
                                originalVel: (n.velocity !== undefined) ? n.velocity : 100
                            }))
                        };
                        this.renderNotes();
                        return;
                    }

                    // 4. Обычное перетаскивание нот
                    this.isMultiDragging = true;
                    this.saveState();
                    this.dragStartData = {
                        slot: timeSlot,
                        pitch: pitch,
                        notes: Array.from(this.selectedNotes).map(n => ({
                            note: n,
                            originalStart: n.start,
                            originalPitch: n.pitch
                        }))
                    };
                    this.renderNotes();

                } else {
                    if (!e.shiftKey) {
                        this.selectedNotes.clear();
                        this.renderNotes();
                    }
                    this.isSelecting = true;
                    this.hasMovedSelection = false;
                    this.selectionStart = { x, y };
                    this.selectionGraphics.clear();
                }
            } else if (e.button === 2) { // ПКМ
                e.preventDefault();

                if (foundNote) {
                    if (!this.selectedNotes.has(foundNote)) {
                        this.selectedNotes.clear();
                        this.selectedNotes.add(foundNote);
                        this.renderNotes();
                    }
                    this.showContextMenu(e.clientX, e.clientY, 'note', { note: foundNote, slot: timeSlot, pitch: pitch });
                } else {
                    this.showContextMenu(e.clientX, e.clientY, 'grid', { slot: timeSlot, pitch: pitch });
                }
            }
        };

        window.onmousemove = (e) => {
            const rect = this.app.view.getBoundingClientRect();
            const x = Math.max(0, e.clientX - rect.left);
            const y = Math.max(0, e.clientY - rect.top);

            if (this.isSelecting || this.isMultiDragging || this.resizingNote) {
                this.clearHoverTooltip();

                // 1. Рамка выделения
                if (this.isSelecting) {
                    const dx = Math.abs(x - this.selectionStart.x);
                    const dy = Math.abs(y - this.selectionStart.y);
                    if (dx > 3 || dy > 3) this.hasMovedSelection = true;

                    const x1 = Math.min(this.selectionStart.x, x);
                    const y1 = Math.min(this.selectionStart.y, y);
                    const x2 = Math.max(this.selectionStart.x, x);
                    const y2 = Math.max(this.selectionStart.y, y);

                    this.selectionGraphics.clear();
                    this.selectionGraphics.lineStyle(1, 0x4A90E2, 1);
                    this.selectionGraphics.beginFill(0x4A90E2, 0.25);
                    this.selectionGraphics.drawRect(x1, y1, x2 - x1, y2 - y1);
                    this.selectionGraphics.endFill();

                    const activeNotes = this.tracks[this.activeTrack] || [];
                    for (let i = 0; i < activeNotes.length; i++) {
                        const n = activeNotes[i];
                        const nx = n.start * this.config.cellW;
                        const ny = (this.config.numNotes - 1 - (n.pitch - this.config.baseNote)) * this.config.cellH;
                        const nw = n.duration * this.config.cellW;
                        const nh = this.config.cellH;

                        const intersects = (nx < x2 && nx + nw > x1 && ny < y2 && ny + nh > y1);
                        if (intersects) {
                            this.selectedNotes.add(n);
                        } else if (!e.shiftKey) {
                            this.selectedNotes.delete(n);
                        }
                    }

                    this.renderNotes(true); // Во время движения рамки аудио-индекс пересобирать не нужно!
                    return;
                }

                // 2. Групповое перемещение выделенных нот
                if (this.isMultiDragging) {
                    const currentTimeSlot = Math.floor(x / this.config.cellW);
                    const currentPitch = this.config.baseNote + (this.config.numNotes - 1 - Math.floor(y / this.config.cellH));
                    const snapStepSlots = this.getSnapStepSlots();

                    const slotDiff = currentTimeSlot - this.dragStartData.slot;
                    const pitchDiff = currentPitch - this.dragStartData.pitch;
                    const snappedSlotDiff = Math.round(slotDiff / snapStepSlots) * snapStepSlots;

                    let canMoveSlot = true;
                    let canMovePitch = true;
                    const maxPitch = this.config.baseNote + this.config.numNotes - 1;

                    this.dragStartData.notes.forEach(item => {
                        if (item.originalStart + snappedSlotDiff < 0) canMoveSlot = false;
                        const targetPitch = item.originalPitch + pitchDiff;
                        if (targetPitch < this.config.baseNote || targetPitch > maxPitch) canMovePitch = false;
                    });

                    let pitchChanged = false;
                    this.dragStartData.notes.forEach(item => {
                        if (canMoveSlot) {
                            item.note.start = item.originalStart + snappedSlotDiff;
                        }
                        if (canMovePitch) {
                            if (item.note.pitch !== item.originalPitch + pitchDiff) {
                                pitchChanged = true;
                            }
                            item.note.pitch = item.originalPitch + pitchDiff;
                        }
                    });

                    if (pitchChanged) {
                        this.playNotePreview(currentPitch);
                    }

                    this.renderNotes();
                    return;
                }

                // 3. Групповое изменение длительности
                if (this.resizingNote && this.resizeStartData) {
                    const currentTimeSlot = Math.floor(x / this.config.cellW);
                    const snapStepSlots = this.getSnapStepSlots();

                    const slotDiff = currentTimeSlot - this.resizeStartData.startSlot;
                    const snappedDiff = Math.round(slotDiff / snapStepSlots) * snapStepSlots;

                    if (this.resizeSide === 'right') {
                        let canResize = true;
                        this.resizeStartData.notes.forEach(item => {
                            if (item.originalDuration + snappedDiff < 1) canResize = false;
                        });

                        if (canResize) {
                            this.resizeStartData.notes.forEach(item => {
                                item.note.duration = item.originalDuration + snappedDiff;
                            });
                        }
                    } else if (this.resizeSide === 'left') {
                        let canResize = true;
                        this.resizeStartData.notes.forEach(item => {
                            const newStart = item.originalStart + snappedDiff;
                            const newDuration = item.originalDuration - snappedDiff;
                            if (newStart < 0 || newDuration < 1) canResize = false;
                        });

                        if (canResize) {
                            this.resizeStartData.notes.forEach(item => {
                                item.note.start = item.originalStart + snappedDiff;
                                item.note.duration = item.originalDuration - snappedDiff;
                            });
                        }
                    }

                    this.renderNotes();
                    return;
                }
            }

            // Подсказка при наведении на ноту и автопоказ подписей группы
            const timeSlot = Math.floor(x / this.config.cellW);
            const noteIndex = Math.floor(y / this.config.cellH);
            const pitch = this.config.baseNote + (this.config.numNotes - 1 - noteIndex);

            const activeNotes = this.tracks[this.activeTrack] || [];
            const foundNote = activeNotes.find(n =>
                n.pitch === pitch && timeSlot >= n.start && timeSlot < n.start + n.duration
            );

            if (foundNote) {
                if (this.groups && this.groups.length > 0) {
                    const hoveredGroup = this.groups.find(g => g.notes && g.notes.includes(foundNote));
                    if (hoveredGroup) {
                        this.revealGroupUI(hoveredGroup.id, 2500);
                    }
                }

                if (this.hoveredNote !== foundNote) {
                    this.clearHoverTooltip();
                    this.hoveredNote = foundNote;

                    const cursorX = e.clientX;
                    const cursorY = e.clientY;

                    this.hoverTimer = setTimeout(() => {
                        this.showHoverTooltip(foundNote, cursorX, cursorY);
                    }, 1000);
                }
            } else {
                this.clearHoverTooltip();
            }

            // Изменение Velocity перетягиванием мыши вверх/вниз
            if (this.isChangingVelocity && this.velocityStartData) {
                const deltaY = this.velocityStartData.startY - e.clientY;
                const velChange = Math.round(deltaY / 1);

                let lastVelPercent = 0;

                this.velocityStartData.notes.forEach(item => {
                    const newVel = Math.max(1, Math.min(127, item.originalVel + velChange));
                    item.note.velocity = newVel;
                    lastVelPercent = Math.round((newVel / 127) * 100);
                });

                this.showVelocityTooltip(`${lastVelPercent}%`, e.clientX, e.clientY);
                this.renderNotes();
                return;
            }
        };

        window.onmouseup = () => {
            if (this.isSelecting) {
                this.isSelecting = false;
                this.selectionGraphics.clear();

                if (!this.hasMovedSelection) {
                    const snapStepSlots = this.getSnapStepSlots();
                    const timeSlot = Math.floor(this.selectionStart.x / this.config.cellW);
                    const noteIndex = Math.floor(this.selectionStart.y / this.config.cellH);
                    const pitch = this.config.baseNote + (this.config.numNotes - 1 - noteIndex);
                    const snappedStart = Math.floor(timeSlot / snapStepSlots) * snapStepSlots;

                    if (this.chordManager && typeof this.chordManager.addChord === 'function') {
                        // Внутри addChord уже вызывается saveState() — избегаем двойного снимка в памяти!
                        this.chordManager.addChord(pitch, snappedStart);
                    } else {
                        this.saveState();
                        this.addNote(pitch, snappedStart);
                    }
                }
            }

            if (this.isChangingVelocity) {
                this.isChangingVelocity = false;
                this.velocityStartData = null;
                this.hideVelocityTooltip();
            }

            this.isMultiDragging = false;
            this.resizingNote = null;
            this.resizeStartData = null;
        };
    }

    // --- ИСТОРИЯ ДЕЙСТВИЙ (UNDO / REDO) С ЖЁСТКИМ ЛИМИТОМ В 10 ШАГОВ ---

    saveState(force = false) {
        const now = Date.now();
        // Защита от случайного двойного вызова saveState() в рамках одного и того же синхронного действия (<25 мс)
        if (!force && (now - this._lastSaveTime < 25) && this.history.length > 0) {
            return;
        }
        this._lastSaveTime = now;

        if (this.historyIndex < this.history.length - 1) {
            this.history = this.history.slice(0, this.historyIndex + 1);
        }

        const state = {
            tracks: JSON.parse(JSON.stringify(this.tracks || {})),
            groups: JSON.parse(JSON.stringify(this.groups || []))
        };

        this.history.push(state);

        // Строго ограничиваем историю последними 10 шагами (1 стартовый + 10 действий = максимум 11 снимков)
        const maxSnapshots = (this.config.maxHistorySteps || 10) + 1;
        while (this.history.length > maxSnapshots) {
            this.history.shift();
        }
        this.historyIndex = this.history.length - 1;
    }

    undo() {
        if (this.historyIndex > 0) {
            this.historyIndex--;
            this.applyState(this.history[this.historyIndex]);
        }
    }

    redo() {
        if (this.historyIndex < this.history.length - 1) {
            this.historyIndex++;
            this.applyState(this.history[this.historyIndex]);
        }
    }

    applyState(state) {
        if (!state) return;

        this.tracks = JSON.parse(JSON.stringify(state.tracks || {}));
        this.groups = JSON.parse(JSON.stringify(state.groups || []));
        this.relinkGroupNotes();

        if (this.selectedNotes) {
            this.selectedNotes.clear();
        }

        if (this.instrumentEngine) {
            this.instrumentEngine.pruneOrphanedTrackChains();
        }

        this.renderNotes();
    }

    relinkGroupNotes() {
        if (!this.groups || !this.tracks) return;

        const allCurrentNotes = Object.values(this.tracks).flat();

        this.groups.forEach(group => {
            if (!group.notes) return;

            group.notes = group.notes.map(savedNote => {
                return allCurrentNotes.find(n =>
                    n.pitch === savedNote.pitch &&
                    n.start === savedNote.start &&
                    n.duration === savedNote.duration
                ) || savedNote;
            });
        });
    }

    // --- ОПЕРАЦИИ С НОТАМИ И АВТОДОБАВЛЕНИЕ В ГРУППЫ ---

    autoAddNoteToNearbyGroup(newNote) {
        if (!this.groups || this.groups.length === 0 || !newNote) return;

        const activeTrackNotes = this.tracks[this.activeTrack] || [];
        const tMargin = 4;
        const pMargin = 5;

        const noteStart = newNote.start;
        const noteEnd = newNote.start + newNote.duration;
        const notePitch = newNote.pitch;

        for (const group of this.groups) {
            const validNotes = group.notes.filter(n => activeTrackNotes.includes(n));
            if (validNotes.length === 0) continue;

            const minStart = Math.min(...validNotes.map(n => n.start));
            const maxEnd = Math.max(...validNotes.map(n => n.start + n.duration));
            const minPitch = Math.min(...validNotes.map(n => n.pitch));
            const maxPitch = Math.max(...validNotes.map(n => n.pitch));

            const isTimeClose = noteStart <= (maxEnd + tMargin) && noteEnd >= (minStart - tMargin);
            const isPitchClose = notePitch >= (minPitch - pMargin) && notePitch <= (maxPitch + pMargin);

            if (isTimeClose && isPitchClose) {
                if (!group.notes.includes(newNote)) {
                    group.notes.push(newNote);
                }
                this.revealGroupUI(group.id, 3000);
                break;
            }
        }
    }

    addNote(pitch, start) {
        let durationSlots = Math.max(1, Math.round(this.selectedDuration / 0.03125));
        if (this.hasDotted) {
            durationSlots = Math.round(durationSlots * 1.5);
        }

        if (!this.tracks[this.activeTrack]) {
            this.tracks[this.activeTrack] = [];
        }

        const newNote = {
            pitch,
            start,
            duration: durationSlots,
            dotted: !!this.hasDotted,
            velocity: 70
        };

        this.tracks[this.activeTrack].push(newNote);
        this.autoAddNoteToNearbyGroup(newNote);

        this.renderNotes();
        this.playNotePreview(pitch, 100);
    }

    removeNote(pitch, start) {
        if (!this.tracks[this.activeTrack]) return;
        this.tracks[this.activeTrack] = this.tracks[this.activeTrack].filter(
            n => !(n.pitch === pitch && start >= n.start && start < n.start + n.duration)
        );
        this.renderNotes();
    }

    removeNoteObject(noteObj) {
        if (!this.tracks[this.activeTrack]) return;
        this.tracks[this.activeTrack] = this.tracks[this.activeTrack].filter(n => n !== noteObj);
    }

    playChordPreview(chord) {
        const chordPitches = {
            'A': ["A3", "C#4", "E4"],
            'A7': ["A3", "C#4", "E4", "G4"],
            'A9': ["A3", "C#4", "E4", "G4", "B4"]
        };
        const notes = chordPitches[chord] || ["A3", "C#4", "E4"];
        if (this.synth) this.synth.triggerAttackRelease(notes, "0.5s");
    }

    // --- УПРАВЛЕНИЕ ИСЧЕЗАЮЩИМИ ПОДПИСЯМИ ГРУПП ---

    revealGroupUI(groupId, delayMs = 2500) {
        if (!this._groupHideTimers) this._groupHideTimers = {};
        if (!this._visibleGroupIds) this._visibleGroupIds = new Set();

        this._visibleGroupIds.add(groupId);

        if (this._groupHideTimers[groupId]) {
            clearTimeout(this._groupHideTimers[groupId]);
        }

        const pixiOverlays = this._groupPixiOverlays?.[groupId];
        if (pixiOverlays) {
            pixiOverlays.forEach(el => { el.alpha = 1; });
        }

        const htmlCard = document.querySelector(`.group-harmony-analysis-card[data-group-id="${groupId}"]`);
        if (htmlCard) {
            htmlCard.classList.add('visible');
        }

        this._groupHideTimers[groupId] = setTimeout(() => {
            this._visibleGroupIds.delete(groupId);

            const currentPixi = this._groupPixiOverlays?.[groupId];
            if (currentPixi) {
                currentPixi.forEach(el => { el.alpha = 0; });
            }

            const currentHtml = document.querySelector(`.group-harmony-analysis-card[data-group-id="${groupId}"]`);
            if (currentHtml) {
                currentHtml.classList.remove('visible');
            }
        }, delayMs);
    }

    // --- ОСНОВНАЯ ОТРИСОВКА (НОТЫ, КОНТУРНОЕ СВЕЧЕНИЕ, СВЯЗКИ, СКЛАД И ГАРМОНИЯ) БЕЗ УТЕЧЕК PIXIJS ---

    renderNotes(skipRebuildIndex = false) {
        if (!skipRebuildIndex) {
            this.rebuildPlaybackIndex();
            this.updateGridSize();
        }

        const editorContainer = document.getElementById('editor-container');
        const viewLeft = editorContainer ? Math.max(0, editorContainer.scrollLeft - 450) : 0;
        const viewRight = editorContainer ? (editorContainer.scrollLeft + editorContainer.clientWidth + 450) : Infinity;

        // 0. Безопасно очищаем переиспользуемые графические слои и уничтожаем временные контейнеры прошлого кадра
        this.harmonyHighlightGraphics.clear();
        this.bgGraphics.clear();
        this.groupGlowGraphics.clear();
        this.activeGraphics.clear();

        // Спрайты подписей используют общий кэш текстур _labelTextureCache — уничтожаем только обертки Sprite!
        const oldSprites = this.labelsSubLayer.removeChildren();
        for (let i = 0; i < oldSprites.length; i++) {
            oldSprites[i].destroy({ children: true, texture: false, baseTexture: false });
        }

        // Графику нитей групп и динамические плашки PIXI.Text уничтожаем полностью вместе с их временными текстурами!
        const oldEdges = this.groupEdgesSubLayer.removeChildren();
        for (let i = 0; i < oldEdges.length; i++) {
            oldEdges[i].destroy({ children: true });
        }
        const oldUi = this.dynamicUiSubLayer.removeChildren();
        for (let i = 0; i < oldUi.length; i++) {
            oldUi[i].destroy({ children: true, texture: true, baseTexture: true });
        }

        const harmonyNotes = this.tracks['harmony'] || [];
        const chordBlocks = this.groupHarmonyNotesIntoChords(harmonyNotes);

        // 1. Подсветка и подписи аккордов гармонии (с отсечением по экрану)
        if (chordBlocks.length > 0) {
            const totalHeight = this.config.numNotes * this.config.cellH;

            chordBlocks.forEach(chord => {
                const startX = chord.startSlot * this.config.cellW;
                const widthPx = chord.durationSlots * this.config.cellW;
                if (startX + widthPx < viewLeft || startX > viewRight) return;

                const overlayAlpha = this.harmonyManager && this.harmonyManager.isActive ? 0.15 : 0.06;
                this.harmonyHighlightGraphics.beginFill(0x4A90E2, overlayAlpha);
                this.harmonyHighlightGraphics.lineStyle(1, 0x4A90E2, 0.3);
                this.harmonyHighlightGraphics.drawRect(startX, 0, widthPx, totalHeight);
                this.harmonyHighlightGraphics.endFill();

                const rootName = NOTE_NAMES_LATIN[chord.root % 12];
                const labelText = new PIXI.Text(`${rootName} ${chord.type}`, {
                    fontFamily: 'sans-serif',
                    fontSize: 12,
                    fontWeight: 'bold',
                    fill: 0x4A90E2,
                    align: 'left'
                });
                labelText.x = startX + 6;
                labelText.y = 6;
                this.dynamicUiSubLayer.addChild(labelText);
            });
        }

        if (this.harmonyManager) {
            this.harmonyManager.renderChordBoxes(chordBlocks);
        }

        // 2. Отрисовка неактивных треков (с Viewport Culling по X)
        const trackKeys = Object.keys(this.tracks);
        for (let t = 0; t < trackKeys.length; t++) {
            const trackKey = trackKeys[t];
            if (trackKey === this.activeTrack) continue;
            if (trackKey === 'dict_answer' && window.dictationManager && !window.dictationManager.isChecked) {
                continue;
            }

            const trackConfig = this.instrumentTypes[trackKey] || { color: 0x777777 };
            const notes = this.tracks[trackKey] || [];
            if (notes.length === 0) continue;

            this.bgGraphics.beginFill(trackConfig.color, 0.35);
            this.bgGraphics.lineStyle(1, trackConfig.color, 0.5);

            for (let i = 0; i < notes.length; i++) {
                const n = notes[i];
                const x = n.start * this.config.cellW;
                const w = n.duration * this.config.cellW;
                if (x + w < viewLeft || x > viewRight) continue;

                const y = (this.config.numNotes - 1 - (n.pitch - this.config.baseNote)) * this.config.cellH;
                this.bgGraphics.drawRoundedRect(x + 1, y + 1, w - 2, this.config.cellH - 2, 3);
            }
            this.bgGraphics.endFill();
        }

        // 3. Отрисовка активного трека (с Viewport Culling по X)
        const activeTrackConfig = this.instrumentTypes[this.activeTrack] || { color: 0x4A90E2 };
        const activeNotes = this.tracks[this.activeTrack] || [];

        for (let i = 0; i < activeNotes.length; i++) {
            const n = activeNotes[i];
            const x = n.start * this.config.cellW;
            const w = n.duration * this.config.cellW;
            if (x + w < viewLeft || x > viewRight) continue;

            const y = (this.config.numNotes - 1 - (n.pitch - this.config.baseNote)) * this.config.cellH;

            const isSelected = this.selectedNotes && this.selectedNotes.has(n);
            const noteVel = (n.velocity !== undefined) ? n.velocity : 100;

            const parentGroup = (this.groups && this.groups.length > 0)
                ? this.groups.find(g => g.notes.includes(n))
                : null;

            let fillColor;
            if (this.isVelocityMode) {
                fillColor = this.getVelocityColor(noteVel);
            } else if (parentGroup && parentGroup.analysisEnabled && this.harmonyAnalyzer) {
                fillColor = this.harmonyAnalyzer.getNoteColorInScale(
                    n.pitch,
                    parentGroup.analysisRoot,
                    parentGroup.analysisScale
                );
            } else if (isSelected) {
                fillColor = 0x72B0FF;
            } else {
                fillColor = activeTrackConfig.color;
            }

            if (!this.isVelocityMode && this.harmonyManager && this.harmonyManager.isHighlightActive) {
                const isHarmonic = this.harmonyManager.isHarmonicAtSlot(n.pitch, n.start, chordBlocks);
                if (!isHarmonic) {
                    fillColor = 0xE74C3C;
                }
            }

            if (window.dictationManager && window.dictationManager.isDictationMode && window.dictationManager.isChecked) {
                const checkRes = window.dictationManager.noteCheckResults.get(n);
                if (checkRes === 'correct') fillColor = 0x2ECC71;
                else if (checkRes === 'wrong') fillColor = 0xE74C3C;
            }

            const lineWidth = isSelected ? 2 : 1;
            const lineColor = 0xffffff;
            const lineAlpha = isSelected ? 1 : 0.8;

            this.activeGraphics.beginFill(fillColor, 1.0);
            this.activeGraphics.lineStyle(lineWidth, lineColor, lineAlpha);
            this.activeGraphics.drawRoundedRect(x + 1, y + 1, w - 2, this.config.cellH - 2, 3);
            this.activeGraphics.endFill();

            // Рисуем подпись ТОЛЬКО если включен режим подписей и ширина кирпичика достаточна
            if (this.noteLabelMode !== 0 && w >= 16) {
                const labelStr = this.getNoteLabelText(n.pitch);
                if (labelStr) {
                    const fontSize = Math.max(9, Math.min(12, Math.floor(this.config.cellH * 0.55)));
                    const tex = this.getCachedLabelTexture(labelStr, fontSize);

                    if (tex && tex.width <= w - 4) {
                        const sprite = new PIXI.Sprite(tex);
                        sprite.x = Math.round(x + 4);
                        sprite.y = Math.round(y + (this.config.cellH - tex.height) / 2);
                        this.labelsSubLayer.addChild(sprite);
                    }
                }
            }
        }

        // 4. Отрисовка контурного свечения, связок голосоведения и исчезающих плашек групп
        this._groupPixiOverlays = {};
        if (!this._visibleGroupIds) this._visibleGroupIds = new Set();

        if (this.groups && this.groups.length > 0) {
            const trackColor = activeTrackConfig.color || 0x4A90E2;
            const activeTrackNotesSet = new Set(activeNotes);

            this.groups.forEach(group => {
                const validNotes = group.notes.filter(n => activeTrackNotesSet.has(n));
                if (validNotes.length === 0) return;

                const minStart = Math.min(...validNotes.map(n => n.start));
                const maxEnd = Math.max(...validNotes.map(n => n.start + n.duration));
                if (maxEnd * this.config.cellW < viewLeft || minStart * this.config.cellW > viewRight) return;

                const isGroupVisible = this._visibleGroupIds.has(group.id);

                const firstNotes = validNotes.filter(n => n.start === minStart);
                const topFirstNote = firstNotes.reduce((a, b) => (a.pitch >= b.pitch ? a : b), firstNotes[0]);

                const firstNoteX = topFirstNote.start * this.config.cellW;
                const firstNoteRowIdx = (this.config.numNotes - 1) - (topFirstNote.pitch - this.config.baseNote);
                const firstNoteY = firstNoteRowIdx * this.config.cellH;

                this.groupGlowGraphics.lineStyle(0);

                const sliceMap = new Map();
                validNotes.forEach(n => {
                    if (!sliceMap.has(n.start)) sliceMap.set(n.start, []);
                    sliceMap.get(n.start).push(n);
                });
                const sortedSlices = Array.from(sliceMap.entries()).sort((a, b) => a[0] - b[0]);

                if (sortedSlices.length > 0) {
                    const topPoints = [];
                    const bottomPoints = [];
                    const glowPadY = Math.max(4, this.config.cellH * 0.35);
                    const glowPadX = 6;

                    sortedSlices.forEach(([startSlot, sNotes], idx) => {
                        const sMaxPitch = Math.max(...sNotes.map(n => n.pitch));
                        const sMinPitch = Math.min(...sNotes.map(n => n.pitch));
                        const sMaxEnd = Math.max(...sNotes.map(n => n.start + n.duration));

                        const topY = ((this.config.numNotes - 1) - (sMaxPitch - this.config.baseNote)) * this.config.cellH - glowPadY;
                        const botY = ((this.config.numNotes - 1) - (sMinPitch - this.config.baseNote) + 1) * this.config.cellH + glowPadY;

                        const xStart = startSlot * this.config.cellW - (idx === 0 ? glowPadX : 0);
                        const xEnd = sMaxEnd * this.config.cellW + (idx === sortedSlices.length - 1 ? glowPadX : 0);
                        const xMid = (xStart + xEnd) / 2;

                        if (idx === 0) {
                            topPoints.push({ x: xStart, y: topY });
                            bottomPoints.push({ x: xStart, y: botY });
                        }
                        topPoints.push({ x: xMid, y: topY });
                        bottomPoints.push({ x: xMid, y: botY });

                        if (idx === sortedSlices.length - 1) {
                            topPoints.push({ x: xEnd, y: topY });
                            bottomPoints.push({ x: xEnd, y: botY });
                        }
                    });

                    [
                        { alpha: 0.08, pad: 6 },
                        { alpha: 0.14, pad: 0 }
                    ].forEach(layer => {
                        this.groupGlowGraphics.beginFill(trackColor, layer.alpha);
                        this.groupGlowGraphics.moveTo(topPoints[0].x - layer.pad, topPoints[0].y - layer.pad);

                        for (let i = 0; i < topPoints.length - 1; i++) {
                            const p0 = topPoints[i];
                            const p1 = topPoints[i + 1];
                            const midX = (p0.x + p1.x) / 2;
                            this.groupGlowGraphics.bezierCurveTo(
                                midX, p0.y - layer.pad,
                                midX, p1.y - layer.pad,
                                p1.x + (i === topPoints.length - 2 ? layer.pad : 0), p1.y - layer.pad
                            );
                        }

                        const lastBot = bottomPoints[bottomPoints.length - 1];
                        this.groupGlowGraphics.lineTo(lastBot.x + layer.pad, lastBot.y + layer.pad);

                        for (let i = bottomPoints.length - 1; i > 0; i--) {
                            const p0 = bottomPoints[i];
                            const p1 = bottomPoints[i - 1];
                            const midX = (p0.x + p1.x) / 2;
                            this.groupGlowGraphics.bezierCurveTo(
                                midX, p0.y + layer.pad,
                                midX, p1.y + layer.pad,
                                p1.x - (i === 1 ? layer.pad : 0), p1.y + layer.pad
                            );
                        }

                        this.groupGlowGraphics.closePath();
                        this.groupGlowGraphics.endFill();
                    });
                }

                // 4.2. Связующие нити голосоведения (SATB)
                const voiceData = (this.harmonyAnalyzer && typeof this.harmonyAnalyzer.analyzeGroupTextureAndVoiceLeading === 'function')
                    ? this.harmonyAnalyzer.analyzeGroupTextureAndVoiceLeading(validNotes)
                    : { texture: { label: '', color: trackColor }, edges: [] };

                const edgesGraphics = new PIXI.Graphics();
                edgesGraphics.alpha = isGroupVisible ? 1 : 0;

                voiceData.edges.forEach(edge => {
                    const fromX = (edge.from.start + edge.from.duration) * this.config.cellW;
                    const fromY = ((this.config.numNotes - 1) - (edge.from.pitch - this.config.baseNote)) * this.config.cellH + (this.config.cellH / 2);

                    const toX = edge.to.start * this.config.cellW;
                    const toY = ((this.config.numNotes - 1) - (edge.to.pitch - this.config.baseNote)) * this.config.cellH + (this.config.cellH / 2);

                    const startX = fromX > toX ? (edge.from.start + edge.from.duration * 0.5) * this.config.cellW : fromX;
                    const dx = Math.max(18, Math.abs(toX - startX) * 0.5);

                    edgesGraphics.lineStyle(5, trackColor, 0.16);
                    edgesGraphics.moveTo(startX, fromY);
                    edgesGraphics.bezierCurveTo(startX + dx, fromY, toX - dx, toY, toX, toY);

                    edgesGraphics.lineStyle(2, trackColor, 0.55);
                    edgesGraphics.moveTo(startX, fromY);
                    edgesGraphics.bezierCurveTo(startX + dx, fromY, toX - dx, toY, toX, toY);
                });

                this.groupEdgesSubLayer.addChild(edgesGraphics);

                // 4.3. Плашка "Группа нот #"
                const badgeContainer = new PIXI.Container();
                badgeContainer.eventMode = 'static';
                badgeContainer.cursor = 'grab';
                badgeContainer.alpha = isGroupVisible ? 1 : 0;

                const badgePaddingX = 6;
                const badgeHeight = 18;
                const badgeY = Math.max(22, firstNoteY - badgeHeight - 4);

                const labelText = new PIXI.Text(group.name, {
                    fontFamily: 'system-ui, -apple-system, sans-serif',
                    fontSize: 10,
                    fontWeight: '600',
                    fill: 0xFFFFFF
                });
                labelText.resolution = Math.min(2, Math.max(1, window.devicePixelRatio || 1));

                const badgeWidth = labelText.width + (badgePaddingX * 2);

                const badgeBg = new PIXI.Graphics();
                badgeBg.beginFill(0x1E1E1E, 0.92);
                badgeBg.lineStyle(1, trackColor, 0.85);
                badgeBg.drawRoundedRect(0, 0, badgeWidth, badgeHeight, 4);
                badgeBg.endFill();

                badgeContainer.addChild(badgeBg);

                labelText.x = badgePaddingX;
                labelText.y = (badgeHeight - labelText.height) / 2;
                badgeContainer.addChild(labelText);

                badgeContainer.x = firstNoteX;
                badgeContainer.y = badgeY;

                badgeContainer.on('pointerover', () => this.revealGroupUI(group.id, 3000));
                badgeContainer.on('pointermove', () => this.revealGroupUI(group.id, 3000));

                let lastClickTime = 0;
                badgeContainer.on('pointerdown', (e) => {
                    e.stopPropagation();
                    this.revealGroupUI(group.id, 3000);
                    const origEvt = e.data.originalEvent;

                    origEvt._badgeClicked = true;
                    if (origEvt.button !== 0) return;

                    const now = Date.now();
                    if (now - lastClickTime < 300) {
                        lastClickTime = 0;
                        this.renameGroup(group, badgeContainer);
                        return;
                    }
                    lastClickTime = now;

                    this.selectedNotes = new Set(validNotes);

                    const rect = this.app.view.getBoundingClientRect();
                    const mouseX = origEvt.clientX - rect.left;
                    const mouseY = origEvt.clientY - rect.top;

                    const timeSlot = Math.floor(mouseX / this.config.cellW);
                    const noteIndex = Math.floor(mouseY / this.config.cellH);
                    const pitch = this.config.baseNote + (this.config.numNotes - 1 - noteIndex);

                    this.isMultiDragging = true;
                    this.saveState();

                    this.dragStartData = {
                        slot: timeSlot,
                        pitch: pitch,
                        notes: Array.from(this.selectedNotes).map(n => ({
                            note: n,
                            originalStart: n.start,
                            originalPitch: n.pitch
                        }))
                    };
                    this.selectedNotes.clear();
                });

                badgeContainer.on('dblclick', (e) => {
                    e.stopPropagation();
                    this.renameGroup(group, badgeContainer);
                });

                this.dynamicUiSubLayer.addChild(badgeContainer);
                this._groupPixiOverlays[group.id] = [badgeContainer, edgesGraphics];

                // 4.4. Плашка типа склада ("Мелодия" / "Аккорды")
                if (voiceData.texture && voiceData.texture.label) {
                    const textureText = new PIXI.Text(voiceData.texture.label, {
                        fontFamily: 'system-ui, -apple-system, sans-serif',
                        fontSize: 10,
                        fontWeight: '600',
                        fill: 0xFFFFFF
                    });
                    textureText.resolution = Math.min(2, Math.max(1, window.devicePixelRatio || 1));

                    const tPadX = 6;
                    const tHeight = 17;
                    const tWidth = textureText.width + tPadX * 2;

                    const textureBg = new PIXI.Graphics();
                    textureBg.beginFill(0x181B22, 0.92);
                    textureBg.lineStyle(1, trackColor, 0.75);
                    textureBg.drawRoundedRect(0, 0, tWidth, tHeight, 4);
                    textureBg.endFill();

                    const textureContainer = new PIXI.Container();
                    textureContainer.eventMode = 'static';
                    textureContainer.alpha = isGroupVisible ? 1 : 0;

                    textureContainer.addChild(textureBg);
                    textureText.x = tPadX;
                    textureText.y = (tHeight - textureText.height) / 2;
                    textureContainer.addChild(textureText);

                    textureContainer.x = firstNoteX;
                    textureContainer.y = Math.max(2, badgeY - tHeight - 3);

                    textureContainer.on('pointerover', () => this.revealGroupUI(group.id, 3000));

                    this.dynamicUiSubLayer.addChild(textureContainer);
                    this._groupPixiOverlays[group.id].push(textureContainer);
                }
            });
        }

        // 5. HTML-карточки гармонического анализа групп
        const container = document.getElementById('editor-container');
        let analysisBoxContainer = document.getElementById('group-analysis-boxes');
        if (container && !analysisBoxContainer) {
            analysisBoxContainer = document.createElement('div');
            analysisBoxContainer.id = 'group-analysis-boxes';
            analysisBoxContainer.className = 'group-analysis-boxes-layer';
            container.appendChild(analysisBoxContainer);
        }
        if (analysisBoxContainer) {
            analysisBoxContainer.innerHTML = '';
        }

        if (this.groups && this.groups.length > 0 && analysisBoxContainer) {
            const activeTrackNotesSet = new Set(activeNotes);

            this.groups.forEach(group => {
                const validNotes = group.notes.filter(n => activeTrackNotesSet.has(n));
                if (validNotes.length === 0) return;

                if (group.analysisRoot === undefined && this.harmonyAnalyzer) {
                    const detected = this.harmonyAnalyzer.analyzeHarmony(validNotes);
                    group.analysisRoot = detected.root;
                    group.analysisScale = detected.scaleKey;
                    group.analysisEnabled = true;
                }

                const minStart = Math.min(...validNotes.map(n => n.start));
                const minPitch = Math.min(...validNotes.map(n => n.pitch));

                const paddingX = 2;
                const paddingY = 4;

                const bottomNoteRowIndex = (this.config.numNotes - 1) - (minPitch - this.config.baseNote);
                const leftPx = (minStart * this.config.cellW) - paddingX + this.app.view.offsetLeft;
                const topPx = (bottomNoteRowIndex + 1) * this.config.cellH + paddingY;

                const boxEl = document.createElement('div');
                const isGroupVisible = this._visibleGroupIds.has(group.id);
                boxEl.className = `group-harmony-analysis-card ${isGroupVisible ? 'visible' : ''}`;
                boxEl.dataset.groupId = group.id;
                boxEl.style.position = 'absolute';
                boxEl.style.left = `${Math.max(4, leftPx)}px`;
                boxEl.style.top = `${topPx}px`;

                boxEl.addEventListener('mouseenter', () => this.revealGroupUI(group.id, 3500));
                boxEl.addEventListener('mousemove', () => this.revealGroupUI(group.id, 3500));

                const rootOptions = NOTE_NAMES_LATIN.map((name, i) =>
                    `<option value="${i}" ${i === group.analysisRoot ? 'selected' : ''}>${name}</option>`
                ).join('');

                const scaleOptions = Object.keys(HARMONY_SCALES).map(key =>
                    `<option value="${key}" ${key === group.analysisScale ? 'selected' : ''}>${HARMONY_SCALES[key].name}</option>`
                ).join('');

                boxEl.innerHTML = `
                    <div class="group-harmony-selects">
                        <select class="group-root-select chord-styled-select">${rootOptions}</select>
                        <select class="group-scale-select chord-styled-select">${scaleOptions}</select>
                    </div>
                `;

                const rootSelect = boxEl.querySelector('.group-root-select');
                const scaleSelect = boxEl.querySelector('.group-scale-select');

                rootSelect.onchange = (e) => {
                    group.analysisRoot = parseInt(e.target.value);
                    this.revealGroupUI(group.id, 3500);
                    this.renderNotes();
                };

                scaleSelect.onchange = (e) => {
                    group.analysisScale = e.target.value;
                    this.revealGroupUI(group.id, 3500);
                    this.renderNotes();
                };

                analysisBoxContainer.appendChild(boxEl);
            });
        }
    }

    /**
     * Пересобирает быстрый индекс нот по шагам времени: Map<step, Array<{ trackKey, note }>>.
     */
    rebuildPlaybackIndex() {
        if (!this._stepNotesIndex) this._stepNotesIndex = new Map();
        this._stepNotesIndex.clear();

        const trackKeys = Object.keys(this.tracks || {});
        for (let t = 0; t < trackKeys.length; t++) {
            const trackKey = trackKeys[t];
            const notes = this.tracks[trackKey];
            if (!notes || notes.length === 0) continue;

            for (let i = 0; i < notes.length; i++) {
                const note = notes[i];
                const step = note.start;
                let bucket = this._stepNotesIndex.get(step);
                if (!bucket) {
                    bucket = [];
                    this._stepNotesIndex.set(step, bucket);
                }
                bucket.push({ trackKey, note });
            }
        }
    }

    /**
     * Возвращает закэшированную WebGL-текстуру для текста подписи ноты
     */
    getCachedLabelTexture(labelStr, fontSize) {
        if (!this._labelTextureCache) this._labelTextureCache = new Map();
        const key = `${labelStr}_${fontSize}`;

        if (!this._labelTextureCache.has(key)) {
            const tempText = new PIXI.Text(labelStr, {
                fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif',
                fontSize: fontSize,
                fontWeight: '700',
                fill: 0xFFFFFF,
                stroke: 0x000000,
                strokeThickness: 2,
                lineJoin: 'round',
                align: 'left'
            });
            tempText.resolution = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
            const texture = this.app.renderer.generateTexture(tempText);
            tempText.destroy();
            this._labelTextureCache.set(key, texture);
        }

        return this._labelTextureCache.get(key);
    }

    // --- VELOCITY, ПОДПИСИ И ВСПОМОГАТЕЛЬНЫЕ МЕТОДЫ ---

    getVelocityColor(velocity) {
        const v = Math.max(1, Math.min(127, velocity || 100));
        const ratio = (v - 1) / 126;

        let r, g, b;

        if (ratio < 0.5) {
            const subRatio = ratio * 2;
            r = Math.round(10 + (160 - 10) * subRatio);
            g = Math.round(20 + (20 - 20) * subRatio);
            b = Math.round(90 + (180 - 90) * subRatio);
        } else {
            const subRatio = (ratio - 0.5) * 2;
            r = Math.round(160 + (255 - 160) * subRatio);
            g = Math.round(20 + (15 - 20) * subRatio);
            b = Math.round(180 + (15 - 180) * subRatio);
        }

        return (r << 16) | (g << 8) | b;
    }

    initToolbarButtons() {
        const labelBtn = document.getElementById('btn-note-labels');
        if (labelBtn) {
            labelBtn.onclick = () => this.cycleNoteLabelMode();
        }

        const velBtn = document.getElementById('btn-velocity-mode');
        if (velBtn) {
            velBtn.onclick = () => {
                this.isVelocityMode = !this.isVelocityMode;
                velBtn.classList.toggle('active', this.isVelocityMode);
                this.renderNotes(true);
            };
        }
    }

    cycleNoteLabelMode() {
        this.noteLabelMode = (this.noteLabelMode + 1) % 3;
        const btn = document.getElementById('btn-note-labels');

        if (btn) {
            btn.classList.remove('active', 'mode-latin', 'mode-ru');

            switch (this.noteLabelMode) {
                case 0:
                    btn.title = 'Подпись нот: Отключена';
                    break;
                case 1:
                    btn.classList.add('active', 'mode-latin');
                    btn.title = 'Подпись нот: Латиница (C4)';
                    break;
                case 2:
                    btn.classList.add('active', 'mode-ru');
                    btn.title = 'Подпись нот: Русский (до)';
                    break;
            }
        }

        this.renderNotes(true);
    }

    getNoteLabelText(pitch) {
        if (this.noteLabelMode === 0) return '';

        if (this.instrumentEngine && this.instrumentEngine.isDrumTrack(this.activeTrack)) {
            const inst = this.instrumentTypes[this.activeTrack];
            const kit = this.instrumentEngine.getKitDefinition(inst?.timbre);
            const pad = kit?.pads.find(p => p.midi === pitch);
            if (pad) return pad.name.split(' ')[0];
        }

        const index = pitch % 12;
        if (this.noteLabelMode === 1) {
            const octave = Math.floor(pitch / 12) - 1;
            return `${NOTE_NAMES_LATIN[index]}${octave}`;
        }
        if (this.noteLabelMode === 2) {
            return NOTE_NAMES_RU[index];
        }
        return '';
    }

    groupHarmonyNotesIntoChords(harmonyNotes) {
        if (!harmonyNotes || harmonyNotes.length === 0) return [];

        const slotsMap = {};
        harmonyNotes.forEach(n => {
            if (!slotsMap[n.start]) slotsMap[n.start] = [];
            slotsMap[n.start].push(n);
        });

        const sortedStarts = Object.keys(slotsMap).map(Number).sort((a, b) => a - b);
        const chords = [];

        sortedStarts.forEach(start => {
            const notes = slotsMap[start];
            const minPitch = Math.min(...notes.map(n => n.pitch));
            const duration = Math.max(...notes.map(n => n.duration));

            const intervals = notes
                .map(n => n.pitch - minPitch)
                .sort((a, b) => a - b);

            let matchedType = 'maj';
            if (this.chordManager && this.chordManager.chords) {
                const found = this.chordManager.chords.find(c => {
                    if (c.intervals.length !== intervals.length) return false;
                    return c.intervals.every((val, idx) => val === intervals[idx]);
                });
                if (found) matchedType = found.id;
            }

            chords.push({
                root: minPitch % 12,
                type: matchedType,
                startSlot: start,
                durationSlots: duration
            });
        });

        return chords;
    }

    playChordPreviewByPitches(pitches, duration = '8n') {
        if (!pitches || pitches.length === 0) return;
        if (Tone.context.state !== 'running') Tone.start();

        const trackInst = this.instrumentTypes[this.activeTrack];
        const trackVolFactor = trackInst ? (trackInst.volume ?? 100) / 100 : 1.0;
        const normVel = Math.max(0.1, Math.min(1.5, (85 / 127) * trackVolFactor));

        if (this.instrumentEngine) {
            const durSec = Tone.Time(duration).toSeconds();
            pitches.forEach(pitch => {
                this.instrumentEngine.triggerTrackNote(this.activeTrack, pitch, durSec, undefined, normVel);
            });
            return;
        }

        if (this.synth) {
            try {
                const noteNames = pitches.map(p => Tone.Frequency(p, "midi").toNote());
                this.synth.triggerAttackRelease(noteNames, duration);
            } catch (err) {
                console.warn('Ошибка при предпрослушивании аккорда:', err);
            }
        }
    }

    initHoverTooltip() {
        let tooltip = document.getElementById('note-hover-tooltip');
        if (!tooltip) {
            tooltip = document.createElement('div');
            tooltip.id = 'note-hover-tooltip';
            tooltip.className = 'note-hover-tooltip';
            document.body.appendChild(tooltip);
        }
        this.tooltipEl = tooltip;
    }

    getNoteFullTitle(pitch) {
        const index = pitch % 12;
        const octave = Math.floor(pitch / 12) - 1;
        const latin = `${NOTE_NAMES_LATIN[index]}${octave}`;
        const ru = NOTE_NAMES_RU[index];
        return `${latin} (${ru})`;
    }

    showHoverTooltip(note, clientX, clientY) {
        if (!this.tooltipEl) return;

        this.tooltipEl.textContent = this.getNoteFullTitle(note.pitch);
        this.tooltipEl.style.left = `${clientX + 12}px`;
        this.tooltipEl.style.top = `${clientY + 12}px`;
        this.tooltipEl.style.display = 'block';
    }

    clearHoverTooltip() {
        if (this.hoverTimer) {
            clearTimeout(this.hoverTimer);
            this.hoverTimer = null;
        }
        this.hoveredNote = null;
        if (this.tooltipEl) {
            this.tooltipEl.style.display = 'none';
        }
    }

    // --- КОНТЕКСТНОЕ МЕНЮ И ОПЕРАЦИИ БУФЕРА ---

    initContextMenu() {
        let menu = document.getElementById('piano-roll-context-menu');
        if (!menu) {
            menu = document.createElement('div');
            menu.id = 'piano-roll-context-menu';
            menu.className = 'piano-roll-context-menu';
            document.body.appendChild(menu);

            const style = document.createElement('style');
            style.textContent = `
                .piano-roll-context-menu {
                    position: fixed;
                    z-index: 10000;
                    background: #252526;
                    border: 1px solid #3c3c3c;
                    border-radius: 6px;
                    box-shadow: 0 4px 12px rgba(0,0,0,0.5);
                    padding: 4px 0;
                    min-width: 180px;
                    display: none;
                    font-family: system-ui, -apple-system, sans-serif;
                    font-size: 13px;
                    color: #cccccc;
                }
                .piano-roll-context-menu .menu-item {
                    padding: 6px 14px;
                    cursor: pointer;
                    display: flex;
                    justify-content: space-between;
                    align-items: center;
                    user-select: none;
                }
                .piano-roll-context-menu .menu-item:hover {
                    background: #04395e;
                    color: #ffffff;
                }
                .piano-roll-context-menu .menu-item.disabled {
                    color: #666666;
                    cursor: default;
                }
                .piano-roll-context-menu .menu-item.disabled:hover {
                    background: transparent;
                    color: #666666;
                }
                .piano-roll-context-menu .menu-divider {
                    height: 1px;
                    background: #3c3c3c;
                    margin: 4px 0;
                }
                .piano-roll-context-menu .menu-badge {
                    font-size: 10px;
                    background: #3a3a3a;
                    padding: 2px 5px;
                    border-radius: 3px;
                    color: #888888;
                }
            `;
            document.head.appendChild(style);
        }
        this.contextMenuEl = menu;

        window.addEventListener('click', () => this.hideContextMenu());
        window.addEventListener('scroll', () => this.hideContextMenu(), true);
    }

    showContextMenu(x, y, mode, targetData) {
        this.contextMenuTarget = targetData;
        const menu = this.contextMenuEl;
        menu.innerHTML = '';

        const createItem = (text, onClick, isDisabled = false, badgeText = null) => {
            const item = document.createElement('div');
            item.className = `menu-item ${isDisabled ? 'disabled' : ''}`;

            let html = `<span>${text}</span>`;
            if (badgeText) {
                html += `<span class="menu-badge">${badgeText}</span>`;
            }
            item.innerHTML = html;

            if (!isDisabled) {
                item.onclick = (e) => {
                    e.stopPropagation();
                    onClick();
                    this.hideContextMenu();
                };
            }
            return item;
        };

        const createDivider = () => {
            const divider = document.createElement('div');
            divider.className = 'menu-divider';
            return divider;
        };

        if (mode === 'note') {
            const count = this.selectedNotes.size;
            const noteLabel = count > 1 ? `(${count})` : '';

            menu.appendChild(createItem(`Скопировать ${noteLabel}`, () => this.copySelectedNotes()));
            menu.appendChild(createItem(`Дублировать ${noteLabel}`, () => this.duplicateSelectedNotes()));
            menu.appendChild(createItem(`В новый голос ${noteLabel}`, () => this.moveSelectedNotesToNewTrack()));

            menu.appendChild(createDivider());

            const isGrouped = this.areSelectedNotesGrouped();
            if (isGrouped) {
                menu.appendChild(createItem(`Разгруппировать`, () => this.ungroupSelectedNotes()));
            } else {
                menu.appendChild(createItem(`Сгруппировать`, () => this.groupSelectedNotes()));
            }

            menu.appendChild(createItem(`Динамика...`, () => {}, true, 'Скоро'));
            menu.appendChild(createItem(`Фигурация...`, () => {}, true, 'Скоро'));
            menu.appendChild(createItem(`Анализ гармонии`, () => {}, true, 'Скоро'));

            menu.appendChild(createDivider());

            menu.appendChild(createItem(`Удалить ${noteLabel}`, () => this.deleteSelectedNotes()));
        } else if (mode === 'grid') {
            const hasClipboard = this.clipboard && this.clipboard.length > 0;
            menu.appendChild(createItem(
                `Вставить ${hasClipboard ? `(${this.clipboard.length})` : ''}`,
                () => this.pasteNotes(targetData.slot),
                !hasClipboard
            ));
        }

        menu.style.display = 'block';
        const menuWidth = menu.offsetWidth;
        const menuHeight = menu.offsetHeight;

        const posX = (x + menuWidth > window.innerWidth) ? x - menuWidth : x;
        const posY = (y + menuHeight > window.innerHeight) ? y - menuHeight : y;

        menu.style.left = `${posX}px`;
        menu.style.top = `${posY}px`;
    }

    hideContextMenu() {
        if (this.contextMenuEl) {
            this.contextMenuEl.style.display = 'none';
        }
    }

    copySelectedNotes() {
        if (!this.selectedNotes || this.selectedNotes.size === 0) return;

        const notesArray = Array.from(this.selectedNotes);
        const minStart = Math.min(...notesArray.map(n => n.start));

        this.clipboard = notesArray.map(n => ({
            pitch: n.pitch,
            startOffset: n.start - minStart,
            duration: n.duration,
            dotted: n.dotted || false,
            velocity: (n.velocity !== undefined) ? n.velocity : 100
        }));
    }

    pasteNotes(targetSlot) {
        if (!this.clipboard || this.clipboard.length === 0) return;

        this.saveState();
        const currentTrack = this.tracks[this.activeTrack] || [];
        this.selectedNotes.clear();

        this.clipboard.forEach(item => {
            const newNote = {
                pitch: item.pitch,
                start: targetSlot + item.startOffset,
                duration: item.duration,
                dotted: item.dotted,
                velocity: (item.velocity !== undefined) ? item.velocity : 100
            };
            currentTrack.push(newNote);
            this.selectedNotes.add(newNote);
            this.autoAddNoteToNearbyGroup(newNote);
        });

        this.renderNotes();
    }

    duplicateSelectedNotes() {
        if (!this.selectedNotes || this.selectedNotes.size === 0) return;

        this.saveState();
        const notesArray = Array.from(this.selectedNotes);
        const minStart = Math.min(...notesArray.map(n => n.start));
        const maxEnd = Math.max(...notesArray.map(n => n.start + n.duration));
        const currentTrack = this.tracks[this.activeTrack] || [];

        const newSelection = new Set();

        notesArray.forEach(n => {
            const duplicatedNote = {
                pitch: n.pitch,
                start: maxEnd + (n.start - minStart),
                duration: n.duration,
                dotted: n.dotted || false,
                velocity: (n.velocity !== undefined) ? n.velocity : 100
            };
            currentTrack.push(duplicatedNote);
            newSelection.add(duplicatedNote);
            this.autoAddNoteToNearbyGroup(duplicatedNote);
        });

        this.selectedNotes = newSelection;
        this.renderNotes();
    }

    moveSelectedNotesToNewTrack() {
        if (!this.selectedNotes || this.selectedNotes.size === 0) return;

        this.saveState();
        this.instrumentCounter++;

        const id = 'inst_' + Date.now();
        const name = `Голос ${this.instrumentCounter}`;
        const defaultColors = [0x9B59B6, 0xE67E22, 0x1ABC9C, 0xE74C3C, 0x34495E, 0xF1C40F, 0x2ECC71];
        const color = defaultColors[(this.instrumentCounter - 1) % defaultColors.length];

        const noteMap = new Map();
        const newTrackNotes = [];

        this.selectedNotes.forEach(oldNote => {
            const newNote = { ...oldNote };
            noteMap.set(oldNote, newNote);
            newTrackNotes.push(newNote);
        });

        this.instrumentTypes[id] = { name: name, color: color };
        this.tracks[id] = newTrackNotes;

        const currentTrack = this.tracks[this.activeTrack] || [];
        this.tracks[this.activeTrack] = currentTrack.filter(n => !this.selectedNotes.has(n));

        if (this.groups && this.groups.length > 0) {
            this.groups.forEach(group => {
                group.notes = group.notes.map(groupNote => {
                    return noteMap.get(groupNote) || groupNote;
                });
            });
        }

        this.addInstrumentToUI(id, name, color);
        this.selectTrack(id);

        this.selectedNotes = new Set(newTrackNotes);
        this.renderNotes();
    }

    deleteSelectedNotes() {
        if (!this.selectedNotes || this.selectedNotes.size === 0) return;

        this.saveState();
        this.selectedNotes.forEach(note => this.removeNoteObject(note));
        this.selectedNotes.clear();
        this.renderNotes();
    }

    showInstrumentContextMenu(x, y, trackId) {
        const inst = this.instrumentTypes[trackId];
        if (!inst) return;

        const menu = this.contextMenuEl;
        menu.innerHTML = '';

        const createItem = (text, icon, onClick, isDisabled = false, badgeText = null, isDanger = false) => {
            const item = document.createElement('div');
            item.className = `menu-item ${isDisabled ? 'disabled' : ''} ${isDanger ? 'danger' : ''}`;

            let html = `<div><span class="menu-item-icon">${icon}</span><span>${text}</span></div>`;
            if (badgeText) {
                html += `<span class="menu-badge">${badgeText}</span>`;
            }
            item.innerHTML = html;

            if (!isDisabled) {
                item.onclick = (e) => {
                    e.stopPropagation();
                    onClick();
                    this.hideContextMenu();
                };
            }
            return item;
        };

        const createDivider = () => {
            const divider = document.createElement('div');
            divider.className = 'menu-divider';
            return divider;
        };

        const cardEl = document.querySelector(`.inst-item[data-type="${trackId}"]`) || document.body;
        menu.appendChild(createItem('Копировать', '📋', () => this.duplicateTrack(trackId)));
        menu.appendChild(createItem('Тембр', '🎹', () => this.instrumentEngine?.openTimbrePopup(trackId, cardEl)));
        menu.appendChild(createItem('Эффекты (EQ, Reverb...)', '🎛️', () => this.instrumentEngine?.openEffectsPopup(trackId, cardEl)));
        if (this.instrumentEngine && this.instrumentEngine.isDrumTrack(trackId)) {
            menu.appendChild(createItem('Окно драм-машины', '🥁', () => this.drumMachine?.openForTrack(trackId)));
        }
		if (this.instrumentTypes[trackId]?.timbre === 'synth') {
            menu.appendChild(createItem('Окно синтезатора', '🌈', () => this.synthPlugin?.openForTrack(trackId)));
        }
		

        menu.appendChild(createItem('VST-плагин', '🔌', () => {}, true, 'Скоро'));
        menu.appendChild(createItem('MIDI клавиатура', '⌨️', () => {}, true, 'Скоро'));

        menu.appendChild(createDivider());

        menu.appendChild(createItem('Удалить инструмент', '🗑️', () => this.deleteTrackWithConfirmation(trackId), false, null, true));

        menu.style.display = 'block';
        const menuWidth = menu.offsetWidth;
        const menuHeight = menu.offsetHeight;

        const posX = (x + menuWidth > window.innerWidth) ? x - menuWidth : x;
        const posY = (y + menuHeight > window.innerHeight) ? y - menuHeight : y;

        menu.style.left = `${posX}px`;
        menu.style.top = `${posY}px`;
    }

    // --- ГРУППИРОВКА НОТ ---

    groupSelectedNotes() {
        if (!this.selectedNotes || this.selectedNotes.size === 0) return;

        this.saveState();
        this.groupCounter++;

        const newGroup = {
            id: 'group_' + Date.now(),
            name: `Группа нот # ${this.groupCounter}`,
            notes: Array.from(this.selectedNotes),
            color: 0x9B59B6
        };

        this.groups.push(newGroup);
        this.selectedNotes.clear();
        this.revealGroupUI(newGroup.id, 3500);
        this.renderNotes();
    }

    ungroupSelectedNotes() {
        if (!this.selectedNotes || this.selectedNotes.size === 0) return;

        this.saveState();

        this.groups = this.groups.filter(group => {
            const isEntireGroupSelected = group.notes.every(n => this.selectedNotes.has(n));
            return !isEntireGroupSelected;
        });

        this.renderNotes();
    }

    renameGroup(group, badgeContainer) {
        this.isMultiDragging = false;

        const rect = this.app.view.getBoundingClientRect();
        const globalPos = badgeContainer.getGlobalPosition();

        const input = document.createElement('input');
        input.type = 'text';
        input.value = group.name || 'Группа';

        Object.assign(input.style, {
            position: 'fixed',
            left: `${rect.left + globalPos.x}px`,
            top: `${rect.top + globalPos.y}px`,
            width: '130px',
            height: '22px',
            fontSize: '12px',
            fontFamily: 'sans-serif',
            fontWeight: 'bold',
            color: '#ffffff',
            background: '#2c2c2c',
            border: '1px solid #4a90e2',
            borderRadius: '3px',
            outline: 'none',
            padding: '0 6px',
            boxSizing: 'border-box',
            zIndex: '10000'
        });

        ['mousedown', 'mouseup', 'click', 'pointerdown', 'pointerup'].forEach(evt => {
            input.addEventListener(evt, e => e.stopPropagation());
        });

        document.body.appendChild(input);

        setTimeout(() => {
            input.focus();
            input.select();
        }, 50);

        let isFinished = false;

        const finishRename = () => {
            if (isFinished) return;
            isFinished = true;

            const newName = input.value.trim();
            if (newName && newName !== group.name) {
                if (typeof this.saveState === 'function') {
                    this.saveState();
                }
                group.name = newName;
            }

            cleanup();
            this.revealGroupUI(group.id, 3000);
            this.renderNotes(true);
        };

        const cleanup = () => {
            if (input.parentNode) {
                input.parentNode.removeChild(input);
            }
        };

        input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                finishRename();
            } else if (e.key === 'Escape') {
                isFinished = true;
                cleanup();
            }
        });

        input.addEventListener('blur', () => {
            finishRename();
        });
    }

    areSelectedNotesGrouped() {
        if (!this.selectedNotes || this.selectedNotes.size === 0) return false;
        return this.groups.some(group =>
            group.notes.length === this.selectedNotes.size &&
            group.notes.every(n => this.selectedNotes.has(n))
        );
    }

    showVelocityTooltip(text, clientX, clientY) {
        if (!this.tooltipEl) this.initHoverTooltip();
        this.tooltipEl.textContent = `Velocity: ${text}`;
        this.tooltipEl.style.left = `${clientX + 14}px`;
        this.tooltipEl.style.top = `${clientY + 14}px`;
        this.tooltipEl.style.display = 'block';
    }

    hideVelocityTooltip() {
        this.clearHoverTooltip();
    }

    duplicateTrack(sourceTrackId) {
        const sourceInst = this.instrumentTypes[sourceTrackId];
        const sourceNotes = this.tracks[sourceTrackId] || [];

        if (!sourceInst) return;

        this.saveState();
        this.instrumentCounter++;

        const newId = 'inst_' + Date.now();
        const newName = `${sourceInst.name} (Копия)`;

        const defaultColors = [0x9B59B6, 0xE67E22, 0x1ABC9C, 0xE74C3C, 0x34495E, 0xF1C40F, 0x2ECC71];
        const newColor = defaultColors[(this.instrumentCounter - 1) % defaultColors.length];

        const noteMap = new Map();
        const clonedNotes = sourceNotes.map(oldNote => {
            const newNote = { ...oldNote };
            noteMap.set(oldNote, newNote);
            return newNote;
        });

        if (this.groups && this.groups.length > 0) {
            const duplicatedGroups = [];

            this.groups.forEach(group => {
                const clonedGroupNotes = group.notes
                    .filter(oldNote => noteMap.has(oldNote))
                    .map(oldNote => noteMap.get(oldNote));

                if (clonedGroupNotes.length > 0) {
                    duplicatedGroups.push({
                        id: 'group_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
                        name: `${group.name} (Копия)`,
                        notes: clonedGroupNotes,
                        color: group.color
                    });
                }
            });

            this.groups.push(...duplicatedGroups);
        }

        this.instrumentTypes[newId] = {
            name: newName,
            color: newColor,
            volume: sourceInst.volume ?? 100,
            muted: sourceInst.muted ?? false,
            timbre: sourceInst.timbre || 'piano',
            samplerSourceId: sourceInst.samplerSourceId,
            samplerRootMidi: sourceInst.samplerRootMidi,
            fx: sourceInst.fx ? JSON.parse(JSON.stringify(sourceInst.fx)) : undefined,
            drumParams: sourceInst.drumParams ? JSON.parse(JSON.stringify(sourceInst.drumParams)) : undefined
        };

        this.tracks[newId] = clonedNotes;

        // Если дублируем дорожку Audio — копируем и её аудиоклипы (ссылки на буфер без дублирования самого звука в ОЗУ!)
        if (this.audioSampleManager && this.audioSampleManager.clipsByTrack[sourceTrackId]) {
            this.audioSampleManager.clipsByTrack[newId] = this.audioSampleManager.clipsByTrack[sourceTrackId].map(c => ({
                ...c,
                id: 'clip_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
                trackId: newId
            }));
        }

        this.addInstrumentToUI(newId, newName, newColor);
        this.selectTrack(newId);
    }

    deleteTrackWithConfirmation(trackId) {
        const inst = this.instrumentTypes[trackId];
        if (!inst) return;

        const trackKeys = Object.keys(this.tracks);
        if (trackKeys.length <= 1) {
            alert('Нельзя удалить единственный инструмент в проекте.');
            return;
        }

        const noteCount = (this.tracks[trackId] || []).length;
        const confirmMessage = noteCount > 0
            ? `Вы уверены, что хотите удалить "${inst.name}"?\nВ треке содержится нот: ${noteCount}.`
            : `Вы уверены, что хотите удалить "${inst.name}"?`;

        if (confirm(confirmMessage)) {
            this.saveState();

            delete this.instrumentTypes[trackId];
            delete this.tracks[trackId];

            // Удаляем аудиоклипы ТОЛЬКО удаляемой дорожки и выгружаем её WebAudio-цепочку из памяти!
            if (this.audioSampleManager) {
                delete this.audioSampleManager.clipsByTrack[trackId];
                this.audioSampleManager.pruneUnusedSources();
            }
            if (this.instrumentEngine) {
                this.instrumentEngine.disposeTrackChain(trackId);
            }

            const itemEl = document.querySelector(`.inst-item[data-type="${trackId}"]`);
            if (itemEl) itemEl.remove();

            if (this.activeTrack === trackId) {
                const remainingTracks = Object.keys(this.tracks);
                this.selectTrack(remainingTracks[0]);
            } else {
                this.renderNotes();
            }
        }
    }
}

// --- АВТОМАТИЧЕСКАЯ СИНХРОНИЗАЦИЯ ТЕМБРОВ, АУДИОКЛИПОВ И ЭФФЕКТОВ ДОРОЖЕК С MUSICXML ---
(function installMusicXMLTrackFxBridge() {
    if (typeof window.buildMusicXMLString === 'function' && !window._amadeusXmlWrapped) {
        window._amadeusXmlWrapped = true;
        const origBuild = window.buildMusicXMLString;

        window.buildMusicXMLString = function(editor, title) {
            let xml = origBuild(editor, title);
            if (!xml || !editor) return xml;

            try {
                const orderedIds = editor.getOrderedTracks ? editor.getOrderedTracks() : Object.keys(editor.tracks);
                const tracksMeta = orderedIds.map((id, index) => {
                    const inst = editor.instrumentTypes[id] || {};
                    return {
                        partIndex: index,
                        id,
                        name: inst.name || `Track ${index + 1}`,
                        color: inst.color ?? 0x4A90E2,
                        volume: inst.volume ?? 100,
                        muted: !!inst.muted,
                        timbre: inst.timbre || 'piano',
                        drumGridDiv: inst.drumGridDiv || 8,
                        samplerSourceId: inst.samplerSourceId || null,
                        samplerRootMidi: inst.samplerRootMidi || 60,
                        fx: inst.fx || null,
                        drumParams: inst.drumParams || null,
						synthPresetId: inst.synthPresetId || null,
                        synthParams: inst.synthParams || null,
						synthPresetName: inst.synthPresetName || null
                    };
                });

                const audioMeta = editor.audioSampleManager ? editor.audioSampleManager.serializeForProjectMeta() : null;
                const encodedMeta = encodeURIComponent(JSON.stringify({ slotBase: 32, tracksMeta, audioMeta }));
                const metaTag = `\n  <identification>\n    <miscellaneous>\n      <miscellaneous-field name="amadeus-daw-fx">${encodedMeta}</miscellaneous-field>\n    </miscellaneous>\n  </identification>`;

                if (xml.includes('<part-list>')) {
                    xml = xml.replace('<part-list>', `${metaTag}\n  <part-list>`);
                }
            } catch (err) {
                console.warn('[MusicXML FX] Ошибка записи метаданных эффектов:', err);
            }
            return xml;
        };
    }

    if (typeof window.importMusicXML === 'function' && !window._amadeusImportXmlWrapped) {
        window._amadeusImportXmlWrapped = true;
        const origImport = window.importMusicXML;

        window.importMusicXML = function(xmlText, editor) {
            // Перед импортом нового файла полностью освобождаем старые WebAudio-цепочки и клипы из ОЗУ
            if (editor && editor.instrumentEngine) {
                editor.instrumentEngine.disposeAllTrackChains();
            }
            if (editor && editor.audioSampleManager) {
                editor.audioSampleManager.clearAllTracksAudio();
            }

            const result = origImport(xmlText, editor);
            if (!xmlText || !editor) return result;

            try {
                const match = xmlText.match(/<miscellaneous-field name="amadeus-daw-fx">([^<]+)<\/miscellaneous-field>/);
                if (match && match[1]) {
                    const oldToNewMap = {};
                    const parsed = JSON.parse(decodeURIComponent(match[1]));
                    const currentTrackKeys = Object.keys(editor.tracks);

                    (parsed.tracksMeta || []).forEach((meta, idx) => {
                        if (meta.id && currentTrackKeys[idx]) oldToNewMap[meta.id] = currentTrackKeys[idx];
                        const targetKey = currentTrackKeys[idx];
                        if (!targetKey) return;

                        editor.instrumentTypes[targetKey] = {
                            ...editor.instrumentTypes[targetKey],
                            name: meta.name || editor.instrumentTypes[targetKey]?.name,
                            color: meta.color ?? editor.instrumentTypes[targetKey]?.color,
                            volume: meta.volume ?? 100,
                            muted: !!meta.muted,
                            timbre: meta.timbre || 'piano',
                            drumGridDiv: meta.drumGridDiv || 8,
                            samplerSourceId: meta.samplerSourceId || undefined,
                            samplerRootMidi: meta.samplerRootMidi || 60,
                            fx: meta.fx || undefined,
                            drumParams: meta.drumParams || undefined,
							synthPresetId: meta.synthPresetId || undefined,
                            synthParams: meta.synthParams || undefined
                        };

                        if (editor.instrumentEngine) {
                            editor.instrumentEngine.ensureTrackMeta(targetKey);
                            editor.instrumentEngine.applyTrackFxSettings(targetKey);
                        }
                    });

                    if (parsed.audioMeta && editor.audioSampleManager) {
                        editor.audioSampleManager.restoreFromProjectMeta(parsed.audioMeta, oldToNewMap);
                    }
                    editor.renderInitialInstruments();
                    editor.renderNotes();
                }
            } catch (err) {
                console.warn('[MusicXML FX] Ошибка чтения метаданных эффектов:', err);
            }
            return result;
        };
    }
})();

document.addEventListener('DOMContentLoaded', () => {
    window.editor = new PianoRoll();
});
