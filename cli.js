#!/usr/bin/env node
/* Командная строка: те же сервисы, что и в браузере.
     node cli.js generate PRSN 100 [--seed 1] [--dirty] [--out файл.csv]
     node cli.js convert файл.csv [--schema v1|v2] [--out папка]
   convert: ошибка параметров или входного файла — код 2 без записи; непустая папка --out не перезаписывается. */
'use strict';
const fs = require('fs');
const path = require('path');
const C = require('./node-loader.js');

const [command, ...rest] = process.argv.slice(2);
const flag = name => { const i = rest.indexOf(`--${name}`); return i < 0 ? undefined : rest[i + 1] ?? true; };

/**
 * Параметры convert: ровно один файл, --schema и --out в формах «--key значение» и «--key=значение».
 * Неизвестный ключ, повтор, пропущенное или пустое значение — ошибка (без подмены на значение по умолчанию).
 */
function convertArgs(list) {
  const known = ['schema', 'out'];
  const args = {}, inputs = [];
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    if (!a.startsWith('-') || a === '-') { inputs.push(a); continue; }
    const eq = a.indexOf('=');
    const key = a.startsWith('--') ? a.slice(2, eq < 0 ? undefined : eq) : '';
    if (!known.includes(key)) throw new Error(`Неизвестный параметр «${a}». Допустимо: --schema v1|v2, --out папка`);
    if (key in args) throw new Error(`Параметр --${key} указан дважды`);
    let value = eq < 0 ? list[i + 1] : a.slice(eq + 1);
    if (eq < 0) { if (value === undefined || value.startsWith('--')) value = ''; else i++; }
    args[key] = value;
    // Пустая версия проверяется вместе с неизвестной (checkVersion), пустая папка — здесь.
    if (key === 'out' && value.trim() === '') throw new Error('Не указана папка для --out');
  }
  if (!inputs.length) throw new Error('Не указан входной файл csv: node cli.js convert <файл.csv> [--schema v1|v2] [--out папка]');
  if (inputs.length > 1) throw new Error(`Указано несколько входных файлов (${inputs.join(', ')}): за запуск конвертируется один файл`);
  return { ...args, file: inputs[0] };
}

const isFile = p => { try { return !fs.statSync(p).isDirectory(); } catch { return false; } };

/**
 * Папка для результатов: несуществующая или пустая — как указана; непустая не трогается — берётся
 * первая свободная «папка-2», «папка-3»… Новая папка создаётся без recursive: EEXIST значит «занята», ищем дальше.
 */
function outputDir(base) {
  let stem = path.normalize(base).replace(/[\\/]+$/, '');
  if (!stem || /(^|[\\/])\.\.?$/.test(stem)) stem = path.resolve(base);   // «.», «..»: «папка-2» рядом, а не «.-2»
  fs.mkdirSync(path.dirname(path.resolve(stem)), { recursive: true });
  for (let n = 1; ; n++) {
    const dir = n === 1 ? base : `${stem}-${n}`;
    try { fs.mkdirSync(dir); return dir; }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      if (fs.statSync(dir).isDirectory() && fs.readdirSync(dir).length === 0) return dir;
    }
  }
}

/** convert: код возврата 0 — все клиенты готовы, 1 — есть ошибки данных или записи, 2 — ошибка параметров или входного файла. */
function convert(list) {
  // Параметры, версия и входной файл проверяются до любой записи: ошибка — код 2, папка не создаётся.
  let args, schemaVersion, text;
  try {
    args = convertArgs(list);
    schemaVersion = args.schema === undefined ? C.services.schema.DEFAULT : C.services.schema.checkVersion(args.schema);
  } catch (e) { console.error(e.message); return 2; }
  try { text = fs.readFileSync(args.file, 'utf8'); }
  catch (e) { console.error(`Не удалось прочитать файл «${args.file}»: ${e.code === 'ENOENT' ? 'файл не найден' : e.message}`); return 2; }
  const base = args.out === undefined ? 'xml' : args.out;
  if (isFile(base)) { console.error(`«${base}» — файл, а не папка: укажите в --out папку`); return 2; }

  const options = { schemaVersion };
  const loaded = C.services.load.load(text, path.basename(args.file));
  loaded.issues.forEach(i => console.log(`${i.level}: ${i.message}`));
  const results = C.services.convert.convertAll(loaded, options);
  const files = C.services.exporter.files(results, { ...options, loadIssues: loaded.issues });
  let out;
  try {
    out = outputDir(base);
    // wx: существующий файл не перезаписывается — папка заведомо пуста или только что создана.
    for (const f of files) fs.writeFileSync(path.join(out, f.name), f.text, { flag: 'wx' });
  } catch (e) { console.error(`Не удалось записать результаты${out ? ` в «${out}»` : ''}: ${e.message}`); return 1; }
  if (out !== base) console.log(`Папка «${base}» не пуста — результаты записаны в «${out}»`);
  const loadErrors = loaded.issues.filter(i => i.level === 'error').length;
  if (schemaVersion === C.services.schema.DEFAULT) {
    console.log(`${out}: клиентов — ${results.length}, прошли проверку — ${results.filter(r => r.ok).length}`);
    // Пропущенная строка (ошибка загрузки) — тоже ненулевой код: клиент не попал в выгрузку.
    return results.every(r => r.ok) && loaded.type && !loadErrors ? 0 : 1;
  }
  const ready = results.filter(r => r.ok).length;
  console.log(`${out} (XSD ${schemaVersion}): клиентов — ${results.length}, готовы к импорту — ${ready}, ошибок загрузки — ${loadErrors}`);
  // Предупреждения не блокируют; ошибки файла, строк, данных или XSD и пустая партия — ненулевой код.
  return loaded.type && results.length && ready === results.length && !loadErrors ? 0 : 1;
}

if (command === 'generate') {
  const file = C.services.generate.generate({ type: String(rest[0]).toUpperCase(), count: Number(rest[1]) || 10, seed: Number(flag('seed')) || 1, dirty: rest.includes('--dirty') });
  const out = flag('out') || file.fileName;
  fs.writeFileSync(out, file.text);
  console.log(`${out}: строк — ${file.count}`);
} else if (command === 'convert') {
  process.exitCode = convert(rest);
} else {
  console.log([
    'node cli.js generate PRSN|BUSN|LEGL <строк> [--seed N] [--dirty] [--out файл.csv]',
    'node cli.js convert <файл.csv> [--schema v1|v2] [--out папка]',
    '  --schema  версия XSD «Карточки клиента» (по умолчанию v1); v2 — с ЕИО, представителем и бенефициаром,',
    '            файлы с суффиксом _v2, в папку пишутся только XML, готовые к импорту, и отчёт_v2.csv',
    '  --out     папка результатов (по умолчанию xml); непустая не перезаписывается — пишется в папка-2, папка-3…',
    '  Формы --schema v2 и --schema=v2 равноценны. Неизвестный или повторный параметр — код 2 без записи.',
  ].join('\n'));
}
