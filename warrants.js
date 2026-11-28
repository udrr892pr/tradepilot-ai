const day = 86400000;
const year = 365 * day;
const moves = [-0.10, -0.05, 0, 0.05, 0.10];
const horizons = [3, 5, 7, 14];

function timestamp(value) {
  return typeof value === 'string' && /T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? Date.parse(value) : NaN;
}

function source(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch { return false; }
}

export function validIsin(value) {
  if (typeof value !== 'string' || !/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(value)) return false;
  const digits = value.replace(/[A-Z]/g, letter => String(letter.charCodeAt(0) - 55));
  return [...digits].reverse().reduce((sum, digit, index) => {
    const doubled = Number(digit) * (index % 2 ? 2 : 1);
    return sum + (doubled > 9 ? doubled - 9 : doubled);
  }, 0) % 10 === 0;
}

export function verifiedWarrant(product, type, ticker, now = Date.now()) {
  if (type !== 'CALL' && type !== 'PUT') return null;
  if (product?.type !== type || product.underlying !== ticker || product.family !== 'Optionsschein' ||
      !validIsin(product.isin) || typeof product.issuer !== 'string' || !product.issuer.trim() ||
      !source(product.issuerSource)) return null;
  const checked = timestamp(product.checkedAt);
  const expires = timestamp(product.expiresAt);
  if (!(checked <= now && expires > checked) || !Number.isFinite(product.strike) || product.strike <= 0 ||
      !Number.isFinite(product.ratio) || product.ratio <= 0 ||
      !/^[A-Z]{3}$/.test(product.currency ?? '')) return null;
  return product;
}

export function brokerVerified(product, now = Date.now()) {
  const broker = product.broker;
  const checked = timestamp(broker?.checkedAt);
  if (broker?.available !== true || !source(broker.source) || !(checked <= now && now - checked <= day)) return false;
  const host = new URL(broker.source).hostname;
  return host === 'traderepublic.com' || host.endsWith('.traderepublic.com');
}

function normal(x) {
  // Standard normal CDF approximation, symmetric around zero.
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const polynomial = t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  const upper = 1 - Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI) * polynomial;
  return x < 0 ? 1 - upper : upper;
}

function vanilla(type, spot, strike, time, volatility, rate, yieldRate) {
  const deviation = volatility * Math.sqrt(time);
  const d1 = (Math.log(spot / strike) + (rate - yieldRate + volatility ** 2 / 2) * time) / deviation;
  const d2 = d1 - deviation;
  const stock = spot * Math.exp(-yieldRate * time);
  const exercise = strike * Math.exp(-rate * time);
  const value = type === 'CALL' ? stock * normal(d1) - exercise * normal(d2) :
    exercise * normal(-d2) - stock * normal(-d1);
  return Math.max(0, value);
}

export function scenarioModel(product, now = Date.now()) {
  if (!product || product.model !== 'European vanilla, FX converted' || product.settlement !== 'EUR') return null;
  const q = product.quote;
  if (!q || !source(q.warrantSource) || !source(q.underlyingSource) || !source(q.assumptionsSource)) return null;
  const warrantTime = timestamp(q.warrantAt);
  const stockTime = timestamp(q.underlyingAt);
  if (!(warrantTime <= now && stockTime <= now && Math.abs(warrantTime - stockTime) <= 15 * 60000 &&
      now - Math.min(warrantTime, stockTime) <= 30 * 60000)) return null;
  const expires = timestamp(product.expiresAt);
  const time = (expires - warrantTime) / year;
  if (expires <= now + 3 * day || ![q.bid, q.ask, q.spot, q.rate, q.yield].every(Number.isFinite) ||
      q.bid <= 0 || q.ask < q.bid || q.spot <= 0 || Math.abs(q.rate) > 1 || q.yield < 0 || q.yield > 1) return null;

  const fx = product.currency === 'EUR' ? 1 : q.eurPerCurrency;
  const fxTime = timestamp(q.fxAt);
  if (!(Number.isFinite(fx) && fx > 0) || (product.currency !== 'EUR' &&
      (!source(q.fxSource) || !(fxTime <= now && Math.abs(fxTime - warrantTime) <= day)))) return null;

  const factor = product.ratio * fx;
  const value = (stock, remaining, volatility) =>
    vanilla(product.type, stock, product.strike, remaining, volatility, q.rate, q.yield) * factor;
  const midpoint = (q.bid + q.ask) / 2;
  let low = .0001;
  let high = 5;
  if (value(q.spot, time, low) >= midpoint || value(q.spot, time, high) <= midpoint) return null;
  for (let i = 0; i < 55; i++) {
    const middle = (low + high) / 2;
    if (value(q.spot, time, middle) < midpoint) low = middle;
    else high = middle;
  }
  const volatility = (low + high) / 2;
  const spread = (q.ask - q.bid) / 2;
  return {
    volatility, quoteTime: warrantTime, spotTime: stockTime, bid: q.bid, ask: q.ask, spot: q.spot,
    rate: q.rate, yield: q.yield, fx,
    horizons: horizons.filter(days => expires > now + days * day),
    simulate(days, amount, buyFee, sellFee) {
      if (!horizons.includes(days) || expires <= now + days * day ||
          ![amount, buyFee, sellFee].every(Number.isFinite) || buyFee < 0 || sellFee < 0) return null;
      const quantity = Math.floor((amount - buyFee) / q.ask);
      if (quantity < 1 || !Number.isSafeInteger(quantity)) return null;
      const cost = quantity * q.ask + buyFee;
      const remaining = (expires - now - days * day) / year;
      return {
        quantity, maximumLoss: cost,
        rows: moves.map(move => {
          const estimatedBid = Math.max(0, value(q.spot * (1 + move), remaining, volatility) - spread);
          const gross = (estimatedBid - q.ask) * quantity;
          // A zero bid models expiry worthless. No executable sale fee is charged in that case.
          const net = gross - buyFee - (estimatedBid > 0 ? sellFee : 0);
          return { move, estimatedBid, gross, net, instrumentReturn: estimatedBid / q.ask - 1, return: net / cost };
        })
      };
    }
  };
}

export function entryRead(levels, type, close, from, until) {
  if (!levels || !source(levels.source) || !close || close.date < from || close.date > until ||
      ![levels.trigger, levels.lastEntry, levels.invalidation, close.price].every(value => Number.isFinite(value) && value > 0) ||
      levels.currency !== close.currency || !levels.currency) return null;
  const sign = type === 'PUT' ? -1 : 1;
  const price = sign * close.price;
  const trigger = sign * levels.trigger;
  const max = sign * levels.lastEntry;
  const stop = sign * levels.invalidation;
  if (!(stop < trigger && trigger <= max)) return null;
  if (price <= stop) return 'Invalidation level crossed at the close';
  if (price > max) return 'Extended at the close · wait for a new setup';
  if (price >= trigger) return 'Entry zone reached at the close · verify the current price';
  return 'Entry trigger has not been reached at the close';
}
