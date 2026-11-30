import {
  instruments, overview, parseSymbol, instrument, chartLink, connectEquities, equitiesConnected,
  getHistory, priceText, pointTime, rangePoints, snapshot
} from './market-data.js?v=20261130.3';
import { records, watches, addWatch, removeWatch, updateRecords, purchaseFee, saleFee, profit, downloadBackup, readBackup, restoreBackup } from './records.js';
import { verifiedWarrant, brokerVerified, scenarioModel, entryRead, validIsin } from './warrants.js';
import { followSymbol, followedSymbols, summarizeClose, followChecks, saveFollowChecks } from './follow.js?v=20261130.3';
import { releaseFeed, latestReleases } from './news.js';

const $ = id => document.getElementById(id);
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[char]));
const safeLink = value => {
  if (!value) return '';
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
};
const external = (url, text, css = 'external') => safeLink(url)
  ? `<a class="${css}" href="${escapeHTML(safeLink(url))}" target="_blank" rel="noopener noreferrer">${escapeHTML(text)} <span class="external-arrow" aria-hidden="true">↗</span></a>`
  : '';
const marketRoute = symbol => '#markets/' + encodeURIComponent(symbol);
const money = value => new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' }).format(value);
const percent = value => new Intl.NumberFormat('en-GB', {
  style: 'percent', signDisplay: 'exceptZero', minimumFractionDigits: 2, maximumFractionDigits: 2
}).format(value / 100);
const munich = 'Europe/Berlin';
const date = (value, timeZone = munich, options = {}) => new Intl.DateTimeFormat('en-GB', {
  weekday: 'short', day: 'numeric', month: 'short', timeZone, ...options
}).format(value);
const munichClock = value => new Intl.DateTimeFormat('en-GB', {
  timeZone: munich, hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
}).format(value);
const todayISO = (value = new Date()) => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: munich, year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(value);
  const local = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return [local.year, local.month, local.day].join('-');
};
const editionDate = value => date(new Date(value + 'T00:00:00Z'), 'UTC', { year: 'numeric' });

const icons = {
  today: '<rect x="4" y="6" width="16" height="14" rx="2"/><path d="M8 3v5m8-5v5M4 11h16m-11 5h6"/>',
  markets: '<path d="M4 19V5m0 14h16M7 15l4-5 4 3 5-7"/>',
  ask: '<path d="M12 3c.6 5 4 8.4 9 9-5 .6-8.4 4-9 9-.6-5-4-8.4-9-9 5-.6 8.4-4 9-9Z"/>',
  trades: '<rect x="3.5" y="7.5" width="17" height="12" rx="2"/><path d="M8.5 7.5v-3h7v3m-12 5h17m-10 0v2h3v-2"/>',
  settings: '<path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="2.7" fill="#19201c"/><circle cx="15" cy="17" r="2.7" fill="#19201c"/>'
};
const icon = name => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${icons[name]}</svg>`;
document.querySelectorAll('[data-nav]').forEach(link => link.insertAdjacentHTML('afterbegin', icon(link.dataset.nav)));
$('settings-button').innerHTML = icon('settings');

let edition;
let editionDay;
let editionExpired;
let strategy = 'trading';
let portfolio = 'Trading';
let currentPage = '';
let selectedSymbol = overview[0];
let selectedPeriod = '1M';
let previousRoute;
let chartRequest = 0;
const prices = new Map();
const pulseSymbols = overview.slice(0, 2);
let pulseRequest = 0;

function renderDate() {
  const now = new Date();
  const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: munich }).format(now);
  const weekend = ['Sat', 'Sun'].includes(weekday);
  $('today-date').textContent = date(now, munich, { weekday: 'long', month: 'long' }) + ' · Munich';
  $('session-state').textContent = weekend ? 'Weekend preparation' : 'Market & investment overview';
}

function resolveRoute() {
  const [target, symbol] = location.hash.slice(1).split('/');
  const page = ['today', 'markets', 'ask', 'trades', 'calendar'].includes(target) ? target : 'today';
  try { return { page, symbol: parseSymbol(decodeURIComponent(symbol ?? '')) }; }
  catch { return { page, symbol: '' }; }
}

function route() {
  const { page, symbol } = resolveRoute();
  const pageChanged = page !== currentPage;
  currentPage = page;
  document.querySelectorAll('main > section').forEach(section => { section.hidden = section.id !== page; });
  document.querySelectorAll('[data-nav]').forEach(link => {
    if (link.dataset.nav === (page === 'calendar' ? 'today' : page)) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  if (page === 'markets') {
    if (symbol && symbol !== selectedSymbol) selectedPeriod = '1M';
    selectedSymbol = symbol || selectedSymbol;
    $('watch-status').textContent = '';
    renderWatchlist();
    renderChart();
  }
  if (page === 'trades') renderTrades();
  if (page === 'today') renderFollowed();
  if (previousRoute !== undefined && (pageChanged || page === 'markets')) {
    $(page + '-title').focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
  previousRoute = location.hash;
}

function lookup(symbol) {
  const destination = marketRoute(symbol);
  if (location.hash === destination) route();
  else location.hash = destination;
}

$('symbol-search').addEventListener('submit', event => {
  event.preventDefault();
  const symbol = parseSymbol($('symbol-input').value);
  if (!symbol) {
    $('symbol-input').setCustomValidity('Enter a ticker such as AAPL or SAP:XETR.');
    $('symbol-input').reportValidity();
    return;
  }
  $('symbol-input').value = '';
  lookup(symbol);
});
$('symbol-input').addEventListener('input', event => event.target.setCustomValidity(''));
$('symbols').innerHTML = Object.entries(instruments).map(([symbol, info]) =>
  `<option value="${symbol}">${escapeHTML(info.name)}</option>`).join('');

function publishedClose(symbol) {
  return edition?.market?.find(item => {
    if (item?.symbol !== symbol || !Number.isFinite(item.value) || item.value <= 0 || !safeLink(item.source) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(item.observedOn ?? '') || item.observedOn > todayISO()) return false;
    const time = Date.parse(item.observedOn);
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === item.observedOn;
  });
}

const closeValue = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 2 });
const closeLabel = close => `Close · ${editionDate(close.observedOn)}`;

function quoteRow(symbol, compact = false) {
  const info = instrument(symbol);
  const data = prices.get(symbol);
  const close = publishedClose(symbol);
  let value = 'Open chart';
  let metadata = info.venue;
  if (close && (!data || Date.parse(close.observedOn) > data.points.at(-1).time)) {
    value = `<strong>${closeValue.format(close.value)}</strong>`;
    metadata = closeLabel(close);
  } else if (data) {
    const { latest, change, stale } = snapshot(data);
    value = `<strong>${priceText(symbol, latest.price, data.currency)}</strong><small class="${change < 0 ? 'down' : 'up'}">${percent(change)}</small>`;
    metadata = (stale ? 'Older · ' : '') + (compact
      ? new Intl.DateTimeFormat('en-GB', data.dated
        ? { timeZone: 'UTC', day: 'numeric', month: 'short' }
        : { timeZone: munich, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(latest.time)
      : pointTime(latest, data.dated));
  } else if (info.provider) value = prices.has(symbol) ? 'Unavailable' : 'Loading…';
  return `<a class="quote-row" href="${marketRoute(symbol)}"><span><strong>${escapeHTML(info.name)}</strong>
    <small>${escapeHTML(metadata)}</small></span><span class="quote-value">${value}</span></a>`;
}

function renderOverview() {
  $('pulse').innerHTML = pulseSymbols.map(symbol => quoteRow(symbol, true)).join('');
  $('market-list').innerHTML = overview.map(symbol => quoteRow(symbol)).join('');
  $('pulse-note').textContent = 'Tap for the price source and chart';
}

async function refreshPulse(refresh = false) {
  const request = ++pulseRequest;
  const symbols = [...pulseSymbols, 'EUR/USD'];
  await Promise.all(symbols.map(async symbol => {
    let data;
    try { data = await getHistory(symbol, refresh); }
    catch { data = null; }
    if (request === pulseRequest) {
      prices.set(symbol, data);
      renderOverview();
    }
  }));
}

const followResults = new Map();
const releases = new Map();
const followLimit = 5;
let followRequest = 0;
let followBusy = false;
let followCheck;

function followList() {
  return followedSymbols(records().trades, watches());
}

function followedSetup(symbol) {
  return edition?.setups.find(item => followSymbol(ideaInfo(item).ticker) === symbol);
}

function followHighlights(entries) {
  const highlights = [];
  for (const entry of entries) {
    const { symbol, positions } = entry;
    const name = instrument(symbol).name;
    const setup = followedSetup(symbol);
    const data = followResults.get(symbol);
    const article = releases.get(symbol)?.[0];
    const caption = positions.size ? [...positions].join(' / ') + ' position' : 'Watched idea';
    if (article && Date.now() - article.time <= 48 * 60 * 60 * 1000) {
      highlights.push({ title: `${name} · Company release`, description: article.title, action: external(article.url, 'Read release'),
        source: `${stampText(article.time)} · ${article.source}`, time: article.time, priority: 3, key: 'news:' + symbol });
    }
    if (data) {
      const { latest, change, direction, stale, review } = summarizeClose(entry, data);
      const timing = setup && setupTiming(setup, symbol, ideaInfo(setup).type);
      const levelCrossed = timing && !timing.startsWith('Entry trigger has not');
      if (!stale && (levelCrossed || Math.abs(change) >= 2)) {
        highlights.push({ title: `${name} ${direction}${change ? ' ' + percent(Math.abs(change)).replace(/^\+/, '') : ''} at the close`,
          description: levelCrossed ? timing : review || 'Compared with the prior close.',
          action: `<a class="external" href="${marketRoute(symbol)}">View chart</a>`,
          source: `${pointTime(latest, data.dated)} · ${data.source}`, time: latest.time,
          priority: levelCrossed ? 4 : positions.size ? 2 : 1, key: 'close:' + symbol });
      }
    }
    if (setup && !oldEdition()) {
      const { ticker, type } = ideaInfo(setup);
      highlights.push({ title: `${name} · ${type} watch`, description: setup.shortReason || setup.why,
        action: `<button type="button" class="text-button" data-view-setup="${ticker}-${type}" data-view-strategy="${type === 'Shares' ? 'family' : 'trading'}">View setup</button>`,
        source: `Published ${editionDate(edition.date)} · ${caption}`, time: Date.parse(edition.date), priority: 0 });
    }
  }
  return highlights.map(item => ({ ...item, recent: followCheck?.newSources.has(item.key) ?? false }))
    .sort((a, b) => Number(b.recent) - Number(a.recent) || b.priority - a.priority || b.time - a.time);
}

function renderFollowed() {
  const panel = $('followed');
  const expanded = panel.querySelector('details')?.open;
  const section = panel.closest('section');
  let entries;
  try { entries = followList(); }
  catch {
    panel.innerHTML = '<p class="empty">Local positions or watches could not be read.</p>';
    section.classList.remove('has-update');
    $('refresh-followed').disabled = true;
    $('follow-note').textContent = '';
    return;
  }
  $('refresh-followed').disabled = followBusy || !entries.length;
  if (!entries.length) {
    panel.innerHTML = '<p class="empty">Watch an idea or link a ticker to a position for updates here.</p>';
    section.classList.remove('has-update');
    $('follow-note').textContent = '';
    return;
  }
  const checkedEntries = entries.slice(0, followLimit);
  const highlights = followHighlights(checkedEntries);
  const lead = highlights[0];
  section.classList.toggle('has-update', Boolean(lead?.priority));
  const message = followCheck?.available && !highlights.some(item => item.recent) ? 'No new material changes in this check.' : '';
  const rows = checkedEntries.map(entry => {
    const data = followResults.get(entry.symbol);
    const info = instrument(entry.symbol);
    const caption = entry.positions.size ? [...entry.positions].join(' / ') + ' position' : 'Watched idea';
    const asset = ['DAX:XETR', 'SXXP', 'SPX', 'NDX'].includes(entry.symbol) ? 'Index' : 'Stock';
    const title = `<a href="${marketRoute(entry.symbol)}">${escapeHTML(info.name)}</a>`;
    const news = releases.get(entry.symbol);
    const headlines = news?.length
      ? news.map(item => `<div class="release"><p class="note">${escapeHTML(item.source)} · ${stampText(item.time)}</p>${external(item.url, item.title)}</div>`).join('')
      : releases.has(entry.symbol) ? `<p class="note">${news ? 'No official release in the past 48 hours.' : 'Official release feed unavailable.'}</p>` : '';
    if (!data) {
      const status = followResults.has(entry.symbol) ? ' · Close unavailable' : '';
      return `<div class="list-row followed-item"><strong>${title}</strong><small class="note">${caption}${status}</small>${headlines}</div>`;
    }
    const { latest, change, direction, stale, review } = summarizeClose(entry, data);
    const first = data.points.at(-3);
    const extended = first && Math.abs(latest.price - first.price) >= .10 * first.price;
    const setup = followedSetup(entry.symbol);
    const timing = setup && setupTiming(setup, entry.symbol, ideaInfo(setup).type);
    const outlook = timing || (review && Math.abs(change) >= 2 ? review + '. Check whether your thesis still holds.' : '');
    return `<div class="list-row followed-item"><strong>${title}</strong>
      <small class="note">${caption} · ${stale ? 'Older close' : 'Last reported close'} · ${pointTime(latest, data.dated)} · ${escapeHTML(data.source)}</small>
      <p>${asset} ${direction} ${change ? percent(Math.abs(change)).replace(/^\+/, '') : ''}${change ? ' from the prior close' : ''}.</p>
      ${outlook ? `<p>${escapeHTML(outlook)}</p>` : ''}
      ${!stale && extended ? '<p class="note">Moved at least 10% over two trading sessions. Check the entry range before following the move.</p>' : ''}
      ${headlines}</div>`;
  }).join('');
  const checked = followCheck && `Checked ${munichClock(followCheck.time)} Munich`;
  panel.innerHTML = `${lead ? `<div class="list-row followed-item follow-lead">
      <small class="note">${lead.recent ? 'New in this check · ' : ''}${escapeHTML(lead.source)}</small>
      <strong>${escapeHTML(lead.title)}</strong><p>${escapeHTML(lead.description)}</p>${lead.action}</div>` :
    `<p class="empty">${message || 'No material update to show yet.'}</p>`}
    <details class="follow-details"${expanded ? ' open' : ''}><summary class="expand">All followed symbols</summary>${rows}
      ${entries.length > followLimit ? '<p class="empty">This overview checks the first five linked symbols. Find all saved symbols in Markets.</p>' : ''}
      ${equitiesConnected() ? '' : '<div class="list-row"><button type="button" class="text-button" data-follow-settings>Connect price feed</button></div>'}</details>`;
  $('follow-note').textContent = followBusy ? 'Checking followed symbols…' : [
    checked,
    followCheck?.failed ? (followCheck.available ? 'Some sources unavailable' : 'Market updates unavailable') : '',
    followCheck?.briefingFailed ? 'Briefing refresh failed' : '',
    lead ? message : '',
    equitiesConnected() ? 'Daily closes' : 'Price feed disconnected',
    'Push alerts off'
  ].filter(Boolean).join(' · ');
}

async function checkFollowed() {
  if (followBusy) return;
  let entries;
  try { entries = followList(); }
  catch { return; }
  const request = ++followRequest;
  const snapshots = [];
  followBusy = true;
  renderFollowed();
  const updates = entries.slice(0, followLimit).flatMap(entry => {
    const jobs = [];
    if (equitiesConnected()) jobs.push(getHistory(entry.symbol, true).catch(() => null).then(data => {
      if (request !== followRequest) return;
      followResults.set(entry.symbol, data);
      prices.set(entry.symbol, data);
      snapshots.push(['close:' + entry.symbol, data?.points.at(-1).time]);
    }));
    if (releaseFeed(entry.symbol)) jobs.push(latestReleases(entry.symbol).catch(() => null).then(items => {
      if (request !== followRequest) return;
      releases.set(entry.symbol, items);
      snapshots.push(['news:' + entry.symbol, items ? items[0]?.time ?? 0 : undefined]);
    }));
    return jobs;
  });
  const [briefingChecked] = await Promise.all([refreshEdition(), ...updates]);
  if (request !== followRequest) return;
  const saved = followChecks();
  const newSources = new Set();
  let updated = false;
  for (const [key, time] of snapshots) {
    if (!Number.isFinite(time) || time <= (saved.get(key) ?? -1)) continue;
    if (time) newSources.add(key);
    saved.delete(key);
    saved.set(key, time);
    updated = true;
  }
  if (updated) saveFollowChecks(saved);
  followCheck = { time: Date.now(), newSources, available: snapshots.some(([, time]) => Number.isFinite(time)),
    failed: snapshots.some(([, time]) => !Number.isFinite(time)), briefingFailed: briefingChecked === false };
  followBusy = false;
  renderFollowed();
  refreshIdeaDecisions();
  renderOverview();
}

function clearFollowResults() {
  ++followRequest;
  followBusy = false;
  followCheck = null;
  followResults.clear();
  for (const symbol of prices.keys()) {
    if (symbol !== 'EUR/USD') prices.delete(symbol);
  }
  renderFollowed();
  renderOverview();
  renderIdeas();
}

$('refresh-followed').addEventListener('click', checkFollowed);
$('followed').addEventListener('click', event => {
  if (event.target.closest('[data-follow-settings]')) {
    openSettings(true);
    return;
  }
  const button = event.target.closest('[data-view-setup]');
  if (!button) return;
  if (strategy !== button.dataset.viewStrategy) document.querySelector(`[data-strategy="${button.dataset.viewStrategy}"]`).click();
  const card = document.querySelector(`[data-idea="${CSS.escape(button.dataset.viewSetup)}"]`);
  if (!card) return;
  const region = card.closest('.us-opportunities');
  if (region) region.open = true;
  card.open = true;
  card.querySelector('summary').focus({ preventScroll: true });
  card.scrollIntoView({ block: 'start' });
});

function renderWatchlist() {
  try {
    const rows = watches();
    $('watchlist').innerHTML = rows.map(item => {
      const symbol = parseSymbol(item.ticker);
      const info = symbol && marketRoute(symbol);
      const body = `<span><strong>${escapeHTML(item.name)}</strong><small>${escapeHTML(item.instrument)}</small></span>`;
      return `<div class="watch-row">
        ${info ? `<a class="quote-row" href="${info}">${body}<span aria-hidden="true">›</span></a>` : `<div class="quote-row">${body}</div>`}
        <button type="button" class="icon-button" data-remove-watch="${escapeHTML(item.key)}" aria-label="Remove ${escapeHTML(item.name)} from watchlist">×</button></div>`;
    }).join('') || '<p class="empty">Open an instrument and tap Watch to follow it.</p>';
    const watching = rows.some(item => parseSymbol(item.ticker) === selectedSymbol);
    $('watch-symbol').textContent = watching ? 'Watching' : 'Watch';
    $('watch-symbol').setAttribute('aria-pressed', String(watching));
    $('watch-symbol').disabled = watching;
  } catch {
    $('watchlist').textContent = 'Watchlist storage could not be read. Existing data is untouched.';
    $('watch-symbol').disabled = true;
  }
}

function watch(symbol, name, statusElement) {
  try {
    statusElement.textContent = addWatch(symbol, name) ? 'Added to your watchlist.' : 'Your watchlist has reached 100 entries.';
    renderWatchlist();
    renderFollowed();
  } catch {
    statusElement.textContent = 'Could not save the watch. Check browser storage.';
  }
}

function chartMarkup(symbol, data, points) {
  const first = points[0];
  const last = points.at(-1);
  const min = Math.min(...points.map(point => point.price));
  const max = Math.max(...points.map(point => point.price));
  const spread = max - min;
  const coords = points.map(point => [
    12 + 336 * (point.time - first.time) / (last.time - first.time),
    spread ? 121 - 101 * (point.price - min) / spread : 70
  ]);
  const line = coords.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ');
  const [x, y] = coords.at(-1);
  $('chart-body').innerHTML += `<div class="chart-visual">
    <svg viewBox="0 0 360 145" role="img" aria-label="${escapeHTML(instrument(symbol).name)} price history">
      <defs><linearGradient id="chart-fill" x2="0" y2="1" gradientUnits="objectBoundingBox">
        <stop stop-color="#a9d291" stop-opacity=".32"/><stop offset="1" stop-color="#a9d291" stop-opacity="0"/>
      </linearGradient></defs>
      <path d="M12 20h336M12 70h336M12 121h336" fill="none" stroke="#364439"/>
      <polygon points="12,137 ${line} 348,137" fill="url(#chart-fill)"/>
      <polyline points="${line}" fill="none" stroke="#d4f3b7" stroke-width="2.3" stroke-linejoin="round"/>
      <path id="chart-cursor" d="M${x} 12V137" stroke="#90a88d" stroke-dasharray="3 4"/>
      <circle id="chart-dot" cx="${x}" cy="${y}" r="4" fill="#d4f3b7"/>
    </svg>
    <label class="visually-hidden" for="chart-point">Explore price history</label>
    <input id="chart-point" type="range" min="0" max="${points.length - 1}" value="${points.length - 1}">
    <p id="chart-readout" class="chart-readout note"></p></div>`;
  const slider = $('chart-point');
  function move() {
    const point = points[Number(slider.value)];
    const [x, y] = coords[Number(slider.value)];
    $('chart-dot').setAttribute('cx', x);
    $('chart-dot').setAttribute('cy', y);
    $('chart-cursor').setAttribute('d', `M${x} 12V137`);
    const caption = pointTime(point, data.dated) + ' · ' + priceText(symbol, point.price, data.currency);
    $('chart-readout').textContent = caption;
    slider.setAttribute('aria-valuetext', caption);
  }
  slider.addEventListener('input', move);
  move();
}

async function renderChart(refresh = false, focusPeriod = false) {
  const request = ++chartRequest;
  const symbol = selectedSymbol;
  const period = selectedPeriod;
  const info = instrument(symbol);
  $('chart-title').textContent = info.name;
  $('chart-venue').textContent = info.venue;
  $('chart-body').innerHTML = '<p class="muted">Loading price history…</p>';
  const link = external(chartLink(symbol), 'Open in TradingView') +
    (info.news ? external(info.news, 'Company news') : '');
  let data;
  let failed = false;
  try { data = await getHistory(symbol, refresh); }
  catch { failed = true; }
  if (request !== chartRequest || currentPage !== 'markets') return;
  const close = publishedClose(symbol);
  const closeMarkup = close && (!data || Date.parse(close.observedOn) > data.points.at(-1).time)
    ? `<div class="quote-hero">${closeValue.format(close.value)}</div><p class="note">${escapeHTML(closeLabel(close))} · ${external(close.source, 'Closing price source')}</p>` : '';
  if (closeMarkup && !data) {
    $('chart-body').innerHTML = closeMarkup + `<div class="chips">${link}</div>`;
    return;
  }

  if (!data) {
    if (symbol === 'BTC/EUR') {
      $('chart-body').innerHTML = '<p class="muted">This saved symbol has an external chart.</p>' + link;
      return;
    }
    $('chart-body').innerHTML = failed
      ? `<p class="muted">Price history is unavailable for this symbol.</p><div class="chips"><button type="button" data-retry>Retry</button>${link}</div>`
      : `<p class="muted">An equity feed is needed for in-app prices.</p><div class="chips"><button type="button" data-feed-settings>Connect equity feed</button>${link}</div>`;
    return;
  }

  const { latest, change, stale } = snapshot(data);
  const periods = ['1W', '1M', '3M'];
  const label = (stale ? 'Older observation · ' : '') + data.label;
  $('chart-body').innerHTML = closeMarkup + `<div class="${closeMarkup ? 'note' : 'quote-hero'}">${priceText(symbol, latest.price, data.currency)}</div>
    <p class="${change < 0 ? 'down' : 'up'}">${percent(change)} <small>vs previous observation</small></p>
    <p class="note">${label} · ${pointTime(latest, data.dated)} · ${data.source}</p>
    <div class="chips" role="group" aria-label="Chart period">${periods.map(option =>
      `<button type="button" data-period="${option}" aria-pressed="${option === period}">${option}</button>`).join('')}</div>`;
  const points = rangePoints(data, period);
  if (points.length >= 2) chartMarkup(symbol, data, points);
  else $('chart-body').insertAdjacentHTML('beforeend', '<p class="note">Too few observations in this period. Choose a longer period.</p>');
  $('chart-body').insertAdjacentHTML('beforeend', `<div class="chips"><button type="button" data-retry>Refresh</button>${link}</div>`);
  if (focusPeriod) $('chart-body').querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
}

$('chart-body').addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.dataset.period && button.dataset.period !== selectedPeriod) {
    selectedPeriod = button.dataset.period;
    renderChart(false, true);
  }
  if (Object.hasOwn(button.dataset, 'retry')) renderChart(true);
  if (Object.hasOwn(button.dataset, 'feedSettings')) openSettings(true);
});

$('watch-symbol').addEventListener('click', () => watch(selectedSymbol, instrument(selectedSymbol).name, $('watch-status')));
$('watchlist').addEventListener('click', event => {
  const button = event.target.closest('[data-remove-watch]');
  if (!button || !confirm('Remove this watchlist entry?')) return;
  try {
    removeWatch(button.dataset.removeWatch);
    renderWatchlist();
    $('watch-status').textContent = 'Watch removed.';
    renderFollowed();
  } catch {
    $('watch-status').textContent = 'Could not remove this watch.';
  }
});

function ideaInfo(setup) {
  const ticker = setup.name.match(/\(([A-Z0-9.-]+)\)$/)?.[1] || '';
  const type = /\bCALL\b/i.test(setup.instrument) ? 'CALL' : /\bPUT\b/i.test(setup.instrument) ? 'PUT' : /\bshares\b/i.test(setup.instrument) ? 'Shares' : '';
  const name = ticker ? setup.name.slice(0, -(ticker.length + 3)) : setup.name;
  return { ticker, name, type };
}

function oldEdition() {
  return edition && ((edition.validThrough || edition.sessionDate || edition.date) < todayISO() ||
    Date.parse(edition.validUntil) <= Date.now());
}

function upcomingEvents() {
  return (edition?.events ?? []).filter(event => Date.parse(event.startsAt) > Date.now())
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
}

function eventTime(event) {
  const stamp = Date.parse(event.startsAt);
  return Number.isFinite(stamp)
    ? date(stamp, munich, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) + ' Munich'
    : event.time;
}

function eventCard(event) {
  return `<details class="idea"><summary><strong>${escapeHTML(event.name)}</strong>
    <small class="idea-meta">${escapeHTML(eventTime(event))}</small></summary>
    <div class="idea-details"><p>${escapeHTML(event.impact)}</p>${external(event.source, 'Release details')}</div></details>`;
}

function stampText(time) {
  return date(time, munich, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) + ' Munich';
}

function productMarkup(product, type, index) {
  if (!product) return '<section class="setup-product"><h3>Warrant P&amp;L</h3><p class="note">Awaiting a verified product.</p></section>';
  const active = Date.parse(product.expiresAt) > Date.now();
  const market = active && brokerVerified(product);
  const model = active && scenarioModel(product);
  const dateLabel = product.finalValuation === true ? 'Final valuation ' : 'Expires ';
  const productDate = product.lastTradingDate ? 'Last trading day ' + editionDate(product.lastTradingDate) :
    dateLabel + date(Date.parse(product.expiresAt), munich, { year: 'numeric' });
  return `<section class="setup-product"><h3>Warrant P&amp;L</h3>
    ${model ? `<p class="note">Warrant bid ${money(model.bid)} / ask ${money(model.ask)} · ${stampText(model.quoteTime)}</p>
      <p class="note">Underlying ${escapeHTML(priceText('', model.spot, product.currency))} · ${stampText(model.spotTime)}</p>
      <div class="chips">${external(product.quote.warrantSource, 'Warrant quote')}${external(product.quote.underlyingSource, 'Stock quote')}</div>
      <details class="secondary"><summary>Estimate warrant scenarios</summary>
        <form data-scenario="${index}">
          <div class="fields"><label>Investment (€)<input name="amount" type="number" min="1" max="1000000" step=".01" placeholder="e.g. 75" inputmode="decimal" required></label>
          <label>Timeframe<select name="horizon">${model.horizons.map(days => `<option value="${days}">${days} calendar days</option>`).join('')}</select></label></div>
          <button class="primary">Estimate</button>
          <output aria-live="polite"></output>
        </form>
      </details>` : `<p class="note">${active ? 'Awaiting broker quote and verified pricing inputs.' : 'Product expired.'}</p>`}
    <details class="secondary"><summary>Product terms and risks</summary>
      <p class="note">${escapeHTML(product.issuer)} ${type} Optionsschein · ${product.wkn ? 'WKN ' + escapeHTML(product.wkn) + ' · ' : ''}Strike ${escapeHTML(priceText('', product.strike, product.currency))}
        · Ratio ${product.ratio} · ${productDate}</p>
      <p class="note">Issuer terms checked ${stampText(Date.parse(product.checkedAt))}. Check bid, ask and spread before setting a limit. Volatility, time decay and FX affect the warrant. The full stake can be lost.</p>
      <div class="chips">${external(product.issuerSource, 'Issuer terms')}${market ? external(product.broker.source, 'Listing evidence') : ''}</div></details></section>`;
}

function directionalLean(setup, type) {
  const score = setup.confidence;
  if (!Number.isInteger(score) || score < 1 || score > 100) return '';
  if (score <= 50) return 'Uncertain direction';
  const direction = type === 'PUT' ? 'bearish' : 'bullish';
  return score < 65 ? `Slight ${direction} lean` : `${direction[0].toUpperCase() + direction.slice(1)} lean`;
}

function entrySummary(setup, type) {
  const levels = setup.entryLevels;
  if (!levels || !safeLink(levels.source) || !/^[A-Z]{3}$/.test(levels.currency) ||
      ![levels.trigger, levels.lastEntry].every(value => Number.isFinite(value) && value > 0)) return '';
  const put = type === 'PUT';
  if (put ? levels.lastEntry > levels.trigger : levels.lastEntry < levels.trigger) return '';
  const format = amount => new Intl.NumberFormat('en-GB', {
    style: 'currency', currency: levels.currency, currencyDisplay: 'narrowSymbol', maximumFractionDigits: 2, minimumFractionDigits: 0
  }).format(amount);
  const low = format(Math.min(levels.trigger, levels.lastEntry));
  const high = format(Math.max(levels.trigger, levels.lastEntry));
  return `Stock entry ${low}–${high} · Pass ${put ? 'below ' + low : 'above ' + high}`;
}

function outlookMarkup(outlook) {
  if (!outlook || ![3, 5, 7, 14].includes(outlook.days)) return '';
  return `<section class="setup-product"><h3>Stock scenarios · ${outlook.days} sessions</h3>
    <p class="note">Estimated share-price moves after a confirmed entry.</p>
    <dl><dt>Favorable</dt><dd>${escapeHTML(outlook.favorable)}</dd>
      <dt>Base case</dt><dd>${escapeHTML(outlook.base)}</dd>
      <dt>Adverse</dt><dd>${escapeHTML(outlook.adverse)}</dd></dl></section>`;
}

function setupTiming(setup, ticker, type) {
  const history = prices.get(parseSymbol(ticker));
  if (!history) return '';
  const { latest, stale } = snapshot(history);
  if (stale) return '';
  return entryRead(setup.entryLevels, type, {
    date: new Date(latest.time).toISOString().slice(0, 10), price: latest.price, currency: history.currency
  }, edition.sessionDate || edition.date, edition.validThrough || edition.sessionDate || edition.date);
}

function setupDecision(setup, ticker, type) {
  if (oldEdition()) return 'Review needed · Session ended';
  const timing = setupTiming(setup, ticker, type);
  if (timing) return timing;
  const status = setup.status === 'Watch' ? 'Watch' : 'Developing';
  const recheck = Date.parse(setup.recheckAt);
  if (!Number.isFinite(recheck)) return status;
  if (recheck <= Date.now()) return status + ' · Check the latest price';
  const day = todayISO(new Date(recheck)) === todayISO() ? '' :
    ' ' + new Intl.DateTimeFormat('en-GB', { timeZone: munich, weekday: 'short' }).format(recheck);
  return `${status} · Recheck after ${munichClock(recheck)} Munich${day}`;
}

function refreshIdeaDecisions() {
  for (const setup of edition?.setups ?? []) {
    const { ticker, type } = ideaInfo(setup);
    const decision = document.querySelector(`[data-idea="${CSS.escape(`${ticker}-${type}`)}"] .idea-decision`);
    if (decision) decision.textContent = setupDecision(setup, ticker, type);
  }
}

function renderIdeas() {
  const ideas = $('ideas');
  const expanded = new Set([...ideas.querySelectorAll('[data-idea][open]')].map(card => card.dataset.idea));
  const archived = oldEdition();
  const setups = (edition?.setups ?? []).filter(setup => {
    const { type } = ideaInfo(setup);
    return strategy === 'family' ? type === 'Shares' : type === 'CALL' || type === 'PUT';
  });
  const entries = [];
  const usEntries = [];
  for (const setup of setups) {
    const { ticker, name, type } = ideaInfo(setup);
    const shares = type === 'Shares';
    const key = `${ticker}-${type}`;
    const status = setupDecision(setup, ticker, type);
    const lean = directionalLean(setup, type);
    const entry = !archived && entrySummary(setup, type);
    const product = shares ? null : verifiedWarrant(setup.product, type, ticker);
    const label = shares ? 'Shares · Long' : (product && Date.parse(product.expiresAt) > Date.now()
      ? type + ' Optionsschein' : 'Stock setup · ' + (type === 'CALL' ? 'Bullish' : 'Bearish'));
    const card = `<details class="idea" data-idea="${escapeHTML(key)}"${expanded.has(key) ? ' open' : ''}><summary>
      <span class="idea-decision">${escapeHTML(status)}</span>
      <span><strong>${escapeHTML(name)}</strong><span class="ticker">${ticker}</span></span>
      <small class="idea-meta">${label}${lean ? ' · ' + lean : ''} · ${escapeHTML(setup.horizon)}</small>
      <span class="idea-reason">${escapeHTML(entry || setup.shortReason || setup.why)}</span></summary>
      <div class="idea-details">
      <dl>
        <dt>Entry condition</dt><dd>${escapeHTML(setup.trigger)}</dd>
      </dl>
      ${product && Date.parse(product.expiresAt) > Date.now() ? `<div class="chips idea-copy"><strong>ISIN ${product.isin}</strong>${archived ? '' : `<button type="button" data-copy-isin="${product.isin}">Copy ISIN</button>`}</div>
        <p class="note idea-listing">${brokerVerified(product) ? 'Trade Republic listing checked' : 'Confirm the listing in Trade Republic'}</p>` : ''}
      <dl>
        <dt>Targets</dt><dd>${escapeHTML(setup.target)}</dd>
        <dt>Risk and invalidation</dt><dd>${escapeHTML(setup.risk)}</dd>
        ${setup.avoid ? `<dt>When to pass</dt><dd>${escapeHTML(setup.avoid)}</dd>` : ''}
      </dl>
      ${outlookMarkup(setup.outlook)}
      ${shares || archived ? '' : productMarkup(product, type, edition.setups.indexOf(setup))}
      <details class="secondary"><summary>Research and confidence</summary><dl>
        <dt>Why it matters</dt><dd>${escapeHTML(setup.why)}</dd>
        ${lean ? `<dt>Directional conviction · ${setup.confidence}/100</dt><dd>${escapeHTML(setup.confidenceBasis)} Warrant profit depends on its price and costs.</dd>` : ''}
        ${setup.reference ? `<dt>Last regular close</dt><dd>${escapeHTML(setup.reference.label)} · ${external(setup.reference.source, 'Price history')}</dd>` : ''}
        <dt>Reassess</dt><dd>${oldEdition() ? 'This research is older than its intended session.' : escapeHTML(setup.reassess || 'Check the next regular session and fresh price action.')}</dd>
      </dl>${external(setup.source, 'Research source')}</details>
      ${shares ? '<p class="note">Share price and executable entry have not been verified.</p>' : ''}
      ${ticker ? `<div class="chips"><a class="external" href="${marketRoute(ticker)}">View chart</a><button type="button" data-watch-idea="${ticker}">Watch</button></div>` : ''}
      <p class="note" role="status"></p></div></details>`;
    (setup.region === 'US' ? usEntries : entries).push(card);
  }
  const cards = [...entries, ...usEntries].join('');
  if (archived) {
    ideas.innerHTML = '<p class="empty">No setups for the current session.</p>' + (cards ?
      `<details class="secondary previous-setups"><summary>Previous setups</summary>${cards}</details>` : '');
  } else {
    const empty = strategy === 'trading' && edition?.decisionNote ? edition.decisionNote : 'No published opportunities for this strategy.';
    const usOpen = ideas.querySelector('.us-opportunities')?.open || false;
    ideas.innerHTML = (entries.join('') || `<p class="empty">${escapeHTML(empty)}</p>`) + (usEntries.length
      ? `<details class="secondary us-opportunities"${usOpen ? ' open' : ''}><summary>US opportunities</summary>${usEntries.join('')}</details>` : '');
  }
}

function renderEdition() {
  editionDay = todayISO();
  editionExpired = Boolean(oldEdition());
  if (!edition) {
    $('briefing').innerHTML = '<p>Published research is unavailable.</p>';
    $('next-event').innerHTML = '<p class="empty">No event data available.</p>';
    $('calendar-events').innerHTML = '<p class="empty">No event data available.</p>';
    $('next-plan').textContent = 'No preparation notes available.';
    renderIdeas();
    return;
  }
  const sources = edition.geopolitics ? edition.sources ?? [] : (edition.sources ?? []).slice(0, 1);
  const archived = oldEdition();
  const checkedAt = Date.parse(edition.publishedAt);
  const timing = Number.isFinite(checkedAt) ? stampText(checkedAt) : editionDate(edition.date);
  const title = archived ? 'No current briefing yet' : escapeHTML(edition.title);
  const info = archived ? 'The last published plan has ended. Wait for a new plan before using any of its setups.' :
    escapeHTML(edition.implication || edition.summary);
  $('briefing').innerHTML = `<h3>${title}</h3><p class="note brief-freshness">Last published ${escapeHTML(timing)}</p>
    <p class="brief-summary">${info}</p>
    ${!archived && edition.updateNote ? `<p class="note session-update">${escapeHTML(edition.updateNote)}</p>` : ''}
    ${!archived && edition.review ? `<p class="brief-review"><strong>Since the last plan</strong> ${escapeHTML(edition.review)}</p>` : ''}
    <details><summary class="expand brief-toggle">${archived ? 'Read previous briefing' : 'Read briefing'}</summary>
      ${archived ? `<p class="expanded-copy"><strong>${escapeHTML(edition.title)}</strong></p>` : ''}
      ${edition.observation ? `<p class="expanded-copy"><strong>Reported</strong> ${escapeHTML(edition.observation)}</p>` : ''}
      <p class="expanded-copy"><strong>Outlook</strong> ${escapeHTML(edition.summary)}</p>
      ${edition.geopolitics ? `<p class="expanded-copy"><strong>Geopolitics</strong> ${escapeHTML(edition.geopolitics)}</p>` : ''}
      ${edition.usNote ? `<p class="expanded-copy"><strong>US afternoon</strong> ${escapeHTML(edition.usNote)}</p>` : ''}
      <div class="chips">${sources.map(item => external(item.url, item.name)).join('')}</div></details>`;
  renderIdeas();
  renderOverview();
  if (currentPage === 'markets' && pulseSymbols.includes(selectedSymbol)) renderChart();
  renderFollowed();
  renderEvents();
  $('next-plan').innerHTML = edition.next?.length
    ? `<p class="note">Intended session · ${escapeHTML(edition.session)}</p><ol>${edition.next.map(item => `<li>${escapeHTML(item)}</li>`).join('')}</ol>`
    : '<p class="muted">No preparation notes in this edition.</p>';
}

function renderEvents() {
  const events = upcomingEvents();
  const checkpoints = (edition.checkpoints ?? []).filter(item => Date.parse(item.startsAt) > Date.now());
  const calendar = [...events, ...checkpoints].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  $('next-event').innerHTML = events.length ? eventCard(events[0]) : '<p class="empty">No upcoming event in this edition.</p>';
  $('calendar-note').textContent = 'Published ' + editionDate(edition.date) + ' · Times in Munich';
  $('calendar-events').innerHTML = calendar.map(eventCard).join('') || '<p class="empty">No upcoming event in this edition.</p>';
}

async function refreshEdition(refresh = false) {
  const button = $('refresh-brief');
  if (button.disabled) return;
  button.disabled = true;
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 7500);
    let data;
    try {
      const response = await fetch('./briefing.json', { cache: 'no-store', signal: controller.signal });
      if (!response.ok) throw new Error('Research unavailable');
      data = await response.json();
    } finally { clearTimeout(timeout); }
    if (data?.schema !== 1 || !/^\d{4}-\d{2}-\d{2}$/.test(data.date) || !Number.isFinite(Date.parse(data.date)) ||
      typeof data.summary !== 'string' || !Array.isArray(data.setups) ||
      data.setups.some(setup => typeof setup?.name !== 'string') ||
      (data.market != null && !Array.isArray(data.market)) ||
      (data.events != null && !Array.isArray(data.events)) ||
      (data.checkpoints != null && !Array.isArray(data.checkpoints))) throw new Error('Invalid edition');

    const changed = JSON.stringify(edition) !== JSON.stringify(data);
    $('brief-status').textContent = refresh ? (changed ? 'Updated briefing loaded.' : 'You already have the latest published briefing.') : '';
    edition = data;
    if (changed || refresh || editionDay !== todayISO() || editionExpired !== Boolean(oldEdition())) renderEdition();
    else {
      refreshIdeaDecisions();
      renderEvents();
    }
    return true;
  } catch {
    $('brief-status').textContent = edition ? 'Refresh failed. Showing the previous edition.' : '';
    if (!edition || editionDay !== todayISO() || editionExpired !== Boolean(oldEdition())) renderEdition();
    return false;
  } finally { button.disabled = false; }
}

$('refresh-brief').addEventListener('click', () => {
  refreshEdition(true);
  refreshPulse(true);
});
document.querySelectorAll('[data-strategy]').forEach(button => {
  button.addEventListener('click', () => {
    strategy = button.dataset.strategy;
    document.querySelectorAll('[data-strategy]').forEach(item => item.setAttribute('aria-pressed', String(item === button)));
    renderIdeas();
  });
});
$('ideas').addEventListener('click', event => {
  const button = event.target.closest('[data-watch-idea]');
  if (!button) return;
  const symbol = parseSymbol(button.dataset.watchIdea);
  if (!symbol) return;
  watch(symbol, instrument(symbol).name, button.closest('.idea-details').querySelector('[role="status"]'));
});

$('ideas').addEventListener('submit', event => {
  const form = event.target.closest('[data-scenario]');
  if (!form) return;
  event.preventDefault();
  const setup = edition?.setups[Number(form.dataset.scenario)];
  if (!setup) return;
  const { ticker, type } = ideaInfo(setup);
  const product = verifiedWarrant(setup.product, type, ticker);
  const model = scenarioModel(product);
  const output = form.querySelector('output');
  if (!model) {
    output.textContent = 'The quotes are now too old to estimate this scenario. Refresh the briefing for updated evidence.';
    return;
  }
  let buy = 1;
  let sell = 1;
  try {
    const data = records();
    buy = purchaseFee(data);
    sell = saleFee(data);
  } catch {}
  const result = model.simulate(Number(form.elements.horizon.value), Number(form.elements.amount.value), buy, sell);
  if (!result) {
    output.textContent = 'Use an amount that covers at least one unit plus the purchase fee, and a timeframe before expiry.';
    return;
  }
  output.innerHTML = `<table class="scenarios"><thead><tr><th scope="col">Stock</th><th scope="col">Warrant</th><th scope="col">Net (€)</th></tr></thead>
    <tbody>${result.rows.map(row => `<tr><th scope="row">${percent(row.move * 100)}</th><td>${percent(row.instrumentReturn * 100)}</td><td>${money(row.net)}</td></tr>`).join('')}</tbody></table>
    <details class="secondary"><summary>Gross P&amp;L and net return</summary>
      <table class="scenarios"><thead><tr><th scope="col">Stock</th><th scope="col">Gross (€)</th><th scope="col">Net return</th></tr></thead>
      <tbody>${result.rows.map(row => `<tr><th scope="row">${percent(row.move * 100)}</th><td>${money(row.gross)}</td><td>${percent(row.return * 100)}</td></tr>`).join('')}</tbody></table></details>
    <p class="note">${result.quantity} whole units · Maximum modeled loss ${money(result.maximumLoss)} · Purchase fee ${money(buy)} · Sale fee ${money(sell)}</p>
    <p class="note">The model keeps implied volatility (${percent(model.volatility * 100)}), rates, dividend yield, FX and the quoted spread constant. Each row is a scenario. A warrant can expire worthless, and an executable bid may differ.</p>`;
});

document.addEventListener('click', async event => {
  const button = event.target.closest('[data-copy-isin]');
  if (!button) return;
  const code = button.dataset.copyIsin;
  if (!validIsin(code)) return;
  const original = 'Copy ISIN';
  try {
    await navigator.clipboard.writeText(code);
    button.textContent = 'Copied';
  } catch {
    button.textContent = 'Select the ISIN to copy';
  }
  setTimeout(() => { button.textContent = original; }, 2200);
});

function localAnswer(question) {
  const query = question.toLowerCase();
  const next = upcomingEvents()[0];
  let answer;
  if (/\b(price|quote|current price|worth)\b/.test(query)) {
    return 'Open the instrument in Markets to see available prices and their source date. This assistant cannot retrieve live prices.';
  }
  if (/\b(next event|catalyst|calendar|jolts|payrolls)\b/.test(query)) {
    answer = next ? `${next.name} · ${eventTime(next)}\n${next.impact}` : 'There is no upcoming event in the published edition.';
  } else if (/\b(prepare|tomorrow|preparation)\b/.test(query)) {
    answer = edition?.next?.length ? edition.next.join('\n') : 'There are no published preparation notes.';
  } else if (/\b(hold|sell|buy|stop|enter|invest|recommend)\b/.test(query)) {
    return 'I can explain the published ideas and their conditions. I cannot assess a personal entry, exit or allocation from this data.';
  } else if (/\b(shares|family|call|put|mu|vrtx|nem|micron|vertex|newmont)\b/.test(query)) {
    const type = /\bcall\b/.test(query) ? 'CALL' : /\bput\b/.test(query) ? 'PUT' : /\b(shares|family)\b/.test(query) ? 'Shares' : '';
    const setups = (edition?.setups ?? []).filter(setup => {
      const info = ideaInfo(setup);
      return type ? info.type === type : query.includes(info.name.split(' ')[0].toLowerCase()) || (info.ticker && query.split(/\W+/).includes(info.ticker.toLowerCase()));
    });
    answer = setups.map(setup => setup.name + ' · ' + setup.trigger).join('\n') || 'No matching setup in this edition.';
  } else if (/\b(briefing|market|overnight)\b/.test(query)) {
    answer = edition?.summary || 'No briefing is available.';
  } else {
    return 'I can summarize the published briefing, explain a named setup or show the next published event. Live AI is disconnected.';
  }
  return edition ? answer + '\n\nPublished ' + editionDate(edition.date) + (oldEdition() ? ' · Older edition' : '') : answer;
}

function ask(question) {
  const text = question.trim();
  if (!text) return;
  const log = $('answers');
  while (log.children.length >= 8) log.firstElementChild.remove();
  for (const [message, role] of [[text, 'question'], [localAnswer(text), 'answer']]) {
    const paragraph = document.createElement('p');
    paragraph.className = 'message ' + role;
    paragraph.textContent = message;
    log.append(paragraph);
  }
}

$('ask-form').addEventListener('submit', event => {
  event.preventDefault();
  ask($('question').value);
  event.target.reset();
});
$('questions').addEventListener('click', event => {
  const question = event.target.closest('[data-question]')?.dataset.question;
  if (question) ask(question);
});

function detailsLine(label, value) {
  return value === '' || value == null ? '' : `<dt>${label}</dt><dd>${escapeHTML(value)}</dd>`;
}

function tradeCard(trade, data) {
  const net = profit(trade, data);
  const closed = trade.exit != null;
  const type = trade.type === 'CALL' || trade.type === 'PUT' ? trade.type + ' Optionsschein' : trade.type;
  const label = closed ? 'Realized net' : 'Estimated net';
  const underlying = followSymbol(trade.underlying);
  const isin = typeof trade.isin === 'string' && validIsin(trade.isin) ? trade.isin : '';
  const price = net === null ? 'No bid recorded' : label + ' ' + money(net);
  const fields = [
    ['Purchase date', trade.date], ['ISIN', trade.isin], ['Purchase fee', money(trade.buyFee)],
    ['Target', trade.target > 0 ? money(trade.target) : ''], ['Stop', trade.stop > 0 ? money(trade.stop) : ''],
    ['Investment thesis', trade.reason], ['Last recorded bid', trade.mark != null ? money(trade.mark) : ''],
    ['Bid recorded', trade.markTime], ['Executed sale price', closed ? money(trade.exit) : ''],
    ['Sale fee', closed ? money(trade.sellFee) : ''],
    ['Sale recorded', trade.closed && Number.isFinite(Date.parse(trade.closed)) ? date(Date.parse(trade.closed)) : '']
  ];
  return `<details class="idea"><summary><strong>${escapeHTML(trade.name)}</strong>
    <small class="idea-meta">${escapeHTML(type)} · ${escapeHTML(trade.qty)} × ${money(trade.entry)}</small>
    <span class="idea-reason ${net === null ? '' : net < 0 ? 'down' : 'up'}">${escapeHTML(price)}</span></summary>
    <div class="idea-details"><dl>${fields.map(([name, value]) => detailsLine(name, value)).join('')}</dl>
    ${isin ? `<button type="button" class="text-button" data-copy-isin="${isin}">Copy ISIN</button>` : ''}
    ${closed ? '' : `<details class="secondary"><summary>${underlying ? 'Underlying · ' + escapeHTML(underlying) : 'Link underlying for follow-up'}</summary>
      <form data-link-symbol="${escapeHTML(trade.id)}" class="search"><input name="underlying" aria-label="Underlying ticker" maxlength="30" value="${escapeHTML(underlying)}" placeholder="e.g. NVDA, SAP:XETR or DAX"><button type="submit" class="primary">Save</button></form>
      <p class="note" role="status"></p></details><div class="chips"><button type="button" data-position="mark" data-id="${escapeHTML(trade.id)}">Update bid</button>
    <button type="button" data-position="sale" data-id="${escapeHTML(trade.id)}">Record sale</button></div>`}</div></details>`;
}

function savedCard(item) {
  const fields = [
    ['ISIN supplied', item.isin], ['Research timestamp', item.stamp], ['Evidence score', item.score],
    ['Favorable scenario', item.up != null ? item.up + '%' : ''],
    ['Adverse scenario', item.down != null ? item.down + '%' : ''],
    ['Buy limit (€)', item.entryLimit], ['Target (€)', item.exitLimit], ['Stop (€)', item.stopLimit],
    ['Evidence', item.reason], ['Risks', item.risk]
  ];
  return `<details class="idea"><summary><strong>${escapeHTML(item.name)}</strong>
    <small class="idea-meta">${escapeHTML(item.type)} · ${escapeHTML(item.horizon)} · Manually recorded</small></summary>
    <div class="idea-details"><dl>${fields.map(([name, value]) => detailsLine(name, value)).join('')}</dl>
    ${external(item.source, 'Saved source')}</div></details>`;
}

function renderTrades() {
  try {
    const data = records();
    const trades = data.trades.filter(item => (item.portfolio || 'Trading') === portfolio);
    $('positions').innerHTML = trades.filter(item => item.exit == null).map(item => tradeCard(item, data)).join('')
      || '<p class="empty">No open positions. Record an executed purchase to start tracking it here.</p>';
    $('trade-history').innerHTML = trades.filter(item => item.exit != null).slice().reverse().map(item => tradeCard(item, data)).join('')
      || '<p class="empty">Recorded sales will appear here.</p>';
    // V7 plans lack a portfolio field, so classify them by instrument.
    const plans = data.signals.filter(item => (portfolio === 'Family shares') === /^shares$/i.test(item.type ?? ''));
    $('saved-research').innerHTML = plans.map(savedCard).join('') || '<p class="empty">No saved trade plans.</p>';
    $('record-trade').disabled = false;
  } catch {
    $('positions').innerHTML = '<p class="empty">Trade records could not be read. Existing data is untouched.</p>';
    $('trade-history').textContent = '';
    $('saved-research').textContent = '';
    $('record-trade').disabled = true;
  }
}

const tradeForm = $('trade-form');
const tradeFields = tradeForm.elements;
function syncTradeType() {
  const family = tradeFields.portfolio.value === 'Family shares';
  if (family) tradeFields.type.value = 'Shares';
  tradeFields.type.disabled = family;
}
tradeFields.portfolio.addEventListener('change', syncTradeType);
document.querySelectorAll('[data-portfolio]').forEach(button => {
  button.addEventListener('click', () => {
    portfolio = button.dataset.portfolio;
    document.querySelectorAll('[data-portfolio]').forEach(item => item.setAttribute('aria-pressed', String(item === button)));
    $('trade-status').textContent = '';
    renderTrades();
  });
});

$('record-trade').addEventListener('click', () => {
  tradeForm.reset();
  tradeFields.portfolio.value = portfolio;
  tradeFields.date.max = todayISO();
  tradeFields.date.value = tradeFields.date.max;
  tradeForm.querySelector('details').open = false;
  $('record-status').textContent = '';
  syncTradeType();
  $('trade-dialog').showModal();
});

tradeForm.addEventListener('submit', event => {
  event.preventDefault();
  const values = Object.fromEntries(new FormData(tradeForm));
  const qty = Number(values.qty);
  const entry = Number(values.entry);
  const type = tradeFields.type.value;
  const name = values.name.trim();
  const underlying = followSymbol(values.underlying);
  if (values.underlying.trim() && !underlying) {
    $('record-status').textContent = 'Use a stock or index symbol such as NVDA, SAP:XETR or DAX.';
    return;
  }
  if (!name || (type !== 'Shares' && !Number.isInteger(qty))) {
    $('record-status').textContent = !name ? 'Enter a company name or symbol.' : 'Enter a whole quantity for warrants.';
    return;
  }
  try {
    const current = records();
    const fee = purchaseFee(current);
    if (values.portfolio === 'Trading') {
      const total = current.trades.filter(item => item.exit == null && item.portfolio === 'Trading')
        .reduce((value, item) => value + item.qty * item.entry + item.buyFee, fee + qty * entry);
      if (total > current.cap && !confirm('This record exceeds your exposure ceiling. Save the executed purchase?')) return;
    }
    const trade = {
      ...values, name, type, qty, entry, underlying, target: Number(values.target), stop: Number(values.stop),
      isin: values.isin.trim().toUpperCase(),
      id: crypto.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2),
      buyFee: fee, exit: null
    };
    updateRecords(data => ({ ...data, trades: [...data.trades, trade] }));
    $('trade-dialog').close();
    const target = [...document.querySelectorAll('[data-portfolio]')].find(button => button.dataset.portfolio === values.portfolio);
    if (portfolio !== values.portfolio) target.click();
    else renderTrades();
    $('trade-status').textContent = 'Purchase saved on this device.';
    renderFollowed();
  } catch {
    $('record-status').textContent = 'Could not save the purchase. Check browser storage.';
  }
});

$('positions').addEventListener('submit', event => {
  const form = event.target.closest('[data-link-symbol]');
  if (!form) return;
  event.preventDefault();
  const status = form.parentElement.querySelector('[role="status"]');
  const symbol = followSymbol(form.elements.underlying.value);
  if (!symbol && form.elements.underlying.value.trim()) {
    status.textContent = 'Use a stock or index symbol such as NVDA, SAP:XETR or DAX.';
    return;
  }
  try {
    updateRecords(data => ({
      ...data, trades: data.trades.map(trade => trade.id === form.dataset.linkSymbol && trade.exit == null
        ? { ...trade, underlying: symbol } : trade)
    }));
    renderTrades();
    renderFollowed();
    $('trade-status').textContent = symbol ? 'Underlying linked.' : 'Underlying link removed.';
  } catch {
    status.textContent = 'Could not save this underlying ticker.';
  }
});

let positionAction;
$('positions').addEventListener('click', event => {
  const button = event.target.closest('[data-position]');
  if (!button) return;
  const sale = button.dataset.position === 'sale';
  positionAction = { id: button.dataset.id, sale };
  $('position-form').reset();
  $('position-status').textContent = '';
  $('position-action-title').textContent = sale ? 'Record a completed sale' : 'Update observed bid';
  $('position-action-note').textContent = sale ? 'Enter the executed price per unit for the entire recorded position.' :
    'Enter the executable bid you observed, in euros per unit.';
  $('save-position-action').textContent = sale ? 'Save sale record' : 'Save observed bid';
  $('position-dialog').showModal();
});

$('position-form').addEventListener('submit', event => {
  event.preventDefault();
  const value = Number(event.target.elements.price.value);
  try {
    updateRecords(data => {
      const { id, sale } = positionAction;
      if (!data.trades.some(item => item.id === id && item.exit == null)) throw new Error('Position is no longer open');
      const now = new Date();
      const next = sale ? { exit: value, sellFee: saleFee(data), closed: now.toISOString() } :
        { mark: value, markTime: now.toLocaleString('en-GB', { timeZone: munich }) + ' Munich' };
      return { ...data, trades: data.trades.map(item => item.id === id ? { ...item, ...next } : item) };
    });
    $('position-dialog').close();
    renderTrades();
    $('trade-status').textContent = positionAction.sale ? 'Sale recorded.' : 'Observed bid saved.';
    renderFollowed();
  } catch {
    $('position-status').textContent = 'Could not save the change. Check that the position is still open.';
  }
});

function openSettings(feed = false) {
  const fields = $('fee-form').elements;
  $('settings-status').textContent = '';
  try {
    const data = records();
    fields.buyFee.value = purchaseFee(data);
    fields.sellFee.value = saleFee(data);
    fields.cap.value = data.cap;
  } catch {
    $('settings-status').textContent = 'Local trading records could not be read. A compatible backup can be restored here.';
  }
  $('feed-form').closest('details').open = feed;
  $('disconnect-feed').disabled = !equitiesConnected();
  $('settings').showModal();
  if (feed) $('feed-form').elements.key.focus();
}

$('settings-button').addEventListener('click', () => openSettings());
$('fee-form').addEventListener('submit', event => {
  event.preventDefault();
  const values = Object.fromEntries(new FormData(event.target));
  try {
    updateRecords(data => ({ ...data, cap: Number(values.cap), fee: Number(values.buyFee), buyFee: Number(values.buyFee), sellFee: Number(values.sellFee) }));
    $('settings-status').textContent = 'Local settings saved.';
    if (currentPage === 'trades') renderTrades();
  } catch {
    $('settings-status').textContent = 'Could not save local settings.';
  }
});

$('feed-form').addEventListener('submit', event => {
  event.preventDefault();
  const key = event.target.elements.key.value.trim();
  if (!key) return;
  connectEquities(key);
  event.target.reset();
  $('disconnect-feed').disabled = false;
  $('settings-status').textContent = 'Key set for this page session. Open a covered symbol to check access.';
  clearFollowResults();
  refreshPulse();
  if (currentPage === 'markets') renderChart();
});

$('disconnect-feed').addEventListener('click', () => {
  connectEquities('');
  $('disconnect-feed').disabled = true;
  $('settings-status').textContent = 'Equity key removed from this session.';
  clearFollowResults();
  refreshPulse();
  if (currentPage === 'markets') renderChart();
});

$('backup').addEventListener('click', () => {
  try { downloadBackup(); }
  catch { $('settings-status').textContent = 'Could not read local data to create a backup.'; }
});

$('restore').addEventListener('change', async event => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    if (file.size > 5000000) throw new Error('Backup is too large');
    const backup = readBackup(await file.text());
    if (!confirm('Replace existing local records with this backup?')) return;
    restoreBackup(backup);
    $('settings').close();
    openSettings();
    $('settings-status').textContent = 'Backup restored.';
    renderWatchlist();
    renderTrades();
    renderFollowed();
  } catch {
    $('settings-status').textContent = 'Could not restore this TradePilot backup.';
  } finally { event.target.value = ''; }
});

window.addEventListener('hashchange', route);
window.addEventListener('storage', event => {
  if (event.key === 'tradepilot-watch-v1' && currentPage === 'markets') renderWatchlist();
  if (event.key === 'tradepilot-v1' && currentPage === 'trades') renderTrades();
  if (event.key === 'tradepilot-v1' || event.key === 'tradepilot-watch-v1') renderFollowed();
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  renderDate();
  if (currentPage === 'calendar' || currentPage === 'today') refreshEdition();
  refreshPulse();
});

renderDate();
renderOverview();
renderFollowed();
route();
refreshEdition();
refreshPulse();
