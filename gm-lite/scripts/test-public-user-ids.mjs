import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const migration = readFileSync(new URL('../migrations/003_public_user_ids.sql', import.meta.url), 'utf8');
const api = readFileSync(new URL('../api/social/[...path].js', import.meta.url), 'utf8');
const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

assert.match(migration, /CREATE TABLE IF NOT EXISTS gm_public_user_ids/);
assert.match(migration, /user_id TEXT PRIMARY KEY REFERENCES users\(id\)/);
assert.match(migration, /public_id TEXT NOT NULL UNIQUE/);
assert.match(migration, /GML-\[0-9\]\{9\}/);
assert.match(migration, /FOR account IN SELECT id FROM users LOOP/);
assert.match(migration, /ON CONFLICT DO NOTHING/);

assert.match(api, /import \{ randomInt \} from 'node:crypto'/);
assert.match(api, /randomInt\(0, 1_000_000_000\)/);
assert.match(api, /ON CONFLICT DO NOTHING RETURNING public_id/);
assert.match(api, /SELECT public_id FROM gm_public_user_ids WHERE user_id=\$1/);
assert.match(api, /ids\.public_id AS public_user_id/);
assert.match(api, /JOIN gm_public_user_ids ids ON ids\.user_id=p\.user_id/);

assert.match(app, /\$\('profileUserId'\)/);
assert.match(html, /id="profileUserId"/);
assert.match(app, /G\.M LITE ID · /);
assert.match(html, /class="profile-user-id" id="profileUserId"/);

console.log('Public account ID checks passed.');
