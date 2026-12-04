// Jailed folder adapter for Sapphire Code in Frixion Desktop: only lets the verified Frixion window access folders
// the user explicitly chose with the native OS folder dialog.
'use strict';
const crypto = require('crypto');

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', '.next', '.cache']);
const MAX_FILES = 400;
const MAX_BYTES = 512 * 1024;

function createCodeFs({ dialog, fs, path }) {
  const roots = new Map();

  function getRoot(folderId) {
    const id = String(folderId || '').trim();
    const root = roots.get(id);
    if (!root) throw new Error('Folder access expired or invalid. Pick the folder again.');
    return root;
  }

  function assertInside(rootReal, candidateReal) {
    const rel = path.relative(rootReal, candidateReal);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new Error('Path escapes the selected workspace folder.');
    }
  }

  function safeResolve(folderId, relPath, forWrite = false) {
    const rootReal = getRoot(folderId);
    const raw = String(relPath || '').trim();
    if (!raw || raw.includes('\0')) throw new Error('Invalid relative file path.');
    const norm = raw.replace(/\\/g, '/').replace(/^\.\//, '');
    if (!norm || norm.startsWith('/') || /^[A-Za-z]:/.test(norm) || path.isAbsolute(raw)) {
      throw new Error('Absolute paths are not allowed.');
    }
    const segs = norm.split('/');
    if (segs.some(s => !s || s === '.' || s === '..')) {
      throw new Error('Invalid path segment.');
    }
    const abs = path.resolve(rootReal, ...segs);
    assertInside(rootReal, abs);

    if (fs.existsSync(abs)) {
      const real = fs.realpathSync(abs);
      assertInside(rootReal, real);
      return { rootReal, abs: real, rel: segs.join('/') };
    }
    if (!forWrite) throw new Error(`File not found: ${norm}`);

    // Walk up until an existing parent is found and verify it is inside rootReal (blocks symlink escapes on new subdirs)
    let probe = path.dirname(abs);
    while (!fs.existsSync(probe)) {
      const parent = path.dirname(probe);
      if (parent === probe) break;
      probe = parent;
    }
    const probeReal = fs.realpathSync(probe);
    assertInside(rootReal, probeReal);
    return { rootReal, abs, rel: segs.join('/') };
  }

  async function pickFolder(parentWin) {
    if (!dialog || typeof dialog.showOpenDialog !== 'function') {
      throw new Error('Native folder picker is unavailable.');
    }
    const res = await dialog.showOpenDialog(parentWin || undefined, {
      title: 'Choose Project Folder for Sapphire Code',
      properties: ['openDirectory'],
    });
    if (!res || res.canceled || !Array.isArray(res.filePaths) || !res.filePaths[0]) {
      return { ok: false, canceled: true };
    }
    const chosen = fs.realpathSync(res.filePaths[0]);
    const folderId = crypto.randomBytes(12).toString('hex');
    roots.set(folderId, chosen);
    return { ok: true, folderId, name: path.basename(chosen) || chosen };
  }

  function registerFolderForTest(dirPath) {
    const real = fs.realpathSync(dirPath);
    const folderId = crypto.randomBytes(8).toString('hex');
    roots.set(folderId, real);
    return { ok: true, folderId, name: path.basename(real) || real };
  }

  function listFiles(folderId) {
    const rootReal = getRoot(folderId);
    const out = [];
    const walk = (dir, prefix) => {
      if (out.length >= MAX_FILES) return;
      let entries;
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const ent of entries) {
        if (out.length >= MAX_FILES) break;
        if (SKIP_DIRS.has(ent.name)) continue;
        const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
        const full = path.join(dir, ent.name);
        let real;
        try { real = fs.realpathSync(full); } catch (_) { continue; }
        try { assertInside(rootReal, real); } catch (_) { continue; }
        let st;
        try { st = fs.statSync(real); } catch (_) { continue; }
        if (st.isDirectory()) walk(real, rel);
        else if (st.isFile()) out.push(rel);
      }
    };
    walk(rootReal, '');
    return out;
  }

  function readFile(folderId, relPath) {
    const { abs, rel } = safeResolve(folderId, relPath, false);
    const st = fs.statSync(abs);
    if (!st.isFile()) throw new Error(`Not a file: ${rel}`);
    if (st.size > MAX_BYTES) throw new Error(`File too large to read in Code mode (>512KB): ${rel}`);
    return { path: rel, content: fs.readFileSync(abs, 'utf8') };
  }

  function writeFile(folderId, relPath, content) {
    const txt = String(content == null ? '' : content);
    if (Buffer.byteLength(txt, 'utf8') > MAX_BYTES) throw new Error('File exceeds 512KB limit.');
    const { abs, rel } = safeResolve(folderId, relPath, true);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, txt, 'utf8');
    return { ok: true, path: rel };
  }

  function deleteFile(folderId, relPath) {
    const { rootReal, abs, rel } = safeResolve(folderId, relPath, true);
    if (fs.existsSync(abs)) {
      const real = fs.realpathSync(abs);
      assertInside(rootReal, real);
      fs.unlinkSync(real);
    }
    return { ok: true, path: rel, deleted: true };
  }

  return { pickFolder, registerFolderForTest, listFiles, readFile, writeFile, deleteFile };
}

module.exports = { createCodeFs };
