// Интерфейс трекера дел. Логика хранения — в core.js, GitHub — в github.js.

import {
  WEEKDAYS, MONTHS_NOM, REPORT_HEADER,
  pad, uid, localDateStr, weekdayIndex, addDaysStr, daysInMonth,
  formatDateHuman, formatDateShort, formatTimeLocal, formatDuration, formatClock,
  pluralRu, normalizeData, mergeData, contentKey, emptyData,
  getTask, activeSteps, markId, findMark, getOccurrenceStatus, itemStatus, stepStatus,
  matchesRepeat, occurrencesForDate, overdueOccurrences, itemTypicalMs,
  scheduleSummary, nextDateForRepeat, buildReportText
} from './core.js';
import { REPO, pullRemote, pushRemote, OAUTH_CLIENT_ID, oauthStartDevice, oauthPollToken } from './github.js';

const DATA_KEY = 'tt.data.v2';
const TOKEN_KEY = 'tt.token.v2';
const LAST_SYNC_KEY = 'tt.lastSync.v2';
const CLIENT_KEY = 'tt.oauth.clientId.v1';

const ICONS = {
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.2v13.6L19 12z" fill="currentColor" stroke="none"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="5" width="3.4" height="14" rx="1.3" fill="currentColor" stroke="none"/><rect x="13.6" y="5" width="3.4" height="14" rx="1.3" fill="currentColor" stroke="none"/></svg>',
  stop: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="6.5" width="11" height="11" rx="2.2" fill="currentColor" stroke="none"/></svg>',
  check: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.2 4.2L19 7"/></svg>',
  minus: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 12h12"/></svg>',
  chevronRight: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>',
  chevronLeft: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
  chevronRightSmall: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>'
};

function $(sel, root = document) { return root.querySelector(sel); }
function $$(sel, root = document) { return Array.from(root.querySelectorAll(sel)); }

function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---------- состояние и хранение ----------

function loadLocalData() {
  try {
    const raw = localStorage.getItem(DATA_KEY);
    if (raw) return normalizeData(JSON.parse(raw));
  } catch (e) { /* ignore */ }
  return null;
}
function loadToken() {
  try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; }
}
function loadLastSync() {
  try { return Number(localStorage.getItem(LAST_SYNC_KEY) || 0); } catch (e) { return 0; }
}

let state = loadLocalData() || emptyData();
let token = loadToken();
let lastSync = loadLastSync();
let syncStatus = {
  state: token ? 'idle' : 'local',
  text: token
    ? (lastSync ? 'Синхронизировано ' + formatTimeLocal(lastSync) : 'Ожидает синхронизации')
    : 'GitHub не подключён — данные только на этом устройстве'
};

let activeTab = 'today';
let calMonth = localDateStr().slice(0, 7);
let selectedDate = localDateStr();
let statsPeriod = '7';
let statsDay = localDateStr();
let sheetState = null;

let syncing = false;
let syncAgain = false;
let pushTimer = null;

let oauthSession = null;
let oauthTimer = null;
let oauthPolling = false;

function saveLocal() {
  try { localStorage.setItem(DATA_KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
}
function persist() {
  state.updatedAt = Date.now();
  saveLocal();
  schedulePush();
}

// ---------- синхронизация ----------

function updateSyncLabel() {
  const el = document.getElementById('syncLabel');
  if (el) el.textContent = syncStatus.text;
}
function schedulePush() {
  if (!token) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => { syncNow(false); }, 900);
}
async function syncNow(showToast) {
  if (!token) {
    if (showToast) toast('Сначала укажи GitHub token в настройках');
    return;
  }
  if (syncing) { syncAgain = true; return; }
  syncing = true;
  syncStatus = { state: 'saving', text: 'Сохранение…' };
  updateSyncLabel();
  try {
    const res = await pushRemote({ token, data: state });
    if (res.changed || contentKey(res.merged) !== contentKey(state)) {
      state = res.merged;
      saveLocal();
      render();
    }
    lastSync = Date.now();
    try { localStorage.setItem(LAST_SYNC_KEY, String(lastSync)); } catch (e) { /* ignore */ }
    syncStatus = { state: 'ok', text: 'Синхронизировано ' + formatTimeLocal(lastSync) };
    if (showToast) toast('Синхронизировано');
  } catch (e) {
    syncStatus = { state: 'error', text: 'Ошибка: ' + (e && e.message ? e.message : 'нет связи') };
    if (showToast) toast('Не удалось синхронизировать');
  } finally {
    syncing = false;
    updateSyncLabel();
    if (sheetState && sheetState.type === 'settings') renderSheet();
    if (syncAgain) { syncAgain = false; schedulePush(); }
  }
}
async function bootstrapSync() {
  if (token) { await syncNow(false); return; }
  try {
    const res = await pullRemote({});
    if (res.data) {
      const merged = mergeData(res.data, state);
      if (contentKey(merged) !== contentKey(state)) {
        state = merged;
        saveLocal();
        render();
      }
    }
  } catch (e) { /* нет сети — работаем локально */ }
}

// ---------- таймеры и операции ----------

function activeTimer(taskId, stepId) {
  const sid = stepId || null;
  return state.timers.find((t) => !t.deleted && t.taskId === taskId && (t.stepId || null) === sid) || null;
}
function timerElapsed(t, now = Date.now()) {
  return (t.accumulated || 0) + (t.startedAt ? now - t.startedAt : 0);
}
function logsForOccurrenceMs(taskId, stepId, occDate) {
  if (!occDate) return 0;
  const sid = stepId || null;
  return state.logs.reduce((sum, l) => (l.taskId === taskId && (l.stepId || null) === sid && l.date === occDate) ? sum + l.duration : sum, 0);
}
function logsForTaskMs(taskId) {
  return state.logs.reduce((sum, l) => (l.taskId === taskId) ? sum + l.duration : sum, 0);
}
function upsertMark(taskId, stepId, date, status, source) {
  const id = markId(taskId, stepId, date);
  const now = Date.now();
  let m = state.marks.find((x) => x.id === id);
  if (!m) {
    m = { id, taskId, stepId: stepId || null, date, status, source, createdAt: now, updatedAt: now, deleted: false };
    state.marks.push(m);
  } else {
    m.taskId = taskId; m.stepId = stepId || null; m.date = date;
    m.status = status; m.source = source; m.updatedAt = now; m.deleted = false;
  }
  return m;
}
function removeMark(taskId, stepId, date) {
  const id = markId(taskId, stepId, date);
  const m = state.marks.find((x) => x.id === id);
  if (m && !m.deleted) { m.deleted = true; m.updatedAt = Date.now(); }
}
function setItemDoneFlag(task, step, done, now) {
  if (step) {
    step.done = done; step.doneAt = done ? now : null; step.doneDate = done ? localDateStr(now) : null; step.updatedAt = now;
  } else {
    task.done = done; task.doneAt = done ? now : null; task.doneDate = done ? localDateStr(now) : null; task.updatedAt = now;
  }
}
function startTimer(taskId, stepId, occDate) {
  const task = getTask(state, taskId);
  if (!task) return;
  const sid = stepId || null;
  const step = sid ? activeSteps(task).find((s) => s.id === sid) : null;
  if (sid && !step) return;
  if (!sid && activeSteps(task).length) return;
  if (activeTimer(taskId, sid)) return;
  const now = Date.now();
  const id = `${taskId}|${sid || ''}`;
  const rec = {
    id, taskId, stepId: sid, occDate: occDate || null,
    firstStartedAt: now, startedAt: now, accumulated: 0, updatedAt: now, deleted: false
  };
  const existing = state.timers.find((t) => t.id === id);
  if (existing) Object.assign(existing, rec); else state.timers.push(rec);
  commitAll();
}
function pauseTimer(timer) {
  if (!timer || !timer.startedAt) return;
  const now = Date.now();
  timer.accumulated = (timer.accumulated || 0) + (now - timer.startedAt);
  timer.startedAt = null;
  timer.updatedAt = now;
  commitAll();
}
function resumeTimer(timer) {
  if (!timer || timer.startedAt) return;
  timer.startedAt = Date.now();
  timer.updatedAt = Date.now();
  commitAll();
}
function finishTimer(timer, { markDone = true } = {}) {
  const now = Date.now();
  const duration = Math.max(1000, (timer.accumulated || 0) + (timer.startedAt ? now - timer.startedAt : 0));
  const startTs = timer.firstStartedAt || now;
  state.logs.push({
    id: uid(), taskId: timer.taskId, stepId: timer.stepId || null,
    date: localDateStr(startTs), start: startTs, end: now,
    startLocal: formatTimeLocal(startTs), endLocal: formatTimeLocal(now),
    duration, createdAt: now, updatedAt: now
  });
  if (markDone) {
    if (timer.occDate) {
      upsertMark(timer.taskId, timer.stepId, timer.occDate, 'done', 'timer');
    } else {
      const task = state.tasks.find((t) => t.id === timer.taskId);
      if (task) {
        if (timer.stepId) {
          const step = task.steps.find((s) => s.id === timer.stepId);
          if (step) setItemDoneFlag(task, step, true, now);
        } else {
          setItemDoneFlag(task, null, true, now);
        }
      }
    }
  }
  timer.deleted = true;
  timer.startedAt = null;
  timer.updatedAt = now;
  return duration;
}
function stopTimer(timer) {
  if (!timer) return;
  const dur = finishTimer(timer, { markDone: true });
  commitAll();
  toast('Записано: ' + formatDuration(dur));
}
function resetTimer(timer) {
  if (!timer) return;
  timer.deleted = true;
  timer.startedAt = null;
  timer.updatedAt = Date.now();
  commitAll();
  toast('Таймер сброшен');
}
function toggleItemDone(taskId, stepId, occDate) {
  const task = getTask(state, taskId);
  if (!task) return;
  const sid = stepId || null;
  const step = sid ? activeSteps(task).find((s) => s.id === sid) : null;
  if (sid && !step) return;
  const date = occDate || null;
  const status = itemStatus(state, task, step, date);
  const now = Date.now();
  if (status === 'done' || status === 'skipped') {
    if (date) removeMark(taskId, sid, date);
    else setItemDoneFlag(task, step, false, now);
    commitAll();
    return;
  }
  const timer = activeTimer(taskId, sid);
  if (timer) { stopTimer(timer); return; }
  if (date) upsertMark(taskId, sid, date, 'done', 'manual');
  else setItemDoneFlag(task, step, true, now);
  commitAll();
}
function skipItem(taskId, stepId, occDate) {
  if (!occDate) return;
  const task = getTask(state, taskId);
  if (!task) return;
  const now = Date.now();
  const timer = activeTimer(taskId, stepId || null);
  if (timer) { timer.deleted = true; timer.startedAt = null; timer.updatedAt = now; }
  upsertMark(taskId, stepId || null, occDate, 'skipped', 'manual');
  commitAll();
  toast('Отмечено как отменённое');
}

function commitMain() { persist(); render(); }
function commitAll() { persist(); render(); refreshSheet(); }

// ---------- отрисовка строк ----------

function miniBtn(icon, action, label, attrs, extraClass = '') {
  return `<button class="mini-btn${extraClass ? ' ' + extraClass : ''}" type="button" data-action="${action}" ${attrs} aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}">${ICONS[icon]}</button>`;
}

function renderOccRow(item, opts = {}) {
  const { status = null, readOnly = false, overdue = false, showDate = false, hideParent = false } = opts;
  const { task, step, taskId, stepId = null, occDate = null } = item;
  const title = step ? step.title : task.title;
  const sid = stepId || null;
  const date = occDate || null;
  const timer = activeTimer(taskId, sid);
  const isDone = status === 'done';
  const isSkipped = status === 'skipped';
  const attrs = `data-task-id="${escapeHtml(taskId)}" data-step-id="${escapeHtml(sid || '')}" data-date="${escapeHtml(date || '')}"`;
  const metas = [];
  if (overdue) metas.push(`<span class="meta-warn">просрочено · ${escapeHtml(formatDateShort(date))}</span>`);
  if (step && !hideParent) metas.push(`<span>${escapeHtml(task.title)}</span>`);
  if (showDate && date && !overdue) metas.push(`<span>${escapeHtml(formatDateShort(date))}</span>`);
  if (isDone) {
    const ms = logsForOccurrenceMs(taskId, sid, date);
    metas.push(`<span>${escapeHtml(ms > 0 ? formatDuration(ms) : 'выполнено')}</span>`);
    const avg = itemTypicalMs(state, taskId, sid);
    if (avg != null) metas.push(`<span>обычно ${escapeHtml(formatDuration(avg))}</span>`);
  } else if (isSkipped) {
    metas.push('<span>отменено</span>');
    const avg = itemTypicalMs(state, taskId, sid);
    if (avg != null) metas.push(`<span>обычно ${escapeHtml(formatDuration(avg))}</span>`);
  }
  let controls = '';
  const canPlay = !isDone && !isSkipped && !readOnly && (date == null || date <= localDateStr());
  if (canPlay) {
    if (timer) {
      const elapsed = timerElapsed(timer);
      controls += `<span class="timer-elapsed${timer.startedAt ? '' : ' paused'}" data-timer-elapsed="${escapeHtml(timer.id)}">${formatClock(elapsed)}</span>`;
      if (timer.startedAt) controls += miniBtn('pause', 'pause-timer', 'Пауза', attrs);
      else controls += miniBtn('play', 'resume-timer', 'Продолжить', attrs);
      controls += miniBtn('stop', 'stop-timer', 'Закончить', attrs, 'stop');
    } else {
      controls += miniBtn('play', 'start-timer', 'Запустить таймер', attrs);
    }
  }
  const checkLabel = isDone ? 'Снять отметку' : isSkipped ? 'Вернуть в список' : 'Отметить выполненным';
  const checkInner = isDone ? ICONS.check : isSkipped ? ICONS.minus : '';
  return `<div class="row${isDone ? ' done' : ''}${isSkipped ? ' skipped' : ''}" ${attrs}>
    <button class="check${isDone ? ' done' : ''}${isSkipped ? ' skipped' : ''}" type="button" data-action="toggle-done" ${attrs} ${readOnly ? 'disabled' : ''} aria-label="${checkLabel}">${checkInner}</button>
    <div class="row-main" data-action="open-detail" ${attrs}>
      <div class="row-title">${escapeHtml(title)}</div>
      ${metas.length ? `<div class="row-meta">${metas.join('')}</div>` : ''}
    </div>
    ${controls ? `<div class="row-controls">${controls}</div>` : ''}
  </div>`;
}

function progressRingSvg(pct) {
  const r = 9;
  const c = 2 * Math.PI * r;
  const filled = Math.max(0, Math.min(100, pct)) / 100 * c;
  return `<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
    <circle cx="12" cy="12" r="${r}" fill="none" stroke="var(--separator)" stroke-width="2"></circle>
    <circle cx="12" cy="12" r="${r}" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linecap="round" stroke-dasharray="${filled.toFixed(2)} ${c.toFixed(2)}" transform="rotate(-90 12 12)"></circle>
  </svg>`;
}

// ---------- отрисовка вкладок ----------

function renderTodayHtml() {
  const today = localDateStr();
  const todays = occurrencesForDate(state, today);
  const overdue = overdueOccurrences(state, today);
  const pending = [];
  const done = [];
  const skipped = [];

  for (const it of overdue) pending.push({ it, opts: { overdue: true } });
  for (const it of todays) {
    const st = itemStatus(state, it.task, it.step, it.occDate);
    if (st === 'done') done.push(it);
    else if (st === 'skipped') skipped.push(it);
    else pending.push({ it, opts: {} });
  }

  if (!pending.length && !done.length && !skipped.length) {
    return '<div class="empty">На сегодня ничего нет.<br>Нажми +, чтобы добавить дело.</div>';
  }
  let html = '';
  if (!pending.length) html += '<div class="tiny-note">На сегодня всё.</div>';
  for (const p of pending) html += renderOccRow(p.it, p.opts);
  if (done.length) {
    html += '<div class="section-title">Выполнено</div>';
    html += done.map((it) => renderOccRow(it, { status: 'done' })).join('');
  }
  if (skipped.length) {
    html += '<div class="section-title">Отменено</div>';
    html += skipped.map((it) => renderOccRow(it, { status: 'skipped' })).join('');
  }
  return html;
}

function renderDayList(date, readOnly) {
  const occ = occurrencesForDate(state, date);
  if (!occ.length) return '<div class="empty small">На этот день ничего не запланировано.</div>';
  const pending = [];
  const done = [];
  const skipped = [];
  for (const it of occ) {
    const st = itemStatus(state, it.task, it.step, it.occDate);
    if (st === 'done') done.push(it);
    else if (st === 'skipped') skipped.push(it);
    else pending.push(it);
  }
  let html = '';
  for (const it of pending) html += renderOccRow(it, { readOnly });
  if (done.length) {
    html += '<div class="section-title">Выполнено</div>';
    html += done.map((it) => renderOccRow(it, { status: 'done', readOnly })).join('');
  }
  if (skipped.length) {
    html += '<div class="section-title">Отменено</div>';
    html += skipped.map((it) => renderOccRow(it, { status: 'skipped', readOnly })).join('');
  }
  return html;
}

function dayHeading(dateStr) {
  const today = localDateStr();
  if (dateStr === today) return 'Сегодня, ' + formatDateHuman(dateStr);
  if (dateStr === addDaysStr(today, 1)) return 'Завтра, ' + formatDateHuman(dateStr);
  if (dateStr === addDaysStr(today, -1)) return 'Вчера, ' + formatDateHuman(dateStr);
  const h = formatDateHuman(dateStr, true);
  return h.charAt(0).toUpperCase() + h.slice(1);
}

function renderCalendarHtml() {
  const today = localDateStr();
  const [y, m] = calMonth.split('-').map(Number);
  const firstDay = `${calMonth}-01`;
  const offset = weekdayIndex(firstDay);
  const dim = daysInMonth(y, m);
  const gridStart = addDaysStr(firstDay, -offset);
  const totalCells = Math.ceil((offset + dim) / 7) * 7;
  const monthTitle = `${MONTHS_NOM[m - 1]} ${y}`;

  let cells = '';
  for (let i = 0; i < totalCells; i++) {
    const date = addDaysStr(gridStart, i);
    const inMonth = date.slice(0, 7) === calMonth;
    const occ = occurrencesForDate(state, date);
    let dot = '';
    if (occ.length) {
      const allDone = occ.every((it) => {
        const st = itemStatus(state, it.task, it.step, it.occDate);
        return st === 'done' || st === 'skipped';
      });
      dot = `<span class="cal-dot${allDone ? ' done' : ''}"></span>`;
    }
    const cls = 'cal-day' + (inMonth ? '' : ' other') + (date === today ? ' today' : '') + (date === selectedDate ? ' selected' : '');
    cells += `<button class="${cls}" type="button" data-action="select-day" data-date="${date}" aria-label="${escapeHtml(date)}"><span class="num">${Number(date.slice(8, 10))}</span>${dot}</button>`;
  }

  const wdHtml = WEEKDAYS.map((w) => `<div class="cal-wd">${w}</div>`).join('');
  const readOnly = selectedDate > today;

  return `<div class="cal-head">
      <div class="cal-month">${escapeHtml(monthTitle)}</div>
      <div class="cal-nav">
        <button class="mini-btn" type="button" data-action="cal-prev" aria-label="Предыдущий месяц">${ICONS.chevronLeft}</button>
        <button class="mini-btn" type="button" data-action="cal-next" aria-label="Следующий месяц">${ICONS.chevronRightSmall}</button>
      </div>
    </div>
    <div class="cal-grid">${wdHtml}${cells}</div>
    <div class="cal-selected-title">${escapeHtml(dayHeading(selectedDate))}</div>
    ${renderDayList(selectedDate, readOnly)}`;
}

function renderProjectRow(task) {
  const steps = activeSteps(task);
  const doneCount = steps.filter((s) => stepStatus(state, task, s) === 'done').length;
  const totalMs = logsForTaskMs(task.id);
  const pct = steps.length ? Math.round(doneCount / steps.length * 100) : 0;
  const attrs = `data-task-id="${escapeHtml(task.id)}" data-step-id="" data-date=""`;
  return `<div class="row project-row" ${attrs}>
    <span class="progress-ring" aria-hidden="true">${progressRingSvg(pct)}</span>
    <div class="row-main" data-action="open-detail" ${attrs}>
      <div class="row-title">${escapeHtml(task.title)}</div>
      <div class="row-meta"><span>${doneCount} из ${steps.length} ${pluralRu(steps.length, 'пункта', 'пунктов', 'пунктов')}</span>${totalMs > 0 ? `<span>${escapeHtml(formatDuration(totalMs))}</span>` : ''}</div>
    </div>
    <span class="chevron" aria-hidden="true">${ICONS.chevronRight}</span>
  </div>`;
}

function renderTasksHtml() {
  const active = state.tasks.filter((t) => !t.deleted);
  const projects = active.filter((t) => activeSteps(t).length > 0);
  const simple = active.filter((t) => activeSteps(t).length === 0 && !t.repeat);
  if (!projects.length && !simple.length) {
    return '<div class="empty">Пока нет задач.<br>Нажми +, чтобы добавить.</div>';
  }
  let html = '';
  if (projects.length) {
    html += '<div class="section-title">Цели</div>';
    html += projects.map(renderProjectRow).join('');
  }
  if (simple.length) {
    html += '<div class="section-title">Задачи</div>';
    html += simple.map((task) => {
      const occDate = task.date || null;
      const st = itemStatus(state, task, null, occDate);
      return renderOccRow(
        { task, step: null, taskId: task.id, stepId: null, occDate, createdAt: task.createdAt },
        { status: st, showDate: !!task.date, hideParent: true }
      );
    }).join('');
  }
  return html;
}

function renderRepeatsHtml() {
  const repeats = state.tasks.filter((t) => !t.deleted && activeSteps(t).length === 0 && t.repeat);
  if (!repeats.length) {
    return '<div class="empty">Нет повторяющихся дел.<br>Нажми +, чтобы добавить.</div>';
  }
  const groups = [
    { type: 'daily', title: 'Каждый день' },
    { type: 'weekly', title: 'По дням недели' },
    { type: 'monthly', title: 'Каждый месяц' }
  ];
  let html = '';
  for (const g of groups) {
    const list = repeats.filter((t) => t.repeat && t.repeat.type === g.type);
    if (!list.length) continue;
    html += `<div class="section-title">${g.title}</div>`;
    for (const task of list) {
      let meta = '';
      if (g.type === 'daily') {
        const next = nextDateForRepeat(task.repeat, localDateStr());
        meta = next ? 'следующее: ' + formatDateShort(next) : '';
      } else {
        meta = scheduleSummary(task);
      }
      const attrs = `data-task-id="${escapeHtml(task.id)}" data-step-id="" data-date=""`;
      html += `<div class="row" ${attrs}>
        <div class="row-main" data-action="open-detail" ${attrs}>
          <div class="row-title">${escapeHtml(task.title)}</div>
          ${meta ? `<div class="row-meta"><span>${escapeHtml(meta)}</span></div>` : ''}
        </div>
        <span class="chevron" aria-hidden="true">${ICONS.chevronRight}</span>
      </div>`;
    }
  }
  return html;
}

function statsRange() {
  const today = localDateStr();
  if (statsPeriod === 'day') return { from: statsDay, to: statsDay };
  if (statsPeriod === '7') return { from: addDaysStr(today, -6), to: today };
  if (statsPeriod === '30') return { from: addDaysStr(today, -29), to: today };
  return { from: null, to: null };
}

function renderResultsHtml() {
  const range = statsRange();
  const logs = state.logs.filter((l) => (!range.from || l.date >= range.from) && (!range.to || l.date <= range.to));
  const total = logs.reduce((sum, l) => sum + l.duration, 0);

  const periods = [['day', 'День'], ['7', '7 дней'], ['30', '30 дней'], ['all', 'Всё']];
  let html = '<div class="segmented">' + periods.map(([k, label]) =>
    `<button type="button" data-action="period" data-period="${k}" class="${statsPeriod === k ? 'active' : ''}">${label}</button>`).join('') + '</div>';
  if (statsPeriod === 'day') {
    html += `<div class="day-pick"><span>Дата</span><input class="inline-input" type="date" id="statsDay" value="${escapeHtml(statsDay)}"></div>`;
  }
  html += `<div class="total"><div class="big">${escapeHtml(formatDuration(total))}</div><div class="small">${logs.length} ${pluralRu(logs.length, 'замер', 'замера', 'замеров')}</div></div>`;

  if (!logs.length) {
    html += '<div class="empty small">За этот период записей нет.</div>';
  } else {
    const taskTitle = (id) => { const t = state.tasks.find((x) => x.id === id); return t ? t.title : 'Удалённое дело'; };
    const stepTitle = (taskId, stepId) => {
      const t = state.tasks.find((x) => x.id === taskId);
      const s = t && t.steps.find((x) => x.id === stepId);
      return s ? s.title : 'Пункт';
    };
    const gmap = new Map();
    for (const l of logs) {
      if (!gmap.has(l.taskId)) gmap.set(l.taskId, { taskId: l.taskId, total: 0, steps: new Map(), loose: 0 });
      const g = gmap.get(l.taskId);
      g.total += l.duration;
      if (l.stepId) g.steps.set(l.stepId, (g.steps.get(l.stepId) || 0) + l.duration);
      else g.loose += l.duration;
    }
    const groups = Array.from(gmap.values()).sort((a, b) => b.total - a.total);
    let maxStep = 1;
    for (const g of groups) for (const v of g.steps.values()) if (v > maxStep) maxStep = v;

    for (const g of groups) {
      html += `<div class="stat-task"><div class="stat-line"><div class="stat-name">${escapeHtml(taskTitle(g.taskId))}</div><div class="stat-time">${escapeHtml(formatDuration(g.total))}</div></div>`;
      if (g.steps.size) {
        const items = Array.from(g.steps.entries()).map(([id, ms]) => ({ id, ms })).sort((a, b) => b.ms - a.ms);
        if (g.loose > 0) items.push({ id: null, ms: g.loose, loose: true });
        for (const si of items) {
          const name = si.id ? stepTitle(g.taskId, si.id) : 'Без пункта';
          const w = Math.min(100, Math.max(2, Math.round(si.ms / maxStep * 100)));
          html += `<div class="stat-step"><div class="stat-line"><div class="stat-name">${escapeHtml(name)}</div><div class="stat-time">${escapeHtml(formatDuration(si.ms))}</div></div><div class="bar"><i style="width:${w}%"></i></div></div>`;
        }
      }
      html += '</div>';
    }
  }

  html += '<div class="results-actions"><button class="text-btn" type="button" data-action="copy-report">Скопировать отчёт</button><button class="text-btn" type="button" data-action="open-ai">Ссылки для ИИ</button></div>';
  return html;
}

function render() {
  const titles = { today: 'Сегодня', calendar: 'Календарь', repeats: 'Повторы', tasks: 'Задачи', results: 'Итоги' };
  $('#viewTitle').textContent = titles[activeTab] || '';
  $$('#tabbar .tab').forEach((b) => {
    const on = b.dataset.tab === activeTab;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });

  let html = '';
  let sub = '';
  if (activeTab === 'today') {
    const h = formatDateHuman(localDateStr(), true);
    sub = h.charAt(0).toUpperCase() + h.slice(1);
    html = renderTodayHtml();
  } else if (activeTab === 'calendar') html = renderCalendarHtml();
  else if (activeTab === 'repeats') html = renderRepeatsHtml();
  else if (activeTab === 'tasks') html = renderTasksHtml();
  else if (activeTab === 'results') html = renderResultsHtml();

  const subEl = $('#viewSub');
  subEl.textContent = sub;
  subEl.hidden = !sub;

  $('#view').innerHTML = html;
  $('#fab').hidden = activeTab === 'results';
  updateElapsedLabels();
}

function updateElapsedLabels() {
  if (!state) return;
  $$('[data-timer-elapsed]').forEach((el) => {
    const t = state.timers.find((x) => x.id === el.dataset.timerElapsed && !x.deleted);
    if (t) el.textContent = formatClock(timerElapsed(t));
  });
}

// ---------- расписание ----------

function scheduleFromTask(task) {
  const today = localDateStr();
  const d = new Date();
  const base = { date: task.date || today, days: task.repeat && task.repeat.type === 'weekly' && task.repeat.days.length ? task.repeat.days.slice() : [weekdayIndex(today)], day: d.getDate() };
  if (task.repeat) {
    if (task.repeat.type === 'daily') return { ...base, type: 'daily' };
    if (task.repeat.type === 'weekly') return { ...base, type: 'weekly' };
    if (task.repeat.type === 'monthly') return { ...base, type: 'monthly', day: task.repeat.day };
  }
  if (task.date) return { ...base, type: 'date' };
  return { ...base, type: 'none' };
}

function applyScheduleToTask(task, sched) {
  const now = Date.now();
  task.updatedAt = now;
  task.repeat = null;
  task.date = null;
  if (sched.type === 'daily') task.repeat = { type: 'daily' };
  else if (sched.type === 'weekly') task.repeat = { type: 'weekly', days: (sched.days && sched.days.length ? sched.days.slice() : [weekdayIndex(localDateStr())]).sort((a, b) => a - b) };
  else if (sched.type === 'monthly') task.repeat = { type: 'monthly', day: Math.min(31, Math.max(1, Math.round(Number(sched.day) || 1))) };
  else if (sched.type === 'date') task.date = sched.date || localDateStr();
  task.done = false;
  task.doneAt = null;
  task.doneDate = null;
}

function defaultScheduleForTab() {
  const today = localDateStr();
  const d = new Date();
  const base = { date: today, days: [weekdayIndex(today)], day: d.getDate() };
  if (activeTab === 'today') return { ...base, type: 'date' };
  if (activeTab === 'calendar') return { ...base, type: 'date', date: selectedDate };
  if (activeTab === 'repeats') return { ...base, type: 'weekly' };
  return { ...base, type: 'none' };
}

function scheduleEditorHtml(sched) {
  const today = localDateStr();
  const types = [
    { key: 'date', label: 'Разово' },
    { key: 'daily', label: 'Каждый день' },
    { key: 'weekly', label: 'По дням недели' },
    { key: 'monthly', label: 'Каждый месяц' },
    { key: 'none', label: 'Без даты' }
  ];
  return types.map((t) => {
    const sel = sched.type === t.key;
    let extra = '';
    if (t.key === 'date') {
      extra = `<div class="sched-extra"${sel ? '' : ' hidden'}><input type="date" class="inline-input" data-sched-field="date" value="${escapeHtml(sched.date || today)}"></div>`;
    } else if (t.key === 'weekly') {
      extra = `<div class="sched-extra chips"${sel ? '' : ' hidden'}>` + WEEKDAYS.map((w, i) =>
        `<button type="button" class="chip${(sched.days || []).includes(i) ? ' on' : ''}" data-chip-day="${i}">${w}</button>`).join('') + '</div>';
    } else if (t.key === 'monthly') {
      extra = `<div class="sched-extra"${sel ? '' : ' hidden'}><span class="sched-extra-label">Число</span><input type="number" class="inline-input" min="1" max="31" inputmode="numeric" data-sched-field="monthday" value="${Number(sched.day) || 1}"></div>`;
    }
    return `<div class="sched-option">
      <button type="button" class="sched-row" data-select-schedule="${t.key}">
        <span class="radio${sel ? ' checked' : ''}"></span>
        <span class="sched-label">${t.label}</span>
      </button>
      ${extra}
    </div>`;
  }).join('');
}

function onScheduleChanged() {
  if (!sheetState || !sheetState.sched) return;
  const sched = sheetState.sched;
  if (sheetState.type === 'new') {
    const cont = document.getElementById('scheduleEditor');
    if (cont) cont.innerHTML = scheduleEditorHtml(sched);
    return;
  }
  if (sheetState.type === 'task') {
    const task = getTask(state, sheetState.taskId);
    if (!task) return;
    applyScheduleToTask(task, sched);
    sheetState.occDate = null;
    persist();
    render();
    refreshSheet();
  }
}

// ---------- шторки ----------

function sheetHead(title, { left = '', rightLabel = 'Готово' } = {}) {
  return `<div class="sheet-head">
    <div class="sheet-head-left">${left}</div>
    <div class="sheet-title">${escapeHtml(title)}</div>
    <button class="text-btn" type="button" data-action="close-sheet">${escapeHtml(rightLabel)}</button>
  </div>`;
}

function addStepFormHtml() {
  return `<form id="addStepForm" class="add-row" autocomplete="off">
    <input class="add-input" id="addStepInput" placeholder="Новый пункт" maxlength="140">
    <button class="text-btn" type="submit">Добавить</button>
  </form>`;
}

function statusBlockHtml({ taskId, stepId, occDate, timer, status, showTimer = true, allowUndated = false }) {
  const attrs = `data-task-id="${escapeHtml(taskId)}" data-step-id="${escapeHtml(stepId || '')}" data-date="${escapeHtml(occDate || '')}"`;
  const parts = [];
  const sid = stepId || null;
  const date = occDate || null;
  if (status == null) {
    if (showTimer && (date || allowUndated)) {
      if (timer) {
        parts.push(`<span class="timer-elapsed${timer.startedAt ? '' : ' paused'}" data-timer-elapsed="${escapeHtml(timer.id)}">${formatClock(timerElapsed(timer))}</span>`);
        if (timer.startedAt) parts.push(`<button class="text-btn" type="button" data-action="pause-timer" ${attrs}>Пауза</button>`);
        else parts.push(`<button class="text-btn" type="button" data-action="resume-timer" ${attrs}>Продолжить</button>`);
        parts.push(`<button class="text-btn" type="button" data-action="stop-timer" ${attrs}>Закончить</button>`);
        parts.push(`<button class="text-btn muted" type="button" data-action="reset-timer" ${attrs}>Сбросить</button>`);
      } else {
        parts.push(`<button class="text-btn" type="button" data-action="start-timer" ${attrs}>Запустить таймер</button>`);
      }
    }
    if (date) parts.push(`<button class="text-btn danger" type="button" data-action="skip-occurrence" ${attrs}>Отменить в этот день</button>`);
    else if (allowUndated && !timer) parts.push(`<button class="text-btn" type="button" data-action="toggle-done" ${attrs}>Отметить выполненным</button>`);
  } else if (status === 'done') {
    parts.push(`<button class="text-btn" type="button" data-action="toggle-done" ${attrs}>Снять отметку</button>`);
  } else if (status === 'skipped') {
    parts.push(`<button class="text-btn" type="button" data-action="toggle-done" ${attrs}>Вернуть в список</button>`);
  }
  if (!parts.length) return '';
  return `<div class="sheet-status">${parts.join('')}</div>`;
}

function effectiveTaskOccDate(task) {
  if (activeSteps(task).length) return null;
  if (task.repeat) {
    if (sheetState && sheetState.type === 'task' && sheetState.occDate && matchesRepeat(task.repeat, sheetState.occDate)) return sheetState.occDate;
    const t = localDateStr();
    return matchesRepeat(task.repeat, t) ? t : null;
  }
  return task.date || null;
}

function sheetProjectHtml(task, steps) {
  const totalMs = logsForTaskMs(task.id);
  const doneCount = steps.filter((s) => stepStatus(state, task, s) === 'done').length;
  let html = '<div class="sheet-grabber"></div>' + sheetHead('Цель');
  html += `<input class="title-input" id="detailTitle" value="${escapeHtml(task.title)}" placeholder="Название" maxlength="120" autocomplete="off">`;
  html += `<div class="row-meta"><span>${doneCount} из ${steps.length} ${pluralRu(steps.length, 'пункта', 'пунктов', 'пунктов')}</span>${totalMs > 0 ? `<span>${escapeHtml(formatDuration(totalMs))}</span>` : ''}</div>`;
  html += '<div class="section-title">Пункты</div>';
  for (const step of steps) {
    const occDate = step.date || null;
    const st = itemStatus(state, task, step, occDate);
    const readOnly = !!(step.date && step.date > localDateStr());
    html += renderOccRow(
      { task, step, taskId: task.id, stepId: step.id, occDate, createdAt: step.createdAt },
      { status: st, readOnly, showDate: !!step.date, hideParent: true }
    );
  }
  html += addStepFormHtml();
  html += '<div class="divider"></div>';
  html += '<button class="text-btn danger" type="button" data-action="delete-task">Удалить цель</button>';
  return html;
}

function sheetSimpleTaskHtml(task) {
  const occDate = effectiveTaskOccDate(task);
  const status = itemStatus(state, task, null, occDate);
  const timer = activeTimer(task.id, null);
  const today = localDateStr();
  const isRepeat = !!task.repeat;
  const isFuture = occDate != null && occDate > today;
  const showStatus = !isFuture && (!isRepeat || occDate != null);

  let html = '<div class="sheet-grabber"></div>' + sheetHead('Дело');
  html += `<input class="title-input" id="detailTitle" value="${escapeHtml(task.title)}" placeholder="Название" maxlength="120" autocomplete="off">`;
  if (showStatus) {
    const ms = logsForOccurrenceMs(task.id, null, occDate);
    if (ms > 0) html += `<div class="row-meta"><span>записано ${escapeHtml(formatDuration(ms))}</span></div>`;
    html += statusBlockHtml({ taskId: task.id, stepId: null, occDate, timer, status, showTimer: true, allowUndated: !isRepeat });
  } else if (isRepeat && !isFuture) {
    html += '<div class="row-meta"><span>сегодня не по расписанию</span></div>';
  }
  html += '<div class="section-title">Расписание</div>';
  html += `<div id="scheduleEditor">${scheduleEditorHtml(sheetState.sched || scheduleFromTask(task))}</div>`;
  html += '<div class="section-title">Пункты</div>';
  html += '<div class="hint-inline">Если задача делится на части, добавь пункты — у каждого будет свой таймер и срок.</div>';
  html += addStepFormHtml();
  html += '<div class="divider"></div>';
  html += '<button class="text-btn danger" type="button" data-action="delete-task">Удалить дело</button>';
  return html;
}

function sheetStepHtml(task, step) {
  const occDate = step.date || null;
  const status = itemStatus(state, task, step, occDate);
  const timer = activeTimer(task.id, step.id);
  const today = localDateStr();
  const isFuture = occDate != null && occDate > today;
  const left = sheetState.fromTask ? '<button class="text-btn" type="button" data-action="back-to-task">Назад</button>' : '';
  let html = '<div class="sheet-grabber"></div>' + sheetHead('Пункт', { left });
  html += `<input class="title-input" id="detailTitle" value="${escapeHtml(step.title)}" placeholder="Название пункта" maxlength="140" autocomplete="off">`;
  html += `<div class="row-meta"><span>${escapeHtml(task.title)}</span></div>`;
  html += `<div class="form-row"><label for="stepDate">Дата</label><div class="row-right"><input type="date" class="inline-input" id="stepDate" value="${escapeHtml(step.date || '')}">${step.date ? '<button class="text-btn small" type="button" data-action="clear-step-date">Убрать</button>' : ''}</div></div>`;
  if (!isFuture) {
    const ms = logsForOccurrenceMs(task.id, step.id, occDate);
    if (ms > 0) html += `<div class="row-meta"><span>записано ${escapeHtml(formatDuration(ms))}</span></div>`;
    html += statusBlockHtml({ taskId: task.id, stepId: step.id, occDate, timer, status, showTimer: true, allowUndated: true });
  }
  html += '<div class="divider"></div>';
  html += '<button class="text-btn danger" type="button" data-action="delete-step">Удалить пункт</button>';
  return html;
}

function sheetNewHtml() {
  return '<div class="sheet-grabber"></div>' + sheetHead('Новое дело', { rightLabel: 'Отмена' }) +
    `<form id="newTaskForm" autocomplete="off">
      <input class="title-input" id="newTitle" placeholder="Название" maxlength="120" required>
      <div class="section-title">Расписание</div>
      <div id="scheduleEditor">${scheduleEditorHtml(sheetState.sched)}</div>
      <div class="sheet-actions"><button class="btn-primary" type="submit">Добавить</button></div>
    </form>`;
}

function aiLinksHtml(date) {
  const d = date || localDateStr();
  const links = [
    { label: 'Весь отчёт', url: REPO.rawBase + 'reports/all.txt' },
    { label: 'Отчёт за ' + formatDateShort(d), url: REPO.rawBase + 'reports/days/' + d + '.txt' },
    { label: 'Данные JSON', url: REPO.rawBase + 'data.json' }
  ];
  return links.map((l) => `<div class="link-block">
    <div class="link-label">${escapeHtml(l.label)}</div>
    <code class="link-url">${escapeHtml(l.url)}</code>
    <button class="text-btn small" type="button" data-action="copy" data-copy="${escapeHtml(l.url)}">Копировать</button>
  </div>`).join('');
}

function aiSheetHtml(date) {
  return '<div class="sheet-grabber"></div>' + sheetHead('Ссылки для ИИ') +
    '<p class="hint-block">ИИ может сам открыть эти адреса. Для последних X дней пусть возьмёт all.txt и отберёт строки по дате в начале строки.</p>' +
    aiLinksHtml(date || localDateStr()) +
    '<div class="hint">Файлы обновляет GitHub Action после изменения data.json, обычно в течение минуты. Raw-ссылка может кэшироваться до 5 минут.</div>';
}

function settingsSheetHtml() {
  const statusText = syncStatus.text;
  let authHtml = '';
  if (token) {
    authHtml = `<div class="form-row"><label>GitHub</label><span class="value" id="syncLabel">${escapeHtml(statusText)}</span></div>` +
      '<div class="sheet-status"><button class="text-btn" type="button" data-action="sync-now">Синхронизировать сейчас</button><button class="text-btn danger" type="button" data-action="forget-token">Выйти из GitHub</button></div>' +
      '<div class="hint">Вход выполнен, токен хранится только в этом браузере. Отозвать доступ можно в GitHub → Settings → Applications → Authorized OAuth Apps.</div>';
  } else {
    authHtml = `<div class="form-row"><label>Синхронизация</label><span class="value" id="syncLabel">${escapeHtml(statusText)}</span></div>` +
      '<div class="oauth-login-row"><button class="btn-primary" type="button" data-action="oauth-login">Войти через GitHub</button></div>' +
      '<div class="hint">Откроется страница GitHub с кодом подтверждения. OAuth-доступ нужен только для записи в репозиторий трекера (scope public_repo).</div>' +
      '<details class="manual-token"><summary>Вставить токен вручную</summary>' +
      '<form id="tokenForm" class="token-form" autocomplete="off">' +
      '<label class="field-label" for="tokenInput">GitHub token</label>' +
      '<input class="input" id="tokenInput" type="password" placeholder="github_pat_…" autocomplete="off" spellcheck="false">' +
      '<div class="form-actions"><button class="btn-primary" type="submit">Сохранить и синхронизировать</button></div>' +
      '</form></details>';
  }
  return '<div class="sheet-grabber"></div>' + sheetHead('Настройки') + authHtml +
    '<div class="divider"></div>' +
    '<div class="section-title">Ссылки для ИИ</div>' +
    aiLinksHtml(localDateStr()) +
    '<div class="divider"></div>' +
    '<div class="hint">Данные: <a href="https://github.com/No-time-to-sleep/time-tracker" target="_blank" rel="noopener">github.com/No-time-to-sleep/time-tracker</a> (публичный репозиторий).</div>';
}

function oauthClientSheetHtml() {
  return '<div class="sheet-grabber"></div>' + sheetHead('Вход через GitHub', { rightLabel: 'Отмена' }) +
    '<p class="hint-block">Для входа по кнопке нужно один раз создать OAuth-приложение GitHub и вставить сюда его Client ID. Client ID не секретный.</p>' +
    '<div class="oauth-steps">' +
    '<div>1. Открой <a href="https://github.com/settings/applications/new" target="_blank" rel="noopener">github.com/settings/applications/new</a> под аккаунтом No-time-to-sleep.</div>' +
    '<div>2. Application name: «Дела». Homepage URL и Authorization callback URL: <code>https://no-time-to-sleep.github.io/time-tracker/</code>.</div>' +
    '<div>3. Поставь галочку Enable Device Flow и нажми Register application.</div>' +
    '<div>4. Скопируй Client ID и вставь сюда.</div>' +
    '</div>' +
    '<form id="oauthClientForm" class="token-form" autocomplete="off">' +
    '<label class="field-label" for="oauthClientInput">Client ID</label>' +
    '<input class="input" id="oauthClientInput" type="text" placeholder="Ov23li… или Iv1…" autocomplete="off" spellcheck="false">' +
    '<div class="form-actions"><button class="btn-primary" type="submit">Продолжить</button></div>' +
    '</form>';
}

function oauthSheetHtml() {
  const s = oauthSession || { stage: 'starting' };
  let body = '';
  if (s.stage === 'starting') {
    body = '<div class="oauth-wait">Запрашиваю код у GitHub…</div>';
  } else if (s.stage === 'waiting') {
    body = `<div class="oauth-code" id="oauthCode">${escapeHtml(s.userCode)}</div>` +
      '<div class="oauth-actions"><a class="btn-primary" href="' + escapeHtml(s.verificationUri) + '" target="_blank" rel="noopener">Открыть GitHub</a>' +
      `<button class="text-btn" type="button" data-action="copy" data-copy="${escapeHtml(s.userCode)}" data-copy-toast="Код скопирован">Скопировать код</button></div>` +
      '<div class="oauth-steps">' +
      '<div>1. Нажми «Открыть GitHub» — откроется github.com/login/device.</div>' +
      `<div>2. Введи код <b>${escapeHtml(s.userCode)}</b> и нажми Continue.</div>` +
      '<div>3. Разреши доступ приложению «Дела». Это окно обновится само.</div>' +
      '</div>' +
      '<div class="hint" id="oauthTransient">Ждём подтверждения…</div>';
  } else if (s.stage === 'error') {
    body = `<div class="oauth-error">${escapeHtml(s.error || 'Не удалось войти')}</div>` +
      '<div class="oauth-actions"><button class="btn-primary" type="button" data-action="oauth-retry">Попробовать снова</button>' +
      (OAUTH_CLIENT_ID ? '' : '<button class="text-btn" type="button" data-action="oauth-change-client">Изменить Client ID</button>') +
      '<button class="text-btn" type="button" data-action="close-sheet">Закрыть</button></div>';
  }
  return '<div class="sheet-grabber"></div>' + sheetHead('Вход через GitHub', { rightLabel: 'Отмена' }) + body;
}

function effectiveClientId() {
  if (OAUTH_CLIENT_ID) return OAUTH_CLIENT_ID;
  try { return (localStorage.getItem(CLIENT_KEY) || '').trim(); } catch (e) { return ''; }
}
function saveClientId(id) {
  try { localStorage.setItem(CLIENT_KEY, id); } catch (e) { /* ignore */ }
}
function stopOAuthPolling() {
  clearTimeout(oauthTimer);
  oauthTimer = null;
  oauthPolling = false;
}
function beginOAuth() {
  const clientId = effectiveClientId();
  if (!clientId) {
    openSheet({ type: 'oauth-client' });
    setTimeout(() => { const i = document.getElementById('oauthClientInput'); if (i) i.focus(); }, 60);
    return;
  }
  startOAuthFlow(clientId);
}
async function startOAuthFlow(clientId) {
  stopOAuthPolling();
  oauthSession = { stage: 'starting', clientId };
  if (sheetState && sheetState.type === 'oauth') renderSheet(); else openSheet({ type: 'oauth' });
  try {
    const data = await oauthStartDevice(clientId);
    oauthSession = {
      stage: 'waiting', clientId,
      deviceCode: data.device_code,
      userCode: data.user_code,
      verificationUri: data.verification_uri,
      interval: Math.max(5, data.interval || 5),
      expiresAt: Date.now() + (data.expires_in || 900) * 1000
    };
    if (sheetState && sheetState.type === 'oauth') renderSheet();
    copyToClipboard(data.user_code).then((ok) => { if (ok) toast('Код скопирован'); });
    scheduleOAuthPoll();
  } catch (e) {
    oauthSession = { stage: 'error', clientId, error: e && e.message ? e.message : 'Не удалось начать вход' };
    if (sheetState && sheetState.type === 'oauth') renderSheet();
  }
}
function scheduleOAuthPoll(seconds) {
  clearTimeout(oauthTimer);
  if (!oauthSession || oauthSession.stage !== 'waiting') return;
  const delay = (seconds != null ? seconds : oauthSession.interval) * 1000;
  oauthTimer = setTimeout(pollOAuth, delay);
}
async function pollOAuth() {
  if (!oauthSession || oauthSession.stage !== 'waiting' || oauthPolling) return;
  if (Date.now() > oauthSession.expiresAt) {
    oauthSession.stage = 'error';
    oauthSession.error = 'Код устарел. Нажми «Попробовать снова».';
    if (sheetState && sheetState.type === 'oauth') renderSheet();
    return;
  }
  oauthPolling = true;
  try {
    const res = await oauthPollToken(oauthSession.clientId, oauthSession.deviceCode);
    const data = res && res.data ? res.data : {};
    if (data.access_token) {
      oauthPolling = false;
      stopOAuthPolling();
      token = data.access_token;
      try { localStorage.setItem(TOKEN_KEY, token); } catch (e) { /* ignore */ }
      oauthSession = null;
      syncStatus = { state: 'saving', text: 'Синхронизация…' };
      if (sheetState && sheetState.type === 'oauth') { sheetState = { type: 'settings' }; renderSheet(); }
      toast('GitHub подключён');
      syncNow(false);
      return;
    }
    if (data.error === 'authorization_pending') {
      // пользователь ещё не подтвердил — ждём дальше с тем же интервалом
    } else if (data.error === 'slow_down') {
      oauthSession.interval = Math.min(60, (oauthSession.interval || 5) + 5);
    } else if (data.error === 'expired_token') {
      oauthSession.stage = 'error';
      oauthSession.error = 'Код устарел. Нажми «Попробовать снова».';
      oauthPolling = false;
      if (sheetState && sheetState.type === 'oauth') renderSheet();
      return;
    } else if (data.error === 'access_denied') {
      oauthSession.stage = 'error';
      oauthSession.error = 'Доступ отклонён на GitHub.';
      oauthPolling = false;
      if (sheetState && sheetState.type === 'oauth') renderSheet();
      return;
    } else if (data.error) {
      oauthSession.stage = 'error';
      oauthSession.error = data.error_description || data.error;
      oauthPolling = false;
      if (sheetState && sheetState.type === 'oauth') renderSheet();
      return;
    }
    oauthPolling = false;
    scheduleOAuthPoll();
  } catch (e) {
    oauthPolling = false;
    if (oauthSession && oauthSession.stage === 'waiting') {
      const el = document.getElementById('oauthTransient');
      if (el) el.textContent = 'Нет связи, пробую ещё раз…';
      scheduleOAuthPoll(Math.min(30, (oauthSession.interval || 5) + 5));
    }
  }
}

function renderSheet() {
  const sheet = $('#sheet');
  if (!sheetState) return;
  let html = '';
  if (sheetState.type === 'new') {
    html = sheetNewHtml();
  } else if (sheetState.type === 'task') {
    const task = getTask(state, sheetState.taskId);
    if (!task) { closeSheet(); return; }
    if (!sheetState.sched) sheetState.sched = scheduleFromTask(task);
    const steps = activeSteps(task);
    html = steps.length ? sheetProjectHtml(task, steps) : sheetSimpleTaskHtml(task);
  } else if (sheetState.type === 'step') {
    const task = state.tasks.find((t) => t.id === sheetState.taskId && !t.deleted);
    const step = task && task.steps.find((s) => s.id === sheetState.stepId && !s.deleted);
    if (!task || !step) { closeSheet(); return; }
    html = sheetStepHtml(task, step);
  } else if (sheetState.type === 'settings') {
    html = settingsSheetHtml();
  } else if (sheetState.type === 'ai') {
    html = aiSheetHtml(sheetState.date || localDateStr());
  } else if (sheetState.type === 'oauth') {
    html = oauthSheetHtml();
  } else if (sheetState.type === 'oauth-client') {
    html = oauthClientSheetHtml();
  }
  sheet.innerHTML = html;
}

function refreshSheet() {
  if (!sheetState) return;
  const sheet = $('#sheet');
  const top = sheet.scrollTop;
  renderSheet();
  sheet.scrollTop = top;
}

function openSheet(s) {
  sheetState = s;
  const wrap = $('#sheetWrap');
  wrap.hidden = false;
  document.documentElement.classList.add('sheet-open');
  renderSheet();
  $('#sheet').scrollTop = 0;
}
function closeSheet() {
  stopOAuthPolling();
  oauthSession = null;
  sheetState = null;
  const wrap = $('#sheetWrap');
  if (wrap) wrap.hidden = true;
  document.documentElement.classList.remove('sheet-open');
  const sheet = $('#sheet');
  if (sheet) sheet.innerHTML = '';
}

function openNewSheet() {
  openSheet({ type: 'new', sched: defaultScheduleForTab() });
  setTimeout(() => {
    const inp = document.getElementById('newTitle');
    if (inp) inp.focus();
  }, 60);
}

function openTaskSheet(taskId, occDate, fromTab) {
  const task = getTask(state, taskId);
  if (!task) return;
  openSheet({ type: 'task', taskId, occDate: occDate || null, fromTab: fromTab || activeTab, sched: scheduleFromTask(task) });
}

function openStepSheet(taskId, stepId, fromTask) {
  const task = state.tasks.find((t) => t.id === taskId && !t.deleted);
  const step = task && task.steps.find((s) => s.id === stepId && !s.deleted);
  if (!task || !step) return;
  openSheet({ type: 'step', taskId, stepId, fromTask: !!fromTask });
}

// ---------- действия ----------

let toastTimer = null;
function toast(message) {
  const el = $('#toast');
  if (!el) return;
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2000);
}

async function copyToClipboard(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (e) { /* fallback */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.top = '0';
    ta.style.left = '0';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch (e) { return false; }
}

function handleRowAction(action, el) {
  const attrEl = el.dataset.taskId ? el : el.closest('.row');
  if (!attrEl) return;
  const taskId = attrEl.dataset.taskId;
  const stepId = attrEl.dataset.stepId || null;
  const date = attrEl.dataset.date || null;
  if (!taskId) return;

  if (action === 'start-timer') {
    const step = stepId ? (getTask(state, taskId) || { steps: [] }).steps.find((s) => s.id === stepId) : null;
    startTimer(taskId, stepId, date || (step && step.date) || null);
    return;
  }
  if (action === 'pause-timer' || action === 'resume-timer' || action === 'stop-timer' || action === 'reset-timer') {
    const timer = activeTimer(taskId, stepId);
    if (!timer) return;
    if (action === 'pause-timer') pauseTimer(timer);
    else if (action === 'resume-timer') resumeTimer(timer);
    else if (action === 'stop-timer') stopTimer(timer);
    else resetTimer(timer);
    return;
  }
  if (action === 'toggle-done') { toggleItemDone(taskId, stepId, date); return; }
  if (action === 'skip-occurrence') { skipItem(taskId, stepId, date); return; }
}

function openDetailFromMain(el) {
  const row = el.closest('.row');
  if (!row) return;
  const taskId = row.dataset.taskId;
  const stepId = row.dataset.stepId || null;
  const date = row.dataset.date || null;
  if (!taskId) return;
  if (stepId) openStepSheet(taskId, stepId, false);
  else openTaskSheet(taskId, date, activeTab);
}

function saveDetailTitle(input) {
  if (!sheetState) return;
  const title = input.value.trim();
  const now = Date.now();
  if (sheetState.type === 'task') {
    const task = getTask(state, sheetState.taskId);
    if (!task) return;
    if (!title) { input.value = task.title; return; }
    if (title === task.title) return;
    task.title = title;
    task.updatedAt = now;
    persist(); render();
  } else if (sheetState.type === 'step') {
    const task = state.tasks.find((t) => t.id === sheetState.taskId);
    const step = task && task.steps.find((s) => s.id === sheetState.stepId && !s.deleted);
    if (!step) return;
    if (!title) { input.value = step.title; return; }
    if (title === step.title) return;
    step.title = title;
    step.updatedAt = now;
    persist(); render();
  }
}

function saveStepDate(input) {
  if (!sheetState || sheetState.type !== 'step') return;
  const task = state.tasks.find((t) => t.id === sheetState.taskId);
  const step = task && task.steps.find((s) => s.id === sheetState.stepId && !s.deleted);
  if (!step) return;
  const val = input.value || null;
  if (step.date === val) return;
  step.date = val;
  step.done = false;
  step.doneAt = null;
  step.doneDate = null;
  step.updatedAt = Date.now();
  persist(); render(); refreshSheet();
}

function clearStepDate() {
  if (!sheetState || sheetState.type !== 'step') return;
  const task = state.tasks.find((t) => t.id === sheetState.taskId);
  const step = task && task.steps.find((s) => s.id === sheetState.stepId && !s.deleted);
  if (!step) return;
  step.date = null;
  step.done = false;
  step.doneAt = null;
  step.doneDate = null;
  step.updatedAt = Date.now();
  persist(); render(); refreshSheet();
}

function createFromNewForm() {
  if (!sheetState || sheetState.type !== 'new') return;
  const titleEl = document.getElementById('newTitle');
  const title = titleEl ? titleEl.value.trim() : '';
  if (!title) { if (titleEl) titleEl.focus(); return; }
  const now = Date.now();
  const task = {
    id: uid(), title, createdAt: now, updatedAt: now, deleted: false,
    repeat: null, date: null, done: false, doneAt: null, doneDate: null, steps: []
  };
  applyScheduleToTask(task, sheetState.sched);
  state.tasks.push(task);
  persist();
  closeSheet();
  render();
  toast('Добавлено');
}

function addStepFromForm() {
  if (!sheetState || sheetState.type !== 'task') return;
  const inp = document.getElementById('addStepInput');
  const title = inp ? inp.value.trim() : '';
  if (!title) { if (inp) inp.focus(); return; }
  const task = getTask(state, sheetState.taskId);
  if (!task) return;
  const now = Date.now();
  const hadSteps = activeSteps(task).length > 0;
  if (!hadSteps) {
    const timer = activeTimer(task.id, null);
    if (timer) finishTimer(timer, { markDone: false });
    task.repeat = null;
    task.date = null;
    task.done = false;
    task.doneAt = null;
    task.doneDate = null;
    sheetState.occDate = null;
  }
  task.steps.push({ id: uid(), title, createdAt: now, updatedAt: now, deleted: false, date: null, done: false, doneAt: null, doneDate: null });
  task.updatedAt = now;
  persist();
  render();
  refreshSheet();
  if (!hadSteps) toast('Теперь у цели есть пункты — сроки задаются каждому пункту');
  setTimeout(() => {
    const next = document.getElementById('addStepInput');
    if (next) next.focus();
  }, 40);
}

function saveTokenFromForm() {
  const inp = document.getElementById('tokenInput');
  const val = inp ? inp.value.trim() : '';
  if (!val) { if (inp) inp.focus(); toast('Вставь токен'); return; }
  token = val;
  try { localStorage.setItem(TOKEN_KEY, token); } catch (e) { /* ignore */ }
  syncStatus = { state: 'saving', text: 'Синхронизация…' };
  renderSheet();
  syncNow(true);
}

function deleteTaskFromSheet() {
  if (!sheetState || !sheetState.taskId) return;
  const task = state.tasks.find((t) => t.id === sheetState.taskId && !t.deleted);
  if (!task) return;
  const now = Date.now();
  task.deleted = true;
  task.updatedAt = now;
  for (const t of state.timers) {
    if (!t.deleted && t.taskId === task.id) { t.deleted = true; t.startedAt = null; t.updatedAt = now; }
  }
  persist();
  closeSheet();
  render();
  toast('Удалено');
}

function deleteStepFromSheet() {
  if (!sheetState || sheetState.type !== 'step') return;
  const task = state.tasks.find((t) => t.id === sheetState.taskId);
  const step = task && task.steps.find((s) => s.id === sheetState.stepId && !s.deleted);
  if (!step) return;
  const now = Date.now();
  step.deleted = true;
  step.updatedAt = now;
  for (const t of state.timers) {
    if (!t.deleted && t.taskId === task.id && t.stepId === step.id) { t.deleted = true; t.startedAt = null; t.updatedAt = now; }
  }
  persist();
  closeSheet();
  render();
  toast('Пункт удалён');
}

function confirmTwice(el, key, onConfirm) {
  const now = Date.now();
  if (el.dataset.confirmKey === key && Number(el.dataset.confirmUntil) > now) {
    onConfirm();
    return;
  }
  el.dataset.confirmKey = key;
  el.dataset.confirmUntil = String(now + 3500);
  const prev = el.textContent;
  el.textContent = 'Нажми ещё раз для удаления';
  setTimeout(() => {
    if (el.isConnected && el.dataset.confirmKey === key) {
      el.textContent = prev;
      el.dataset.confirmKey = '';
    }
  }, 3500);
}

function shiftMonth(delta) {
  const [y, m] = calMonth.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  calMonth = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
  const today = localDateStr();
  if (selectedDate.slice(0, 7) !== calMonth) {
    selectedDate = calMonth === today.slice(0, 7) ? today : calMonth + '-01';
  }
  render();
}

function copyReportForPeriod() {
  const range = statsRange();
  const text = buildReportText(state, range.from || range.to ? { from: range.from, to: range.to } : {});
  copyToClipboard(text).then((ok) => toast(ok ? 'Отчёт скопирован' : 'Не удалось скопировать'));
}

// ---------- события ----------

function onViewClick(e) {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const action = el.dataset.action;

  if (action === 'start-timer' || action === 'pause-timer' || action === 'resume-timer' ||
      action === 'stop-timer' || action === 'reset-timer' || action === 'toggle-done' || action === 'skip-occurrence') {
    const row = el.closest('.row'); const src = el.dataset.taskId ? el : row;
    if (src) handleRowAction(action, src);
    return;
  }
  if (action === 'open-detail') { openDetailFromMain(el); return; }

  if (action === 'cal-prev') { shiftMonth(-1); return; }
  if (action === 'cal-next') { shiftMonth(1); return; }
  if (action === 'select-day') {
    const date = el.dataset.date;
    if (!date) return;
    selectedDate = date;
    calMonth = date.slice(0, 7);
    render();
    return;
  }
  if (action === 'period') {
    statsPeriod = el.dataset.period;
    render();
    return;
  }
  if (action === 'copy-report') { copyReportForPeriod(); return; }
  if (action === 'open-ai') {
    openSheet({ type: 'ai', date: statsPeriod === 'day' ? statsDay : localDateStr() });
    return;
  }
}

function onViewChange(e) {
  const t = e.target;
  if (t && t.id === 'statsDay') {
    statsDay = t.value || localDateStr();
    render();
  }
}

function onSheetClick(e) {
  const schedBtn = e.target.closest('[data-select-schedule]');
  if (schedBtn) {
    if (!sheetState || !sheetState.sched) return;
    const sched = sheetState.sched;
    const type = schedBtn.dataset.selectSchedule;
    if (sched.type === type) return;
    sched.type = type;
    const today = localDateStr();
    if (type === 'weekly' && (!sched.days || !sched.days.length)) sched.days = [weekdayIndex(today)];
    if (type === 'date' && !sched.date) sched.date = today;
    if (type === 'monthly' && !sched.day) sched.day = new Date().getDate();
    onScheduleChanged();
    return;
  }
  const chip = e.target.closest('[data-chip-day]');
  if (chip) {
    if (!sheetState || !sheetState.sched) return;
    const sched = sheetState.sched;
    const i = Number(chip.dataset.chipDay);
    const days = new Set(sched.days && sched.days.length ? sched.days : [weekdayIndex(localDateStr())]);
    if (days.has(i)) {
      if (days.size === 1) return;
      days.delete(i);
    } else {
      days.add(i);
    }
    sched.days = Array.from(days).sort((a, b) => a - b);
    sched.type = 'weekly';
    onScheduleChanged();
    return;
  }

  const el = e.target.closest('[data-action]');
  if (!el) return;
  const action = el.dataset.action;

  if (action === 'close-sheet') { closeSheet(); return; }
  if (action === 'start-timer' || action === 'pause-timer' || action === 'resume-timer' ||
      action === 'stop-timer' || action === 'reset-timer' || action === 'toggle-done' || action === 'skip-occurrence') {
    handleRowAction(action, el);
    return;
  }
  if (action === 'open-detail') {
    const row = el.closest('.row');
    if (row && row.dataset.stepId && sheetState && sheetState.type === 'task') {
      openStepSheet(row.dataset.taskId, row.dataset.stepId, true);
    }
    return;
  }
  if (action === 'copy') {
    const text = el.dataset.copy || '';
    const okText = el.dataset.copyToast || 'Ссылка скопирована';
    copyToClipboard(text).then((ok) => toast(ok ? okText : 'Не удалось скопировать'));
    return;
  }
  if (action === 'oauth-login') { beginOAuth(); return; }
  if (action === 'oauth-retry') {
    if (oauthSession && oauthSession.clientId) startOAuthFlow(oauthSession.clientId);
    else beginOAuth();
    return;
  }
  if (action === 'oauth-change-client') {
    openSheet({ type: 'oauth-client' });
    setTimeout(() => { const i = document.getElementById('oauthClientInput'); if (i) i.focus(); }, 60);
    return;
  }
  if (action === 'delete-task') { confirmTwice(el, 'delete-task', deleteTaskFromSheet); return; }
  if (action === 'delete-step') { confirmTwice(el, 'delete-step', deleteStepFromSheet); return; }
  if (action === 'back-to-task') {
    if (sheetState && sheetState.taskId) openTaskSheet(sheetState.taskId, null, 'sheet');
    return;
  }
  if (action === 'clear-step-date') { clearStepDate(); return; }
  if (action === 'sync-now') { syncNow(true); return; }
  if (action === 'forget-token') {
    token = '';
    try { localStorage.removeItem(TOKEN_KEY); } catch (err) { /* ignore */ }
    syncStatus = { state: 'local', text: 'GitHub не подключён — данные только на этом устройстве' };
    refreshSheet();
    toast('Вы вышли из GitHub');
    return;
  }
}

function onSheetChange(e) {
  const t = e.target;
  if (!t) return;
  if (t.id === 'detailTitle') { saveDetailTitle(t); return; }
  if (t.id === 'stepDate') { saveStepDate(t); return; }
  const field = t.dataset ? t.dataset.schedField : null;
  if (field && sheetState && sheetState.sched) {
    const sched = sheetState.sched;
    if (field === 'date') {
      sched.date = t.value || localDateStr();
    } else if (field === 'monthday') {
      let n = Math.round(Number(t.value));
      if (!isFinite(n) || n < 1) n = 1;
      if (n > 31) n = 31;
      sched.day = n;
      t.value = String(n);
    }
    if (sheetState.type === 'task') {
      const task = getTask(state, sheetState.taskId);
      if (!task) return;
      applyScheduleToTask(task, sched);
      sheetState.occDate = null;
      persist();
      render();
      refreshSheet();
    }
  }
}

function onSheetSubmit(e) {
  if (e.target.id === 'newTaskForm') { e.preventDefault(); createFromNewForm(); return; }
  if (e.target.id === 'addStepForm') { e.preventDefault(); addStepFromForm(); return; }
  if (e.target.id === 'tokenForm') { e.preventDefault(); saveTokenFromForm(); return; }
  if (e.target.id === 'oauthClientForm') {
    e.preventDefault();
    const inp = document.getElementById('oauthClientInput');
    const id = inp ? inp.value.trim() : '';
    if (!id) { if (inp) inp.focus(); return; }
    saveClientId(id);
    startOAuthFlow(id);
    return;
  }
}

function bindEvents() {
  $$('#tabbar .tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      if (!tab || tab === activeTab) return;
      activeTab = tab;
      if (tab === 'results') statsDay = statsDay || localDateStr();
      render();
      window.scrollTo(0, 0);
    });
  });

  $('#settingsBtn').addEventListener('click', () => openSheet({ type: 'settings' }));
  $('#fab').addEventListener('click', openNewSheet);

  const view = $('#view');
  view.addEventListener('click', onViewClick);
  view.addEventListener('change', onViewChange);

  const sheet = $('#sheet');
  sheet.addEventListener('click', onSheetClick);
  sheet.addEventListener('change', onSheetChange);
  sheet.addEventListener('submit', onSheetSubmit);
  sheet.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target && e.target.id === 'detailTitle') {
      e.preventDefault();
      e.target.blur();
    }
  });

  $('#sheetWrap').addEventListener('click', (e) => {
    if (e.target.id === 'sheetWrap' || e.target.id === 'sheetBackdrop') closeSheet();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && sheetState) closeSheet();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    updateElapsedLabels();
    if (oauthSession && oauthSession.stage === 'waiting' && sheetState && sheetState.type === 'oauth' && !oauthPolling) {
      clearTimeout(oauthTimer);
      oauthTimer = setTimeout(pollOAuth, 400);
    }
  });
}

function init() {
  bindEvents();
  render();
  setInterval(updateElapsedLabels, 500);
  bootstrapSync();
}

init();
