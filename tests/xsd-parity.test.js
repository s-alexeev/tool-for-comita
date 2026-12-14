'use strict';
/* Сверка собственного валидатора XSD с эталонным (libxml2, утилита xmllint) для обеих версий схемы:
   на верных XML и на испорченных разными способами вердикт «проходит / не проходит» обязан совпасть.
   Каждый корпус проверяется по обеим схемам: XML v1 и v2 перекрёстно. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const C = require('../node-loader.js');
const { xml, random } = C.core;

const VERSIONS = C.services.schema.versions();
const xsdPath = version => path.join(__dirname, '..', 'schemas', version, 'CLIENTINFO.xsd');
const hasXmllint = spawnSync('xmllint', ['--version']).status === 0;
const today = new Date(2026, 10, 13);

const walk = (node, out = []) => { out.push(node); node.children.forEach(c => walk(c, out)); return out; };
const parentOf = (root, node) => walk(root).find(n => n.children.includes(node));
const node = (tag, text = '', children = []) => ({ tag, attrs: {}, children, text });

/** Способы испортить XML. Каждый меняет дерево на месте; если портить нечего — ничего не делает. */
const some = (rnd, list, change) => { if (list.length) change(rnd.pick(list)); };
const inner = root => walk(root).slice(1);
const detach = (root, n) => { const p = parentOf(root, n); return [p, p.children.indexOf(n)]; };
const MUTATIONS = {
  remove: (root, rnd) => some(rnd, inner(root), n => { const [p, i] = detach(root, n); p.children.splice(i, 1); }),
  duplicate: (root, rnd) => some(rnd, inner(root), n => { const [p, i] = detach(root, n); p.children.splice(i, 0, structuredClone(n)); }),
  swap: (root, rnd) => some(rnd, walk(root).filter(n => n.children.length > 1), p => { const i = rnd.int(0, p.children.length - 2); [p.children[i], p.children[i + 1]] = [p.children[i + 1], p.children[i]]; }),
  rename: (root, rnd) => some(rnd, inner(root), n => { n.tag = rnd.pick(['Неизвестный', 'Имя', 'Пункт', 'ОГРН', 'КодОКСМ']); }),
  text: (root, rnd) => some(rnd, walk(root).filter(n => !n.children.length), n => { n.text = rnd.pick(['', 'X', '12', '1', '0', '01/01/2020', '2020-01-01', '643', 'я'.repeat(260), 'я'.repeat(2100), ' 1 ']); }),
  insert: (root, rnd) => some(rnd, walk(root), n => { n.children.push({ tag: rnd.pick(['Лишний', 'Телефон', 'ИнаяИнф', 'СведенияФЛИП', 'Отч']), attrs: {}, children: [], text: rnd.pick(['', '1', 'текст']) }); }),
  attribute: (root, rnd) => some(rnd, walk(root), n => { n.attrs = { x: '1' }; }),
  empty: (root, rnd) => some(rnd, walk(root).filter(n => n.children.length), n => { n.children = []; }),
};

/** Порча именно элементов ролей v2: их немного в документе, случайные мутации задевают их редко. */
const ROLES = ['ОрганУправления', 'Выгодоприобретатель', 'Представитель', 'Бенефициар'];
const roleNodes = root => walk(root).filter(n => ROLES.includes(n.tag));
const inRoles = root => roleNodes(root).flatMap(n => walk(n));
const ROLE_MUTATIONS = {
  roleRemove: (root, rnd) => some(rnd, inRoles(root).filter(n => !ROLES.includes(n.tag)), n => { const [p, i] = detach(root, n); p.children.splice(i, 1); }),
  roleDuplicate: (root, rnd) => some(rnd, inRoles(root), n => { const [p, i] = detach(root, n); p.children.splice(i, 0, structuredClone(n)); }),
  roleSwap: (root, rnd) => some(rnd, [...new Set(inRoles(root).map(n => parentOf(root, n)))].filter(p => p.children.length > 1),
    p => { const i = rnd.int(0, p.children.length - 2); [p.children[i], p.children[i + 1]] = [p.children[i + 1], p.children[i]]; }),
  roleRename: (root, rnd) => some(rnd, roleNodes(root), n => { n.tag = rnd.pick(ROLES.filter(t => t !== n.tag)); }),
  roleBranch: (root, rnd) => some(rnd, inRoles(root).filter(n => n.tag === 'СведенияФЛИП'), n => { n.tag = rnd.pick(['СведенияЮЛ', 'СведенияИНБОЮЛ']); }),
  roleText: (root, rnd) => some(rnd, inRoles(root).filter(n => !n.children.length), n => { n.text = rnd.pick(['', '0', '1', '4', 'доли', 'штуки', 'я'.repeat(2001)]); }),
};

/** Корпус версии: верные XML из генератора и испорченные копии. Для v1 — прежний корпус без изменений. */
function corpusOf(version) {
  const rnd = random.create(version === 'v1' ? 99 : 199);
  const count = version === 'v1' ? 12 : 8;
  const kinds = version === 'v1' ? MUTATIONS : { ...MUTATIONS, ...ROLE_MUTATIONS };
  const plans = version === 'v1' ? [{ dirty: true }] : [{ dirty: true, scenario: 'allRoles' }, { scenario: 'sameName' }, { faults: true }];
  const corpus = [];
  for (const type of ['PRSN', 'BUSN', 'LEGL']) {
    for (const plan of plans) {
      const file = C.services.generate.generate({ type, count, seed: 5, today, ...plan });
      const loaded = C.services.load.load(file.text, file.fileName);
      for (const r of C.services.convert.convertAll(loaded, { employee: { lastName: 'Петров', firstName: 'Пётр' }, schemaVersion: version })) {
        corpus.push({ name: `${version}-ok-${corpus.length}`, text: r.xml });
        for (const kind of Object.keys(kinds)) {
          for (let i = 0; i < 4; i++) {
            const tree = xml.parse(r.xml);
            kinds[kind](tree, rnd);
            if (i === 3) kinds[rnd.pick(Object.keys(kinds))](tree, rnd);
            corpus.push({ name: `${version}-${kind}-${corpus.length}`, text: xml.serialize(tree) });
          }
        }
      }
    }
  }
  return corpus;
}

/** Вердикты xmllint по схеме версии: имя → проходит ли. */
function xmllint(corpus, version) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'comita-parity-'));
  const verdicts = new Map();
  try {
    corpus.forEach(c => fs.writeFileSync(path.join(dir, `${c.name}.xml`), c.text));
    for (let i = 0; i < corpus.length; i += 200) {
      const files = corpus.slice(i, i + 200).map(c => path.join(dir, `${c.name}.xml`));
      const run = spawnSync('xmllint', ['--noout', '--schema', xsdPath(version), ...files], { encoding: 'utf8', maxBuffer: 1 << 28 });
      for (const m of run.stderr.matchAll(/([^\s/]+)\.xml (validates|fails to validate)/g)) verdicts.set(m[1], m[2] === 'validates');
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  return verdicts;
}

for (const version of VERSIONS) {
  test(`валидатор XSD: корпус ${version} — вердикт совпадает с xmllint по обеим схемам`, { skip: !hasXmllint && 'xmllint не установлен' }, () => {
    const corpus = corpusOf(version);
    for (const schema of VERSIONS) {
      const reference = xmllint(corpus, schema);
      assert.equal(reference.size, corpus.length, `xmllint (${schema}) дал вердикт по каждому файлу`);
      const differ = corpus.filter(c => C.services.schema.validate(c.text, schema).ok !== reference.get(c.name));
      const invalid = corpus.filter(c => !reference.get(c.name)).length;
      assert.ok(invalid > corpus.length / 3, `в корпусе достаточно неверных XML (${invalid} из ${corpus.length})`);
      assert.deepEqual(differ.map(c => `${c.name} по схеме ${schema}: xmllint=${reference.get(c.name)}\n${c.text.slice(0, 1500)}`), []);
    }
    const valid = corpus.filter(c => c.name.includes('-ok-'));
    const rolesInside = valid.filter(c => ROLES.some(t => c.text.includes(`<${t}>`)));
    if (version === 'v1') assert.equal(rolesInside.length, 0);
    else assert.ok(rolesInside.length > valid.length / 2, `в корпусе v2 есть XML с ролями (${rolesInside.length} из ${valid.length})`);
  });
}

// ---------- синтетические XML ролей v2: структура, которую генератор сам не производит ----------
function legalV2() {
  const name = 'legal_registered_users2_profile_info.csv';
  const text = fs.readFileSync(path.join(__dirname, '..', 'samples', name), 'utf8');
  const [r] = C.services.convert.convertAll(C.services.load.load(text, name), { schemaVersion: 'v2' });
  return r.xml;
}
const client = root => root.children.find(n => n.tag === 'ИнфКлиент');
const role = (root, tag) => client(root).children.find(n => n.tag === tag);
const twice = tag => root => { const list = client(root).children; list.splice(list.indexOf(role(root, tag)) + 1, 0, structuredClone(role(root, tag))); };
const kindOf = root => role(root, 'ОрганУправления').children.find(n => n.tag === 'ВидОрганУправления');
const orgOf = root => structuredClone(client(root).children.find(n => n.tag === 'СведОрг').children.find(n => n.tag === 'СведенияЮЛ'));
const share = (amount, kind) => root => role(root, 'ОрганУправления').children.push(node('ДоляУстКапитал', amount), node('ВидДоли', kind));
const SYNTHETIC = [
  ['исходный XML v2 (ОрганУправления, Представитель, Бенефициар)', true, () => {}],
  ['два ОрганУправления', true, twice('ОрганУправления')],
  ['два Представителя', true, twice('Представитель')],
  ['два Бенефициара', true, twice('Бенефициар')],
  ['ОрганУправления и Представитель — юридические лица (ветвь СведенияЮЛ)', true, root => {
    for (const tag of ['ОрганУправления', 'Представитель']) { const r = role(root, tag); r.children[r.children.findIndex(n => n.tag === 'СведенияФЛИП')] = orgOf(root); }
  }],
  ['Выгодоприобретатель-ЮЛ между ОрганУправления и Представителем', true, root => {
    const list = client(root).children; list.splice(list.indexOf(role(root, 'Представитель')), 0, node('Выгодоприобретатель', '', [orgOf(root)]));
  }],
  ['ДоляУстКапитал и ВидДоли «проценты»', true, share('25', 'проценты')],
  ['ДоляУстКапитал и ВидДоли «доли»', true, share('1/4', 'доли')],
  ['код 1 (единоличный орган) с долей: бизнес-противоречие, схеме не противоречит', true, share('100', 'проценты')],
  ['ДопИнфо ровно 2000 символов', true, root => { role(root, 'Бенефициар').children.find(n => n.tag === 'ДопИнфо').text = 'я'.repeat(2000); }],
  ['код органа управления 4', false, root => { kindOf(root).text = '4'; }],
  ['код органа управления пустой', false, root => { kindOf(root).text = ''; }],
  ['нет ВидОрганУправления', false, root => { const r = role(root, 'ОрганУправления'); r.children.splice(r.children.indexOf(kindOf(root)), 1); }],
  ['ВидОрганУправления после сведений о лице', false, root => { const c = role(root, 'ОрганУправления').children; c.push(c.shift()); }],
  ['ОрганУправления без сведений о лице', false, root => { role(root, 'ОрганУправления').children = [kindOf(root)]; }],
  ['Представитель: СведенияФЛИП и СведенияЮЛ одновременно', false, root => { role(root, 'Представитель').children.splice(1, 0, orgOf(root)); }],
  ['Бенефициар — юридическое лицо (СведенияЮЛ)', false, root => { role(root, 'Бенефициар').children[0] = orgOf(root); }],
  ['Бенефициар без СведДокУдЛичн', false, root => { const p = role(root, 'Бенефициар').children[0]; p.children = p.children.filter(n => n.tag !== 'СведДокУдЛичн'); }],
  ['Бенефициар перед ОрганУправления', false, root => {
    const list = client(root).children; const b = role(root, 'Бенефициар'); list.splice(list.indexOf(b), 1); list.splice(list.indexOf(role(root, 'ОрганУправления')), 0, b);
  }],
  ['Бенефициар перед Представителем', false, root => {
    const list = client(root).children; const i = list.indexOf(role(root, 'Представитель')); [list[i], list[i + 1]] = [list[i + 1], list[i]];
  }],
  ['ВидДоли «штуки»', false, share('25', 'штуки')],
  ['ВидДоли перед ДоляУстКапитал', false, root => role(root, 'ОрганУправления').children.push(node('ВидДоли', 'доли'), node('ДоляУстКапитал', '1'))],
  ['ДопИнфо 2001 символ', false, root => { role(root, 'Представитель').children.find(n => n.tag === 'ДопИнфо').text = 'я'.repeat(2001); }],
  ['ДопИнфо у ОрганУправления', false, root => role(root, 'ОрганУправления').children.push(node('ДопИнфо', 'текст'))],
];
const synthetic = () => {
  const base = legalV2();
  return SYNTHETIC.map(([name, valid, change]) => { const tree = xml.parse(base); change(tree); return { name, valid, text: xml.serialize(tree) }; });
};

test('схема v2: повтор, ветви и порядок ролей, коды и длины — встроенный валидатор', () => {
  const wrong = synthetic().filter(c => C.services.schema.validate(c.text, 'v2').ok !== c.valid);
  assert.deepEqual(wrong.map(c => `${c.name}: ожидалось ${c.valid ? 'проходит' : 'не проходит'}`), []);
  for (const c of synthetic().filter(x => x.valid)) assert.equal(C.services.schema.validate(c.text, 'v1').ok, false, `${c.name}: роли v2 не проходят схему v1`);
});

test('схема v2: синтетические XML ролей — тот же вердикт у xmllint', { skip: !hasXmllint && 'xmllint не установлен' }, () => {
  const corpus = synthetic().map((c, i) => ({ ...c, name: `synthetic-${i}` }));
  const reference = xmllint(corpus, 'v2');
  assert.deepEqual(corpus.filter(c => reference.get(c.name) !== c.valid).map(c => SYNTHETIC[+c.name.split('-')[1]][0]), []);
});
