// Research, the underlying trigger and warrant execution each have their own evidence.
export function classifyEntry(levels, type, price) {
  if (!['CALL', 'PUT', 'Shares'].includes(type) || !levels ||
      ![levels.trigger, levels.lastEntry, levels.invalidation, price].every(value => Number.isFinite(value) && value > 0)) return null;
  const sign = type === 'PUT' ? -1 : 1;
  const observed = sign * price;
  const start = sign * levels.trigger;
  const end = sign * levels.lastEntry;
  if (!(sign * levels.invalidation < start && start <= end)) return null;
  if (observed <= sign * levels.invalidation) return 'invalidated';
  if (observed > end) return 'passed';
  if (observed >= start) return 'in-range';
  return 'watch';
}

export function decisionLabel(state) {
  return {
    watch: 'Watch',
    'in-range': 'In range at the close',
    passed: 'Entry passed',
    invalidated: 'Invalidated',
    expired: 'Review expired',
    confirmed: 'Stock trigger confirmed'
  }[state] ?? 'Watch';
}

export function researchDecision(setup, { type, historical, observed }) {
  if (setup?.monitor?.catalystState === 'resolved' && safeSource(setup.source)) {
    return { state: 'passed', reason: 'The original catalyst was resolved. Look for a new setup.' };
  }
  if (historical) return { state: 'expired', reason: 'The intended session has passed. This idea needs a fresh review.' };
  if (!observed) return { state: 'watch', reason: 'Waiting for fresh price and volume confirmation.' };
  const state = classifyEntry(setup.entryLevels, type, observed.price);
  return {
    state: state || 'watch',
    reason: {
      invalidated: 'The underlying closed through the invalidation level.',
      passed: 'The underlying closed beyond the planned entry range. Wait for a new setup.',
      'in-range': 'The prior close was inside the range. Recheck the live price, volume and warrant quote.',
      watch: 'The last reported close did not reach the entry range.'
    }[state] ?? 'Waiting for fresh price and volume confirmation.'
  };
}

export function safeSource(value) {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !!url.hostname && !url.username && !url.password;
  } catch { return false; }
}
