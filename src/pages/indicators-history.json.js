import history from '../data/indicators-history.json';

export const prerender = true;

export function GET() {
  const series = {};
  for (const [id, points] of Object.entries(history.series || {})) {
    const field = id === 'btc' ? 'rub' : id === 'cpi' ? 'yoy' : 'value';
    series[id] = points
      .filter((point) => Number.isFinite(Number(point[field])))
      .map((point) => [String(point.date), Math.round(Number(point[field]) * 100) / 100]);
  }
  return new Response(JSON.stringify({ updatedAt: history.updatedAt, series }), {
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}
