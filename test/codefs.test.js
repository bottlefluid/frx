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

fs.rmSync(tmp, { recursive: true, force: true });
console.log('codefs.test.js: all checks passed');
