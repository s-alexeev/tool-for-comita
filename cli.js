#!/usr/bin/env node
/* Командная строка: те же сервисы, что и в браузере.
     node cli.js generate PRSN 100 [--seed 1] [--dirty] [--out файл.csv]
     node cli.js convert файл.csv [--schema v1|v2] [--out папка] */
'use strict';
const fs = require('fs');
const path = require('path');
const C = require('./node-loader.js');

const [command, ...rest] = process.argv.slice(2);
const flag = name => { const i = rest.indexOf(`--${name}`); return i < 0 ? undefined : rest[i + 1] ?? true; };

if (command === 'generate') {
  const file = C.services.generate.generate({ type: String(rest[0]).toUpperCase(), count: Number(rest[1]) || 10, seed: Number(flag('seed')) || 1, dirty: rest.includes('--dirty') });
  const out = flag('out') || file.fileName;
  fs.writeFileSync(out, file.text);
  console.log(`${out}: строк — ${file.count}`);
} else if (command === 'convert') {
  // Версия проверяется до чтения и записи файлов: пустая или неизвестная — отказ без подмены на v1.
  const given = flag('schema');
  let schemaVersion;
  try { schemaVersion = given === undefined ? C.services.schema.DEFAULT : C.services.schema.checkVersion(given === true ? '' : given); }
  catch (e) { console.error(e.message); process.exit(2); }
  const options = { schemaVersion };
  const loaded = C.services.load.load(fs.readFileSync(rest[0], 'utf8'), path.basename(rest[0]));
  loaded.issues.forEach(i => console.log(`${i.level}: ${i.message}`));
  const results = C.services.convert.convertAll(loaded, options);
  const out = flag('out') || 'xml';
  fs.mkdirSync(out, { recursive: true });
  const files = C.services.exporter.files(results, { ...options, loadIssues: loaded.issues });
  for (const f of files) fs.writeFileSync(path.join(out, f.name), f.text);
  if (schemaVersion === C.services.schema.DEFAULT) {
    console.log(`${out}: клиентов — ${results.length}, прошли проверку — ${results.filter(r => r.ok).length}`);
    process.exitCode = results.every(r => r.ok) && loaded.type ? 0 : 1;
  } else {
    const ready = results.filter(r => r.ok).length;
    const loadErrors = loaded.issues.filter(i => i.level === 'error').length;
    console.log(`${out} (XSD ${schemaVersion}): клиентов — ${results.length}, готовы к импорту — ${ready}, ошибок загрузки — ${loadErrors}`);
    // Предупреждения не блокируют; ошибки файла, строк, данных или XSD и пустая партия — ненулевой код.
    process.exitCode = loaded.type && results.length && ready === results.length && !loadErrors ? 0 : 1;
  }
} else {
  console.log([
    'node cli.js generate PRSN|BUSN|LEGL <строк> [--seed N] [--dirty] [--out файл.csv]',
    'node cli.js convert <файл.csv> [--schema v1|v2] [--out папка]',
    '  --schema  версия XSD «Карточки клиента» (по умолчанию v1); v2 — с ЕИО, представителем и бенефициаром,',
    '            файлы с суффиксом _v2, в папку пишутся только XML, готовые к импорту, и отчёт_v2.csv',
  ].join('\n'));
}
