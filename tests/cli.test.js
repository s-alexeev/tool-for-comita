'use strict';
/* Командная строка: выбор версии XSD, состав папки выгрузки и коды возврата. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const C = require('../node-loader.js');
const { csv } = C.core;

const root = path.join(__dirname, '..');
const sample = name => path.join(root, 'samples', name);
const LEGAL2 = sample('legal_registered_users2_profile_info.csv');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'comita-cli-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

let n = 0;
const outDir = () => path.join(tmp, `out-${n++}`);
const cli = (...args) => spawnSync(process.execPath, [path.join(root, 'cli.js'), ...args], { cwd: tmp, encoding: 'utf8' });
const listing = dir => fs.readdirSync(dir).sort();
const write = (name, text) => { const file = path.join(tmp, name); fs.writeFileSync(file, text); return file; };
/** Что выгрузил бы браузер для того же файла и профиля. */
const browserFiles = (file, schemaVersion) => {
  const loaded = C.services.load.load(fs.readFileSync(file, 'utf8'), path.basename(file));
  return C.services.exporter.files(C.services.convert.convertAll(loaded, { schemaVersion }), { schemaVersion, loadIssues: loaded.issues });
};
const sameAsBrowser = (dir, file, schemaVersion) => {
  const expected = browserFiles(file, schemaVersion);
  assert.deepEqual(listing(dir), expected.map(f => f.name).sort());
  for (const f of expected) assert.equal(fs.readFileSync(path.join(dir, f.name), 'utf8'), f.text, f.name);
};

test('CLI: пустая, неизвестная или пропущенная версия XSD — код 2 до записи файлов', () => {
  for (const args of [['--schema', ''], ['--schema', 'v3'], ['--schema', 'V2'], ['--schema']]) {
    const out = outDir();
    const run = args.length === 1 ? cli('convert', LEGAL2, '--out', out, ...args) : cli('convert', LEGAL2, ...args, '--out', out);
    assert.equal(run.status, 2, `${args.join(' ')}: ${run.stderr}`);
    assert.match(run.stderr, /^Неизвестная версия XSD «[^»]*»\. Допустимо: v1, v2\n$/);
    assert.equal(run.stdout, '');
    assert.equal(fs.existsSync(out), false, `${args.join(' ')}: папка не создана`);
  }
});

test('CLI: v1 по умолчанию и явно — прежние имена и формат, код 0', () => {
  for (const args of [[], ['--schema', 'v1']]) {
    const out = outDir();
    const run = cli('convert', LEGAL2, '--out', out, ...args);
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(listing(out), ['LEGL_8a8675e8-e3fa-49b0-3005-067cad3d2c17.xml', 'отчёт.csv']);
    assert.equal(run.stdout, `${out}: клиентов — 1, прошли проверку — 1\n`);
    sameAsBrowser(out, LEGAL2, 'v1');
  }
});

test('CLI: v2 на образцах — суффикс _v2, отчёт с версией, содержимое как в браузере', () => {
  const out = outDir();
  const run = cli('convert', LEGAL2, '--schema', 'v2', '--out', out);
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(listing(out), ['LEGL_8a8675e8-e3fa-49b0-3005-067cad3d2c17_v2.xml', 'отчёт_v2.csv']);
  assert.equal(run.stdout, `${out} (XSD v2): клиентов — 1, готовы к импорту — 1, ошибок загрузки — 0\n`);
  assert.match(fs.readFileSync(path.join(out, 'LEGL_8a8675e8-e3fa-49b0-3005-067cad3d2c17_v2.xml'), 'utf8'), /<ОрганУправления>[\s\S]*<Представитель>[\s\S]*<Бенефициар>/);
  sameAsBrowser(out, LEGAL2, 'v2');
  for (const name of ['prsn_registered_users_profile_info.csv', 'busn_registered_users_profile_info.csv', 'legal_registered_users_profile_info.csv']) {
    const dir = outDir();
    assert.equal(cli('convert', sample(name), '--schema', 'v2', '--out', dir).status, 0, name);
    sameAsBrowser(dir, sample(name), 'v2');
  }
});

test('CLI: v2 с ошибками ролей — код 1, в папке только готовые XML и отчёт', () => {
  const file = C.services.generate.generate({ type: 'LEGL', count: 12, seed: 4, today: new Date(2026, 0, 15), faults: true });
  const input = write('faults.csv', file.text);
  const out = outDir();
  const run = cli('convert', input, '--schema', 'v2', '--out', out);
  assert.equal(run.status, 1);
  const ready = file.faults.filter(f => f.expect === 'warn').length;
  assert.ok(ready > 0 && ready < file.faults.length);
  assert.equal(run.stdout, `${out} (XSD v2): клиентов — 12, готовы к импорту — ${ready}, ошибок загрузки — 0\n`);
  assert.equal(listing(out).filter(f => f.endsWith('_v2.xml')).length, ready);
  sameAsBrowser(out, input, 'v2');
  const report = csv.parse(fs.readFileSync(path.join(out, 'отчёт_v2.csv'), 'utf8'));
  assert.equal(new Set(report.slice(1).filter(l => l[7] === 'нет, не включён в архив').map(l => l[5])).size, file.faults.length - ready);

  const v1 = outDir();
  assert.equal(cli('convert', input, '--out', v1).status, 0, 'тот же файл в v1 — роли не проверяются');
  assert.equal(listing(v1).length, 13);
});

test('CLI: v2 со сдвинутым заголовком или пропущенной строкой — код 1, отчёт с ошибкой загрузки', () => {
  const name = 'legal_registered_users_profile_info.csv';
  const table = csv.parse(fs.readFileSync(sample(name), 'utf8'));
  const shifted = write('shifted.csv', csv.stringify([table[0].map((h, i) => (i === 5 ? 'Сдвиг' : h)), ...table.slice(1)]));
  const out = outDir();
  const run = cli('convert', shifted, '--schema', 'v2', '--out', out);
  assert.equal(run.status, 1);
  assert.match(run.stdout, /^error: .*Сдвиг/m);
  assert.match(run.stdout, /клиентов — 0, готовы к импорту — 0, ошибок загрузки — 1\n$/);
  assert.deepEqual(listing(out), ['отчёт_v2.csv']);
  sameAsBrowser(out, shifted, 'v2');

  const partial = write('partial.csv', csv.stringify([table[0], table[1], table[2].slice(0, 10)]));
  const dir = outDir();
  const cut = cli('convert', partial, '--schema', 'v2', '--out', dir);
  assert.equal(cut.status, 1, 'пропущенная строка не даёт кода 0, хотя единственный XML готов');
  assert.match(cut.stdout, /клиентов — 1, готовы к импорту — 1, ошибок загрузки — 1\n$/);
  assert.equal(listing(dir).filter(f => f.endsWith('_v2.xml')).length, 1);
  assert.match(fs.readFileSync(path.join(dir, 'отчёт_v2.csv'), 'utf8'), /ошибка загрузки;[^\n]*строка 3/);
});
