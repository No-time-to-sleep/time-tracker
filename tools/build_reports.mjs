import fs from 'node:fs';
import path from 'node:path';
import { normalizeData, buildReportRows, buildReportText } from '../js/core.js';

const root = process.cwd();
const dataPath = path.join(root, 'data.json');

let data = { version: 2, updatedAt: 0, tasks: [], marks: [], logs: [], timers: [] };
try {
  data = normalizeData(JSON.parse(fs.readFileSync(dataPath, 'utf8')));
} catch (e) {
  console.warn('Не удалось прочитать data.json:', e && e.message ? e.message : e);
}

const rows = buildReportRows(data);
const daysDir = path.join(root, 'reports', 'days');
fs.mkdirSync(daysDir, { recursive: true });

fs.writeFileSync(path.join(root, 'reports', 'all.txt'), buildReportText(data) + '\n', 'utf8');

const days = new Set(rows.map((r) => r.date));
for (const f of fs.readdirSync(daysDir)) {
  if (!f.endsWith('.txt')) continue;
  const d = f.slice(0, -4);
  if (!days.has(d)) fs.unlinkSync(path.join(daysDir, f));
}
for (const d of Array.from(days).sort()) {
  fs.writeFileSync(path.join(daysDir, d + '.txt'), buildReportText(data, { date: d }) + '\n', 'utf8');
}

console.log(`reports: ${rows.length} rows, ${days.size} day files`);
