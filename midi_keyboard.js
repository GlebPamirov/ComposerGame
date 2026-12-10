/**
 * Модуль подключения внешней MIDI-клавиатуры и живой записи в реальном времени: midi_keyboard.js
 * - Автоматическое обнаружение USB/Bluetooth MIDI-клавиатур (Plug & Play через Web MIDI API)
 * - Живая игра с честной длительностью удержания (NoteOn -> NoteOff) и динамикой Velocity (1..127) на ЛЮБОМ инструменте:
 *   Piano, Synth Lab (с живой реакцией осциллографа!), Drums и хроматическом Sampler
 * - Поддержка педали сустейна (CC 64 Sustain Pedal)
 * - Живая запись в Piano Roll (● Record): ноты «растут» на сетке прямо под курсором в реальном времени
 * - Опциональная квантизация при записи (Выкл / 1/32 / 1/16 / 1/8) и автостарт воспроизведения по первой нажатой клавише
 * - Экономия ОЗУ: троттлинг перерисовки растущих нот в один rAF-кадр и 1 общий снимок Undo на весь дубль записи
 */

class MidiKeyboardManager {
    constructor(editor, engine) {
        this.editor = editor;
        this.engine = engine;

        this.midiAccess = null;
        this.isSupported = typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function';
        this.inputs = new Map(); // id -> MIDIInput
        this.selectedInputId = 'all'; // 'all' или конкретный input.id

        // Настройки живой игры и записи
        this.octaveTranspose = 0;        // Сдвиг октав (-2 .. +2)
        this.velocityCurve = 'normal';   // 'normal' | 'soft' | 'fixed100'
        this.quantizeSlots = 1;          // 1 = без квантизации (1/32), 2 = 1/16, 4 = 1/8
        this.autoStartOnRecord = true;   // Автозапуск Play при нажатии первой клавиши, если включен ● Record

        // Активные звучащие голоса от MIDI-клавиатуры: midiPitch -> voiceHandle
        this.activeLiveVoices = new Map();
        this.sustainPedalDown = false;
        this.sustainedPitches = new Set();

        // Активные записываемые ноты (растут в реальном времени пока зажата клавиша):
        // midiPitch -> { noteObj, trackId, rawStartSlot }
        this.recordingActiveNotes = new Map();
        this._hasSavedUndoForCurrentTake = false;
        this._growthRafId = null;

        this.modalEl = null;
        this.toolbarBtnEl = null;

        this.injectStyles();
        this.injectToolbarButton();
        this.initModal();
        this.installEditorHooks();
        this.initWebMIDI();
    }

    // --- СТИЛИ ИНДИКАТОРА ТУЛБАРА И ОКНА НАСТРОЕК MIDI ---

    injectStyles() {
        if (document.getElementById('amadeus-midi-kbd-styles')) return;
        const style = document.createElement('style');
        style.id = 'amadeus-midi-kbd-styles';
        style.textContent = `
            #btn-midi-status {
                display: inline-flex;
                align-items: center;
                gap: 5px;
                font-size: 12px;
                font-weight: 600;
                border-radius: 4px;
                padding: 0 9px;
                margin-left: 4px;
                transition: all 0.15s ease;
            }
            #btn-midi-status .midi-dot {
                width: 7px;
                height: 7px;
                border-radius: 50%;
                background: #64748b;
                transition: background 0.12s, box-shadow 0.12s;
            }
            #btn-midi-status.connected .midi-dot {
                background: #2ecc71;
                box-shadow: 0 0 6px rgba(46, 204, 113, 0.8);
            }
            #btn-midi-status.midi-flash .midi-dot {
                background: #00f2fe !important;
                box-shadow: 0 0 10px #00f2fe !important;
                transform: scale(1.25);
            }

            .midi-settings-modal {
                display: none;
                position: fixed;
                inset: 0;
                background: rgba(10, 13, 18, 0.78);
                backdrop-filter: blur(5px);
                z-index: 10050;
                align-items: center;
                justify-content: center;
                font-family: var(--font-main, 'Segoe UI', sans-serif);
            }
            .midi-settings-card {
                background: #1c212c;
                border: 1px solid #364056;
                border-top: 3px solid #4A90E2;
                border-radius: 10px;
                width: 420px;
                max-width: 93vw;
                padding: 18px 20px;
                color: #e2e8f0;
                box-shadow: 0 20px 50px rgba(0, 0, 0, 0.8);
                display: flex;
                flex-direction: column;
                gap: 13px;
            }
            .midi-card-hdr {
                display: flex;
                justify-content: space-between;
                align-items: center;
                border-bottom: 1px solid #2b3344;
                padding-bottom: 9px;
            }
            .midi-card-hdr h3 {
                margin: 0;
                font-size: 15px;
                color: #ffffff;
                display: flex;
                align-items: center;
                gap: 7px;
            }
            .midi-field-row {
                display: flex;
                flex-direction: column;
                gap: 5px;
                font-size: 12px;
            }
            .midi-field-row label {
                color: #94a3b8;
                font-weight: 600;
            }
            .midi-select {
                background: #12161f;
                color: #ffffff;
                border: 1px solid #384359;
                border-radius: 6px;
                padding: 7px 10px;
                font-size: 12.5px;
                outline: none;
                cursor: pointer;
            }
            .midi-select:focus { border-color: #4A90E2; }
            .midi-monitor-box {
                background: #11151e;
                border: 1px solid #283142;
                border-radius: 7px;
                padding: 9px 12px;
                font-size: 12px;
                color: #94a3b8;
                display: flex;
                justify-content: space-between;
                align-items: center;
            }
            .midi-monitor-note {
                color: #2ecc71;
                font-weight: 700;
                font-variant-numeric: tabular-nums;
            }
            .midi-check-row {
                display: flex;
                align-items: center;
                gap: 8px;
                font-size: 12px;
                color: #cbd5e1;
                cursor: pointer;
                user-select: none;
            }
            .midi-check-row input {
                accent-color: #4A90E2;
                cursor: pointer;
            }
        `;
        document.head.appendChild(style);
    }

    injectToolbarButton() {
        const settingsGroup = document.getElementById('group-settings');
        const metroBtn = document.getElementById('btn-metronome');
        if (!settingsGroup) return;

        const btn = document.createElement('button');
        btn.id = 'btn-midi-status';
        btn.type = 'button';
        btn.title = 'MIDI-клавиатура: нажмите для настройки устройств и живой записи';
        btn.innerHTML = `<span class="midi-dot"></span><span>MIDI</span>`;
        btn.onclick = () => this.openSettingsModal();

        if (metroBtn && metroBtn.nextSibling) {
            settingsGroup.insertBefore(btn, metroBtn.nextSibling);
        } else {
            settingsGroup.appendChild(btn);
        }
        this.toolbarBtnEl = btn;
    }

    initModal() {
        if (document.getElementById('midiSettingsModal')) return;

        const modal = document.createElement('div');
        modal.id = 'midiSettingsModal';
        modal.className = 'midi-settings-modal';
        modal.innerHTML = `
            <div class="midi-settings-card">
                <div class="midi-card-hdr">
                    <h3>🎹 Внешняя MIDI-клавиатура</h3>
                    <button type="button" id="btn-close-midi-modal" class="btn-close">&times;</button>
                </div>

                <div class="midi-field-row">
                    <label>Подключенное MIDI-устройство ввода:</label>
                    <div style="display:flex; gap:6px;">
                        <select id="midi-device-select" class="midi-select" style="flex:1;"></select>
                        <button type="button" id="btn-rescan-midi" class="primary-btn" title="Пересканировать USB MIDI порты">🔄</button>
                    </div>
                </div>

                <div style="display:grid; grid-template-columns: 1fr 1fr; gap: 10px;">
                    <div class="midi-field-row">
                        <label>Квантизация при записи:</label>
                        <select id="midi-quantize-select" class="midi-select">
                            <option value="1" selected>Точно (1/32 без сдвига)</option>
                            <option value="2">Сетка 1/16</option>
                            <option value="4">Сетка 1/8</option>
                            <option value="8">Сетка 1/4</option>
                        </select>
                    </div>

                    <div class="midi-field-row">
                        <label>Сдвиг октавы клавиатуры:</label>
                        <select id="midi-transpose-select" class="midi-select">
                            <option value="-2">−2 октавы</option>
                            <option value="-1">−1 октава</option>
                            <option value="0" selected>0 (Стандартно)</option>
                            <option value="1">+1 октава</option>
                            <option value="2">+2 октавы</option>
                        </select>
                    </div>
                </div>

                <div class="midi-field-row">
                    <label>Чувствительность клавиш (Velocity):</label>
                    <select id="midi-vel-curve-select" class="midi-select">
                        <option value="normal" selected>Естественная динамика клавиш</option>
                        <option value="soft">Мягкая (легче брать громкие ноты)</option>
                        <option value="fixed100">Фиксированная громкость (100)</option>
                    </select>
                </div>

                <label class="midi-check-row">
                    <input type="checkbox" id="midi-autostart-cb" checked>
                    <span>При включенной записи (●) запускать дорожку с первой нажатой клавиши</span>
                </label>

                <div class="midi-monitor-box">
                    <span>Последний MIDI-сигнал:</span>
                    <span id="midi-last-event-text" class="midi-monitor-note">Ожидание нажатия клавиш...</span>
                </div>
            </div>
        `;

        document.body.appendChild(modal);
        this.modalEl = modal;

        document.getElementById('btn-close-midi-modal').onclick = () => {
            modal.style.display = 'none';
        };
        modal.addEventListener('mousedown', (e) => {
            if (e.target === modal) modal.style.display = 'none';
        });

        document.getElementById('btn-rescan-midi').onclick = () => this.initWebMIDI(true);

        document.getElementById('midi-device-select').onchange = (e) => {
            this.selectedInputId = e.target.value;
        };
        document.getElementById('midi-quantize-select').onchange = (e) => {
            this.quantizeSlots = Math.max(1, parseInt(e.target.value, 10) || 1);
        };
        document.getElementById('midi-transpose-select').onchange = (e) => {
            this.allNotesOff();
            this.octaveTranspose = parseInt(e.target.value, 10) || 0;
        };
        document.getElementById('midi-vel-curve-select').onchange = (e) => {
            this.velocityCurve = e.target.value;
        };
        document.getElementById('midi-autostart-cb').onchange = (e) => {
            this.autoStartOnRecord = e.target.checked;
        };
    }

    openSettingsModal() {
        if (!this.modalEl) return;
        this.refreshDeviceSelectUI();
        this.modalEl.style.display = 'flex';
    }

    // --- ПОДКЛЮЧЕНИЕ WEB MIDI API И ГОРЯЧАЯ ЗАМЕНА УСТРОЙСТВ ---

    async initWebMIDI(manualRetry = false) {
        if (!this.isSupported) {
            this.updateToolbarBadge();
            if (manualRetry) {
                alert('Ваш браузер не поддерживает Web MIDI API. Используйте Chrome, Edge или Opera по HTTPS / localhost.');
            }
            return;
        }

        try {
            this.midiAccess = await navigator.requestMIDIAccess({ sysex: false });
            this.midiAccess.onstatechange = () => {
                this.bindMidiInputs();
            };
            this.bindMidiInputs();
        } catch (err) {
            console.warn('[MIDI] Доступ к MIDI-устройствам отклонен или недоступен:', err);
            this.updateToolbarBadge();
        }
    }

    bindMidiInputs() {
        if (!this.midiAccess) return;
        this.inputs.clear();

        for (const input of this.midiAccess.inputs.values()) {
            if (input.state === 'connected') {
                this.inputs.set(input.id, input);
                input.onmidimessage = (msg) => this.handleMidiMessage(input.id, msg);
            }
        }

        if (this.selectedInputId !== 'all' && !this.inputs.has(this.selectedInputId)) {
            this.selectedInputId = 'all';
        }

        this.updateToolbarBadge();
        this.refreshDeviceSelectUI();
    }

    updateToolbarBadge() {
        if (!this.toolbarBtnEl) return;
        const count = this.inputs.size;
        this.toolbarBtnEl.classList.toggle('connected', count > 0);
        if (!this.isSupported) {
            this.toolbarBtnEl.title = 'Web MIDI не поддерживается в этом браузере';
        } else if (count > 0) {
            const names = Array.from(this.inputs.values()).map(i => i.name).join(', ');
            this.toolbarBtnEl.title = `MIDI подключено (${count}): ${names}`;
        } else {
            this.toolbarBtnEl.title = 'MIDI-клавиатура не обнаружена (подключите USB-кабель)';
        }
    }

    refreshDeviceSelectUI() {
        const sel = document.getElementById('midi-device-select');
        if (!sel) return;

        if (!this.isSupported) {
            sel.innerHTML = `<option value="none">Браузер не поддерживает Web MIDI</option>`;
            return;
        }

        if (this.inputs.size === 0) {
            sel.innerHTML = `<option value="all">Устройства не найдены (подключите USB MIDI)</option>`;
            return;
        }

        let html = `<option value="all" ${this.selectedInputId === 'all' ? 'selected' : ''}>Все подключенные MIDI-клавиатуры (${this.inputs.size})</option>`;
        this.inputs.forEach((inp, id) => {
            html += `<option value="${id}" ${this.selectedInputId === id ? 'selected' : ''}>🎹 ${inp.name || 'MIDI Input'}</option>`;
        });
        sel.innerHTML = html;
    }

    flashMidiIndicator(noteText = '') {
        if (this.toolbarBtnEl) {
            this.toolbarBtnEl.classList.add('midi-flash');
            clearTimeout(this._flashTimer);
            this._flashTimer = setTimeout(() => {
                this.toolbarBtnEl?.classList.remove('midi-flash');
            }, 110);
        }
        if (noteText && this.modalEl && this.modalEl.style.display === 'flex') {
            const monitor = document.getElementById('midi-last-event-text');
            if (monitor) monitor.textContent = noteText;
        }
    }

    // --- ИНТЕГРАЦИЯ С РЕДАКТОРОМ (КОНТЕКСТНОЕ МЕНЮ, КНОПКИ ЗАПИСИ И СТОП) ---

    installEditorHooks() {
        // 1. Сбрасываем флаг снимка Undo при включении/выключении записи и закрываем активные ноты при Stop / смене трека
        document.getElementById('btn-record')?.addEventListener('click', () => {
            this._hasSavedUndoForCurrentTake = false;
            if (!this.editor.isRecording) {
                this.finalizeAllRecordingNotes();
            }
        });

        document.getElementById('btn-stop')?.addEventListener('click', () => {
            this.finalizeAllRecordingNotes();
            this.allNotesOff();
            this._hasSavedUndoForCurrentTake = false;
        });

        if (typeof this.editor.selectTrack === 'function') {
            const origSelectTrack = this.editor.selectTrack.bind(this.editor);
            this.editor.selectTrack = (id) => {
                this.finalizeAllRecordingNotes();
                this.allNotesOff();
                this._hasSavedUndoForCurrentTake = false;
                origSelectTrack(id);
            };
        }

        // 2. Оживляем пункт "⌨️ MIDI клавиатура" в контекстном меню карточки инструмента!
        if (typeof this.editor.showInstrumentContextMenu === 'function') {
            const origMenu = this.editor.showInstrumentContextMenu.bind(this.editor);
            this.editor.showInstrumentContextMenu = (x, y, trackId) => {
                origMenu(x, y, trackId);
                const menu = this.editor.contextMenuEl;
                if (!menu) return;
                menu.querySelectorAll('.menu-item.disabled').forEach(item => {
                    if (item.textContent.includes('MIDI клавиатура')) {
                        item.classList.remove('disabled');
                        const badge = item.querySelector('.menu-badge');
                        if (badge) {
                            badge.textContent = this.inputs.size > 0 ? 'Активно' : 'Настроить';
                            badge.style.color = this.inputs.size > 0 ? '#2ecc71' : '#72B0FF';
                        }
                        item.onclick = (e) => {
                            e.stopPropagation();
                            this.editor.selectTrack(trackId);
                            this.editor.hideContextMenu();
                            this.openSettingsModal();
                        };
                    }
                });
            };
        }
    }

    // --- ОБРАБОТКА ВХОДЯЩИХ MIDI-СООБЩЕНИЙ ---

    applyVelocityCurve(rawVel127) {
        if (this.velocityCurve === 'fixed100') return 100;
        if (this.velocityCurve === 'soft') {
            return Math.max(1, Math.min(127, Math.round(Math.pow(rawVel127 / 127, 0.65) * 127)));
        }
        return Math.max(1, Math.min(127, rawVel127));
    }

    async handleMidiMessage(inputId, event) {
        if (this.selectedInputId !== 'all' && inputId !== this.selectedInputId) return;
        const data = event.data;
        if (!data || data.length < 2) return;

        const status = data[0] & 0xF0;
        const data1 = data[1];
        const data2 = data.length > 2 ? data[2] : 0;

        // Разблокируем AudioContext при первом же касании внешней MIDI-клавиатуры
        if (Tone.context.state !== 'running') {
            try { await Tone.start(); } catch (e) {}
        }
        if (this.engine) {
            this.engine.ensureAudioEngineReady();
        }

        // Note On (0x90 с velocity > 0)
        if (status === 0x90 && data2 > 0) {
            const pitch = Math.max(12, Math.min(108, data1 + this.octaveTranspose * 12));
            const vel127 = this.applyVelocityCurve(data2);
            this.onMidiNoteOn(pitch, vel127);
        }
        // Note Off (0x80 или 0x90 с velocity === 0)
        else if (status === 0x80 || (status === 0x90 && data2 === 0)) {
            const pitch = Math.max(12, Math.min(108, data1 + this.octaveTranspose * 12));
            this.onMidiNoteOff(pitch);
        }
        // Control Change (0xB0) — Педаль сустейна CC 64 и All Notes Off CC 123
        else if (status === 0xB0) {
            if (data1 === 64) {
                const isDown = data2 >= 64;
                this.sustainPedalDown = isDown;
                if (!isDown) {
                    // Отпускаем все ноты, которые удерживались только педалью
                    this.sustainedPitches.forEach(p => this.stopLiveVoice(p));
                    this.sustainedPitches.clear();
                }
                this.flashMidiIndicator(`Педаль сустейна: ${isDown ? 'НАЖАТА' : 'ОТПУЩЕНА'}`);
            } else if (data1 === 123 || data1 === 120) {
                this.allNotesOff();
            }
        }
    }

    // --- ЖИВОЕ ЗВУЧАНИЕ НА ЛЮБОМ ВЫБРАННОМ ИНСТРУМЕНТЕ ---

    startLiveVoiceOnActiveTrack(trackId, midiPitch, vel127) {
        // Если эта же нота уже звучала (например, на педали) — аккуратно закрываем прежний голос
        this.stopLiveVoice(midiPitch);

        const inst = this.engine ? this.engine.ensureTrackMeta(trackId) : this.editor.instrumentTypes[trackId];
        if (!inst) return;

        // Если активная дорожка типа Audio (где лежат только фоновые MP3-дорожки) — для удобства озвучиваем роялем,
        // либо используем выбранный инструмент дорожки
        const trackVolFactor = inst.muted ? 0 : ((inst.volume ?? 100) / 100);
        const normVel = Math.max(0.03, Math.min(1.5, (vel127 / 127) * (trackVolFactor || 0.85)));

        // 1. УДАРНЫЕ (Drums): мгновенный триггер соответствующего барабана C1..G1
        if (this.engine && this.engine.isDrumTrack(trackId)) {
            const kit = this.engine.getKitDefinition(inst.timbre);
            const padCount = kit?.pads?.length || 8;
            const mappedDrumMidi = 24 + (((midiPitch - 24) % padCount + padCount) % padCount);
            this.engine.triggerDrumPadByMidi(trackId, mappedDrumMidi, undefined, normVel);

            // Подсвечиваем строку в открытом окне Драм-машины
            if (window.drumMachine && window.drumMachine.isOpen && window.drumMachine.activeTrackId === trackId) {
                const rowBtn = window.drumMachine.windowEl?.querySelector(`.dm-row[data-midi="${mappedDrumMidi}"] .dm-pad-trigger`);
                if (rowBtn) {
                    rowBtn.style.borderColor = '#ffffff';
                    setTimeout(() => { rowBtn.style.borderColor = ''; }, 140);
                }
            }
            return mappedDrumMidi;
        }

        // 2. АВТОРСКИЙ СИНТЕЗАТОР (Synth Lab): честный сустейн + живая волна на осциллографе!
        if (inst.timbre === 'synth' && window.synthPlugin) {
            const voice = window.synthPlugin.startSustainedVoice(trackId, midiPitch, normVel);
            // Если окно синтезатора открыто и нота попадает в его текущую октаву — подсвечиваем клавишу!
            const semiInSynthOct = midiPitch - ((window.synthPlugin.currentOctave + 1) * 12);
            if (window.synthPlugin.isOpen && semiInSynthOct >= 0 && semiInSynthOct <= 12) {
                window.synthPlugin.setMiniKeyVisualState(semiInSynthOct, true);
            }

            this.activeLiveVoices.set(midiPitch, {
                release: () => {
                    voice.releaseVoice();
                    if (window.synthPlugin && semiInSynthOct >= 0 && semiInSynthOct <= 12) {
                        window.synthPlugin.setMiniKeyVisualState(semiInSynthOct, false);
                    }
                }
            });
            return midiPitch;
        }

        // 3. ХРОМАТИЧЕСКИЙ СЭМПЛЕР (Sampler): транспонирование загруженного сэмпла с удержанием до NoteOff!
        if (inst.timbre === 'sampler' && window.audioSampleManager && inst.samplerSourceId) {
            const srcObj = window.audioSampleManager.sources.get(inst.samplerSourceId);
            if (srcObj && srcObj.audioBuffer) {
                const chain = this.engine.getOrCreateTrackChain(trackId);
                const rawCtx = Tone.context.rawContext;
                const now = rawCtx.currentTime;
                const rootMidi = inst.samplerRootMidi || 60;
                const rate = Math.pow(2, (midiPitch - rootMidi) / 12);

                const bufSrc = rawCtx.createBufferSource();
                bufSrc.buffer = srcObj.audioBuffer;
                bufSrc.playbackRate.setValueAtTime(rate, now);

                const env = rawCtx.createGain();
                const peakGain = Math.min(1.8, normVel * 0.9);
                env.gain.setValueAtTime(0.001, now);
                env.gain.linearRampToValueAtTime(peakGain, now + 0.005);

                bufSrc.connect(env);
                Tone.connect(env, chain.input);
                bufSrc.start(now);

                let stopped = false;
                const cleanup = () => {
                    try { bufSrc.disconnect(); env.disconnect(); } catch (e) {}
                };
                bufSrc.onended = cleanup;

                this.activeLiveVoices.set(midiPitch, {
                    release: () => {
                        if (stopped) return;
                        stopped = true;
                        const t = rawCtx.currentTime;
                        try {
                            env.gain.cancelScheduledValues(t);
                            env.gain.setValueAtTime(Math.max(0.001, env.gain.value || peakGain), t);
                            env.gain.exponentialRampToValueAtTime(0.0008, t + 0.09);
                            bufSrc.stop(t + 0.10);
                        } catch (e) {
                            cleanup();
                        }
                    }
                });
                return midiPitch;
            }
        }

        // 4. ФОРТЕПИАНО (Grand Piano) и любые мелодические дорожки по умолчанию: честный triggerAttack -> triggerRelease!
        if (this.engine) {
            const chain = this.engine.getOrCreateTrackChain(trackId);
            chain.syncModulators();

            // Если дорожка была в режиме 'audio', создаем временный доступ к буферам рояля для мониторинга,
            // либо используем штатный pianoSampler дорожки Piano
            if (!chain.pianoSampler && inst.timbre !== 'audio') {
                this.engine._syncChainGeneratorsForTimbre(trackId, chain);
            } else if (chain.pianoSampler && !chain.samplerReady && this.engine.pianoBuffersReady) {
                this.engine._populateSamplerWithCachedPiano(chain);
            }

            if (chain.pianoSampler && (chain.samplerReady || chain.pianoSampler.loaded)) {
                const noteName = Tone.Frequency(midiPitch, 'midi').toNote();
                const now = Tone.now();
                const targetGain = normVel > 1.0 ? (0.85 * normVel) : 0.85;
                chain.input.gain.setValueAtTime(targetGain, now);
                chain.pianoSampler.triggerAttack(noteName, now, Math.min(1, normVel));

                this.activeLiveVoices.set(midiPitch, {
                    release: () => {
                        try {
                            if (chain.pianoSampler && !chain.pianoSampler.disposed) {
                                chain.pianoSampler.triggerRelease(noteName, Tone.now());
                            }
                        } catch (e) {}
                    }
                });
            }
        }

        return midiPitch;
    }

    stopLiveVoice(midiPitch) {
        const handle = this.activeLiveVoices.get(midiPitch);
        if (handle) {
            try { handle.release(); } catch (e) {}
            this.activeLiveVoices.delete(midiPitch);
        }
    }

    allNotesOff() {
        this.sustainPedalDown = false;
        this.sustainedPitches.clear();
        Array.from(this.activeLiveVoices.keys()).forEach(p => this.stopLiveVoice(p));
    }

    // --- ЖИВАЯ ЗАПИСЬ В PIANO ROLL В РЕАЛЬНОМ ВРЕМЕНИ ---

    getExactTransportSlot() {
        if (typeof Tone !== 'undefined' && Tone.Transport && this.editor.isPlaying) {
            const ppq = Tone.Transport.PPQ || 192;
            const ticksPer32nd = ppq / 8;
            return Math.max(0, Tone.Transport.ticks / ticksPer32nd);
        }
        return Math.max(0, this.editor.currentStep || 0);
    }

    onMidiNoteOn(midiPitch, vel127) {
        const trackId = this.editor.activeTrack;
        if (!trackId) return;

        // Если зажата нота, которая висела на педали — убираем её из списка ожидания педали
        this.sustainedPitches.delete(midiPitch);

        const noteTitle = typeof this.editor.getNoteFullTitle === 'function'
            ? this.editor.getNoteFullTitle(midiPitch)
            : `MIDI ${midiPitch}`;
        this.flashMidiIndicator(`${noteTitle} • Vel ${vel127}`);

        // 1. Запускаем живой звук выбранного инструмента (возвращает реальный pitch с учетом маппинга ударных C1..G1)
        const recordedPitch = this.startLiveVoiceOnActiveTrack(trackId, midiPitch, vel127);

        // 2. Если включена кнопка ЗАПИСИ (● Record) и дорожка не является чистой аудиоволной MP3 — пишем ноту вживую!
        const inst = this.editor.instrumentTypes[trackId];
        if (!this.editor.isRecording || inst?.timbre === 'audio') return;

        // Автозапуск транспорта с первой нажатой клавиши, если плеер стоял на паузе
        if (!this.editor.isPlaying && this.autoStartOnRecord) {
            document.getElementById('btn-play')?.click();
        }

        // Сохраняем 1 шаг Undo перед первой нотой дубля записи
        if (!this._hasSavedUndoForCurrentTake) {
            this.editor.saveState(true);
            this._hasSavedUndoForCurrentTake = true;
        }

        // Закрываем предыдущую записываемую ноту этой же высоты, если она ещё была открыта
        if (this.recordingActiveNotes.has(midiPitch)) {
            this.finalizeSingleRecordingNote(midiPitch);
        }

        const rawSlot = this.getExactTransportSlot();
        const q = this.quantizeSlots || 1;
        const quantizedStart = Math.max(0, Math.round(rawSlot / q) * q);

        if (!this.editor.tracks[trackId]) {
            this.editor.tracks[trackId] = [];
        }

        const isDrum = this.engine && this.engine.isDrumTrack(trackId);
        const initialDur = isDrum ? Math.max(2, q) : Math.max(1, q);

        const newNote = {
            pitch: recordedPitch,
            start: quantizedStart,
            duration: initialDur,
            dotted: false,
            velocity: vel127
        };

        this.editor.tracks[trackId].push(newNote);
        if (typeof this.editor.autoAddNoteToNearbyGroup === 'function') {
            this.editor.autoAddNoteToNearbyGroup(newNote);
        }

        // Для мелодических инструментов/синтезатора ставим ноту на живое растягивание до момента отпускания клавиши
        if (!isDrum) {
            this.recordingActiveNotes.set(midiPitch, {
                noteObj: newNote,
                trackId,
                startSlot: quantizedStart
            });
            this.startRecordingGrowthLoop();
        }

        this.editor.renderNotes(true); // Быстрая отрисовка кирпичика без лишней пересборки аудио-индекса!
    }

    onMidiNoteOff(midiPitch) {
        // 1. Завершаем звучание (или оставляем на педали сустейна CC 64, если она нажата)
        if (this.sustainPedalDown) {
            this.sustainedPitches.add(midiPitch);
        } else {
            this.stopLiveVoice(midiPitch);
        }

        // 2. Фиксируем итоговую длительность записанной ноты в Piano Roll
        if (this.recordingActiveNotes.has(midiPitch)) {
            this.finalizeSingleRecordingNote(midiPitch);
            this.editor.renderNotes(false); // Финальное обновление с индексацией ноты для последующего воспроизведения

            if (window.drumMachine && window.drumMachine.isOpen && window.drumMachine.activeTrackId === this.editor.activeTrack) {
                window.drumMachine.render();
            }
        }
    }

    finalizeSingleRecordingNote(midiPitch) {
        const rec = this.recordingActiveNotes.get(midiPitch);
        if (!rec) return;

        const currentSlot = this.getExactTransportSlot();
        const q = this.quantizeSlots || 1;
        const rawDur = Math.max(1, currentSlot - rec.startSlot);
        const finalDur = q > 1 ? Math.max(q, Math.round(rawDur / q) * q) : Math.max(1, Math.round(rawDur));

        rec.noteObj.duration = finalDur;
        rec.noteObj.dotted = (finalDur % 3 === 0);
        this.recordingActiveNotes.delete(midiPitch);
    }

    finalizeAllRecordingNotes() {
        if (this.recordingActiveNotes.size === 0) return;
        Array.from(this.recordingActiveNotes.keys()).forEach(p => this.finalizeSingleRecordingNote(p));
        this.stopRecordingGrowthLoop();
        this.editor.renderNotes(false);
    }

    /**
     * Визуальный рост зажатых нот вправо за курсором Playhead во время живой записи (легкий цикл ~20 кадров/с)
     */
    startRecordingGrowthLoop() {
        if (this._growthRafId) return;
        let lastPaintTime = 0;

        const tick = (ts) => {
            if (this.recordingActiveNotes.size === 0 || !this.editor.isRecording) {
                this._growthRafId = null;
                return;
            }

            if (this.editor.isPlaying && ts - lastPaintTime > 48) {
                lastPaintTime = ts;
                const curSlot = this.getExactTransportSlot();
                let changed = false;

                this.recordingActiveNotes.forEach(rec => {
                    const liveDur = Math.max(1, Math.round(curSlot - rec.startSlot));
                    if (liveDur !== rec.noteObj.duration) {
                        rec.noteObj.duration = liveDur;
                        changed = true;
                    }
                });

                if (changed) {
                    // Автопрокрутка холста за курсором во время живой записи
                    const container = document.getElementById('editor-container');
                    if (container) {
                        const playheadX = curSlot * this.editor.config.cellW;
                        if (playheadX > container.scrollLeft + container.clientWidth - 180) {
                            container.scrollLeft = playheadX - 160;
                        }
                    }
                    this.editor.renderNotes(true);
                }
            }

            this._growthRafId = requestAnimationFrame(tick);
        };

        this._growthRafId = requestAnimationFrame(tick);
    }

    stopRecordingGrowthLoop() {
        if (this._growthRafId) {
            cancelAnimationFrame(this._growthRafId);
            this._growthRafId = null;
        }
    }
}

window.MidiKeyboardManager = MidiKeyboardManager;
