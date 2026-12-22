(() => {
  'use strict';

  const STORAGE_KEYS = {
    settings: 'necro_socket_settings_v1',
    progress: 'necro_socket_progress_v1',
    readMap: 'necro_socket_read_v1',
    bookmarks: 'necro_socket_bookmarks_v1',
    lastRead: 'necro_socket_last_v1',
  };

  const DEFAULT_SETTINGS = {
    theme: 'amoled',
    font: 'sans',
    size: 18,
    lineHeight: 1.85,
    paraGap: 1.05,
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
    activeEditionId: 'v6',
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
  };

  const $ = (id) => document.getElementById(id);

  function loadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? { ...fallback, ...JSON.parse(raw) } : structuredClone(fallback);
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
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatChars(n) {
    return n >= 1000 ? `${(n / 1000).toFixed(1)}천자` : `${n}자`;
  }

  function epKey(edId, epNum) {
    return `${edId}:${epNum}`;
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

    document.querySelectorAll('#themePills .theme-pill').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.themeVal === s.theme);
    });
    document.querySelectorAll('#fontPills .font-pill').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.fontVal === s.font);
    });
    $('fontSizeSlider').value = s.size;
    $('fontSizeVal').textContent = `${s.size}px`;
    $('lineHeightSlider').value = s.lineHeight;
    $('lineHeightVal').textContent = Number(s.lineHeight).toFixed(2);
    $('paraGapSlider').value = s.paraGap;
    $('paraGapVal').textContent = `${Number(s.paraGap).toFixed(2)}em`;
  }

  /* ================= DATA FETCHING ================= */
  async function fetchManifest() {
    const res = await fetch('./data/manifest.json');
    state.manifest = await res.json();
    if (state.lastRead && state.manifest.editions.some((e) => e.id === state.lastRead.edId)) {
      state.activeEditionId = state.lastRead.edId;
    } else {
      state.activeEditionId = state.manifest.editions[0].id;
    }
  }

  async function getToc(edId) {
    if (!state.tocCache[edId]) {
      const res = await fetch(`./data/${edId}/toc.json`);
      state.tocCache[edId] = await res.json();
    }
    return state.tocCache[edId];
  }

  async function getEpisode(edId, epNum) {
    const edMeta = state.manifest.editions.find((e) => e.id === edId);
    const chunkSize = edMeta ? edMeta.chunkSize : 10;
    const chunkIdx = Math.floor((epNum - 1) / chunkSize) + 1;
    const key = `${edId}:${chunkIdx}`;
    if (!state.chunkCache[key]) {
      const padded = String(chunkIdx).padStart(2, '0');
      const res = await fetch(`./data/${edId}/chunk_${padded}.json`);
      state.chunkCache[key] = await res.json();
    }
    // Prefetch next chunk smoothly when near boundary
    if (epNum % chunkSize >= chunkSize - 1) {
      const nextIdx = chunkIdx + 1;
      const maxChunk = Math.ceil((edMeta?.episodeCount || 0) / chunkSize);
      const nextKey = `${edId}:${nextIdx}`;
      if (nextIdx <= maxChunk && !state.chunkCache[nextKey]) {
        fetch(`./data/${edId}/chunk_${String(nextIdx).padStart(2, '0')}.json`)
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => { if (d) state.chunkCache[nextKey] = d; })
          .catch(() => {});
      }
    }
    return state.chunkCache[key][String(epNum)];
  }

  /* ================= RICH WEBNOVEL RENDERER ================= */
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
      if (line === '· · ·' || line === '* * *' || line === '───') {
        blocks.push('<div class="scene-divider">◆ ◆ ◆</div>');
        i++;
        continue;
      }

      // 【Core / Item Status Card】 (title + optional following '-' lines)
      if (line.startsWith('【')) {
        const title = line;
        const details = [];
        i++;
        while (i < rawLines.length) {
          const next = rawLines[i].trim();
          if (!next) {
            // Check if another '-' line follows one blank line
            const peek = (rawLines[i + 1] || '').trim();
            if (peek.startsWith('-')) { i++; continue; }
            break;
          }
          if (next.startsWith('-')) {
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

      // Community / Livestream Chat Feed: [Title] followed by '- comment' lines, OR standalone '- comment' cluster
      if (line.startsWith('[') && line.endsWith(']')) {
        // Peek ahead skipping 1 blank line to see if '- ' comments follow
        let peekIdx = i + 1;
        while (peekIdx < rawLines.length && !rawLines[peekIdx].trim()) peekIdx++;
        if (peekIdx < rawLines.length && rawLines[peekIdx].trim().startsWith('- ')) {
          const header = line;
          const comments = [];
          i = peekIdx;
          while (i < rawLines.length) {
            const c = rawLines[i].trim();
            if (!c) {
              const p2 = (rawLines[i + 1] || '').trim();
              if (p2.startsWith('- ')) { i++; continue; }
              break;
            }
            if (c.startsWith('- ')) {
              comments.push(c.slice(2));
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
              // check it doesn't start a chat block
              let p3 = i + 2;
              while (p3 < rawLines.length && !rawLines[p3].trim()) p3++;
              if (!(p3 < rawLines.length && rawLines[p3].trim().startsWith('- '))) {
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

      // Standalone '- ' chat cluster
      if (line.startsWith('- ')) {
        const comments = [];
        while (i < rawLines.length) {
          const c = rawLines[i].trim();
          if (!c) {
            const p2 = (rawLines[i + 1] || '').trim();
            if (p2.startsWith('- ')) { i++; continue; }
            break;
          }
          if (c.startsWith('- ')) {
            comments.push(c.slice(2));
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

  function updateResumeButton() {
    const ed = state.manifest.editions.find((e) => e.id === state.activeEditionId);
    const last = state.lastRead;
    if (last && last.edId === state.activeEditionId) {
      const pct = state.progress[epKey(last.edId, last.epNum)] || 0;
      $('resumeBtnLabel').textContent = `이어 읽기 · 제${last.epNum}화`;
      $('resumeBtnSub').textContent = `${ed.shortName} · ${Math.round(pct)}% 읽음`;
      $('resumeBtn').onclick = () => openReader(last.edId, last.epNum, true);
    } else if (last) {
      const lastEd = state.manifest.editions.find((e) => e.id === last.edId);
      const pct = state.progress[epKey(last.edId, last.epNum)] || 0;
      $('resumeBtnLabel').textContent = `이어 읽기 · ${lastEd?.shortName || last.edId} 제${last.epNum}화`;
      $('resumeBtnSub').textContent = `${Math.round(pct)}% 읽음`;
      $('resumeBtn').onclick = () => openReader(last.edId, last.epNum, true);
    } else {
      $('resumeBtnLabel').textContent = `1화부터 첫 읽기`;
      $('resumeBtnSub').textContent = `${ed.shortName} · 총 ${ed.episodeCount}화`;
      $('resumeBtn').onclick = () => openReader(state.activeEditionId, 1, false);
    }
  }

  function renderEditionGrid() {
    const grid = $('editionGrid');
    grid.innerHTML = '';
    for (const ed of state.manifest.editions) {
      const btn = document.createElement('button');
      btn.className = `edition-card ${ed.id === state.activeEditionId ? 'active' : ''}`;
      btn.innerHTML = `
        <span class="ed-badge">${escapeHTML(ed.badge)}</span>
        <div class="ed-name">${escapeHTML(ed.name)}</div>
        <div class="ed-stats">${ed.episodeCount}화 · 약 ${(ed.totalChars / 10000).toFixed(1)}만 자</div>
      `;
      btn.addEventListener('click', () => selectEdition(ed.id));
      grid.appendChild(btn);
    }
    const active = state.manifest.editions.find((e) => e.id === state.activeEditionId);
    $('activeEditionTagline').textContent = active.tagline;
    $('editionSummaryMeta').textContent = active.status;
  }

  async function selectEdition(edId) {
    state.activeEditionId = edId;
    state.selectedArc = 'all';
    state.searchQuery = '';
    $('epSearchInput').value = '';
    renderEditionGrid();
    updateResumeButton();
    await renderTocList();
  }

  async function renderTocList() {
    const listEl = $('episodeList');
    const arcPillsEl = $('arcPills');
    listEl.innerHTML = '<div class="loading-box">회차 목록을 불러오는 중입니다…</div>';

    const edId = state.activeEditionId;
    const toc = await getToc(edId);
    const episodes = toc.episodes || [];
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
        b.textContent = `${a.start}~${Math.min(a.end, episodes[episodes.length - 1].num)}화`;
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
      const isLast = state.lastRead && state.lastRead.edId === edId && state.lastRead.epNum === ep.num;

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
        <span class="ep-chars">${formatChars(ep.chars)}</span>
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
    state.activeEditionId = edId;
    const toc = await getToc(edId);
    const total = toc.episodes.length;
    const clampedNum = Math.max(1, Math.min(epNum, total));
    const ep = await getEpisode(edId, clampedNum);
    if (!ep) {
      showToast('회차를 찾을 수 없습니다.');
      return;
    }

    state.currentEp = { edId, num: clampedNum, total, ep };
    const key = epKey(edId, clampedNum);
    state.readMap[key] = true;
    saveJSON(STORAGE_KEYS.readMap, state.readMap);

    state.lastRead = { edId, epNum: clampedNum, updatedAt: Date.now() };
    saveJSON(STORAGE_KEYS.lastRead, state.lastRead);

    // Update URL hash for direct phone bookmarking!
    const targetHash = `#${edId}/ep/${clampedNum}`;
    if (location.hash !== targetHash) {
      history.replaceState(null, '', targetHash);
    }

    const edMeta = state.manifest.editions.find((e) => e.id === edId);
    document.title = `${ep.title} · 회로를 갈아끼우는 천재 흑마법사`;

    $('readerTopEdition').textContent = edMeta.shortName;
    $('readerTopTitle').textContent = ep.title;
    $('chapterEditionBadge').textContent = edMeta.name;
    $('chapterTag').textContent = ep.tag ? `[${ep.tag}]` : '';
    $('chapterTitle').textContent = ep.title;
    $('chapterSubtitle').textContent = ep.subtitle && ep.subtitle !== ep.tag ? ep.subtitle : '';
    $('chapterStats').textContent = `공백 포함 ${ep.chars.toLocaleString()}자 · 예상 읽기 ${Math.max(2, Math.round(ep.chars / 550))}분`;
    $('chapterBody').innerHTML = renderNovelBody(ep.body);

    const hasPrev = clampedNum > 1;
    const hasNext = clampedNum < total;
    $('prevEpBtn').disabled = !hasPrev;
    $('endPrevBtn').disabled = !hasPrev;
    $('nextEpBtn').disabled = !hasNext;
    $('endNextBtn').disabled = !hasNext;

    if (hasNext) {
      const nextToc = toc.episodes.find((e) => e.num === clampedNum + 1);
      $('endNextBtn').querySelector('.end-next-label').textContent = '다음 화 바로 읽기 →';
      $('endNextSub').textContent = nextToc ? `${nextToc.title} · ${nextToc.subtitle}` : `제${clampedNum + 1}화`;
    } else {
      $('endNextBtn').querySelector('.end-next-label').textContent = '수록된 마지막 회차입니다';
      $('endNextSub').textContent = '다른 에디션이나 목차를 확인해 보세요';
    }

    updateReaderBookmarkUI();

    $('libraryView').classList.remove('active');
    $('readerView').classList.add('active');
    setHudHidden(false);

    // Scroll to saved percent or top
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
    document.title = '회로를 갈아끼우는 천재 흑마법사 · 네크로-소켓';
    history.replaceState(null, '', `#library/${state.activeEditionId}`);
    $('readerView').classList.remove('active');
    $('libraryView').classList.add('active');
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
      const ed = state.manifest.editions.find((e) => e.id === state.lastRead.edId);
      const pct = state.progress[epKey(state.lastRead.edId, state.lastRead.epNum)] || 0;
      html += `
        <button class="modal-ep-item current" data-jump-ed="${state.lastRead.edId}" data-jump-ep="${state.lastRead.epNum}" data-restore="1">
          <div>
            <div style="font-weight:700;font-size:14.5px;">⏱ 최근 읽던 곳 · ${escapeHTML(ed?.shortName || state.lastRead.edId)} 제${state.lastRead.epNum}화</div>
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
        const ed = state.manifest.editions.find((e) => e.id === b.edId);
        html += `
          <button class="modal-ep-item" data-jump-ed="${b.edId}" data-jump-ep="${b.epNum}" data-restore="1">
            <div>
              <div style="font-weight:700;font-size:14px;">★ ${escapeHTML(ed?.shortName || b.edId)} · 제${b.epNum}화</div>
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
    const ed = state.manifest.editions.find((e) => e.id === edId);
    const toc = await getToc(edId);
    $('quickTocHeading').textContent = `${ed.shortName} · 회차 바로가기 (${toc.episodes.length}화)`;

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

  async function openRoadmapModal() {
    const ed = state.manifest.editions.find((e) => e.id === state.activeEditionId);
    const toc = await getToc(state.activeEditionId);
    $('roadmapTitle').textContent = `${ed.shortName} · 세계관 & 100화 설계서`;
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
    const epMatch = h.match(/^#([a-z0-9_]+)\/ep\/(\d+)$/i);
    if (epMatch) {
      const [, edId, numStr] = epMatch;
      if (state.manifest.editions.some((e) => e.id === edId)) {
        await openReader(edId, Number(numStr), true);
        return;
      }
    }
    const libMatch = h.match(/^#library\/([a-z0-9_]+)$/i);
    if (libMatch && state.manifest.editions.some((e) => e.id === libMatch[1])) {
      state.activeEditionId = libMatch[1];
    }
    renderEditionGrid();
    updateResumeButton();
    updateBookmarkCounters();
    await renderTocList();
  }

  /* ================= EVENTS ================= */
  function bindEvents() {
    $('openRoadmapBtn').addEventListener('click', openRoadmapModal);
    $('installHintBtn').addEventListener('click', () => openModal('installModal'));
    $('openBookmarksFromHomeBtn').addEventListener('click', () => {
      renderBookmarksModal();
      openModal('bookmarksModal');
    });

    $('filterBookmarkBtn').addEventListener('click', () => {
      state.onlyBookmarked = !state.onlyBookmarked;
      $('filterBookmarkBtn').classList.toggle('active', state.onlyBookmarked);
      renderTocList();
    });

    $('sortOrderBtn').addEventListener('click', () => {
      state.sortDesc = !state.sortDesc;
      $('sortOrderBtn').textContent = state.sortDesc ? '최신화부터 ↑' : '1화부터 ↓';
      renderTocList();
    });

    $('epSearchInput').addEventListener('input', (e) => {
      state.searchQuery = e.target.value.trim();
      renderTocList();
    });

    // Reader navigation
    $('backToLibraryBtn').addEventListener('click', showLibrary);
    $('endTocBtn').addEventListener('click', showLibrary);
    $('prevEpBtn').addEventListener('click', () => state.currentEp && openReader(state.currentEp.edId, state.currentEp.num - 1, false));
    $('endPrevBtn').addEventListener('click', () => state.currentEp && openReader(state.currentEp.edId, state.currentEp.num - 1, false));
    $('nextEpBtn').addEventListener('click', () => state.currentEp && openReader(state.currentEp.edId, state.currentEp.num + 1, false));
    $('endNextBtn').addEventListener('click', () => state.currentEp && openReader(state.currentEp.edId, state.currentEp.num + 1, false));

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

    // Tap reading area to toggle HUD cleanly (ignore clicks on buttons/links/selections)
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

    // Modal close handlers
    document.querySelectorAll('.close-btn').forEach((btn) => {
      btn.addEventListener('click', closeAllModals);
    });
    document.querySelectorAll('.modal-backdrop').forEach((bg) => {
      bg.addEventListener('click', (e) => {
        if (e.target === bg) closeAllModals();
      });
    });

    // Scroll progress
    window.addEventListener('scroll', updateScrollProgress, { passive: true });

    // Keyboard shortcuts (desktop)
    window.addEventListener('keydown', (e) => {
      if (document.querySelector('.modal-backdrop.open')) {
        if (e.key === 'Escape') closeAllModals();
        return;
      }
      if (!state.currentEp) return;
      if (e.key === 'ArrowLeft' && state.currentEp.num > 1) {
        openReader(state.currentEp.edId, state.currentEp.num - 1, false);
      } else if (e.key === 'ArrowRight' && state.currentEp.num < state.currentEp.total) {
        openReader(state.currentEp.edId, state.currentEp.num + 1, false);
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
