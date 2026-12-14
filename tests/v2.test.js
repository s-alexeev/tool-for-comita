'use strict';
/* Профиль XSD v2: связанные лица (ЕИО, представитель, бенефициар), выбор версии, отказы и выгрузка.
   Роли проверяются по полному пути в разобранном XML: регулярное выражение по первому тегу
   не отличит паспорт клиента от паспорта представителя. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../node-loader.js');
const { load } = C.services.load;
const { convert, convertAll, specFor } = C.services.convert;
const { schema, exporter } = C.services;
const { xml, csv } = C.core;

const samples = path.join(__dirname, '..', 'samples');
const read = name => fs.readFileSync(path.join(samples, name), 'utf8');
const sample = name => load(read(name), name);
const SAMPLES = fs.readdirSync(samples).filter(f => f.endsWith('.csv')).sort();
const today = new Date(2026, 10, 13);
const V2 = { schemaVersion: 'v2' };

const info = r => xml.parse(r.xml).children.find(n => n.tag === 'ИнфКлиент');
/** Все узлы по пути от узла: 'Представитель/СведенияФЛИП/ИННФЛИП'. */
const all = (node, p) => p.split('/').reduce((list, tag) => list.flatMap(n => n.children.filter(c => c.tag === tag)), [node]);
/** Текст единственного узла по пути (undefined, если узла нет). */
const at = (node, p) => {
  const list = all(node, p);
  assert.ok(list.length <= 1, `${p}: ожидался один узел, найдено ${list.length}`);
  return list[0] && list[0].text;
};
const tags = node => {
  const out = [];
  const walk = n => { out.push(n.tag); n.children.forEach(walk); };
  walk(node);
  return out;
};
const ROLE_TAGS = ['ОрганУправления', 'Представитель', 'Бенефициар'];
const generated = (type, extra) => {
  const file = C.services.generate.generate({ type, count: 6, seed: 7, today, ...extra });
  return load(file.text, file.fileName);
};

test('версия XSD: шесть сочетаний типа и профиля, по умолчанию v1', () => {
  for (const type of ['PRSN', 'BUSN', 'LEGL']) {
    const loaded = generated(type, { scenario: 'allRoles' });
    const implicit = convertAll(loaded);
    for (const v of ['v1', 'v2']) {
      assert.ok(specFor(type, v).rules.length > 0);
      const results = convertAll(loaded, { schemaVersion: v });
      assert.equal(results.length, 6);
      for (const r of results) {
        assert.equal(r.schemaVersion, v);
        assert.ok(r.ok, `${type} ${v}: ${JSON.stringify(r.issues.concat(r.xsd.errors))}`);
        assert.ok(schema.validate(r.xml, v).ok);
        assert.equal(r.fileName.endsWith('_v2.xml'), v === 'v2');
        assert.doesNotMatch(r.xml, /v2|schemaVersion/i, 'версия не пишется в сам XML');
        const roles = ROLE_TAGS.filter(t => all(info(r), t).length);
        assert.deepEqual(roles, v === 'v1' ? [] : type === 'LEGL' ? ROLE_TAGS : ['Представитель', 'Бенефициар']);
      }
      if (v === 'v1') assert.deepEqual(results, implicit, 'без параметра — v1, результат тот же');
    }
    assert.equal(implicit[0].roles, undefined, 'в v1 нет сведений о ролях');
  }
  assert.equal(schema.DEFAULT, 'v1');
});

test('версия XSD: пустая и неизвестная отклоняются с точной ошибкой, без подмены схемы', () => {
  const loaded = sample('legal_registered_users2_profile_info.csv');
  for (const bad of ['', 'v3', 'V2', ' v2', null, 2]) {
    const message = /Неизвестная версия XSD .*Допустимо: v1, v2/;
    assert.throws(() => convertAll(loaded, { schemaVersion: bad }), message);
    assert.throws(() => convert(loaded.rows[0], 'LEGL', { schemaVersion: bad }), message);
    assert.throws(() => specFor('LEGL', bad), message);
    assert.throws(() => schema.getModel(bad), message);
    assert.throws(() => schema.validate('<СведКлиент/>', bad), message);
    assert.throws(() => exporter.files([], { schemaVersion: bad }), message);
  }
});

test('версия XSD: v1 → v2 → v1 в одном процессе, состав ролей не кешируется', () => {
  const loaded = sample('legal_registered_users_profile_info.csv');
  const first = convertAll(loaded);
  const second = convertAll(loaded, V2);
  assert.deepEqual(convertAll(loaded), first);
  assert.deepEqual(convertAll(loaded, V2), second);

  // Разные строки LEGL подряд: у каждой свои роли, независимо от порядка.
  const [withBen] = sample('legal_registered_users2_profile_info.csv').rows;
  const [, withoutBen] = loaded.rows;
  for (const order of [[withBen, withoutBen, withBen], [withoutBen, withBen, withoutBen]]) {
    const results = order.map(row => convert(row, 'LEGL', V2));
    for (const [i, row] of order.entries()) {
      const r = results[i];
      assert.equal(all(info(r), 'Бенефициар').length, row === withBen ? 1 : 0);
      assert.equal(r.roles.ben, row === withBen ? 'created' : 'text');
      assert.equal(at(info(r), 'ОрганУправления/СведенияФЛИП/ИННФЛИП'), row['ceo.inn'].padStart(12, '0'));
    }
  }
});

test('образцы v2: число XML и элементов каждой роли', () => {
  const expected = {
    'busn_registered_users_profile_info.csv': [1, 0, 0, 0],
    'legal_registered_users2_profile_info.csv': [1, 1, 1, 1],
    'legal_registered_users_profile_info.csv': [2, 2, 2, 0],
    'prsn_registered_users_profile_info.csv': [1, 0, 0, 0],
  };
  const total = [0, 0, 0, 0];
  for (const name of SAMPLES) {
    const results = convertAll(sample(name), V2);
    const counts = [results.length, ...ROLE_TAGS.map(t => results.reduce((n, r) => n + all(info(r), t).length, 0))];
    assert.deepEqual(counts, expected[name], name);
    counts.forEach((n, i) => { total[i] += n; });
    for (const r of results) {
      assert.ok(r.ok, `${name}: ${JSON.stringify(r.issues.filter(i => i.level === 'error').concat(r.xsd.errors))}`);
      const found = tags(xml.parse(r.xml));
      for (const absent of ['Выгодоприобретатель', 'ДатаИдентИст', 'ДатаРешения', 'НомерРешения', 'ДоляУстКапитал', 'ВидДоли']) {
        assert.ok(!found.includes(absent), `${name}: ${absent}`);
      }
      for (const kind of all(info(r), 'ОрганУправления/ВидОрганУправления')) assert.equal(kind.text, '1');
      assert.equal(at(info(r), 'ДатаИдент'), at(info(convertAll(sample(name))[results.indexOf(r)]), 'ДатаИдент'));
    }
  }
  assert.deepEqual(total, [5, 3, 3, 1]);
});

test('образец LEGL v2: значения каждой роли, без дублирования и без потерь клиента', () => {
  const loaded = sample('legal_registered_users2_profile_info.csv');
  const [row] = loaded.rows;
  const [r1] = convertAll(loaded);
  const [r] = convertAll(loaded, V2);
  const inf = info(r);
  const ceo = 'ОрганУправления/СведенияФЛИП';
  const agent = 'Представитель/СведенияФЛИП';
  const ben = 'Бенефициар/СведенияФЛИП';

  assert.deepEqual(inf.children.slice(-3).map(n => n.tag), ROLE_TAGS, 'роли после СтепеньРиска в порядке XSD');
  assert.equal(inf.children[inf.children.length - 4].tag, 'СтепеньРиска');
  assert.deepEqual(all(inf, 'ОрганУправления')[0].children.map(n => n.tag), ['ВидОрганУправления', 'СведенияФЛИП']);
  for (const [p, values] of Object.entries({
    [ceo]: { 'ФИОФЛИП/Фам': 'Иванов', 'ФИОФЛИП/Имя': 'Иван', 'ФИОФЛИП/Отч': 'Иванович', ИННФЛИП: '780150033445', ДатаРождения: '05/07/1911',
      'МестоРожд/Пункт': 'гор. Муринск', КодОКСМ: '643', ВидГражданства: '1', 'СведДокУдЛичн/ВидДокКод': '21', 'СведДокУдЛичн/СерияДок': '4622',
      'СведДокУдЛичн/НомДок': '112200', 'СведДокУдЛичн/ДатВыдачиДок': '26/04/2020', 'СведДокУдЛичн/КодПодр': '500-102', ПризнакПринПубЛицо: '0', СНИЛСФЛИП: undefined },
    [agent]: { 'ФИОФЛИП/Фам': 'Иванов', 'ФИОФЛИП/Имя': 'Владимир', 'ФИОФЛИП/Отч': 'Петрович', ИННФЛИП: '999908255382', ДатаРождения: '25/11/1911',
      'СведДокУдЛичн/СерияДок': '4011', 'СведДокУдЛичн/НомДок': '673123', 'СведДокУдЛичн/ДатВыдачиДок': '20/12/2011', СНИЛСФЛИП: '044-096-622 44',
      ПризнакПринПубЛицо: undefined },
    [ben]: { 'ФИОФЛИП/Фам': 'Иванов', 'ФИОФЛИП/Имя': 'Иван', ИННФЛИП: '533445918809', ДатаРождения: '22/08/1922', 'СведДокУдЛичн/СерияДок': '3333',
      'СведДокУдЛичн/НомДок': '12091', 'СведДокУдЛичн/ВидДокНаименование': C.model.dict.passport.name, СНИЛСФЛИП: undefined, ПризнакПринПубЛицо: undefined },
  })) {
    for (const [leaf, value] of Object.entries(values)) assert.equal(at(inf, `${p}/${leaf}`), value, `${p}/${leaf}`);
  }

  // Клиент: сведения об организации, адреса и телефон те же, что в v1; роли не попадают в поля клиента.
  for (const tag of ['СведОрг', 'Телефон', 'АдрРег', 'АдрПреб']) {
    assert.equal(xml.serialize(all(inf, tag)[0]), xml.serialize(all(info(r1), tag)[0]), tag);
  }
  assert.equal(all(inf, 'СведОрг/СведенияЮЛ/БИК').length, all(info(r1), 'СведОрг/СведенияЮЛ/БИК').length);

  // Тексты: ЕИО — в ИнаяИнф; представитель и бенефициар — в своих ДопИнфо; банк — в ИнаяИнф; без повторов.
  const other = at(inf, 'ИнаяИнф');
  const agentInfo = at(inf, 'Представитель/ДопИнфо');
  const benInfo = at(inf, 'Бенефициар/ДопИнфо');
  for (const label of ['ЕИО, должность: Генеральный директор', 'ЕИО, телефон: ', 'ЕИО, email: ', 'Банк: ', 'БИК: ', 'Расчётный счёт: ', 'Корр. счёт: ', 'ИНН банка: ', 'КПП банка: ']) {
    assert.ok(other.includes(label), label);
  }
  assert.match(agentInfo, /^Адрес регистрации: .*; Документ полномочий: Доверенность; Номер документа полномочий: 21; Полномочия с: 23\.04\.2024; Полномочия по: 31\.01\.2025/);
  assert.match(benInfo, /^Бенефициар: Есть бенефициарные владельцы; Владение 25% и более: Нет; Контроль действий ЮЛ: Нет; Статус: /);
  for (const value of [row['agent.inn'], row['agent.docNumber'], row['ben.inn'], row['ben.docNumber'], row['ceo.inn'], row['agent.agentId']]) {
    assert.ok(!other.includes(value), `ИнаяИнф не повторяет ${value}`);
    assert.ok(!agentInfo.includes(value) && !benInfo.includes(value), `ДопИнфо не повторяет ${value}`);
  }
  assert.ok(!/Бенефициар|Представител|полномочий/.test(other), 'сведения перенесённых ролей не дублируются в ИнаяИнф');

  // Дерево просмотра различает одинаковые поля разных ролей.
  const entries = {};
  const walk = n => { if (n.entry) entries[n.path] = n.entry; n.children.forEach(walk); };
  walk(r.view);
  const base = 'СведКлиент/ИнфКлиент/';
  assert.deepEqual(['ОрганУправления', 'Представитель', 'Бенефициар'].map(t => entries[`${base}${t}/СведенияФЛИП/ИННФЛИП`].source), ['ceo.inn', 'agent.inn', 'ben.inn']);
  assert.equal(entries[`${base}Представитель/СведенияФЛИП/ИННФЛИП`].sourceLabel, 'Представитель: ИНН');
  const kind = entries[`${base}ОрганУправления/ВидОрганУправления`];
  assert.deepEqual([kind.origin, kind.value, kind.role], ['rule', '1', 'ЕИО']);
});

test('XML v2 с ролями отклоняется схемой v1, XML v1 проходит обе схемы', () => {
  const loaded = sample('legal_registered_users2_profile_info.csv');
  const [v2] = convertAll(loaded, V2);
  const [v1] = convertAll(loaded);
  assert.ok(schema.validate(v2.xml, 'v2').ok);
  const rejected = schema.validate(v2.xml, 'v1');
  assert.equal(rejected.ok, false);
  assert.match(JSON.stringify(rejected.errors), /ОрганУправления/);
  assert.ok(schema.validate(v1.xml, 'v1').ok && schema.validate(v1.xml, 'v2').ok);
});

/** Строка LEGL со всеми тремя ролями и правка её полей. */
const legal = changes => ({ ...sample('legal_registered_users2_profile_info.csv').rows[0], ...changes });
const errorsOf = r => r.issues.filter(i => i.level === 'error');
const clear = (prefix, keys) => Object.fromEntries(keys.map(k => [`${prefix}.${k}`, '']));
const PERSON = ['lastName', 'firstName', 'middleName', 'birthDate', 'birthPlace', 'citizenship', 'addrReg', 'docType', 'docSeries', 'docNumber',
  'docIssueDate', 'docDeptCode', 'docIssuer', 'inn', 'phone', 'email', 'snils', 'fullName', 'addrLive', 'addrPost', 'position', 'confirmDoc', 'pep', 'pepKin'];
const CEO_SERVICE = ['position', 'confirmDoc', 'docType', 'pep', 'pepKin'];
const section = (row, prefix) => Object.keys(row).filter(k => k.startsWith(`${prefix}.`));

test('роли: отсутствующие секции не порождают пустых элементов', () => {
  const row = legal();
  const empty = Object.fromEntries([...section(row, 'ceo'), ...section(row, 'agent'), ...section(row, 'auth'), ...section(row, 'ben')].map(k => [k, '']));
  const r = convert({ ...row, ...empty }, 'LEGL', V2);
  assert.ok(r.ok, JSON.stringify(r.issues));
  assert.deepEqual(r.roles, { ceo: 'none', ben: 'none', agent: 'none' });
  assert.deepEqual(ROLE_TAGS.map(t => all(info(r), t).length), [0, 0, 0]);
  const noAgent = convert({ ...row, ...empty, 'agent.userType': C.model.dict.roles.agent.no }, 'LEGL', V2);
  assert.ok(noAgent.ok);
  assert.equal(noAgent.roles.agent, 'none');
});

test('роли: противоречия — ошибка строки с именем роли, фиктивное лицо не создаётся, текст сохраняется', () => {
  const row = legal();
  const R = C.model.dict.roles;
  const cases = [
    ['AGENT без лица, только полномочия', clear('agent', PERSON), 'agent', 'Представитель', /только документ полномочий/],
    ['NOAGENT с данными', { 'agent.userType': R.agent.no }, 'agent', 'Представитель', /NOAGENT/],
    ['полномочия без типа пользователя', { ...clear('agent', [...PERSON, 'userType', 'agentId', 'regDate']) }, 'agent', 'Представитель', /не указан тип пользователя/],
    ['отдельный бенефициар без данных', clear('ben', PERSON), 'ben', 'Бенефициар', /нет данных бенефициара/],
    ['собственный бенефициар с данными', { 'ben.kind': R.beneficiary.self }, 'ben', 'Бенефициар', /данные отдельного лица/],
    ['неизвестный признак при заполненной секции', { 'ben.kind': 'Не знаю' }, 'ben', 'Бенефициар', /неизвестное значение признака/],
    ['неполный ЕИО: только должность и служебные признаки', clear('ceo', PERSON.filter(k => !CEO_SERVICE.includes(k))), 'ceo', 'ЕИО', /неполный ЕИО/],
    ['ЕИО: ФИО без документа', clear('ceo', ['docType', 'docSeries', 'docNumber']), 'ceo', 'ЕИО', /вид документа «паспорт РФ», серия паспорта, номер паспорта/],
    ['ЕИО без паспорта', clear('ceo', ['docSeries', 'docNumber']), 'ceo', 'ЕИО', /серия паспорта, номер паспорта/],
  ];
  for (const [name, change, key, label, message] of cases) {
    const r = convert({ ...row, ...change }, 'LEGL', V2);
    assert.equal(r.ok, false, name);
    assert.ok(r.xsd.ok, `${name}: предварительный XML остаётся верным по XSD`);
    assert.equal(r.roles[key], 'error', name);
    const tag = { ceo: 'ОрганУправления', agent: 'Представитель', ben: 'Бенефициар' }[key];
    assert.equal(all(info(r), tag).length, 0, `${name}: роль не создана`);
    assert.ok(errorsOf(r).some(i => i.message.startsWith(`${label}: `) && message.test(i.message)), `${name}: ${JSON.stringify(errorsOf(r))}`);
    assert.ok(at(info(r), 'ИнаяИнф').includes(label), `${name}: доступные сведения сохранены текстом`);
  }
  // Неизвестный признак при пустой секции — только предупреждение.
  const quiet = convert({ ...row, ...clear('ben', PERSON), 'ben.owns25': '', 'ben.controls': '', 'ben.status': '', 'ben.confirmDoc': '', 'ben.kind': 'Не знаю' }, 'LEGL', V2);
  assert.ok(quiet.ok);
  assert.equal(quiet.roles.ben, 'warnText');
});

test('роли: документ, даты и повреждённые значения связанных лиц', () => {
  const row = legal();
  const r = (change, key) => { const res = convert({ ...row, ...change }, 'LEGL', V2); return [res, errorsOf(res).filter(i => i.field.startsWith(key))]; };

  const [foreign, e1] = r({ 'agent.docType': 'foreignPassport' }, 'agent');
  assert.match(e1[0].message, /^Представитель: вид документа «foreignPassport» не «passport»/);
  assert.equal(all(info(foreign), 'Представитель/СведенияФЛИП/СведДокУдЛичн/ВидДокКод').length, 0, 'чужой документ не выдан за паспорт');

  const [noDoc] = r({ 'ben.docType': '' }, 'ben');
  assert.equal(noDoc.ok, false);

  const [excel, e3] = r({ 'ceo.docNumber': '1,12E+05' }, 'ceo');
  assert.match(e3.map(i => i.message).join('\n'), /^ЕИО: номер паспорта «1,12E\+05»: значение повреждено при пересохранении в Excel, не выведено/m);
  assert.equal(excel.roles.ceo, 'error');

  const [, e4] = r({ 'ben.birthDate': '31.02.1980' }, 'ben');
  assert.match(e4[0].message, /^Бенефициар: дата «31\.02\.1980» не существует/);

  const [late, e5] = r({ 'auth.validTo': '01.01.2020' }, 'auth');
  assert.match(e5[0].message, /^Представитель: срок действия документа полномочий «01\.01\.2020» раньше даты выдачи «23\.04\.2024»/);
  assert.equal(late.ok, false);

  // Основной клиент: прежняя строгость (повреждённое Excel значение — предупреждение, а не ошибка).
  const [client] = r({ 'req.okpo': '8,3E+04' }, 'ul');
  assert.ok(client.issues.some(i => i.level === 'warn' && i.field === 'ul.okpo' && /повреждён при пересохранении в Excel/.test(i.message)));
});

test('тексты ролей: предел 2000 символов на каждое поле, целые пары, спецсимволы XML', () => {
  const row = legal({ 'agent.addrPost': 'X' });
  const base = at(info(convert(row, 'LEGL', V2)), 'Представитель/ДопИнфо').length;
  const fit = convert({ ...row, 'agent.addrPost': 'X'.repeat(2001 - base) }, 'LEGL', V2);
  assert.equal(at(info(fit), 'Представитель/ДопИнфо').length, 2000);
  assert.ok(fit.ok && !fit.issues.some(i => /не поместилось/.test(i.message)));

  // 2001 символ: последняя пара (ФИО полностью) не помещается и выбрасывается целиком.
  const over = convert({ ...row, 'agent.addrPost': 'X'.repeat(2002 - base) }, 'LEGL', V2);
  const text = at(info(over), 'Представитель/ДопИнфо');
  assert.ok(text.length < 2000 && text.endsWith('Полномочия по: 31.01.2025') && !text.includes('ФИО полностью'));
  assert.deepEqual(over.issues.filter(i => /не поместилось/.test(i.message)).map(i => i.message),
    ['Представитель: ДопИнфо: не поместилось в 2000 символов, не выведено: «ФИО полностью» (agent.fullName)']);
  assert.ok(over.ok, 'длина — предупреждение');

  // Слишком длинное значение не разрезается: его пара пропускается, следующие сохраняются.
  const huge = convert({ ...row, 'agent.addrPost': 'X'.repeat(2001) }, 'LEGL', V2);
  const kept = at(info(huge), 'Представитель/ДопИнфо');
  assert.ok(!kept.includes('Почтовый адрес') && kept.includes('Документ полномочий: Доверенность') && kept.includes('ФИО полностью'));
  assert.ok(huge.issues.some(i => /не поместилось.*\(agent\.addrPost\)/.test(i.message)));
  assert.ok(at(info(huge), 'ИнаяИнф').length <= 2000);

  const special = convert({ ...row, 'agent.addrPost': `<a & b> "c" 'd'` }, 'LEGL', V2);
  assert.ok(special.xsd.ok);
  assert.match(at(info(special), 'Представитель/ДопИнфо'), /Почтовый адрес: <a & b> "c" 'd'/);
  assert.ok(special.xml.includes('&lt;a &amp; b&gt;'));
});

test('ошибки загрузки: сдвинутый заголовок в v2 не конвертируется, пропущенные строки попадают в отчёт', () => {
  const name = 'legal_registered_users_profile_info.csv';
  const table = csv.parse(read(name));
  const shifted = csv.stringify([table[0].map((h, i) => (i === 5 ? 'Сдвиг' : h)), ...table.slice(1)]);
  const loaded = load(shifted, name);
  assert.ok(loaded.issues.some(i => i.level === 'error' && i.line === 1));
  assert.equal(convertAll(loaded).length, 2, 'v1 работает по-прежнему');
  assert.deepEqual(convertAll(loaded, V2), []);
  const files = exporter.files([], { schemaVersion: 'v2', loadIssues: loaded.issues });
  assert.deepEqual(files.map(f => f.name), ['отчёт_v2.csv']);
  assert.match(files[0].text, /ошибка загрузки.*Сдвиг/);

  const skipped = csv.stringify([table[0], table[1], table[2].slice(0, 10)]);
  const partial = load(skipped, name);
  assert.equal(partial.rows.length, 1);
  const results = convertAll(partial, V2);
  const report = csv.parse(exporter.report(results, { schemaVersion: 'v2', loadIssues: partial.issues }));
  assert.equal(report[0][0], 'Версия XSD');
  assert.ok(report.some(line => line.includes('ошибка загрузки') && line.join(';').includes('строка 3')));
  assert.ok(report.slice(1).every(line => line[0] === 'v2'));
});

test('выгрузка v2: готовность к импорту отличается от валидности XSD, архив только из готовых XML', () => {
  const ok = legal();
  const bad = legal({ 'agent.userType': C.model.dict.roles.agent.no, $line: 3 });
  const results = [convert(ok, 'LEGL', V2), convert(bad, 'LEGL', V2)];
  assert.ok(results[1].xsd.ok && !results[1].ok);
  const options = { schemaVersion: 'v2', loadIssues: [] };
  const names = exporter.files(results, options).map(f => f.name);
  assert.deepEqual(names, [results[0].fileName, 'отчёт_v2.csv']);
  assert.deepEqual(exporter.names('v2'), { archive: 'clientinfo_xml_v2.zip', report: 'отчёт_v2.csv' });
  assert.deepEqual(exporter.names(), { archive: 'clientinfo_xml.zip', report: 'отчёт.csv' });

  const zip = Buffer.from(exporter.archive(results, options));
  assert.equal(zip.toString('latin1').split('PK\x03\x04').length - 1, 2, 'в архиве XML и отчёт');
  assert.ok(zip.includes(Buffer.from(results[0].fileName)) && zip.includes(Buffer.from('отчёт_v2.csv')));
  assert.ok(!zip.includes(Buffer.from(`${results[1].fileName}`)) || results[0].fileName === results[1].fileName);

  const report = csv.parse(exporter.report(results, options));
  const rejected = report.filter(line => line[7] === 'нет, не включён в архив');
  assert.ok(rejected.length > 0 && rejected.every(line => line[6] === 'пройдена' && line[5] === '3'));
  assert.ok(rejected.some(line => line[9] === 'ошибка данных' && /^Представитель: /.test(line[11])));
  assert.ok(report.some(line => line[7] === 'да' && line[8] === 'ОрганУправления, Представитель, Бенефициар'));

  // v1: прежний состав — все XML, даже с ошибками, и прежнее имя отчёта. Одинаковый идентификатор — разные имена файлов.
  const v1 = C.services.convert.assignNames([convert(ok, 'LEGL'), convert(bad, 'LEGL')]);
  assert.deepEqual(exporter.files(v1).map(f => f.name), [v1[0].fileName, v1[1].fileName, 'отчёт.csv']);
  assert.notEqual(v1[0].fileName, v1[1].fileName);
});

/* ---------- Исправления по ревью: загрузка, имена файлов, версия выгрузки, паспорта ролей, гражданство ---------- */

const { spawnSync } = require('node:child_process');
const os = require('node:os');
const hasXmllint = spawnSync('xmllint', ['--version']).status === 0;
/** Вердикт xmllint по схеме версии для одного XML. */
const xmllintOk = (text, version) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'comita-v2-'));
  try {
    const file = path.join(dir, 'client.xml');
    fs.writeFileSync(file, text);
    return spawnSync('xmllint', ['--noout', '--schema', path.join(__dirname, '..', 'schemas', version, 'CLIENTINFO.xsd'), file]).status === 0;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
};
/** Имена записей ZIP из центрального каталога. */
const zipNames = bytes => {
  const b = Buffer.from(bytes), out = [];
  for (let i = b.indexOf('PK\x01\x02', 0, 'latin1'); i >= 0; i = b.indexOf('PK\x01\x02', i + 4, 'latin1')) {
    out.push(b.toString('utf8', i + 46, i + 46 + b.readUInt16LE(i + 28)));
  }
  return out;
};
/** Тексты всех потомков узла с тегом (на любой глубине). */
const tagged = (node, tag) => node.children.flatMap(c => [...(c.tag === tag ? [c.text] : []), ...tagged(c, tag)]);
const LEGAL2 = 'legal_registered_users2_profile_info.csv';
/** Строка образца LEGL как массив ячеек с собственным идентификатором и правками по номерам колонок. */
const cellsOf = (id, changes = {}) => {
  const [, row] = csv.parse(read(LEGAL2));
  const cells = [...row];
  cells[2] = id;
  for (const [i, v] of Object.entries(changes)) cells[i] = v;
  return cells;
};

test('загрузка: число ячеек строки строго равно заголовку, иначе ошибка и пропуск только этой строки', () => {
  const [header] = csv.parse(read(LEGAL2));
  assert.equal(header.length, 111);
  const full = cellsOf('w-1');
  const lines = [
    header,
    full,                                                   // 2: 111 — верно
    cellsOf('w-2').slice(0, 110),                           // 3: 110 — потерян «;»
    cellsOf('w-3', { 4: 'ООО «Альфа; Бета»' }),             // 4: «;» внутри кавычек — одна ячейка
    [...cellsOf('w-4'), ''],                                // 5: 112 — лишний «;» в конце
    [...full.slice(0, 110), 'лишнее', full[110]],           // 6: 112 — лишняя ячейка перед последней
    cellsOf('w-6'),                                         // 7: верно
  ];
  const text = csv.stringify(lines);
  assert.ok(text.includes('"ООО «Альфа; Бета»"'), 'значение с «;» записано в кавычках');
  const loaded = load(text, LEGAL2);
  assert.deepEqual(loaded.rows.map(r => r.$line), [2, 4, 7]);
  assert.equal(loaded.rows[1]['main.fullName'], 'ООО «Альфа; Бета»');
  const errors = loaded.issues.filter(i => i.level === 'error');
  assert.deepEqual(errors.map(i => i.line), [3, 5, 6]);
  assert.match(errors[0].message, /строка 3: 110 ячеек, а в заголовке 111 \(не хватает 1\).*строка пропущена/);
  assert.match(errors[1].message, /строка 5: 112 ячеек, а в заголовке 111 \(лишних 1\)/);
  assert.match(errors[2].message, /строка 6: 112 ячеек, а в заголовке 111 \(лишних 1\)/);
  assert.ok(loaded.issues.every(i => i.file === LEGAL2));

  for (const options of [{}, V2]) {
    const results = convertAll(loaded, options);
    assert.deepEqual(results.map(r => r.line), [2, 4, 7]);
    assert.ok(results.every(r => r.ok), JSON.stringify(results.map(r => errorsOf(r))));
  }
  const report = csv.parse(exporter.report(convertAll(loaded, V2), { schemaVersion: 'v2', loadIssues: loaded.issues }));
  assert.equal(report[0][12], 'Файл csv');
  assert.ok(report.slice(1).every(line => line[12] === LEGAL2), 'файл указан и у замечаний загрузки, и у клиентов');
  assert.equal(report.filter(line => line[9] === 'ошибка загрузки').length, 3);
});

test('загрузка: недопустимый в XML символ — ошибка и пропуск строки; VT и FF заменяются пробелом', () => {
  const [header] = csv.parse(read(LEGAL2));
  const text = csv.stringify([
    header,
    cellsOf('c-1', { 4: 'ООО\u0001Ромашка' }),
    cellsOf('c-2', { 4: 'ООО\u000BРомашка\u000C', 5: 'Ромашка\u000Cплюс' }),
    cellsOf('c-3', { 36: '12\u001F34', 5: 'A\u0008' }),
  ]);
  const loaded = load(text, LEGAL2);
  assert.deepEqual(loaded.rows.map(r => r.$line), [3]);
  assert.equal(loaded.rows[0]['main.fullName'], 'ООО Ромашка');
  assert.equal(loaded.rows[0]['main.shortName'], 'Ромашка плюс');
  const errors = loaded.issues.filter(i => i.level === 'error');
  assert.deepEqual(errors.map(i => i.line), [2, 4]);
  assert.match(errors[0].message, /строка 2: недопустимый в XML символ — колонка 5 «[^»]+» \(U\+0001\); строка пропущена/);
  assert.match(errors[1].message, /колонка 6 «[^»]+» \(U\+0008\), колонка 37 «[^»]+» \(U\+001F\)/);

  for (const version of ['v1', 'v2']) {
    const [r] = convertAll(loaded, { schemaVersion: version });
    assert.ok(r.ok && r.xsd.ok, JSON.stringify(errorsOf(r)));
    assert.equal(xml.invalidChar(r.xml), null);
    assert.ok(r.xml.includes('ООО Ромашка'));
    assert.doesNotThrow(() => xml.parse(r.xml));
    if (hasXmllint) assert.ok(xmllintOk(r.xml, version), `${version}: xmllint`);
  }
});

test('имена XML: повтор идентификатора, регистр и совпадение после замены символов — уникальные имена и предупреждение', () => {
  const ids = [['a/b', 2], ['a b', 3], ['X1', 4], ['x1', 5], ['a__r2', 6], ['a', 7], ['a', 8], ['solo', 9]];
  const results = ids.map(([id, line]) => convert(legal({ 'main.userId': id, $line: line }), 'LEGL', V2));
  C.services.convert.assignNames(results);
  assert.deepEqual(results.map(r => r.fileName), [
    'LEGL_a_b__r2_v2.xml', 'LEGL_a_b__r3_v2.xml', 'LEGL_X1__r4_v2.xml', 'LEGL_x1__r5_v2.xml',
    'LEGL_a__r2_v2.xml', 'LEGL_a__r7_v2.xml', 'LEGL_a__r8_v2.xml', 'LEGL_solo_v2.xml',
  ]);
  const named = results.map(r => r.issues.filter(i => i.kind === 'name'));
  assert.deepEqual(named.map(list => list.length), [1, 1, 1, 1, 0, 1, 1, 0]);
  assert.ok(named[0][0].level === 'warn' && /совпадает с другими клиентами партии \(строка 3\).*файл назван LEGL_a_b__r2_v2\.xml/.test(named[0][0].message));
  assert.ok(results.every(r => r.ok), 'предупреждение об имени не отменяет готовность');

  // Повторный вызов (пересчёт в интерфейсе) не плодит предупреждений и не меняет имена.
  const before = JSON.stringify(results.map(r => [r.fileName, r.issues]));
  C.services.convert.assignNames(results);
  assert.equal(JSON.stringify(results.map(r => [r.fileName, r.issues])), before);

  // Совпадение с уже занятым именем: к имени добавляется номер.
  const taken = [convert(legal({ 'main.userId': 'a__r2', $line: 9 }), 'LEGL', V2), ...[2, 3].map(line => convert(legal({ 'main.userId': 'a', $line: line }), 'LEGL', V2))];
  assert.deepEqual(C.services.convert.assignNames(taken).map(r => r.fileName), ['LEGL_a__r2_v2.xml', 'LEGL_a__r2_2_v2.xml', 'LEGL_a__r3_v2.xml']);

  // Несколько исходных файлов: в имени номер файла и строки, в предупреждении — файл и строка.
  const two = [1, 2].map(sourceNo => Object.assign(convert(legal({ $line: 2 }), 'LEGL'), { sourceNo }));
  C.services.convert.assignNames(two);
  assert.deepEqual(two.map(r => r.fileName), ['LEGL_8a8675e8-e3fa-49b0-3005-067cad3d2c17__f1_r2.xml', 'LEGL_8a8675e8-e3fa-49b0-3005-067cad3d2c17__f2_r2.xml']);
  assert.match(two[0].issues.find(i => i.kind === 'name').message, /\(файл 2, строка 2\)/);

  // Архив: все записи уникальны и совпадают с составом выгрузки.
  const files = exporter.files(results, V2).map(f => f.name);
  const inZip = zipNames(exporter.archive(results, V2));
  assert.deepEqual(inZip, files);
  assert.equal(new Set(inZip.map(n => n.toLowerCase())).size, inZip.length);
  assert.equal(inZip.length, results.length + 1);
});

test('выгрузка: повтор имён файлов (в том числе по регистру) — ошибка, а не перезапись', () => {
  const pair = [convert(legal(), 'LEGL', V2), convert(legal({ $line: 3 }), 'LEGL', V2)];
  assert.equal(pair[0].fileName, pair[1].fileName);
  assert.throws(() => exporter.files(pair), /повторяются имена файлов \(LEGL_8a8675e8-e3fa-49b0-3005-067cad3d2c17_v2\.xml\)/);
  assert.throws(() => exporter.archive(pair), /повторяются имена файлов/);
  pair[1].fileName = pair[1].fileName.toUpperCase();
  assert.throws(() => exporter.files(pair), /повторяются имена файлов/);
});

test('выгрузка: версия берётся из результатов; смешанная партия и расхождение с явной версией — ошибка', () => {
  const ok = convert(legal(), 'LEGL', V2);
  const bad = convert(legal({ 'main.userId': 'other', 'agent.userType': C.model.dict.roles.agent.no, $line: 3 }), 'LEGL', V2);
  assert.ok(ok.ok && !bad.ok);
  assert.deepEqual(exporter.files([ok, bad]).map(f => f.name), [ok.fileName, 'отчёт_v2.csv'], 'без опций: v2-состав и имя отчёта');
  assert.equal(csv.parse(exporter.report([ok, bad]))[0][0], 'Версия XSD');
  assert.deepEqual(zipNames(exporter.archive([ok, bad])), [ok.fileName, 'отчёт_v2.csv']);

  const v1 = convert(legal({ 'main.userId': 'v1' }), 'LEGL');
  assert.throws(() => exporter.files([ok, v1]), /разных версий XSD \(v2, v1\)/);
  assert.throws(() => exporter.files([ok], { schemaVersion: 'v1' }), /построены по XSD v2, а выгрузка запрошена для v1/);
  assert.throws(() => exporter.report([v1], { schemaVersion: 'v2' }), /построены по XSD v1/);
  assert.throws(() => exporter.files([ok], { schemaVersion: 'v3' }), /Неизвестная версия XSD/);
  assert.deepEqual(exporter.files([]).map(f => f.name), ['отчёт.csv']);
  assert.deepEqual(exporter.files([v1]).map(f => f.name), [v1.fileName, 'отчёт.csv']);
});

test('паспорт связанного лица: ничего не дописывается и не обрезается; длиннее XSD — ошибка роли, короче — предупреждение', () => {
  const long = '1'.repeat(55);
  const r = convert(legal({ 'ceo.docNumber': long }), 'LEGL', V2);
  assert.equal(r.roles.ceo, 'error');
  assert.ok(r.xsd.ok && !r.ok);
  assert.ok(errorsOf(r).some(i => i.field === 'ceo.docNumber' && /НомДок: значение «1{55}» длиннее 50 символов \(ограничение XSD\), не обрезано/.test(i.message)));
  assert.equal(all(info(r), 'ОрганУправления').length, 0, 'роль не создана');
  assert.deepEqual((r.xml.match(/1{50,}/g) || []).map(s => s.length), [55], 'номер целиком только в «Иной информации», без обрезанной копии');
  assert.ok(/1{55}/.test(at(info(r), 'ИнаяИнф')));

  const longSeries = convert(legal({ 'agent.docSeries': '7'.repeat(51) }), 'LEGL', V2);
  assert.equal(longSeries.roles.agent, 'error');
  assert.ok(errorsOf(longSeries).some(i => /СерияДок: значение «7{51}» длиннее 50 символов/.test(i.message)));

  const short = convert(legal({ 'ceo.docNumber': '12345' }), 'LEGL', V2);
  assert.ok(short.ok && short.xsd.ok);
  assert.equal(short.roles.ceo, 'created');
  assert.ok(short.issues.some(i => i.level === 'warn' && i.field === 'ceo.docNumber' && /5 цифр вместо 6.*ведущие нули не дописываются/.test(i.message)));
  assert.deepEqual(all(info(short), 'ОрганУправления').flatMap(n => tagged(n, 'НомДок')), ['12345']);

  const letters = convert(legal({ 'ceo.docNumber': '12A456' }), 'LEGL', V2);
  assert.ok(letters.ok && letters.issues.some(i => i.level === 'warn' && i.field === 'ceo.docNumber'));
  assert.deepEqual(all(info(letters), 'ОрганУправления').flatMap(n => tagged(n, 'НомДок')), ['12A456']);
});

test('гражданство вне ОКСМ: ВидГражданства не выводится (v1 и v2), XML проходит XSD', () => {
  const prsn = sample('prsn_registered_users_profile_info.csv').rows[0];
  const person = convert({ ...prsn, 'main.citizenship': 'ZZZ' }, 'PRSN');
  assert.ok(person.xsd.ok, JSON.stringify(person.xsd.errors));
  assert.equal(tagged(info(person), 'ВидГражданства').length, 0);
  assert.ok(person.issues.some(i => i.level === 'warn' && /«ZZZ» не найдено в справочнике ОКСМ/.test(i.message)));
  assert.equal(tagged(info(convert(prsn, 'PRSN')), 'ВидГражданства').length, 1, 'для страны из ОКСМ — по-прежнему выводится');

  const ceo = convert(legal({ 'ceo.citizenship': 'ZZZ' }), 'LEGL', V2);
  assert.ok(ceo.ok && ceo.xsd.ok);
  assert.equal(all(info(ceo), 'ОрганУправления').flatMap(n => tagged(n, 'ВидГражданства')).length, 0);
  assert.ok(all(info(convert(legal(), 'LEGL', V2)), 'ОрганУправления').flatMap(n => tagged(n, 'ВидГражданства')).length > 0);
});
