// Venion's log on this computer (2.5.7): the deleted messages Frixion's Venion plugin keeps, as files. On a hard drive if the
// computer has one, else in the app's own folder on the SSD. The website asks for it through window.frixionDesktop.venion with
// the same questions its browser version answers from IndexedDB (venionBrowserDisk in Frixion's script.js).
//   <folder>/<account>/<chat>.log     one line per message { r: record }, or { x: id } for one that was taken out. Lines are only
//                                     ever added, so a power cut can't damage more than the last one.
//   <folder>/<account>/pics/<url>     { u: url, d: data URL }
// The names are hashes: nothing the website sends ends up in a path.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const fsp = fs.promises;

const MAX = { recs: 20000, rec: 300 * 1024, pic: 12 * 1024 * 1024, keepFree: 300 * 1024 * 1024 };
const LOOK_AGAIN = 7 * 86400000;   // without a hard drive: how often it looks whether there is one now
const nameOf = s => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 40);
const text = (v, max) => { if (typeof v !== 'string' || !v || v.length > max) throw new Error('Venion: not a valid name.'); return v; };
const powershell = script => new Promise(ok => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 20000, windowsHide: true, maxBuffer: 1024 * 1024 }, (err, out) => ok(err ? '' : String(out))));

// Windows: each drive letter with the kind of disk it's on (3 = hard drive, 4 = SSD), how it's connected (7 = USB) and its free space
const DRIVES = "$ErrorActionPreference='Stop'; $m=@{}; Get-CimInstance -Namespace root/Microsoft/Windows/Storage -ClassName MSFT_PhysicalDisk | ForEach-Object { $m[[string]$_.DeviceId]=$_ }; "
  + "Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object { $l=$_; $p=Get-CimAssociatedInstance -InputObject $l -ResultClassName Win32_DiskPartition | Select-Object -First 1; "
  + "if ($p) { $k=$m[[string]$p.DiskIndex]; if ($k) { '{0}|{1}|{2}|{3}' -f $l.DeviceID,[int]$k.MediaType,[int]$k.BusType,[uint64]$l.FreeSpace } } }";
function readDrives(out) {
  return String(out).split(/\r?\n/).map(l => /^([A-Z]:)\|(\d+)\|(\d+)\|(\d+)$/.exec(l.trim())).filter(Boolean)
    .map(m => ({ drive: m[1], kind: m[2] === '3' ? 'hdd' : m[2] === '4' ? 'ssd' : null, usb: m[3] === '7', free: Number(m[4]) }));
}
const listDrives = async () => (process.platform === 'win32' ? readDrives(await powershell(DRIVES)) : []);
// Where the log goes: { dir, kind, drive }. home is the app's own folder.
function pickPlace(drives, home) {
  const own = /^([A-Za-z]:)/.exec(home), at = own && drives.find(d => d.drive === own[1].toUpperCase());
  const inside = { dir: home, kind: at ? at.kind : null, drive: at ? at.drive : null };
  if (at && at.kind === 'hdd') return inside;
  const hdd = drives.filter(d => d.kind === 'hdd' && !d.usb && d.free > 2 * MAX.keepFree).sort((a, b) => b.free - a.free)[0];
  return hdd ? { dir: path.join(hdd.drive + path.sep, 'Frixion Data', 'Venion', nameOf(home).slice(0, 8)), kind: 'hdd', drive: hdd.drive } : inside;   // (a folder for each person who uses the computer)
}

// saved: { get(), set(place) } keeps the choice between starts. drives is replaced in the tests.
function createVenionStore({ home, saved, drives = listDrives }) {
  let started = null, line = Promise.resolve(), checked = 0;
  const inLine = f => { const p = line.then(f, f); line = p.catch(() => {}); return p; };   // (one after another, so two writes can't mix)

  async function usable(dir) {
    try {
      await fsp.mkdir(dir, { recursive: true });
      const probe = path.join(dir, '.test'); await fsp.writeFile(probe, 'ok'); await fsp.unlink(probe);
      return true;
    } catch (e) { return false; }
  }
  // (a hard drive's folders can be read by everybody who uses the computer, the app's own folder can't: so only this person may)
  const onlyMine = dir => new Promise(ok => {
    const who = process.env.USERNAME ? (process.env.USERDOMAIN ? process.env.USERDOMAIN + '\\' : '') + process.env.USERNAME : null;
    if (process.platform !== 'win32' || !who) return ok();
    execFile('icacls.exe', [dir, '/inheritance:r', '/grant:r', who + ':(OI)(CI)F', '*S-1-5-18:(OI)(CI)F', '*S-1-5-32-544:(OI)(CI)F'], { timeout: 10000, windowsHide: true }, () => ok());
  });
  async function find() {
    const was = saved.get() || null, here = { dir: home, kind: null, drive: null };
    const disk = was && (was.kind === 'hdd' ? was : was.away);   // (away: a hard drive that wasn't there the last time)
    if (disk && typeof disk.dir === 'string' && await usable(disk.dir)) { if (disk !== was) saved.set(disk); return disk; }
    if (was && was.dir === home && Date.now() - (was.at || 0) < LOOK_AGAIN && await usable(home)) return was;
    let place = pickPlace(await drives().catch(() => []), home);
    if (place.dir !== home) {
      const fresh = !fs.existsSync(place.dir);
      if (await usable(place.dir)) { if (fresh) { await onlyMine(place.dir); if (!(await usable(place.dir))) place = here; } } else place = { ...here, drive: null };
    }
    if (place.dir === home && !(await usable(home))) throw new Error('Venion: no place to save.');
    saved.set({ ...place, at: Date.now(), ...(disk && place.dir === home && disk.dir !== home ? { away: { dir: disk.dir, kind: disk.kind, drive: disk.drive } } : {}) });
    return place;
  }
  const start = () => started || (started = find().then(async place => {
    if (place.dir !== home) await moveIn(home, place.dir).catch(e => console.warn('Venion: moving to the hard drive', e));   // (what was saved before there was one, or while it was away)
    return place;
  }).catch(e => { started = null; throw e; }));

  const folder = (place, acc) => path.join(place.dir, nameOf(text(acc, 200)));
  const fileOf = (place, acc, chat) => path.join(folder(place, acc), nameOf(text(chat, 600)) + '.log');
  const picOf = (place, acc, url) => path.join(folder(place, acc), 'pics', nameOf(text(url, 4000)));
  const readText = f => fsp.readFile(f, 'utf8').catch(e => { if (e.code === 'ENOENT') return ''; throw e; });
  const names = d => fsp.readdir(d).catch(e => { if (e.code === 'ENOENT') return []; throw e; });
  function parse(raw) {
    const m = new Map(); let lines = 0;
    for (const l of raw.split('\n')) {
      if (!l) continue;
      lines++;
      let o; try { o = JSON.parse(l); } catch (e) { continue; }   // (cut off in the middle by a power cut)
      if (o && o.r && o.r.id) m.set(o.r.id, o.r); else if (o && o.x) m.delete(o.x);
    }
    return { m, lines };
  }
  async function room(place) {
    if (Date.now() - checked < 30000) return;
    let s = null; try { s = await fsp.statfs(place.dir); } catch (e) {}
    if (s && s.bavail * s.bsize < MAX.keepFree) throw new Error('Venion: the disk is full.');
    checked = Date.now();
  }
  async function add(file, lines) {      // (it counts as saved once it's on the disk itself)
    await fsp.mkdir(path.dirname(file), { recursive: true });
    const h = await fsp.open(file, 'a');
    try { await h.writeFile('\n' + lines.join('\n') + '\n'); await h.sync(); } finally { await h.close(); }
  }
  async function replace(file, data) {   // whole, or not at all
    await fsp.mkdir(path.dirname(file), { recursive: true });
    const tmp = file + '.new', h = await fsp.open(tmp, 'w');
    try { await h.writeFile(data); await h.sync(); } finally { await h.close(); }
    await fsp.rename(tmp, file);
  }
  async function load(file) {
    const { m, lines } = parse(await readText(file));
    if (lines > 200 && lines > m.size * 2) await replace(file, [...m.values()].map(r => JSON.stringify({ r })).join('\n') + '\n').catch(() => {});   // (mostly old versions of the same messages: written anew)
    return m;
  }
  async function moveIn(from, to) {
    for (const acc of await names(from)) {
      if (!/^[a-f0-9]{40}$/.test(acc)) continue;
      const a = path.join(from, acc), b = path.join(to, acc);
      for (const f of await names(a)) if (f.endsWith('.log')) {
        const have = await load(path.join(b, f)), more = [...(await load(path.join(a, f))).values()].filter(r => !have.has(r.id));
        if (more.length) await add(path.join(b, f), more.map(r => JSON.stringify({ r })));
      }
      for (const f of await names(path.join(a, 'pics'))) if (/^[a-f0-9]{40}$/.test(f) && !fs.existsSync(path.join(b, 'pics', f))) { await fsp.mkdir(path.join(b, 'pics'), { recursive: true }); await fsp.copyFile(path.join(a, 'pics', f), path.join(b, 'pics', f)); }
      await fsp.rm(a, { recursive: true, force: true });
    }
  }
  const each = async (place, acc, f) => { const d = folder(place, acc); for (const n of await names(d)) if (n.endsWith('.log')) f(await load(path.join(d, n))); };
  const job = f => async (...args) => { const place = await start(); return inLine(() => f(place, ...args)); };

  return {
    where: async () => { const p = await start(); return { kind: p.kind, drive: p.drive }; },
    chat: job(async (p, acc, chat) => [...(await load(fileOf(p, acc, chat))).values()]),
    all: job(async (p, acc) => { const out = []; await each(p, acc, m => { for (const r of m.values()) out.push(r); }); return out; }),
    count: job(async (p, acc) => { let n = 0; await each(p, acc, m => { n += m.size; }); return n; }),
    put: job(async (p, acc, recs) => {
      if (!Array.isArray(recs) || recs.length > MAX.recs) throw new Error('Venion: too much at once.');
      const files = new Map();
      for (const r of recs) {
        if (!r || typeof r !== 'object') throw new Error('Venion: not a message.');
        text(r.id, 200);
        const f = fileOf(p, acc, r.path), l = JSON.stringify({ r });
        if (l.length > MAX.rec) throw new Error('Venion: a message is too big.');
        if (files.has(f)) files.get(f).push(l); else files.set(f, [l]);
      }
      await room(p);
      for (const [f, lines] of files) await add(f, lines);
    }),
    del: job(async (p, acc, chat, id) => { const f = fileOf(p, acc, chat); text(id, 200); if (fs.existsSync(f)) await add(f, [JSON.stringify({ x: id })]); }),
    pic: job(async (p, acc, url) => { try { const o = JSON.parse(await readText(picOf(p, acc, url))); return o && typeof o.d === 'string' ? o.d : null; } catch (e) { return null; } }),
    putPic: job(async (p, acc, url, data) => {
      if (typeof data !== 'string' || !data.startsWith('data:') || data.length > MAX.pic) throw new Error('Venion: not a picture.');
      await room(p); await replace(picOf(p, acc, url), JSON.stringify({ u: url, d: data }));
    }),
    pics: job(async (p, acc) => { const d = path.join(folder(p, acc), 'pics'), out = []; for (const f of await names(d)) try { const o = JSON.parse(await readText(path.join(d, f))); out.push([o.u, o.d]); } catch (e) {} return out; }),
    purge: job(async (p, acc) => { await fsp.rm(folder(p, acc), { recursive: true, force: true }); }),
  };
}
module.exports = { createVenionStore, pickPlace, readDrives, listDrives };
