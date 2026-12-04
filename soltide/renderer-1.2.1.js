function runSoltide121(cv, opt, host) {
  opt = opt || {}
  const { VS, SKY_FS, AIR_FS, TAA_FS, DOWN_FS, BLUR_FS, POST_FS } = host
  const full = !!opt.full                                   // 全画面：解像度の制限なし
  const g = cv.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' })
  if (!g) return null
  const hdr = !!g.getExtension('EXT_color_buffer_float')   // 小数の板に描けるか（FFT の波に必要）
  if (!hdr) return null
  g.getExtension('OES_texture_float_linear')
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches
  const fixQ = window.FIXQ
  const enc = 0
  const D = Math.PI / 180, TAU = Math.PI * 2, GRAV = 9.81, SUN = 20
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

  // ---- シェーダーをつなぐ ----
  function prog(fs, vs) {
    const p = g.createProgram()
    for (const [type, src] of [[g.VERTEX_SHADER, vs || VS], [g.FRAGMENT_SHADER, fs]]) {
      const s = g.createShader(type)
      g.shaderSource(s, src); g.compileShader(s)
      if (!g.getShaderParameter(s, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(s))
      g.attachShader(p, s)
    }
    g.linkProgram(p)
    if (!g.getProgramParameter(p, g.LINK_STATUS)) throw new Error(g.getProgramInfoLog(p))
    return { p, u: {} }
  }
  const lite = s => full ? s : s.replace('#version 300 es\n', '#version 300 es\n#define LITE\n')   // サイトの中は軽い版
  const modules = openWaterModules()
  modules.gl.createGL(cv)
  // The same module instance must live exactly as long as its WebGL context.
  const {Ocean} = modules['ocean/ocean'], {Water} = modules['ocean/water']
  const {FoamTexture} = modules['ocean/foam'], {OceanProbe} = modules['ocean/probe']
  const {Atmosphere} = modules['sky/atmosphere'], {Sky} = modules['sky/sky']
  const sea = new Ocean(g, [256,256,128,128]), surface = new Water(g, {angular:400})
  const foam = new FoamTexture(g), probe = new OceanProbe(g)
  const atmo = new Atmosphere(g), lighting = new Sky(g)
  const worldWeather = new modules.weather.Weather(({clear:'breeze',rain:'rain',storm:'storm'})[opt.weather] || 'breeze')
  const {smoothstep, lerp, perspective, viewFromBasis, mul} = modules.math

  // Keep SOLTIDE's sky and clouds. These passes transfer cloud light and optical
  // depth into the environment/irradiance inputs expected by Open Water.
  function skyPass(name, body) {
    const named = AIR_FS.replace('#version 300 es', '#version 300 es\n#define main '+name)
    return prog(lite(named) + '\n#undef main\n' + body)
  }
  const cloudEnv = skyPass('originalSky', `
    uniform vec2 mapSize;
    uniform float sourceGain;
    void main() {
      vec2 uv = gl_FragCoord.xy / mapSize;
      float theta = uv.y * PI, phi = (uv.x - 0.5) * (2.0 * PI);
      vec3 dir = vec3(cos(phi)*sin(theta), cos(theta), sin(phi)*sin(theta));
      haze = hazeU;
      vec4 c = cloudsVol(camPos, dir);
      o = vec4(clamp(c.rgb / max(sourceGain, 1e-8), 0.0, 60000.0), c.a);
    }`)
  const shadowPass = skyPass('originalSky', `
    uniform vec3 lamp;
    uniform vec2 mapSize;
    void main() {
      vec2 p = (gl_FragCoord.xy / mapSize - 0.5) * 12000.0;
      o = vec4(cloudT(vec3(p.x, 0.0, p.y), lamp));
    }`)
  const composite = skyPass('drawSoltideSky', `
    uniform sampler2D seaColor, seaDepth;
    uniform float sourceGain;
    void main() {
      ivec2 pixel = ivec2(gl_FragCoord.xy);
      float z = texelFetch(seaDepth, pixel, 0).r;
      if (z == 1.0) { drawSoltideSky(); return; }
      // The host TAA stores range (metres) in alpha; Open Water emits scene-linear RGB.
      vec2 xy = (gl_FragCoord.xy + jit - 0.5 * res) / (focal * min(res.y, res.x * 0.95));
      float viewZ = (0.5 * 60000.0) / (60000.0 * (1.0 - z) + 0.5 * z);
      o = vec4(min(texelFetch(seaColor, pixel, 0).rgb * sourceGain, vec3(60000.0)), min(viewZ * length(vec3(xy, 1.0)), 60000.0));
    }`)
  const P = {
    sky: prog(SKY_FS),
    taa: prog(TAA_FS), down: prog(DOWN_FS), blur: prog(BLUR_FS), post: prog(POST_FS)
  }
  function loc(pr, name) { if (!(name in pr.u)) pr.u[name] = g.getUniformLocation(pr.p, name); return pr.u[name] }
  function set(pr, name, v) {
    const l = loc(pr, name)
    if (l === null) return
    if (typeof v === 'number') g.uniform1f(l, v)
    else if (v.length === 2) g.uniform2fv(l, v)
    else if (v.length === 3) g.uniform3fv(l, v)
    else if (v.length === 9) g.uniformMatrix3fv(l, false, v)
    else g.uniform4fv(l, v)
  }
  function tex(pr, name, unit, t) { g.activeTexture(g.TEXTURE0 + unit); g.bindTexture(g.TEXTURE_2D, t); g.uniform1i(loc(pr, name), unit) }

  // ---- 絵を描く板（レンダーターゲット）----
  function target(w, h, wrap, depth) {
    const t = g.createTexture()
    g.bindTexture(g.TEXTURE_2D, t)
    g.texImage2D(g.TEXTURE_2D, 0, hdr ? g.RGBA16F : g.RGBA8, w, h, 0, g.RGBA, hdr ? g.HALF_FLOAT : g.UNSIGNED_BYTE, null)
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR)
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR)
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, wrap ? g.REPEAT : g.CLAMP_TO_EDGE)
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE)
    const f = g.createFramebuffer()
    g.bindFramebuffer(g.FRAMEBUFFER, f)
    g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, t, 0)
    let d = null
    if (depth) {                                      // 海の網の前後を決める深さ
      d = g.createTexture()
      g.bindTexture(g.TEXTURE_2D, d)
      g.texStorage2D(g.TEXTURE_2D, 1, g.DEPTH_COMPONENT24, w, h)
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.NEAREST)
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.NEAREST)
      g.framebufferTexture2D(g.FRAMEBUFFER, g.DEPTH_ATTACHMENT, g.TEXTURE_2D, d, 0)
    }
    g.bindFramebuffer(g.FRAMEBUFFER, null)
    return { t, f, w, h, d }
  }
  function drop(x) { if (x) { g.deleteTexture(x.t); g.deleteFramebuffer(x.f); if (x.d) g.deleteTexture(x.d) } }
  const skyT = target(256, 128, true)
  const envClouds = target(256, 128, true), shadows = target(128, 128)
  let waterTarget = null
  let scn = null, b1 = null, b2 = null, c1 = null, c2 = null, hA = null, hB = null, fresh = true

  // ---- 天気 ----
  // 海のまんなか：風が吹きわたる距離が長いので、波は十分に発達する
  // U：海面10mの風速（m/s）、F：風が吹きわたる距離（km）、cover：雲の量、tau：雲の光学的な厚さ、ch：雲の底の高さ（m）、rain：雨（mm/h）
  const WX = {
    clear: { U: 11, F: 800, cover: .3, tau: 16, ch: 1600, rain: 0, bolt: 0 },
    rain: { U: 17, F: 1200, cover: .93, tau: 45, ch: 800, rain: 8, bolt: 0 },
    storm: { U: 25, F: 2000, cover: 1, tau: 110, ch: 600, rain: 35, bolt: 1 }
  }
  const NAMES = { clear: '晴れ', rain: '雨', storm: '嵐' }
  let wxName = WX[opt.weather] ? opt.weather : 'clear'
  const wx = Object.assign({}, WX[wxName])

  // Open Water advances its spectrum, all four FFT cascades, and both ages of foam.
  let seed = 11
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed-1)/2147483646 }
  let Hs = 0, Tp = 0, foamW = 0, gustX = 0, gustZ = 0
  function advanceSea(dt, t) {
    const preset = {clear:'breeze', rain:'rain', storm:'storm'}[wxName]
    if (worldWeather.preset !== preset) worldWeather.setPreset(preset)
    worldWeather.update(dt)
    const state = worldWeather.state
    state.wind = wx.U; state.fetch = wx.F
    const dir = state.windDir * D, dx = Math.cos(dir), dz = Math.sin(dir)
    sea.lambda = Math.max(state.choppy, worldWeather.choppyFor(wx.U))
    sea.drift = [dx * 0.035 * wx.U, dz * 0.035 * wx.U]
    gustX += dx * wx.U * 0.9 * dt; gustZ += dz * wx.U * 0.9 * dt
    sea.setSpectrum(worldWeather.spectrum())
    sea.update(t, dt, worldWeather.foam())
    Hs = sea.stats.hs
    Tp = 2 * Math.PI * wx.U / (0.855 * GRAV)
    foamW = Math.min(3.84e-6 * wx.U ** 3.41, 0.3)
  }

  // ---- 太陽と月（緯度35°、赤緯12°。月は太陽より8時間おくれ＝月齢10くらい）----
  const LAT = 35 * D, DEC = 12 * D
  function skyPos(hour, dec) {
    const H = (hour - 12) * 15 * D
    return [-Math.cos(dec) * Math.sin(H),
      Math.sin(dec) * Math.sin(LAT) + Math.cos(dec) * Math.cos(H) * Math.cos(LAT),
      Math.sin(dec) * Math.cos(LAT) - Math.cos(dec) * Math.cos(H) * Math.sin(LAT)]
  }

  // ---- 大気（CPU で：太陽と月の色、空の明るさ → 露出）----
  const BR = [5.8e-3, 13.5e-3, 33.1e-3], BO = [1.3e-3, 1.881e-3, .085e-3]
  const ozone = h => Math.max(0, 1 - Math.abs(h - 25) / 15)
  function ball(o, d, r) { const b = dot(o, d), c = dot(o, o) - r * r, q = b * b - c; if (q < 0) return null; const s = Math.sqrt(q); return [-b - s, -b + s] }
  function trans(L, o, steps) {                       // 点 o から L の方へ、大気を通りぬける割合
    const hit = ball(o, L, 6360)
    if (hit && hit[0] > 0) return [0, 0, 0]
    const ds = ball(o, L, 6420)[1] / steps
    let r = 0, m = 0, z = 0
    for (let i = 0; i < steps; i++) {
      const t = ds * (i + .5), h = Math.hypot(o[0] + L[0] * t, o[1] + L[1] * t, o[2] + L[2] * t) - 6360
      r += Math.exp(-h / 8) * ds; m += Math.exp(-h / 1.2) * ds; z += ozone(h) * ds
    }
    return BR.map((b, k) => Math.exp(-(b * r + 21e-3 * 1.11 * m + BO[k] * z)))
  }
  function skyCPU(rd, L, I) {
    const o = [0, 6360.002, 0], ds = ball(o, rd, 6420)[1] / 8, mu = dot(rd, L), G = .76
    const pR = 3 / (16 * Math.PI) * (1 + mu * mu)
    const pM = 3 / (8 * Math.PI) * (1 - G * G) * (1 + mu * mu) / ((2 + G * G) * Math.pow(1 + G * G - 2 * G * mu, 1.5))
    let r = 0, m = 0, z = 0
    const sum = [0, 0, 0]
    for (let i = 0; i < 8; i++) {
      const t = ds * (i + .5), p = [rd[0] * t, o[1] + rd[1] * t, rd[2] * t], len = Math.hypot(p[0], p[1], p[2]), h = len - 6360
      const dR = Math.exp(-h / 8) * ds, dM = Math.exp(-h / 1.2) * ds
      r += dR; m += dM; z += ozone(h) * ds
      const ts = trans(L, p, 4), hit = ball(p, L, 6360), lit = hit && hit[0] > 0 ? 0 : 1
      const up = (p[0] * L[0] + p[1] * L[1] + p[2] * L[2]) / len, ms = .024 * clamp((up + .2) / .4, 0, 1)
      for (let k = 0; k < 3; k++) {
        const tv = Math.exp(-(BR[k] * r + 21e-3 * 1.11 * m + BO[k] * z))
        sum[k] += tv * ((BR[k] * dR * pR + 21e-3 * dM * pM) * ts[k] * lit + (BR[k] * dR + 21e-3 * dM) * ts[k] * ms)
      }
    }
    return sum.map(v => v * I)
  }
  const DIRS = []                                     // 空の明るさを調べる向き（cos の重み）
  for (const [u, n] of [[.12, 3], [.45, 4], [.82, 4]]) for (let i = 0; i < n; i++) {
    const el = Math.asin(Math.sqrt(u)), az = i / n * TAU + u * 3
    DIRS.push([Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)])
  }
  const lum = c => .2126 * c[0] + .7152 * c[1] + .0722 * c[2]
  const L = {}                                        // 光のようす（毎フレーム使う）
  let lightHour = -1, lightCover = -1, lightYaw = -9
  function lights() {
    const sun = skyPos(hour, DEC), moon = skyPos(hour - 8, DEC + 4 * D)
    const ground = [0, 6360.002, 0], hi = [0, 6360 + wx.ch / 1000, 0]
    const ts = trans(sun, ground, 24), tsH = trans(sun, hi, 24), tm = trans(moon, ground, 24), tmH = trans(moon, hi, 24)
    const al = Math.PI - Math.acos(clamp(dot(sun, moon), -1, 1))                  // 月の位相角
    const phi = (Math.sin(al) + (Math.PI - al) * Math.cos(al)) / Math.PI           // ランバート球の明るさ
    const moonI = SUN * (2 / 3) * .12 * 6.42e-5 * phi                              // 月の光（太陽の約百万分の1）
    Object.assign(L, {
      sun, moon, moonI,
      sunE: ts.map(v => v * SUN), sunHi: tsH.map(v => v * SUN),
      moonTop: tm.map(v => v * SUN), moonE: tm.map(v => v * moonI), moonHi: tmH.map(v => v * moonI)
    })
    // 晴れた空の明るさ（放射照度）
    const ys = DIRS.map(d => {
      const a = skyCPU(d, sun, SUN), b = moon[1] > -.2 ? skyCPU(d, moon, moonI) : [0, 0, 0]
      return [a[0] + b[0] + 2.7e-8, a[1] + b[1] + 5e-8, a[2] + b[2] + 3.5e-8]
    })
    const skyL = [0, 1, 2].map(k => ys.reduce((s, c) => s + c[k], 0) / ys.length)
    // 雲の下の明るさ（2流近似）
    const cov = Math.min(1, wx.cover * 1.05), tau = wx.tau * Math.min(1, wx.cover * 1.2)
    const base = [0, 1, 2].map(k => {
      let c = 0
      for (const [dir, E] of [[sun, L.sunHi[k]], [moon, L.moonHi[k]]]) {
        const m0 = Math.max(dir[1], 0), tt = 1 / (1 + .1125 * tau)
        c += E * m0 * Math.max(tt - Math.exp(-tau / Math.max(m0, .02)), 0) / Math.PI
      }
      return c + skyL[k] * .5 * (1 - Math.exp(-tau))
    })
    const bl = lum(base)
    for (let k = 0; k < 3; k++) base[k] = base[k] * .35 + bl * .65        // 厚い雲の光は白っぽい
    L.amb0 = [0, 1, 2].map(k => Math.PI * (skyL[k] * (1 - cov) + base[k] * cov))
    const cy = yaw, view = [[0, .03], [-.35, .06], [.35, .06], [0, .14], [0, .3]].map(([a, e]) => [Math.sin(cy + a) * Math.cos(e), Math.sin(e), Math.cos(cy + a) * Math.cos(e)])
    const vs = view.map(d => {
      const a = skyCPU(d, sun, SUN), b = moon[1] > -.2 ? skyCPU(d, moon, moonI) : [0, 0, 0]
      return lum(a) + lum(b) + 5e-8
    })
    const Yv = vs.reduce((s, v) => s + v, 0) / vs.length
    const Y = (lum(skyL) * .4 + Yv * .6) * (1 - cov) + lum(base) * cov
    L.target = .25 * (1 - .3 * wx.cover ** 3) / Y * Math.pow(clamp(Y / 2, 1e-9, 1), .1)                        // 目のなれ（夜は暗いまま、少しだけ明るく見える）
    lightHour = hour; lightCover = wx.cover; lightYaw = yaw
  }

  // ---- 時刻・カメラ・操作 ----
  let hour = opt.hour != null ? opt.hour : 18.2
  let playing = false, paused = false, mode = opt.mode === 'look' ? 'look' : 'time', follow = true
  let yaw = 0, vPitch = .05, yawUser = 0, pitchUser = .05, hover = 0, hoverNow = 0
  let bx = 0, bz = 0, camY = 2, bPitch = 0, bRoll = 0, expo = .3, bakeExpo = 0, bakeHour = -99, ready = false
  // ---- 稲妻 ----
  let nextBolt = 4, boltX = 0, boltZ = 0, boltSeed = 0, boltAt = -99
  function flashAt(t) {                               // 2回の帰還雷撃と、あとの光
    const d = t - boltAt
    if (d < 0 || d > 1.5) return 0
    return Math.exp(-d / .06) + (d > .2 ? .7 * Math.exp(-(d - .2) / .08) : 0) + .12 * Math.exp(-d / .5)
  }

  // ---- 大きさと、重いときの解像度 ----
  // サイトの中：端末に合わせて解像度を下げる（最大220万画素、重ければもっと下げる）
  // 全画面（full）：画面の解像度そのまま、下げない
  const best = full ? (devicePixelRatio || 1) : Math.min(devicePixelRatio || 1, 2)
  // 全画面の画質：画面の解像度の何倍で描くか（低・中・高・ウルトラ）。はじめは中、選んだものは覚えておく
  const QS = { low: .33, mid: .5, high: .75, ultra: 1 }
  let qName = 'mid'
  try { const v = localStorage.getItem('soltide-q'); if (QS[v]) qName = v } catch (e) {}
  if (QS[opt.quality]) qName = opt.quality
  let q = fixQ || (full ? best * QS[qName] : best * (innerWidth < 800 ? .4 : .55))
  function setQuality(n) {
    if (!full || !QS[n]) return
    qName = n
    try { localStorage.setItem('soltide-q', n) } catch (e) {}
    if (!fixQ) { q = best * QS[n]; size() }
    syncUI()
  }
  function size() {
    const w = cv.clientWidth, h = cv.clientHeight
    if (!w || !h) return
    if (!full) q = Math.min(q, Math.sqrt(2.2e6 / (w * h)))
    const W = Math.max(1, Math.round(w * q)), H = Math.max(1, Math.round(h * q))
    const out = full ? best : Math.min(best, 1.5)
    cv.width = Math.round(w * out); cv.height = Math.round(h * out)
    for (const x of [waterTarget, scn, b1, b2, c1, c2, hA, hB]) drop(x)
    const w1 = Math.ceil(W / 4), h1 = Math.ceil(H / 4), w2 = Math.ceil(W / 16), h2 = Math.ceil(H / 16)
    waterTarget = target(W, H, false, true); scn = target(W, H); b1 = target(w1, h1); c1 = target(w1, h1); b2 = target(w2, h2); c2 = target(w2, h2)
    if (hdr) { hA = target(W, H); hB = target(W, H) }                // TAA の前のフレーム（2枚を交互に）
    fresh = true
  }
  size()
  const resizeObserver = new ResizeObserver(size)
  resizeObserver.observe(cv)

  // ---- 操作パネル（全画面のプレビューと、配るHTMLで使う）----
  let ui = null
  if (opt.ui) {
    if (!document.getElementById('sol-css')) {
      const st = document.createElement('style')
      st.id = 'sol-css'
      st.textContent = `
        .sol-ui{position:absolute;left:50%;bottom:max(16px,env(safe-area-inset-bottom));transform:translateX(-50%);width:min(820px,calc(100% - 24px));box-sizing:border-box;display:flex;flex-direction:column;gap:10px;padding:14px 16px;border-radius:26px;background:rgba(18,20,28,.42);-webkit-backdrop-filter:blur(24px) saturate(160%);backdrop-filter:blur(24px) saturate(160%);border:1px solid rgba(255,255,255,.18);box-shadow:inset 0 1px 0 rgba(255,255,255,.3),0 20px 50px rgba(0,0,0,.35);color:#fff;font:500 13px/1.45 -apple-system,BlinkMacSystemFont,'Zen Kaku Gothic New',sans-serif;z-index:5}
        .sol-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
        .sol-seg{display:flex;padding:3px;border-radius:999px;background:rgba(255,255,255,.12)}
        .sol-seg button,.sol-btn{min-height:40px;padding:0 16px;border:0;border-radius:999px;background:transparent;color:#fff;font:inherit;font-weight:700;cursor:pointer;display:inline-flex;align-items:center;gap:6px}
        .sol-btn{background:rgba(255,255,255,.12)}
        .sol-seg button[aria-pressed=true]{background:rgba(255,255,255,.92);color:#111}
        .sol-time{flex:1 1 220px;display:flex;align-items:center;gap:10px;min-width:0}
        .sol-time b{font:700 17px/1 -apple-system,BlinkMacSystemFont,sans-serif;font-variant-numeric:tabular-nums;min-width:3.2em}
        .sol-time input{flex:1;min-width:0;accent-color:#fff;height:28px}
        .sol-read{margin:0;opacity:.82;font-variant-numeric:tabular-nums}
        .sol-lab{align-self:center;padding:0 8px 0 12px;font-size:12px;opacity:.7}
        .sol-ui :focus-visible{outline:2px solid #fff;outline-offset:2px}`
      document.head.appendChild(st)
    }
    ui = document.createElement('div')
    ui.className = 'sol-ui'
    ui.innerHTML = `
      <div class="sol-row">
        <div class="sol-seg" role="group" aria-label="天気"><button type="button" data-w="clear">晴れ</button><button type="button" data-w="rain">雨</button><button type="button" data-w="storm">嵐</button></div>
        <button type="button" class="sol-btn" data-a="play" aria-label="時間を進める"></button>
        <label class="sol-time"><b class="sol-clock">18:12</b><input type="range" min="0" max="24" step="0.01" aria-label="時刻"></label>
        <button type="button" class="sol-btn" data-a="face">光の方を向く</button>
        ${full ? '<div class="sol-seg" role="group" aria-label="画質"><span class="sol-lab">画質</span><button type="button" data-q="low">低</button><button type="button" data-q="mid">中</button><button type="button" data-q="high">高</button><button type="button" data-q="ultra">ウルトラ</button></div>' : ''}
      </div>
      <p class="sol-read"></p>`
    opt.ui.appendChild(ui)
    ui.querySelectorAll('[data-w]').forEach(b => b.addEventListener('click', () => { wxName = b.dataset.w; syncUI() }))
    ui.querySelector('[data-a=play]').addEventListener('click', () => { playing = !playing; syncUI() })
    ui.querySelector('[data-a=face]').addEventListener('click', () => { follow = true })
    ui.querySelectorAll('[data-q]').forEach(b => b.addEventListener('click', () => setQuality(b.dataset.q)))
    ui.querySelector('input').addEventListener('input', e => { hour = +e.target.value; playing = false; syncUI() })
  }
  const PLAY = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4l13 8-13 8z"/></svg>'
  const STOP = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg>'
  const clock = h => String(Math.floor(h)).padStart(2, '0') + ':' + String(Math.floor(h % 1 * 60)).padStart(2, '0')
  function syncUI() {
    if (!ui) return
    ui.querySelectorAll('[data-w]').forEach(b => b.setAttribute('aria-pressed', b.dataset.w === wxName))
    ui.querySelectorAll('[data-q]').forEach(b => b.setAttribute('aria-pressed', b.dataset.q === qName))
    const p = ui.querySelector('[data-a=play]')
    p.innerHTML = playing ? STOP + '止める' : PLAY + '1日を流す'
    ui.querySelector('input').value = hour
    ui.querySelector('.sol-clock').textContent = clock(hour)
  }
  syncUI()

  // ドラッグ：'time' は横で時刻、'look' は見回す
  let drag = null
  cv.style.touchAction = mode === 'look' ? 'none' : 'pan-y'
  cv.addEventListener('pointerdown', e => {
    drag = { x: e.clientX, y: e.clientY, h: hour, yaw: follow ? yaw : yawUser, pitch: follow ? vPitch : pitchUser }
    cv.setPointerCapture(e.pointerId)
  })
  cv.addEventListener('pointermove', e => {
    const r = cv.getBoundingClientRect()
    if (e.pointerType === 'mouse' && mode === 'time') hover = ((e.clientX - r.left) / r.width - .5) * .16
    if (!drag) return
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y
    if (mode === 'look') {
      follow = false
      yawUser = drag.yaw - dx * .005
      pitchUser = clamp(drag.pitch + dy * .004, -.45, 1.3)
    } else {
      hour = ((drag.h + dx / r.width * 12) % 24 + 24) % 24
      playing = false; syncUI()
    }
  })
  const stop = () => { drag = null }
  cv.addEventListener('pointerup', stop); cv.addEventListener('pointercancel', stop)
  cv.addEventListener('pointerleave', () => { hover = 0 })

  // ---- 1フレームぶん進める ----
  let flash = 0, flashE = 0, info = {}, nextInfo = 0

  function step(dt, t) {
    // 天気は少しずつ変わる
    // 天気は約10秒かけて変わる：雲が先にふえて厚くなり、風と波が強まって、雨はあとから。晴れるときは雨が先にやむ
    const goal = WX[wxName], ease = (key, tau, to = goal[key]) => { wx[key] += (to - wx[key]) * (1 - Math.exp(-dt / tau)) }
    ease('cover', goal.cover > wx.cover ? 2.6 : 4.5); ease('tau', 3.2); ease('ch', 3.5); ease('U', 3.8); ease('F', 3.8)
    const rainTo = goal.rain * clamp((wx.cover - .75) / .17, 0, 1)
    ease('rain', rainTo > wx.rain ? 3.4 : 1.6, rainTo)
    ease('bolt', 2, goal.bolt * clamp((wx.cover - .95) / .04, 0, 1) * clamp((wx.U - 19) / 4, 0, 1))
    advanceSea(dt, t)
    if (playing) { hour = (hour + dt * 24 / 80) % 24; if (ui && t > nextInfo) syncUI() }
    if (Math.abs(hour - lightHour) > .002 || Math.abs(wx.cover - lightCover) > .005 || Math.abs(yaw - lightYaw) > .05) lights()
    // 目のなれ（露出）
    expo = ready ? expo * Math.pow(L.target / expo, 1 - Math.exp(-dt * 1.5)) : L.target
    ready = true
    // 船：風に流されながら、長い波に乗る
    bx += .8 * dt
    // カメラの向き：明るい方（太陽か月）を追う
    const src = L.sun[1] > -.1 ? L.sun : (L.moon[1] > -.02 ? L.moon : L.sun)
    if (follow) {
      const ly = Math.atan2(src[0], src[2]) - .3
      let d = ly - yaw
      d = Math.atan2(Math.sin(d), Math.cos(d))
      yaw += d * (1 - Math.exp(-dt * 2))
      const want = clamp(Math.asin(src[1]) * .5, .02, .2) * (1 - wx.cover ** 2) + .03 * wx.cover   // くもりの日は、少し上の雲も見る
      vPitch += (want - vPitch) * (1 - Math.exp(-dt * 2))
      yawUser = yaw; pitchUser = vPitch
    } else { yaw = yawUser; vPitch = pitchUser }
    hoverNow += (hover - hoverNow) * (1 - Math.exp(-dt * 3))
    const cy = yaw + hoverNow, fx = Math.sin(cy), fz = Math.cos(cy)
    const sample = probe.run(sea.textures(), [bx,bz], 8)
    const ride = sample.height + 1.7 + Hs * 0.2
    camY = Math.max(sample.height + 1.0, camY + (ride-camY) * (1-Math.exp(-dt*5)))
    const blend = 1-Math.exp(-dt*5)
    bPitch += (Math.atan(sample.sx*fx + sample.sz*fz) - bPitch) * blend
    bRoll += (Math.atan(sample.sx*fz - sample.sz*fx) - bRoll) * blend
    // 稲妻（嵐のとき。動きを減らす設定のときは光らせない）
    if (wx.bolt > .5 && !still) {
      nextBolt -= dt
      if (nextBolt <= 0) {
        const a = cy + (rnd() - .5) * 1.1, dist = 1500 + rnd() * 4500
        boltX = Math.sin(a) * dist; boltZ = Math.cos(a) * dist; boltSeed = rnd() * 50; boltAt = t
        nextBolt = 3.5 + rnd() * 7
      }
    }
    flash = flashAt(t) * clamp(wx.bolt, 0, 1)
    // 稲妻の光（太陽 = 20 の単位）：4km 先で約 2 ルクス。距離の2乗で弱くなる
    const raw = 4e-4 * (4000 / Math.max(Math.hypot(boltX, boltZ), 1500)) ** 2 * flash
    flashE = raw / (1 + raw * expo / .45)                              // 目は一瞬の強い光を全部は感じない（飽和）
    if (t > nextInfo) {
      const sigma = 4e-5 + 6e-5 + .25 * Math.pow(wx.rain, .63) / 1000 + 2e-4 * Math.max(0, (wx.U - 15) / 6) ** 2
      info = {
        hour, clock: clock(hour), weather: wxName, name: NAMES[wxName],
        sunEl: Math.asin(L.sun[1]) / D, U: wx.U, Hs, Tp, whitecap: foamW * 100,
        vis: 3.912 / sigma / 1000, rain: wx.rain, cover: wx.cover, expo, Y: L.target
      }
      if (ui) ui.querySelector('.sol-read').textContent =
        `${info.clock} · 太陽の高さ ${info.sunEl.toFixed(1)}° · 風速 ${info.U.toFixed(0)} m/s · 有義波高 ${Hs.toFixed(1)} m · 周期 ${Tp.toFixed(1)} s · 白波 ${info.whitecap.toFixed(1)}% · 見通し ${info.vis.toFixed(1)} km` + (info.rain > .5 ? ` · 雨 ${info.rain.toFixed(0)} mm/h` : '') + (full && scn ? ` · 描画 ${scn.w}×${scn.h}` : '')
      if (opt.show) opt.show(info)
      nextInfo = t + .25
    }
    return cy
  }

  // TAA：画素の中のずらし方（ハルトン数列）と、前のフレームのカメラ
  const hal = (i, b) => { let f = 1, v = 0; while (i > 0) { f /= b; v += f * (i % b); i = Math.floor(i / b) } return v }
  let frameN = 0, frameDt = .016, prevM = null, prevPos = null, prevBx = 0, prevBz = 0
  function draw(t, cy) {
    // 1. 空を焼く（時刻が変わったとき、露出が大きく変わったとき）
    if (Math.abs(hour - bakeHour) > .002 || (enc && Math.abs(expo / bakeExpo - 1) > .04)) {
      g.bindFramebuffer(g.FRAMEBUFFER, skyT.f)
      g.viewport(0, 0, 256, 128)
      g.useProgram(P.sky.p)
      set(P.sky, 'sunDir', L.sun); set(P.sky, 'moonDir', L.moon)
      set(P.sky, 'moonI', L.moon[1] > -.2 && L.sun[1] < .1 ? L.moonI : 0)
      set(P.sky, 'scale', enc ? expo : 1); set(P.sky, 'enc', enc)
      g.drawArrays(g.TRIANGLES, 0, 3)
      bakeHour = hour; bakeExpo = enc ? expo : 1
    }
    // 2. 海と空
    const p = clamp(vPitch + bPitch * .8, -.2, 1.35), r = bRoll * .8
    const fw = [Math.sin(cy) * Math.cos(p), Math.sin(p), Math.cos(cy) * Math.cos(p)]
    const rt0 = [Math.cos(cy), 0, -Math.sin(cy)]
    const up0 = [fw[1] * rt0[2] - fw[2] * rt0[1], fw[2] * rt0[0] - fw[0] * rt0[2], fw[0] * rt0[1] - fw[1] * rt0[0]]
    const rt = rt0.map((v, i) => v * Math.cos(r) + up0[i] * Math.sin(r)), up = up0.map((v, i) => v * Math.cos(r) - rt0[i] * Math.sin(r))
    const focal = 1.45
    frameN = (frameN + 1) % 16
    const jit = [hal(frameN + 1, 2) - .5, hal(frameN + 1, 3) - .5]
    const amb = L.amb0.map((v, i) => v + flashE * [.8, .85, 1][i])
    const sigma = 6e-5 + .25 * Math.pow(Math.max(wx.rain, 0), .63) / 1000 + 2e-4 * Math.max(0, (wx.U - 15) / 6) ** 2
    const boat = [bx % 36000, bz % 36000]
    function common(s) {                              // 空と海で共通の uniform
      tex(s, 'sky', 0, skyT.t)
      set(s, 'res', [scn.w, scn.h]); set(s, 'time', t); set(s, 'focal', focal); set(s, 'expo', expo); set(s, 'jit', jit)
      set(s, 'skyK', expo / bakeExpo); set(s, 'enc', enc); set(s, 'starRot', (hour - 12) * 15 * D + 1.3)
      set(s, 'camPos', [0, camY, 0]); set(s, 'camM', [...rt, ...up, ...fw])
      set(s, 'sunDir', L.sun); set(s, 'moonDir', L.moon); set(s, 'sunE', L.sunE); set(s, 'moonE', L.moonE)
      set(s, 'sunHi', L.sunHi); set(s, 'moonHi', L.moonHi); set(s, 'moonTop', L.moonTop); set(s, 'amb', amb)
      set(s, 'boat', boat); set(s, 'cloud', [wx.cover, wx.tau, wx.ch, wx.rain]); set(s, 'cloudOff', [(bx - t * wx.U * 1.3) % 20000, bz % 20000])
      set(s, 'hazeU', sigma); set(s, 'bolt', [boltX, boltZ, flash, boltSeed]); set(s, 'boltE', flashE)
    }
    const night = L.sun[1] < Math.sin(-7 * D)
    const lamp = night ? L.moon : L.sun
    const intensity = night ? L.moonI : SUN
    const sourceGain = intensity * expo
    const cam = [bx, camY, bz], height = Math.max(camY, 0.2)
    const dark = smoothstep(0.3, 1, wx.cover) * smoothstep(16, 100, wx.tau)
    const rain = wx.rain / 50
    const haze = worldWeather.state.haze
    atmo.update(lamp, height, haze)
    const skyU = {
      uSkyView:atmo.skyView, uAerialL:atmo.aerialL, uExtRatio:atmo.extRatio, uTransmittance:atmo.transmittance,
      uSunDir:lamp, uAerialMax:atmo.maxDist, uIrradiance:lighting.irradiance, uCamHkm:height/1000,
      uLightScale:1, uLightMag:night ? -12.7 : -26.74,
      uHazeSun:(1-smoothstep(0.3,0.9,wx.cover))*(1-0.85*dark)*0.97 + 0.03*(1-dark)*(1-smoothstep(0.8,0.9,wx.cover))
    }
    const windDir = worldWeather.state.windDir * D
    const windAxis = [Math.cos(windDir), Math.sin(windDir)]
    const rainExtinction = wx.rain > 0.1 ? 0.336e-3 * wx.rain**0.63 : 0
    const fog = worldWeather.state.mist*1.2e-3 + rainExtinction
    const flashRGB = [0.8,0.85,1].map(c => c*flashE/intensity)
    const shadowRect = [bx-6000,bz-6000,1/12000,1/12000]
    const fogU = {
      uFogDensity:fog, uFogTop:wx.ch+100, uFogFront:[1,0,0,0], uFogStorm:[fog,night ? 0.4 : 0.3,fog*(wx.ch+100)],
      uFogCam:[bx,bz], uRainCell:[rainExtinction,windAxis[0]*wx.U*0.8*t,windAxis[1]*wx.U*0.8*t],
      uFlashFog:flashRGB.map(v=>v*0.25), uFlashDir:modules.math.v3.norm([boltX,wx.ch,boltZ]),
      uSprayHaze:[smoothstep(14,24,wx.U)*1.8e-3,Math.max(camY,0.5)],
      uShaftShadow:shadows.t, uShaftRect:shadowRect,
      uShaft:[atmo.uniforms.uMie[0]*1e-3,wx.ch,wx.cover > 0.05 ? 1 : 0,(t*0.618)%1]
    }

    g.disable(g.DEPTH_TEST)
    for (const [pass, output] of [[cloudEnv,envClouds],[shadowPass,shadows]]) {
      g.bindFramebuffer(g.FRAMEBUFFER, output.f)
      g.viewport(0,0,output.w,output.h)
      g.useProgram(pass.p)
      common(pass)
      set(pass,'sourceGain',sourceGain); set(pass,'mapSize',[output.w,output.h]); set(pass,'lamp',lamp)
      g.drawArrays(g.TRIANGLES,0,3)
    }
    const rrs = [0.0004,0.0030,0.0085].map((base,i) =>
      lerp(lerp(base,[0.0012,0.0026,0.0022][i],0.8*smoothstep(5,24,wx.U)),[0.0013,0.0024,0.0025][i],smoothstep(0.1,0.8,rain)))
    lighting.renderEnv({...skyU,...fogU,uCloudsEnv:envClouds.t,uCloudsOn:1,uSunVis:1,uEnvRrs:rrs})
    const aspect = scn.w/scn.h, focalPixels = Math.min(scn.h,scn.w*0.95)
    const projection = perspective(2*Math.atan(scn.h/(2*focal*focalPixels)),aspect,0.5,60000)
    projection[8] = 2*jit[0]/scn.w; projection[9] = 2*jit[1]/scn.h
    const vp = mul(projection,viewFromBasis(cam,rt,up,fw.map(x=>-x)))
    const ot = sea.textures(), stats = sea.stats
    g.bindFramebuffer(g.FRAMEBUFFER,waterTarget.f)
    g.viewport(0,0,scn.w,scn.h)
    g.depthMask(true); g.clearDepth(1); g.clear(g.DEPTH_BUFFER_BIT)
    g.enable(g.DEPTH_TEST); g.depthFunc(g.LESS)
    surface.draw({
      ...skyU,...fogU,uViewProj:vp,uCamPos:cam,uDisp:ot.disp.slice(0,3),uSlope:ot.slope,
      uActive:ot.active[1],uActive0:ot.active[0],uLongSlope:Math.max(Math.sqrt(stats.bandMss[0]*0.6),0.01),
      uGlintArea:2e-5,uGlintExp:night ? 15 : 1,uSize:ot.sizes,uTexel:ot.texels,uDispScale:1,
      uEnv:lighting.env,uUnresolved:stats.unresolved,uMssTotal:Math.max(stats.coxMunk,stats.resolvedMss+stats.unresolved),
      uHs:stats.hs,uRrs:rrs,uSSS:[0.004,0.05,0.042],
      uGust:[0.25+0.4*smoothstep(1.5,4,wx.U)*(1-smoothstep(6,12,wx.U)),gustX,gustZ],
      uFoamAmount:1,uFoamLace:smoothstep(14,22,wx.U)*0.45,uDbgMask:[1,1,1],uTime:t,uRain:rain,uFlash:flashRGB,
      uBolt:[boltX+bx,wx.ch,boltZ+bz,flash*2600],uFoamTex:foam.tex,uWindDir:windAxis,
      uFoamStretch:clamp((wx.U-10)/8,0,1),uDebug:0
    })
    g.bindVertexArray(null); g.disable(g.DEPTH_TEST)
    g.bindFramebuffer(g.FRAMEBUFFER,scn.f)
    g.viewport(0,0,scn.w,scn.h)
    g.useProgram(composite.p); common(composite)
    set(composite,'sourceGain',sourceGain)
    tex(composite,'seaColor',1,waterTarget.t); tex(composite,'seaDepth',2,waterTarget.d)
    g.drawArrays(g.TRIANGLES,0,3)
    // 2.5 TAA：前のフレームと混ぜる（明るさを小数で持てるときだけ）
    let src = scn
    if (hdr) {
      const pt = P.taa, camNow = [...rt, ...up, ...fw], posNow = [0, camY, 0]
      g.bindFramebuffer(g.FRAMEBUFFER, hA.f)
      g.viewport(0, 0, hA.w, hA.h)
      g.useProgram(pt.p)
      tex(pt, 'cur', 0, scn.t); tex(pt, 'hist', 1, hB.t)
      set(pt, 'res', [scn.w, scn.h]); set(pt, 'focal', focal); set(pt, 'first', fresh ? 1 : 0); set(pt, 'kNow', clamp(1 - Math.exp(-frameDt * 6), .08, 1))
      set(pt, 'camM', camNow); set(pt, 'camP', prevM || camNow); set(pt, 'camPos', posNow); set(pt, 'camPrev', prevPos || posNow)
      set(pt, 'boatD', [bx - prevBx, bz - prevBz])
      g.drawArrays(g.TRIANGLES, 0, 3)
      prevM = camNow; prevPos = posNow; prevBx = bx; prevBz = bz; fresh = false
      const x = hA; hA = hB; hB = x                                    // 今の結果が、次のフレームの「前」
      src = hB
    }
    // 3. 明るい所を小さくする（ブルーム用）
    for (const [a, b, cut] of [[src, b1, 1], [b1, b2, 0]]) {
      g.bindFramebuffer(g.FRAMEBUFFER, b.f)
      g.viewport(0, 0, b.w, b.h)
      g.useProgram(P.down.p)
      tex(P.down, 'src', 0, a.t)
      set(P.down, 'dst', [b.w, b.h]); set(P.down, 'px', [1 / a.w, 1 / a.h]); set(P.down, 'enc', enc); set(P.down, 'cut', cut)
      g.drawArrays(g.TRIANGLES, 0, 3)
    }
    for (const [a, b] of [[b1, c1], [b2, c2]]) {                       // 横と縦にぼかす
      for (const [from, to, d] of [[a, b, [1 / a.w, 0]], [b, a, [0, 1 / a.h]]]) {
        g.bindFramebuffer(g.FRAMEBUFFER, to.f)
        g.viewport(0, 0, to.w, to.h)
        g.useProgram(P.blur.p)
        tex(P.blur, 'src', 0, from.t)
        set(P.blur, 'dst', [to.w, to.h]); set(P.blur, 'dir', d); set(P.blur, 'enc', enc)
        g.drawArrays(g.TRIANGLES, 0, 3)
      }
    }
    // 4. 仕上げ（画面へ）
    const pp = P.post, m = Math.min(scn.h, scn.w * .95), fz = dot(L.sun, fw)
    const su = fz > .05 ? [.5 + dot(L.sun, rt) / fz * focal * m / scn.w, .5 + dot(L.sun, up) / fz * focal * m / scn.h] : [-1, -1]
    g.bindFramebuffer(g.FRAMEBUFFER, null)
    g.viewport(0, 0, cv.width, cv.height)
    g.useProgram(pp.p)
    tex(pp, 'scene', 0, src.t); tex(pp, 'b1', 1, b1.t); tex(pp, 'b2', 2, b2.t); set(pp, 'sres', [scn.w, scn.h])
    set(pp, 'res', [cv.width, cv.height]); set(pp, 's1', [1 / b1.w, 1 / b1.h]); set(pp, 's2', [1 / b2.w, 1 / b2.h])
    set(pp, 'enc', enc); set(pp, 'time', t); set(pp, 'expo', expo)
    set(pp, 'sunUV', su); set(pp, 'sunOn', su[0] > -.2 && su[0] < 1.2 && su[1] > -.2 && su[1] < 1.2 && L.sun[1] > -.01 ? 1 : 0)
    set(pp, 'rain', Math.min(wx.rain / 40, .55)); set(pp, 'slant', -wx.U * rt[0] / 9 * .5)
    set(pp, 'rainShift', [cy * 1.2, 0]); set(pp, 'rainCol', amb.map(v => v / Math.PI * .35 * expo))
    g.drawArrays(g.TRIANGLES, 0, 3)
  }

  // ---- ループ ----
  let on = true, last = 0, slow = 0
  const t0 = performance.now()
  const visibilityObserver = new IntersectionObserver(l => { on = l[0].isIntersecting })
  visibilityObserver.observe(cv)
  lights()
  let dead = false
  function frame(now) {
    if (dead) return
    requestAnimationFrame(frame)
    if (!on || paused || !cv.clientWidth) { last = 0; return }
    const dt = last ? Math.min((now - last) / 1000, .1) : 0
    if (!last) fresh = true
    if (dt > 0) frameDt = dt
    if (last && !fixQ && !full) {
      slow += now - last > 26 ? 1 : -1
      slow = Math.max(-90, slow)
      if (slow > 12 && q > .22) { q *= .85; size(); slow = 0 }
      if (slow <= -90 && q < best) { q = Math.min(best, q * 1.08); size(); slow = 0 }
    }
    last = now
    const t = still ? 40 : 40 + (now - t0) / 1000
    const cy = step(dt, t)
    draw(t, cy)
  }
  requestAnimationFrame(frame)
  return {
    weather(n) { if (WX[n]) { wxName = n; syncUI() } },
    time(h) { hour = ((h % 24) + 24) % 24; syncUI() },
    play(v) { playing = !!v; syncUI() },
    pause(v) { paused = !!v },
    face() { follow = true },
    quality(n) { setQuality(n) },
    stop() { dead = true; resizeObserver.disconnect(); visibilityObserver.disconnect(); if (ui) ui.remove(); const x = g.getExtension('WEBGL_lose_context'); if (x) x.loseContext() },
    get state() { return { weather: wxName, hour, info } }
  }
}
