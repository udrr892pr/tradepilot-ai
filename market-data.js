const ecb = 'https://data-api.ecb.europa.eu/service/data/EXR/D.USD.EUR.SP00.A';
const coinbase = 'https://api.exchange.coinbase.com/products/BTC-EUR/candles';
const twelveData = 'https://api.twelvedata.com/time_series';
const day = 86400000;
const hour = day / 24;
const cache = new Map();
let equityKey = '';
let equityClient = new AbortController();

export const instruments = {
  'EUR/USD': { name: 'EUR/USD', venue: 'ECB reference rate', tv: 'FX-EURUSD', provider: 'ecb' },
  'BTC/EUR': { name: 'Bitcoin', venue: 'Coinbase Exchange', tv: 'COINBASE-BTCEUR', provider: 'coinbase' },
  'DAX:XETR': { name: 'DAX', venue: 'German benchmark', tv: 'XETR-DAX', currency: 'EUR' },
  SPX: { name: 'S&P 500', venue: 'US benchmark', tv: 'SP-SPX', currency: 'USD' },
  MU: { name: 'Micron Technology', venue: 'US equity', tv: 'NASDAQ-MU' },
  VRTX: { name: 'Vertex Pharmaceuticals', venue: 'US equity', tv: 'NASDAQ-VRTX' },
  NEM: { name: 'Newmont', venue: 'US equity', tv: 'NYSE-NEM' },
  AAPL: { name: 'Apple', venue: 'US equity', tv: 'NASDAQ-AAPL' },
  NVDA: { name: 'NVIDIA', venue: 'US equity', tv: 'NASDAQ-NVDA' },
  'SAP:XETR': { name: 'SAP', venue: 'Xetra equity', tv: 'XETR-SAP' },
  'ASML:XAMS': { name: 'ASML', venue: 'Amsterdam equity', tv: 'EURONEXT-ASML' }
};
export const overview = ['EUR/USD', 'BTC/EUR', 'DAX:XETR', 'SPX'];

export function parseSymbol(input) {
  const text = String(input ?? '').trim().toUpperCase();
  const aliases = { 'EURUSD': 'EUR/USD', 'BTCEUR': 'BTC/EUR', 'DAX': 'DAX:XETR', 'SAP': 'SAP:XETR' };
  if (Object.hasOwn(aliases, text)) return aliases[text];
  return text === 'EUR/USD' || text === 'BTC/EUR' || /^[A-Z0-9][A-Z0-9.-]{0,13}(?::[A-Z0-9]{2,8})?$/.test(text)
    ? text : '';
}

export function instrument(symbol) {
  return Object.hasOwn(instruments, symbol)
    ? instruments[symbol] : { name: symbol, venue: 'Symbol lookup' };
}

export function chartLink(symbol) {
  const info = instrument(symbol);
  const [ticker, mic] = symbol.split(':');
  const venues = { XETR: 'XETR', XAMS: 'EURONEXT', XNAS: 'NASDAQ', XNGS: 'NASDAQ', XNYS: 'NYSE' };
  const venue = Object.hasOwn(venues, mic) ? venues[mic] : '';
  const destination = info.tv || (venue ? venue + '-' + ticker : ticker);
  return 'https://www.tradingview.com/symbols/' + encodeURIComponent(destination) + '/';
}

export function connectEquities(key) {
  equityClient.abort();
  equityClient = new AbortController();
  equityKey = key;
  for (const id of cache.keys()) {
    if (id.startsWith('equity:')) cache.delete(id);
  }
}

export function equitiesConnected() {
  return Boolean(equityKey);
}

async function fetchData(url, format, signal) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timeout = setTimeout(abort, 7500);
  if (signal?.aborted) abort();
  signal?.addEventListener('abort', abort, { once: true });
  try {
    const response = await fetch(url, { signal: controller.signal, cache: 'no-store', referrerPolicy: 'no-referrer' });
    if (!response.ok) throw new Error('Provider unavailable');
    return await response[format]();
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
}

function datePoint(date, value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) return null;
  const time = Date.parse(date + 'T00:00:00Z');
  if (!Number.isFinite(time) || time > Date.now() + day || new Date(time).toISOString().slice(0, 10) !== date) return null;
  const price = Number(value);
  return price > 0 && Number.isFinite(price) ? { time, price } : null;
}

function series(source, label, currency, points, dated = true) {
  const ordered = [...new Map(points.filter(Boolean).map(point => [point.time, point])).values()]
    .sort((a, b) => a.time - b.time);
  if (ordered.length < 2) throw new Error('Insufficient price observations');
  return { source, label, currency, points: ordered, dated };
}

async function ecbSeries() {
  const csv = await fetchData(ecb + '?lastNObservations=76&format=csvdata', 'text');
  const [header, ...rows] = csv.trim().split(/\r?\n/);
  const columns = header.split(',');
  const dateIndex = columns.indexOf('TIME_PERIOD');
  const valueIndex = columns.indexOf('OBS_VALUE');
  if (dateIndex < 0 || valueIndex < 0) throw new Error('Missing ECB observations');
  return series('European Central Bank', 'Daily reference rate', 'USD', rows.map(row => {
    const fields = row.split(',');
    return datePoint(fields[dateIndex], fields[valueIndex]);
  }));
}

async function coinbaseSeries() {
  const seconds = 3600;
  const raw = await fetchData(coinbase + '?granularity=' + seconds, 'json');
  if (!Array.isArray(raw)) throw new Error('Missing Coinbase candles');
  const points = raw.flatMap(candle => {
    if (!Array.isArray(candle)) return [];
    const time = (candle[0] + seconds) * 1000;
    const price = candle[4];
    return Number.isFinite(time) && time > 0 && time <= Date.now() && Number.isFinite(price) && price > 0
      ? [{ time, price }] : [];
  });
  return series('Coinbase Exchange', 'Hourly candle close', 'EUR', points, false);
}

async function coinbaseDailySeries() {
  const seconds = 86400;
  const raw = await fetchData(coinbase + '?granularity=' + seconds, 'json');
  if (!Array.isArray(raw)) throw new Error('Missing Coinbase candles');
  const points = raw.flatMap(candle => {
    if (!Array.isArray(candle)) return [];
    const time = candle[0] * 1000;
    const price = candle[4];
    return Number.isFinite(time) && time > 0 && time + day <= Date.now() && Number.isFinite(price) && price > 0
      ? [{ time, price }] : [];
  });
  return series('Coinbase Exchange', 'Daily candle close (UTC)', 'EUR', points);
}

async function equitySeries(symbol, key, signal) {
  const [ticker, venue] = symbol.split(':');
  const query = new URLSearchParams({ symbol: ticker, apikey: key, interval: '1day', outputsize: '76' });
  if (venue) query.set('mic_code', venue);
  const data = await fetchData(twelveData + '?' + query, 'json', signal);
  if (!Array.isArray(data?.values) || data.meta?.symbol !== ticker || (venue && data.meta?.mic_code !== venue)) {
    throw new Error('Equity history unavailable');
  }
  const currency = /^[A-Z]{3}$/.test(data.meta.currency ?? '') ? data.meta.currency : '';
  // Same-day bars can be incomplete. Show only dates before today in the exchange timezone.
  if (typeof data.meta.exchange_timezone !== 'string') throw new Error('Unknown exchange timezone');
  const dateFields = new Intl.DateTimeFormat('en-CA', {
    timeZone: data.meta.exchange_timezone, year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date());
  const local = Object.fromEntries(dateFields.map(part => [part.type, part.value]));
  const today = [local.year, local.month, local.day].join('-');
  return series('Twelve Data', 'Daily history · prior date', currency, data.values
    .filter(item => item?.datetime < today)
    .map(item => datePoint(item.datetime, item.close)));
}

export function getHistory(symbol, period, refresh = false) {
  let id = symbol;
  let load;
  if (symbol === 'EUR/USD') load = ecbSeries;
  else if (symbol === 'BTC/EUR') {
    id += period === '1D' ? ':hourly' : ':daily';
    load = period === '1D' ? coinbaseSeries : coinbaseDailySeries;
  } else {
    if (!equityKey) return Promise.resolve(null);
    id = 'equity:' + symbol;
    const key = equityKey;
    const { signal } = equityClient;
    load = () => equitySeries(symbol, key, signal);
  }

  const saved = cache.get(id);
  if (saved && (!saved.done || (!refresh && Date.now() - saved.time < 5 * 60 * 1000))) return saved.promise;
  const record = { time: Date.now(), done: false };
  record.promise = load().then(data => {
    record.done = true;
    return data;
  }).catch(error => {
    if (cache.get(id) === record) cache.delete(id);
    throw error;
  });
  cache.set(id, record);
  return record.promise;
}

export function priceText(symbol, amount, currency) {
  const places = symbol === 'EUR/USD' ? 4 : 2;
  return new Intl.NumberFormat('en-GB', {
    minimumFractionDigits: places, maximumFractionDigits: places,
    ...(currency && symbol !== 'EUR/USD' && symbol !== 'SPX' && symbol !== 'DAX:XETR'
      ? { style: 'currency', currency, currencyDisplay: 'narrowSymbol' } : {})
  }).format(amount);
}

export function pointTime(point, dated) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: dated ? 'UTC' : 'Europe/Berlin',
    day: 'numeric', month: 'short', year: 'numeric',
    ...(!dated ? { hour: '2-digit', minute: '2-digit', timeZoneName: 'short' } : {})
  }).format(point.time);
}

export function rangePoints(data, period) {
  const days = { '1D': 1, '1W': 7, '1M': 31, '3M': 94 };
  const last = data.points.at(-1);
  return data.points.filter(point => point.time >= last.time - days[period] * day);
}

export function snapshot(data) {
  const latest = data.points.at(-1);
  const prior = data.points.at(-2);
  return {
    latest, change: (latest.price / prior.price - 1) * 100,
    stale: Date.now() - latest.time > (data.dated ? 4 * day : 3 * hour)
  };
}
