/**
 * test-memory-provider.mjs —— 通用接口的行为测试（2026-12-13）
 *
 * 接口层的错误必须**可见**：桥接拿不到记忆时不能静默返回空字符串，
 * 否则表现成"她失忆了"，排查时找不到原因。
 */
import assert from 'node:assert/strict';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const mp = await import(`file:///${path.join(REPO, 'src', 'memory-provider.js').replace(/\\/g, '/')}`);

let checks = 0;
const ok = (c, label) => { assert.ok(c, label); checks += 1; };
const eq = (a, b, label) => { assert.equal(a, b, `${label}（实际 ${a}，期望 ${b}）`); checks += 1; };
const throws = (fn, re, label) => {
  let err = null;
  try { fn(); } catch (e) { err = e; }
  ok(err !== null, label + '（应抛错）');
  if (re && err) ok(re.test(err.message), label + `（错误信息应含 ${re}，实际：${err?.message}）`);
  checks += 1;
};

// ① 合规校验
{
  throws(() => mp.assertProvider(null), /必须是对象/, 'null 不合规');
  throws(() => mp.assertProvider({}), /id/, '缺 id 不合规');
  throws(() => mp.assertProvider({ id: 'x' }), /mode/, '缺 mode 不合规');
  throws(() => mp.assertProvider({ id: 'x', mode: 'm' }), /promptBlock/, '缺 promptBlock 不合规');
  throws(() => mp.assertProvider({ id: 'x', mode: 'm', promptBlock() {} }), /recall/, '缺 recall 不合规');
  const good = { id: 'x', mode: 'm', promptBlock: () => '', recall: async () => [] };
  eq(mp.assertProvider(good), good, '合规的应原样返回');
}

// ② 注册 / 查 / 列表
{
  const p = mp.registerProvider({ id: 'demo', mode: 'narrative', promptBlock: () => 'hi', recall: async () => [] });
  eq(mp.getProvider('demo').id, 'demo', '能按 id 取到');
  ok(mp.listProviders().some((x) => x.id === 'demo'), '列表里有');
  throws(() => mp.registerProvider({ id: 'demo', mode: 'm', promptBlock: () => '', recall: async () => [] }), /已存在/, '重复注册要报错');
}

// ③ 取不存在的 provider：必须抛错并列出已注册（不能静默返回空）
{
  throws(() => mp.getProvider('nope'), /未知的记忆 provider/, '未知 provider 抛错');
  throws(() => mp.getProvider(''), /\(空\)/, '空 id 抛错');
}

// ④ 叙事适配器：正常路径
{
  const p = mp.createNarrativeProvider({
    memoryCardPromptBlock: (key) => `记忆块(${key})`,
    recallFullMemory: async (paths, q) => [{ text: '命中:' + q }],
    memoryCardPaths: () => ({ dir: '/tmp/x' }),
  });
  eq(p.question, undefined, '适配器不该多出奇怪字段');
  eq(p.id, 'narrative', 'id 固定 narrative');
  eq(p.mode, 'narrative', 'mode 固定 narrative');
  eq(p.promptBlock('private:1'), '记忆块(private:1)', 'promptBlock 透传 key');
  const hits = await p.recall('方舟');
  eq(hits.length, 1, 'recall 透传');
  eq(hits[0].text, '命中:方舟', 'recall 结果正确');
}

// ⑤ 叙事适配器：底层抛错时要包一层，并且**带上 provider 信息**
{
  const p = mp.createNarrativeProvider({
    memoryCardPromptBlock: () => { throw new Error('文件坏了'); },
    recallFullMemory: async () => { throw new Error('索引坏了'); },
    memoryCardPaths: () => ({ dir: '/tmp/x' }),
  });
  throws(() => p.promptBlock('k'), /narrative\.promptBlock 失败[\s\S]*文件坏了/, 'promptBlock 异常要包装');
  let err = null;
  try { await p.recall('q'); } catch (e) { err = e; }
  ok(err && /narrative\.recall 失败/.test(err.message), 'recall 异常要包装');
  checks += 1;
}

// ⑥ 没有 paths / 没有 recallFullMemory 时：返回空数组，不炸
{
  const p = mp.createNarrativeProvider({ memoryCardPromptBlock: () => 'x' });
  eq((await p.recall('q')).length, 0, '缺 recall 能力时返回空数组');
  const p2 = mp.createNarrativeProvider({ memoryCardPromptBlock: () => 'x', recallFullMemory: async () => [{ a: 1 }], memoryCardPaths: () => null });
  eq((await p2.recall('q')).length, 0, '没有 paths 时返回空数组');
  throws(() => mp.createNarrativeProvider({}), /需要 memoryCardPromptBlock/, '缺核心依赖要报错');
}

console.log(`✅ 记忆接口层测试通过（${checks} 项断言）`);
