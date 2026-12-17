// SPDX-License-Identifier: MIT
// Copyright (c) 2026 suijimingzi123 and qq-bridge / QSH contributors
// Part of the surfcore project.

/**
 * 版本指纹（2026-12-13 反盗版准备）
 *
 * 作用：任何一份被拷走的构建都带着这个 ID；别人把代码/视频扒走时，
 * 能对上"这是哪个版本"（不是追踪具体人，只做版本溯源，不碰用户数据）。
 *
 * 发版时由 release 脚本更新 BUILD_ID（版本号 + 日期 + 短哈希）。
 */
export const PROJECT = 'surfcore';
export const VERSION = '1.0.2';
export const BUILD_ID = 'surfcore-1.0.2-20261214';
export const HOMEPAGE = 'github.com/suijimingzi123/surfcore';   // 不写协议：核心目录零外联（详情页显示时自动补协议头）

export function buildInfo() {
  return { project: PROJECT, version: VERSION, buildId: BUILD_ID, homepage: HOMEPAGE };
}
