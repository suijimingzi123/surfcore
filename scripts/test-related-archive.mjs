// 相关消息存档脚本回归（纯逻辑 + 假 OneBot，不联网、不碰真 QQ）
//   node scripts/test-related-archive.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  isRelated, normalizeMessage, parseSegments, runOnce,
} from './related-archive.mjs';

let passed = 0;
const ok = (cond, label) => {
  assert.ok(cond, label);
  passed += 1;
  console.log(`  ✅ ${label}`);
};

const SELF = '10000001';
// 用相对时间（秒），避免固定时间戳让去重按天失效。
const NOW_SEC = Math.floor((Date.now() - 10 * 60 * 1000) / 1000);
const OWNER = '100001';
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'related-archive-'));

console.log('## 1. 消息段解析');
{
  const s = parseSegments([
    { type: 'at', data: { qq: SELF } },
    { type: 'text', data: { text: ' 在不在 ' } },
    { type: 'image', data: { file: 'x' } },
    { type: 'reply', data: { id: '999' } }
  ]);
  ok(s.text === '在不在 [图片]', '正文拼接 + 图片占位');
  ok(s.at.length === 1 && s.at[0] === SELF, 'at 段能抽出来');
  ok(s.replyIds[0] === '999', 'reply 段能抽出来');
}

console.log('## 2. 标准化（秒级时间戳也要认）');
{
  const rec = normalizeMessage({
    message_id: 'm1', time: NOW_SEC, message_seq: 10,
    sender: { card: '阿茶', user_id: 111 },
    message: [{ type: 'text', data: { text: 'hi' } }]
  }, { key: 'group:1', selfId: SELF, ownerQQ: OWNER });
  ok(rec.msgId === 'm1' && rec.who === '阿茶' && rec.uid === '111', '字段映射');
  ok(rec.t > 1e12, '秒级时间戳转成毫秒');
  ok(rec.self === false && rec.owner === false, '自己/主人标记');
}

console.log('## 3. 什么算“和她有关”（只看是不是冲她来的）');
{
  const base = { key: 'group:1', text: '普通闲聊' };
  ok(isRelated({ ...base, key: 'private:2' }, { key: 'private:2' }) === true, '私聊全收');
  ok(isRelated({ ...base, owner: true }) === true, '主人说的全收');
  ok(isRelated({ ...base, self: true }) === true, '她自己的发言要收（权重脚本要用）');
  ok(isRelated({ ...base, atMe: true }) === true, '@她');
  ok(isRelated({ ...base, text: '肥鱼你在吗' }, { selfNicknames: ['肥鱼'] }) === true, '叫名字');
  ok(isRelated({ ...base, text: '今天 DeepSeek 又崩了' }, { keywords: ['DeepSeek'] }) === true, '命中唤醒关键词');
  ok(isRelated(base) === false, '纯闲聊不收（这是省钱的关键）');
  ok(isRelated({ ...base, text: '这句话很重要必须记' }) === false, '内容再重要也不收（只看是不是冲她来的）');
}

console.log('## 4. 跑一轮：只留相关的 + 她自己发言 + 她后面的上下文');
{
  const dir = path.join(temp, 'd1');
  const history = [
    { message_id: 1, time: NOW_SEC, message_seq: 1, sender: { nickname: '甲', user_id: 201 }, message: [{ type: 'text', data: { text: '随便聊聊' } }] },
    { message_id: 2, time: NOW_SEC + 10, message_seq: 2, sender: { nickname: '乙', user_id: 202 }, message: [{ type: 'at', data: { qq: SELF } }, { type: 'text', data: { text: ' 在吗' } }] },
    { message_id: 3, time: NOW_SEC + 20, message_seq: 3, sender: { nickname: '肥鱼', user_id: SELF }, message: [{ type: 'text', data: { text: '在' } }] },
    { message_id: 4, time: NOW_SEC + 30, message_seq: 4, sender: { nickname: '乙', user_id: 202 }, message: [{ type: 'text', data: { text: '那正好' } }] }
  ];
  const fakeFetch = async () => ({ ok: true, status: 200, json: async () => ({ status: 'ok', data: { messages: history } }) });
  const out = await runOnce({
    dir,
    config: { allow: { groups: ['1'], private: [] }, ownerQQ: OWNER },
    social: {},
    self: { userId: SELF, nickname: '肥鱼' },
    chats: ['group:1'],
    fetchImpl: fakeFetch,
    log: () => {}
  });
  ok(out[0].kept === 3, `留下 3 条（@她 / 她自己 / 之后的上下文），实际 ${out[0].kept}`);
  const file = fs.readdirSync(dir).find((n) => n.endsWith('.jsonl'));
  const lines = fs.readFileSync(path.join(dir, file), 'utf8').trim().split('\n').map(JSON.parse);
  ok(lines.length === 3, '文件里 3 行');
  ok(lines.some((r) => r.msgId === '2' && r.related && r.atMe), '@她那条标了 related/atMe');
  ok(lines.some((r) => r.msgId === '3' && r.self), '她自己的发言在');
  ok(lines.some((r) => r.msgId === '4' && r.contextOf === '3'), '她之后那条标了 contextOf');
  ok(!lines.some((r) => r.msgId === '1'), '纯闲聊没进存档');

  // 再跑一次：同一条不重复写
  const again = await runOnce({
    dir,
    config: { allow: { groups: ['1'] }, ownerQQ: OWNER },
    social: {}, self: { userId: SELF, nickname: '肥鱼' }, chats: ['group:1'],
    fetchImpl: fakeFetch, log: () => {}
  });
  ok(again[0].kept === 0, '重拉同一批不重复落盘（按 msgId 去重）');
}

console.log('## 5. dry-run 不写文件');
{
  const dir = path.join(temp, 'd2');
  const fakeFetch = async () => ({ ok: true, status: 200, json: async () => ({ status: 'ok', data: { messages: [{ message_id: 9, time: NOW_SEC, sender: { nickname: '丙', user_id: 203 }, message: [{ type: 'at', data: { qq: SELF } }] }] } }) });
  await runOnce({
    dir, config: { allow: { groups: ['1'] }, ownerQQ: OWNER }, social: {},
    self: { userId: SELF }, chats: ['group:1'], fetchImpl: fakeFetch, dryRun: true, log: () => {}
  });
  ok(!fs.existsSync(dir), 'dry-run 一个文件都没建');
}

fs.rmSync(temp, { recursive: true, force: true });
console.log(`\n🚀 相关消息存档测试通过（${passed} 项）`);
