'use strict';
/**
 * 跟进文案生成器。
 *
 * 原则：文案不是凭空编的。
 *  第①级（频道留言）：短、公开、低压力，适配 YouTube/IG/TikTok 评论区。
 *  第②级（电话直联）：打电话前的开口脚本 + 打不通时的语音留言文案。
 *  第③级（正式函）：逐字复用帖子里真实发出并"立刻就回复了"的那封正式函。
 *
 * 占位符统一用 [BRAND] [DATE] [NAME] [PRODUCT]，让用户替换，不臆造具体信息。
 */

const seeds = require('../data/seeds.json');

const BRAND = '[BRAND]';
const DATE = '[DATE]';
const NAME = '[NAME]';
const PRODUCT = '[PRODUCT]';

const COPY = {
  1: {
    title: '频道留言 / 公开评论',
    note: '在红人的 YouTube / Instagram / TikTok 内容下公开留言。短、具体、不施压，先让对方看见你这个人。',
    body: [
      `Hi ${NAME}, I'm from ${BRAND} — we shipped you the ${PRODUCT} a while back and I've been following your content since.`,
      ``,
      `I know inboxes get buried, so I wanted to reach out where you'd actually see it: we'd still love to feature the ${PRODUCT} in one of your videos if the timing works for you.`,
      ``,
      `If it's easier, just reply here or drop me a line at [YOUR EMAIL] — happy to make it simple on your end.`,
      ``,
      `Thanks for the great work either way.`,
      `— [YOUR NAME], ${BRAND}`,
    ].join('\n'),
  },
  2: {
    title: '电话直联脚本',
    note: '寄样合作时红人通常留了电话。频道留言也不回时，直接打过去。下面是开口脚本，以及打不通时的语音留言。',
    body: [
      `【电话开场】`,
      `Hi ${NAME}, this is [YOUR NAME] from ${BRAND}. I sent you a ${PRODUCT} for a review a few weeks ago — I'm calling because I haven't been able to reach you by email or comments, and I wanted to make sure it arrived and you had everything you needed.`,
      ``,
      `【如果对方接了】`,
      `No pressure at all — I just wanted to check if the collaboration is still something you're interested in, and if there's anything blocking it on your side.`,
      ``,
      `【如果没人接 · 语音留言】`,
      `Hi ${NAME}, [YOUR NAME] from ${BRAND} here. I shipped you a ${PRODUCT} on ${DATE} and wanted to follow up on the review we agreed on. Please call me back at [YOUR PHONE] or email [YOUR EMAIL] when you have a moment. Thanks!`,
    ].join('\n'),
  },
  3: {
    title: '正式不履行通知函',
    note: '最后一级。适用于已寄样、对方长期不发约定内容、各渠道都联系不上的情况。这封模板逐字来自帖子里真实发出并立刻收到回复的那封（已修正原帖笔误，结构语气保留）。',
    body: null, // 从种子读取，保证逐字一致
  },
};

function getCopy(level) {
  const item = COPY[level];
  if (!item) return null;
  let body = item.body;
  if (level === 3) {
    const lv3 = seeds.levels.find((l) => l.level === 3);
    body = lv3 && lv3.template ? lv3.template.body : '';
  }
  return {
    level,
    title: item.title,
    note: item.note,
    body,
    placeholders: ['[BRAND]', '[DATE]', '[NAME]', '[PRODUCT]', '[YOUR NAME]', '[YOUR EMAIL]', '[YOUR PHONE]'],
  };
}

module.exports = { getCopy };
