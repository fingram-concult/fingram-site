#!/usr/bin/env node
// Проверка свежести данных индикаторов.
// Использование:
//   node scripts/check-freshness.mjs                 — проверить локальные src/data
//   node scripts/check-freshness.mjs --remote https://agladkikh.ru  — проверить прод
//
// Код возврата 1, если что-то устарело или отсутствует: в GitHub Actions это
// красный прогон и письмо на почту.

import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MSK_OFFSET_MS = 3 * 3600e3;

const args = process.argv.slice(2);
const remoteIndex = args.indexOf('--remote');
const remote = remoteIndex >= 0 ? String(args[remoteIndex + 1] || '').replace(/\/+$/, '') : '';

// Сколько дней может быть последней точке, прежде чем это станет ошибкой.
const RULES = {
  usd: { maxAgeDays: 4, minHistory: 200 },
  eur: { maxAgeDays: 4, minHistory: 200 },
  cny: { maxAgeDays: 4, minHistory: 200 },
  btc: { maxAgeDays: 3, minHistory: 60 },
  gold: { maxAgeDays: 5, minHistory: 200 },
  silver: { maxAgeDays: 5, minHistory: 200 },
  platinum: { maxAgeDays: 5, minHistory: 200 },
  oil: { maxAgeDays: 6, minHistory: 200 },
  keyRate: { maxAgeDays: 5, minHistory: 200 },
  ofz10: { maxAgeDays: 6, minHistory: 200 },
  cpi: { maxAgeDays: 45, minHistory: 100 },
  unemployment: { maxAgeDays: 400, minHistory: 20 },
};

const LABELS = {
  usd: 'Доллар',
  eur: 'Евро',
  cny: 'Юань',
  btc: 'BTC',
  gold: 'Золото',
  silver: 'Серебро',
  platinum: 'Платина',
  oil: 'Нефть Brent',
  keyRate: 'Ключевая ставка',
  ofz10: 'ОФЗ 10 лет',
  cpi: 'ИПЦ',
  unemployment: 'Безработица',
};

function mskNow() {
  return new Date(Date.now() + MSK_OFFSET_MS);
}

function parseAsOf(value) {
  if (!value) return null;
  const text = String(value);
  if (/^\d{4}-\d{2}$/.test(text)) {
    const [year, month] = text.split('-').map(Number);
    return new Date(Date.UTC(year, month, 0));
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    return new Date(`${text}T00:00:00Z`);
  }
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function ageDays(date) {
  if (!date) return Infinity;
  return Math.floor((mskNow().getTime() - date.getTime()) / 864e5);
}

function fmtDate(date) {
  if (!date) return '—';
  return date.toISOString().slice(0, 10);
}

async function loadJson(name) {
  if (remote) {
    const url = `${remote}/${name}`;
    const response = await fetch(url, {
      headers: { 'User-Agent': 'fingram-freshness/1.0' },
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    return response.json();
  }
  return JSON.parse(await readFile(resolve(ROOT, 'src/data', name), 'utf-8'));
}

function hasValue(id, item) {
  if (!item) return false;
  if (id === 'btc') return Number.isFinite(Number(item.rub));
  if (id === 'cpi') return Number.isFinite(Number(item.yoy)) || Number.isFinite(Number(item.mom));
  return Number.isFinite(Number(item.value));
}

async function main() {
  const target = remote || 'локальные src/data';
  const [snapshot, history] = await Promise.all([
    loadJson('indicators.json'),
    loadJson('indicators-history.json'),
  ]);

  const rows = [];
  const problems = [];

  const generated = new Date(snapshot.updatedAt || 0);
  const generatedAge = ageDays(generated);
  if (!Number.isFinite(generatedAge) || generatedAge > 2) {
    problems.push(`снимок собран ${snapshot.updatedAt || '—'}, это старше 2 дней`);
  }

  for (const id of Object.keys(RULES)) {
    const rule = RULES[id];
    const item = snapshot.items?.[id];
    const series = history.series?.[id] || [];
    const asOf = parseAsOf(item?.asOf);
    const age = ageDays(asOf);
    const valueOk = hasValue(id, item);
    const historyOk = series.length >= rule.minHistory;

    let status = 'ок';
    if (!item) {
      status = 'нет показателя';
    } else if (!valueOk) {
      status = 'нет значения';
    } else if (item.stale) {
      status = `источник молчит (${item.error || 'stale'})`;
    } else if (age > rule.maxAgeDays) {
      status = `устарело: ${age} дн. при пределе ${rule.maxAgeDays}`;
    } else if (!historyOk) {
      status = `короткая история: ${series.length} точек из ${rule.minHistory}`;
    }

    rows.push({
      id,
      label: LABELS[id],
      asOf: fmtDate(asOf),
      age,
      limit: rule.maxAgeDays,
      points: series.length,
      status,
    });

    if (status !== 'ок') problems.push(`${LABELS[id]} (${id}): ${status}, asOf ${item?.asOf ?? '—'}`);
  }

  const pad = (text, width) => String(text).padEnd(width);
  console.log(`Проверка: ${target}\n`);
  console.log(
    `${pad('Показатель', 16)} ${pad('asOf', 12)} ${pad('возраст', 9)} ${pad('предел', 8)} ${pad('точек', 7)} статус`,
  );
  for (const row of rows) {
    console.log(
      `${pad(row.label, 16)} ${pad(row.asOf, 12)} ${pad(row.age === Infinity ? '—' : `${row.age} дн.`, 9)} ` +
        `${pad(`${row.limit} дн.`, 8)} ${pad(row.points, 7)} ${row.status}`,
    );
  }

  if (problems.length) {
    console.log(`\nПРОБЛЕМЫ (${problems.length}):`);
    for (const problem of problems) console.log(` - ${problem}`);
    process.exitCode = 1;
    return;
  }

  console.log('\nВсе показатели свежие.');
}

main().catch((error) => {
  console.error(`Проверка не удалась: ${error.message}`);
  process.exitCode = 1;
});
