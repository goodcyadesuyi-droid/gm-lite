import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const scripts = [...html.matchAll(/<script(?:\\s+type=["']module["'])?>([\\s\\S]*?)<\\/script>/gi)];
if (!scripts.length) throw new Error('No inline scripts found in index.html');
for (let i = 0; i < scripts.length; i += 1) {
  new vm.Script(scripts[i][1], { filename: `index.html:inline-script-${i + 1}.js` });
}
console.log(`Checked ${scripts.length} inline JavaScript blocks in index.html.`);
