// Rebuild the classic script used on GitHub Pages and inside the offline HTML.
// A fresh closure per canvas isolates upstream's module-scoped empty WebGL VAO.
import {readFileSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {dirname, join, posix} from 'node:path';
import {fileURLToPath} from 'node:url';
const root = dirname(fileURLToPath(import.meta.url));
const files = ['gl','math','weather','sky/atmosphere','sky/sky','fx/ripples','ocean/foam','ocean/ocean','ocean/probe','ocean/water'];
const license = readFileSync(join(root, 'LICENSE'),'utf8');
const sourceHash = createHash('sha256').update(license);
const display = {'ocean/water':['VS','FS'],'ocean/ocean':['SPECTRUM_FS','EVOLVE_FS','FFT_FS','ASSEMBLE_FS'],'ocean/probe':['PROBE_FS'],'gl':['HEADER']};
const bundled = files.map(name => {
  const raw = readFileSync(join(root,'src',name+'.js'),'utf8');
  sourceHash.update(raw);
  const names = [...raw.matchAll(/^export (?:const|function|class) (\w+)/gm)].map(match=>match[1]);
  const body = raw.replace(/^import (\{[^}]+\}) from '([^']+)';/gm, (_,bindings,source)=>{
    const target = posix.join(posix.dirname(name),source).replace(/\.js$/,'');
    if (!files.slice(0,files.indexOf(name)).includes(target)) throw Error('Unexpected dependency: '+source);
    return 'const '+bindings+' = modules['+JSON.stringify(target)+'];';
  }).replace(/^export /gm,'');
  return 'modules['+JSON.stringify(name)+'] = (() => {\n'+body+'\nreturn { '+names.concat(display[name]||[]).join(', ')+' };\n})();';
});
// Pinned directly from Leonxlnx/open-water@3d1adaa, in the file order above.
assert.equal(sourceHash.digest('hex'), '6559b801c9f9d08a734521f58669c46e9de6ab89ee9d0d192e99c9817536018e', 'Open Water source or license differs from upstream');
const script = 'function openWaterModules() {\n/*\n'+license.trim()+'\n*/\nconst modules = {};\n'+bundled.join('\n')+'\nreturn modules;\n}\n';
const output = join(root, 'runtime.js');
if (process.argv.includes('--check')) assert.ok(readFileSync(output, 'utf8') === script, 'Rebuild runtime.js with node build.mjs');
else writeFileSync(output, script);
