// Safe audit suite: fixtures and mocks only, never production QQ/DSH.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('..', import.meta.url));
// 2026-12-14：改为**自动发现** scripts/test-*.mjs，避免新测试写了却没进审计。
// 只有明确依赖外部环境（语音/云凭证/更新服务器）的才排除。
const EXCLUDE = new Set([
  'test-console.mjs',
  'test-bili-card.mjs',
  'test-vision-media.mjs',
  'test-setup-dsh-idempotent.mjs',
  'test-forward.mjs',
  'test-dsh-v2-wait.mjs',
  'test-dsh-session-retire.mjs',
  'test-dsh-auth.mjs',
  'test-console-ui.mjs',
  'test-bili-memory.mjs',
  'test-bili-dynamics.mjs',
  'test-release-manifest.mjs',
  'test-audit.mjs',
  'test-voice-cloud-credentials.mjs',
  'test-voice-progress-instance.mjs',
  'test-updates.mjs',
  'test-updates-voice.mjs',
  'test-update-helper-env.mjs',
  'test-bili-cookie-verify.mjs',
  'test-pet-install-guards.mjs',
]);
const tests = fs.readdirSync(path.join(root, 'scripts'))
  .filter((n) => /^test-.*\.mjs$/.test(n) && !EXCLUDE.has(n))
  .sort();

let failed = 0;
for (const test of tests) {
  console.log(`\nRunning ${test}`);
  const result = spawnSync(process.execPath, [path.join(root, 'scripts', test)], {
    cwd: root, stdio: 'inherit', timeout: 180000,
    env: { ...process.env, QQ_BRIDGE_TEST_LIVE: '0' },
  });
  if (result.status !== 0 || result.error) {
    failed++;
    console.error(`FAILED ${test}: ${result.error?.message || `exit ${result.status}`}`);
  }
}
console.log(`\nAudit suite: ${tests.length - failed}/${tests.length} scripts passed.`);
process.exitCode = failed ? 1 : 0;














