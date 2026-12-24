// SPDX-License-Identifier: MIT
// paths.js —— 宿主系统 ports 层（2026-12-21）
// 纯 Node、OS 无关：不写盘、不读配置；只做路径/目录/平台解析，便于别的系统复用与测试。
// 目标：以后所有模块取 home / DSH 目录 / state 目录都走这里，不再出现 "D:\\..." 或写死用户名。

import os from 'node:os';
import path from 'node:path';

/** 用户主目录（Windows: USERPROFILE；类 Unix: HOME；最后回退 os.homedir()）。 */
export function homeDir({ env = process.env, osHome = os.homedir(), platform = process.platform } = {}) {
  if (platform === 'win32') return env.USERPROFILE || osHome;
  return env.HOME || osHome;
}

/** DSH home：环境变量 DSH_HOME 优先；否则 <home>/.dsh。 */
export function dshHome({ env = process.env, osHome, platform } = {}) {
  if (env.DSH_HOME) return path.resolve(env.DSH_HOME);
  return path.join(homeDir({ env, osHome, platform }), '.dsh');
}

/** SurfCore 根目录：config.storageRoot / config.homeDir / SURFCORE_HOME 优先，再回退 <dshHome>/surfcore。 */
export function surfcoreHome({ config = {}, env = process.env, osHome, platform } = {}) {
  const explicit = config.storageRoot || config.homeDir || env.SURFCORE_HOME;
  if (explicit) return path.resolve(String(explicit));
  return path.join(dshHome({ env, osHome, platform }), 'surfcore');
}

/** 状态目录：config.stateDir / SURFCORE_STATE_DIR 优先，否则 <surfcoreHome>/state。 */
export function stateDir({ config = {}, env = process.env, osHome, platform } = {}) {
  const explicit = config.stateDir || env.SURFCORE_STATE_DIR;
  if (explicit) return path.resolve(String(explicit));
  return path.join(surfcoreHome({ config, env, osHome, platform }), 'state');
}

/** 当前角色目录：显式 characterDir → 自定义 charactersRoot 下第一个 char-* → defaultCharactersDir。 */
export function characterStoreDir({ config = {}, env = process.env, osHome, platform, characters = null } = {}) {
  if (config.characterDir) return path.resolve(String(config.characterDir));
  if (config.charactersRoot) return path.resolve(String(config.charactersRoot));
  if (Array.isArray(characters)) {
    const found = characters.find((name) => String(name).startsWith('char-'));
    if (found) return path.join(surfcoreHome({ config, env, osHome, platform }), 'characters', String(found));
  }
  return path.join(surfcoreHome({ config, env, osHome, platform }), 'characters');
}

/** 把相对路径安全地拼到根目录里；逃出根目录就抛错（防 ../ 穿越）。 */
export function safeJoin(root, ...parts) {
  const rootResolved = path.resolve(String(root));
  const target = path.resolve(rootResolved, ...parts);
  const rel = path.relative(rootResolved, target);
  if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) return target;
  throw new Error('path escapes root: ' + target);
}

/** 内部统一用 /；只在展示/比较时用。 */
export function toPosix(value) {
  return String(value).split(path.sep).join('/');
}

/** 友好平台名（日志/诊断用）。 */
export function platformLabel(platform = process.platform) {
  return ({ win32: 'windows', darwin: 'macos', linux: 'linux', freebsd: 'freebsd' })[platform] || platform;
}

/** 常见的“这个盘符/路径是本机的”诊断：只描述，不尝试修改。 */
export function hostSummary({ env = process.env, osHome = os.homedir(), platform = process.platform } = {}) {
  return { platform: platformLabel(platform), home: homeDir({ env, osHome, platform }), dshHome: dshHome({ env, osHome, platform }) };
}
