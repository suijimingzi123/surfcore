// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore
/**
 * dock.js —— 记忆系统的"自己的窗口"（2026-12-13）
 *
 * 蓝底白字的可拖动浮窗，贴在网页右下角；点标题栏拖动，点 — 折叠成小圆点。
 *
 * 2026-12-13 修正：上一版把 class 名当 style 传了（`el('div','panel')` →
 * style="panel"），于是整个面板没样式、白底白字按钮看不见。现在改用 className，
 * 并按要求做成蓝底白字。
 *
 * 数据来自 `/dsh-surfcore/api/dock-status`。
 */
(function surfcoreDock() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (window.__surfcoreDockLoaded) return;
  window.__surfcoreDockLoaded = true;

  var API = '/dsh-surfcore/api/dock-status';
  var POS_KEY = 'surfcoreDockPos2';   // 2026-12-14：换 key 作废旧位置（旧位置可能落在 DSH 官方浮层下，点击被吃掉）
  var OPEN_KEY = 'surfcoreDockOpen';
  var CLOSED_KEY = 'surfcoreDockClosed';   // × 关闭后置 1；设置页按钮会清掉并广播事件

  function el(tag, className, text) {
    var n = document.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = text;
    return n;
  }

  function mount() {
    if (!document.body) { setTimeout(mount, 300); return; }

    var host = document.createElement('div');
    host.style.cssText = 'position:fixed;z-index:2147483647;right:16px;bottom:16px;background:transparent;border:0;box-shadow:none;pointer-events:auto;';
    var root = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;

    var style = el('style');
    style.textContent = [
      '.panel{width:238px;background:#1f5fd0;color:#fff;border:1px solid rgba(255,255,255,.35);border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.45);overflow:hidden;font:12px/1.6 system-ui,-apple-system,"Microsoft YaHei",sans-serif}',
      '.head{position:relative;z-index:20;display:flex;align-items:center;gap:6px;padding:7px 9px;cursor:move;user-select:none;background:rgba(255,255,255,.14)}',
      '.dot{width:8px;height:8px;border-radius:50%;background:#fbbf24;flex:0 0 auto}',
      '.dot.ok{background:#34d399}.dot.bad{background:#f87171}',
      '.title{font-weight:600;font-size:12px;flex:1;color:#fff}',
      '.btn{cursor:pointer;color:#fff;background:rgba(255,255,255,.22);border:1px solid rgba(255,255,255,.5);border-radius:5px;padding:0 6px;margin-left:2px;font-size:12px;line-height:17px;opacity:.95}',
      '.btn:hover{background:rgba(255,255,255,.38);opacity:1}',
      '.body{padding:8px 10px 10px}',
      '.row{display:flex;justify-content:space-between;gap:8px;padding:1px 0;color:#fff}',
      '.k{opacity:.82}.v{font-variant-numeric:tabular-nums;font-weight:600}',
      '.err{color:#ffe08a;margin-top:5px;word-break:break-all;font-size:11px}',
      '.links{margin-top:7px;padding-top:7px;border-top:1px solid rgba(255,255,255,.25)}',
      '.link{display:flex;align-items:center;gap:6px;padding:1px 0;color:#fff}',
      '.ld{width:7px;height:7px;border-radius:50%;background:#34d399;flex:0 0 auto}',
      '.ld.bad{background:#f87171}',
      '.ln{flex:1;opacity:.9}',
      '.lv{opacity:.8;font-size:11px;max-width:110px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.more{margin-top:8px;display:block;text-align:center;color:#fff;background:rgba(255,255,255,.2);border:1px solid rgba(255,255,255,.5);border-radius:6px;padding:4px 0;cursor:pointer;font-size:12px;text-decoration:none}',
      '.more:hover{background:rgba(255,255,255,.34)}',
      '.badge{width:32px;height:32px;border-radius:50%;background:#1f5fd0;border:2px solid rgba(255,255,255,.7);display:flex;align-items:center;justify-content:center;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.3);outline:none}',
      '.badge i{width:9px;height:9px;border-radius:50%;background:#34d399;display:block}',
    ].join('');
    root.appendChild(style);

    var open = localStorage.getItem(OPEN_KEY) !== '0';
    var panel = el('div', 'panel');
    var badge = el('div', 'badge');
    badge.title = '点击展开记忆浮窗';
    badge.appendChild(el('i'));
    badge.style.display = 'none';

    var head = el('div', 'head');
    var dot = el('span', 'dot');
    var title = el('span', 'title', '状态');
    var minBtn = el('span', 'btn', '—');
    head.appendChild(dot); head.appendChild(title); head.appendChild(minBtn);

    var body = el('div', 'body');
    // 2026-12-13 通用化：行不再写死，全由数据源按契约给（title/rows/links）。
    var rowsBox = el('div', 'rows');
    body.appendChild(rowsBox);
    var titleEl = title;
    var errLine = el('div', 'err', '');
    body.appendChild(errLine);
    // 2026-12-13：主人要"看到连到了什么，断了能一眼发现"
    var linksBox = el('div', 'links');
    body.appendChild(linksBox);

    // 2026-12-14 操作台：浮窗只显示档位（详情页看数值区间）
    var tierLine = el('div', 'tier');
    tierLine.style.cssText = 'margin-top:6px;font-size:10px;color:rgba(255,255,255,.75)';
    body.appendChild(tierLine);

    // 2026-12-14 操作台：档位开关（省/标准/高）。可拖，也可点一下直接跳。
    var TIERS = ['saver', 'standard', 'rich'];
    var TIER_COLOR = { saver: '#22c55e', standard: '#3b82f6', rich: '#f97316' };
    var TIER_LABEL = { saver: '省', standard: '标准', rich: '高' };
    var tierSwitch = el('div');
    tierSwitch.style.cssText = 'position:relative;margin-top:7px;height:22px;border-radius:11px;background:rgba(255,255,255,.18);border:1px solid rgba(255,255,255,.45);cursor:pointer;overflow:hidden;user-select:none';
    var tierKnob = el('div');
    tierKnob.style.cssText = 'position:absolute;top:2px;left:2px;width:calc(33.33% - 4px);height:16px;border-radius:8px;transition:left .12s ease, background .12s ease;border:2px solid #fff;box-shadow:0 0 0 1px rgba(0,0,0,.25)';
    var tierMarks = el('div');
    tierMarks.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;pointer-events:none;font-size:9px;color:#fff;opacity:.9';
    for (var ti = 0; ti < 3; ti += 1) {
      var mk = el('div', null, TIER_LABEL[TIERS[ti]]);
      mk.style.cssText = 'flex:1;text-align:center';
      tierMarks.appendChild(mk);
    }
    tierSwitch.appendChild(tierKnob);
    tierSwitch.appendChild(tierMarks);
    body.appendChild(tierSwitch);

    function paintTierSwitch(tierId) {
      var idx = Math.max(0, TIERS.indexOf(tierId));
      tierKnob.style.left = 'calc(' + (idx * 33.33) + '% + 2px)';
      tierKnob.style.background = TIER_COLOR[tierId] || TIER_COLOR.standard;
      var base = TIER_COLOR[tierId] || TIER_COLOR.standard;
      try {
        if (panel) panel.style.background = base;
        if (badge) badge.style.background = base;
        if (head) head.style.background = 'rgba(255,255,255,.18)';
      } catch (e) {}
      tierSwitch.title = '档位：' + (TIER_LABEL[tierId] || tierId) + '（拖动或点击切换）';
    }

    function setTier(tierId) {
      if (TIERS.indexOf(tierId) < 0) return;
      paintTierSwitch(tierId);
      fetch('/dsh-surfcore/api/dock-tier', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ tier: tierId }),
      }).then(function () { load(); }).catch(function () {});
    }

    // 点击：点在左半边就往右跳一格（直接到另一边）；点在具体位置就就近选择
    tierSwitch.addEventListener('click', function (e) {
      var r = tierSwitch.getBoundingClientRect();
      var ratio = Math.min(0.999, Math.max(0, (e.clientX - r.left) / r.width));
      var idx = Math.floor(ratio * 3);
      setTier(TIERS[idx]);
    });

    // 拖动：按下后跟手，松开就近吸附
    var dragging2 = false;
    tierSwitch.addEventListener('mousedown', function (e) { dragging2 = true; e.stopPropagation(); });
    window.addEventListener('mousemove', function (e) {
      if (!dragging2) return;
      // 2026-12-14 同类修复：松开事件丢了就不要再跟手
      if (e.buttons === 0) { dragging2 = false; return; }
      var r = tierSwitch.getBoundingClientRect();
      var ratio = Math.min(0.999, Math.max(0, (e.clientX - r.left) / r.width));
      tierKnob.style.left = 'calc(' + (ratio * 100) + '% - ' + (r.width / 6) + 'px)';
    });
    window.addEventListener('mouseup', function (e) {
      if (!dragging2) return;
      dragging2 = false;
      var r = tierSwitch.getBoundingClientRect();
      var ratio = Math.min(0.999, Math.max(0, (e.clientX - r.left) / r.width));
      setTier(TIERS[Math.floor(ratio * 3)]);
    });
    // 详情按钮：打开完整页面（新标签，作为"真正详细"的展示）
    // 2026-12-14：出窗按钮移除（改由自动切换，DSH 隐藏时桌面窗自己出来）

    var more = document.createElement('a');
    more.className = 'more';
    more.textContent = '详情';
    more.href = '/dsh-surfcore/dock';
    more.rel = 'noopener';
    // 2026-12-14：DSH 宿主会拦 target=_blank 新窗口 → 改成面板内嵌 iframe 覆盖层
    more.addEventListener('click', function (e) {
      e.preventDefault();
      openDetailOverlay();
    });
    body.appendChild(more);

// 2026-12-14：全屏覆盖层会盖住整个 DSH（实测点不了任何东西）——彻底删除。
// 详情改成嵌在浮窗内部（iframe + 返回按钮），只占面板空间。
var detailOverlay = null;
function openDetailOverlay() {
  if (detailOverlay) { detailOverlay.style.display = 'flex'; return; }
  detailOverlay = el('div');
  // 大画面，但点背景/ESC 可关（不会像之前那样把 DSH 永远挡住）
  detailOverlay.style.cssText = 'position:fixed;inset:0;z-index:2147483400;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;pointer-events:auto';
  var box = el('div');
  box.style.cssText = 'width:min(900px,92vw);height:min(640px,88vh);background:#0b1220;border:1px solid rgba(255,255,255,.28);border-radius:12px;overflow:hidden;position:relative;display:flex;flex-direction:column';
  var bar = el('div');
  bar.style.cssText = 'display:flex;align-items:center;justify-content:space-between;padding:8px 10px;background:#13213a;color:#fff;font-size:12px';
  var ttl = el('span', null, '记忆系统 · 详情');
  var close = el('span', null, '关闭 ✕');
  close.style.cssText = 'cursor:pointer;padding:2px 10px;border:1px solid rgba(255,255,255,.5);border-radius:6px;background:rgba(255,255,255,.18)';
  bar.appendChild(ttl); bar.appendChild(close);
  var frame = document.createElement('iframe');
  frame.src = '/dsh-surfcore/dock';
  frame.style.cssText = 'flex:1;width:100%;border:0;background:#0b1220';
  box.appendChild(bar); box.appendChild(frame);
  detailOverlay.appendChild(box);

  function closeIt(ev) { if (ev) ev.stopPropagation(); try { document.removeEventListener('keydown', onKey); } catch (e) {} try { detailOverlay.remove(); } catch (e) {} detailOverlay = null; }
  function onKey(ev) { if (ev.key === 'Escape') closeIt(); }
  close.onclick = closeIt;
  detailOverlay.addEventListener('click', function (ev) { if (ev.target === detailOverlay) closeIt(); });
  frame.addEventListener('click', function (ev) { ev.stopPropagation(); });
  document.addEventListener('keydown', onKey);

  root.appendChild(detailOverlay);
}

    panel.appendChild(head); panel.appendChild(body);
    root.appendChild(panel); root.appendChild(badge);
    document.body.appendChild(host);

    try {
      var saved = JSON.parse(localStorage.getItem(POS_KEY) || 'null');
      if (saved && Number.isFinite(saved.left) && Number.isFinite(saved.top)) {
        host.style.left = saved.left + 'px';
        host.style.top = saved.top + 'px';
        host.style.right = 'auto';
        host.style.bottom = 'auto';
      }
    } catch {}

    // 2026-12-13：展开后可能超出窗口右/下边缘（表现是右侧被切掉）。
    // 这里统一夹回视口内；拖动结束时也调一次。
    function clampHost() {
      var w = host.offsetWidth || 0;
      var h = host.offsetHeight || 0;
      var vw = window.innerWidth;
      var vh = window.innerHeight;
      var rect = host.getBoundingClientRect();
      var left = rect.left;
      var top = rect.top;
      var wantLeft = Math.max(4, Math.min(left, vw - w - 4));
      var wantTop = Math.max(4, Math.min(top, vh - h - 4));
      if (Math.abs(wantLeft - left) > 0.5 || Math.abs(wantTop - top) > 0.5) {
        host.style.left = wantLeft + 'px';
        host.style.top = wantTop + 'px';
        host.style.right = 'auto';
        host.style.bottom = 'auto';
      }
    }

    function setOpen(next) {
      open = next;
      panel.style.display = open ? '' : 'none';
      badge.style.display = open ? 'none' : 'flex';
      localStorage.setItem(OPEN_KEY, open ? '1' : '0');
      if (open) { setTimeout(clampHost, 0); }
    }
    setOpen(open);
    // 2026-12-13 主人要求：删掉 ×，只保留 — 折叠成药丸。
    // 彻底隐藏改由设置页「记忆浮窗」区块控制（本地记录 surfcoreDockClosed）。
    // 2026-12-14：改用事件委托——「—」的点击不再依赖单点绑定（pointer 捕获会吃掉它）
    panel.addEventListener('click', function (e) {
      var t = e.target;
      while (t && t !== panel) {
        if (t.classList && t.classList.contains('btn')) { e.stopPropagation(); userCollapsed = true; setOpen(false); return; }
        t = t.parentNode;
      }
    });
    minBtn.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    var userCollapsed = false;
    minBtn.onclick = function (e) { e.stopPropagation(); userCollapsed = true; setOpen(false); };
    function showFromSettings() {
      host.style.display = '';
      localStorage.setItem(CLOSED_KEY, '0');
      setOpen(true);
    }
    window.addEventListener('surfcore-dock-show', showFromSettings);
    // 如果上次是 × 关掉的，默认就不显示（等设置页按钮）
    if (localStorage.getItem(CLOSED_KEY) === '1') host.style.display = 'none';
    badge.onclick = function () {
      // 拖动过就不要当成点击（否则一拖就展开）
      if (moved) { moved = false; return; }
      userCollapsed = false;
      setOpen(true);
    };

var dragging = false;
var dx = 0;
var dy = 0;
var moved = false;
var startX = 0;
var startY = 0;
var activePointer = null;

function beginDrag(e) {
  if (e.button != null && e.button !== 0) return;
  dragging = true;
  moved = false;
  startX = e.clientX;
  startY = e.clientY;
  var rect = host.getBoundingClientRect();
  dx = e.clientX - rect.left;
  dy = e.clientY - rect.top;
  activePointer = e.pointerId;
  try { head.setPointerCapture(e.pointerId); } catch (err) {}
  try { badge.setPointerCapture(e.pointerId); } catch (err) {}
  e.preventDefault();
}

// 2026-12-14 主人要求：浮窗「大部分区域都能拖」，只有按钮/档位/详情/输入这类不拖。
// 原来只有标题栏能拖，拖到内容区就以为卡住了。
panel.addEventListener('pointerdown', function (e) {
  var t = e.target;
  while (t && t !== panel) {
    var cls = t.classList;
    if (cls && (cls.contains('btn') || cls.contains('more') || cls.contains('tier'))) return;
    if (t.tagName === 'BUTTON' || t.tagName === 'A' || t.tagName === 'IFRAME' || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA') return;
    if (typeof tierSwitch !== 'undefined' && tierSwitch && tierSwitch.contains(t)) return;
    if (typeof detailWrap !== 'undefined' && detailWrap && detailWrap.contains(t)) return;
    t = t.parentNode;
  }
  beginDrag(e);
});

function moveDrag(e) {
  if (!dragging) return;
  // 松开但没收到 up（焦点丢失/iframe 吃掉）→ 强制结束，防粘手
  if (e.buttons === 0) { endDrag(); return; }
  if (Math.abs(e.clientX - startX) > 3 || Math.abs(e.clientY - startY) > 3) moved = true;
  var left = Math.max(0, Math.min(window.innerWidth - 60, e.clientX - dx));
  var top = Math.max(0, Math.min(window.innerHeight - 30, e.clientY - dy));
  host.style.left = left + "px";
  host.style.top = top + "px";
  host.style.right = "auto";
  host.style.bottom = "auto";
}

function endDrag() {
  if (!dragging) { return; }
  dragging = false;
  if (activePointer != null) {
    try { head.releasePointerCapture(activePointer); } catch (err) {}
    try { badge.releasePointerCapture(activePointer); } catch (err) {}
    activePointer = null;
  }
  var rect = host.getBoundingClientRect();
  try { localStorage.setItem(POS_KEY, JSON.stringify({ left: Math.round(rect.left), top: Math.round(rect.top) })); } catch (err) {}
  clampHost();
}

head.addEventListener("pointerdown", beginDrag);
badge.addEventListener("pointerdown", beginDrag);
head.addEventListener("pointermove", moveDrag);
badge.addEventListener("pointermove", moveDrag);
head.addEventListener("pointerup", endDrag);
badge.addEventListener("pointerup", endDrag);
head.addEventListener("pointercancel", endDrag);
badge.addEventListener("pointercancel", endDrag);
window.addEventListener("pointerup", endDrag);
window.addEventListener("blur", endDrag);
document.addEventListener("pointerup", endDrag, true);
head.style.touchAction = "none";
badge.style.touchAction = "none";
    window.addEventListener('pointercancel', endDrag);
    window.addEventListener('blur', endDrag);

    function fmtTime(iso) {
      if (!iso) return '没跑过';
      var t = Date.parse(iso);
      if (!Number.isFinite(t)) return '?';
      var min = Math.round((Date.now() - t) / 60000);
      if (min < 1) return '刚刚';
      if (min < 60) return min + ' 分钟前';
      return Math.round(min / 60) + ' 小时前';
    }
    function paint(d) {
      var okBridge = d && d.ok !== false && (d.links || []).every(function (x) { return x.ok !== false; });
      dot.className = 'dot ' + (okBridge ? 'ok' : 'bad');
      badge.firstChild.style.background = okBridge ? '#34d399' : '#f87171';
      if (!d || d.ok !== true) {
        errLine.textContent = '读取失败：' + ((d && d.error) || '接口无响应');
        return;
      }
      errLine.textContent = '';
      titleEl.textContent = d.title || '状态';
      rowsBox.innerHTML = '';
      (d.rows || []).forEach(function (r) {
        var line = el('div', 'row');
        line.appendChild(el('span', 'k', r.label));
        line.appendChild(el('span', 'v', r.value));
        rowsBox.appendChild(line);
      });
      // 排他：桌面窗在（mode=desktop）时，里面的**彻底消失**；桌面窗关掉后自动回来。
      if (d.mode === 'desktop') {
        if (host.style.display !== 'none') host.style.display = 'none';
      } else if (localStorage.getItem(CLOSED_KEY) !== '1') {
        if (host.style.display === 'none') host.style.display = '';
      }
      linksBox.innerHTML = '';
      (d.links || []).forEach(function (l) {
        var row = el('div', 'link');
        var dot2 = el('span', 'ld' + (l.ok ? '' : ' bad'));
        var name = el('span', 'ln', l.name);
        var val = el('span', 'lv', l.detail || '');
        row.appendChild(dot2); row.appendChild(name); row.appendChild(val);
        linksBox.appendChild(row);
      });
      // 契约改版后原始值在 extra 里；旧字段不在了
      try {
        if (d.extra && d.extra.tier && typeof tierLine !== 'undefined' && tierLine) {
          var tt = d.extra.tier;
          tierLine.textContent = '档位：' + tt.label + ' · 约 ' + tt.estimate.tokens + ' tokens/次';
          try { paintTierSwitch(tt.id); } catch (e) {}
        }
      } catch (e) {}
      var be = d.extra && d.extra.bridge && d.extra.bridge.error;
      if (be) errLine.textContent = be;
    }
    function load() {
      fetch(API, { credentials: 'same-origin' })
        .then(function (r) { return r.json(); })
        .then(paint)
        .catch(function (e) {
          dot.className = 'dot bad';
          errLine.textContent = '读取失败：' + (e && e.message ? e.message : e);
        });
    }
    load();
    setInterval(load, 2000);
  }

  mount();
})();
