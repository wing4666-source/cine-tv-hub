/* ============================================================
   MovieHub TV — メインアプリケーション
   - 100%合法ソース統合（YouTube公式 / 名作アーカイブ / オープンアニメ・CG / NASA / 自分の動画 / 公式配信ハブ）
   - フルD-pad / 矢印キー / Enter / Back / Escape テレビリモコン操作
   - 日本語検索（ひらがな・カタカナ・漢字・ローマ字）＋五十音オンスクリーンキーボード
   - 2系統HTML5プレイヤー設計（Web Audio対応動画はCORS専用要素、Archive.orgは通常要素で無音化ゼロ）
   - SRT / VTT 日本語字幕パーサー＆TV表示カスタマイズ
   - 視聴履歴・続きから再生・マイリスト（localStorage永続化）
   ============================================================ */

(function () {
  'use strict';

  const CATALOG = window.MHTV_CATALOG || [];
  const SOURCES = window.MHTV_SOURCES || [];
  const GENRES = window.MHTV_GENRES || [];
  const SERVICES = window.MHTV_SERVICES || [];
  const HUB_TITLES = window.MHTV_HUB_TITLES || [];

  const STORE_KEYS = {
    watchlist: 'mhtv_watchlist_v1',
    progress: 'mhtv_progress_v1',
    localHistory: 'mhtv_local_history_v1',
    subPrefs: 'mhtv_sub_prefs_v1'
  };

  /* 状態管理 */
  const state = {
    source: 'all',
    genre: 'all',
    heroIndex: 0,
    heroItems: CATALOG.filter((it) => it.featured),
    watchlist: loadJson(STORE_KEYS.watchlist, []),
    progress: loadJson(STORE_KEYS.progress, {}),
    localHistory: loadJson(STORE_KEYS.localHistory, []),
    subPrefs: loadJson(STORE_KEYS.subPrefs, { size: 'md', pos: 'bottom', bg: 'semi' }),
    hubQuery: '鬼滅の刃',
    currentDetail: null,
    currentPlaying: null,
    activeVideoEl: null,
    hlsInstance: null,
    subCues: [],
    subEnabled: true,
    kanaMode: 'hira',
    searchTarget: 'global', // 'global' | 'hub'
    lastTriggerFocus: null,
    heroTimer: null,
    saveTick: 0
  };

  /* 要素参照 */
  const $ = (id) => document.getElementById(id);
  const topbar = $('topbar');
  const sourceChipsEl = $('sourceChips');
  const genreChipsEl = $('genreChips');
  const genreBar = $('genreBar');
  const catalogStatsEl = $('catalogStats');
  const heroSection = $('heroSection');
  const heroBackdrop = $('heroBackdrop');
  const heroBadges = $('heroBadges');
  const heroTitle = $('heroTitle');
  const heroMeta = $('heroMeta');
  const heroDesc = $('heroDesc');
  const heroDots = $('heroDots');
  const heroWatchlistIcon = $('heroWatchlistIcon');
  const heroWatchlistLabel = $('heroWatchlistLabel');
  const rowsContainer = $('rowsContainer');
  const localPanel = $('localPanel');
  const hubPanel = $('hubPanel');
  const homeHubPreview = $('homeHubPreview');
  const homeServiceStrip = $('homeServiceStrip');

  /* プレイヤー要素（Web Audio専用と非CORS通常用の2系統） */
  const playerOverlay = $('playerOverlay');
  const playerStage = $('playerStage');
  const corsVideoEl = $('nativeVideo');
  corsVideoEl.crossOrigin = 'anonymous';
  const plainVideoEl = document.createElement('video');
  plainVideoEl.id = 'plainVideo';
  plainVideoEl.playsInline = true;
  plainVideoEl.preload = 'metadata';
  plainVideoEl.style.cssText = 'width:100%;height:100%;object-fit:contain;background:#000;display:none;';
  corsVideoEl.insertAdjacentElement('afterend', plainVideoEl);

  const embedFrame = $('embedFrame');
  const subtitleOverlay = $('subtitleOverlay');
  const playerLoading = $('playerLoading');
  const playerLoadingText = $('playerLoadingText');
  const playerError = $('playerError');
  const playerErrorMsg = $('playerErrorMsg');
  const playerErrorExtBtn = $('playerErrorExtBtn');
  const playerTitle = $('playerTitle');
  const playerAudioStatus = $('playerAudioStatus');
  const playerSourcePill = $('playerSourcePill');
  const playerExternalLink = $('playerExternalLink');
  const nativeControls = $('nativeControls');
  const embedControlsHint = $('embedControlsHint');
  const seekBar = $('seekBar');
  const volumeBar = $('volumeBar');
  const timeCurrent = $('timeCurrent');
  const timeDuration = $('timeDuration');
  const audioPresetSelect = $('audioPresetSelect');
  const audioPresetWrap = $('audioPresetWrap');

  /* モーダル */
  const detailModal = $('detailModal');
  const searchModal = $('searchModal');
  const castModal = $('castModal');
  const toastEl = $('toast');

  /* ============================================================
     ユーティリティ
     ============================================================ */
  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function saveJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (_) {}
  }

  let toastTimer = null;
  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 2600);
  }

  function formatTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '0:00';
    const s = Math.floor(sec);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
    return `${m}:${String(r).padStart(2, '0')}`;
  }

  function sourceLabel(src) {
    const found = SOURCES.find((s) => s.id === src);
    return found ? found.label : src;
  }

  function sourceBadgeClass(src) {
    if (src === 'youtube') return 'badge-yt';
    if (src === 'archive') return 'badge-archive';
    if (src === 'open') return 'badge-open';
    if (src === 'hub') return 'badge-hub';
    return 'badge-playable';
  }

  /* ひらがな/カタカナ/ローマ字の正規化検索 */
  function kataToHira(str) {
    return str.replace(/[\u30a1-\u30f6]/g, (ch) =>
      String.fromCharCode(ch.charCodeAt(0) - 0x60)
    );
  }

  function normalizeText(str) {
    return kataToHira(String(str || '').toLowerCase())
      .replace(/[\s・\-ー_　:：『』「」()（）!！?？]/g, '');
  }

  function romajiToHiragana(s) {
    const map = {
      kya:'きゃ',kyu:'きゅ',kyo:'きょ',sha:'しゃ',shu:'しゅ',sho:'しょ',sya:'しゃ',syu:'しゅ',syo:'しょ',
      cha:'ちゃ',chu:'ちゅ',cho:'ちょ',tya:'ちゃ',tyu:'ちゅ',tyo:'ちょ',nya:'にゃ',nyu:'にゅ',nyo:'にょ',
      hya:'ひゃ',hyu:'ひゅ',hyo:'ひょ',mya:'みゃ',myu:'みゅ',myo:'みょ',rya:'りゃ',ryu:'りゅ',ryo:'りょ',
      gya:'ぎゃ',gyu:'ぎゅ',gyo:'ぎょ',ja:'じゃ',ju:'じゅ',jo:'じょ',bya:'びゃ',byu:'びゅ',byo:'びょ',
      pya:'ぴゃ',pyu:'ぴゅ',pyo:'ぴょ',shi:'し',chi:'ち',tsu:'つ',fu:'ふ',ji:'じ',
      a:'あ',i:'い',u:'う',e:'え',o:'お',ka:'か',ki:'き',ku:'く',ke:'け',ko:'こ',
      sa:'さ',si:'し',su:'す',se:'せ',so:'そ',ta:'た',ti:'ち',tu:'つ',te:'て',to:'と',
      na:'な',ni:'に',nu:'ぬ',ne:'ね',no:'の',ha:'は',hi:'ひ',hu:'ふ',he:'へ',ho:'ほ',
      ma:'ま',mi:'み',mu:'む',me:'め',mo:'も',ya:'や',yu:'ゆ',yo:'よ',ra:'ら',ri:'り',ru:'る',re:'れ',ro:'ろ',
      wa:'わ',wo:'を',ga:'が',gi:'ぎ',gu:'ぐ',ge:'げ',go:'ご',za:'ざ',zi:'じ',zu:'ず',ze:'ぜ',zo:'ぞ',
      da:'だ',di:'ぢ',du:'づ',de:'で',do:'ど',ba:'ば',bi:'び',bu:'ぶ',be:'べ',bo:'ぼ',pa:'ぱ',pi:'ぴ',pu:'ぷ',pe:'ぺ',po:'ぽ'
    };
    let out = '';
    for (let i = 0; i < s.length;) {
      if (i + 1 < s.length && s[i] === s[i + 1] && /[bcdfghjklmpqrstvwxyz]/.test(s[i])) {
        out += 'っ'; i++; continue;
      }
      if (s[i] === 'n' && (!s[i + 1] || !/[aiueoy]/.test(s[i + 1]))) {
        out += 'ん'; i += s[i + 1] === "'" ? 2 : 1; continue;
      }
      let found = false;
      for (let n = 3; n >= 1; n--) {
        const part = s.slice(i, i + n);
        if (map[part]) { out += map[part]; i += n; found = true; break; }
      }
      if (!found) out += s[i++];
    }
    return out;
  }

  function matchesQuery(item, q) {
    if (!q) return true;
    const nq = normalizeText(q);
    if (!nq) return true;
    const hay = normalizeText([
      item.title,
      item.originalTitle,
      item.creator,
      item.description,
      item.searchKeys,
      (item.genres || []).join(' '),
      (item.tags || []).join(' '),
      sourceLabel(item.source)
    ].join(' '));
    return hay.includes(nq) || (/^[a-z']+$/.test(nq) && hay.includes(romajiToHiragana(nq)));
  }

  function escapeHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /* ============================================================
     ヒーロー・ソース/ジャンルチップ・ホーム行描画
     ============================================================ */
  function renderSourceChips() {
    sourceChipsEl.innerHTML = SOURCES.map((s) => `
      <button class="chip ${state.source === s.id ? 'active' : ''}" data-source="${s.id}" data-focusable>
        ${escapeHtml(s.label)}
      </button>
    `).join('');
    sourceChipsEl.querySelectorAll('.chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.source = btn.dataset.source;
        state.genre = 'all';
        renderAll();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });
  }

  function renderGenreChips() {
    genreChipsEl.innerHTML = GENRES.map((g) => `
      <button class="genre-chip ${state.genre === g.id ? 'active' : ''}" data-genre="${g.id}" data-focusable>
        ${escapeHtml(g.label)}
      </button>
    `).join('');
    genreChipsEl.querySelectorAll('.genre-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.genre = btn.dataset.genre;
        renderRows();
        renderGenreChips();
      });
    });
  }

  function renderHero() {
    if (state.source === 'local' || state.source === 'hub') {
      heroSection.classList.add('hidden');
      genreBar.classList.add('hidden');
      return;
    }
    heroSection.classList.remove('hidden');
    genreBar.classList.remove('hidden');

    const items = state.heroItems.length ? state.heroItems : CATALOG.slice(0, 5);
    const item = items[state.heroIndex % items.length];

    heroBackdrop.style.backgroundImage = `url("${item.thumb}")`;
    heroBadges.innerHTML = `
      <span class="badge badge-playable">アプリ内再生</span>
      <span class="badge ${sourceBadgeClass(item.source)}">${escapeHtml(sourceLabel(item.source))}</span>
      ${item.corsAudio ? '<span class="badge badge-open">Web Audio シネマ音響</span>' : ''}
      ${item.expireNote ? '<span class="badge badge-archive">期間限定無料</span>' : ''}
    `;
    heroTitle.textContent = item.title;
    heroMeta.innerHTML = `
      <span>${escapeHtml(String(item.year || ''))}</span>
      <span>${escapeHtml(item.runtime || '')}</span>
      <span>${escapeHtml(item.creator || '')}</span>
    `;
    heroDesc.textContent = item.description;

    const saved = state.watchlist.includes(item.id);
    heroWatchlistIcon.textContent = saved ? '✓' : '＋';
    heroWatchlistLabel.textContent = saved ? 'リスト済' : 'マイリスト';

    heroDots.innerHTML = items.map((_, i) => `
      <button class="hero-dot ${i === state.heroIndex ? 'active' : ''}" data-dot="${i}" data-focusable aria-label="注目作品 ${i + 1}"></button>
    `).join('');
    heroDots.querySelectorAll('.hero-dot').forEach((d) => {
      d.addEventListener('click', () => {
        state.heroIndex = Number(d.dataset.dot);
        renderHero();
      });
    });

    $('heroPlayBtn').onclick = () => openPlayer(item);
    $('heroDetailBtn').onclick = () => openDetail(item);
    $('heroWatchlistBtn').onclick = () => {
      toggleWatchlist(item.id);
      renderHero();
    };
  }

  function createCardEl(item, compact) {
    const prog = state.progress[item.id];
    const pct = prog && prog.duration > 0 ? Math.min(100, Math.round((prog.time / prog.duration) * 100)) : 0;
    const btn = document.createElement('button');
    btn.className = 'media-card';
    btn.dataset.focusable = '';
    btn.dataset.itemId = item.id;

    const thumb = escapeHtml(item.thumb || '');
    const fb = escapeHtml(item.fallbackThumb || item.thumb || '');
    btn.innerHTML = `
      <div class="card-thumb-wrap">
        <img class="card-thumb" src="${thumb}" alt="${escapeHtml(item.title)}" loading="lazy"
             onerror="if(this.dataset.fb&&this.src!==this.dataset.fb){this.src=this.dataset.fb;}else{this.style.opacity='0.2';}"
             data-fb="${fb}">
        <div class="card-top-badges">
          <span class="card-pill live">${item.playMode === 'youtube' ? '公式YouTube' : item.id.startsWith('nasa-') ? 'NASA公式' : 'CC公開'}</span>
          ${item.corsAudio ? '<span class="card-pill webaudio">シネマ音響</span>' : ''}
        </div>
        ${pct > 1 ? `<div class="card-progress"><span style="width:${pct}%"></span></div>` : ''}
      </div>
      <div class="card-body">
        <h3 class="card-title">${escapeHtml(item.title)}</h3>
        <div class="card-meta">
          <span class="source-name">${escapeHtml(sourceLabel(item.source))}</span>
          <span>${escapeHtml(String(item.year || ''))}</span>
          <span>${escapeHtml(item.runtime || '')}</span>
        </div>
        ${!compact && item.expireNote ? `<div class="card-expire">${escapeHtml(item.expireNote)}</div>` : ''}
      </div>
    `;
    btn.addEventListener('click', () => openDetail(item));
    return btn;
  }

  function appendRow(title, items, options = {}) {
    if (!items || !items.length) return;
    const sec = document.createElement('section');
    sec.className = 'media-row';
    const head = document.createElement('div');
    head.className = 'row-head';
    head.innerHTML = `<h2>${escapeHtml(title)} <span class="row-count">${items.length}本</span></h2>`;
    if (options.moreLabel && options.onMore) {
      const mBtn = document.createElement('button');
      mBtn.className = 'row-more';
      mBtn.dataset.focusable = '';
      mBtn.textContent = options.moreLabel;
      mBtn.addEventListener('click', options.onMore);
      head.appendChild(mBtn);
    }
    const track = document.createElement('div');
    track.className = options.grid ? 'grid-view' : 'row-track';
    items.forEach((it) => track.appendChild(createCardEl(it, Boolean(options.compact))));
    sec.appendChild(head);
    sec.appendChild(track);
    rowsContainer.appendChild(sec);
  }

  function getFilteredCatalog() {
    return CATALOG.filter((it) => {
      if (state.source === 'archive' && !/^https:\/\/archive\.org\//.test(it.streamUrl || '')) return false;
      if (state.source !== 'all' && state.source !== 'archive' && it.source !== state.source) return false;
      if (state.genre !== 'all' && !(it.genres || []).includes(state.genre)) return false;
      return true;
    });
  }

  function renderRows() {
    rowsContainer.innerHTML = '';

    if (state.source === 'local' || state.source === 'hub') {
      catalogStatsEl.textContent = '';
      return;
    }

    const filtered = getFilteredCatalog();
    catalogStatsEl.textContent = `表示中：${filtered.length}作品（再生可否は地域・配信期間・端末により異なります）`;

    // 絞り込み中（特定のソースまたはジャンル選択時）は一覧グリッド表示
    if (state.source !== 'all' || state.genre !== 'all') {
      const heading = `${state.source === 'all' ? 'すべて' : sourceLabel(state.source)} / ${state.genre === 'all' ? '全ジャンル' : state.genre}`;
      appendRow(heading, filtered, { grid: true });
      if (!filtered.length) {
        rowsContainer.innerHTML = `<div class="media-row"><p style="color:var(--text-muted)">該当する作品が見つかりませんでした。別のジャンルまたはソースを選択してください。</p></div>`;
      }
      return;
    }

    // ホーム：MovieHub TV風のキュレーション行
    const resumeItems = Object.entries(state.progress)
      .filter(([, p]) => p && p.time > 5 && (!p.duration || p.time < p.duration - 15))
      .sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0))
      .map(([id]) => CATALOG.find((c) => c.id === id))
      .filter(Boolean);
    if (resumeItems.length) {
      appendRow('つづきから観る', resumeItems);
    }

    const wlItems = state.watchlist
      .map((id) => CATALOG.find((c) => c.id === id))
      .filter(Boolean);
    if (wlItems.length) {
      appendRow('マイリスト', wlItems);
    }

    const ytAnime = CATALOG.filter((it) => it.source === 'youtube' && it.genres.includes('アニメ') && !it.genres.includes('予告編'));
    const ytTrailers = CATALOG.filter((it) => it.source === 'youtube' && it.genres.includes('予告編'));
    const archiveMovies = CATALOG.filter((it) => /^https:\/\/archive\.org\//.test(it.streamUrl || ''));
    const openBlender = CATALOG.filter((it) => it.source === 'open' && !it.id.startsWith('nasa-'));
    const nasaVideos = CATALOG.filter((it) => it.id.startsWith('nasa-'));

    appendRow('公式YouTubeのアニメ本編（配信地域・期間により変動）', ytAnime, {
      moreLabel: 'YouTube公式をすべて →',
      onMore: () => { state.source = 'youtube'; renderAll(); }
    });
    appendRow('話題の劇場版・映画公式予告編', ytTrailers);
    appendRow('アーカイブで観るオープン映画', archiveMovies, {
      moreLabel: 'アーカイブをすべて →',
      onMore: () => { state.source = 'archive'; renderAll(); }
    });
    appendRow('世界の名作オープンアニメ・3DCG映画', openBlender, {
      moreLabel: 'オープン映像をすべて →',
      onMore: () => { state.source = 'open'; renderAll(); }
    });
    appendRow('NASA公式 宇宙ドキュメンタリー（シネマ音響対応）', nasaVideos);
  }

  function renderPanelsVisibility() {
    localPanel.classList.toggle('hidden', state.source !== 'local');
    hubPanel.classList.toggle('hidden', state.source !== 'hub');
    homeHubPreview.classList.toggle('hidden', state.source === 'hub' || state.source === 'local');
  }

  function renderHomeServiceStrip() {
    homeServiceStrip.innerHTML = SERVICES.slice(0, 8).map((s) => `
      <a class="service-card" href="${escapeHtml(s.homeUrl)}" target="_blank" rel="noopener noreferrer" data-focusable>
        <div class="service-logo" style="background:${s.color};color:${s.textDark ? '#0b0e14' : '#fff'};${s.accent ? `border-color:${s.accent};color:${s.accent}` : ''}">${escapeHtml(s.short)}</div>
        <div class="service-info">
          <div class="service-name">${escapeHtml(s.name)}</div>
          <div class="service-type">${escapeHtml(s.type)}</div>
        </div>
      </a>
    `).join('');
  }

  /* ============================================================
     公式配信ハブ（どこで観れる？）
     ============================================================ */
  function renderHub() {
    const q = (state.hubQuery || '').trim();
    $('hubSearchInput').value = q;
    $('hubQueryNote').textContent = q
      ? `「${q}」の公式検索リンク（配信の有無は各サービスで確認してください）`
      : '各サービスのトップページを開きます';

    $('serviceGrid').innerHTML = SERVICES.map((s) => {
      const url = q ? s.searchUrl(q) : s.homeUrl;
      return `
        <a class="service-card" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" data-focusable>
          <div class="service-logo" style="background:${s.color};color:${s.textDark ? '#0b0e14' : '#fff'};${s.accent ? `border-color:${s.accent};color:${s.accent}` : ''}">${escapeHtml(s.short)}</div>
          <div class="service-info">
            <div class="service-name">${escapeHtml(s.name)}</div>
            <div class="service-type">${escapeHtml(s.type)}</div>
            <div class="service-note">${escapeHtml(s.note)}</div>
          </div>
        </a>
      `;
    }).join('');

    $('hubTitlesGrid').innerHTML = HUB_TITLES.map((ht) => {
      const links = ht.services.map((sid) => {
        const sv = SERVICES.find((x) => x.id === sid);
        if (!sv) return '';
        return `<a class="hub-svc-btn" href="${escapeHtml(sv.searchUrl(ht.query))}" target="_blank" rel="noopener noreferrer" data-focusable>${escapeHtml(sv.name)} ↗</a>`;
      }).join('');
      return `
        <div class="hub-title-card">
          <div class="hub-title-head">
            <strong>${escapeHtml(ht.title)}</strong>
            <span>${escapeHtml(ht.genre)} / ${escapeHtml(ht.year)}</span>
          </div>
          <div class="hub-title-note">${escapeHtml(ht.note)}</div>
          <div class="hub-links-row">${links}</div>
        </div>
      `;
    }).join('');
  }

  /* ============================================================
     マイリスト & 視聴進捗
     ============================================================ */
  function toggleWatchlist(id) {
    const idx = state.watchlist.indexOf(id);
    if (idx >= 0) {
      state.watchlist.splice(idx, 1);
      showToast('マイリストから削除しました');
    } else {
      state.watchlist.unshift(id);
      showToast('マイリストに追加しました');
    }
    saveJson(STORE_KEYS.watchlist, state.watchlist);
    renderRows();
  }

  function saveProgress(id, time, duration) {
    if (!id || !Number.isFinite(time) || time < 3) return;
    state.progress[id] = {
      time: Math.floor(time),
      duration: Number.isFinite(duration) ? Math.floor(duration) : 0,
      updatedAt: Date.now()
    };
    saveJson(STORE_KEYS.progress, state.progress);
  }

  /* ============================================================
     詳細モーダル
     ============================================================ */
  function openDetail(item) {
    if (!searchModal.classList.contains('hidden')) closeModal(searchModal);
    state.lastTriggerFocus = document.activeElement;
    state.currentDetail = item;
    $('detailBanner').style.backgroundImage = `url("${item.thumb || item.fallbackThumb || ''}")`;
    $('detailBadges').innerHTML = `
      <span class="badge badge-playable">アプリ内再生</span>
      <span class="badge ${sourceBadgeClass(item.source)}">${escapeHtml(sourceLabel(item.source))}</span>
      ${item.corsAudio ? '<span class="badge badge-open">Web Audio シネマ音響</span>' : ''}
    `;
    $('detailTitle').textContent = item.title;
    $('detailOriginal').textContent = item.originalTitle && item.originalTitle !== item.title ? item.originalTitle : '';
    $('detailMeta').innerHTML = `
      <span>${escapeHtml(String(item.year || ''))}年</span>
      <span>${escapeHtml(item.runtime || '')}</span>
      <span>${escapeHtml(item.creator || '')}</span>
      <span style="color:var(--text-muted)">${escapeHtml(item.license || '')}</span>
    `;
    $('detailDesc').textContent = item.description || '';

    if (item.playMode === 'youtube' || item.playMode === 'embed') {
      $('detailAudioNote').textContent = '音声：公式埋め込みプレイヤーで再生されます。ブラウザのクロスオリジン制約により、第三者埋め込み動画へのWeb Audioシネマ音響加工は行われません。';
    } else if (item.corsAudio) {
      $('detailAudioNote').textContent = '音声：CORS許可済みのため、自動で「シネマ標準（TOHOシネマズ風EQ＋歪み防止リミッター）」Web Audio音響が適用されます。';
    } else {
      $('detailAudioNote').textContent = '音声：ネイティブ再生（Archive.orgのCORS制約によりWeb Audio加工なし）。';
    }

    const expEl = $('detailExpire');
    if (item.expireNote) {
      expEl.textContent = `配信情報：${item.expireNote}`;
      expEl.classList.remove('hidden');
    } else {
      expEl.classList.add('hidden');
    }

    $('detailTags').innerHTML = [...(item.genres || []), ...(item.tags || [])]
      .map((t) => `<span class="tag-pill">${escapeHtml(t)}</span>`).join('');

    const prog = state.progress[item.id];
    const resumeBtn = $('detailResumeBtn');
    if (prog && prog.time > 10 && (!prog.duration || prog.time < prog.duration - 20)) {
      resumeBtn.hidden = false;
      resumeBtn.textContent = `続きから再生（${formatTime(prog.time)}〜）`;
      resumeBtn.onclick = () => { closeModal(detailModal); openPlayer(item, prog.time); };
    } else {
      resumeBtn.hidden = true;
    }

    $('detailPlayBtn').onclick = () => { closeModal(detailModal); openPlayer(item, 0); };

    const updateWl = () => {
      const saved = state.watchlist.includes(item.id);
      $('detailWatchlistBtn').textContent = saved ? '✓ マイリスト済' : '＋ マイリスト';
    };
    updateWl();
    $('detailWatchlistBtn').onclick = () => { toggleWatchlist(item.id); updateWl(); };

    const extBtn = $('detailExternalBtn');
    if (item.externalUrl) {
      extBtn.href = item.externalUrl;
      extBtn.classList.remove('hidden');
    } else {
      extBtn.classList.add('hidden');
    }

    const related = CATALOG.filter((c) => c.id !== item.id && (c.source === item.source || (c.genres || []).some((g) => (item.genres || []).includes(g)))).slice(0, 4);
    const relWrap = $('detailRelated');
    relWrap.innerHTML = '';
    related.forEach((r) => relWrap.appendChild(createCardEl(r, true)));

    detailModal.classList.remove('hidden');
    setTimeout(() => $('detailPlayBtn').focus(), 40);
  }

  function closeModal(modal) {
    if (!modal || modal.classList.contains('hidden')) return;
    modal.classList.add('hidden');
    if (state.lastTriggerFocus && typeof state.lastTriggerFocus.focus === 'function') {
      try { state.lastTriggerFocus.focus(); } catch (_) {}
    }
  }

  /* ============================================================
     統合プレイヤー（YouTube / PeerTube埋め込み / Direct MP4 / HLS / ローカル）
     ============================================================ */
  function hideBothVideos() {
    corsVideoEl.pause();
    corsVideoEl.style.display = 'none';
    plainVideoEl.pause();
    plainVideoEl.style.display = 'none';
    if (state.hlsInstance) {
      try { state.hlsInstance.destroy(); } catch (_) {}
      state.hlsInstance = null;
    }
  }

  function openPlayer(item, startAt = 0) {
    state.lastTriggerFocus = document.activeElement;
    state.currentPlaying = item;
    playerOverlay.classList.remove('hidden');
    playerError.classList.add('hidden');
    playerLoading.classList.remove('hidden');
    playerLoadingText.textContent = '映像を読み込んでいます…';
    subtitleOverlay.classList.add('hidden');
    subtitleOverlay.innerHTML = '';

    playerTitle.textContent = item.title;
    playerSourcePill.textContent = sourceLabel(item.source || 'local');

    if (item.externalUrl) {
      playerExternalLink.href = item.externalUrl;
      playerExternalLink.classList.remove('hidden');
      playerErrorExtBtn.href = item.externalUrl;
      playerErrorExtBtn.classList.remove('hidden');
    } else {
      playerExternalLink.classList.add('hidden');
      playerErrorExtBtn.classList.add('hidden');
    }

    hideBothVideos();
    embedFrame.src = 'about:blank';
    embedFrame.style.display = 'none';

    if (item.playMode === 'youtube') {
      nativeControls.classList.add('hidden');
      embedControlsHint.classList.remove('hidden');
      playerAudioStatus.textContent = '公式埋め込み再生（Web Audio加工なし）';
      playerAudioStatus.className = 'audio-status native-only';

      embedFrame.style.display = 'block';
      const origin = location.protocol.startsWith('http') ? `&origin=${encodeURIComponent(location.origin)}` : '';
      const startParam = startAt > 5 ? `&start=${Math.floor(startAt)}` : '';
      embedFrame.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(item.youtubeId)}?autoplay=1&rel=0&modestbranding=1&hl=ja&playsinline=1&enablejsapi=1${origin}${startParam}`;
      setTimeout(() => playerLoading.classList.add('hidden'), 1100);
      state.activeVideoEl = null;
      return;
    }

    if (item.playMode === 'embed') {
      nativeControls.classList.add('hidden');
      embedControlsHint.classList.remove('hidden');
      playerAudioStatus.textContent = '公式埋め込み再生（Web Audio加工なし）';
      playerAudioStatus.className = 'audio-status native-only';

      embedFrame.style.display = 'block';
      const sep = item.embedUrl.includes('?') ? '&' : '?';
      embedFrame.src = `${item.embedUrl}${sep}autoplay=1&title=0&warningTitle=0`;
      setTimeout(() => playerLoading.classList.add('hidden'), 1200);
      state.activeVideoEl = null;
      return;
    }

    // HTML5 <video>（Web Audio対応用 or 通常Archive.org用を厳密に使い分け）
    const useCors = Boolean(item.corsAudio);
    const vid = useCors ? corsVideoEl : plainVideoEl;
    state.activeVideoEl = vid;
    vid.style.display = 'block';
    nativeControls.classList.remove('hidden');
    embedControlsHint.classList.add('hidden');
    audioPresetWrap.classList.toggle('hidden', !useCors);

    if (useCors) {
      const ok = window.CinemaAudioEngine && window.CinemaAudioEngine.attach(corsVideoEl);
      if (ok) {
        const presetInfo = window.CinemaAudioEngine.getPresetInfo();
        audioPresetSelect.value = presetInfo.id;
        playerAudioStatus.textContent = `Web Audio：${presetInfo.label}`;
        playerAudioStatus.className = 'audio-status active-wa';
      } else {
        playerAudioStatus.textContent = 'ネイティブ高音質再生';
        playerAudioStatus.className = 'audio-status native-only';
      }
    } else {
      playerAudioStatus.textContent = 'ネイティブ再生（CORS制約によりWeb Audio加工なし）';
      playerAudioStatus.className = 'audio-status native-only';
    }

    const src = item.streamUrl;
    const isHls = /\.m3u8(\?|$)/i.test(src);

    if (isHls && window.Hls && window.Hls.isSupported()) {
      const hls = new window.Hls({ enableWorker: true });
      state.hlsInstance = hls;
      hls.loadSource(src);
      hls.attachMedia(vid);
      hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
        if (startAt > 5) vid.currentTime = startAt;
        vid.play().catch(() => null);
      });
      hls.on(window.Hls.Events.ERROR, (_, data) => {
        if (data && data.fatal) {
          showPlayerError('HLSストリームの読み込みに失敗しました。URLとCORS設定をご確認ください。');
        }
      });
    } else {
      vid.src = src;
      if (startAt > 5) {
        vid.addEventListener('loadedmetadata', function onMeta() {
          vid.removeEventListener('loadedmetadata', onMeta);
          try { vid.currentTime = startAt; } catch (_) {}
        });
      }
      vid.play().catch(() => {
        playerLoading.classList.add('hidden');
      });
    }

    applySubPrefs();
    setTimeout(() => $('ctrlPlayPauseBtn').focus(), 80);
  }

  function showPlayerError(msg) {
    playerLoading.classList.add('hidden');
    playerErrorMsg.textContent = msg;
    playerError.classList.remove('hidden');
  }

  function closePlayer() {
    if (state.currentPlaying && state.activeVideoEl && state.activeVideoEl.currentTime > 3) {
      saveProgress(state.currentPlaying.id, state.activeVideoEl.currentTime, state.activeVideoEl.duration);
    }
    hideBothVideos();
    corsVideoEl.removeAttribute('src');
    plainVideoEl.removeAttribute('src');
    embedFrame.src = 'about:blank';
    embedFrame.style.display = 'none';
    state.activeVideoEl = null;
    state.currentPlaying = null;
    playerOverlay.classList.add('hidden');
    renderRows();
    if (state.lastTriggerFocus && typeof state.lastTriggerFocus.focus === 'function') {
      try { state.lastTriggerFocus.focus(); } catch (_) {}
    }
  }

  function bindVideoEvents(vid) {
    vid.addEventListener('canplay', () => {
      if (state.activeVideoEl === vid) playerLoading.classList.add('hidden');
    });
    vid.addEventListener('waiting', () => {
      if (state.activeVideoEl === vid) {
        playerLoadingText.textContent = 'バッファリング中…';
        playerLoading.classList.remove('hidden');
      }
    });
    vid.addEventListener('playing', () => {
      if (state.activeVideoEl === vid) {
        playerLoading.classList.add('hidden');
        if (vid === corsVideoEl && window.CinemaAudioEngine) window.CinemaAudioEngine.resume();
        $('ctrlPlayPauseBtn').textContent = '一時停止';
      }
    });
    vid.addEventListener('pause', () => {
      if (state.activeVideoEl === vid) $('ctrlPlayPauseBtn').textContent = '再生';
    });
    vid.addEventListener('error', () => {
      if (state.activeVideoEl === vid && vid.getAttribute('src')) {
        showPlayerError('通信エラー、またはこの形式・URLがブラウザで直接再生できませんでした。下のボタンから公式ページでお試しください。');
      }
    });
    vid.addEventListener('timeupdate', () => {
      if (state.activeVideoEl !== vid) return;
      const t = vid.currentTime || 0;
      const d = vid.duration || 0;
      timeCurrent.textContent = formatTime(t);
      timeDuration.textContent = formatTime(d);
      if (d > 0) seekBar.value = String(Math.round((t / d) * 1000));
      renderSubtitleAt(t);

      // 5秒ごとに視聴位置を自動保存
      state.saveTick++;
      if (state.saveTick % 12 === 0 && state.currentPlaying && state.currentPlaying.id) {
        saveProgress(state.currentPlaying.id, t, d);
      }
    });
  }

  bindVideoEvents(corsVideoEl);
  bindVideoEvents(plainVideoEl);

  /* ============================================================
     字幕（SRT / VTT パーサー＆テレビ表示）
     ============================================================ */
  function parseSubTime(ts) {
    const m = ts.trim().replace(',', '.').match(/(?:(\d+):)?(\d{2}):(\d{2})\.(\d{1,3})/);
    if (!m) return 0;
    return Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, '0')) / 1000;
  }

  function parseSubtitles(text) {
    const clean = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const blocks = clean.split(/\n{2,}/);
    const cues = [];
    for (const block of blocks) {
      const lines = block.trim().split('\n');
      const timeIdx = lines.findIndex((l) => l.includes('-->'));
      if (timeIdx < 0) continue;
      const parts = lines[timeIdx].split('-->');
      if (parts.length < 2) continue;
      const start = parseSubTime(parts[0]);
      const end = parseSubTime(parts[1].trim().split(/\s+/)[0]);
      const body = lines.slice(timeIdx + 1).join('\n').replace(/<[^>]+>/g, '').trim();
      if (body && end > start) cues.push({ start, end, text: body });
    }
    return cues;
  }

  function renderSubtitleAt(t) {
    if (!state.subEnabled || !state.subCues.length) {
      subtitleOverlay.classList.add('hidden');
      return;
    }
    const cue = state.subCues.find((c) => t >= c.start && t <= c.end);
    if (cue) {
      subtitleOverlay.innerHTML = `<span>${escapeHtml(cue.text)}</span>`;
      subtitleOverlay.classList.remove('hidden');
    } else {
      subtitleOverlay.classList.add('hidden');
    }
  }

  function applySubPrefs() {
    subtitleOverlay.className = `subtitle-overlay pos-${state.subPrefs.pos} size-${state.subPrefs.size} bg-${state.subPrefs.bg} hidden`;
    $('subSizeSelect').value = state.subPrefs.size;
    $('subPosSelect').value = state.subPrefs.pos;
    $('subBgSelect').value = state.subPrefs.bg;
    saveJson(STORE_KEYS.subPrefs, state.subPrefs);
  }

  function readSubtitleFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const buf = reader.result;
      let text = '';
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
      } catch (_) {
        text = new TextDecoder('shift-jis').decode(buf);
      }
      state.subCues = parseSubtitles(text);
      state.subEnabled = true;
      $('subtitleName').textContent = `${file.name}（${state.subCues.length}行読込済）`;
      showToast(`字幕「${file.name}」を読み込みました（${state.subCues.length}行）`);
    };
    reader.readAsArrayBuffer(file);
  }

  /* ローカル動画の読み込み */
  function loadLocalVideoFile(file) {
    if (!file) return;
    const objUrl = URL.createObjectURL(file);
    $('localVideoName').textContent = file.name;
    const entry = {
      id: `local-${file.name}-${file.size}`,
      source: 'local',
      playable: true,
      playMode: 'video',
      corsAudio: true,
      streamUrl: objUrl,
      title: file.name,
      creator: '自分の端末ファイル',
      year: new Date().getFullYear(),
      runtime: 'ローカル再生'
    };
    openPlayer(entry, (state.progress[entry.id] && state.progress[entry.id].time) || 0);
  }

  function addLocalUrlHistory(url) {
    state.localHistory = [url, ...state.localHistory.filter((u) => u !== url)].slice(0, 6);
    saveJson(STORE_KEYS.localHistory, state.localHistory);
    renderLocalHistory();
  }

  function renderLocalHistory() {
    const el = $('localHistorySection');
    if (!state.localHistory.length) {
      el.innerHTML = '';
      return;
    }
    el.innerHTML = `
      <h3 class="sub-heading">最近再生したカスタムURL</h3>
      <div class="hub-links-row">
        ${state.localHistory.map((u) => `
          <button class="hub-svc-btn" data-hist-url="${escapeHtml(u)}" data-focusable>${escapeHtml(u.slice(0, 56))}${u.length > 56 ? '…' : ''}</button>
        `).join('')}
      </div>
    `;
    el.querySelectorAll('[data-hist-url]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const u = btn.dataset.histUrl;
        $('customUrlInput').value = u;
        playCustomUrl(u);
      });
    });
  }

  function playCustomUrl(raw) {
    const u = (raw || '').trim();
    if (!/^https?:\/\//i.test(u)) {
      showToast('http:// または https:// から始まるURLを入力してください');
      return;
    }
    addLocalUrlHistory(u);
    openPlayer({
      id: `custom-${u}`,
      source: 'local',
      playable: true,
      playMode: 'video',
      // 外部URLはCORSブロックを避けるため既定では非CORS直接再生（.m3u8含む）
      corsAudio: false,
      streamUrl: u,
      title: u.split('/').pop().split('?')[0] || 'カスタムURL動画',
      creator: 'ユーザー指定URL',
      externalUrl: u
    }, 0);
  }

  /* ============================================================
     検索・五十音オンスクリーンキーボード（テレビリモコン用）
     ============================================================ */
  const KANA_SETS = {
    hira: [
      'あ','い','う','え','お','か','き','く','け','こ',
      'さ','し','す','せ','そ','た','ち','つ','て','と',
      'な','に','ぬ','ね','の','は','ひ','ふ','へ','ほ',
      'ま','み','む','め','も','や','ゆ','よ','ら','り',
      'る','れ','ろ','わ','を','ん','が','ぎ','ぐ','げ',
      'ご','ざ','じ','ず','ぜ','ぞ','だ','で','ど','ば',
      'び','ぶ','べ','ぼ','ぱ','ぴ','ぷ','ぺ','ぽ','ー'
    ],
    kata: [
      'ア','イ','ウ','エ','オ','カ','キ','ク','ケ','コ',
      'サ','シ','ス','セ','ソ','タ','チ','ツ','テ','ト',
      'ナ','ニ','ヌ','ネ','ノ','ハ','ヒ','フ','ヘ','ホ',
      'マ','ミ','ム','メ','モ','ヤ','ユ','ヨ','ラ','リ',
      'ル','レ','ロ','ワ','ヲ','ン','ガ','ギ','グ','ゲ',
      'ゴ','ザ','ジ','ズ','ゼ','ゾ','ダ','デ','ド','バ',
      'ビ','ブ','ベ','ボ','パ','ピ','プ','ペ','ポ','ー'
    ],
    alpha: [
      'A','B','C','D','E','F','G','H','I','J',
      'K','L','M','N','O','P','Q','R','S','T',
      'U','V','W','X','Y','Z','0','1','2','3',
      '4','5','6','7','8','9',' ','・','-','!'
    ]
  };

  const QUICK_KEYWORDS = ['コナン', 'カイジ', 'スパイダーマン', 'ガンダム', 'NASA', 'シンテル', 'スーパーマン', 'ドラえもん'];

  function renderKanaGrid() {
    const keys = KANA_SETS[state.kanaMode] || KANA_SETS.hira;
    $('kanaGrid').innerHTML = keys.map((k) => `
      <button class="kana-key" data-ch="${escapeHtml(k)}" data-focusable>${escapeHtml(k === ' ' ? '空白' : k)}</button>
    `).join('');
    $('kanaGrid').querySelectorAll('.kana-key').forEach((btn) => {
      btn.addEventListener('click', () => {
        const inp = $('searchInput');
        inp.value += btn.dataset.ch;
        renderSearchResults();
      });
    });
  }

  function renderSearchResults() {
    const q = $('searchInput').value.trim();
    if (state.searchTarget === 'hub') {
      state.hubQuery = q;
      renderHub();
    }
    const list = CATALOG.filter((it) => matchesQuery(it, q));
    $('searchResultsHead').textContent = q
      ? `「${q}」の検索結果：${list.length}作品（再生可否は地域・配信期間・端末によります）`
      : `おすすめ作品：${list.length}作品`;
    const grid = $('searchResultsGrid');
    grid.innerHTML = '';
    list.slice(0, 24).forEach((it) => grid.appendChild(createCardEl(it, true)));
  }

  function openSearch(target = 'global') {
    state.lastTriggerFocus = document.activeElement;
    state.searchTarget = target;
    searchModal.classList.remove('hidden');
    $('searchQuickChips').innerHTML = QUICK_KEYWORDS.map((kw) => `
      <button class="genre-chip" data-kw="${escapeHtml(kw)}" data-focusable>${escapeHtml(kw)}</button>
    `).join('');
    $('searchQuickChips').querySelectorAll('[data-kw]').forEach((b) => {
      b.addEventListener('click', () => {
        $('searchInput').value = b.dataset.kw;
        renderSearchResults();
      });
    });
    renderKanaGrid();
    renderSearchResults();
    setTimeout(() => $('searchInput').focus(), 40);
  }

  /* ============================================================
     空間リモコン（矢印キー / D-pad / Enter / Esc / Back）ナビゲーション
     ============================================================ */
  function getActiveScope() {
    if (!castModal.classList.contains('hidden')) return castModal;
    if (!playerOverlay.classList.contains('hidden')) return playerOverlay;
    if (!searchModal.classList.contains('hidden')) return searchModal;
    if (!detailModal.classList.contains('hidden')) return detailModal;
    return document.body;
  }

  function isVisible(el) {
    if (!el || el.disabled || el.hidden) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && window.getComputedStyle(el).visibility !== 'hidden';
  }

  function moveSpatialFocus(dir) {
    const scope = getActiveScope();
    const candidates = Array.from(scope.querySelectorAll('[data-focusable]')).filter(isVisible);
    if (!candidates.length) return;

    const current = document.activeElement;
    if (!current || !scope.contains(current) || !current.hasAttribute('data-focusable')) {
      candidates[0].focus();
      return;
    }

    const r0 = current.getBoundingClientRect();
    const cx = r0.left + r0.width / 2;
    const cy = r0.top + r0.height / 2;

    let best = null;
    let bestScore = Infinity;

    for (const el of candidates) {
      if (el === current) continue;
      const r = el.getBoundingClientRect();
      const tx = r.left + r.width / 2;
      const ty = r.top + r.height / 2;
      const dx = tx - cx;
      const dy = ty - cy;

      if (dir === 'right' && dx <= 6) continue;
      if (dir === 'left' && dx >= -6) continue;
      if (dir === 'down' && dy <= 6) continue;
      if (dir === 'up' && dy >= -6) continue;

      const primary = (dir === 'left' || dir === 'right') ? Math.abs(dx) : Math.abs(dy);
      const secondary = (dir === 'left' || dir === 'right') ? Math.abs(dy) : Math.abs(dx);
      const score = primary + secondary * 2.8;
      if (score < bestScore) {
        bestScore = score;
        best = el;
      }
    }

    if (best) {
      best.focus({ preventScroll: false });
      best.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
    }
  }

  function toggleFullscreen() {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => null);
    } else {
      document.exitFullscreen?.().catch(() => null);
    }
  }

  function triggerRemoteCast() {
    const vid = state.activeVideoEl;
    if (vid && vid.remote && typeof vid.remote.prompt === 'function') {
      vid.remote.prompt().catch(() => {
        castModal.classList.remove('hidden');
      });
    } else {
      castModal.classList.remove('hidden');
    }
  }

  document.addEventListener('keydown', (e) => {
    const tag = (e.target && e.target.tagName) || '';
    const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

    // Esc / Backspace（入力欄外）でモーダルやプレイヤーを閉じる
    if (e.key === 'Escape' || (e.key === 'Backspace' && !isTyping)) {
      if (!castModal.classList.contains('hidden')) { e.preventDefault(); closeModal(castModal); return; }
      if (!playerOverlay.classList.contains('hidden')) { e.preventDefault(); closePlayer(); return; }
      if (!searchModal.classList.contains('hidden')) { e.preventDefault(); closeModal(searchModal); return; }
      if (!detailModal.classList.contains('hidden')) { e.preventDefault(); closeModal(detailModal); return; }
    }

    // プレイヤー再生中のショートカット
    if (!playerOverlay.classList.contains('hidden') && !isTyping) {
      const vid = state.activeVideoEl;
      if (e.key === ' ' && vid) {
        e.preventDefault();
        vid.paused ? vid.play().catch(() => null) : vid.pause();
        return;
      }
      if ((e.key === 'f' || e.key === 'F')) {
        e.preventDefault();
        toggleFullscreen();
        return;
      }
      if ((e.key === 'c' || e.key === 'C') && vid) {
        e.preventDefault();
        state.subEnabled = !state.subEnabled;
        showToast(state.subEnabled ? '字幕：表示' : '字幕：非表示');
        return;
      }
      if ((e.key === 'm' || e.key === 'M') && vid) {
        e.preventDefault();
        vid.muted = !vid.muted;
        showToast(vid.muted ? 'ミュート ON' : 'ミュート OFF');
        return;
      }
    }

    if ((e.key === 'f' || e.key === 'F') && !isTyping) {
      toggleFullscreen();
      return;
    }

    // 矢印キーによる空間フォーカス移動（入力欄内の左右移動は妨げない）
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
      if (tag === 'SELECT' && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) return;
      if (isTyping && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return;
      if (e.target && e.target.type === 'range') return;
      e.preventDefault();
      const map = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
      moveSpatialFocus(map[e.key]);
    }
  });

  /* ============================================================
     イベント配線
     ============================================================ */
  function wireEvents() {
    window.addEventListener('scroll', () => {
      topbar.classList.toggle('scrolled', window.scrollY > 24);
    });

    $('brandBtn').addEventListener('click', () => {
      state.source = 'all';
      state.genre = 'all';
      renderAll();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    $('openSearchBtn').addEventListener('click', () => openSearch('global'));
    $('hubKanaBtn').addEventListener('click', () => openSearch('hub'));
    $('searchCloseBtn').addEventListener('click', () => closeModal(searchModal));
    $('detailCloseBtn').addEventListener('click', () => closeModal(detailModal));
    $('castCloseBtn').addEventListener('click', () => closeModal(castModal));
    $('openCastBtn').addEventListener('click', () => {
      state.lastTriggerFocus = document.activeElement;
      $('appFixedUrl').textContent = location.href;
      castModal.classList.remove('hidden');
    });
    $('openHubTabBtn').addEventListener('click', () => {
      state.source = 'hub';
      renderAll();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    $('fullscreenBtn').addEventListener('click', toggleFullscreen);
    $('copyUrlBtn').addEventListener('click', () => {
      navigator.clipboard?.writeText(location.href).then(() => showToast('固定URLをコピーしました')).catch(() => showToast('URLを長押ししてコピーしてください'));
    });

    // モーダル背景クリックで閉じる
    [detailModal, searchModal, castModal].forEach((m) => {
      m.addEventListener('click', (e) => {
        if (e.target === m) closeModal(m);
      });
    });

    // 検索操作
    $('searchInput').addEventListener('input', renderSearchResults);
    $('searchBackspaceBtn').addEventListener('click', () => {
      const inp = $('searchInput');
      inp.value = inp.value.slice(0, -1);
      renderSearchResults();
    });
    $('searchClearBtn').addEventListener('click', () => {
      $('searchInput').value = '';
      renderSearchResults();
    });
    document.querySelectorAll('.kana-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        state.kanaMode = tab.dataset.kbd;
        document.querySelectorAll('.kana-tab').forEach((t) => t.classList.toggle('active', t === tab));
        renderKanaGrid();
      });
    });

    // 公式配信ハブ検索
    $('hubApplyBtn').addEventListener('click', () => {
      state.hubQuery = $('hubSearchInput').value.trim();
      renderHub();
      showToast('各公式サービスの検索リンクを更新しました');
    });
    $('hubSearchInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        state.hubQuery = $('hubSearchInput').value.trim();
        renderHub();
      }
    });

    // ローカル動画 & 字幕
    $('localVideoInput').addEventListener('change', (e) => {
      const f = e.target.files && e.target.files[0];
      if (f) loadLocalVideoFile(f);
    });
    document.querySelectorAll('label.file-label').forEach((label) => {
      label.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          label.querySelector('input[type="file"]')?.click();
        }
      });
    });
    const dz = $('videoDropZone');
    dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('dragover'); });
    dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
    dz.addEventListener('drop', (e) => {
      e.preventDefault();
      dz.classList.remove('dragover');
      const f = e.dataTransfer?.files?.[0];
      if (!f) return;
      if (/\.(srt|vtt)$/i.test(f.name)) readSubtitleFile(f);
      else loadLocalVideoFile(f);
    });
    $('playCustomUrlBtn').addEventListener('click', () => playCustomUrl($('customUrlInput').value));
    $('subtitleInput').addEventListener('change', (e) => readSubtitleFile(e.target.files?.[0]));
    ['subSizeSelect', 'subPosSelect', 'subBgSelect'].forEach((id) => {
      $(id).addEventListener('change', () => {
        state.subPrefs.size = $('subSizeSelect').value;
        state.subPrefs.pos = $('subPosSelect').value;
        state.subPrefs.bg = $('subBgSelect').value;
        applySubPrefs();
      });
    });

    // プレイヤーHUD操作
    $('playerBackBtn').addEventListener('click', closePlayer);
    $('playerErrorCloseBtn').addEventListener('click', closePlayer);
    $('playerFsBtn').addEventListener('click', toggleFullscreen);
    $('playerCastBtn').addEventListener('click', triggerRemoteCast);

    $('ctrlPlayPauseBtn').addEventListener('click', () => {
      const vid = state.activeVideoEl;
      if (!vid) return;
      vid.paused ? vid.play().catch(() => null) : vid.pause();
    });
    $('ctrlRewindBtn').addEventListener('click', () => {
      if (state.activeVideoEl) state.activeVideoEl.currentTime = Math.max(0, state.activeVideoEl.currentTime - 10);
    });
    $('ctrlForwardBtn').addEventListener('click', () => {
      if (state.activeVideoEl) state.activeVideoEl.currentTime = Math.min(state.activeVideoEl.duration || Infinity, state.activeVideoEl.currentTime + 10);
    });
    $('ctrlMuteBtn').addEventListener('click', () => {
      if (!state.activeVideoEl) return;
      state.activeVideoEl.muted = !state.activeVideoEl.muted;
      $('ctrlMuteBtn').textContent = state.activeVideoEl.muted ? '消音中' : '音量';
    });
    volumeBar.addEventListener('input', () => {
      if (state.activeVideoEl) state.activeVideoEl.volume = Number(volumeBar.value);
    });
    seekBar.addEventListener('input', () => {
      const vid = state.activeVideoEl;
      if (vid && vid.duration > 0) {
        vid.currentTime = (Number(seekBar.value) / 1000) * vid.duration;
      }
    });
    audioPresetSelect.addEventListener('change', () => {
      if (window.CinemaAudioEngine) {
        window.CinemaAudioEngine.applyPreset(audioPresetSelect.value);
        const info = window.CinemaAudioEngine.getPresetInfo();
        playerAudioStatus.textContent = `Web Audio：${info.label}`;
        showToast(`音響モード：${info.label}`);
      }
    });
    $('ctrlSubToggleBtn').addEventListener('click', () => {
      if (!state.subCues.length) {
        showToast('「自分の動画」タブからSRT/VTT字幕を読み込めます');
        return;
      }
      state.subEnabled = !state.subEnabled;
      showToast(state.subEnabled ? '字幕：表示' : '字幕：非表示');
    });
    $('ctrlPipBtn').addEventListener('click', () => {
      const vid = state.activeVideoEl;
      if (!vid || !document.pictureInPictureEnabled) {
        showToast('このブラウザでは小窓（PiP）表示が非対応です');
        return;
      }
      if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => null);
      else vid.requestPictureInPicture().catch(() => showToast('小窓表示を開始できませんでした'));
    });
  }

  function renderAll() {
    renderSourceChips();
    renderHero();
    renderGenreChips();
    renderPanelsVisibility();
    renderRows();
    renderHub();
    renderHomeServiceStrip();
    renderLocalHistory();
  }

  function startHeroRotation() {
    clearInterval(state.heroTimer);
    state.heroTimer = setInterval(() => {
      if (state.source === 'all' && playerOverlay.classList.contains('hidden') && detailModal.classList.contains('hidden')) {
        state.heroIndex = (state.heroIndex + 1) % state.heroItems.length;
        renderHero();
      }
    }, 9000);
  }

  function registerServiceWorker() {
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js?v=1.0.3').catch(() => null);
    }
  }

  /* 初期化 */
  applySubPrefs();
  renderAll();
  wireEvents();
  startHeroRotation();
  registerServiceWorker();
})();
