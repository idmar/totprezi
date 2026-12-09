/* ═══════════════════════════════════════════════════════════
   多展廳 Prezi-style 互動畫布導航引擎
   支援 JSON 數據驅動、多展廳切換與分級 WebP 懶載入
   ═══════════════════════════════════════════════════════════ */

(() => {
  'use strict';

  const stage = document.getElementById('stage');
  const artworksContainer = document.getElementById('artworks');
  const zoneLabelsContainer = document.getElementById('zoneLabels');
  const constellation = document.getElementById('constellation');
  const centerNode = document.getElementById('centerNode');
  const switcherEl = document.getElementById('exhibitionSwitcher');
  const canvas = document.getElementById('particleCanvas');
  const ctx = canvas.getContext('2d');
  const loaderFill = document.getElementById('loaderFill');
  const loader = document.getElementById('loader');

  const MIN_SCALE = 0.15;
  const MAX_SCALE = 2.5;

  // ── 當前展廳動態數據 ─────────────────────────────────
  let STAGE_W = 4000;
  let STAGE_H = 2800;
  let STAGE_CENTER = [2000, 1400];
  let ARTWORKS = [];
  let ZONES = {};
  let currentExhibitionId = null;
  const exhibitionCache = new Map();
  const prefetchedExhibitions = new Set();

  // ── 畫布導航狀態 ─────────────────────────────────────
  let currentFrame = 'center';
  let history = ['center'];
  let isTouring = false;
  let isAutoPlaying = false;
  let tourTimer = null;
  let tourIndex = 0;
  let infoTimer = null;
  let introTipTimer = null;
  let resizeTimer = null;
  let loaderForceTimer = null;
  let infoImageToken = 0;
  let loadRequestToken = 0;
  let currentInfoArt = null;
  let isLightboxOpen = false;
  let idleAutoPlayTimer = null;
  let idleAutoPlayArmed = false;
  let particleResizeFn = null;

  const IDLE_AUTOPLAY_MS = 30000;

  // 單一相機狀態來源（取代 WebKitCSSMatrix 反解析）
  const camera = { tx: 0, ty: 0, scale: 0.5 };

  // ── 載入畫面控制 ─────────────────────────────────────
  function showLoader() {
    clearTimeout(loaderForceTimer);
    loader.style.display = 'flex';
    loader.classList.remove('hidden');
    loaderFill.style.width = '8%';
  }

  function hideLoader() {
    clearTimeout(loaderForceTimer);
    loaderFill.style.width = '100%';
    loader.classList.add('hidden');
    setTimeout(() => {
      if (loader.classList.contains('hidden')) {
        loader.style.display = 'none';
      }
    }, 1200);
  }

  function preloadThumbnails(artworks, token) {
    if (!artworks.length) {
      hideLoader();
      return;
    }
    let loadedCount = 0;
    const totalToLoad = artworks.length;

    artworks.forEach((art) => {
      const img = new Image();
      img.onload = img.onerror = () => {
        if (token !== loadRequestToken) return;
        loadedCount++;
        loaderFill.style.width = (loadedCount / totalToLoad * 100) + '%';
        if (loadedCount === totalToLoad) {
          setTimeout(() => {
            if (token === loadRequestToken) hideLoader();
          }, 250);
        }
      };
      img.src = art.thumb || art.image;
    });

    // 超時保底隱藏 loader
    loaderForceTimer = setTimeout(() => {
      if (token === loadRequestToken && !loader.classList.contains('hidden')) {
        hideLoader();
      }
    }, 5000);
  }

  // ── 多展廳切換器與載入 ───────────────────────────────
  function buildExhibitionSwitcher() {
    if (!switcherEl || !Array.isArray(EXHIBITIONS)) return;
    switcherEl.innerHTML = '';
    EXHIBITIONS.forEach((ex) => {
      const link = document.createElement('a');
      link.className = 'exhibition-tab';
      link.href = `?exhibition=${encodeURIComponent(ex.id)}`;
      link.dataset.exhibition = ex.id;
      link.textContent = ex.shortLabel || ex.label;
      link.title = ex.label;
      link.addEventListener('click', (e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        if (ex.id !== currentExhibitionId) {
          loadExhibition(ex.id, true);
        }
      });
      switcherEl.appendChild(link);
    });
  }

  function updateSwitcherActive(id) {
    if (!switcherEl) return;
    switcherEl.querySelectorAll('.exhibition-tab').forEach((btn) => {
      const isActive = btn.dataset.exhibition === id;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-current', isActive ? 'page' : 'false');
    });
  }

  function getInitialExhibitionId() {
    const params = new URLSearchParams(window.location.search);
    const requested = params.get('exhibition');
    if (requested && EXHIBITIONS.some(e => e.id === requested)) {
      return requested;
    }
    return EXHIBITIONS[0].id;
  }

  function renderExhibitionHeader(data) {
    document.title = data.pageTitle || `${data.artistZh} · ${data.titleZh}`;
    document.getElementById('centerTitleZh').textContent = data.titleZh;
    document.getElementById('centerTitleEn').textContent = data.titleEn;
    document.getElementById('centerArtistZh').textContent = data.artistZh;
    document.getElementById('centerArtistEn').textContent = data.artistEn;
    document.getElementById('centerExhibition').textContent = data.exhibition;
    document.getElementById('centerDate').textContent = data.date;

    const noteEl = document.getElementById('centerNote');
    noteEl.innerHTML = '';
    const openBracket = document.createElement('span');
    openBracket.className = 'bracket';
    openBracket.textContent = '「';
    noteEl.appendChild(openBracket);

    const lines = Array.isArray(data.curatorNoteLines) ? data.curatorNoteLines : [];
    lines.forEach((line, idx) => {
      noteEl.appendChild(document.createTextNode(line));
      if (idx < lines.length - 1) {
        noteEl.appendChild(document.createElement('br'));
      }
    });

    const closeBracket = document.createElement('span');
    closeBracket.className = 'bracket';
    closeBracket.textContent = '」';
    noteEl.appendChild(closeBracket);
  }

  function buildZoneLabels() {
    zoneLabelsContainer.innerHTML = '';
    Object.keys(ZONES).forEach((key) => {
      const z = ZONES[key];
      const el = document.createElement('div');
      el.className = 'zone-label';
      el.dataset.frame = `zone-${key}`;
      el.dataset.color = z.color;
      const [lx, ly] = z.labelPos || z.center;
      el.style.left = lx + 'px';
      el.style.top = ly + 'px';

      const h2 = document.createElement('h2');
      h2.textContent = z.name;
      const en = document.createElement('p');
      en.className = 'en';
      en.textContent = z.en;
      el.appendChild(h2);
      el.appendChild(en);

      el.addEventListener('click', () => {
        navigateTo(`zone-${key}`);
      });
      zoneLabelsContainer.appendChild(el);
    });
  }

  function getNextExhibitionId() {
    if (!Array.isArray(EXHIBITIONS) || !EXHIBITIONS.length) return null;
    const idx = EXHIBITIONS.findIndex(e => e.id === currentExhibitionId);
    const nextIdx = (idx + 1) % EXHIBITIONS.length;
    return EXHIBITIONS[nextIdx].id;
  }

  function getCurrentExhibitionMeta() {
    return EXHIBITIONS.find(e => e.id === currentExhibitionId) || EXHIBITIONS[0];
  }

  async function prefetchExhibition(id) {
    if (!id || prefetchedExhibitions.has(id)) return;
    const entry = EXHIBITIONS.find(e => e.id === id);
    if (!entry) return;
    prefetchedExhibitions.add(id);
    try {
      let data = exhibitionCache.get(entry.id);
      if (!data) {
        const res = await fetch(entry.file);
        if (!res.ok) return;
        data = await res.json();
        exhibitionCache.set(entry.id, data);
      }
      (data.artworks || []).forEach((art) => {
        const img = new Image();
        img.src = art.thumb || art.image;
      });
    } catch (_) {
      prefetchedExhibitions.delete(id);
    }
  }

  async function loadExhibition(id, pushUrl = true, options = {}) {
    const entry = EXHIBITIONS.find(e => e.id === id) || EXHIBITIONS[0];
    if (!entry) return false;

    const { seamless = false, keepAutoPlay = false } = options;
    const token = ++loadRequestToken;

    if (!keepAutoPlay && isTouring) {
      stopTour();
    }
    clearTimeout(infoTimer);
    infoTimer = null;
    hideInfoCard();

    if (seamless) {
      stage.style.opacity = '0';
      await new Promise((r) => setTimeout(r, 420));
      if (token !== loadRequestToken) return false;
    } else {
      showLoader();
    }

    try {
      let data = exhibitionCache.get(entry.id);
      if (!data) {
        const res = await fetch(entry.file);
        if (!res.ok) throw new Error(`HTTP ${res.status} loading ${entry.file}`);
        data = await res.json();
        exhibitionCache.set(entry.id, data);
      }
      if (token !== loadRequestToken) return false;

      currentExhibitionId = entry.id;
      updateSwitcherActive(entry.id);
      if (window.ExhibitionAudio) {
        window.ExhibitionAudio.setExhibition(entry.id);
      }

      if (pushUrl) {
        const url = new URL(window.location.href);
        url.searchParams.set('exhibition', entry.id);
        window.history.pushState({ exhibition: entry.id }, '', url);
      }

      STAGE_W = data.stage?.width || 4000;
      STAGE_H = data.stage?.height || 2800;
      STAGE_CENTER = data.stage?.center || [STAGE_W / 2, STAGE_H / 2];
      ARTWORKS = data.artworks || [];
      ZONES = data.zones || {};

      // 更新畫布與 SVG 尺寸
      stage.style.width = STAGE_W + 'px';
      stage.style.height = STAGE_H + 'px';
      constellation.setAttribute('viewBox', `0 0 ${STAGE_W} ${STAGE_H}`);
      constellation.style.width = STAGE_W + 'px';
      constellation.style.height = STAGE_H + 'px';
      centerNode.style.left = STAGE_CENTER[0] + 'px';
      centerNode.style.top = STAGE_CENTER[1] + 'px';

      renderExhibitionHeader(data);
      buildZoneLabels();
      buildArtworks();
      buildConstellation();

      if (!seamless) {
        preloadThumbnails(ARTWORKS, token);
      } else {
        hideLoader();
      }

      // 重置導航歷史與視角
      history.length = 0;
      history.push('center');
      currentFrame = 'center';
      updateBreadcrumb();
      updateZoneHighlights();

      const pos = getFramePosition('center');
      viewAt(pos.x, pos.y, pos.scale, false);

      requestAnimationFrame(() => {
        if (token !== loadRequestToken) return;
        stage.style.opacity = '1';
      });
      return true;
    } catch (err) {
      console.error('Failed to load exhibition:', err);
      stage.style.opacity = '1';
      hideLoader();
      return false;
    }
  }

  // ── 建立作品節點 ─────────────────────────────────────
  function buildArtworks() {
    artworksContainer.innerHTML = '';
    ARTWORKS.forEach((art) => {
      const el = document.createElement('div');
      el.className = `artwork zone-${art.zone}`;
      el.style.left = art.pos[0] + 'px';
      el.style.top = art.pos[1] + 'px';
      if (art.scale && art.scale !== 1) {
        el.style.transform = `translate(-50%, -50%) scale(${art.scale})`;
      }
      el.dataset.id = art.id;
      el.dataset.frame = 'work-' + art.id;

      const imgWrap = document.createElement('div');
      imgWrap.className = 'artwork-image';
      imgWrap.style.backgroundImage = `url("${art.thumb || art.image}")`;

      const caption = document.createElement('div');
      caption.className = 'artwork-caption';
      const titleZh = document.createElement('h3');
      titleZh.textContent = art.zh;
      const titleEn = document.createElement('span');
      titleEn.className = 'en';
      titleEn.textContent = art.en;
      caption.appendChild(titleZh);
      caption.appendChild(titleEn);

      el.appendChild(imgWrap);
      el.appendChild(caption);

      el.addEventListener('click', (e) => {
        e.stopPropagation();
        navigateTo('work-' + art.id, art);
      });
      artworksContainer.appendChild(el);
    });
  }

  // ── 連線（星座線，帶座標去重） ────────────────────────
  function buildConstellation() {
    // 僅清除線段與圓點，保留 <defs>
    constellation.querySelectorAll('line, circle').forEach(node => node.remove());

    const drawnDots = new Set();
    const [cx, cy] = STAGE_CENTER;

    Object.keys(ZONES).forEach((key) => {
      const z = ZONES[key];
      const grad = `lineGrad${key}`;
      addLine(cx, cy, z.center[0], z.center[1], grad, 2.5, drawnDots);
    });

    // 區內作品之間的連線
    ARTWORKS.forEach((art, i) => {
      ARTWORKS.slice(i + 1).forEach(other => {
        if (other.zone === art.zone) {
          const dist = Math.hypot(art.pos[0] - other.pos[0], art.pos[1] - other.pos[1]);
          if (dist < 900) {
            const grad = `lineGrad${art.zone}`;
            addLine(art.pos[0], art.pos[1], other.pos[0], other.pos[1], grad, 1, drawnDots);
          }
        }
      });
    });
  }

  function addLine(x1, y1, x2, y2, gradId, width = 1, drawnDots = null) {
    const ns = 'http://www.w3.org/2000/svg';
    const line = document.createElementNS(ns, 'line');
    line.setAttribute('x1', x1);
    line.setAttribute('y1', y1);
    line.setAttribute('x2', x2);
    line.setAttribute('y2', y2);
    line.setAttribute('stroke', `url(#${gradId})`);
    line.setAttribute('stroke-width', width);
    line.setAttribute('stroke-dasharray', '4 8');
    line.style.opacity = '0.6';
    constellation.appendChild(line);

    addDot(x1, y1, gradId, 3, drawnDots);
    addDot(x2, y2, gradId, 3, drawnDots);
  }

  function addDot(x, y, gradId, r = 2, drawnDots = null) {
    const key = `${x},${y},${gradId}`;
    if (drawnDots) {
      if (drawnDots.has(key)) return;
      drawnDots.add(key);
    }
    const ns = 'http://www.w3.org/2000/svg';
    const circle = document.createElementNS(ns, 'circle');
    circle.setAttribute('cx', x);
    circle.setAttribute('cy', y);
    circle.setAttribute('r', r);
    const colorMap = {
      lineGrad1: '#d4a574',
      lineGrad2: '#7a9eb5',
      lineGrad3: '#a8b89d'
    };
    circle.setAttribute('fill', colorMap[gradId] || '#d4a574');
    circle.setAttribute('opacity', '0.7');
    constellation.appendChild(circle);
  }

  // ── 視圖定位與相機狀態機 ─────────────────────────────
  function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
  }

  function applyTransform(animate = true) {
    stage.classList.toggle('no-transition', !animate);
    stage.style.transform = `translate(${camera.tx}px, ${camera.ty}px) scale(${camera.scale})`;
  }

  // 將畫布縮放 / 平移，使目標點 (x, y) 位於視窗中心，並以 scale 縮放
  function viewAt(targetX, targetY, scale = 1, animate = true) {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const s = clamp(scale, MIN_SCALE, MAX_SCALE);

    camera.scale = s;
    camera.tx = vw / 2 - targetX * s;
    camera.ty = vh / 2 - targetY * s;
    applyTransform(animate);
  }

  // 以螢幕座標 (anchorX, anchorY) 為錨點累積縮放（預設視窗中心）
  function zoomBy(factor, anchorX = window.innerWidth / 2, anchorY = window.innerHeight / 2, animate = true) {
    const newScale = clamp(camera.scale * factor, MIN_SCALE, MAX_SCALE);
    if (Math.abs(newScale - camera.scale) < 1e-4) return;
    const sx = (anchorX - camera.tx) / camera.scale;
    const sy = (anchorY - camera.ty) / camera.scale;
    camera.scale = newScale;
    camera.tx = anchorX - sx * newScale;
    camera.ty = anchorY - sy * newScale;
    applyTransform(animate);
  }

  function getOverviewScale() {
    const padX = window.innerWidth < 768 ? 24 : 80;
    const padY = window.innerWidth < 768 ? 40 : 80;
    const fitW = (window.innerWidth - padX) / STAGE_W;
    const fitH = (window.innerHeight - padY) / STAGE_H;
    return clamp(Math.min(fitW, fitH), MIN_SCALE, 0.85);
  }

  function getZoneScale(targetWidth, targetHeight, maxScale) {
    const fitW = (window.innerWidth * 0.9) / targetWidth;
    const fitH = (window.innerHeight * 0.86) / targetHeight;
    return clamp(Math.min(fitW, fitH, maxScale), MIN_SCALE, maxScale);
  }

  // 各視圖預設位置（中心瞄準點 + 自適應縮放）
  function getFramePosition(frame) {
    if (frame === 'center') {
      return { x: STAGE_CENTER[0], y: STAGE_CENTER[1], scale: getOverviewScale() };
    }
    if (frame.startsWith('zone-')) {
      const z = ZONES[frame.slice(5)];
      if (z) {
        const [vx, vy] = z.viewCenter || z.center;
        const [bw, bh] = z.viewBox || [1500, 1650];
        return { x: vx, y: vy, scale: getZoneScale(bw, bh, z.maxScale || 0.85) };
      }
    }
    if (frame.startsWith('work-')) {
      const id = frame.slice(5);
      const art = ARTWORKS.find(a => a.id === id);
      if (art) {
        const baseScale = 1.0 / (art.scale || 1);
        return { x: art.pos[0], y: art.pos[1], scale: baseScale };
      }
    }
    return { x: STAGE_CENTER[0], y: STAGE_CENTER[1], scale: getOverviewScale() };
  }

  function scheduleInfoCard(art) {
    clearTimeout(infoTimer);
    infoTimer = null;
    if (art) {
      infoTimer = setTimeout(() => {
        infoTimer = null;
        if (currentFrame === 'work-' + art.id) {
          showInfoCard(art);
        }
      }, 800);
    } else {
      hideInfoCard();
    }
  }

  function navigateTo(frame, art, options = {}) {
    if (!options.fromTour && isTouring) {
      stopTour();
    }
    currentFrame = frame;
    if (history[history.length - 1] !== frame) {
      history.push(frame);
    }
    const pos = getFramePosition(frame);
    viewAt(pos.x, pos.y, pos.scale, true);
    updateBreadcrumb();
    updateZoneHighlights();

    const resolvedArt = art || (frame.startsWith('work-') ? ARTWORKS.find(a => a.id === frame.slice(5)) : null);
    scheduleInfoCard(resolvedArt);

    clearTimeout(introTipTimer);
    introTipTimer = setTimeout(() => {
      const tip = document.getElementById('introTip');
      if (tip) tip.classList.add('hidden');
    }, 4000);
  }

  function goBack() {
    if (isTouring) stopTour();
    if (history.length <= 1) return;
    history.pop();
    const prev = history[history.length - 1] || 'center';
    currentFrame = prev;
    const pos = getFramePosition(prev);
    viewAt(pos.x, pos.y, pos.scale, true);
    updateBreadcrumb();
    updateZoneHighlights();
    const prevArt = prev.startsWith('work-') ? ARTWORKS.find(a => a.id === prev.slice(5)) : null;
    scheduleInfoCard(prevArt);
  }

  function goHome(options = {}) {
    if (!options.fromTour && isTouring) stopTour();
    history.length = 0;
    history.push('center');
    currentFrame = 'center';
    const pos = getFramePosition('center');
    viewAt(pos.x, pos.y, pos.scale, true);
    updateBreadcrumb();
    updateZoneHighlights();
    scheduleInfoCard(null);
  }

  // ── 麵包屑 ───────────────────────────────────────────
  function updateBreadcrumb() {
    const bc = document.getElementById('breadcrumb');
    bc.innerHTML = '';

    const homeCrumb = document.createElement('span');
    homeCrumb.className = 'crumb' + (currentFrame === 'center' ? ' active' : '');
    homeCrumb.textContent = '全覽';
    homeCrumb.addEventListener('click', () => goHome());
    bc.appendChild(homeCrumb);

    if (currentFrame === 'center') {
      homeCrumb.classList.add('active');
      return;
    }

    const sep1 = document.createElement('span');
    sep1.className = 'sep';
    sep1.textContent = '›';
    bc.appendChild(sep1);

    if (currentFrame.startsWith('zone-')) {
      const z = ZONES[currentFrame.slice(5)];
      if (z) {
        const zCrumb = document.createElement('span');
        zCrumb.className = 'crumb active';
        zCrumb.textContent = z.name;
        bc.appendChild(zCrumb);
      }
    } else if (currentFrame.startsWith('work-')) {
      const id = currentFrame.slice(5);
      const art = ARTWORKS.find(a => a.id === id);
      if (art) {
        const zoneNum = art.zone;
        const zCrumb = document.createElement('span');
        zCrumb.className = 'crumb';
        zCrumb.textContent = ZONES[zoneNum].name;
        zCrumb.addEventListener('click', () => navigateTo('zone-' + zoneNum));
        bc.appendChild(zCrumb);

        const sep2 = document.createElement('span');
        sep2.className = 'sep';
        sep2.textContent = '›';
        bc.appendChild(sep2);

        const artCrumb = document.createElement('span');
        artCrumb.className = 'crumb active';
        artCrumb.textContent = art.zh;
        bc.appendChild(artCrumb);
      }
    }

    const backSep = document.createElement('span');
    backSep.className = 'sep';
    backSep.textContent = '·';
    bc.appendChild(backSep);

    const backBtn = document.createElement('span');
    backBtn.className = 'crumb back';
    backBtn.textContent = '← 返回';
    backBtn.addEventListener('click', goBack);
    bc.appendChild(backBtn);
  }

  function updateZoneHighlights() {
    document.querySelectorAll('.zone-label').forEach(z => {
      if (currentFrame.startsWith('zone-')) {
        z.style.opacity = z.dataset.frame === currentFrame ? 1 : 0.2;
      } else if (currentFrame.startsWith('work-')) {
        const id = currentFrame.slice(5);
        const art = ARTWORKS.find(a => a.id === id);
        z.style.opacity = (art && z.dataset.frame === 'zone-' + art.zone) ? 1 : 0.2;
      } else {
        z.style.opacity = 1;
      }
    });

    document.querySelectorAll('.artwork').forEach(a => {
      const id = a.dataset.id;
      const isCurrent = currentFrame === 'work-' + id;
      a.classList.toggle('is-active', isCurrent);
      if (currentFrame === 'center') {
        a.style.opacity = 1;
      } else if (currentFrame.startsWith('zone-')) {
        const aid = a.dataset.frame.slice(5);
        const art = ARTWORKS.find(x => x.id === aid);
        a.style.opacity = (art && currentFrame === 'zone-' + art.zone) ? 1 : 0.15;
      } else if (currentFrame.startsWith('work-')) {
        a.style.opacity = isCurrent ? 1 : 0.2;
      }
    });
  }

  // ── 信息卡（縮圖秒顯 + 高清圖按需懶載入） ────────────
  function showInfoCard(art) {
    currentInfoArt = art;
    const card = document.getElementById('infoCard');
    card.classList.remove('hidden');
    document.body.classList.add('info-open');

    const imgEl = document.getElementById('infoImage');
    const imgWrap = imgEl.parentElement;
    infoImageToken++;
    imgEl.alt = `${art.zh} — ${art.en}`;

    // 以已快取的縮圖作為即時背景佔位，避免高清圖載入期間白屏閃爍
    if (imgWrap) {
      imgWrap.style.backgroundImage = art.thumb ? `url("${art.thumb}")` : '';
      imgWrap.style.backgroundSize = 'cover';
      imgWrap.style.backgroundPosition = 'center';
    }
    // 直接載入高清 WebP
    imgEl.src = art.image || art.thumb || '';

    document.getElementById('infoZh').textContent = art.zh;
    document.getElementById('infoEn').textContent = art.en;
    document.getElementById('infoYear').textContent = art.year;
    document.getElementById('infoMedium').textContent = art.medium;
    document.getElementById('infoSize').textContent = art.size;
    document.getElementById('infoNote').textContent = art.note;
  }

  function hideInfoCard() {
    clearTimeout(infoTimer);
    infoTimer = null;
    infoImageToken++;
    currentInfoArt = null;
    closeLightbox({ immediate: true, fromTour: true });
    const card = document.getElementById('infoCard');
    card.classList.add('hidden');
    document.body.classList.remove('info-open');
  }

  document.getElementById('closeInfo').addEventListener('click', () => {
    goBack();
  });

  // ── 全屏無裁剪 Lightbox 鑑賞（畫作真實色彩隨機粒子凝聚 / 消解） ──
  const lightboxEl = document.getElementById('lightbox');
  const lightboxImg = document.getElementById('lightboxImage');
  const lightboxZh = document.getElementById('lightboxZh');
  const lightboxEn = document.getElementById('lightboxEn');
  const lightboxMeta = document.getElementById('lightboxMeta');
  const lbCanvas = document.getElementById('lightboxParticleCanvas');
  const lbCtx = lbCanvas ? lbCanvas.getContext('2d') : null;

  const LIGHTBOX_EFFECTS = ['ash-drift', 'radial-bloom', 'vertical-rain', 'wave-dissolve'];
  let lightboxAnimToken = 0;
  let lightboxRafId = null;

  function pickRandomParticleEffect() {
    return LIGHTBOX_EFFECTS[Math.floor(Math.random() * LIGHTBOX_EFFECTS.length)];
  }

  function clearLightboxParticles() {
    if (lightboxRafId !== null) {
      cancelAnimationFrame(lightboxRafId);
      lightboxRafId = null;
    }
    if (lbCanvas && lbCtx) {
      lbCtx.setTransform(1, 0, 0, 1, 0, 0);
      lbCtx.clearRect(0, 0, lbCanvas.width, lbCanvas.height);
    }
  }

  function sampleArtworkParticles(imgEl, rect, effect, mode) {
    if (!imgEl || !imgEl.naturalWidth || !rect || rect.width < 20 || rect.height < 20) {
      return null;
    }
    const aspect = rect.width / rect.height;
    const isMobile = window.innerWidth < 768;
    const targetCount = isMobile ? 650 : 1250;
    const cols = Math.max(18, Math.round(Math.sqrt(targetCount * aspect)));
    const rows = Math.max(14, Math.round(cols / aspect));

    let pixels;
    try {
      const off = document.createElement('canvas');
      off.width = cols;
      off.height = rows;
      const octx = off.getContext('2d', { willReadFrequently: true });
      octx.drawImage(imgEl, 0, 0, cols, rows);
      pixels = octx.getImageData(0, 0, cols, rows).data;
    } catch (_) {
      return null;
    }

    const cellW = rect.width / cols;
    const cellH = rect.height / rows;
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxR = Math.hypot(rect.width / 2, rect.height / 2) || 1;
    const dirSign = Math.random() < 0.5 ? 1 : -1;
    const particles = [];

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const idx = (r * cols + c) * 4;
        const a = pixels[idx + 3];
        if (a < 24) continue;
        const red = pixels[idx];
        const green = pixels[idx + 1];
        const blue = pixels[idx + 2];

        const hx = rect.left + (c + 0.5) * cellW;
        const hy = rect.top + (r + 0.5) * cellH;
        const nx = c / Math.max(1, cols - 1);
        const ny = r / Math.max(1, rows - 1);
        const dx = hx - cx;
        const dy = hy - cy;
        const dist = Math.hypot(dx, dy);
        const angle = Math.atan2(dy, dx);

        let ox = hx;
        let oy = hy;
        let delay = 0;

        if (effect === 'ash-drift') {
          const drift = 110 + Math.random() * 260;
          ox = hx + dirSign * (40 + Math.random() * 180) + (Math.random() - 0.5) * 90;
          oy = hy - drift * (0.45 + Math.random() * 0.8);
          delay = (1 - ny) * 0.28 + Math.random() * 0.14;
        } else if (effect === 'radial-bloom') {
          const swirl = angle + dirSign * (0.55 + Math.random() * 0.85);
          const spread = dist + 140 + Math.random() * 240;
          ox = cx + Math.cos(swirl) * spread;
          oy = cy + Math.sin(swirl) * spread;
          delay = (dist / maxR) * 0.28 + Math.random() * 0.12;
        } else if (effect === 'vertical-rain') {
          const drop = 160 + Math.random() * 260;
          ox = hx + (Math.random() - 0.5) * 34;
          oy = hy + (mode === 'assemble' ? -drop : drop);
          delay = ((c % 7) / 7) * 0.16 + (mode === 'assemble' ? (1 - ny) : ny) * 0.24 + Math.random() * 0.08;
        } else {
          // wave-dissolve
          const waveX = dirSign * (130 + Math.random() * 210);
          const waveY = Math.sin(nx * Math.PI * 3 + ny * 2) * 95 + (Math.random() - 0.5) * 80;
          ox = hx + waveX;
          oy = hy + waveY;
          delay = (dirSign > 0 ? nx : 1 - nx) * 0.34 + Math.random() * 0.08;
        }

        particles.push({
          sx: mode === 'assemble' ? ox : hx,
          sy: mode === 'assemble' ? oy : hy,
          ex: mode === 'assemble' ? hx : ox,
          ey: mode === 'assemble' ? hy : oy,
          size: Math.max(cellW, cellH) * (0.72 + Math.random() * 0.45),
          color: `rgb(${red},${green},${blue})`,
          delay: Math.min(0.42, delay)
        });
      }
    }

    return particles;
  }

  function runLightboxParticles(mode, effect, onDone) {
    const token = ++lightboxAnimToken;
    clearLightboxParticles();

    const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion || !lbCanvas || !lbCtx || !lightboxImg) {
      if (mode === 'assemble') {
        lightboxImg.style.opacity = '1';
      } else {
        lightboxImg.style.opacity = '0';
        lightboxEl.classList.add('hidden');
      }
      if (onDone) onDone();
      return;
    }

    const rect = lightboxImg.getBoundingClientRect();
    const particles = sampleArtworkParticles(lightboxImg, rect, effect, mode);
    if (!particles || !particles.length) {
      if (mode === 'assemble') {
        lightboxImg.style.opacity = '1';
      } else {
        lightboxImg.style.opacity = '0';
        lightboxEl.classList.add('hidden');
      }
      if (onDone) onDone();
      return;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    lbCanvas.width = Math.floor(vw * dpr);
    lbCanvas.height = Math.floor(vh * dpr);
    lbCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const duration = mode === 'assemble' ? 920 : 860;
    const startTime = performance.now();
    let imgRevealed = false;
    let backdropFaded = false;

    if (mode === 'assemble') {
      lightboxImg.style.opacity = '0';
    } else {
      lightboxImg.style.opacity = '0';
    }

    function step(now) {
      if (token !== lightboxAnimToken) return;
      const rawT = Math.min(1, (now - startTime) / duration);
      lbCtx.clearRect(0, 0, vw, vh);

      if (mode === 'assemble' && !imgRevealed && rawT >= 0.68) {
        imgRevealed = true;
        lightboxImg.style.opacity = '1';
      }
      if (mode === 'dissolve' && !backdropFaded && rawT >= 0.55) {
        backdropFaded = true;
        lightboxEl.classList.add('hidden');
      }

      const globalFade = mode === 'assemble'
        ? (rawT > 0.72 ? 1 - (rawT - 0.72) / 0.28 : 1)
        : 1;

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        const localT = Math.max(0, Math.min(1, (rawT - p.delay) / Math.max(0.12, 1 - p.delay)));
        const eased = mode === 'assemble'
          ? 1 - Math.pow(1 - localT, 3)
          : localT * localT * (2.2 - 1.2 * localT);

        const x = p.sx + (p.ex - p.sx) * eased;
        const y = p.sy + (p.ey - p.sy) * eased;
        const alpha = mode === 'assemble'
          ? Math.min(1, localT * 1.8) * globalFade
          : Math.max(0, 1 - eased) * 0.95;

        if (alpha <= 0.01) continue;
        const s = mode === 'assemble'
          ? p.size * (0.55 + 0.45 * eased)
          : p.size * (1 - 0.45 * eased);

        lbCtx.globalAlpha = alpha;
        lbCtx.fillStyle = p.color;
        lbCtx.fillRect(x - s * 0.5, y - s * 0.5, s, s);
      }
      lbCtx.globalAlpha = 1;

      if (rawT < 1) {
        lightboxRafId = requestAnimationFrame(step);
      } else {
        clearLightboxParticles();
        if (mode === 'assemble') {
          lightboxImg.style.opacity = '1';
        } else {
          lightboxEl.classList.add('hidden');
        }
        if (onDone) onDone();
      }
    }

    lightboxRafId = requestAnimationFrame(step);
  }

  function renderLightboxArt(art) {
    if (!art || !lightboxEl) return;
    currentInfoArt = art;
    lightboxImg.alt = `${art.zh} — ${art.en}`;
    lightboxZh.textContent = art.zh;
    lightboxEn.textContent = art.en;
    lightboxMeta.textContent = [art.year, art.medium, art.size].filter(Boolean).join(' · ');
  }

  function waitImageReady(imgEl, src, timeoutMs = 900) {
    return new Promise((resolve) => {
      if (!src) return resolve();
      const done = () => resolve();
      const timer = setTimeout(done, timeoutMs);
      const finish = () => {
        clearTimeout(timer);
        resolve();
      };
      imgEl.onload = finish;
      imgEl.onerror = finish;
      if (imgEl.getAttribute('src') === src && imgEl.complete && imgEl.naturalWidth > 0) {
        finish();
      } else {
        imgEl.src = src;
      }
    });
  }

  function openLightbox(art = currentInfoArt, options = {}) {
    if (!art || !lightboxEl) return;
    const { fromTour = false, onReady = null } = options;
    if (!fromTour && isTouring) stopTour();

    const openToken = ++lightboxAnimToken;
    clearLightboxParticles();
    renderLightboxArt(art);

    const effect = pickRandomParticleEffect();
    lightboxEl.dataset.particleEffect = effect;
    lightboxImg.style.opacity = '0';
    isLightboxOpen = true;
    lightboxEl.classList.remove('hidden');

    const targetSrc = art.image || art.thumb || '';
    waitImageReady(lightboxImg, targetSrc).then(() => {
      if (openToken !== lightboxAnimToken || !isLightboxOpen) return;
      requestAnimationFrame(() => {
        if (openToken !== lightboxAnimToken || !isLightboxOpen) return;
        runLightboxParticles('assemble', effect, () => {
          if (onReady) onReady();
        });
      });
    });
  }

  function closeLightbox(options = {}) {
    if (!lightboxEl) return;
    const { immediate = false, fromTour = false, onComplete = null } = options;
    if (!fromTour && isTouring) stopTour();

    if (!isLightboxOpen) {
      clearLightboxParticles();
      lightboxEl.classList.add('hidden');
      if (onComplete) onComplete();
      return;
    }

    isLightboxOpen = false;
    if (immediate) {
      lightboxAnimToken++;
      clearLightboxParticles();
      lightboxImg.style.opacity = '0';
      lightboxEl.classList.add('hidden');
      if (onComplete) onComplete();
      return;
    }

    const effect = pickRandomParticleEffect();
    lightboxEl.dataset.particleEffect = effect;
    runLightboxParticles('dissolve', effect, () => {
      if (onComplete) onComplete();
    });
  }

  function stepLightbox(delta) {
    if (!isLightboxOpen || !ARTWORKS.length) return;
    if (isTouring) stopTour();
    const idx = currentInfoArt ? ARTWORKS.findIndex(a => a.id === currentInfoArt.id) : 0;
    const nextIdx = (idx + delta + ARTWORKS.length) % ARTWORKS.length;
    const nextArt = ARTWORKS[nextIdx];
    // 同步更新背景舞台與信息卡，並以隨機粒子效果展現下一幅
    navigateTo('work-' + nextArt.id, nextArt);
    showInfoCard(nextArt);
    openLightbox(nextArt);
  }

  const infoImageWrap = document.getElementById('infoImageWrap');
  if (infoImageWrap) {
    infoImageWrap.addEventListener('click', () => openLightbox(currentInfoArt));
  }
  const openLightboxBtn = document.getElementById('openLightboxBtn');
  if (openLightboxBtn) {
    openLightboxBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openLightbox(currentInfoArt);
    });
  }
  if (lightboxEl) {
    document.getElementById('lightboxClose').addEventListener('click', () => closeLightbox());
    document.getElementById('lightboxPrev').addEventListener('click', (e) => {
      e.stopPropagation();
      stepLightbox(-1);
    });
    document.getElementById('lightboxNext').addEventListener('click', (e) => {
      e.stopPropagation();
      stepLightbox(1);
    });
    lightboxEl.addEventListener('click', (e) => {
      if (e.target === lightboxEl || e.target.classList.contains('lightbox-stage')) {
        closeLightbox();
      }
    });
  }

  // ── 縮放控制 ─────────────────────────────────────────
  document.getElementById('zoomIn').addEventListener('click', () => {
    if (isTouring) stopTour();
    zoomBy(1.35, window.innerWidth / 2, window.innerHeight / 2, true);
  });
  document.getElementById('zoomOut').addEventListener('click', () => {
    if (isTouring) stopTour();
    zoomBy(1 / 1.35, window.innerWidth / 2, window.innerHeight / 2, true);
  });
  document.getElementById('zoomReset').addEventListener('click', () => goHome());

  // 中心卡 → 全覽
  centerNode.addEventListener('click', () => {
    if (currentFrame !== 'center') goHome();
  });

  // ── Tour 導覽 & 跨展廳無縫自動巡展 ──────────────────
  const tourBtnEl = document.getElementById('tourBtn');
  const autoPlayBtnEl = document.getElementById('autoPlayBtn');
  let tourStepToken = 0;

  tourBtnEl.addEventListener('click', () => {
    if (isTouring && !isAutoPlaying) stopTour();
    else startTour(false);
  });

  if (autoPlayBtnEl) {
    autoPlayBtnEl.addEventListener('click', () => {
      if (isAutoPlaying) stopTour();
      else startTour(true);
    });
  }

  function startTour(loopAll = false) {
    if (!ARTWORKS.length) return;
    stopTour();
    isTouring = true;
    isAutoPlaying = loopAll;
    tourIndex = 0;
    tourStepToken++;

    if (loopAll && autoPlayBtnEl) {
      autoPlayBtnEl.classList.add('active');
      autoPlayBtnEl.querySelector('.play-icon').textContent = '■';
      autoPlayBtnEl.querySelector('.tour-text').textContent = '停止巡展 · Stop Loop';
      // 提前在背景預取下一個展廳的數據與縮圖，實現切換零等待
      prefetchExhibition(getNextExhibitionId());
    } else {
      tourBtnEl.classList.add('active');
      tourBtnEl.querySelector('.play-icon').textContent = '■';
      tourBtnEl.querySelector('.tour-text').textContent = 'Stop · 停止導覽';
    }

    document.getElementById('tourProgress').classList.remove('hidden');
    updateTourProgress(0);
    goHome({ fromTour: true });
    tourTimer = setTimeout(() => nextTourStep(), 1400);
  }

  function stopTour() {
    tourStepToken++;
    isTouring = false;
    isAutoPlaying = false;
    clearTimeout(tourTimer);
    tourTimer = null;

    tourBtnEl.classList.remove('active');
    tourBtnEl.querySelector('.play-icon').textContent = '▶';
    tourBtnEl.querySelector('.tour-text').textContent = 'Guide Me · 帶我走一遍';

    if (autoPlayBtnEl) {
      autoPlayBtnEl.classList.remove('active');
      autoPlayBtnEl.querySelector('.play-icon').textContent = '∞';
      autoPlayBtnEl.querySelector('.tour-text').textContent = '自動巡展 · Auto Play';
    }

    document.getElementById('tourProgress').classList.add('hidden');
  }

  function nextTourStep() {
    if (!isTouring) return;
    const myToken = ++tourStepToken;

    if (tourIndex >= ARTWORKS.length) {
      if (isAutoPlaying && EXHIBITIONS.length > 1) {
        // 先平滑回到當前展廳全覽作收尾，再無縫切換至下一個展廳循環播放
        goHome({ fromTour: true });
        const nextId = getNextExhibitionId();
        prefetchExhibition(nextId);
        tourTimer = setTimeout(async () => {
          if (!isAutoPlaying || myToken !== tourStepToken) return;
          const ok = await loadExhibition(nextId, true, { seamless: true, keepAutoPlay: true });
          if (!ok || !isAutoPlaying || myToken !== tourStepToken) return;
          tourIndex = 0;
          updateTourProgress(0);
          prefetchExhibition(getNextExhibitionId());
          tourTimer = setTimeout(() => {
            if (isAutoPlaying && myToken === tourStepToken) nextTourStep();
          }, 2200);
        }, 1800);
        return;
      }
      stopTour();
      goHome();
      return;
    }

    const art = ARTWORKS[tourIndex];
    tourIndex++;
    // 1. 鏡頭移至該畫作並在 800ms 後展開右側信息卡標籤
    navigateTo('work-' + art.id, art, { fromTour: true });
    updateTourProgress(tourIndex);

    // 2. 右側信息卡展示 ~2.2 秒後，以隨機粒子效果自動展開全屏鑑賞
    tourTimer = setTimeout(() => {
      if (!isTouring || myToken !== tourStepToken) return;
      openLightbox(art, {
        fromTour: true,
        onReady: () => {
          if (!isTouring || myToken !== tourStepToken) return;
          // 3. 全屏鑑賞清晰停留 5 秒後，以隨機粒子消解關閉並進入下一幅
          tourTimer = setTimeout(() => {
            if (!isTouring || myToken !== tourStepToken) return;
            closeLightbox({
              fromTour: true,
              onComplete: () => {
                if (!isTouring || myToken !== tourStepToken) return;
                tourTimer = setTimeout(() => {
                  if (isTouring && myToken === tourStepToken) nextTourStep();
                }, 650);
              }
            });
          }, 5000);
        }
      });
    }, 3000);
  }

  function updateTourProgress(step = tourIndex) {
    const fill = document.getElementById('progressFill');
    const text = document.getElementById('progressText');
    const total = ARTWORKS.length || 1;
    fill.style.width = ((step) / total * 100) + '%';
    if (isAutoPlaying) {
      const meta = getCurrentExhibitionMeta();
      const label = meta ? meta.shortLabel : '';
      text.textContent = `巡展 · ${label} · ${step} / ${ARTWORKS.length}`;
    } else {
      text.textContent = `${step} / ${ARTWORKS.length}`;
    }
  }

  // ── 鍵盤導航 ─────────────────────────────────────────
  document.addEventListener('keydown', (e) => {
    if (isLightboxOpen) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeLightbox();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        stepLightbox(1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        stepLightbox(-1);
      }
      return;
    }

    if (isTouring && (e.key === 'Escape' || e.key === ' ')) {
      e.preventDefault();
      stopTour();
      return;
    }

    if (e.key === 'Escape') {
      if (currentFrame === 'center') return;
      if (currentFrame.startsWith('work-')) {
        const id = currentFrame.slice(5);
        const art = ARTWORKS.find(a => a.id === id);
        if (art) navigateTo('zone-' + art.zone);
      } else {
        goHome();
      }
      return;
    }

    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      if (currentFrame.startsWith('work-') && ARTWORKS.length) {
        const id = currentFrame.slice(5);
        const idx = ARTWORKS.findIndex(a => a.id === id);
        const next = ARTWORKS[(idx + 1) % ARTWORKS.length];
        navigateTo('work-' + next.id, next);
      } else if (currentFrame.startsWith('zone-')) {
        const zn = parseInt(currentFrame.slice(5), 10);
        const first = ARTWORKS.find(a => a.zone === zn);
        if (first) navigateTo('work-' + first.id, first);
      } else if (currentFrame === 'center' && ZONES['1']) {
        navigateTo('zone-1');
      }
      e.preventDefault();
    }

    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      if (currentFrame.startsWith('work-') && ARTWORKS.length) {
        const id = currentFrame.slice(5);
        const idx = ARTWORKS.findIndex(a => a.id === id);
        const prev = ARTWORKS[(idx - 1 + ARTWORKS.length) % ARTWORKS.length];
        navigateTo('work-' + prev.id, prev);
      } else if (currentFrame.startsWith('zone-')) {
        goHome();
      }
      e.preventDefault();
    }
  });

  // 鍵盤數字快捷鍵：1/2/3 → 區，0/h → 全覽
  document.addEventListener('keydown', (e) => {
    if (isLightboxOpen) return;
    if (e.key === '1' && ZONES['1']) navigateTo('zone-1');
    if (e.key === '2' && ZONES['2']) navigateTo('zone-2');
    if (e.key === '3' && ZONES['3']) navigateTo('zone-3');
    if (e.key === '0' || e.key === 'h') goHome();
  });

  // ── 統一 Pointer Events：滑鼠 / 單指拖曳 + 雙指捏合縮放 ──
  const activePointers = new Map();
  let isDragging = false;
  let hasDragged = false;
  let dragStart = { x: 0, y: 0 };
  let dragOrigin = { tx: 0, ty: 0 };
  let pinchState = null;

  function getPinchMetrics() {
    const pts = Array.from(activePointers.values());
    const dx = pts[1].x - pts[0].x;
    const dy = pts[1].y - pts[0].y;
    return {
      dist: Math.hypot(dx, dy) || 1,
      midX: (pts[0].x + pts[1].x) / 2,
      midY: (pts[0].y + pts[1].y) / 2
    };
  }

  stage.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    // 單指滑鼠點擊節點時讓 click 正常觸發；觸控多指時允許捏合縮放
    if (activePointers.size === 0 && e.pointerType === 'mouse' && (e.target.closest('.artwork') || e.target.closest('.zone-label'))) {
      return;
    }

    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 1) {
      isDragging = true;
      hasDragged = false;
      pinchState = null;
      dragStart.x = e.clientX;
      dragStart.y = e.clientY;
      dragOrigin.tx = camera.tx;
      dragOrigin.ty = camera.ty;
      stage.classList.add('no-transition');
      document.body.style.cursor = 'grabbing';
    } else if (activePointers.size === 2) {
      isDragging = false;
      hasDragged = true;
      if (isTouring) stopTour();
      pinchState = getPinchMetrics();
      stage.classList.add('no-transition');
    }
  });

  window.addEventListener('pointermove', (e) => {
    if (!activePointers.has(e.pointerId)) return;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 2 && pinchState) {
      const next = getPinchMetrics();
      const ratio = next.dist / pinchState.dist;
      const dx = next.midX - pinchState.midX;
      const dy = next.midY - pinchState.midY;

      camera.tx += dx;
      camera.ty += dy;
      applyTransform(false);
      if (Math.abs(ratio - 1) > 0.002) {
        zoomBy(ratio, next.midX, next.midY, false);
      }
      pinchState = next;
      return;
    }

    if (isDragging && activePointers.size === 1) {
      const dx = e.clientX - dragStart.x;
      const dy = e.clientY - dragStart.y;
      if (!hasDragged && Math.hypot(dx, dy) > 5) {
        hasDragged = true;
        if (isTouring) stopTour();
      }
      if (hasDragged) {
        camera.tx = dragOrigin.tx + dx;
        camera.ty = dragOrigin.ty + dy;
        applyTransform(false);
      }
    }
  });

  function handlePointerEnd(e) {
    if (!activePointers.has(e.pointerId)) return;
    activePointers.delete(e.pointerId);

    if (activePointers.size === 1) {
      // 雙指鬆開剩單指時平滑接續拖曳，避免畫面跳動
      const [remaining] = activePointers.values();
      pinchState = null;
      isDragging = true;
      dragStart.x = remaining.x;
      dragStart.y = remaining.y;
      dragOrigin.tx = camera.tx;
      dragOrigin.ty = camera.ty;
    } else if (activePointers.size === 0) {
      isDragging = false;
      pinchState = null;
      document.body.style.cursor = '';
      stage.classList.remove('no-transition');
    }
  }

  window.addEventListener('pointerup', handlePointerEnd);
  window.addEventListener('pointercancel', handlePointerEnd);

  stage.addEventListener('click', (e) => {
    if (hasDragged) {
      e.stopPropagation();
      e.preventDefault();
      hasDragged = false;
    }
  }, true);

  // 滾輪縮放（以鼠標為錨點平滑累積）
  window.addEventListener('wheel', (e) => {
    if (isLightboxOpen || e.target.closest('.info-card')) return;
    e.preventDefault();
    if (isTouring) stopTour();
    const factor = e.deltaY > 0 ? 1 / 1.12 : 1.12;
    zoomBy(factor, e.clientX, e.clientY, false);
  }, { passive: false });

  // ── 背景粒子動畫（DPR 適配 + 距離平方剪枝 + 背景暫停 + 減弱動態） ──
  function initParticles() {
    let viewW = window.innerWidth;
    let viewH = window.innerHeight;
    let rafId = null;
    const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const maxDist = 120;
    const maxDistSq = maxDist * maxDist;

    function resizeCanvas() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      viewW = window.innerWidth;
      viewH = window.innerHeight;
      canvas.width = Math.floor(viewW * dpr);
      canvas.height = Math.floor(viewH * dpr);
      canvas.style.width = viewW + 'px';
      canvas.style.height = viewH + 'px';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    resizeCanvas();
    particleResizeFn = resizeCanvas;

    const count = viewW < 768 ? 45 : 80;
    const particles = [];
    for (let i = 0; i < count; i++) {
      particles.push({
        x: Math.random() * viewW,
        y: Math.random() * viewH,
        vx: (Math.random() - 0.5) * 0.15,
        vy: (Math.random() - 0.5) * 0.15,
        r: Math.random() * 1.5 + 0.3,
        alpha: Math.random() * 0.5 + 0.1
      });
    }

    function drawFrame(stepMovement) {
      ctx.clearRect(0, 0, viewW, viewH);
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        if (stepMovement) {
          p.x += p.vx;
          p.y += p.vy;
          if (p.x < 0) p.x = viewW;
          else if (p.x > viewW) p.x = 0;
          if (p.y < 0) p.y = viewH;
          else if (p.y > viewH) p.y = 0;
        }
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(212, 165, 116, ${p.alpha})`;
        ctx.fill();
      }

      ctx.lineWidth = 0.4;
      for (let i = 0; i < particles.length; i++) {
        const a = particles[i];
        for (let j = i + 1; j < particles.length; j++) {
          const b = particles[j];
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const distSq = dx * dx + dy * dy;
          if (distSq < maxDistSq) {
            const d = Math.sqrt(distSq);
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.strokeStyle = `rgba(212, 165, 116, ${(1 - d / maxDist) * 0.1})`;
            ctx.stroke();
          }
        }
      }
    }

    function animate() {
      if (document.hidden) {
        rafId = null;
        return;
      }
      drawFrame(true);
      rafId = requestAnimationFrame(animate);
    }

    if (reducedMotion) {
      drawFrame(false);
    } else {
      animate();
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
          if (rafId !== null) {
            cancelAnimationFrame(rafId);
            rafId = null;
          }
        } else if (rafId === null) {
          animate();
        }
      });
    }
  }

  window.addEventListener('resize', () => {
    if (particleResizeFn) particleResizeFn();
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      const pos = getFramePosition(currentFrame);
      viewAt(pos.x, pos.y, pos.scale, false);
    }, 100);
  });

  // ── 首次載入 30 秒無交互自動開啟自動巡展 ─────────────
  const IDLE_CANCEL_EVENTS = ['pointerdown', 'wheel', 'keydown', 'touchstart'];

  function cancelInitialIdleAutoPlay() {
    if (!idleAutoPlayArmed) return;
    idleAutoPlayArmed = false;
    clearTimeout(idleAutoPlayTimer);
    idleAutoPlayTimer = null;
    IDLE_CANCEL_EVENTS.forEach((evt) => {
      window.removeEventListener(evt, cancelInitialIdleAutoPlay, true);
    });
  }

  function armInitialIdleAutoPlay() {
    cancelInitialIdleAutoPlay();
    idleAutoPlayArmed = true;
    IDLE_CANCEL_EVENTS.forEach((evt) => {
      window.addEventListener(evt, cancelInitialIdleAutoPlay, { capture: true, passive: true });
    });
    idleAutoPlayTimer = setTimeout(() => {
      cancelInitialIdleAutoPlay();
      if (!isTouring && !isAutoPlaying && !isLightboxOpen && ARTWORKS.length) {
        startTour(true);
      }
    }, IDLE_AUTOPLAY_MS);
  }

  // 觸控裝置自動適配操作提示語
  function updateIntroTipForDevice() {
    const tipP = document.querySelector('#introTip p');
    if (!tipP) return;
    if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) {
      tipP.textContent = '單指拖曳平移 · 雙指縮放 · 點擊作品進入';
    }
  }

  // 支援瀏覽器前進 / 後退切換展廳
  window.addEventListener('popstate', () => {
    const id = getInitialExhibitionId();
    if (id !== currentExhibitionId) {
      loadExhibition(id, false);
    }
  });

  // ── 初始化 ───────────────────────────────────────────
  function init() {
    updateIntroTipForDevice();
    buildExhibitionSwitcher();
    initParticles();

    const audioBtn = document.getElementById('audioBtn');
    if (audioBtn && window.ExhibitionAudio) {
      audioBtn.addEventListener('click', () => window.ExhibitionAudio.toggle());
    }

    loadExhibition(getInitialExhibitionId(), false).then((ok) => {
      if (ok) {
        armInitialIdleAutoPlay();
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
