/**
 * Авторский учебный полифонический синтезатор Amadeus Synth Lab: synth_plugin.js
 * - Ввод нот с клавиатуры ПК (A-S-D-F-G-H-J-K + диезы W-E, T-Y-U) полностью независим от перетаскивания ползунков мышью
 * - Живое изменение звука (Live Morphing): все параметры и гармоники меняют тембр УЖЕ зажатой ноты в реальном времени без перезапуска
 * - Увеличенная компоновка окна по высоте — все модули и клавиатура умещаются без вертикальной полосы прокрутки
 * - Динамическая цветовая индикация энергии синтеза (Холодный Синий -> Изумрудный -> Горячий Красный) с мерцанием живой волны
 * - Чистый осциллограф волны сверху + отдельный графический многоугольник ADSR справа от колонки бегунков ADSR
 * - Поле названия тембра, сохранение никнейма автора ("author") в файл и синхронизация с облачной папкой Presets на Google Диске
 */

const SYNTH_DEFAULT_PRESETS = {
    piano: {
        id: 'piano',
        name: '🎹 Фортепиано (Synth Keys)',
        author: 'Amadeus',
        params: {
            osc1Wave: 1.35, osc2Wave: 3.0, oscMix: 22, detune: 4, octave2: 1, subLevel: 18,
            harm2: 18, harm3: 10, harm5: 4,
            cutoff: 2600, resonance: 1.4, filterEnvAmt: 45,
            attack: 0.008, decay: 0.65, sustain: 0.18, release: 0.42,
            lfoRate: 3.5, lfoDepth: 0,
            pulseRate: 0, pulseDepth: 0, pulseDuty: 50,
            floatPan: 8, floatSwell: 0
        }
    },
    woodwind: {
        id: 'woodwind',
        name: '🪈 Деревянные духовые (Flute / Clarinet)',
        author: 'Amadeus',
        params: {
            osc1Wave: 0.85, osc2Wave: 3.0, oscMix: 26, detune: 3, octave2: 0, subLevel: 0,
            harm2: 5, harm3: 28, harm5: 12,
            cutoff: 2100, resonance: 2.2, filterEnvAmt: 15,
            attack: 0.085, decay: 0.25, sustain: 0.82, release: 0.22,
            lfoRate: 5.2, lfoDepth: 18,
            pulseRate: 0, pulseDepth: 0, pulseDuty: 50,
            floatPan: 12, floatSwell: 10
        }
    },
    strings: {
        id: 'strings',
        name: '🎻 Струнный ансамбль (Strings)',
        author: 'Amadeus',
        params: {
            osc1Wave: 2.0, osc2Wave: 2.0, oscMix: 50, detune: 18, octave2: 0, subLevel: 15,
            harm2: 20, harm3: 15, harm5: 18,
            cutoff: 3200, resonance: 1.2, filterEnvAmt: 20,
            attack: 0.28, decay: 0.40, sustain: 0.85, release: 0.65,
            lfoRate: 4.6, lfoDepth: 14,
            pulseRate: 0, pulseDepth: 0, pulseDuty: 50,
            floatPan: 30, floatSwell: 15
        }
    },
    brass: {
        id: 'brass',
        name: '🎺 Медные духовые (Warm Brass)',
        author: 'Amadeus',
        params: {
            osc1Wave: 2.0, osc2Wave: 2.15, oscMix: 46, detune: 11, octave2: 0, subLevel: 20,
            harm2: 25, harm3: 22, harm5: 8,
            cutoff: 950, resonance: 3.4, filterEnvAmt: 78,
            attack: 0.065, decay: 0.35, sustain: 0.72, release: 0.26,
            lfoRate: 5.0, lfoDepth: 8,
            pulseRate: 0, pulseDepth: 0, pulseDuty: 50,
            floatPan: 10, floatSwell: 0
        }
    },
    pad: {
        id: 'pad',
        name: '🌌 Синт-пэд (Атмосфера / Космос)',
        author: 'Amadeus',
        params: {
            osc1Wave: 1.85, osc2Wave: 2.4, oscMix: 52, detune: 26, octave2: 1, subLevel: 35,
            harm2: 24, harm3: 18, harm5: 32,
            cutoff: 1450, resonance: 2.8, filterEnvAmt: 42,
            attack: 0.75, decay: 1.10, sustain: 0.78, release: 1.45,
            lfoRate: 1.4, lfoDepth: 32,
            pulseRate: 0, pulseDepth: 0, pulseDuty: 50,
            floatPan: 68, floatSwell: 45
        }
    }
};

// Справочник учебных характеристик каждого контроллера (показывается при долгом наведении курсора)
const SYNTH_EDUCATIONAL_TOOLTIPS = {
    osc1Wave: {
        title: 'WAVE 1 — Форма основной звуковой волны',
        desc: 'Определяет исходный характер колебаний: Синус — чистый мягкий тон; Треугольник — флейтовый тембр; Пила — яркий спектр струнных и меди; Квадрат — полый деревянный или ретро-звук.'
    },
    osc2Wave: {
        title: 'WAVE 2 — Форма второго осциллятора',
        desc: 'Второй независимый генератор звука. Смешиваясь с первым, создаёт богатые составные тембры.'
    },
    oscMix: {
        title: 'MIX 1/2 — Баланс двух генераторов',
        desc: 'Пропорция смешивания Wave 1 и Wave 2. При 0% звучит только первый осциллятор, при 50% оба звучат на равных.'
    },
    detune: {
        title: 'DETUNE — Расстройка частот (в центах)',
        desc: 'Слегка сдвигает частоту второй волны. Волны начинают плавно биться друг о друга, превращая одиночный тон в целый хор инструментов.'
    },
    octave2: {
        title: 'OCT 2 — Октава второго генератора',
        desc: 'Сдвигает второй генератор на октаву вниз (−1), оставляет в унисон (0) или поднимает на октаву вверх (+1) для блеска.'
    },
    subLevel: {
        title: 'SUB BASS — Суб-осциллятор',
        desc: 'Добавляет глубокую синусоиду ровно на октаву ниже ноты для плотного басового фундамента.'
    },
    harm2: {
        title: 'HARM 2 — Вторая гармоника (чётный обертон)',
        desc: 'Вручную усиливает частоту в 2 раза выше основной ноты (октавный призвук). Делает звук тёплым, органным и насыщенным.'
    },
    harm3: {
        title: 'HARM 3 — Третья гармоника (квинтовый обертон)',
        desc: 'Добавляет частоту в 3 раза выше ноты (чистая квинта через октаву). Даёт характерный трубный, кларнетовый или колокольный окрас.'
    },
    harm5: {
        title: 'HARM 5+ — Высшие гармоники (искристый призвук)',
        desc: 'Насыщает волну тонкими высокими обертонами (5-я и 7-я гармоники). Появляются металлические, стеклянные и кристальные грани звука.'
    },
    cutoff: {
        title: 'CUTOFF — Частота среза фильтра (Гц)',
        desc: 'Отсекает верхние частоты выше указанной границы. Скругляет острые углы волны на экране и делает тембр мягким или приглушённым.'
    },
    resonance: {
        title: 'RES — Резонанс фильтра',
        desc: 'Подчёркивает узкую полосу частот прямо на линии среза Cutoff, создавая певучий, острый или космический акцент.'
    },
    filterEnvAmt: {
        title: 'ENV → FLT — Огибающая яркости фильтра',
        desc: 'Автоматически приоткрывает фильтр в момент атаки ноты. Поставьте на 0%, если нужен ровный устойчивый тон для ритмического аккомпанемента.'
    },
    lfoRate: {
        title: 'LFO RATE — Скорость вибрато',
        desc: 'Как быстро низкочастотный генератор покачивает высоту тона и фильтр.'
    },
    lfoDepth: {
        title: 'LFO DEPTH — Глубина вибрато',
        desc: 'Сила покачивания волны. Небольшие значения оживляют духовые и струнные, большие дают футуристические переливы.'
    },
    pulseRate: {
        title: 'RATE (Темп повтора) — Частота ритмической пульсации',
        desc: 'Включает автоматический повторитель звука (Rhythmic Gate). Даже при зажатии одной клавиши и ENV = 0% синтезатор играет ритмический пульс с выбранной скоростью!'
    },
    pulseDepth: {
        title: 'REPEAT (Глубина нарезки) — Выраженность ритма',
        desc: 'Насколько глубоко звук перекрывается между повторами: от лёгкой пульсации до чёткого отрывистого ритмического аккомпанемента (100%).'
    },
    pulseDuty: {
        title: 'PULSE (Скважность) — Длительность каждого импульса',
        desc: 'Регулирует характер ритмических повторов: малые значения (20%) дают короткие острые уколы стаккато, большие (80%) — слитное качание.'
    },
    floatPan: {
        title: 'FLOAT PAN — Плавающая панорама и глубина',
        desc: 'Атмосферное движение в пространстве: звук плавно выплывает издалека с одного края сцены, проходит перед слушателем и уходит обратно вдаль.'
    },
    floatSwell: {
        title: 'FLOAT VOL — Плавающая громкость (дыхание)',
        desc: 'Диапазон медленного волнообразного качания громкости. На высоких значениях звук плавно затухает почти «на нет» и снова мягко выныривает.'
    },
    attack: {
        title: 'ATK (Attack) — Атака звука',
        desc: 'Время нарастания громкости от тишины до максимума при нажатии клавиши (на графике справа — первый подъём вверх).'
    },
    decay: {
        title: 'DEC (Decay) — Первичный спад',
        desc: 'Время перехода от максимального пика атаки к рабочему уровню звучания Sustain.'
    },
    sustain: {
        title: 'SUS (Sustain) — Уровень удержания',
        desc: 'Громкость, на которой звук стабильно держится всё время, пока вы удерживаете нажатой клавишу клавиатуры.'
    },
    release: {
        title: 'REL (Release) — Затухание хвоста',
        desc: 'Время плавного растворения звука в тишине после того, как вы отпустили клавишу.'
    }
};

// Раскладка компьютерной клавиатуры: A-S-D-F-G-H-J-K (белые) и W-E, T-Y-U (диезы)
const PC_KEYBOARD_SEMITONES = {
    'KeyA': 0,  // C (До)
    'KeyW': 1,  // C#
    'KeyS': 2,  // D (Ре)
    'KeyE': 3,  // D#
    'KeyD': 4,  // E (Ми)
    'KeyF': 5,  // F (Фа)
    'KeyT': 6,  // F#
    'KeyG': 7,  // G (Соль)
    'KeyY': 8,  // G#
    'KeyH': 9,  // A (Ля)
    'KeyU': 10, // A#
    'KeyJ': 11, // B (Си)
    'KeyK': 12  // C+1 (До следующей октавы)
};

const PC_KEY_HINTS = ['A', 'W', 'S', 'E', 'D', 'F', 'T', 'G', 'Y', 'H', 'U', 'J', 'K'];

class SynthPluginManager {
    constructor(editor, engine) {
        this.editor = editor;
        this.engine = engine;
        this.isOpen = false;
        this.activeTrackId = null;

        this.currentOctave = 4; // Стартовая октава клавиатуры (C4..C5)
        this.heldKeyboardVoices = new Map(); // e.code -> { voice, semiOffset }
        this.activeMouseVoice = null;

        // Цветовая энергия текущего тембра (0.0 = глубокий синий, 1.0 = горячий алый)
        this._energyNorm = 0.35;
        this._currentHue = 195;

        // Список облачных пресетов из папки Presets на Google Диске
        this.cloudPresets = [];
        this.isLoadingCloudPresets = false;
        this.isDropdownOpen = false;

        this.windowEl = null;
        this.scopeCanvas = null;
        this.scopeCtx = null;
        this.adsrCanvas = null;
        this.adsrCtx = null;
        this.rafId = null;

        this.eduTooltipEl = null;
        this.eduHoverTimer = null;

        this.trackSynthRuntimes = new Map();
        this._timeDomainBuf = new Float32Array(1024);

        this.injectStyles();
        this.initEduTooltip();
        this.initWindow();
        this.initPresetFileInput();
        this.bindComputerKeyboard();
        this.installTrackCardButtonHook();

        // Фоновое чтение списка облачных пресетов при старте (если есть интернет)
        if (navigator.onLine) {
            this.loadCloudPresetsList(true);
        }
    }

    // --- ПОЛУЧЕНИЕ НИКНЕЙМА АВТОРА И URL GAS ---

    getCurrentAuthorNickname() {
        const uService = window.userService || (typeof userService !== 'undefined' ? userService : null);
        if (uService) {
            if (typeof uService.getAuthorNickname === 'function') {
                return uService.getAuthorNickname();
            }
            if (uService.currentUser && uService.currentUser.name) {
                return String(uService.currentUser.name).trim();
            }
        }
        try {
            const saved = JSON.parse(localStorage.getItem('app_user'));
            if (saved && saved.name) return String(saved.name).trim();
        } catch (e) {}
        return 'Гость';
    }

    getGasUrl() {
        return window.userService?.gasUrl || window.teacherService?.gasUrl || '';
    }

    // --- АВТОМАТИЧЕСКАЯ КНОПКА "🌈 Синт" НА КАРТОЧКЕ ИНСТРУМЕНТА В ЛЕВОЙ ПАНЕЛИ ---

    installTrackCardButtonHook() {
        const syncCardButton = (trackId) => {
            const card = document.querySelector(`.inst-item[data-type="${trackId}"]`);
            if (!card) return;
            const toolsRow = card.querySelector('.inst-row-tools');
            if (!toolsRow) return;

            const isSynth = (this.editor.instrumentTypes?.[trackId]?.timbre === 'synth');
            let btn = toolsRow.querySelector('.inst-open-synth-btn');

            if (isSynth && !btn) {
                btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'inst-tool-btn inst-open-synth-btn';
                btn.style.cssText = 'flex:0 0 auto; background:rgba(26,188,156,0.16); border-color:#1ABC9C; color:#1ABC9C;';
                btn.title = 'Открыть окно синтезатора Synth Lab';
                btn.textContent = '🌈 Синт';
                btn.onclick = (e) => {
                    e.stopPropagation();
                    this.editor.selectTrack(trackId);
                    this.openForTrack(trackId);
                };
                const fxBtn = toolsRow.querySelector('.inst-fx-btn');
                if (fxBtn) toolsRow.insertBefore(btn, fxBtn);
                else toolsRow.appendChild(btn);
            } else if (btn) {
                btn.style.display = isSynth ? 'inline-flex' : 'none';
            }
        };

        if (this.editor && typeof this.editor.addInstrumentToUI === 'function') {
            const origAddUI = this.editor.addInstrumentToUI.bind(this.editor);
            this.editor.addInstrumentToUI = (id, name, color) => {
                origAddUI(id, name, color);
                syncCardButton(id);
            };
        }

        if (this.engine && typeof this.engine.setTrackTimbre === 'function') {
            const origSetTimbre = this.engine.setTrackTimbre.bind(this.engine);
            this.engine.setTrackTimbre = (trackId, newTimbreId) => {
                origSetTimbre(trackId, newTimbreId);
                syncCardButton(trackId);
            };
        }
    }

    // --- РАСЧЕТ КОНТРАСТНОЙ НЕОНОВОЙ ПАЛИТРЫ (ЦИАН -> ЭЛЕКТРО-СИНИЙ -> ФИОЛЕТ -> МАДЖЕНТА -> НЕОН-АЛЫЙ) ---

    // Набор опорных неоновых оттенков (с неоновым зелёным и изумрудом, без жёлтого сектора 50°..115°!)
    // Палитра переходов: Неон-фиолетовый -> Голубой -> Широкий Зелёный центр -> Оранжевый -> Алый красный
    _evalNeonPaletteHue(energy01) {
        // Две центральные точки (152° и 132°) удерживают сочный зелёный в центре шкалы!
        const stops = [282, 194, 152, 132, 24, 2]; // Фиолетовый, Голубой, Изумрудно-зелёный, Неон-зелёный, Оранжевый, Красный
        const scaled = Math.max(0, Math.min(0.9999, energy01)) * (stops.length - 1);
        const idx = Math.floor(scaled);
        const frac = scaled - idx;

        const h1 = stops[idx];
        const h2 = stops[idx + 1];

        // Особый контрастный переход на стыке Зелёный (132°) -> Оранжевый (24°), чтобы не проходить через жёлтый (50°..110°)!
        if (idx === 3) {
            return frac < 0.52
                ? (132 - frac * 24)          // Плавно доходим до чистого зелёного ~120°
                : (34 - (frac - 0.52) * 20); // Мгновенно перепрыгиваем жёлтый прямо в сочный оранжевый (34° -> 24°)!
        }

        // На стыке Фиолетовый (282°) -> Голубой (194°) тоже делаем быстрый проскок мимо тёмно-синего (225°..250°)
        if (idx === 0) {
            return frac < 0.45
                ? (282 - frac * 40)          // Фиолетовый (282° -> 264°)
                : (202 - (frac - 0.45) * 15);// Сразу чистый голубой (202° -> 194°) без тёмно-синего!
        }

        const sharpFrac = frac < 0.5 ? 2 * frac * frac : 1 - Math.pow(-2 * frac + 2, 2) / 2;
        return (h1 + (h2 - h1) * sharpFrac + 360) % 360;
    }

    computeSynthEnergy(params) {
        if (!params) return 0.35;
        const scores = [
            (params.osc1Wave || 0) / 3,
            (params.osc2Wave || 0) / 3,
            (params.oscMix || 0) / 100,
            (params.detune || 0) / 50,
            (params.subLevel || 0) / 100,
            (params.harm2 || 0) / 100,
            (params.harm3 || 0) / 100,
            (params.harm5 || 0) / 100,
            Math.min(1, Math.max(0, ((params.cutoff || 2400) - 80) / 12000)),
            Math.min(1, ((params.resonance || 1) - 0.5) / 13.5),
            (params.filterEnvAmt || 0) / 100,
            (params.lfoDepth || 0) / 100,
            (params.pulseDepth || 0) / 100,
            (params.floatPan || 0) / 100,
            (params.floatSwell || 0) / 100
        ];

        // Сортируем по убыванию: доминируют 3 самых активных ползунка + микро-волна чувствительности к любому сдвигу!
        let sum = 0;
        for (let i = 0; i < scores.length; i++) sum += scores[i];
        scores.sort((a, b) => b - a);

        const topPeak = (scores[0] * 0.45) + (scores[1] * 0.30) + (scores[2] * 0.15) + ((sum / scores.length) * 0.10);
        // Микро-отклик: даже сдвиг одного ползунка на 5-10% дает заметный перелив оттенка
        const microRipple = Math.sin(sum * 2.6) * 0.085;

        return Math.max(0, Math.min(1, Math.pow(topPeak, 1.15) + microRipple));
    }

    updateWindowColorTheme(shimmerOffsetDeg = 0) {
        if (!this.windowEl || !this.activeTrackId) return;
        const params = this.ensureTrackSynthParams(this.activeTrackId);
        this._energyNorm = this.computeSynthEnergy(params);

        const baseHue = this._evalNeonPaletteHue(this._energyNorm);
        let liveHue = (baseHue + shimmerOffsetDeg + 360) % 360;

        // Барьер против едкого жёлтого (38°..118° -> прижимаем к оранжевому 28° или зелёному 128°)
        if (liveHue > 38 && liveHue < 118) {
            liveHue = (liveHue < 78) ? 28 : 128;
        }
        // 2. Барьер против насыщенного тёмно-синего (206°..262° -> прижимаем к голубому 196° или фиолетовому 274°)
        if (liveHue > 206 && liveHue < 262) {
            liveHue = (liveHue < 234) ? 196 : 274;
        }
        this._currentHue = liveHue;

        const sat = 94; // Сочный чистый неон
        const light = 58;

        const accent = `hsl(${liveHue.toFixed(1)}, ${sat}%, ${light}%)`;
        const accentSoft = `hsla(${liveHue.toFixed(1)}, ${sat}%, ${light}%, 0.20)`;
        const accentGlow = `hsla(${liveHue.toFixed(1)}, 100%, 62%, 0.58)`;
        const accentText = `hsl(${liveHue.toFixed(1)}, 100%, 75%)`;
        const panelTint = `hsla(${liveHue.toFixed(1)}, 48%, 13%, 0.97)`;

        this.windowEl.style.setProperty('--sl-accent', accent);
        this.windowEl.style.setProperty('--sl-accent-soft', accentSoft);
        this.windowEl.style.setProperty('--sl-accent-glow', accentGlow);
        this.windowEl.style.setProperty('--sl-accent-text', accentText);
        this.windowEl.style.setProperty('--sl-panel-tint', panelTint);
    }

    // --- СТИЛИ ОКНА СИНТЕЗАТОРА (УВЕЛИЧЕННАЯ ВЫСОТА БЕЗ СКРОЛЛА + ДИНАМИЧЕСКАЯ ПАЛИТРА) ---

    injectStyles() {
        if (document.getElementById('amadeus-synth-plugin-styles')) return;
        const style = document.createElement('style');
        style.id = 'amadeus-synth-plugin-styles';
        style.textContent = `
            .synth-lab-window {
                --sl-accent: #3b82f6;
                --sl-accent-soft: rgba(59, 130, 246, 0.18);
                --sl-accent-glow: rgba(59, 130, 246, 0.45);
                --sl-accent-text: #72b0ff;
                --sl-panel-tint: rgba(18, 23, 34, 0.98);

                position: fixed;
                left: 50%;
                top: 50%;
                transform: translate(-50%, -50%);
                width: min(960px, 96vw);
                max-height: min(860px, 96vh);
                background: linear-gradient(165deg, var(--sl-panel-tint) 0%, rgba(13, 17, 25, 0.99) 100%);
                border: 1px solid color-mix(in srgb, var(--sl-accent) 42%, #2c3548);
                border-top: 3px solid var(--sl-accent);
                border-radius: 12px;
                box-shadow: 0 24px 64px rgba(0, 0, 0, 0.85), 0 0 28px var(--sl-accent-soft);
                z-index: 9850;
                display: none;
                flex-direction: column;
                color: #e2e8f0;
                font-family: var(--font-main, 'Segoe UI', sans-serif);
                user-select: none;
                backdrop-filter: blur(10px);
                overflow: hidden;
                transition: border-color 0.18s ease, box-shadow 0.18s ease;
            }
            .sl-header {
                display: flex;
                justify-content: space-between;
                align-items: center;
                padding: 8px 14px;
                background: rgba(15, 19, 28, 0.92);
                border-bottom: 1px solid color-mix(in srgb, var(--sl-accent) 25%, #252d3d);
                cursor: move;
                gap: 8px;
                flex-wrap: wrap;
                flex-shrink: 0;
            }
            .sl-title-wrap {
                display: flex;
                align-items: center;
                gap: 8px;
                flex-wrap: wrap;
            }
            .sl-badge {
                background: var(--sl-accent-soft);
                color: var(--sl-accent-text);
                border: 1px solid var(--sl-accent);
                font-size: 11px;
                font-weight: 700;
                padding: 4px 8px;
                border-radius: 5px;
                letter-spacing: 0.5px;
                box-shadow: 0 0 10px var(--sl-accent-soft);
            }
            .sl-name-input {
                background: #0e121b;
                color: #ffffff;
                border: 1px solid #364156;
                border-radius: 6px;
                padding: 4px 10px;
                font-size: 12.5px;
                font-weight: 600;
                width: 180px;
                outline: none;
                transition: border-color 0.15s, box-shadow 0.15s;
            }
            .sl-name-input:focus {
                border-color: var(--sl-accent);
                box-shadow: 0 0 0 2px var(--sl-accent-soft);
            }

            /* Кастомный выпадающий список пресетов */
            .sl-preset-bar {
                display: flex;
                align-items: center;
                gap: 6px;
                flex-wrap: wrap;
            }
            .sl-dropdown-wrap {
                position: relative;
            }
            .sl-dropdown-trigger {
                background: linear-gradient(180deg, #222938 0%, #191f2c 100%);
                color: #f1f5f9;
                border: 1px solid #3f4b63;
                border-radius: 6px;
                padding: 4px 11px;
                font-size: 12px;
                font-weight: 600;
                cursor: pointer;
                display: inline-flex;
                align-items: center;
                justify-content: space-between;
                gap: 8px;
                min-width: 215px;
                max-width: 250px;
                transition: all 0.15s;
            }
            .sl-dropdown-trigger:hover {
                border-color: var(--sl-accent);
                background: #263043;
            }
            .sl-dropdown-trigger-label {
                overflow: hidden;
                text-overflow: ellipsis;
                white-space: nowrap;
            }
            .sl-dropdown-menu {
                position: absolute;
                top: calc(100% + 5px);
                right: 0;
                width: 305px;
                max-height: 350px;
                overflow-y: auto;
                background: #161b26;
                border: 1px solid var(--sl-accent);
                border-radius: 8px;
                box-shadow: 0 16px 40px rgba(0, 0, 0, 0.88);
                z-index: 10020;
                display: none;
                padding: 6px;
            }
            .sl-dropdown-menu.open {
                display: block;
            }
            .sl-dd-section-hdr {
                display: flex;
                justify-content: space-between;
                align-items: center;
                font-size: 10px;
                font-weight: 700;
                text-transform: uppercase;
                letter-spacing: 0.5px;
                color: var(--sl-accent-text);
                padding: 5px 8px 4px;
                border-bottom: 1px solid #262e40;
                margin-bottom: 3px;
            }
            .sl-dd-refresh-btn {
                background: transparent;
                border: none;
                color: var(--sl-accent-text);
                font-size: 11px;
                cursor: pointer;
                padding: 1px 5px;
                border-radius: 4px;
            }
            .sl-dd-refresh-btn:hover { background: var(--sl-accent-soft); }
            .sl-dd-item {
                display: flex;
                justify-content: space-between;
                align-items: center;
                gap: 8px;
                padding: 6px 9px;
                border-radius: 5px;
                cursor: pointer;
                font-size: 12px;
                color: #cbd5e1;
                transition: background 0.12s;
            }
            .sl-dd-item:hover {
                background: #253044;
                color: #ffffff;
            }
            .sl-dd-item.active {
                background: var(--sl-accent-soft);
                color: var(--sl-accent-text);
                font-weight: 600;
            }
            .sl-dd-item-name {
                overflow: hidden;
                text-overflow: ellipsis;
                white-space: nowrap;
            }
            .sl-dd-author-tag {
                font-size: 10px;
                color: #94a3b8;
                background: #10141d;
                border: 1px solid #2a3346;
                padding: 1px 6px;
                border-radius: 999px;
                flex-shrink: 0;
            }
            .sl-dd-empty {
                padding: 8px 10px;
                font-size: 11px;
                color: #64748b;
                text-align: center;
            }

            .sl-btn {
                background: #232b3c;
                color: #cbd5e1;
                border: 1px solid #3b455b;
                border-radius: 6px;
                padding: 4px 9px;
                font-size: 11.5px;
                font-weight: 600;
                cursor: pointer;
                transition: all 0.14s ease;
                white-space: nowrap;
            }
            .sl-btn:hover {
                background: #2f3a52;
                border-color: var(--sl-accent);
                color: #ffffff;
            }
            .sl-btn.cloud-save {
                background: var(--sl-accent-soft);
                border-color: var(--sl-accent);
                color: var(--sl-accent-text);
            }
            .sl-btn.cloud-save:hover {
                background: var(--sl-accent);
                color: #ffffff;
            }
            .sl-close-btn {
                background: transparent;
                border: none;
                color: #94a3b8;
                font-size: 22px;
                line-height: 1;
                cursor: pointer;
                padding: 0 4px;
            }
            .sl-close-btn:hover { color: #ffffff; }

            /* Компактное внутреннее полотно, чтобы всё умещалось на экране без вертикальной прокрутки */
            .sl-content {
                padding: 9px 14px 11px;
                overflow-y: auto;
                display: flex;
                flex-direction: column;
                gap: 8px;
            }

            .sl-scope-stage {
                position: relative;
                background: radial-gradient(circle at 50% 50%, color-mix(in srgb, var(--sl-accent) 11%, #101722) 0%, #090d14 100%);
                border: 1px solid color-mix(in srgb, var(--sl-accent) 36%, #263244);
                border-radius: 9px;
                height: 128px;
                flex-shrink: 0;
                overflow: hidden;
                box-shadow: inset 0 0 24px rgba(0, 0, 0, 0.8);
            }
            .sl-scope-canvas {
                width: 100%;
                height: 100%;
                display: block;
            }
            .sl-scope-overlay-top {
                position: absolute;
                top: 6px;
                left: 11px;
                right: 11px;
                display: flex;
                justify-content: space-between;
                align-items: center;
                pointer-events: none;
                font-size: 10.5px;
                color: #7c8ba1;
            }
            .sl-scope-mode-pill {
                background: rgba(12, 18, 28, 0.88);
                border: 1px solid var(--sl-accent);
                color: var(--sl-accent-text);
                padding: 1px 8px;
                border-radius: 999px;
                font-weight: 700;
                font-size: 10px;
                box-shadow: 0 0 8px var(--sl-accent-soft);
            }

            /* Сетка модулей с ползунками */
            .sl-modules-grid {
                display: grid;
                grid-template-columns: repeat(3, 1fr);
                gap: 8px;
            }
            @media (max-width: 860px) {
                .sl-modules-grid { grid-template-columns: 1fr 1fr; }
            }
            @media (max-width: 620px) {
                .sl-modules-grid { grid-template-columns: 1fr; }
            }
            .sl-module-card {
                background: rgba(21, 26, 37, 0.9);
                border: 1px solid color-mix(in srgb, var(--sl-accent) 22%, #252d3e);
                border-radius: 8px;
                padding: 7px 10px;
                display: flex;
                flex-direction: column;
                gap: 3px;
            }
            .sl-module-title {
                font-size: 10px;
                font-weight: 700;
                text-transform: uppercase;
                letter-spacing: 0.45px;
                color: var(--sl-accent-text);
                border-bottom: 1px solid color-mix(in srgb, var(--sl-accent) 24%, #202737);
                padding-bottom: 3px;
                margin-bottom: 2px;
                display: flex;
                justify-content: space-between;
            }
            .sl-slider-row {
                display: grid;
                grid-template-columns: 72px 1fr 54px;
                align-items: center;
                gap: 7px;
                padding: 1.5px 3px;
                border-radius: 4px;
                transition: background 0.12s;
            }
            .sl-slider-row:hover {
                background: rgba(255, 255, 255, 0.04);
            }
            .sl-param-label {
                font-size: 10.5px;
                font-weight: 600;
                color: #d1dae6;
                cursor: help;
                border-bottom: 1px dotted rgba(148, 163, 184, 0.35);
                width: fit-content;
                white-space: nowrap;
            }
            .sl-range {
                -webkit-appearance: none;
                appearance: none;
                width: 100%;
                height: 5px;
                background: linear-gradient(90deg, #1b2230 0%, color-mix(in srgb, var(--sl-accent) 75%, #252f42) 100%);
                border-radius: 4px;
                outline: none;
                cursor: pointer;
            }
            .sl-range::-webkit-slider-thumb {
                -webkit-appearance: none;
                appearance: none;
                width: 13px;
                height: 13px;
                border-radius: 50%;
                background: var(--sl-accent);
                border: 2px solid #ffffff;
                cursor: pointer;
                box-shadow: 0 0 8px var(--sl-accent-glow);
                transition: transform 0.1s, background-color 0.12s;
            }
            .sl-range::-webkit-slider-thumb:hover {
                transform: scale(1.2);
            }
            .sl-param-val {
                font-size: 10.5px;
                color: var(--sl-accent-text);
                text-align: right;
                font-variant-numeric: tabular-nums;
                white-space: nowrap;
                font-weight: 600;
            }

            /* Блок ADSR: слева 1 колонка бегунков, справа — интерактивный многоугольник */
            .sl-adsr-split {
                display: grid;
                grid-template-columns: 1.05fr 1fr;
                gap: 12px;
                align-items: center;
            }
            @media (max-width: 620px) {
                .sl-adsr-split { grid-template-columns: 1fr; }
            }
            .sl-adsr-sliders-col {
                display: flex;
                flex-direction: column;
                gap: 3px;
            }
            .sl-adsr-graph-box {
                background: #0c1018;
                border: 1px solid color-mix(in srgb, var(--sl-accent) 30%, #242e42);
                border-radius: 7px;
                height: 98px;
                overflow: hidden;
                position: relative;
            }
            .sl-adsr-canvas {
                width: 100%;
                height: 100%;
                display: block;
            }

            /* Нижняя клавиатура */
            .sl-test-kbd-bar {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 10px;
                background: rgba(17, 21, 30, 0.95);
                border: 1px solid color-mix(in srgb, var(--sl-accent) 26%, #242c3d);
                border-radius: 8px;
                padding: 6px 11px;
                flex-wrap: wrap;
                flex-shrink: 0;
            }
            .sl-octave-ctrl {
                display: flex;
                align-items: center;
                gap: 6px;
                font-size: 11px;
                color: #cbd5e1;
            }
            .sl-oct-btn {
                background: #222939;
                color: #ffffff;
                border: 1px solid #3b465e;
                border-radius: 4px;
                width: 23px;
                height: 23px;
                cursor: pointer;
                font-weight: 700;
            }
            .sl-oct-btn:hover { border-color: var(--sl-accent); color: var(--sl-accent-text); }
            .sl-oct-badge {
                background: #0d111a;
                border: 1px solid var(--sl-accent);
                color: var(--sl-accent-text);
                font-weight: 700;
                padding: 2px 8px;
                border-radius: 4px;
                min-width: 64px;
                text-align: center;
            }
            .sl-mini-keys {
                display: flex;
                gap: 4px;
                flex: 1;
                justify-content: flex-end;
                min-width: 320px;
            }
            .sl-key-btn {
                height: 33px;
                min-width: 31px;
                padding: 2px 5px;
                border-radius: 4px;
                border: 1px solid #3a4459;
                background: #e2e8f0;
                color: #0f172a;
                cursor: pointer;
                display: flex;
                flex-direction: column;
                align-items: center;
                justify-content: space-between;
                transition: transform 0.05s, background 0.08s;
            }
            .sl-key-btn .k-note { font-size: 9.5px; font-weight: 700; line-height: 1; }
            .sl-key-btn .k-bind { font-size: 8.5px; color: #475569; font-weight: 700; line-height: 1; }
            .sl-key-btn.black-key {
                background: #212837;
                color: #e2e8f0;
                border-color: #475569;
            }
            .sl-key-btn.black-key .k-bind { color: var(--sl-accent-text); }
            .sl-key-btn.playing {
                background: var(--sl-accent) !important;
                color: #ffffff !important;
                border-color: #ffffff !important;
                box-shadow: 0 0 12px var(--sl-accent-glow);
                transform: translateY(1px);
            }
            .sl-key-btn.playing .k-bind { color: #ffffff !important; }

            .synth-edu-tooltip {
                position: fixed;
                z-index: 100005;
                max-width: 295px;
                background: rgba(13, 17, 26, 0.98);
                border: 1px solid var(--sl-accent, #3b82f6);
                border-radius: 8px;
                padding: 9px 12px;
                box-shadow: 0 10px 28px rgba(0, 0, 0, 0.82);
                color: #e2e8f0;
                font-size: 12px;
                line-height: 1.42;
                pointer-events: none;
                display: none;
            }
            .synth-edu-tooltip strong {
                display: block;
                color: #72b0ff;
                font-size: 12px;
                margin-bottom: 4px;
            }
        `;
        document.head.appendChild(style);
    }

    initEduTooltip() {
        let el = document.getElementById('synth-edu-tooltip');
        if (!el) {
            el = document.createElement('div');
            el.id = 'synth-edu-tooltip';
            el.className = 'synth-edu-tooltip';
            document.body.appendChild(el);
        }
        this.eduTooltipEl = el;
    }

    scheduleEduTooltip(paramKey, clientX, clientY) {
        this.hideEduTooltip();
        const info = SYNTH_EDUCATIONAL_TOOLTIPS[paramKey];
        if (!info) return;

        this.eduHoverTimer = setTimeout(() => {
            if (!this.eduTooltipEl || !this.isOpen) return;
            this.eduTooltipEl.innerHTML = `<strong>${info.title}</strong><span>${info.desc}</span>`;
            this.eduTooltipEl.style.display = 'block';

            const w = this.eduTooltipEl.offsetWidth || 280;
            const h = this.eduTooltipEl.offsetHeight || 90;
            const left = Math.min(window.innerWidth - w - 12, Math.max(10, clientX + 14));
            const top = (clientY + h + 20 > window.innerHeight) ? Math.max(10, clientY - h - 10) : (clientY + 16);

            this.eduTooltipEl.style.left = `${left}px`;
            this.eduTooltipEl.style.top = `${top}px`;
        }, 650);
    }

    hideEduTooltip() {
        if (this.eduHoverTimer) {
            clearTimeout(this.eduHoverTimer);
            this.eduHoverTimer = null;
        }
        if (this.eduTooltipEl) {
            this.eduTooltipEl.style.display = 'none';
        }
    }

    // --- ПАРАМЕТРЫ ПРЕСЕТОВ ДОРОЖКИ И ЖИВОЕ ОБНОВЛЕНИЕ ЗВУЧАЩИХ ГОЛОСОВ ---

    ensureTrackSynthParams(trackId) {
        const inst = this.engine ? this.engine.ensureTrackMeta(trackId) : this.editor.instrumentTypes[trackId];
        const fallback = SYNTH_DEFAULT_PRESETS.piano.params;
        if (!inst) return JSON.parse(JSON.stringify(fallback));

        if (!inst.synthPresetId) inst.synthPresetId = 'pad';
        if (!inst.synthPresetName) {
            const defP = SYNTH_DEFAULT_PRESETS[inst.synthPresetId] || SYNTH_DEFAULT_PRESETS.pad;
            inst.synthPresetName = defP.name.replace(/^[^\wА-Яа-яЁё]+/, '').trim();
        }
        if (!inst.synthParams) {
            const base = SYNTH_DEFAULT_PRESETS[inst.synthPresetId] || SYNTH_DEFAULT_PRESETS.pad;
            inst.synthParams = Object.assign({}, fallback, JSON.parse(JSON.stringify(base.params)));
        } else {
            inst.synthParams = Object.assign({}, fallback, inst.synthParams);
        }
        return inst.synthParams;
    }

    /**
     * Мгновенно передает новые значения ползунков во ВСЕ зажатые и звучащие сейчас ноты этой дорожки!
     */
    pushLiveParamsToActiveVoices(trackId) {
        const rt = this.trackSynthRuntimes.get(trackId);
        if (!rt || rt.activeVoices.size === 0) return;
        const params = this.ensureTrackSynthParams(trackId);
        rt.activeVoices.forEach(voice => {
            if (voice && typeof voice.updateParamsLive === 'function') {
                voice.updateParamsLive(params);
            }
        });
    }

    applyDefaultPreset(trackId, presetId) {
        const preset = SYNTH_DEFAULT_PRESETS[presetId];
        if (!preset) return;
        const inst = this.engine.ensureTrackMeta(trackId);
        inst.synthPresetId = presetId;
        inst.synthPresetName = preset.name.replace(/^[^\wА-Яа-яЁё]+/, '').trim();
        inst.synthParams = Object.assign({}, SYNTH_DEFAULT_PRESETS.piano.params, JSON.parse(JSON.stringify(preset.params)));
        this.pushLiveParamsToActiveVoices(trackId);
        if (this.isOpen && this.activeTrackId === trackId) {
            this.syncSlidersFromParams();
        }
    }

    // --- МАТЕМАТИКА ВОЛН, РУЧНЫХ ГАРМОНИК И ПУЛЬСАТОРА ---

    evalMorphedWaveWithHarmonics(phase01, morphVal, h2Norm = 0, h3Norm = 0, h5Norm = 0) {
        const p = phase01 - Math.floor(phase01);
        const twoPiP = 2 * Math.PI * p;
        const sine = Math.sin(twoPiP);
        const tri = 1 - 4 * Math.abs(Math.round(p - 0.25) - (p - 0.25));
        const saw = 2 * p - 1;
        const sq = p < 0.5 ? 1 : -1;

        const m = Math.max(0, Math.min(3, morphVal));
        let base;
        if (m <= 1) base = sine * (1 - m) + tri * m;
        else if (m <= 2) base = tri * (2 - m) + saw * (m - 1);
        else base = saw * (3 - m) + sq * (m - 2);

        const harmonicsSum =
            h2Norm * 0.65 * Math.sin(2 * twoPiP) +
            h3Norm * 0.55 * Math.sin(3 * twoPiP) +
            h5Norm * (0.38 * Math.sin(5 * twoPiP) + 0.22 * Math.sin(7 * twoPiP));

        return (base + harmonicsSum) / (1 + (h2Norm + h3Norm + h5Norm) * 0.42);
    }

    getOrCreatePeriodicWave(rawCtx, runtime, morphVal, harm2 = 0, harm3 = 0, harm5 = 0) {
        const qM = Math.round(Math.max(0, Math.min(3, morphVal)) * 20) / 20;
        const qH2 = Math.round((harm2 || 0) / 4) / 25;
        const qH3 = Math.round((harm3 || 0) / 4) / 25;
        const qH5 = Math.round((harm5 || 0) / 4) / 25;
        const cacheKey = `${qM}_${qH2}_${qH3}_${qH5}`;

        if (runtime.periodicWaveCache.has(cacheKey)) {
            return runtime.periodicWaveCache.get(cacheKey);
        }

        const numHarmonics = 32;
        const real = new Float32Array(numHarmonics + 1);
        const imag = new Float32Array(numHarmonics + 1);

        const wSine = qM < 1 ? (1 - qM) : 0;
        const wTri = qM < 1 ? qM : (qM < 2 ? (2 - qM) : 0);
        const wSaw = (qM > 1 && qM <= 2) ? (qM - 1) : (qM > 2 ? (3 - qM) : 0);
        const wSq = qM > 2 ? (qM - 2) : 0;

        for (let n = 1; n <= numHarmonics; n++) {
            let amp = 0;
            if (n === 1) amp += wSine;
            if (wTri > 0 && n % 2 === 1) {
                const sign = ((n - 1) / 2) % 2 === 0 ? 1 : -1;
                amp += wTri * sign * (8 / (Math.PI * Math.PI * n * n));
            }
            if (wSaw > 0) {
                amp += wSaw * ((n % 2 === 1 ? 1 : -1) * (2 / (Math.PI * n)));
            }
            if (wSq > 0 && n % 2 === 1) {
                amp += wSq * (4 / (Math.PI * n));
            }
            imag[n] = amp;
        }

        imag[2] += qH2 * 0.75;
        imag[3] += qH3 * 0.65;
        imag[5] += qH5 * 0.48;
        imag[7] += qH5 * 0.28;

        const wave = rawCtx.createPeriodicWave(real, imag, { disableNormalization: false });
        if (runtime.periodicWaveCache.size > 64) {
            runtime.periodicWaveCache.clear();
        }
        runtime.periodicWaveCache.set(cacheKey, wave);
        return wave;
    }

    getOrCreatePulseGateWave(rawCtx, runtime, dutyPercent = 50) {
        const d = Math.max(0.15, Math.min(0.85, Math.round((dutyPercent || 50) / 5) * 0.05));
        const key = `gate_${d.toFixed(2)}`;
        if (runtime.periodicWaveCache.has(key)) {
            return runtime.periodicWaveCache.get(key);
        }

        const N = 18;
        const real = new Float32Array(N + 1);
        const imag = new Float32Array(N + 1);
        for (let n = 1; n <= N; n++) {
            const sigma = Math.sin((Math.PI * n) / (N + 1)) / ((Math.PI * n) / (N + 1));
            real[n] = (2 / (n * Math.PI)) * Math.sin(n * Math.PI * d) * sigma;
        }
        const wave = rawCtx.createPeriodicWave(real, imag, { disableNormalization: false });
        runtime.periodicWaveCache.set(key, wave);
        return wave;
    }

    getOrCreateTrackRuntime(trackId) {
        if (!this.trackSynthRuntimes.has(trackId)) {
            const rawCtx = Tone.context.rawContext;
            const analyser = rawCtx.createAnalyser();
            analyser.fftSize = 1024;
            analyser.smoothingTimeConstant = 0.55;

            const chain = this.engine.getOrCreateTrackChain(trackId);
            Tone.connect(analyser, chain.input);

            this.trackSynthRuntimes.set(trackId, {
                analyser,
                connectedChainInput: chain.input,
                activeVoices: new Set(),
                periodicWaveCache: new Map()
            });
        } else {
            const rt = this.trackSynthRuntimes.get(trackId);
            const chain = this.engine.getOrCreateTrackChain(trackId);
            if (rt.connectedChainInput !== chain.input) {
                try { rt.analyser.disconnect(); } catch (e) {}
                Tone.connect(rt.analyser, chain.input);
                rt.connectedChainInput = chain.input;
            }
        }
        return this.trackSynthRuntimes.get(trackId);
    }

    disposeTrackRuntime(trackId) {
        const rt = this.trackSynthRuntimes.get(trackId);
        if (!rt) return;
        rt.activeVoices.forEach(v => {
            try { v.stopNow(); } catch (e) {}
        });
        rt.activeVoices.clear();
        rt.periodicWaveCache.clear();
        try { rt.analyser.disconnect(); } catch (e) {}
        this.trackSynthRuntimes.delete(trackId);
    }

    // --- ПОЛНАЯ АРХИТЕКТУРА ГОЛОСА С ПОДДЕРЖКОЙ LIVE MORPHING УДЕРЖИВАЕМОЙ НОТЫ ---

    _spawnSynthVoice(rawCtx, runtimeCache, params, midiPitch, velocity, startTime, scheduledHoldDur, destinationNode, activeVoicesSet = null) {
        let curAtk = Math.max(0.004, parseFloat(params.attack) || 0.02);
        let curDec = Math.max(0.02, parseFloat(params.decay) || 0.3);
        let curSus = Math.max(0.001, Math.min(1.0, parseFloat(params.sustain) ?? 0.7));
        let curRel = Math.max(0.02, Math.min(3.5, parseFloat(params.release) || 0.3));

        const baseFreq = 440 * Math.pow(2, (midiPitch - 69) / 12);
        const mix2 = Math.max(0, Math.min(1, (params.oscMix || 0) / 100));
        const mix1 = 1.0 - mix2 * 0.55;
        const subLvl = Math.max(0, Math.min(0.8, (params.subLevel || 0) / 100));

        const oscNodes = [];
        const allNodes = [];

        // Создаем все модули голоса сразу (с нулевым уровнем, если выключены),
        // чтобы при движении ЛЮБОГО ползунка во время удержания клавиши звук плавно менялся налету!

        // 1. Осциллятор 1
        const osc1 = rawCtx.createOscillator();
        osc1.setPeriodicWave(this.getOrCreatePeriodicWave(rawCtx, runtimeCache, params.osc1Wave, params.harm2, params.harm3, params.harm5));
        osc1.frequency.setValueAtTime(baseFreq, startTime);
        const gain1 = rawCtx.createGain();
        gain1.gain.setValueAtTime(mix1 * 0.52, startTime);
        oscNodes.push(osc1);
        allNodes.push(osc1, gain1);

        // 2. Осциллятор 2
        const osc2 = rawCtx.createOscillator();
        osc2.setPeriodicWave(this.getOrCreatePeriodicWave(rawCtx, runtimeCache, params.osc2Wave, params.harm2 * 0.5, params.harm3 * 0.5, params.harm5 * 0.5));
        const octMult = Math.pow(2, parseInt(params.octave2 || 0, 10));
        osc2.frequency.setValueAtTime(baseFreq * octMult, startTime);
        osc2.detune.setValueAtTime(parseFloat(params.detune) || 0, startTime);
        const gain2 = rawCtx.createGain();
        gain2.gain.setValueAtTime(mix2 * 0.52, startTime);
        oscNodes.push(osc2);
        allNodes.push(osc2, gain2);

        // 3. Суб-осциллятор (-1 октава)
        const subOsc = rawCtx.createOscillator();
        subOsc.type = 'sine';
        subOsc.frequency.setValueAtTime(baseFreq * 0.5, startTime);
        const subGain = rawCtx.createGain();
        subGain.gain.setValueAtTime(subLvl * 0.48, startTime);
        oscNodes.push(subOsc);
        allNodes.push(subOsc, subGain);

        // 4. Резонансный Lowpass-фильтр
        const filter = rawCtx.createBiquadFilter();
        filter.type = 'lowpass';
        const baseCutoff = Math.max(60, Math.min(16000, parseFloat(params.cutoff) || 2400));
        const envAmt = (parseFloat(params.filterEnvAmt) || 0) / 100;
        const peakCutoff = Math.min(18000, baseCutoff + envAmt * 7500);

        filter.Q.setValueAtTime(Math.max(0.5, Math.min(16, parseFloat(params.resonance) || 1.0)), startTime);
        filter.frequency.setValueAtTime(baseCutoff, startTime);
        if (envAmt > 0.01) {
            filter.frequency.linearRampToValueAtTime(peakCutoff, startTime + curAtk);
            filter.frequency.setTargetAtTime(
                Math.max(60, baseCutoff + (peakCutoff - baseCutoff) * curSus * 0.4),
                startTime + curAtk,
                Math.max(0.02, curDec / 3)
            );
        }
        allNodes.push(filter);

        osc1.connect(gain1); gain1.connect(filter);
        osc2.connect(gain2); gain2.connect(filter);
        subOsc.connect(subGain); subGain.connect(filter);

        // 5. LFO Вибрато и фильтра
        const lfoDepth = (parseFloat(params.lfoDepth) || 0) / 100;
        const lfoOsc = rawCtx.createOscillator();
        lfoOsc.type = 'sine';
        lfoOsc.frequency.setValueAtTime(Math.max(0.2, parseFloat(params.lfoRate) || 4.0), startTime);

        const lfoPitchGain = rawCtx.createGain();
        lfoPitchGain.gain.setValueAtTime(lfoDepth * 28, startTime);
        lfoOsc.connect(lfoPitchGain);
        lfoPitchGain.connect(osc1.detune);
        lfoPitchGain.connect(osc2.detune);

        const lfoFilterGain = rawCtx.createGain();
        lfoFilterGain.gain.setValueAtTime(lfoDepth * 420, startTime);
        lfoOsc.connect(lfoFilterGain);
        lfoFilterGain.connect(filter.frequency);
        oscNodes.push(lfoOsc);
        allNodes.push(lfoOsc, lfoPitchGain, lfoFilterGain);

        // 6. Ритмический пульсатор (RATE + REPEAT + PULSE)
        const pRate = parseFloat(params.pulseRate) || 0;
        const pDepth = (pRate > 0.05) ? Math.max(0, Math.min(1, (parseFloat(params.pulseDepth) || 0) / 100)) : 0;
        const rhythmGain = rawCtx.createGain();
        rhythmGain.gain.setValueAtTime(1.0 - pDepth * 0.5, startTime);

        const pulseOsc = rawCtx.createOscillator();
        pulseOsc.setPeriodicWave(this.getOrCreatePulseGateWave(rawCtx, runtimeCache, params.pulseDuty));
        pulseOsc.frequency.setValueAtTime(Math.max(0.1, pRate), startTime);

        const pulseModGain = rawCtx.createGain();
        pulseModGain.gain.setValueAtTime(pDepth * 0.5, startTime);
        pulseOsc.connect(pulseModGain);
        pulseModGain.connect(rhythmGain.gain);
        oscNodes.push(pulseOsc);
        allNodes.push(rhythmGain, pulseOsc, pulseModGain);

        // 7. Плавающая громкость (FLOAT VOL)
        const swellDepth = Math.max(0, Math.min(0.98, (parseFloat(params.floatSwell) || 0) / 100));
        const swellGain = rawCtx.createGain();
        swellGain.gain.setValueAtTime(1.0 - swellDepth * 0.5, startTime);

        const swellOsc = rawCtx.createOscillator();
        swellOsc.type = 'sine';
        swellOsc.frequency.setValueAtTime(0.32, startTime);
        const swellMod = rawCtx.createGain();
        swellMod.gain.setValueAtTime(swellDepth * 0.5, startTime);
        swellOsc.connect(swellMod);
        swellMod.connect(swellGain.gain);
        oscNodes.push(swellOsc);
        allNodes.push(swellGain, swellOsc, swellMod);

        // 8. Плавающая панорама и приближение/удаление (FLOAT PAN)
        const panAmt = Math.max(0, Math.min(1, (parseFloat(params.floatPan) || 0) / 100));
        const distGain = rawCtx.createGain();
        distGain.gain.setValueAtTime(1.0 - panAmt * 0.24, startTime);
        const distOsc = rawCtx.createOscillator();
        distOsc.type = 'triangle';
        distOsc.frequency.setValueAtTime(0.44, startTime);
        const distMod = rawCtx.createGain();
        distMod.gain.setValueAtTime(panAmt * 0.24, startTime);
        distOsc.connect(distMod);
        distMod.connect(distGain.gain);
        oscNodes.push(distOsc);
        allNodes.push(distGain, distOsc, distMod);

        let panner = null;
        let panMod = null;
        if (typeof rawCtx.createStereoPanner === 'function') {
            panner = rawCtx.createStereoPanner();
            const panOsc = rawCtx.createOscillator();
            panOsc.type = 'sine';
            panOsc.frequency.setValueAtTime(0.22, startTime);
            panMod = rawCtx.createGain();
            panMod.gain.setValueAtTime(panAmt * 0.92, startTime);
            panOsc.connect(panMod);
            panMod.connect(panner.pan);
            oscNodes.push(panOsc);
            allNodes.push(panner, panOsc, panMod);
        }

        // 9. Амплитудная огибающая ADSR
        const ampEnv = rawCtx.createGain();
        const peakAmp = Math.max(0.02, Math.min(1.4, velocity * 0.76));
        const initSusAmp = Math.max(0.0005, peakAmp * curSus);

        ampEnv.gain.setValueAtTime(0.0001, startTime);
        ampEnv.gain.linearRampToValueAtTime(peakAmp, startTime + curAtk);
        ampEnv.gain.setTargetAtTime(initSusAmp, startTime + curAtk, Math.max(0.015, curDec / 3));

        // Последовательная коммутация тракта голоса
        filter.connect(rhythmGain);
        rhythmGain.connect(swellGain);
        swellGain.connect(distGain);
        if (panner) {
            distGain.connect(panner);
            panner.connect(ampEnv);
        } else {
            distGain.connect(ampEnv);
        }

        if (destinationNode instanceof AudioNode) {
            ampEnv.connect(destinationNode);
        } else {
            Tone.connect(ampEnv, destinationNode);
        }
        allNodes.push(ampEnv);

        let isReleased = false;

        const cleanupVoice = () => {
            if (activeVoicesSet) activeVoicesSet.delete(voiceHandle);
            for (let i = 0; i < allNodes.length; i++) {
                try { allNodes[i].disconnect(); } catch (e) {}
            }
        };

        const voiceHandle = {
            /**
             * Плавная перестройка всех параметров УЖЕ звучащей ноты в реальном времени (0 щелчков!)
             */
            updateParamsLive: (newP) => {
                if (isReleased) return;
                const t = rawCtx.currentTime;
                const glide = 0.016; // 16 мс сглаживания против треска

                curRel = Math.max(0.02, Math.min(3.5, parseFloat(newP.release) || 0.3));
                const newSus = Math.max(0.001, Math.min(1.0, parseFloat(newP.sustain) ?? 0.7));

                // Формы волн и ручные гармоники
                osc1.setPeriodicWave(this.getOrCreatePeriodicWave(rawCtx, runtimeCache, newP.osc1Wave, newP.harm2, newP.harm3, newP.harm5));
                osc2.setPeriodicWave(this.getOrCreatePeriodicWave(rawCtx, runtimeCache, newP.osc2Wave, newP.harm2 * 0.5, newP.harm3 * 0.5, newP.harm5 * 0.5));

                // Микс, октава 2, расстройка и суб-бас
                const m2 = Math.max(0, Math.min(1, (newP.oscMix || 0) / 100));
                const m1 = 1.0 - m2 * 0.55;
                gain1.gain.setTargetAtTime(m1 * 0.52, t, glide);
                gain2.gain.setTargetAtTime(m2 * 0.52, t, glide);
                osc2.frequency.setTargetAtTime(baseFreq * Math.pow(2, parseInt(newP.octave2 || 0, 10)), t, glide);
                osc2.detune.setTargetAtTime(parseFloat(newP.detune) || 0, t, glide);
                subGain.gain.setTargetAtTime(Math.max(0, Math.min(0.8, (newP.subLevel || 0) / 100)) * 0.48, t, glide);

                // Фильтр Cutoff + Resonance
                const newCut = Math.max(60, Math.min(16000, parseFloat(newP.cutoff) || 2400));
                const newEnvAmt = (parseFloat(newP.filterEnvAmt) || 0) / 100;
                const targetCut = Math.min(18000, newCut + newEnvAmt * 7500 * newSus * 0.4);
                filter.frequency.cancelScheduledValues(t);
                filter.frequency.setTargetAtTime(targetCut, t, glide);
                filter.Q.setTargetAtTime(Math.max(0.5, Math.min(16, parseFloat(newP.resonance) || 1.0)), t, glide);

                // LFO Вибрато
                const newLfoD = (parseFloat(newP.lfoDepth) || 0) / 100;
                lfoOsc.frequency.setTargetAtTime(Math.max(0.2, parseFloat(newP.lfoRate) || 4.0), t, glide);
                lfoPitchGain.gain.setTargetAtTime(newLfoD * 28, t, glide);
                lfoFilterGain.gain.setTargetAtTime(newLfoD * 420, t, glide);

                // Ритмический пульсатор (RATE / REPEAT / PULSE)
                const newPRate = parseFloat(newP.pulseRate) || 0;
                const newPDepth = (newPRate > 0.05) ? Math.max(0, Math.min(1, (parseFloat(newP.pulseDepth) || 0) / 100)) : 0;
                pulseOsc.setPeriodicWave(this.getOrCreatePulseGateWave(rawCtx, runtimeCache, newP.pulseDuty));
                pulseOsc.frequency.setTargetAtTime(Math.max(0.1, newPRate), t, glide);
                rhythmGain.gain.setTargetAtTime(1.0 - newPDepth * 0.5, t, glide);
                pulseModGain.gain.setTargetAtTime(newPDepth * 0.5, t, glide);

                // Плавающая атмосфера (FLOAT VOL + FLOAT PAN)
                const newSwell = Math.max(0, Math.min(0.98, (parseFloat(newP.floatSwell) || 0) / 100));
                swellGain.gain.setTargetAtTime(1.0 - newSwell * 0.5, t, glide);
                swellMod.gain.setTargetAtTime(newSwell * 0.5, t, glide);

                const newPan = Math.max(0, Math.min(1, (parseFloat(newP.floatPan) || 0) / 100));
                distGain.gain.setTargetAtTime(1.0 - newPan * 0.24, t, glide);
                distMod.gain.setTargetAtTime(newPan * 0.24, t, glide);
                if (panMod) panMod.gain.setTargetAtTime(newPan * 0.92, t, glide);

                // Если фаза атаки уже прошла — живьем подстраиваем громкость удержания Sustain!
                if (t >= startTime + curAtk * 0.8 && scheduledHoldDur === null) {
                    curSus = newSus;
                    ampEnv.gain.cancelScheduledValues(t);
                    ampEnv.gain.setTargetAtTime(Math.max(0.0005, peakAmp * curSus), t, 0.025);
                }
            },

            releaseVoice: (relTimeArg) => {
                if (isReleased) return;
                isReleased = true;
                const relAt = relTimeArg !== undefined ? Math.max(rawCtx.currentTime, relTimeArg) : rawCtx.currentTime;
                const stopAt = relAt + curRel + 0.05;
                try {
                    ampEnv.gain.cancelScheduledValues(relAt);
                    ampEnv.gain.setValueAtTime(Math.max(0.0002, ampEnv.gain.value || initSusAmp), relAt);
                    ampEnv.gain.exponentialRampToValueAtTime(0.0001, stopAt - 0.015);
                    for (let i = 0; i < oscNodes.length; i++) {
                        oscNodes[i].stop(stopAt);
                    }
                } catch (e) {
                    cleanupVoice();
                }
            },

            stopNow: () => {
                isReleased = true;
                for (let i = 0; i < oscNodes.length; i++) {
                    try { oscNodes[i].stop(); } catch (e) {}
                }
                cleanupVoice();
            }
        };

        if (activeVoicesSet) activeVoicesSet.add(voiceHandle);
        osc1.onended = cleanupVoice;

        for (let i = 0; i < oscNodes.length; i++) {
            oscNodes[i].start(startTime);
        }

        if (scheduledHoldDur !== null && scheduledHoldDur !== undefined) {
            const releaseStart = startTime + Math.max(0.04, scheduledHoldDur);
            const stopAt = releaseStart + curRel + 0.05;
            ampEnv.gain.setValueAtTime(initSusAmp, Math.max(startTime + curAtk + 0.005, releaseStart));
            ampEnv.gain.exponentialRampToValueAtTime(0.0001, stopAt - 0.015);
            for (let i = 0; i < oscNodes.length; i++) {
                oscNodes[i].stop(stopAt);
            }
        }

        return voiceHandle;
    }

    startSustainedVoice(trackId, midiPitch, velocity = 0.85) {
        const params = this.ensureTrackSynthParams(trackId);
        const runtime = this.getOrCreateTrackRuntime(trackId);
        const rawCtx = Tone.context.rawContext;

        if (runtime.activeVoices.size >= 12) {
            const oldest = runtime.activeVoices.values().next().value;
            if (oldest) oldest.stopNow();
        }

        return this._spawnSynthVoice(
            rawCtx,
            runtime,
            params,
            midiPitch,
            velocity,
            rawCtx.currentTime,
            null,
            runtime.analyser,
            runtime.activeVoices
        );
    }

    triggerTrackNote(trackId, midiPitch, durationSec, time, velocity = 0.8) {
        const params = this.ensureTrackSynthParams(trackId);
        const runtime = this.getOrCreateTrackRuntime(trackId);
        const rawCtx = Tone.context.rawContext;

        if (runtime.activeVoices.size >= 12) {
            const oldest = runtime.activeVoices.values().next().value;
            if (oldest) oldest.stopNow();
        }

        const now = time !== undefined ? Math.max(rawCtx.currentTime, time) : rawCtx.currentTime;
        this._spawnSynthVoice(
            rawCtx,
            runtime,
            params,
            midiPitch,
            velocity,
            now,
            Math.max(0.04, durationSec || 0.35),
            runtime.analyser,
            runtime.activeVoices
        );
    }

    scheduleOfflineTrack(rawOfflineCtx, inst, notes, secondsPerSlot, targetInputNode) {
        const params = Object.assign({}, SYNTH_DEFAULT_PRESETS.piano.params, inst.synthParams || {});
        const offlineWaveCache = { periodicWaveCache: new Map() };
        const trackVolumeFactor = (inst.volume ?? 100) / 100;

        notes.forEach(note => {
            const startSec = note.start * secondsPerSlot;
            const holdDur = Math.max(0.04, note.duration * secondsPerSlot);
            const velocity = ((note.velocity ?? 100) / 127) * trackVolumeFactor;

            this._spawnSynthVoice(
                rawOfflineCtx,
                offlineWaveCache,
                params,
                note.pitch,
                velocity,
                startSec,
                holdDur,
                targetInputNode,
                null
            );
        });
    }

    // --- НЕЗАВИСИМЫЙ ВВОД НОТ С КЛАВИАТУРЫ ПК (НЕ СБИВАЕТСЯ ПРИ ПЕРЕТАСКИВАНИИ БЕГУНКОВ МЫШЬЮ!) ---

    _isTypingInTextField() {
        const el = document.activeElement;
        if (!el) return false;
        const tag = el.tagName;
        if (tag === 'TEXTAREA') return true;
        if (tag === 'INPUT') {
            // ВАЖНО: игнорируем ползунки type="range", checkbox и кнопки — блокируем только реальный ввод текста!
            const type = (el.type || 'text').toLowerCase();
            return ['text', 'password', 'number', 'search', 'email', 'url'].includes(type);
        }
        return el.isContentEditable === true;
    }

    bindComputerKeyboard() {
        window.addEventListener('keydown', async (e) => {
            if (!this.isOpen || !this.activeTrackId) return;

            // Блокируем горячие клавиши пианино ТОЛЬКО если курсор мигает в текстовом поле названия!
            if (this._isTypingInTextField()) {
                return;
            }
            if (e.ctrlKey || e.metaKey || e.altKey) return;

            // Переключение октавы стрелочками клавиатуры
            if (e.code === 'ArrowLeft' || e.code === 'ArrowDown') {
                e.preventDefault();
                e.stopImmediatePropagation();
                this.changeOctave(-1);
                return;
            }
            if (e.code === 'ArrowRight' || e.code === 'ArrowUp') {
                e.preventDefault();
                e.stopImmediatePropagation();
                this.changeOctave(1);
                return;
            }

            // Клавиши фортепианной октавы A-S-D-F-G-H-J-K + диезы W-E, T-Y-U
            const semiOffset = PC_KEYBOARD_SEMITONES[e.code];
            if (semiOffset !== undefined) {
                e.preventDefault();
                e.stopImmediatePropagation();
                if (e.repeat || this.heldKeyboardVoices.has(e.code)) return;

                if (Tone.context.state !== 'running') {
                    await Tone.start();
                }
                this.engine.ensureAudioEngineReady();

                const midi = (this.currentOctave + 1) * 12 + semiOffset;
                const voice = this.startSustainedVoice(this.activeTrackId, midi, 0.88);
                this.heldKeyboardVoices.set(e.code, { voice, semiOffset });
                this.setMiniKeyVisualState(semiOffset, true);
            }
        }, true);

        window.addEventListener('keyup', (e) => {
            const held = this.heldKeyboardVoices.get(e.code);
            if (!held) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            held.voice.releaseVoice();
            this.heldKeyboardVoices.delete(e.code);
            this.setMiniKeyVisualState(held.semiOffset, false);
        }, true);

        window.addEventListener('blur', () => this.releaseAllHeldNotes());
    }

    releaseAllHeldNotes() {
        this.heldKeyboardVoices.forEach(({ voice, semiOffset }) => {
            try { voice.releaseVoice(); } catch (e) {}
            this.setMiniKeyVisualState(semiOffset, false);
        });
        this.heldKeyboardVoices.clear();

        if (this.activeMouseVoice) {
            try { this.activeMouseVoice.voice.releaseVoice(); } catch (e) {}
            this.setMiniKeyVisualState(this.activeMouseVoice.semiOffset, false);
            this.activeMouseVoice = null;
        }
    }

    changeOctave(delta) {
        const nextOct = Math.max(1, Math.min(6, this.currentOctave + delta));
        if (nextOct === this.currentOctave) return;
        this.releaseAllHeldNotes();
        this.currentOctave = nextOct;
        this.updateMiniKeyboardLabels();
    }

    setMiniKeyVisualState(semiOffset, isPlaying) {
        if (!this.windowEl) return;
        const btn = this.windowEl.querySelector(`.sl-key-btn[data-semi="${semiOffset}"]`);
        if (btn) btn.classList.toggle('playing', isPlaying);
    }

    updateMiniKeyboardLabels() {
        if (!this.windowEl) return;
        const badge = document.getElementById('sl-oct-badge');
        if (badge) badge.textContent = `C${this.currentOctave} – C${this.currentOctave + 1}`;

        const noteNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B', 'C'];
        this.windowEl.querySelectorAll('.sl-key-btn').forEach(btn => {
            const semi = parseInt(btn.dataset.semi, 10);
            const oct = semi === 12 ? (this.currentOctave + 1) : this.currentOctave;
            const noteSpan = btn.querySelector('.k-note');
            if (noteSpan) {
                noteSpan.textContent = (semi === 0 || semi === 12) ? `${noteNames[semi]}${oct}` : noteNames[semi];
            }
        });
    }

    // --- ИНТЕРФЕЙС ОКНА СИНТЕЗАТОРА ---

    initWindow() {
        if (document.getElementById('synth-lab-window')) return;

        // tabindex="-1" не дает ползункам перехватывать клавиатурный фокус у музыкальной клавиатуры ПК!
        const rowHtml = (key, label, min, max, step, val) => `
            <div class="sl-slider-row" data-param-row="${key}">
                <span class="sl-param-label" data-edu="${key}">${label}</span>
                <input type="range" tabindex="-1" class="sl-range" data-param="${key}" data-edu="${key}" min="${min}" max="${max}" step="${step}" value="${val}">
                <span class="sl-param-val" id="sl-val-${key}"></span>
            </div>
        `;

        const keyDefs = [
            { semi: 0,  black: false }, { semi: 1,  black: true  }, { semi: 2,  black: false },
            { semi: 3,  black: true  }, { semi: 4,  black: false }, { semi: 5,  black: false },
            { semi: 6,  black: true  }, { semi: 7,  black: false }, { semi: 8,  black: true  },
            { semi: 9,  black: false }, { semi: 10, black: true  }, { semi: 11, black: false },
            { semi: 12, black: false }
        ];

        const win = document.createElement('div');
        win.id = 'synth-lab-window';
        win.className = 'synth-lab-window';
        win.innerHTML = `
            <div class="sl-header" id="sl-drag-header">
                <div class="sl-title-wrap">
                    <span class="sl-badge">🌈 SYNTH LAB</span>
                    <input type="text" id="sl-preset-name-input" class="sl-name-input" placeholder="Название тембра..." title="Введите название пресета (нажмите Enter для завершения ввода)">
                </div>

                <div class="sl-preset-bar">
                    <div class="sl-dropdown-wrap" id="sl-preset-dropdown-wrap">
                        <button type="button" tabindex="-1" class="sl-dropdown-trigger" id="sl-dropdown-trigger" title="Выбрать базовый или облачный пресет из папки Presets">
                            <span class="sl-dropdown-trigger-label" id="sl-dropdown-current-label">🌌 Синт-пэд</span>
                            <span>▾</span>
                        </button>
                        <div class="sl-dropdown-menu" id="sl-dropdown-menu"></div>
                    </div>

                    <button type="button" tabindex="-1" id="sl-btn-save-cloud" class="sl-btn cloud-save" title="Сохранить тембр в общую папку Presets на Google Диске">☁️ В Presets</button>
                    <button type="button" tabindex="-1" id="sl-btn-import-preset" class="sl-btn" title="Импортировать пресет из текстового файла">📥 Импорт</button>
                    <button type="button" tabindex="-1" id="sl-btn-export-preset" class="sl-btn" title="Экспортировать пресет в текстовый файл с вашим никнеймом">📤 Экспорт</button>
                    <button type="button" tabindex="-1" id="sl-btn-close" class="sl-close-btn" title="Закрыть окно">&times;</button>
                </div>
            </div>

            <div class="sl-content">
                <!-- Центральная визуализация звуковой волны -->
                <div class="sl-scope-stage">
                    <canvas id="sl-scope-canvas" class="sl-scope-canvas" width="900" height="128"></canvas>
                    <div class="sl-scope-overlay-top">
                        <span>Синтезируй собственнный звук!</span>
                        <span id="sl-scope-mode-pill" class="sl-scope-mode-pill">МОДЕЛЬ ВОЛНЫ</span>
                    </div>
                </div>

                <div class="sl-modules-grid">
                    <!-- 1. Осцилляторы + Ручные гармоники -->
                    <div class="sl-module-card">
                        <div class="sl-module-title"><span>1. Генераторы и Гармоники</span><span>OSC + HARM</span></div>
                        ${rowHtml('osc1Wave', 'WAVE 1', 0, 3, 0.05, 0)}
                        ${rowHtml('osc2Wave', 'WAVE 2', 0, 3, 0.05, 2)}
                        ${rowHtml('oscMix',   'MIX 1/2', 0, 100, 1, 35)}
                        ${rowHtml('detune',   'DETUNE', 0, 50, 1, 10)}
                        ${rowHtml('octave2',  'OCT 2', -1, 1, 1, 0)}
                        ${rowHtml('subLevel', 'SUB BASS', 0, 100, 1, 20)}
                        ${rowHtml('harm2',    'HARM 2', 0, 100, 1, 0)}
                        ${rowHtml('harm3',    'HARM 3', 0, 100, 1, 0)}
                        ${rowHtml('harm5',    'HARM 5+', 0, 100, 1, 0)}
                    </div>

                    <!-- 2. Фильтр и Вибрато LFO -->
                    <div class="sl-module-card">
                        <div class="sl-module-title"><span>2. Фильтр тембра и Вибрато</span><span>VCF / LFO</span></div>
                        ${rowHtml('cutoff',       'CUTOFF', 80, 14000, 20, 2400)}
                        ${rowHtml('resonance',    'RES', 0.5, 14, 0.1, 1.5)}
                        ${rowHtml('filterEnvAmt', 'ENV → FLT', 0, 100, 1, 35)}
                        ${rowHtml('lfoRate',      'LFO RATE', 0.2, 14, 0.1, 4.5)}
                        ${rowHtml('lfoDepth',     'LFO DEPTH', 0, 100, 1, 15)}
                    </div>

                    <!-- 3. Ритмический пульсатор и Плавающая атмосфера -->
                    <div class="sl-module-card">
                        <div class="sl-module-title"><span>3. Ритмика и Атмосфера</span><span>RHYTHM / AIR</span></div>
                        ${rowHtml('pulseRate',  'RATE', 0, 16, 0.2, 0)}
                        ${rowHtml('pulseDepth', 'REPEAT', 0, 100, 1, 0)}
                        ${rowHtml('pulseDuty',  'PULSE', 15, 85, 1, 50)}
                        <div style="height:3px; border-bottom:1px solid #232a3a; margin:1px 0;"></div>
                        ${rowHtml('floatPan',   'FLOAT PAN', 0, 100, 1, 15)}
                        ${rowHtml('floatSwell', 'FLOAT VOL', 0, 100, 1, 0)}
                    </div>

                    <!-- 4. ADSR: слева 1 колонка бегунков, справа — интерактивный многоугольник -->
                    <div class="sl-module-card" style="grid-column: 1 / -1;">
                        <div class="sl-module-title"><span>4. Огибающая жизни звука (ADSR Envelope)</span><span>AMP ADSR</span></div>
                        <div class="sl-adsr-split">
                            <div class="sl-adsr-sliders-col">
                                ${rowHtml('attack',  'ATK', 0.005, 1.5, 0.005, 0.02)}
                                ${rowHtml('decay',   'DEC', 0.04, 1.8, 0.02, 0.35)}
                                ${rowHtml('sustain', 'SUS', 0, 1, 0.01, 0.75)}
                                ${rowHtml('release', 'REL', 0.03, 2.5, 0.02, 0.4)}
                            </div>
                            <div class="sl-adsr-graph-box">
                                <canvas id="sl-adsr-canvas" class="sl-adsr-canvas" width="380" height="98"></canvas>
                            </div>
                        </div>
                    </div>
                </div>

                <!-- Нижняя панель игры с клавиатуры ПК и выбора октавы -->
                <div class="sl-test-kbd-bar">
                    <div class="sl-octave-ctrl">
                        <span>Октава (стрелки ← →):</span>
                        <button type="button" tabindex="-1" class="sl-oct-btn" id="sl-oct-down" title="Октава вниз (стрелка ←)">◀</button>
                        <span class="sl-oct-badge" id="sl-oct-badge">C4 – C5</span>
                        <button type="button" tabindex="-1" class="sl-oct-btn" id="sl-oct-up" title="Октава вверх (стрелка →)">▶</button>
                    </div>
                    <div class="sl-mini-keys">
                        ${keyDefs.map((k, idx) => `
                            <button type="button" tabindex="-1" class="sl-key-btn ${k.black ? 'black-key' : ''}" data-semi="${k.semi}">
                                <span class="k-note"></span>
                                <span class="k-bind">${PC_KEY_HINTS[idx]}</span>
                            </button>
                        `).join('')}
                    </div>
                </div>
            </div>
        `;

        document.body.appendChild(win);
        this.windowEl = win;
        this.scopeCanvas = document.getElementById('sl-scope-canvas');
        this.scopeCtx = this.scopeCanvas.getContext('2d');
        this.adsrCanvas = document.getElementById('sl-adsr-canvas');
        this.adsrCtx = this.adsrCanvas.getContext('2d');

        this.makeDraggable(win, document.getElementById('sl-drag-header'));
        this.updateMiniKeyboardLabels();

        document.getElementById('sl-btn-close').onclick = () => this.close();
        document.getElementById('sl-oct-down').onclick = (e) => { e.currentTarget.blur(); this.changeOctave(-1); };
        document.getElementById('sl-oct-up').onclick = (e) => { e.currentTarget.blur(); this.changeOctave(1); };

        // Поле ввода названия тембра (по Enter снимаем фокус, возвращая управление музыкальной клавиатуре)
        const nameInput = document.getElementById('sl-preset-name-input');
        nameInput.addEventListener('input', () => {
            if (!this.activeTrackId) return;
            const inst = this.editor.instrumentTypes[this.activeTrackId];
            if (inst) {
                inst.synthPresetName = nameInput.value;
            }
        });
        nameInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === 'Escape') {
                nameInput.blur();
            }
        });

        // Клик в любое свободное место окна синтезатора снимает текстовый фокус с поля имени
        win.addEventListener('mousedown', (e) => {
            if (e.target !== nameInput && document.activeElement === nameInput) {
                nameInput.blur();
            }
        });

        // Кастомный выпадающий список пресетов
        const ddTrigger = document.getElementById('sl-dropdown-trigger');
        const ddMenu = document.getElementById('sl-dropdown-menu');
        ddTrigger.onclick = (e) => {
            e.stopPropagation();
            ddTrigger.blur();
            this.isDropdownOpen = !this.isDropdownOpen;
            ddMenu.classList.toggle('open', this.isDropdownOpen);
            if (this.isDropdownOpen) {
                this.renderPresetDropdownMenu();
                if (this.cloudPresets.length === 0 && navigator.onLine) {
                    this.loadCloudPresetsList(false);
                }
            }
        };

        window.addEventListener('mousedown', (e) => {
            if (this.isDropdownOpen && !e.target.closest('#sl-preset-dropdown-wrap')) {
                this.isDropdownOpen = false;
                ddMenu.classList.remove('open');
            }
        });

        // Кнопки Облака, Экспорта и Импорта
        document.getElementById('sl-btn-save-cloud').onclick = (e) => { e.currentTarget.blur(); this.saveCurrentPresetToCloud(); };
        document.getElementById('sl-btn-export-preset').onclick = (e) => { e.currentTarget.blur(); this.exportPresetToFile(); };
        document.getElementById('sl-btn-import-preset').onclick = (e) => { e.currentTarget.blur(); this.presetFileInput?.click(); };

        // Обработка всех ползунков: ЖИВОЙ морфинг зажатой ноты + цветовая индикация + сброс фокуса для клавиатуры ПК!
        win.querySelectorAll('.sl-range').forEach(slider => {
            slider.addEventListener('input', (e) => {
                if (!this.activeTrackId) return;
                const key = e.target.dataset.param;
                const val = parseFloat(e.target.value);
                const min = parseFloat(e.target.min) || 0;
                const max = parseFloat(e.target.max) || 100;
                const sliderNorm = (val - min) / Math.max(0.0001, max - min);

                const params = this.ensureTrackSynthParams(this.activeTrackId);
                params[key] = val;

                const inst = this.editor.instrumentTypes[this.activeTrackId];
                if (inst) inst.synthPresetId = 'custom';

                // Локальный контрастный сдвиг (-22°..+22°) от конкретного двигаемого ползунка
                const localContrastShift = (sliderNorm - 0.5) * 44;

                this.updateParamValueText(key, val);
                this.pushLiveParamsToActiveVoices(this.activeTrackId);
                this.updateWindowColorTheme(localContrastShift);
                this.drawAdsrPolygon();
            });

            slider.addEventListener('mouseup', () => slider.blur());
            slider.addEventListener('change', () => slider.blur());
        });

        // Учебные всплывающие подсказки при долгом наведении (650 мс)
        win.querySelectorAll('[data-edu]').forEach(el => {
            el.addEventListener('mouseenter', (e) => {
                this.scheduleEduTooltip(el.dataset.edu, e.clientX, e.clientY);
            });
            el.addEventListener('mousemove', (e) => {
                if (!this.eduTooltipEl || this.eduTooltipEl.style.display !== 'block') {
                    this.scheduleEduTooltip(el.dataset.edu, e.clientX, e.clientY);
                }
            });
            el.addEventListener('mouseleave', () => this.hideEduTooltip());
            el.addEventListener('mousedown', () => this.hideEduTooltip());
        });

        // Удержание нот мышкой на мини-клавиатуре
        const stopMouseNote = () => {
            if (this.activeMouseVoice) {
                this.activeMouseVoice.voice.releaseVoice();
                this.setMiniKeyVisualState(this.activeMouseVoice.semiOffset, false);
                this.activeMouseVoice = null;
            }
        };

        win.querySelectorAll('.sl-key-btn').forEach(btn => {
            btn.addEventListener('mousedown', async (e) => {
                if (e.button !== 0 || !this.activeTrackId) return;
                e.preventDefault();
                btn.blur();
                stopMouseNote();

                if (Tone.context.state !== 'running') {
                    await Tone.start();
                }
                this.engine.ensureAudioEngineReady();

                const semiOffset = parseInt(btn.dataset.semi, 10);
                const midi = (this.currentOctave + 1) * 12 + semiOffset;
                const voice = this.startSustainedVoice(this.activeTrackId, midi, 0.88);
                this.activeMouseVoice = { voice, semiOffset };
                this.setMiniKeyVisualState(semiOffset, true);
            });
            btn.addEventListener('mouseleave', stopMouseNote);
        });
        window.addEventListener('mouseup', stopMouseNote);
    }

    // --- ОБЛАЧНАЯ БИБЛИОТЕКА ПРЕСЕТОВ В ПАПКЕ PRESETS НА GOOGLE ДИСКЕ ---

    async loadCloudPresetsList(silent = false) {
        const gasUrl = this.getGasUrl();
        if (!gasUrl || !navigator.onLine || this.isLoadingCloudPresets) return;

        this.isLoadingCloudPresets = true;
        if (!silent && this.isDropdownOpen) this.renderPresetDropdownMenu();

        try {
            const resp = await fetch(gasUrl, {
                method: 'POST',
                mode: 'cors',
                redirect: 'follow',
                headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                body: JSON.stringify({ action: 'getSynthPresets' })
            });
            const res = await resp.json();
            if (res && res.success && Array.isArray(res.presets)) {
                this.cloudPresets = res.presets;
                try {
                    localStorage.setItem('daw_synth_cloud_presets_list', JSON.stringify(res.presets));
                } catch (e) {}
            }
        } catch (err) {
            console.warn('[SynthLab] Не удалось загрузить список облачных пресетов:', err);
            try {
                const cached = localStorage.getItem('daw_synth_cloud_presets_list');
                if (cached) this.cloudPresets = JSON.parse(cached);
            } catch (e) {}
        } finally {
            this.isLoadingCloudPresets = false;
            if (this.isDropdownOpen) this.renderPresetDropdownMenu();
        }
    }

    renderPresetDropdownMenu() {
        const menu = document.getElementById('sl-dropdown-menu');
        if (!menu) return;

        const inst = this.activeTrackId ? this.editor.instrumentTypes[this.activeTrackId] : null;
        const curId = inst?.synthPresetId || '';

        let html = `<div class="sl-dd-section-hdr"><span>Базовые тембры (5)</span></div>`;
        Object.values(SYNTH_DEFAULT_PRESETS).forEach(p => {
            html += `
                <div class="sl-dd-item ${curId === p.id ? 'active' : ''}" data-kind="builtin" data-id="${p.id}">
                    <span class="sl-dd-item-name">${p.name}</span>
                    <span class="sl-dd-author-tag">Базовый</span>
                </div>
            `;
        });

        html += `
            <div class="sl-dd-section-hdr" style="margin-top:6px;">
                <span>☁️ Библиотека Presets (${this.cloudPresets.length})</span>
                <button type="button" class="sl-dd-refresh-btn" id="sl-dd-refresh-cloud" title="Обновить список из папки Presets">🔄 Обновить</button>
            </div>
        `;

        if (this.isLoadingCloudPresets) {
            html += `<div class="sl-dd-empty">⏳ Загрузка списка с Google Диска...</div>`;
        } else if (this.cloudPresets.length === 0) {
            html += `<div class="sl-dd-empty">Папка Presets пока пуста — сохраните первый тембр!</div>`;
        } else {
            this.cloudPresets.forEach(cp => {
                const safeName = this._escapeHtml(cp.name);
                const safeAuthor = this._escapeHtml(cp.author || 'Автор');
                html += `
                    <div class="sl-dd-item ${curId === cp.id ? 'active' : ''}" data-kind="cloud" data-id="${cp.id}" data-name="${safeName}">
                        <span class="sl-dd-item-name">✨ ${safeName}</span>
                        <span class="sl-dd-author-tag">@${safeAuthor}</span>
                    </div>
                `;
            });
        }

        menu.innerHTML = html;

        menu.querySelector('#sl-dd-refresh-cloud')?.addEventListener('click', (e) => {
            e.stopPropagation();
            this.loadCloudPresetsList(false);
        });

        menu.querySelectorAll('.sl-dd-item').forEach(item => {
            item.onclick = async (e) => {
                e.stopPropagation();
                this.isDropdownOpen = false;
                menu.classList.remove('open');

                const kind = item.dataset.kind;
                const id = item.dataset.id;

                if (Tone.context.state !== 'running') await Tone.start();
                this.engine.ensureAudioEngineReady();

                if (kind === 'builtin') {
                    this.applyDefaultPreset(this.activeTrackId, id);
                    if (this.heldKeyboardVoices.size === 0) {
                        this.triggerTrackNote(this.activeTrackId, 60, 0.5, undefined, 0.85);
                    }
                } else if (kind === 'cloud') {
                    await this.loadCloudPresetIntoTrack(id, item.dataset.name);
                }
            };
        });
    }

    async loadCloudPresetIntoTrack(fileId, fallbackName = 'Облачный тембр') {
        const gasUrl = this.getGasUrl();
        if (!gasUrl || !this.activeTrackId) return;

        const curLabel = document.getElementById('sl-dropdown-current-label');
        if (curLabel) curLabel.textContent = '⏳ Загрузка тембра...';

        try {
            const resp = await fetch(gasUrl, {
                method: 'POST',
                mode: 'cors',
                redirect: 'follow',
                headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                body: JSON.stringify({ action: 'getSynthPresetContent', fileId })
            });
            const res = await resp.json();
            if (res && res.success && res.preset) {
                const pData = res.preset;
                const loadedParams = pData.params || pData;
                const inst = this.engine.ensureTrackMeta(this.activeTrackId);

                inst.synthPresetId = fileId;
                inst.synthPresetName = pData.name || fallbackName;
                inst.synthParams = Object.assign({}, SYNTH_DEFAULT_PRESETS.piano.params, loadedParams);

                this.pushLiveParamsToActiveVoices(this.activeTrackId);
                this.syncSlidersFromParams();
                if (this.heldKeyboardVoices.size === 0) {
                    this.triggerTrackNote(this.activeTrackId, 60, 0.6, undefined, 0.85);
                }
            } else {
                alert('Не удалось загрузить пресет из папки Presets: ' + (res?.message || ''));
                this.syncSlidersFromParams();
            }
        } catch (err) {
            alert('Ошибка сети при чтении пресета с Google Диска.');
            this.syncSlidersFromParams();
        }
    }

    async saveCurrentPresetToCloud() {
        if (!this.activeTrackId) return;
        if (!navigator.onLine) {
            alert('Для сохранения пресета в облачную папку Presets требуется подключение к интернету.');
            return;
        }
        const gasUrl = this.getGasUrl();
        if (!gasUrl) return;

        const nameInput = document.getElementById('sl-preset-name-input');
        const presetName = (nameInput?.value || '').trim();
        if (!presetName) {
            alert('Введите название вашего тембра в верхнее поле перед сохранением!');
            nameInput?.focus();
            return;
        }

        const author = this.getCurrentAuthorNickname();
        const params = this.ensureTrackSynthParams(this.activeTrackId);

        const saveBtn = document.getElementById('sl-btn-save-cloud');
        const origText = saveBtn ? saveBtn.textContent : '☁️ В Presets';
        if (saveBtn) {
            saveBtn.disabled = true;
            saveBtn.textContent = '⏳ Сохранение...';
        }

        try {
            const resp = await fetch(gasUrl, {
                method: 'POST',
                mode: 'cors',
                redirect: 'follow',
                headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                body: JSON.stringify({
                    action: 'saveSynthPreset',
                    name: presetName,
                    author: author,
                    params: params
                })
            });
            const res = await resp.json();
            if (res && res.success) {
                const inst = this.editor.instrumentTypes[this.activeTrackId];
                if (inst && res.preset) {
                    inst.synthPresetId = res.preset.id;
                    inst.synthPresetName = presetName;
                }
                if (saveBtn) saveBtn.textContent = '✔ Сохранено!';
                await this.loadCloudPresetsList(true);
                this.syncSlidersFromParams();
            } else {
                alert('Ошибка сохранения в папку Presets: ' + (res?.message || 'проверьте развертывание GAS'));
            }
        } catch (err) {
            alert('Ошибка сети при сохранении пресета на Google Диск.');
        } finally {
            setTimeout(() => {
                if (saveBtn) {
                    saveBtn.disabled = false;
                    saveBtn.textContent = origText;
                }
            }, 1300);
        }
    }

    _escapeHtml(str) {
        return String(str || '').replace(/[&<>"']/g, c => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[c]));
    }

    // --- ВСПОМОГАТЕЛЬНЫЕ МЕТОДЫ UI И ФОРМАТИРОВАНИЯ ---

    makeDraggable(winEl, handleEl) {
        let isDragging = false;
        let offsetX = 0;
        let offsetY = 0;

        const onMove = (e) => {
            if (!isDragging) return;
            const x = Math.max(8, Math.min(window.innerWidth - 140, e.clientX - offsetX));
            const y = Math.max(8, Math.min(window.innerHeight - 80, e.clientY - offsetY));
            winEl.style.left = `${x}px`;
            winEl.style.top = `${y}px`;
        };
        const onUp = () => {
            isDragging = false;
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
        };

        handleEl.addEventListener('mousedown', (e) => {
            if (e.target.closest('select, button, input, .sl-dropdown-wrap')) return;
            isDragging = true;
            const rect = winEl.getBoundingClientRect();
            offsetX = e.clientX - rect.left;
            offsetY = e.clientY - rect.top;
            winEl.style.transform = 'none';
            winEl.style.left = `${rect.left}px`;
            winEl.style.top = `${rect.top}px`;
            window.addEventListener('mousemove', onMove);
            window.addEventListener('mouseup', onUp);
        });
    }

    formatWaveLabel(val) {
        const idx = Math.round(val);
        if (Math.abs(val - idx) < 0.08) {
            return ['Sine', 'Tri', 'Saw', 'Square'][idx] || 'Wave';
        }
        const low = ['Sin', 'Tri', 'Saw', 'Sqr'][Math.floor(val)];
        const high = ['Sin', 'Tri', 'Saw', 'Sqr'][Math.min(3, Math.ceil(val))];
        return `${low}→${high}`;
    }

    updateParamValueText(key, val) {
        const span = document.getElementById(`sl-val-${key}`);
        if (!span) return;

        if (key === 'osc1Wave' || key === 'osc2Wave') {
            span.textContent = this.formatWaveLabel(val);
        } else if (['oscMix', 'subLevel', 'filterEnvAmt', 'lfoDepth', 'harm2', 'harm3', 'harm5', 'pulseDepth', 'pulseDuty', 'floatPan', 'floatSwell'].includes(key)) {
            span.textContent = `${Math.round(val)}%`;
        } else if (key === 'pulseRate') {
            span.textContent = val <= 0.05 ? 'Выкл' : `${Number(val).toFixed(1)} Гц`;
        } else if (key === 'detune') {
            span.textContent = `${Math.round(val)} ct`;
        } else if (key === 'octave2') {
            span.textContent = val > 0 ? '+1 окт' : (val < 0 ? '−1 окт' : '0 окт');
        } else if (key === 'cutoff') {
            span.textContent = val >= 1000 ? `${(val / 1000).toFixed(1)} кГц` : `${Math.round(val)} Гц`;
        } else if (key === 'resonance') {
            span.textContent = `Q ${Number(val).toFixed(1)}`;
        } else if (key === 'lfoRate') {
            span.textContent = `${Number(val).toFixed(1)} Гц`;
        } else if (key === 'sustain') {
            span.textContent = `${Math.round(val * 100)}%`;
        } else {
            span.textContent = `${Number(val).toFixed(2)} с`;
        }
    }

    syncSlidersFromParams() {
        if (!this.activeTrackId || !this.windowEl) return;
        const params = this.ensureTrackSynthParams(this.activeTrackId);
        const inst = this.editor.instrumentTypes[this.activeTrackId];

        const nameInput = document.getElementById('sl-preset-name-input');
        if (nameInput && document.activeElement !== nameInput) {
            nameInput.value = inst?.synthPresetName || inst?.name || 'Мой синтезатор';
        }

        const ddLabel = document.getElementById('sl-dropdown-current-label');
        if (ddLabel) {
            if (inst?.synthPresetId && SYNTH_DEFAULT_PRESETS[inst.synthPresetId]) {
                ddLabel.textContent = SYNTH_DEFAULT_PRESETS[inst.synthPresetId].name;
            } else {
                const cloudFound = this.cloudPresets.find(p => p.id === inst?.synthPresetId);
                ddLabel.textContent = cloudFound
                    ? `✨ ${cloudFound.name}`
                    : `✨ ${inst?.synthPresetName || 'Свой тембр'}`;
            }
        }

        this.windowEl.querySelectorAll('.sl-range').forEach(slider => {
            const key = slider.dataset.param;
            if (params[key] !== undefined) {
                slider.value = params[key];
                this.updateParamValueText(key, params[key]);
            }
        });

        this.updateWindowColorTheme();
        this.drawAdsrPolygon();
    }

    syncIfOpen() {
        if (this.isOpen && this.activeTrackId) {
            if (!this.editor.tracks[this.activeTrackId]) {
                const synthTrack = Object.keys(this.editor.instrumentTypes || {}).find(
                    k => this.editor.instrumentTypes[k]?.timbre === 'synth'
                );
                if (synthTrack) this.activeTrackId = synthTrack;
                else { this.close(); return; }
            }
            this.syncSlidersFromParams();
        }
    }

    openForTrack(trackId) {
        this.activeTrackId = trackId || this.editor.activeTrack;
        const inst = this.engine.ensureTrackMeta(this.activeTrackId);

        if (inst.timbre !== 'synth') {
            this.engine.setTrackTimbre(this.activeTrackId, 'synth');
        }
        this.ensureTrackSynthParams(this.activeTrackId);

        if (this.editor.activeTrack !== this.activeTrackId) {
            this.editor.selectTrack(this.activeTrackId);
        }

        this.isOpen = true;
        this.windowEl.style.display = 'flex';
        this.syncSlidersFromParams();
        this.startOscilloscopeLoop();

        if (this.cloudPresets.length === 0 && navigator.onLine) {
            this.loadCloudPresetsList(true);
        }
    }

    close() {
        this.releaseAllHeldNotes();
        this.isOpen = false;
        this.isDropdownOpen = false;
        this.hideEduTooltip();
        if (this.windowEl) this.windowEl.style.display = 'none';
        this.stopOscilloscopeLoop();
    }

    // --- ОТДЕЛЬНЫЙ МНОГОУГОЛЬНИК ОГИБАЮЩЕЙ ADSR (ОКРАШИВАЕТСЯ В ЦВЕТ ЭНЕРГИИ СИНТЕЗА) ---

    drawAdsrPolygon() {
        const ctx = this.adsrCtx;
        const canvas = this.adsrCanvas;
        if (!ctx || !canvas || !this.activeTrackId) return;

        const params = this.ensureTrackSynthParams(this.activeTrackId);
        const hue = this._currentHue;
        const W = canvas.width;
        const H = canvas.height;
        ctx.clearRect(0, 0, W, H);

        ctx.strokeStyle = 'rgba(56, 72, 98, 0.25)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let x = 0; x <= W; x += 64) { ctx.moveTo(x, 0); ctx.lineTo(x, H); }
        for (let y = 18; y < H; y += 28) { ctx.moveTo(0, y); ctx.lineTo(W, y); }
        ctx.stroke();

        const padL = 18;
        const padR = 18;
        const yBot = H - 18;
        const yTop = 14;
        const usableW = W - padL - padR;
        const maxH = yBot - yTop;

        const aNorm = Math.min(1, (params.attack || 0.02) / 1.5);
        const dNorm = Math.min(1, (params.decay || 0.3) / 1.8);
        const sNorm = Math.max(0.02, Math.min(1, params.sustain ?? 0.7));
        const rNorm = Math.min(1, (params.release || 0.3) / 2.5);

        const x0 = padL;
        const xA = x0 + 10 + aNorm * (usableW * 0.27);
        const xD = xA + 10 + dNorm * (usableW * 0.25);
        const xS = xD + usableW * 0.20;
        const xR = Math.min(W - padR, xS + 10 + rNorm * (usableW * 0.28));

        const yA = yTop;
        const yS = yBot - maxH * sNorm;

        const grad = ctx.createLinearGradient(0, yTop, 0, yBot);
        grad.addColorStop(0, `hsla(${hue.toFixed(1)}, 88%, 56%, 0.42)`);
        grad.addColorStop(1, `hsla(${hue.toFixed(1)}, 88%, 50%, 0.04)`);

        ctx.save();
        ctx.beginPath();
        ctx.moveTo(x0, yBot);
        ctx.lineTo(xA, yA);
        ctx.lineTo(xD, yS);
        ctx.lineTo(xS, yS);
        ctx.lineTo(xR, yBot);
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();

        ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
        ctx.setLineDash([3, 3]);
        [xA, xD, xS].forEach(px => {
            ctx.beginPath();
            ctx.moveTo(px, yTop);
            ctx.lineTo(px, yBot);
            ctx.stroke();
        });
        ctx.setLineDash([]);

        const strokeCol = `hsl(${hue.toFixed(1)}, 90%, 60%)`;
        ctx.strokeStyle = strokeCol;
        ctx.lineWidth = 2.2;
        ctx.shadowColor = strokeCol;
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.moveTo(x0, yBot);
        ctx.lineTo(xA, yA);
        ctx.lineTo(xD, yS);
        ctx.lineTo(xS, yS);
        ctx.lineTo(xR, yBot);
        ctx.stroke();
        ctx.restore();

        const pts = [
            { x: xA, y: yA, lbl: 'A' },
            { x: xD, y: yS, lbl: 'D' },
            { x: xS, y: yS, lbl: 'S' },
            { x: xR, y: yBot, lbl: 'R' }
        ];
        ctx.font = 'bold 10px Segoe UI, sans-serif';
        pts.forEach(pt => {
            ctx.fillStyle = '#ffffff';
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, 3.3, 0, Math.PI * 2);
            ctx.fill();

            ctx.fillStyle = `hsl(${hue.toFixed(1)}, 90%, 74%)`;
            ctx.fillText(pt.lbl, pt.x - 4, yBot + 13);
        });
    }

    // --- ОСЦИЛЛОГРАФ С ПЕРЕЛИВАЮЩИМСЯ ГРАДИЕНТОМ И МЕРЦАНИЕМ ВОЛНЫ ---

    startOscilloscopeLoop() {
        this.stopOscilloscopeLoop();
        const renderFrame = (timestamp) => {
            if (!this.isOpen) return;
            this.drawOscilloscopeFrame(timestamp || 0);
            this.rafId = requestAnimationFrame(renderFrame);
        };
        this.rafId = requestAnimationFrame(renderFrame);
    }

    stopOscilloscopeLoop() {
        if (this.rafId) {
            cancelAnimationFrame(this.rafId);
            this.rafId = null;
        }
    }

    _makeShimmerWaveGradient(ctx, W, timeSec, livePeak = 0) {
        const baseHue = this._evalNeonPaletteHue(this._energyNorm);
        const breathe = Math.sin(timeSec * 4.2) * (10 + livePeak * 18);

        const clampNeon = (h) => {
            let w = (h + 360) % 360;
            if (w > 38 && w < 118) w = (w < 78) ? 28 : 128;
            if (w > 206 && w < 262) w = (w < 234) ? 196 : 274;
            return w;
        };

        const hLeft = clampNeon(baseHue - 18 + breathe);
        const hRight = clampNeon(baseHue + 18 - breathe);

        // На пиках энергии (>80%) в центре волны вспыхивает яркий неоновый оранжевый (24°)
        const hasOrangeSpark = (this._energyNorm > 0.80 && (livePeak > 0.35 || Math.sin(timeSec * 6.5) > 0.72));
        const hMid = hasOrangeSpark ? 24 : clampNeon(baseHue + breathe * 0.6);

        const lum = Math.min(76, 58 + livePeak * 15 + Math.sin(timeSec * 10) * 4);

        const grad = ctx.createLinearGradient(0, 0, W, 0);
        grad.addColorStop(0.0, `hsl(${hLeft.toFixed(1)}, 96%, ${lum.toFixed(1)}%)`);
        grad.addColorStop(0.5, `hsl(${hMid.toFixed(1)}, 100%, ${(lum + 8).toFixed(1)}%)`);
        grad.addColorStop(1.0, `hsl(${hRight.toFixed(1)}, 96%, ${lum.toFixed(1)}%)`);

        return {
            grad,
            glowColor: `hsl(${clampNeon(baseHue).toFixed(1)}, 100%, 62%)`,
            shimmerDeg: breathe * 0.55
        };
    }

    drawOscilloscopeFrame(timestamp) {
        const ctx = this.scopeCtx;
        const canvas = this.scopeCanvas;
        if (!ctx || !canvas || !this.activeTrackId) return;

        const timeSec = timestamp * 0.001;
        const W = canvas.width;
        const H = canvas.height;
        const midY = H * 0.5;

        ctx.clearRect(0, 0, W, H);

        ctx.strokeStyle = 'rgba(56, 72, 98, 0.26)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let x = 0; x <= W; x += 64) { ctx.moveTo(x, 0); ctx.lineTo(x, H); }
        for (let y = 20; y < H; y += 30) { ctx.moveTo(0, y); ctx.lineTo(W, y); }
        ctx.stroke();

        const params = this.ensureTrackSynthParams(this.activeTrackId);

        const rt = this.trackSynthRuntimes.get(this.activeTrackId);
        let hasLiveSignal = false;
        let peak = 0;
        if (rt && rt.activeVoices.size > 0 && Tone.context.state === 'running') {
            rt.analyser.getFloatTimeDomainData(this._timeDomainBuf);
            for (let i = 0; i < this._timeDomainBuf.length; i += 4) {
                const a = Math.abs(this._timeDomainBuf[i]);
                if (a > peak) peak = a;
            }
            if (peak > 0.004) hasLiveSignal = true;
        }

        const { grad, glowColor, shimmerDeg } = this._makeShimmerWaveGradient(ctx, W, timeSec, hasLiveSignal ? peak : 0.15);

        // Легкое мерцание оформления окна при живом звучании ноты
        if (hasLiveSignal) {
            this.updateWindowColorTheme(shimmerDeg);
        }

        ctx.strokeStyle = `hsla(${this._currentHue.toFixed(1)}, 75%, 55%, 0.25)`;
        ctx.beginPath();
        ctx.moveTo(0, midY);
        ctx.lineTo(W, midY);
        ctx.stroke();

        const pill = document.getElementById('sl-scope-mode-pill');

        if (hasLiveSignal) {
            if (pill && pill.textContent !== '● ЖИВОЙ ЗВУК') {
                pill.textContent = '● ЖИВОЙ ЗВУК';
            }

            const buf = this._timeDomainBuf;
            let triggerIdx = 0;
            for (let i = 1; i < buf.length / 2; i++) {
                if (buf[i - 1] < 0 && buf[i] >= 0) {
                    triggerIdx = i;
                    break;
                }
            }

            const samplesToShow = Math.min(512, buf.length - triggerIdx);
            ctx.save();
            ctx.strokeStyle = grad;
            ctx.lineWidth = 2.6 + Math.min(1.2, peak * 1.4);
            ctx.shadowColor = glowColor;
            ctx.shadowBlur = 11 + Math.min(14, peak * 22);
            ctx.beginPath();

            for (let i = 0; i < samplesToShow; i++) {
                const x = (i / (samplesToShow - 1)) * W;
                const y = midY - Math.max(-1, Math.min(1, buf[triggerIdx + i] * 1.65)) * (H * 0.40);
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
            }
            ctx.stroke();
            ctx.restore();
        } else {
            if (pill && pill.textContent !== 'МОДЕЛЬ ВОЛНЫ') {
                pill.textContent = 'МОДЕЛЬ ВОЛНЫ';
            }
            this.drawMathematicalWavePreview(ctx, W, H, midY, params, timeSec, grad, glowColor);
        }
    }

    drawMathematicalWavePreview(ctx, W, H, midY, params, timeSec, strokeGrad, glowColor) {
        const cycles = 2.5;
        const mix2 = (params.oscMix || 0) / 100;
        const mix1 = 1 - mix2 * 0.55;
        const subLvl = (params.subLevel || 0) / 100;
        const octMult = Math.pow(2, parseInt(params.octave2 || 0, 10));

        const h2 = (params.harm2 || 0) / 100;
        const h3 = (params.harm3 || 0) / 100;
        const h5 = (params.harm5 || 0) / 100;

        const detunePhaseDrift = ((params.detune || 0) * 0.035) * timeSec;
        const lfoMod = Math.sin(timeSec * (params.lfoRate || 4) * Math.PI * 2) * ((params.lfoDepth || 0) / 100);

        let ampEnvelopeFactor = 1.0;
        const pRate = parseFloat(params.pulseRate) || 0;
        const pDepth = (parseFloat(params.pulseDepth) || 0) / 100;
        if (pRate > 0.05 && pDepth > 0.01) {
            const duty = Math.max(0.15, Math.min(0.85, (params.pulseDuty || 50) / 100));
            const cycPos = (timeSec * pRate) % 1;
            const gateOn = cycPos < duty ? 1.0 : 0.0;
            ampEnvelopeFactor *= (1.0 - pDepth * (1.0 - gateOn));
        }

        const swellDepth = (parseFloat(params.floatSwell) || 0) / 100;
        if (swellDepth > 0.01) {
            const swellWave = 0.5 + 0.5 * Math.sin(timeSec * 0.32 * Math.PI * 2);
            ampEnvelopeFactor *= (1.0 - swellDepth * (1.0 - swellWave));
        }

        const panAmt = (parseFloat(params.floatPan) || 0) / 100;
        const panShift = panAmt > 0.01 ? Math.sin(timeSec * 0.22 * Math.PI * 2) * panAmt : 0;
        if (panAmt > 0.01) {
            ampEnvelopeFactor *= (1.0 - Math.abs(panShift) * 0.28);
        }

        const cutoffNorm = Math.pow(Math.max(0, Math.min(1, ((params.cutoff || 2400) - 80) / 10000)), 0.45);
        const smoothAlpha = 0.04 + cutoffNorm * 0.92;
        const resRing = Math.max(0, ((params.resonance || 1) - 1.5) / 13);

        const numPts = 300;
        let lpState = 0;
        let lpVel = 0;

        ctx.save();
        ctx.strokeStyle = strokeGrad;
        ctx.lineWidth = 2.4;
        ctx.shadowColor = glowColor;
        ctx.shadowBlur = 10 + Math.abs(panShift) * 8;
        ctx.beginPath();

        for (let i = 0; i <= numPts; i++) {
            const normX = i / numPts;
            const phase = normX * cycles + lfoMod * 0.12 + panShift * 0.25;

            let sample = this.evalMorphedWaveWithHarmonics(phase, params.osc1Wave, h2, h3, h5) * mix1;
            if (mix2 > 0.01) {
                sample += this.evalMorphedWaveWithHarmonics(phase * octMult + detunePhaseDrift, params.osc2Wave, h2 * 0.5, h3 * 0.5, h5 * 0.5) * mix2;
            }
            if (subLvl > 0.01) {
                sample += Math.sin(2 * Math.PI * (phase * 0.5)) * subLvl * 0.65;
            }

            sample = (sample / (mix1 + mix2 + subLvl * 0.5 + 0.05)) * ampEnvelopeFactor;

            const force = sample - lpState;
            lpVel = lpVel * (0.35 + resRing * 0.56) + force * smoothAlpha;
            lpState += lpVel * smoothAlpha;

            const x = normX * W;
            const y = midY - Math.max(-1.05, Math.min(1.05, lpState)) * (H * 0.38);

            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.restore();
    }

    // --- ЛОКАЛЬНЫЙ ЭКСПОРТ И ИМПОРТ ТЕКСТОВЫХ ФАЙЛОВ ПРЕСЕТОВ (С КЛЮЧОМ "author") ---

    exportPresetToFile() {
        if (!this.activeTrackId) return;
        const inst = this.editor.instrumentTypes[this.activeTrackId];
        const params = this.ensureTrackSynthParams(this.activeTrackId);

        const nameInput = document.getElementById('sl-preset-name-input');
        const presetTitle = (nameInput?.value || inst?.synthPresetName || inst?.name || 'Custom Synth').trim();
        const authorNickname = this.getCurrentAuthorNickname();

        if (inst) inst.synthPresetName = presetTitle;

        const textPayload = JSON.stringify({
            format: 'AmadeusSynthPreset',
            version: '1.1',
            name: presetTitle,
            author: authorNickname,
            created: new Date().toISOString(),
            params: params
        }, null, 2);

        const blob = new Blob([textPayload], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${presetTitle}.txt`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }

    initPresetFileInput() {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.txt,.json,.amsynth';
        input.style.display = 'none';
        document.body.appendChild(input);
        this.presetFileInput = input;

        input.onchange = (e) => {
            const file = e.target.files?.[0];
            input.value = '';
            if (!file || !this.activeTrackId) return;

            const reader = new FileReader();
            reader.onload = async (evt) => {
                try {
                    const parsed = JSON.parse(evt.target.result);
                    const loadedParams = parsed.params || parsed;
                    if (typeof loadedParams !== 'object' || loadedParams.cutoff === undefined) {
                        throw new Error('Неверная структура пресета');
                    }

                    const inst = this.engine.ensureTrackMeta(this.activeTrackId);
                    const importedName = (parsed.name || file.name.replace(/\.(txt|json|amsynth)$/i, '')).trim();
                    inst.synthPresetId = 'custom';
                    inst.synthPresetName = importedName;
                    inst.synthParams = Object.assign({}, SYNTH_DEFAULT_PRESETS.piano.params, loadedParams);

                    this.pushLiveParamsToActiveVoices(this.activeTrackId);
                    this.syncSlidersFromParams();
                    if (parsed.author) {
                        const ddLabel = document.getElementById('sl-dropdown-current-label');
                        if (ddLabel) ddLabel.textContent = `✨ ${importedName} (@${parsed.author})`;
                    }

                    if (Tone.context.state !== 'running') await Tone.start();
                    this.engine.ensureAudioEngineReady();
                    if (this.heldKeyboardVoices.size === 0) {
                        this.triggerTrackNote(this.activeTrackId, 60, 0.6, undefined, 0.85);
                    }
                } catch (err) {
                    alert('Не удалось прочитать файл пресета. Выберите текстовый файл пресета Amadeus Synth.');
                }
            };
            reader.readAsText(file);
        };
    }
}

window.SynthPluginManager = SynthPluginManager;
window.SYNTH_DEFAULT_PRESETS = SYNTH_DEFAULT_PRESETS;
