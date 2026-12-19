// Общие функции: даты, расписание, слияние данных, отчёт.
// Модуль используется и в браузере, и в GitHub Action (Node), поэтому без DOM.

export const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
export const WEEKDAYS_FULL = ['понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота', 'воскресенье'];
export const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
export const MONTHS_NOM = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
export const MONTHS_SHORT = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
export const REPORT_HEADER = 'дата;день;событие;начало;окончание;длительность;средняя;статус';

export function pad(n) {
  return String(n).padStart(2, '0');
}

export function uid() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') return globalThis.crypto.randomUUID();
  return 'id_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

export function localDateStr(ts) {
  const d = new Date(ts == null ? Date.now() : ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function parseDateParts(dateStr) {
  const p = String(dateStr).split('-').map(Number);
  return { y: p[0], m: p[1], d: p[2] };
}

function dateUTC(dateStr) {
  const { y, m, d } = parseDateParts(dateStr);
  return new Date(Date.UTC(y, m - 1, d));
}

// 0 = понедельник, 6 = воскресенье
export function weekdayIndex(dateStr) {
  return (dateUTC(dateStr).getUTCDay() + 6) % 7;
}

export function weekdayShort(dateStr) {
  return WEEKDAYS[weekdayIndex(dateStr)];
}

export function daysInMonth(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function addDaysStr(dateStr, n) {
  const { y, m, d } = parseDateParts(dateStr);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

export function formatDateHuman(dateStr, withWeekday = false) {
  const { y, m, d } = parseDateParts(dateStr);
  let s = `${d} ${MONTHS_GEN[m - 1]}`;
  if (y !== new Date().getFullYear()) s += ` ${y}`;
  if (withWeekday) s = `${WEEKDAYS_FULL[weekdayIndex(dateStr)]}, ${s}`;
  return s;
}

export function formatDateShort(dateStr) {
  const { m, d } = parseDateParts(dateStr);
  return `${d} ${MONTHS_SHORT[m - 1]}`;
}

export function formatTimeLocal(ts) {
  const d = new Date(ts);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatDuration(ms) {
  const sec = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  if (sec < 60) return `${sec} с`;
  const min = Math.round(sec / 60);
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h > 0) return `${h} ч ${pad(m)} мин`;
  return `${m} мин`;
}

export function formatClock(ms) {
  const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export function median(arr) {
  if (!arr || !arr.length) return null;
  const a = arr.slice().sort((x, y) => x - y);
  const mid = Math.floor(a.length / 2);
  return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
}

export function pluralRu(n, one, few, many) {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b > 1 && b < 5) return few;
  if (b === 1) return one;
  return many;
}

function normRepeat(r) {
  if (!r || typeof r !== 'object') return null;
  if (r.type === 'daily') return { type: 'daily' };
  if (r.type === 'weekly') {
    const days = Array.from(new Set((Array.isArray(r.days) ? r.days : []).map(Number).filter((n) => n >= 0 && n <= 6))).sort((a, b) => a - b);
    return days.length ? { type: 'weekly', days } : null;
  }
  if (r.type === 'monthly') {
    const day = Math.min(31, Math.max(1, Math.round(Number(r.day) || 1)));
    return { type: 'monthly', day };
  }
  return null;
}

function validDate(v) {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
}

export function emptyData() {
  return { version: 2, updatedAt: Date.now(), tasks: [], marks: [], logs: [], timers: [] };
}

function mergeLists(listA, listB) {
  const map = new Map();
  for (const x of listA) map.set(x.id, x);
  for (const x of listB) {
    const cur = map.get(x.id);
    if (!cur || (x.updatedAt || 0) > (cur.updatedAt || 0)) map.set(x.id, x);
  }
  return Array.from(map.values());
}

export function normalizeData(raw) {
  const data = raw && typeof raw === 'object' ? raw : {};

  const tasks = [];
  for (const t of Array.isArray(data.tasks) ? data.tasks : []) {
    if (!t || !t.id || !t.title) continue;
    const steps = [];
    for (const s of Array.isArray(t.steps) ? t.steps : []) {
      if (!s || !s.id || !s.title) continue;
      steps.push({
        id: String(s.id),
        title: String(s.title),
        createdAt: Number(s.createdAt) || 0,
        updatedAt: Number(s.updatedAt) || Number(s.createdAt) || 0,
        deleted: !!s.deleted,
        date: validDate(s.date),
        done: !!s.done,
        doneAt: s.doneAt || null,
        doneDate: validDate(s.doneDate)
      });
    }
    steps.sort((a, b) => (a.createdAt - b.createdAt) || a.id.localeCompare(b.id));
    tasks.push({
      id: String(t.id),
      title: String(t.title),
      createdAt: Number(t.createdAt) || 0,
      updatedAt: Number(t.updatedAt) || Number(t.createdAt) || 0,
      deleted: !!t.deleted,
      repeat: normRepeat(t.repeat),
      date: validDate(t.date),
      done: !!t.done,
      doneAt: t.doneAt || null,
      doneDate: validDate(t.doneDate),
      steps
    });
  }
  tasks.sort((a, b) => (a.createdAt - b.createdAt) || a.id.localeCompare(b.id));

  const marks = [];
  for (const m of Array.isArray(data.marks) ? data.marks : []) {
    if (!m || !m.id || !m.taskId || !m.date) continue;
    marks.push({
      id: String(m.id),
      taskId: String(m.taskId),
      stepId: m.stepId ? String(m.stepId) : null,
      date: String(m.date),
      status: m.status === 'skipped' ? 'skipped' : 'done',
      source: m.source === 'timer' ? 'timer' : 'manual',
      createdAt: Number(m.createdAt) || 0,
      updatedAt: Number(m.updatedAt) || Number(m.createdAt) || 0,
      deleted: !!m.deleted
    });
  }
  marks.sort((a, b) => a.id.localeCompare(b.id));

  const logs = [];
  for (const l of Array.isArray(data.logs) ? data.logs : []) {
    if (!l || !l.id || !l.taskId) continue;
    const start = Number(l.start) || 0;
    const end = Number(l.end) || 0;
    logs.push({
      id: String(l.id),
      taskId: String(l.taskId),
      stepId: l.stepId ? String(l.stepId) : null,
      date: validDate(l.date) || localDateStr(start),
      start,
      end,
      startLocal: typeof l.startLocal === 'string' ? l.startLocal : formatTimeLocal(start),
      endLocal: typeof l.endLocal === 'string' ? l.endLocal : formatTimeLocal(end),
      duration: Math.max(0, Number(l.duration) || 0),
      createdAt: Number(l.createdAt) || start,
      updatedAt: Number(l.updatedAt) || start
    });
  }
  logs.sort((a, b) => (a.start - b.start) || a.id.localeCompare(b.id));

  const timers = [];
  for (const t of Array.isArray(data.timers) ? data.timers : []) {
    if (!t || !t.id || !t.taskId) continue;
    timers.push({
      id: String(t.id),
      taskId: String(t.taskId),
      stepId: t.stepId ? String(t.stepId) : null,
      occDate: validDate(t.occDate),
      firstStartedAt: Number(t.firstStartedAt) || 0,
      startedAt: t.startedAt == null ? null : Number(t.startedAt),
      accumulated: Math.max(0, Number(t.accumulated) || 0),
      updatedAt: Number(t.updatedAt) || 0,
      deleted: !!t.deleted
    });
  }
  timers.sort((a, b) => a.id.localeCompare(b.id));

  return { version: 2, updatedAt: Number(data.updatedAt) || 0, tasks, marks, logs, timers };
}

export function mergeData(a, b) {
  const A = normalizeData(a);
  const B = normalizeData(b);

  const taskA = new Map(A.tasks.map((t) => [t.id, t]));
  const taskB = new Map(B.tasks.map((t) => [t.id, t]));
  const ids = new Set([...taskA.keys(), ...taskB.keys()]);
  const tasks = [];
  for (const id of ids) {
    const ta = taskA.get(id);
    const tb = taskB.get(id);
    const base = !ta ? tb : !tb ? ta : ((tb.updatedAt || 0) > (ta.updatedAt || 0) ? tb : ta);
    const steps = mergeLists(ta ? ta.steps : [], tb ? tb.steps : []).map((s) => ({ ...s }));
    steps.sort((x, y) => (x.createdAt - y.createdAt) || x.id.localeCompare(y.id));
    tasks.push({ ...base, steps });
  }
  tasks.sort((x, y) => (x.createdAt - y.createdAt) || x.id.localeCompare(y.id));

  const marks = mergeLists(A.marks, B.marks).map((x) => ({ ...x }));
  const logs = mergeLists(A.logs, B.logs).map((x) => ({ ...x }));
  const timers = mergeLists(A.timers, B.timers).map((x) => ({ ...x }));

  return normalizeData({
    version: 2,
    updatedAt: Math.max(A.updatedAt || 0, B.updatedAt || 0),
    tasks,
    marks,
    logs,
    timers
  });
}

export function contentKey(data) {
  const d = normalizeData(data);
  return JSON.stringify({ tasks: d.tasks, marks: d.marks, logs: d.logs, timers: d.timers });
}

export function getTask(data, taskId) {
  return data.tasks.find((t) => t.id === taskId && !t.deleted) || null;
}

export function activeSteps(task) {
  return (task && task.steps ? task.steps : []).filter((s) => !s.deleted);
}

export function markId(taskId, stepId, date) {
  return `${taskId}|${stepId || ''}|${date}`;
}

export function findMark(data, taskId, stepId, date) {
  const id = markId(taskId, stepId, date);
  const m = data.marks.find((x) => x.id === id);
  return m && !m.deleted ? m : null;
}

export function getOccurrenceStatus(data, taskId, stepId, date) {
  const m = findMark(data, taskId, stepId, date);
  return m ? m.status : null;
}

export function itemStatus(data, task, step, occDate) {
  if (occDate) return getOccurrenceStatus(data, task.id, step ? step.id : null, occDate);
  if (step) return step.done ? 'done' : null;
  return task.done ? 'done' : null;
}

export function stepStatus(data, task, step) {
  if (step.date) return getOccurrenceStatus(data, task.id, step.id, step.date);
  return step.done ? 'done' : null;
}

export function matchesRepeat(repeat, dateStr) {
  if (!repeat) return false;
  if (repeat.type === 'daily') return true;
  if (repeat.type === 'weekly') return (repeat.days || []).includes(weekdayIndex(dateStr));
  if (repeat.type === 'monthly') {
    const { y, m, d } = parseDateParts(dateStr);
    return d === Math.min(repeat.day || 1, daysInMonth(y, m));
  }
  return false;
}

export function occurrencesForDate(data, dateStr) {
  const items = [];
  for (const task of data.tasks) {
    if (task.deleted) continue;
    const steps = activeSteps(task);
    if (steps.length) {
      for (const step of steps) {
        if (step.date === dateStr) {
          items.push({ task, step, taskId: task.id, stepId: step.id, occDate: dateStr, createdAt: step.createdAt || task.createdAt });
        }
      }
    } else if (task.repeat) {
      if (matchesRepeat(task.repeat, dateStr)) {
        items.push({ task, step: null, taskId: task.id, stepId: null, occDate: dateStr, createdAt: task.createdAt });
      }
    } else if (task.date === dateStr) {
      items.push({ task, step: null, taskId: task.id, stepId: null, occDate: dateStr, createdAt: task.createdAt });
    }
  }
  items.sort((a, b) => (a.createdAt - b.createdAt) ||
    String(a.taskId).localeCompare(String(b.taskId)) ||
    String(a.stepId || '').localeCompare(String(b.stepId || '')));
  return items;
}

export function overdueOccurrences(data, today) {
  const items = [];
  for (const task of data.tasks) {
    if (task.deleted) continue;
    const steps = activeSteps(task);
    if (steps.length) {
      for (const step of steps) {
        if (step.date && step.date < today && !getOccurrenceStatus(data, task.id, step.id, step.date)) {
          items.push({ task, step, taskId: task.id, stepId: step.id, occDate: step.date, overdue: true, createdAt: step.createdAt || task.createdAt });
        }
      }
    } else if (!task.repeat && task.date && task.date < today && !getOccurrenceStatus(data, task.id, null, task.date)) {
      items.push({ task, step: null, taskId: task.id, stepId: null, occDate: task.date, overdue: true, createdAt: task.createdAt });
    }
  }
  items.sort((a, b) => (a.occDate < b.occDate ? -1 : a.occDate > b.occDate ? 1 : 0) ||
    (a.createdAt - b.createdAt));
  return items;
}

export function eventName(data, taskId, stepId) {
  const task = data.tasks.find((t) => t.id === taskId);
  if (!task) return 'Удалённое дело';
  if (stepId) {
    const step = (task.steps || []).find((s) => s.id === stepId);
    return `${task.title} / ${step ? step.title : 'Пункт'}`;
  }
  return task.title;
}

export function itemTypicalMs(data, taskId, stepId) {
  const list = data.logs
    .filter((l) => l.taskId === taskId && (l.stepId || null) === (stepId || null))
    .sort((a, b) => a.start - b.start);
  const last5 = list.slice(-5).map((l) => l.duration);
  return last5.length ? median(last5) : null;
}

export function scheduleSummary(task) {
  if (!task) return '';
  if (task.repeat) {
    if (task.repeat.type === 'daily') return 'Каждый день';
    if (task.repeat.type === 'weekly') return (task.repeat.days || []).map((i) => WEEKDAYS[i]).join(', ');
    if (task.repeat.type === 'monthly') return `${task.repeat.day}-го числа`;
  }
  if (task.date) return formatDateShort(task.date);
  return '';
}

export function nextDateForRepeat(repeat, fromDate) {
  if (!repeat) return null;
  for (let i = 0; i < 400; i++) {
    const d = addDaysStr(fromDate, i);
    if (matchesRepeat(repeat, d)) return d;
  }
  return null;
}

function reportField(v) {
  return String(v == null ? '' : v).replace(/;/g, ',').replace(/\r?\n/g, ' ').trim();
}

export function buildReportRows(data) {
  const d = normalizeData(data);
  const rows = [];
  const logs = d.logs.slice().sort((a, b) => a.start - b.start);

  const logsByKey = new Map();
  for (const l of logs) {
    const k = `${l.taskId}|${l.stepId || ''}`;
    if (!logsByKey.has(k)) logsByKey.set(k, []);
    logsByKey.get(k).push(l);
  }
  const typical = new Map();
  for (const [k, arr] of logsByKey) typical.set(k, median(arr.slice(-5).map((l) => l.duration)));
  const avgStr = (taskId, stepId) => {
    const v = typical.get(`${taskId}|${stepId || ''}`);
    return v != null ? formatDuration(v) : '-';
  };

  const wd = (dateStr) => weekdayShort(dateStr).toLowerCase();

  for (const l of logs) {
    rows.push({
      date: l.date,
      weekday: wd(l.date),
      event: eventName(d, l.taskId, l.stepId),
      start: l.startLocal,
      end: l.endLocal,
      duration: formatDuration(l.duration),
      average: avgStr(l.taskId, l.stepId),
      status: 'готово',
      sortKey: l.start
    });
  }

  const loggedKeys = new Set(logs.map((l) => `${l.taskId}|${l.stepId || ''}|${l.date}`));
  for (const m of d.marks) {
    if (m.deleted) continue;
    const key = `${m.taskId}|${m.stepId || ''}|${m.date}`;
    if (m.status === 'done') {
      if (m.source === 'timer') continue;
      if (loggedKeys.has(key)) continue;
      rows.push({
        date: m.date,
        weekday: wd(m.date),
        event: eventName(d, m.taskId, m.stepId),
        start: '-', end: '-', duration: '-',
        average: avgStr(m.taskId, m.stepId),
        status: 'готово',
        sortKey: m.createdAt || 0
      });
    } else if (m.status === 'skipped') {
      rows.push({
        date: m.date,
        weekday: wd(m.date),
        event: eventName(d, m.taskId, m.stepId),
        start: '-', end: '-', duration: '-',
        average: avgStr(m.taskId, m.stepId),
        status: 'отменено',
        sortKey: m.createdAt || 0
      });
    }
  }

  // Задачи и пункты без даты, отмеченные выполненными вручную (без таймера).
  const loggedItems = new Set(logs.map((l) => `${l.taskId}|${l.stepId || ''}`));
  for (const task of d.tasks) {
    const steps = activeSteps(task);
    if (!steps.length) {
      if (task.done && task.doneDate && !loggedItems.has(`${task.id}|`)) {
        rows.push({
          date: task.doneDate,
          weekday: wd(task.doneDate),
          event: task.title,
          start: '-', end: '-', duration: '-',
          average: avgStr(task.id, null),
          status: 'готово',
          sortKey: task.doneAt || 0
        });
      }
    } else {
      for (const step of steps) {
        if (step.date) continue;
        if (!step.done || !step.doneDate) continue;
        if (loggedItems.has(`${task.id}|${step.id}`)) continue;
        rows.push({
          date: step.doneDate,
          weekday: wd(step.doneDate),
          event: `${task.title} / ${step.title}`,
          start: '-', end: '-', duration: '-',
          average: avgStr(task.id, step.id),
          status: 'готово',
          sortKey: step.doneAt || 0
        });
      }
    }
  }

  rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.sortKey - b.sortKey)));
  return rows;
}

export function buildReportText(data, opts = {}) {
  const { date, from, to } = opts;
  const rows = buildReportRows(data).filter((r) => {
    if (date) return r.date === date;
    if (from && r.date < from) return false;
    if (to && r.date > to) return false;
    return true;
  });
  const lines = [REPORT_HEADER];
  for (const r of rows) {
    lines.push([
      r.date, r.weekday, r.event, r.start, r.end, r.duration, r.average, r.status
    ].map(reportField).join(';'));
  }
  return lines.join('\n');
}
