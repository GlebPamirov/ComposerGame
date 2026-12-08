/**
 * Модуль импорта и экспорта MusicXML для Piano Roll Editor
 * Обеспечивает 100% точное распределение нот произвольной длительности,
 * со слабых долей, через границы тактов (с лигами), полифонии,
 * аккордов и сохранение Velocity (громкости).
 * Оптимизировано потребление ОЗУ при кодировании MP3 (потоковые буферы 1152 сэмпла + dispose буфера рендера).
 */

// Карта соответствия MIDI-полутонов нотным шагам MusicXML
const PITCH_MAP = [
    { step: 'C', alter: 0 },  // 0
    { step: 'C', alter: 1 },  // 1
    { step: 'D', alter: 0 },  // 2
    { step: 'D', alter: 1 },  // 3
    { step: 'E', alter: 0 },  // 4
    { step: 'F', alter: 0 },  // 5
    { step: 'F', alter: 1 },  // 6
    { step: 'G', alter: 0 },  // 7
    { step: 'G', alter: 1 },  // 8
    { step: 'A', alter: 0 },  // 9
    { step: 'A', alter: 1 },  // 10
    { step: 'B', alter: 0 }   // 11
];

// Вспомогательная функция экранирования XML-символов
function escapeXml(unsafe) {
    if (!unsafe) return '';
    return unsafe.toString().replace(/[<>&'"]/g, function (c) {
        switch (c) {
            case '<': return '&lt;';
            case '>': return '&gt;';
            case '&': return '&amp;';
            case '\'': return '&apos;';
            case '"': return '&quot;';
        }
    });
}

// Определение визуального типа ноты для MusicXML
function getNoteTypeAndDot(durationInSlots) {
    if (durationInSlots >= 32) return { type: 'whole', dot: false };
    if (durationInSlots >= 24) return { type: 'half', dot: true };
    if (durationInSlots >= 16) return { type: 'half', dot: false };
    if (durationInSlots >= 12) return { type: 'quarter', dot: true };
    if (durationInSlots >= 8)  return { type: 'quarter', dot: false };
    if (durationInSlots >= 6)  return { type: 'eighth', dot: true };
    if (durationInSlots >= 4)  return { type: 'eighth', dot: false };
    if (durationInSlots >= 3)  return { type: '16th', dot: true };
    if (durationInSlots >= 2)  return { type: '16th', dot: false };
    return { type: '32nd', dot: false };
}

/**
 * ЭКСПОРТ В MUSICXML
 */
function buildMusicXMLString(editor, customTitle) {
    let title = customTitle;

    if (!title) {
        if (editor && typeof editor.getFormattedProjectTitle === 'function') {
            title = editor.getFormattedProjectTitle();
        } else {
            title = document.getElementById('track-title-input')?.value?.trim() || 'Untitled';
        }
    }

    const bpm = document.getElementById('input-bpm')?.value || 120;
    const timeSigVal = document.getElementById('select-time-sig')?.value || '4/4';
    const [beatsStr, beatTypeStr] = timeSigVal.split('/');
    const beats = parseInt(beatsStr, 10) || 4;
    const beatType = parseInt(beatTypeStr, 10) || 4;

    // Используем сформированный заголовок с именем пользователя
    const trackTitle = getFormattedMusicTitle(editor, customTitle);

    // 24 divisions на четверть -> 1 слот (1/32 нота) = 3 divisions
    const divisions = 24;
    const slotsPerBeat = 32 / beatType;
    const slotsPerMeasure = Math.round(beats * slotsPerBeat);

    const trackIds = (typeof editor.getOrderedTracks === 'function')
        ? editor.getOrderedTracks()
        : Object.keys(editor.tracks || {});

    // Вычисляем максимальную длину композиции в слотах (с учетом MIDI-нот и аудиоклипов)
    let maxEndSlot = 0;
    trackIds.forEach(key => {
        const trackNotes = editor.tracks[key] || [];
        trackNotes.forEach(note => {
            const noteEnd = note.start + note.duration;
            if (noteEnd > maxEndSlot) maxEndSlot = noteEnd;
        });
    });

    if (window.audioSampleManager && window.audioSampleManager.clipsByTrack) {
        Object.values(window.audioSampleManager.clipsByTrack).forEach(arr => {
            (arr || []).forEach(c => {
                const endS = Math.ceil(window.audioSampleManager.getClipBounds(c).visibleEnd);
                if (endS > maxEndSlot) maxEndSlot = endS;
            });
        });
    }

    const totalMeasures = Math.max(1, Math.ceil(maxEndSlot / slotsPerMeasure));

    const xmlParts = [];
    xmlParts.push(`<?xml version="1.0" encoding="UTF-8"?>`);
    xmlParts.push(`<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">`);
    xmlParts.push(`<score-partwise version="4.0">`);
    xmlParts.push(`  <work><work-title>${escapeXml(trackTitle)}</work-title></work>`);
    xmlParts.push(`  <movement-title>${escapeXml(trackTitle)}</movement-title>`);

    xmlParts.push(`  <part-list>`);
    let pId = 1;
    const activePartIds = {};
    trackIds.forEach(key => {
        const partId = `P${pId++}`;
        activePartIds[key] = partId;
        const name = editor.instrumentTypes[key]?.name || key;
        xmlParts.push(`    <score-part id="${partId}">`);
        xmlParts.push(`      <part-name>${escapeXml(name)}</part-name>`);
        xmlParts.push(`    </score-part>`);
    });
    xmlParts.push(`  </part-list>`);

    trackIds.forEach(key => {
        const partId = activePartIds[key];
        const rawNotes = editor.tracks[key] || [];

        // Разбиваем ноты произвольной длины по границам тактов с лигами (tie) и сразу раскладываем по тактам
        const segmentsByMeasure = new Map();
        rawNotes.forEach(n => {
            let currStart = n.start;
            let remDuration = n.duration;

            while (remDuration > 0) {
                const mIndex = Math.floor(currStart / slotsPerMeasure);
                const measureStart = mIndex * slotsPerMeasure;
                const measureEnd = measureStart + slotsPerMeasure;
                const maxPossibleInMeasure = measureEnd - currStart;

                const segDuration = Math.min(remDuration, maxPossibleInMeasure);
                const hasTieStart = (remDuration > segDuration);
                const hasTieStop = (currStart > n.start);

                if (!segmentsByMeasure.has(mIndex)) {
                    segmentsByMeasure.set(mIndex, []);
                }
                segmentsByMeasure.get(mIndex).push({
                    pitch: n.pitch,
                    start: currStart,
                    duration: segDuration,
                    velocity: (n.velocity !== undefined && n.velocity !== null) ? n.velocity : 100,
                    tieStart: hasTieStart,
                    tieStop: hasTieStop
                });

                currStart += segDuration;
                remDuration -= segDuration;
            }
        });

        xmlParts.push(`  <part id="${partId}">`);

        for (let m = 0; m < totalMeasures; m++) {
            const mStart = m * slotsPerMeasure;
            const mEnd = (m + 1) * slotsPerMeasure;
            const mNotes = segmentsByMeasure.get(m) || [];

            xmlParts.push(`    <measure number="${m + 1}">`);
            if (m === 0) {
                xmlParts.push(`      <attributes>`);
                xmlParts.push(`        <divisions>${divisions}</divisions>`);
                xmlParts.push(`        <key><fifths>0</fifths></key>`);
                xmlParts.push(`        <time><beats>${beats}</beats><beat-type>${beatType}</beat-type></time>`);
                xmlParts.push(`        <clef><sign>G</sign><line>2</line></clef>`);
                xmlParts.push(`      </attributes>`);
                xmlParts.push(`      <direction><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${bpm}</per-minute></metronome></direction-type></direction>`);
            }

            if (mNotes.length === 0) {
                // Пустой такт (пауза): 1 слот (1/32) = 3 divisions
                const restDivs = slotsPerMeasure * 3;
                xmlParts.push(`      <note>`);
                xmlParts.push(`        <rest measure="yes"/>`);
                xmlParts.push(`        <duration>${restDivs}</duration>`);
                xmlParts.push(`      </note>`);
            } else {
                // Сортируем ноты по времени их появления
                const startTimes = Array.from(new Set(mNotes.map(n => n.start))).sort((a, b) => a - b);
                let measureCursor = mStart;
                let maxTimeInMeasure = mStart;

                startTimes.forEach((t) => {
                    if (t > measureCursor) {
                        const gapSlots = t - measureCursor;
                        const gapDivs = gapSlots * 3;
                        xmlParts.push(`      <note>`);
                        xmlParts.push(`        <rest/>`);
                        xmlParts.push(`        <duration>${gapDivs}</duration>`);
                        xmlParts.push(`      </note>`);
                        measureCursor = t;
                    } else if (t < measureCursor) {
                        // Возврат каретки времени для полифонии
                        const backSlots = measureCursor - t;
                        const backDivs = backSlots * 3;
                        xmlParts.push(`      <backup>`);
                        xmlParts.push(`        <duration>${backDivs}</duration>`);
                        xmlParts.push(`      </backup>`);
                        measureCursor = t;
                    }

                    // Сортируем ноты в одной точке времени по убыванию длительности
                    const notesAtT = mNotes.filter(n => n.start === t).sort((a, b) => b.duration - a.duration);
                    let maxDurationAtT = 0;

                    notesAtT.forEach((n, idx) => {
                        const isChord = (idx > 0);
                        const durDivs = n.duration * 3;
                        if (n.duration > maxDurationAtT) maxDurationAtT = n.duration;
                        if (t + n.duration > maxTimeInMeasure) maxTimeInMeasure = t + n.duration;

                        const octave = Math.floor(n.pitch / 12) - 1;
                        const semitone = n.pitch % 12;
                        const pitchInfo = PITCH_MAP[semitone];
                        const typeInfo = getNoteTypeAndDot(n.duration);

                        // Перевод MIDI Velocity (0-127) в динамику MusicXML (0-100%)
                        const soundDynamics = Math.round((n.velocity / 127) * 100);

                        xmlParts.push(`      <note>`);
                        if (isChord) {
                            xmlParts.push(`        <chord/>`);
                        }
                        xmlParts.push(`        <pitch>`);
                        xmlParts.push(`          <step>${pitchInfo.step}</step>`);
                        if (pitchInfo.alter !== 0) {
                            xmlParts.push(`          <alter>${pitchInfo.alter}</alter>`);
                        }
                        xmlParts.push(`          <octave>${octave}</octave>`);
                        xmlParts.push(`        </pitch>`);
                        xmlParts.push(`        <duration>${durDivs}</duration>`);
                        xmlParts.push(`        <voice>1</voice>`);
                        xmlParts.push(`        <type>${typeInfo.type}</type>`);
                        if (typeInfo.dot) {
                            xmlParts.push(`        <dot/>`);
                        }
                        if (n.tieStop) {
                            xmlParts.push(`        <tie type="stop"/>`);
                        }
                        if (n.tieStart) {
                            xmlParts.push(`        <tie type="start"/>`);
                        }
                        if (n.tieStop || n.tieStart) {
                            xmlParts.push(`        <notations>`);
                            if (n.tieStop) xmlParts.push(`          <tied type="stop"/>`);
                            if (n.tieStart) xmlParts.push(`          <tied type="start"/>`);
                            xmlParts.push(`        </notations>`);
                        }
                        xmlParts.push(`        <sound dynamics="${soundDynamics}"/>`);
                        xmlParts.push(`      </note>`);
                    });

                    measureCursor = t + maxDurationAtT;
                });

                // Выравнивание каретки до самого дальнего момента звучания нот в такте
                if (measureCursor < maxTimeInMeasure) {
                    const fwdSlots = maxTimeInMeasure - measureCursor;
                    const fwdDivs = fwdSlots * 3;
                    xmlParts.push(`      <forward>`);
                    xmlParts.push(`        <duration>${fwdDivs}</duration>`);
                    xmlParts.push(`      </forward>`);
                    measureCursor = maxTimeInMeasure;
                }

                // Пауза до конца такта, если ни одна нота не звучит в конце такта
                if (measureCursor < mEnd) {
                    const remSlots = mEnd - measureCursor;
                    const remDivs = remSlots * 3;
                    xmlParts.push(`      <note>`);
                    xmlParts.push(`        <rest/>`);
                    xmlParts.push(`        <duration>${remDivs}</duration>`);
                    xmlParts.push(`      </note>`);
                }
            }

            xmlParts.push(`    </measure>`);
        }

        xmlParts.push(`  </part>`);
    });

    xmlParts.push(`</score-partwise>\n`);
    return xmlParts.join('\n');
}

function exportMusicXML(editor, title) {
    const formattedTitle = getFormattedMusicTitle(editor, title);

    // Вызываем глобальную обертку window.buildMusicXMLString, чтобы в файл попали эффекты, тембры и ссылки на сэмплы!
    const builderFn = (typeof window.buildMusicXMLString === 'function')
        ? window.buildMusicXMLString
        : buildMusicXMLString;
    const xmlContent = builderFn(editor, formattedTitle);

    // Скачивание файла
    const blob = new Blob([xmlContent], { type: 'application/vnd.recordare.musicxml+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;

    a.download = `${formattedTitle}.musicxml`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}

/**
 * ИМПОРТ ИЗ MUSICXML
 */
function importMusicXML(xmlString, editor) {
    if (!xmlString || typeof xmlString !== 'string') {
        alert('Ошибка: пустой или невалидный файл MusicXML.');
        return;
    }

    const parser = new DOMParser();
    const xmlDoc = parser.parseFromString(xmlString, 'text/xml');

    const parserError = xmlDoc.querySelector('parsererror');
    if (parserError) {
        alert('Ошибка парсинга MusicXML файла.');
        console.error(parserError.textContent);
        return;
    }

    // 1. Извлечение названия
    const title = xmlDoc.querySelector('work-title')?.textContent?.trim() ||
                  xmlDoc.querySelector('movement-title')?.textContent?.trim() ||
                  'Импортированный проект';
    const titleInput = document.getElementById('track-title-input');
    if (titleInput) titleInput.value = title;

    // 2. Извлечение темпа (BPM)
    const bpmEl = xmlDoc.querySelector('per-minute');
    if (bpmEl) {
        const bpm = parseInt(bpmEl.textContent, 10);
        if (bpm && bpm >= 20 && bpm <= 300) {
            const inputBpm = document.getElementById('input-bpm');
            if (inputBpm) inputBpm.value = bpm;
            if (window.Tone && Tone.Transport) Tone.Transport.bpm.value = bpm;
        }
    }

    // 3. Извлечение музыкального размера
    let beats = 4;
    let beatType = 4;
    const timeEl = xmlDoc.querySelector('time');
    if (timeEl) {
        const b = parseInt(timeEl.querySelector('beats')?.textContent, 10);
        const bt = parseInt(timeEl.querySelector('beat-type')?.textContent, 10);
        if (b) beats = b;
        if (bt) beatType = bt;
    }

    const timeSigSelect = document.getElementById('select-time-sig');
    if (timeSigSelect) {
        const targetVal = `${beats}/${beatType}`;
        const hasOption = Array.from(timeSigSelect.options).some(o => o.value === targetVal);
        if (hasOption) timeSigSelect.value = targetVal;
    }

    const slotsPerBeat = 32 / beatType;
    const slotsPerMeasure = Math.round(beats * slotsPerBeat);

    // 4. Парсинг партий
    const partMap = {};
    xmlDoc.querySelectorAll('score-part').forEach(sp => {
        const id = sp.getAttribute('id');
        const name = sp.querySelector('part-name')?.textContent?.trim() || `Инструмент ${id}`;
        partMap[id] = name;
    });

    const parts = xmlDoc.querySelectorAll('part');
    if (parts.length === 0) {
        alert('Музыкальные партии не найдены в файле MusicXML.');
        return;
    }

    if (typeof editor.saveState === 'function') {
        editor.saveState();
    }

    // Сбрасываем текущие треки редактора
    editor.tracks = {};
    editor.instrumentTypes = {};

    const defaultColors = [0x4A90E2, 0x9B59B6, 0xE67E22, 0x1ABC9C, 0xE74C3C, 0x34495E, 0xF1C40F, 0x2ECC71];
    let partCount = 0;

    parts.forEach((partNode) => {
        const pId = partNode.getAttribute('id');
        const trackId = 'inst_' + (partCount + 1) + '_' + Date.now();
        const partName = partMap[pId] || `Инструмент ${partCount + 1}`;
        const color = defaultColors[partCount % defaultColors.length];
        partCount++;

        editor.instrumentTypes[trackId] = {
            name: partName,
            color: color,
            volume: 100,
            muted: false
        };
        editor.tracks[trackId] = [];

        const measures = partNode.querySelectorAll('measure');
        let divisions = 24; // Делитель по умолчанию

        measures.forEach((measureNode, mIdx) => {
            const measureStartSlot = mIdx * slotsPerMeasure;
            let currentMeasureDivs = 0;
            let prevNoteMeasureDivs = 0;

            const children = Array.from(measureNode.children);

            children.forEach(child => {
                const tagName = child.tagName.toLowerCase();

                if (tagName === 'attributes') {
                    const divEl = child.querySelector('divisions');
                    if (divEl) {
                        const d = parseInt(divEl.textContent, 10);
                        if (d > 0) divisions = d;
                    }
                } else if (tagName === 'backup') {
                    const durEl = child.querySelector('duration');
                    if (durEl) {
                        const dur = parseInt(durEl.textContent, 10) || 0;
                        currentMeasureDivs = Math.max(0, currentMeasureDivs - dur);
                    }
                } else if (tagName === 'forward') {
                    const durEl = child.querySelector('duration');
                    if (durEl) {
                        const dur = parseInt(durEl.textContent, 10) || 0;
                        currentMeasureDivs += dur;
                    }
                } else if (tagName === 'note') {
                    const isRest = child.querySelector('rest') !== null;
                    const durEl = child.querySelector('duration');
                    const noteDivs = durEl ? (parseInt(durEl.textContent, 10) || 0) : 0;

                    if (isRest) {
                        currentMeasureDivs += noteDivs;
                    } else {
                        const pitchEl = child.querySelector('pitch');
                        if (pitchEl) {
                            const step = pitchEl.querySelector('step')?.textContent?.trim() || 'C';
                            const alter = parseInt(pitchEl.querySelector('alter')?.textContent || '0', 10);
                            const octave = parseInt(pitchEl.querySelector('octave')?.textContent || '4', 10);

                            const stepOffsets = { 'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11 };
                            const stepOffset = stepOffsets[step] ?? 0;
                            const pitch = (octave + 1) * 12 + stepOffset + alter;

                            const isChord = child.querySelector('chord') !== null;

                            let noteStartDivs;
                            if (isChord) {
                                noteStartDivs = prevNoteMeasureDivs;
                            } else {
                                noteStartDivs = currentMeasureDivs;
                                prevNoteMeasureDivs = currentMeasureDivs;
                                currentMeasureDivs += noteDivs;
                            }

                            // Точный расчёт позиций слотов с поддержкой произвольных длительностей
                            const startSlotFloat = measureStartSlot + (noteStartDivs / divisions) * 8;
                            const endSlotFloat = measureStartSlot + ((noteStartDivs + noteDivs) / divisions) * 8;

                            const startSlot = Math.round(startSlotFloat);
                            const endSlot = Math.round(endSlotFloat);
                            const durationSlots = Math.max(1, endSlot - startSlot);

                            // Извлечение динамики / Velocity
                            let velocity = 100;

                            const soundEl = child.querySelector('sound');
                            if (soundEl && soundEl.hasAttribute('dynamics')) {
                                const dynAttr = parseFloat(soundEl.getAttribute('dynamics'));
                                if (!isNaN(dynAttr)) {
                                    velocity = dynAttr <= 100 ? Math.round((dynAttr / 100) * 127) : Math.min(127, Math.round(dynAttr));
                                }
                            } else {
                                const dynamics = child.querySelector('dynamics');
                                if (dynamics) {
                                    const dynNode = dynamics.firstElementChild;
                                    if (dynNode) {
                                        const dynName = dynNode.tagName.toLowerCase();
                                        const dynMap = {
                                            'ppp': 30, 'pp': 45, 'p': 60, 'mp': 75,
                                            'mf': 90, 'f': 105, 'ff': 118, 'fff': 127
                                        };
                                        if (dynMap[dynName]) velocity = dynMap[dynName];
                                    }
                                }
                            }

                            const isTieStop = child.querySelector('tie[type="stop"]') !== null ||
                                              child.querySelector('tied[type="stop"]') !== null ||
                                              child.querySelector('tied[type="continue"]') !== null;

                            const currentTrackNotes = editor.tracks[trackId];
                            let merged = false;

                            if (isTieStop && currentTrackNotes.length > 0) {
                                let existing = null;
                                for (let i = currentTrackNotes.length - 1; i >= 0; i--) {
                                    const candidate = currentTrackNotes[i];
                                    if (candidate.pitch === pitch) {
                                        const candEnd = candidate.start + candidate.duration;
                                        if (Math.abs(candEnd - startSlot) <= 2) {
                                            existing = candidate;
                                            break;
                                        }
                                    }
                                }

                                if (existing) {
                                    existing.duration += durationSlots;
                                    merged = true;
                                }
                            }

                            if (!merged) {
                                currentTrackNotes.push({
                                    pitch: pitch,
                                    start: startSlot,
                                    duration: durationSlots,
                                    velocity: velocity,
                                    dotted: (durationSlots % 3 === 0)
                                });
                            }
                        }
                    }
                }
            });
        });
    });

    // Перерисовываем UI и ноты в редакторе
    if (typeof editor.renderInitialInstruments === 'function') {
        editor.renderInitialInstruments();
    }

    const firstTrackId = Object.keys(editor.tracks)[0];
    if (firstTrackId && typeof editor.selectTrack === 'function') {
        editor.selectTrack(firstTrackId);
    }

    if (typeof editor.updateGrid === 'function') editor.updateGrid();
    if (typeof editor.renderNotes === 'function') editor.renderNotes();
    if (typeof editor.scrollToFirstOctave === 'function') editor.scrollToFirstOctave();
}

function getFormattedMusicTitle(editor, fallbackTitle) {
    let rawTitle = fallbackTitle || document.getElementById('track-title-input')?.value?.trim() || 'Untitled';
    let userName = '';

    // 1. Проверяем сервис авторизации userService
    if (typeof userService !== 'undefined' && userService && userService.currentUser && userService.currentUser.name) {
        userName = userService.currentUser.name;
    }
    // 2. Проверяем глобальную переменную currentUser
    else if (typeof currentUser !== 'undefined' && currentUser && currentUser.name) {
        userName = currentUser.name;
    }
    // 3. Читаем из localStorage ключ 'app_user'
    else {
        try {
            const savedUser = JSON.parse(localStorage.getItem('app_user'));
            if (savedUser && savedUser.name) {
                userName = savedUser.name;
            }
        } catch (e) {
            userName = localStorage.getItem('app_user') || localStorage.getItem('daw_auth_user_name') || '';
        }
    }

    userName = userName ? userName.trim() : '';

    if (!userName || userName.toLowerCase() === 'гость') {
        return rawTitle;
    }

    if (rawTitle.startsWith(`${userName} - `)) {
        return rawTitle;
    }
    // Если сохраняет Учитель (id = 1), не приписываем логин учителя поверх названия работы ученика или урока
    if (typeof userService !== 'undefined' && userService?.currentUser && String(userService.currentUser.id) === '1') {
        return rawTitle;
    }

    return `${userName} - ${rawTitle}`;
}

/**
 * ЭКСПОРТ В MP3
 */
async function exportAudioMP3(editor) {
    if (!editor || !editor.tracks) {
        alert('Ошибка: Не найдены данные проекта.');
        return;
    }

    if (Tone.context.state !== 'running') {
        await Tone.start();
    }

    // 1. Вычисляем длительность
    const bpm = parseInt(document.getElementById('input-bpm')?.value || 120, 10);
    const timeSigVal = document.getElementById('select-time-sig')?.value || '4/4';
    const beatType = parseInt(timeSigVal.split('/')[1], 10) || 4;

    const secondsPerSlot = (60 / bpm) / (32 / beatType);

    let maxEndSlot = 0;
    Object.keys(editor.tracks).forEach(trackKey => {
        const notes = editor.tracks[trackKey] || [];
        notes.forEach(note => {
            const endSlot = note.start + note.duration;
            if (endSlot > maxEndSlot) maxEndSlot = endSlot;
        });
    });

    if (window.audioSampleManager) {
        Object.values(window.audioSampleManager.clipsByTrack).forEach(arr => {
            (arr || []).forEach(c => {
                const endS = Math.ceil(window.audioSampleManager.getClipBounds(c).visibleEnd);
                if (endS > maxEndSlot) maxEndSlot = endS;
            });
        });
    }

    if (maxEndSlot === 0) {
        alert('Проект пуст! Добавьте ноты перед экспортом.');
        return;
    }

    const renderDuration = (maxEndSlot * secondsPerSlot) + 2.5;

    // --- 2. Создание всплывающего окна экспорта ---
    let modalOverlay = document.getElementById('mp3-export-modal');
    if (!modalOverlay) {
        modalOverlay = document.createElement('div');
        modalOverlay.id = 'mp3-export-modal';
        modalOverlay.style.cssText = `
            position: fixed; top: 0; left: 0; width: 100vw; height: 100vh;
            background: rgba(0, 0, 0, 0.75); backdrop-filter: blur(4px);
            display: flex; align-items: center; justify-content: center;
            z-index: 10000; font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
        `;
        modalOverlay.innerHTML = `
            <div style="background: #252526; border: 1px solid #3c3c3c; border-radius: 8px; padding: 24px 30px; width: 380px; box-shadow: 0 10px 30px rgba(0,0,0,0.7); color: #cccccc; text-align: center;">
                <h3 id="mp3-export-status" style="margin: 0 0 15px 0; font-size: 16px; color: #4A90E2; font-weight: 600;">Подготовка к экспорту...</h3>
                <div style="width: 100%; background: #1e1e1e; height: 10px; border-radius: 5px; overflow: hidden; margin-bottom: 12px; border: 1px solid #333;">
                    <div id="mp3-export-progressbar" style="width: 0%; height: 100%; background: linear-gradient(90deg, #3498db, #2ecc71); transition: width 0.2s ease;"></div>
                </div>
                <p id="mp3-export-detail" style="margin: 0; font-size: 12px; color: #888888;">Пожалуйста, подождите</p>
            </div>
        `;
        document.body.appendChild(modalOverlay);
    } else {
        modalOverlay.style.display = 'flex';
    }

    const statusTitle = document.getElementById('mp3-export-status');
    const progressBar = document.getElementById('mp3-export-progressbar');
    const statusDetail = document.getElementById('mp3-export-detail');

    const updateProgress = (percent, statusText, detailText) => {
        if (progressBar) progressBar.style.width = `${percent}%`;
        if (statusTitle) statusTitle.textContent = statusText;
        if (statusDetail) statusDetail.textContent = detailText;
    };

    updateProgress(10, 'Рендеринг аудио...', 'Идет обработка треков и синтез звука...');

    let buffer = null;
    try {
        await new Promise(res => setTimeout(res, 100));

        // 3. Offline-рендеринг (все инструменты, ударные, аудиоклипы и цепочки эффектов)
        if (editor.instrumentEngine && typeof editor.instrumentEngine.renderProjectOffline === 'function') {
            buffer = await editor.instrumentEngine.renderProjectOffline(secondsPerSlot, bpm, renderDuration);
        } else {
            buffer = await Tone.Offline(async ({ transport }) => {
                const offlineReverb = new Tone.Reverb({ decay: 1.5, wet: 0.3 }).toDestination();
                const offlineSynth = new Tone.Sampler({
                    urls: {
                        A1: "A1.mp3", C3: "C3.mp3", C4: "C4.mp3",
                        A4: "A4.mp3", C5: "C5.mp3", C6: "C6.mp3", A6: "A6.mp3"
                    },
                    baseUrl: "https://tonejs.github.io/audio/salamander/"
                }).connect(offlineReverb);

                await Tone.loaded();

                Object.keys(editor.tracks).forEach(trackKey => {
                    const trackInst = editor.instrumentTypes[trackKey];
                    if (trackInst && trackInst.muted) return;
                    if (trackKey === 'harmony' && editor.harmonyManager && editor.harmonyManager.isMuted) return;

                    const trackVolumeFactor = trackInst ? (trackInst.volume ?? 100) / 100 : 1.0;
                    const notes = editor.tracks[trackKey] || [];

                    notes.forEach(note => {
                        const startTime = note.start * secondsPerSlot;
                        const durationTime = note.duration * secondsPerSlot;
                        const freq = Tone.Frequency(note.pitch, "midi").toNote();
                        const finalVel = ((note.velocity ?? 100) / 127) * trackVolumeFactor;
                        offlineSynth.triggerAttackRelease(freq, durationTime, startTime, Math.min(1, finalVel));
                    });
                });

                transport.bpm.value = bpm;
                transport.start(0);
            }, renderDuration);
        }

        updateProgress(60, 'Кодирование в MP3...', 'Сжатие аудиопотока...');
        await new Promise(res => setTimeout(res, 80));

        // 4. Экономное кодирование lamejs и немедленное освобождение тяжелого AudioBuffer из ОЗУ!
        const rawAudioBuf = buffer.get();
        const mp3Blob = encodeAudioBufferToMp3(rawAudioBuf);
        if (typeof buffer.dispose === 'function') {
            buffer.dispose();
        }
        buffer = null;

        updateProgress(100, 'Готово!', 'Скачивание файла...');

        // 5. Имя файла с автором в начале
        const formattedTitle = getFormattedMusicTitle(editor);
        const fileName = `${formattedTitle}.mp3`;

        const url = URL.createObjectURL(mp3Blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

    } catch (err) {
        console.error('Ошибка при экспорте MP3:', err);
        alert('Произошла ошибка при экспорте в MP3.');
    } finally {
        if (buffer && typeof buffer.dispose === 'function') {
            try { buffer.dispose(); } catch (e) {}
        }
        setTimeout(() => {
            if (modalOverlay) modalOverlay.style.display = 'none';
        }, 600);
    }
}

/**
 * Потоковое кодирование AudioBuffer в MP3 Blob через lamejs
 * (переиспользует 2 микро-буфера по 1152 сэмпла = 4.6 КБ вместо выделения десятков мегабайт Int16Array на весь трек!)
 */
function encodeAudioBufferToMp3(audioBuffer) {
    const channels = audioBuffer.numberOfChannels;
    const sampleRate = audioBuffer.sampleRate;
    const kbps = 192;

    const mp3encoder = new lamejs.Mp3Encoder(channels, sampleRate, kbps);
    const mp3Data = [];

    const sampleLength = audioBuffer.length;
    const leftChannel = audioBuffer.getChannelData(0);
    const rightChannel = channels > 1 ? audioBuffer.getChannelData(1) : leftChannel;

    const sampleBlockSize = 1152;
    const chunkLeft = new Int16Array(sampleBlockSize);
    const chunkRight = new Int16Array(sampleBlockSize);

    for (let i = 0; i < sampleLength; i += sampleBlockSize) {
        const currentLen = Math.min(sampleBlockSize, sampleLength - i);

        for (let j = 0; j < currentLen; j++) {
            const idx = i + j;
            const sL = Math.max(-1, Math.min(1, leftChannel[idx]));
            chunkLeft[j] = sL < 0 ? sL * 0x8000 : sL * 0x7FFF;

            if (channels === 2) {
                const sR = Math.max(-1, Math.min(1, rightChannel[idx]));
                chunkRight[j] = sR < 0 ? sR * 0x8000 : sR * 0x7FFF;
            }
        }

        const sliceL = currentLen === sampleBlockSize ? chunkLeft : chunkLeft.subarray(0, currentLen);
        const sliceR = currentLen === sampleBlockSize ? chunkRight : chunkRight.subarray(0, currentLen);

        const mp3buf = (channels === 2)
            ? mp3encoder.encodeBuffer(sliceL, sliceR)
            : mp3encoder.encodeBuffer(sliceL);

        if (mp3buf.length > 0) {
            mp3Data.push(mp3buf);
        }
    }

    const mp3buf = mp3encoder.flush();
    if (mp3buf.length > 0) {
        mp3Data.push(mp3buf);
    }

    return new Blob(mp3Data, { type: 'audio/mp3' });
}

// Запасной генератор WAV Blob
function audioBufferToWavBlob(buffer) {
    const numOfChan = buffer.numberOfChannels;
    const length = buffer.length * numOfChan * 2 + 44;
    const out = new DataView(new ArrayBuffer(length));
    let channels = [], sampleRate = buffer.sampleRate, offset = 0, pos = 0;

    function setUint16(data) { out.setUint16(pos, data, true); pos += 2; }
    function setUint32(data) { out.setUint32(pos, data, true); pos += 4; }

    setUint32(0x46464952); // "RIFF"
    setUint32(length - 8);
    setUint32(0x45564157); // "WAVE"
    setUint32(0x20746d66); // "fmt " chunk
    setUint32(16);
    setUint16(1);
    setUint16(numOfChan);
    setUint32(sampleRate);
    setUint32(sampleRate * 2 * numOfChan);
    setUint16(numOfChan * 2);
    setUint16(16);
    setUint32(0x61746164); // "data" chunk
    setUint32(length - pos - 4);

    for (let i = 0; i < buffer.numberOfChannels; i++) channels.push(buffer.getChannelData(i));

    while (pos < length) {
        for (let i = 0; i < numOfChan; i++) {
            let sample = Math.max(-1, Math.min(1, channels[i][offset]));
            sample = (0.5 + sample < 0 ? sample * 32768 : sample * 32767) | 0;
            out.setInt16(pos, sample, true);
            pos += 2;
        }
        offset++;
    }

    return new Blob([out], { type: 'audio/wav' });
}

/**
 * ЭКСПОРТ MIDI
 */
function exportMIDI(editor, title) {
    const formattedTitle = getFormattedMusicTitle(editor, title);

    // 1. Создаем строковое представление MusicXML
    const xmlContent = buildMusicXMLString(editor, formattedTitle);

    // 2. Конвертируем строку MusicXML в MIDI файл
    const midiBytes = convertMusicXMLToMIDI(xmlContent);

    // 3. Отправляем пользователю на скачивание
    const blob = new Blob([midiBytes], { type: 'audio/midi' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;

    a.download = `${formattedTitle}.mid`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}

// Алгоритм конвертации MusicXML в бинарный MIDI ( Стандарт MIDI Format 1 )
function convertMusicXMLToMIDI(xmlString) {
    const parser = new DOMParser();
    const xmlDoc = parser.parseFromString(xmlString, 'text/xml');

    let bpm = 120;
    const bpmEl = xmlDoc.querySelector('per-minute');
    if (bpmEl) {
        const parsedBpm = parseInt(bpmEl.textContent, 10);
        if (parsedBpm) bpm = parsedBpm;
    }

    const parts = xmlDoc.querySelectorAll('part');
    const ticksPerQuarter = 480;

    function writeVLQ(val) {
        let buffer = [];
        let v = val;
        let b = v & 0x7F;
        v >>= 7;
        buffer.push(b);
        while (v > 0) {
            b = (v & 0x7F) | 0x80;
            buffer.push(b);
            v >>= 7;
        }
        return buffer.reverse();
    }

    const tracksData = [];

    // Трек 0: Мета-трек с темпом
    const headerTrack = [];
    headerTrack.push(0x00);
    const mpqn = Math.round(60000000 / bpm);
    headerTrack.push(0xFF, 0x51, 0x03);
    headerTrack.push((mpqn >> 16) & 0xFF, (mpqn >> 8) & 0xFF, mpqn & 0xFF);
    headerTrack.push(0x00, 0xFF, 0x2F, 0x00);
    tracksData.push(headerTrack);

    parts.forEach((partNode, partIdx) => {
        const events = [];
        const measures = partNode.querySelectorAll('measure');
        let currentTick = 0;
        let divisions = 24;

        measures.forEach((mNode) => {
            let mDivisionsCursor = 0;
            let chordStartDivs = 0;

            Array.from(mNode.children).forEach(child => {
                const tag = child.tagName.toLowerCase();

                if (tag === 'attributes') {
                    const divEl = child.querySelector('divisions');
                    if (divEl) {
                        const d = parseInt(divEl.textContent, 10);
                        if (d > 0) divisions = d;
                    }
                } else if (tag === 'backup') {
                    const dur = parseInt(child.querySelector('duration')?.textContent || '0', 10);
                    mDivisionsCursor = Math.max(0, mDivisionsCursor - dur);
                } else if (tag === 'forward') {
                    const dur = parseInt(child.querySelector('duration')?.textContent || '0', 10);
                    mDivisionsCursor += dur;
                } else if (tag === 'note') {
                    const isRest = child.querySelector('rest') !== null;
                    const durDivs = parseInt(child.querySelector('duration')?.textContent || '0', 10);
                    const isChord = child.querySelector('chord') !== null;

                    if (isRest) {
                        mDivisionsCursor += durDivs;
                    } else {
                        const pitchEl = child.querySelector('pitch');
                        if (pitchEl) {
                            const step = pitchEl.querySelector('step')?.textContent?.trim() || 'C';
                            const alter = parseInt(pitchEl.querySelector('alter')?.textContent || '0', 10);
                            const octave = parseInt(pitchEl.querySelector('octave')?.textContent || '4', 10);

                            const stepOffsets = { 'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11 };
                            const pitch = (octave + 1) * 12 + (stepOffsets[step] ?? 0) + alter;

                            let noteStartDivs = isChord ? chordStartDivs : mDivisionsCursor;
                            if (!isChord) {
                                chordStartDivs = mDivisionsCursor;
                                mDivisionsCursor += durDivs;
                            }

                            const startTick = Math.round(currentTick + (noteStartDivs / divisions) * ticksPerQuarter);
                            const durTicks = Math.round((durDivs / divisions) * ticksPerQuarter);

                            let vel = 100;
                            const soundEl = child.querySelector('sound');
                            if (soundEl && soundEl.hasAttribute('dynamics')) {
                                const dyn = parseFloat(soundEl.getAttribute('dynamics'));
                                if (!isNaN(dyn)) vel = Math.round((dyn / 100) * 127);
                            }

                            events.push({ tick: startTick, type: 'on', pitch, vel });
                            events.push({ tick: startTick + durTicks, type: 'off', pitch, vel: 0 });
                        }
                    }
                }
            });

            const measureTicks = Math.round((mDivisionsCursor / divisions) * ticksPerQuarter);
            currentTick += measureTicks;
        });

        events.sort((a, b) => a.tick - b.tick);

        const trackBytes = [];
        let lastTick = 0;
        const channel = partIdx % 16;

        events.forEach(evt => {
            const delta = evt.tick - lastTick;
            lastTick = evt.tick;

            trackBytes.push(...writeVLQ(delta));

            if (evt.type === 'on') {
                trackBytes.push(0x90 | channel, evt.pitch & 0x7F, evt.vel & 0x7F);
            } else {
                trackBytes.push(0x80 | channel, evt.pitch & 0x7F, 0x00);
            }
        });

        trackBytes.push(0x00, 0xFF, 0x2F, 0x00);
        tracksData.push(trackBytes);
    });

    const headerChunk = [
        0x4D, 0x54, 0x68, 0x64,
        0x00, 0x00, 0x00, 0x06,
        0x00, 0x01,
        (tracksData.length >> 8) & 0xFF, tracksData.length & 0xFF,
        (ticksPerQuarter >> 8) & 0xFF, ticksPerQuarter & 0xFF
    ];

    let totalLen = headerChunk.length;
    tracksData.forEach(tr => {
        totalLen += 8 + tr.length;
    });

    const finalMidi = new Uint8Array(totalLen);
    finalMidi.set(headerChunk, 0);

    let offset = headerChunk.length;
    tracksData.forEach(tr => {
        finalMidi.set([0x4D, 0x54, 0x72, 0x6B], offset);
        offset += 4;

        const len = tr.length;
        finalMidi.set([
            (len >> 24) & 0xFF,
            (len >> 16) & 0xFF,
            (len >> 8) & 0xFF,
            len & 0xFF
        ], offset);
        offset += 4;

        finalMidi.set(tr, offset);
        offset += len;
    });

    return finalMidi;
}

/**
 * ИМПОРТ ИЗ MIDI (Бинарный файл .mid / .midi)
 */
function importMIDI(arrayBuffer, editor) {
    if (!arrayBuffer || !(arrayBuffer instanceof ArrayBuffer)) {
        alert('Ошибка: невалидный файл MIDI.');
        return;
    }

    const data = new DataView(arrayBuffer);
    let offset = 0;

    function readString(len) {
        let str = '';
        for (let i = 0; i < len; i++) {
            str += String.fromCharCode(data.getUint8(offset++));
        }
        return str;
    }

    function readVLQ() {
        let value = 0;
        let byte;
        do {
            byte = data.getUint8(offset++);
            value = (value << 7) | (byte & 0x7F);
        } while (byte & 0x80);
        return value;
    }

    const headerChunk = readString(4);
    if (headerChunk !== 'MThd') {
        alert('Ошибка: файл не является стандартным MIDI-файлом.');
        return;
    }

    const headerLength = data.getUint32(offset); offset += 4;
    const format = data.getUint16(offset); offset += 2;
    const numTracks = data.getUint16(offset); offset += 2;
    const timeDivision = data.getUint16(offset); offset += 2;

    if (headerLength > 6) {
        offset += (headerLength - 6);
    }

    let ticksPerQuarter = 480;
    if ((timeDivision & 0x8000) === 0) {
        ticksPerQuarter = timeDivision;
    }

    let detectedBpm = 120;
    const tracksEvents = [];

    for (let i = 0; i < numTracks; i++) {
        if (offset >= data.byteLength) break;

        const trackChunk = readString(4);
        if (trackChunk !== 'MTrk') {
            break;
        }

        const trackLength = data.getUint32(offset); offset += 4;
        const trackEndOffset = offset + trackLength;

        let currentTick = 0;
        let runningStatus = 0;
        const events = [];
        let trackName = `Трек ${i + 1}`;

        while (offset < trackEndOffset && offset < data.byteLength) {
            const deltaTime = readVLQ();
            currentTick += deltaTime;

            let byte = data.getUint8(offset);

            if (byte === 0xFF) {
                offset++;
                const metaType = data.getUint8(offset++);
                const metaLen = readVLQ();

                if (metaType === 0x51 && metaLen === 3) {
                    const mpqn = (data.getUint8(offset) << 16) | (data.getUint8(offset + 1) << 8) | data.getUint8(offset + 2);
                    if (mpqn > 0) {
                        detectedBpm = Math.round(60000000 / mpqn);
                    }
                } else if (metaType === 0x03) {
                    let name = '';
                    for (let n = 0; n < metaLen; n++) {
                        name += String.fromCharCode(data.getUint8(offset + n));
                    }
                    if (name.trim()) trackName = name.trim();
                }

                offset += metaLen;
                runningStatus = 0;
            } else if (byte === 0xF0 || byte === 0xF7) {
                offset++;
                const sysExLen = readVLQ();
                offset += sysExLen;
                runningStatus = 0;
            } else {
                if ((byte & 0x80) === 0) {
                    byte = runningStatus;
                } else {
                    offset++;
                    runningStatus = byte;
                }

                const eventType = byte & 0xF0;
                const channel = byte & 0x0F;

                if (eventType === 0x90) {
                    const pitch = data.getUint8(offset++);
                    const vel = data.getUint8(offset++);
                    events.push({
                        tick: currentTick,
                        type: vel > 0 ? 'on' : 'off',
                        pitch,
                        vel,
                        channel
                    });
                } else if (eventType === 0x80) {
                    const pitch = data.getUint8(offset++);
                    const vel = data.getUint8(offset++);
                    events.push({
                        tick: currentTick,
                        type: 'off',
                        pitch,
                        vel: 0,
                        channel
                    });
                } else if (eventType === 0xA0 || eventType === 0xB0 || eventType === 0xE0) {
                    offset += 2;
                } else if (eventType === 0xC0 || eventType === 0xD0) {
                    offset += 1;
                }
            }
        }

        if (events.length > 0) {
            tracksEvents.push({ name: trackName, events });
        }
        offset = trackEndOffset;
    }

    if (tracksEvents.length === 0) {
        alert('В MIDI-файле не найдено нотных событий.');
        return;
    }

    const bpmInput = document.getElementById('input-bpm');
    if (bpmInput) bpmInput.value = detectedBpm;
    if (window.Tone && Tone.Transport) Tone.Transport.bpm.value = detectedBpm;

    const timeSigVal = document.getElementById('select-time-sig')?.value || '4/4';
    const beatType = parseInt(timeSigVal.split('/')[1], 10) || 4;
    const slotsPerQuarter = 32 / beatType;

    if (typeof editor.saveState === 'function') {
        editor.saveState();
    }

    editor.tracks = {};
    editor.instrumentTypes = {};

    const defaultColors = [0x4A90E2, 0x9B59B6, 0xE67E22, 0x1ABC9C, 0xE74C3C, 0x34495E, 0xF1C40F, 0x2ECC71];
    let createdTrackCount = 0;

    tracksEvents.forEach((trData) => {
        const trackNotes = [];
        const activeNotes = {};

        trData.events.forEach(evt => {
            if (evt.type === 'on') {
                if (activeNotes[evt.pitch]) {
                    const prev = activeNotes[evt.pitch];
                    const startSlot = Math.round((prev.startTick / ticksPerQuarter) * slotsPerQuarter);
                    const endSlot = Math.round((evt.tick / ticksPerQuarter) * slotsPerQuarter);
                    const dur = Math.max(1, endSlot - startSlot);

                    trackNotes.push({
                        pitch: evt.pitch,
                        start: startSlot,
                        duration: dur,
                        velocity: prev.vel,
                        dotted: (dur % 3 === 0)
                    });
                }
                activeNotes[evt.pitch] = { startTick: evt.tick, vel: evt.vel };
            } else if (evt.type === 'off') {
                if (activeNotes[evt.pitch]) {
                    const prev = activeNotes[evt.pitch];
                    const startSlot = Math.round((prev.startTick / ticksPerQuarter) * slotsPerQuarter);
                    const endSlot = Math.round((evt.tick / ticksPerQuarter) * slotsPerQuarter);
                    const dur = Math.max(1, endSlot - startSlot);

                    trackNotes.push({
                        pitch: evt.pitch,
                        start: startSlot,
                        duration: dur,
                        velocity: prev.vel,
                        dotted: (dur % 3 === 0)
                    });

                    delete activeNotes[evt.pitch];
                }
            }
        });

        Object.keys(activeNotes).forEach(pitchKey => {
            const pitch = parseInt(pitchKey, 10);
            const prev = activeNotes[pitch];
            const startSlot = Math.round((prev.startTick / ticksPerQuarter) * slotsPerQuarter);
            const dur = 4;

            trackNotes.push({
                pitch: pitch,
                start: startSlot,
                duration: dur,
                velocity: prev.vel,
                dotted: false
            });
        });

        if (trackNotes.length > 0) {
            const trackId = 'inst_' + (createdTrackCount + 1) + '_' + Date.now();
            const color = defaultColors[createdTrackCount % defaultColors.length];

            editor.instrumentTypes[trackId] = {
                name: trData.name || `Дорожка ${createdTrackCount + 1}`,
                color: color,
                volume: 100,
                muted: false
            };
            editor.tracks[trackId] = trackNotes;
            createdTrackCount++;
        }
    });

    if (typeof editor.renderInitialInstruments === 'function') {
        editor.renderInitialInstruments();
    }

    const firstTrackId = Object.keys(editor.tracks)[0];
    if (firstTrackId && typeof editor.selectTrack === 'function') {
        editor.selectTrack(firstTrackId);
    }

    if (typeof editor.updateGrid === 'function') editor.updateGrid();
    if (typeof editor.renderNotes === 'function') editor.renderNotes();
    if (typeof editor.scrollToFirstOctave === 'function') editor.scrollToFirstOctave();
}

window.buildMusicXMLString = buildMusicXMLString;
window.importMusicXML = importMusicXML;
