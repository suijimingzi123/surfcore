/**
 * test-settings-schema.mjs —— 开关注册表测试（2026-12-13）
 *
 * 这层是"可塑性"的地基：以后窗口、文档、别人加的开关都读它。
 * 所以它自己必须先可靠：取值来源要对、类型检查要拦得住、废弃键要能报出来。
 */
import assert from 'node:assert/strict';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const s = await import(`file:///${path.join(REPO, 'src', 'settings-schema.js').replace(/\\/g, '/')}`);

let checks = 0;
const ok = (c, label) => { assert.ok(c, label); checks += 1; };
const eq = (a, b, label) => { assert.equal(a, b, `${label}（实际 ${a}，期望 ${b}）`); checks += 1; };

// ① 每条定义都必须合格（用 assertSwitch 反查自己）
for (const def of s.SCHEMA) {
  const copy = { ...def };
  ok(s.assertSwitch(copy) === copy, `定义合格：${def.key}`);
}
ok(s.SCHEMA.length >= 20, '至少登记 20 个开关');

// ② 键不能重复
{
  const keys = s.SCHEMA.map((x) => x.key);
  eq(new Set(keys).size, keys.length, '开关键不能重复');
}

// ③ 每个开关都必须写清"关掉会怎样"
for (const def of s.SCHEMA) ok(String(def.off ?? '').trim().length >= 4, `${def.key} 必须写清 off`);

// ④ 取值：插件配置优先于默认值
{
  const rows = s.resolveSwitches({
    config: { control: { mouseEnabled: false } },
    plugin: { memoryCard: { enabled: false, layered: { scene: 'chat' } } },
  });
  const byKey = new Map(rows.map((r) => [r.key, r]));
  eq(byKey.get('memoryCard.enabled').value, false, '插件配置的值生效');
  eq(byKey.get('memoryCard.enabled').overridden, true, '与默认不同要标记');
  eq(byKey.get('memoryCard.layered.scene').value, 'chat', '枚举值生效');
  eq(byKey.get('memoryCard.autoCompact').value, true, '没配就用默认');
  eq(byKey.get('memoryCard.autoCompact').source, '默认值', '没配时来源是默认值');
  eq(byKey.get('control.mouseEnabled').value, false, 'config.json 的值也读得到');
}

// ⑤ 审计：类型错 / 枚举越界 / 废弃键
{
  const problems = s.auditSwitches({
    config: {},
    plugin: { memoryCard: { enabled: 'yes', layered: { scene: 'nope' } }, vectorMemory: { enabled: false } },
  });
  const byKey = new Map(problems.map((p) => [p.key, p]));
  eq(byKey.get('memoryCard.enabled')?.level, 'error', '布尔值写错要报 error');
  eq(byKey.get('memoryCard.layered.scene')?.level, 'error', '枚举越界要报 error');
  eq(byKey.get('vectorMemory.enabled')?.level, 'warn', '废弃键要报 warn');
  eq(s.auditSwitches({ config: {}, plugin: {} }).length, 0, '干净配置没有问题');
}

// ⑥ assertSwitch：别人加开关时，不合格要拦住
{
  const good = { key: 'x.y', label: '测试', desc: '说明', type: 'boolean', default: false, off: '关掉就没了' };
  eq(s.assertSwitch(good), good, '合格定义原样返回');
  const bads = [
    [{}, /必须是对象|缺少/],
    [{ key: 'a' }, /缺少字段/],
    [{ key: 'a', label: 'b', desc: 'c', type: 'weird', default: 1, off: 'x' }, /type 不合法/],
    [{ key: 'a', label: 'b', desc: 'c', type: 'enum', default: 'x', off: 'y' }, /必须给 options/],
    [{ key: 'a', label: 'b', desc: 'c', type: 'enum', options: ['x'], default: 'z', off: 'y' }, /default 不在 options/],
    [{ key: 'a', label: 'b', desc: 'c', type: 'boolean', default: true }, /必须写清/],
  ];
  for (const [def, re] of bads) {
    let err = null;
    try { s.assertSwitch(def); } catch (e) { err = e; }
    ok(err && re.test(err.message), `非法定义要报错：${re}`);
  }
}

console.log(`✅ 开关注册表测试通过（${checks} 项断言）`);
