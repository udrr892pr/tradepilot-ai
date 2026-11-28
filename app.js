import {
  instruments, overview, parseSymbol, instrument, chartLink, connectEquities, equitiesConnected,
  getHistory, priceText, pointTime, rangePoints, snapshot
} from './market-data.js';
import { records, watches, addWatch, removeWatch, updateRecords, purchaseFee, saleFee, profit, downloadBackup, readBackup, restoreBackup } from './records.js';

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
let strategy = 'trading';
let portfolio = 'Trading';
let currentPage = '';
let selectedSymbol = 'EUR/USD';
let selectedPeriod = '1M';
let previousRoute;
let chartRequest = 0;
const prices = new Map();
const nativeOverview = overview.filter(symbol => instrument(symbol).provider);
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

function quoteRow(symbol, compact = false) {
  const info = instrument(symbol);
  const data = prices.get(symbol);
  let value = 'Open chart';
  let metadata = info.venue;
  if (data) {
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
  $('pulse').innerHTML = nativeOverview.map(symbol => quoteRow(symbol, true)).join('');
  $('market-list').innerHTML = overview.map(symbol => quoteRow(symbol)).join('');
  $('pulse-note').textContent = 'ECB daily rate · Coinbase hourly close';
}

async function refreshPulse(refresh = false) {
  const request = ++pulseRequest;
  await Promise.all(nativeOverview.map(async symbol => {
    let data;
    try { data = await getHistory(symbol, '1D', refresh); }
    catch { data = null; }
    if (request === pulseRequest) {
      prices.set(symbol, data);
      renderOverview();
    }
  }));
}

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
  const link = external(chartLink(symbol), 'Open in TradingView');
  let data;
  let failed = false;
  try { data = await getHistory(symbol, period, refresh); }
  catch { failed = true; }
  if (request !== chartRequest || currentPage !== 'markets') return;

  if (!data) {
    $('chart-body').innerHTML = failed
      ? `<p class="muted">Price history is unavailable for this symbol.</p><div class="chips"><button type="button" data-retry>Retry</button>${link}</div>`
      : `<p class="muted">An equity feed is needed for in-app prices.</p><div class="chips"><button type="button" data-feed-settings>Connect equity feed</button>${link}</div>`;
    return;
  }

  const { latest, change, stale } = snapshot(data);
  const periods = symbol === 'BTC/EUR' ? ['1D', '1W', '1M', '3M'] : ['1W', '1M', '3M'];
  const label = (stale ? 'Older observation · ' : '') + data.label;
  $('chart-body').innerHTML = `<div class="quote-hero">${priceText(symbol, latest.price, data.currency)}</div>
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
  return edition && (edition.sessionDate || edition.date) < todayISO();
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
    <div class="idea-details"><p>${escapeHTML(event.impact)}</p>${external(event.source, 'Official calendar')}</div></details>`;
}

function renderIdeas() {
  const setups = (edition?.setups ?? []).filter(setup => {
    const { type } = ideaInfo(setup);
    return strategy === 'family' ? type === 'Shares' : type === 'CALL' || type === 'PUT';
  });
  $('ideas').innerHTML = setups.map(setup => {
    const { ticker, name, type } = ideaInfo(setup);
    const shares = type === 'Shares';
    const quality = /promising/i.test(setup.quality) ? 'Promising' : 'Conditional';
    const status = oldEdition() ? 'Review needed' : shares || type === 'PUT' ? 'Developing' : 'Watch';
    const label = shares ? 'Shares · Long' : 'Stock setup · ' + (type === 'CALL' ? 'Bullish' : 'Bearish');
    return `<details class="idea"><summary><span><strong>${escapeHTML(name)}</strong><span class="ticker">${ticker}</span></span>
      <small class="idea-meta">${label}</small>
      <small class="idea-meta">${status} · ${quality} · ${escapeHTML(setup.horizon)}</small>
      <span class="idea-reason">${escapeHTML(setup.shortReason || setup.why)}</span></summary>
      <div class="idea-details"><dl>
        <dt>Why it matters</dt><dd>${escapeHTML(setup.why)}</dd>
        <dt>Entry condition</dt><dd>${escapeHTML(setup.trigger)}</dd>
        <dt>Targets</dt><dd>${escapeHTML(setup.target)}</dd>
        <dt>Risk and invalidation</dt><dd>${escapeHTML(setup.risk)}</dd>
        <dt>Reassess</dt><dd>${oldEdition() ? 'This research is older than its intended session.' : 'Check the next regular session and fresh price action.'}</dd>
      </dl>
      <p class="note">${shares ? 'Share price and executable entry have not been verified.' :
        'Potential ' + type + ' Optionsschein direction. Exact product, quote and Trade Republic availability are unverified.'}</p>
      <div class="chips">${ticker ? `<a class="external" href="${marketRoute(ticker)}">View chart</a><button type="button" data-watch-idea="${ticker}">Watch</button>` : ''}
      ${external(setup.source, 'Research source')}</div>
      <p class="note" role="status"></p></div></details>`;
  }).join('') || '<p class="empty">No published opportunities for this strategy.</p>';
}

function renderEdition() {
  if (!edition) {
    $('briefing').innerHTML = '<p>Published research is unavailable.</p>';
    $('next-event').innerHTML = '<p class="empty">No event data available.</p>';
    $('calendar-events').innerHTML = '<p class="empty">No event data available.</p>';
    $('next-plan').textContent = 'No preparation notes available.';
    renderIdeas();
    return;
  }
  const source = edition.sources?.[0];
  const title = escapeHTML(edition.title);
  const info = escapeHTML(edition.implication || edition.summary);
  $('briefing').innerHTML = `<h3>${title}</h3><p class="brief-summary">${info}</p>
    <details><summary class="expand brief-toggle"><span class="note">Published ${editionDate(edition.date)}${oldEdition() ? ' · Older edition' : ''}</span><span>Read briefing</span></summary>
      ${edition.observation ? `<p class="expanded-copy"><strong>Reported</strong> ${escapeHTML(edition.observation)}</p>` : ''}
      <p class="expanded-copy"><strong>Outlook</strong> ${escapeHTML(edition.summary)}</p>
      ${source ? external(source.url, source.name) : ''}</details>`;
  renderIdeas();
  const events = upcomingEvents();
  $('next-event').innerHTML = events.length ? eventCard(events[0]) : '<p class="empty">No upcoming event in this edition.</p>';
  $('calendar-note').textContent = 'Published ' + editionDate(edition.date) + ' · Times in Munich';
  $('calendar-events').innerHTML = events.map(eventCard).join('') || '<p class="empty">No upcoming event in this edition.</p>';
  $('next-plan').innerHTML = edition.next?.length
    ? `<p class="note">Intended session · ${escapeHTML(edition.session)}</p><ol>${edition.next.map(item => `<li>${escapeHTML(item)}</li>`).join('')}</ol>`
    : '<p class="muted">No preparation notes in this edition.</p>';
}

async function refreshEdition(refresh = false) {
  const button = $('refresh-brief');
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
      (data.events != null && !Array.isArray(data.events))) throw new Error('Invalid edition');

    const changed = JSON.stringify(edition) !== JSON.stringify(data);
    $('brief-status').textContent = refresh ? (changed ? 'Updated briefing loaded.' : 'You already have the latest published briefing.') : '';
    edition = data;
    if (changed || refresh) renderEdition();
  } catch {
    $('brief-status').textContent = edition ? 'Refresh failed. Showing the previous edition.' : '';
    if (!edition) renderEdition();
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
  const symbol = button.dataset.watchIdea;
  watch(symbol, instrument(symbol).name, button.closest('.idea-details').querySelector('[role="status"]'));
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
    ${closed ? '' : `<div class="chips"><button type="button" data-position="mark" data-id="${escapeHTML(trade.id)}">Update bid</button>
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
      ...values, name, type, qty, entry, target: Number(values.target), stop: Number(values.stop),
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
  } catch {
    $('record-status').textContent = 'Could not save the purchase. Check browser storage.';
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
  if (currentPage === 'markets') renderChart();
});

$('disconnect-feed').addEventListener('click', () => {
  connectEquities('');
  $('disconnect-feed').disabled = true;
  $('settings-status').textContent = 'Equity key removed from this session.';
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
  } catch {
    $('settings-status').textContent = 'Could not restore this TradePilot backup.';
  } finally { event.target.value = ''; }
});

window.addEventListener('hashchange', route);
window.addEventListener('storage', event => {
  if (event.key === 'tradepilot-watch-v1' && currentPage === 'markets') renderWatchlist();
  if (event.key === 'tradepilot-v1' && currentPage === 'trades') renderTrades();
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  renderDate();
  if (edition && (currentPage === 'calendar' || currentPage === 'today')) renderEdition();
  refreshPulse();
});

renderDate();
renderOverview();
route();
refreshEdition();
refreshPulse();
