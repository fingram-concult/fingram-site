import indicators from '../data/indicators.json';
import history from '../data/indicators-history.json';

export const meta = {
  usd: { label: 'Доллар', note: 'Официальный курс ЦБ' },
  eur: { label: 'Евро', note: 'Официальный курс ЦБ' },
  cny: { label: 'Юань', note: 'Официальный курс ЦБ' },
  btc: { label: 'BTC/RUB', note: 'Биткоин · BTC/USD в подписи' },
  gold: { label: 'Золото', note: 'MOEX, рубли за грамм' },
  silver: { label: 'Серебро', note: 'MOEX, рубли за грамм' },
  oil: { label: 'Нефть Brent', note: 'MOEX, доллары за баррель' },
  platinum: { label: 'Платина', note: 'MOEX, рубли за грамм' },
  keyRate: { label: 'Ключевая ставка', note: 'Денежно-кредитная политика ЦБ' },
  cpi: { label: 'Инфляция (ИПЦ)', note: 'Год к году и месяц к месяцу' },
  rgbi: { label: 'RGBI', note: 'Индекс гособлигаций' },
  mcftr: { label: 'MCFTR', note: 'Полная доходность рынка' },
};

export const groups = [
  { title: 'Валюты', note: 'Курсы ЦБ и биткоин', ids: ['usd', 'eur', 'cny', 'btc'] },
  { title: 'Сырьё', note: 'Биржевые цены MOEX', ids: ['gold', 'silver', 'oil', 'platinum'] },
  { title: 'Макро', note: 'Ставка, инфляция и индексы', ids: ['keyRate', 'cpi', 'rgbi', 'mcftr'] },
];

export const tickerIds = groups.flatMap((group) => group.ids);
export const updatedAt = indicators.updatedAt;

const MONTHS = [
  'январь', 'февраль', 'март', 'апрель', 'май', 'июнь',
  'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь',
];

export function monthLabel(ym) {
  if (!ym || ym.length < 7) return '—';
  const [year, month] = ym.split('-');
  return `${MONTHS[Number(month) - 1] || month} ${year}`;
}

export function fmt(value, digits = 2) {
  if (!Number.isFinite(Number(value))) return '—';
  return new Intl.NumberFormat('ru-RU', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(Number(value));
}

export function signed(value, digits = 2) {
  if (!Number.isFinite(Number(value))) return '—';
  const n = Number(value);
  return `${n > 0 ? '+' : n < 0 ? '−' : ''}${fmt(Math.abs(n), digits)}%`;
}

export function signedPoints(value, digits = 2) {
  if (!Number.isFinite(Number(value))) return '—';
  const n = Number(value);
  return `${n > 0 ? '+' : n < 0 ? '−' : ''}${fmt(Math.abs(n), digits)} п.п.`;
}

function compact(value) {
  return new Intl.NumberFormat('ru-RU', {
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(Number(value));
}

function digitsFor(id) {
  if (id === 'usd' || id === 'eur' || id === 'cny') return 4;
  if (id === 'silver' || id === 'oil' || id === 'rgbi' || id === 'mcftr') return 2;
  if (id === 'cpi' || id === 'keyRate') return 2;
  return 0;
}

export function sparkline(points, field, width = 220, height = 56) {
  const values = (points || [])
    .map((point) => Number(point[field]))
    .filter((value) => Number.isFinite(value));
  if (values.length < 2) return null;

  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min;
  const step = width / (values.length - 1);
  const yFor = (value) =>
    span < 1e-9 ? height / 2 : height - 6 - ((value - min) / span) * (height - 12);

  const coords = values.map((value, index) => [index * step, yFor(value)]);
  const line = coords
    .map(([x, y], index) => `${index === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`)
    .join(' ');
  const area = `${line} L${width},${height} L0,${height} Z`;
  const last = coords[coords.length - 1];

  return { line, area, width, height, lastX: last[0], lastY: last[1], baselineY: coords[0][1] };
}

export function periodStats(points, field, mode = 'relative') {
  const values = (points || [])
    .map((point) => Number(point[field]))
    .filter((value) => Number.isFinite(value));
  if (values.length < 2) return null;
  const first = values[0];
  const last = values[values.length - 1];
  const change = mode === 'points' ? last - first : (last / first - 1) * 100;
  return {
    first,
    last,
    min: Math.min(...values),
    max: Math.max(...values),
    change,
    mode,
  };
}

export function rangeOf(id, stats) {
  if (!stats) return null;
  if (Math.abs(stats.max - stats.min) < 1e-9) return null;
  const digits = digitsFor(id);
  const f = (value) => fmt(value, digits);
  if (id === 'btc') return `${compact(stats.min)}–${compact(stats.max)} ₽`;
  if (id === 'oil') return `$${f(stats.min)}–${f(stats.max)}`;
  if (id === 'usd' || id === 'eur' || id === 'cny') return `${f(stats.min)}–${f(stats.max)} ₽`;
  if (id === 'gold' || id === 'silver' || id === 'platinum') {
    return `${f(stats.min)}–${f(stats.max)} ₽/г`;
  }
  if (id === 'rgbi' || id === 'mcftr') return `${f(stats.min)}–${f(stats.max)} п.`;
  if (id === 'keyRate' || id === 'cpi') return `${f(stats.min)}–${f(stats.max)}%`;
  return null;
}

export function valueOf(id, item) {
  if (id === 'usd' || id === 'eur' || id === 'cny') return `${fmt(item.value, 4)} ₽`;
  if (id === 'gold') return `${fmt(item.value, 0)} ₽/г`;
  if (id === 'silver') return `${fmt(item.value, 2)} ₽/г`;
  if (id === 'platinum') return `${fmt(item.value, 0)} ₽/г`;
  if (id === 'oil') return `$${fmt(item.value, 2)}`;
  if (id === 'btc') return `${fmt(item.rub, 0)} ₽`;
  if (id === 'keyRate') return `${fmt(item.value, 2)}%`;
  if (id === 'rgbi' || id === 'mcftr') return `${fmt(item.value, 2)} п.`;
  if (id === 'cpi') return `${fmt(item.yoy, 2)}%`;
  return '—';
}

export function subOf(id, item) {
  if (id === 'usd' || id === 'eur' || id === 'cny') return `на ${item.asOf} · ЦБ`;
  if (id === 'gold' || id === 'silver' || id === 'platinum') return `закрытие ${item.asOf}`;
  if (id === 'oil') return `Brent · закрытие ${item.asOf}`;
  if (id === 'btc') {
    return `$${fmt(item.usd, 0)} · BTC/USD · ${String(item.asOf || '').slice(11, 16)} МСК`;
  }
  if (id === 'keyRate') return `действует с ${item.asOf}`;
  if (id === 'rgbi' || id === 'mcftr') return `закрытие ${item.asOf}`;
  if (id === 'cpi') return monthLabel(item.asOf);
  return '';
}

export function changeOf(id, item, points) {
  let value = null;
  if (id === 'usd' || id === 'eur' || id === 'cny') {
    const series = (points || [])
      .map((point) => Number(point.value))
      .filter((v) => Number.isFinite(v));
    if (series.length >= 2) {
      value = (series[series.length - 1] / series[series.length - 2] - 1) * 100;
    }
  } else if (['gold', 'silver', 'oil', 'platinum', 'rgbi', 'mcftr'].includes(id)) {
    value = item.changeDay;
  } else if (id === 'btc') {
    value = item.change24h;
  } else if (id === 'cpi') {
    value = item.mom;
  }
  if (!Number.isFinite(Number(value))) return null;
  return { text: id === 'cpi' ? `м/м ${signed(value)}` : signed(value), value: Number(value) };
}

export function buildCards() {
  const items = indicators.items;
  return indicators.order.map((id) => {
    const item = items[id];
    const raw = history.series?.[id] || [];
    const points = id === 'cpi' ? raw.slice(-12) : raw.slice(-30);
    const field = id === 'btc' ? 'rub' : id === 'cpi' ? 'yoy' : 'value';
    const mode = id === 'cpi' || id === 'keyRate' ? 'points' : 'relative';
    const stats = periodStats(points, field, mode);
    const trend = stats ? (stats.change > 0 ? 'up' : stats.change < 0 ? 'down' : 'flat') : 'flat';
    const periodLabel = id === 'cpi' ? '12 месяцев' : '30 дней';
    const periodChange = stats
      ? mode === 'points'
        ? signedPoints(stats.change)
        : signed(stats.change)
      : '—';
    return {
      id,
      item,
      spark: sparkline(points, field),
      change: changeOf(id, item, points),
      label: meta[id].label,
      note: meta[id].note,
      value: valueOf(id, item),
      sub: subOf(id, item),
      periodText: `${periodLabel} · ${periodChange}`,
      periodTrend: trend,
      sparkTrend: trend,
      rangeText: rangeOf(id, stats),
    };
  });
}
