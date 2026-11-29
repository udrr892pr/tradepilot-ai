import { parseSymbol, snapshot } from './market-data.js?v=20261129.5';

const checkKey = 'tradepilot-follow-checks-v1';

export function followChecks() {
  try {
    const saved = JSON.parse(localStorage.getItem(checkKey));
    return Array.isArray(saved) ? new Map(saved.filter(item => Array.isArray(item) &&
      typeof item[0] === 'string' && Number.isFinite(item[1]) && item[1] >= 0)) : new Map();
  } catch { return new Map(); }
}

export function saveFollowChecks(checks) {
  try { localStorage.setItem(checkKey, JSON.stringify([...checks].slice(-100))); }
  catch { /* Market updates remain available without local storage. */ }
}

export function followSymbol(value) {
  const symbol = parseSymbol(value);
  return symbol && !symbol.includes('/') ? symbol : '';
}

export function followedSymbols(trades, watches) {
  const entries = new Map();
  for (const trade of trades) {
    if (trade.exit != null) continue;
    const symbol = followSymbol(trade.underlying);
    if (!symbol) continue;
    if (!entries.has(symbol)) entries.set(symbol, { symbol, positions: new Set(), watched: false });
    const type = ['CALL', 'PUT', 'Shares'].includes(trade.type) ? trade.type : 'Position';
    entries.get(symbol).positions.add(type);
  }
  for (const item of watches) {
    const symbol = followSymbol(item.ticker);
    if (!symbol) continue;
    if (!entries.has(symbol)) entries.set(symbol, { symbol, positions: new Set(), watched: false });
    entries.get(symbol).watched = true;
  }
  return [...entries.values()];
}

export function summarizeClose(entry, data) {
  const { latest, change, stale } = snapshot(data);
  const direction = change > 0 ? 'rose' : change < 0 ? 'fell' : 'was flat';
  let review = '';
  if (!stale && change && entry.positions.size) {
    const text = [...entry.positions].map(type => {
      if (type === 'Position') return 'Check your position thesis';
      const favorable = (type === 'PUT') === (change < 0);
      return type + (favorable ? ' · direction supportive' : ' · direction against you');
    });
    review = text.join(' / ');
  }
  return { latest, change, stale, direction, review };
}
