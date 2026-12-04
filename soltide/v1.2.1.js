// SOLTIDE Shader by Cookie. Sea-surface study inspired by Leonxlnx/Open Water.
// The atmosphere, wave maps and time/weather controls are shared with SOLTIDE V1.2.
const soltide121Water = `
in vec3 wp;
in vec2 gp;
uniform sampler2D d0, d1, s0, s1, s2;
uniform vec3 sizes;
uniform float rough0, foamW, wind, bubbles, bscat, hs;
uniform vec2 windDir;

// Tiny gravity–capillary waves. Once a pixel spans a ripple its energy belongs
// in the specular width, rather than an undersampled normal.
vec2 rippleSlope(vec2 dir, float k, float amplitude, vec2 p, float phase, inout float resolved) {
  float angle = k * dot(dir, p);
  float span = fwidth(angle);
  float visible = 1.0 - smoothstep(1.0, PI, span);
  float slope = amplitude * visible;
  resolved += 0.5 * slope * slope;
  float omega = sqrt(9.81 * k + 0.000074 * k * k * k);
  return dir * slope * cos(angle - time * omega + phase);
}

// Near the eye a pixel sees only a few sun-facing facets. The soft pulse has
// unit mean; widening the footprint converges to the continuous reflection.
float facetLight(vec2 p, float footprint, float gust) {
  vec2 tile = p * 7.0;
  vec2 id = floor(tile);
  vec2 f = fract(tile) - 0.5;
  vec2 centre = 0.23 * vec2(sin(hash(id + 1.7) * 6.28 + time * 2.6),
                            cos(hash(id + 4.3) * 6.28 + time * 2.1));
  vec2 d = f - centre;
  float sparkle = exp(-dot(d, d) * 38.0) * (38.0 / PI);
  return mix(1.0, sparkle, (1.0 - smoothstep(0.025, 0.14, footprint)) * (0.45 + 0.27 * gust));
}

void main() {
  vec3 dv = wp - camPos;
  float t = max(length(dv), 0.001);
  vec3 rd = dv / t, V = -rd;
  haze = 6e-5 + (hazeU - 6e-5) * rainK(camPos, rd);
  vec4 A = texture(s0, gp / sizes.x), B = texture(s1, gp / sizes.y), C = texture(s2, gp / sizes.z);
  vec2 across = vec2(-windDir.y, windDir.x);
  vec2 p = vec2(dot(gp, windDir), dot(gp, across));
  float footprint = max(length(dFdx(p)), length(dFdy(p)));
  float gust = noise((p - vec2(wind * time * 0.6, 0.0)) * 0.046);
  float crestHeight = smoothstep(-0.24 * hs, 0.38 * hs, wp.y);
  float shortGain = mix(0.78, 1.26, 0.55 * gust + 0.45 * crestHeight);
  vec2 slope = A.xy + B.xy + C.xy * shortGain;
  vec2 variance = max(A.zw - A.xy * A.xy, 0.0) + max(B.zw - B.xy * B.xy, 0.0)
                + max(C.zw - C.xy * C.xy, 0.0) * shortGain * shortGain;
  float resolved = 0.0;
  float amplitude = min(0.14, sqrt(rough0) * 0.9) * shortGain;
  vec2 small = rippleSlope(vec2(0.96, 0.28), 32.0, amplitude, p, 3.0 * gust, resolved);
  small += rippleSlope(vec2(0.60, -0.80), 53.0, amplitude * 0.72, p, 1.4 + 4.0 * gust, resolved);
  slope += small.x * windDir + small.y * across;
  if (cloud.w > 0.1 && t < 30.0) slope += ripples(gp) * (1.0 - t / 30.0);
  vec3 N = normalize(vec3(-slope.x, 1.0, -slope.y));
  N = normalize(N + V * max(0.06 - dot(N, V), 0.0));
  float F = fresnel(max(dot(N, V), 0.001));
  float roughness = max(0.0008, rough0 - resolved) + variance.x + variance.y;
  float sT = cloudT(wp, sunDir), mT = cloudT(wp, moonDir);
  vec3 spec = (glint(N, V, sunDir, sunE * sT, roughness) * facetLight(p, footprint, gust)
             + glint(N, V, moonDir, moonE * mT, roughness)) * expo;

  float foamMass = texture(d0, gp / sizes.x).a + texture(d1, gp / sizes.y).a;
  vec3 illumination = (sunE * sT * max(sunDir.y, 0.0) * (1.0 - fresnel(max(sunDir.y, 0.0)))
                     + moonE * mT * max(moonDir.y, 0.0) + amb) * expo;
  vec3 scatter = BBW + bubbles * (1.0 + 3.0 * min(foamMass, 1.0));
  vec3 u = scatter / (AW + scatter);
  vec3 body = (0.0949 * u + 0.0794 * u * u) * illumination / (NW * NW);
  vec3 throughCrest = vec3(0.0);
  if (sunDir.y > -0.03 && sT > 0.01) {
    float phase = 0.85 * hg(dot(sunDir, refract(rd, N, 1.0 / NW)), 0.9) + 0.15 / (4.0 * PI);
    throughCrest = sunE * sT * bscat * phase * exp(-(AW + bscat) * mix(7.0, 0.8, crestHeight))
                 * (2.5 * expo / (NW * NW));
  }
  vec3 R = reflect(rd, N);
  float skyFraction = smoothstep(-0.09, 0.015, R.y);
  vec3 skyRay = normalize(vec3(R.x, max(R.y, 0.004), R.z));
  vec4 cl = clouds(wp, skyRay);
  vec3 env = skyAt(skyRay) * cl.a + cl.rgb + boltL(wp, skyRay, 1e9);
  // A downward reflection meets a neighbouring wave face below the horizon.
  env = mix(body + amb * expo * 0.018, env, skyFraction);
  vec3 col = mix(body + throughCrest, env, F) + spec;

  // Breakers leave a bright core and a lacy rim. Wind streaks follow existing foam.
  float drift = time * wind * 0.035;
  vec2 driftPos = p - vec2(drift, 0.0);
  float ribbons = noise(driftPos * vec2(0.07, 0.88) + 1.6 * noise(driftPos * 0.11));
  float field = fbm(driftPos * 1.55, 3);
  float lace = 1.0 - smoothstep(0.025, 0.18, abs(field - 0.48));
  float detail = 1.0 - smoothstep(0.08, 0.65, footprint);
  float streak = smoothstep(13.0, 25.0, wind) * (ribbons - 0.5);
  float density = foamMass * mix(0.85, 1.18, crestHeight) * (1.0 + 1.35 * streak);
  float foam = smoothstep(0.52, 1.45, density)
             + smoothstep(0.09, 0.85, density) * mix(0.24, lace * 0.73, detail);
  foam = mix(clamp(foam, 0.0, 1.0), min(1.0, 1.3 * foamW), smoothstep(200.0, 2500.0, t));
  vec3 foamLight = (sunE * sT * max(dot(N, sunDir), 0.0)
                  + moonE * mT * max(dot(N, moonDir), 0.0) + amb) * (0.8 * expo / PI);
  col = mix(col, max(col, foamLight), foam);
  vec3 transmission = exp(-(SIG_AIR + haze) * t);
  col = col * transmission + fogCol(rd) * (1.0 - transmission) + shafts(camPos, rd, t) + boltL(camPos, rd, t);
  col = clamp(col, 0.0, 6e4);
  if (enc > 0.5) col = pow(col / (1.0 + col), vec3(1.0 / 2.2)) + (hash(gl_FragCoord.xy + fract(time * 3.0)) - 0.5) / 255.0;
  o = vec4(col, enc > 0.5 ? 1.0 : t);
}`;

const soltide121Card = {
  name: 'V1.2.1', dlg: 'dt121',
  sub: ['ソルタイド V1.2.1 · さざ波にほどける光', 'Soltide V1.2.1 · Light on the ripples'],
  tag: ['LIVE · V1.2.1 · ドラッグで時刻を動かす', 'LIVE · V1.2.1 · DRAG TO CHANGE THE TIME'],
  p: ['朝夕の海に伸びる光の道。手前ではさざ波が一粒ずつ光り、遠くではひとつの帯につながる。嵐になると、砕けた波の白い泡が風下へすじを引く。', 'At sunrise and sunset, ripples catch the light in individual glints. Farther out, they merge into a bright path. In a storm, foam trails downwind from breaking crests.'],
  tags: '<li>WebGL2</li><li>FFT</li><li data-en="Clear · Rain · Storm">晴れ・雨・嵐</li><li data-en="0–24 h">0〜24時</li><li data-en="Latest">最新</li><li data-en="Free">無料</li>'
};

function createSoltide121Dialog() {
  const previous = document.getElementById('dt');
  const dialog = previous.cloneNode(true);
  dialog.id = 'dt121';
  dialog.setAttribute('aria-labelledby', 'dtT121');
  for (const el of dialog.querySelectorAll('[id]')) el.id += '121';
  for (const button of dialog.querySelectorAll('[data-copy]')) button.dataset.copy += '121';
  dialog.querySelectorAll('[data-pv]').forEach(button => { button.dataset.pv = 'tide121'; });
  dialog.querySelector('.beta').textContent = soltide121Card.name;
  dialog.querySelector('.ttl small').textContent = soltide121Card.sub[0];
  dialog.querySelector('.ttl small').dataset.en = soltide121Card.sub[1];
  dialog.querySelector('.dtabs').setAttribute('aria-label', 'SOLTIDE V1.2.1 の中身');
  const details = dialog.querySelector('[data-sec="info"].dsec');
  const status = [...details.querySelectorAll('dt')].find(label => label.textContent === '状態');
  status.nextElementSibling.textContent = '最新版。カードの「バージョン」で V1.2 と V1.1 にも切り替えられる。';
  details.querySelector('h4').insertAdjacentHTML('beforebegin',
    '<h4 data-en="New in V1.2.1">V1.2.1 の海</h4><ul class="feat">' +
    '<li data-en="Nearby ripples catch individual highlights that merge toward the horizon.">手前のさざ波は個々に太陽を反射し、水平線へ向かうほど光の帯につながる。</li>' +
    '<li data-en="In strong winds, foam trails downwind from breaking crests and thins into a lacy edge.">強風時は、砕けた波の泡が風下に伸び、薄いふちが網目状にほどける。</li>' +
    '<li>水面表現の参考作品は Leonxlnx の <a href="https://github.com/Leonxlnx/open-water">Open Water</a>。</li></ul>');
  const math = dialog.querySelector('[data-sec="math"].dsec .mgrid');
  math.insertAdjacentHTML('afterbegin', '<div class="pc gp"><div class="pch"><b>さざ波と光の帯</b><span class="kind">物理＋近似</span></div>' +
    '<pre class="box">波数 k = 32, 53 rad/m（波長 約20 cm・12 cm）\n角周波数 ω = √(9.81 k + 0.000074 k³)\n' +
    '画素内の位相差が 1〜π rad になると、波面の細部を徐々に反射の広がりへ戻す。\n' +
    '手前だけで反射光を細かな点に分ける。遠くでは面の平均の明るさに戻る。</pre></div>');
  const note = '\n\n【V1.2.1 の水面】\n3段のFFT波の上に波長約20cmと12cmの短波を加え、風と波頭の高さで傾きを変えてください。画素より小さい波は反射の幅に戻し、手前の太陽反射は細かな光点、遠方は連続した光の帯にしてください。白波の密度がある場所に風下の泡の筋と薄い網目を出してください。';
  dialog.querySelector('#q0121').append(note);
  dialog.querySelector('#q4121').append(note);
  previous.after(dialog);
}

// Both FFT releases use the same runner. The copied page embeds the same
// shader strings used by its preview, so it also works offline.
function setupSoltideFFTExport(version, shaders, runner, copyText) {
  const suffix = version === '1.2' ? '' : '121';
  const target = id => document.getElementById(id + suffix);
  const start = "startTide(document.getElementById('sea'), { mode: 'look', ui: document.body, full: true })";
  const groups = {
    tSky: ['SKY_FS', 'AIR_FS'], tWave: ['SPEC_FS', 'MOVE_FS', 'FFT_FS', 'MAKE_FS', 'PROBE_FS'],
    tSea: ['SEA_VS', 'SEA_FS'], tPost: ['VS', 'VS_FAR', 'TAA_FS', 'DOWN_FS', 'BLUR_FS', 'POST_FS']
  };
  for (const [id, keys] of Object.entries(groups)) {
    target(id).textContent = keys.map(key => '// ' + key + '\n' + shaders[key]).join('\n\n');
  }
  target('tJs').textContent = runner + '\n\n' + start;
  const html = [
    '<!DOCTYPE html>', '<html lang="ja">', '<head>', '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
    '<title>SOLTIDE Shader V' + version + '</title>',
    '<style>html,body{margin:0;height:100%;background:#000;overflow:hidden}body{position:relative}#sea{width:100vw;height:100vh;height:100dvh;display:block}</style>',
    '</head>', '<body>', '<canvas id="sea"></canvas>', '<script>',
    '// SOLTIDE Shader V' + version + '（天気と1日が回る、物理の海と空） by Cookie',
    '// ドラッグで見回す・下のパネルで天気と時刻',
    ...(suffix ? ['// 水面表現の参考: Open Water by Leonxlnx — https://github.com/Leonxlnx/open-water'] : []),
    'const TIDE = {', ...Object.entries(shaders).map(([key, source]) => key + ': `' + source + '`,'),
    '}', '', runner, '', start, '</script>', '</body>', '</html>', ''
  ].join('\n');
  target('tideSize').textContent = '約 ' + Math.round(new Blob([html]).size / 1024) + ' KB・外部ライブラリなし';
  target('copyAll2').addEventListener('click', event => copyText(html, null, event.currentTarget));
  return () => html;
}

const soltideVersions = {
  '121': soltide121Card,
  '12': {
    name: 'V1.2', dlg: 'dt',
    sub: ['ソルタイド V1.2 · 天気と1日が回る、物理の海と空', 'Soltide V1.2 · Weather and a full day, sea & sky by physics'],
    tag: ['LIVE · V1.2 · ドラッグで時刻を動かす', 'LIVE · V1.2 · DRAG TO CHANGE THE TIME'],
    p: ['晴れ・雨・嵐の3つの天気と、0〜24時の1日。本物の海のスペクトルから何万本もの波を FFT で一度に足して、くずれた波頭には白波の泡が生まれる。空は太陽と月の大気散乱、雲は立体。', 'Clear, rain and storm, and a full 24-hour day. Tens of thousands of waves from a real ocean spectrum are summed with an FFT, whitecaps foam where the crests break, the sky comes from atmospheric scattering of the sun and the moon, and the clouds are volumetric.'],
    tags: '<li>WebGL2</li><li>FFT</li><li data-en="Clear · Rain · Storm">晴れ・雨・嵐</li><li data-en="0–24 h">0〜24時</li><li data-en="Free">無料</li>'
  },
  '11': {
    name: 'V1.1', dlg: 'dt11',
    sub: ['ソルタイド V1.1 · ガーストナー波の海', 'Soltide V1.1 · Gerstner waves'],
    tag: ['LIVE · V1.1 · ドラッグで時刻を動かす', 'LIVE · V1.1 · DRAG TO CHANGE THE TIME'],
    p: ['晴れ・雨・嵐と0〜24時の1日。波はスペクトルから選んだガーストナー波56本を式で足し、光線を進めて海面を探す。', 'The same weather and 24-hour day, with 56 Gerstner waves picked from the spectrum. The sea surface is found by marching rays.'],
    tags: '<li>WebGL2</li><li data-en="56 Gerstner waves">ガーストナー波56本</li><li data-en="Clear · Rain · Storm">晴れ・雨・嵐</li><li data-en="0–24 h">0〜24時</li><li data-en="Previous">過去の版</li><li data-en="Free">無料</li>'
  }
};
