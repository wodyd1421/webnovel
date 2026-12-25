(() => {
  'use strict';

  const STORAGE_KEYS = {
    settings: 'necro_socket_settings_v1',
    progress: 'necro_socket_progress_v1',
    readMap: 'necro_socket_read_v1',
    bookmarks: 'necro_socket_bookmarks_v1',
    lastRead: 'necro_socket_last_v1',
    lastReadByNovel: 'my_novel_archive_last_by_novel_v1',
  };

  const DEFAULT_SETTINGS = {
    theme: 'amoled',
    font: 'sans',
    width: 'wide',
    size: 18,
    lineHeight: 1.85,
    paraGap: 1.05,
  };

  const READER_WIDTHS = {
    narrow: '720px',
    medium: '960px',
    wide: '1180px',
    full: '100%',
  };

  const FONT_FAMILIES = {
    sans: "'Noto Sans KR', -apple-system, BlinkMacSystemFont, sans-serif",
    serif: "'Noto Serif KR', Georgia, serif",
    batang: "'Gowun Batang', 'Noto Serif KR', serif",
  };

  const THEME_COLORS = {
    amoled: '#090b10',
    noir: '#111622',
    sepia: '#f4eee1',
    light: '#fafafa',
  };

  const state = {
    manifest: null,
    activeNovelId: null,
    activeEditionId: null,
    tocCache: {},
    chunkCache: {},
    currentEp: null,
    sortDesc: false,
    onlyBookmarked: false,
    selectedArc: 'all',
    searchQuery: '',
    hudHidden: false,
    settings: loadJSON(STORAGE_KEYS.settings, DEFAULT_SETTINGS),
    progress: loadJSON(STORAGE_KEYS.progress, {}),
    readMap: loadJSON(STORAGE_KEYS.readMap, {}),
    bookmarks: loadJSON(STORAGE_KEYS.bookmarks, {}),
    lastRead: loadJSON(STORAGE_KEYS.lastRead, null),
    lastReadByNovel: loadJSON(STORAGE_KEYS.lastReadByNovel, {}),
  };

  const $ = (id) => document.getElementById(id);

  function loadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return structuredClone(fallback);
      const parsed = JSON.parse(raw);
      if (fallback && typeof fallback === 'object' && !Array.isArray(fallback)) {
        return { ...fallback, ...parsed };
      }
      return parsed;
    } catch {
      return structuredClone(fallback);
    }
  }

  function saveJSON(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
    } catch {
      // Ignore storage quota issues
    }
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
  }

  function escapeHTML(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatChars(n) {
    return n >= 1000 ? `${(n / 1000).toFixed(1)}천자` : `${n}자`;
  }

  function renderWebtoonBody(panels) {
    if (!Array.isArray(panels) || !panels.length) {
      return '<div class="empty-box">등록된 웹툰 컷이 없습니다.</div>';
    }
    const html = panels
      .map((panel, idx) => {
        const bands = { top: [], mid: [], bottom: [] };
        for (const ov of panel.overlays || []) {
          const pos = ov.pos || 'bottom';
          let band = 'bottom';
          if (pos.startsWith('top')) band = 'top';
          else if (pos.startsWith('mid')) band = 'mid';

          let align = 'wt-align-center';
          if (pos.endsWith('left')) align = 'wt-align-left';
          else if (pos.endsWith('right')) align = 'wt-align-right';

          let inner = '';
          if (ov.type === 'narration') {
            inner = `<div class="wt-item wt-narration ${align}">${escapeHTML(ov.text)}</div>`;
          } else if (ov.type === 'speech') {
            const spk = ov.speaker ? `<span class="wt-speaker-tag">${escapeHTML(ov.speaker)}</span><br/>` : '';
            inner = `<div class="wt-item wt-speech ${align}">${spk}${escapeHTML(ov.text)}</div>`;
          } else if (ov.type === 'thought') {
            inner = `<div class="wt-item wt-thought ${align}">${escapeHTML(ov.text)}</div>`;
          } else if (ov.type === 'mugi') {
            inner = `<div class="wt-item wt-mugi ${align}">${escapeHTML(ov.text)}</div>`;
          } else if (ov.type === 'system') {
            inner = `<div class="wt-item wt-system ${align}">${escapeHTML(ov.text)}</div>`;
          } else if (ov.type === 'outergod') {
            inner = `<div class="wt-item wt-outergod ${align}">${escapeHTML(ov.text)}</div>`;
          } else if (ov.type === 'sfx') {
            const sfxCls = ov.style ? `sfx-${escapeHTML(ov.style)}` : '';
            inner = `<div class="wt-item wt-sfx ${sfxCls} ${align}">${escapeHTML(ov.text)}</div>`;
          }
          if (inner) bands[band].push(inner);
        }

        const effectAttr = panel.effect && panel.effect !== 'none' ? ` data-effect="${escapeHTML(panel.effect)}"` : '';
        const loadingAttr = idx < 2 ? 'eager' : 'lazy';
        const imgSrc = `${panel.img}?v=${CACHE_BUST}`;
        let block = `
          <figure class="wt-panel"${effectAttr}>
            <span class="wt-panel-num">${idx + 1} / ${panels.length}</span>
            <img class="wt-panel-img" src="${escapeHTML(imgSrc)}" alt="${escapeHTML(panel.scene || `컷 ${idx + 1}`)}" loading="${loadingAttr}" decoding="async" />
            <div class="wt-overlay-layer">
              <div class="wt-band wt-band-top">${bands.top.join('')}</div>
              <div class="wt-band wt-band-mid">${bands.mid.join('')}</div>
              <div class="wt-band wt-band-bottom">${bands.bottom.join('')}</div>
            </div>
          </figure>
        `;
        for (const beat of panel.afterBeats || []) {
          const bType = beat.type || 'silence';
          block += `<div class="wt-gutter-beat wt-beat-${escapeHTML(bType)}">${escapeHTML(beat.text || '')}</div>`;
        }
        return block;
      })
      .join('\n');
    return `<div class="wt-strip">${html}</div>`;
  }

  function epKey(edId, epNum) {
    return `${edId}:${epNum}`;
  }

  /* ================= NOVEL / EDITION LOOKUP ================= */
  function getNovels() {
    return state.manifest?.novels || [];
  }

  function getNovel(novelId) {
    return getNovels().find((n) => n.id === novelId) || getNovels()[0];
  }

  function findByEditionId(edId) {
    for (const novel of getNovels()) {
      const ed = (novel.editions || []).find((e) => e.id === edId);
      if (ed) return { novel, ed };
    }
    const firstNovel = getNovels()[0];
    return { novel: firstNovel, ed: firstNovel?.editions?.[0] };
  }

  function getActiveNovel() {
    return getNovel(state.activeNovelId);
  }

  function getActiveEdition() {
    const novel = getActiveNovel();
    return (novel?.editions || []).find((e) => e.id === state.activeEditionId) || novel?.editions?.[0];
  }

  /* ================= SETTINGS ================= */
  function applySettings() {
    const s = state.settings;
    document.documentElement.setAttribute('data-theme', s.theme);
    $('metaThemeColor').setAttribute('content', THEME_COLORS[s.theme] || '#090b10');
    document.documentElement.style.setProperty('--reader-font', FONT_FAMILIES[s.font] || FONT_FAMILIES.sans);
    document.documentElement.style.setProperty('--reader-size', `${s.size}px`);
    document.documentElement.style.setProperty('--reader-lh', String(s.lineHeight));
    document.documentElement.style.setProperty('--reader-para-gap', `${s.paraGap}em`);
    const widthKey = s.width && READER_WIDTHS[s.width] ? s.width : 'wide';
    document.documentElement.style.setProperty('--reader-max-w', READER_WIDTHS[widthKey]);

    document.querySelectorAll('#themePills .theme-pill').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.themeVal === s.theme);
    });
    document.querySelectorAll('#fontPills .font-pill').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.fontVal === s.font);
    });
    document.querySelectorAll('#widthPills .font-pill').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.widthVal === widthKey);
    });
    $('fontSizeSlider').value = s.size;
    $('fontSizeVal').textContent = `${s.size}px`;
    $('lineHeightSlider').value = s.lineHeight;
    $('lineHeightVal').textContent = Number(s.lineHeight).toFixed(2);
    $('paraGapSlider').value = s.paraGap;
    $('paraGapVal').textContent = `${Number(s.paraGap).toFixed(2)}em`;
  }

  /* ================= DATA FETCHING ================= */
  const CACHE_BUST = Date.now();
  const FETCH_OPTS = { cache: 'no-store' };

  async function fetchManifest() {
    const res = await fetch(`./data/manifest.json?v=${CACHE_BUST}`, FETCH_OPTS);
    const raw = await res.json();
    // Backward-compatible wrapper if legacy flat editions format ever appears
    if (!raw.novels && raw.editions) {
      raw.novels = [
        {
          id: 'default',
          title: raw.title || '웹소설',
          titleHtml: escapeHTML(raw.title || '웹소설'),
          englishTitle: raw.englishTitle || 'NOVEL',
          accent: 'crimson',
          cover: './assets/cover.jpg',
          badge: `${raw.editions.length}개 에디션`,
          shortMeta: raw.subtitle || '',
          tags: [],
          editions: raw.editions,
        },
      ];
    }
    state.manifest = raw;

    // Default to newest featured novel unless hash overrides it
    const defaultNovel = getNovels()[0];
    state.activeNovelId = defaultNovel.id;
    state.activeEditionId = defaultNovel.editions[0].id;
  }

  async function getToc(edId) {
    if (!state.tocCache[edId]) {
      const res = await fetch(`./data/${edId}/toc.json?v=${CACHE_BUST}`, FETCH_OPTS);
      state.tocCache[edId] = await res.json();
    }
    return state.tocCache[edId];
  }

  async function getEpisode(edId, epNum) {
    const toc = await getToc(edId);
    const { ed: edMeta } = findByEditionId(edId);
    const chunkSize = edMeta ? edMeta.chunkSize : 10;
    const epEntry = (toc.episodes || []).find((e) => e.num === epNum);
    const startEp = edMeta?.startEpisode || (toc.episodes?.[0]?.num ?? 1);
    const chunkIdx = epEntry?.chunk || Math.floor((epNum - startEp) / chunkSize) + 1;
    const key = `${edId}:${chunkIdx}`;

    if (!state.chunkCache[key]) {
      const padded = String(chunkIdx).padStart(2, '0');
      const res = await fetch(`./data/${edId}/chunk_${padded}.json?v=${CACHE_BUST}`, FETCH_OPTS);
      state.chunkCache[key] = await res.json();
    }

    // Prefetch next chunk smoothly when near boundary
    const epIdx = (toc.episodes || []).findIndex((e) => e.num === epNum);
    const nextEntry = epIdx >= 0 ? toc.episodes[epIdx + 1] : null;
    if (nextEntry && nextEntry.chunk && nextEntry.chunk !== chunkIdx) {
      const nextKey = `${edId}:${nextEntry.chunk}`;
      if (!state.chunkCache[nextKey]) {
        fetch(`./data/${edId}/chunk_${String(nextEntry.chunk).padStart(2, '0')}.json?v=${CACHE_BUST}`, FETCH_OPTS)
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => { if (d) state.chunkCache[nextKey] = d; })
          .catch(() => {});
      }
    }

    return state.chunkCache[key][String(epNum)];
  }

  /* ================= RICH WEBNOVEL RENDERER ================= */
  function isCommentLine(s) {
    return s.startsWith('- ') || s.startsWith('ㄴ') || s.startsWith('└');
  }

  function isStatusDetailLine(s) {
    return (
      s.startsWith('-') ||
      s.startsWith('·') ||
      s.startsWith('+') ||
      s.startsWith('「') ||
      s.startsWith('〈') ||
      s.startsWith('《') ||
      /^분류\s*:/.test(s) ||
      /^등급\s*:/.test(s) ||
      /^계급\s*:/.test(s) ||
      /^기본모델\s*:/.test(s)
    );
  }

  function renderNovelBody(bodyText) {
    const rawLines = bodyText.split('\n');
    const blocks = [];
    let i = 0;

    while (i < rawLines.length) {
      const line = rawLines[i].trim();
      if (!line) {
        i++;
        continue;
      }

      // Scene break
      if (line === '· · ·' || line === '* * *' || line === '───' || line === '*') {
        blocks.push('<div class="scene-divider">◆ ◆ ◆</div>');
        i++;
        continue;
      }

      // 【Core / Item / Unit Status Card】
      if (line.startsWith('【')) {
        const title = line;
        const details = [];
        i++;
        while (i < rawLines.length) {
          const next = rawLines[i].trim();
          if (!next) {
            const peek = (rawLines[i + 1] || '').trim();
            if (isStatusDetailLine(peek)) { i++; continue; }
            break;
          }
          if (isStatusDetailLine(next)) {
            details.push(next.replace(/^-\s*/, '· '));
            i++;
          } else {
            break;
          }
        }
        const detailHtml = details.map((d) => `<div class="status-card-line">${escapeHTML(d)}</div>`).join('');
        blocks.push(
          `<div class="status-card"><div class="status-card-title">${escapeHTML(title)}</div>${detailHtml}</div>`
        );
        continue;
      }

      // Community / Livestream Chat Feed: [Title] followed by '- '/'ㄴ'/'└' comment lines
      if (line.startsWith('[') && line.endsWith(']')) {
        let peekIdx = i + 1;
        while (peekIdx < rawLines.length && !rawLines[peekIdx].trim()) peekIdx++;
        if (peekIdx < rawLines.length && isCommentLine(rawLines[peekIdx].trim())) {
          const header = line;
          const comments = [];
          i = peekIdx;
          while (i < rawLines.length) {
            const c = rawLines[i].trim();
            if (!c) {
              const p2 = (rawLines[i + 1] || '').trim();
              if (isCommentLine(p2)) { i++; continue; }
              break;
            }
            if (isCommentLine(c)) {
              comments.push(c.startsWith('- ') ? c.slice(2) : c);
              i++;
            } else {
              break;
            }
          }
          const cHtml = comments.map((c) => `<div class="chat-line">${escapeHTML(c)}</div>`).join('');
          blocks.push(
            `<div class="chat-feed"><div class="chat-feed-header">${escapeHTML(header)}</div>${cHtml}</div>`
          );
          continue;
        }

        // Consecutive [System] lines grouped cleanly
        const sysLines = [line];
        i++;
        while (i < rawLines.length) {
          const next = rawLines[i].trim();
          if (!next) {
            const p2 = (rawLines[i + 1] || '').trim();
            if (p2.startsWith('[') && p2.endsWith(']') && !p2.includes(' : ')) {
              let p3 = i + 2;
              while (p3 < rawLines.length && !rawLines[p3].trim()) p3++;
              if (!(p3 < rawLines.length && isCommentLine(rawLines[p3].trim()))) {
                i++;
                continue;
              }
            }
            break;
          }
          if (next.startsWith('[') && next.endsWith(']')) {
            sysLines.push(next);
            i++;
          } else {
            break;
          }
        }
        const sHtml = sysLines.map((s) => `<div class="system-box-line">${escapeHTML(s)}</div>`).join('');
        blocks.push(`<div class="system-box">${sHtml}</div>`);
        continue;
      }

      // Standalone '- ' / 'ㄴ' / '└' chat cluster
      if (isCommentLine(line)) {
        const comments = [];
        while (i < rawLines.length) {
          const c = rawLines[i].trim();
          if (!c) {
            const p2 = (rawLines[i + 1] || '').trim();
            if (isCommentLine(p2)) { i++; continue; }
            break;
          }
          if (isCommentLine(c)) {
            comments.push(c.startsWith('- ') ? c.slice(2) : c);
            i++;
          } else {
            break;
          }
        }
        const cHtml = comments.map((c) => `<div class="chat-line">${escapeHTML(c)}</div>`).join('');
        blocks.push(`<div class="chat-feed">${cHtml}</div>`);
        continue;
      }

      // Normal prose / dialogue / inner thought
      let cls = 'prose';
      if (line.startsWith('“') || line.startsWith('"') || line.startsWith('『')) {
        cls = 'prose-dialogue';
      } else if (line.startsWith('‘') || line.startsWith("'")) {
        cls = 'prose-thought';
      }
      blocks.push(`<p class="${cls}">${escapeHTML(line)}</p>`);
      i++;
    }

    return blocks.join('\n');
  }

  /* ================= SIMPLE MARKDOWN FOR ROADMAP ================= */
  function renderRoadmapMarkdown(md) {
    if (!md) return '<div class="empty-box">설계서 내용이 없습니다.</div>';
    const lines = md.split('\n');
    const out = [];
    let inUl = false;

    const inlineFmt = (s) =>
      escapeHTML(s)
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
        .replace(/`([^`]+)`/g, '<code>$1</code>');

    for (const raw of lines) {
      const l = raw.trim();
      if (!l) {
        if (inUl) { out.push('</ul>'); inUl = false; }
        continue;
      }
      if (l === '---') {
        if (inUl) { out.push('</ul>'); inUl = false; }
        out.push('<hr style="border:none;border-top:1px solid var(--border);margin:14px 0;">');
        continue;
      }
      const hm = l.match(/^(#{1,4})\s+(.*)$/);
      if (hm) {
        if (inUl) { out.push('</ul>'); inUl = false; }
        const lvl = hm[1].length;
        out.push(`<h${lvl}>${inlineFmt(hm[2])}</h${lvl}>`);
        continue;
      }
      if (l.startsWith('>')) {
        if (inUl) { out.push('</ul>'); inUl = false; }
        out.push(`<blockquote>${inlineFmt(l.replace(/^>\s*/, ''))}</blockquote>`);
        continue;
      }
      if (l.startsWith('- ')) {
        if (!inUl) { out.push('<ul>'); inUl = true; }
        out.push(`<li>${inlineFmt(l.slice(2))}</li>`);
        continue;
      }
      if (inUl) { out.push('</ul>'); inUl = false; }
      out.push(`<p>${inlineFmt(l)}</p>`);
    }
    if (inUl) out.push('</ul>');
    return out.join('\n');
  }

  /* ================= LIBRARY VIEW ================= */
  function updateBookmarkCounters() {
    const count = Object.keys(state.bookmarks).length;
    $('homeBookmarkCount').textContent = String(count);
  }

  function renderNovelShelf() {
    const novels = getNovels();
    const shelf = $('novelShelf');
    $('novelCountMeta').textContent = `총 ${novels.length}작품 수록`;
    shelf.innerHTML = '';

    for (const novel of novels) {
      const isActive = novel.id === state.activeNovelId;
      const card = document.createElement('button');
      card.className = `novel-card ${isActive ? 'active' : ''}`;
      card.dataset.accent = novel.accent || 'crimson';
      card.innerHTML = `
        <div class="novel-thumb-wrap">
          <img src="${escapeHTML(novel.cover)}" alt="${escapeHTML(novel.title)}" class="novel-thumb" />
        </div>
        <div class="novel-card-body">
          <span class="novel-card-badge">${escapeHTML(novel.badge || '')}</span>
          <div class="novel-card-title">${escapeHTML(novel.title)}</div>
          <div class="novel-card-meta">${escapeHTML(novel.shortMeta || '')}</div>
        </div>
      `;
      card.addEventListener('click', () => selectNovel(novel.id));
      shelf.appendChild(card);
    }
  }

  function renderActiveNovelHero() {
    const novel = getActiveNovel();
    const ed = getActiveEdition();
    if (!novel || !ed) return;

    $('heroSection').setAttribute('data-accent', novel.accent || 'crimson');
    $('heroBackdrop').style.backgroundImage = `url('${novel.cover}')`;
    $('heroCoverImg').src = novel.cover;
    $('heroCoverImg').alt = `${novel.title} 표지`;
    $('heroBrandPill').textContent = state.manifest.siteBrand || 'MY NOVEL ARCHIVE';
    $('heroBookTitle').innerHTML = novel.titleHtml || escapeHTML(novel.title);
    $('activeEditionTagline').textContent = ed.tagline || '';

    $('heroBookTags').innerHTML = (novel.tags || [])
      .map((t) => `<span class="tag ${escapeHTML(t.cls || '')}">${escapeHTML(t.text)}</span>`)
      .join('');

    $('epSearchInput').placeholder = novel.searchPlaceholder || '회차 번호나 키워드 검색';
    $('siteFooterTitle').textContent = `${state.manifest.siteName || '내 서재'} · ${novel.title}`;
    document.title = `${novel.title} · ${state.manifest.siteName || '내 서재'}`;
  }

  function updateResumeButton() {
    const novel = getActiveNovel();
    const ed = getActiveEdition();
    if (!novel || !ed) return;

    const startEp = ed.startEpisode || 1;
    const novelLast = state.lastReadByNovel[novel.id];
    const fallbackLast = state.lastRead && findByEditionId(state.lastRead.edId).novel?.id === novel.id ? state.lastRead : null;
    const last = novelLast || fallbackLast;

    if (last && novel.editions.some((e) => e.id === last.edId)) {
      const lastEd = novel.editions.find((e) => e.id === last.edId);
      const pct = state.progress[epKey(last.edId, last.epNum)] || 0;
      $('resumeBtnLabel').textContent = `이어 읽기 · 제${last.epNum}화`;
      $('resumeBtnSub').textContent = `${lastEd.shortName} · ${Math.round(pct)}% 읽음`;
      $('resumeBtn').onclick = () => openReader(last.edId, last.epNum, true);
    } else {
      $('resumeBtnLabel').textContent = `${startEp}화부터 첫 읽기`;
      $('resumeBtnSub').textContent = `${ed.shortName} · 총 ${ed.episodeCount}화`;
      $('resumeBtn').onclick = () => openReader(ed.id, startEp, false);
    }
  }

  function renderEditionGrid() {
    const novel = getActiveNovel();
    const ed = getActiveEdition();
    if (!novel || !ed) return;

    const editions = novel.editions || [];
    const grid = $('editionGrid');
    const section = $('editionSection');
    grid.innerHTML = '';

    $('editionSectionHeading').textContent = editions.length > 1 ? '에디션 선택' : '수록 버전';
    $('editionSummaryMeta').textContent = ed.status || '';
    grid.classList.toggle('single-col', editions.length === 1);
    grid.classList.toggle('two-col', editions.length === 2);

    for (const item of editions) {
      const btn = document.createElement('button');
      btn.className = `edition-card ${item.id === state.activeEditionId ? 'active' : ''}`;
      const statsLabel = item.mode === 'webtoon'
        ? `${item.episodeCount}화 · 풀컬러 ${item.totalPanels || 0}컷`
        : `${item.episodeCount}화 · 약 ${(item.totalChars / 10000).toFixed(1)}만 자`;
      btn.innerHTML = `
        <span class="ed-badge">${escapeHTML(item.badge)}</span>
        <div class="ed-name">${escapeHTML(item.name)}</div>
        <div class="ed-stats">${statsLabel}</div>
      `;
      btn.addEventListener('click', () => selectEdition(item.id));
      grid.appendChild(btn);
    }
    section.style.display = '';
  }

  async function selectNovel(novelId, preferredEdId = null) {
    const novel = getNovel(novelId);
    if (!novel) return;
    state.activeNovelId = novel.id;

    if (preferredEdId && novel.editions.some((e) => e.id === preferredEdId)) {
      state.activeEditionId = preferredEdId;
    } else {
      const last = state.lastReadByNovel[novel.id];
      if (last && novel.editions.some((e) => e.id === last.edId)) {
        state.activeEditionId = last.edId;
      } else {
        state.activeEditionId = novel.editions[0].id;
      }
    }

    state.selectedArc = 'all';
    state.searchQuery = '';
    $('epSearchInput').value = '';

    history.replaceState(null, '', `#novel/${novel.id}`);
    renderNovelShelf();
    renderActiveNovelHero();
    renderEditionGrid();
    updateResumeButton();
    await renderTocList();
  }

  async function selectEdition(edId) {
    const { novel, ed } = findByEditionId(edId);
    if (!novel || !ed) return;
    state.activeNovelId = novel.id;
    state.activeEditionId = ed.id;
    state.selectedArc = 'all';
    state.searchQuery = '';
    $('epSearchInput').value = '';

    history.replaceState(null, '', `#library/${ed.id}`);
    renderNovelShelf();
    renderActiveNovelHero();
    renderEditionGrid();
    updateResumeButton();
    await renderTocList();
  }

  async function renderTocList() {
    const listEl = $('episodeList');
    const arcPillsEl = $('arcPills');
    listEl.innerHTML = '<div class="loading-box">회차 목록을 불러오는 중입니다…</div>';

    const edId = state.activeEditionId;
    const activeEd = getActiveEdition();
    const isWebtoonEd = activeEd?.mode === 'webtoon';
    const sheetsEd = activeEd?.sheets?.length
      ? activeEd
      : (getActiveNovel()?.editions || []).find((e) => e.sheets?.length);
    const sheetsBtn = $('openSheetsBtn');
    if (sheetsBtn) {
      sheetsBtn.style.display = sheetsEd ? '' : 'none';
    }
    const toc = await getToc(edId);
    const episodes = toc.episodes || [];
    const firstEpNum = episodes[0]?.num ?? 1;
    const lastEpNum = episodes[episodes.length - 1]?.num ?? firstEpNum;

    $('sortOrderBtn').textContent = state.sortDesc ? '최신화부터 ↑' : `${firstEpNum}화부터 ↓`;

    const arcs = (toc.arcs || []).filter((a) => episodes.some((e) => e.num >= a.start && e.num <= a.end));

    // Render arc filter pills
    arcPillsEl.innerHTML = '';
    if (arcs.length > 1) {
      const allBtn = document.createElement('button');
      allBtn.className = `arc-pill ${state.selectedArc === 'all' ? 'active' : ''}`;
      allBtn.textContent = `전체 (${episodes.length}화)`;
      allBtn.onclick = () => { state.selectedArc = 'all'; renderTocList(); };
      arcPillsEl.appendChild(allBtn);

      arcs.forEach((a, idx) => {
        const b = document.createElement('button');
        b.className = `arc-pill ${state.selectedArc === idx ? 'active' : ''}`;
        b.textContent = `${Math.max(a.start, firstEpNum)}~${Math.min(a.end, lastEpNum)}화`;
        b.onclick = () => { state.selectedArc = idx; renderTocList(); };
        arcPillsEl.appendChild(b);
      });
    }

    // Filter episodes
    let filtered = [...episodes];
    if (state.selectedArc !== 'all' && arcs[state.selectedArc]) {
      const a = arcs[state.selectedArc];
      filtered = filtered.filter((e) => e.num >= a.start && e.num <= a.end);
    }
    if (state.onlyBookmarked) {
      filtered = filtered.filter((e) => Boolean(state.bookmarks[epKey(edId, e.num)]));
    }
    if (state.searchQuery) {
      const q = state.searchQuery.toLowerCase();
      filtered = filtered.filter(
        (e) =>
          String(e.num).includes(q) ||
          e.title.toLowerCase().includes(q) ||
          (e.subtitle || '').toLowerCase().includes(q) ||
          (e.tag || '').toLowerCase().includes(q)
      );
    }
    if (state.sortDesc) {
      filtered.reverse();
    }

    $('tocCountPill').textContent = `${filtered.length}화`;

    if (!filtered.length) {
      listEl.innerHTML = '<div class="empty-box">조건에 맞는 회차가 없습니다.</div>';
      return;
    }

    const activeNovel = getActiveNovel();
    const novelLast = state.lastReadByNovel[activeNovel.id] || state.lastRead;
    const frag = document.createDocumentFragment();
    let lastArcShown = null;

    for (const ep of filtered) {
      if (!state.sortDesc && !state.searchQuery && !state.onlyBookmarked && arcs.length > 0) {
        const arc = arcs.find((a) => ep.num >= a.start && ep.num <= a.end);
        if (arc && arc !== lastArcShown) {
          lastArcShown = arc;
          const div = document.createElement('div');
          div.className = 'arc-divider';
          div.textContent = `${arc.label} (${arc.start}~${arc.end}화) · ${arc.title}`;
          frag.appendChild(div);
        }
      }

      const key = epKey(edId, ep.num);
      const isRead = Boolean(state.readMap[key]);
      const isStarred = Boolean(state.bookmarks[key]);
      const isLast = novelLast && novelLast.edId === edId && novelLast.epNum === ep.num;

      const row = document.createElement('div');
      row.className = `ep-row ${isRead ? 'is-read' : ''} ${isLast ? 'is-last' : ''}`;
      row.innerHTML = `
        <button class="ep-main-click">
          <div class="ep-row-top">
            <span class="ep-num">${escapeHTML(ep.title)}</span>
            ${ep.tag ? `<span class="ep-tag">${escapeHTML(ep.tag)}</span>` : ''}
            ${isLast ? '<span class="last-badge">이어읽기</span>' : isRead ? '<span class="read-badge">읽음</span>' : ''}
          </div>
          <div class="ep-sub">${escapeHTML(ep.subtitle || '')}</div>
        </button>
        <span class="ep-chars">${isWebtoonEd ? `${ep.panelCount || 0}컷` : formatChars(ep.chars)}</span>
        <button class="ep-star-btn ${isStarred ? 'starred' : ''}" aria-label="책갈피 토글">${isStarred ? '★' : '☆'}</button>
      `;

      row.querySelector('.ep-main-click').addEventListener('click', () => openReader(edId, ep.num, isLast));
      row.querySelector('.ep-star-btn').addEventListener('click', (ev) => {
        ev.stopPropagation();
        toggleBookmark(edId, ep.num, ep.subtitle);
        renderTocList();
      });

      frag.appendChild(row);
    }

    listEl.innerHTML = '';
    listEl.appendChild(frag);
  }

  /* ================= READER VIEW ================= */
  async function openReader(edId, epNum, restoreScroll = false) {
    const { novel, ed: edMeta } = findByEditionId(edId);
    if (!novel || !edMeta) return;

    state.activeNovelId = novel.id;
    state.activeEditionId = edMeta.id;

    const toc = await getToc(edMeta.id);
    const episodes = toc.episodes || [];
    if (!episodes.length) {
      showToast('수록된 회차가 없습니다.');
      return;
    }

    // Clamp cleanly against actual episode numbers in this edition
    let epIdx = episodes.findIndex((e) => e.num === epNum);
    if (epIdx === -1) {
      if (epNum < episodes[0].num) epIdx = 0;
      else epIdx = episodes.length - 1;
    }
    const targetEntry = episodes[epIdx];
    const clampedNum = targetEntry.num;
    const ep = await getEpisode(edMeta.id, clampedNum);
    if (!ep) {
      showToast('회차를 찾을 수 없습니다.');
      return;
    }

    state.currentEp = {
      novelId: novel.id,
      edId: edMeta.id,
      num: clampedNum,
      idx: epIdx,
      prevNum: epIdx > 0 ? episodes[epIdx - 1].num : null,
      nextNum: epIdx < episodes.length - 1 ? episodes[epIdx + 1].num : null,
      ep,
    };

    const key = epKey(edMeta.id, clampedNum);
    state.readMap[key] = true;
    saveJSON(STORAGE_KEYS.readMap, state.readMap);

    const rec = { novelId: novel.id, edId: edMeta.id, epNum: clampedNum, updatedAt: Date.now() };
    state.lastRead = rec;
    saveJSON(STORAGE_KEYS.lastRead, state.lastRead);
    state.lastReadByNovel[novel.id] = rec;
    saveJSON(STORAGE_KEYS.lastReadByNovel, state.lastReadByNovel);

    const targetHash = `#${edMeta.id}/ep/${clampedNum}`;
    if (location.hash !== targetHash) {
      history.replaceState(null, '', targetHash);
    }

    document.title = `${ep.title} · ${novel.title}`;

    const isWebtoon = edMeta.mode === 'webtoon';
    $('readerView').classList.toggle('is-webtoon', isWebtoon);

    $('readerTopEdition').textContent = novel.editions.length > 1 ? `${novel.title} · ${edMeta.shortName}` : novel.title;
    $('readerTopTitle').textContent = ep.title;
    $('chapterEditionBadge').textContent = edMeta.name;
    $('chapterTag').textContent = ep.tag ? `[${ep.tag}]` : '';
    $('chapterTitle').textContent = ep.title;
    $('chapterSubtitle').textContent = ep.subtitle && ep.subtitle !== ep.tag ? ep.subtitle : '';

    if (isWebtoon) {
      const pCount = (ep.panels || []).length;
      $('chapterStats').textContent = `풀컬러 세로 스크롤 웹툰 · 총 ${pCount}컷`;
      $('chapterBody').innerHTML = renderWebtoonBody(ep.panels);
    } else {
      $('chapterStats').textContent = `공백 포함 ${ep.chars.toLocaleString()}자 · 예상 읽기 ${Math.max(2, Math.round(ep.chars / 550))}분`;
      $('chapterBody').innerHTML = renderNovelBody(ep.body);
    }

    // Format switch button (Novel <-> Webtoon mapping via novelEp!)
    const switchBtn = $('switchFormatBtn');
    if (switchBtn) {
      const altEd = (novel.editions || []).find((e) => e.id !== edMeta.id && Boolean(e.mode === 'webtoon') !== isWebtoon);
      if (altEd) {
        if (isWebtoon) {
          const targetNovelEp = ep.novelEp || clampedNum;
          switchBtn.style.display = '';
          switchBtn.textContent = `📖 원작 ${targetNovelEp}화`;
          switchBtn.onclick = () => openReader(altEd.id, targetNovelEp, false);
        } else {
          const wtMap = altEd.novelToWebtoon || { '1': 1 };
          const targetWtEp = wtMap[String(clampedNum)];
          if (targetWtEp) {
            switchBtn.style.display = '';
            switchBtn.textContent = `🎨 웹툰 ${targetWtEp}화`;
            switchBtn.onclick = () => openReader(altEd.id, targetWtEp, false);
          } else {
            switchBtn.style.display = 'none';
            switchBtn.onclick = null;
          }
        }
      } else {
        switchBtn.style.display = 'none';
        switchBtn.onclick = null;
      }
    }

    const hasPrev = state.currentEp.prevNum !== null;
    const hasNext = state.currentEp.nextNum !== null;
    $('prevEpBtn').disabled = !hasPrev;
    $('endPrevBtn').disabled = !hasPrev;
    $('nextEpBtn').disabled = !hasNext;
    $('endNextBtn').disabled = !hasNext;

    if (hasNext) {
      const nextToc = episodes[epIdx + 1];
      $('endNextBtn').querySelector('.end-next-label').textContent = '다음 화 바로 읽기 →';
      $('endNextSub').textContent = nextToc ? `${nextToc.title} · ${nextToc.subtitle}` : `제${state.currentEp.nextNum}화`;
    } else {
      $('endNextBtn').querySelector('.end-next-label').textContent = '수록된 마지막 회차입니다';
      $('endNextSub').textContent = '서재에서 다른 작품이나 에디션을 확인해 보세요';
    }

    updateReaderBookmarkUI();

    $('libraryView').classList.remove('active');
    $('readerView').classList.add('active');
    setHudHidden(false);

    requestAnimationFrame(() => {
      const savedPct = restoreScroll ? (state.progress[key] || 0) : 0;
      if (savedPct > 2 && savedPct < 98) {
        const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
        window.scrollTo({ top: (savedPct / 100) * maxScroll, behavior: 'instant' });
      } else {
        window.scrollTo({ top: 0, behavior: 'instant' });
      }
      updateScrollProgress();
    });
  }

  function showLibrary() {
    state.currentEp = null;
    const novel = getActiveNovel();
    history.replaceState(null, '', `#novel/${novel.id}`);
    $('readerView').classList.remove('active');
    $('libraryView').classList.add('active');
    renderNovelShelf();
    renderActiveNovelHero();
    renderEditionGrid();
    updateResumeButton();
    updateBookmarkCounters();
    renderTocList();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function setHudHidden(hidden) {
    state.hudHidden = hidden;
    $('readerView').classList.toggle('hud-hidden', hidden);
  }

  let scrollSaveTimer = null;
  function updateScrollProgress() {
    if (!state.currentEp) return;
    const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    const pct = Math.min(100, Math.max(0, (window.scrollY / maxScroll) * 100));
    $('readingProgressBar').style.width = `${pct.toFixed(1)}%`;

    clearTimeout(scrollSaveTimer);
    scrollSaveTimer = setTimeout(() => {
      if (!state.currentEp) return;
      const key = epKey(state.currentEp.edId, state.currentEp.num);
      state.progress[key] = Math.round(pct);
      saveJSON(STORAGE_KEYS.progress, state.progress);
    }, 220);
  }

  /* ================= BOOKMARKS ================= */
  function toggleBookmark(edId, epNum, subtitle = '') {
    const key = epKey(edId, epNum);
    if (state.bookmarks[key]) {
      delete state.bookmarks[key];
      showToast(`제${epNum}화 책갈피를 해제했습니다.`);
    } else {
      const pct = state.progress[key] || 0;
      state.bookmarks[key] = { edId, epNum, subtitle, pct, savedAt: Date.now() };
      showToast(`★ 제${epNum}화를 책갈피에 저장했습니다!`);
    }
    saveJSON(STORAGE_KEYS.bookmarks, state.bookmarks);
    updateBookmarkCounters();
    updateReaderBookmarkUI();
  }

  function updateReaderBookmarkUI() {
    if (!state.currentEp) return;
    const key = epKey(state.currentEp.edId, state.currentEp.num);
    const starred = Boolean(state.bookmarks[key]);
    const topBtn = $('toggleBookmarkBtn');
    topBtn.textContent = starred ? '★' : '☆';
    topBtn.classList.toggle('starred', starred);
    $('endBookmarkBtn').textContent = starred ? '★ 책갈피 해제' : '☆ 이 회차 책갈피';
  }

  function renderBookmarksModal() {
    const container = $('bookmarksList');
    const items = Object.values(state.bookmarks).sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
    let html = '';

    if (state.lastRead) {
      const { novel, ed } = findByEditionId(state.lastRead.edId);
      const pct = state.progress[epKey(state.lastRead.edId, state.lastRead.epNum)] || 0;
      const label = novel && novel.editions.length > 1
        ? `${novel.title} (${ed?.shortName})`
        : (novel?.title || state.lastRead.edId);
      html += `
        <button class="modal-ep-item current" data-jump-ed="${state.lastRead.edId}" data-jump-ep="${state.lastRead.epNum}" data-restore="1">
          <div>
            <div style="font-weight:700;font-size:14.5px;">⏱ 최근 읽던 곳 · ${escapeHTML(label)} 제${state.lastRead.epNum}화</div>
            <div style="font-size:12px;color:var(--text-muted);margin-top:2px;">진행률 ${pct}% · 눌러서 바로 이어 읽기</div>
          </div>
          <span style="color:var(--crimson);font-weight:700;">→</span>
        </button>
      `;
    }

    if (!items.length) {
      html += '<div class="empty-box">저장한 책갈피가 아직 없습니다.<br />회차 옆 ☆ 버튼을 눌러 책갈피를 꽂아 보세요!</div>';
    } else {
      for (const b of items) {
        const { novel, ed } = findByEditionId(b.edId);
        const label = novel && novel.editions.length > 1
          ? `${novel.title} · ${ed?.shortName}`
          : (novel?.title || b.edId);
        html += `
          <button class="modal-ep-item" data-jump-ed="${b.edId}" data-jump-ep="${b.epNum}" data-restore="1">
            <div>
              <div style="font-weight:700;font-size:14px;">★ ${escapeHTML(label)} · 제${b.epNum}화</div>
              <div style="font-size:12px;color:var(--text-muted);margin-top:2px;">${escapeHTML(b.subtitle || '')}</div>
            </div>
            <span style="font-size:12px;color:var(--gold);">${state.progress[epKey(b.edId, b.epNum)] || b.pct || 0}%</span>
          </button>
        `;
      }
    }

    container.innerHTML = html;
    container.querySelectorAll('[data-jump-ep]').forEach((btn) => {
      btn.addEventListener('click', () => {
        closeAllModals();
        openReader(btn.dataset.jumpEd, Number(btn.dataset.jumpEp), btn.dataset.restore === '1');
      });
    });
  }

  async function renderQuickTocModal() {
    if (!state.currentEp) return;
    const { edId, num } = state.currentEp;
    const { novel, ed } = findByEditionId(edId);
    const toc = await getToc(edId);
    const titlePrefix = novel.editions.length > 1 ? `${novel.title} (${ed.shortName})` : novel.title;
    $('quickTocHeading').textContent = `${titlePrefix} · 회차 바로가기 (${toc.episodes.length}화)`;

    const container = $('quickTocList');
    container.innerHTML = toc.episodes
      .map((e) => {
        const isCur = e.num === num;
        return `
          <button class="modal-ep-item ${isCur ? 'current' : ''}" data-qep="${e.num}">
            <div style="min-width:0;">
              <div style="font-weight:700;font-size:14px;">${escapeHTML(e.title)} ${isCur ? '<span class="last-badge">현재</span>' : ''}</div>
              <div style="font-size:12px;color:var(--text-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHTML(e.subtitle || '')}</div>
            </div>
            <span style="font-size:11.5px;color:var(--text-dim);flex-shrink:0;">${formatChars(e.chars)}</span>
          </button>
        `;
      })
      .join('');

    container.querySelectorAll('[data-qep]').forEach((btn) => {
      btn.addEventListener('click', () => {
        closeAllModals();
        openReader(edId, Number(btn.dataset.qep), false);
      });
    });

    const activeRow = container.querySelector('.current');
    if (activeRow) activeRow.scrollIntoView({ block: 'center' });
  }

  function openSheetsModal() {
    const activeEd = getActiveEdition();
    const sheetsEd = activeEd?.sheets?.length
      ? activeEd
      : (getActiveNovel()?.editions || []).find((e) => e.sheets?.length);
    const sheets = sheetsEd?.sheets || [];
    if (!sheets.length) return;
    $('sheetsModalTitle').textContent = `${getActiveNovel().title} · 캐릭터 & 외신 디자인 시트`;
    $('sheetsGallery').innerHTML = sheets
      .map(
        (s) => `
          <div class="sheet-card">
            <img src="${escapeHTML(s.img)}?v=${CACHE_BUST}" alt="${escapeHTML(s.title)}" loading="lazy" />
            <div class="sheet-card-caption">
              <div class="sheet-card-title">${escapeHTML(s.title)}</div>
              <div class="sheet-card-desc">${escapeHTML(s.desc || '')}</div>
            </div>
          </div>
        `
      )
      .join('');
    openModal('sheetsModal');
  }

  async function openRoadmapModal() {
    const novel = getActiveNovel();
    const ed = getActiveEdition();
    const toc = await getToc(ed.id);
    $('roadmapTitle').textContent = `${novel.title} · 세계관 & 설계서`;
    $('roadmapContent').innerHTML = renderRoadmapMarkdown(toc.plotMarkdown);
    openModal('roadmapModal');
  }

  /* ================= MODALS ================= */
  function openModal(id) {
    $(id).classList.add('open');
  }
  function closeAllModals() {
    document.querySelectorAll('.modal-backdrop.open').forEach((m) => m.classList.remove('open'));
  }

  /* ================= ROUTING ================= */
  async function handleHashRoute() {
    const h = location.hash;

    const epMatch = h.match(/^#([a-z0-9_-]+)\/ep\/(\d+)$/i);
    if (epMatch) {
      const [, edId, numStr] = epMatch;
      const found = findByEditionId(edId);
      if (found.ed && found.ed.id === edId) {
        await openReader(edId, Number(numStr), true);
        return;
      }
    }

    const novelMatch = h.match(/^#novel\/([a-z0-9_-]+)$/i);
    if (novelMatch && getNovels().some((n) => n.id === novelMatch[1])) {
      const n = getNovel(novelMatch[1]);
      state.activeNovelId = n.id;
      state.activeEditionId = n.editions[0].id;
    } else {
      const libMatch = h.match(/^#library\/([a-z0-9_-]+)$/i);
      if (libMatch) {
        const found = findByEditionId(libMatch[1]);
        if (found.ed && found.ed.id === libMatch[1]) {
          state.activeNovelId = found.novel.id;
          state.activeEditionId = found.ed.id;
        }
      }
    }

    state.currentEp = null;
    $('readerView').classList.remove('active');
    $('libraryView').classList.add('active');
    renderNovelShelf();
    renderActiveNovelHero();
    renderEditionGrid();
    updateResumeButton();
    updateBookmarkCounters();
    await renderTocList();
  }

  function markAllUnread() {
    const novel = getActiveNovel();
    const edId = state.activeEditionId;
    if (!novel || !edId) return;

    const prefix = `${edId}:`;
    const readKeys = Object.keys(state.readMap).filter((k) => k.startsWith(prefix) && state.readMap[k]);
    const progKeys = Object.keys(state.progress).filter((k) => k.startsWith(prefix));
    const hasNovelLast = state.lastReadByNovel[novel.id]?.edId === edId;
    const hasGlobalLast = state.lastRead?.edId === edId;

    if (!readKeys.length && !progKeys.length && !hasNovelLast && !hasGlobalLast) {
      showToast('이미 모든 회차가 안읽음 상태입니다.');
      return;
    }

    const labelCount = readKeys.length > 0 ? `${readKeys.length}화` : '모든 회차';
    const ok = window.confirm(`${novel.title}의 읽음 표시(${labelCount})를 전부 안읽음으로 바꿀까요?\n(책갈피는 그대로 유지됩니다.)`);
    if (!ok) return;

    for (const k of readKeys) delete state.readMap[k];
    for (const k of progKeys) delete state.progress[k];
    if (hasNovelLast) delete state.lastReadByNovel[novel.id];

    if (hasGlobalLast) {
      const remaining = Object.values(state.lastReadByNovel)
        .filter((r) => r && r.edId !== edId)
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      state.lastRead = remaining[0] || null;
    }

    saveJSON(STORAGE_KEYS.readMap, state.readMap);
    saveJSON(STORAGE_KEYS.progress, state.progress);
    saveJSON(STORAGE_KEYS.lastReadByNovel, state.lastReadByNovel);
    saveJSON(STORAGE_KEYS.lastRead, state.lastRead);

    updateResumeButton();
    renderTocList();
    showToast('모든 회차를 안읽음 표시로 변경했습니다.');
  }

  /* ================= EVENTS ================= */
  function bindEvents() {
    $('openRoadmapBtn').addEventListener('click', openRoadmapModal);
    $('installHintBtn').addEventListener('click', () => openModal('installModal'));
    $('openBookmarksFromHomeBtn').addEventListener('click', () => {
      renderBookmarksModal();
      openModal('bookmarksModal');
    });

    $('openSheetsBtn')?.addEventListener('click', openSheetsModal);
    $('markAllUnreadBtn').addEventListener('click', markAllUnread);

    $('filterBookmarkBtn').addEventListener('click', () => {
      state.onlyBookmarked = !state.onlyBookmarked;
      $('filterBookmarkBtn').classList.toggle('active', state.onlyBookmarked);
      renderTocList();
    });

    $('sortOrderBtn').addEventListener('click', () => {
      state.sortDesc = !state.sortDesc;
      renderTocList();
    });

    $('epSearchInput').addEventListener('input', (e) => {
      state.searchQuery = e.target.value.trim();
      renderTocList();
    });

    // Reader navigation
    $('backToLibraryBtn').addEventListener('click', showLibrary);
    $('endTocBtn').addEventListener('click', showLibrary);
    $('prevEpBtn').addEventListener('click', () => state.currentEp?.prevNum != null && openReader(state.currentEp.edId, state.currentEp.prevNum, false));
    $('endPrevBtn').addEventListener('click', () => state.currentEp?.prevNum != null && openReader(state.currentEp.edId, state.currentEp.prevNum, false));
    $('nextEpBtn').addEventListener('click', () => state.currentEp?.nextNum != null && openReader(state.currentEp.edId, state.currentEp.nextNum, false));
    $('endNextBtn').addEventListener('click', () => state.currentEp?.nextNum != null && openReader(state.currentEp.edId, state.currentEp.nextNum, false));

    $('toggleBookmarkBtn').addEventListener('click', () => {
      if (!state.currentEp) return;
      toggleBookmark(state.currentEp.edId, state.currentEp.num, state.currentEp.ep.subtitle);
    });
    $('endBookmarkBtn').addEventListener('click', () => {
      if (!state.currentEp) return;
      toggleBookmark(state.currentEp.edId, state.currentEp.num, state.currentEp.ep.subtitle);
    });

    $('copyLinkBtn').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(location.href);
        showToast('🔗 현재 회차 주소를 복사했습니다!');
      } catch {
        showToast('주소창의 링크를 그대로 북마크해 주세요!');
      }
    });

    $('quickTocBtn').addEventListener('click', async () => {
      await renderQuickTocModal();
      openModal('quickTocModal');
    });

    $('openBookmarksFromReaderBtn').addEventListener('click', () => {
      renderBookmarksModal();
      openModal('bookmarksModal');
    });

    $('openSettingsBtn').addEventListener('click', () => openModal('settingsModal'));
    $('openSettingsFromBottomBtn').addEventListener('click', () => openModal('settingsModal'));

    $('readerCanvas').addEventListener('click', (e) => {
      if (e.target.closest('button, a, .chapter-end-nav')) return;
      if (window.getSelection && window.getSelection().toString().length > 0) return;
      setHudHidden(!state.hudHidden);
    });

    // Settings handlers
    document.querySelectorAll('#themePills .theme-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.settings.theme = btn.dataset.themeVal;
        saveJSON(STORAGE_KEYS.settings, state.settings);
        applySettings();
      });
    });

    document.querySelectorAll('#fontPills .font-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.settings.font = btn.dataset.fontVal;
        saveJSON(STORAGE_KEYS.settings, state.settings);
        applySettings();
      });
    });

    document.querySelectorAll('#widthPills .font-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.settings.width = btn.dataset.widthVal;
        saveJSON(STORAGE_KEYS.settings, state.settings);
        applySettings();
      });
    });

    $('fontSizeSlider').addEventListener('input', (e) => {
      state.settings.size = Number(e.target.value);
      saveJSON(STORAGE_KEYS.settings, state.settings);
      applySettings();
    });

    $('lineHeightSlider').addEventListener('input', (e) => {
      state.settings.lineHeight = Number(e.target.value);
      saveJSON(STORAGE_KEYS.settings, state.settings);
      applySettings();
    });

    $('paraGapSlider').addEventListener('input', (e) => {
      state.settings.paraGap = Number(e.target.value);
      saveJSON(STORAGE_KEYS.settings, state.settings);
      applySettings();
    });

    $('resetSettingsBtn').addEventListener('click', () => {
      state.settings = structuredClone(DEFAULT_SETTINGS);
      saveJSON(STORAGE_KEYS.settings, state.settings);
      applySettings();
      showToast('보기 설정을 기본값으로 초기화했습니다.');
    });

    document.querySelectorAll('.close-btn').forEach((btn) => {
      btn.addEventListener('click', closeAllModals);
    });
    document.querySelectorAll('.modal-backdrop').forEach((bg) => {
      bg.addEventListener('click', (e) => {
        if (e.target === bg) closeAllModals();
      });
    });

    window.addEventListener('scroll', updateScrollProgress, { passive: true });

    window.addEventListener('keydown', (e) => {
      if (document.querySelector('.modal-backdrop.open')) {
        if (e.key === 'Escape') closeAllModals();
        return;
      }
      if (!state.currentEp) return;
      if (e.key === 'ArrowLeft' && state.currentEp.prevNum != null) {
        openReader(state.currentEp.edId, state.currentEp.prevNum, false);
      } else if (e.key === 'ArrowRight' && state.currentEp.nextNum != null) {
        openReader(state.currentEp.edId, state.currentEp.nextNum, false);
      } else if (e.key === 'Escape') {
        showLibrary();
      }
    });

    window.addEventListener('hashchange', handleHashRoute);
  }

  /* ================= INIT ================= */
  async function init() {
    applySettings();
    bindEvents();
    await fetchManifest();
    await handleHashRoute();
  }

  init().catch((err) => {
    console.error(err);
    $('episodeList').innerHTML = `<div class="empty-box">데이터를 불러오지 못했습니다. (${escapeHTML(String(err))})</div>`;
  });
})();
