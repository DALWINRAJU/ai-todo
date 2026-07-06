/* =========================================================================
   AURA — AI VOICE TODO
   Vanilla JS application logic. Organized into small modules:
     Storage -> Utils -> Chrono Parsing -> Speech -> Tasks -> Rendering ->
     Reminders -> Calendar -> Drag&Drop -> Confetti -> Events/Shortcuts
   ========================================================================= */

(() => {
    'use strict';

    /* ======================================================================
       1. STORAGE MODULE
       ====================================================================== */
    const STORAGE_KEY = 'aura_tasks_v1';
    const THEME_KEY = 'aura_theme';

    const Storage = {
        loadTasks() {
            try {
                const raw = localStorage.getItem(STORAGE_KEY);
                return raw ? JSON.parse(raw) : [];
            } catch (err) {
                console.error('Aura: failed to load tasks', err);
                return [];
            }
        },
        saveTasks(tasks) {
            try {
                localStorage.setItem(STORAGE_KEY, JSON.stringify(tasks));
            } catch (err) {
                console.error('Aura: failed to save tasks', err);
            }
        },
        loadTheme() {
            return localStorage.getItem(THEME_KEY) ||
                (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
        },
        saveTheme(theme) { localStorage.setItem(THEME_KEY, theme); }
    };

    /* ======================================================================
       2. UTILITIES
       ====================================================================== */
    const Utils = {
        uid() { return 'task_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8); },

        // Combine a yyyy-mm-dd date string and HH:MM time string into a Date object.
        toDateTime(dateStr, timeStr) {
            if (!dateStr) return null;
            const [y, m, d] = dateStr.split('-').map(Number);
            let hh = 0, mm = 0;
            if (timeStr) {
                const parts = timeStr.split(':').map(Number);
                hh = parts[0] || 0; mm = parts[1] || 0;
            }
            return new Date(y, (m - 1), d, hh, mm, 0, 0);
        },

        formatDateHuman(dateStr) {
            if (!dateStr) return 'No date';
            const d = Utils.toDateTime(dateStr, '00:00');
            const today = new Date();
            const tomorrow = new Date(); tomorrow.setDate(today.getDate() + 1);
            const isSameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
            if (isSameDay(d, today)) return 'Today';
            if (isSameDay(d, tomorrow)) return 'Tomorrow';
            return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
        },

        formatTimeHuman(timeStr) {
            if (!timeStr) return 'No time';
            const [hh, mm] = timeStr.split(':').map(Number);
            const period = hh >= 12 ? 'PM' : 'AM';
            const h12 = ((hh % 12) || 12);
            return `${h12}:${String(mm).padStart(2, '0')} ${period}`;
        },

        debounce(fn, delay) {
            let t;
            return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), delay); };
        },

        escapeHtml(str) {
            const div = document.createElement('div');
            div.textContent = str;
            return div.innerHTML;
        },

        isToday(dateStr) {
            if (!dateStr) return false;
            const d = Utils.toDateTime(dateStr, '00:00');
            const t = new Date();
            return d.getFullYear() === t.getFullYear() && d.getMonth() === t.getMonth() && d.getDate() === t.getDate();
        },

        isUpcoming(dateStr) {
            if (!dateStr) return false;
            const d = Utils.toDateTime(dateStr, '00:00');
            const t = new Date(); t.setHours(0, 0, 0, 0);
            return d.getTime() > t.getTime();
        }
    };

    /* ======================================================================
       3. NATURAL LANGUAGE PARSING (chrono-node)
       ====================================================================== */
    const ChronoParser = {
        // Common misspellings chrono-node won't recognize on its own, since it
        // matches keywords literally and does no fuzzy spell-correction.
        TYPO_MAP: {
            'tommorow': 'tomorrow', 'tommorrow': 'tomorrow', 'tomorow': 'tomorrow', 'tmrw': 'tomorrow',
            'todya': 'today', '2day': 'today', '2moro': 'tomorrow', '2morrow': 'tomorrow',
            'yestarday': 'yesterday', 'yesteday': 'yesterday',
            'mondey': 'monday', 'tuesdey': 'tuesday', 'wednessday': 'wednesday', 'thersday': 'thursday',
            'fridey': 'friday', 'saterday': 'saturday', 'sundey': 'sunday'
        },

        // Normalize casual phrasing and common typos chrono doesn't catch out of the box.
        preprocess(text) {
            let out = text;

            // Fix known misspellings word-by-word (case-insensitive, whole-word only).
            Object.entries(ChronoParser.TYPO_MAP).forEach(([typo, correct]) => {
                out = out.replace(new RegExp(`\\b${typo}\\b`, 'gi'), correct);
            });

            return out
                .replace(/\bafter\s+(\d+)\s*(hour|hours|hr|hrs)\b/gi, 'in $1 hours')
                .replace(/\bafter\s+(\d+)\s*(minute|minutes|min|mins)\b/gi, 'in $1 minutes')
                .replace(/\bwake me up\b/gi, 'wake up')
                // "2 clock" / "2 oclock" -> "2 o'clock" so chrono recognizes it as a time.
                .replace(/\b(\d{1,2})\s*o?\s*clock\b/gi, "$1 o'clock");
        },

        // Returns { taskName, dateStr, timeStr, matchedText, hasDate, hasTime }
        parse(rawText) {
            const text = rawText.trim();
            if (!text) return { taskName: '', dateStr: null, timeStr: null, matchedText: '', hasDate: false, hasTime: false };

            const normalized = ChronoParser.preprocess(text);
            let results = [];
            try {
                results = (window.chrono ? window.chrono.parse(normalized, new Date(), { forwardDate: true }) : []);
            } catch (err) {
                console.error('Aura: chrono parse failed', err);
            }

            if (!results.length) {
                return { taskName: ChronoParser.cleanTaskName(text, ''), dateStr: null, timeStr: null, matchedText: '', hasDate: false, hasTime: false };
            }

            // Use the first (most confident) match.
            const result = results[0];
            const start = result.start;
            const dateObj = result.date();

            const hasDate = start.isCertain('day') || start.isCertain('month') || start.isCertain('year') || start.isCertain('weekday');
            const hasTime = start.isCertain('hour');

            const pad = n => String(n).padStart(2, '0');
            const dateStr = `${dateObj.getFullYear()}-${pad(dateObj.getMonth() + 1)}-${pad(dateObj.getDate())}`;
            const timeStr = hasTime ? `${pad(dateObj.getHours())}:${pad(dateObj.getMinutes())}` : null;

            // Remove the matched date phrase from the original text to isolate the task name.
            // We map the match back onto the *original* text using its matched substring.
            const taskName = ChronoParser.cleanTaskName(text, result.text);

            return {
                taskName,
                dateStr,
                timeStr: timeStr || '09:00', // default to a sensible time if only a date was detected
                matchedText: result.text,
                hasDate: !!hasDate,
                hasTime: !!hasTime
            };
        },

        cleanTaskName(originalText, matchedPhrase) {
            let name = originalText;

            if (matchedPhrase) {
                // Case-insensitive removal of the matched date/time phrase (and its "after"/"in" variants).
                const escaped = matchedPhrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                const re = new RegExp(escaped, 'i');
                name = name.replace(re, '');
                // Also strip normalized variants in case "after" was rewritten to "in".
                name = name.replace(/\bafter\s+\d+\s*(hour|hours|hr|hrs|minute|minutes|min|mins)\b/gi, '');
            }

            // Strip common leading/trailing connective words left behind.
            name = name
                .replace(/\b(remind me to|reminder to|remind me|note to self|note)\b/gi, '')
                .replace(/^\s*(to|at|on|by|in|for)\s+/i, '')
                .replace(/\s+(at|on|by|in|for)\s*$/i, '')
                .replace(/\s{2,}/g, ' ')
                .trim()
                .replace(/^[-,.\s]+|[-,.\s]+$/g, '');

            if (!name) name = 'Wake up';
            // Capitalize first letter.
            return name.charAt(0).toUpperCase() + name.slice(1);
        }
    };

    /* ======================================================================
       4. SPEECH MODULE (recognition + synthesis)
       ====================================================================== */
    const Speech = {
        recognition: null,
        listening: false,

        initRecognition() {
            const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
            if (!SR) {
                console.warn('Aura: SpeechRecognition not supported in this browser.');
                return null;
            }
            const rec = new SR();
            rec.lang = 'en-US';
            rec.continuous = false;
            rec.interimResults = true;
            rec.maxAlternatives = 1;
            return rec;
        },

        start(onResult, onEnd) {
            if (!('SpeechRecognition' in window) && !('webkitSpeechRecognition' in window)) {
                UI.toast('Voice input is not supported in this browser.', 'error', 'fa-solid fa-microphone-slash');
                return;
            }
            if (Speech.listening) return;

            Speech.recognition = Speech.initRecognition();
            if (!Speech.recognition) return;

            Speech.listening = true;
            UI.setListeningUI(true);

            Speech.recognition.onresult = (event) => {
                let transcript = '';
                for (let i = 0; i < event.results.length; i++) {
                    transcript += event.results[i][0].transcript;
                }
                onResult(transcript);
            };

            Speech.recognition.onerror = (event) => {
                console.warn('Aura: speech recognition error', event.error);
                if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
                    UI.toast('Microphone access was denied.', 'error', 'fa-solid fa-microphone-slash');
                }
            };

            Speech.recognition.onend = () => {
                Speech.listening = false;
                UI.setListeningUI(false);
                if (onEnd) onEnd();
            };

            try { Speech.recognition.start(); }
            catch (err) { console.error('Aura: could not start recognition', err); }
        },

        stop() {
            if (Speech.recognition && Speech.listening) {
                Speech.recognition.stop();
            }
        },

        speak(text) {
            if (!('speechSynthesis' in window)) return;
            try {
                window.speechSynthesis.cancel();
                const utter = new SpeechSynthesisUtterance(text);
                utter.rate = 1;
                utter.pitch = 1;
                utter.volume = 1;
                window.speechSynthesis.speak(utter);
            } catch (err) {
                console.error('Aura: speech synthesis failed', err);
            }
        }
    };

    /* ======================================================================
       5. TASKS MODULE (state + CRUD)
       ====================================================================== */
    const Tasks = {
        list: [],

        init() { Tasks.list = Storage.loadTasks(); },

        add({ name, dateStr, timeStr, category, priority, alarmEnabled }) {
            const task = {
                id: Utils.uid(),
                name,
                date: dateStr || null,
                time: timeStr || null,
                category,
                priority,
                alarmEnabled: !!alarmEnabled && !!dateStr,
                completed: false,
                triggered: false,
                order: Tasks.list.length,
                createdAt: Date.now()
            };
            Tasks.list.unshift(task);
            Tasks.persist();
            return task;
        },

        update(id, patch) {
            const task = Tasks.list.find(t => t.id === id);
            if (!task) return null;
            Object.assign(task, patch);
            if (!task.date) task.alarmEnabled = false;
            // Allow the reminder to fire again if the date/time was changed.
            if ('date' in patch || 'time' in patch) task.triggered = false;
            Tasks.persist();
            return task;
        },

        remove(id) {
            Tasks.list = Tasks.list.filter(t => t.id !== id);
            Tasks.persist();
        },

        toggleComplete(id) {
            const task = Tasks.list.find(t => t.id === id);
            if (!task) return null;
            task.completed = !task.completed;
            Tasks.persist();
            return task;
        },

        reorder(fromId, toId) {
            const fromIdx = Tasks.list.findIndex(t => t.id === fromId);
            const toIdx = Tasks.list.findIndex(t => t.id === toId);
            if (fromIdx === -1 || toIdx === -1) return;
            const [moved] = Tasks.list.splice(fromIdx, 1);
            Tasks.list.splice(toIdx, 0, moved);
            Tasks.persist();
        },

        persist() { Storage.saveTasks(Tasks.list); },

        stats() {
            const total = Tasks.list.length;
            const completed = Tasks.list.filter(t => t.completed).length;
            const pending = total - completed;
            const today = Tasks.list.filter(t => Utils.isToday(t.date)).length;
            return { total, completed, pending, today };
        }
    };

    /* ======================================================================
       6. UI / RENDERING MODULE
       ====================================================================== */
    const UI = {
        state: {
            filter: 'all',
            search: '',
            calendarDate: new Date()
        },

        els: {},

        cacheEls() {
            UI.els = {
                taskInput: document.getElementById('taskInput'),
                micBtn: document.getElementById('micBtn'),
                addTaskBtn: document.getElementById('addTaskBtn'),
                parsePreview: document.getElementById('parsePreview'),
                previewTask: document.getElementById('previewTask'),
                previewDate: document.getElementById('previewDate'),
                previewTime: document.getElementById('previewTime'),
                categorySelect: document.getElementById('categorySelect'),
                prioritySelect: document.getElementById('prioritySelect'),
                alarmToggle: document.getElementById('alarmToggle'),
                searchInput: document.getElementById('searchInput'),
                clearSearch: document.getElementById('clearSearch'),
                filterPills: document.getElementById('filterPills'),
                taskGrid: document.getElementById('taskGrid'),
                emptyState: document.getElementById('emptyState'),
                statTotal: document.getElementById('statTotal'),
                statPending: document.getElementById('statPending'),
                statCompleted: document.getElementById('statCompleted'),
                statToday: document.getElementById('statToday'),
                themeToggle: document.getElementById('themeToggle'),
                toastStack: document.getElementById('toastStack'),
                alarmAudio: document.getElementById('alarmAudio'),
                aiAssistant: document.getElementById('aiAssistant'),
                assistantCaption: document.getElementById('assistantCaption'),
                editModalOverlay: document.getElementById('editModalOverlay'),
                editTaskName: document.getElementById('editTaskName'),
                editTaskDate: document.getElementById('editTaskDate'),
                editTaskTime: document.getElementById('editTaskTime'),
                editTaskCategory: document.getElementById('editTaskCategory'),
                editTaskPriority: document.getElementById('editTaskPriority'),
                editTaskAlarm: document.getElementById('editTaskAlarm'),
                saveEditBtn: document.getElementById('saveEditBtn'),
                cancelEditBtn: document.getElementById('cancelEditBtn'),
                closeEditModal: document.getElementById('closeEditModal'),
                shortcutsModalOverlay: document.getElementById('shortcutsModalOverlay'),
                shortcutsBtn: document.getElementById('shortcutsBtn'),
                closeShortcutsModal: document.getElementById('closeShortcutsModal'),
                exportBtn: document.getElementById('exportBtn'),
                importBtn: document.getElementById('importBtn'),
                importInput: document.getElementById('importInput'),
                calendarViewBtn: document.getElementById('calendarViewBtn'),
                calendarView: document.getElementById('calendarView'),
                calendarGrid: document.getElementById('calendarGrid'),
                calMonthLabel: document.getElementById('calMonthLabel'),
                calPrev: document.getElementById('calPrev'),
                calNext: document.getElementById('calNext'),
                calCloseBtn: document.getElementById('calCloseBtn'),
                taskSection: document.querySelector('.task-section'),
                controlsBar: document.querySelector('.controls-bar')
            };
        },

        /* ---------- Toasts ---------- */
        toast(message, type = 'info', icon = 'fa-solid fa-circle-info') {
            const el = document.createElement('div');
            el.className = `toast glass ${type}`;
            el.innerHTML = `<i class="${icon}"></i><span>${Utils.escapeHtml(message)}</span>`;
            UI.els.toastStack.appendChild(el);
            setTimeout(() => {
                el.classList.add('leaving');
                setTimeout(() => el.remove(), 280);
            }, 3600);
        },

        /* ---------- Assistant caption bubble ---------- */
        showAssistantCaption(text) {
            const bubble = UI.els.assistantCaption;
            bubble.textContent = text;
            bubble.hidden = false;
            bubble.classList.add('glass');
            clearTimeout(UI._captionTimer);
            UI._captionTimer = setTimeout(() => { bubble.hidden = true; }, 3800);
        },

        /* ---------- Mic listening visuals ---------- */
        setListeningUI(isListening) {
            UI.els.micBtn.classList.toggle('listening', isListening);
            UI.els.micBtn.setAttribute('aria-label', isListening ? 'Stop voice input' : 'Start voice input');
            if (isListening) UI.showAssistantCaption('Listening…');
        },

        /* ---------- Live parse preview while typing ---------- */
        updatePreview() {
            const raw = UI.els.taskInput.value.trim();
            if (!raw) {
                UI.els.parsePreview.hidden = true;
                return;
            }
            const parsed = ChronoParser.parse(raw);
            UI.els.parsePreview.hidden = false;
            UI.els.previewTask.textContent = parsed.taskName || '—';
            UI.els.previewDate.textContent = parsed.dateStr ? Utils.formatDateHuman(parsed.dateStr) : 'Not set';
            UI.els.previewTime.textContent = parsed.hasTime ? Utils.formatTimeHuman(parsed.timeStr) : (parsed.dateStr ? Utils.formatTimeHuman(parsed.timeStr) + ' (default)' : 'Not set');
        },

        /* ---------- Filtering + search ---------- */
        getVisibleTasks() {
            let items = [...Tasks.list];

            if (UI.state.search) {
                const q = UI.state.search.toLowerCase();
                items = items.filter(t =>
                    t.name.toLowerCase().includes(q) ||
                    t.category.toLowerCase().includes(q) ||
                    t.priority.toLowerCase().includes(q)
                );
            }

            switch (UI.state.filter) {
                case 'pending': items = items.filter(t => !t.completed); break;
                case 'completed': items = items.filter(t => t.completed); break;
                case 'today': items = items.filter(t => Utils.isToday(t.date)); break;
                case 'upcoming': items = items.filter(t => Utils.isUpcoming(t.date)); break;
                default: break;
            }
            return items;
        },

        /* ---------- Task card template ---------- */
        taskCardHTML(task) {
            const priorityBadge = `<span class="badge badge-priority-${task.priority}">${task.priority}</span>`;
            const categoryBadge = `<span class="badge badge-category"><i class="fa-solid fa-tag"></i> ${Utils.escapeHtml(task.category)}</span>`;
            const alarmBadge = task.alarmEnabled ? `<span class="badge badge-alarm"><i class="fa-solid fa-bell"></i> Alarm</span>` : '';
            const statusClass = task.completed ? 'completed' : 'pending';
            const statusLabel = task.completed ? 'Completed' : 'Pending';

            return `
      <article class="task-card ${task.completed ? 'completed' : ''}" data-id="${task.id}" draggable="true">
        <div class="task-card-top">
          <div class="task-badges">${priorityBadge}${categoryBadge}${alarmBadge}</div>
          <i class="fa-solid fa-grip-lines drag-handle" title="Drag to reorder"></i>
        </div>
        <h3 class="task-name">${Utils.escapeHtml(task.name)}</h3>
        <div class="task-meta">
          <span><i class="fa-solid fa-calendar"></i>${Utils.formatDateHuman(task.date)}</span>
          <span><i class="fa-solid fa-clock"></i>${Utils.formatTimeHuman(task.time)}</span>
        </div>
        <span class="task-status ${statusClass}"><i class="fa-solid fa-circle"></i>${statusLabel}</span>
        <div class="task-actions">
          <button class="btn-complete" data-action="complete" title="Mark complete"><i class="fa-solid ${task.completed ? 'fa-rotate-left' : 'fa-check'}"></i>${task.completed ? 'Undo' : 'Done'}</button>
          <button class="btn-edit" data-action="edit" title="Edit task"><i class="fa-solid fa-pen"></i>Edit</button>
          <button class="btn-delete" data-action="delete" title="Delete task"><i class="fa-solid fa-trash"></i>Delete</button>
        </div>
      </article>`;
        },

        renderTasks() {
            const items = UI.getVisibleTasks();
            UI.els.taskGrid.innerHTML = items.map(UI.taskCardHTML).join('');
            UI.els.emptyState.hidden = items.length > 0;
            DragDrop.attach();
        },

        renderStats() {
            const s = Tasks.stats();
            UI.els.statTotal.textContent = s.total;
            UI.els.statPending.textContent = s.pending;
            UI.els.statCompleted.textContent = s.completed;
            UI.els.statToday.textContent = s.today;
        },

        renderAll() {
            UI.renderTasks();
            UI.renderStats();
            if (!UI.els.calendarView.hidden) Calendar.render();
        },

        /* ---------- Ripple effect ---------- */
        attachRipple() {
            document.querySelectorAll('.ripple-btn').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    const rect = btn.getBoundingClientRect();
                    const ripple = document.createElement('span');
                    const size = Math.max(rect.width, rect.height);
                    ripple.className = 'ripple';
                    ripple.style.width = ripple.style.height = size + 'px';
                    ripple.style.left = (e.clientX - rect.left - size / 2) + 'px';
                    ripple.style.top = (e.clientY - rect.top - size / 2) + 'px';
                    btn.appendChild(ripple);
                    setTimeout(() => ripple.remove(), 650);
                });
            });
        }
    };

    /* ======================================================================
       7. DRAG & DROP REORDERING
       ====================================================================== */
    const DragDrop = {
        draggedId: null,

        attach() {
            const cards = UI.els.taskGrid.querySelectorAll('.task-card');
            cards.forEach(card => {
                card.addEventListener('dragstart', DragDrop.onDragStart);
                card.addEventListener('dragover', DragDrop.onDragOver);
                card.addEventListener('drop', DragDrop.onDrop);
                card.addEventListener('dragend', DragDrop.onDragEnd);
            });
        },

        onDragStart(e) {
            DragDrop.draggedId = this.dataset.id;
            this.classList.add('dragging');
            e.dataTransfer.effectAllowed = 'move';
        },

        onDragOver(e) { e.preventDefault(); },

        onDrop(e) {
            e.preventDefault();
            const targetId = this.dataset.id;
            if (DragDrop.draggedId && DragDrop.draggedId !== targetId) {
                Tasks.reorder(DragDrop.draggedId, targetId);
                UI.renderAll();
            }
        },

        onDragEnd() {
            this.classList.remove('dragging');
            DragDrop.draggedId = null;
        }
    };

    /* ======================================================================
       8. REMINDERS (checked every second)
       ====================================================================== */
    const Reminders = {
        start() {
            setInterval(Reminders.check, 1000);
        },

        check() {
            const now = new Date();
            Tasks.list.forEach(task => {
                if (task.completed || task.triggered || !task.alarmEnabled || !task.date) return;
                const due = Utils.toDateTime(task.date, task.time || '00:00');
                if (!due) return;
                if (now.getTime() >= due.getTime()) {
                    Reminders.trigger(task);
                }
            });
        },

        trigger(task) {
            task.triggered = true;
            Tasks.persist();

            // 1. Audio alarm
            try {
                UI.els.alarmAudio.currentTime = 0;
                UI.els.alarmAudio.play().catch(() => { });
            } catch (err) { /* autoplay may be blocked until first user interaction */ }

            // 2. Browser notification
            if ('Notification' in window && Notification.permission === 'granted') {
                try {
                    new Notification('⏰ Aura Reminder', {
                        body: `It's time to: ${task.name}`,
                        icon: 'https://cdn-icons-png.flaticon.com/512/906/906334.png',
                        tag: task.id
                    });
                } catch (err) { console.warn('Aura: notification failed', err); }
            }

            // 3. Spoken reminder
            Speech.speak(`Reminder. It is time to ${task.name}.`);

            // 4. In-app toast + assistant caption + flash animation
            UI.toast(`Reminder: ${task.name}`, 'reminder', 'fa-solid fa-bell');
            UI.showAssistantCaption(`⏰ Time to ${task.name}!`);

            const card = UI.els.taskGrid.querySelector(`.task-card[data-id="${task.id}"]`);
            if (card) card.classList.add('due-flash');

            UI.renderAll();
        },

        requestPermission() {
            if ('Notification' in window && Notification.permission === 'default') {
                Notification.requestPermission();
            }
        }
    };

    /* ======================================================================
       9. CALENDAR VIEW
       ====================================================================== */
    const Calendar = {
        render() {
            const date = UI.state.calendarDate;
            const year = date.getFullYear();
            const month = date.getMonth();

            UI.els.calMonthLabel.textContent = date.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

            const firstDay = new Date(year, month, 1);
            const startOffset = firstDay.getDay();
            const daysInMonth = new Date(year, month + 1, 0).getDate();
            const today = new Date();

            const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
            let html = dow.map(d => `<div class="cal-dow">${d}</div>`).join('');

            for (let i = 0; i < startOffset; i++) html += `<div class="cal-cell empty"></div>`;

            for (let day = 1; day <= daysInMonth; day++) {
                const pad = n => String(n).padStart(2, '0');
                const cellDateStr = `${year}-${pad(month + 1)}-${pad(day)}`;
                const isToday = today.getFullYear() === year && today.getMonth() === month && today.getDate() === day;
                const dayTasks = Tasks.list.filter(t => t.date === cellDateStr);

                const labels = dayTasks.slice(0, 2).map(t =>
                    `<span class="cal-task-label"><span class="cal-dot"></span>${Utils.escapeHtml(t.name)}</span>`
                ).join('');
                const more = dayTasks.length > 2 ? `<span class="cal-task-label">+${dayTasks.length - 2} more</span>` : '';

                html += `<div class="cal-cell ${isToday ? 'today' : ''}">
          <span class="cal-date">${day}</span>${labels}${more}
        </div>`;
            }

            UI.els.calendarGrid.innerHTML = html;
        },

        changeMonth(delta) {
            UI.state.calendarDate.setMonth(UI.state.calendarDate.getMonth() + delta);
            Calendar.render();
        }
    };

    /* ======================================================================
       10. CONFETTI (lightweight canvas particle burst)
       ====================================================================== */
    const Confetti = {
        canvas: null, ctx: null, particles: [], running: false,

        init() {
            Confetti.canvas = document.getElementById('confettiCanvas');
            Confetti.ctx = Confetti.canvas.getContext('2d');
            Confetti.resize();
            window.addEventListener('resize', Confetti.resize);
        },

        resize() {
            Confetti.canvas.width = window.innerWidth;
            Confetti.canvas.height = window.innerHeight;
        },

        burst(originX, originY) {
            const colors = ['#7C5CFF', '#22D3EE', '#FF6B9D', '#FFB454', '#3DDC97'];
            for (let i = 0; i < 70; i++) {
                Confetti.particles.push({
                    x: originX, y: originY,
                    vx: (Math.random() - 0.5) * 10,
                    vy: Math.random() * -10 - 4,
                    size: Math.random() * 6 + 3,
                    color: colors[Math.floor(Math.random() * colors.length)],
                    rotation: Math.random() * 360,
                    rotSpeed: (Math.random() - 0.5) * 12,
                    gravity: 0.32,
                    life: 100
                });
            }
            if (!Confetti.running) Confetti.loop();
        },

        loop() {
            Confetti.running = true;
            Confetti.ctx.clearRect(0, 0, Confetti.canvas.width, Confetti.canvas.height);

            Confetti.particles.forEach(p => {
                p.vy += p.gravity;
                p.x += p.vx;
                p.y += p.vy;
                p.rotation += p.rotSpeed;
                p.life -= 1.6;

                Confetti.ctx.save();
                Confetti.ctx.translate(p.x, p.y);
                Confetti.ctx.rotate(p.rotation * Math.PI / 180);
                Confetti.ctx.globalAlpha = Math.max(p.life / 100, 0);
                Confetti.ctx.fillStyle = p.color;
                Confetti.ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size);
                Confetti.ctx.restore();
            });

            Confetti.particles = Confetti.particles.filter(p => p.life > 0 && p.y < Confetti.canvas.height + 40);

            if (Confetti.particles.length) {
                requestAnimationFrame(Confetti.loop);
            } else {
                Confetti.running = false;
                Confetti.ctx.clearRect(0, 0, Confetti.canvas.width, Confetti.canvas.height);
            }
        }
    };

    /* ======================================================================
       11. TASK CREATION FLOW
       ====================================================================== */
    const Composer = {
        submit() {
            const raw = UI.els.taskInput.value.trim();
            if (!raw) {
                UI.toast('Type or say a task first.', 'error', 'fa-solid fa-triangle-exclamation');
                return;
            }

            const parsed = ChronoParser.parse(raw);
            const alarmRequested = UI.els.alarmToggle.checked;

            if (alarmRequested && !parsed.dateStr) {
                UI.toast('No date or time detected — please include one, e.g. "tomorrow at 6 PM".', 'error', 'fa-solid fa-calendar-xmark');
                return;
            }

            const task = Tasks.add({
                name: parsed.taskName,
                dateStr: parsed.dateStr,
                timeStr: parsed.dateStr ? parsed.timeStr : null,
                category: UI.els.categorySelect.value,
                priority: UI.els.prioritySelect.value,
                alarmEnabled: alarmRequested
            });

            UI.els.taskInput.value = '';
            UI.els.parsePreview.hidden = true;
            UI.renderAll();

            UI.toast('Task added successfully.', 'success', 'fa-solid fa-check');
            Speech.speak('Task added successfully.');
            UI.showAssistantCaption(`Got it — "${task.name}" is on your list.`);
        }
    };

    /* ======================================================================
       12. EDIT MODAL
       ====================================================================== */
    const EditModal = {
        currentId: null,

        open(id) {
            const task = Tasks.list.find(t => t.id === id);
            if (!task) return;
            EditModal.currentId = id;
            UI.els.editTaskName.value = task.name;
            UI.els.editTaskDate.value = task.date || '';
            UI.els.editTaskTime.value = task.time || '';
            UI.els.editTaskCategory.value = task.category;
            UI.els.editTaskPriority.value = task.priority;
            UI.els.editTaskAlarm.checked = task.alarmEnabled;
            UI.els.editModalOverlay.hidden = false;
        },

        close() {
            UI.els.editModalOverlay.hidden = true;
            EditModal.currentId = null;
        },

        save() {
            if (!EditModal.currentId) return;
            const name = UI.els.editTaskName.value.trim();
            if (!name) {
                UI.toast('Task name cannot be empty.', 'error', 'fa-solid fa-triangle-exclamation');
                return;
            }
            Tasks.update(EditModal.currentId, {
                name,
                date: UI.els.editTaskDate.value || null,
                time: UI.els.editTaskTime.value || null,
                category: UI.els.editTaskCategory.value,
                priority: UI.els.editTaskPriority.value,
                alarmEnabled: UI.els.editTaskAlarm.checked && !!UI.els.editTaskDate.value
            });
            EditModal.close();
            UI.renderAll();
            UI.toast('Task updated.', 'success', 'fa-solid fa-pen');
        }
    };

    /* ======================================================================
       13. EXPORT / IMPORT
       ====================================================================== */
    const DataIO = {
        exportJSON() {
            const blob = new Blob([JSON.stringify(Tasks.list, null, 2)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `aura-tasks-${new Date().toISOString().slice(0, 10)}.json`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            URL.revokeObjectURL(url);
            UI.toast('Tasks exported.', 'success', 'fa-solid fa-file-export');
        },

        importJSON(file) {
            const reader = new FileReader();
            reader.onload = (e) => {
                try {
                    const data = JSON.parse(e.target.result);
                    if (!Array.isArray(data)) throw new Error('Invalid file format');
                    const validated = data.filter(t => t && t.name).map(t => ({
                        id: t.id || Utils.uid(),
                        name: String(t.name),
                        date: t.date || null,
                        time: t.time || null,
                        category: t.category || 'Other',
                        priority: t.priority || 'Medium',
                        alarmEnabled: !!t.alarmEnabled,
                        completed: !!t.completed,
                        triggered: !!t.triggered,
                        order: t.order || 0,
                        createdAt: t.createdAt || Date.now()
                    }));
                    Tasks.list = [...validated, ...Tasks.list];
                    Tasks.persist();
                    UI.renderAll();
                    UI.toast(`Imported ${validated.length} tasks.`, 'success', 'fa-solid fa-file-import');
                } catch (err) {
                    console.error('Aura: import failed', err);
                    UI.toast('That file could not be imported.', 'error', 'fa-solid fa-triangle-exclamation');
                }
            };
            reader.readAsText(file);
        }
    };

    /* ======================================================================
       14. THEME
       ====================================================================== */
    const Theme = {
        apply(theme) {
            document.documentElement.setAttribute('data-theme', theme);
            UI.els.themeToggle.innerHTML = theme === 'light'
                ? '<i class="fa-solid fa-sun"></i>'
                : '<i class="fa-solid fa-moon"></i>';
            Storage.saveTheme(theme);
        },
        toggle() {
            const current = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
            Theme.apply(current);
        }
    };

    /* ======================================================================
       15. EVENT WIRING
       ====================================================================== */
    function wireEvents() {
        // Composer
        UI.els.addTaskBtn.addEventListener('click', Composer.submit);
        UI.els.taskInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') Composer.submit();
        });
        UI.els.taskInput.addEventListener('input', Utils.debounce(UI.updatePreview, 200));

        // Mic button
        UI.els.micBtn.addEventListener('click', () => {
            if (Speech.listening) { Speech.stop(); return; }
            Speech.start(
                (transcript) => {
                    UI.els.taskInput.value = transcript;
                    UI.updatePreview();
                },
                () => {
                    if (UI.els.taskInput.value.trim()) UI.showAssistantCaption('Got it! Review and hit Add Task.');
                }
            );
        });

        // Floating assistant also triggers voice input
        UI.els.aiAssistant.addEventListener('click', () => {
            UI.els.micBtn.click();
            UI.els.taskInput.focus();
        });

        // Search
        UI.els.searchInput.addEventListener('input', Utils.debounce(() => {
            UI.state.search = UI.els.searchInput.value.trim();
            UI.els.clearSearch.hidden = !UI.state.search;
            UI.renderTasks();
        }, 150));
        UI.els.clearSearch.addEventListener('click', () => {
            UI.els.searchInput.value = '';
            UI.state.search = '';
            UI.els.clearSearch.hidden = true;
            UI.renderTasks();
        });

        // Filters
        UI.els.filterPills.addEventListener('click', (e) => {
            const btn = e.target.closest('.pill');
            if (!btn) return;
            UI.els.filterPills.querySelectorAll('.pill').forEach(p => p.classList.remove('active'));
            btn.classList.add('active');
            UI.state.filter = btn.dataset.filter;
            UI.renderTasks();
        });

        // Task grid actions (event delegation)
        UI.els.taskGrid.addEventListener('click', (e) => {
            const actionBtn = e.target.closest('[data-action]');
            if (!actionBtn) return;
            const card = e.target.closest('.task-card');
            const id = card.dataset.id;
            const action = actionBtn.dataset.action;

            if (action === 'complete') {
                const task = Tasks.toggleComplete(id);
                if (task && task.completed) {
                    const rect = card.getBoundingClientRect();
                    Confetti.burst(rect.left + rect.width / 2, rect.top + rect.height / 2);
                    UI.toast('Nicely done!', 'success', 'fa-solid fa-champagne-glasses');
                }
                UI.renderAll();
            }
            if (action === 'edit') {
                EditModal.open(id);
            }
            if (action === 'delete') {
                card.classList.add('removing');
                setTimeout(() => { Tasks.remove(id); UI.renderAll(); }, 300);
            }
        });

        // Edit modal
        UI.els.saveEditBtn.addEventListener('click', EditModal.save);
        UI.els.cancelEditBtn.addEventListener('click', EditModal.close);
        UI.els.closeEditModal.addEventListener('click', EditModal.close);
        UI.els.editModalOverlay.addEventListener('click', (e) => { if (e.target === UI.els.editModalOverlay) EditModal.close(); });

        // Shortcuts modal
        UI.els.shortcutsBtn.addEventListener('click', () => UI.els.shortcutsModalOverlay.hidden = false);
        UI.els.closeShortcutsModal.addEventListener('click', () => UI.els.shortcutsModalOverlay.hidden = true);
        UI.els.shortcutsModalOverlay.addEventListener('click', (e) => { if (e.target === UI.els.shortcutsModalOverlay) UI.els.shortcutsModalOverlay.hidden = true; });

        // Theme
        UI.els.themeToggle.addEventListener('click', Theme.toggle);

        // Export / Import
        UI.els.exportBtn.addEventListener('click', DataIO.exportJSON);
        UI.els.importBtn.addEventListener('click', () => UI.els.importInput.click());
        UI.els.importInput.addEventListener('change', (e) => {
            if (e.target.files[0]) DataIO.importJSON(e.target.files[0]);
            e.target.value = '';
        });

        // Calendar view
        UI.els.calendarViewBtn.addEventListener('click', () => {
            const willShow = UI.els.calendarView.hidden;
            UI.els.calendarView.hidden = !willShow;
            UI.els.taskSection.hidden = willShow;
            UI.els.controlsBar.hidden = willShow;
            if (willShow) Calendar.render();
        });
        UI.els.calCloseBtn.addEventListener('click', () => {
            UI.els.calendarView.hidden = true;
            UI.els.taskSection.hidden = false;
            UI.els.controlsBar.hidden = false;
        });
        UI.els.calPrev.addEventListener('click', () => Calendar.changeMonth(-1));
        UI.els.calNext.addEventListener('click', () => Calendar.changeMonth(1));

        // Keyboard shortcuts
        document.addEventListener('keydown', (e) => {
            const ctrl = e.ctrlKey || e.metaKey;
            if (ctrl && e.code === 'Space') { e.preventDefault(); UI.els.micBtn.click(); }
            else if (ctrl && e.key.toLowerCase() === 'n') { e.preventDefault(); UI.els.taskInput.focus(); }
            else if (ctrl && e.key.toLowerCase() === 'k') { e.preventDefault(); UI.els.searchInput.focus(); }
            else if (ctrl && e.key.toLowerCase() === 'e') { e.preventDefault(); DataIO.exportJSON(); }
            else if (ctrl && e.key.toLowerCase() === 'i') { e.preventDefault(); UI.els.importInput.click(); }
            else if (ctrl && e.key.toLowerCase() === 'd') { e.preventDefault(); Theme.toggle(); }
            else if (e.key === 'Escape') {
                UI.els.editModalOverlay.hidden = true;
                UI.els.shortcutsModalOverlay.hidden = true;
            }
        });
    }

    /* ======================================================================
       16. BOOTSTRAP
       ====================================================================== */
    function init() {
        UI.cacheEls();
        Theme.apply(Storage.loadTheme());
        Tasks.init();
        Confetti.init();
        wireEvents();
        UI.attachRipple();
        UI.renderAll();
        Reminders.start();
        Reminders.requestPermission();

        // chrono-node loads from a CDN as an ES module; if the network blocked it
        // (offline, firewall, ad-blocker) every date/time would silently come back
        // empty, so tell the user plainly instead of leaving them guessing why
        // "tomorrow at 6pm" isn't being detected.
        setTimeout(() => {
            if (!window.chrono) {
                UI.toast('Date parsing failed to load — the assets/vendor/chrono.bundle.js file may be missing. You can still add tasks and set dates manually via Edit.', 'error', 'fa-solid fa-triangle-exclamation');
            }
        }, 1200);

        // Hide the loading screen once everything is ready.
        setTimeout(() => {
            const loader = document.getElementById('loadingScreen');
            loader.classList.add('hide');
            setTimeout(() => loader.remove(), 650);
        }, 700);
    }

    document.addEventListener('DOMContentLoaded', init);
})();