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

export function safeSource(value) {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !!url.hostname && !url.username && !url.password;
  } catch { return false; }
}
