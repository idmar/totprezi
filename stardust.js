/* ═══════════════════════════════════════════════════════════
   原生 WebGL + GLSL 3D 星塵粒子引擎 · Zero-Dependency Stardust
   直接於 GPU 採樣畫作原色紋理，支援 50,000+ 柔邊發光星塵微粒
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
    uniform vec4 uRect;        // left, top, width, height (CSS px)
    uniform float uDpr;
    uniform float uProgress;   // 0.0 = 完整畫作, 1.0 = 完全飄散
    uniform float uTime;
    uniform float uEffect;     // 0: wind, 1: vortex, 2: sand, 3: ripple
    uniform float uDir;        // -1.0 or +1.0
    uniform float uBaseSize;
    uniform float uCamDist;

    varying vec2 vUv;
    varying float vAlpha;
    varying float vScatter;
    varying float vSparkle;

    // 輕量 3D 渦流噪聲（無需貼圖，純 GPU 並行）
    vec3 flowNoise(vec3 p) {
      float nx = sin(p.y * 1.7 + p.z * 0.9 + uTime * 0.8) + cos(p.y * 0.8 - p.x * 1.1);
      float ny = cos(p.x * 1.6 - p.z * 0.8 + uTime * 0.7) + sin(p.z * 1.2 + p.x * 0.7);
      float nz = sin(p.x * 1.3 + p.y * 1.4 - uTime * 0.6) + cos(p.y * 1.1 - p.z * 0.9);
      return vec3(nx, ny, nz) * 0.5;
    }

    void main() {
      vUv = aUv;

      // 畫作像素在螢幕中心座標系的位置（z = 0 與 CSS 像素 1:1 對齊）
      float px = (uRect.x + aUv.x * uRect.z) - uViewport.x * 0.5;
      float py = uViewport.y * 0.5 - (uRect.y + aUv.y * uRect.w);
      vec3 home = vec3(px, py, 0.0);

      // 依特效計算錯峰延遲，讓消解/凝聚具有層次流動感
      vec2 rel = aUv - 0.5;
      float radial = length(rel) * 1.414;
      float delay = 0.0;

      if (uEffect < 0.5) {
        // stardust-wind: 從一側斜向隨風剝離
        float sweep = (uDir > 0.0) ? aUv.x : (1.0 - aUv.x);
        delay = sweep * 0.30 + (1.0 - aUv.y) * 0.14 + aSeed.x * 0.10;
      } else if (uEffect < 1.5) {
        // nebula-vortex: 外圈先起旋，內圈緊隨
        delay = (1.0 - clamp(radial, 0.0, 1.0)) * 0.30 + aSeed.x * 0.14;
      } else if (uEffect < 2.5) {
        // celestial-sand: 細密沙粒按縱向與微列交錯傾瀉
        delay = (1.0 - aUv.y) * 0.32 + fract(aUv.x * 17.0) * 0.08 + aSeed.x * 0.10;
      } else {
        // cosmic-ripple: 從中心向外擴散的空間波紋
        delay = clamp(radial, 0.0, 1.0) * 0.34 + aSeed.x * 0.10;
      }

      float localP = clamp((uProgress - delay) / max(0.18, 1.0 - delay), 0.0, 1.0);
      // 絲滑加速/減速曲線
      float ease = localP * localP * (3.0 - 2.0 * localP);
      float curve = pow(localP, 1.65);

      vec3 pos = home;
      vec3 swirl = flowNoise(vec3(aUv * 4.5 + aSeed.yz * 1.8, localP * 2.2));

      if (uEffect < 0.5) {
        // 0: 星塵微風 — 3D 渦流斜向飄散 + 景深拉開
        float windX = uDir * (140.0 + aSeed.y * 340.0);
        float windY = 85.0 + aSeed.z * 260.0;
        float windZ = (aSeed.x - 0.38) * 520.0;
        pos += vec3(windX, windY, windZ) * curve;
        pos += swirl * (95.0 * sin(localP * 3.14159));
      } else if (uEffect < 1.5) {
        // 1: 星雲漩渦 — 圍繞中心立體旋轉擴散
        float angle = uDir * curve * (1.5 + aSeed.y * 2.4 + (1.0 - radial) * 1.1);
        float ca = cos(angle);
        float sa = sin(angle);
        vec2 centered = pos.xy;
        vec2 rotated = vec2(
          centered.x * ca - centered.y * sa,
          centered.x * sa + centered.y * ca
        );
        float expand = 1.0 + curve * (0.45 + aSeed.z * 1.15);
        pos.xy = rotated * expand + swirl.xy * (55.0 * sin(localP * 3.14159));
        pos.z = (aSeed.x - 0.42) * 560.0 * curve + swirl.z * 80.0 * curve;
      } else if (uEffect < 2.5) {
        // 2: 銀河落沙 — 縱向星光細沙飄落 + 輕微橫向微風
        float fall = -(180.0 + aSeed.y * 380.0) * curve;
        float driftX = (uDir * 60.0 + (aSeed.z - 0.5) * 160.0) * curve + swirl.x * 65.0 * localP;
        float depthZ = (aSeed.x - 0.45) * 420.0 * curve;
        pos += vec3(driftX, fall, depthZ);
      } else {
        // 3: 深空波紋 — 3D 徑向脈衝剝離
        vec2 dir2 = (length(rel) > 0.001) ? normalize(rel) : vec2(cos(aSeed.y * 6.2831), sin(aSeed.y * 6.2831));
        float wave = sin(radial * 10.0 - uProgress * 7.5) * 42.0 * sin(localP * 3.14159);
        float push = (130.0 + aSeed.y * 290.0) * curve;
        pos.xy += dir2 * push + swirl.xy * (70.0 * curve);
        pos.z += wave + (aSeed.x - 0.35) * 540.0 * curve;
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

      // 飄散時微粒變細膩並帶有星塵大小變化與景深縮放
      float sizeJitter = 0.65 + aSeed.z * 0.95;
      float scatterShrink = mix(1.18, 0.58 * sizeJitter, ease);
      gl_PointSize = clamp(uBaseSize * uDpr * persp * scatterShrink, 1.1, 14.0 * uDpr);

      vScatter = ease;
      vSparkle = 0.5 + 0.5 * sin(uTime * (4.5 + aSeed.y * 6.0) + aSeed.x * 24.0);
      // 柔和淡出，保留飄散尾韻
      vAlpha = clamp(1.0 - pow(localP, 1.85), 0.0, 1.0);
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

      // 柔邊星塵形狀：凝聚時略飽滿無縫，飄散時呈現高光核 + 柔和星暈
      float softDisc = smoothstep(0.25, 0.03, r2);
      float coreGlow = exp(-r2 * 14.0);
      float shape = mix(softDisc, softDisc * 0.55 + coreGlow * 0.85, vScatter);

      vec4 tex = texture2D(uTexture, vUv);
      float luma = dot(tex.rgb, vec3(0.299, 0.587, 0.114));

      // 飄散瞬間高光粒子泛起細膩微光（保持原畫色系，不過曝）
      vec3 stardustTint = mix(tex.rgb, tex.rgb * 1.28 + vec3(0.14, 0.11, 0.07), vScatter * (0.22 + 0.38 * vSparkle * luma));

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
   * 播放 3D 星塵凝聚（assemble）或消解（dissolve）特效
   * @returns {boolean} 是否成功啟動 WebGL 動畫（false 時由調用方降級淡入淡出）
   */
  function play({ targetCanvas, imgEl, rect, mode, effect, onReveal, onBackdropFade, onComplete }) {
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

    const aspect = rect.width / rect.height;
    const isMobile = vw < 768;
    const { cols, rows } = buildGrid(aspect, isMobile);
    const cellSize = Math.max(rect.width / cols, rect.height / rows);
    // 讓凝聚態星塵緊密無縫，飄散時呈現細膩微粒
    const baseSize = Math.max(2.1, cellSize * 1.45);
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
    gl.uniform1f(locations.uDpr, dpr);
    gl.uniform1f(locations.uEffect, effectIndex);
    gl.uniform1f(locations.uDir, dirSign);
    gl.uniform1f(locations.uBaseSize, baseSize);
    gl.uniform1f(locations.uCamDist, camDist);
    gl.uniform1i(locations.uTexture, 0);

    const duration = mode === 'assemble' ? 1280 : 1220;
    const startTime = performance.now();
    let revealed = false;
    let backdropFaded = false;

    function frame(now) {
      if (token !== animToken) return;
      const rawT = Math.min(1, (now - startTime) / duration);
      const progress = mode === 'assemble' ? (1.0 - rawT) : rawT;
      const elapsedSec = (now - startTime) * 0.001;

      if (mode === 'assemble' && !revealed && rawT >= 0.72) {
        revealed = true;
        if (onReveal) onReveal();
      }
      if (mode === 'dissolve' && !backdropFaded && rawT >= 0.62) {
        backdropFaded = true;
        if (onBackdropFade) onBackdropFade();
      }

      // 凝聚收尾時粒子層與高清原圖平滑交叉淡出，消除切換閃爍
      const globalAlpha = mode === 'assemble'
        ? (rawT > 0.74 ? Math.max(0, 1 - (rawT - 0.74) / 0.26) : 1.0)
        : 1.0;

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
