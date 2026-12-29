import indicators from '../data/indicators.json';
import history from '../data/indicators-history.json';

export const meta = {
  usd: { label: 'Доллар', note: 'Официальный курс ЦБ' },
  eur: { label: 'Евро', note: 'Официальный курс ЦБ' },
  cny: { label: 'Юань', note: 'Официальный курс ЦБ' },
  btc: { label: 'BTC/RUB', note: 'Биткоин · BTC/USD в подписи' },
  gold: { label: 'Золото', note: 'ЦБ, учётная цена, ₽ за грамм' },
  silver: { label: 'Серебро', note: 'ЦБ, учётная цена, ₽ за грамм' },
  platinum: { label: 'Платина', note: 'ЦБ, учётная цена, ₽ за грамм' },
  oil: { label: 'Нефть Brent', note: 'Фьючерс, доллары за баррель' },
  keyRate: { label: 'Ключевая ставка', note: 'Денежно-кредитная политика ЦБ' },
  ofz10: { label: 'ОФЗ 10 лет', note: 'Доходность, % годовых' },
  cpi: { label: 'Инфляция (ИПЦ)', note: 'Год к году и месяц к месяцу' },
  unemployment: { label: 'Безработица', note: 'Уровень безработицы, %' },
};

// Пояснения к показателю: что это и зачем на него смотреть. Без методики — она по ссылке.
export const about = {
  usd: {
    what: 'Официальный курс Банка России: сколько рублей стоит 1 доллар. ЦБ ставит его на следующий рабочий день по итогам торгов.',
    why: 'По нему считают импортные товары, поездки и валютные сбережения.',
    unit: '₽ за 1 $',
    src: 'ЦБ РФ',
    url: 'https://www.cbr.ru/currency_base/daily/',
  },
  eur: {
    what: 'Официальный курс Банка России: сколько рублей стоит 1 евро. ЦБ ставит его на следующий рабочий день по итогам торгов.',
    why: 'Нужен для поездок в Европу, цен на импорт из ЕС и расчётов в евро.',
    unit: '₽ за 1 €',
    src: 'ЦБ РФ',
    url: 'https://www.cbr.ru/currency_base/daily/',
  },
  cny: {
    what: 'Официальный курс Банка России: сколько рублей стоит 1 юань. ЦБ ставит его на следующий рабочий день по итогам торгов.',
    why: 'Главная валюта расчётов с Китаем — от неё зависит цена китайских товаров.',
    unit: '₽ за 1 ¥',
    src: 'ЦБ РФ',
    url: 'https://www.cbr.ru/currency_base/daily/',
  },
  btc: {
    what: 'Цена биткоина в рублях: долларовая цена на биржах, пересчитанная по текущему курсу ЦБ. Курс BTC/USD — во второй строке карточки.',
    why: 'Самый заметный индикатор спроса на риск. Волатильность крайне высокая, степень риска максимальная.',
    unit: '₽ за 1 BTC',
    src: 'Binance и ЦБ РФ',
    url: 'https://www.binance.com/en/trade/BTC_USDT',
  },
  gold: {
    what: 'Учётная цена Банка России: сколько рублей стоит 1 грамм золота.',
    why: 'Золото покупают как защиту от слабого рубля и инфляции — слитками и монетами.',
    unit: '₽ за грамм',
    src: 'ЦБ РФ, учётные цены металлов',
    url: 'https://www.cbr.ru/hd_base/metall/',
  },
  silver: {
    what: 'Учётная цена Банка России: сколько рублей стоит 1 грамм серебра.',
    why: 'Дешевле золота, но более волатильно: цена сильнее зависит от промышленного спроса.',
    unit: '₽ за грамм',
    src: 'ЦБ РФ, учётные цены металлов',
    url: 'https://www.cbr.ru/hd_base/metall/',
  },
  platinum: {
    what: 'Учётная цена Банка России: сколько рублей стоит 1 грамм платины.',
    why: 'Промышленный металл: спрос идёт от автокатализаторов и ювелирки, поэтому цена ведёт себя не как золото.',
    unit: '₽ за грамм',
    src: 'ЦБ РФ, учётные цены металлов',
    url: 'https://www.cbr.ru/hd_base/metall/',
  },
  oil: {
    what: 'Цена барреля нефти Brent в долларах — ближайший фьючерс на бирже ICE.',
    why: 'От нефти зависят доходы бюджета, курс рубля и в итоге цены в магазинах.',
    unit: '$ за баррель',
    src: 'ICE (через Yahoo Finance)',
    url: 'https://finance.yahoo.com/quote/BZ=F',
  },
  keyRate: {
    what: 'Ключевая ставка — процент, под который ЦБ даёт банкам деньги и принимает их на депозит. Действует до следующего заседания.',
    why: 'От неё считаются проценты по вкладам и кредитам: вклады обычно ниже ставки, кредиты выше.',
    unit: '% годовых',
    src: 'ЦБ РФ',
    url: 'https://www.cbr.ru/hd_base/KeyRate/',
  },
  ofz10: {
    what: 'Ставка, под которую рынок сегодня готов дать государству деньги на 10 лет. ЦБ считает её по сделкам с ОФЗ каждый торговый день.',
    why: 'Это цена длинных денег: длинная ОФЗ, купленная сегодня и продержанная до погашения, даст в среднем примерно такой процент годовых.',
    unit: '% годовых',
    src: 'ЦБ РФ, кривая бескупонной доходности',
    url: 'https://www.cbr.ru/hd_base/zcyc_params/',
  },
  cpi: {
    what: 'Инфляция: на сколько процентов выросли цены за последние 12 месяцев. Считает Росстат, публикует ЦБ.',
    why: 'Сравнивайте с доходностью вклада: если вклад даёт меньше инфляции, деньги тают.',
    unit: '% за 12 месяцев',
    src: 'Росстат (через roschart.ru)',
    url: 'https://roschart.ru/indeks-potrebitelskih-cen',
  },
  unemployment: {
    what: 'Доля рабочей силы без работы, в процентах. Росстат, годовой уровень.',
    why: 'Чем ниже, тем проще найти работу и тем охотнее работодатели повышают зарплату.',
    unit: '% рабочей силы',
    src: 'Росстат (через roschart.ru)',
    url: 'https://roschart.ru/pokazateli/uroven-bezraboticy-po-godam',
  },
};

// Живое сравнение: 10-летняя ставка против ключевой на текущих данных.
const ofzNow = Number(indicators.items?.ofz10?.value);
const keyNow = Number(indicators.items?.keyRate?.value);
if (Number.isFinite(ofzNow) && Number.isFinite(keyNow)) {
  const spread = ofzNow - keyNow;
  const num = (value) =>
    new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
  about.ofz10.extra =
    `Сейчас: ключевая ставка ${num(keyNow)}%, здесь ${num(ofzNow)}% — ` +
    `${spread >= 0 ? 'выше' : 'ниже'} на ${num(Math.abs(spread))} п.п.`;
}

export const groups = [
  { title: 'Валюты', note: 'Курсы ЦБ и биткоин', ids: ['usd', 'eur', 'cny', 'btc'] },
  { title: 'Сырьё', note: 'Металлы ЦБ и нефть', ids: ['gold', 'silver', 'platinum', 'oil'] },
  { title: 'Ставки и макро', note: 'Ставка, гособлигации, инфляция, занятость', ids: ['keyRate', 'ofz10', 'cpi', 'unemployment'] },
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

export function digitsFor(id) {
  if (id === 'usd' || id === 'eur' || id === 'cny') return 4;
  if (id === 'silver' || id === 'oil') return 2;
  if (id === 'cpi' || id === 'keyRate' || id === 'ofz10' || id === 'unemployment') return 2;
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
  if (id === 'keyRate' || id === 'cpi' || id === 'ofz10' || id === 'unemployment') {
    return `${f(stats.min)}–${f(stats.max)}%`;
  }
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
  if (id === 'ofz10') return `${fmt(item.value, 2)}%`;
  if (id === 'unemployment') return `${fmt(item.value, 1)}%`;
  if (id === 'cpi') return `${fmt(item.yoy, 2)}%`;
  return '—';
}

export function subOf(id, item) {
  if (id === 'usd' || id === 'eur' || id === 'cny') return `на ${item.asOf} · ЦБ`;
  if (id === 'gold' || id === 'silver' || id === 'platinum') return `ЦБ, на ${item.asOf}`;
  if (id === 'oil') return `Brent · закрытие ${item.asOf}`;
  if (id === 'btc') {
    return `$${fmt(item.usd, 0)} · BTC/USD · ${String(item.asOf || '').slice(11, 16)} МСК`;
  }
  if (id === 'keyRate') return `действует с ${item.asOf}`;
  if (id === 'ofz10') return `кривая ЦБ на ${item.asOf}`;
  if (id === 'unemployment') return `${String(item.asOf || '').slice(0, 4)} год · Росстат`;
  if (id === 'cpi') return monthLabel(item.asOf);
  return '';
}

export function changeOf(id, item, points) {
  let value = null;
  let unit = 'pct';
  if (id === 'usd' || id === 'eur' || id === 'cny') {
    const series = (points || [])
      .map((point) => Number(point.value))
      .filter((v) => Number.isFinite(v));
    if (series.length >= 2) {
      value = (series[series.length - 1] / series[series.length - 2] - 1) * 100;
    }
  } else if (['gold', 'silver', 'oil', 'platinum'].includes(id)) {
    value = item.changeDay;
  } else if (id === 'ofz10') {
    value = item.changeDay;
    unit = 'pp';
  } else if (id === 'unemployment') {
    value = item.changePrev;
    unit = 'pp';
  } else if (id === 'btc') {
    value = item.change24h;
  } else if (id === 'cpi') {
    value = item.mom;
  }
  if (!Number.isFinite(Number(value))) return null;
  const text =
    unit === 'pp'
      ? `${id === 'unemployment' ? 'г/г ' : ''}${signedPoints(value)}`
      : id === 'cpi'
        ? `м/м ${signed(value)}`
        : signed(value);
  return { text, value: Number(value) };
}

export function unitOf(id) {
  if (id === 'usd' || id === 'eur' || id === 'cny' || id === 'btc') return '₽';
  if (id === 'gold' || id === 'silver' || id === 'platinum') return '₽/г';
  if (id === 'oil') return '$/барр.';
  if (id === 'cpi') return '% г/г';
  return '%';
}

export function buildCards() {
  const items = indicators.items;
  return indicators.order.map((id) => {
    const item = items[id];
    const raw = history.series?.[id] || [];
    const isMonthly = id === 'cpi';
    const isAnnual = id === 'unemployment';
    const points = isMonthly ? raw.slice(-13) : isAnnual ? raw.slice(-10) : raw.slice(-30);
    const field = id === 'btc' ? 'rub' : id === 'cpi' ? 'yoy' : 'value';
    const mode = id === 'cpi' || id === 'keyRate' || isAnnual ? 'points' : 'relative';
    const stats = periodStats(points, field, mode);
    const trend = stats ? (stats.change > 0 ? 'up' : stats.change < 0 ? 'down' : 'flat') : 'flat';
    const periodLabel = isMonthly ? '12 месяцев' : isAnnual ? '10 лет' : '30 дней';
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
