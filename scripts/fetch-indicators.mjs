#!/usr/bin/env node
/**
 * Daily market indicators snapshot.
 *
 * Sources:
 *  - CBR key rate: SOAP DailyInfo.asmx (KeyRate)
 *  - CBR FX: cbr-xml-daily.ru JSON, fallback to cbr.ru XML_daily.asp
 *  - Gold: MOEX ISS history GLDRUB_TOM (CETS)
 *  - RGBI / MCFTR: MOEX ISS history (SNDX / RTSI)
 *  - BTC: CoinGecko, fallback Binance + CBR USD
 *  - CPI: roschart.ru (Rosstat CPI, monthly index chain)
 *
 * Output:
 *  - src/data/indicators.json          current snapshot
 *  - src/data/indicators-history.json  daily series (one point per date)
 *
 * Usage:
 *   node scripts/fetch-indicators.mjs
 *   node scripts/fetch-indicators.mjs --json
 *   node scripts/fetch-indicators.mjs --backfill=7
 *   node scripts/fetch-indicators.mjs --no-history
 *   ROSCHART_API_KEY=rk_... node scripts/fetch-indicators.mjs
 */

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DEFAULT_OUT = `${ROOT}src/data/indicators.json`;
const DEFAULT_HISTORY = `${ROOT}src/data/indicators-history.json`;

const MSK_OFFSET_MS = 3 * 60 * 60 * 1000;
const ROSCHART_GROUP = 'de3e75f557d3979d';
const ROSCHART_KEY = process.env.ROSCHART_API_KEY || '';
const UA = 'fingram-indicators/1.0 (+https://agladkikh.ru)';

const args = new Set(process.argv.slice(2));
const getArg = (name) => {
  const prefix = `${name}=`;
  const found = process.argv.slice(2).find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : null;
};
const OUT = getArg('--out') || DEFAULT_OUT;
const HISTORY = getArg('--history') || DEFAULT_HISTORY;
const WRITE_HISTORY = !args.has('--no-history');
const PRINT_JSON = args.has('--json');
const STRICT = args.has('--strict');
const BACKFILL = Number(getArg('--backfill') || 0) || 0;

const warnings = [];

function mskNow(date = new Date()) {
  const shifted = new Date(date.getTime() + MSK_OFFSET_MS);
  const iso = shifted.toISOString();
  return {
    date: iso.slice(0, 10),
    time: iso.slice(11, 19),
    iso: `${iso.slice(0, 19)}+03:00`,
  };
}

function round(n, digits = 2) {
  if (!Number.isFinite(n)) return null;
  const p = 10 ** digits;
  return Math.round(n * p) / p;
}

function num(value) {
  if (typeof value === 'number') return value;
  if (value === null || value === undefined) return NaN;
  return Number.parseFloat(String(value).replace(/\s|\u00a0/g, '').replace(',', '.'));
}

function isoDaysAgo(days, from = new Date()) {
  const d = new Date(from.getTime() - days * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

function monthOffset(isoDate, months) {
  const parts = String(isoDate).slice(0, 10).split('-').map(Number);
  const [y, m] = parts;
  const d = parts[2] || 1;
  const date = new Date(Date.UTC(y, m - 1 + months, d));
  return date.toISOString().slice(0, 10);
}

async function request(url, options = {}) {
  const { timeout = 25000, retries = 1, ...init } = options;
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const res = await fetch(url, {
        ...init,
        headers: { 'User-Agent': UA, ...(init.headers || {}) },
        signal: AbortSignal.timeout(timeout),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new Error(`HTTP ${res.status} ${res.statusText}${body ? `: ${body.slice(0, 160)}` : ''}`);
      }
      return res;
    } catch (error) {
      lastError = error;
      if (attempt < retries) {
        await new Promise((resolve) => setTimeout(resolve, 1200));
      }
    }
  }
  throw lastError;
}

async function fetchText(url, options = {}) {
  const { encoding = 'utf-8', ...rest } = options;
  const res = await request(url, rest);
  const buffer = await res.arrayBuffer();
  return new TextDecoder(encoding).decode(buffer);
}

async function fetchJson(url, options = {}) {
  const text = await fetchText(url, { ...options, encoding: 'utf-8' });
  return JSON.parse(text);
}

function warn(source, message) {
  warnings.push({ source, message: String(message) });
  console.error(`[warn] ${source}: ${message}`);
}

/* ------------------------------------------------------------------ */
/* CBR FX                                                              */
/* ------------------------------------------------------------------ */

async function cbrFxFromMirror() {
  const json = await fetchJson('https://www.cbr-xml-daily.ru/daily_json.js');
  const asOf = String(json.Date || '').slice(0, 10);
  if (!asOf) throw new Error('no Date in daily_json.js');
  const result = {};
  for (const code of ['USD', 'EUR', 'CNY']) {
    const item = json.Valute?.[code];
    if (!item) throw new Error(`no ${code} in daily_json.js`);
    const nominal = num(item.Nominal) || 1;
    const value = num(item.Value) / nominal;
    if (!Number.isFinite(value) || value <= 0) throw new Error(`bad ${code} value`);
    result[code] = { value: round(value, 4), asOf };
  }
  return result;
}

async function cbrFxFromCbr() {
  const xml = await fetchText('https://www.cbr.ru/scripts/XML_daily.asp', {
    encoding: 'windows-1251',
  });
  const dateMatch = xml.match(/Date="(\d{2})\.(\d{2})\.(\d{4})"/);
  if (!dateMatch) throw new Error('no Date in XML_daily.asp');
  const asOf = `${dateMatch[3]}-${dateMatch[2]}-${dateMatch[1]}`;
  const result = {};
  const blocks = xml.matchAll(/<Valute\b[^>]*>([\s\S]*?)<\/Valute>/g);
  for (const block of blocks) {
    const inner = block[1];
    const code = inner.match(/<CharCode>([^<]+)<\/CharCode>/)?.[1];
    if (!code || !['USD', 'EUR', 'CNY'].includes(code)) continue;
    const nominal = num(inner.match(/<Nominal>([^<]+)<\/Nominal>/)?.[1]) || 1;
    const value = num(inner.match(/<Value>([^<]+)<\/Value>/)?.[1]) / nominal;
    if (Number.isFinite(value) && value > 0) result[code] = { value: round(value, 4), asOf };
  }
  for (const code of ['USD', 'EUR', 'CNY']) {
    if (!result[code]) throw new Error(`no ${code} in XML_daily.asp`);
  }
  return result;
}

async function getCbrFx() {
  try {
    const data = await cbrFxFromMirror();
    return { data, source: 'ЦБ РФ (cbr-xml-daily.ru)', url: 'https://www.cbr-xml-daily.ru/daily_json.js' };
  } catch (error) {
    warn('cbr-fx', `mirror failed: ${error.message}; trying cbr.ru XML`);
    const data = await cbrFxFromCbr();
    return { data, source: 'ЦБ РФ', url: 'https://www.cbr.ru/scripts/XML_daily.asp' };
  }
}

async function getCbrFxSeries(days = 7) {
  const map = new Map();
  for (let offset = days + 5; offset >= 0; offset -= 1) {
    const iso = isoDaysAgo(offset);
    const [year, month, day] = iso.split('-');
    const url = `https://www.cbr-xml-daily.ru/archive/${year}/${month}/${day}/daily_json.js`;
    try {
      const json = await fetchJson(url);
      const asOf = String(json.Date || '').slice(0, 10);
      if (!asOf) continue;
      const row = { date: asOf };
      for (const code of ['USD', 'EUR', 'CNY']) {
        const item = json.Valute?.[code];
        if (!item) continue;
        row[code.toLowerCase()] = round(num(item.Value) / (num(item.Nominal) || 1), 4);
      }
      if (row.usd && row.eur && row.cny) map.set(asOf, row);
    } catch (error) {
      if (!/404/.test(error.message)) warn('cbr-fx-history', `${iso}: ${error.message}`);
    }
  }
  return [...map.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-days);
}

/* ------------------------------------------------------------------ */
/* CBR key rate                                                        */
/* ------------------------------------------------------------------ */

async function getKeyRateSeries(days = 120) {
  const from = isoDaysAgo(days);
  const to = mskNow().date;
  const body = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">',
    '<soap:Body><KeyRate xmlns="http://web.cbr.ru/">',
    `<fromDate>${from}</fromDate><ToDate>${to}</ToDate>`,
    '</KeyRate></soap:Body></soap:Envelope>',
  ].join('');
  const xml = await fetchText('https://www.cbr.ru/DailyInfoWebServ/DailyInfo.asmx', {
    method: 'POST',
    headers: {
      'Content-Type': 'text/xml; charset=utf-8',
      SOAPAction: 'http://web.cbr.ru/KeyRate',
    },
    body,
  });
  const points = [];
  for (const match of xml.matchAll(/<KR\b[^>]*>\s*<DT>([^<]+)<\/DT>\s*<Rate>([^<]+)<\/Rate>\s*<\/KR>/g)) {
    const date = match[1].slice(0, 10);
    const value = num(match[2]);
    if (Number.isFinite(value)) points.push({ date, value });
  }
  points.sort((a, b) => a.date.localeCompare(b.date));
  if (!points.length) throw new Error('no KR rows in SOAP response');
  return points;
}

async function getKeyRate() {
  const points = await getKeyRateSeries();
  const last = points[points.length - 1];
  return { asOf: last.date, value: last.value };
}

/* ------------------------------------------------------------------ */
/* MOEX                                                                */
/* ------------------------------------------------------------------ */

async function moexHistory({ secid, board, engine, market, days = 60 }) {
  const from = isoDaysAgo(days);
  const boardPart = board ? `/boards/${board}` : '';
  const url =
    `https://iss.moex.com/iss/history/engines/${engine}/markets/${market}` +
    `${boardPart}/securities/${secid}.json?iss.meta=off&from=${from}`;
  const json = await fetchJson(url);
  const columns = json.history?.columns || [];
  const rows = json.history?.data || [];
  const idx = Object.fromEntries(columns.map((c, i) => [c, i]));
  if (idx.TRADEDATE === undefined || idx.CLOSE === undefined) {
    throw new Error('unexpected history columns');
  }
  const items = [];
  for (const row of rows) {
    const tradeDate = row[idx.TRADEDATE];
    const close = num(row[idx.CLOSE]);
    const rowBoard = idx.BOARDID === undefined ? null : row[idx.BOARDID];
    if (board && rowBoard && rowBoard !== board) continue;
    if (!tradeDate || !Number.isFinite(close) || close <= 0) continue;
    items.push({ date: tradeDate, close });
  }
  items.sort((a, b) => a.date.localeCompare(b.date));
  const today = mskNow().date;
  const completed = items.filter((item) => item.date < today);
  const source = completed.length ? completed : items;
  if (!source.length) throw new Error('no completed history rows');
  return source;
}

function closeFromSeries(history) {
  const last = history[history.length - 1];
  const previous = history[history.length - 2];
  const monthAgoDate = monthOffset(last.date, -1);
  let monthBase = null;
  for (let i = history.length - 2; i >= 0; i -= 1) {
    if (history[i].date <= monthAgoDate) {
      monthBase = history[i];
      break;
    }
  }
  const changeDay = previous ? round((last.close / previous.close - 1) * 100, 2) : null;
  const changeMonth = monthBase ? round((last.close / monthBase.close - 1) * 100, 2) : null;
  return { asOf: last.date, value: round(last.close, 4), changeDay, changeMonth };
}

async function getMoexClose(config) {
  return closeFromSeries(await moexHistory(config));
}

async function getBrentContract() {
  const json = await fetchJson(
    'https://iss.moex.com/iss/engines/futures/markets/forts/securities.json?iss.meta=off',
  );
  const columns = json.securities?.columns || [];
  const rows = json.securities?.data || [];
  const idx = Object.fromEntries(columns.map((column, index) => [column, index]));
  const today = mskNow().date;
  const candidates = rows
    .filter((row) => row[idx.ASSETCODE] === 'BR' && String(row[idx.LASTTRADEDATE]) >= today)
    .map((row) => ({ secid: row[idx.SECID], lastTradeDate: row[idx.LASTTRADEDATE] }))
    .sort((a, b) => String(a.lastTradeDate).localeCompare(String(b.lastTradeDate)));
  if (!candidates.length) throw new Error('no front-month BR futures');
  return candidates[0].secid;
}

async function getBrentSeries(days = 60) {
  const secid = await getBrentContract();
  const url =
    `https://iss.moex.com/iss/history/engines/futures/markets/forts/securities/${secid}.json` +
    `?iss.meta=off&from=${isoDaysAgo(days)}`;
  const json = await fetchJson(url);
  const columns = json.history?.columns || [];
  const rows = json.history?.data || [];
  const idx = Object.fromEntries(columns.map((column, index) => [column, index]));
  if (idx.TRADEDATE === undefined || idx.CLOSE === undefined) {
    throw new Error('unexpected Brent history columns');
  }
  const today = mskNow().date;
  const points = [];
  for (const row of rows) {
    const date = row[idx.TRADEDATE];
    const close = num(row[idx.SETTLEPRICE]) || num(row[idx.CLOSE]);
    if (!date || date >= today || !Number.isFinite(close) || close <= 0) continue;
    points.push({ date, close });
  }
  points.sort((a, b) => a.date.localeCompare(b.date));
  if (!points.length) throw new Error('no Brent history rows');
  return points;
}

async function getBrentClose() {
  return closeFromSeries(await getBrentSeries());
}

/* ------------------------------------------------------------------ */
/* BTC                                                                 */
/* ------------------------------------------------------------------ */

async function getBtc(usdRate) {
  const now = mskNow();
  try {
    const json = await fetchJson(
      'https://api.coingecko.com/api/v3/simple/price' +
        '?ids=bitcoin&vs_currencies=usd,rub&include_24hr_change=true&include_last_updated_at=true',
    );
    const btc = json.bitcoin;
    if (!btc) throw new Error('no bitcoin in response');
    return {
      rub: round(num(btc.rub), 2),
      usd: round(num(btc.usd), 2),
      change24h: round(num(btc.rub_24h_change ?? btc.usd_24h_change), 2),
      asOf: now.iso,
      asOfDate: now.date,
      source: 'CoinGecko',
      url: 'https://www.coingecko.com/en/coins/bitcoin',
    };
  } catch (error) {
    warn('btc', `CoinGecko failed: ${error.message}; trying Binance`);
  }

  const json = await fetchJson('https://api.binance.com/api/v3/ticker/24hr?symbol=BTCUSDT');
  const usd = num(json.lastPrice);
  const change24h = num(json.priceChangePercent);
  if (!Number.isFinite(usd) || usd <= 0) throw new Error('bad Binance lastPrice');
  if (!Number.isFinite(usdRate) || usdRate <= 0) throw new Error('no USD rate for BTC/RUB');
  return {
    rub: round(usd * usdRate, 2),
    usd: round(usd, 2),
    change24h: round(change24h, 2),
    asOf: now.iso,
    asOfDate: now.date,
    source: 'Binance + ЦБ РФ',
    url: 'https://www.binance.com/en/trade/BTC_USDT',
  };
}

async function getBtcSeries(days = 7) {
  const toMap = (prices) => {
    const map = new Map();
    for (const [ts, price] of prices || []) {
      const date = new Date(ts + MSK_OFFSET_MS).toISOString().slice(0, 10);
      map.set(date, price);
    }
    return map;
  };
  const base = 'https://api.coingecko.com/api/v3/coins/bitcoin/market_chart';
  const [rubJson, usdJson] = await Promise.all([
    fetchJson(`${base}?vs_currency=rub&days=${days}&interval=daily`),
    fetchJson(`${base}?vs_currency=usd&days=${days}&interval=daily`),
  ]);
  const rubMap = toMap(rubJson.prices);
  const usdMap = toMap(usdJson.prices);
  return [...rubMap.keys()]
    .sort()
    .map((date) => ({
      date,
      rub: round(rubMap.get(date), 2),
      usd: round(usdMap.get(date), 2),
    }))
    .slice(-days);
}

/* ------------------------------------------------------------------ */
/* CPI (Rosstat via roschart)                                          */
/* ------------------------------------------------------------------ */

const ROSCHART_HEADERS = ROSCHART_KEY ? { 'X-API-Key': ROSCHART_KEY } : {};

function isNextMonth(prev, next) {
  const [py, pm] = prev.split('-').map(Number);
  const [ny, nm] = next.split('-').map(Number);
  return (ny === py && nm === pm + 1) || (ny === py + 1 && pm === 12 && nm === 1);
}

async function loadCpiDataset() {
  const catalog = await fetchJson(
    `https://roschart.ru/api/catalog?group=${ROSCHART_GROUP}&limit=1`,
    { headers: ROSCHART_HEADERS },
  );
  const dsId = catalog.items?.[0]?.ds_id;
  if (!dsId) throw new Error('no dataset in roschart catalog');

  const dataset = await fetchJson(
    `https://roschart.ru/api/dataset/${encodeURIComponent(dsId)}?max_series=1`,
    { headers: ROSCHART_HEADERS },
  );
  const periods = dataset.dataset?.periods || [];
  const values = dataset.dataset?.series?.[0]?.values || [];
  const size = Math.min(periods.length, values.length);
  if (!size) throw new Error('empty roschart dataset');

  const tailPeriods = periods.slice(periods.length - size);
  const tailValues = values.slice(values.length - size);
  const pairs = [];
  for (let i = 0; i < size; i += 1) {
    const value = num(tailValues[i]);
    if (tailValues[i] === null || !Number.isFinite(value)) continue;
    pairs.push({ period: tailPeriods[i], value });
  }
  if (!pairs.length) throw new Error('no numeric CPI values');
  return { dsId, pairs };
}

function consecutiveMonths(pairs) {
  if (pairs.length < 2) return true;
  for (let i = 1; i < pairs.length; i += 1) {
    if (!isNextMonth(pairs[i - 1].period, pairs[i].period)) return false;
  }
  return true;
}

function yoyFromMonths(window) {
  const product = window.reduce((acc, item) => acc * (item.value / 100), 1);
  return round((product - 1) * 100, 2);
}

async function getCpi() {
  const { dsId, pairs } = await loadCpiDataset();
  const last = pairs[pairs.length - 1];
  const mom = round(last.value - 100, 2);

  const last12 = pairs.slice(-12);
  let yoy = null;
  if (last12.length === 12 && consecutiveMonths(last12)) {
    yoy = yoyFromMonths(last12);
  } else if (last12.length === 12) {
    warn('cpi', 'last 12 months are not consecutive, YoY skipped');
  } else {
    warn('cpi', `only ${last12.length} months available, YoY skipped`);
  }

  return {
    yoy,
    mom,
    asOf: last.period,
    datasetId: dsId,
    source: 'Росстат (через roschart.ru)',
    url: `https://roschart.ru/dataset/${dsId}`,
  };
}

async function getCpiSeries(months = 12) {
  const { pairs } = await loadCpiDataset();
  const points = [];
  for (let i = 11; i < pairs.length; i += 1) {
    const window = pairs.slice(i - 11, i + 1);
    if (!consecutiveMonths(window)) continue;
    points.push({
      date: pairs[i].period,
      yoy: yoyFromMonths(window),
      mom: round(pairs[i].value - 100, 2),
    });
  }
  return points.slice(-months);
}

/* ------------------------------------------------------------------ */
/* Snapshot / history                                                  */
/* ------------------------------------------------------------------ */

function item(value, extra = {}) {
  return { ...value, stale: false, ...extra };
}

async function readJsonIfExists(path) {
  try {
    return JSON.parse(await readFile(path, 'utf-8'));
  } catch {
    return null;
  }
}

function historyPoint(id, entry) {
  switch (id) {
    case 'keyRate':
      return { date: entry.asOf, value: entry.value };
    case 'usd':
    case 'eur':
    case 'cny':
      return { date: entry.asOf, value: entry.value };
    case 'gold':
    case 'silver':
    case 'oil':
    case 'platinum':
    case 'rgbi':
    case 'mcftr':
      return {
        date: entry.asOf,
        value: entry.value,
        changeDay: entry.changeDay,
        changeMonth: entry.changeMonth,
      };
    case 'btc':
      return {
        date: entry.asOfDate,
        rub: entry.rub,
        usd: entry.usd,
        change24h: entry.change24h,
      };
    case 'cpi':
      return { date: entry.asOf, yoy: entry.yoy, mom: entry.mom };
    default:
      return null;
  }
}

function trimHistory(points) {
  if (!points.length) return points;
  const sorted = [...points].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const lastDate = String(sorted[sorted.length - 1].date);
  const lastMonth = lastDate.length === 7 ? `${lastDate}-01` : lastDate.slice(0, 10);
  const cutoffMonth = monthOffset(lastMonth, -24).slice(0, 7);
  return sorted
    .filter((point) => String(point.date).slice(0, 7) >= cutoffMonth)
    .slice(-800);
}

function mergeHistory(previous, items) {
  const series = { ...(previous?.series || {}) };
  for (const [id, entry] of Object.entries(items)) {
    if (!entry || entry.stale || entry.value === null) continue;
    if (id === 'btc' && entry.rub === null) continue;
    if (id === 'cpi' && entry.yoy === null && entry.mom === null) continue;
    const point = historyPoint(id, entry);
    if (!point || !point.date) continue;
    const current = (series[id] || []).filter((p) => String(p.date) !== String(point.date));
    current.push(point);
    series[id] = trimHistory(current);
  }
  return series;
}

function formatValue(id, entry) {
  if (!entry || entry.value === undefined) {
    if (id === 'btc') return entry?.rub == null ? '—' : `${entry.rub.toLocaleString('ru-RU')} ₽ / $${entry.usd}`;
    if (id === 'cpi') {
      if (entry?.yoy == null && entry?.mom == null) return '—';
      return `${entry.yoy ?? '—'}% г/г, ${entry.mom ?? '—'}% м/м`;
    }
    return entry?.value == null ? '—' : String(entry.value);
  }
  const suffix = entry.unit ? ` ${entry.unit}` : '';
  let text = `${entry.value.toLocaleString('ru-RU')}${suffix}`;
  if (entry.changeDay != null) text += ` (день ${entry.changeDay > 0 ? '+' : ''}${entry.changeDay}%)`;
  return text;
}

/* ------------------------------------------------------------------ */
/* Backfill                                                            */
/* ------------------------------------------------------------------ */

function mergePoints(series, id, points) {
  if (!points || !points.length) return;
  const incomingDates = new Set(points.map((point) => String(point.date)));
  const kept = (series[id] || []).filter((point) => !incomingDates.has(String(point.date)));
  series[id] = trimHistory([...kept, ...points]);
}

function pointsFromCloseSeries(history) {
  return history.map((entry, index) => {
    const previous = history[index - 1] || null;
    const monthAgoDate = monthOffset(entry.date, -1);
    let monthBase = null;
    for (let j = index - 1; j >= 0; j -= 1) {
      if (history[j].date <= monthAgoDate) {
        monthBase = history[j];
        break;
      }
    }
    return {
      date: entry.date,
      value: round(entry.close, 4),
      changeDay: previous ? round((entry.close / previous.close - 1) * 100, 2) : null,
      changeMonth: monthBase ? round((entry.close / monthBase.close - 1) * 100, 2) : null,
    };
  });
}

async function backfillHistory(series, days) {
  const next = { ...series };

  try {
    const fx = await getCbrFxSeries(days);
    mergePoints(next, 'usd', fx.filter((r) => r.usd != null).map((r) => ({ date: r.date, value: r.usd })));
    mergePoints(next, 'eur', fx.filter((r) => r.eur != null).map((r) => ({ date: r.date, value: r.eur })));
    mergePoints(next, 'cny', fx.filter((r) => r.cny != null).map((r) => ({ date: r.date, value: r.cny })));
  } catch (error) {
    warn('backfill-fx', error.message);
  }

  try {
    const keyRate = await getKeyRateSeries(Math.max(days + 10, 30));
    mergePoints(next, 'keyRate', keyRate);
  } catch (error) {
    warn('backfill-key-rate', error.message);
  }

  const moexConfigs = {
    gold: { secid: 'GLDRUB_TOM', board: 'CETS', engine: 'currency', market: 'selt' },
    silver: { secid: 'SLVRUB_TOM', board: 'CETS', engine: 'currency', market: 'selt' },
    platinum: { secid: 'PLTRUB_TOM', board: 'CETS', engine: 'currency', market: 'selt' },
    rgbi: { secid: 'RGBI', board: 'SNDX', engine: 'stock', market: 'index' },
    mcftr: { secid: 'MCFTR', board: 'RTSI', engine: 'stock', market: 'index' },
  };
  for (const [id, config] of Object.entries(moexConfigs)) {
    try {
      const history = await moexHistory({ ...config, days: Math.max(days + 40, 60) });
      mergePoints(next, id, pointsFromCloseSeries(history).slice(-days));
    } catch (error) {
      warn(`backfill-${id}`, error.message);
    }
  }

  try {
    const history = await getBrentSeries(Math.max(days + 40, 60));
    mergePoints(next, 'oil', pointsFromCloseSeries(history).slice(-days));
  } catch (error) {
    warn('backfill-oil', error.message);
  }

  try {
    const btc = await getBtcSeries(days);
    const points = btc.map((entry, index) => {
      const previous = btc[index - 1] || null;
      return {
        date: entry.date,
        rub: entry.rub,
        usd: entry.usd,
        change24h:
          previous && previous.rub ? round((entry.rub / previous.rub - 1) * 100, 2) : null,
      };
    });
    mergePoints(next, 'btc', points);
  } catch (error) {
    warn('backfill-btc', error.message);
  }

  try {
    const cpi = await getCpiSeries(Math.max(days, 12));
    mergePoints(next, 'cpi', cpi);
  } catch (error) {
    warn('backfill-cpi', error.message);
  }

  return next;
}

/* ------------------------------------------------------------------ */
/* Main                                                                */
/* ------------------------------------------------------------------ */

async function main() {
  const previous = await readJsonIfExists(OUT);
  const previousHistory = await readJsonIfExists(HISTORY);
  const items = {};
  const now = mskNow();

  let fx = null;
  try {
    fx = await getCbrFx();
    for (const code of ['USD', 'EUR', 'CNY']) {
      const id = code.toLowerCase();
      items[id] = item({
        value: fx.data[code].value,
        unit: '₽',
        asOf: fx.data[code].asOf,
        source: fx.source,
        url: fx.url,
      });
    }
  } catch (error) {
    warn('cbr-fx', error.message);
    for (const id of ['usd', 'eur', 'cny']) {
      const prev = previous?.items?.[id];
      items[id] = prev
        ? { ...prev, stale: true, error: String(error.message) }
        : { value: null, unit: '₽', asOf: null, source: 'ЦБ РФ', stale: true, error: String(error.message) };
    }
  }

  try {
    const keyRate = await getKeyRate();
    items.keyRate = item({
      value: round(keyRate.value, 2),
      unit: '%',
      asOf: keyRate.asOf,
      source: 'ЦБ РФ',
      url: 'https://www.cbr.ru/hd_base/KeyRate/',
    });
  } catch (error) {
    warn('key-rate', error.message);
    const prev = previous?.items?.keyRate;
    items.keyRate = prev
      ? { ...prev, stale: true, error: String(error.message) }
      : { value: null, unit: '%', asOf: null, source: 'ЦБ РФ', stale: true, error: String(error.message) };
  }

  const metals = {
    gold: { secid: 'GLDRUB_TOM', unit: '₽/г' },
    silver: { secid: 'SLVRUB_TOM', unit: '₽/г' },
    platinum: { secid: 'PLTRUB_TOM', unit: '₽/г' },
  };
  for (const [id, config] of Object.entries(metals)) {
    try {
      const value = await getMoexClose({
        secid: config.secid,
        board: 'CETS',
        engine: 'currency',
        market: 'selt',
      });
      items[id] = item({
        ...value,
        unit: config.unit,
        source: 'MOEX',
        url: `https://www.moex.com/ru/issue.aspx?board=CETS&code=${config.secid}`,
      });
    } catch (error) {
      warn(id, error.message);
      const prev = previous?.items?.[id];
      items[id] = prev
        ? { ...prev, stale: true, error: String(error.message) }
        : { value: null, unit: config.unit, asOf: null, source: 'MOEX', stale: true, error: String(error.message) };
    }
  }

  try {
    const oil = await getBrentClose();
    items.oil = item({
      ...oil,
      unit: '$ / барр.',
      source: 'MOEX (Brent)',
      url: 'https://www.moex.com/ru/derivatives/commodity.aspx',
    });
  } catch (error) {
    warn('oil', error.message);
    const prev = previous?.items?.oil;
    items.oil = prev
      ? { ...prev, stale: true, error: String(error.message) }
      : { value: null, unit: '$ / барр.', asOf: null, source: 'MOEX (Brent)', stale: true, error: String(error.message) };
  }

  for (const [id, config] of Object.entries({
    rgbi: { secid: 'RGBI', board: 'SNDX', label: 'RGBI' },
    mcftr: { secid: 'MCFTR', board: 'RTSI', label: 'MCFTR' },
  })) {
    try {
      const value = await getMoexClose({
        secid: config.secid,
        board: config.board,
        engine: 'stock',
        market: 'index',
      });
      items[id] = item({
        ...value,
        unit: 'п.',
        source: 'MOEX ISS',
        url: `https://www.moex.com/ru/index/${config.secid}`,
      });
    } catch (error) {
      warn(id, error.message);
      const prev = previous?.items?.[id];
      items[id] = prev
        ? { ...prev, stale: true, error: String(error.message) }
        : { value: null, unit: 'п.', asOf: null, source: 'MOEX ISS', stale: true, error: String(error.message) };
    }
  }

  try {
    const btc = await getBtc(fx?.data?.USD?.value);
    items.btc = item(btc);
  } catch (error) {
    warn('btc', error.message);
    const prev = previous?.items?.btc;
    items.btc = prev
      ? { ...prev, stale: true, error: String(error.message) }
      : { rub: null, usd: null, change24h: null, asOf: null, source: 'CoinGecko', stale: true, error: String(error.message) };
  }

  try {
    const cpi = await getCpi();
    items.cpi = item(cpi);
  } catch (error) {
    warn('cpi', error.message);
    const prev = previous?.items?.cpi;
    items.cpi = prev
      ? { ...prev, stale: true, error: String(error.message) }
      : { yoy: null, mom: null, asOf: null, source: 'Росстат', stale: true, error: String(error.message) };
  }

  const order = [
    'usd',
    'eur',
    'cny',
    'btc',
    'gold',
    'silver',
    'oil',
    'platinum',
    'keyRate',
    'cpi',
    'rgbi',
    'mcftr',
  ];
  const sortedItems = {};
  for (const id of order) sortedItems[id] = items[id];

  const snapshot = {
    updatedAt: now.iso,
    updatedDate: now.date,
    order,
    items: sortedItems,
    warnings,
  };

  await mkdir(dirname(OUT), { recursive: true });
  await writeFile(OUT, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf-8');

  if (WRITE_HISTORY) {
    let baseSeries = previousHistory?.series || {};
    if (BACKFILL > 0) {
      baseSeries = await backfillHistory(baseSeries, BACKFILL);
    }
    const history = {
      updatedAt: now.iso,
      series: mergeHistory({ series: baseSeries }, sortedItems),
    };
    await mkdir(dirname(HISTORY), { recursive: true });
    await writeFile(HISTORY, `${JSON.stringify(history, null, 2)}\n`, 'utf-8');
  }

  if (PRINT_JSON) {
    console.log(JSON.stringify(snapshot, null, 2));
  } else {
    const labels = {
      keyRate: 'Ключевая ставка',
      usd: 'USD',
      eur: 'EUR',
      cny: 'CNY',
      gold: 'Золото (MOEX)',
      silver: 'Серебро (MOEX)',
      oil: 'Нефть Brent',
      platinum: 'Платина (MOEX)',
      rgbi: 'RGBI',
      mcftr: 'MCFTR',
      btc: 'BTC',
      cpi: 'ИПЦ',
    };
    console.log(`\nСрез: ${now.date} ${now.time} МСК\n`);
    for (const id of order) {
      const entry = sortedItems[id];
      const stale = entry?.stale ? '  [stale]' : '';
      console.log(
        `${labels[id].padEnd(18)} ${formatValue(id, entry).padEnd(28)} ` +
          `asOf ${String(entry?.asOf ?? '—').padEnd(20)} ${entry?.source ?? ''}${stale}`,
      );
    }
    if (warnings.length) {
      console.log(`\nПредупреждений: ${warnings.length}`);
    }
    console.log(`\nЗаписано: ${OUT}${WRITE_HISTORY ? `\nИстория:  ${HISTORY}` : ''}`);
  }

  if (STRICT && warnings.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
