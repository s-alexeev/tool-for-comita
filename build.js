#!/usr/bin/env node
/* Сборка.
   1. schemas/clientinfo.xsd.js — реестр схем по версиям профиля: тексты главной схемы и её включений
      как JS-строки (скрипты не могут читать файлы с file://). Источник — schemas/<версия>/CLIENTINFO.xsd
      и файлы из её xs:include, лежащие в том же каталоге. Каждая модель проверяется построением.
   2. dist/index.html — всё приложение одним файлом: его можно переслать и открыть двойным щелчком.
   Для разработки сборка не нужна: index.html в корне подключает скрипты из src/ напрямую. */
'use strict';
const fs = require('fs');
const path = require('path');
const at = (...p) => path.join(__dirname, ...p);

/** Профили XML. Порядок задаёт порядок в реестре; v1 — профиль по умолчанию. */
const VERSIONS = ['v1', 'v2'];
const MAIN = 'CLIENTINFO.xsd';

for (const f of ['src/core/ns.js', 'src/core/xml.js', 'src/core/xsd-model.js']) require(at(f));
const { xml, xsdModel } = globalThis.Comita.core;

// Переводы строк приводятся к LF, как это делает любой XML-разборщик (XML 1.0, раздел 2.11).
const read = file => {
  if (!fs.existsSync(file)) throw new Error(`Сборка: нет файла ${path.relative(__dirname, file)}`);
  return fs.readFileSync(file, 'utf8').replace(/\r\n?/g, '\n');
};

/** Главная схема версии и все её xs:include (рекурсивно) из того же каталога. */
function pack(version) {
  const dir = at('schemas', version);
  const main = read(path.join(dir, MAIN));
  const includes = {};
  (function collect(text, from) {
    for (const c of xml.parse(text).children) {
      if (c.tag.replace(/^.*:/, '') !== 'include') continue;
      const name = c.attrs.schemaLocation;
      if (!name || name.includes('/') || name.includes('\\')) throw new Error(`Сборка: ${version}/${from}: xs:include «${name}» должен указывать на файл в том же каталоге`);
      if (name in includes) continue;
      includes[name] = read(path.join(dir, name));
      collect(includes[name], name);
    }
  })(main, MAIN);
  try { xsdModel.build(main, { includes }); }
  catch (e) { throw new Error(`Сборка: схема ${version} не строится: ${e.message}`); }
  return { main, includes };
}

const registry = {};
for (const v of VERSIONS) registry[v] = pack(v);
fs.writeFileSync(at('schemas', 'clientinfo.xsd.js'),
  `/* Сгенерировано build.js из schemas/{${VERSIONS.join(',')}}/. Не редактировать вручную. */\n` +
  `globalThis.Comita.schemas.clientinfo = ${JSON.stringify(registry, null, 1)};\n`);

const safe = s => s.replace(/<\/script/gi, '<\\/script');
let html = fs.readFileSync(at('index.html'), 'utf8');
let count = 0;
html = html.replace(/<script src="([^"]+)"><\/script>/g, (m, src) => {
  count++;
  return `<script>/* ${src} */\n${safe(fs.readFileSync(at(src), 'utf8'))}</script>`;
});
html = html.replace(/<link rel="stylesheet" href="([^"]+)">/g, (m, href) => `<style>\n${fs.readFileSync(at(href), 'utf8')}</style>`);
fs.mkdirSync(at('dist'), { recursive: true });
fs.writeFileSync(at('dist', 'index.html'), html);
console.log(`schemas/clientinfo.xsd.js обновлён (схемы ${VERSIONS.join(', ')}); dist/index.html: ${count} скриптов, ${(html.length / 1024).toFixed(0)} КБ`);
