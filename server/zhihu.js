'use strict';
/**
 * 知乎开放平台客户端。
 * 只用 zhihu_search（知乎站内搜索），Bearer + X-Request-Timestamp 鉴权。
 * 自带：重试（90001 内部错误瞬时抖动）、6 小时查询缓存、额度感知。
 * 密钥只从服务端环境变量 ZHIHU_ACCESS_SECRET 读取，不出现在任何响应里。
 */

const BASE = process.env.ZHIHU_API_BASE || 'https://developer.zhihu.com/api/v1';
const SECRET = process.env.ZHIHU_ACCESS_SECRET || '';

const CACHE_TTL_MS = 6 * 60 * 60 * 1000;      // 成功结果缓存 6 小时
const FAIL_TTL_MS = 2 * 60 * 1000;            // 失败结果短缓存 2 分钟，避免反复重试拖慢响应
const cache = new Map();  // query -> { at, data }
const failCache = new Map(); // query -> { at, reason }

// 进程级熔断：遇到额度耗尽/鉴权失败这类硬失败，直接短路后续所有检索
let circuitOpen = false;
let circuitReason = null;
let circuitAt = 0;
const CIRCUIT_RESET_MS = 5 * 60 * 1000; // 5 分钟后允许再探一次

const HARD_FAIL = new Set(['rate_limited', 'auth_failed', 'quota_exhausted', 'no_secret']);

function circuitBlocked() {
  if (!circuitOpen) return null;
  if (Date.now() - circuitAt > CIRCUIT_RESET_MS) { circuitOpen = false; circuitReason = null; return null; }
  return circuitReason;
}
function tripCircuit(reason) { circuitOpen = true; circuitReason = reason; circuitAt = Date.now(); }

function hasSecret() {
  return typeof SECRET === 'string' && SECRET.length > 0;
}

function headers() {
  return {
    Authorization: `Bearer ${SECRET}`,
    'X-Request-Timestamp': String(Math.floor(Date.now() / 1000)),
    'Content-Type': 'application/json',
  };
}

async function rawGet(path, params, timeoutMs = 6000) {
  const qs = new URLSearchParams(params).toString();
  const url = `${BASE}${path}${qs ? '?' + qs : ''}`;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(url, { method: 'GET', headers: headers(), signal: ac.signal });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { json = null; }
    return { httpStatus: res.status, json, text };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 搜索知乎。返回 { ok, source, items, reason }。
 * source: 'live' 真实接口 | 'cache' 命中缓存 | 'error' 失败
 * 失败时 ok=false，调用方据此降级到种子数据，绝不伪造成功。
 */
async function searchZhihu(query, count = 10, { retries = 1, timeoutMs = 6000 } = {}) {
  const key = `${query}::${count}`;

  // 1) 成功缓存命中：立即返回
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
    return { ok: true, source: 'cache', items: hit.data, cachedAt: hit.at };
  }

  // 2) 熔断已打开：直接短路，不再发请求（额度耗尽时这是关键的性能保护）
  const blocked = circuitBlocked();
  if (blocked) {
    if (hit) return { ok: true, source: 'cache', items: hit.data, stale: true, reason: blocked };
    return { ok: false, source: 'error', items: [], reason: blocked, shortCircuited: true };
  }

  if (!hasSecret()) {
    tripCircuit('no_secret');
    return { ok: false, source: 'error', items: [], reason: 'no_secret' };
  }

  // 3) 失败短缓存命中：避免 2 分钟内反复重试同一个失败 query
  const fh = failCache.get(key);
  if (fh && Date.now() - fh.at < FAIL_TTL_MS) {
    if (hit) return { ok: true, source: 'cache', items: hit.data, stale: true, reason: fh.reason };
    return { ok: false, source: 'error', items: [], reason: fh.reason, cachedFail: true };
  }

  let lastReason = 'unknown';
  for (let attempt = 0; attempt <= retries; attempt++) {
    let r;
    try {
      r = await rawGet('/content/zhihu_search', { Query: query, Count: count }, timeoutMs);
    } catch (e) {
      lastReason = e && e.name === 'AbortError' ? 'timeout' : 'network';
      if (attempt < retries) await sleep(250);
      continue;
    }
    const code = r.json && r.json.Code;
    if (code === 0) {
      const items = ((r.json.Data || {}).Items || []).map(normalize).filter(Boolean);
      cache.set(key, { at: Date.now(), data: items });
      failCache.delete(key);
      return { ok: true, source: 'live', items };
    }
    // 硬失败：打开熔断，立刻停止（不重试、不继续其他 query）
    if (code === 30001) { lastReason = 'rate_limited'; tripCircuit(lastReason); break; }
    if (code === 30002) { lastReason = 'quota_exhausted'; tripCircuit(lastReason); break; }
    if (code === 20001) { lastReason = 'auth_failed'; tripCircuit(lastReason); break; }
    lastReason = code === 90001 ? 'internal' : `code_${code}`;
    if (attempt < retries) await sleep(300);
  }

  failCache.set(key, { at: Date.now(), reason: lastReason });
  if (hit) return { ok: true, source: 'cache', items: hit.data, stale: true, cachedAt: hit.at, reason: lastReason };
  return { ok: false, source: 'error', items: [], reason: lastReason };
}

function normalize(it) {
  if (!it || !it.Url) return null;
  const url = String(it.Url).split('?')[0]; // 去掉 UTM 溯源参数
  return {
    title: cleanTitle(it.Title),
    contentType: it.ContentType || '',
    author: it.AuthorName || '未知',
    authorAvatar: it.AuthorAvatar || '',
    votes: numOr(it.VoteUpCount, 0),
    comments: numOr(it.CommentCount, 0),
    editTime: numOr(it.EditTime, 0),
    date: tsToDate(it.EditTime),
    url,
    excerpt: (it.ContentText || '').trim(),
    comment: pickComment(it.CommentInfoList),
  };
}

function cleanTitle(t) { return String(t || '').replace(/\s*-\s*知乎\s*$/, '').trim(); }
function numOr(v, d) { const n = Number(v); return Number.isFinite(n) ? n : d; }
function pickComment(list) {
  if (Array.isArray(list) && list.length && list[0] && list[0].Content) return list[0].Content;
  return '';
}
function tsToDate(ts) {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return '未知';
  const d = new Date(n * 1000);
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function quota() {
  if (!hasSecret()) return { ok: false, reason: 'no_secret' };
  try {
    const r = await rawGet('/quota', { APIIDs: 'zhihu_search' });
    if (r.json && r.json.Code === 0) return { ok: true, data: r.json.Data };
    return { ok: false, reason: `code_${r.json && r.json.Code}` };
  } catch { return { ok: false, reason: 'network' }; }
}

module.exports = { searchZhihu, quota, hasSecret };
