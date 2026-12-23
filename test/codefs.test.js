'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createCodeFs } = require('../codefs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'frx-codefs-'));
const inside = path.join(tmp, 'project');
const outside = path.join(tmp, 'secret.txt');
fs.mkdirSync(path.join(inside, 'src'), { recursive: true });
fs.mkdirSync(path.join(inside, 'node_modules', 'pkg'), { recursive: true });
fs.writeFileSync(path.join(inside, 'README.md'), '# Test\n', 'utf8');
fs.writeFileSync(path.join(inside, 'src', 'index.js'), 'console.log(1);\n', 'utf8');
fs.writeFileSync(path.join(inside, 'node_modules', 'pkg', 'x.js'), 'skip\n', 'utf8');
fs.writeFileSync(outside, 'TOP_SECRET', 'utf8');

const codeFs = createCodeFs({ dialog: null, fs, path });
const { folderId } = codeFs.registerFolderForTest(inside);

const files = codeFs.listFiles(folderId);
assert.deepStrictEqual(files, ['README.md', 'src/index.js']);

assert.strictEqual(codeFs.readFile(folderId, 'src/index.js').content, 'console.log(1);\n');

codeFs.writeFile(folderId, 'nested/hello.txt', 'world');
assert.strictEqual(codeFs.readFile(folderId, 'nested/hello.txt').content, 'world');

assert.throws(() => codeFs.readFile(folderId, '../secret.txt'));
assert.throws(() => codeFs.writeFile(folderId, '../evil.txt', 'x'));
assert.throws(() => codeFs.readFile(folderId, outside));
assert.throws(() => codeFs.writeFile(folderId, 'C:\\temp\\evil.txt', 'x'));

codeFs.deleteFile(folderId, 'nested/hello.txt');
assert.throws(() => codeFs.readFile(folderId, 'nested/hello.txt'));

// Shortcuts: one that leads out of the folder is refused, whether its target is there, was deleted or never existed.
let links = true;
try { fs.symlinkSync(outside, path.join(inside, 'out.txt')); } catch (e) { links = false; }   // Windows only allows this to administrators
if (links) {
  const nowhere = path.join(tmp, 'new.txt'), newDir = path.join(tmp, 'newdir');
  fs.symlinkSync(nowhere, path.join(inside, 'broken.txt'));
  fs.symlinkSync(newDir, path.join(inside, 'brokendir'));
  fs.symlinkSync(tmp, path.join(inside, 'up'));
  fs.symlinkSync(path.join(inside, 'src'), path.join(inside, 'lib'));
  fs.symlinkSync(inside, path.join(inside, 'src', 'round'));
  assert.throws(() => codeFs.readFile(folderId, 'out.txt'));
  for (const p of ['out.txt', 'broken.txt', 'brokendir/x.txt', 'brokendir/deep/x.txt', 'up/x.txt', 'up/newdir/x.txt', 'src/round/broken.txt']) {
    assert.throws(() => codeFs.writeFile(folderId, p, 'x'), undefined, p);
  }
  assert.throws(() => codeFs.deleteFile(folderId, 'out.txt'));
  assert.ok(!fs.existsSync(nowhere) && !fs.existsSync(newDir) && !fs.existsSync(path.join(tmp, 'x.txt')));
  assert.strictEqual(fs.readFileSync(outside, 'utf8'), 'TOP_SECRET');
  // one that stays inside still works, also for a new file in a new folder
  codeFs.writeFile(folderId, 'lib/more/a.txt', 'inside');
  assert.strictEqual(codeFs.readFile(folderId, 'src/more/a.txt').content, 'inside');
  assert.deepStrictEqual(codeFs.listFiles(folderId), ['lib/index.js', 'lib/more/a.txt', 'README.md', 'src/index.js', 'src/more/a.txt']);
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log('codefs.test.js: all checks passed');
