#!/usr/bin/env node
/**
 * Daily market indicators snapshot.
 *
 * Sources:
 *  - CBR key rate: SOAP DailyInfo.asmx (KeyRate)
 *  - CBR FX: cbr-xml-daily.ru JSON, fallback to cbr.ru XML_daily.asp
 *  - CBR FX history: cbr.ru XML_dynamic.asp (USD / EUR / CNY)
 *  - Precious metals: cbr.ru xml_metall.asp (учётные цены, ₽ за грамм)
 *  - OFZ 10y: cbr.ru hd_base/zcyc_params (кривая бескупонной доходности)
 *  - Brent: Yahoo Finance BZ=F (front-month futures)
 *  - BTC: CoinGecko, fallback Binance + CBR USD
 *  - CPI: roschart.ru (Rosstat CPI, monthly index chain)
 *  - Unemployment: roschart.ru (Rosstat annual rate)
 *
 * Output:
 *  - src/data/indicators.json          current snapshot
 *  - src/data/indicators-history.json  daily series (one point per date)
 *
 * Usage:
 *   node scripts/fetch-indicators.mjs
 *   node scripts/fetch-indicators.mjs --json
 *   node scripts/fetch-indicators.mjs --days=730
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
const HISTORY_DAYS = Math.max(Number(getArg('--days') || getArg('--backfill') || 0) || 1825, 90);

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

function cbrDate(iso) {
  const [year, month, day] = iso.split('-');
  return `${day}/${month}/${year}`;
}

function cbrDateDots(iso) {
  const [year, month, day] = iso.split('-');
  return `${day}.${month}.${year}`;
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

const CBR_FX_IDS = { usd: 'R01235', eur: 'R01239', cny: 'R01375' };

async function getCbrFxSeries(days = 1825) {
  const from = cbrDate(isoDaysAgo(days));
  const to = cbrDate(mskNow().date);
  const result = {};
  for (const [id, valNmRq] of Object.entries(CBR_FX_IDS)) {
    const xml = await fetchText(
      `https://www.cbr.ru/scripts/XML_dynamic.asp?date_req1=${from}&date_req2=${to}&VAL_NM_RQ=${valNmRq}`,
      { encoding: 'windows-1251', timeout: 60000 },
    );
    const points = [];
    for (const match of xml.matchAll(
      /<Record Date="(\d{2})\.(\d{2})\.(\d{4})"[^>]*>\s*<Nominal>([^<]+)<\/Nominal>\s*<Value>([^<]+)<\/Value>/g,
    )) {
      const date = `${match[3]}-${match[2]}-${match[1]}`;
      const nominal = num(match[4]) || 1;
      const value = num(match[5]) / nominal;
      if (Number.isFinite(value) && value > 0) points.push({ date, value: round(value, 4) });
    }
    points.sort((a, b) => a.date.localeCompare(b.date));
    if (!points.length) throw new Error(`no rows for ${id}`);
    result[id] = points;
  }
  return result;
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

async function getKeyRateSeriesSafe(days = 120) {
  try {
    return await getKeyRateSeries(days);
  } catch (error) {
    // SOAP may reject long ranges; fall back to the last year.
    if (days <= 400) throw error;
    warn('key-rate', `${error.message}; retrying with 400 days`);
    return getKeyRateSeries(400);
  }
}

/* ------------------------------------------------------------------ */
/* Precious metals (CBR accounting prices, RUB per gram)               */
/* ------------------------------------------------------------------ */

const METALS = {
  gold: { code: '1', unit: '₽/г', digits: 0 },
  silver: { code: '2', unit: '₽/г', digits: 2 },
  platinum: { code: '3', unit: '₽/г', digits: 0 },
};

async function getCbrMetalsSeries(days = 1825) {
  const from = cbrDate(isoDaysAgo(days));
  const to = cbrDate(mskNow().date);
  const xml = await fetchText(
    `https://www.cbr.ru/scripts/xml_metall.asp?date_req1=${from}&date_req2=${to}`,
    { encoding: 'windows-1251', timeout: 90000 },
  );
  const series = { gold: [], silver: [], platinum: [] };
  const byCode = Object.fromEntries(Object.entries(METALS).map(([id, cfg]) => [cfg.code, id]));
  for (const match of xml.matchAll(/<Record Date="([^"]+)" Code="(\d)">([\s\S]*?)<\/Record>/g)) {
    const id = byCode[match[2]];
    if (!id) continue;
    const [day, month, year] = match[1].split('.');
    const date = `${year}-${month}-${day}`;
    const sell = num(match[3].match(/<Sell>([^<]+)<\/Sell>/)?.[1]);
    const buy = num(match[3].match(/<Buy>([^<]+)<\/Buy>/)?.[1]);
    const value = Number.isFinite(sell) && sell > 0 ? sell : buy;
    if (!Number.isFinite(value) || value <= 0) continue;
    series[id].push({ date, value: round(value, 4) });
  }
  for (const [id, points] of Object.entries(series)) {
    points.sort((a, b) => a.date.localeCompare(b.date));
    if (!points.length) throw new Error(`no ${id} rows in xml_metall`);
  }
  return series;
}

/* ------------------------------------------------------------------ */
/* OFZ 10y yield (CBR zero-coupon yield curve)                         */
/* ------------------------------------------------------------------ */

const ZCYC_YEARS_COLUMN = 9; // 0.25, 0.5, 0.75, 1, 2, 3, 5, 7, 10, 15, 20, 30

async function getOfz10Series(days = 1825) {
  const from = cbrDateDots(isoDaysAgo(days));
  const to = cbrDateDots(mskNow().date);
  const html = await fetchText(
    `https://www.cbr.ru/hd_base/zcyc_params/?UniDbQuery.Posted=True&UniDbQuery.From=${from}&UniDbQuery.To=${to}`,
    { encoding: 'windows-1251', timeout: 120000 },
  );
  const points = [];
  for (const chunk of html.split('<tr')) {
    const stamp = chunk.match(/DateTo=(\d{2})\.(\d{2})\.(\d{4})/);
    if (!stamp) continue;
    const cells = [...chunk.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) =>
      m[1].replace(/<[^>]+>/g, '').trim(),
    );
    const value = num(cells[ZCYC_YEARS_COLUMN]);
    if (!Number.isFinite(value) || value <= 0) continue;
    points.push({ date: `${stamp[3]}-${stamp[2]}-${stamp[1]}`, value: round(value, 2) });
  }
  points.sort((a, b) => a.date.localeCompare(b.date));
  if (!points.length) throw new Error('no yield curve rows');
  return points;
}

/* ------------------------------------------------------------------ */
/* Brent (Yahoo Finance)                                               */
/* ------------------------------------------------------------------ */

function yahooRange(days) {
  if (days > 400) return '5y';
  if (days > 100) return '1y';
  if (days > 35) return '6mo';
  return '3mo';
}

async function getBrentSeries(days = 1825) {
  const url =
    'https://query1.finance.yahoo.com/v8/finance/chart/BZ=F' +
    `?range=${yahooRange(days)}&interval=1d&includePrePost=false`;
  const json = await fetchJson(url, { timeout: 40000, retries: 2 });
  const result = json.chart?.result?.[0];
  const stamps = result?.timestamp || [];
  const closes = result?.indicators?.quote?.[0]?.close || [];
  const today = mskNow().date;
  const points = [];
  for (let i = 0; i < stamps.length; i += 1) {
    const close = num(closes[i]);
    if (!Number.isFinite(close) || close <= 0) continue;
    const date = new Date(stamps[i] * 1000 + MSK_OFFSET_MS).toISOString().slice(0, 10);
    if (date >= today) continue;
    points.push({ date, value: round(close, 2) });
  }
  points.sort((a, b) => a.date.localeCompare(b.date));
  if (!points.length) throw new Error('no Brent rows from Yahoo');
  return points;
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

async function getBtcSeries(days = 30) {
  // Public CoinGecko API caps daily history at 365 days.
  const span = Math.min(days, 365);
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
    fetchJson(`${base}?vs_currency=rub&days=${span}&interval=daily`),
    fetchJson(`${base}?vs_currency=usd&days=${span}&interval=daily`),
  ]);
  const rubMap = toMap(rubJson.prices);
  const usdMap = toMap(usdJson.prices);
  const points = [...rubMap.keys()]
    .sort()
    .map((date) => ({
      date,
      rub: round(rubMap.get(date), 2),
      usd: round(usdMap.get(date), 2),
    }));
  if (!points.length) throw new Error('no CoinGecko series');
  return points;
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

async function getCpiSeries(months = 60) {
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
/* Unemployment (Rosstat annual rate, roschart HTML table)             */
/* ------------------------------------------------------------------ */

async function getUnemploymentSeries() {
  const url = 'https://roschart.ru/pokazateli/uroven-bezraboticy-po-godam';
  const html = await fetchText(url, { timeout: 40000 });
  const points = [];
  for (const chunk of html.split('<tr')) {
    const cells = [...chunk.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) =>
      m[1].replace(/<[^>]+>/g, '').trim(),
    );
    if (cells.length < 2) continue;
    const year = cells[0];
    if (!/^\d{4}$/.test(year)) continue;
    const value = num(cells[1].replace('%', ''));
    if (!Number.isFinite(value) || value <= 0) continue;
    points.push({ date: `${year}-12-31`, value: round(value, 1) });
  }
  points.sort((a, b) => a.date.localeCompare(b.date));
  if (points.length < 3) throw new Error('no unemployment rows');
  return { points, url };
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

function lastClose(points) {
  const last = points[points.length - 1];
  const previous = points[points.length - 2];
  const monthAgoDate = monthOffset(last.date, -1);
  let monthBase = null;
  for (let i = points.length - 2; i >= 0; i -= 1) {
    if (points[i].date <= monthAgoDate) {
      monthBase = points[i];
      break;
    }
  }
  return {
    asOf: last.date,
    value: round(last.value, 4),
    changeDay: previous ? round((last.value / previous.value - 1) * 100, 2) : null,
    changeMonth: monthBase ? round((last.value / monthBase.value - 1) * 100, 2) : null,
  };
}

function lastDiff(points) {
  const last = points[points.length - 1];
  const previous = points[points.length - 2];
  return {
    asOf: last.date,
    value: round(last.value, 4),
    changePrev: previous ? round(last.value - previous.value, 2) : null,
  };
}

function lastDiffDay(points) {
  const { changePrev, ...rest } = lastDiff(points);
  return { ...rest, changeDay: changePrev };
}

function historyPoint(id, entry) {
  switch (id) {
    case 'keyRate':
    case 'ofz10':
    case 'unemployment':
      return { date: entry.asOf, value: entry.value };
    case 'usd':
    case 'eur':
    case 'cny':
      return { date: entry.asOf, value: entry.value };
    case 'gold':
    case 'silver':
    case 'oil':
    case 'platinum':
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

const HISTORY_MONTHS = Math.round(HISTORY_DAYS / 30) + 2;

function trimHistory(points) {
  if (!points.length) return points;
  const sorted = [...points].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  if (sorted.length <= 100) return sorted;
  const lastDate = String(sorted[sorted.length - 1].date);
  const lastMonth = lastDate.length === 7 ? `${lastDate}-01` : lastDate.slice(0, 10);
  const cutoffMonth = monthOffset(lastMonth, -HISTORY_MONTHS).slice(0, 7);
  return sorted
    .filter((point) => String(point.date).slice(0, 7) >= cutoffMonth)
    .slice(-Math.round(HISTORY_DAYS * 0.8));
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
  if (id === 'ofz10' && entry.changeDay != null) {
    text += ` (день ${entry.changeDay > 0 ? '+' : ''}${entry.changeDay} п.п.)`;
  } else if (entry.changePrev != null) {
    text += ` (г/г ${entry.changePrev > 0 ? '+' : ''}${entry.changePrev} п.п.)`;
  } else if (entry.changeDay != null) {
    text += ` (день ${entry.changeDay > 0 ? '+' : ''}${entry.changeDay}%)`;
  }
  return text;
}

/* ------------------------------------------------------------------ */
/* History serialisation (one point per line, stable order)            */
/* ------------------------------------------------------------------ */

function stringifyHistory(history) {
  const ids = Object.keys(history.series);
  const lines = ['{', `  "updatedAt": ${JSON.stringify(history.updatedAt)},`, '  "series": {'];
  ids.forEach((id, index) => {
    const points = history.series[id] || [];
    lines.push(`    ${JSON.stringify(id)}: [`);
    points.forEach((point, i) => {
      lines.push(`      ${JSON.stringify(point)}${i === points.length - 1 ? '' : ','}`);
    });
    lines.push(`    ]${index === ids.length - 1 ? '' : ','}`);
  });
  lines.push('  }', '}');
  return `${lines.join('\n')}\n`;
}

function mergePoints(series, id, points) {
  if (!points || !points.length) return;
  const incomingDates = new Set(points.map((point) => String(point.date)));
  const kept = (series[id] || []).filter((point) => !incomingDates.has(String(point.date)));
  series[id] = trimHistory([...kept, ...points]);
}

/* ------------------------------------------------------------------ */
/* Main                                                                */
/* ------------------------------------------------------------------ */

async function main() {
  const previous = await readJsonIfExists(OUT);
  const previousHistory = await readJsonIfExists(HISTORY);
  const items = {};
  const series = { ...(previousHistory?.series || {}) };
  const now = mskNow();

  const stale = (id, fallback, error) => {
    const prev = previous?.items?.[id];
    return prev ? { ...prev, stale: true, error: String(error.message) } : { ...fallback, stale: true, error: String(error.message) };
  };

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
      items[id] = stale(id, { value: null, unit: '₽', asOf: null, source: 'ЦБ РФ' }, error);
    }
  }

  try {
    const fxSeries = await getCbrFxSeries(HISTORY_DAYS);
    for (const [id, points] of Object.entries(fxSeries)) mergePoints(series, id, points);
  } catch (error) {
    warn('cbr-fx-history', error.message);
  }

  try {
    const keyRate = await getKeyRateSeriesSafe(HISTORY_DAYS);
    mergePoints(series, 'keyRate', keyRate);
    const last = keyRate[keyRate.length - 1];
    items.keyRate = item({
      value: round(last.value, 2),
      unit: '%',
      asOf: last.date,
      source: 'ЦБ РФ',
      url: 'https://www.cbr.ru/hd_base/KeyRate/',
    });
  } catch (error) {
    warn('key-rate', error.message);
    items.keyRate = stale('keyRate', { value: null, unit: '%', asOf: null, source: 'ЦБ РФ' }, error);
  }

  try {
    const metals = await getCbrMetalsSeries(HISTORY_DAYS);
    for (const [id, points] of Object.entries(metals)) {
      mergePoints(series, id, points);
      items[id] = item({
        ...lastClose(points),
        unit: METALS[id].unit,
        source: 'ЦБ РФ, учётная цена',
        url: 'https://www.cbr.ru/hd_base/metall/',
      });
    }
  } catch (error) {
    warn('metals', error.message);
    for (const [id, config] of Object.entries(METALS)) {
      items[id] = stale(
        id,
        { value: null, unit: config.unit, asOf: null, source: 'ЦБ РФ, учётная цена' },
        error,
      );
    }
  }

  try {
    const ofz = await getOfz10Series(HISTORY_DAYS);
    mergePoints(series, 'ofz10', ofz);
    items.ofz10 = item({
      ...lastDiffDay(ofz),
      unit: '%',
      source: 'ЦБ РФ, кривая бескупонной доходности',
      url: 'https://www.cbr.ru/hd_base/zcyc_params/',
    });
  } catch (error) {
    warn('ofz10', error.message);
    items.ofz10 = stale(
      'ofz10',
      {
        value: null,
        unit: '%',
        asOf: null,
        source: 'ЦБ РФ, кривая бескупонной доходности',
      },
      error,
    );
  }

  try {
    const brent = await getBrentSeries(HISTORY_DAYS);
    mergePoints(series, 'oil', brent);
    items.oil = item({
      ...lastClose(brent),
      unit: '$ / барр.',
      source: 'Yahoo Finance (Brent)',
      url: 'https://finance.yahoo.com/quote/BZ=F',
    });
  } catch (error) {
    warn('oil', error.message);
    items.oil = stale(
      'oil',
      { value: null, unit: '$ / барр.', asOf: null, source: 'Yahoo Finance (Brent)' },
      error,
    );
  }

  try {
    const btc = await getBtc(fx?.data?.USD?.value);
    items.btc = item(btc);
  } catch (error) {
    warn('btc', error.message);
    items.btc = stale(
      'btc',
      { rub: null, usd: null, change24h: null, asOf: null, source: 'CoinGecko' },
      error,
    );
  }

  try {
    const btcSeries = await getBtcSeries(HISTORY_DAYS);
    const points = btcSeries.map((entry, index) => {
      const prev = btcSeries[index - 1] || null;
      return {
        date: entry.date,
        rub: entry.rub,
        usd: entry.usd,
        change24h: prev && prev.rub ? round((entry.rub / prev.rub - 1) * 100, 2) : null,
      };
    });
    mergePoints(series, 'btc', points);
  } catch (error) {
    warn('btc-history', error.message);
  }

  try {
    const cpi = await getCpi();
    items.cpi = item(cpi);
    const cpiSeries = await getCpiSeries(61);
    mergePoints(series, 'cpi', cpiSeries);
  } catch (error) {
    warn('cpi', error.message);
    items.cpi = stale('cpi', { yoy: null, mom: null, asOf: null, source: 'Росстат' }, error);
  }

  try {
    const { points, url } = await getUnemploymentSeries();
    mergePoints(series, 'unemployment', points);
    const last = points[points.length - 1];
    items.unemployment = item({
      ...lastDiff(points),
      unit: '%',
      source: 'Росстат (через roschart.ru)',
      url,
    });
  } catch (error) {
    warn('unemployment', error.message);
    items.unemployment = stale(
      'unemployment',
      { value: null, unit: '%', asOf: null, source: 'Росстат' },
      error,
    );
  }

  const order = [
    'usd',
    'eur',
    'cny',
    'btc',
    'gold',
    'silver',
    'platinum',
    'oil',
    'keyRate',
    'ofz10',
    'cpi',
    'unemployment',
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
    const merged = mergeHistory({ series }, sortedItems);
    const kept = Object.fromEntries(order.filter((id) => merged[id]).map((id) => [id, merged[id]]));
    const history = {
      updatedAt: now.iso,
      series: kept,
    };
    await mkdir(dirname(HISTORY), { recursive: true });
    await writeFile(HISTORY, stringifyHistory(history), 'utf-8');
  }

  if (PRINT_JSON) {
    console.log(JSON.stringify(snapshot, null, 2));
  } else {
    const labels = {
      keyRate: 'Ключевая ставка',
      usd: 'USD',
      eur: 'EUR',
      cny: 'CNY',
      gold: 'Золото (ЦБ)',
      silver: 'Серебро (ЦБ)',
      platinum: 'Платина (ЦБ)',
      oil: 'Нефть Brent',
      ofz10: 'ОФЗ 10 лет',
      unemployment: 'Безработица',
      btc: 'BTC',
      cpi: 'ИПЦ',
    };
    console.log(`\nСрез: ${now.date} ${now.time} МСК\n`);
    for (const id of order) {
      const entry = sortedItems[id];
      const isStale = entry?.stale ? '  [stale]' : '';
      console.log(
        `${labels[id].padEnd(18)} ${formatValue(id, entry).padEnd(28)} ` +
          `asOf ${String(entry?.asOf ?? '—').padEnd(20)} ${entry?.source ?? ''}${isStale}`,
      );
    }
    const counts = Object.entries(series)
      .map(([id, points]) => `${id}=${points.length}`)
      .join(' ');
    console.log(`\nИстория: ${counts}`);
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
