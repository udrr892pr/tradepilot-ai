import { classifyEntry, safeSource } from '../setup-decision.js';

export const fiveMinutes = 5 * 60000;
const day = 24 * 60 * 60000;
const terminal = new Set(['passed', 'invalidated', 'expired', 'resolved']);
const notify = new Set(['in-range', 'confirmed', 'passed', 'invalidated', 'resolved']);

export function isTerminal(state) {
  return terminal.has(state);
}

function utcInstant(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(value) ? Date.parse(value) : NaN;
}

export function scheduledPlans(edition) {
  if (edition?.schema !== 1 || !Array.isArray(edition.setups)) return [];
  const ids = new Set();
  const candidates = edition.setups.flatMap(setup => {
    const plan = setup?.monitor;
    const levels = setup?.entryLevels;
    const from = utcInstant(plan?.startsAt);
    const until = utcInstant(plan?.endsAt);
    const source = setup?.source;
    const id = plan?.id;
    const mode = plan?.mode ?? 'volume-confirmation';
    const valid = typeof id === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(id) &&
      typeof setup.name === 'string' && /^[A-Z][A-Z0-9.-]{0,13}$/.test(plan?.symbol) &&
      setup.name.endsWith('(' + plan.symbol + ')') && ['CALL', 'PUT'].includes(plan.side) &&
      typeof setup.instrument === 'string' && setup.instrument.toUpperCase().startsWith(plan.side + ' ') &&
      safeSource(source) && safeSource(levels?.source) && levels.currency === 'USD' &&
      classifyEntry(levels, plan.side, levels.trigger) === 'in-range' &&
      Number.isFinite(from) && Number.isFinite(until) && from < until && until - from <= 8 * 60 * 60000 &&
      ['active', 'resolved'].includes(plan.catalystState) && (mode === 'price-zone' ||
        (mode === 'volume-confirmation' && Number.isFinite(plan.minVolumeRatio) && plan.minVolumeRatio >= 1 && plan.minVolumeRatio <= 5));
    if (!valid) return [];
    return [{ id, symbol: plan.symbol, side: plan.side, from, until, levels, source, mode,
      name: setup.name.trim().slice(0, 100), minVolumeRatio: plan.minVolumeRatio, catalystState: plan.catalystState }];
  });
  return candidates.filter(plan => {
    if (ids.has(plan.id)) return false;
    ids.add(plan.id);
    return true;
  }).slice(0, 5);
}

const localTime = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});

export function completedUSBars(data, symbol, now) {
  if (data?.meta?.symbol !== symbol || data.meta.currency !== 'USD' ||
      data.meta.exchange_timezone !== 'America/New_York' || !Array.isArray(data.values)) return [];
  const unique = new Map();
  for (const bar of data.values) {
    if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:00$/.test(bar?.datetime ?? '')) continue;
    const time = Date.parse(bar.datetime.replace(' ', 'T') + 'Z');
    const close = Number(bar.close);
    const volume = Number(bar.volume);
    if (!Number.isFinite(time) || time % fiveMinutes !== 0 || time + fiveMinutes > now ||
        !Number.isFinite(close) || close <= 0 || !Number.isFinite(volume) || volume <= 0) continue;
    const parts = Object.fromEntries(localTime.formatToParts(time).map(part => [part.type, part.value]));
    const minute = Number(parts.hour) * 60 + Number(parts.minute);
    if (['Sat', 'Sun'].includes(parts.weekday) || minute < 570 || minute >= 960) continue;
    unique.set(time, { time, minute, close, volume });
  }
  return [...unique.values()].sort((a, b) => a.time - b.time);
}

export function evaluatePlan(plan, bars, now) {
  if (plan.catalystState === 'resolved') return { state: 'resolved' };
  if (now > plan.until) return { state: 'expired' };
  if (now < plan.from) return { state: 'watch' };
  const latest = bars.at(-1);
  if (!latest || latest.time < plan.from || now - latest.time - fiveMinutes > 7 * 60000) return null;
  const state = classifyEntry(plan.levels, plan.side, latest.close);
  if (state !== 'in-range' || plan.mode === 'price-zone') return { state, observedAt: latest.time + fiveMinutes };

  const previous = bars.at(-2);
  if (!previous || previous.time < plan.from || latest.time - previous.time !== fiveMinutes ||
      classifyEntry(plan.levels, plan.side, previous.close) !== 'in-range') return { state: 'watch' };
  const comparisons = bars.filter(bar => bar.minute === latest.minute && bar.time < latest.time - day / 2)
    .slice(-3).map(bar => bar.volume).sort((a, b) => a - b);
  if (comparisons.length < 3) return { state: 'watch' };
  const ratio = latest.volume / comparisons[1];
  return { state: ratio >= plan.minVolumeRatio ? 'confirmed' : 'watch', observedAt: latest.time + fiveMinutes };
}

export function shouldNotify(previous, state) {
  return notify.has(state) && previous !== state && !isTerminal(previous) &&
    (state === 'confirmed' || state === 'in-range' || previous != null);
}
