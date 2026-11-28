const tradeKey = 'tradepilot-v1';
const watchKey = 'tradepilot-watch-v1';
const emptyRecords = { trades: [], signals: [], cap: 500, fee: 1 };

function validRecords(data) {
  return data && Array.isArray(data.trades) && Array.isArray(data.signals) &&
    Number.isFinite(data.cap) && data.cap >= 0 && Number.isFinite(data.fee) && data.fee >= 0 &&
    data.trades.every(item => item && typeof item.id === 'string' && Number.isFinite(item.qty) &&
      Number.isFinite(item.entry) && Number.isFinite(item.buyFee) &&
      (item.exit == null || (Number.isFinite(item.exit) && Number.isFinite(item.sellFee)))) &&
    data.signals.every(item => item && typeof item.id === 'string');
}

function validWatches(data) {
  return Array.isArray(data) && data.every(item => item && typeof item.key === 'string' &&
    typeof item.name === 'string' && typeof item.instrument === 'string');
}

function read(key, fallback, validate) {
  const raw = localStorage.getItem(key);
  if (raw === null) return fallback;
  const data = JSON.parse(raw);
  if (!validate(data)) throw new Error('Unrecognized local records');
  return data;
}

export function records() {
  return read(tradeKey, emptyRecords, validRecords);
}

export function watches() {
  return read(watchKey, [], validWatches);
}

export function updateRecords(change) {
  // Read the legacy record immediately before a write and retain any extra fields.
  const next = change(records());
  if (!validRecords(next)) throw new Error('Invalid local records');
  localStorage.setItem(tradeKey, JSON.stringify(next));
}

export function addWatch(symbol, name) {
  const current = watches();
  if (!current.some(item => item.ticker === symbol)) {
    if (current.length >= 100) return false;
    // Preserve the shape V7 expects, including for records created in V8.
    const next = [...current, { key: 'asset:' + symbol, name, instrument: 'Underlying', ticker: symbol, added: new Date().toISOString() }];
    localStorage.setItem(watchKey, JSON.stringify(next));
  }
  return true;
}

export function removeWatch(key) {
  const next = watches().filter(item => item.key !== key);
  localStorage.setItem(watchKey, JSON.stringify(next));
}

export function downloadBackup() {
  const blob = new Blob([JSON.stringify({ ...records(), watches: watches() }, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'tradepilot-backup.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function readBackup(raw) {
  const backup = JSON.parse(raw);
  if (!validRecords(backup) || (Object.hasOwn(backup, 'watches') && !validWatches(backup.watches))) {
    throw new Error('Invalid backup');
  }
  return backup;
}

export function restoreBackup(backup) {
  const { watches: restoredWatches, ...restoredRecords } = backup;
  const previous = localStorage.getItem(watchKey);
  if (restoredWatches) localStorage.setItem(watchKey, JSON.stringify(restoredWatches));
  try {
    localStorage.setItem(tradeKey, JSON.stringify(restoredRecords));
  } catch (error) {
    if (restoredWatches) {
      if (previous === null) localStorage.removeItem(watchKey);
      else localStorage.setItem(watchKey, previous);
    }
    throw error;
  }
}

export const purchaseFee = data => Number.isFinite(data.buyFee) && data.buyFee >= 0 ? data.buyFee : data.fee;
export const saleFee = data => Number.isFinite(data.sellFee) && data.sellFee >= 0 ? data.sellFee : data.fee;

export function profit(trade, data) {
  if (trade.exit == null && trade.mark == null) return null;
  const proceeds = (trade.exit ?? trade.mark) * trade.qty;
  const exitFee = trade.exit == null ? saleFee(data) : trade.sellFee;
  return proceeds - trade.entry * trade.qty - trade.buyFee - exitFee;
}
