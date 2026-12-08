/**
 * Оптимизированный звуковой движок реального времени: instruments.js
 * - 0 сетевых ошибок 404 (выверенные пути CDN + синтез)
 * - 0 автозапусков AudioContext до первого жеста пользователя
 * - Точная передача времени планировщика (schedTime) без предупреждений Debug.ts:95
 * - Smart Dynamic FX Bypass + общие студийные Send-шины Reverb и Delay
 * - Экономия ОЗУ: автоочистка сырых ArrayBuffer после декодирования, ленивое создание синтов строго под тембр дорожки
 *   и полное уничтожение (dispose) WebAudio-цепочек при удалении треков или смене проекта
 * - Полный безворклетный Offline-рендеринг всех тембров и 14 эффектов в MP3
 */

const DRUM_BASE_MIDI = 24; // C1

const TIMBRE_PRESETS = [
    { id: 'piano',         name: '🎹 Grand Piano',        category: 'melodic', isDrum: false },
    { id: 'drums_rock',    name: '🥁 Rock Acoustic',      category: 'drums',   isDrum: true  },
    { id: 'drums_hiphop',  name: '🎤 Hip-Hop & 808',      category: 'drums',   isDrum: true  },
    { id: 'drums_electro', name: '⚡ Electro / Techno',   category: 'drums',   isDrum: true  },
    { id: 'drums_exotic',  name: '🪘 Exotic Percussion',  category: 'drums',   isDrum: true  },
    { id: 'drums_synth',   name: '🎛 Synth & FM Modular', category: 'drums',   isDrum: true  }
];

const DRUM_SAMPLES_BASE = 'https://tonejs.github.io/audio/drum-samples/';
const PIANO_SAMPLES_BASE = 'https://tonejs.github.io/audio/salamander/';
const PIANO_SAMPLE_URLS = {
    A1: 'A1.mp3',
    C3: 'C3.mp3',
    C4: 'C4.mp3',
    A4: 'A4.mp3',
    C5: 'C5.mp3',
    C6: 'C6.mp3',
    A6: 'A6.mp3'
};

const DRUM_KITS_DEFINITION = {
    'drums_rock': {
        name: 'Rock Acoustic',
        pads: [
            { slot: 0, midi: 24, note: 'C1',  name: 'Kick (Бочка)',     color: '#E74C3C', mode: 'sample', url: `${DRUM_SAMPLES_BASE}acoustic-kit/kick.mp3`,   baseDecay: 0.65 },
            { slot: 1, midi: 25, note: 'C#1', name: 'Snare (Рабочий)',  color: '#E67E22', mode: 'sample', url: `${DRUM_SAMPLES_BASE}acoustic-kit/snare.mp3`,  baseDecay: 0.55 },
            { slot: 2, midi: 26, note: 'D1',  name: 'Rim / Stick',      color: '#F39C12', mode: 'sample', url: `${DRUM_SAMPLES_BASE}LinnDrum/snare.mp3`,      baseDecay: 0.35, rateOffset: 1.25 },
            { slot: 3, midi: 27, note: 'D#1', name: 'Closed Hat',       color: '#F1C40F', mode: 'sample', url: `${DRUM_SAMPLES_BASE}acoustic-kit/hihat.mp3`,  baseDecay: 0.22 },
            { slot: 4, midi: 28, note: 'E1',  name: 'Open Hat',         color: '#2ECC71', mode: 'sample', url: `${DRUM_SAMPLES_BASE}breakbeat13/hihat.mp3`,   baseDecay: 0.75 },
            { slot: 5, midi: 29, note: 'F1',  name: 'Low Tom',          color: '#1ABC9C', mode: 'sample', url: `${DRUM_SAMPLES_BASE}acoustic-kit/tom1.mp3`,   baseDecay: 0.70 },
            { slot: 6, midi: 30, note: 'F#1', name: 'Mid Tom',          color: '#3498DB', mode: 'sample', url: `${DRUM_SAMPLES_BASE}acoustic-kit/tom2.mp3`,   baseDecay: 0.65 },
            { slot: 7, midi: 31, note: 'G1',  name: 'High Tom / Crash', color: '#9B59B6', mode: 'sample', url: `${DRUM_SAMPLES_BASE}acoustic-kit/tom3.mp3`,   baseDecay: 1.10 }
        ]
    },
    'drums_hiphop': {
        name: 'Hip-Hop & 808',
        pads: [
            { slot: 0, midi: 24, note: 'C1',  name: '808 Sub Kick',     color: '#E74C3C', mode: 'synth_808',   baseFreq: 48,   baseDecay: 1.15 },
            { slot: 1, midi: 25, note: 'C#1', name: 'Boom Snare',       color: '#E67E22', mode: 'sample',      url: `${DRUM_SAMPLES_BASE}breakbeat13/snare.mp3`, baseDecay: 0.45 },
            { slot: 2, midi: 26, note: 'D1',  name: 'Crispy Clap',      color: '#F39C12', mode: 'synth_noise', baseFreq: 1100, baseDecay: 0.22 },
            { slot: 3, midi: 27, note: 'D#1', name: 'Trap Tight Hat',   color: '#F1C40F', mode: 'sample',      url: `${DRUM_SAMPLES_BASE}KPR77/hihat.mp3`,       baseDecay: 0.16, rateOffset: 1.15 },
            { slot: 4, midi: 28, note: 'E1',  name: 'Open Hat',         color: '#2ECC71', mode: 'sample',      url: `${DRUM_SAMPLES_BASE}breakbeat8/hihat.mp3`,  baseDecay: 0.65 },
            { slot: 5, midi: 29, note: 'F1',  name: 'Punch Kick',       color: '#1ABC9C', mode: 'sample',      url: `${DRUM_SAMPLES_BASE}breakbeat13/kick.mp3`,  baseDecay: 0.50 },
            { slot: 6, midi: 30, note: 'F#1', name: 'Perc / Rim',       color: '#3498DB', mode: 'sample',      url: `${DRUM_SAMPLES_BASE}CR78/tom3.mp3`,         baseDecay: 0.28, rateOffset: 1.35 },
            { slot: 7, midi: 31, note: 'G1',  name: 'Vinyl / Tom Chop', color: '#9B59B6', mode: 'sample',      url: `${DRUM_SAMPLES_BASE}breakbeat8/tom1.mp3`,   baseDecay: 0.60 }
        ]
    },
    'drums_electro': {
        name: 'Electro / Techno',
        pads: [
            { slot: 0, midi: 24, note: 'C1',  name: 'Techno Kick',      color: '#E74C3C', mode: 'sample',      url: `${DRUM_SAMPLES_BASE}Techno/kick.mp3`,   baseDecay: 0.60 },
            { slot: 1, midi: 25, note: 'C#1', name: 'Electro Snare',    color: '#E67E22', mode: 'sample',      url: `${DRUM_SAMPLES_BASE}Techno/snare.mp3`,  baseDecay: 0.48 },
            { slot: 2, midi: 26, note: 'D1',  name: '909 Clap',         color: '#F39C12', mode: 'synth_noise', baseFreq: 1350, baseDecay: 0.25 },
            { slot: 3, midi: 27, note: 'D#1', name: 'Closed Hat',       color: '#F1C40F', mode: 'sample',      url: `${DRUM_SAMPLES_BASE}Techno/hihat.mp3`,  baseDecay: 0.18 },
            { slot: 4, midi: 28, note: 'E1',  name: 'Open Cymbal',      color: '#2ECC71', mode: 'sample',      url: `${DRUM_SAMPLES_BASE}LinnDrum/hihat.mp3`,baseDecay: 0.70, rateOffset: 0.95 },
            { slot: 5, midi: 29, note: 'F1',  name: 'Sub Tom',          color: '#1ABC9C', mode: 'sample',      url: `${DRUM_SAMPLES_BASE}Techno/tom1.mp3`,   baseDecay: 0.65 },
            { slot: 6, midi: 30, note: 'F#1', name: 'Laser Tom',        color: '#3498DB', mode: 'sample',      url: `${DRUM_SAMPLES_BASE}Techno/tom2.mp3`,   baseDecay: 0.55 },
            { slot: 7, midi: 31, note: 'G1',  name: 'High Electro Hit', color: '#9B59B6', mode: 'sample',      url: `${DRUM_SAMPLES_BASE}Techno/tom3.mp3`,   baseDecay: 0.80 }
        ]
    },
    'drums_exotic': {
        name: 'Exotic Percussion',
        pads: [
            { slot: 0, midi: 24, note: 'C1',  name: 'Warm Tribal Bass', color: '#E74C3C', mode: 'sample',      url: `${DRUM_SAMPLES_BASE}CR78/kick.mp3`,  baseDecay: 0.65, rateOffset: 0.88 },
            { slot: 1, midi: 25, note: 'C#1', name: 'Wood Snare',       color: '#E67E22', mode: 'sample',      url: `${DRUM_SAMPLES_BASE}CR78/snare.mp3`, baseDecay: 0.42 },
            { slot: 2, midi: 26, note: 'D1',  name: 'Low Bongo',        color: '#F39C12', mode: 'sample',      url: `${DRUM_SAMPLES_BASE}CR78/tom1.mp3`,  baseDecay: 0.45, rateOffset: 1.15 },
            { slot: 3, midi: 27, note: 'D#1', name: 'High Bongo',       color: '#F1C40F', mode: 'sample',      url: `${DRUM_SAMPLES_BASE}CR78/tom2.mp3`,  baseDecay: 0.40, rateOffset: 1.35 },
            { slot: 4, midi: 28, note: 'E1',  name: 'Tambourine / Shk', color: '#2ECC71', mode: 'synth_metal', baseFreq: 680, baseDecay: 0.22 },
            { slot: 5, midi: 29, note: 'F1',  name: 'Metallic Guiro',   color: '#1ABC9C', mode: 'sample',      url: `${DRUM_SAMPLES_BASE}CR78/hihat.mp3`, baseDecay: 0.30, rateOffset: 0.82 },
            { slot: 6, midi: 30, note: 'F#1', name: 'Kalimba / Wood',   color: '#3498DB', mode: 'synth_wood',  baseFreq: 392, baseDecay: 0.38 },
            { slot: 7, midi: 31, note: 'G1',  name: 'Temple Bell',      color: '#9B59B6', mode: 'synth_bell',  baseFreq: 784, baseDecay: 1.25 }
        ]
    },
    'drums_synth': {
        name: 'Synth & FM Modular',
        pads: [
            { slot: 0, midi: 24, note: 'C1',  name: 'FM Sub Kick',      color: '#E74C3C', mode: 'synth_kick',  baseFreq: 55,  baseDecay: 0.55 },
            { slot: 1, midi: 25, note: 'C#1', name: 'FM Snare',         color: '#E67E22', mode: 'sample',      url: `${DRUM_SAMPLES_BASE}4OP-FM/snare.mp3`, baseDecay: 0.45 },
            { slot: 2, midi: 26, note: 'D1',  name: 'Noise Clap / Hit', color: '#F39C12', mode: 'synth_noise', baseFreq: 200, baseDecay: 0.28 },
            { slot: 3, midi: 27, note: 'D#1', name: 'Cyber Closed Hat', color: '#F1C40F', mode: 'sample',      url: `${DRUM_SAMPLES_BASE}4OP-FM/hihat.mp3`, baseDecay: 0.16 },
            { slot: 4, midi: 28, note: 'E1',  name: 'Metallic Open Hat',color: '#2ECC71', mode: 'synth_metal', baseFreq: 320, baseDecay: 0.55 },
            { slot: 5, midi: 29, note: 'F1',  name: 'Laser Zap',        color: '#1ABC9C', mode: 'synth_zap',   baseFreq: 180, baseDecay: 0.32 },
            { slot: 6, midi: 30, note: 'F#1', name: 'FM Tom Low',       color: '#3498DB', mode: 'sample',      url: `${DRUM_SAMPLES_BASE}4OP-FM/tom1.mp3`,  baseDecay: 0.55 },
            { slot: 7, midi: 31, note: 'G1',  name: 'FM Synth Chord',   color: '#9B59B6', mode: 'sample',      url: `${DRUM_SAMPLES_BASE}4OP-FM/tom3.mp3`,  baseDecay: 0.85 }
        ]
    }
};

class InstrumentEngine {
    constructor(editor) {
        this.editor = editor;
        this.rawArrayBuffers = new Map();   // url -> ArrayBuffer (временный буфер до декодирования, затем сразу очищается!)
        this.sampleBuffers = new Map();     // url -> Tone.ToneAudioBuffer
        this.pianoBuffers = {};             // noteKey -> Tone.ToneAudioBuffer
        this.pianoBuffersReady = false;
        this.loadingPromises = new Map();
        this.trackAudioNodes = new Map();
        this.activePopupEl = null;
        this._audioInitialized = false;

        this.preloadPianoBuffers();
        this.bindGlobalPopupDismiss();
        this.bindGlobalAudioUnlock();
    }

    ensureAudioEngineReady() {
        if (this._audioInitialized) return;
        this._audioInitialized = true;
        this.initMasterBus();
    }

    initMasterBus() {
        this.masterComp = new Tone.Compressor({
            threshold: -6,
            ratio: 4,
            attack: 0.005,
            release: 0.15
        });
        this.masterLimiter = new Tone.Limiter(-1.5).toDestination();
        this.masterComp.connect(this.masterLimiter);

        this.sharedReverbBus = new Tone.Reverb({
            decay: 1.9,
            wet: 1.0
        }).connect(this.masterComp);

        this.sharedDelayBus = new Tone.FeedbackDelay({
            delayTime: '8n.',
            feedback: 0.36,
            wet: 1.0
        });
        this.sharedDelayBus.connect(this.masterComp);

        this.delayToRevGain = new Tone.Gain(0.22).connect(this.sharedReverbBus);
        this.sharedDelayBus.connect(this.delayToRevGain);

        this.sharedPadEchoBus = new Tone.FeedbackDelay({
            delayTime: '8n',
            feedback: 0.4,
            wet: 1.0
        }).connect(this.masterComp);
    }

    preloadPianoBuffers() {
        const tasks = Object.entries(PIANO_SAMPLE_URLS).map(([noteKey, fileName]) => {
            const fullUrl = PIANO_SAMPLES_BASE + fileName;
            return this.loadSampleBuffer(fullUrl).then(buf => {
                if (buf) this.pianoBuffers[noteKey] = buf;
            });
        });

        Promise.allSettled(tasks).then(() => {
            if (Object.keys(this.pianoBuffers).length > 0) {
                this.pianoBuffersReady = true;
            }
            console.log('[InstrumentEngine] Сэмплы рояля скачаны и готовы.');
        });
    }

    _populateSamplerWithCachedPiano(chain) {
        if (!chain || !chain.pianoSampler) return;
        let added = 0;
        Object.entries(this.pianoBuffers).forEach(([noteKey, toneBuf]) => {
            if (toneBuf && toneBuf.loaded) {
                chain.pianoSampler.add(noteKey, toneBuf);
                added++;
            }
        });
        if (added > 0) chain.samplerReady = true;
    }

    /**
     * Сразу при первом жесте пользователя: запускаем контекст, декодируем все буферы
     * и заранее прогреваем цепочки существующих дорожек ВНЕ коллбэка scheduleRepeat (никаких Debug.ts:95!)
     */
    bindGlobalAudioUnlock() {
        const unlockHandler = () => {
            Tone.start().then(async () => {
                this.ensureAudioEngineReady();
                await this.decodeAllPendingBuffers();
                Object.keys(this.editor.tracks || {}).forEach(tid => {
                    this.getOrCreateTrackChain(tid);
                });
                this.startAllTrackModulators();
            }).catch(() => {});
        };
        window.addEventListener('mousedown', unlockHandler, { once: true });
        window.addEventListener('keydown', unlockHandler, { once: true });
    }

    startAllTrackModulators(schedTime) {
        if (Tone.context.state !== 'running') return;
        this.trackAudioNodes.forEach(chain => {
            if (chain && typeof chain.syncModulators === 'function') {
                chain.syncModulators(schedTime);
            }
        });
    }

    // --- ОСВОБОЖДЕНИЕ ПАМЯТИ И WEBAUDIO-УЗЛОВ ПРИ УДАЛЕНИИ ТРЕКОВ / СМЕНЕ ПРОЕКТА ---

    _disposeDrumPool(chain) {
        if (!chain || !chain.drumSynthPool) return;
        Object.values(chain.drumSynthPool).forEach(synth => {
            try { if (synth) synth.dispose(); } catch (e) {}
        });
        chain.drumSynthPool = null;
    }

    _disposePianoSampler(chain) {
        if (!chain || !chain.pianoSampler) return;
        try { chain.pianoSampler.dispose(); } catch (e) {}
        chain.pianoSampler = null;
        chain.samplerReady = false;
    }

    /**
     * Полностью уничтожает аудио-цепочку конкретной дорожки и освобождает все её LFO, эффекты и синтезаторы из ОЗУ
     */
    disposeTrackChain(trackId) {
        const chain = this.trackAudioNodes.get(trackId);
        if (!chain) return;

        this._disposePianoSampler(chain);
        this._disposeDrumPool(chain);

        if (chain.nodes) {
            Object.values(chain.nodes).forEach(node => {
                if (!node) return;
                try { if (typeof node.stop === 'function' && node.state === 'started') node.stop(); } catch (e) {}
                try { if (typeof node.dispose === 'function') node.dispose(); } catch (e) {}
            });
            chain.nodes = {};
        }

        ['input', 'postFxBus', 'dryGain', 'reverbSend', 'delaySend'].forEach(key => {
            if (chain[key]) {
                try { chain[key].dispose(); } catch (e) {}
                chain[key] = null;
            }
        });
		
		if (window.synthPlugin) window.synthPlugin.disposeTrackRuntime(trackId);
        this.trackAudioNodes.delete(trackId);
    }

    /**
     * Удаляет цепочки всех дорожек (при полной очистке проекта или перед загрузкой нового файла)
     */
    disposeAllTrackChains() {
        Array.from(this.trackAudioNodes.keys()).forEach(trackId => {
            this.disposeTrackChain(trackId);
        });
    }

    /**
     * Оставляет в памяти только цепочки реально существующих дорожек в editor.tracks
     */
    pruneOrphanedTrackChains() {
        const activeIds = new Set(Object.keys(this.editor.tracks || {}));
        Array.from(this.trackAudioNodes.keys()).forEach(trackId => {
            if (!activeIds.has(trackId)) {
                this.disposeTrackChain(trackId);
            }
        });
    }

    // --- КОНФИГУРАЦИЯ ДОРОЖКИ ---

    ensureTrackMeta(trackId) {
        if (!this.editor.instrumentTypes[trackId]) {
            this.editor.instrumentTypes[trackId] = { name: 'Track', color: 0x4A90E2 };
        }
        const inst = this.editor.instrumentTypes[trackId];

        if (!inst.timbre) inst.timbre = 'piano';
        if (inst.volume === undefined) inst.volume = 100;
        if (inst.muted === undefined) inst.muted = false;
        if (!inst.drumGridDiv) inst.drumGridDiv = 8;

        const defaultFx = {
            eqLow: 0,
            eqMid: 0,
            eqHigh: 0,
            compressor: 0,
            sidechain: 0,
            noiseGate: -100,
            saturation: 0,
            overdrive: 0,
            distortion: 0,
            bitcrusher: 0,
            chorus: 0,
            phaser: 0,
            tremolo: 0,
            vibrato: 0,
            reverbWet: 20,
            delayWet: 0
        };
        inst.fx = Object.assign({}, defaultFx, inst.fx || {});

        if (!inst.drumParams) {
            inst.drumParams = {};
        }
        const kit = DRUM_KITS_DEFINITION[inst.timbre];
        if (kit) {
            kit.pads.forEach(pad => {
                if (!inst.drumParams[pad.slot]) {
                    inst.drumParams[pad.slot] = {
                        pitch: 0,
                        decay: pad.baseDecay || 0.5,
                        echo: 0,
                        volume: 100,
                        muted: false,
                        solo: false
                    };
                }
            });
            this.preloadDrumKit(inst.timbre);
        }

        return inst;
    }

    isDrumTrack(trackId) {
        const inst = this.editor.instrumentTypes?.[trackId];
        if (!inst || !inst.timbre) return false;
        return !!DRUM_KITS_DEFINITION[inst.timbre];
    }

    getTimbreShortLabel(timbreId) {
        if (DRUM_KITS_DEFINITION[timbreId]) return '🥁 Drums';
        if (timbreId === 'audio') return '🌊 Audio';
		if (timbreId === 'synth') return '🌈 Synth';
        if (timbreId === 'sampler') return '🎛 Sampler';
        return '🎹 Piano';
    }

    getKitDefinition(timbreId) {
        return DRUM_KITS_DEFINITION[timbreId] || DRUM_KITS_DEFINITION['drums_rock'];
    }

    setTrackTimbre(trackId, newTimbreId) {
        const inst = this.ensureTrackMeta(trackId);
        inst.timbre = newTimbreId;

        if (DRUM_KITS_DEFINITION[newTimbreId]) {
            this.ensureTrackMeta(trackId);
            this.preloadDrumKit(newTimbreId).then(() => this.decodeAllPendingBuffers());
        }

        // Если аудио-цепочка уже создана — подгружаем нужный генератор звука и выгружаем лишний из ОЗУ
        const existingChain = this.trackAudioNodes.get(trackId);
        if (existingChain) {
            this._syncChainGeneratorsForTimbre(trackId, existingChain);
        }

        const card = document.querySelector(`.inst-item[data-type="${trackId}"]`);
        if (card) {
            const timbreBtn = card.querySelector('.inst-timbre-btn');
            if (timbreBtn) timbreBtn.textContent = this.getTimbreShortLabel(newTimbreId);

            const drumOpenBtn = card.querySelector('.inst-open-drums-btn');
            if (drumOpenBtn) {
                drumOpenBtn.style.display = this.isDrumTrack(trackId) ? 'inline-flex' : 'none';
            }
        }

        if (window.drumMachine && window.drumMachine.isOpen && window.drumMachine.activeTrackId === trackId) {
            window.drumMachine.render();
        }
    }

    // --- МАТЕМАТИЧЕСКИЕ КРИВЫЕ ---

    _makeSaturationCurve(amount = 0) {
        const n = 512;
        const curve = new Float32Array(n);
        const k = amount * 28;
        for (let i = 0; i < n; i++) {
            const x = (i * 2) / n - 1;
            curve[i] = k === 0 ? x : ((1 + k) * x) / (1 + k * Math.abs(x));
        }
        return curve;
    }

    _makeBitcrusherCurve(bits = 8) {
        const n = 2048;
        const curve = new Float32Array(n);
        const steps = Math.pow(2, Math.max(2, bits));
        for (let i = 0; i < n; i++) {
            const x = (i * 2) / n - 1;
            curve[i] = Math.round(x * (steps / 2)) / (steps / 2);
        }
        return curve;
    }

    _makeNoiseGateCurve(thresholdDb = -100) {
        const n = 1024;
        const curve = new Float32Array(n);
        if (thresholdDb <= -95) {
            for (let i = 0; i < n; i++) curve[i] = (i * 2) / n - 1;
            return curve;
        }
        const threshLin = Math.pow(10, thresholdDb / 20);
        for (let i = 0; i < n; i++) {
            const x = (i * 2) / n - 1;
            const absX = Math.abs(x);
            curve[i] = absX < threshLin ? x * Math.pow(absX / Math.max(0.0001, threshLin), 3) : x;
        }
        return curve;
    }

    // --- ЛЕНИВАЯ ИНИЦИАЛИЗАЦИЯ СИНТЕЗАТОРОВ СТРОГО ПОД ТЕМБР ДОРОЖКИ ---

    _syncChainGeneratorsForTimbre(trackId, chainObj) {
        if (!chainObj || !chainObj.input) return;
        const inst = this.ensureTrackMeta(trackId);
        const isDrum = this.isDrumTrack(trackId);
        const isPiano = (!isDrum && inst.timbre !== 'audio' && inst.timbre !== 'sampler' && inst.timbre !== 'synth');

        if (isPiano) {
            // Для Piano освобождаем пул барабанных синтов (если был) и создаем сэмплер рояля
            this._disposeDrumPool(chainObj);
            if (!chainObj.pianoSampler) {
                if (this.pianoBuffersReady) {
                    chainObj.pianoSampler = new Tone.Sampler().connect(chainObj.input);
                    this._populateSamplerWithCachedPiano(chainObj);
                } else {
                    chainObj.pianoSampler = new Tone.Sampler({
                        urls: PIANO_SAMPLE_URLS,
                        baseUrl: PIANO_SAMPLES_BASE,
                        onload: () => { chainObj.samplerReady = true; }
                    }).connect(chainObj.input);
                }
            } else if (!chainObj.samplerReady && this.pianoBuffersReady) {
                this._populateSamplerWithCachedPiano(chainObj);
            }
        } else if (isDrum) {
            // Для Drums освобождаем рояль и лениво создаем пул синтезаторов только для тех режимов, которые реально нужны
            this._disposePianoSampler(chainObj);
            if (!chainObj.drumSynthPool) {
                chainObj.drumSynthPool = {
                    kick808: new Tone.MembraneSynth({ pitchDecay: 0.08, octaves: 5.5, oscillator: { type: 'sine' } }).connect(chainObj.input),
                    kickFm:  new Tone.MembraneSynth({ pitchDecay: 0.04, octaves: 6.5, oscillator: { type: 'sine' } }).connect(chainObj.input),
                    zap:     new Tone.MembraneSynth({ pitchDecay: 0.18, octaves: 8, oscillator: { type: 'triangle' } }).connect(chainObj.input),
                    noise:   new Tone.NoiseSynth({ noise: { type: 'white' } }).connect(chainObj.input),
                    metal:   new Tone.MetalSynth({ harmonicity: 3.1, modulationIndex: 24, resonance: 3500, octaves: 1.2 }).connect(chainObj.input),
                    bell:    new Tone.MetalSynth({ harmonicity: 5.1, modulationIndex: 12, resonance: 3500, octaves: 1.2 }).connect(chainObj.input),
                    wood:    new Tone.Synth({ oscillator: { type: 'sine' } }).connect(chainObj.input)
                };
            }
        } else {
            // Для Audio и Sampler (нативные WebAudio BufferSource) не тратим ОЗУ ни на рояль, ни на драм-синты!
            this._disposePianoSampler(chainObj);
            this._disposeDrumPool(chainObj);
        }
    }

    // --- ЛЕНИВАЯ ЦЕПОЧКА ДОРОЖКИ (SMART DYNAMIC BYPASS) ---

    getOrCreateTrackChain(trackId, schedTime) {
        this.ensureAudioEngineReady();
        this.ensureTrackMeta(trackId);

        if (!this.trackAudioNodes.has(trackId)) {
            const inputGain = new Tone.Gain(0.85);
            const postFxBus = new Tone.Gain(1.0);

            const dryGain = new Tone.Gain(0.85).connect(this.masterComp);
            const reverbSend = new Tone.Gain(0.2).connect(this.sharedReverbBus);
            const delaySend = new Tone.Gain(0.0).connect(this.sharedDelayBus);

            postFxBus.connect(dryGain);
            postFxBus.connect(reverbSend);
            postFxBus.connect(delaySend);

            const chainObj = {
                input: inputGain,
                postFxBus,
                dryGain,
                reverbSend,
                delaySend,
                pianoSampler: null,
                samplerReady: false,
                drumSynthPool: null,
                nodes: {},
                activeSignature: '',
                syncModulators: (tArg) => {
                    if (Tone.context.state !== 'running') return;
                    const n = chainObj.nodes;
                    const startAt = tArg !== undefined ? tArg : Tone.now();
                    try {
                        if (n.chorus && n.chorus.state !== 'started') n.chorus.start(startAt);
                        if (n.tremolo && n.tremolo.state !== 'started') n.tremolo.start(startAt);
                        if (n.sidechainLfo && n.sidechainLfo.state !== 'started') n.sidechainLfo.start(startAt);
                    } catch (e) {}
                }
            };

            this._syncChainGeneratorsForTimbre(trackId, chainObj);

            this.trackAudioNodes.set(trackId, chainObj);
            this.applyTrackFxSettings(trackId, schedTime);
        }

        return this.trackAudioNodes.get(trackId);
    }

    applyTrackFxSettings(trackId, schedTime) {
        const inst = this.ensureTrackMeta(trackId);
        const chain = this.trackAudioNodes.get(trackId) || this.getOrCreateTrackChain(trackId, schedTime);
        if (!chain) return;

        const fx = inst.fx;
        const n = chain.nodes;

        const useGate = (fx.noiseGate !== undefined && fx.noiseGate > -95);
        const useEq = (Math.abs(fx.eqLow || 0) > 0.1 || Math.abs(fx.eqMid || 0) > 0.1 || Math.abs(fx.eqHigh || 0) > 0.1);
        const useComp = (fx.compressor || 0) > 0;
        const useSat = (fx.saturation || 0) > 0;
        const useOd = (fx.overdrive || 0) > 0;
        const useDist = (fx.distortion || 0) > 0;
        const useCrush = (fx.bitcrusher || 0) > 0;
        const useChorus = (fx.chorus || 0) > 0;
        const usePhaser = (fx.phaser || 0) > 0;
        const useTremolo = (fx.tremolo || 0) > 0;
        const useVibrato = (fx.vibrato || 0) > 0;
        const useSidechain = (fx.sidechain || 0) > 0;

        if (useGate) {
            if (!n.gate) n.gate = new Tone.WaveShaper(this._makeNoiseGateCurve(fx.noiseGate), 1024);
            else n.gate.curve = this._makeNoiseGateCurve(fx.noiseGate);
        }
        if (useEq) {
            if (!n.eq) n.eq = new Tone.EQ3();
            n.eq.low.value = fx.eqLow || 0;
            n.eq.mid.value = fx.eqMid || 0;
            n.eq.high.value = fx.eqHigh || 0;
        }
        if (useComp) {
            if (!n.comp) n.comp = new Tone.Compressor();
            const cAmt = fx.compressor / 100;
            n.comp.threshold.value = -8 - cAmt * 30;
            n.comp.ratio.value = 1 + cAmt * 10;
        }
        if (useSat) {
            if (!n.saturator) n.saturator = new Tone.WaveShaper(this._makeSaturationCurve(fx.saturation / 100), 512);
            else n.saturator.curve = this._makeSaturationCurve(fx.saturation / 100);
        }
        if (useOd) {
            if (!n.overdrive) n.overdrive = new Tone.Chebyshev(2);
            const odAmt = fx.overdrive / 100;
            n.overdrive.order = Math.max(2, Math.round(2 + odAmt * 6));
            n.overdrive.wet.value = odAmt * 0.7;
        }
        if (useDist) {
            if (!n.dist) n.dist = new Tone.Distortion();
            const dAmt = fx.distortion / 100;
            n.dist.distortion = 0.2 + dAmt * 0.7;
            n.dist.wet.value = dAmt;
        }
        if (useCrush) {
            if (!n.crushIn) {
                n.crushIn = new Tone.Gain(1);
                n.crushDry = new Tone.Gain(1);
                n.crushWet = new Tone.Gain(0);
                n.bitCrusher = new Tone.WaveShaper(this._makeBitcrusherCurve(4), 2048);
                n.crushOut = new Tone.Gain(1);
                n.crushIn.connect(n.crushDry);
                n.crushIn.connect(n.bitCrusher);
                n.bitCrusher.connect(n.crushWet);
                n.crushDry.connect(n.crushOut);
                n.crushWet.connect(n.crushOut);
            }
            const crushAmt = fx.bitcrusher / 100;
            const bits = Math.max(2, Math.round(8 - crushAmt * 6));
            n.bitCrusher.curve = this._makeBitcrusherCurve(bits);
            n.crushDry.gain.value = 1 - crushAmt * 0.85;
            n.crushWet.gain.value = crushAmt;
        }
        if (useChorus) {
            if (!n.chorus) n.chorus = new Tone.Chorus(3.5, 2.5, 0.7);
            n.chorus.wet.value = fx.chorus / 100;
        }
        if (usePhaser) {
            if (!n.phaser) n.phaser = new Tone.Phaser({ frequency: 1.2, octaves: 3, baseFrequency: 350 });
            n.phaser.wet.value = fx.phaser / 100;
        }
        if (useTremolo) {
            if (!n.tremolo) n.tremolo = new Tone.Tremolo(6, 0);
            n.tremolo.depth.value = fx.tremolo / 100;
            n.tremolo.wet.value = 1;
        }
        if (useVibrato) {
            if (!n.vibrato) n.vibrato = new Tone.Vibrato(5.5, 0);
            n.vibrato.depth.value = (fx.vibrato / 100) * 0.7;
            n.vibrato.wet.value = 1;
        }
        if (useSidechain) {
            if (!n.sidechainGain) {
                n.sidechainGain = new Tone.Gain(1.0);
                n.sidechainLfo = new Tone.LFO({ frequency: '4n', type: 'sawtooth', min: 1.0, max: 1.0 });
                n.sidechainLfo.connect(n.sidechainGain.gain);
            }
            const scAmt = fx.sidechain / 100;
            n.sidechainLfo.min = Math.max(0.08, 1.0 - scAmt * 0.9);
            n.sidechainLfo.max = 1.0;
        }

        const revAmt = Math.max(0, Math.min(1, (fx.reverbWet ?? 20) / 100));
        const delAmt = Math.max(0, Math.min(0.9, (fx.delayWet || 0) / 100));
        chain.reverbSend.gain.value = revAmt * 0.75;
        chain.delaySend.gain.value = delAmt * 0.8;
        chain.dryGain.gain.value = Math.max(0.35, 1.0 - revAmt * 0.35);

        const sig = [
            useGate, useEq, useComp, useSat, useOd, useDist,
            useCrush, useChorus, usePhaser, useTremolo, useVibrato, useSidechain
        ].map(Boolean).join('|');

        if (sig !== chain.activeSignature) {
            chain.activeSignature = sig;

            chain.input.disconnect();
            ['gate', 'eq', 'comp', 'saturator', 'overdrive', 'dist', 'crushOut', 'chorus', 'phaser', 'tremolo', 'vibrato', 'sidechainGain'].forEach(k => {
                if (n[k]) {
                    try { n[k].disconnect(); } catch (e) {}
                }
            });

            const stages = [];
            if (useGate) stages.push({ in: n.gate, out: n.gate });
            if (useEq) stages.push({ in: n.eq, out: n.eq });
            if (useComp) stages.push({ in: n.comp, out: n.comp });
            if (useSat) stages.push({ in: n.saturator, out: n.saturator });
            if (useOd) stages.push({ in: n.overdrive, out: n.overdrive });
            if (useDist) stages.push({ in: n.dist, out: n.dist });
            if (useCrush) stages.push({ in: n.crushIn, out: n.crushOut });
            if (useChorus) stages.push({ in: n.chorus, out: n.chorus });
            if (usePhaser) stages.push({ in: n.phaser, out: n.phaser });
            if (useTremolo) stages.push({ in: n.tremolo, out: n.tremolo });
            if (useVibrato) stages.push({ in: n.vibrato, out: n.vibrato });
            if (useSidechain) stages.push({ in: n.sidechainGain, out: n.sidechainGain });

            if (stages.length === 0) {
                chain.input.connect(chain.postFxBus);
            } else {
                chain.input.connect(stages[0].in);
                for (let i = 0; i < stages.length - 1; i++) {
                    stages[i].out.connect(stages[i + 1].in);
                }
                stages[stages.length - 1].out.connect(chain.postFxBus);
            }
        }

        chain.syncModulators(schedTime);
    }

    // --- ТИХАЯ ЗАГРУЗКА СЭМПЛОВ С НЕМЕДЛЕННОЙ ОЧИСТКОЙ СЫРОГО БУФЕРА ИЗ ОЗУ ---

    preloadDrumKit(kitId) {
        const kit = DRUM_KITS_DEFINITION[kitId];
        if (!kit) return Promise.resolve();

        const promises = kit.pads
            .filter(p => p.mode === 'sample' && p.url)
            .map(p => this.loadSampleBuffer(p.url));

        return Promise.allSettled(promises);
    }

    loadSampleBuffer(url) {
        if (this.sampleBuffers.has(url)) {
            return Promise.resolve(this.sampleBuffers.get(url));
        }
        if (this.loadingPromises.has(url)) {
            return this.loadingPromises.get(url);
        }

        const promise = fetch(url)
            .then(res => {
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                return res.arrayBuffer();
            })
            .then(async (arrayBuf) => {
                if (Tone.context.state === 'running') {
                    const decoded = await Tone.context.rawContext.decodeAudioData(arrayBuf);
                    const toneBuf = new Tone.ToneAudioBuffer(decoded);
                    this.sampleBuffers.set(url, toneBuf);
                    // Не храним дубликат сырого MP3 в ОЗУ после декодирования!
                    this.rawArrayBuffers.delete(url);
                    return toneBuf;
                }
                // Откладываем декодирование до первого клика пользователя
                this.rawArrayBuffers.set(url, arrayBuf);
                return null;
            })
            .catch(err => {
                console.warn('[InstrumentEngine] Не удалось загрузить сэмпл:', url, err);
                this.loadingPromises.delete(url);
                return null;
            });

        this.loadingPromises.set(url, promise);
        return promise;
    }

    async decodeAllPendingBuffers() {
        if (Tone.context.state !== 'running') return;
        const rawCtx = Tone.context.rawContext;
        const tasks = [];

        for (const [url, rawBuf] of this.rawArrayBuffers.entries()) {
            if (!this.sampleBuffers.has(url)) {
                tasks.push(
                    rawCtx.decodeAudioData(rawBuf).then(decoded => {
                        const toneBuf = new Tone.ToneAudioBuffer(decoded);
                        this.sampleBuffers.set(url, toneBuf);
                        // Освобождаем сырой ArrayBuffer из оперативной памяти сразу после распаковки!
                        this.rawArrayBuffers.delete(url);
                    }).catch(() => {
                        this.rawArrayBuffers.delete(url);
                    })
                );
            } else {
                this.rawArrayBuffers.delete(url);
            }
        }

        await Promise.allSettled(tasks);

        Object.entries(PIANO_SAMPLE_URLS).forEach(([noteKey, fileName]) => {
            const buf = this.sampleBuffers.get(PIANO_SAMPLES_BASE + fileName);
            if (buf) this.pianoBuffers[noteKey] = buf;
        });

        if (Object.keys(this.pianoBuffers).length > 0) {
            this.pianoBuffersReady = true;
            this.trackAudioNodes.forEach((chain, trackId) => {
                if (chain && !chain.samplerReady) {
                    this._syncChainGeneratorsForTimbre(trackId, chain);
                }
            });
        }
    }

    // --- СВЕРХБЫСТРОЕ ВОСПРОИЗВЕДЕНИЕ С ТОЧНЫМ ВРЕМЕНЕМ ---

    triggerTrackNote(trackId, midiPitch, durationSec, time, normalizedVelocity = 0.8) {
        const chain = this.getOrCreateTrackChain(trackId, time);
        chain.syncModulators(time);

        if (this.isDrumTrack(trackId)) {
            this.triggerDrumPadByMidi(trackId, midiPitch, time, normalizedVelocity, chain);
            return;
        }

        const instMeta = this.editor.instrumentTypes[trackId];
        if (instMeta?.timbre === 'audio') return; // Клипы Audio запускаются своим потоком по Play
        if (instMeta?.timbre === 'sampler' && window.audioSampleManager) {
            window.audioSampleManager.triggerChromaticallyOnSamplerTrack(trackId, midiPitch, durationSec, time, normalizedVelocity, chain);
            return;
        }

        if (!chain.pianoSampler) {
            this._syncChainGeneratorsForTimbre(trackId, chain);
        } else if (!chain.samplerReady && this.pianoBuffersReady) {
            this._populateSamplerWithCachedPiano(chain);
        }

        if (chain.pianoSampler && (chain.samplerReady || chain.pianoSampler.loaded)) {
            const noteName = Tone.Frequency(midiPitch, 'midi').toNote();
            const safeTime = time !== undefined ? time : Tone.now();
            const clampedVel = Math.max(0.02, Math.min(1.5, normalizedVelocity));

            const targetGain = clampedVel > 1.0 ? (0.85 * clampedVel) : 0.85;
            chain.input.gain.setValueAtTime(targetGain, safeTime);
            chain.pianoSampler.triggerAttackRelease(noteName, durationSec || 0.25, safeTime, Math.min(1, clampedVel));
        }
		
		if (instMeta?.timbre === 'synth' && window.synthPlugin) {
            window.synthPlugin.triggerTrackNote(trackId, midiPitch, durationSec, time, normalizedVelocity);
            return;
        }
    }

    triggerDrumPadByMidi(trackId, midiPitch, time, velocity = 0.85, chain = null) {
        const inst = this.ensureTrackMeta(trackId);
        const kit = this.getKitDefinition(inst.timbre);
        if (!kit) return;

        let slot = midiPitch - DRUM_BASE_MIDI;
        if (slot < 0 || slot >= kit.pads.length) {
            slot = ((slot % kit.pads.length) + kit.pads.length) % kit.pads.length;
        }

        const padDef = kit.pads[slot];
        if (!padDef) return;

        const padParams = inst.drumParams[slot] || {
            pitch: 0,
            decay: padDef.baseDecay || 0.5,
            echo: 0,
            volume: 100,
            muted: false,
            solo: false
        };

        const anySolo = Object.values(inst.drumParams).some(p => p && p.solo);
        if (anySolo && !padParams.solo) return;
        if (!anySolo && padParams.muted) return;

        const targetChain = chain || this.getOrCreateTrackChain(trackId, time);
        targetChain.syncModulators(time);

        const rawCtx = Tone.context.rawContext;
        const now = time !== undefined ? time : Tone.now();
        const padGainVal = Math.max(0, Math.min(1.6, velocity * ((padParams.volume ?? 100) / 100) * 0.85));
        if (padGainVal <= 0.001) return;

        const pitchSemi = parseFloat(padParams.pitch) || 0;
        const decaySec = Math.max(0.04, Math.min(2.2, parseFloat(padParams.decay) || padDef.baseDecay || 0.5));
        const echoSend = Math.max(0, Math.min(1, (parseFloat(padParams.echo) || 0) / 100));

        if (padDef.mode === 'sample' && padDef.url) {
            const toneBuf = this.sampleBuffers.get(padDef.url);
            const audioBuffer = toneBuf && toneBuf.loaded ? toneBuf.get() : null;

            if (audioBuffer && rawCtx) {
                const src = rawCtx.createBufferSource();
                src.buffer = audioBuffer;
                src.playbackRate.setValueAtTime((padDef.rateOffset || 1.0) * Math.pow(2, pitchSemi / 12), now);

                const envGain = rawCtx.createGain();
                envGain.gain.setValueAtTime(padGainVal, now);
                envGain.gain.exponentialRampToValueAtTime(0.0008, now + decaySec);

                src.connect(envGain);
                Tone.connect(envGain, targetChain.input);

                let echoNode = null;
                if (echoSend > 0.02) {
                    echoNode = rawCtx.createGain();
                    echoNode.gain.value = echoSend * 0.6;
                    envGain.connect(echoNode);
                    Tone.connect(echoNode, this.sharedPadEchoBus);
                }

                src.onended = () => {
                    try {
                        src.disconnect();
                        envGain.disconnect();
                        if (echoNode) echoNode.disconnect();
                    } catch (e) {}
                };

                src.start(now);
                src.stop(now + decaySec + 0.03);
                return;
            } else {
                this.loadSampleBuffer(padDef.url).then(() => this.decodeAllPendingBuffers());
            }
        }

        if (!targetChain.drumSynthPool) {
            this._syncChainGeneratorsForTimbre(trackId, targetChain);
        }
        const pool = targetChain.drumSynthPool;
        if (!pool) return;

        const freqMult = Math.pow(2, pitchSemi / 12);
        const baseFreq = (padDef.baseFreq || 60) * freqMult;
        const velClamped = Math.min(1, padGainVal);

        try {
            if (padDef.mode === 'synth_808') {
                pool.kick808.envelope.decay = decaySec;
                pool.kick808.triggerAttackRelease(baseFreq, decaySec, now, velClamped);
            } else if (padDef.mode === 'synth_kick' || padDef.mode === 'sample') {
                pool.kickFm.envelope.decay = decaySec;
                pool.kickFm.triggerAttackRelease(baseFreq, decaySec, now, velClamped);
            } else if (padDef.mode === 'synth_zap') {
                pool.zap.envelope.decay = decaySec;
                pool.zap.triggerAttackRelease(baseFreq * 1.5, decaySec, now, velClamped);
            } else if (padDef.mode === 'synth_noise') {
                pool.noise.envelope.decay = decaySec;
                pool.noise.triggerAttackRelease(decaySec, now, velClamped * 0.7);
            } else if (padDef.mode === 'synth_metal') {
                pool.metal.envelope.decay = decaySec;
                pool.metal.triggerAttackRelease(baseFreq, decaySec, now, velClamped * 0.6);
            } else if (padDef.mode === 'synth_bell') {
                pool.bell.envelope.decay = decaySec;
                pool.bell.triggerAttackRelease(baseFreq, decaySec, now, velClamped * 0.6);
            } else {
                pool.wood.envelope.decay = decaySec;
                pool.wood.triggerAttackRelease(baseFreq, decaySec, now, velClamped);
            }
        } catch (e) {}
    }

    // --- МЕНЮ "ТЕМБР" И "ЭФФЕКТ" ---

    bindGlobalPopupDismiss() {
        window.addEventListener('mousedown', (e) => {
            if (this.activePopupEl && !this.activePopupEl.contains(e.target)) {
                this.closeActivePopup();
            }
        });
    }

    closeActivePopup() {
        if (this.activePopupEl) {
            this.activePopupEl.remove();
            this.activePopupEl = null;
        }
    }

    openTimbrePopup(trackId, anchorEl) {
        this.closeActivePopup();
        const inst = this.ensureTrackMeta(trackId);
        const isDrum = this.isDrumTrack(trackId);
        const curCat = isDrum ? 'drums' : (inst.timbre || 'piano');

        const popup = document.createElement('div');
        popup.className = 'inst-floating-popup';

        popup.innerHTML = `
            <div class="inst-popup-title">Выбор инструмента</div>
            <div class="inst-popup-option ${curCat === 'piano' ? 'active' : ''}" data-category="piano">
                <span>🎹 Piano (Фортепиано)</span>
                ${curCat === 'piano' ? '<span>✔</span>' : ''}
            </div>
            <div class="inst-popup-option ${curCat === 'drums' ? 'active' : ''}" data-category="drums">
                <span>🥁 Drums (Драм-машина)</span>
                ${curCat === 'drums' ? '<span>✔</span>' : ''}
            </div>
			<div class="inst-popup-option ${curCat === 'synth' ? 'active' : ''}" data-category="synth">
                <span>🌈 Synth Lab (Синтезатор звука)</span>
                ${curCat === 'synth' ? '<span>✔</span>' : ''}
            </div>
            <div class="inst-popup-option ${curCat === 'audio' ? 'active' : ''}" data-category="audio">
                <span>🌊 Audio (Аудиофайл MP3/WAV)</span>
                ${curCat === 'audio' ? '<span>✔</span>' : ''}
            </div>
            <div class="inst-popup-option ${curCat === 'sampler' ? 'active' : ''}" data-category="sampler">
                <span>🎛 Sampler (Сэмплер по нотам)</span>
                ${curCat === 'sampler' ? '<span>✔</span>' : ''}
            </div>
            ${isDrum ? `
                <div class="inst-popup-divider"></div>
                <button type="button" class="inst-popup-drum-btn" id="popup-open-drum-seq">🥁 Открыть секвенсор ударных</button>
            ` : ''}
			${curCat === 'synth' ? `
                <div class="inst-popup-divider"></div>
                <button type="button" class="inst-popup-drum-btn" id="popup-open-synth-lab">🌊 Открыть окно синтезатора</button>
            ` : ''}
            ${(curCat === 'audio' || curCat === 'sampler') ? `
                <div class="inst-popup-divider"></div>
                <button type="button" class="inst-popup-drum-btn" id="popup-load-audio-file">📂 Загрузить аудиофайл (MP3/WAV)</button>
            ` : ''}
        `;

        document.body.appendChild(popup);
        this.positionPopupNear(popup, anchorEl);
        this.activePopupEl = popup;

        popup.querySelectorAll('.inst-popup-option').forEach(opt => {
            opt.onclick = async (e) => {
                e.stopPropagation();
                await Tone.start();
                this.ensureAudioEngineReady();
                await this.decodeAllPendingBuffers();
                this.startAllTrackModulators();

                const category = opt.dataset.category;
                this.closeActivePopup();

                if (category === 'piano') {
                    this.setTrackTimbre(trackId, 'piano');
                } else if (category === 'drums') {
                    const targetDrumKit = isDrum ? inst.timbre : (inst.lastDrumKit || 'drums_rock');
                    inst.lastDrumKit = targetDrumKit;
                    this.setTrackTimbre(trackId, targetDrumKit);
                    window.drumMachine?.openForTrack(trackId);
				} else if (category === 'synth') {
                    this.setTrackTimbre(trackId, 'synth');
                    window.synthPlugin?.openForTrack(trackId);
                } else if (category === 'audio') {
                    this.setTrackTimbre(trackId, 'audio');
                    // Автоматически открываем проводник для загрузки MP3/WAV
                    window.audioSampleManager?.promptAudioFileForTrack(trackId, 'audio');
                } else if (category === 'sampler') {
                    this.setTrackTimbre(trackId, 'sampler');
                    if (!inst.samplerSourceId) {
                        window.audioSampleManager?.promptAudioFileForTrack(trackId, 'sampler');
                    }
                }
            };
        });

        popup.querySelector('#popup-open-drum-seq')?.addEventListener('click', (e) => {
            e.stopPropagation();
            this.closeActivePopup();
            window.drumMachine?.openForTrack(trackId);
        });
		
		popup.querySelector('#popup-open-synth-lab')?.addEventListener('click', (e) => {
            e.stopPropagation();
            this.closeActivePopup();
            window.synthPlugin?.openForTrack(trackId);
        });

        popup.querySelector('#popup-load-audio-file')?.addEventListener('click', (e) => {
            e.stopPropagation();
            this.closeActivePopup();
            window.audioSampleManager?.promptAudioFileForTrack(trackId, curCat);
        });
    }

    openEffectsPopup(trackId, anchorEl) {
        this.closeActivePopup();
        const inst = this.ensureTrackMeta(trackId);
        const fx = inst.fx;

        const popup = document.createElement('div');
        popup.className = 'inst-floating-popup inst-fx-popup-wide';

        const renderRow = (label, key, min, max, step, val, unit = '%') => `
            <div class="inst-fx-row">
                <label title="${label}">${label}</label>
                <input type="range" min="${min}" max="${max}" step="${step}" value="${val}" data-fx="${key}" data-unit="${unit}">
                <span class="fx-val">${key === 'noiseGate' && val <= -95 ? 'Выкл' : `${val}${unit}`}</span>
            </div>
        `;

        popup.innerHTML = `
            <div class="inst-popup-header-bar">
                <span>🎛 Процессор эффектов: <strong>${inst.name}</strong></span>
                <button type="button" class="inst-fx-reset-inline">Сбросить всё</button>
            </div>

            <div class="inst-fx-columns">
                <div class="inst-fx-col">
                    <div class="inst-fx-group-title">Эквалайзер (EQ)</div>
                    ${renderRow('Low', 'eqLow', -12, 12, 0.5, fx.eqLow, ' дБ')}
                    ${renderRow('Mid', 'eqMid', -12, 12, 0.5, fx.eqMid, ' дБ')}
                    ${renderRow('High', 'eqHigh', -12, 12, 0.5, fx.eqHigh, ' дБ')}

                    <div class="inst-fx-group-title">Динамика и Кач</div>
                    ${renderRow('Compressor', 'compressor', 0, 100, 1, fx.compressor, '%')}
                    ${renderRow('Sidechain', 'sidechain', 0, 100, 1, fx.sidechain, '%')}
                    ${renderRow('Noise Gate', 'noiseGate', -100, -15, 1, fx.noiseGate, ' дБ')}

                    <div class="inst-fx-group-title">Характер и Перегруз</div>
                    ${renderRow('Saturation', 'saturation', 0, 100, 1, fx.saturation, '%')}
                    ${renderRow('Overdrive', 'overdrive', 0, 100, 1, fx.overdrive, '%')}
                    ${renderRow('Distortion', 'distortion', 0, 100, 1, fx.distortion, '%')}
                    ${renderRow('Bitcrusher', 'bitcrusher', 0, 100, 1, fx.bitcrusher, '%')}
                </div>

                <div class="inst-fx-col">
                    <div class="inst-fx-group-title">Модуляция</div>
                    ${renderRow('Chorus', 'chorus', 0, 100, 1, fx.chorus, '%')}
                    ${renderRow('Phaser', 'phaser', 0, 100, 1, fx.phaser, '%')}
                    ${renderRow('Tremolo', 'tremolo', 0, 100, 1, fx.tremolo, '%')}
                    ${renderRow('Vibrato', 'vibrato', 0, 100, 1, fx.vibrato, '%')}

                    <div class="inst-fx-group-title">Пространство и Эхо</div>
                    ${renderRow('Reverb', 'reverbWet', 0, 100, 1, fx.reverbWet, '%')}
                    ${renderRow('Delay / Echo', 'delayWet', 0, 85, 1, fx.delayWet, '%')}
                </div>
            </div>
        `;

        document.body.appendChild(popup);
        this.positionPopupNear(popup, anchorEl);
        this.activePopupEl = popup;

        popup.querySelectorAll('input[type="range"]').forEach(slider => {
            slider.oninput = async (e) => {
                if (Tone.context.state !== 'running') {
                    await Tone.start();
                }
                this.ensureAudioEngineReady();

                const key = e.target.dataset.fx;
                const unit = e.target.dataset.unit || '%';
                const val = parseFloat(e.target.value) || 0;
                inst.fx[key] = val;

                const valSpan = e.target.parentElement.querySelector('.fx-val');
                if (valSpan) {
                    valSpan.textContent = (key === 'noiseGate' && val <= -95) ? 'Выкл' : `${val}${unit}`;
                }

                this.applyTrackFxSettings(trackId);
            };
        });

        popup.querySelector('.inst-fx-reset-inline').onclick = async (e) => {
            e.stopPropagation();
            if (Tone.context.state !== 'running') {
                await Tone.start();
            }
            this.ensureAudioEngineReady();
            inst.fx = undefined;
            this.ensureTrackMeta(trackId);
            this.applyTrackFxSettings(trackId);
            this.openEffectsPopup(trackId, anchorEl);
        };
    }

    positionPopupNear(popupEl, anchorEl) {
        const rect = anchorEl.getBoundingClientRect();
        const popupW = popupEl.offsetWidth || 230;
        const popupH = popupEl.offsetHeight || 200;

        let left = rect.right + 8;
        let top = rect.top;

        if (left + popupW > window.innerWidth - 10) {
            left = Math.max(10, rect.left - popupW - 8);
        }
        if (top + popupH > window.innerHeight - 10) {
            top = Math.max(10, window.innerHeight - popupH - 12);
        }

        popupEl.style.left = `${left}px`;
        popupEl.style.top = `${top}px`;
    }

    // --- OFFLINE-РЕНДЕРИНГ ДЛЯ MP3 ---

    async renderProjectOffline(secondsPerSlot, bpm, renderDuration) {
        const trackKeys = Object.keys(this.editor.tracks || {});

        const preloadTasks = [];
        trackKeys.forEach(trackId => {
            const inst = this.ensureTrackMeta(trackId);
            if (!inst.muted && this.isDrumTrack(trackId)) {
                preloadTasks.push(this.preloadDrumKit(inst.timbre));
            }
        });
        await Promise.allSettled(preloadTasks);
        await this.decodeAllPendingBuffers();

        return await Tone.Offline(async ({ transport }) => {
            transport.bpm.value = bpm;

            const masterComp = new Tone.Compressor({ threshold: -6, ratio: 4, attack: 0.005, release: 0.15 });
            const masterLimiter = new Tone.Limiter(-1.5).toDestination();
            masterComp.connect(masterLimiter);

            const buildOfflineChain = (inst) => {
                const fx = inst.fx || {};

                const inputGain = new Tone.Gain(0.85);
                const gate = new Tone.WaveShaper(this._makeNoiseGateCurve(fx.noiseGate ?? -100), 1024);
                const eq = new Tone.EQ3({ low: fx.eqLow || 0, mid: fx.eqMid || 0, high: fx.eqHigh || 0 });

                const compAmt = (fx.compressor || 0) / 100;
                const comp = new Tone.Compressor({ threshold: -8 - compAmt * 30, ratio: 1 + compAmt * 10 });
                const saturator = new Tone.WaveShaper(this._makeSaturationCurve((fx.saturation || 0) / 100), 512);

                const odAmt = (fx.overdrive || 0) / 100;
                const overdriveNode = new Tone.Chebyshev(Math.max(2, Math.round(2 + odAmt * 6)));
                overdriveNode.wet.value = odAmt * 0.7;

                const distAmt = (fx.distortion || 0) / 100;
                const distNode = new Tone.Distortion({ distortion: 0.2 + distAmt * 0.7, wet: distAmt });

                const crushAmt = (fx.bitcrusher || 0) / 100;
                const bits = Math.max(2, Math.round(8 - crushAmt * 6));
                const crusherDry = new Tone.Gain(crushAmt > 0.01 ? (1 - crushAmt * 0.85) : 1);
                const crusherWet = new Tone.Gain(crushAmt > 0.01 ? crushAmt : 0);
                const bitCrusher = new Tone.WaveShaper(this._makeBitcrusherCurve(bits), 2048);
                const postCrusherSum = new Tone.Gain(1);

                const chorus = new Tone.Chorus(3.5, 2.5, 0.7).start(0);
                chorus.wet.value = Math.max(0, Math.min(1, (fx.chorus || 0) / 100));

                const phaser = new Tone.Phaser({ frequency: 1.2, octaves: 3, baseFrequency: 350 });
                phaser.wet.value = Math.max(0, Math.min(1, (fx.phaser || 0) / 100));

                const tremAmt = Math.max(0, Math.min(1, (fx.tremolo || 0) / 100));
                const tremolo = new Tone.Tremolo(6, tremAmt).start(0);
                tremolo.wet.value = tremAmt > 0 ? 1 : 0;

                const vibAmt = Math.max(0, Math.min(1, (fx.vibrato || 0) / 100));
                const vibrato = new Tone.Vibrato(5.5, vibAmt * 0.7);
                vibrato.wet.value = vibAmt > 0 ? 1 : 0;

                const scAmt = (fx.sidechain || 0) / 100;
                const sidechainGain = new Tone.Gain(1.0);
                if (scAmt > 0.01) {
                    const sidechainLfo = new Tone.LFO({
                        frequency: '4n',
                        type: 'sawtooth',
                        min: Math.max(0.08, 1.0 - scAmt * 0.9),
                        max: 1.0
                    }).start(0);
                    sidechainLfo.connect(sidechainGain.gain);
                }

                const delay = new Tone.FeedbackDelay({
                    delayTime: '8n.',
                    feedback: 0.36,
                    wet: Math.max(0, Math.min(0.9, (fx.delayWet || 0) / 100))
                });

                const reverb = new Tone.Reverb({
                    decay: 1.9,
                    wet: Math.max(0.001, Math.min(1, (fx.reverbWet ?? 20) / 100))
                });

                const padEchoBus = new Tone.FeedbackDelay({ delayTime: '8n', feedback: 0.4, wet: 1.0 });

                inputGain.connect(gate);
                gate.connect(eq);
                eq.connect(comp);
                comp.connect(saturator);
                saturator.connect(overdriveNode);
                overdriveNode.connect(distNode);

                distNode.connect(crusherDry);
                distNode.connect(bitCrusher);
                bitCrusher.connect(crusherWet);
                crusherDry.connect(postCrusherSum);
                crusherWet.connect(postCrusherSum);

                postCrusherSum.connect(chorus);
                chorus.connect(phaser);
                phaser.connect(tremolo);
                tremolo.connect(vibrato);
                vibrato.connect(sidechainGain);
                sidechainGain.connect(delay);
                delay.connect(reverb);
                reverb.connect(masterComp);

                padEchoBus.connect(reverb);

                return { input: inputGain, padEchoBus, reverb };
            };

            const rawOfflineCtx = Tone.getContext().rawContext;
            const cloneBufferForOffline = (srcBuf) => {
                if (!srcBuf) return null;
                const cloned = rawOfflineCtx.createBuffer(
                    srcBuf.numberOfChannels,
                    srcBuf.length,
                    srcBuf.sampleRate
                );
                for (let ch = 0; ch < srcBuf.numberOfChannels; ch++) {
                    cloned.copyToChannel(srcBuf.getChannelData(ch), ch);
                }
                return cloned;
            };

            const activeTracksSetup = [];
            const reverbReadyPromises = [];

            trackKeys.forEach(trackId => {
                if (trackId === 'harmony' && this.editor.harmonyManager && this.editor.harmonyManager.isMuted) return;
                const notes = this.editor.tracks[trackId] || [];
                const audioClips = window.audioSampleManager?.clipsByTrack?.[trackId] || [];

                if (notes.length === 0 && audioClips.length === 0) return;

                const inst = this.ensureTrackMeta(trackId);
                if (inst.muted || inst.volume === 0) return;

                const chain = buildOfflineChain(inst);
                if (chain.reverb && chain.reverb.ready) {
                    reverbReadyPromises.push(chain.reverb.ready);
                }

                let trackSampler = null;
                if (!this.isDrumTrack(trackId) && inst.timbre !== 'audio' && inst.timbre !== 'sampler' && inst.timbre !== 'synth') {
                    if (this.pianoBuffersReady && Object.keys(this.pianoBuffers).length > 0) {
                        // Используем уже декодированные в ОЗУ буферы рояля (работает и оффлайн без повторного скачивания!)
                        trackSampler = new Tone.Sampler().connect(chain.input);
                        Object.entries(this.pianoBuffers).forEach(([noteKey, toneBuf]) => {
                            if (toneBuf && toneBuf.loaded) {
                                const clonedPianoBuf = cloneBufferForOffline(toneBuf.get());
                                if (clonedPianoBuf) trackSampler.add(noteKey, clonedPianoBuf);
                            }
                        });
                    } else {
                        trackSampler = new Tone.Sampler({
                            urls: PIANO_SAMPLE_URLS,
                            baseUrl: PIANO_SAMPLES_BASE
                        }).connect(chain.input);
                    }
                }

                activeTracksSetup.push({ trackId, inst, notes, audioClips, chain, trackSampler });
            });

            await Promise.all([Tone.loaded(), ...reverbReadyPromises]);

            activeTracksSetup.forEach(({ trackId, inst, notes, audioClips, chain, trackSampler }) => {
                const trackVolumeFactor = (inst.volume ?? 100) / 100;

                // А) Рендер дорожки AUDIO (все нарезанные и обрезанные аудиоклипы + эффекты дорожки)
                if (inst.timbre === 'audio') {
                    if (audioClips && audioClips.length > 0 && window.audioSampleManager) {
                        audioClips.forEach(clip => {
                            const srcObj = window.audioSampleManager.sources.get(clip.sourceId);
                            if (!srcObj || !srcObj.audioBuffer) return;

                            const offBuf = cloneBufferForOffline(srcObj.audioBuffer);
                            const b = window.audioSampleManager.getClipBounds(clip);

                            const startSec = Math.max(0, b.visibleStart * secondsPerSlot);
                            const offsetSec = Math.max(0, b.trimStartSlot * secondsPerSlot);
                            let durSec = b.visibleDuration * secondsPerSlot;
                            if (offsetSec >= offBuf.duration) return;
                            durSec = Math.min(durSec, offBuf.duration - offsetSec);
                            if (durSec <= 0.01) return;

                            const bufSrc = rawOfflineCtx.createBufferSource();
                            bufSrc.buffer = offBuf;

                            const clipGain = rawOfflineCtx.createGain();
                            const targetGain = Math.min(2.0, (clip.gain ?? 1.0) * trackVolumeFactor * 0.9);
                            clipGain.gain.setValueAtTime(0.0001, startSec);
                            clipGain.gain.linearRampToValueAtTime(targetGain, startSec + 0.004);
                            clipGain.gain.setValueAtTime(targetGain, Math.max(startSec + 0.004, startSec + durSec - 0.005));
                            clipGain.gain.linearRampToValueAtTime(0.0001, startSec + durSec);

                            bufSrc.connect(clipGain);
                            Tone.connect(clipGain, chain.input);
                            bufSrc.start(startSec, offsetSec, durSec);
                        });
                    }
                    return;
                }

                // Б) Рендер дорожки SAMPLER (хроматическое транспонирование сэмпла по нотам + эффекты)
                if (inst.timbre === 'sampler') {
                    const srcObj = inst.samplerSourceId && window.audioSampleManager
                        ? window.audioSampleManager.sources.get(inst.samplerSourceId)
                        : null;
                    if (srcObj && srcObj.audioBuffer) {
                        const offBuf = cloneBufferForOffline(srcObj.audioBuffer);
                        const rootMidi = inst.samplerRootMidi || 60;

                        notes.forEach(note => {
                            const startSec = note.start * secondsPerSlot;
                            const durSec = Math.max(0.05, note.duration * secondsPerSlot);
                            const rate = Math.pow(2, (note.pitch - rootMidi) / 12);
                            const velGain = Math.min(1.8, ((note.velocity ?? 100) / 127) * trackVolumeFactor * 0.9);

                            const bufSrc = rawOfflineCtx.createBufferSource();
                            bufSrc.buffer = offBuf;
                            bufSrc.playbackRate.setValueAtTime(rate, startSec);

                            const env = rawOfflineCtx.createGain();
                            env.gain.setValueAtTime(0.001, startSec);
                            env.gain.linearRampToValueAtTime(velGain, startSec + 0.005);
                            env.gain.setValueAtTime(velGain, startSec + durSec);
                            env.gain.exponentialRampToValueAtTime(0.0008, startSec + durSec + 0.08);

                            bufSrc.connect(env);
                            Tone.connect(env, chain.input);
                            bufSrc.start(startSec);
                            bufSrc.stop(startSec + durSec + 0.09);
                        });
                    }
                    return;
                }
				
				// В) Рендер дорожки SYNTH LAB (авторский субтрактивный синтезатор + все эффекты дорожки)
                if (inst.timbre === 'synth' && window.synthPlugin) {
                    window.synthPlugin.scheduleOfflineTrack(rawOfflineCtx, inst, notes, secondsPerSlot, chain.input);
                    return;
                }

                if (!this.isDrumTrack(trackId)) {
                    if (trackVolumeFactor > 1.0) {
                        chain.input.gain.value = 0.85 * trackVolumeFactor;
                    }
                    notes.forEach(note => {
                        const startTime = note.start * secondsPerSlot;
                        const durationTime = Math.max(0.03, note.duration * secondsPerSlot);
                        const noteName = Tone.Frequency(note.pitch, 'midi').toNote();
                        const rawVel = ((note.velocity ?? 100) / 127) * (trackVolumeFactor <= 1 ? trackVolumeFactor : 1.0);
                        trackSampler.triggerAttackRelease(noteName, durationTime, startTime, Math.max(0.02, Math.min(1, rawVel)));
                    });
                } else {
                    const kit = this.getKitDefinition(inst.timbre);
                    const anySolo = Object.values(inst.drumParams || {}).some(p => p && p.solo);

                    notes.forEach(note => {
                        const startTime = note.start * secondsPerSlot;
                        let slot = note.pitch - DRUM_BASE_MIDI;
                        if (slot < 0 || slot >= kit.pads.length) {
                            slot = ((slot % kit.pads.length) + kit.pads.length) % kit.pads.length;
                        }
                        const padDef = kit.pads[slot];
                        if (!padDef) return;

                        const padParams = inst.drumParams?.[slot] || {
                            pitch: 0, decay: padDef.baseDecay || 0.5, echo: 0, volume: 100, muted: false, solo: false
                        };
                        if (anySolo && !padParams.solo) return;
                        if (!anySolo && padParams.muted) return;

                        const noteVel = ((note.velocity ?? 100) / 127) * trackVolumeFactor;
                        const padGainVal = Math.max(0, Math.min(1.6, noteVel * ((padParams.volume ?? 100) / 100) * 0.85));
                        if (padGainVal <= 0.001) return;

                        const pitchSemi = parseFloat(padParams.pitch) || 0;
                        const decaySec = Math.max(0.04, Math.min(2.2, parseFloat(padParams.decay) || padDef.baseDecay || 0.5));
                        const echoSend = Math.max(0, Math.min(1, (parseFloat(padParams.echo) || 0) / 100));

                        const voiceGain = new Tone.Gain(padGainVal).connect(chain.input);
                        let echoSendGain = null;
                        if (echoSend > 0.01) {
                            echoSendGain = new Tone.Gain(padGainVal * echoSend * 0.6).connect(chain.padEchoBus);
                        }

                        const cachedToneBuf = padDef.url ? this.sampleBuffers.get(padDef.url) : null;
                        const rawAudioBuffer = cachedToneBuf ? cachedToneBuf.get() : null;

                        if (padDef.mode === 'sample' && rawAudioBuffer) {
                            const offDrumBuf = cloneBufferForOffline(rawAudioBuffer);
                            const source = new Tone.ToneBufferSource(offDrumBuf);
                            source.playbackRate.value = (padDef.rateOffset || 1.0) * Math.pow(2, pitchSemi / 12);

                            const env = new Tone.AmplitudeEnvelope({ attack: 0.002, decay: decaySec, sustain: 0, release: 0.03 });
                            source.connect(env);
                            env.connect(voiceGain);
                            if (echoSendGain) env.connect(echoSendGain);

                            source.start(startTime);
                            env.triggerAttackRelease(decaySec, startTime);
                            source.stop(startTime + decaySec + 0.05);
                        } else {
                            const freqMult = Math.pow(2, pitchSemi / 12);
                            const baseFreq = (padDef.baseFreq || 60) * freqMult;

                            if (padDef.mode === 'synth_808' || padDef.mode === 'synth_kick' || padDef.mode === 'sample') {
                                const is808 = padDef.mode === 'synth_808';
                                const synth = new Tone.MembraneSynth({
                                    pitchDecay: is808 ? 0.08 : 0.04, octaves: is808 ? 5.5 : 6.5, oscillator: { type: 'sine' },
                                    envelope: { attack: 0.001, decay: decaySec, sustain: 0, release: 0.05 }
                                }).connect(voiceGain);
                                if (echoSendGain) synth.connect(echoSendGain);
                                synth.triggerAttackRelease(baseFreq, decaySec, startTime);
                            } else if (padDef.mode === 'synth_zap') {
                                const synth = new Tone.MembraneSynth({
                                    pitchDecay: 0.18, octaves: 8, oscillator: { type: 'triangle' },
                                    envelope: { attack: 0.001, decay: decaySec, sustain: 0, release: 0.03 }
                                }).connect(voiceGain);
                                if (echoSendGain) synth.connect(echoSendGain);
                                synth.triggerAttackRelease(baseFreq * 1.5, decaySec, startTime);
                            } else if (padDef.mode === 'synth_noise') {
                                const synth = new Tone.NoiseSynth({
                                    noise: { type: 'white' }, envelope: { attack: 0.001, decay: decaySec, sustain: 0, release: 0.03 }
                                });
                                const filter = new Tone.Filter(1200 * freqMult, 'bandpass');
                                synth.connect(filter);
                                filter.connect(voiceGain);
                                if (echoSendGain) filter.connect(echoSendGain);
                                synth.triggerAttackRelease(decaySec, startTime);
                            } else if (padDef.mode === 'synth_metal' || padDef.mode === 'synth_bell') {
                                const synth = new Tone.MetalSynth({
                                    frequency: baseFreq, envelope: { attack: 0.001, decay: decaySec, release: 0.05 },
                                    harmonicity: padDef.mode === 'synth_bell' ? 5.1 : 3.1,
                                    modulationIndex: padDef.mode === 'synth_bell' ? 12 : 28, resonance: 3500, octaves: 1.2
                                }).connect(voiceGain);
                                if (echoSendGain) synth.connect(echoSendGain);
                                synth.triggerAttackRelease(baseFreq, decaySec, startTime);
                            } else {
                                const synth = new Tone.Synth({
                                    oscillator: { type: 'sine' }, envelope: { attack: 0.002, decay: decaySec, release: 0.04 }
                                }).connect(voiceGain);
                                if (echoSendGain) synth.connect(echoSendGain);
                                synth.triggerAttackRelease(baseFreq, decaySec, startTime);
                            }
                        }
                    });
                }
            });

            transport.start(0);
        }, renderDuration);
    }
}

window.InstrumentEngine = InstrumentEngine;
window.DRUM_BASE_MIDI = DRUM_BASE_MIDI;
window.TIMBRE_PRESETS = TIMBRE_PRESETS;
window.DRUM_KITS_DEFINITION = DRUM_KITS_DEFINITION;
