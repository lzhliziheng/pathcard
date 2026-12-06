'use strict';
/**
 * 路径卡 PathCard —— 服务端入口。
 * 纯 Node 原生 http，零第三方依赖，方便 CloudBase / AI Works 部署。
 * 密钥只在服务端，前端永远拿不到 ZHIHU_ACCESS_SECRET。
 *
 * 路由：
 *   GET  /                     前端单页
 *   GET  /api/health           健康检查 + 是否配置密钥
 *   POST /api/path   {query}   真实检索 → 三级路径（带降级）
 *   GET  /api/copy?level=1..3  对应级别英文文案
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { searchZhihu, hasSecret } = require('./zhihu');
const { buildPath, matchScene } = require('./pathbuilder');
const { getCopy } = require('./copywriter');

// CloudBase / AI Works 交付标准：读 process.env.PORT，本地 fallback 9000，监听 0.0.0.0
const PORT = Number(process.env.PORT) || 9000;
const HOST = '0.0.0.0';
const PUBLIC = path.join(__dirname, '..', 'public');

// 为了一次请求尽量把场景铺全，用多关键词并发检索再去重
const QUERY_EXPANSIONS = ['红人 不回复', '网红 合作 不回复', '海外网红 邮件 不回复', '达人营销 不回复'];

// 这些失败原因属于"再试也没用"，探测到即放弃其余检索，避免拖慢响应
const HARD_STOP = new Set(['rate_limited', 'quota_exhausted', 'auth_failed', 'no_secret']);

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}

function serveStatic(res, file) {
  const full = path.join(PUBLIC, file);
  if (!full.startsWith(PUBLIC) || !fs.existsSync(full)) return send(res, 404, { error: 'not found' });
  const ext = path.extname(full).toLowerCase();
  const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml' };
  res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream' });
  fs.createReadStream(full).pipe(res);
}

async function dedupeSearch(userQuery) {
  // 命中红人场景时，用固定领域关键词铺满检索面；未命中时只用用户原话。
  const queries = matchScene(userQuery)
    ? [...QUERY_EXPANSIONS, userQuery]
    : [userQuery];

  // 先探一个：失败且熔断时立刻放弃其余 query（额度耗尽场景下把 19s 降到百毫秒级）
  const probe = await searchZhihu(queries[0], 10);
  const ok = (r) => r.ok && (r.source === 'live' || r.source === 'cache');
  if (!ok(probe) && (probe.shortCircuited || probe.cachedFail || HARD_STOP.has(probe.reason))) {
    return { items: [], anyLive: false, reason: probe.reason };
  }

  const seen = new Set();
  const merged = [];
  let anyLive = false;
  let lastReason = probe.reason || null;

  const absorb = (r) => {
    if (!ok(r)) { lastReason = r.reason || lastReason; return; }
    anyLive = true;
    for (const it of r.items) {
      if (it.url && !seen.has(it.url)) { seen.add(it.url); merged.push(it); }
    }
  };
  absorb(probe);

  // 其余 query 并发跑，整体不阻塞在串行等待上
  const rest = queries.slice(1);
  if (rest.length) {
    const settled = await Promise.allSettled(rest.map((q) => searchZhihu(q, 10)));
    for (const s of settled) {
      if (s.status === 'fulfilled') absorb(s.value);
      else lastReason = lastReason || 'network';
    }
  }
  return { items: merged, anyLive, reason: lastReason };
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://${req.headers.host}`);

  if (req.method === 'GET' && u.pathname === '/api/health') {
    return send(res, 200, { ok: true, secretConfigured: hasSecret(), time: Date.now() });
  }

  if (req.method === 'GET' && u.pathname === '/api/copy') {
    const level = Number(u.searchParams.get('level'));
    const copy = getCopy(level);
    if (!copy) return send(res, 400, { error: 'invalid level' });
    return send(res, 200, copy);
  }

  if (req.method === 'POST' && u.pathname === '/api/path') {
    let raw = '';
    let tooLarge = false;
    req.on('data', (c) => {
      if (tooLarge) return;
      raw += c;
      if (raw.length > 8000) {           // 超长输入：正常回 400，不直接断连接
        tooLarge = true;
        send(res, 400, { error: 'query_too_long', message: '描述太长了，请精简到 200 字以内' });
      }
    });
    req.on('end', async () => {
      if (tooLarge) return;
      let query = '';
      try { query = (JSON.parse(raw || '{}').query || '').toString().trim(); } catch {}
      if (!query) return send(res, 400, { error: 'empty_query', message: '请先描述你卡住的场景' });
      if (query.length > 200) query = query.slice(0, 200);   // 截断而非拒绝，保持可用

      try {
        const { items, anyLive, reason } = await dedupeSearch(query);
        // 真实检索成功：用实时佐证构建；失败：降级到纯种子，并如实标注
        const payload = buildPath(query, items, {
          source: anyLive ? 'live' : 'seed',
          degraded: !anyLive,
          reason: anyLive ? null : (reason || 'search_unavailable'),
        });
        return send(res, 200, payload);
      } catch (e) {
        // 任何异常都降级到纯种子，绝不返回假成功或空壳
        const payload = buildPath(query, [], { source: 'seed', degraded: true, reason: 'server_error' });
        return send(res, 200, payload);
      }
    });
    return;
  }

  if (req.method === 'GET' && (u.pathname === '/' || u.pathname === '/index.html')) {
    return serveStatic(res, 'index.html');
  }
  if (req.method === 'GET') {
    return serveStatic(res, u.pathname.replace(/^\/+/, ''));
  }
  return send(res, 405, { error: 'method not allowed' });
});

server.listen(PORT, HOST, () => {
  console.log(`PathCard server listening on ${HOST}:${PORT}  secret=${hasSecret()}`);
  console.log(`[selfcheck] matchScene("红人 不回复") = ${matchScene('红人 不回复')}`);
});
