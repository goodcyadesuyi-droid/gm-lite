import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const scripts = [...html.matchAll(/<script(\s+type=["']module["'])?>([\s\S]*?)<\/script>/gi)];
if (!scripts.length) throw new Error('No inline scripts found in index.html');
const dir = mkdtempSync(join(tmpdir(), 'gm-lite-check-'));
try {
  for (let i = 0; i < scripts.length; i += 1) {
    const isModule = Boolean(scripts[i][1]);
    const file = join(dir, 'inline-' + (i + 1) + '.' + (isModule ? 'mjs' : 'js'));
    writeFileSync(file, scripts[i][2]);
    const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    if (result.status !== 0) throw new Error(result.stderr || result.stdout || ('Syntax check failed for script ' + (i + 1)));
  }
  console.log('Checked ' + scripts.length + ' inline JavaScript blocks in index.html.');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
