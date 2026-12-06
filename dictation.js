/**
 * Модуль упражнения "Музыкальный диктант" для Amadeus DAW
 * - Спирально-волновая прогрессия на 100 уровней (10 макро-этапов × 10 волновых шагов)
 * - Динамический генератор описания диктанта на каждом уровне с учетом микроподстройки
 * - Система подтверждения мастерства: 5 диктантов на 100% для перехода на +1 уровень
 * - Защита от перегрузки: понижение уровня при результате < 50%
 * - Адаптивная микроподстройка внутри каждого уровня (subTier от -2 до +2)
 * - Многослойная электронная / современная фактура вместо хорового SATB:
 *   1) Lead (Мелодия), 2) Bass (Грув-бас), 3) Arp / Pad (Фактура), 4) Top Pluck / FX (Эффекты и акценты)
 * - Фоновая синхронизация прогресса с вкладкой "dictation" в Google Таблице через UserService / GAS
 */

const DICTATION_INTERVALS = [
    // Основные (диатонические)
    { id: 'm2',  semitones: 1,  name: 'м.2 (Малая секунда)',   type: 'diatonic' },
    { id: 'M2',  semitones: 2,  name: 'б.2 (Большая секунда)', type: 'diatonic' },
    { id: 'm3',  semitones: 3,  name: 'м.3 (Малая терция)',    type: 'diatonic' },
    { id: 'M3',  semitones: 4,  name: 'б.3 (Большая терция)',  type: 'diatonic' },
    { id: 'P4',  semitones: 5,  name: 'ч.4 (Чистая кварта)',   type: 'diatonic' },
    { id: 'P5',  semitones: 7,  name: 'ч.5 (Чистая квинта)',   type: 'diatonic' },
    { id: 'm6',  semitones: 8,  name: 'м.6 (Малая секста)',    type: 'diatonic' },
    { id: 'M6',  semitones: 9,  name: 'б.6 (Большая секста)',  type: 'diatonic' },
    { id: 'm7',  semitones: 10, name: 'м.7 (Малая септима)',   type: 'diatonic' },
    { id: 'M7',  semitones: 11, name: 'б.7 (Большая септима)', type: 'diatonic' },
    { id: 'P8',  semitones: 12, name: 'ч.8 (Чистая октава)',   type: 'diatonic' },
    // Расширенные (хроматические / составные)
    { id: 'TT',  semitones: 6,  name: 'Тритон (ув.4 / ум.5)',  type: 'extended' },
    { id: 'm9',  semitones: 13, name: 'м.9 (Малая нона)',      type: 'extended' },
    { id: 'M9',  semitones: 14, name: 'б.9 (Большая нона)',    type: 'extended' },
    { id: 'm10', semitones: 15, name: 'м.10 (Малая децима)',   type: 'extended' },
    { id: 'M10', semitones: 16, name: 'б.10 (Большая децима)', type: 'extended' },
    { id: 'P11', semitones: 17, name: 'ч.11 (Ундецима)',       type: 'extended' },
    { id: 'P12', semitones: 19, name: 'ч.12 (Дуодецима)',      type: 'extended' }
];

// 10 макро-этапов спиральной прогрессии (уровни 1–100)
const SPIRAL_MACRO_STAGES = [
    {
        stage: 1,
        title: 'Первые шаги',
        focus: 'Опорные ступени (I, III, V), ровный пульс без пауз и синкоп',
        voices: 1,
        baseMeasures: [2, 4],
        baseNotes: [4, 7],
        durations: [8, 4],
        allowDotted: false,
        allowSyncopation: false,
        allowPickup: false,
        allowTresillo: false,
        degreesMode: 'primary',
        maxLeapSteps: 1,
        leapProb: 0.0,
        restProb: 0.0,
        timeSigs: ['4/4', '2/4'],
        recommendedScales: ['major', 'minor', 'maj_pentatonic', 'min_pentatonic']
    },
    {
        stage: 2,
        title: 'Мелодический пульс',
        focus: 'Все диатонические ступени, опевания, восьмые ноты и дыхательные паузы',
        voices: 1,
        baseMeasures: [3, 4],
        baseNotes: [6, 9],
        durations: [8, 4, 2],
        allowDotted: false,
        allowSyncopation: false,
        allowPickup: false,
        allowTresillo: false,
        degreesMode: 'all_scale',
        maxLeapSteps: 2,
        leapProb: 0.15,
        restProb: 0.15,
        timeSigs: ['4/4', '3/4', '2/4'],
        recommendedScales: ['major', 'minor', 'harm_minor', 'maj_pentatonic']
    },
    {
        stage: 3,
        title: 'Ритмика и рельеф',
        focus: 'Пунктирный ритм (ноты с точкой), затакты и скачки на кварту/квинту',
        voices: 1,
        baseMeasures: [4, 6],
        baseNotes: [8, 11],
        durations: [8, 4, 2],
        allowDotted: true,
        allowSyncopation: false,
        allowPickup: true,
        allowTresillo: false,
        degreesMode: 'all_scale',
        maxLeapSteps: 3,
        leapProb: 0.24,
        restProb: 0.2,
        timeSigs: ['4/4', '3/4', '2/4'],
        recommendedScales: ['major', 'minor', 'dorian', 'lydian', 'harm_minor']
    },
    {
        stage: 4,
        title: 'Вход в двухслойность (Lead + Bass)',
        focus: 'Разделение спектра на мелодию (Lead) и низкий фундамент (Sub/Bass), первые синкопы',
        voices: 2,
        baseMeasures: [4, 6],
        baseNotes: [7, 10],
        durations: [8, 4, 2],
        allowDotted: true,
        allowSyncopation: true,
        allowPickup: true,
        allowTresillo: false,
        degreesMode: 'all_scale',
        maxLeapSteps: 4,
        leapProb: 0.26,
        restProb: 0.2,
        timeSigs: ['4/4', '3/4'],
        recommendedScales: ['major', 'minor', 'dorian', 'mixolydian', 'phrygian', 'mel_minor']
    },
    {
        stage: 5,
        title: 'Грув и хроматизмы',
        focus: 'Самостоятельный ритмический грув баса, шестнадцатые ноты и вводные полутоны',
        voices: 2,
        baseMeasures: [4, 8],
        baseNotes: [9, 13],
        durations: [8, 4, 2, 1],
        allowDotted: true,
        allowSyncopation: true,
        allowPickup: true,
        allowTresillo: false,
        degreesMode: 'leading',
        maxLeapSteps: 4,
        leapProb: 0.3,
        restProb: 0.22,
        timeSigs: ['4/4', '3/4', '2/4'],
        recommendedScales: ['minor', 'harm_minor', 'mel_minor', 'dorian', 'harm_major']
    },
    {
        stage: 6,
        title: 'Ломаный грув и широкие интервалы',
        focus: 'Фигура трезилло (3+3+2, квази-триольный грув), скачки на септимы и октаву в Lead + Bass',
        voices: 2,
        baseMeasures: [6, 8],
        baseNotes: [10, 14],
        durations: [16, 8, 4, 2, 1],
        allowDotted: true,
        allowSyncopation: true,
        allowPickup: true,
        allowTresillo: true,
        degreesMode: 'leading',
        maxLeapSteps: 5,
        leapProb: 0.34,
        restProb: 0.25,
        timeSigs: ['4/4', '5/4', '3/4'],
        recommendedScales: ['minor', 'dorian', 'phrygian', 'lydian', 'mixolydian']
    },
    {
        stage: 7,
        title: 'Трёхслойный продакшн (Lead + Arp/Pad + Bass)',
        focus: 'Добавляется средний фактурный слой (Arp/Pad) между басом и лидом, характерные лады',
        voices: 3,
        baseMeasures: [4, 8],
        baseNotes: [9, 13],
        durations: [8, 4, 2, 1],
        allowDotted: true,
        allowSyncopation: true,
        allowPickup: true,
        allowTresillo: true,
        degreesMode: 'leading',
        maxLeapSteps: 5,
        leapProb: 0.32,
        restProb: 0.25,
        timeSigs: ['4/4', '3/4', '5/4'],
        recommendedScales: ['locrian', 'gypsy_minor', 'caucasian', 'phrygian', 'harm_minor']
    },
    {
        stage: 8,
        title: 'Независимая полиритмия 3 слоёв',
        focus: 'Активное арпеджио в среднем слое, хроматические проходящие звуки и сложные синкопы',
        voices: 3,
        baseMeasures: [6, 10],
        baseNotes: [11, 16],
        durations: [16, 8, 4, 2, 1],
        allowDotted: true,
        allowSyncopation: true,
        allowPickup: true,
        allowTresillo: true,
        degreesMode: 'chromatic',
        maxLeapSteps: 6,
        leapProb: 0.38,
        restProb: 0.28,
        timeSigs: ['4/4', '5/4', '3/4'],
        recommendedScales: ['arabic', 'jewish', 'japanese', 'gypsy_minor', 'caucasian']
    },
    {
        stage: 9,
        title: 'Полный спектр: 4 слоя (+ Top Pluck / FX)',
        focus: 'Четыре независимых слоя (Lead, Arp/Pad, Bass и верхние отклики FX), чистый старт без подсказки с 85 ур.',
        voices: 4,
        baseMeasures: [6, 10],
        baseNotes: [10, 15],
        durations: [16, 8, 4, 2, 1],
        allowDotted: true,
        allowSyncopation: true,
        allowPickup: true,
        allowTresillo: true,
        degreesMode: 'chromatic',
        maxLeapSteps: 6,
        leapProb: 0.4,
        restProb: 0.3,
        timeSigs: ['4/4', '5/4', '3/4'],
        recommendedScales: ['acoustic', 'octatonic', 'arabic', 'lydian', 'mel_minor']
    },
    {
        stage: 10,
        title: 'Мастер слуха и продакшна',
        focus: 'Свободная 4-слойная электронная полифония, полная хроматика, широкие скачки без подсказки первой ноты',
        voices: 4,
        baseMeasures: [8, 12],
        baseNotes: [12, 18],
        durations: [16, 8, 4, 2, 1],
        allowDotted: true,
        allowSyncopation: true,
        allowPickup: true,
        allowTresillo: true,
        degreesMode: 'chromatic',
        maxLeapSteps: 7,
        leapProb: 0.45,
        restProb: 0.3,
        timeSigs: ['4/4', '5/4', '3/4', '2/4'],
        recommendedScales: ['octatonic', 'acoustic', 'gypsy_minor', 'arabic', 'harm_major']
    }
];

const REQUIRED_PERFECT_STREAK = 5; // Минимум 5 стопроцентных диктантов для повышения уровня

class DictationManager {
    constructor() {
        this.isDictationMode = false;
        this.sessionData = null;
        this.isChecked = false;
        this.isAdvancedMode = false;
        this.studentStats = { level: 1, count: 0, percent: 0 };
        this.masteryState = { level: 1, perfectCount: 0, subTier: 0, lastScore: null };
        this.noteCheckResults = new Map(); // noteObj -> 'correct' | 'wrong'
        this._renderHookInstalled = false;
        this.injectStyles();
    }

    injectStyles() {
        if (document.getElementById('dictation-module-styles')) return;
        const style = document.createElement('style');
        style.id = 'dictation-module-styles';
        style.textContent = `
            #dictationSettingsModal {
                display: none;
                position: fixed;
                top: 0; left: 0; width: 100vw; height: 100vh;
                background: rgba(10, 12, 16, 0.84);
                backdrop-filter: blur(6px);
                z-index: 100000;
                align-items: center;
                justify-content: center;
                font-family: var(--font-main, 'Segoe UI', sans-serif);
            }
            .dictation-modal-box {
                background: #1e222d;
                color: #e1e6ed;
                border: 1px solid #3a4252;
                border-radius: 12px;
                width: 580px;
                max-width: 94vw;
                max-height: 92vh;
                display: flex;
                flex-direction: column;
                box-shadow: 0 20px 50px rgba(0,0,0,0.75);
                overflow: hidden;
                transition: width 0.2s ease;
            }
            .dictation-modal-box.advanced-open {
                width: 700px;
            }
            .dictation-modal-header {
                display: flex;
                justify-content: space-between;
                align-items: center;
                padding: 15px 22px;
                background: #252a34;
                border-bottom: 1px solid #323846;
            }
            .dictation-modal-header h2 {
                margin: 0;
                font-size: 18px;
                color: #4A90E2;
                display: flex;
                align-items: center;
                gap: 8px;
            }
            .dictation-simple-body {
                padding: 18px 22px;
                display: flex;
                flex-direction: column;
                gap: 14px;
                overflow-y: auto;
            }
            .dict-stats-header-row {
                display: flex;
                justify-content: space-between;
                align-items: center;
                font-size: 12px;
                color: #94a3b8;
            }
            .dict-sync-badge {
                font-size: 11px;
                color: #64748b;
            }
            .dict-stats-grid {
                display: grid;
                grid-template-columns: repeat(3, 1fr);
                gap: 10px;
            }
            .dict-stat-card {
                background: #141721;
                border: 1px solid #2d3345;
                border-radius: 8px;
                padding: 10px 8px;
                display: flex;
                flex-direction: column;
                align-items: center;
                justify-content: center;
                text-align: center;
                gap: 3px;
            }
            .dict-stat-value {
                font-size: 21px;
                font-weight: 700;
                color: #ffffff;
                line-height: 1.15;
            }
            .dict-stat-value.accent-level { color: #4A90E2; }
            .dict-stat-value.accent-percent { color: #2ECC71; }
            .dict-stat-label {
                font-size: 10px;
                color: #94a3b8;
                text-transform: uppercase;
                letter-spacing: 0.3px;
            }

            /* Блок подтверждения мастерства (5x 100%) и микроподстройки */
            .dict-mastery-bar {
                background: #161a24;
                border: 1px solid #2d3446;
                border-radius: 8px;
                padding: 10px 12px;
                display: flex;
                flex-direction: column;
                gap: 6px;
            }
            .dict-mastery-top {
                display: flex;
                justify-content: space-between;
                align-items: center;
                font-size: 12px;
                color: #cbd5e1;
            }
            .dict-stars-row {
                display: inline-flex;
                gap: 5px;
                align-items: center;
            }
            .dict-star-dot {
                width: 18px;
                height: 18px;
                border-radius: 50%;
                display: inline-flex;
                align-items: center;
                justify-content: center;
                font-size: 11px;
                background: #232836;
                border: 1px solid #3a4252;
                color: #525d72;
                font-weight: bold;
            }
            .dict-star-dot.filled {
                background: rgba(46, 204, 113, 0.2);
                border-color: #2ECC71;
                color: #2ECC71;
                box-shadow: 0 0 8px rgba(46, 204, 113, 0.3);
            }
            .dict-subtier-pill {
                display: inline-flex;
                align-items: center;
                gap: 5px;
                font-size: 11px;
                padding: 2px 8px;
                border-radius: 999px;
                font-weight: 600;
            }
            .dict-subtier-pill.tier-easier {
                background: rgba(52, 152, 219, 0.15);
                color: #72B0FF;
                border: 1px solid rgba(52, 152, 219, 0.35);
            }
            .dict-subtier-pill.tier-normal {
                background: rgba(148, 163, 184, 0.12);
                color: #cbd5e1;
                border: 1px solid rgba(148, 163, 184, 0.25);
            }
            .dict-subtier-pill.tier-harder {
                background: rgba(241, 196, 15, 0.14);
                color: #f1c40f;
                border: 1px solid rgba(241, 196, 15, 0.35);
            }

            .dict-simple-controls {
                display: grid;
                grid-template-columns: 1fr 1.6fr;
                gap: 12px;
                background: #252a34;
                padding: 12px 14px;
                border-radius: 8px;
                border: 1px solid #323846;
            }
            /* Карточка динамического описания диктанта */
            .dict-dynamic-brief {
                background: rgba(74, 144, 226, 0.08);
                border: 1px solid rgba(74, 144, 226, 0.32);
                border-radius: 8px;
                padding: 11px 13px;
                display: flex;
                flex-direction: column;
                gap: 7px;
            }
            .dict-brief-header {
                display: flex;
                justify-content: space-between;
                align-items: center;
                gap: 8px;
                flex-wrap: wrap;
            }
            .dict-brief-title {
                font-size: 13px;
                font-weight: 700;
                color: #ffffff;
            }
            .dict-wave-badge {
                font-size: 11px;
                font-weight: 600;
                padding: 2px 8px;
                border-radius: 4px;
                background: rgba(46, 204, 113, 0.16);
                color: #2ECC71;
                border: 1px solid rgba(46, 204, 113, 0.35);
            }
            .dict-brief-tags {
                display: flex;
                flex-wrap: wrap;
                gap: 6px;
            }
            .dict-brief-tag {
                font-size: 11px;
                background: #141721;
                border: 1px solid #2e3648;
                color: #cbd5e1;
                padding: 3px 8px;
                border-radius: 4px;
            }
            .dict-brief-text {
                font-size: 12px;
                color: #b8c4d4;
                line-height: 1.42;
            }

            .dict-btn-advanced-toggle {
                background: #252a34;
                color: #cbd5e1;
                border: 1px solid #3a4252;
                border-radius: 6px;
                padding: 9px 14px;
                font-size: 12px;
                font-weight: 600;
                cursor: pointer;
                display: inline-flex;
                align-items: center;
                justify-content: center;
                gap: 6px;
                transition: all 0.15s ease;
            }
            .dict-btn-advanced-toggle:hover {
                background: #313846;
                border-color: #4A90E2;
                color: #ffffff;
            }

            /* Продвинутые настройки */
            .dictation-modal-body {
                padding: 18px 22px;
                overflow-y: auto;
                display: grid;
                grid-template-columns: 1fr 1fr;
                gap: 14px 18px;
            }
            .dict-adv-top-bar {
                grid-column: 1 / -1;
                display: flex;
                justify-content: space-between;
                align-items: center;
                padding-bottom: 8px;
                border-bottom: 1px solid #2d3345;
                margin-bottom: 2px;
            }
            .dict-btn-back-simple {
                background: transparent;
                color: #72B0FF;
                border: 1px solid #3a4252;
                border-radius: 5px;
                padding: 5px 10px;
                font-size: 12px;
                cursor: pointer;
                transition: background 0.15s;
            }
            .dict-btn-back-simple:hover {
                background: rgba(74, 144, 226, 0.15);
                border-color: #4A90E2;
            }
            .dict-field {
                display: flex;
                flex-direction: column;
                gap: 5px;
            }
            .dict-field.full-span {
                grid-column: 1 / -1;
            }
            .dict-field label {
                font-size: 11px;
                color: #94a3b8;
                font-weight: 600;
                text-transform: uppercase;
                letter-spacing: 0.4px;
            }
            .dict-select, .dict-input {
                background: #141721;
                color: #fff;
                border: 1px solid #3a4252;
                border-radius: 6px;
                padding: 7px 10px;
                font-size: 13px;
                outline: none;
            }
            .dict-select:focus, .dict-input:focus {
                border-color: #4A90E2;
            }
            .dict-dur-group {
                display: flex;
                flex-wrap: wrap;
                gap: 8px;
                align-items: center;
                background: #141721;
                padding: 8px 10px;
                border-radius: 6px;
                border: 1px solid #3a4252;
            }
            .dict-check-pill {
                display: inline-flex;
                align-items: center;
                gap: 5px;
                background: #252a34;
                border: 1px solid #3a4252;
                padding: 4px 9px;
                border-radius: 4px;
                font-size: 12px;
                cursor: pointer;
                user-select: none;
                color: #cbd5e1;
            }
            .dict-check-pill input {
                accent-color: #4A90E2;
                cursor: pointer;
            }
            .dict-dot-toggle {
                margin-left: auto;
                background: #2d3342;
                border: 1px solid #454f62;
                color: #cbd5e1;
                padding: 4px 10px;
                border-radius: 4px;
                font-size: 12px;
                cursor: pointer;
                font-weight: 600;
            }
            .dict-dot-toggle.active {
                background: #4A90E2;
                border-color: #72B0FF;
                color: #fff;
            }
            .dict-first-note-bar {
                display: flex;
                align-items: center;
                gap: 8px;
                background: #141721;
                border: 1px solid #3a4252;
                border-radius: 6px;
                padding: 8px 12px;
                cursor: pointer;
                user-select: none;
                font-size: 13px;
                color: #e1e6ed;
            }
            .dict-first-note-bar input {
                width: 15px;
                height: 15px;
                accent-color: #27AE60;
                cursor: pointer;
            }
            .dict-intervals-box {
                background: #141721;
                border: 1px solid #3a4252;
                border-radius: 6px;
                padding: 10px;
                max-height: 125px;
                overflow-y: auto;
                display: grid;
                grid-template-columns: 1fr 1fr;
                gap: 6px 12px;
            }
            .dict-interval-section-title {
                grid-column: 1 / -1;
                font-size: 11px;
                color: #4A90E2;
                font-weight: bold;
                margin-top: 4px;
                border-bottom: 1px solid #252a34;
                padding-bottom: 2px;
            }
            .dict-interval-item {
                display: flex;
                align-items: center;
                gap: 6px;
                font-size: 12px;
                color: #cbd5e1;
                cursor: pointer;
            }
            .dict-difficulty-desc {
                font-size: 11.5px;
                color: #2ECC71;
                background: rgba(46, 204, 113, 0.1);
                border: 1px solid rgba(46, 204, 113, 0.3);
                padding: 8px 10px;
                border-radius: 6px;
                line-height: 1.4;
            }
            .dictation-modal-footer {
                padding: 14px 22px;
                background: #252a34;
                border-top: 1px solid #323846;
                display: flex;
                justify-content: space-between;
                align-items: center;
                gap: 10px;
            }
            .dict-footer-right {
                display: flex;
                gap: 10px;
                margin-left: auto;
            }
            .dict-btn-start {
                background: #27AE60;
                color: #fff;
                border: none;
                padding: 9px 20px;
                border-radius: 6px;
                font-size: 13px;
                font-weight: bold;
                cursor: pointer;
                transition: background 0.15s;
            }
            .dict-btn-start:hover { background: #219150; }
            .dict-btn-cancel {
                background: #3a4252;
                color: #e1e6ed;
                border: none;
                padding: 9px 16px;
                border-radius: 6px;
                font-size: 13px;
                cursor: pointer;
            }
            .dict-btn-cancel:hover { background: #4a5366; }

            /* Плавающее окно результатов диктанта справа сверху */
            #dictation-result-widget {
                position: fixed;
                top: 64px;
                right: 95px;
                width: 268px;
                background: rgba(26, 29, 36, 0.96);
                border: 1px solid #3a4252;
                border-top: 3px solid #4A90E2;
                border-radius: 10px;
                padding: 14px;
                box-shadow: 0 10px 28px rgba(0, 0, 0, 0.7);
                z-index: 9500;
                color: #e1e6ed;
                font-family: var(--font-main, 'Segoe UI', sans-serif);
                backdrop-filter: blur(6px);
                display: flex;
                flex-direction: column;
                align-items: center;
                gap: 9px;
            }
            #dictation-result-widget h4 {
                margin: 0;
                font-size: 13px;
                color: #ffffff;
                text-transform: uppercase;
                letter-spacing: 0.5px;
            }
            .dict-pie-wrapper {
                position: relative;
                width: 112px;
                height: 112px;
                border-radius: 50%;
                display: flex;
                align-items: center;
                justify-content: center;
                box-shadow: inset 0 0 10px rgba(0,0,0,0.6);
            }
            .dict-pie-inner {
                width: 72px;
                height: 72px;
                border-radius: 50%;
                background: #1a1d24;
                display: flex;
                flex-direction: column;
                align-items: center;
                justify-content: center;
                font-weight: bold;
                font-size: 16px;
                color: #2ECC71;
            }
            .dict-stats-legend {
                width: 100%;
                display: flex;
                justify-content: space-between;
                font-size: 12px;
                padding: 6px 8px;
                background: #141721;
                border-radius: 6px;
                box-sizing: border-box;
            }
            .dict-stat-ok { color: #2ECC71; font-weight: 600; }
            .dict-stat-err { color: #E74C3C; font-weight: 600; }
            .dict-status-banner {
                width: 100%;
                box-sizing: border-box;
                text-align: center;
                font-size: 11.5px;
                font-weight: 600;
                border-radius: 6px;
                padding: 6px 8px;
                line-height: 1.35;
            }
            .dict-status-banner.level-up {
                color: #f1c40f;
                background: rgba(241, 196, 15, 0.14);
                border: 1px solid rgba(241, 196, 15, 0.4);
            }
            .dict-status-banner.level-down {
                color: #ff7675;
                background: rgba(231, 76, 60, 0.15);
                border: 1px solid rgba(231, 76, 60, 0.4);
            }
            .dict-status-banner.micro-adjust {
                color: #cbd5e1;
                background: #141721;
                border: 1px solid #2d3446;
            }
            .dict-result-actions {
                width: 100%;
                display: flex;
                flex-direction: column;
                gap: 6px;
            }
            .dict-btn-repeat {
                width: 100%;
                background: #27AE60;
                color: #fff;
                border: none;
                border-radius: 6px;
                padding: 8px 10px;
                font-size: 12px;
                font-weight: bold;
                cursor: pointer;
                transition: background 0.15s;
            }
            .dict-btn-repeat:hover { background: #219150; }
            .dict-btn-again {
                width: 100%;
                background: #4A90E2;
                color: #fff;
                border: none;
                border-radius: 6px;
                padding: 8px 10px;
                font-size: 12px;
                font-weight: bold;
                cursor: pointer;
                transition: background 0.15s;
            }
            .dict-btn-again:hover { background: #357ABD; }
        `;
        document.head.appendChild(style);
    }

    // --- ВСПОМОГАТЕЛЬНЫЕ МЕТОДЫ RANDOM И ХРАНЕНИЯ МИКРОПОДСТРОЙКИ ---

    createSeededRandom(seed) {
        let a = (seed ^ 0x9E3779B9) >>> 0;
        return function () {
            a |= 0;
            a = a + 0x6D2B79F5 | 0;
            let t = Math.imul(a ^ a >>> 15, 1 | a);
            t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
            return ((t ^ t >>> 14) >>> 0) / 4294967296;
        };
    }

    generateUniqueSeed() {
        if (window.crypto && window.crypto.getRandomValues) {
            const arr = new Uint32Array(1);
            window.crypto.getRandomValues(arr);
            return (arr[0] ^ (Date.now() & 0xFFFFFFFF)) >>> 0;
        }
        return (Math.floor(Math.random() * 2147483647) ^ Date.now()) >>> 0;
    }

    getCurrentUserKey() {
        const uService = window.userService || (typeof userService !== 'undefined' ? userService : null);
        if (uService && uService.currentUser && uService.currentUser.id) {
            return String(uService.currentUser.id);
        }
        try {
            const saved = JSON.parse(localStorage.getItem('app_user'));
            if (saved && saved.id) return String(saved.id);
        } catch (e) {}
        return 'guest';
    }

    /**
     * Чтение локального состояния мастерства на текущем уровне:
     * - perfectCount (0..5): сколько раз текущий уровень сдан на 100%
     * - subTier (-2..+2): адаптивная микроподстройка внутри уровня
     */
    loadMasteryState(expectedLevel = null) {
        const key = `daw_dictation_mastery_${this.getCurrentUserKey()}`;
        let parsed = null;
        try {
            const raw = localStorage.getItem(key);
            if (raw) parsed = JSON.parse(raw);
        } catch (e) {}

        const targetLvl = expectedLevel !== null
            ? Math.max(1, Math.min(100, parseInt(expectedLevel, 10) || 1))
            : (parsed?.level || 1);

        if (!parsed || parsed.level !== targetLvl) {
            const fresh = { level: targetLvl, perfectCount: 0, subTier: 0, lastScore: null };
            this.masteryState = fresh;
            this.saveMasteryState(fresh);
            return fresh;
        }

        this.masteryState = {
            level: targetLvl,
            perfectCount: Math.max(0, Math.min(REQUIRED_PERFECT_STREAK, parseInt(parsed.perfectCount, 10) || 0)),
            subTier: Math.max(-2, Math.min(2, parseInt(parsed.subTier, 10) || 0)),
            lastScore: parsed.lastScore !== undefined ? parsed.lastScore : null
        };
        return this.masteryState;
    }

    saveMasteryState(state) {
        const clean = {
            level: Math.max(1, Math.min(100, parseInt(state.level, 10) || 1)),
            perfectCount: Math.max(0, Math.min(REQUIRED_PERFECT_STREAK, parseInt(state.perfectCount, 10) || 0)),
            subTier: Math.max(-2, Math.min(2, parseInt(state.subTier, 10) || 0)),
            lastScore: state.lastScore !== undefined ? state.lastScore : null
        };
        this.masteryState = clean;
        try {
            const key = `daw_dictation_mastery_${this.getCurrentUserKey()}`;
            localStorage.setItem(key, JSON.stringify(clean));
        } catch (e) {}
        return clean;
    }

    // --- СПИРАЛЬНО-ВОЛНОВАЯ МАТРИЦА 100 УРОВНЕЙ И ГЕНЕРАТОР ОПИСАНИЙ ---

    /**
     * Сборка полного профиля уровня (1–100) с учетом:
     * 1) Макро-этапа (1..10)
     * 2) Волнового шага внутри десятка (1..10: Знакомство -> Закрепление -> Усложнение -> Интенсив -> Экзамен)
     * 3) Микроподстройки subTier (-2..+2) под текущую успешность ученика
     */
    buildSpiralLevelProfile(level100, subTier = 0) {
        const lvl = Math.max(1, Math.min(100, parseInt(level100, 10) || 1));
        const micro = Math.max(-2, Math.min(2, parseInt(subTier, 10) || 0));

        const stageIdx = Math.min(9, Math.floor((lvl - 1) / 10));
        const stepInStage = ((lvl - 1) % 10) + 1; // 1..10
        const macro = SPIRAL_MACRO_STAGES[stageIdx];

        // Волновая фаза внутри десятка
        let waveName = '';
        let waveFactor = 0; // 0.0 .. 1.0
        if (stepInStage <= 2) {
            waveName = 'Волна 1: Знакомство с новым элементом';
            waveFactor = 0.1; // Минимум длины и скачков, фокус на главной новинке этапа
        } else if (stepInStage <= 5) {
            waveName = 'Волна 2: Закрепление навыка';
            waveFactor = 0.42;
        } else if (stepInStage <= 8) {
            waveName = 'Волна 3: Развитие и плотность';
            waveFactor = 0.72;
        } else if (stepInStage === 9) {
            waveName = 'Волна 4: Пре-экзамен (интенсив)';
            waveFactor = 0.9;
        } else {
            waveName = 'Волна 5: Экзамен этапа';
            waveFactor = 1.0;
        }

        // Расчет числа тактов и нот лида по волне + микроподстройка subTier
        const [minM, maxM] = macro.baseMeasures;
        const [minN, maxN] = macro.baseNotes;

        let targetMeasures = Math.round(minM + (maxM - minM) * waveFactor);
        let noteCount = Math.round(minN + (maxN - minN) * waveFactor);

        // Микроподстройка (адаптация под ученика):
        // subTier < 0: чуть короче и спокойнее интервалы; subTier > 0: проверочное усложнение перед переходом
        noteCount += micro;
        if (micro <= -2) targetMeasures = Math.max(2, targetMeasures - 1);
        if (micro >= 2 && stepInStage >= 6) targetMeasures = Math.min(16, targetMeasures + 1);

        noteCount = Math.max(3, Math.min(24, noteCount));
        targetMeasures = Math.max(2, Math.min(16, targetMeasures));

        // Пул длительностей с учетом волновой фазы и микроподстройки
        let selectedDurations = [...macro.durations];
        if (stepInStage === 1 && selectedDurations.length > 2 && selectedDurations.includes(1)) {
            // На 1-м шаге этапа даем привыкнуть к фактуре до включения самых мелких шестнадцатых
            selectedDurations = selectedDurations.filter(d => d !== 1);
        }
        if (micro <= -2 && selectedDurations.length > 2) {
            // При сильном затруднении временно убираем самую мелкую длительность
            const minDur = Math.min(...selectedDurations);
            if (minDur <= 2) selectedDurations = selectedDurations.filter(d => d !== minDur);
        }

        const allowDotted = macro.allowDotted && !(stageIdx === 2 && stepInStage === 1 && micro < 0);
        const allowSyncopation = macro.allowSyncopation && (stepInStage >= 2 || stageIdx > 3) && micro > -2;
        const allowPickup = macro.allowPickup && stepInStage >= 3 && micro >= -1;
        const allowTresillo = macro.allowTresillo && (stepInStage >= 2 || stageIdx > 5) && micro >= -1;

        // Выбор размера: на шагах знакомства (1-2) всегда устойчивый 4/4, на высоких шагах — разнообразие метра
        let timeSig = '4/4';
        if (stepInStage >= 4 && macro.timeSigs.length > 1) {
            timeSig = macro.timeSigs[(lvl + Math.max(0, micro)) % macro.timeSigs.length];
        }

        // Вероятность скачков и широта интервалов
        const maxLeapSteps = Math.max(1, macro.maxLeapSteps + (micro >= 2 ? 1 : (micro <= -1 ? -1 : 0)));
        const leapProb = Math.max(0, Math.min(0.6, macro.leapProb * (0.7 + 0.5 * waveFactor) + micro * 0.04));
        const restProb = Math.max(0, Math.min(0.4, macro.restProb + (stepInStage >= 5 ? 0.05 : 0)));

        // Подсказка первой ноты: с 85 уровня отключается (кроме случая, когда ученик буксует: micro <= -1)
        const showFirstNote = (lvl < 85) || (micro <= -1);

        // Названия активных электронных слоев
        const layerNames = this.getElectronicLayerDefs(macro.voices).map(l => l.shortTitle);

        return {
            level: lvl,
            subTier: micro,
            stageNumber: macro.stage,
            stageTitle: macro.title,
            stageFocus: macro.focus,
            waveStep: stepInStage,
            waveName,
            voicesCount: macro.voices,
            layerNames,
            targetMeasures,
            noteCount,
            octave: 4,
            timeSig,
            selectedDurations,
            allowDotted,
            allowSyncopation,
            allowPickup,
            allowTresillo,
            degreesMode: macro.degreesMode,
            maxLeapSteps,
            leapProb,
            restProb,
            showFirstNote,
            recommendedScales: macro.recommendedScales,
            requiredIntervals: []
        };
    }

    /**
     * Определения независимых музыкальных слоев для электронной / современной музыки
     * с четким частотным разделением регистров, чтобы слои не сливались на слух
     */
    getElectronicLayerDefs(voicesCount) {
        const count = Math.max(1, Math.min(4, parseInt(voicesCount, 10) || 1));
        const layers = [
            {
                id: 'lead',
                shortTitle: 'Lead (Мелодия)',
                groupTitle: 'Слой 1: Lead (Мелодия)',
                color: 0x4A90E2,
                minMidi: 60, // C4
                maxMidi: 79  // G5
            }
        ];
        if (count >= 2) {
            layers.push({
                id: 'bass',
                shortTitle: 'Bass (Суб-бас / Грув)',
                groupTitle: 'Слой 2: Bass (Грув-бас)',
                color: 0x2ECC71,
                minMidi: 36, // C2
                maxMidi: 50  // D3 (строго ниже Арпа и Лида)
            });
        }
        if (count >= 3) {
            layers.push({
                id: 'arp',
                shortTitle: 'Arp / Pad (Фактура)',
                groupTitle: 'Слой 3: Arp / Pad (Фактура)',
                color: 0x9B59B6,
                minMidi: 50, // D3
                maxMidi: 62  // D4 (средний регистр)
            });
        }
        if (count >= 4) {
            layers.push({
                id: 'fx',
                shortTitle: 'Top Pluck / FX (Акценты)',
                groupTitle: 'Слой 4: Top Pluck / FX (Верхний отклик)',
                color: 0xE67E22,
                minMidi: 76, // E5
                maxMidi: 91  // G6 (кристальный верхний регистр в паузах лида)
            });
        }
        return layers;
    }

    /**
     * Генератор понятного динамического описания диктанта под любой уровень (1–100) и микроподстройку
     */
    generateDynamicLevelDescription(profile) {
        const durNamesMap = { 16: '1/1', 8: '1/2', 4: '1/4', 2: '1/8', 1: '1/16' };
        const durLabels = [...profile.selectedDurations]
            .sort((a, b) => b - a)
            .map(d => durNamesMap[d] || `${d}/16`)
            .join(', ');

        const rhythmExtras = [];
        if (profile.allowDotted) rhythmExtras.push('пунктир (ноты с точкой)');
        if (profile.allowPickup) rhythmExtras.push('затакт');
        if (profile.allowSyncopation) rhythmExtras.push('синкопы');
        if (profile.allowTresillo) rhythmExtras.push('ломаный грув 3+3+2');

        const degMap = {
            primary: 'опорные ступени (I, III, V)',
            all_scale: 'все ступени диатоники',
            leading: 'диатоника + острые вводные полутоны',
            chromatic: 'полный звукоряд с хроматическими проходящими'
        };

        let microNote = '';
        if (profile.subTier <= -2) microNote = 'Включено адаптивное облегчение (−2): компактная фраза и плавные ходы для уверенной опоры.';
        else if (profile.subTier === -1) microNote = 'Адаптация (−1): чуть меньше нот и сглаженные скачки.';
        else if (profile.subTier === 1) microNote = 'Проверка мастерства (+1): плотнее фраза и активнее интервальные ходы.';
        else if (profile.subTier >= 2) microNote = 'Высшая микросложность уровня (+2): контрольная проверка чистоты слуха перед переходом дальше.';

        const rhythmDesc = rhythmExtras.length > 0
            ? `Длительности: ${durLabels} + ${rhythmExtras.join(', ')}.`
            : `Длительности: ${durLabels} (ровный метрический пульс).`;

        const firstNoteHint = profile.showFirstNote
            ? 'Первая нота каждого слоя открыта для настройки.'
            : 'Чистый старт без подсказки первой ноты!';

        return {
            headerTitle: `Этап ${profile.stageNumber}: ${profile.stageTitle} (Уровень ${profile.level})`,
            waveBadge: profile.waveName,
            tags: [
                `🎛 Слои (${profile.voicesCount}): ${profile.layerNames.join(' + ')}`,
                `📐 Размер: ${profile.timeSig}`,
                `📏 ~${profile.targetMeasures} такт. (${profile.noteCount} нот в Lead)`
            ],
            bodyText: `${rhythmDesc} Звукоряд: ${degMap[profile.degreesMode] || 'диатоника'}. ${firstNoteHint} ${microNote}`.trim()
        };
    }

    // --- УПРАВЛЕНИЕ МОДАЛЬНЫМ ОКНОМ И РЕЖИМАМИ ---

    async openSettingsModal() {
        this.ensureSettingsModal();
        this.setModalMode(false); // По умолчанию всегда открываем упрощенное меню со статистикой

        const modal = document.getElementById('dictationSettingsModal');
        if (modal) modal.style.display = 'flex';

        await this.refreshStatsInModal();
    }

    closeSettingsModal() {
        const modal = document.getElementById('dictationSettingsModal');
        if (modal) modal.style.display = 'none';
    }

    setModalMode(isAdvanced) {
        this.isAdvancedMode = !!isAdvanced;

        const box = document.querySelector('#dictationSettingsModal .dictation-modal-box');
        const simpleBody = document.getElementById('dict-simple-body');
        const advBody = document.getElementById('dict-advanced-body');
        const advBtnFooter = document.getElementById('btn-open-advanced-dict');
        const modalTitle = document.getElementById('dict-modal-title');

        const simpleRoot = document.getElementById('dict-simple-root');
        const simpleScale = document.getElementById('dict-simple-scale');
        const advRoot = document.getElementById('dict-root');
        const advScale = document.getElementById('dict-scale');

        if (this.isAdvancedMode) {
            if (simpleRoot && advRoot) advRoot.value = simpleRoot.value;
            if (simpleScale && advScale) advScale.value = simpleScale.value;

            // Подставляем параметры текущего уровня ученика в контролы продвинутого режима как удобную отправную точку
            const lvl = Math.max(1, Math.min(100, parseInt(this.studentStats?.level, 10) || 1));
            const profile = this.buildSpiralLevelProfile(lvl, this.masteryState?.subTier || 0);
            this.applyProfileToAdvancedControls(profile);
        } else {
            if (simpleRoot && advRoot) simpleRoot.value = advRoot.value;
            if (simpleScale && advScale) simpleScale.value = advScale.value;
            this.renderStatsCards();
        }

        if (box) box.classList.toggle('advanced-open', this.isAdvancedMode);
        if (simpleBody) simpleBody.style.display = this.isAdvancedMode ? 'none' : 'flex';
        if (advBody) advBody.style.display = this.isAdvancedMode ? 'grid' : 'none';
        if (advBtnFooter) advBtnFooter.style.display = this.isAdvancedMode ? 'none' : 'inline-flex';
        if (modalTitle) {
            modalTitle.textContent = this.isAdvancedMode
                ? '⚙️ Продвинутые настройки диктанта'
                : '🎼 Музыкальный диктант';
        }
    }

    applyProfileToAdvancedControls(profile) {
        const diffSelect = document.getElementById('dict-difficulty');
        const countInput = document.getElementById('dict-note-count');
        const tsSelect = document.getElementById('dict-time-sig');
        const voicesSelect = document.getElementById('dict-voices');
        const degSelect = document.getElementById('dict-degrees-mode');
        const dotBtn = document.getElementById('dict-dotted-btn');
        const firstNoteCb = document.getElementById('dict-show-first-note');

        if (diffSelect) diffSelect.value = String(profile.level);
        if (countInput) countInput.value = String(profile.noteCount);
        if (tsSelect) tsSelect.value = profile.timeSig;
        if (voicesSelect) voicesSelect.value = String(profile.voicesCount);
        if (degSelect) degSelect.value = profile.degreesMode;
        if (dotBtn) dotBtn.classList.toggle('active', !!profile.allowDotted);
        if (firstNoteCb) firstNoteCb.checked = !!profile.showFirstNote;

        document.querySelectorAll('.dict-dur-cb').forEach(cb => {
            const val = parseInt(cb.value, 10);
            cb.checked = profile.selectedDurations.includes(val);
        });

        this.updateAdvancedDifficultyHint(profile.level);
    }

    updateAdvancedDifficultyHint(levelVal) {
        const diffHint = document.getElementById('dict-difficulty-hint');
        if (!diffHint) return;
        const profile = this.buildSpiralLevelProfile(levelVal, 0);
        const desc = this.generateDynamicLevelDescription(profile);
        diffHint.innerHTML = `<strong>${desc.headerTitle} (${desc.waveBadge})</strong><br>${desc.bodyText}`;
    }

    async refreshStatsInModal() {
        const uService = window.userService || (typeof userService !== 'undefined' ? userService : null);
        const syncBadge = document.getElementById('dict-sync-status');

        if (uService) {
            this.studentStats = uService.loadLocalDictationStats();
            this.loadMasteryState(this.studentStats.level);
            this.renderStatsCards();

            if (uService.currentUser && uService.currentUser.id) {
                if (syncBadge) syncBadge.textContent = 'Синхронизация...';
                const res = await uService.loadDictationStats();
                if (res && res.stats) {
                    this.studentStats = res.stats;
                    this.loadMasteryState(this.studentStats.level);
                    this.renderStatsCards();
                }
                if (syncBadge) syncBadge.textContent = `Ученик: ${uService.currentUser.name}`;
            } else {
                if (syncBadge) syncBadge.textContent = 'Гостевой режим (локально)';
            }
        } else {
            this.loadMasteryState(this.studentStats.level);
            this.renderStatsCards();
            if (syncBadge) syncBadge.textContent = 'Гостевой режим';
        }
    }

    renderStatsCards() {
        const lvl = Math.max(1, Math.min(100, parseInt(this.studentStats.level, 10) || 1));
        const cnt = Math.max(0, parseInt(this.studentStats.count, 10) || 0);
        const pct = Math.max(0, Math.min(100, Math.round(parseFloat(this.studentStats.percent) || 0)));

        const mastery = this.loadMasteryState(lvl);

        const lvlEl = document.getElementById('dict-stat-level-val');
        const cntEl = document.getElementById('dict-stat-count-val');
        const pctEl = document.getElementById('dict-stat-percent-val');

        if (lvlEl) lvlEl.textContent = `${lvl} / 100`;
        if (cntEl) cntEl.textContent = String(cnt);
        if (pctEl) pctEl.textContent = `${pct}%`;

        // Индикация 5 стопроцентных подтверждений и микроподстройки
        const starsContainer = document.getElementById('dict-mastery-stars');
        if (starsContainer) {
            let starsHtml = '';
            for (let i = 0; i < REQUIRED_PERFECT_STREAK; i++) {
                const isFilled = i < mastery.perfectCount;
                starsHtml += `<span class="dict-star-dot ${isFilled ? 'filled' : ''}" title="Подтверждение 100% #${i + 1}">★</span>`;
            }
            starsContainer.innerHTML = starsHtml;
        }

        const masteryTextEl = document.getElementById('dict-mastery-counter-text');
        if (masteryTextEl) {
            const rem = Math.max(0, REQUIRED_PERFECT_STREAK - mastery.perfectCount);
            masteryTextEl.textContent = rem === 0
                ? 'Готов к переходу!'
                : `100%-ных сдач для перехода: ${mastery.perfectCount} из ${REQUIRED_PERFECT_STREAK}`;
        }

        const subTierEl = document.getElementById('dict-subtier-badge');
        if (subTierEl) {
            subTierEl.className = 'dict-subtier-pill';
            if (mastery.subTier < 0) {
                subTierEl.classList.add('tier-easier');
                subTierEl.textContent = `Адаптация ${mastery.subTier} (чуть проще)`;
            } else if (mastery.subTier > 0) {
                subTierEl.classList.add('tier-harder');
                subTierEl.textContent = `Проверка мастерства +${mastery.subTier}`;
            } else {
                subTierEl.classList.add('tier-normal');
                subTierEl.textContent = 'Базовый баланс уровня';
            }
        }

        // Динамическая карточка описания текущего диктанта
        const profile = this.buildSpiralLevelProfile(lvl, mastery.subTier);
        const desc = this.generateDynamicLevelDescription(profile);

        const briefBox = document.getElementById('dict-simple-dynamic-brief');
        if (briefBox) {
            briefBox.innerHTML = `
                <div class="dict-brief-header">
                    <span class="dict-brief-title">${desc.headerTitle}</span>
                    <span class="dict-wave-badge">${desc.waveBadge}</span>
                </div>
                <div class="dict-brief-tags">
                    ${desc.tags.map(t => `<span class="dict-brief-tag">${t}</span>`).join('')}
                </div>
                <div class="dict-brief-text">${desc.bodyText}</div>
            `;
        }
    }

    ensureSettingsModal() {
        if (document.getElementById('dictationSettingsModal')) return;

        const rootOptions = (typeof NOTE_NAMES_LATIN !== 'undefined' ? NOTE_NAMES_LATIN : ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'])
            .map((n, idx) => `<option value="${idx}">${n}</option>`).join('');

        const scalesObj = (typeof HARMONY_SCALES !== 'undefined') ? HARMONY_SCALES : {
            major: { name: 'Ионийский (Мажор)', intervals: [0, 2, 4, 5, 7, 9, 11] },
            minor: { name: 'Эолийский (Минор)', intervals: [0, 2, 3, 5, 7, 8, 10] }
        };
        const scaleOptions = Object.keys(scalesObj)
            .map(k => `<option value="${k}">${scalesObj[k].name}</option>`).join('');

        const diatonicHtml = DICTATION_INTERVALS.filter(i => i.type === 'diatonic').map(i => `
            <label class="dict-interval-item">
                <input type="checkbox" class="dict-req-interval" value="${i.semitones}">
                <span>${i.name}</span>
            </label>
        `).join('');

        const extendedHtml = DICTATION_INTERVALS.filter(i => i.type === 'extended').map(i => `
            <label class="dict-interval-item">
                <input type="checkbox" class="dict-req-interval" value="${i.semitones}">
                <span>${i.name}</span>
            </label>
        `).join('');

        const levelOptions = Array.from({ length: 100 }, (_, idx) => {
            const lvl = idx + 1;
            const stg = SPIRAL_MACRO_STAGES[Math.min(9, Math.floor((lvl - 1) / 10))];
            return `<option value="${lvl}">Уровень ${lvl} — ${stg.title}</option>`;
        }).join('');

        const modal = document.createElement('div');
        modal.id = 'dictationSettingsModal';
        modal.innerHTML = `
            <div class="dictation-modal-box">
                <div class="dictation-modal-header">
                    <h2 id="dict-modal-title">🎼 Музыкальный диктант</h2>
                    <button id="btn-close-dict-modal" class="btn-close">&times;</button>
                </div>

                <!-- УПРОЩЕННОЕ МЕНЮ СО СТАТИСТИКОЙ И ДИНАМИЧЕСКИМ ОПИСАНИЕМ -->
                <div id="dict-simple-body" class="dictation-simple-body">
                    <div class="dict-stats-header-row">
                        <span>Прогресс развития музыкального слуха</span>
                        <span id="dict-sync-status" class="dict-sync-badge">Загрузка...</span>
                    </div>

                    <div class="dict-stats-grid">
                        <div class="dict-stat-card">
                            <div id="dict-stat-level-val" class="dict-stat-value accent-level">1 / 100</div>
                            <div class="dict-stat-label">Текущий уровень</div>
                        </div>
                        <div class="dict-stat-card">
                            <div id="dict-stat-count-val" class="dict-stat-value">0</div>
                            <div class="dict-stat-label">Написано диктантов</div>
                        </div>
                        <div class="dict-stat-card">
                            <div id="dict-stat-percent-val" class="dict-stat-value accent-percent">0%</div>
                            <div class="dict-stat-label">Средняя точность</div>
                        </div>
                    </div>

                    <div class="dict-mastery-bar">
                        <div class="dict-mastery-top">
                            <span id="dict-mastery-counter-text">100%-ных сдач для перехода: 0 из 5</span>
                            <span id="dict-subtier-badge" class="dict-subtier-pill tier-normal">Базовый баланс уровня</span>
                        </div>
                        <div style="display:flex; justify-content:space-between; align-items:center;">
                            <div id="dict-mastery-stars" class="dict-stars-row"></div>
                            <span style="font-size:10.5px; color:#64748b;">&lt;50% — откат на −1 ур.</span>
                        </div>
                    </div>

                    <div class="dict-simple-controls">
                        <div class="dict-field">
                            <label>Основной тон</label>
                            <select id="dict-simple-root" class="dict-select">${rootOptions}</select>
                        </div>
                        <div class="dict-field">
                            <label>Выберите лад</label>
                            <select id="dict-simple-scale" class="dict-select">${scaleOptions}</select>
                        </div>
                    </div>

                    <div id="dict-simple-dynamic-brief" class="dict-dynamic-brief"></div>
                </div>

                <!-- ПРОДВИНУТЫЕ НАСТРОЙКИ (ПО КНОПКЕ) -->
                <div id="dict-advanced-body" class="dictation-modal-body" style="display: none;">
                    <div class="dict-adv-top-bar">
                        <span style="font-size:12px; color:#94a3b8;">Тонкая ручная настройка параметров диктанта</span>
                        <button type="button" id="btn-back-to-simple-dict" class="dict-btn-back-simple">← К статистике и уровню</button>
                    </div>

                    <!-- 1. Основной тон -->
                    <div class="dict-field">
                        <label>1. Основной тон</label>
                        <select id="dict-root" class="dict-select">${rootOptions}</select>
                    </div>

                    <!-- 2. Лад -->
                    <div class="dict-field">
                        <label>2. Лад</label>
                        <select id="dict-scale" class="dict-select">${scaleOptions}</select>
                    </div>

                    <!-- 3. Количество нот в Lead -->
                    <div class="dict-field">
                        <label>3. Нот в мелодии Lead (от 2 до 30)</label>
                        <input type="number" id="dict-note-count" class="dict-input" min="2" max="30" value="8">
                    </div>

                    <!-- 4. Октава лида -->
                    <div class="dict-field">
                        <label>4. Регистр мелодии (Lead)</label>
                        <select id="dict-octave" class="dict-select">
                            <option value="3">Малая октава (C3)</option>
                            <option value="4" selected>Первая октава (C4)</option>
                            <option value="5">Вторая октава (C5)</option>
                        </select>
                    </div>

                    <!-- 5. Музыкальный размер -->
                    <div class="dict-field">
                        <label>5. Музыкальный размер</label>
                        <select id="dict-time-sig" class="dict-select">
                            <option value="4/4" selected>4/4</option>
                            <option value="3/4">3/4</option>
                            <option value="2/4">2/4</option>
                            <option value="5/4">5/4</option>
                        </select>
                    </div>

                    <!-- 7. Количество электронных слоев -->
                    <div class="dict-field">
                        <label>7. Музыкальные слои (1–4)</label>
                        <select id="dict-voices" class="dict-select">
                            <option value="1" selected>1 слой: Lead (Мелодия)</option>
                            <option value="2">2 слоя: Lead + Bass (Суб-бас)</option>
                            <option value="3">3 слоя: Lead + Arp/Pad + Bass</option>
                            <option value="4">4 слоя: Lead + Arp + Bass + Top FX</option>
                        </select>
                    </div>

                    <!-- 6. Длительности нот -->
                    <div class="dict-field full-span">
                        <label>6. Длительности нот</label>
                        <div class="dict-dur-group">
                            <label class="dict-check-pill"><input type="checkbox" class="dict-dur-cb" value="16"> 1/1</label>
                            <label class="dict-check-pill"><input type="checkbox" class="dict-dur-cb" value="8" checked> 1/2</label>
                            <label class="dict-check-pill"><input type="checkbox" class="dict-dur-cb" value="4" checked> 1/4</label>
                            <label class="dict-check-pill"><input type="checkbox" class="dict-dur-cb" value="2"> 1/8</label>
                            <label class="dict-check-pill"><input type="checkbox" class="dict-dur-cb" value="1"> 1/16</label>
                            <button type="button" id="dict-dotted-btn" class="dict-dot-toggle" title="Разрешить длительности с точкой">• С точками</button>
                        </div>
                    </div>

                    <!-- 8. Допустимые ступени -->
                    <div class="dict-field">
                        <label>8. Звукоряд и ступени</label>
                        <select id="dict-degrees-mode" class="dict-select">
                            <option value="primary" selected>Опорные ступени (I, III, V)</option>
                            <option value="all_scale">Все ступени лада</option>
                            <option value="leading">С вводными полутонами</option>
                            <option value="chromatic">С хроматическими проходящими</option>
                        </select>
                    </div>

                    <!-- 10. Уровень спиральной шкалы (1–100) -->
                    <div class="dict-field">
                        <label>10. Уровень шкалы (1–100)</label>
                        <select id="dict-difficulty" class="dict-select">${levelOptions}</select>
                    </div>

                    <div class="dict-field full-span" style="margin-top:-6px;">
                        <div id="dict-difficulty-hint" class="dict-difficulty-desc"></div>
                    </div>

                    <!-- 11. Настройка подсказки первой ноты -->
                    <div class="dict-field full-span">
                        <label class="dict-first-note-bar">
                            <input type="checkbox" id="dict-show-first-note" checked>
                            <span>🎵 Показать первую ноту каждого слоя (настройка слуха перед записью)</span>
                        </label>
                    </div>

                    <!-- 9. Обязательные интервалы -->
                    <div class="dict-field full-span">
                        <label>9. Обязательные интервалы в мелодии Lead</label>
                        <div class="dict-intervals-box">
                            <div class="dict-interval-section-title">Основные (диатонические)</div>
                            ${diatonicHtml}
                            <div class="dict-interval-section-title">Расширенные (включая хроматические)</div>
                            ${extendedHtml}
                        </div>
                    </div>
                </div>

                <div class="dictation-modal-footer">
                    <button type="button" id="btn-open-advanced-dict" class="dict-btn-advanced-toggle">⚙️ Продвинутые настройки</button>
                    <div class="dict-footer-right">
                        <button type="button" id="btn-cancel-dict-modal" class="dict-btn-cancel">Отмена</button>
                        <button type="button" id="btn-start-dictation" class="dict-btn-start">▶ Начать диктант</button>
                    </div>
                </div>
            </div>
        `;

        document.body.appendChild(modal);

        document.getElementById('btn-close-dict-modal').onclick = () => this.closeSettingsModal();
        document.getElementById('btn-cancel-dict-modal').onclick = () => this.closeSettingsModal();

        document.getElementById('btn-open-advanced-dict').onclick = () => this.setModalMode(true);
        document.getElementById('btn-back-to-simple-dict').onclick = () => this.setModalMode(false);

        const dotBtn = document.getElementById('dict-dotted-btn');
        dotBtn.onclick = () => dotBtn.classList.toggle('active');

        const diffSelect = document.getElementById('dict-difficulty');
        diffSelect.onchange = () => {
            const lvl = parseInt(diffSelect.value, 10) || 1;
            const profile = this.buildSpiralLevelProfile(lvl, 0);
            this.applyProfileToAdvancedControls(profile);
        };

        this.updateAdvancedDifficultyHint(1);

        document.getElementById('btn-start-dictation').onclick = () => this.startNewDictationSession();
    }

    // --- ЗАПУСК И ПАРСИНГ СЕССИИ ДИКТАНТА ---

    launchDictationTab(settingsObj, inSameTab = false) {
        const seed = this.generateUniqueSeed();
        const url = new URL(window.location.origin + window.location.pathname);
        url.searchParams.set('dictation', '1');
        url.searchParams.set('root', String(settingsObj.root));
        url.searchParams.set('scale', settingsObj.scaleKey);
        url.searchParams.set('count', String(settingsObj.noteCount));
        url.searchParams.set('oct', String(settingsObj.octave));
        url.searchParams.set('ts', settingsObj.timeSig);
        url.searchParams.set('voices', String(settingsObj.voicesCount));
        url.searchParams.set('deg', settingsObj.degreesMode);
        url.searchParams.set('diff', String(settingsObj.difficulty));
        url.searchParams.set('sub', String(settingsObj.subTier || 0));
        url.searchParams.set('mode', settingsObj.mode || 'simple');
        url.searchParams.set('dot', settingsObj.allowDotted ? '1' : '0');
        url.searchParams.set('sync', settingsObj.allowSyncopation ? '1' : '0');
        url.searchParams.set('pick', settingsObj.allowPickup ? '1' : '0');
        url.searchParams.set('tres', settingsObj.allowTresillo ? '1' : '0');
        url.searchParams.set('first', settingsObj.showFirstNote ? '1' : '0');
        url.searchParams.set('durs', settingsObj.selectedDurations.join(','));
        if (settingsObj.requiredIntervals && settingsObj.requiredIntervals.length > 0) {
            url.searchParams.set('req', settingsObj.requiredIntervals.join(','));
        }
        url.searchParams.set('seed', String(seed));

        if (inSameTab) {
            window.location.href = url.toString();
        } else {
            window.open(url.toString(), '_blank');
        }
    }

    startNewDictationSession() {
        if (!this.isAdvancedMode) {
            const root = parseInt(document.getElementById('dict-simple-root')?.value || '0', 10);
            const scaleKey = document.getElementById('dict-simple-scale')?.value || 'major';
            const currentLevel = Math.max(1, Math.min(100, parseInt(this.studentStats?.level, 10) || 1));
            const mastery = this.loadMasteryState(currentLevel);
            const profile = this.buildSpiralLevelProfile(currentLevel, mastery.subTier);

            this.closeSettingsModal();
            this.launchDictationTab({
                root,
                scaleKey,
                noteCount: profile.noteCount,
                octave: profile.octave,
                timeSig: profile.timeSig,
                voicesCount: profile.voicesCount,
                degreesMode: profile.degreesMode,
                difficulty: profile.level,
                subTier: profile.subTier,
                mode: 'simple',
                allowDotted: profile.allowDotted,
                allowSyncopation: profile.allowSyncopation,
                allowPickup: profile.allowPickup,
                allowTresillo: profile.allowTresillo,
                showFirstNote: profile.showFirstNote,
                selectedDurations: profile.selectedDurations,
                requiredIntervals: []
            }, this.isDictationMode);
            return;
        }

        // Продвинутый режим
        const root = parseInt(document.getElementById('dict-root')?.value || '0', 10);
        const scaleKey = document.getElementById('dict-scale')?.value || 'major';
        const noteCount = Math.max(2, Math.min(30, parseInt(document.getElementById('dict-note-count')?.value || '8', 10)));
        const octave = parseInt(document.getElementById('dict-octave')?.value || '4', 10);
        const timeSig = document.getElementById('dict-time-sig')?.value || '4/4';
        const voicesCount = Math.max(1, Math.min(4, parseInt(document.getElementById('dict-voices')?.value || '1', 10)));
        const degreesMode = document.getElementById('dict-degrees-mode')?.value || 'primary';
        const difficulty = Math.max(1, Math.min(100, parseInt(document.getElementById('dict-difficulty')?.value || '1', 10)));
        const allowDotted = document.getElementById('dict-dotted-btn')?.classList.contains('active') || false;
        const showFirstNote = document.getElementById('dict-show-first-note')?.checked ?? true;

        const baseProfile = this.buildSpiralLevelProfile(difficulty, 0);

        let selectedDurations = Array.from(document.querySelectorAll('.dict-dur-cb:checked'))
            .map(cb => parseInt(cb.value, 10));
        if (selectedDurations.length === 0) selectedDurations = [4];

        const requiredIntervals = Array.from(document.querySelectorAll('.dict-req-interval:checked'))
            .map(cb => parseInt(cb.value, 10));

        this.closeSettingsModal();

        this.launchDictationTab({
            root,
            scaleKey,
            noteCount,
            octave,
            timeSig,
            voicesCount,
            degreesMode,
            difficulty,
            subTier: 0,
            mode: 'advanced',
            allowDotted,
            allowSyncopation: baseProfile.allowSyncopation,
            allowPickup: baseProfile.allowPickup,
            allowTresillo: baseProfile.allowTresillo,
            showFirstNote,
            selectedDurations,
            requiredIntervals
        }, this.isDictationMode);
    }

    /**
     * Кнопка "Следующий / Повторить": в режиме обучения сразу подхватывает актуальный уровень и новую микроподстройку!
     */
    repeatDictationWithSameSettings() {
        if (!this.sessionData || !this.sessionData.settings) {
            this.openSettingsModal();
            return;
        }
        const prev = this.sessionData.settings;
        if (prev.mode === 'simple') {
            const currentLvl = Math.max(1, Math.min(100, parseInt(this.studentStats?.level, 10) || prev.difficulty));
            const mastery = this.loadMasteryState(currentLvl);
            const updated = this.buildSpiralLevelProfile(currentLvl, mastery.subTier);

            this.launchDictationTab({
                ...prev,
                noteCount: updated.noteCount,
                timeSig: updated.timeSig,
                voicesCount: updated.voicesCount,
                degreesMode: updated.degreesMode,
                difficulty: updated.level,
                subTier: updated.subTier,
                allowDotted: updated.allowDotted,
                allowSyncopation: updated.allowSyncopation,
                allowPickup: updated.allowPickup,
                allowTresillo: updated.allowTresillo,
                showFirstNote: updated.showFirstNote,
                selectedDurations: updated.selectedDurations
            }, true);
            return;
        }
        this.launchDictationTab(prev, true);
    }

    parseSettingsFromUrl() {
        const params = new URLSearchParams(window.location.search);
        if (params.get('dictation') !== '1') return null;

        const dursRaw = params.get('durs') || '8,4';
        const selectedDurations = dursRaw.split(',').map(v => parseInt(v, 10)).filter(n => !isNaN(n) && n > 0);

        const reqRaw = params.get('req') || '';
        const requiredIntervals = reqRaw
            ? reqRaw.split(',').map(v => parseInt(v, 10)).filter(n => !isNaN(n) && n > 0)
            : [];

        const rawDiff = Math.max(1, Math.min(100, parseInt(params.get('diff') || '1', 10)));
        const rawSub = Math.max(-2, Math.min(2, parseInt(params.get('sub') || '0', 10)));
        const spiralProfile = this.buildSpiralLevelProfile(rawDiff, rawSub);

        return {
            root: parseInt(params.get('root') || '0', 10),
            scaleKey: params.get('scale') || 'major',
            noteCount: Math.max(2, Math.min(30, parseInt(params.get('count') || String(spiralProfile.noteCount), 10))),
            octave: parseInt(params.get('oct') || '4', 10),
            timeSig: params.get('ts') || spiralProfile.timeSig,
            voicesCount: Math.max(1, Math.min(4, parseInt(params.get('voices') || String(spiralProfile.voicesCount), 10))),
            degreesMode: params.get('deg') || spiralProfile.degreesMode,
            difficulty: rawDiff,
            subTier: rawSub,
            spiralProfile,
            mode: params.get('mode') || 'simple',
            allowDotted: params.has('dot') ? params.get('dot') === '1' : spiralProfile.allowDotted,
            allowSyncopation: params.has('sync') ? params.get('sync') === '1' : spiralProfile.allowSyncopation,
            allowPickup: params.has('pick') ? params.get('pick') === '1' : spiralProfile.allowPickup,
            allowTresillo: params.has('tres') ? params.get('tres') === '1' : spiralProfile.allowTresillo,
            showFirstNote: params.has('first') ? params.get('first') === '1' : spiralProfile.showFirstNote,
            selectedDurations: selectedDurations.length > 0 ? selectedDurations : spiralProfile.selectedDurations,
            requiredIntervals,
            seed: parseInt(params.get('seed') || String(this.generateUniqueSeed()), 10)
        };
    }

    // --- ГЕНЕРАТОР РИТМИКИ И МНОГОСЛОЙНОЙ ЭЛЕКТРОННОЙ ФАКТУРЫ ---

    /**
     * Генерация ритма мелодии Lead с поддержкой:
     * - прямого ритма на ранних уровнях,
     * - затакта (allowPickup),
     * - внутритактовых синкоп (allowSyncopation),
     * - ломаного электронного грува 3+3+2 трезилло (allowTresillo),
     * - фразовых цезур (пауз) и завершения на сильную долю финального такта.
     * Все длительности строго из стандартного набора DAW (1, 2, 3, 4, 6, 8, 12, 16 слотов),
     * чтобы диктант на 100% точно записывался штатными кнопками редактора!
     */
    buildLeadRhythm(settings, slotsPerMeasure, slotsPerBeat, durationPool, rng) {
        const randItem = (arr) => arr[Math.floor(rng() * arr.length)];
        const standardValidSlots = new Set([1, 2, 3, 4, 6, 8, 12, 16]);

        const noteCount = settings.noteCount;
        const events = [];
        let currentSlot = 0;

        // Опциональный затакт (вход со слабой доли первого такта)
        if (settings.allowPickup && noteCount >= 6 && rng() < 0.35) {
            currentSlot = Math.max(2, slotsPerMeasure - slotsPerBeat);
        }

        let activeBurstDur = null;
        const halfPoint = Math.floor(noteCount / 2);

        for (let i = 0; i < noteCount; i++) {
            const isLastNote = (i === noteCount - 1);
            const isPenultimateNote = (i === noteCount - 2);
            const posInMeasure = currentSlot % slotsPerMeasure;
            const remInMeasure = slotsPerMeasure - posInMeasure;
            const posInBeat = currentSlot % slotsPerBeat;
            const remInBeat = slotsPerBeat - posInBeat;

            // Финальная нота Lead: на сильную долю заключительного такта длительностью в целый такт (или 1/2 в 5/4)
            if (isLastNote) {
                if (posInMeasure !== 0) {
                    currentSlot += remInMeasure;
                }
                const finalDur = standardValidSlots.has(slotsPerMeasure) ? slotsPerMeasure : 8;
                events.push({
                    start: currentSlot,
                    duration: finalDur,
                    dotted: (finalDur === 12),
                    isStrongBeat: true,
                    isPhraseEnd: true
                });
                currentSlot += finalDur;
                break;
            }

            // Фигура трезилло (3+3+2 восьмых с точкой + восьмая = 8 слотов, т.е. полтакта в 4/4)
            if (
                settings.allowTresillo &&
                posInMeasure === 0 &&
                slotsPerMeasure >= 8 &&
                i <= noteCount - 4 &&
                rng() < 0.28
            ) {
                events.push({ start: currentSlot, duration: 3, dotted: true, isStrongBeat: true, isPhraseEnd: false });
                events.push({ start: currentSlot + 3, duration: 3, dotted: true, isStrongBeat: false, isPhraseEnd: false });
                events.push({ start: currentSlot + 6, duration: 2, dotted: false, isStrongBeat: false, isPhraseEnd: false });
                currentSlot += 8;
                i += 2;
                activeBurstDur = null;
                continue;
            }

            // Внутритактовая синкопа (2 + 4 + 2 слота = 1/8 + 1/4 + 1/8 внутри полутакта)
            if (
                settings.allowSyncopation &&
                posInBeat === 0 &&
                remInMeasure >= 8 &&
                i <= noteCount - 4 &&
                rng() < 0.25
            ) {
                events.push({ start: currentSlot, duration: 2, dotted: false, isStrongBeat: (posInMeasure === 0), isPhraseEnd: false });
                events.push({ start: currentSlot + 2, duration: 4, dotted: false, isStrongBeat: false, isPhraseEnd: false });
                events.push({ start: currentSlot + 6, duration: 2, dotted: false, isStrongBeat: false, isPhraseEnd: false });
                currentSlot += 8;
                i += 2;
                activeBurstDur = null;
                continue;
            }

            // Предпоследняя нота аккуратно доводит такт до сильной доли финала
            if (isPenultimateNote && posInMeasure > 0 && standardValidSlots.has(remInMeasure)) {
                events.push({
                    start: currentSlot,
                    duration: remInMeasure,
                    dotted: (remInMeasure === 3 || remInMeasure === 6 || remInMeasure === 12),
                    isStrongBeat: (posInBeat === 0),
                    isPhraseEnd: false
                });
                currentSlot += remInMeasure;
                continue;
            }

            let validDurs = durationPool.filter(d => d.slots <= remInMeasure);
            if (validDurs.length === 0) {
                const fallback = [8, 6, 4, 3, 2, 1].find(s => s <= remInMeasure) || 1;
                validDurs = [{ slots: fallback, dotted: (fallback === 3 || fallback === 6) }];
            }

            if (posInBeat !== 0 && activeBurstDur !== null && activeBurstDur <= remInBeat) {
                const sameBurst = validDurs.filter(d => d.slots === activeBurstDur);
                validDurs = sameBurst.length > 0 ? sameBurst : [{ slots: Math.min(activeBurstDur, remInBeat), dotted: false }];
            } else {
                activeBurstDur = null;

                if (!settings.allowSyncopation && posInMeasure !== 0 && events.length > 0) {
                    const measureStartSlot = currentSlot - posInMeasure;
                    const firstInM = events.find(e => e.start === measureStartSlot);
                    const maxAllowed = firstInM ? firstInM.duration : remInMeasure;
                    const nonSync = validDurs.filter(d => d.slots <= maxAllowed);
                    if (nonSync.length > 0) validDurs = nonSync;
                }

                const preview = randItem(validDurs);
                if (preview.slots < slotsPerBeat) {
                    activeBurstDur = preview.slots;
                    validDurs = [preview];
                }
            }

            const chosen = randItem(validDurs);
            const isPhraseEnd = (i === halfPoint - 1 && noteCount >= 5);

            events.push({
                start: currentSlot,
                duration: chosen.slots,
                dotted: !!chosen.dotted,
                isStrongBeat: (posInMeasure === 0) || (slotsPerMeasure >= 12 && posInMeasure === Math.floor(slotsPerMeasure / 2)),
                isPhraseEnd
            });

            currentSlot += chosen.slots;

            // Фразовая пауза (дыхание / пространство для FX-слоя)
            const restChance = settings.spiralProfile ? settings.spiralProfile.restProb : 0.2;
            if (isPhraseEnd && restChance > 0) {
                const newPos = currentSlot % slotsPerMeasure;
                if (newPos > 0) {
                    currentSlot += (slotsPerMeasure - newPos);
                    activeBurstDur = null;
                } else if (noteCount >= 6) {
                    currentSlot += slotsPerBeat;
                    activeBurstDur = null;
                }
            } else if (!isPhraseEnd && restChance > 0.18 && (currentSlot % slotsPerBeat === 0) && rng() < restChance * 0.45) {
                currentSlot += slotsPerBeat;
                activeBurstDur = null;
            }
        }

        return events;
    }

    /**
     * Построение звукоряда в заданном MIDI-диапазоне для конкретного электронного слоя
     */
    buildScaleInRegister(root, scaleIntervals, degreesMode, minMidi, maxMidi) {
        const scalePitches = [];
        const triadPitches = [];
        const primaryPitches = [];

        for (let p = minMidi; p <= maxMidi; p++) {
            const rel = ((p - root) % 12 + 12) % 12;
            const degIdx = scaleIntervals.indexOf(rel);

            if (degIdx !== -1) {
                scalePitches.push(p);
                if (degIdx === 0 || degIdx === 2 || degIdx === 4) {
                    triadPitches.push(p);
                    primaryPitches.push(p);
                } else if (degIdx === 3) {
                    primaryPitches.push(p);
                }
            } else if (degreesMode === 'chromatic') {
                scalePitches.push(p);
            } else if (degreesMode === 'leading' && (rel === 11 || rel === 6 || rel === 1)) {
                scalePitches.push(p);
            }
        }

        return { scalePitches, triadPitches, primaryPitches };
    }

    /**
     * Генератор всех слоев диктанта с четким тембрально-регистровым и ритмическим разделением:
     * - Слой 1: Lead (солирующая мелодия с вопросно-ответной структурой)
     * - Слой 2: Bass (низкий электронный бас: в 2 октавах ниже лида, грувовые опоры и октавно-квинтовые ходы)
     * - Слой 3: Arp / Pad (средний фактурный слой в своей октаве без пересечения с басом и лидом)
     * - Слой 4: Top Pluck / FX (верхние колокольчиковые отклики call-and-response в окнах лида)
     */
    generateDictationVoices(settings) {
        const rng = this.createSeededRandom(settings.seed);
        const randItem = (arr) => arr[Math.floor(rng() * arr.length)];

        const scalesObj = (typeof HARMONY_SCALES !== 'undefined') ? HARMONY_SCALES : {
            major: { intervals: [0, 2, 4, 5, 7, 9, 11] }
        };
        const scaleIntervals = (scalesObj[settings.scaleKey] || scalesObj.major).intervals;
        const profile = settings.spiralProfile || this.buildSpiralLevelProfile(settings.difficulty, settings.subTier || 0);

        const [beatsStr, beatTypeStr] = settings.timeSig.split('/');
        const beats = parseInt(beatsStr, 10) || 4;
        const beatType = parseInt(beatTypeStr, 10) || 4;
        const slotsPerBeat = 16 / beatType;
        const slotsPerMeasure = Math.round(beats * slotsPerBeat);

        const durationPool = [];
        settings.selectedDurations.forEach(d => {
            durationPool.push({ slots: d, dotted: false });
            if (settings.allowDotted && (d === 2 || d === 4 || d === 8)) {
                durationPool.push({ slots: Math.round(d * 1.5), dotted: true });
            }
        });

        // === СЛОЙ 1: LEAD (МЕЛОДИЯ) ===
        const baseTonicMidi = (settings.octave + 1) * 12 + settings.root;
        const leadMin = Math.max(55, baseTonicMidi - 4);
        const leadMax = Math.min(86, baseTonicMidi + 14);

        const leadReg = this.buildScaleInRegister(settings.root, scaleIntervals, settings.degreesMode, leadMin, leadMax);
        let activeLadder = leadReg.scalePitches;
        if (settings.degreesMode === 'primary') {
            activeLadder = leadReg.triadPitches.length >= 3 ? leadReg.triadPitches : leadReg.scalePitches;
        }
        if (activeLadder.length === 0) activeLadder = [baseTonicMidi];

        const leadRhythm = this.buildLeadRhythm(settings, slotsPerMeasure, slotsPerBeat, durationPool, rng);
        const leadNotes = [];
        const halfIndex = Math.floor(leadRhythm.length / 2);

        let currIdx = activeLadder.findIndex(p => p >= baseTonicMidi);
        if (currIdx === -1) currIdx = Math.floor(activeLadder.length / 2);

        const startCands = activeLadder
            .map((p, idx) => ({ p, idx }))
            .filter(item => leadReg.triadPitches.includes(item.p) && Math.abs(item.p - baseTonicMidi) <= 7);
        if (startCands.length > 0) {
            currIdx = randItem(startCands).idx;
        }

        let direction = rng() < 0.5 ? 1 : -1;
        let stepsInSameDir = 0;
        let stepsSinceLeap = 2;
        const pendingRequired = [...(settings.requiredIntervals || [])];

        for (let i = 0; i < leadRhythm.length; i++) {
            const rSlot = leadRhythm[i];

            if (i === 0) {
                // Опорная стартовая нота
            } else if (i === halfIndex - 1 && leadRhythm.length >= 4) {
                // Серединный полукаданс (на V, III или IV ступени)
                const halfCands = activeLadder
                    .map((p, idx) => ({ p, idx }))
                    .filter(item => {
                        const rel = ((item.p - settings.root) % 12 + 12) % 12;
                        return (rel === 7 || rel === 5 || rel === 4 || rel === 3) && Math.abs(item.idx - currIdx) <= 3;
                    });
                if (halfCands.length > 0) currIdx = randItem(halfCands).idx;
                direction = -direction;
                stepsInSameDir = 0;
            } else if (i === leadRhythm.length - 1) {
                // Устойчивое разрешение финала (преимущественно в тонику)
                const endCands = activeLadder
                    .map((p, idx) => ({ p, idx }))
                    .filter(item => leadReg.triadPitches.includes(item.p));
                const tonics = endCands.filter(item => ((item.p - settings.root) % 12 + 12) % 12 === 0);
                const pool = (tonics.length > 0 && rng() < 0.8) ? tonics : endCands;
                if (pool.length > 0) {
                    currIdx = pool.reduce((best, c) =>
                        Math.abs(c.idx - currIdx) < Math.abs(best.idx - currIdx) ? c : best
                    , pool[0]).idx;
                }
            } else if (pendingRequired.length > 0 && i % 2 === 1) {
                const reqSemi = pendingRequired.shift();
                const targetPitch = activeLadder[currIdx] + direction * reqSemi;
                let bestIdx = currIdx;
                let minDiff = Infinity;
                activeLadder.forEach((p, idx) => {
                    if (Math.abs(p - targetPitch) < minDiff) {
                        minDiff = Math.abs(p - targetPitch);
                        bestIdx = idx;
                    }
                });
                currIdx = bestIdx;
                direction = -direction;
                stepsInSameDir = 0;
                stepsSinceLeap = 0;
            } else {
                const canLeap = (profile.maxLeapSteps >= 2) && (stepsSinceLeap >= 2) && (rng() < profile.leapProb);

                if (rng() < 0.13 && i > 1) {
                    // Ритмический репетиционный повтор ноты
                } else if (canLeap) {
                    const leapSize = 2 + Math.floor(rng() * Math.max(1, profile.maxLeapSteps - 1));
                    let nextIdx = currIdx + direction * leapSize;
                    if (nextIdx < 0 || nextIdx >= activeLadder.length) {
                        direction = -direction;
                        nextIdx = Math.max(0, Math.min(activeLadder.length - 1, currIdx + direction * leapSize));
                    }
                    currIdx = nextIdx;
                    // После скачка мелодия плавно заполняет скачок в обратную сторону
                    direction = -direction;
                    stepsInSameDir = 0;
                    stepsSinceLeap = 0;
                } else {
                    if (stepsInSameDir >= 3 || currIdx + direction < 0 || currIdx + direction >= activeLadder.length) {
                        direction = -direction;
                        stepsInSameDir = 0;
                    }
                    const nextIdx = currIdx + direction;
                    if (nextIdx >= 0 && nextIdx < activeLadder.length) {
                        currIdx = nextIdx;
                        stepsInSameDir++;
                        stepsSinceLeap++;
                    }
                }
            }

            leadNotes.push({
                pitch: activeLadder[currIdx],
                start: rSlot.start,
                duration: rSlot.duration,
                dotted: !!rSlot.dotted,
                velocity: rSlot.isStrongBeat ? 100 : 86
            });
        }

        const voiceLines = [leadNotes];
        const allNotes = [...leadNotes];

        const lastLeadNote = leadNotes[leadNotes.length - 1];
        const finalMeasureStart = lastLeadNote.start;
        const finalNoteDuration = lastLeadNote.duration;
        const totalMeasuresBeforeFinal = Math.max(1, Math.round(finalMeasureStart / slotsPerMeasure));

        // Потактовая гармоническая карта (I -> IV/VI -> V -> I), чтобы Bass, Arp и FX звучали как единый трек
        const harmonicRootsByMeasure = [];
        const fifthInterval = scaleIntervals.includes(7) ? 7 : (scaleIntervals.includes(6) ? 6 : 7);
        const fourthInterval = scaleIntervals.includes(5) ? 5 : (scaleIntervals.includes(6) ? 6 : 5);
        const sixthInterval = scaleIntervals.includes(8) ? 8 : (scaleIntervals.includes(9) ? 9 : 0);

        for (let m = 0; m < totalMeasuresBeforeFinal; m++) {
            const mStart = m * slotsPerMeasure;
            const mEnd = mStart + slotsPerMeasure;
            const mLead = leadNotes.filter(n => n.start >= mStart && n.start < mEnd);

            if (m === 0) {
                harmonicRootsByMeasure.push(0); // Тоника в первом такте
            } else if (m === totalMeasuresBeforeFinal - 1) {
                harmonicRootsByMeasure.push(fifthInterval); // Доминанта перед финальным кадансом
            } else if (mLead.length > 0) {
                const firstRel = ((mLead[0].pitch - settings.root) % 12 + 12) % 12;
                if (firstRel === fourthInterval || firstRel === 2) harmonicRootsByMeasure.push(fourthInterval);
                else if (firstRel === fifthInterval || firstRel === 11 || firstRel === 10) harmonicRootsByMeasure.push(fifthInterval);
                else if (rng() < 0.45) harmonicRootsByMeasure.push(sixthInterval);
                else harmonicRootsByMeasure.push(fourthInterval);
            } else {
                harmonicRootsByMeasure.push(fourthInterval);
            }
        }

        // === СЛОЙ 2: BASS (СУБ-БАС / ЭЛЕКТРОННЫЙ ГРУВ, C2–D3) ===
        if (settings.voicesCount >= 2) {
            const bassNotes = [];
            const bassBaseTonic = 36 + settings.root; // Октава C2..B2 (на 2 октавы ниже C4 лида!)
            const bassMin = 33;
            const bassMax = 50;

            const clampBass = (midi) => {
                let p = midi;
                while (p > bassMax) p -= 12;
                while (p < bassMin) p += 12;
                return p;
            };

            const isGrooveBass = settings.difficulty >= 45;

            for (let m = 0; m < totalMeasuresBeforeFinal; m++) {
                const mStart = m * slotsPerMeasure;
                const degSemi = harmonicRootsByMeasure[m] || 0;
                const rootBassPitch = clampBass(bassBaseTonic + degSemi);
                const octBassPitch = clampBass(rootBassPitch + 12 <= bassMax ? rootBassPitch + 12 : rootBassPitch + fifthInterval);

                if (!isGrooveBass || slotsPerMeasure < 12) {
                    // Уровни 31–44: глубокий фундамент (целая или две половинные ноты с шагом на квинту/октаву)
                    if (slotsPerMeasure === 16 && rng() < 0.55) {
                        bassNotes.push({ pitch: rootBassPitch, start: mStart, duration: 8, dotted: false, velocity: 94 });
                        bassNotes.push({ pitch: octBassPitch, start: mStart + 8, duration: 8, dotted: false, velocity: 88 });
                    } else {
                        const dur = [16, 12, 8].find(d => d <= slotsPerMeasure) || 8;
                        bassNotes.push({ pitch: rootBassPitch, start: mStart, duration: dur, dotted: (dur === 12), velocity: 95 });
                    }
                } else {
                    // Уровни 45+: электронный оффбит / синкопированный грув-бас с паузами
                    if (slotsPerMeasure === 16) {
                        if (rng() < 0.5) {
                            // Паттерн 1: четверть с точкой (6) + восьмая с октавным скачком (2) + пауза (4) + четверть (4)
                            bassNotes.push({ pitch: rootBassPitch, start: mStart, duration: 6, dotted: true, velocity: 96 });
                            bassNotes.push({ pitch: octBassPitch, start: mStart + 6, duration: 2, dotted: false, velocity: 88 });
                            bassNotes.push({ pitch: rootBassPitch, start: mStart + 12, duration: 4, dotted: false, velocity: 90 });
                        } else {
                            // Паттерн 2: плотная бочка-бас на 1-ю долю (4), пауза на 2-ю, грув на 3-ю и 4-ю (4 + 4)
                            bassNotes.push({ pitch: rootBassPitch, start: mStart, duration: 4, dotted: false, velocity: 96 });
                            bassNotes.push({ pitch: octBassPitch, start: mStart + 8, duration: 4, dotted: false, velocity: 88 });
                            bassNotes.push({ pitch: rootBassPitch, start: mStart + 12, duration: 4, dotted: false, velocity: 92 });
                        }
                    } else {
                        bassNotes.push({ pitch: rootBassPitch, start: mStart, duration: 8, dotted: false, velocity: 95 });
                        if (slotsPerMeasure - 8 >= 4) {
                            bassNotes.push({ pitch: octBassPitch, start: mStart + 8, duration: 4, dotted: false, velocity: 86 });
                        }
                    }
                }
            }

            // Финальная нота баса — строго тоника в нижнем регистре на сильную долю!
            bassNotes.push({
                pitch: clampBass(bassBaseTonic),
                start: finalMeasureStart,
                duration: finalNoteDuration,
                dotted: (finalNoteDuration === 12),
                velocity: 98
            });

            voiceLines.push(bassNotes);
            allNotes.push(...bassNotes);
        }

        // === СЛОЙ 3: ARP / PAD (СРЕДНИЙ ФАКТУРНЫЙ СЛОЙ, D3–D4) ===
        if (settings.voicesCount >= 3) {
            const arpNotes = [];
            const midMin = 50; // D3 (выше баса)
            const midMax = 61; // C#4 (ниже лида, ноты не сталкиваются!)
            const midReg = this.buildScaleInRegister(settings.root, scaleIntervals, 'all_scale', midMin, midMax);
            const midScale = midReg.scalePitches.length >= 3 ? midReg.scalePitches : [52, 55, 59];

            const isArpMode = settings.difficulty >= 71; // 61–70: пульсирующий Pad, 71+: синтезаторное арпеджио

            for (let m = 0; m < totalMeasuresBeforeFinal; m++) {
                const mStart = m * slotsPerMeasure;
                const degSemi = harmonicRootsByMeasure[m] || 0;
                const targetRootPc = (settings.root + degSemi) % 12;

                // Подбираем аккордовые тоны текущего такта в среднем регистре
                const chordTones = midScale.filter(p => {
                    const diff = ((p - targetRootPc) % 12 + 12) % 12;
                    return diff === 0 || diff === 3 || diff === 4 || diff === 7;
                });
                const arpPool = chordTones.length >= 2 ? chordTones : midScale;

                if (!isArpMode) {
                    // Ритмический Pad на слабых или средних долях (создает прозрачное пространство с басом)
                    const padPitch = arpPool[m % arpPool.length];
                    if (slotsPerMeasure >= 12) {
                        arpNotes.push({ pitch: padPitch, start: mStart + 4, duration: 8, dotted: false, velocity: 72 });
                    } else {
                        arpNotes.push({ pitch: padPitch, start: mStart, duration: 8, dotted: false, velocity: 72 });
                    }
                } else {
                    // Прозрачное электронное арпеджио четвертями или восьмыми без наслоения на ноты Lead
                    const stepDur = (settings.difficulty >= 82 && slotsPerMeasure === 16) ? 2 : 4;
                    const stepsCount = Math.min(4, Math.floor((slotsPerMeasure - 4) / stepDur));
                    for (let s = 0; s < stepsCount; s++) {
                        const slot = mStart + s * stepDur;
                        const pitch = arpPool[s % arpPool.length];
                        // Избегаем унисона с Lead в этой же точке
                        const clash = allNotes.some(n => n.start === slot && Math.abs(n.pitch - pitch) < 2);
                        if (!clash) {
                            arpNotes.push({
                                pitch,
                                start: slot,
                                duration: stepDur,
                                dotted: false,
                                velocity: 70
                            });
                        }
                    }
                }
            }

            // Финальный терцовый или квинтовый тон в среднем слое (без унисона с Lead и Bass)
            const finalThirdOrFifth = midScale.find(p => {
                const rel = ((p - settings.root) % 12 + 12) % 12;
                const clash = allNotes.some(n => n.start === finalMeasureStart && n.pitch === p);
                return (rel === 3 || rel === 4 || rel === 7) && !clash;
            }) || midScale[0];

            arpNotes.push({
                pitch: finalThirdOrFifth,
                start: finalMeasureStart,
                duration: finalNoteDuration,
                dotted: (finalNoteDuration === 12),
                velocity: 74
            });

            voiceLines.push(arpNotes);
            allNotes.push(...arpNotes);
        }

        // === СЛОЙ 4: TOP PLUCK / FX (ВЕРХНИЙ ОТКЛИК CALL & RESPONSE, E5–G6) ===
        if (settings.voicesCount >= 4) {
            const fxNotes = [];
            const fxMin = Math.max(76, leadMax + 2); // Всегда выше самой высокой ноты Lead!
            const fxMax = 91;
            const fxReg = this.buildScaleInRegister(settings.root, scaleIntervals, 'primary', fxMin, fxMax);
            const fxPool = fxReg.triadPitches.length >= 2 ? fxReg.triadPitches : [Math.min(88, baseTonicMidi + 24)];

            // Верхний Pluck/FX вступает разреженно — в окнах, длинных нотах Lead и на границах фраз (как в электронике)
            for (let m = 0; m < totalMeasuresBeforeFinal; m++) {
                const mStart = m * slotsPerMeasure;
                // Отклик на последнюю долю такта (ear-candy / переход к следующему такту)
                const fxStart = mStart + slotsPerMeasure - slotsPerBeat;
                const p1 = fxPool[(m + 1) % fxPool.length];
                const p2 = fxPool[m % fxPool.length];

                if (m % 2 === 0 && slotsPerBeat >= 4) {
                    // Двойной кристальный отклик восьмыми (2 + 2)
                    fxNotes.push({ pitch: p1, start: fxStart, duration: 2, dotted: false, velocity: 78 });
                    fxNotes.push({ pitch: p2, start: fxStart + 2, duration: 2, dotted: false, velocity: 72 });
                } else {
                    // Одиночный верхний колокольчик четвертью
                    fxNotes.push({ pitch: p1, start: fxStart, duration: 4, dotted: false, velocity: 76 });
                }
            }

            // Финальный верхний обертон (квинтовый или тонический колокольчик)
            const finalFxPitch = fxPool.find(p => ((p - settings.root) % 12 + 12) % 12 === 7) || fxPool[0];
            fxNotes.push({
                pitch: finalFxPitch,
                start: finalMeasureStart,
                duration: finalNoteDuration,
                dotted: (finalNoteDuration === 12),
                velocity: 78
            });

            voiceLines.push(fxNotes);
            allNotes.push(...fxNotes);
        }

		// Масштабируем 1/16-слоты генератора диктанта под новое разрешение 1/32 сетки Piano Roll
        allNotes.forEach(n => {
            n.start *= 2;
            n.duration *= 2;
        });
		
        return { allNotes, voiceLines };
    }

    // --- ИНТЕГРАЦИЯ С РЕДАКТОРОМ И ПРОВЕРКА ДИКТАНТА ---

    installHiddenAnswerHook(editor) {
        if (!editor || this._renderHookInstalled) return;
        this._renderHookInstalled = true;

        const originalRenderNotes = editor.renderNotes.bind(editor);
        editor.renderNotes = () => {
            if (this.isDictationMode && !this.isChecked && editor.activeTrack !== 'dict_answer') {
                const savedAnswer = editor.tracks['dict_answer'];
                editor.tracks['dict_answer'] = [];
                try {
                    originalRenderNotes();
                } finally {
                    editor.tracks['dict_answer'] = savedAnswer;
                    // Восстанавливаем ноты эталона в аудио-индексе O(1), чтобы диктант звучал в фоне!
                    if (typeof editor.rebuildPlaybackIndex === 'function') {
                        editor.rebuildPlaybackIndex();
                    }
                }
                return;
            }
            originalRenderNotes();
        };
    }

    initDictationPageIfNeeded(editor) {
        const settings = this.parseSettingsFromUrl();
        if (!settings) return false;

        this.isDictationMode = true;
        this.isChecked = false;
        this.noteCheckResults.clear();

        const uService = window.userService || (typeof userService !== 'undefined' ? userService : null);
        if (uService) {
            this.studentStats = uService.loadLocalDictationStats();
            this.loadMasteryState(this.studentStats.level);
            uService.loadDictationStats().then(res => {
                if (res && res.stats) {
                    this.studentStats = res.stats;
                    this.loadMasteryState(this.studentStats.level);
                }
            });
        }

        this.installHiddenAnswerHook(editor);

        const generated = this.generateDictationVoices(settings);
        const layerDefs = this.getElectronicLayerDefs(settings.voicesCount);

        this.sessionData = {
            settings,
            layerDefs,
            answerNotes: generated.allNotes,
            voiceLines: generated.voiceLines
        };

        const timeSigSelect = document.getElementById('select-time-sig');
        if (timeSigSelect && settings.timeSig) {
            timeSigSelect.value = settings.timeSig;
        }

        const titleInput = document.getElementById('track-title-input');
        if (titleInput) {
            const stg = settings.spiralProfile?.stageTitle || '';
            titleInput.value = `Диктант: Уровень ${settings.difficulty} (${stg})`;
        }

        editor.instrumentTypes = {
            'dict_student': { name: 'Запиши по слуху', color: 0x4A90E2, volume: 100, muted: false },
            'dict_answer':  { name: 'Проверить ответ', color: 0x2ECC71, volume: 100, muted: false }
        };

        // Подсказка первой ноты каждого активного слоя (если включена на этом уровне)
        const initialStudentNotes = [];
        if (settings.showFirstNote && generated.voiceLines.length > 0) {
            generated.voiceLines.forEach(line => {
                if (line.length > 0) {
                    initialStudentNotes.push({ ...line[0] });
                }
            });
        }

        editor.tracks = {
            'dict_student': initialStudentNotes,
            'dict_answer': generated.allNotes
        };

        editor.groups = [];
        editor.activeTrack = 'dict_student';

        editor.renderInitialInstruments();
        editor.updateGrid();
        editor.renderNotes();

        return true;
    }

    onTrackSelected(trackId, editor) {
        if (!this.isDictationMode) return;

        if (trackId === 'dict_answer' && !this.isChecked) {
            this.evaluateAnswer(editor);
        }
    }

    /**
     * Алгоритм прогрессии, подтверждения мастерства (5x 100%), отката (<50%)
     * и адаптивной микроподстройки (subTier -2..+2) с фоновой записью в Google Таблицу
     */
    syncResultWithBackend(correctPercent, sessionSettings) {
        const uService = window.userService || (typeof userService !== 'undefined' ? userService : null);
        const prevStats = uService ? uService.loadLocalDictationStats() : this.studentStats;

        const prevCount = Math.max(0, parseInt(prevStats.count, 10) || 0);
        const prevPercent = Math.max(0, parseFloat(prevStats.percent) || 0);
        const prevLevel = Math.max(1, Math.min(100, parseInt(prevStats.level, 10) || 1));

        const newCount = prevCount + 1;
        const newAvgPercent = Math.round(((prevPercent * prevCount) + correctPercent) / newCount);

        let mastery = this.loadMasteryState(prevLevel);
        let newLevel = prevLevel;
        let statusType = 'micro-adjust';
        let statusMessage = '';

        // Прогрессия уровня работает в штатном режиме обучения или если выбран уровень >= текущего
        const isEligibleForLevelChange = (sessionSettings.mode === 'simple') || (sessionSettings.difficulty >= prevLevel);

        if (isEligibleForLevelChange) {
            if (correctPercent === 100) {
                mastery.perfectCount += 1;
                // Повышаем внутреннюю микросложность до +2, чтобы проверить безупречность слуха
                mastery.subTier = Math.min(2, mastery.subTier + 1);

                if (mastery.perfectCount >= REQUIRED_PERFECT_STREAK && prevLevel < 100) {
                    newLevel = prevLevel + 1;
                    mastery = { level: newLevel, perfectCount: 0, subTier: 0, lastScore: 100 };
                    statusType = 'level-up';
                    statusMessage = `🎉 5/5 безупречных диктантов! Переход на уровень ${newLevel} / 100!`;
                } else {
                    const left = Math.max(0, REQUIRED_PERFECT_STREAK - mastery.perfectCount);
                    statusType = 'level-up';
                    statusMessage = left > 0
                        ? `★ 100% верно! Подтверждений: ${mastery.perfectCount} из ${REQUIRED_PERFECT_STREAK} (ещё ${left} до ур. ${Math.min(100, prevLevel + 1)})`
                        : `★ Максимальный 100-й уровень подтверждён!`;
                }
            } else if (correctPercent < 50) {
                // Не справился с уровнем (<50%) -> откат уровня на -1 (если выше 1-го) или смягчение микросложности на 1-м уровне
                if (prevLevel > 1) {
                    newLevel = prevLevel - 1;
                    mastery = { level: newLevel, perfectCount: 0, subTier: -1, lastScore: correctPercent };
                    statusType = 'level-down';
                    statusMessage = `Точность < 50%: уровень снижен до ${newLevel} с мягкой адаптацией для закрепления базы.`;
                } else {
                    mastery.perfectCount = 0;
                    mastery.subTier = Math.max(-2, mastery.subTier - 1);
                    statusType = 'level-down';
                    statusMessage = `Включено адаптивное упрощение (${mastery.subTier}) на 1-м уровне.`;
                }
            } else if (correctPercent < 85) {
                // Результат 50..84%: уровень сохраняется, но диктант чуточку упрощается по микрошкале
                mastery.subTier = Math.max(-2, mastery.subTier - 1);
                statusType = 'micro-adjust';
                statusMessage = `Уровень ${newLevel} сохранён • Микроподстройка (${mastery.subTier}): следующий диктант будет чуть компактнее.`;
            } else {
                // Результат 85..99%: почти идеально! Возвращаем микросложность к норме/плюсу, но ждем чистых 100%
                if (mastery.subTier < 0) mastery.subTier += 1;
                statusType = 'micro-adjust';
                statusMessage = `Отлично (${correctPercent}%)! Для зачёта в серию (${mastery.perfectCount}/${REQUIRED_PERFECT_STREAK}) нужно 100%.`;
            }
        } else {
            statusMessage = `Тренировочный режим (Ур. ${sessionSettings.difficulty}) • Текущий профиль: ур. ${newLevel}`;
        }

        mastery.lastScore = correctPercent;
        this.saveMasteryState(mastery);

        const updatedStats = {
            level: newLevel,
            count: newCount,
            percent: newAvgPercent,
            sessionScore: correctPercent
        };

        this.studentStats = { level: newLevel, count: newCount, percent: newAvgPercent };

        if (uService && typeof uService.saveDictationStats === 'function') {
            uService.saveDictationStats(updatedStats).then(res => {
                if (res && res.stats) {
                    this.studentStats = res.stats;
                }
                console.log('[Dictation] Прогресс сохранен во вкладку dictation:', res);
            }).catch(err => {
                console.warn('[Dictation] Ошибка фоновой синхронизации:', err);
            });
        }

        return {
            newLevel,
            newCount,
            newAvgPercent,
            perfectCount: mastery.perfectCount,
            subTier: mastery.subTier,
            statusType,
            statusMessage
        };
    }

    evaluateAnswer(editor) {
        this.isChecked = true;
        this.noteCheckResults.clear();

        const studentNotes = editor.tracks['dict_student'] || [];
        const answerNotes = editor.tracks['dict_answer'] || [];

        const matchedAnswerIndices = new Set();
        let correctCount = 0;

        studentNotes.forEach(sNote => {
            const matchIdx = answerNotes.findIndex((aNote, idx) =>
                !matchedAnswerIndices.has(idx) &&
                aNote.pitch === sNote.pitch &&
                aNote.start === sNote.start &&
                aNote.duration === sNote.duration
            );

            if (matchIdx !== -1) {
                matchedAnswerIndices.add(matchIdx);
                this.noteCheckResults.set(sNote, 'correct');
                correctCount++;
            } else {
                this.noteCheckResults.set(sNote, 'wrong');
            }
        });

        answerNotes.forEach((aNote, idx) => {
            if (matchedAnswerIndices.has(idx)) {
                this.noteCheckResults.set(aNote, 'correct');
            } else {
                this.noteCheckResults.set(aNote, 'wrong');
            }
        });

        // При проверке ответа наглядно размечаем каждый электронный слой своей группой и цветом (Lead / Bass / Arp / FX)
        const voiceLines = this.sessionData?.voiceLines || [];
        const layerDefs = this.sessionData?.layerDefs || this.getElectronicLayerDefs(voiceLines.length);

        editor.groups = [];
        voiceLines.forEach((lineNotes, vIdx) => {
            if (!lineNotes || lineNotes.length === 0) return;
            const def = layerDefs[vIdx] || { groupTitle: `Слой ${vIdx + 1}`, color: 0x4A90E2 };

            const newGroup = {
                id: `dict_layer_group_${vIdx + 1}_${Date.now()}`,
                name: def.groupTitle,
                notes: lineNotes,
                color: def.color,
                analysisRoot: this.sessionData.settings.root,
                analysisScale: this.sessionData.settings.scaleKey,
                analysisEnabled: false
            };

            editor.groups.push(newGroup);
            if (typeof editor.revealGroupUI === 'function') {
                editor.revealGroupUI(newGroup.id, 5500);
            }
        });

        const totalBasis = Math.max(answerNotes.length, studentNotes.length, 1);
        const correctPercent = Math.round((correctCount / totalBasis) * 100);
        const wrongPercent = Math.max(0, 100 - correctPercent);

        const progressUpdate = this.syncResultWithBackend(correctPercent, this.sessionData.settings);

        this.renderResultWidget(correctPercent, wrongPercent, progressUpdate);
        editor.renderNotes();
    }

    renderResultWidget(correctPercent, wrongPercent, progressUpdate) {
        let widget = document.getElementById('dictation-result-widget');
        if (!widget) {
            widget = document.createElement('div');
            widget.id = 'dictation-result-widget';
            document.body.appendChild(widget);
        }

        const deg = Math.round((correctPercent / 100) * 360);

        let starsMini = '';
        if (progressUpdate) {
            for (let i = 0; i < REQUIRED_PERFECT_STREAK; i++) {
                starsMini += i < progressUpdate.perfectCount ? '★' : '☆';
            }
        }

        widget.innerHTML = `
            <h4>Результат диктанта</h4>
            <div class="dict-pie-wrapper" style="background: conic-gradient(#2ECC71 0deg ${deg}deg, #E74C3C ${deg}deg 360deg);">
                <div class="dict-pie-inner">
                    <span>${correctPercent}%</span>
                </div>
            </div>
            <div class="dict-stats-legend">
                <span class="dict-stat-ok">✔ Верно: ${correctPercent}%</span>
                <span class="dict-stat-err">✖ Ошибки: ${wrongPercent}%</span>
            </div>
            ${progressUpdate ? `
                <div class="dict-status-banner ${progressUpdate.statusType}">
                    ${progressUpdate.statusMessage}
                    <div style="margin-top:3px; font-size:11px; opacity:0.9;">Серия 100%: ${starsMini} • Ур. ${progressUpdate.newLevel}/100</div>
                </div>
            ` : ''}
            <div class="dict-result-actions">
                <button type="button" id="btn-dictation-repeat" class="dict-btn-repeat">▶ Следующий диктант</button>
                <button type="button" id="btn-dictation-again" class="dict-btn-again">🎼 Меню и выбор лада</button>
            </div>
        `;

        document.getElementById('btn-dictation-repeat').onclick = () => {
            this.repeatDictationWithSameSettings();
        };

        document.getElementById('btn-dictation-again').onclick = () => {
            this.openSettingsModal();
        };
    }
}

window.dictationManager = new DictationManager();
