// 線上更新：抓官方售價、匯率、泰國金價、最新話題，寫回 index.html 的 LIVE 區塊。
// 不需要 Claude，也不需要任何 API 金鑰。用法：node scripts/update.mjs
import { readFileSync, writeFileSync } from 'node:fs';
const ROOT = new URL('..', import.meta.url);
const cfg = JSON.parse(readFileSync(new URL('scripts/sources.json', ROOT), 'utf8'));
const UA = { 'user-agent': 'Mozilla/5.0 (thai-selector price refresher)' };
const log = [];
const get = async (url, type = 'json') => {
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return type === 'json' ? r.json() : r.text();
};
const median = a => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2); };

const storeCache = {};
async function storeProducts(store) {
  if (storeCache[store]) return storeCache[store];
  const all = [];
  for (let page = 1; page <= 20; page++) {
    const d = await get(`${store}/products.json?limit=250&page=${page}`);
    if (!d.products?.length) break;
    all.push(...d.products);
    if (d.products.length < 250) break;
  }
  return (storeCache[store] = all);
}

export function pickPrice(products, match, exclude) {
  const re = new RegExp(match, 'i'), ex = exclude ? new RegExp(exclude, 'i') : null;
  const hits = products.filter(p => re.test(p.title) && !(ex && ex.test(p.title)));
  const prices = hits.map(p => Math.min(...(p.variants || []).map(v => {
    const full = parseFloat(v.compare_at_price) || 0, now = parseFloat(v.price) || 0;
    return Math.max(full, now); // 用原價，避免特價拉低
  }).filter(v => v > 0))).filter(Number.isFinite);
  return prices.length ? { thb: median(prices), n: prices.length, lo: Math.min(...prices), hi: Math.max(...prices) } : null;
}

async function prices() {
  const out = {};
  for (const s of cfg.prices) {
    try {
      const r = pickPrice(await storeProducts(s.store), s.match, s.exclude);
      if (r) { out[s.id] = { ...r, src: s.store }; log.push(`✓ ${s.name}：中位數 ${r.thb} THB（${r.n} 件，${r.lo}–${r.hi}）`); }
      else log.push(`✗ ${s.name}：官網找不到符合名稱的商品`);
    } catch (e) { log.push(`✗ ${s.name}：${e.message}`); }
  }
  return out;
}

async function fx() {
  try { const d = await get('https://open.er-api.com/v6/latest/THB'); const v = d.rates?.TWD; if (v) { log.push(`✓ 匯率 1 THB = ${v} TWD`); return v; } } catch (e) { log.push(`✗ 匯率：${e.message}`); }
  return null;
}

async function gold() {
  try {
    const d = await get('https://api.chnwt.dev/thai-gold-api/latest');
    const g = d.response?.price?.gold?.sell, num = g && parseFloat(String(g).replace(/,/g, ''));
    if (num) { const perG = Math.round(num / 15.16); log.push(`✓ 泰國金飾賣出價 ${num} THB／baht 重（約 ${perG} THB/g）`); return { sell: num, perG, when: `${d.response.update_date} ${d.response.update_time}` }; }
    log.push('✗ 金價：回傳格式不同');
  } catch (e) { log.push(`✗ 金價：${e.message}`); }
  return null;
}

export function parseRss(xml) {
  const items = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const t = (m[1].match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '';
    const l = (m[1].match(/<link>([\s\S]*?)<\/link>/) || [])[1] || '';
    const d = (m[1].match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1] || '';
    const clean = s => s.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
    if (t && /^https?:\/\//.test(clean(l))) items.push({ t: clean(t), u: clean(l), d: d ? new Date(d).toISOString().slice(0, 10) : '' });
  }
  return items;
}

async function news() {
  const seen = new Set(), all = [];
  for (const q of cfg.news) {
    await new Promise(r => setTimeout(r, 3000)); // 避免 Google 429
    try {
      const xml = await get(`https://news.google.com/rss/search?q=${encodeURIComponent(q + ' when:60d')}&hl=zh-TW&gl=TW&ceid=TW:zh-Hant`, 'text');
      for (const it of parseRss(xml)) if (/泰|曼谷|清邁|普吉|芭達雅|Bangkok|Thai/i.test(it.t) && !seen.has(it.t)) { seen.add(it.t); all.push({ ...it, q }); }
    } catch (e) { log.push(`✗ 新聞「${q}」：${e.message}`); }
  }
  all.sort((a, b) => b.d.localeCompare(a.d));
  log.push(`✓ 最新話題 ${all.length} 則，保留 20 則`);
  return all.slice(0, 20);
}

async function main() {
  const live = { date: new Date().toISOString().slice(0, 10), fx: await fx(), gold: await gold(), prices: await prices(), news: await news(), log };
  const p = new URL('index.html', ROOT), html = readFileSync(p, 'utf8');
  const re = /\/\*LIVE\*\/[\s\S]*?\/\*END\*\//;
  if (!re.test(html)) throw new Error('index.html 找不到 LIVE 區塊');
  const json = JSON.stringify(live).replace(/</g, '\\u003c');
  writeFileSync(p, html.replace(re, () => `/*LIVE*/${json}/*END*/`));
  console.log(log.join('\n'));
}
if (import.meta.url === `file://${process.argv[1]}`) main().catch(e => { console.error(e); process.exit(1); });
