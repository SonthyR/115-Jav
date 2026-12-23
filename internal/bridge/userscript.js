// ==UserScript==
// @name         115-JAV × JavDB 超级助手
// @namespace    https://github.com/SonthyR/115-Jav
// @version      __SCRIPT_VERSION__
// @description  115-JAV 全功能伴侣（适配 JavDB 与 ltxlib.dpdns.org）：片库透视、可排序磁力推荐与整表重排、防串番拦截、LTX 洗版筛选、剪贴板自动捕获一键推 115、本机播放器直连、字幕挂载、Alt+K 速查与实时整理雷达。
// @match        *://javdb.com/*
// @match        *://*.javdb.com/*
// @match        *://javdb*.com/*
// @match        *://ltxlib.dpdns.org/*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_addStyle
// @grant        unsafeWindow
// @connect      *
// @updateURL    __SCRIPT_URL__
// @downloadURL  __SCRIPT_URL__
// @run-at       document-end
// ==/UserScript==

;(function () {
  'use strict'

  const DEFAULT_SERVER = __DEFAULT_SERVER_JSON__
  const DEFAULT_TOKEN = __DEFAULT_TOKEN_JSON__
  const KEY_SERVER = 'j115_server_url'
  const KEY_TOKEN = 'j115_bridge_token'
  const KEY_PREFS = 'j115_prefs_v2'

  const savedDefaultToken = GM_getValue('j115_default_token', '')
  if (DEFAULT_TOKEN && DEFAULT_TOKEN !== savedDefaultToken) {
    GM_setValue(KEY_TOKEN, DEFAULT_TOKEN)
    GM_setValue('j115_default_token', DEFAULT_TOKEN)
    if (DEFAULT_SERVER) GM_setValue(KEY_SERVER, DEFAULT_SERVER)
  }

  let serverUrl = (GM_getValue(KEY_SERVER, DEFAULT_SERVER) || '').replace(/\/+$/, '')
  let bridgeToken = GM_getValue(KEY_TOKEN, DEFAULT_TOKEN) || ''
  let serverLite = false

  const defaultPrefs = {
    hideLibrary: false,
    onlyLibrary: false,
    hidePlayed: false,
    hideIgnored: true,
    autoSubCheck: true,
    autoPager: false,
    syncWant: true,
    sortBy: 'default', // default | reviews | rating | date
    magnetPref: 'hd_sub', // hd_sub | uncensored | restored
    externalPlayer: 'potplayer' // potplayer | iina | infuse | nplayer | copy
  }
  let prefs = { ...defaultPrefs, ...(GM_getValue(KEY_PREFS, {}) || {}) }
  function savePrefs(patch) {
    prefs = { ...prefs, ...patch }
    GM_setValue(KEY_PREFS, prefs)
  }

  const IS_LTXLIB = /(^|\.)ltxlib\.dpdns\.org$/i.test(location.hostname)
  function isJavDBPage() {
    return (
      !!document.querySelector('.movie-list, .video-meta-panel, #magnets-content, .actor-section-name') ||
      /javdb/i.test(location.hostname)
    )
  }
  if (!IS_LTXLIB && !isJavDBPage()) return

  GM_addStyle(`
    .j115-toast-stack {
      position: fixed; right: 20px; top: 20px; z-index: 999999;
      display: flex; flex-direction: column; gap: 8px; max-width: 360px; pointer-events: none;
    }
    .j115-toast {
      pointer-events: auto; padding: 10px 14px; border-radius: 10px;
      background: #18181b; color: #fafafa; font-size: 13px; line-height: 1.45;
      border: 1px solid rgba(255,255,255,0.12); box-shadow: 0 12px 30px rgba(0,0,0,0.35);
      transition: opacity 0.2s ease, transform 0.2s ease;
    }
    .j115-toast.ok { border-left: 3px solid #10b981; }
    .j115-toast.err { border-left: 3px solid #ef4444; }
    .j115-toast.info { border-left: 3px solid #3b82f6; }

    .j115-toolbar {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
      gap: 10px; margin: 12px 0 16px; padding: 10px 14px; border-radius: 10px;
      background: linear-gradient(135deg, #18181b 0%, #27272a 100%); color: #f4f4f5;
      border: 1px solid rgba(255,255,255,0.1); font-size: 13px;
      box-shadow: 0 4px 16px rgba(0,0,0,0.12);
    }
    .j115-toolbar-left, .j115-toolbar-right {
      display: flex; flex-wrap: wrap; align-items: center; gap: 6px;
    }
    .j115-brand { font-weight: 700; letter-spacing: 0.04em; color: #fbbf24; margin-right: 4px; }
    .j115-stat { color: #d4d4d8; font-size: 12px; }
    .j115-stat b { color: #fff; font-weight: 600; }

    .j115-btn {
      display: inline-flex; align-items: center; justify-content: center; gap: 4px;
      height: 28px; padding: 0 10px; border-radius: 7px; border: 1px solid rgba(255,255,255,0.16);
      background: rgba(255,255,255,0.08); color: #f4f4f5; font-size: 12px; font-weight: 500;
      cursor: pointer; text-decoration: none !important; transition: all 0.15s ease; white-space: nowrap;
    }
    .j115-btn:hover { background: rgba(255,255,255,0.18); color: #fff; }
    .j115-btn:disabled { opacity: 0.45; cursor: not-allowed; }
    .j115-btn.primary { background: #10b981; border-color: #10b981; color: #052e16; font-weight: 600; }
    .j115-btn.primary:hover { background: #34d399; color: #052e16; }
    .j115-btn.blue { background: #2563eb; border-color: #2563eb; color: #fff; }
    .j115-btn.blue:hover { background: #3b82f6; color: #fff; }
    .j115-btn.gold { background: #f59e0b; border-color: #f59e0b; color: #1c1917; font-weight: 600; }
    .j115-btn.gold:hover { background: #fbbf24; color: #1c1917; }
    .j115-btn.active { background: #fbbf24; border-color: #fbbf24; color: #18181b; font-weight: 600; }
    .j115-btn.danger { background: rgba(239,68,68,0.18); border-color: rgba(239,68,68,0.45); color: #fca5a5; }
    .j115-btn.danger:hover { background: rgba(239,68,68,0.32); color: #fff; }
    .j115-btn.xs { height: 24px; padding: 0 7px; font-size: 11px; border-radius: 5px; }
    .j115-select {
      height: 28px; padding: 0 8px; border-radius: 7px; border: 1px solid rgba(255,255,255,0.16);
      background: #27272a; color: #f4f4f5; font-size: 12px; font-weight: 500;
      cursor: pointer; outline: none; transition: all 0.15s ease;
    }
    .j115-select:hover { border-color: rgba(255,255,255,0.32); }
    .j115-select.active { border-color: #fbbf24; color: #fbbf24; }

    .j115-item-wrap { position: relative !important; }
    .j115-item-hidden { display: none !important; }
    .j115-item-dimmed { opacity: 0.35; transition: opacity 0.15s ease; }
    .j115-item-dimmed:hover { opacity: 0.92; }

    .j115-badges {
      position: absolute; top: 6px; left: 6px; z-index: 20;
      display: flex; flex-wrap: wrap; gap: 4px; pointer-events: none; max-width: calc(100% - 12px);
    }
    .j115-badge {
      padding: 2px 7px; border-radius: 5px; font-size: 11px; font-weight: 600; line-height: 1.4;
      color: #fff; box-shadow: 0 2px 6px rgba(0,0,0,0.35); backdrop-filter: blur(4px);
    }
    .j115-badge.lib { background: rgba(16,185,129,0.92); }
    .j115-badge.size { background: rgba(24,24,27,0.86); color: #f4f4f5; }
    .j115-badge.size.low { background: rgba(217,119,6,0.92); color: #fff; }
    .j115-badge.uc { background: rgba(245,158,11,0.94); color: #18181b; }
    .j115-badge.hd { background: rgba(37,99,235,0.92); color: #fff; }
    .j115-badge.nosub { background: rgba(113,113,122,0.88); color: #e4e4e7; }
    .j115-badge.upgrading { background: rgba(245,158,11,0.95); color: #18181b; }
    .j115-badge.played { background: rgba(107,114,128,0.92); }
    .j115-badge.zh { background: rgba(239,68,68,0.92); }
    .j115-badge.saving { background: rgba(37,99,235,0.92); }
    .j115-badge.sub { background: rgba(139,92,246,0.92); }
    .j115-badge.ignored { background: rgba(39,39,42,0.92); color: #a1a1aa; }

    .j115-card-actions {
      display: flex; align-items: center; gap: 4px; padding: 6px 8px 8px;
      border-top: 1px solid rgba(128,128,128,0.16); background: rgba(24,24,27,0.04); flex-wrap: wrap;
    }
    .j115-card-actions .j115-btn { background: #27272a; color: #f4f4f5; border-color: rgba(255,255,255,0.12); }
    .j115-card-actions .j115-btn.primary { background: #10b981; color: #052e16; border-color: #10b981; }
    .j115-card-actions .j115-btn.blue { background: #2563eb; color: #fff; border-color: #2563eb; }
    .j115-card-actions .j115-btn.gold { background: #f59e0b; color: #18181b; border-color: #f59e0b; font-weight: 600; }
    .j115-card-actions .j115-btn.active { background: #fbbf24; color: #18181b; border-color: #fbbf24; }

    .j115-detail-panel {
      margin: 16px 0; padding: 14px 16px; border-radius: 12px;
      background: linear-gradient(135deg, #18181b 0%, #27272a 100%); color: #f4f4f5;
      border: 1px solid rgba(255,255,255,0.12); box-shadow: 0 8px 24px rgba(0,0,0,0.16);
    }
    .j115-detail-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; }
    .j115-detail-title { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; font-size: 14px; font-weight: 600; }
    .j115-detail-actions { display: flex; flex-wrap: wrap; gap: 6px; }
    .j115-detail-meta {
      margin-top: 10px; padding-top: 10px; border-top: 1px solid rgba(255,255,255,0.08);
      display: flex; flex-wrap: wrap; align-items: center; gap: 10px; font-size: 12px; color: #d4d4d8;
    }
    .j115-sub-list { margin-top: 8px; display: flex; flex-direction: column; gap: 5px; width: 100%; }
    .j115-sub-item {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      padding: 6px 9px; border-radius: 7px; background: rgba(255,255,255,0.05); font-size: 12px;
    }
    .j115-sub-item-info { min-width: 0; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .j115-sub-item-acts { display: flex; align-items: center; gap: 5px; flex-shrink: 0; }

    .j115-magnet-btn { margin-left: 6px; vertical-align: middle; }
    .j115-magnet-tag {
      display: inline-block; margin-left: 4px; padding: 1px 5px; border-radius: 4px;
      font-size: 11px; font-weight: 600;
    }
    .j115-magnet-tag.uc { background: #f59e0b; color: #18181b; }
    .j115-magnet-tag.ltx { background: linear-gradient(135deg, #7c3aed, #a855f7); color: #fff; font-weight: 700; }
    .j115-magnet-tag.mismatch { background: #dc2626; color: #fff; font-weight: 700; }
    .j115-magnet-tag.zh { background: #ef4444; color: #fff; }
    .j115-magnet-tag.hd { background: #3b82f6; color: #fff; }
    .j115-magnet-tag.bus { background: #8b5cf6; color: #fff; }
    .j115-badge.ltx { background: #7c3aed; color: #fff; }
    .j115-magnet-mismatch { opacity: 0.55; }
    .j115-magnet-tag.best {
      background: linear-gradient(135deg, #f59e0b, #fbbf24);
      color: #18181b; font-weight: 700; margin-left: 0; margin-right: 6px;
    }
    .j115-magnet-tag.rank {
      background: rgba(255,255,255,0.12); color: #d4d4d8; border: 1px solid rgba(255,255,255,0.18);
      font-weight: 700; margin-left: 0; margin-right: 6px;
    }
    .j115-magnet-sortbar {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;
      margin: 8px 0; padding: 7px 12px; border-radius: 8px;
      background: #18181b; color: #e4e4e7; font-size: 12px; border: 1px solid rgba(255,255,255,0.12);
    }
    .j115-prio-list { display: flex; flex-direction: column; gap: 4px; width: 100%; margin-top: 6px; }
    .j115-prio-item {
      display: flex; align-items: center; justify-content: space-between; gap: 6px;
      padding: 5px 8px; border-radius: 7px; background: rgba(255,255,255,0.05);
      border: 1px solid rgba(255,255,255,0.08); font-size: 12px;
    }
    .j115-prio-num {
      display: inline-flex; align-items: center; justify-content: center;
      width: 18px; height: 18px; border-radius: 99px; font-size: 11px; font-weight: 700;
      background: rgba(255,255,255,0.1); color: #a1a1aa;
    }
    .j115-prio-num.top { background: rgba(251,191,36,0.22); color: #fbbf24; }

    .j115-ltx-bar {
      width: 100%; box-sizing: border-box; margin: 0 0 12px;
      padding: 8px 14px; border-radius: 10px;
      background: rgba(24,24,27,0.95); backdrop-filter: blur(8px);
      color: #f4f4f5; border: 1px solid rgba(168,85,247,0.4);
      box-shadow: 0 6px 20px rgba(0,0,0,0.3);
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; font-size: 12px;
    }
    .j115-ltx-badges {
      display: flex; flex-wrap: wrap; gap: 4px; padding: 6px 8px 2px;
    }
    .j115-ltx-actions {
      display: flex; flex-wrap: nowrap; gap: 6px; padding: 4px 8px 8px;
    }
    .card .actions.j115-ltx-grid {
      display: grid !important;
      grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
      gap: 6px !important;
    }
    .card .actions.j115-ltx-grid > .j115-ltx-actions {
      grid-column: 1 / -1 !important;
      order: -10 !important;
      padding: 0 !important;
    }
    .j115-ltx-hero {
      flex: 1 1 auto !important;
      height: 36px !important;
      padding: 0 12px !important;
      font-size: 13px !important;
      font-weight: 700 !important;
      border-radius: 8px !important;
      justify-content: center !important;
      letter-spacing: 0.02em;
    }
    .j115-ltx-hero.secondary {
      flex: 0 0 auto !important;
      padding: 0 10px !important;
      font-size: 12px !important;
      font-weight: 600 !important;
    }
    .card .actions.j115-ltx-grid > .copy-group,
    .card .actions.j115-ltx-grid > .copy-btn,
    .card .actions.j115-ltx-grid > .add-btn {
      grid-column: auto !important;
      order: 0 !important;
      min-width: 0 !important;
      height: 30px !important;
      font-size: 11px !important;
      padding: 0 6px !important;
      white-space: nowrap !important;
      overflow: hidden !important;
      text-overflow: ellipsis !important;
    }
    .card .actions.j115-ltx-grid > .copy-group {
      padding: 0 !important;
    }
    .card .actions.j115-ltx-grid > .copy-group .copy-main {
      min-width: 0 !important;
      height: 30px !important;
      padding: 0 6px !important;
      font-size: 11px !important;
      white-space: nowrap !important;
      overflow: hidden !important;
      text-overflow: ellipsis !important;
    }
    .card .actions.j115-ltx-grid > .copy-group .copy-multi {
      height: 30px !important;
      padding: 0 5px !important;
      font-size: 11px !important;
      flex-shrink: 0 !important;
    }
    .j115-clip-bar {
      position: fixed; left: 18px; bottom: 18px; z-index: 999992; max-width: 440px;
      padding: 10px 14px; border-radius: 12px;
      background: rgba(24,24,27,0.96); backdrop-filter: blur(10px);
      color: #fafafa; border: 1px solid rgba(168,85,247,0.55);
      box-shadow: 0 14px 36px rgba(0,0,0,0.5);
      display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 12px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    .j115-magnet-best {
      border: 1px solid rgba(245,158,11,0.75) !important;
      border-left: 4px solid #f59e0b !important;
      background: rgba(245,158,11,0.09) !important;
      border-radius: 6px;
    }

    .j115-actor-bar {
      display: inline-flex; flex-wrap: wrap; align-items: center; gap: 8px;
      margin: 8px 0 4px; padding: 6px 12px; border-radius: 8px;
      background: #18181b; color: #f4f4f5; font-size: 12px; border: 1px solid rgba(255,255,255,0.12);
    }

    .j115-hud {
      position: fixed; right: 18px; bottom: 18px; z-index: 999990;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    .j115-hud-pill {
      display: inline-flex; align-items: center; gap: 8px; height: 36px; padding: 0 14px;
      border-radius: 999px; background: #18181b; color: #f4f4f5; font-size: 12px; font-weight: 600;
      border: 1px solid rgba(255,255,255,0.14); box-shadow: 0 8px 24px rgba(0,0,0,0.35);
      cursor: pointer; user-select: none;
    }
    .j115-hud-dot { width: 8px; height: 8px; border-radius: 50%; background: #10b981; }
    .j115-hud-dot.busy { background: #3b82f6; box-shadow: 0 0 0 4px rgba(59,130,246,0.28); }
    .j115-hud-dot.off { background: #ef4444; }
    .j115-hud-panel {
      width: 365px; max-height: 490px; overflow-y: auto; margin-bottom: 10px;
      border-radius: 12px; background: #18181b; color: #f4f4f5;
      border: 1px solid rgba(255,255,255,0.14); box-shadow: 0 16px 40px rgba(0,0,0,0.45);
      padding: 12px 14px; font-size: 12px;
    }
    .j115-hud-tabs { display: flex; gap: 4px; margin-top: 10px; border-bottom: 1px solid rgba(255,255,255,0.1); padding-bottom: 8px; }
    .j115-hud-sec { margin-top: 10px; padding-top: 8px; border-top: 1px solid rgba(255,255,255,0.08); }
    .j115-hud-row {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      padding: 6px 0; border-bottom: 1px dashed rgba(255,255,255,0.06);
    }
    .j115-hud-row:last-child { border-bottom: none; }
    .j115-progress { width: 100%; height: 4px; border-radius: 99px; background: rgba(255,255,255,0.12); overflow: hidden; margin-top: 4px; }
    .j115-progress > i { display: block; height: 100%; background: #3b82f6; }

    .j115-modal-mask {
      position: fixed; inset: 0; z-index: 999995; background: rgba(0,0,0,0.62);
      display: flex; align-items: center; justify-content: center; padding: 16px;
    }
    .j115-modal {
      width: 100%; max-width: 540px; max-height: 82vh; display: flex; flex-direction: column;
      border-radius: 14px; background: #18181b; color: #f4f4f5;
      border: 1px solid rgba(255,255,255,0.14); box-shadow: 0 24px 60px rgba(0,0,0,0.55);
      padding: 16px 18px;
    }
    .j115-modal-list {
      overflow-y: auto; flex: 1; margin: 10px 0; border-top: 1px solid rgba(255,255,255,0.08);
      border-bottom: 1px solid rgba(255,255,255,0.08); padding: 8px 0;
    }
    .j115-modal-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 7px 4px; font-size: 13px; border-bottom: 1px dashed rgba(255,255,255,0.05); }
    .j115-input {
      width: 100%; height: 34px; padding: 0 10px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.16);
      background: #09090b; color: #fafafa; font-size: 13px; outline: none; box-sizing: border-box;
    }
    .j115-input:focus { border-color: #fbbf24; }
    .j115-select {
      height: 26px; padding: 0 6px; border-radius: 6px; border: 1px solid rgba(255,255,255,0.16);
      background: #09090b; color: #fafafa; font-size: 12px;
    }
    .j115-pager-banner {
      margin: 14px 0; padding: 8px 12px; border-radius: 8px; text-align: center;
      background: rgba(24,24,27,0.85); color: #a1a1aa; font-size: 12px;
    }
  `)

  // ---------- Utilities ----------
  let toastStack = null
  function toast(msg, type = 'info') {
    if (!toastStack) {
      toastStack = document.createElement('div')
      toastStack.className = 'j115-toast-stack'
      document.body.appendChild(toastStack)
    }
    const el = document.createElement('div')
    el.className = `j115-toast ${type}`
    el.textContent = msg
    toastStack.appendChild(el)
    setTimeout(() => {
      el.style.opacity = '0'
      el.style.transform = 'translateY(-6px)'
      setTimeout(() => el.remove(), 220)
    }, 3200)
  }

  function api(method, path, body) {
    return new Promise((resolve, reject) => {
      if (!serverUrl || !bridgeToken) {
        reject(new Error('未配置 115-JAV 服务器地址或令牌'))
        return
      }
      GM_xmlhttpRequest({
        method,
        url: serverUrl + path,
        headers: {
          Authorization: 'Bearer ' + bridgeToken,
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
        },
        data: body !== undefined ? JSON.stringify(body) : undefined,
        timeout: 25000,
        onload(resp) {
          let payload = null
          try {
            payload = resp.responseText ? JSON.parse(resp.responseText) : null
          } catch (_) {
            payload = null
          }
          if (resp.status >= 200 && resp.status < 300) {
            resolve(payload)
            return
          }
          const errMsg = (payload && (payload.error || payload.message)) || `HTTP ${resp.status}`
          reject(new Error(errMsg))
        },
        onerror() {
          reject(new Error('无法连接到 115-JAV 服务器'))
        },
        ontimeout() {
          reject(new Error('请求 115-JAV 超时'))
        }
      })
    })
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
  }

  function formatSize(bytes) {
    if (!bytes) return ''
    const gb = bytes / (1024 * 1024 * 1024)
    if (gb >= 1) return gb.toFixed(2) + ' GB'
    return (bytes / (1024 * 1024)).toFixed(0) + ' MB'
  }

  // ---------- External Player Launch ----------
  const playerLabels = {
    potplayer: 'PotPlayer',
    iina: 'IINA',
    infuse: 'Infuse',
    nplayer: 'nPlayer',
    copy: '复制直链'
  }

  async function launchExternalPlayer(libraryId, code) {
    try {
      const info = await api('GET', `/api/bridge/movies/${libraryId}/play`)
      const file = info?.files?.[0]
      if (!file || !file.stream_url) {
        toast('该影片暂无可播放的 115 视频', 'err')
        return
      }
      const stream = file.stream_url
      const mode = prefs.externalPlayer || 'potplayer'
      if (mode === 'copy') {
        await navigator.clipboard.writeText(stream)
        toast(`已复制 ${code || ''} 播放直链，可粘贴到任意播放器`, 'ok')
        return
      }
      let scheme = ''
      if (mode === 'potplayer') scheme = `potplayer://${stream}`
      else if (mode === 'iina') scheme = `iina://weblink?url=${encodeURIComponent(stream)}`
      else if (mode === 'infuse') scheme = `infuse://x-callback-url/play?url=${encodeURIComponent(stream)}`
      else if (mode === 'nplayer') scheme = `nplayer-${stream}`
      window.location.href = scheme
      toast(`正在唤起 ${playerLabels[mode] || mode} 播放 ${code || ''}`, 'info')
    } catch (err) {
      toast(`获取直链失败：${err.message}`, 'err')
    }
  }

  // ---------- Collection Picker Modal ----------
  async function openCollectionModal(libraryId, code) {
    const mask = document.createElement('div')
    mask.className = 'j115-modal-mask'
    mask.innerHTML = `
      <div class="j115-modal" style="max-width:420px;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
          <strong style="font-size:15px;">📁 收藏夹管理 · ${escapeHtml(code)}</strong>
          <button type="button" class="j115-btn xs" data-close>关闭</button>
        </div>
        <div class="j115-modal-list" data-list><div style="color:#a1a1aa;padding:10px 0;">正在读取收藏夹…</div></div>
        <form data-new style="display:flex;gap:6px;">
          <input class="j115-input" placeholder="新建收藏夹名称…" maxlength="80" />
          <button type="submit" class="j115-btn gold" style="height:34px;">新建</button>
        </form>
      </div>
    `
    document.body.appendChild(mask)
    const close = () => mask.remove()
    mask.querySelector('[data-close]').addEventListener('click', close)
    mask.addEventListener('click', e => {
      if (e.target === mask) close()
    })
    const listBox = mask.querySelector('[data-list]')

    let allCols = []
    let memberSet = new Set()

    function render() {
      if (allCols.length === 0) {
        listBox.innerHTML = '<div style="color:#a1a1aa;padding:12px 0;">还没有收藏夹，在下方新建一个吧</div>'
        return
      }
      listBox.innerHTML = ''
      for (const col of allCols) {
        const joined = memberSet.has(col.id)
        const row = document.createElement('div')
        row.className = 'j115-modal-row'
        row.innerHTML = `
          <div>
            <strong>${escapeHtml(col.name)}</strong>
            <span style="color:#a1a1aa;font-size:11px;margin-left:6px;">${col.count} 部</span>
          </div>
          <button type="button" class="j115-btn xs ${joined ? 'primary' : ''}">${joined ? '✓ 已收藏' : '+ 加入'}</button>
        `
        const btn = row.querySelector('button')
        btn.addEventListener('click', async () => {
          btn.disabled = true
          try {
            if (joined) {
              await api('DELETE', `/api/bridge/collections/${col.id}/movies/${libraryId}`)
              memberSet.delete(col.id)
              col.count = Math.max(0, col.count - 1)
            } else {
              await api('PUT', `/api/bridge/collections/${col.id}/movies/${libraryId}`)
              memberSet.add(col.id)
              col.count += 1
            }
            render()
          } catch (err) {
            toast(`收藏失败：${err.message}`, 'err')
            btn.disabled = false
          }
        })
        listBox.appendChild(row)
      }
    }

    try {
      const [cols, memberIDs] = await Promise.all([
        api('GET', '/api/bridge/collections'),
        api('GET', `/api/bridge/movies/${libraryId}/collections`)
      ])
      allCols = cols || []
      memberSet = new Set(memberIDs || [])
      render()
    } catch (err) {
      listBox.innerHTML = `<div style="color:#fca5a5;padding:10px 0;">读取失败：${escapeHtml(err.message)}</div>`
    }

    const form = mask.querySelector('[data-new]')
    form.addEventListener('submit', async e => {
      e.preventDefault()
      const input = form.querySelector('input')
      const name = input.value.trim()
      if (!name) return
      try {
        const created = await api('POST', '/api/bridge/collections', { name })
        await api('PUT', `/api/bridge/collections/${created.id}/movies/${libraryId}`)
        allCols.push({ ...created, count: 1 })
        memberSet.add(created.id)
        input.value = ''
        render()
        toast(`已创建并加入收藏夹「${name}」`, 'ok')
      } catch (err) {
        toast(`新建失败：${err.message}`, 'err')
      }
    })
  }

  // ---------- Quick Command Palette (Alt+K) ----------
  let paletteOpen = false
  function openQuickPalette() {
    if (paletteOpen) return
    paletteOpen = true
    const mask = document.createElement('div')
    mask.className = 'j115-modal-mask'
    mask.innerHTML = `
      <div class="j115-modal">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
          <strong style="font-size:14px;color:#fbbf24;">🔍 115-JAV 极客速查 & 快捷推送（Alt+K）</strong>
          <button type="button" class="j115-btn xs" data-close>ESC</button>
        </div>
        <div style="margin-top:10px;display:flex;gap:6px;">
          <input class="j115-input" data-q placeholder="搜 115 片库（番号/演员/标题），或直接粘贴 magnet:/ed2k:// 链接…" autofocus />
          <button type="button" class="j115-btn blue" data-push style="display:none;height:34px;">推 115</button>
        </div>
        <div class="j115-modal-list" data-res>
          <div style="color:#a1a1aa;padding:12px 0;font-size:12px;">输入关键词即可实时搜索 115-JAV 本地片库，或粘贴磁力 / ED2K 链接直接离线。</div>
        </div>
      </div>
    `
    document.body.appendChild(mask)
    const close = () => {
      paletteOpen = false
      mask.remove()
    }
    mask.querySelector('[data-close]').addEventListener('click', close)
    mask.addEventListener('click', e => {
      if (e.target === mask) close()
    })

    const input = mask.querySelector('[data-q]')
    const pushBtn = mask.querySelector('[data-push]')
    const resBox = mask.querySelector('[data-res]')
    let timer = 0

    async function submitLinks() {
      const links = input.value
        .split(/[\s\r\n]+/)
        .map(s => s.trim())
        .filter(s => /^(magnet:|ed2k:\/\/)/i.test(s))
      if (links.length === 0) return
      pushBtn.disabled = true
      pushBtn.textContent = '推送中…'
      try {
        const resp = await api('POST', '/api/bridge/manual', { urls: links })
        const ok = (resp.results || []).filter(r => r.ok).length
        toast(`成功推送 ${ok}/${links.length} 条链接到 115 离线`, ok > 0 ? 'ok' : 'err')
        if (ok > 0) close()
      } catch (err) {
        toast(`推送失败：${err.message}`, 'err')
      } finally {
        pushBtn.disabled = false
        pushBtn.textContent = '推 115'
      }
    }

    pushBtn.addEventListener('click', submitLinks)

    input.addEventListener('keydown', e => {
      if (e.key === 'Escape') close()
      if (e.key === 'Enter' && /^(magnet:|ed2k:\/\/)/i.test(input.value.trim())) {
        e.preventDefault()
        submitLinks()
      }
    })

    input.addEventListener('input', () => {
      clearTimeout(timer)
      const val = input.value.trim()
      const isLink = /^(magnet:|ed2k:\/\/)/i.test(val)
      pushBtn.style.display = isLink ? 'inline-flex' : 'none'
      if (!val) {
        resBox.innerHTML = '<div style="color:#a1a1aa;padding:12px 0;font-size:12px;">输入关键词搜库，或粘贴 magnet:/ed2k:// 链接。</div>'
        return
      }
      if (isLink) {
        resBox.innerHTML = '<div style="color:#93c5fd;padding:12px 0;font-size:12px;">检测到离线链接，按回车或点击右侧「推 115」直接提交到整理前目录。</div>'
        return
      }
      timer = setTimeout(async () => {
        resBox.innerHTML = '<div style="color:#a1a1aa;padding:10px 0;">搜索中…</div>'
        try {
          const data = await api('GET', `/api/bridge/search?q=${encodeURIComponent(val)}`)
          const movies = data?.movies || []
          if (movies.length === 0) {
            resBox.innerHTML = '<div style="color:#a1a1aa;padding:12px 0;">本地 115 片库未找到匹配影片</div>'
            return
          }
          resBox.innerHTML = ''
          for (const m of movies) {
            const row = document.createElement('div')
            row.className = 'j115-modal-row'
            row.innerHTML = `
              <div style="min-width:0;flex:1;">
                <div>
                  <strong style="color:#fbbf24;">${escapeHtml(m.code)}</strong>
                  ${m.chinese ? '<span class="j115-magnet-tag zh">中字</span>' : ''}
                  ${m.played ? '<span class="j115-magnet-tag" style="background:#52525b;color:#fff;">已看</span>' : ''}
                </div>
                <div style="color:#d4d4d8;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(m.title)}</div>
              </div>
              <div style="display:flex;gap:5px;flex-shrink:0;">
                ${!serverLite ? `<a class="j115-btn xs primary" href="${serverUrl}/play/${m.id}" target="_blank" rel="noopener">▶ 播放</a>` : ''}
                <button type="button" class="j115-btn xs" data-ext>${escapeHtml(playerLabels[prefs.externalPlayer] || '本机播')}</button>
                <a class="j115-btn xs" href="${serverUrl}/movie/${m.id}" target="_blank" rel="noopener">详情</a>
              </div>
            `
            row.querySelector('[data-ext]').addEventListener('click', () => launchExternalPlayer(m.id, m.code))
            resBox.appendChild(row)
          }
        } catch (err) {
          resBox.innerHTML = `<div style="color:#fca5a5;padding:10px 0;">搜索失败：${escapeHtml(err.message)}</div>`
        }
      }, 240)
    })
    setTimeout(() => input.focus(), 30)
  }

  document.addEventListener('keydown', e => {
    if (e.altKey && (e.key === 'k' || e.key === 'K')) {
      e.preventDefault()
      openQuickPalette()
    }
  })

  // ---------- Movie List Enhancement ----------
  let nextCardOrder = 0

  function extractMovieFromCard(card) {
    const link = card.querySelector('a[href*="/v/"]')
    if (!link) return null
    const m = link.getAttribute('href').match(/\/v\/([A-Za-z0-9_-]+)/)
    if (!m) return null
    const id = m[1]
    const href = new URL(link.getAttribute('href'), location.href).href
    const codeEl = card.querySelector('.video-title strong, strong')
    const code = (codeEl ? codeEl.textContent : '').trim()
    const titleEl = card.querySelector('.video-title')
    const title = (titleEl ? titleEl.textContent : '').trim()
    const scoreText = (card.querySelector('.score')?.textContent || '').trim()
    const reviewMatch = scoreText.match(/(?:由|by)\s*([\d,]+)\s*(?:人|users?|reviews?)/i)
    const reviewCount = reviewMatch ? Number(reviewMatch[1].replace(/,/g, '')) || 0 : 0
    const ratingMatch = scoreText.match(/([\d.]+)\s*(?:分|,)/)
    const rating = ratingMatch ? Number(ratingMatch[1]) || 0 : 0
    const metaText = (card.querySelector('.meta')?.textContent || '').trim()
    const dateMatch = metaText.match(/(\d{4}-\d{2}-\d{2})/)
    const releaseDate = dateMatch ? dateMatch[1] : ''
    return { id, href, code, title, reviewCount, rating, releaseDate, card }
  }

  const cardRegistry = new Map()
  let toolbarEl = null

  function applyCardSort() {
    const listEl = document.querySelector('.movie-list')
    if (!listEl) return
    const sortBy = prefs.sortBy || 'default'
    const sortSel = toolbarEl?.querySelector('[data-act="sort"]')
    if (sortSel) {
      sortSel.value = sortBy
      sortSel.classList.toggle('active', sortBy !== 'default')
    }
    const entries = Array.from(cardRegistry.values()).filter(e => e.card.parentNode === listEl)
    if (entries.length < 2) return
    const sorted = entries.slice().sort((a, b) => {
      if (sortBy === 'reviews') {
        return b.reviewCount - a.reviewCount || b.rating - a.rating || a.order - b.order
      }
      if (sortBy === 'rating') {
        return b.rating - a.rating || b.reviewCount - a.reviewCount || a.order - b.order
      }
      if (sortBy === 'date') {
        return b.releaseDate.localeCompare(a.releaseDate) || b.reviewCount - a.reviewCount || a.order - b.order
      }
      return a.order - b.order
    })
    const currentItems = Array.from(listEl.children).filter(el => el.classList.contains('item'))
    let changed = currentItems.length !== sorted.length
    if (!changed) {
      for (let i = 0; i < sorted.length; i++) {
        if (currentItems[i] !== sorted[i].card) {
          changed = true
          break
        }
      }
    }
    if (!changed) return
    const frag = document.createDocumentFragment()
    for (const entry of sorted) frag.appendChild(entry.card)
    listEl.appendChild(frag)
  }

  function applyVisibilityFilter() {
    let total = 0, inLib = 0, active = 0, ignoredCount = 0, missing = 0
    for (const entry of cardRegistry.values()) {
      total++
      const st = entry.state || { state: 'none' }
      if (st.state === 'library') inLib++
      else if (st.state === 'saving' || st.state === 'processing') active++
      else if (st.ignored) ignoredCount++
      else missing++

      let shouldHide = false
      if (prefs.onlyLibrary && st.state !== 'library') shouldHide = true
      if (prefs.hideLibrary && st.state === 'library') shouldHide = true
      if (prefs.hidePlayed && st.played) shouldHide = true
      if (prefs.hideIgnored && st.ignored && st.state !== 'library') shouldHide = true

      entry.card.classList.toggle('j115-item-hidden', shouldHide)
      entry.card.classList.toggle('j115-item-dimmed', !shouldHide && !!st.ignored)
    }
    if (toolbarEl) {
      const statsEl = toolbarEl.querySelector('.j115-stat')
      if (statsEl) {
        statsEl.innerHTML = `共 <b>${total}</b> 部 · 已入库 <b>${inLib}</b> · 进行中 <b>${active}</b> · 未收录 <b>${missing}</b>${ignoredCount ? ` · 屏蔽 <b>${ignoredCount}</b>` : ''}`
      }
      const toggleState = (sel, activeFlag, onText, offText) => {
        const btn = toolbarEl.querySelector(sel)
        if (!btn) return
        btn.classList.toggle('active', activeFlag)
        btn.textContent = activeFlag ? onText : offText
      }
      toggleState('[data-act="toggle-lib"]', prefs.hideLibrary, '隐藏已入库 ✓', '隐藏已入库')
      toggleState('[data-act="only-lib"]', prefs.onlyLibrary, '仅看已入库 ✓', '仅看已入库')
      toggleState('[data-act="hide-played"]', prefs.hidePlayed, '隐藏已看完 ✓', '隐藏已看完')
      toggleState('[data-act="toggle-ign"]', prefs.hideIgnored, '隐藏屏蔽 ✓', '显示屏蔽')
      toggleState('[data-act="toggle-pager"]', prefs.autoPager, '∞ 自动翻页 ✓', '∞ 自动翻页')
    }
  }

  function formatBytesShort(bytes) {
    if (!bytes || bytes <= 0) return ''
    const gb = 1024 * 1024 * 1024
    const mb = 1024 * 1024
    if (bytes >= gb) return `${(bytes / gb).toFixed(1)}G`
    return `${Math.round(bytes / mb)}M`
  }

  function formatLibraryVersionSummary(st) {
    const parts = []
    if (st.size_bytes > 0) parts.push(formatBytesShort(st.size_bytes))
    if (st.is_4k) parts.push('4K')
    if (st.ltx) parts.push('LTX')
    else if (st.uncensored) parts.push('无码')
    parts.push(st.chinese ? '中字' : '无字')
    return parts.join(' · ')
  }

  function isUpgradeWorthy(st) {
    const twoGB = 2 * 1024 * 1024 * 1024
    if (parsePriorityOrder(prefs.magnetPref)[0] === 'ltx' && !st.ltx) return true
    return !st.chinese || (st.size_bytes > 0 && st.size_bytes < twoGB)
  }

  function renderCardState(entry) {
    const { card, id, code } = entry
    const st = entry.state || { state: 'none' }
    card.classList.add('j115-item-wrap')

    let badges = card.querySelector('.j115-badges')
    if (!badges) {
      badges = document.createElement('div')
      badges.className = 'j115-badges'
      const box = card.querySelector('.box, a.box') || card
      box.style.position = 'relative'
      box.appendChild(badges)
    }
    const parts = []
    if (st.state === 'library') {
      parts.push('<span class="j115-badge lib">已入库</span>')
      if (st.size_bytes > 0) {
        const low = st.size_bytes < 2 * 1024 * 1024 * 1024
        parts.push(`<span class="j115-badge size${low ? ' low' : ''}">${formatBytesShort(st.size_bytes)}</span>`)
      }
      if (st.is_4k) parts.push('<span class="j115-badge hd">4K</span>')
      if (st.ltx) parts.push('<span class="j115-badge ltx">✨ LTX</span>')
      else if (st.uncensored) parts.push('<span class="j115-badge uc">无码</span>')
      if (st.chinese) parts.push('<span class="j115-badge zh">中字</span>')
      else parts.push('<span class="j115-badge nosub">无字</span>')
      if (st.upgrading) parts.push('<span class="j115-badge upgrading">🔄 洗版中</span>')
      if (st.played) parts.push('<span class="j115-badge played">已看</span>')
      else if (st.progress > 0.02) parts.push(`<span class="j115-badge played">看到 ${Math.round(st.progress * 100)}%</span>`)
    } else if (st.state === 'saving') {
      parts.push(`<span class="j115-badge saving">115 下载 ${st.download_percent || 0}%</span>`)
    } else if (st.state === 'processing') {
      parts.push('<span class="j115-badge saving">整理入库中</span>')
    }
    if (st.subscribed && st.state !== 'library') parts.push('<span class="j115-badge sub">已订阅</span>')
    if (st.ignored) parts.push('<span class="j115-badge ignored">已屏蔽</span>')
    badges.innerHTML = parts.join('')

    let actions = card.querySelector('.j115-card-actions')
    if (!actions) {
      actions = document.createElement('div')
      actions.className = 'j115-card-actions'
      const box = card.querySelector('.box') || card
      box.appendChild(actions)
    }
    actions.innerHTML = ''

    const stop = e => {
      e.preventDefault()
      e.stopPropagation()
    }

    if (st.state === 'library' && st.library_id) {
      if (!serverLite) {
        const play = document.createElement('a')
        play.className = 'j115-btn xs primary'
        play.href = `${serverUrl}/play/${st.library_id}`
        play.target = '_blank'
        play.rel = 'noopener'
        play.textContent = '▶ 播放'
        play.addEventListener('click', e => e.stopPropagation())
        actions.appendChild(play)
      }
      const extBtn = document.createElement('button')
      extBtn.type = 'button'
      extBtn.className = 'j115-btn xs'
      extBtn.title = `唤起 ${playerLabels[prefs.externalPlayer] || '本机播放器'}`
      extBtn.textContent = '📺'
      extBtn.addEventListener('click', e => {
        stop(e)
        launchExternalPlayer(st.library_id, code)
      })
      actions.appendChild(extBtn)

      const colBtn = document.createElement('button')
      colBtn.type = 'button'
      colBtn.className = 'j115-btn xs'
      colBtn.title = '加入 / 移出 115-JAV 收藏夹'
      colBtn.textContent = '📁'
      colBtn.addEventListener('click', e => {
        stop(e)
        openCollectionModal(st.library_id, code)
      })
      actions.appendChild(colBtn)

      const playedBtn = document.createElement('button')
      playedBtn.type = 'button'
      playedBtn.className = st.played ? 'j115-btn xs active' : 'j115-btn xs'
      playedBtn.title = st.played ? '标记为未看' : '标记为已看'
      playedBtn.textContent = st.played ? '✓已看' : '未看'
      playedBtn.addEventListener('click', async e => {
        stop(e)
        playedBtn.disabled = true
        try {
          await api('PUT', `/api/bridge/movies/${st.library_id}/played`, { played: !st.played })
          entry.state = { ...st, played: !st.played }
          renderCardState(entry)
          applyVisibilityFilter()
          toast(`${code} 已标记为${entry.state.played ? '已看' : '未看'}`, 'ok')
        } catch (err) {
          toast(`操作失败：${err.message}`, 'err')
          playedBtn.disabled = false
        }
      })
      actions.appendChild(playedBtn)

      const upBtn = document.createElement('button')
      upBtn.type = 'button'
      const recommendUpgrade = isUpgradeWorthy(st)
      upBtn.className = st.upgrading
        ? 'j115-btn xs'
        : recommendUpgrade
          ? 'j115-btn xs gold'
          : 'j115-btn xs'
      upBtn.disabled = !!st.upgrading
      upBtn.title = st.upgrading
        ? '已提交洗版，新版本整理入库后将自动把旧版移入 115 回收站'
        : `当前版本：${formatLibraryVersionSummary(st)}。点击自动挑选最佳资源洗版，新版入库后自动清理旧版`
      upBtn.textContent = st.upgrading ? '🔄 洗版中' : '🔄 洗版'
      upBtn.addEventListener('click', async e => {
        stop(e)
        upBtn.disabled = true
        upBtn.textContent = '挑选中…'
        try {
          const picked = await submitBestUpgrade(entry, stage => {
            upBtn.textContent = stage
          })
          entry.state = { ...st, upgrading: true }
          renderCardState(entry)
          toast(
            picked
              ? `${code || id} 已推最佳洗版${picked.summary ? `（${picked.summary}）` : ''}，新版入库后将自动回收旧版`
              : `${code || id} 已提交洗版，新版入库后将自动回收旧版`,
            'ok'
          )
          refreshHud()
        } catch (err) {
          toast(`洗版失败：${err.message}`, 'err')
          upBtn.disabled = false
          upBtn.textContent = '🔄 洗版'
        }
      })
      actions.appendChild(upBtn)
    } else if (st.state === 'none') {
      const dlBtn = document.createElement('button')
      dlBtn.type = 'button'
      dlBtn.className = 'j115-btn xs gold'
      dlBtn.title = '自动抓取详情页全部磁力/ED2K，按评分推送最佳资源到 115'
      dlBtn.textContent = '⚡ 推最佳'
      dlBtn.addEventListener('click', async e => {
        stop(e)
        dlBtn.disabled = true
        dlBtn.textContent = '挑选中…'
        try {
          const picked = await submitBestOffline(entry, stage => {
            dlBtn.textContent = stage
          })
          entry.state = { ...st, state: 'saving', download_percent: 0 }
          renderCardState(entry)
          applyVisibilityFilter()
          toast(
            picked
              ? `${code || id} 已推最佳资源${picked.summary ? `（${picked.summary}）` : ''}到 115`
              : `${code || id} 已通过后端智能离线提交到 115`,
            'ok'
          )
          refreshHud()
        } catch (err) {
          toast(`${code || id} 推送失败：${err.message}`, 'err')
          dlBtn.disabled = false
          dlBtn.textContent = '⚡ 推最佳'
        }
      })
      actions.appendChild(dlBtn)

      if (!st.subscribed) {
        const subBtn = document.createElement('button')
        subBtn.type = 'button'
        subBtn.className = 'j115-btn xs'
        subBtn.textContent = '★ 订阅'
        subBtn.addEventListener('click', async e => {
          stop(e)
          subBtn.disabled = true
          try {
            const sub = await api('POST', '/api/bridge/subscriptions', { kind: 'movie', target_id: id })
            entry.state = { ...st, subscribed: true, subscription_id: sub.id, subscription_status: sub.status }
            renderCardState(entry)
            toast(`${code || id} 已加入追更订阅`, 'ok')
          } catch (err) {
            toast(`订阅失败：${err.message}`, 'err')
            subBtn.disabled = false
          }
        })
        actions.appendChild(subBtn)
      }
    }

    if (code && st.state !== 'library') {
      const ignBtn = document.createElement('button')
      ignBtn.type = 'button'
      ignBtn.className = 'j115-btn xs'
      ignBtn.textContent = st.ignored ? '恢复' : '× 屏蔽'
      ignBtn.addEventListener('click', async e => {
        stop(e)
        try {
          await api('POST', '/api/bridge/ignored', { code, ignored: !st.ignored })
          entry.state = { ...st, ignored: !st.ignored }
          renderCardState(entry)
          applyVisibilityFilter()
          toast(entry.state.ignored ? `已屏蔽 ${code}` : `已恢复 ${code}`, 'info')
        } catch (err) {
          toast(`操作失败：${err.message}`, 'err')
        }
      })
      actions.appendChild(ignBtn)
    }
  }

  function ensureToolbar(listEl) {
    if (toolbarEl || !listEl) return
    toolbarEl = document.createElement('div')
    toolbarEl.className = 'j115-toolbar'
    toolbarEl.innerHTML = `
      <div class="j115-toolbar-left">
        <span class="j115-brand">115-JAV</span>
        <span class="j115-stat">正在同步本页片库状态…</span>
      </div>
      <div class="j115-toolbar-right">
        <select class="j115-select" data-act="sort" title="对当前已加载影片排序">
          <option value="default">默认排序</option>
          <option value="reviews">💬 评论数 ↓</option>
          <option value="rating">⭐ 评分 ↓</option>
          <option value="date">📅 日期 ↓</option>
        </select>
        <button type="button" class="j115-btn" data-act="load-more" title="一键连续加载后续全部页面（单次最多25页，加载中可随时点击停止）">📑 一键全载</button>
        <button type="button" class="j115-btn" data-act="toggle-lib"></button>
        <button type="button" class="j115-btn" data-act="only-lib"></button>
        <button type="button" class="j115-btn" data-act="hide-played"></button>
        <button type="button" class="j115-btn" data-act="toggle-ign"></button>
        <button type="button" class="j115-btn" data-act="toggle-pager"></button>
        <button type="button" class="j115-btn" data-act="palette">🔍 速查</button>
        <button type="button" class="j115-btn gold" data-act="batch">⚡ 批量收割</button>
      </div>
    `
    listEl.parentNode.insertBefore(toolbarEl, listEl)

    const sortSel = toolbarEl.querySelector('[data-act="sort"]')
    sortSel.value = prefs.sortBy || 'default'
    sortSel.classList.toggle('active', sortSel.value !== 'default')
    sortSel.addEventListener('change', () => {
      savePrefs({ sortBy: sortSel.value })
      applyCardSort()
    })
    toolbarEl.querySelector('[data-act="load-more"]').addEventListener('click', () => {
      if (pagerLoading) {
        pagerAbort = true
        updateLoadMoreButton()
        return
      }
      loadAllPages(25)
    })
    updateLoadMoreButton()

    toolbarEl.querySelector('[data-act="toggle-lib"]').addEventListener('click', () => {
      savePrefs({ hideLibrary: !prefs.hideLibrary, onlyLibrary: false })
      applyVisibilityFilter()
    })
    toolbarEl.querySelector('[data-act="only-lib"]').addEventListener('click', () => {
      savePrefs({ onlyLibrary: !prefs.onlyLibrary, hideLibrary: false })
      applyVisibilityFilter()
    })
    toolbarEl.querySelector('[data-act="hide-played"]').addEventListener('click', () => {
      savePrefs({ hidePlayed: !prefs.hidePlayed })
      applyVisibilityFilter()
    })
    toolbarEl.querySelector('[data-act="toggle-ign"]').addEventListener('click', () => {
      savePrefs({ hideIgnored: !prefs.hideIgnored })
      applyVisibilityFilter()
    })
    toolbarEl.querySelector('[data-act="toggle-pager"]').addEventListener('click', () => {
      savePrefs({ autoPager: !prefs.autoPager })
      applyVisibilityFilter()
      if (prefs.autoPager) {
        initAutoPager()
        toast('已开启自动翻页瀑布流，滚到底部将自动加载下一页', 'ok')
      }
    })
    toolbarEl.querySelector('[data-act="palette"]').addEventListener('click', openQuickPalette)
    toolbarEl.querySelector('[data-act="batch"]').addEventListener('click', openBatchModal)
  }

  function openBatchModal() {
    const candidates = Array.from(cardRegistry.values()).filter(
      e => (!e.state || e.state.state === 'none') && !(e.state && e.state.ignored)
    )
    if (candidates.length === 0) {
      toast('本页没有可收割的未收录影片', 'info')
      return
    }
    const mask = document.createElement('div')
    mask.className = 'j115-modal-mask'
    mask.innerHTML = `
      <div class="j115-modal">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
          <strong style="font-size:15px;">⚡ 批量智能离线（待选 ${candidates.length} 部）</strong>
          <button type="button" class="j115-btn xs" data-close>关闭</button>
        </div>
        <div class="j115-modal-list">
          ${candidates
            .map(
              (c, idx) => `
            <label class="j115-modal-row" style="justify-content:flex-start;">
              <input type="checkbox" data-idx="${idx}" checked />
              <strong style="color:#fbbf24;min-width:96px;">${escapeHtml(c.code || c.id)}</strong>
              <span style="color:#d4d4d8;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(c.title)}</span>
            </label>`
            )
            .join('')}
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
          <div style="display:flex;gap:6px;">
            <button type="button" class="j115-btn xs" data-all="1">全选</button>
            <button type="button" class="j115-btn xs" data-all="0">全不选</button>
          </div>
          <button type="button" class="j115-btn gold" data-submit>开始批量推送</button>
        </div>
      </div>
    `
    document.body.appendChild(mask)
    const close = () => mask.remove()
    mask.querySelector('[data-close]').addEventListener('click', close)
    mask.addEventListener('click', e => {
      if (e.target === mask) close()
    })
    mask.querySelectorAll('[data-all]').forEach(btn => {
      btn.addEventListener('click', () => {
        const checked = btn.getAttribute('data-all') === '1'
        mask.querySelectorAll('input[type="checkbox"]').forEach(cb => (cb.checked = checked))
      })
    })
    const submitBtn = mask.querySelector('[data-submit]')
    submitBtn.addEventListener('click', async () => {
      const chosen = []
      mask.querySelectorAll('input[type="checkbox"]:checked').forEach(cb => {
        chosen.push(candidates[Number(cb.getAttribute('data-idx'))])
      })
      if (chosen.length === 0) return
      submitBtn.disabled = true
      let ok = 0, fail = 0
      for (let i = 0; i < chosen.length; i++) {
        const item = chosen[i]
        submitBtn.textContent = `推送中 ${i + 1}/${chosen.length}…`
        try {
          await submitBestOffline(item)
          item.state = { ...(item.state || {}), state: 'saving', download_percent: 0 }
          renderCardState(item)
          ok++
        } catch (_) {
          fail++
        }
        if (i + 1 < chosen.length) {
          await new Promise(r => setTimeout(r, 250))
        }
      }
      applyVisibilityFilter()
      refreshHud()
      toast(`批量推送完成：成功 ${ok} 部${fail ? `，失败 ${fail} 部` : ''}`, fail ? 'info' : 'ok')
      close()
    })
  }

  async function scanListCards(force = false) {
    const listEl = document.querySelector('.movie-list')
    if (!listEl) return
    ensureToolbar(listEl)
    const cards = Array.from(document.querySelectorAll('.movie-list .item'))
    const batch = []
    for (const card of cards) {
      const info = extractMovieFromCard(card)
      if (!info) continue
      const existing = cardRegistry.get(info.id)
      if (!force && existing && existing.card === card) continue
      const entry = {
        ...info,
        order: existing ? existing.order : nextCardOrder++,
        state: existing?.state || null
      }
      cardRegistry.set(info.id, entry)
      batch.push(entry)
    }
    applyCardSort()
    updateLoadMoreButton()
    const targetEntries = force ? Array.from(cardRegistry.values()) : batch
    if (targetEntries.length === 0) {
      applyVisibilityFilter()
      return
    }
    try {
      const chunkSize = 180
      for (let offset = 0; offset < targetEntries.length; offset += chunkSize) {
        const chunk = targetEntries.slice(offset, offset + chunkSize)
        const resp = await api('POST', '/api/bridge/states', {
          items: chunk.map(e => ({ id: e.id, code: e.code }))
        })
        const items = resp?.items || []
        items.forEach((st, idx) => {
          const entry = chunk[idx]
          if (!entry) return
          entry.state = st
          renderCardState(entry)
        })
      }
      applyVisibilityFilter()
      applyCardSort()
    } catch (err) {
      const statsEl = toolbarEl?.querySelector('.j115-stat')
      if (statsEl) statsEl.textContent = `连接 115-JAV 失败：${err.message}`
    }
  }

  // ---------- Auto Infinite Pager & Multi-Page Loader ----------
  let pagerInitialized = false
  let pagerLoading = false
  let pagerAbort = false
  let nextPageUrl = undefined
  let loadedExtraPages = 0
  let pagerBanner = null

  function findNextPageHref(doc) {
    const next = doc.querySelector('a.pagination-next[href], .pagination a[rel="next"]')
    return next ? new URL(next.getAttribute('href'), location.href).href : null
  }

  function ensureNextPageUrl() {
    if (nextPageUrl === undefined) {
      nextPageUrl = findNextPageHref(document)
    }
    return nextPageUrl
  }

  function updateLoadMoreButton() {
    const btn = toolbarEl?.querySelector('[data-act="load-more"]')
    if (!btn) return
    const next = ensureNextPageUrl()
    if (pagerLoading) {
      btn.disabled = pagerAbort
      btn.classList.add('danger')
      btn.textContent = pagerAbort
        ? `⏹ 正在停止(+${loadedExtraPages}页)…`
        : `⏹ 停止 (+${loadedExtraPages}页)`
      return
    }
    btn.classList.remove('danger')
    if (!next) {
      btn.disabled = true
      btn.textContent = loadedExtraPages > 0 ? `📑 已全载(+${loadedExtraPages}页)` : '📑 无更多页'
      return
    }
    btn.disabled = false
    btn.textContent = loadedExtraPages > 0 ? `📑 继续全载(已+${loadedExtraPages}页)` : '📑 一键全载'
  }

  async function fetchAndAppendNextPage() {
    const listEl = document.querySelector('.movie-list')
    const target = ensureNextPageUrl()
    if (!listEl || !target) return 0
    const resp = await fetch(target, { credentials: 'same-origin' })
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
    const html = await resp.text()
    const doc = new DOMParser().parseFromString(html, 'text/html')
    const newItems = Array.from(doc.querySelectorAll('.movie-list .item'))
    let added = 0
    for (const item of newItems) {
      const link = item.querySelector('a[href*="/v/"]')
      const match = link && link.getAttribute('href').match(/\/v\/([A-Za-z0-9_-]+)/)
      if (match && cardRegistry.has(match[1])) continue
      listEl.appendChild(document.importNode(item, true))
      added++
    }
    nextPageUrl = findNextPageHref(doc)
    loadedExtraPages++
    return added
  }

  async function loadAllPages(maxPages = 25) {
    if (pagerLoading) return
    if (!ensureNextPageUrl()) {
      toast('已经是最后一页了', 'info')
      updateLoadMoreButton()
      return
    }
    pagerLoading = true
    pagerAbort = false
    updateLoadMoreButton()
    let totalAdded = 0
    let pagesDone = 0
    try {
      for (let i = 0; i < maxPages; i++) {
        if (pagerAbort || !ensureNextPageUrl()) break
        updateLoadMoreButton()
        if (pagerBanner) pagerBanner.textContent = `正在一键加载第 ${loadedExtraPages + 1} 页…`
        totalAdded += await fetchAndAppendNextPage()
        pagesDone++
        updateLoadMoreButton()
        // Sync library states & sort progressively every 3 pages so cards appear live.
        if (pagesDone % 3 === 0) {
          await scanListCards(false)
        }
        if (!pagerAbort && i + 1 < maxPages && ensureNextPageUrl()) {
          const delay = 650 + Math.floor(Math.random() * 450)
          await new Promise(r => setTimeout(r, delay))
        }
      }
      await scanListCards(false)
      const reachedEnd = !ensureNextPageUrl()
      if (pagerBanner) {
        pagerBanner.textContent = reachedEnd
          ? `已全部加载完毕（共额外 +${loadedExtraPages} 页）`
          : `已累计额外加载 ${loadedExtraPages} 页`
      }
      if (pagerAbort) {
        toast(`已停止加载：本次加载 ${pagesDone} 页（+${totalAdded} 部）`, 'info')
      } else if (!reachedEnd) {
        toast(
          `已达单次安全上限 ${maxPages} 页（+${totalAdded} 部），如需更多可再点「继续全载」`,
          'ok'
        )
      } else {
        toast(
          `已全载完成：共 +${pagesDone} 页（+${totalAdded} 部）${prefs.sortBy !== 'default' ? '并已重排' : ''}`,
          'ok'
        )
      }
    } catch (err) {
      if (pagesDone > 0) await scanListCards(false)
      toast(`加载中断（已保留 +${pagesDone} 页）：${err.message}`, 'err')
      if (pagerBanner) pagerBanner.textContent = `加载下一页失败：${err.message}`
    } finally {
      pagerLoading = false
      pagerAbort = false
      updateLoadMoreButton()
    }
  }

  function initAutoPager() {
    if (pagerInitialized) return
    const listEl = document.querySelector('.movie-list')
    if (!listEl) return
    if (!ensureNextPageUrl()) return
    pagerInitialized = true

    pagerBanner = document.createElement('div')
    pagerBanner.className = 'j115-pager-banner'
    pagerBanner.textContent = '115-JAV 自动翻页已就绪'
    listEl.parentNode.insertBefore(pagerBanner, listEl.nextSibling)

    const observer = new IntersectionObserver(
      async entries => {
        if (!prefs.autoPager || pagerLoading || !ensureNextPageUrl()) return
        if (!entries.some(e => e.isIntersecting)) return
        pagerLoading = true
        updateLoadMoreButton()
        pagerBanner.textContent = '正在加载下一页…'
        try {
          const added = await fetchAndAppendNextPage()
          pagerBanner.textContent = nextPageUrl ? `已自动加载 +${added} 部` : '已到达最后一页'
          await scanListCards(false)
        } catch (err) {
          pagerBanner.textContent = `自动翻页失败：${err.message}`
        } finally {
          pagerLoading = false
          updateLoadMoreButton()
        }
      },
      { rootMargin: '280px' }
    )
    observer.observe(pagerBanner)
  }

  // ---------- Movie Detail Enhancement ----------
  function extractDetailInfo() {
    const m = location.pathname.match(/^\/v\/([A-Za-z0-9_-]+)/)
    if (!m) return null
    const id = m[1]
    let code = ''
    const firstVal = document.querySelector('.video-meta-panel .panel-block.first-block .value')
    if (firstVal) code = firstVal.textContent.trim().replace(/\s+/g, '')
    if (!code) {
      const h2 = document.querySelector('h2.title strong')
      if (h2) code = h2.textContent.trim()
    }
    const uncensored = /無碼|无码|FC2/i.test(document.body.innerText.slice(0, 2000))
    return { id, code, uncensored }
  }

  function extractRowLink(row) {
    const anchor = row.querySelector('a[href^="magnet:"], a[href^="ed2k://"]')
    if (anchor) return { href: anchor.getAttribute('href') || '', anchor }
    const copyEl = row.querySelector('[data-clipboard-text^="magnet:"], [data-clipboard-text^="ed2k://"]')
    if (copyEl) return { href: copyEl.getAttribute('data-clipboard-text') || '', anchor: copyEl }
    return null
  }

  const DEFAULT_PRIORITY = ['sub', 'hd', 'ltx', 'uncensored', 'restored']
  const PRIORITY_LABELS = {
    ltx: '✨ LTX 破解',
    sub: '中文字幕',
    hd: '4K / 高清',
    uncensored: '无码 / 破解',
    restored: 'AI 超分修复'
  }
  const PRIORITY_SHORT = {
    ltx: 'LTX',
    sub: '中字',
    hd: '4K/高清',
    uncensored: '无码',
    restored: 'AI修复'
  }
  const PRIORITY_PRESETS = [
    { label: '✨ LTX优先', order: ['ltx', 'sub', 'hd', 'uncensored', 'restored'] },
    { label: '中字优先', order: ['sub', 'hd', 'ltx', 'uncensored', 'restored'] },
    { label: '无码优先', order: ['ltx', 'uncensored', 'sub', 'hd', 'restored'] }
  ]
  const RANK_WEIGHTS = [140, 75, 42, 22, 10]
  let currentDetailCtx = null
  let magnetSortMode = 'smart' // smart | raw

  function parsePriorityOrder(raw) {
    const s = String(raw || '').trim().toLowerCase()
    if (!s || s === 'hd_sub') return ['sub', 'hd', 'ltx', 'uncensored', 'restored']
    if (s === 'ltx') return ['ltx', 'sub', 'hd', 'uncensored', 'restored']
    if (s === 'uncensored') return ['ltx', 'uncensored', 'sub', 'hd', 'restored']
    if (s === 'restored') return ['ltx', 'restored', 'sub', 'hd', 'uncensored']
    const valid = new Set(DEFAULT_PRIORITY)
    const seen = new Set()
    const out = []
    for (const part of s.split(',')) {
      const k = part.trim()
      if (valid.has(k) && !seen.has(k)) {
        seen.add(k)
        out.push(k)
      }
    }
    for (const fallback of DEFAULT_PRIORITY) {
      if (!seen.has(fallback)) {
        seen.add(fallback)
        out.push(fallback)
      }
    }
    return out
  }

  function formatPrioritySummary(raw) {
    return parsePriorityOrder(raw).map(k => PRIORITY_SHORT[k] || k).join(' > ')
  }

  function updateMagnetPriority(nextOrder) {
    const normalized = parsePriorityOrder(nextOrder.join(',')).join(',')
    savePrefs({ magnetPref: normalized })
    api('PUT', '/api/bridge/preferences', { magnet_prefer: normalized }).catch(() => {})
    if (currentDetailCtx) {
      enhanceMagnets(currentDetailCtx)
    }
    renderHud()
    toast(`已同步排序：${formatPrioritySummary(normalized)}`, 'ok')
  }

  const NON_CODE_PREFIXES = new Set([
    'CD', 'PT', 'HD', 'SD', 'MP', 'H', 'X', 'HEVC', 'AVC', 'AV', 'LTX', 'UTF', 'FPS', 'HDR'
  ])

  function isLtxName(name) {
    const cleaned = String(name || '').replace(/(^|[^a-z0-9])ltx-\d{2,}($|[^a-z0-9])/gi, ' ')
    return /(^|[^a-z0-9])(ltx(2(\.\d)?)?|jasna)($|[^a-z0-9])/i.test(cleaned)
  }

  function canonicalCode(raw) {
    const s = String(raw || '').trim().toUpperCase()
    if (!s) return ''
    if (s.startsWith('FC2')) {
      const digits = s.slice(3).replace(/\D+/g, '').replace(/^0+/, '')
      return digits ? `FC2-${digits}` : ''
    }
    const idx = s.indexOf('-')
    if (idx < 0) return s
    const prefix = s.slice(0, idx)
    const num = s.slice(idx + 1).replace(/^0+/, '') || '0'
    return `${prefix}-${num}`
  }

  function isCodeMismatch(name, expectedCode) {
    const want = canonicalCode(expectedCode)
    if (!want) return false
    const re = /(?:^|[^a-z0-9])(fc2[-_ ]?ppv[-_ ]?\d{5,7}|[a-z]{2,6}-\d{2,5})(?:$|[^a-z0-9])/gi
    let match
    let foundAny = false
    while ((match = re.exec(String(name || ''))) !== null) {
      const raw = match[1].toUpperCase()
      const prefix = raw.split('-')[0]
      if (NON_CODE_PREFIXES.has(prefix)) continue
      foundAny = true
      if (canonicalCode(raw) === want) return false
    }
    return foundAny
  }

  function scoreMagnetRow(row, href, text, expectedCode) {
    const isEd2k = /^ed2k:\/\//i.test(href)
    const hexMatch = href.match(/btih:([0-9a-fA-F]{40})/)
    const titleEl = row.querySelector('.magnet-name .name, .name')
    const nameText = (titleEl?.textContent || text || '').trim()
    const isMismatch = isCodeMismatch(nameText, expectedCode)
    const tagText = Array.from(row.querySelectorAll('.tag, .tags span'))
      .map(el => (el.textContent || '').trim())
      .join(' ')
    const hasOfficialSub = /字幕|sub/i.test(tagText)
    const hasOfficialHD = /高清|\bhd\b/i.test(tagText)
    const hasNameSub = /中字|字幕|-c\b|-ch\b|-uc\b|cnsub/i.test(text)
    const has4K = /4k|2160p/i.test(text)
    const hasHD = hasOfficialHD || has4K || /高清|1080p|\bhd\b|fhd/i.test(text)
    const hasLtx = isLtxName(nameText) || isLtxName(text)
    const hasRestored = /restored|prob4|chf3|iris\d|apo\d|ai修复|ai修復|去码/i.test(text)
    const hasUncensored =
      hasLtx || /破解|無碼|无码|-uc\b|-u\b|leaked|流出|(?:^|[^a-z0-9])wm(?:$|[^a-z0-9])/i.test(text)

    let score = 0
    const reasons = []

    if (isMismatch) {
      score = -1000
      reasons.push('疑似串番')
    } else {
      const order = parsePriorityOrder(prefs.magnetPref)
      order.forEach((key, idx) => {
        const w = RANK_WEIGHTS[idx] || 10
        if (key === 'ltx') {
          if (hasLtx) {
            score += w
            reasons.push('LTX')
          }
        } else if (key === 'sub') {
          if (hasOfficialSub) {
            score += w
            reasons.push('中字')
          } else if (hasNameSub) {
            score += Math.floor((w * 85) / 100)
            reasons.push('中字')
          }
        } else if (key === 'hd') {
          if (has4K) {
            score += w
            reasons.push('4K')
          } else if (hasOfficialHD || hasHD) {
            score += Math.floor((w * 80) / 100)
            reasons.push('高清')
          }
        } else if (key === 'uncensored') {
          if (hasUncensored) {
            score += w
            if (!hasLtx) reasons.push('无码')
          }
        } else if (key === 'restored') {
          if (!hasLtx && hasRestored) {
            score += w
            reasons.push('AI修复')
          }
        }
      })
    }

    let sizeGB = 0
    let sizeLabel = ''
    const sizeMatch = text.match(/([\d.]+)\s*(TB|GB|MB|KB)/i)
    if (sizeMatch) {
      const val = Number(sizeMatch[1]) || 0
      const unit = sizeMatch[2].toUpperCase()
      if (unit === 'TB') sizeGB = val * 1024
      else if (unit === 'GB') sizeGB = val
      else if (unit === 'MB') sizeGB = val / 1024
      else if (unit === 'KB') sizeGB = val / (1024 * 1024)
      sizeLabel = `${sizeMatch[1]}${unit}`
    }
    if (!isMismatch) {
      if (sizeGB >= 3 && sizeGB <= 14) score += 30
      else if (sizeGB > 14 && sizeGB <= 22) score += 15
      else if (sizeGB >= 2 && sizeGB < 3) score += 10
      else if (sizeGB >= 1 && sizeGB < 2) score -= 15
      else if (sizeGB > 0 && sizeGB < 1) score -= 65
      else if (sizeGB > 22 && sizeGB <= 30) score -= 15
      else if (sizeGB > 30) score -= 45

      const fileMatch = text.match(/(\d+)\s*(?:個文件|个文件|files?)/i)
      if (fileMatch) {
        const n = Number(fileMatch[1]) || 0
        if (n >= 1 && n <= 3) score += 15
        else if (n >= 4 && n <= 6) score += 5
        else if (n >= 7 && n <= 10) score -= 15
        else if (n >= 11 && n <= 20) score -= 40
        else if (n > 20) score -= 75
      } else {
        score += 15
      }
      if (/合集|打包|預告|预告|sample|promo/i.test(text)) score -= 50
    }

    const summary = [...reasons.slice(0, 2), sizeLabel].filter(Boolean).join('·')
    return {
      row,
      href,
      hash: hexMatch && !isEd2k ? hexMatch[1].toLowerCase() : '',
      isEd2k,
      isLtx: hasLtx,
      isMismatch,
      score,
      sizeGB,
      sizeLabel,
      summary
    }
  }

  async function pickBestMagnetFromDetailUrl(detailUrl, expectedCode) {
    if (!detailUrl) return null
    const resp = await fetch(detailUrl, { credentials: 'same-origin' })
    if (!resp.ok) return null
    const html = await resp.text()
    const doc = new DOMParser().parseFromString(html, 'text/html')
    const rows = Array.from(doc.querySelectorAll('#magnets-content .item'))
    const scored = []
    for (const row of rows) {
      const found = extractRowLink(row)
      if (!found || !found.href) continue
      const href = found.href.trim()
      const isEd2k = /^ed2k:\/\//i.test(href)
      const hexMatch = href.match(/btih:([0-9a-fA-F]{40})/)
      const b32Match = href.match(/btih:([A-Za-z2-7]{32})/)
      if (!isEd2k && !hexMatch && !b32Match) continue
      scored.push(scoreMagnetRow(row, href, row.textContent || '', expectedCode))
    }
    const valid = scored.filter(item => !item.isMismatch)
    if (!valid.length) return null
    valid.sort((a, b) => b.score - a.score || b.sizeGB - a.sizeGB)
    return valid[0]
  }

  async function submitBestOffline(entry, onStage) {
    let best = null
    if (entry.href) {
      try {
        best = await pickBestMagnetFromDetailUrl(entry.href, entry.code)
      } catch (_) {
        best = null
      }
    }
    if (onStage) onStage('推送中…')
    const payload = { javdb_id: entry.id, code: entry.code }
    if (best) {
      if (best.hash) payload.hash = best.hash
      else payload.url = best.href
    }
    await api('POST', '/api/bridge/offline', payload)
    return best
  }

  async function submitBestUpgrade(entry, onStage) {
    let best = null
    if (entry.href) {
      try {
        best = await pickBestMagnetFromDetailUrl(entry.href, entry.code)
      } catch (_) {
        best = null
      }
    }
    if (onStage) onStage('洗版中…')
    const payload = {
      javdb_id: entry.id,
      code: entry.code,
      note: best?.summary ? `JavDB 推最佳 (${best.summary})` : 'JavDB 一键洗版'
    }
    if (best) {
      if (best.hash) payload.hash = best.hash
      else payload.url = best.href
    }
    await api('POST', '/api/bridge/upgrade', payload)
    return best
  }

  function enhanceMagnets(detail) {
    currentDetailCtx = detail
    const container = document.querySelector('#magnets-content')
    const rows = Array.from(document.querySelectorAll('#magnets-content .item'))
    const scored = []
    rows.forEach((row, idx) => {
      if (row.dataset.j115OrigIdx === undefined) {
        row.dataset.j115OrigIdx = String(idx)
      }
      const found = extractRowLink(row)
      if (!found || !found.href) return
      const href = found.href.trim()
      const isEd2k = /^ed2k:\/\//i.test(href)
      const hexMatch = href.match(/btih:([0-9a-fA-F]{40})/)
      const b32Match = href.match(/btih:([A-Za-z2-7]{32})/)
      if (!isEd2k && !hexMatch && !b32Match) return
      const text = row.textContent || ''
      const item = scoreMagnetRow(row, href, text, detail.code)
      item.origIdx = Number(row.dataset.j115OrigIdx || idx)
      scored.push(item)

      if (row.dataset.j115Bound) return
      row.dataset.j115Bound = '1'

      const nameArea = row.querySelector('.magnet-name, .name') || found.anchor
      const tags = []
      if (item.isMismatch) {
        row.classList.add('j115-magnet-mismatch')
        tags.push('<span class="j115-magnet-tag mismatch">⚠️ 疑似串番</span>')
      }
      if (item.isLtx) tags.push('<span class="j115-magnet-tag ltx">✨ LTX</span>')
      else if (/破解|無碼破解|无码破解|-uc\b|leaked/i.test(text)) tags.push('<span class="j115-magnet-tag uc">破解</span>')
      if (/中字|字幕|-c\b|-ch\b|-uc\b/i.test(text)) tags.push('<span class="j115-magnet-tag zh">中字</span>')
      if (/4k|2160p/i.test(text)) tags.push('<span class="j115-magnet-tag hd">4K</span>')
      if (tags.length) {
        const holder = document.createElement('span')
        holder.innerHTML = tags.join('')
        nameArea.appendChild(holder)
      }

      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'j115-btn xs blue j115-magnet-btn'
      btn.textContent = isEd2k ? '⬇ ED2K 推到 115' : '⬇ 推到 115'
      btn.addEventListener('click', async e => {
        e.preventDefault()
        e.stopPropagation()
        btn.disabled = true
        btn.textContent = '推送中…'
        try {
          const payload = { javdb_id: detail.id, code: detail.code }
          if (hexMatch && !isEd2k) payload.hash = hexMatch[1].toLowerCase()
          else payload.url = href
          await api('POST', '/api/bridge/offline', payload)
          btn.className = 'j115-btn xs primary j115-magnet-btn'
          btn.textContent = '✓ 已推 115'
          toast(`${detail.code} ${isEd2k ? 'ED2K 链接' : '指定磁力'}已推送到 115 离线`, 'ok')
          refreshHud()
        } catch (err) {
          toast(`推送失败：${err.message}`, 'err')
          btn.disabled = false
          btn.textContent = isEd2k ? '⬇ ED2K 推到 115' : '⬇ 推到 115'
        }
      })
      const target = row.querySelector('.buttons, .magnet-links') || found.anchor.parentElement
      target.appendChild(btn)
    })

    if (!scored.length) return null
    for (const item of scored) {
      item.row.classList.remove('j115-magnet-best')
      item.row.querySelectorAll('.j115-best-badge').forEach(el => el.remove())
    }

    const sorted = [...scored].sort((a, b) => b.score - a.score || b.sizeGB - a.sizeGB || a.origIdx - b.origIdx)
    const best = sorted.find(item => !item.isMismatch) || null

    if (container) {
      let sortbar = document.querySelector('.j115-magnet-sortbar')
      if (!sortbar) {
        sortbar = document.createElement('div')
        sortbar.className = 'j115-magnet-sortbar'
        container.parentNode.insertBefore(sortbar, container)
      }
      const summary = formatPrioritySummary(prefs.magnetPref)
      sortbar.innerHTML = `
        <span>⚡ ${magnetSortMode === 'smart' ? `已按「<strong>${escapeHtml(summary)}</strong>」智能重排` : '当前显示 JavDB 原始顺序'}</span>
        <span style="display:flex;gap:6px;align-items:center;">
          <button type="button" class="j115-btn xs" data-toggle-sort>${magnetSortMode === 'smart' ? '恢复原序' : '智能重排'}</button>
          <button type="button" class="j115-btn xs gold" data-open-prio>⚙️ 调整顺序</button>
        </span>
      `
      sortbar.querySelector('[data-toggle-sort]').addEventListener('click', () => {
        magnetSortMode = magnetSortMode === 'smart' ? 'raw' : 'smart'
        enhanceMagnets(detail)
      })
      sortbar.querySelector('[data-open-prio]').addEventListener('click', () => {
        hudTab = 'settings'
        hudOpen = true
        renderHud()
      })

      const displayList =
        magnetSortMode === 'smart'
          ? sorted
          : [...scored].sort((a, b) => a.origIdx - b.origIdx)
      for (const item of displayList) {
        if (item.row.parentNode === container) {
          container.appendChild(item.row)
        }
      }
    }

    let validRank = 0
    for (const item of sorted) {
      if (item.isMismatch) continue
      validRank++
      if (validRank === 1) {
        item.row.classList.add('j115-magnet-best')
        const badgeTarget = item.row.querySelector('.magnet-name, .name') || item.row
        const badge = document.createElement('span')
        badge.className = 'j115-magnet-tag best j115-best-badge'
        badge.textContent = '🏆 #1 推荐推 115'
        badgeTarget.insertBefore(badge, badgeTarget.firstChild)
      } else if (validRank <= 3 && magnetSortMode === 'smart') {
        const badgeTarget = item.row.querySelector('.magnet-name, .name') || item.row
        const badge = document.createElement('span')
        badge.className = 'j115-magnet-tag rank j115-best-badge'
        badge.textContent = `#${validRank}`
        badgeTarget.insertBefore(badge, badgeTarget.firstChild)
      }
    }
    return best
  }

  async function initDetailPage() {
    const detail = extractDetailInfo()
    if (!detail) return
    const anchor = document.querySelector('.video-meta-panel') || document.querySelector('.movie-panel-info')
    if (!anchor) return

    const panel = document.createElement('div')
    panel.className = 'j115-detail-panel'
    panel.innerHTML = `
      <div class="j115-detail-head">
        <div class="j115-detail-title">
          <span class="j115-brand">115-JAV</span>
          <span data-status>正在查询 ${escapeHtml(detail.code || detail.id)} 状态…</span>
        </div>
        <div class="j115-detail-actions" data-actions></div>
      </div>
      <div class="j115-detail-meta" data-meta>
        <span data-sub-info>外挂字幕：待检测</span>
        <button type="button" class="j115-btn xs" data-check-sub>🔍 查外挂字幕</button>
        <button type="button" class="j115-btn xs" data-load-bus>🧲 补全 JavBus 磁力</button>
        <button type="button" class="j115-btn xs" data-palette>🔍 Alt+K 速查片库</button>
      </div>
      <div class="j115-sub-list" data-sub-list style="display:none;"></div>
    `
    anchor.parentNode.insertBefore(panel, anchor.nextSibling)
    panel.querySelector('[data-palette]').addEventListener('click', openQuickPalette)
    let bestMagnet = enhanceMagnets(detail)

    let state = { state: 'none' }
    let lastSubItems = []

    function renderSubList() {
      const subListEl = panel.querySelector('[data-sub-list]')
      if (!lastSubItems.length) {
        subListEl.style.display = 'none'
        return
      }
      subListEl.style.display = 'flex'
      subListEl.innerHTML = ''
      for (const s of lastSubItems.slice(0, 6)) {
        const row = document.createElement('div')
        row.className = 'j115-sub-item'
        const dlUrl = `${serverUrl}/api/bridge/subtitles/download?token=${encodeURIComponent(bridgeToken)}&code=${encodeURIComponent(detail.code)}&index=${s.index}&uncensored=${detail.uncensored ? '1' : '0'}`
        row.innerHTML = `
          <div class="j115-sub-item-info" title="${escapeHtml(s.name)}">
            <span>${escapeHtml(s.name)}</span>
            <span style="color:#a1a1aa;margin-left:6px;">${escapeHtml(s.source)} · ${escapeHtml(s.language || s.format)}</span>
          </div>
          <div class="j115-sub-item-acts">
            <a class="j115-btn xs" href="${dlUrl}" target="_blank" rel="noopener">⬇ 下载</a>
          </div>
        `
        if (state.state === 'library' && state.library_id) {
          const attachBtn = document.createElement('button')
          attachBtn.type = 'button'
          attachBtn.className = 'j115-btn xs primary'
          attachBtn.textContent = '📎 挂载到片库'
          attachBtn.addEventListener('click', async () => {
            attachBtn.disabled = true
            attachBtn.textContent = '挂载中…'
            try {
              await api('POST', `/api/bridge/movies/${state.library_id}/subtitles/attach`, { index: s.index })
              attachBtn.textContent = '✓ 已挂载'
              toast('字幕已保存并挂载到片库（网页与 Infuse 均可加载）', 'ok')
            } catch (err) {
              toast(`挂载失败：${err.message}`, 'err')
              attachBtn.disabled = false
              attachBtn.textContent = '📎 挂载到片库'
            }
          })
          row.querySelector('.j115-sub-item-acts').appendChild(attachBtn)
        }
        subListEl.appendChild(row)
      }
    }

    function renderDetailControls() {
      const statusEl = panel.querySelector('[data-status]')
      const actionsEl = panel.querySelector('[data-actions]')
      actionsEl.innerHTML = ''

      if (state.state === 'library') {
        const versionInfo = formatLibraryVersionSummary(state)
        const extra = [
          versionInfo ? `本地：${versionInfo}` : '',
          state.played ? '已看完' : state.progress > 0.02 ? `看到 ${Math.round(state.progress * 100)}%` : ''
        ]
          .filter(Boolean)
          .join(' · ')
        const upgradingBadge = state.upgrading ? ' <span class="j115-badge upgrading">🔄 洗版中</span>' : ''
        statusEl.innerHTML = `<span class="j115-badge lib">已在 115 片库</span>${upgradingBadge}${extra ? ` <span style="font-size:12px;color:#d4d4d8;">${extra}</span>` : ''}`
        if (!serverLite && state.library_id) {
          actionsEl.insertAdjacentHTML(
            'beforeend',
            `<a class="j115-btn primary" href="${serverUrl}/play/${state.library_id}" target="_blank" rel="noopener">▶ 网页播放</a>`
          )
        }
        if (state.library_id) {
          const extBtn = document.createElement('button')
          extBtn.type = 'button'
          extBtn.className = 'j115-btn blue'
          extBtn.textContent = `📺 ${playerLabels[prefs.externalPlayer] || '本机播放'}`
          extBtn.addEventListener('click', () => launchExternalPlayer(state.library_id, detail.code))
          actionsEl.appendChild(extBtn)

          const upBtn = document.createElement('button')
          upBtn.type = 'button'
          upBtn.className = state.upgrading ? 'j115-btn' : 'j115-btn gold'
          upBtn.disabled = !!state.upgrading
          upBtn.title = state.upgrading
            ? '新版本整理入库后将自动回收旧版到 115 回收站'
            : '推送当前页最佳资源洗版，新版整理入库后自动把旧版移入 115 回收站'
          upBtn.textContent = state.upgrading
            ? '🔄 洗版进行中'
            : bestMagnet?.summary
              ? `🔄 洗版推最佳 (${bestMagnet.summary})`
              : '🔄 洗版推最佳'
          upBtn.addEventListener('click', async () => {
            upBtn.disabled = true
            upBtn.textContent = '提交洗版中…'
            try {
              const payload = {
                javdb_id: detail.id,
                code: detail.code,
                note: bestMagnet?.summary ? `详情页推最佳 (${bestMagnet.summary})` : '详情页一键洗版'
              }
              if (bestMagnet) {
                if (bestMagnet.hash) payload.hash = bestMagnet.hash
                else payload.url = bestMagnet.href
              }
              await api('POST', '/api/bridge/upgrade', payload)
              state = { ...state, upgrading: true }
              renderDetailControls()
              toast(`${detail.code} 洗版已提交，新版入库后将自动把旧版移入 115 回收站`, 'ok')
              refreshHud()
            } catch (err) {
              toast(`洗版失败：${err.message}`, 'err')
              upBtn.disabled = false
              upBtn.textContent = bestMagnet?.summary ? `🔄 洗版推最佳 (${bestMagnet.summary})` : '🔄 洗版推最佳'
            }
          })
          actionsEl.appendChild(upBtn)

          const colBtn = document.createElement('button')
          colBtn.type = 'button'
          colBtn.className = 'j115-btn'
          colBtn.textContent = '📁 收藏夹'
          colBtn.addEventListener('click', () => openCollectionModal(state.library_id, detail.code))
          actionsEl.appendChild(colBtn)

          const playedBtn = document.createElement('button')
          playedBtn.type = 'button'
          playedBtn.className = state.played ? 'j115-btn active' : 'j115-btn'
          playedBtn.textContent = state.played ? '✓ 已看完' : '○ 标为已看'
          playedBtn.addEventListener('click', async () => {
            playedBtn.disabled = true
            try {
              await api('PUT', `/api/bridge/movies/${state.library_id}/played`, { played: !state.played })
              state = { ...state, played: !state.played }
              renderDetailControls()
              toast(`已同步标记为${state.played ? '已看' : '未看'}`, 'ok')
            } catch (err) {
              toast(`操作失败：${err.message}`, 'err')
              playedBtn.disabled = false
            }
          })
          actionsEl.appendChild(playedBtn)

          actionsEl.insertAdjacentHTML(
            'beforeend',
            `<a class="j115-btn" href="${serverUrl}/movie/${state.library_id}" target="_blank" rel="noopener">详情页</a>`
          )
        }
      } else if (state.state === 'saving') {
        statusEl.innerHTML = `<span class="j115-badge saving">115 离线下载中 ${state.download_percent || 0}%</span>`
        if (state.offline_id) {
          const nextBtn = document.createElement('button')
          nextBtn.type = 'button'
          nextBtn.className = 'j115-btn gold'
          nextBtn.textContent = '换下一条磁力'
          nextBtn.addEventListener('click', async () => {
            nextBtn.disabled = true
            try {
              await api('POST', `/api/bridge/offline/${state.offline_id}/next`)
              toast('已切换下一条候选磁力', 'ok')
              refreshHud()
            } catch (err) {
              toast(`切换失败：${err.message}`, 'err')
              nextBtn.disabled = false
            }
          })
          actionsEl.appendChild(nextBtn)
        }
      } else if (state.state === 'processing') {
        statusEl.innerHTML = '<span class="j115-badge saving">下载完成，正在整理入库…</span>'
      } else {
        statusEl.innerHTML = state.ignored
          ? '<span class="j115-badge ignored">已屏蔽</span>'
          : '<span style="color:#d4d4d8;">未入库</span>'
        if (bestMagnet) {
          const bestBtn = document.createElement('button')
          bestBtn.type = 'button'
          bestBtn.className = 'j115-btn gold'
          bestBtn.textContent = bestMagnet.summary
            ? `⚡ 推最佳 (${bestMagnet.summary})`
            : '⚡ 一键推最佳资源'
          bestBtn.addEventListener('click', async () => {
            bestBtn.disabled = true
            bestBtn.textContent = '推送中…'
            try {
              const payload = { javdb_id: detail.id, code: detail.code }
              if (bestMagnet.hash) payload.hash = bestMagnet.hash
              else payload.url = bestMagnet.href
              await api('POST', '/api/bridge/offline', payload)
              state = { ...state, state: 'saving', download_percent: 0 }
              renderDetailControls()
              toast(`${detail.code} 已推送最佳推荐资源到 115 离线`, 'ok')
              refreshHud()
            } catch (err) {
              toast(`推送失败：${err.message}`, 'err')
              bestBtn.disabled = false
              bestBtn.textContent = bestMagnet.summary
                ? `⚡ 推最佳 (${bestMagnet.summary})`
                : '⚡ 一键推最佳资源'
            }
          })
          actionsEl.appendChild(bestBtn)
        }
        const dlBtn = document.createElement('button')
        dlBtn.type = 'button'
        dlBtn.className = 'j115-btn blue'
        dlBtn.textContent = '⬇ 115 智能离线'
        dlBtn.addEventListener('click', async () => {
          dlBtn.disabled = true
          dlBtn.textContent = '提交中…'
          try {
            await api('POST', '/api/bridge/offline', { javdb_id: detail.id, code: detail.code })
            state = { ...state, state: 'saving', download_percent: 0 }
            renderDetailControls()
            toast(`${detail.code} 已提交 115 智能离线`, 'ok')
            refreshHud()
          } catch (err) {
            toast(`离线失败：${err.message}`, 'err')
            dlBtn.disabled = false
            dlBtn.textContent = '⬇ 115 智能离线'
          }
        })
        actionsEl.appendChild(dlBtn)
      }

      if (state.state !== 'library') {
        const subBtn = document.createElement('button')
        subBtn.type = 'button'
        subBtn.className = state.subscribed ? 'j115-btn active' : 'j115-btn'
        subBtn.textContent = state.subscribed ? '✓ 已订阅影片' : '★ 订阅追更'
        subBtn.addEventListener('click', async () => {
          subBtn.disabled = true
          try {
            if (state.subscribed && state.subscription_id) {
              await api('DELETE', `/api/bridge/subscriptions/${state.subscription_id}`)
              state = { ...state, subscribed: false, subscription_id: 0 }
              toast('已取消影片订阅', 'info')
            } else {
              const sub = await api('POST', '/api/bridge/subscriptions', { kind: 'movie', target_id: detail.id })
              state = { ...state, subscribed: true, subscription_id: sub.id }
              toast('已加入影片追更订阅', 'ok')
            }
            renderDetailControls()
          } catch (err) {
            toast(`操作失败：${err.message}`, 'err')
            subBtn.disabled = false
          }
        })
        actionsEl.appendChild(subBtn)

        if (detail.code) {
          const ignBtn = document.createElement('button')
          ignBtn.type = 'button'
          ignBtn.className = 'j115-btn'
          ignBtn.textContent = state.ignored ? '恢复显示' : '× 屏蔽此片'
          ignBtn.addEventListener('click', async () => {
            try {
              await api('POST', '/api/bridge/ignored', { code: detail.code, ignored: !state.ignored })
              state = { ...state, ignored: !state.ignored }
              renderDetailControls()
              toast(state.ignored ? `已屏蔽 ${detail.code}` : `已恢复 ${detail.code}`, 'info')
            } catch (err) {
              toast(`操作失败：${err.message}`, 'err')
            }
          })
          actionsEl.appendChild(ignBtn)
        }
      }
      renderSubList()
    }

    // Hook native JavDB "想看" button to auto-subscribe if enabled.
    document.addEventListener('click', async e => {
      if (!prefs.syncWant || state.state === 'library' || state.subscribed) return
      const target = e.target.closest('a, button')
      if (!target) return
      const txt = (target.textContent || '').trim()
      if (/^想看/.test(txt) && !target.closest('.j115-detail-panel')) {
        try {
          const sub = await api('POST', '/api/bridge/subscriptions', { kind: 'movie', target_id: detail.id })
          state = { ...state, subscribed: true, subscription_id: sub.id }
          renderDetailControls()
          toast(`已随「想看」自动加入 115-JAV 追更订阅`, 'ok')
        } catch (_) {
          // Ignore silently if already subscribed or network busy.
        }
      }
    })

    try {
      const resp = await api('POST', '/api/bridge/states', { items: [{ id: detail.id, code: detail.code }] })
      state = resp?.items?.[0] || state
      renderDetailControls()
    } catch (err) {
      panel.querySelector('[data-status]').textContent = `连接失败：${err.message}`
    }

    const checkSubBtn = panel.querySelector('[data-check-sub]')
    const subInfoEl = panel.querySelector('[data-sub-info]')
    async function runSubCheck() {
      if (!detail.code) return
      checkSubBtn.disabled = true
      subInfoEl.textContent = '外挂字幕：正在检索迅雷 / SubtitleCat…'
      try {
        const res = await api(
          'GET',
          `/api/bridge/subtitles?code=${encodeURIComponent(detail.code)}&uncensored=${detail.uncensored ? '1' : '0'}`
        )
        lastSubItems = res.items || []
        if (res.count > 0) {
          subInfoEl.innerHTML = `外挂字幕：<b style="color:#34d399;">找到 ${res.count} 份可用字幕</b>（支持直接下载或挂载到片库）`
        } else {
          subInfoEl.textContent = '外挂字幕：暂未搜到在线外挂字幕'
        }
        renderSubList()
      } catch (err) {
        subInfoEl.textContent = `外挂字幕查询失败：${err.message}`
      } finally {
        checkSubBtn.disabled = false
      }
    }
    checkSubBtn.addEventListener('click', runSubCheck)
    if (prefs.autoSubCheck) runSubCheck()

    const busBtn = panel.querySelector('[data-load-bus]')
    busBtn.addEventListener('click', async () => {
      busBtn.disabled = true
      busBtn.textContent = '正在抓取 JavBus…'
      try {
        const magnets = await api('GET', `/api/bridge/magnets/${encodeURIComponent(detail.id)}`)
        const existingHashes = new Set(
          Array.from(document.querySelectorAll('#magnets-content a[href^="magnet:"]'))
            .map(a => (a.getAttribute('href') || '').match(/btih:([0-9a-fA-F]{40})/)?.[1]?.toLowerCase())
            .filter(Boolean)
        )
        const extras = (magnets || []).filter(m => m.hash && !existingHashes.has(m.hash.toLowerCase()))
        if (extras.length === 0) {
          toast('没有发现 JavDB 之外的新磁力', 'info')
          busBtn.textContent = '🧲 已全部覆盖'
          return
        }
        const container = document.querySelector('#magnets-content')
        if (container) {
          for (const m of extras) {
            const row = document.createElement('div')
            row.className = 'item columns is-desktop'
            row.style.cssText = 'padding:8px 12px;border-left:3px solid #8b5cf6;background:rgba(139,92,246,0.06);margin-top:4px;'
            row.innerHTML = `
              <div class="magnet-name column is-four-fifths">
                <a href="${escapeHtml(m.uri || 'magnet:?xt=urn:btih:' + m.hash)}">
                  <span class="name">${escapeHtml(m.name || m.hash)}</span>
                  <span class="j115-magnet-tag bus">${escapeHtml(m.source || 'JavBus')}</span>
                  ${m.has_subtitle ? '<span class="j115-magnet-tag zh">中字</span>' : ''}
                  ${m.is_hd ? '<span class="j115-magnet-tag hd">HD</span>' : ''}
                  <span class="meta" style="margin-left:8px;color:#888;">${escapeHtml(formatSize(m.size))} ${escapeHtml(m.published_at || '')}</span>
                </a>
              </div>
              <div class="buttons column"></div>
            `
            container.appendChild(row)
          }
          bestMagnet = enhanceMagnets(detail)
          renderDetailControls()
        }
        toast(`已补全 ${extras.length} 条额外磁力`, 'ok')
        busBtn.textContent = `🧲 已补全 +${extras.length}`
      } catch (err) {
        toast(`补全磁力失败：${err.message}`, 'err')
        busBtn.disabled = false
        busBtn.textContent = '🧲 补全 JavBus 磁力'
      }
    })
  }

  // ---------- Actor Page Enhancement ----------
  function extractActorInfo() {
    const m = location.pathname.match(/^\/actors\/([A-Za-z0-9_-]+)/)
    if (!m) return null
    const id = m[1]
    const heading = document.querySelector('.actor-section-name, .section-name, h2.title')
    const raw = heading ? heading.textContent.trim() : ''
    const name = raw.split(/[（(,/]/)[0].trim()
    return { id, name, heading }
  }

  async function initActorPage() {
    const actor = extractActorInfo()
    if (!actor || !actor.heading) return
    const bar = document.createElement('div')
    bar.className = 'j115-actor-bar'
    bar.textContent = '115-JAV 正在统计演员片库战绩…'
    actor.heading.parentNode.insertBefore(bar, actor.heading.nextSibling)

    let stats = null
    function renderActor() {
      bar.innerHTML = ''
      const info = document.createElement('span')
      info.innerHTML = `<span class="j115-brand">115-JAV</span> 片库已收 <b>${stats.in_library}</b> 部 · 已看 <b>${stats.played}</b> 部`
      bar.appendChild(info)

      const subBtn = document.createElement('button')
      subBtn.type = 'button'
      subBtn.className = stats.subscribed ? 'j115-btn xs active' : 'j115-btn xs blue'
      subBtn.textContent = stats.subscribed ? '✓ 已订阅演员' : '★ 订阅该演员'
      subBtn.addEventListener('click', async () => {
        subBtn.disabled = true
        try {
          if (stats.subscribed && stats.subscription_id) {
            await api('DELETE', `/api/bridge/subscriptions/${stats.subscription_id}`)
            stats = { ...stats, subscribed: false, subscription_id: 0 }
            toast(`已取消订阅演员 ${actor.name}`, 'info')
          } else {
            const sub = await api('POST', '/api/bridge/subscriptions', {
              kind: 'actor',
              target_id: actor.id,
              title: actor.name
            })
            stats = { ...stats, subscribed: true, subscription_id: sub.id }
            toast(`已订阅演员 ${actor.name}，新作将自动追更`, 'ok')
          }
          renderActor()
        } catch (err) {
          toast(`订阅失败：${err.message}`, 'err')
          subBtn.disabled = false
        }
      })
      bar.appendChild(subBtn)
    }

    try {
      stats = await api(
        'GET',
        `/api/bridge/actor?id=${encodeURIComponent(actor.id)}&name=${encodeURIComponent(actor.name)}`
      )
      renderActor()
    } catch (err) {
      bar.textContent = `115-JAV 演员统计失败：${err.message}`
    }
  }

  // ---------- Floating HUD 2.0 (Tasks / Settings / Ignored) ----------
  let hudEl = null
  let hudOpen = false
  let hudTab = 'tasks' // tasks | settings | ignored
  let hudTimer = 0
  let hudData = null
  let ignoredListCache = null

  async function loadIgnoredList() {
    try {
      const resp = await api('GET', '/api/bridge/ignored')
      ignoredListCache = resp?.items || []
    } catch (_) {
      ignoredListCache = []
    }
    renderHud()
  }

  function renderHud() {
    if (!hudEl) {
      hudEl = document.createElement('div')
      hudEl.className = 'j115-hud'
      document.body.appendChild(hudEl)
    }
    const tasks = hudData?.offline || []
    const activeTasks = tasks.filter(t => t.status === 'running' || t.processing)
    const logs = hudData?.organize_log || []
    const online = hudData !== null

    const dotClass = !online ? 'off' : activeTasks.length > 0 ? 'busy' : ''
    const pillText = !online
      ? '115-JAV 未连接'
      : activeTasks.length > 0
        ? `115-JAV · ${activeTasks.length} 个进行中`
        : '115-JAV 助手'

    hudEl.innerHTML = ''
    if (hudOpen) {
      const panel = document.createElement('div')
      panel.className = 'j115-hud-panel'
      panel.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
          <strong style="color:#fbbf24;">115-JAV 超级助手</strong>
          <div style="display:flex;gap:4px;">
            <button type="button" class="j115-btn xs" data-palette>Alt+K</button>
            <a class="j115-btn xs" href="${serverUrl}/library" target="_blank" rel="noopener">片库</a>
            <a class="j115-btn xs" href="${serverUrl}/organize" target="_blank" rel="noopener">整理</a>
          </div>
        </div>
        <div class="j115-hud-tabs">
          <button type="button" class="j115-btn xs ${hudTab === 'tasks' ? 'active' : ''}" data-tab="tasks">任务与整理</button>
          <button type="button" class="j115-btn xs ${hudTab === 'settings' ? 'active' : ''}" data-tab="settings">⚙️ 助手设置</button>
          <button type="button" class="j115-btn xs ${hudTab === 'ignored' ? 'active' : ''}" data-tab="ignored">🚫 屏蔽管理</button>
        </div>
        <div data-body></div>
      `
      panel.querySelector('[data-palette]').addEventListener('click', openQuickPalette)
      panel.querySelectorAll('[data-tab]').forEach(btn => {
        btn.addEventListener('click', () => {
          hudTab = btn.getAttribute('data-tab')
          if (hudTab === 'ignored' && ignoredListCache === null) loadIgnoredList()
          else renderHud()
        })
      })

      const body = panel.querySelector('[data-body]')
      if (hudTab === 'tasks') {
        body.innerHTML = `
          <div style="display:flex;align-items:center;justify-content:space-between;margin-top:8px;">
            <span style="font-weight:600;">115 离线任务（${activeTasks.length} 活跃）</span>
            <button type="button" class="j115-btn xs gold" data-run-org>⚡ 立即整理</button>
          </div>
          <div data-hud-tasks></div>
          <div class="j115-hud-sec">
            <div style="font-weight:600;margin-bottom:4px;">最近整理记录</div>
            <div data-hud-logs></div>
          </div>
        `
        const orgBtn = body.querySelector('[data-run-org]')
        orgBtn.addEventListener('click', async () => {
          orgBtn.disabled = true
          try {
            await api('POST', '/api/bridge/organize/run')
            toast('已触发 115 立即整理，稍后在日志查看结果', 'ok')
            setTimeout(refreshHud, 3000)
          } catch (err) {
            toast(`触发失败：${err.message}`, 'err')
          } finally {
            orgBtn.disabled = false
          }
        })

        const tasksBox = body.querySelector('[data-hud-tasks]')
        if (tasks.length === 0) {
          tasksBox.innerHTML = '<div style="color:#71717a;padding:6px 0;">暂无离线任务</div>'
        } else {
          for (const t of tasks.slice(0, 6)) {
            const row = document.createElement('div')
            row.className = 'j115-hud-row'
            const pct = typeof t.progress === 'number' ? t.progress : 0
            row.innerHTML = `
              <div style="flex:1;min-width:0;">
                <div style="display:flex;justify-content:space-between;gap:6px;">
                  <strong style="color:#fff;">${escapeHtml(t.code || t.javdb_id)}</strong>
                  <span style="color:#93c5fd;">${t.status === 'running' ? pct + '%' : escapeHtml(t.status)}</span>
                </div>
                ${t.status === 'running' ? `<div class="j115-progress"><i style="width:${pct}%"></i></div>` : ''}
                ${t.error ? `<div style="color:#fca5a5;font-size:11px;margin-top:2px;">${escapeHtml(t.error)}</div>` : ''}
              </div>
            `
            if (t.status === 'running' && t.task_id) {
              const controls = document.createElement('div')
              controls.style.cssText = 'display:flex;gap:4px;'
              if (t.can_switch !== false) {
                const nextBtn = document.createElement('button')
                nextBtn.type = 'button'
                nextBtn.className = 'j115-btn xs gold'
                nextBtn.textContent = '换源'
                nextBtn.addEventListener('click', async () => {
                  nextBtn.disabled = true
                  try {
                    await api('POST', `/api/bridge/offline/${t.task_id}/next`)
                    toast(`${t.code} 已尝试下一条磁力`, 'ok')
                    refreshHud()
                  } catch (err) {
                    toast(err.message, 'err')
                    nextBtn.disabled = false
                  }
                })
                controls.appendChild(nextBtn)
              }
              if (t.can_cancel !== false) {
                const cancelBtn = document.createElement('button')
                cancelBtn.type = 'button'
                cancelBtn.className = 'j115-btn xs danger'
                cancelBtn.textContent = '取消'
                cancelBtn.addEventListener('click', async () => {
                  cancelBtn.disabled = true
                  try {
                    await api('POST', `/api/bridge/offline/${t.task_id}/cancel`)
                    toast(`${t.code} 已取消离线`, 'info')
                    refreshHud()
                  } catch (err) {
                    toast(err.message, 'err')
                    cancelBtn.disabled = false
                  }
                })
                controls.appendChild(cancelBtn)
              }
              row.appendChild(controls)
            }
            tasksBox.appendChild(row)
          }
        }

        const logsBox = body.querySelector('[data-hud-logs]')
        if (logs.length === 0) {
          logsBox.innerHTML = '<div style="color:#71717a;padding:4px 0;">暂无整理记录</div>'
        } else {
          logsBox.innerHTML = logs
            .slice(0, 6)
            .map(
              l => `
            <div class="j115-hud-row">
              <div style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                <b style="color:${l.status === 'done' ? '#34d399' : l.status === 'failed' ? '#f87171' : '#a1a1aa'};">[${escapeHtml(l.status)}]</b>
                <span>${escapeHtml(l.code || l.source || l.detail)}</span>
              </div>
            </div>`
            )
            .join('')
        }
      } else if (hudTab === 'settings') {
        const toggles = [
          ['autoSubCheck', '详情页自动预检外挂字幕'],
          ['autoPager', '列表页滚到底部自动翻页'],
          ['syncWant', '点 JavDB「想看」自动同步订阅']
        ]
        body.innerHTML = `
          <div style="margin-top:8px;">
            ${toggles
              .map(
                ([key, label]) => `
              <label class="j115-hud-row" style="cursor:pointer;">
                <span>${label}</span>
                <input type="checkbox" data-pref="${key}" ${prefs[key] ? 'checked' : ''} />
              </label>`
              )
              .join('')}
            <div class="j115-hud-row" style="flex-direction:column;align-items:stretch;">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                <span>磁力推荐优先级排序</span>
                <span style="display:flex;gap:4px;">
                  ${PRIORITY_PRESETS.map(
                    (p, idx) =>
                      `<button type="button" class="j115-btn xs" data-prio-preset="${idx}">${p.label}</button>`
                  ).join('')}
                </span>
              </div>
              <div class="j115-prio-list">
                ${parsePriorityOrder(prefs.magnetPref)
                  .map(
                    (key, idx, arr) => `
                  <div class="j115-prio-item">
                    <span style="display:flex;align-items:center;gap:6px;">
                      <span class="j115-prio-num${idx === 0 ? ' top' : ''}">${idx + 1}</span>
                      <span>${PRIORITY_LABELS[key] || key}</span>
                    </span>
                    <span style="display:flex;gap:3px;">
                      <button type="button" class="j115-btn xs" data-prio-move="${idx}:-1" ${idx === 0 ? 'disabled' : ''}>↑</button>
                      <button type="button" class="j115-btn xs" data-prio-move="${idx}:1" ${idx === arr.length - 1 ? 'disabled' : ''}>↓</button>
                    </span>
                  </div>`
                  )
                  .join('')}
              </div>
            </div>
            <div class="j115-hud-row">
              <span>本机播放器协议</span>
              <select class="j115-select" data-player>
                ${Object.entries(playerLabels)
                  .map(
                    ([val, label]) =>
                      `<option value="${val}" ${prefs.externalPlayer === val ? 'selected' : ''}>${label}</option>`
                  )
                  .join('')}
              </select>
            </div>
          </div>
        `
        body.querySelectorAll('[data-pref]').forEach(cb => {
          cb.addEventListener('change', () => {
            const key = cb.getAttribute('data-pref')
            savePrefs({ [key]: cb.checked })
            if (key === 'autoPager' && cb.checked) initAutoPager()
            applyVisibilityFilter()
          })
        })
        body.querySelectorAll('[data-prio-preset]').forEach(btn => {
          btn.addEventListener('click', () => {
            const preset = PRIORITY_PRESETS[Number(btn.getAttribute('data-prio-preset'))]
            if (preset) updateMagnetPriority(preset.order)
          })
        })
        body.querySelectorAll('[data-prio-move]').forEach(btn => {
          btn.addEventListener('click', () => {
            const [idxStr, deltaStr] = (btn.getAttribute('data-prio-move') || '').split(':')
            const idx = Number(idxStr)
            const delta = Number(deltaStr)
            const order = parsePriorityOrder(prefs.magnetPref)
            const target = idx + delta
            if (target < 0 || target >= order.length) return
            const [moved] = order.splice(idx, 1)
            order.splice(target, 0, moved)
            updateMagnetPriority(order)
          })
        })
        body.querySelector('[data-player]').addEventListener('change', e => {
          savePrefs({ externalPlayer: e.target.value })
          toast(`本机播放器已切换为 ${playerLabels[e.target.value]}`, 'ok')
        })
      } else if (hudTab === 'ignored') {
        const list = ignoredListCache || []
        if (list.length === 0) {
          body.innerHTML = '<div style="color:#71717a;padding:12px 0;">屏蔽列表是空的</div>'
        } else {
          body.innerHTML = ''
          for (const code of list) {
            const row = document.createElement('div')
            row.className = 'j115-hud-row'
            row.innerHTML = `<strong style="color:#d4d4d8;">${escapeHtml(code)}</strong><button type="button" class="j115-btn xs">取消屏蔽</button>`
            row.querySelector('button').addEventListener('click', async () => {
              try {
                await api('POST', '/api/bridge/ignored', { code, ignored: false })
                ignoredListCache = ignoredListCache.filter(item => item !== code)
                for (const entry of cardRegistry.values()) {
                  if (entry.code.toUpperCase() === code.toUpperCase() && entry.state) {
                    entry.state.ignored = false
                    renderCardState(entry)
                  }
                }
                applyVisibilityFilter()
                renderHud()
                toast(`已解除屏蔽 ${code}`, 'info')
              } catch (err) {
                toast(`操作失败：${err.message}`, 'err')
              }
            })
            body.appendChild(row)
          }
        }
      }
      hudEl.appendChild(panel)
    }

    const pill = document.createElement('div')
    pill.className = 'j115-hud-pill'
    pill.innerHTML = `<span class="j115-hud-dot ${dotClass}"></span><span>${escapeHtml(pillText)}</span>`
    pill.addEventListener('click', () => {
      hudOpen = !hudOpen
      renderHud()
      if (hudOpen) refreshHud()
    })
    hudEl.appendChild(pill)
  }

  async function refreshHud() {
    clearTimeout(hudTimer)
    if (document.hidden) {
      hudTimer = setTimeout(refreshHud, 15000)
      return
    }
    try {
      hudData = await api('GET', '/api/bridge/activity')
      serverLite = !!hudData.lite
    } catch (_) {
      hudData = null
    }
    renderHud()
    const hasActive = (hudData?.offline || []).some(t => t.status === 'running' || t.processing)
    hudTimer = setTimeout(refreshHud, hasActive ? 5000 : 25000)
  }

  // ---------- Tampermonkey Menu Commands ----------
  GM_registerMenuCommand('🔍 打开 115-JAV 速查窗 (Alt+K)', openQuickPalette)
  GM_registerMenuCommand('⚙️ 设置 115-JAV 服务器地址', () => {
    const val = prompt('输入 115-JAV 访问地址（例如 http://192.168.1.10:20030）', serverUrl)
    if (val !== null) {
      serverUrl = val.trim().replace(/\/+$/, '')
      GM_setValue(KEY_SERVER, serverUrl)
      toast('已保存服务器地址，正在重新连接…', 'ok')
      bootstrap()
    }
  })
  GM_registerMenuCommand('🔑 设置桥接令牌 (Token)', () => {
    const val = prompt('输入 115-JAV「设置 → 油猴插件」中的桥接令牌', bridgeToken)
    if (val !== null) {
      bridgeToken = val.trim()
      GM_setValue(KEY_TOKEN, bridgeToken)
      toast('已保存令牌，正在重新连接…', 'ok')
      bootstrap()
    }
  })
  GM_registerMenuCommand('🔌 测试连接 115-JAV', async () => {
    try {
      const info = await api('GET', '/api/bridge/ping')
      toast(`连接成功！版本 ${info.version} · 115 ${info.connected_115 ? '已连接' : '未连接'}`, 'ok')
    } catch (err) {
      toast(`连接失败：${err.message}`, 'err')
    }
  })

  // ---------- Jasna-LTX (ltxlib.dpdns.org) Native Adapter ----------
  const ltxStateCache = new Map()
  const ltxCards = new Map() // Element -> { card, code, state }
  const ltxFilter = { hideLtx: false, onlyUpgradeable: false, hideLib: false, hidePlayed: false }
  const LTX_BATCH_MAX = 15
  const LTX_EXPAND_MAX_STEPS = 25
  const LTX_EXPAND_MAX_CARDS = 420
  const ltxBatch = { running: false, abort: false, done: 0, total: 0, statusText: '' }
  const ltxExpand = { running: false, abort: false, statusText: '' }
  let lastClipLink = null // { url, code, ts }
  let clipBarTimer = 0

  function extractCodeFromText(text) {
    const m = String(text || '').match(/(?:^|[^a-z0-9])(fc2[-_ ]?ppv[-_ ]?\d{5,7}|[a-z]{2,6}-\d{2,5})(?:$|[^a-z0-9])/i)
    if (!m) return ''
    const raw = m[1].toUpperCase().replace(/\s+/g, '-')
    const prefix = raw.split('-')[0]
    if (NON_CODE_PREFIXES.has(prefix)) return ''
    return raw
  }

  function extractDirectLinkFromElement(root) {
    if (!root) return ''
    const a = root.querySelector('a[href^="magnet:"], a[href^="ed2k://"]')
    if (a) return (a.getAttribute('href') || '').trim()
    const clipEl = root.querySelector('[data-clipboard-text^="magnet:"], [data-clipboard-text^="ed2k://"]')
    if (clipEl) return (clipEl.getAttribute('data-clipboard-text') || '').trim()
    const text = root.textContent || ''
    const m = text.match(/(?:magnet:\?[^\s"'<>]+|ed2k:\/\/\|file\|[^\s"'<>]+)/i)
    return m ? m[0].trim() : ''
  }

  function showClipboardPushBar(url, codeHint) {
    const code = codeHint || extractCodeFromText(url) || ''
    const isEd2k = /^ed2k:\/\//i.test(url)
    const st = code ? ltxStateCache.get(code.toUpperCase()) : null
    const inLib = st && st.state === 'library'
    let bar = document.querySelector('.j115-clip-bar')
    if (bar) bar.remove()
    bar = document.createElement('div')
    bar.className = 'j115-clip-bar'
    bar.innerHTML = `
      <span style="font-weight:600;color:#c084fc;">✨ 捕获 ${isEd2k ? 'ED2K' : '磁力'}${code ? ` · ${escapeHtml(code)}` : ''}</span>
      ${inLib ? `<button type="button" class="j115-btn xs gold" data-clip-act="upgrade">🔄 一键洗成 LTX</button>` : ''}
      <button type="button" class="j115-btn xs blue" data-clip-act="offline">⚡ 推到 115</button>
      <button type="button" class="j115-btn xs" data-clip-act="close">✕</button>
    `
    bar.querySelector('[data-clip-act="close"]').addEventListener('click', () => bar.remove())
    const runAction = async (mode, btn) => {
      btn.disabled = true
      const orig = btn.textContent
      btn.textContent = '提交中…'
      try {
        if (mode === 'upgrade' && code) {
          await api('POST', '/api/bridge/upgrade', { code, url, ltx: true, note: 'Jasna-LTX 库洗成 LTX' })
          toast(`${code} 已推送洗成 LTX，新版入库后自动回收旧版并补中字`, 'ok')
        } else if (code) {
          await api('POST', '/api/bridge/offline', { code, url, ltx: true })
          toast(`${code} 已推送到 115 离线`, 'ok')
        } else {
          await api('POST', '/api/bridge/manual', { urls: [url] })
          toast('已推送到 115 手动离线队列', 'ok')
        }
        refreshHud()
        bar.remove()
      } catch (err) {
        toast(`推送失败：${err.message}`, 'err')
        btn.disabled = false
        btn.textContent = orig
      }
    }
    const upBtn = bar.querySelector('[data-clip-act="upgrade"]')
    if (upBtn) upBtn.addEventListener('click', () => runAction('upgrade', upBtn))
    const offBtn = bar.querySelector('[data-clip-act="offline"]')
    offBtn.addEventListener('click', () => runAction('offline', offBtn))
    document.body.appendChild(bar)
    clearTimeout(clipBarTimer)
    clipBarTimer = setTimeout(() => {
      if (bar.parentNode) bar.remove()
    }, 15000)
  }

  let pendingClipResolver = null

  function handleCapturedClipText(rawText) {
    const str = String(rawText || '').trim()
    if (!/^(?:magnet:\?|ed2k:\/\/)/i.test(str)) return false
    const code = extractCodeFromText(str) || extractCodeFromText(location.pathname)
    lastClipLink = { url: str, code, ts: Date.now() }
    if (pendingClipResolver) {
      const resolve = pendingClipResolver
      pendingClipResolver = null
      resolve(str)
      return true // consumed silently; skip OS clipboard write so desktop 115 doesn't pop up
    }
    showClipboardPushBar(str, code)
    return false
  }

  function installLtxClipboardHook() {
    const targets = [navigator.clipboard]
    try {
      if (typeof unsafeWindow !== 'undefined' && unsafeWindow?.navigator?.clipboard && unsafeWindow.navigator.clipboard !== navigator.clipboard) {
        targets.push(unsafeWindow.navigator.clipboard)
      }
    } catch (_) {}
    for (const clip of targets) {
      if (!clip || typeof clip.writeText !== 'function' || clip.__j115Hooked) continue
      const origWrite = clip.writeText.bind(clip)
      clip.__j115Hooked = true
      clip.writeText = function (text) {
        if (handleCapturedClipText(text)) {
          return Promise.resolve()
        }
        return origWrite(text)
      }
    }
    document.addEventListener('copy', e => {
      const sel = String(window.getSelection?.() || '').trim()
      if (sel && handleCapturedClipText(sel)) {
        e.preventDefault()
      }
    })
  }

  function grabLinkViaCardCopyButton(card) {
    return new Promise(resolve => {
      const copyBtn = card.querySelector('.copy-main, .copy-btn')
      if (!copyBtn) {
        resolve('')
        return
      }
      let settled = false
      const done = val => {
        if (settled) return
        settled = true
        pendingClipResolver = null
        resolve(val || '')
      }
      pendingClipResolver = done
      setTimeout(() => done(''), 450)
      try {
        copyBtn.click()
      } catch (_) {
        done('')
      }
    })
  }

  function getUpgradeableLtxEntries() {
    const out = []
    for (const entry of ltxCards.values()) {
      if (!document.contains(entry.card)) continue
      const st = entry.state
      if (st && st.state === 'library' && !st.ltx && !st.upgrading) {
        out.push(entry)
      }
    }
    return out
  }

  function isRiskControlError(msg) {
    return /429|401|403|频繁|限流|风控|停用|失效|未登录|登录|配额|quota|too many|rate/i.test(String(msg || ''))
  }

  async function ltxBatchSleep(ms, labelPrefix) {
    const end = Date.now() + ms
    while (Date.now() < end) {
      if (ltxBatch.abort) return false
      const left = Math.max(1, Math.ceil((end - Date.now()) / 1000))
      ltxBatch.statusText = `${labelPrefix} ${left}s…`
      ensureLtxToolbar()
      await new Promise(r => setTimeout(r, Math.min(500, Math.max(50, end - Date.now()))))
    }
    return !ltxBatch.abort
  }

  async function runLtxBatchUpgrade() {
    if (ltxBatch.running) {
      ltxBatch.abort = true
      ltxBatch.statusText = '正在安全停止…'
      ensureLtxToolbar()
      return
    }
    const candidates = getUpgradeableLtxEntries()
    if (!candidates.length) {
      toast('当前页没有可洗成 LTX 的已入库影片（如列表还有下一页可先翻页/滚动加载）', 'info')
      return
    }
    const batch = candidates.slice(0, LTX_BATCH_MAX)
    const capTip =
      candidates.length > LTX_BATCH_MAX
        ? `（本页共 ${candidates.length} 部可洗，为防风控单批上限 ${LTX_BATCH_MAX} 部，完成后可再点继续下一批）\n`
        : ''
    const confirmed = window.confirm(
      `确定将当前页库内已有的 ${batch.length} 部非 LTX 影片一键洗成 LTX？\n${capTip}\n` +
        `风控保护已开启：\n` +
        `• 每部随机间隔 5~9 秒，静默取链不弹 115 客户端\n` +
        `• 每 5 部自动冷却 15~22 秒\n` +
        `• 连续出错 2 次或遇限流/鉴权异常立即自动熔断\n` +
        `• 过程可随时点击「⏹ 停止」中止`
    )
    if (!confirmed) return

    ltxBatch.running = true
    ltxBatch.abort = false
    ltxBatch.done = 0
    ltxBatch.total = batch.length
    ltxBatch.statusText = '准备启动…'
    ensureLtxToolbar()

    let okCount = 0
    let failCount = 0
    let consecutiveFails = 0
    let breakerReason = ''

    try {
      for (let i = 0; i < batch.length; i++) {
        if (ltxBatch.abort) break
        const entry = batch[i]
        const { card, code } = entry
        ltxBatch.statusText = `正在提交 ${code} (${i + 1}/${batch.length})…`
        ensureLtxToolbar()

        try {
          let link = extractDirectLinkFromElement(card)
          if (!link) {
            link = await grabLinkViaCardCopyButton(card)
          }
          if (!link) {
            throw new Error(`${code} 未能读取到 ED2K/磁力链接，已跳过避免误洗`)
          }
          await api('POST', '/api/bridge/upgrade', {
            code,
            url: link,
            ltx: true,
            note: 'Jasna-LTX 批量洗成 LTX'
          })
          entry.state.upgrading = true
          okCount++
          consecutiveFails = 0
          ltxBatch.done = i + 1
          renderLtxCard(entry)
          ensureLtxToolbar()
          refreshHud()
        } catch (err) {
          failCount++
          consecutiveFails++
          ltxBatch.done = i + 1
          const msg = err?.message || String(err)
          if (isRiskControlError(msg)) {
            breakerReason = `触发风控保护已自动熔断：${msg}`
            break
          }
          if (consecutiveFails >= 2) {
            breakerReason = `连续失败 2 次已自动熔断（最近错误：${msg}）`
            break
          }
          toast(`${code} 跳过：${msg}`, 'err')
        }

        if (!ltxBatch.abort && i + 1 < batch.length) {
          const isWaveBreak = (i + 1) % 5 === 0
          const delay = isWaveBreak
            ? 15000 + Math.floor(Math.random() * 7000)
            : 5000 + Math.floor(Math.random() * 4000)
          const label = isWaveBreak ? '防风控波次冷却' : `防风控间隔 (${okCount}/${batch.length})`
          const keepGoing = await ltxBatchSleep(delay, label)
          if (!keepGoing) break
        }
      }
    } finally {
      const wasAborted = ltxBatch.abort
      ltxBatch.running = false
      ltxBatch.abort = false
      ltxBatch.done = 0
      ltxBatch.total = 0
      ltxBatch.statusText = ''
      ensureLtxToolbar()
      refreshHud()

      if (breakerReason) {
        toast(`${breakerReason}（此前已成功提交 ${okCount} 部）`, 'err')
      } else if (wasAborted) {
        toast(`已手动停止：成功提交 ${okCount} 部${failCount ? `，失败 ${failCount} 部` : ''}`, 'info')
      } else {
        const remaining = getUpgradeableLtxEntries().length
        const tail = remaining > 0 ? `；本页还有 ${remaining} 部待洗，可稍后再点继续` : ''
        toast(
          `批量洗成 LTX 完成：成功 ${okCount} 部${failCount ? `，失败 ${failCount} 部` : ''}${tail}`,
          failCount && !okCount ? 'err' : 'ok'
        )
      }
    }
  }

  function findLtxScrollContainers() {
    const out = []
    const cardParent = document.querySelector('.card, .ssr-card')?.parentElement
    const candidates = [
      document.querySelector('main.main'),
      document.querySelector('.main'),
      document.querySelector('main'),
      cardParent?.parentElement,
      document.scrollingElement || document.documentElement
    ]
    const seen = new Set()
    for (const el of candidates) {
      if (!el || seen.has(el)) continue
      seen.add(el)
      if (
        el === document.scrollingElement ||
        el === document.documentElement ||
        el.scrollHeight > el.clientHeight + 40
      ) {
        out.push(el)
      }
    }
    return out
  }

  function clickLtxLoadMoreIfPresent() {
    const btns = document.querySelectorAll('main button, .main button, .load-more, [class*="load-more"], [class*="loadMore"]')
    for (const btn of btns) {
      if (btn.closest('.j115-ltx-bar, .j115-hud, .card, .ssr-card')) continue
      if (btn.disabled) continue
      const txt = (btn.textContent || '').trim()
      if (/^(加载更多|显示更多|更多|load\s*more)/i.test(txt)) {
        btn.click()
        return true
      }
    }
    return false
  }

  function scrollLtxToBottom() {
    for (const el of findLtxScrollContainers()) {
      try {
        el.scrollTop = el.scrollHeight
      } catch (_) {}
    }
    try {
      window.scrollTo(0, document.documentElement.scrollHeight)
    } catch (_) {}
    const cards = document.querySelectorAll('.card, .ssr-card')
    const last = cards[cards.length - 1]
    if (last) {
      const target = last.nextElementSibling || last
      try {
        target.scrollIntoView({ block: 'end' })
      } catch (_) {}
    }
    clickLtxLoadMoreIfPresent()
  }

  function scrollLtxToTop() {
    for (const el of findLtxScrollContainers()) {
      try {
        el.scrollTo({ top: 0, behavior: 'smooth' })
      } catch (_) {
        try {
          el.scrollTop = 0
        } catch (_) {}
      }
    }
    try {
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch (_) {}
  }

  async function runLtxExpandAll() {
    if (ltxExpand.running) {
      ltxExpand.abort = true
      ltxExpand.statusText = '正在停止展开…'
      ensureLtxToolbar()
      return
    }
    if (ltxBatch.running) {
      toast('批量洗版进行中，请先等待完成或停止后再展开', 'info')
      return
    }

    const startCount = document.querySelectorAll('.card, .ssr-card').length
    ltxExpand.running = true
    ltxExpand.abort = false
    ltxExpand.statusText = `正在展开全部卡片（当前 ${startCount} 部）…`
    ensureLtxToolbar()

    let idleRounds = 0
    let steps = 0
    let hitCap = false
    let prevCount = startCount

    try {
      while (!ltxExpand.abort && steps < LTX_EXPAND_MAX_STEPS) {
        if (prevCount >= LTX_EXPAND_MAX_CARDS) {
          hitCap = true
          break
        }
        steps++
        scrollLtxToBottom()

        // Wait with human-like pacing and watch for new cards to render.
        const waitMs = 950 + Math.floor(Math.random() * 450)
        const end = Date.now() + waitMs
        while (Date.now() < end && !ltxExpand.abort) {
          await new Promise(r => setTimeout(r, 150))
        }
        if (ltxExpand.abort) break

        const nowCount = document.querySelectorAll('.card, .ssr-card').length
        if (nowCount > prevCount) {
          prevCount = nowCount
          idleRounds = 0
          ltxExpand.statusText = `正在展开（已载 ${nowCount} 部）…`
          await scanLtxCards(false)
        } else {
          idleRounds++
          ltxExpand.statusText = `检测底部中 (${idleRounds}/3 · 已载 ${nowCount} 部)…`
          ensureLtxToolbar()
          if (idleRounds >= 3) break
        }
      }
      await scanLtxCards(false)
    } finally {
      const aborted = ltxExpand.abort
      ltxExpand.running = false
      ltxExpand.abort = false
      ltxExpand.statusText = ''
      ensureLtxToolbar()
      scrollLtxToTop()

      const finalCount = document.querySelectorAll('.card, .ssr-card').length
      const added = Math.max(0, finalCount - startCount)
      const upCount = getUpgradeableLtxEntries().length
      if (aborted) {
        toast(`已停止展开：共 ${finalCount} 部（+${added} 部），可洗成 LTX ${upCount} 部`, 'info')
      } else if (hitCap || steps >= LTX_EXPAND_MAX_STEPS) {
        toast(
          `已达单次安全展开上限（当前共 ${finalCount} 部，+${added} 部，可洗 ${upCount} 部），如需更多可再点继续`,
          'ok'
        )
      } else if (added === 0) {
        toast(`当前已是全部卡片（共 ${finalCount} 部，可洗成 LTX ${upCount} 部）`, 'info')
      } else {
        toast(`已展开全部卡片：共 ${finalCount} 部（+${added} 部），可洗成 LTX ${upCount} 部`, 'ok')
      }
    }
  }

  function ensureLtxToolbar() {
    let bar = document.querySelector('.j115-ltx-bar')
    const mainHost =
      document.querySelector('main.main, .main, main, .ssr-shell') ||
      document.querySelector('.card, .ssr-card')?.parentElement?.parentElement ||
      document.body
    if (!bar) {
      bar = document.createElement('div')
      bar.className = 'j115-ltx-bar'
    }
    if (bar.parentElement !== mainHost) {
      mainHost.insertBefore(bar, mainHost.firstChild)
    }
    let total = 0
    let hasLtx = 0
    let upgradeable = 0
    let uncollected = 0
    for (const entry of ltxCards.values()) {
      if (!document.contains(entry.card)) continue
      total++
      const st = entry.state
      if (st && st.state === 'library') {
        if (st.ltx) hasLtx++
        else if (!st.upgrading) upgradeable++
      } else {
        uncollected++
      }
    }
    const expandBtnHtml = ltxExpand.running
      ? `<button type="button" class="j115-btn xs danger" data-ltx-expand>⏹ 停止展开</button>`
      : `<button type="button" class="j115-btn xs blue" data-ltx-expand${ltxBatch.running ? ' disabled' : ''}>📑 展开全部</button>`
    const batchBtnHtml = ltxBatch.running
      ? `<button type="button" class="j115-btn xs danger" data-ltx-batch>⏹ 停止 (${ltxBatch.done}/${ltxBatch.total})</button>`
      : `<button type="button" class="j115-btn xs gold" data-ltx-batch${upgradeable === 0 || ltxExpand.running ? ' disabled' : ''}>⚡ 一键洗本页 LTX (${upgradeable})</button>`
    const activeStatus = ltxBatch.running ? ltxBatch.statusText : ltxExpand.running ? ltxExpand.statusText : ''
    const batchStatusHtml = activeStatus
      ? `<span style="color:#fbbf24;font-weight:600;">${escapeHtml(activeStatus)}</span>`
      : ''
    bar.innerHTML = `
      <span style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
        <strong style="color:#c084fc;">115-JAV × LTX库</strong>
        <span>本页 <b>${total}</b> 部 · 已有 LTX <b style="color:#a78bfa;">${hasLtx}</b> · 可洗成 LTX <b style="color:#fbbf24;">${upgradeable}</b> · 未收录 <b style="color:#93c5fd;">${uncollected}</b></span>
        ${batchStatusHtml}
      </span>
      <span style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
        ${expandBtnHtml}
        ${batchBtnHtml}
        <button type="button" class="j115-btn xs${ltxFilter.onlyUpgradeable ? ' gold' : ''}" data-ltx-f="onlyUpgradeable">🔄 只看可洗成 LTX</button>
        <button type="button" class="j115-btn xs${ltxFilter.hideLtx ? ' primary' : ''}" data-ltx-f="hideLtx">隐藏已有 LTX</button>
        <button type="button" class="j115-btn xs${ltxFilter.hideLib ? ' primary' : ''}" data-ltx-f="hideLib">隐藏已入库</button>
        <button type="button" class="j115-btn xs${ltxFilter.hidePlayed ? ' primary' : ''}" data-ltx-f="hidePlayed">隐藏已看</button>
        <button type="button" class="j115-btn xs" data-ltx-pal>🔍 速查</button>
      </span>
    `
    bar.querySelector('[data-ltx-expand]')?.addEventListener('click', runLtxExpandAll)
    bar.querySelector('[data-ltx-batch]')?.addEventListener('click', runLtxBatchUpgrade)
    bar.querySelectorAll('[data-ltx-f]').forEach(btn => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-ltx-f')
        ltxFilter[key] = !ltxFilter[key]
        if (key === 'onlyUpgradeable' && ltxFilter.onlyUpgradeable) {
          ltxFilter.hideLib = false
        }
        applyLtxFilters()
        ensureLtxToolbar()
      })
    })
    bar.querySelector('[data-ltx-pal]').addEventListener('click', openQuickPalette)
  }

  function applyLtxFilters() {
    for (const entry of ltxCards.values()) {
      if (!document.contains(entry.card)) continue
      const st = entry.state || { state: 'none' }
      const inLib = st.state === 'library'
      let hide = false
      if (ltxFilter.onlyUpgradeable && !(inLib && !st.ltx)) hide = true
      if (ltxFilter.hideLtx && inLib && st.ltx) hide = true
      if (ltxFilter.hideLib && inLib) hide = true
      if (ltxFilter.hidePlayed && st.played) hide = true
      entry.card.style.display = hide ? 'none' : ''
    }
  }

  function renderLtxCard(entry) {
    const { card, code } = entry
    const st = entry.state || { state: 'none' }
    const inLib = st.state === 'library'

    let badgeBox = card.querySelector('.j115-ltx-badges')
    if (!badgeBox) {
      badgeBox = document.createElement('div')
      badgeBox.className = 'j115-ltx-badges'
      card.insertBefore(badgeBox, card.firstChild)
    }
    const badges = []
    if (inLib) {
      if (st.ltx) {
        badges.push('<span class="j115-badge ltx">✓ 已有 LTX</span>')
      } else {
        badges.push('<span class="j115-badge upgrading">⚡ 库内可洗成 LTX</span>')
      }
      if (st.size_bytes > 0) badges.push(`<span class="j115-badge size">${formatBytesShort(st.size_bytes)}</span>`)
      badges.push(st.chinese ? '<span class="j115-badge zh">中字</span>' : '<span class="j115-badge nosub">无字</span>')
      if (st.upgrading) badges.push('<span class="j115-badge upgrading">🔄 洗版中</span>')
      if (st.played) badges.push('<span class="j115-badge played">已看</span>')
    } else if (st.state === 'saving') {
      badges.push(`<span class="j115-badge saving">115 下载 ${st.download_percent || 0}%</span>`)
    } else if (st.state === 'processing') {
      badges.push('<span class="j115-badge saving">整理入库中</span>')
    }
    badgeBox.innerHTML = badges.join('')
    badgeBox.style.display = badges.length ? 'flex' : 'none'

    const nativeActions = card.querySelector('.actions')
    let actBox = card.querySelector('.j115-ltx-actions')
    if (!actBox) {
      actBox = document.createElement('div')
      actBox.className = 'j115-ltx-actions'
    }
    if (nativeActions) {
      nativeActions.classList.add('j115-ltx-grid')
      if (actBox.parentElement !== nativeActions) {
        nativeActions.insertBefore(actBox, nativeActions.firstChild)
      }
    } else if (actBox.parentElement !== card) {
      card.appendChild(actBox)
    }
    actBox.innerHTML = ''

    const pushFromCard = async (mode, btn) => {
      btn.disabled = true
      const orig = btn.textContent
      btn.textContent = mode === 'upgrade' ? '洗版中…' : '推送中…'
      try {
        let link = extractDirectLinkFromElement(card)
        if (!link) {
          link = await grabLinkViaCardCopyButton(card)
        }
        if (!link && lastClipLink && Date.now() - lastClipLink.ts < 60000 && lastClipLink.code && lastClipLink.code === code) {
          link = lastClipLink.url
        }
        if (mode === 'upgrade') {
          const payload = { code, ltx: true, note: 'Jasna-LTX 库一键洗成 LTX' }
          if (link) payload.url = link
          await api('POST', '/api/bridge/upgrade', payload)
          st.upgrading = true
          toast(`${code} 已启动洗成 LTX（新版入库后自动回收旧版并补中字）`, 'ok')
        } else {
          const payload = { code, ltx: true }
          if (link) payload.url = link
          await api('POST', '/api/bridge/offline', payload)
          st.state = 'saving'
          toast(`${code} 已推送到 115 离线`, 'ok')
        }
        renderLtxCard(entry)
        ensureLtxToolbar()
        refreshHud()
      } catch (err) {
        toast(`${err.message}（可先点本卡片「复制」按钮再一键推 115）`, 'err')
        btn.disabled = false
        btn.textContent = orig
      }
    }

    if (inLib) {
      if (!st.ltx && !st.upgrading) {
        const upBtn = document.createElement('button')
        upBtn.type = 'button'
        upBtn.className = 'j115-btn gold j115-ltx-hero'
        upBtn.textContent = '🔄 洗成 LTX'
        upBtn.addEventListener('click', e => {
          e.preventDefault()
          e.stopPropagation()
          pushFromCard('upgrade', upBtn)
        })
        actBox.appendChild(upBtn)
      } else if (st.upgrading) {
        const uping = document.createElement('button')
        uping.type = 'button'
        uping.className = 'j115-btn gold j115-ltx-hero'
        uping.disabled = true
        uping.textContent = '🔄 洗版进行中'
        actBox.appendChild(uping)
      }
      if (st.library_id) {
        const playBtn = document.createElement('a')
        playBtn.className = `j115-btn primary j115-ltx-hero${!st.ltx ? ' secondary' : ''}`
        playBtn.href = `${serverUrl}/movie/${st.library_id}`
        playBtn.target = '_blank'
        playBtn.rel = 'noopener'
        playBtn.textContent = !st.ltx ? '▶ 播放' : '▶ 本地播放'
        playBtn.addEventListener('click', e => e.stopPropagation())
        actBox.appendChild(playBtn)
      }
    } else if (st.state === 'saving' || st.state === 'processing') {
      const busyBtn = document.createElement('button')
      busyBtn.type = 'button'
      busyBtn.className = 'j115-btn blue j115-ltx-hero'
      busyBtn.disabled = true
      busyBtn.textContent = st.state === 'processing' ? '⚙️ 整理入库中' : `⏬ 115 下载 ${st.download_percent || 0}%`
      actBox.appendChild(busyBtn)
    } else {
      const offBtn = document.createElement('button')
      offBtn.type = 'button'
      offBtn.className = 'j115-btn blue j115-ltx-hero'
      offBtn.textContent = '⚡ 推到 115'
      offBtn.addEventListener('click', e => {
        e.preventDefault()
        e.stopPropagation()
        pushFromCard('offline', offBtn)
      })
      actBox.appendChild(offBtn)
    }
  }

  async function scanLtxCards(force) {
    const nodes = Array.from(document.querySelectorAll('.card, .ssr-card'))
    const pending = []
    for (const card of nodes) {
      if (card.dataset.j115LtxDone && !force) continue
      const linkEl = card.querySelector('a[href*="/movie/"]')
      let code = ''
      if (linkEl) {
        const m = (linkEl.getAttribute('href') || '').match(/\/movie\/([^/?#]+)/i)
        if (m) code = decodeURIComponent(m[1]).toUpperCase()
      }
      if (!code) {
        const codeEl = card.querySelector('.code, .ssr-code, .movie-code')
        code = extractCodeFromText(codeEl?.textContent || card.textContent || '')
      }
      if (!code) continue
      card.dataset.j115LtxDone = '1'
      const entry = { card, code, state: ltxStateCache.get(code) || null }
      ltxCards.set(card, entry)
      if (entry.state) {
        renderLtxCard(entry)
      } else {
        pending.push(entry)
      }
    }

    if (pending.length) {
      const uniqueCodes = [...new Set(pending.map(e => e.code))]
      for (let i = 0; i < uniqueCodes.length; i += 180) {
        const chunk = uniqueCodes.slice(i, i + 180)
        try {
          const res = await api('POST', '/api/bridge/states', {
            items: chunk.map(code => ({ id: '', code }))
          })
          for (const st of res.items || []) {
            if (st.code) ltxStateCache.set(st.code.toUpperCase(), st)
          }
        } catch (_) {
          break
        }
      }
      for (const entry of pending) {
        entry.state = ltxStateCache.get(entry.code) || { state: 'none', code: entry.code }
        renderLtxCard(entry)
      }
    }

    // Also enhance any direct magnet/ed2k anchors rendered inside detail modals or resource pickers.
    document.querySelectorAll('a[href^="magnet:"], a[href^="ed2k://"]').forEach(a => {
      if (a.dataset.j115LtxLink) return
      a.dataset.j115LtxLink = '1'
      const href = (a.getAttribute('href') || '').trim()
      const code = extractCodeFromText(href) || extractCodeFromText(location.pathname) || extractCodeFromText(a.closest('.detail, dialog, .card')?.textContent || '')
      const st = code ? ltxStateCache.get(code) : null
      const inLib = st && st.state === 'library'
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = `j115-btn xs ${inLib ? 'gold' : 'blue'}`
      btn.style.marginLeft = '6px'
      btn.textContent = inLib ? '🔄 洗成 LTX' : '⬇ 推到 115'
      btn.addEventListener('click', async e => {
        e.preventDefault()
        e.stopPropagation()
        btn.disabled = true
        btn.textContent = '提交中…'
        try {
          if (inLib && code) {
            await api('POST', '/api/bridge/upgrade', { code, url: href, ltx: true, note: 'Jasna-LTX 详情洗成 LTX' })
            toast(`${code} 已启动洗成 LTX`, 'ok')
          } else if (code) {
            await api('POST', '/api/bridge/offline', { code, url: href, ltx: true })
            toast(`${code} 已推送到 115 离线`, 'ok')
          } else {
            await api('POST', '/api/bridge/manual', { urls: [href] })
            toast('已推送到 115 离线队列', 'ok')
          }
          btn.textContent = '✓ 已推 115'
          refreshHud()
        } catch (err) {
          toast(`推送失败：${err.message}`, 'err')
          btn.disabled = false
          btn.textContent = inLib ? '🔄 洗成 LTX' : '⬇ 推到 115'
        }
      })
      a.insertAdjacentElement('afterend', btn)
    })

    ensureLtxToolbar()
    applyLtxFilters()
  }

  async function initLtxLib() {
    installLtxClipboardHook()
    await Promise.all([scanLtxCards(true), refreshHud()])
    let debounce = 0
    new MutationObserver(() => {
      clearTimeout(debounce)
      debounce = setTimeout(() => scanLtxCards(false), 350)
    }).observe(document.body, { childList: true, subtree: true })
  }

  // ---------- Bootstrap ----------
  async function bootstrap() {
    renderHud()
    try {
      const ping = await api('GET', '/api/bridge/ping')
      serverLite = !!ping.lite
      if (ping.magnet_prefer) {
        savePrefs({ magnetPref: parsePriorityOrder(ping.magnet_prefer).join(',') })
      }
    } catch (_) {
      // Errors surface in toolbar/HUD cleanly.
    }
    if (IS_LTXLIB) {
      await initLtxLib()
      return
    }
    await Promise.all([scanListCards(true), initDetailPage(), initActorPage(), refreshHud()])
    if (prefs.autoPager) initAutoPager()

    const listEl = document.querySelector('.movie-list')
    if (listEl && !listEl.dataset.j115Observed) {
      listEl.dataset.j115Observed = '1'
      let debounce = 0
      new MutationObserver(() => {
        clearTimeout(debounce)
        debounce = setTimeout(() => scanListCards(false), 350)
      }).observe(listEl, { childList: true, subtree: true })
    }
  }

  bootstrap()
})()
