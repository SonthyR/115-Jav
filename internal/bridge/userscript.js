// ==UserScript==
// @name         115-JAV × JavDB 超级助手
// @namespace    https://github.com/SonthyR/115-Jav
// @version      __SCRIPT_VERSION__
// @description  115-JAV 全功能 JavDB 伴侣：片库透视、多维筛选、自动翻页、悬停高清剧照预览、原地收藏夹/已看同步、本机播放器直连、字幕下载与一键挂载、Alt+K 速查、精准磁力/ED2K离线与实时整理雷达。
// @match        *://javdb.com/*
// @match        *://*.javdb.com/*
// @match        *://javdb*.com/*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_addStyle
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

  function isJavDBPage() {
    return (
      !!document.querySelector('.movie-list, .video-meta-panel, #magnets-content, .actor-section-name') ||
      /javdb/i.test(location.hostname)
    )
  }
  if (!isJavDBPage()) return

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
    .j115-magnet-tag.zh { background: #ef4444; color: #fff; }
    .j115-magnet-tag.hd { background: #3b82f6; color: #fff; }
    .j115-magnet-tag.bus { background: #8b5cf6; color: #fff; }
    .j115-magnet-tag.best {
      background: linear-gradient(135deg, #f59e0b, #fbbf24);
      color: #18181b; font-weight: 700; margin-left: 0; margin-right: 6px;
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
    if (st.uncensored) parts.push('无码')
    parts.push(st.chinese ? '中字' : '无字')
    return parts.join(' · ')
  }

  function isUpgradeWorthy(st) {
    const twoGB = 2 * 1024 * 1024 * 1024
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
      if (st.uncensored) parts.push('<span class="j115-badge uc">无码</span>')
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
        <button type="button" class="j115-btn" data-act="load-more" title="连续加载后续 3 页并合并排序">📑 +3页</button>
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
      loadMultiplePages(3)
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
      const resp = await api('POST', '/api/bridge/states', {
        items: targetEntries.map(e => ({ id: e.id, code: e.code }))
      })
      const items = resp?.items || []
      items.forEach((st, idx) => {
        const entry = targetEntries[idx]
        if (!entry) return
        entry.state = st
        renderCardState(entry)
      })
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
      btn.disabled = true
      return
    }
    if (!next) {
      btn.disabled = true
      btn.textContent = loadedExtraPages > 0 ? `📑 已全载(+${loadedExtraPages}页)` : '📑 无更多页'
      return
    }
    btn.disabled = false
    btn.textContent = loadedExtraPages > 0 ? `📑 +3页 (已+${loadedExtraPages})` : '📑 +3页'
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

  async function loadMultiplePages(count = 3) {
    if (pagerLoading) return
    if (!ensureNextPageUrl()) {
      toast('已经是最后一页了', 'info')
      updateLoadMoreButton()
      return
    }
    pagerLoading = true
    const btn = toolbarEl?.querySelector('[data-act="load-more"]')
    let totalAdded = 0
    let pagesDone = 0
    try {
      for (let i = 0; i < count; i++) {
        if (!ensureNextPageUrl()) break
        if (btn) {
          btn.disabled = true
          btn.textContent = `📑 加载中 ${i + 1}/${count}…`
        }
        if (pagerBanner) pagerBanner.textContent = `正在批量加载第 ${i + 1}/${count} 页…`
        totalAdded += await fetchAndAppendNextPage()
        pagesDone++
        if (i + 1 < count && ensureNextPageUrl()) {
          await new Promise(r => setTimeout(r, 320))
        }
      }
      await scanListCards(false)
      if (pagerBanner) {
        pagerBanner.textContent = nextPageUrl ? `已累计额外加载 ${loadedExtraPages} 页` : '已到达最后一页'
      }
      toast(
        `已额外加载 ${pagesDone} 页（+${totalAdded} 部）${prefs.sortBy !== 'default' ? '并已重排' : ''}`,
        'ok'
      )
    } catch (err) {
      toast(`加载下一页失败：${err.message}`, 'err')
      if (pagerBanner) pagerBanner.textContent = `加载下一页失败：${err.message}`
    } finally {
      pagerLoading = false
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

  function scoreMagnetRow(row, href, text) {
    const isEd2k = /^ed2k:\/\//i.test(href)
    const hexMatch = href.match(/btih:([0-9a-fA-F]{40})/)
    const tagText = Array.from(row.querySelectorAll('.tag, .tags span'))
      .map(el => (el.textContent || '').trim())
      .join(' ')
    const hasOfficialSub = /字幕|sub/i.test(tagText)
    const hasOfficialHD = /高清|\bhd\b/i.test(tagText)
    const hasNameSub = /中字|字幕|-c\b|-ch\b|-uc\b|cnsub/i.test(text)
    const has4K = /4k|2160p/i.test(text)
    const hasHD = hasOfficialHD || has4K || /高清|1080p|\bhd\b|fhd/i.test(text)
    const hasRestored = /restored|prob4|ai修复|去码/i.test(text)
    const hasUncensored = hasRestored || /破解|無碼|无码|-uc\b|-u\b|leaked|流出/i.test(text)

    let score = 0
    const reasons = []
    const mode = prefs.magnetPref || 'hd_sub'

    if (mode === 'uncensored') {
      if (hasUncensored) {
        score += 65
        reasons.push(hasRestored ? 'AI修复' : '无码')
      }
      if (hasOfficialSub) {
        score += 45
        reasons.push('中字')
      } else if (hasNameSub) {
        score += 32
        reasons.push('中字')
      }
      if (hasOfficialHD || has4K) {
        score += has4K ? 38 : 30
        reasons.push(has4K ? '4K' : '高清')
      } else if (hasHD) {
        score += 18
        reasons.push('高清')
      }
    } else if (mode === 'restored') {
      if (hasRestored) {
        score += 80
        reasons.push('AI修复')
      } else if (hasUncensored) {
        score += 40
        reasons.push('无码')
      }
      if (hasOfficialSub) {
        score += 45
        reasons.push('中字')
      } else if (hasNameSub) {
        score += 30
        reasons.push('中字')
      }
      if (hasOfficialHD || has4K) {
        score += has4K ? 38 : 28
        reasons.push(has4K ? '4K' : '高清')
      } else if (hasHD) {
        score += 18
        reasons.push('高清')
      }
    } else {
      // hd_sub: 高清中字正片优先
      if (hasOfficialSub) {
        score += 65
        reasons.push('中字')
      } else if (hasNameSub) {
        score += 45
        reasons.push('中字')
      }
      if (hasOfficialHD || has4K) {
        score += has4K ? 45 : 35
        reasons.push(has4K ? '4K' : '高清')
      } else if (hasHD) {
        score += 20
        reasons.push('高清')
      }
      if (hasUncensored) {
        score += 12
        reasons.push(hasRestored ? 'AI修复' : '无码')
      }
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
    if (sizeGB >= 3 && sizeGB <= 12) score += 30
    else if (sizeGB > 12 && sizeGB <= 25) score += 20
    else if (sizeGB >= 2 && sizeGB < 3) score += 10
    else if (sizeGB >= 1 && sizeGB < 2) score -= 15
    else if (sizeGB > 0 && sizeGB < 1) score -= 65
    else if (sizeGB > 30) score -= 35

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

    const summary = [...reasons.slice(0, 2), sizeLabel].filter(Boolean).join('·')
    return {
      row,
      href,
      hash: hexMatch && !isEd2k ? hexMatch[1].toLowerCase() : '',
      isEd2k,
      score,
      sizeGB,
      sizeLabel,
      summary
    }
  }

  async function pickBestMagnetFromDetailUrl(detailUrl) {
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
      scored.push(scoreMagnetRow(row, href, row.textContent || ''))
    }
    if (!scored.length) return null
    scored.sort((a, b) => b.score - a.score || b.sizeGB - a.sizeGB)
    return scored[0]
  }

  async function submitBestOffline(entry, onStage) {
    let best = null
    if (entry.href) {
      try {
        best = await pickBestMagnetFromDetailUrl(entry.href)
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
        best = await pickBestMagnetFromDetailUrl(entry.href)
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
    const container = document.querySelector('#magnets-content')
    const rows = Array.from(document.querySelectorAll('#magnets-content .item'))
    const scored = []
    for (const row of rows) {
      const found = extractRowLink(row)
      if (!found || !found.href) continue
      const href = found.href.trim()
      const isEd2k = /^ed2k:\/\//i.test(href)
      const hexMatch = href.match(/btih:([0-9a-fA-F]{40})/)
      const b32Match = href.match(/btih:([A-Za-z2-7]{32})/)
      if (!isEd2k && !hexMatch && !b32Match) continue
      const text = row.textContent || ''
      scored.push(scoreMagnetRow(row, href, text))

      if (row.dataset.j115Bound) continue
      row.dataset.j115Bound = '1'

      const nameArea = row.querySelector('.magnet-name, .name') || found.anchor
      const tags = []
      if (/破解|無碼破解|无码破解|-uc\b|leaked/i.test(text)) tags.push('<span class="j115-magnet-tag uc">破解</span>')
      if (/中字|字幕|-c\b|-ch\b/i.test(text)) tags.push('<span class="j115-magnet-tag zh">中字</span>')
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
    }

    if (!scored.length) return null
    for (const item of scored) {
      item.row.classList.remove('j115-magnet-best')
      item.row.querySelectorAll('.j115-best-badge').forEach(el => el.remove())
    }
    scored.sort((a, b) => b.score - a.score || b.sizeGB - a.sizeGB)
    const best = scored[0]
    best.row.classList.add('j115-magnet-best')
    const badgeTarget = best.row.querySelector('.magnet-name, .name') || best.row
    const badge = document.createElement('span')
    badge.className = 'j115-magnet-tag best j115-best-badge'
    badge.textContent = '🏆 推荐推 115'
    badgeTarget.insertBefore(badge, badgeTarget.firstChild)
    if (container && best.row.parentNode === container && container.firstChild !== best.row) {
      container.insertBefore(best.row, container.firstChild)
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
            <div class="j115-hud-row">
              <span>最佳资源偏好</span>
              <select class="j115-select" data-magnet-pref>
                <option value="hd_sub" ${(prefs.magnetPref || 'hd_sub') === 'hd_sub' ? 'selected' : ''}>高清中字正片优先</option>
                <option value="uncensored" ${prefs.magnetPref === 'uncensored' ? 'selected' : ''}>无码/破解优先</option>
                <option value="restored" ${prefs.magnetPref === 'restored' ? 'selected' : ''}>AI修复(restored)优先</option>
              </select>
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
        body.querySelector('[data-magnet-pref]').addEventListener('change', e => {
          const next = e.target.value
          savePrefs({ magnetPref: next })
          api('PUT', '/api/bridge/preferences', { magnet_prefer: next }).catch(() => {})
          toast('已切换并同步最佳资源偏好，刷新详情页生效', 'ok')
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

  // ---------- Bootstrap ----------
  async function bootstrap() {
    renderHud()
    try {
      const ping = await api('GET', '/api/bridge/ping')
      serverLite = !!ping.lite
      if (ping.magnet_prefer && ['hd_sub', 'uncensored', 'restored'].includes(ping.magnet_prefer)) {
        savePrefs({ magnetPref: ping.magnet_prefer })
      }
    } catch (_) {
      // Errors surface in toolbar/HUD cleanly.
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
