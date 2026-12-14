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

/* ---------- Исправления по ревью: разбор параметров, папка результатов, коды возврата ---------- */

/** Запуск в отдельной рабочей папке: видно, что ошибка параметров ничего не создала (даже папку по умолчанию xml). */
const cliIn = (cwd, ...args) => spawnSync(process.execPath, [path.join(root, 'cli.js'), ...args], { cwd, encoding: 'utf8' });
const freshCwd = () => { const dir = path.join(tmp, `cwd-${n++}`); fs.mkdirSync(dir); return dir; };
const V2_FILES = ['LEGL_8a8675e8-e3fa-49b0-3005-067cad3d2c17_v2.xml', 'отчёт_v2.csv'];

test('CLI: формы --schema=v2 и --out=папка равноценны раздельным', () => {
  const out = outDir();
  const run = cli('convert', `--schema=v2`, LEGAL2, `--out=${out}`);
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(listing(out), V2_FILES);
  sameAsBrowser(out, LEGAL2, 'v2');
});

test('CLI: неизвестный, повторный или пустой параметр, лишний или отсутствующий файл — код 2, ничего не создаётся', () => {
  const missing = path.join(tmp, 'нет-такого.csv');
  const cases = [
    [['--shema', 'v2'], /^Неизвестный параметр «--shema»/],
    [['-s', 'v2'], /^Неизвестный параметр «-s»/],
    [['--schema=v2', '--schema', 'v1'], /^Параметр --schema указан дважды/],
    [['--out', 'a', '--out=b'], /^Параметр --out указан дважды/],
    [['--out'], /^Не указана папка для --out/],
    [['--out='], /^Не указана папка для --out/],
    [['--out', ''], /^Не указана папка для --out/],
    [['--out', '--schema', 'v2'], /^Не указана папка для --out/],
    [[LEGAL2], /^Указано несколько входных файлов/],
    [['--schema=v3'], /^Неизвестная версия XSD «v3»/],
  ];
  for (const [args, message] of cases) {
    const cwd = freshCwd();
    const run = cliIn(cwd, 'convert', LEGAL2, ...args);
    assert.equal(run.status, 2, `${args.join(' ')}: ${run.stderr}`);
    assert.match(run.stderr, message, args.join(' '));
    assert.equal(run.stdout, '');
    assert.deepEqual(listing(cwd), [], `${args.join(' ')}: ничего не создано`);
  }
  for (const [args, message] of [[[], /^Не указан входной файл csv/], [[missing], /^Не удалось прочитать файл «.*нет-такого\.csv»: файл не найден\n$/]]) {
    const cwd = freshCwd();
    const run = cliIn(cwd, 'convert', ...args);
    assert.equal(run.status, 2, run.stderr);
    assert.match(run.stderr, message);
    assert.deepEqual(listing(cwd), []);
  }
});

test('CLI: --out указывает на файл — код 2, файл не тронут; путь через файл — ошибка записи, код 1', () => {
  const file = write('занят.txt', 'не трогать');
  const run = cli('convert', LEGAL2, '--out', file);
  assert.equal(run.status, 2);
  assert.match(run.stderr, /— файл, а не папка/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'не трогать');

  const through = cli('convert', LEGAL2, '--out', path.join(file, 'вложенная'));
  assert.equal(through.status, 1);
  assert.match(through.stderr, /^Не удалось записать результаты/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'не трогать');
});

test('CLI: непустая папка не перезаписывается — результаты в папка-2, папка-3; пустая используется как есть', () => {
  const out = outDir();
  assert.equal(cli('convert', LEGAL2, '--schema', 'v2', '--out', out).status, 0);
  const report = path.join(out, 'отчёт_v2.csv');
  fs.writeFileSync(report, 'старый отчёт');

  const second = cli('convert', LEGAL2, '--schema', 'v2', '--out', out);
  assert.equal(second.status, 0, second.stderr);
  assert.match(second.stdout, new RegExp(`^Папка «${out.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')}» не пуста — результаты записаны в «.*${path.basename(out)}-2»\n`));
  assert.match(second.stdout, new RegExp(`${path.basename(out)}-2 \\(XSD v2\\): клиентов — 1`));
  assert.equal(fs.readFileSync(report, 'utf8'), 'старый отчёт', 'прежние файлы не тронуты');
  assert.deepEqual(listing(out), V2_FILES);
  sameAsBrowser(`${out}-2`, LEGAL2, 'v2');

  // Свободна следующая: папка-2 занята, слеш в конце пути не мешает.
  assert.equal(cli('convert', LEGAL2, '--schema', 'v2', '--out', `${out}${path.sep}`).status, 0);
  sameAsBrowser(`${out}-3`, LEGAL2, 'v2');

  // Посторонний файл — папка тоже непустая.
  const foreign = outDir();
  fs.mkdirSync(foreign);
  fs.writeFileSync(path.join(foreign, 'заметки.txt'), 'моё');
  assert.equal(cli('convert', LEGAL2, '--out', foreign).status, 0);
  assert.deepEqual(listing(foreign), ['заметки.txt']);
  assert.deepEqual(listing(`${foreign}-2`), ['LEGL_8a8675e8-e3fa-49b0-3005-067cad3d2c17.xml', 'отчёт.csv']);

  // Пустая существующая папка — без смены имени и без сообщения.
  const empty = outDir();
  fs.mkdirSync(empty);
  const run = cli('convert', LEGAL2, '--out', empty);
  assert.equal(run.status, 0);
  assert.doesNotMatch(run.stdout, /не пуста/);
  assert.deepEqual(listing(empty), ['LEGL_8a8675e8-e3fa-49b0-3005-067cad3d2c17.xml', 'отчёт.csv']);
  assert.equal(fs.existsSync(`${empty}-2`), false);

  // «.» в непустой рабочей папке — соседняя «папка-2», а не «.-2».
  const cwd = freshCwd();
  fs.writeFileSync(path.join(cwd, 'было.txt'), '');
  const dot = cliIn(cwd, 'convert', LEGAL2, '--out', '.');
  assert.equal(dot.status, 0, dot.stderr);
  assert.deepEqual(listing(cwd), ['было.txt']);
  assert.deepEqual(listing(`${cwd}-2`), ['LEGL_8a8675e8-e3fa-49b0-3005-067cad3d2c17.xml', 'отчёт.csv']);
});

test('CLI v1: пропущенная строка или ошибка ширины — код 1, прочие клиенты выгружены', () => {
  const table = csv.parse(fs.readFileSync(sample('legal_registered_users_profile_info.csv'), 'utf8'));
  const input = write('wide.csv', csv.stringify([table[0], table[1], [...table[2], 'лишнее']]));
  const out = outDir();
  const run = cli('convert', input, '--out', out);
  assert.equal(run.status, 1);
  assert.match(run.stdout, /^error: .*строка 3: \d+ ячеек, а в заголовке \d+ \(лишних 1\)/m);
  assert.match(run.stdout, /клиентов — 1, прошли проверку — 1\n$/);
  assert.equal(listing(out).filter(f => f.endsWith('.xml')).length, 1);
  sameAsBrowser(out, input, 'v1');
});

test('CLI: одинаковые идентификаторы в файле — разные XML с номером строки, предупреждение в отчёте', () => {
  const table = csv.parse(fs.readFileSync(LEGAL2, 'utf8'));
  const input = write('dupes.csv', csv.stringify([table[0], table[1], table[1]]));
  const out = outDir();
  const run = cli('convert', input, '--schema', 'v2', '--out', out);
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(listing(out), ['LEGL_8a8675e8-e3fa-49b0-3005-067cad3d2c17__r2_v2.xml', 'LEGL_8a8675e8-e3fa-49b0-3005-067cad3d2c17__r3_v2.xml', 'отчёт_v2.csv']);
  assert.match(fs.readFileSync(path.join(out, 'отчёт_v2.csv'), 'utf8'), /совпадает с другими клиентами партии \(строка 3\)/);
  sameAsBrowser(out, input, 'v2');
});
