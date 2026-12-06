'use strict';
/**
 * 路径构建器 —— 产品的护城河。
 *
 * 铁律（来自项目说明书 §5.3）：
 *  1. 只做结构化，不生成经验内容本身。
 *  2. 每条路径必须挂一个可点开的真实 URL，挂不上的丢弃，不许编。
 *  3. 出处必须带作者和日期，拿不到显示"未知"，不猜测。
 *  4. 接口失败/空数据给真实降级提示，不用 Mock 假装成功。
 *
 * 三级动作骨架来自已验证的种子（Andy南溪：频道留言→电话→正式函）。
 * 每一级再从「本次实时检索」挂同类佐证；实时检索不可用时，
 * 回落到 data/live_evidence.json 里已核验的真实原帖（同样带 URL/作者/日期）。
 * 两者都没有就只保留种子出处——绝不编造。
 */

const seeds = require('../data/seeds.json');
const liveEvidence = require('../data/live_evidence.json');

const LEVEL_SIGNALS = {
  1: ['频道', '评论', '留言', '私信', '社媒', 'instagram', 'youtube', 'tiktok', '主页', '触达', '回复率'],
  2: ['电话', '打电话', '寄样', 'whatsapp', '直接联系', '面谈', '打过去', '直接触达'],
  3: ['律师', '法律', '追责', '违约', '非履行', '函', 'formal notice', 'legal action'],
};

const DOMAIN_SIGNALS = [
  '红人', '网红', '达人', 'kol', 'influencer', '博主', 'up主',
  '跨境', '出海', '独立站', '亚马逊', 'amazon', 'shein', '外贸', '品牌',
  '开发信', '营销', '推广', '合作', '邀约', '寄样', '带货', '触达', '回复率',
];

function matchScene(query) {
  const q = String(query || '').toLowerCase();
  if (!q.trim()) return false;
  const probes = ['红人', '网红', '达人', 'kol', 'influencer', '开发信', '不回复', '没回', '不回', '没人理', '没理', '消失', '已读不回', '邮件', '开发', '触达'];
  return probes.some((p) => q.includes(p));
}

function scoreEvidence(item, level) {
  if (item.levels) {
    // 静态佐证：直接用标注的 level
    return item.levels.includes(level) ? 1000 + Math.min(item.votes || 0, 300) : 0;
  }
  const sig = LEVEL_SIGNALS[level] || [];
  const text = `${item.title} ${item.excerpt} ${item.comment || ''}`.toLowerCase();
  if (!DOMAIN_SIGNALS.some((s) => text.includes(s.toLowerCase()))) return 0;
  let hits = 0;
  for (const s of sig) if (text.includes(s.toLowerCase())) hits++;
  if (hits === 0) return 0;
  return hits * 100 + Math.min(item.votes || 0, 300);
}

function pickEvidence(level, liveItems, seedLevelUrl, limit = 2) {
  // 优先实时检索结果；不足时用静态真实佐证补齐
  const live = (liveItems || [])
    .map((it) => ({ it, s: scoreEvidence(it, level) }))
    .filter((e) => e.s > 0 && e.it.url !== seedLevelUrl)
    .sort((a, b) => b.s - a.s);

  const out = [];
  const seen = new Set();
  for (const e of live) {
    if (out.length >= limit) break;
    if (seen.has(e.it.url)) continue;
    seen.add(e.it.url);
    out.push(toEvidence(e.it, level));
  }
  if (out.length < limit) {
    const stat = (liveEvidence.items || [])
      .map((it) => ({ it, s: scoreEvidence(it, level) }))
      .filter((e) => e.s > 0 && e.it.url !== seedLevelUrl && !seen.has(e.it.url))
      .sort((a, b) => b.s - a.s);
    for (const e of stat) {
      if (out.length >= limit) break;
      if (seen.has(e.it.url)) continue;
      seen.add(e.it.url);
      out.push(toEvidence(e.it, level));
    }
  }
  return out;
}

function toEvidence(it, level) {
  return {
    title: it.title,
    author: it.author,
    date: it.date,
    url: it.url,
    votes: it.votes,
    comments: it.comments,
    snippet: trimSnippet(it.excerpt, level),
  };
}

/**
 * @param {string} query 用户困境
 * @param {Array} liveItems 实时检索结果
 * @param {object} meta { source, degraded, reason, quota }
 */
function buildPath(query, liveItems, meta = {}) {
  const usable = Array.isArray(liveItems) ? liveItems.filter((x) => x && x.url) : [];

  const levels = seeds.levels.map((lv) => {
    const levelOut = {
      level: lv.level,
      action: lv.action,
      oneLine: lv.oneLine,
      detail: lv.detail,
      primarySource: {
        quote: lv.quote,
        author: lv.author,
        location: lv.location || '',
        date: lv.date,
        url: lv.url,
        verifiedHttp: lv.verifiedHttp || null,
      },
      liveEvidence: pickEvidence(lv.level, usable, lv.url),
    };
    if (lv.template) { levelOut.hasCopy = true; levelOut.templatePreview = lv.template.body.slice(0, 160) + '…'; }
    return levelOut;
  });

  return {
    scene: seeds.scene.title,
    inScene: matchScene(query),
    query,
    source: meta.source || 'seed',
    degraded: !!meta.degraded,
    reason: meta.reason || null,
    liveCount: usable.length,
    tip: seeds.tip,
    painQuotes: seeds.painQuotes,
    levels,
  };
}

function trimSnippet(text, level) {
  if (!text) return '';
  const sig = LEVEL_SIGNALS[level] || [];
  const sentences = String(text).split(/[。！？\n]/).map((s) => s.trim()).filter(Boolean);
  for (const s of sentences) {
    if (sig.some((k) => s.toLowerCase().includes(k.toLowerCase()))) {
      return s.length > 88 ? s.slice(0, 88) + '…' : s;
    }
  }
  const first = sentences[0] || text;
  return first.length > 88 ? first.slice(0, 88) + '…' : first;
}

module.exports = { buildPath, matchScene };
