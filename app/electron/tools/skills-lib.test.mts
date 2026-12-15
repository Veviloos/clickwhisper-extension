// Self-check: node --no-warnings electron/tools/skills-lib.test.mts
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  checkTree, expandCommand, findPluginRoots, findSkills, frontMatter, inside, listFiles, mcpServers, parseGithub, parseSlash, readPlugin, slug,
} from './skills-lib.ts';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-test-'));
const put = (rel: string, text: string) => { const f = path.join(tmp, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };

// Front matter, quoted and folded values
assert.deepEqual(frontMatter('---\nname: "PDF Tools"\ndescription: Read and\n  make PDFs\n---\nBody').meta, { name: 'PDF Tools', description: 'Read and make PDFs' });
assert.equal(frontMatter('no front matter').body, 'no front matter');
assert.equal(slug('PDF Tools!'), 'pdf-tools');

// Skills: found by SKILL.md with a description; one without a description is skipped
put('pkg/pdf/SKILL.md', '---\nname: PDF\ndescription: PDFs\n---\nUse pypdf.');
put('pkg/pdf/reference.md', 'ref');
put('pkg/nodesc/SKILL.md', '---\nname: x\n---\n');
const found = findSkills(path.join(tmp, 'pkg'));
assert.deepEqual(found.map((s) => s.name), ['pdf']);
assert.deepEqual(listFiles(found[0].dir).sort(), ['SKILL.md', 'reference.md']);

// Plugin layout: manifest, skills/, commands/, .mcp.json with ${CLAUDE_PLUGIN_ROOT}
put('repo/plugins/mk/.claude-plugin/plugin.json', JSON.stringify({ name: 'Marketing', description: 'Ads', version: '1.2.0' }));
put('repo/plugins/mk/skills/seo/SKILL.md', '---\nname: seo-audit\ndescription: Audit SEO\n---\n');
put('repo/plugins/mk/commands/brief.md', '---\ndescription: Write a brief\n---\nWrite a brief about $ARGUMENTS.');
put('repo/plugins/mk/.mcp.json', JSON.stringify({ mcpServers: { db: { command: '${CLAUDE_PLUGIN_ROOT}/bin/db', args: ['--root', '${CLAUDE_PLUGIN_ROOT}'], env: { K: 'v' } }, web: { type: 'http', url: 'https://x.example/mcp' }, bad: { url: 'file:///etc' } } }));
const roots = findPluginRoots(path.join(tmp, 'repo'));
assert.equal(roots.length, 1);
const p = readPlugin(roots[0]);
assert.equal(p.name, 'marketing');
assert.equal(p.version, '1.2.0');
assert.deepEqual(p.skills.map((s) => s.name), ['seo-audit']);
assert.deepEqual(p.commands.map((c) => [c.name, c.description]), [['brief', 'Write a brief']]);
assert.deepEqual(Object.keys(p.servers).sort(), ['db', 'web']);
assert.equal(p.servers.db.command, `${roots[0]}/bin/db`);
assert.deepEqual(p.servers.db.args, ['--root', roots[0]]);
assert.equal(mcpServers({ x: { command: 'npx', args: ['a'] } }, '/r').x.command, 'npx');

// A bare folder of skills reads as a plugin with those skills
assert.deepEqual(readPlugin(path.join(tmp, 'pkg'), 'mine').skills.map((s) => s.name), ['pdf']);
assert.equal(readPlugin(path.join(tmp, 'pkg'), 'mine').name, 'mine');

// Commands
assert.equal(expandCommand('---\ndescription: d\n---\nWrite about $ARGUMENTS now.', 'cats'), 'Write about cats now.');
assert.equal(expandCommand('Compare $1 and $2.', 'a b'), 'Compare a and b.');
assert.equal(expandCommand('Summarize.', 'this text'), 'Summarize.\n\nthis text');
assert.deepEqual(parseSlash('/brief  new shoes'), ['brief', 'new shoes']);
assert.deepEqual(parseSlash('/marketing:seo-audit'), ['marketing:seo-audit', '']);
assert.equal(parseSlash('hello /brief'), null);
assert.equal(parseSlash('/'), null);

// GitHub addresses
assert.deepEqual(parseGithub('anthropics/skills'), { owner: 'anthropics', repo: 'skills', ref: undefined, sub: undefined });
assert.deepEqual(parseGithub('https://github.com/a/b/tree/main/plugins/x/'), { owner: 'a', repo: 'b', ref: 'main', sub: 'plugins/x' });
assert.equal(parseGithub('https://github.com/a/b.git')?.repo, 'b');
assert.equal(parseGithub('a/b/tree/main/../../etc'), null);
assert.equal(parseGithub('not a repo'), null);

// Paths stay inside; links and big packages are refused
assert.equal(inside(found[0].dir, '../nodesc/SKILL.md'), null);
assert.equal(inside(found[0].dir, 'reference.md'), path.join(found[0].dir, 'reference.md'));
fs.symlinkSync('/etc/hosts', path.join(found[0].dir, 'hosts'));
assert.equal(inside(found[0].dir, 'hosts'), null);
assert.throws(() => checkTree(path.join(tmp, 'pkg')), /link/);
fs.rmSync(path.join(found[0].dir, 'hosts'));
assert.doesNotThrow(() => checkTree(path.join(tmp, 'pkg')));
put('big/a.bin', 'x'.repeat(2000));
assert.throws(() => checkTree(path.join(tmp, 'big'), 1000), /too big/);

fs.rmSync(tmp, { recursive: true, force: true });
console.log('skills-lib: all checks passed');
