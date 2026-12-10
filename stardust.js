/* ═══════════════════════════════════════════════════════════
   原生 WebGL + GLSL 3D 星塵粒子引擎 · Zero-Dependency Stardust
   直接於 GPU 採樣畫作原色紋理，支援 52,000+ 柔邊發光星塵微粒
   支援從右側資訊卡縮圖出發凝聚為全屏畫作，收起時沿 3D 軌跡精準回落至縮圖
   8 種 3D 隨機特效：
     0: stardust-wind     星塵微風
     1: nebula-vortex     星雲漩渦
     2: celestial-sand    銀河落沙
     3: cosmic-ripple     深空波紋
     4: magnetic-gather   磁力重組 / 量子坍縮
     5: ink-diffusion     水墨暈染 / 流體擴散
     6: dimensional-fold  空間折疊 / 折紙翻轉
     7: star-trail-warp   星軌躍遷
   ═══════════════════════════════════════════════════════════ */

(() => {
  'use strict';

  const EFFECTS = [
    'stardust-wind',
    'nebula-vortex',
    'celestial-sand',
    'cosmic-ripple',
    'magnetic-gather',
    'ink-diffusion',
    'dimensional-fold',
    'star-trail-warp'
  ];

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
    uniform float uEffect;     // 0..7
    uniform float uDir;        // -1.0 or +1.0
    uniform float uBaseSize;
    uniform float uCamDist;

    varying vec2 vUv;
    varying float vAlpha;
    varying float vScatter;
    varying float vSparkle;
    varying float vEdgeGlow;
    varying float vInkSoft;
    varying float vWarpStreak;

    // 輕量 3D 渦流噪聲（純 GPU 並行）
    vec3 flowNoise(vec3 p) {
      float nx = sin(p.y * 1.8 + p.z * 0.9 + uTime * 0.85) + cos(p.y * 0.8 - p.x * 1.1);
      float ny = cos(p.x * 1.6 - p.z * 0.8 + uTime * 0.75) + sin(p.z * 1.2 + p.x * 0.7);
      float nz = sin(p.x * 1.3 + p.y * 1.4 - uTime * 0.65) + cos(p.y * 1.1 - p.z * 0.9);
      return vec3(nx, ny, nz) * 0.5;
    }

    // 雙倍頻旋度流體場（用於水墨暈染邊緣滲透與卷曲）
    vec3 curlFluid(vec3 p) {
      vec3 f1 = flowNoise(p);
      vec3 f2 = flowNoise(p * 2.15 + vec3(3.1, -1.7, 2.3)) * 0.45;
      return f1 + f2;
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

      vec2 rel = aUv - 0.5;
      float radial = length(rel) * 1.414;
      float edgeDist = min(min(aUv.x, 1.0 - aUv.x), min(aUv.y, 1.0 - aUv.y));
      float edgeFactor = 1.0 - smoothstep(0.0, 0.18, edgeDist);

      float delay = 0.0;
      if (uEffect < 0.5) {
        // 0: stardust-wind
        delay = (1.0 - aUv.x) * 0.24 + (1.0 - aUv.y) * 0.12 + aSeed.x * 0.10;
      } else if (uEffect < 1.5) {
        // 1: nebula-vortex
        delay = (1.0 - clamp(radial, 0.0, 1.0)) * 0.26 + aSeed.x * 0.12;
      } else if (uEffect < 2.5) {
        // 2: celestial-sand
        delay = (1.0 - aUv.y) * 0.26 + fract(aUv.x * 19.0) * 0.08 + aSeed.x * 0.10;
      } else if (uEffect < 3.5) {
        // 3: cosmic-ripple
        delay = clamp(radial, 0.0, 1.0) * 0.28 + aSeed.x * 0.10;
      } else if (uEffect < 4.5) {
        // 4: magnetic-gather — 輪廓邊緣優先受磁力線牽引坍縮，內部隨後匯聚
        delay = (1.0 - edgeFactor) * 0.24 + aSeed.x * 0.14;
      } else if (uEffect < 5.5) {
        // 5: ink-diffusion — 墨滴由邊緣與中心自然滲透交錯
        delay = clamp(radial * 0.55 + aSeed.y * 0.25, 0.0, 0.38);
      } else if (uEffect < 6.5) {
        // 6: dimensional-fold — 沿折痕波次對折翻轉
        float foldAxis = (uDir > 0.0) ? aUv.x : aUv.y;
        delay = abs(foldAxis - 0.5) * 0.36 + aSeed.x * 0.06;
      } else {
        // 7: star-trail-warp — 外圈星辰率先拉起光軌躍遷
        delay = (1.0 - clamp(radial, 0.0, 1.0)) * 0.22 + aSeed.x * 0.16;
      }

      float localP = clamp((uProgress - delay) / max(0.22, 1.0 - delay), 0.0, 1.0);
      float ease = localP * localP * (3.0 - 2.0 * localP);
      float arc = sin(localP * 3.14159265);
      float arcSoft = pow(arc, 0.85);

      vec3 pos = mix(fullPos, thumbPos, ease);
      vec3 swirl = flowNoise(vec3(aUv * 4.5 + aSeed.yz * 1.9, localP * 2.5));

      float camDistEff = uCamDist;
      float extraSize = 1.0;
      vEdgeGlow = 0.0;
      vInkSoft = 0.0;
      vWarpStreak = 0.0;

      if (uEffect < 0.5) {
        // 0: 星塵微風 — 沿柔和 3D 弧線與渦流橫跨畫布飛渡
        float spreadX = (aSeed.y - 0.5) * 220.0;
        float spreadY = (60.0 + aSeed.z * 190.0) * uDir;
        float depthZ = (aSeed.x - 0.35) * 480.0;
        pos += vec3(spreadX, spreadY, depthZ) * arcSoft;
        pos += swirl * (110.0 * arc);
      } else if (uEffect < 1.5) {
        // 1: 星雲漩渦 — 圍繞軌跡中點立體旋轉展開再收束
        vec3 mid = mix(fullPos, thumbPos, 0.5);
        vec2 offset = pos.xy - mid.xy;
        float angle = uDir * arc * (1.25 + aSeed.y * 1.95 + (1.0 - radial) * 0.85);
        float ca = cos(angle);
        float sa = sin(angle);
        vec2 rotated = vec2(offset.x * ca - offset.y * sa, offset.x * sa + offset.y * ca);
        pos.xy = mid.xy + rotated * (1.0 + 0.25 * arc) + swirl.xy * (75.0 * arc);
        pos.z = (aSeed.x - 0.4) * 520.0 * arcSoft + swirl.z * 90.0 * arc;
      } else if (uEffect < 2.5) {
        // 2: 銀河落沙 — 細密星光如流沙呈拋物線飛渡
        float archY = (aSeed.y - 0.32) * 300.0 * uDir;
        float driftX = (aSeed.z - 0.5) * 160.0;
        float depthZ = (aSeed.x - 0.42) * 420.0;
        pos += vec3(driftX, archY, depthZ) * arcSoft + swirl * (75.0 * arc);
      } else if (uEffect < 3.5) {
        // 3: 深空波紋 — 3D 徑向漣漪脈衝剝離飛渡
        vec2 dir2 = (length(rel) > 0.001) ? normalize(rel) : vec2(cos(aSeed.y * 6.2831), sin(aSeed.y * 6.2831));
        float wave = sin(radial * 10.0 - uProgress * 8.0) * 55.0 * arc;
        pos.xy += dir2 * (90.0 + aSeed.y * 180.0) * arcSoft + swirl.xy * (80.0 * arc);
        pos.z += wave + (aSeed.x - 0.35) * 500.0 * arcSoft;
      } else if (uEffect < 4.5) {
        // 4: 磁力重組 / 量子坍縮 — 布朗無序抖動 + 偶極磁力線牽引吸附輪廓點亮
        float ang = atan(rel.y, rel.x);
        // 偶極磁感線弧度偏移
        vec2 magField = vec2(cos(ang * 2.0 + uDir * 0.8), sin(ang * 2.0 - uDir * 0.8)) * (110.0 + aSeed.y * 160.0);
        // 高頻布朗無序運動（中段劇烈，靠近畫面時瞬間坍縮歸零）
        vec3 brownian = vec3(
          sin(uTime * 11.0 + aSeed.x * 43.0 + aSeed.y * 17.0),
          cos(uTime * 10.0 + aSeed.y * 37.0 - aSeed.z * 23.0),
          sin(uTime * 9.0 + aSeed.z * 51.0)
        ) * (95.0 * pow(arc, 1.35));
        // 輪廓邊緣快速坍縮曲線
        float collapse = pow(arc, 1.45);
        pos.xy += magField * collapse + brownian.xy;
        pos.z += ((aSeed.x - 0.4) * 460.0) * collapse + brownian.z;
        // 吸附到新畫面輪廓邊緣瞬間點亮量子微光
        vEdgeGlow = edgeFactor * sin(clamp(localP * 1.4, 0.0, 1.0) * 3.14159);
      } else if (uEffect < 5.5) {
        // 5: 水墨暈染 / 流體擴散 — 墨滴入水般絲滑卷曲與邊緣滲透
        vec3 fluid = curlFluid(vec3(aUv * 3.4 + aSeed.xy * 0.8, localP * 1.8));
        vec2 outward = (length(rel) > 0.001) ? normalize(rel) : vec2(0.0, 1.0);
        // 邊緣與高對比色塊產生更柔順的墨韻擴散
        float bleed = (0.55 + edgeFactor * 0.95) * arcSoft;
        pos.xy += (fluid.xy * 155.0 + outward * (45.0 + aSeed.y * 120.0)) * bleed;
        pos.z += fluid.z * 190.0 * arc + (aSeed.z - 0.5) * 140.0 * arc;
        extraSize = mix(1.0, 1.55 + aSeed.z * 0.5, arc);
        vInkSoft = arc;
      } else if (uEffect < 6.5) {
        // 6: 空間折疊 / 折紙翻轉 — 3D 網格波浪彎曲與對折翻轉 + 邊緣溢出微光粒子
        vec3 mid = mix(fullPos, thumbPos, ease);
        vec2 localXY = pos.xy - mid.xy;
        // 在 3D 空間繞水平或垂直軸進行流暢對折翻轉（中段翻折角度最大，起止歸零）
        float foldAngle = arc * 2.35 * uDir;
        float waveZ = sin((aUv.x * 3.14159 * 2.0 + aUv.y * 3.14159) + uProgress * 4.5) * 75.0 * arc;
        if (uDir > 0.0) {
          float hingeX = localXY.x;
          float rx = hingeX * cos(foldAngle);
          float rz = abs(hingeX) * sin(abs(foldAngle));
          pos.x = mid.x + rx;
          pos.z += rz + waveZ;
        } else {
          float hingeY = localXY.y;
          float ry = hingeY * cos(foldAngle);
          float rz = abs(hingeY) * sin(abs(foldAngle));
          pos.y = mid.y + ry;
          pos.z += rz + waveZ;
        }
        // 邊緣溢出微光粒子
        vec2 rimSpill = (length(rel) > 0.001) ? normalize(rel) : vec2(1.0, 0.0);
        float spillAmt = edgeFactor * (35.0 + aSeed.y * 115.0) * arc;
        pos.xy += rimSpill * spillAmt + swirl.xy * (30.0 * edgeFactor * arc);
        pos.z += (aSeed.x - 0.5) * 180.0 * edgeFactor * arc;
        vEdgeGlow = edgeFactor * arc * 0.9;
      } else {
        // 7: 星軌躍遷 — 動態拉長 FOV，粒子沿 Z 軸向鏡頭高速飛掠形成穿越光軌
        camDistEff = uCamDist * mix(1.0, 0.56, arc);
        vec2 radialDir = (length(rel) > 0.001) ? normalize(rel) : vec2(cos(aSeed.y * 6.2831), sin(aSeed.y * 6.2831));
        float warpSpeed = 0.55 + aSeed.y * 1.15;
        // 粒子沿 Z 軸高速穿梭向鏡頭（正向逼近鏡頭）並徑向拉出光軌
        float zBurst = (0.35 + aSeed.x * 0.85) * (camDistEff * 0.78) * pow(arc, 0.9) * warpSpeed;
        pos.xy += radialDir * (140.0 + aSeed.z * 260.0) * pow(arc, 1.15);
        pos.z += zBurst;
        extraSize = mix(1.0, 1.45, arc);
        vWarpStreak = arc;
      }

      // 精確透視投影（z = 0 平面 1 世界單位 = 1 CSS 像素）
      float dz = max(70.0, camDistEff - pos.z);
      float persp = camDistEff / dz;
      vec2 ndc = vec2(
        (pos.x * persp) / (uViewport.x * 0.5),
        (pos.y * persp) / (uViewport.y * 0.5)
      );
      float ndcZ = clamp(-pos.z / (camDistEff * 2.0), -0.95, 0.95);
      gl_Position = vec4(ndc, ndcZ, 1.0);

      // 尺寸隨起止矩形與特效形態平滑過渡
      float endScale = mix(1.18, clamp(uThumbScale * 1.15, 0.32, 0.95), ease);
      float sizeJitter = 0.62 + aSeed.z * 0.95;
      float midScale = 0.62 * sizeJitter * extraSize;
      float pointScale = mix(endScale, midScale, arc);
      gl_PointSize = clamp(uBaseSize * uDpr * persp * pointScale, 1.0, 18.0 * uDpr);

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
    varying float vEdgeGlow;
    varying float vInkSoft;
    varying float vWarpStreak;

    void main() {
      vec2 pc = gl_PointCoord - 0.5;
      float r2 = dot(pc, pc);
      if (r2 > 0.25) discard;

      // 柔邊星塵形狀（水墨模式更柔和暈開，星軌躍遷模式中心星芒更銳利）
      float softEdge = mix(0.03, 0.005, vInkSoft);
      float softDisc = smoothstep(0.25, softEdge, r2);
      float coreExp = mix(14.0, 22.0, vWarpStreak);
      float coreGlow = exp(-r2 * coreExp);
      float inkBloom = exp(-r2 * 6.5) * vInkSoft * 0.45;
      float shape = mix(softDisc, softDisc * 0.52 + coreGlow * 0.88 + inkBloom, vScatter);

      vec4 tex = texture2D(uTexture, vUv);
      float luma = dot(tex.rgb, vec3(0.299, 0.587, 0.114));

      // 飛行中段泛起原畫星芒微光，磁力坍縮與折紙邊緣額外點亮金白微光，星軌躍遷泛冷白光暈
      vec3 baseTint = mix(
        tex.rgb,
        tex.rgb * 1.28 + vec3(0.14, 0.11, 0.07),
        vScatter * (0.22 + 0.40 * vSparkle * luma)
      );
      baseTint += vec3(0.32, 0.25, 0.15) * vEdgeGlow * (0.65 + 0.35 * vSparkle);
      baseTint += vec3(0.22, 0.25, 0.32) * vWarpStreak * coreGlow * 0.85;

      float inkAlphaMod = mix(1.0, 0.82, vInkSoft);
      float alpha = tex.a * shape * vAlpha * uGlobalAlpha * inkAlphaMod;
      if (alpha < 0.008) discard;

      gl_FragColor = vec4(baseTint * alpha, alpha);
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
    const quantizedAspect = Math.max(0.35, Math.min(3.0, Math.round(aspect * 50) / 50));
    const target = isMobile ? 20000 : 200000;
    const cols = Math.max(80, Math.round(Math.sqrt(target * quantizedAspect)));
    const rows = Math.max(60, Math.round(cols / quantizedAspect));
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

    // 原地洗牌頂點順序，確保低配核顯動態降檔繪製一半粒子時仍 100% 均勻覆蓋整幅畫面
    for (let i = particleCount - 1; i > 0; i--) {
      const j = (Math.random() * (i + 1)) | 0;
      const i2 = i * 2;
      const j2 = j * 2;
      let tmp = uvs[i2]; uvs[i2] = uvs[j2]; uvs[j2] = tmp;
      tmp = uvs[i2 + 1]; uvs[i2 + 1] = uvs[j2 + 1]; uvs[j2 + 1] = tmp;

      const i3 = i * 3;
      const j3 = j * 3;
      tmp = seeds[i3]; seeds[i3] = seeds[j3]; seeds[j3] = tmp;
      tmp = seeds[i3 + 1]; seeds[i3 + 1] = seeds[j3 + 1]; seeds[j3 + 1] = tmp;
      tmp = seeds[i3 + 2]; seeds[i3 + 2] = seeds[j3 + 2]; seeds[j3 + 2] = tmp;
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
   * 桌面端目標 200,000 顆微米級星塵（附低配核顯動態幀率護航）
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

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const isMobile = vw < 768;
    // 高密度 20 萬顆星塵時限制 DPR <= 1.5，顯著降低 GPU 填充率壓力且視覺無損
    const maxDpr = isMobile ? 2 : 1.5;
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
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
    const { cols, rows } = buildGrid(aspect, isMobile);
    const cellSize = Math.max(rect.width / cols, rect.height / rows);
    // 20 萬高密度微粒收細單顆尺寸，呈現細膩微米星霧質感並避免重疊過曝
    const baseSize = isMobile
      ? Math.max(2.0, cellSize * 1.45)
      : Math.max(1.35, cellSize * 1.32);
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

    // 舒緩星塵匯聚與回落節奏
    const duration = mode === 'assemble' ? 2640 : 2520;
    const startTime = performance.now();
    let lastFrameTime = startTime;
    let slowFrameStreak = 0;
    let activeDrawCount = particleCount;
    let hasThrottled = false;
    let revealed = false;
    let backdropFaded = false;

    function frame(now) {
      if (token !== animToken) return;
      const frameDelta = now - lastFrameTime;
      lastFrameTime = now;

      // 動態幀率護航：若低配核顯連續 3 幀耗時 > 45ms，平滑降檔至 50% 均勻星塵保流暢
      if (!isMobile && !hasThrottled && now - startTime > 120) {
        if (frameDelta > 45) {
          slowFrameStreak++;
          if (slowFrameStreak >= 3) {
            hasThrottled = true;
            activeDrawCount = Math.floor(particleCount * 0.5);
            gl.uniform1f(locations.uBaseSize, baseSize * 1.28);
          }
        } else {
          slowFrameStreak = 0;
        }
      }

      const rawT = Math.min(1, (now - startTime) / duration);
      const progress = mode === 'assemble' ? (1.0 - rawT) : rawT;
      const elapsedSec = (now - startTime) * 0.001;

      if (mode === 'assemble' && !revealed && rawT >= 0.78) {
        revealed = true;
        if (onReveal) onReveal();
      }
      if (mode === 'dissolve' && !backdropFaded && rawT >= 0.34) {
        backdropFaded = true;
        if (onBackdropFade) onBackdropFade();
      }

      let globalAlpha = 1.0;
      if (mode === 'assemble') {
        if (rawT < 0.06) globalAlpha = rawT / 0.06;
        else if (rawT > 0.80) globalAlpha = Math.max(0, 1 - (rawT - 0.80) / 0.20);
      } else {
        if (rawT > 0.86) globalAlpha = Math.max(0, 1 - (rawT - 0.86) / 0.14);
      }

      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1f(locations.uProgress, progress);
      gl.uniform1f(locations.uTime, elapsedSec);
      gl.uniform1f(locations.uGlobalAlpha, globalAlpha);
      gl.drawArrays(gl.POINTS, 0, activeDrawCount);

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
