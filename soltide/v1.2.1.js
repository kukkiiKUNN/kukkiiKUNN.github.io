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
  const source = 'https://github.com/Leonxlnx/open-water/tree/3d1adaa1154f98e639a6c6e0f7c514bbeb0496b8/src';
  const spectrum = 'Open Water の Elfouhaily スペクトルとうねりを、1,800 m・117 m・21 m・3.7 m の4段に分けて逆 FFT。格子は 256²・256²・128²・128²。';
  const surface = '傾きとその分散から反射の幅を求め、波面の数に応じて太陽の輝点をサンプリング。空・雲の反射、水中からの光、波頭の透過光と泡を合成する。';
  const foam = '波頭の圧縮から砕けた直後の泡と残留泡を別々に更新。強風時には風下へ流れて筋状に残る。';
  const camera = '視点の下で約8 mの範囲の波の高さ・傾きを読み、カメラの高さと揺れに使う。';
  const weather = 'SOLTIDE の晴れ・雨・嵐、0〜24時の太陽と月、雲、画質設定を使う。';
  const headings = [...details.querySelectorAll('h4')];
  headings[0].textContent = 'V1.2.1 の海と光';
  headings[0].nextElementSibling.innerHTML = [spectrum,surface,foam,camera,weather].map(t => '<li>'+t+'</li>').join('');
  headings[0].nextElementSibling.insertAdjacentHTML('beforeend', '<li>海と光の実装は <a href="'+source+'">Open Water / Leonxlnx</a>（<a href="soltide/open-water/LICENSE">MIT</a>）。</li>');
  for (const li of details.querySelectorAll('.feat li')) {
    if (li.textContent.startsWith('波：')) li.textContent = spectrum;
    if (li.textContent.startsWith('水の色：')) li.textContent = surface;
  }
  const permission = [...details.querySelectorAll('dt')].find(el => el.textContent === '使ってOK');
  permission.nextElementSibling.textContent = 'Open Water 部分は MIT ライセンス。再配布時は同梱の著作権表示と許諾文を含めてください。';
  for (const card of dialog.querySelectorAll('.mgrid .pc')) {
    const title = card.querySelector('b').textContent;
    const text = {'波のスペクトル':spectrum,'波の形':'4段の Tessendorf FFT。波数 k の分散関係は ω² = 9.81 k + 0.000074 k³。','水面の光':surface,'白波・雨・稲妻':foam+' 雨滴がつくる波紋と稲妻の反射も海面に加える。'};
    const pre = card.querySelector('pre');
    if (text[title]) pre.textContent = text[title];
    if (title.startsWith('カメラ')) pre.textContent = camera + ' 仕上げにはSOLTIDEの露出、TAA、ブルームを使う。';
  }
  dialog.querySelector('#q0121').textContent = [weather,spectrum,surface,foam,camera,'海と光は Open Water の同梱ソースをそのまま使い、時刻・雲・露出は SOLTIDE から渡してください。'].join('\n');
  dialog.querySelector('#q3121').textContent = spectrum + '\n' + foam;
  dialog.querySelector('#q4121').textContent = surface + '\nOpen Water の water.js・foam.js・ripples.js と照明ルックアップを使用してください。';
  dialog.querySelector('#q6121').textContent = camera + '\nSOLTIDE の時刻・天候・画質とポスト処理を維持してください。';
  previous.after(dialog);
}

function setupOpenWaterExport(host, copyText) {
  const modules = openWaterModules();
  const get = id => document.getElementById(id + '121');
  const hostKeys = ['VS','SKY_FS','AIR_FS','TAA_FS','DOWN_FS','BLUR_FS','POST_FS'];
  const hostShaders = Object.fromEntries(hostKeys.map(key => [key,host[key]]));
  const wave = modules['ocean/ocean'], water = modules['ocean/water'];
  const shaderText = (group, entries) => get(group).textContent = entries.map(([key, code]) => '// '+key+'\n'+code).join('\n\n');
  const header = modules.gl.HEADER;
  shaderText('tWave', ['SPECTRUM_FS','EVOLVE_FS','FFT_FS','ASSEMBLE_FS'].map(key => [key,header+wave[key]]).concat([['PROBE_FS',header+modules['ocean/probe'].PROBE_FS]]));
  shaderText('tSea',[['Open Water · VS',header+water.VS],['Open Water · FS',header+water.FS]]);
  shaderText('tSky',['SKY_FS','AIR_FS'].map(key => [key,host[key]]));
  shaderText('tPost',['VS','TAA_FS','DOWN_FS','BLUR_FS','POST_FS'].map(key => [key,host[key]]));
  const js = [openWaterModules.toString(), 'const hostShaders = '+JSON.stringify(hostShaders,null,2)+';',
    runSoltide121.toString(), "if (!runSoltide121(document.getElementById('sea'), {mode:'look', ui:document.body, full:true}, hostShaders)) document.getElementById('unsupported').hidden = false;"].join('\n\n');
  get('tJs').textContent = js;
  const html = '<!doctype html>\n<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">'+
    '<title>SOLTIDE Shader V1.2.1</title><style>html,body{height:100%;margin:0;background:#000;overflow:hidden}body{position:relative}#sea{width:100vw;height:100vh;height:100dvh;display:block}</style>'+
    '</head><body><canvas id="sea"></canvas><p hidden id="unsupported" style="position:absolute;inset:1rem;color:white">海の表示には WebGL 2 と浮動小数点の描画に対応したブラウザが必要です。</p><script>\n// SOLTIDE by Cookie · Open Water by Leonxlnx (MIT, license below)\n'+js.replace(/<\/script/gi,'<\\/script')+'\n</script></body></html>';
  get('tideSize').textContent = '約 '+Math.round(new Blob([html]).size/1024)+' KB・外部通信なし';
  get('copyAll2').addEventListener('click', event => copyText(html,null,event.currentTarget));
  return () => html;
}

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
