/**
 * Модуль интерфейса и секвенсора Драм-машины: drum_machine.js
 * - Минималистичное перетаскиваемое окно поверх рабочей области
 * - Расположение ударных снизу вверх (от C1 / MIDI 24 внизу до G1 / MIDI 31 вверху), синхронно с Piano Roll
 * - Автоматическая синхронизация сетки на 4 такта с размером (select-time-sig) и длительностью (dur-btn) главного окна
 * - Индивидуальные контроллеры каждого барабана: Pitch, Decay, Echo, Vol + кнопки M / S и предпрослушивание
 * - Автоматическая двусторонняя синхронизация 4-тактового квадрата с началом выбранной дорожки (tracks[trackId])
 */

class DrumMachineUI {
    constructor(editor, engine) {
        this.editor = editor;
        this.engine = engine;
        this.isOpen = false;
        this.activeTrackId = null;
        this.windowEl = null;
        this.playheadTimer = null;

        this.initWindow();
        this.bindMainToolbarSync();
    }

    initWindow() {
        if (document.getElementById('drum-machine-window')) return;

        const win = document.createElement('div');
        win.id = 'drum-machine-window';
        win.className = 'drum-machine-window';
        win.style.display = 'none';

        win.innerHTML = `
            <div class="dm-header" id="dm-drag-header">
                <div class="dm-title-group">
                    <span class="dm-title-icon">🥁</span>
                    <span id="dm-track-title" class="dm-title-text">Драм-машина</span>
                    <select id="dm-kit-select" class="dm-kit-select" title="Выбрать набор ударных"></select>
                </div>
				
                <div class="dm-header-actions">
					<select id="dm-step-div-select" class="dm-kit-select" title="Деление сетки драм-машины">
                        <option value="8" selected>Сетка 1/8</option>
                        <option value="16">Сетка 1/16</option>
                        <option value="32">Сетка 1/32</option>
                    </select>
					
                    <span id="dm-grid-info" class="dm-grid-badge">4 такта • 4/4 • 1/16</span>
                    <button type="button" id="dm-btn-copy-bar1" class="dm-action-btn" title="Скопировать рисунок 1-го такта во 2, 3 и 4 такты">📋 Такт 1 → 4</button>
                    <button type="button" id="dm-btn-scroll-c1" class="dm-action-btn" title="Прокрутить Piano Roll к октаве ударных C1">👁 К нотам C1</button>
                    <button type="button" id="dm-btn-clear" class="dm-action-btn danger" title="Очистить первые 4 такта ударных">🗑 Очистить</button>
                    <button type="button" id="dm-btn-close" class="dm-close-btn" title="Закрыть окно">&times;</button>
                </div>
				
				
            </div>

            <div class="dm-legend-row">
                <div class="dm-col-instrument-hdr">Инструмент (снизу вверх C1–G1) и контроллеры</div>
                <div class="dm-col-steps-hdr" id="dm-measures-header"></div>
            </div>

            <div class="dm-body" id="dm-rows-container"></div>

            <div class="dm-footer">
                <span>ЛКМ по ячейке — поставить/убрать удар • Колесико мыши по ячейке — динамика (Velocity) • Все ноты сразу появляются в начале дорожки</span>
            </div>
        `;

        document.body.appendChild(win);
        this.windowEl = win;

        this.makeDraggable(win, document.getElementById('dm-drag-header'));

        document.getElementById('dm-btn-close').onclick = () => this.close();

        document.getElementById('dm-kit-select').onchange = async (e) => {
            if (!this.activeTrackId) return;
            await Tone.start();
            this.engine.setTrackTimbre(this.activeTrackId, e.target.value);
            this.render();
        };

        document.getElementById('dm-btn-copy-bar1').onclick = () => this.copyFirstMeasureToAllFour();
        document.getElementById('dm-btn-clear').onclick = () => this.clearFourMeasures();
        document.getElementById('dm-btn-scroll-c1').onclick = () => this.scrollPianoRollToDrums();
		document.getElementById('dm-step-div-select').onchange = (e) => {
            if (!this.activeTrackId) return;
            const inst = this.engine.ensureTrackMeta(this.activeTrackId);
            inst.drumGridDiv = parseInt(e.target.value, 10) || 8;
            this.render();
        };
    }

    /**
     * Слушаем переключение размера такта и кнопок длительностей в главном окне DAW,
     * чтобы таблица драм-машины автоматически обновляла шаг и сетку
     */
    bindMainToolbarSync() {
        document.getElementById('select-time-sig')?.addEventListener('change', () => {
            if (this.isOpen) this.render();
        });
    }

    makeDraggable(winEl, handleEl) {
        let isDragging = false;
        let offsetX = 0;
        let offsetY = 0;

        handleEl.addEventListener('mousedown', (e) => {
            if (e.target.closest('select, button, input')) return;
            isDragging = true;
            const rect = winEl.getBoundingClientRect();
            offsetX = e.clientX - rect.left;
            offsetY = e.clientY - rect.top;
            winEl.style.transform = 'none';
            winEl.style.left = `${rect.left}px`;
            winEl.style.top = `${rect.top}px`;
        });

        window.addEventListener('mousemove', (e) => {
            if (!isDragging) return;
            const x = Math.max(8, Math.min(window.innerWidth - 120, e.clientX - offsetX));
            const y = Math.max(8, Math.min(window.innerHeight - 80, e.clientY - offsetY));
            winEl.style.left = `${x}px`;
            winEl.style.top = `${y}px`;
        });

        window.addEventListener('mouseup', () => {
            isDragging = false;
        });
    }

    // --- РАСЧЕТ СЕТКИ 4-Х ТАКТОВ ИЗ ГЛАВНОГО ОКНА DAW ---

	getGridMetrics() {
        const timeSigVal = document.getElementById('select-time-sig')?.value || '4/4';
        const [beatsStr, beatTypeStr] = timeSigVal.split('/');
        const beats = parseInt(beatsStr, 10) || 4;
        const beatType = parseInt(beatTypeStr, 10) || 4;

        // В новой системе 1 слот Piano Roll = 1/32 ноты (в 4/4 один такт = 32 слота)
        const slotsPerBeat = Math.max(1, Math.round(32 / beatType));
        const slotsPerMeasure = beats * slotsPerBeat;
        const totalSlots4Bars = slotsPerMeasure * 4;

        const inst = this.activeTrackId ? this.engine.ensureTrackMeta(this.activeTrackId) : null;
        const gridDiv = inst?.drumGridDiv || 8; // По умолчанию 1/8! (8 -> 4 слота, 16 -> 2 слота, 32 -> 1 слот)
        const stepSlots = Math.max(1, Math.round(32 / gridDiv));

        const totalSteps = Math.max(4, Math.floor(totalSlots4Bars / stepSlots));
        const stepsPerMeasure = Math.max(1, Math.round(slotsPerMeasure / stepSlots));
        const stepsPerBeat = Math.max(1, slotsPerBeat / stepSlots);
        const stepLabel = `1/${gridDiv}`;

        return {
            timeSigVal,
            beats,
            slotsPerBeat,
            slotsPerMeasure,
            totalSlots4Bars,
            gridDiv,
            stepSlots,
            totalSteps,
            stepsPerMeasure,
            stepsPerBeat,
            stepLabel
        };
    }
    // --- ОТКРЫТИЕ, ЗАКРЫТИЕ И НАВИГАЦИЯ ---

    openForTrack(trackId) {
        this.activeTrackId = trackId || this.editor.activeTrack;
        const inst = this.engine.ensureTrackMeta(this.activeTrackId);

        // Если окно открыли для дорожки, где еще стояло пианино — переключаем её на Rock Drums по умолчанию
        if (!this.engine.isDrumTrack(this.activeTrackId)) {
            this.engine.setTrackTimbre(this.activeTrackId, 'drums_rock');
        }

        if (this.editor.activeTrack !== this.activeTrackId) {
            this.editor.selectTrack(this.activeTrackId);
        }

        this.isOpen = true;
        this.windowEl.style.display = 'flex';
        this.render();
        this.startPlayheadLoop();
    }

    close() {
        this.isOpen = false;
        if (this.windowEl) this.windowEl.style.display = 'none';
        this.stopPlayheadLoop();
    }

    scrollPianoRollToDrums() {
        const container = document.getElementById('editor-container');
        if (!container) return;

        // Центрируем область C1..G1 (MIDI 24..31) в окне пианоролла
        const midDrumMidi = 28; // E1
        const rowIndex = (this.editor.config.baseNote + this.editor.config.numNotes - 1) - midDrumMidi;
        const targetY = rowIndex * this.editor.config.cellH - (container.clientHeight / 2);
        container.scrollTop = Math.max(0, targetY);
        container.scrollLeft = 0;
    }

    // --- ОСНОВНОЙ РЕНДЕР ТАБЛИЦЫ УДАРНЫХ (СНИЗУ ВВЕРХ ОТ C1) ---

    render() {

        if (!this.isOpen || !this.activeTrackId) return;

        const inst = this.engine.ensureTrackMeta(this.activeTrackId);
        const kit = this.engine.getKitDefinition(inst.timbre);
        const metrics = this.getGridMetrics();
		
		const stepDivSelect = document.getElementById('dm-step-div-select');
        if (stepDivSelect) {
            stepDivSelect.value = String(metrics.gridDiv);
        }
		

        // Заголовок и селектор китов
        const titleEl = document.getElementById('dm-track-title');
        if (titleEl) titleEl.textContent = `${inst.name}`;

        const badgeEl = document.getElementById('dm-grid-info');
        if (badgeEl) badgeEl.textContent = `Квадрат: 4 такта • ${metrics.timeSigVal} • Шаг ${metrics.stepLabel}`;

        const kitSelect = document.getElementById('dm-kit-select');
        if (kitSelect) {
            const drumPresets = (window.TIMBRE_PRESETS || []).filter(p => p.isDrum);
            kitSelect.innerHTML = drumPresets.map(p =>
                `<option value="${p.id}" ${p.id === inst.timbre ? 'selected' : ''}>${p.name}</option>`
            ).join('');
        }

        // Шапка тактов (Такт 1 .. Такт 4) синхронно с горизонтальным скроллом шагов
        const measuresHdr = document.getElementById('dm-measures-header');
        let hdrHtml = `<div class="dm-steps-track" style="--dm-total-steps:${metrics.totalSteps};">`;
        for (let step = 0; step < metrics.totalSteps; step++) {
            const slotPos = step * metrics.stepSlots;
            const isMeasureStart = (slotPos % metrics.slotsPerMeasure === 0);
            const measureNum = Math.floor(slotPos / metrics.slotsPerMeasure) + 1;
            const isBeatStart = (slotPos % metrics.slotsPerBeat === 0);

            hdrHtml += `
                <div class="dm-hdr-cell ${isMeasureStart ? 'measure-start' : (isBeatStart ? 'beat-start' : '')}" data-step="${step}">
                    ${isMeasureStart ? `Т.${measureNum}` : (isBeatStart ? '·' : '')}
                </div>
            `;
        }
        hdrHtml += `</div>`;
        measuresHdr.innerHTML = hdrHtml;

        // Строки барабанов: СНИЗУ ВВЕРХ (вверху таблицы G1 / slot 7, в самом низу C1 Kick / slot 0, как в Piano Roll!)
        const rowsContainer = document.getElementById('dm-rows-container');
        rowsContainer.innerHTML = '';

        const trackNotes = this.editor.tracks[this.activeTrackId] || [];
        const padsTopToBottom = [...kit.pads].sort((a, b) => b.midi - a.midi);

        padsTopToBottom.forEach(pad => {
            const pCtrl = inst.drumParams[pad.slot] || { pitch: 0, decay: pad.baseDecay || 0.5, echo: 0, volume: 100, muted: false, solo: false };

            const rowEl = document.createElement('div');
            rowEl.className = `dm-row ${pCtrl.muted ? 'is-muted' : ''} ${pCtrl.solo ? 'is-solo' : ''}`;
            rowEl.dataset.midi = pad.midi;
            rowEl.dataset.slot = pad.slot;

            // Левая часть строки: Кнопка прослушивания инструмента + M/S + компактные контроллеры Pitch / Decay / Echo / Vol
            let stepsHtml = `<div class="dm-steps-track" style="--dm-total-steps:${metrics.totalSteps};">`;

            for (let step = 0; step < metrics.totalSteps; step++) {
                const startSlot = step * metrics.stepSlots;
                const endSlot = startSlot + metrics.stepSlots;

                const isMeasureStart = (startSlot % metrics.slotsPerMeasure === 0);
                const isBeatStart = (startSlot % metrics.slotsPerBeat === 0);
                const barIndex = Math.floor(startSlot / metrics.slotsPerMeasure);
                const altBarClass = (barIndex % 2 === 1) ? 'alt-bar' : '';

                // Проверяем, есть ли нота этого барабана в данном шаге дорожки
                const foundNote = trackNotes.find(n =>
                    n.pitch === pad.midi &&
                    n.start >= startSlot &&
                    n.start < endSlot
                );

                const isActive = !!foundNote;
                const vel = foundNote ? (foundNote.velocity || 100) : 100;
                const alpha = isActive ? Math.max(0.35, Math.min(1, vel / 127)) : 1;

                stepsHtml += `
                    <div class="dm-step-cell ${altBarClass} ${isMeasureStart ? 'measure-start' : (isBeatStart ? 'beat-start' : '')} ${isActive ? 'active' : ''}"
                         data-step="${step}"
                         data-start="${startSlot}"
                         data-midi="${pad.midi}"
                         title="${pad.note} ${pad.name} | Шаг ${step + 1} | Vel: ${Math.round((vel / 127) * 100)}%"
                         style="${isActive ? `--pad-color:${pad.color}; opacity:${alpha};` : `--pad-color:${pad.color};`}">
                    </div>
                `;
            }
            stepsHtml += `</div>`;

            rowEl.innerHTML = `
                <div class="dm-pad-controls">
                    <button type="button" class="dm-pad-trigger" style="border-left: 4px solid ${pad.color};" title="Прослушать ${pad.name} (${pad.note})">
                        <span class="dm-note-tag">${pad.note}</span>
                        <span class="dm-pad-name">${pad.name}</span>
                    </button>

                    <div class="dm-ms-btns">
                        <button type="button" class="dm-mini-btn mute-btn ${pCtrl.muted ? 'active' : ''}" title="Mute (Заглушить)">M</button>
                        <button type="button" class="dm-mini-btn solo-btn ${pCtrl.solo ? 'active' : ''}" title="Solo (Соло)">S</button>
                    </div>

                    <div class="dm-knobs-strip">
                        <label class="dm-knob-item" title="Pitch (Высота тона: -12..+12 полутонов)">
                            <span>Pitch</span>
                            <input type="range" class="dm-param-slider" data-param="pitch" min="-12" max="12" step="1" value="${pCtrl.pitch}">
                        </label>
                        <label class="dm-knob-item" title="Decay (Длительность затухания ударного)">
                            <span>Decay</span>
                            <input type="range" class="dm-param-slider" data-param="decay" min="0.05" max="1.8" step="0.05" value="${pCtrl.decay}">
                        </label>
                        <label class="dm-knob-item" title="Echo (Посыл на ритмическое эхо)">
                            <span>Echo</span>
                            <input type="range" class="dm-param-slider" data-param="echo" min="0" max="100" step="5" value="${pCtrl.echo}">
                        </label>
                    </div>
                </div>
                <div class="dm-steps-scroll-cell">
                    ${stepsHtml}
                </div>
            `;

            // События строки: предпрослушивание пэда
            rowEl.querySelector('.dm-pad-trigger').onclick = async () => {
                await Tone.start();
                this.engine.triggerDrumPadByMidi(this.activeTrackId, pad.midi, undefined, 0.9);
            };

            // Mute / Solo пэда
            rowEl.querySelector('.mute-btn').onclick = () => {
                pCtrl.muted = !pCtrl.muted;
                this.render();
            };
            rowEl.querySelector('.solo-btn').onclick = () => {
                pCtrl.solo = !pCtrl.solo;
                this.render();
            };

            // Слайдеры Pitch, Decay, Echo (при отпускании проигрывают короткое превью измененного барабана)
            rowEl.querySelectorAll('.dm-param-slider').forEach(slider => {
                slider.oninput = (e) => {
                    const param = e.target.dataset.param;
                    pCtrl[param] = parseFloat(e.target.value);
                };
                slider.onchange = async () => {
                    await Tone.start();
                    this.engine.triggerDrumPadByMidi(this.activeTrackId, pad.midi, undefined, 0.85);
                };
            });

            // Клики и колесико мыши по шагам сетки
            rowEl.querySelectorAll('.dm-step-cell').forEach(cell => {
                cell.addEventListener('mousedown', async (e) => {
                    if (e.button !== 0) return;
                    e.preventDefault();
                    await Tone.start();

                    const startSlot = parseInt(cell.dataset.start, 10);
                    this.toggleStepNote(pad.midi, startSlot, metrics.stepSlots, cell, pad.color);
                });

                cell.addEventListener('wheel', (e) => {
                    const startSlot = parseInt(cell.dataset.start, 10);
                    const note = this.findStepNote(pad.midi, startSlot, metrics.stepSlots);
                    if (!note) return;

                    e.preventDefault();
                    const delta = e.deltaY < 0 ? 8 : -8;
                    note.velocity = Math.max(15, Math.min(127, (note.velocity || 100) + delta));

                    cell.style.opacity = String(Math.max(0.35, Math.min(1, note.velocity / 127)));
                    cell.title = `${pad.note} ${pad.name} | Vel: ${Math.round((note.velocity / 127) * 100)}%`;
                    this.editor.renderNotes();
                }, { passive: false });
            });

            rowsContainer.appendChild(rowEl);
        });

        this.syncHorizontalScrolls();
    }

    /**
     * Синхронизация горизонтальной прокрутки всех строк шагов с шапкой тактов
     */
    syncHorizontalScrolls() {
        const scrollCells = Array.from(this.windowEl.querySelectorAll('.dm-steps-scroll-cell'));
        const hdrEl = document.getElementById('dm-measures-header');
        if (scrollCells.length === 0 || !hdrEl) return;

        let isSyncing = false;
        const syncAll = (scrollLeft) => {
            if (isSyncing) return;
            isSyncing = true;
            hdrEl.scrollLeft = scrollLeft;
            scrollCells.forEach(c => {
                if (c.scrollLeft !== scrollLeft) c.scrollLeft = scrollLeft;
            });
            isSyncing = false;
        };

        hdrEl.onscroll = () => syncAll(hdrEl.scrollLeft);
        scrollCells.forEach(cell => {
            cell.onscroll = () => syncAll(cell.scrollLeft);
        });
    }

    // --- ЗАПИСЬ НОТ В НАЧАЛО ГОЛОСА (КВАДРАТ 4 ТАКТА) ---

    findStepNote(midiPitch, startSlot, stepSlots) {
        const notes = this.editor.tracks[this.activeTrackId] || [];
        return notes.find(n => n.pitch === midiPitch && n.start >= startSlot && n.start < startSlot + stepSlots);
    }

    toggleStepNote(midiPitch, startSlot, stepSlots, cellEl, padColor) {
        if (!this.editor.tracks[this.activeTrackId]) {
            this.editor.tracks[this.activeTrackId] = [];
        }

        this.editor.saveState();
        const existing = this.findStepNote(midiPitch, startSlot, stepSlots);

        if (existing) {
            this.editor.tracks[this.activeTrackId] = this.editor.tracks[this.activeTrackId].filter(n => n !== existing);
            cellEl.classList.remove('active');
            cellEl.style.opacity = '1';
        } else {
            const newNote = {
                pitch: midiPitch,
                start: startSlot,
                duration: stepSlots,
                dotted: !!this.editor.hasDotted,
                velocity: 100
            };
            this.editor.tracks[this.activeTrackId].push(newNote);

            if (typeof this.editor.autoAddNoteToNearbyGroup === 'function') {
                this.editor.autoAddNoteToNearbyGroup(newNote);
            }

            cellEl.classList.add('active');
            cellEl.style.setProperty('--pad-color', padColor);
            cellEl.style.opacity = String(100 / 127);

            // Проигрываем звук поставленного удара
            this.engine.triggerDrumPadByMidi(this.activeTrackId, midiPitch, undefined, 0.85);
        }

        // Ноты мгновенно отрисовываются в начале дорожки в Piano Roll
        this.editor.renderNotes();
    }

    /**
     * Размножить набранный 1-й такт на весь квадрат из 4 тактов в начале голоса
     */
    copyFirstMeasureToAllFour() {
        if (!this.activeTrackId) return;
        const metrics = this.getGridMetrics();
        const barSlots = metrics.slotsPerMeasure;
        const total4Bars = metrics.totalSlots4Bars;

        const allNotes = this.editor.tracks[this.activeTrackId] || [];
        const firstBarDrumNotes = allNotes.filter(n => n.start >= 0 && n.start < barSlots);

        if (firstBarDrumNotes.length === 0) return;

        this.editor.saveState();

        // Оставляем 1-й такт и всё, что идет ПОСЛЕ 4-го такта; такты 2, 3, 4 заполняем копией 1-го такта
        const keptNotes = allNotes.filter(n => n.start < barSlots || n.start >= total4Bars);

        for (let bar = 1; bar < 4; bar++) {
            const offset = bar * barSlots;
            firstBarDrumNotes.forEach(src => {
                keptNotes.push({
                    pitch: src.pitch,
                    start: src.start + offset,
                    duration: src.duration,
                    dotted: !!src.dotted,
                    velocity: src.velocity || 100
                });
            });
        }

        this.editor.tracks[this.activeTrackId] = keptNotes;
        this.editor.renderNotes();
        this.render();
    }

    clearFourMeasures() {
        if (!this.activeTrackId) return;
        const metrics = this.getGridMetrics();
        this.editor.saveState();

        // Очищаем только квадрат первых 4-х тактов в начале дорожки
        const allNotes = this.editor.tracks[this.activeTrackId] || [];
        this.editor.tracks[this.activeTrackId] = allNotes.filter(n => n.start >= metrics.totalSlots4Bars);

        this.editor.renderNotes();
        this.render();
    }

    // --- ИНДИКАЦИЯ БЕГУЩЕГО PLAYHEAD ВО ВРЕМЯ ИГРЫ ---

    startPlayheadLoop() {
        this.stopPlayheadLoop();
        const update = () => {
            if (!this.isOpen) return;
            const metrics = this.getGridMetrics();
            const isPlaying = this.editor.isPlaying;
            const currentSlotInLoop = this.editor.currentStep % metrics.totalSlots4Bars;
            const activeStep = isPlaying ? Math.floor(currentSlotInLoop / metrics.stepSlots) : -1;

            this.windowEl.querySelectorAll('.dm-hdr-cell.playing, .dm-step-cell.playing').forEach(el => {
                el.classList.remove('playing');
            });

            if (activeStep >= 0) {
                this.windowEl.querySelectorAll(`[data-step="${activeStep}"]`).forEach(el => {
                    el.classList.add('playing');
                });
            }

            this.playheadTimer = requestAnimationFrame(update);
        };
        this.playheadTimer = requestAnimationFrame(update);
    }

    stopPlayheadLoop() {
        if (this.playheadTimer) {
            cancelAnimationFrame(this.playheadTimer);
            this.playheadTimer = null;
        }
    }
}

window.DrumMachineUI = DrumMachineUI;