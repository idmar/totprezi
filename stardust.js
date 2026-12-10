/* ═══════════════════════════════════════════════════════════
   原生 WebGL + GLSL 3D 星塵粒子引擎 · Zero-Dependency Stardust
   直接於 GPU 採樣畫作原色紋理，支援 52,000+ 柔邊發光星塵微粒
   支援從右側資訊卡縮圖出發凝聚為全屏畫作，收起時沿 3D 軌跡精準回落至縮圖
   4 種 3D 隨機特效：stardust-wind / nebula-vortex / celestial-sand / cosmic-ripple
   ═══════════════════════════════════════════════════════════ */

(() => {
  'use strict';

  const EFFECTS = ['stardust-wind', 'nebula-vortex', 'celestial-sand', 'cosmic-ripple'];

  const VERTEX_SHADER_SRC = `
    precision highp float;

    attribute vec2 aUv;
    attribute vec3 aSeed;

    uniform vec2 uViewport;
    uniform vec4 uRect;        // 全屏目標矩形: left, top, width, height (CSS px)
    uniform vec4 uThumbRect;   // 右側縮圖矩形: left, top, width, height (CSS px)
    uniform float uThumbScale; // 縮圖相對於全屏圖的尺寸比例
    uniform float uDpr;
    uniform float uProgress;   // 0.0 = 全屏高清畫作, 1.0 = 右側縮圖位置
    uniform float uTime;
    uniform float uEffect;     // 0: wind, 1: vortex, 2: sand, 3: ripple
    uniform float uDir;        // -1.0 or +1.0
    uniform float uBaseSize;
    uniform float uCamDist;

    varying vec2 vUv;
    varying float vAlpha;
    varying float vScatter;
    varying float vSparkle;

    // 輕量 3D 渦流噪聲（純 GPU 並行）
    vec3 flowNoise(vec3 p) {
      float nx = sin(p.y * 1.8 + p.z * 0.9 + uTime * 0.9) + cos(p.y * 0.8 - p.x * 1.1);
      float ny = cos(p.x * 1.6 - p.z * 0.8 + uTime * 0.8) + sin(p.z * 1.2 + p.x * 0.7);
      float nz = sin(p.x * 1.3 + p.y * 1.4 - uTime * 0.7) + cos(p.y * 1.1 - p.z * 0.9);
      return vec3(nx, ny, nz) * 0.5;
    }

    void main() {
      vUv = aUv;

      // 全屏畫作目標座標（z = 0 與 CSS 像素 1:1 對齊）
      float hx = (uRect.x + aUv.x * uRect.z) - uViewport.x * 0.5;
      float hy = uViewport.y * 0.5 - (uRect.y + aUv.y * uRect.w);
      vec3 fullPos = vec3(hx, hy, 0.0);

      // 右側縮圖出發 / 回落座標（與 #infoImageWrap 精準對齊）
      float tx = (uThumbRect.x + aUv.x * uThumbRect.z) - uViewport.x * 0.5;
      float ty = uViewport.y * 0.5 - (uThumbRect.y + aUv.y * uThumbRect.w);
      vec3 thumbPos = vec3(tx, ty, 0.0);

      // 依特效計算錯峰延遲，形成星塵流波次飛渡
      vec2 rel = aUv - 0.5;
      float radial = length(rel) * 1.414;
      float delay = 0.0;

      if (uEffect < 0.5) {
        // stardust-wind: 從縮圖近側（右）或對角逐層掀起星塵流
        delay = (1.0 - aUv.x) * 0.24 + (1.0 - aUv.y) * 0.12 + aSeed.x * 0.10;
      } else if (uEffect < 1.5) {
        // nebula-vortex: 外圈先起旋，內圈緊隨
        delay = (1.0 - clamp(radial, 0.0, 1.0)) * 0.26 + aSeed.x * 0.12;
      } else if (uEffect < 2.5) {
        // celestial-sand: 縱向流沙微列交錯飛渡
        delay = (1.0 - aUv.y) * 0.26 + fract(aUv.x * 19.0) * 0.08 + aSeed.x * 0.10;
      } else {
        // cosmic-ripple: 從中心向外擴散的空間波紋
        delay = clamp(radial, 0.0, 1.0) * 0.28 + aSeed.x * 0.10;
      }

      float localP = clamp((uProgress - delay) / max(0.22, 1.0 - delay), 0.0, 1.0);
      // 平滑 S 曲線插值：0.0 精準貼合全屏圖，1.0 精準貼合右側縮圖
      float ease = localP * localP * (3.0 - 2.0 * localP);
      // 飛行中段弧線權重（起點 0、終點 0、中段 1，確保兩端嚴絲合縫對齊）
      float arc = sin(localP * 3.14159265);
      float arcSoft = pow(arc, 0.85);

      vec3 pos = mix(fullPos, thumbPos, ease);
      vec3 swirl = flowNoise(vec3(aUv * 4.5 + aSeed.yz * 1.9, localP * 2.5));

      if (uEffect < 0.5) {
        // 0: 星塵微風 — 沿柔和 3D 弧線與渦流橫跨畫布飛渡
        float spreadX = (aSeed.y - 0.5) * 220.0;
        float spreadY = (60.0 + aSeed.z * 190.0) * uDir;
        float depthZ = (aSeed.x - 0.35) * 480.0;
        pos += vec3(spreadX, spreadY, depthZ) * arcSoft;
        pos += swirl * (110.0 * arc);
      } else if (uEffect < 1.5) {
        // 1: 星雲漩渦 — 飛行途中圍繞軌跡中點立體旋轉展開再收束
        vec3 mid = mix(fullPos, thumbPos, 0.5);
        vec2 offset = pos.xy - mid.xy;
        float angle = uDir * arc * (1.25 + aSeed.y * 1.95 + (1.0 - radial) * 0.85);
        float ca = cos(angle);
        float sa = sin(angle);
        vec2 rotated = vec2(
          offset.x * ca - offset.y * sa,
          offset.x * sa + offset.y * ca
        );
        pos.xy = mid.xy + rotated * (1.0 + 0.25 * arc) + swirl.xy * (75.0 * arc);
        pos.z = (aSeed.x - 0.4) * 520.0 * arcSoft + swirl.z * 90.0 * arc;
      } else if (uEffect < 2.5) {
        // 2: 銀河落沙 — 細密星光如流沙呈優雅拋物線飛渡
        float archY = (aSeed.y - 0.32) * 300.0 * uDir;
        float driftX = (aSeed.z - 0.5) * 160.0;
        float depthZ = (aSeed.x - 0.42) * 420.0;
        pos += vec3(driftX, archY, depthZ) * arcSoft + swirl * (75.0 * arc);
      } else {
        // 3: 深空波紋 — 3D 徑向漣漪脈衝剝離飛渡
        vec2 dir2 = (length(rel) > 0.001) ? normalize(rel) : vec2(cos(aSeed.y * 6.2831), sin(aSeed.y * 6.2831));
        float wave = sin(radial * 10.0 - uProgress * 8.0) * 55.0 * arc;
        pos.xy += dir2 * (90.0 + aSeed.y * 180.0) * arcSoft + swirl.xy * (80.0 * arc);
        pos.z += wave + (aSeed.x - 0.35) * 500.0 * arcSoft;
      }

      // 精確透視投影（fov = 45°, z = 0 平面 1 世界單位 = 1 CSS 像素）
      float dz = max(80.0, uCamDist - pos.z);
      float persp = uCamDist / dz;
      vec2 ndc = vec2(
        (pos.x * persp) / (uViewport.x * 0.5),
        (pos.y * persp) / (uViewport.y * 0.5)
      );
      float ndcZ = clamp(-pos.z / (uCamDist * 2.0), -0.95, 0.95);
      gl_Position = vec4(ndc, ndcZ, 1.0);

      // 尺寸隨起止矩形平滑縮放：縮圖端精緻緊湊、飛行中段星塵閃爍細密、全屏端飽滿無縫
      float endScale = mix(1.18, clamp(uThumbScale * 1.15, 0.32, 0.95), ease);
      float sizeJitter = 0.62 + aSeed.z * 0.95;
      float midScale = 0.62 * sizeJitter;
      float pointScale = mix(endScale, midScale, arc);
      gl_PointSize = clamp(uBaseSize * uDpr * persp * pointScale, 1.0, 14.0 * uDpr);

      vScatter = arc;
      vSparkle = 0.5 + 0.5 * sin(uTime * (5.0 + aSeed.y * 6.5) + aSeed.x * 24.0);
      vAlpha = 1.0;
    }
  `;

  const FRAGMENT_SHADER_SRC = `
    precision highp float;

    uniform sampler2D uTexture;
    uniform float uGlobalAlpha;

    varying vec2 vUv;
    varying float vAlpha;
    varying float vScatter;
    varying float vSparkle;

    void main() {
      vec2 pc = gl_PointCoord - 0.5;
      float r2 = dot(pc, pc);
      if (r2 > 0.25) discard;

      // 柔邊星塵形狀：兩端貼合畫面時略飽滿無縫，飛行中段呈現高光星核 + 柔和星暈
      float softDisc = smoothstep(0.25, 0.03, r2);
      float coreGlow = exp(-r2 * 14.0);
      float shape = mix(softDisc, softDisc * 0.52 + coreGlow * 0.88, vScatter);

      vec4 tex = texture2D(uTexture, vUv);
      float luma = dot(tex.rgb, vec3(0.299, 0.587, 0.114));

      // 飛行中段泛起細膩原畫星芒微光，貼合縮圖或全屏原圖時回歸精準原色
      vec3 stardustTint = mix(tex.rgb, tex.rgb * 1.30 + vec3(0.14, 0.11, 0.07), vScatter * (0.24 + 0.42 * vSparkle * luma));

      float alpha = tex.a * shape * vAlpha * uGlobalAlpha;
      if (alpha < 0.008) discard;

      gl_FragColor = vec4(stardustTint * alpha, alpha);
    }
  `;

  let canvas = null;
  let gl = null;
  let program = null;
  let locations = null;
  let uvBuffer = null;
  let seedBuffer = null;
  let texture = null;
  let particleCount = 0;
  let cachedGridKey = '';
  let rafId = null;
  let animToken = 0;
  let webglFailed = false;

  function compileShader(context, type, src) {
    const shader = context.createShader(type);
    context.shaderSource(shader, src);
    context.compileShader(shader);
    if (!context.getShaderParameter(shader, context.COMPILE_STATUS)) {
      console.error('Stardust shader error:', context.getShaderInfoLog(shader));
      context.deleteShader(shader);
      return null;
    }
    return shader;
  }

  function ensureGL(targetCanvas) {
    if (webglFailed) return false;
    if (gl && canvas === targetCanvas) return true;

    canvas = targetCanvas;
    gl = canvas.getContext('webgl', {
      alpha: true,
      antialias: false,
      depth: false,
      premultipliedAlpha: true,
      powerPreference: 'high-performance'
    }) || canvas.getContext('experimental-webgl', {
      alpha: true,
      antialias: false,
      depth: false,
      premultipliedAlpha: true
    });

    if (!gl) {
      webglFailed = true;
      return false;
    }

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SRC);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SRC);
    if (!vs || !fs) {
      webglFailed = true;
      return false;
    }

    program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.error('Stardust program link error:', gl.getProgramInfoLog(program));
      webglFailed = true;
      return false;
    }

    gl.deleteShader(vs);
    gl.deleteShader(fs);

    locations = {
      aUv: gl.getAttribLocation(program, 'aUv'),
      aSeed: gl.getAttribLocation(program, 'aSeed'),
      uViewport: gl.getUniformLocation(program, 'uViewport'),
      uRect: gl.getUniformLocation(program, 'uRect'),
      uThumbRect: gl.getUniformLocation(program, 'uThumbRect'),
      uThumbScale: gl.getUniformLocation(program, 'uThumbScale'),
      uDpr: gl.getUniformLocation(program, 'uDpr'),
      uProgress: gl.getUniformLocation(program, 'uProgress'),
      uTime: gl.getUniformLocation(program, 'uTime'),
      uEffect: gl.getUniformLocation(program, 'uEffect'),
      uDir: gl.getUniformLocation(program, 'uDir'),
      uBaseSize: gl.getUniformLocation(program, 'uBaseSize'),
      uCamDist: gl.getUniformLocation(program, 'uCamDist'),
      uTexture: gl.getUniformLocation(program, 'uTexture'),
      uGlobalAlpha: gl.getUniformLocation(program, 'uGlobalAlpha')
    };

    uvBuffer = gl.createBuffer();
    seedBuffer = gl.createBuffer();
    texture = gl.createTexture();

    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);

    return true;
  }

  function buildGrid(aspect, isMobile) {
    const target = isMobile ? 20000 : 52000;
    const cols = Math.max(80, Math.round(Math.sqrt(target * aspect)));
    const rows = Math.max(60, Math.round(cols / aspect));
    const key = `${cols}x${rows}`;
    if (key === cachedGridKey && particleCount > 0) {
      return { cols, rows };
    }

    cachedGridKey = key;
    particleCount = cols * rows;
    const uvs = new Float32Array(particleCount * 2);
    const seeds = new Float32Array(particleCount * 3);

    let ui = 0;
    let si = 0;
    for (let r = 0; r < rows; r++) {
      const v = (r + 0.5) / rows;
      for (let c = 0; c < cols; c++) {
        uvs[ui++] = (c + 0.5) / cols;
        uvs[ui++] = v;
        seeds[si++] = Math.random();
        seeds[si++] = Math.random();
        seeds[si++] = Math.random();
      }
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, uvBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, uvs, gl.STATIC_DRAW);

    gl.bindBuffer(gl.ARRAY_BUFFER, seedBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, seeds, gl.STATIC_DRAW);

    return { cols, rows };
  }

  function clear() {
    animToken++;
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (gl) {
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
  }

  function pickRandomEffect() {
    return EFFECTS[Math.floor(Math.random() * EFFECTS.length)];
  }

  /**
   * 播放從右側縮圖出發凝聚為全屏畫作（assemble）或從全屏畫作回落至右側縮圖（dissolve）的 3D 星塵特效
   * @returns {boolean} 是否成功啟動 WebGL 動畫
   */
  function play({ targetCanvas, imgEl, rect, thumbRect, mode, effect, onReveal, onBackdropFade, onComplete }) {
    if (!targetCanvas || !imgEl || !imgEl.naturalWidth || !rect || rect.width < 20 || rect.height < 20) {
      return false;
    }
    if (!ensureGL(targetCanvas)) {
      return false;
    }

    clear();
    const token = ++animToken;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cw = Math.floor(vw * dpr);
    const ch = Math.floor(vh * dpr);
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }
    gl.viewport(0, 0, cw, ch);

    // 上傳畫作紋理到 GPU（直接與原畫色彩 100% 匹配）
    try {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, imgEl);
    } catch (_) {
      return false;
    }

    // 若右側縮圖有效則作為起點/終點，否則平滑退化至畫面右側預設縮圖區
    const hasValidThumb = thumbRect && thumbRect.width >= 24 && thumbRect.height >= 24;
    const originRect = hasValidThumb
      ? thumbRect
      : {
          left: rect.left + rect.width * 0.35,
          top: rect.top + rect.height * 0.35,
          width: rect.width * 0.3,
          height: rect.height * 0.3
        };

    const aspect = rect.width / rect.height;
    const isMobile = vw < 768;
    const { cols, rows } = buildGrid(aspect, isMobile);
    const cellSize = Math.max(rect.width / cols, rect.height / rows);
    const baseSize = Math.max(2.1, cellSize * 1.45);
    const thumbScale = Math.min(originRect.width / rect.width, originRect.height / rect.height);
    const camDist = (vh * 0.5) / Math.tan(Math.PI / 8); // fov = 45°
    const effectIndex = Math.max(0, EFFECTS.indexOf(effect));
    const dirSign = Math.random() < 0.5 ? 1.0 : -1.0;

    gl.useProgram(program);

    gl.bindBuffer(gl.ARRAY_BUFFER, uvBuffer);
    gl.enableVertexAttribArray(locations.aUv);
    gl.vertexAttribPointer(locations.aUv, 2, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, seedBuffer);
    gl.enableVertexAttribArray(locations.aSeed);
    gl.vertexAttribPointer(locations.aSeed, 3, gl.FLOAT, false, 0, 0);

    gl.uniform2f(locations.uViewport, vw, vh);
    gl.uniform4f(locations.uRect, rect.left, rect.top, rect.width, rect.height);
    gl.uniform4f(locations.uThumbRect, originRect.left, originRect.top, originRect.width, originRect.height);
    gl.uniform1f(locations.uThumbScale, thumbScale);
    gl.uniform1f(locations.uDpr, dpr);
    gl.uniform1f(locations.uEffect, effectIndex);
    gl.uniform1f(locations.uDir, dirSign);
    gl.uniform1f(locations.uBaseSize, baseSize);
    gl.uniform1f(locations.uCamDist, camDist);
    gl.uniform1i(locations.uTexture, 0);

    const duration = mode === 'assemble' ? 1320 : 1260;
    const startTime = performance.now();
    let revealed = false;
    let backdropFaded = false;

    function frame(now) {
      if (token !== animToken) return;
      const rawT = Math.min(1, (now - startTime) / duration);
      const progress = mode === 'assemble' ? (1.0 - rawT) : rawT;
      const elapsedSec = (now - startTime) * 0.001;

      if (mode === 'assemble' && !revealed && rawT >= 0.74) {
        revealed = true;
        if (onReveal) onReveal();
      }
      // 收起時較早淡出全屏暗色遮罩，露出右側資訊卡，讓觀眾完整看見星塵飛落回縮圖
      if (mode === 'dissolve' && !backdropFaded && rawT >= 0.36) {
        backdropFaded = true;
        if (onBackdropFade) onBackdropFade();
      }

      // 兩端交接平滑交叉淡出：展開尾聲融入全屏原畫，收起尾聲融入右側縮圖
      let globalAlpha = 1.0;
      if (mode === 'assemble') {
        if (rawT < 0.08) globalAlpha = rawT / 0.08;
        else if (rawT > 0.76) globalAlpha = Math.max(0, 1 - (rawT - 0.76) / 0.24);
      } else {
        if (rawT > 0.84) globalAlpha = Math.max(0, 1 - (rawT - 0.84) / 0.16);
      }

      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1f(locations.uProgress, progress);
      gl.uniform1f(locations.uTime, elapsedSec);
      gl.uniform1f(locations.uGlobalAlpha, globalAlpha);
      gl.drawArrays(gl.POINTS, 0, particleCount);

      if (rawT < 1) {
        rafId = requestAnimationFrame(frame);
      } else {
        rafId = null;
        gl.clear(gl.COLOR_BUFFER_BIT);
        if (onComplete) onComplete();
      }
    }

    rafId = requestAnimationFrame(frame);
    return true;
  }

  window.LightboxStardust = {
    EFFECTS,
    pickRandomEffect,
    play,
    clear
  };
})();
