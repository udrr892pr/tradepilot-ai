const sources = {
  NVDA: { url: 'https://nvidianews.nvidia.com/rss.xml', origin: 'https://nvidianews.nvidia.com', name: 'NVIDIA Newsroom' }
};
const twoDays = 48 * 60 * 60 * 1000;

export function releaseFeed(symbol) {
  return Object.hasOwn(sources, symbol) ? sources[symbol] : null;
}

export async function latestReleases(symbol, now = Date.now()) {
  const feed = releaseFeed(symbol);
  if (!feed) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7500);
  try {
    const response = await fetch(feed.url, { signal: controller.signal, cache: 'no-store', referrerPolicy: 'no-referrer' });
    if (!response.ok) throw new Error('Release feed unavailable');
    const document = new DOMParser().parseFromString(await response.text(), 'application/xml');
    if (document.querySelector('parsererror') || !document.querySelector('rss > channel')) throw new Error('Invalid release feed');
    return [...document.querySelectorAll('channel > item')].flatMap(item => {
      const title = item.querySelector('title')?.textContent.trim();
      const time = Date.parse(item.querySelector('pubDate')?.textContent);
      let url;
      try { url = new URL(item.querySelector('link')?.textContent.trim()); }
      catch { return []; }
      if (!title || url.origin !== feed.origin || url.username || url.password || !(time <= now && now - time <= twoDays)) return [];
      return [{ title, time, url: url.href, source: feed.name }];
    }).sort((a, b) => b.time - a.time).slice(0, 2);
  } finally { clearTimeout(timer); }
}
