'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createVenionStore, pickPlace, readDrives, listDrives } = require('../venionfs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'frx-venion-'));
const memory = (v = null) => ({ v, get() { return this.v; }, set(x) { this.v = x; } });
const rec = (path, id, text = id) => ({ path, id, text, createdAtMs: 1 });
const G = 1e9, home = 'C:\\Users\\x\\AppData\\Roaming\\frixion-desktop\\Venion';

(async () => {
  // which disk: a hard drive before an SSD, never USB, the one with the most space
  const list = readDrives('C:|4|17|50000000000\r\nD:|3|11|1500000000000\r\nE:|4|17|900000000000\r\nF:|3|7|4000000000000\r\nG:|3|11|200000000000\r\nnonsense\r\n');
  assert.deepStrictEqual(list.map(d => [d.drive, d.kind, d.usb]), [['C:', 'ssd', false], ['D:', 'hdd', false], ['E:', 'ssd', false], ['F:', 'hdd', true], ['G:', 'hdd', false]]);
  const p = pickPlace(list, home);
  assert.strictEqual(p.kind, 'hdd'); assert.strictEqual(p.drive, 'D:'); assert.ok(p.dir.startsWith('D:' + path.sep + 'Frixion Data' + path.sep + 'Venion'));
  assert.deepStrictEqual(pickPlace(list.filter(d => 'CE'.includes(d.drive[0])), home), { dir: home, kind: 'ssd', drive: 'C:' });            // only SSDs: the app's folder, never the empty E:
  assert.deepStrictEqual(pickPlace([{ drive: 'C:', kind: 'hdd', usb: false, free: 9 * G }, { drive: 'D:', kind: 'hdd', usb: false, free: 99 * G }], home).dir, home);   // the app is on a hard drive already
  assert.deepStrictEqual(pickPlace([{ drive: 'C:', kind: 'ssd', usb: false, free: 9 * G }, { drive: 'D:', kind: 'hdd', usb: false, free: 1e6 }], home).kind, 'ssd');       // a full one
  assert.deepStrictEqual(pickPlace([], '/home/x/Venion'), { dir: '/home/x/Venion', kind: null, drive: null });

  // saving and reading, two accounts apart
  const dir = path.join(tmp, 'own'), saved = memory(), none = async () => [];
  let s = createVenionStore({ home: dir, saved, drives: none });
  assert.deepStrictEqual(await s.where(), { kind: null, drive: null });
  assert.deepStrictEqual(await s.chat('Ann', 'dms/a/messages'), []);
  await s.put('Ann', [rec('dms/a/messages', '1'), rec('dms/a/messages', '2'), rec('dms/b/messages', '3', 'ü 😀 \n line')]);
  await s.put('Bob', [rec('dms/a/messages', '9')]);
  await s.put('Ann', [rec('dms/a/messages', '1', 'newer')]);
  assert.deepStrictEqual((await s.chat('Ann', 'dms/a/messages')).map(r => [r.id, r.text]), [['1', 'newer'], ['2', '2']]);
  assert.strictEqual((await s.chat('Ann', 'dms/b/messages'))[0].text, 'ü 😀 \n line');
  assert.strictEqual(await s.count('Ann'), 3); assert.strictEqual(await s.count('Bob'), 1); assert.strictEqual((await s.all('Ann')).length, 3);
  await s.del('Ann', 'dms/a/messages', '2'); await s.del('Ann', 'dms/none/messages', '2');
  assert.strictEqual(await s.count('Ann'), 2);
  await s.putPic('Ann', 'https://x/1.png', 'data:image/png;base64,AAAA');
  assert.strictEqual(await s.pic('Ann', 'https://x/1.png'), 'data:image/png;base64,AAAA'); assert.strictEqual(await s.pic('Bob', 'https://x/1.png'), null);
  assert.deepStrictEqual(await s.pics('Ann'), [['https://x/1.png', 'data:image/png;base64,AAAA']]);

  // after a restart, and with a line that a power cut left half written
  const accs = fs.readdirSync(dir), file = accs.flatMap(a => fs.readdirSync(path.join(dir, a)).map(f => path.join(dir, a, f))).find(f => f.endsWith('.log') && fs.readFileSync(f, 'utf8').includes('newer'));
  fs.appendFileSync(file, '\n{"r":{"path":"dms/a/messages","id":"7","te');
  s = createVenionStore({ home: dir, saved, drives: none });
  assert.strictEqual(await s.count('Ann'), 2);
  await s.put('Ann', [rec('dms/a/messages', '8')]);
  assert.deepStrictEqual((await s.chat('Ann', 'dms/a/messages')).map(r => r.id), ['1', '8']);

  // many writes at once stay whole; a file of mostly old versions is written anew
  await Promise.all(Array.from({ length: 300 }, (_, i) => s.put('Ann', [rec('busy', 'k' + (i % 20), 'v' + i)])));
  const busy = await s.chat('Ann', 'busy');
  assert.strictEqual(busy.length, 20); assert.ok(busy.every(r => Number(r.text.slice(1)) >= 280));
  assert.ok(fs.readdirSync(dir).flatMap(a => fs.readdirSync(path.join(dir, a)).map(f => path.join(dir, a, f))).filter(f => f.endsWith('.log')).every(f => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).length < 60));

  // nothing a page sends gets out of the folder, and nonsense is refused
  await s.put('../../evil', [rec('../../../evil', '../x')]); await s.putPic('..', '../../evil.png', 'data:image/png;base64,AA');
  assert.deepStrictEqual(fs.readdirSync(tmp), ['own']); assert.ok(fs.readdirSync(dir).every(a => /^[a-f0-9]{40}$/.test(a)));
  for (const f of [() => s.put('Ann', 'x'), () => s.put('Ann', [null]), () => s.put('Ann', [{ id: '1' }]), () => s.put('', [rec('a', '1')]), () => s.put('Ann', [rec('a', '1', 'x'.repeat(400000))]), () => s.putPic('Ann', 'u', 'file:///c'), () => s.chat('Ann', {})]) await assert.rejects(f());

  await s.purge('Ann');
  assert.strictEqual(await s.count('Ann'), 0); assert.deepStrictEqual(await s.pics('Ann'), []); assert.strictEqual(await s.count('Bob'), 1);

  // a hard drive: what was saved before moves there. While it's away the app's folder takes over, and once it's back everything is together again.
  const disk = path.join(tmp, 'disk'), hdd = memory({ dir: disk, kind: 'hdd', drive: 'D:' });
  await s.putPic('Bob', 'https://x/2.png', 'data:image/png;base64,BBBB');
  s = createVenionStore({ home: dir, saved: hdd, drives: none });
  assert.deepStrictEqual(await s.where(), { kind: 'hdd', drive: 'D:' });
  assert.strictEqual(await s.count('Bob'), 1); assert.strictEqual(await s.pic('Bob', 'https://x/2.png'), 'data:image/png;base64,BBBB');
  assert.deepStrictEqual(fs.readdirSync(dir), []);
  fs.renameSync(disk, disk + '-away'); fs.writeFileSync(disk, 'not a folder');
  s = createVenionStore({ home: dir, saved: hdd, drives: none });
  assert.strictEqual((await s.where()).kind, null); await s.put('Bob', [rec('dms/a/messages', '10')]); assert.strictEqual(await s.count('Bob'), 1);
  fs.unlinkSync(disk); fs.renameSync(disk + '-away', disk);
  s = createVenionStore({ home: dir, saved: hdd, drives: none });
  assert.strictEqual((await s.where()).kind, 'hdd'); assert.deepStrictEqual((await s.all('Bob')).map(r => r.id).sort(), ['10', '9']);

  // this computer itself (GitHub runs this on Windows too)
  const real = await listDrives();
  console.log('drives here:', JSON.stringify(real));
  if (process.platform === 'win32') {
    assert.ok(real.some(d => d.drive === 'C:'), 'Windows answers with its drives');
    const here = createVenionStore({ home: path.join(tmp, 'win'), saved: memory(), drives: async () => [{ drive: path.join(tmp, 'letter'), kind: 'hdd', usb: false, free: 9e12 }] });
    await here.put('Ann', [rec('a', '1')]); assert.strictEqual(await here.count('Ann'), 1); assert.strictEqual((await here.where()).kind, 'hdd');
    console.log(require('child_process').execFileSync('icacls.exe', [path.join(tmp, 'letter', 'Frixion Data', 'Venion', fs.readdirSync(path.join(tmp, 'letter', 'Frixion Data', 'Venion'))[0])], { encoding: 'utf8' }));
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('venionfs: all checks passed');
})().catch(e => { console.error(e); process.exit(1); });
