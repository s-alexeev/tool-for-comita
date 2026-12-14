'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../node-loader.js');
const { generate } = C.services.generate;
const { load } = C.services.load;
const { convertAll } = C.services.convert;
const s = C.core.checksums;

const today = new Date(2026, 10, 13);
const TYPES = ['PRSN', 'BUSN', 'LEGL'];
const parseDate = v => { const [d, m, y] = v.split('.').map(Number); return Date.UTC(y, m - 1, d); };

test('генератор: число строк, заголовки и повторяемость по зерну', () => {
  for (const type of TYPES) {
    const a = generate({ type, count: 25, seed: 3, today });
    const table = C.core.csv.parse(a.text);
    assert.equal(table.length, 26);
    assert.deepEqual(table[0], C.model.input.byType[type].columns.map(c => c.header));
    assert.equal(a.text, generate({ type, count: 25, seed: 3, today }).text);
    assert.notEqual(a.text, generate({ type, count: 25, seed: 4, today }).text);
  }
});

test('генератор → конвертер: чистые данные проходят XSD без единого замечания', () => {
  for (const type of TYPES) {
    const file = generate({ type, count: 400, seed: 11, today });
    const loaded = load(file.text, file.fileName);
    assert.deepEqual(loaded.issues, []);
    assert.equal(loaded.rows.length, 400);
    for (const r of convertAll(loaded)) {
      assert.ok(r.ok, JSON.stringify(r.xsd.errors));
      assert.deepEqual(r.issues, [], r.fileName);
    }
  }
});

test('генератор: контрольные суммы и согласованность значений', () => {
  const okato = C.model.dict.regions.codeByName;
  for (const type of TYPES) {
    const file = generate({ type, count: 300, seed: 21, today });
    for (const row of load(file.text, file.fileName).rows) {
      assert.ok(s.checkAccount(row['bank.account'], row['bank.bik']), 'расчётный счёт');
      assert.ok(s.checkAccount(row['bank.corrAccount'], row['bank.bik'], true), 'корсчёт');
      assert.ok(parseDate(row['reg.applyDate']) <= parseDate(row['reg.identDate']));
      assert.ok(parseDate(row['reg.identDate']) <= parseDate(row['reg.regDate']));
      const who = type === 'LEGL' ? 'ceo' : 'main';
      assert.ok(s.checkInn(row[`${who}.inn`]) && row[`${who}.inn`].length === 12);
      assert.match(row[`${who}.docDeptCode`], /^\d{3}-\d{3}$/);
      assert.match(row[`${who}.docNumber`], /^\d{6}$/);
      const age = (parseDate(row[`${who}.docIssueDate`]) - parseDate(row[`${who}.birthDate`])) / (365.25 * 86400000);
      assert.ok(age >= 14 && parseDate(row[`${who}.docIssueDate`]) <= today.getTime(), 'паспорт выдан после 14 лет и не в будущем');
      const parts = row[`${who}.addrReg`].split(',').map(v => v.trim());
      assert.equal(parts.length, 9);
      assert.equal(row[`${who}.docSeries`].slice(0, 2), okato(parts[1]), 'серия паспорта начинается с кода региона');
      if (type !== 'LEGL') assert.ok(s.checkSnils(row['main.snils']));
      if (type === 'BUSN') {
        assert.ok(s.checkOgrn(row['ip.ogrnip']) && row['ip.ogrnip'].length === 15);
        assert.ok(parseDate(row['ip.regDate']) >= parseDate(row['main.birthDate']) + 18 * 365 * 86400000, 'ИП зарегистрирован совершеннолетним');
      }
      if (type === 'LEGL') {
        assert.ok(s.checkInn(row['req.inn']) && row['req.inn'].length === 10);
        assert.ok(s.checkOgrn(row['req.ogrn']) && row['req.ogrn'].length === 13);
        assert.ok(s.checkOkpo(row['req.okpo']));
        assert.match(row['req.kpp'], /^\d{9}$/);
      }
    }
  }
});

test('генератор: «грязные» данные дают предупреждения, но XML остаётся верным', () => {
  for (const type of TYPES) {
    const file = generate({ type, count: 300, seed: 31, dirty: true, today });
    const results = convertAll(load(file.text, file.fileName));
    assert.ok(results.every(r => r.ok));
    const messages = results.flatMap(r => r.issues.map(i => i.message)).join('\n');
    for (const expected of [/повреждено при пересохранении в Excel/, /пропущен Район/, /без разбора/, /восстановлены ведущие нули/]) assert.match(messages, expected);
  }
});

// ---------- сценарии и искажения связанных лиц (профиль v2) ----------
const crypto = require('node:crypto');
const ROLE_LABEL = { ceo: 'ЕИО', ben: 'Бенефициар', agent: 'Представитель' };
const ROLE_PREFIXES = ['ceo.', 'ben.', 'agent.', 'auth.'];
const rowsOf = file => load(file.text, file.fileName).rows;
const tally = results => results.reduce((acc, r) => {
  for (const [key, state] of Object.entries(r.roles)) acc[key] = [...new Set([...(acc[key] || []), state])].sort();
  return acc;
}, {});

test('генератор: обычный режим даёт те же файлы, что и до появления сценариев', () => {
  // Отпечатки sha256 (первые 16 знаков), снятые до изменений: count 7, сегодня 15.01.2026.
  const expected = {
    'PRSN/false/1': '2e085c0c5de0c84a', 'PRSN/true/42': '84a3a8548de68fe1', 'BUSN/false/777': '219c2c5c36b08eab',
    'BUSN/true/1': '69c3ced9c0bae31b', 'LEGL/false/42': 'e97d166bd2aadb82', 'LEGL/true/777': '882d188aa85536a5',
  };
  for (const [key, hash] of Object.entries(expected)) {
    const [type, dirty, seed] = key.split('/');
    const options = { type, count: 7, seed: Number(seed), dirty: dirty === 'true', today: new Date(2026, 0, 15) };
    const file = generate(options);
    assert.equal(crypto.createHash('sha256').update(file.text).digest('hex').slice(0, 16), hash, key);
    assert.equal(generate({ ...options, faults: false }).text, file.text, `${key}: faults: false — обычный режим`);
    assert.ok(!('faults' in file));
  }
});

test('генератор: каждый сценарий ролей проходит обе схемы без замечаний и даёт нужный состав ролей', () => {
  const want = {
    noRoles: { ceo: ['none'], ben: ['none'], agent: ['none'] },
    allRoles: { ceo: ['created'], ben: ['created'], agent: ['created'] },
    separateBen: { ben: ['created'] },
    agent: { agent: ['created'] },
    sameName: { ceo: ['created'], ben: ['created'], agent: ['created'] },
  };
  for (const type of TYPES) {
    for (const [scenario, roles] of Object.entries(want)) {
      const file = generate({ type, count: 40, seed: 13, today, scenario });
      const loaded = load(file.text, file.fileName);
      assert.deepEqual(loaded.issues, []);
      for (const schemaVersion of ['v1', 'v2']) {
        const results = convertAll(loaded, { schemaVersion });
        for (const r of results) {
          assert.ok(r.ok, `${type}/${scenario}/${schemaVersion}: ${JSON.stringify(r.xsd.errors)}`);
          assert.deepEqual(r.issues, [], `${type}/${scenario}/${schemaVersion}`);
        }
        if (schemaVersion !== 'v2') continue;
        const got = tally(results);
        for (const [key, states] of Object.entries(roles)) if (key in got) assert.deepEqual(got[key], states, `${type}/${scenario}: ${key}`);
        assert.equal('ceo' in got, type === 'LEGL');
      }
      if (scenario === 'sameName') {
        for (const row of loaded.rows) {
          const who = type === 'LEGL' ? 'ceo' : 'main';
          const name = p => ['lastName', 'firstName', 'middleName'].map(k => row[`${p}.${k}`]).join(' ');
          const passport = p => `${row[`${p}.docSeries`]} ${row[`${p}.docNumber`]}`;
          assert.ok(name('ben') === name(who) && name('agent') === name(who), 'одинаковые ФИО');
          assert.equal(new Set([who, 'ben', 'agent'].map(passport)).size, 3, 'паспорта разные');
        }
      }
    }
  }
});

test('генератор: сценарий меняет только секции ролей, остальные колонки совпадают с обычным режимом', () => {
  for (const type of TYPES) {
    const plain = rowsOf(generate({ type, count: 50, seed: 8, today }));
    for (const scenario of Object.keys(C.generator.scenarios.SCENARIOS)) {
      const shaped = rowsOf(generate({ type, count: 50, seed: 8, today, scenario }));
      const changed = new Set();
      plain.forEach((row, i) => { for (const key of Object.keys(row)) if (row[key] !== shaped[i][key]) changed.add(key); });
      assert.deepEqual([...changed].filter(key => !ROLE_PREFIXES.some(p => key.startsWith(p))), [], `${type}/${scenario}`);
      assert.ok(changed.size > 0, `${type}/${scenario}: роли изменились`);
    }
  }
});

test('генератор: искажения ролей воспроизводимы, каждая строка даёт в v2 ожидаемый уровень замечания', () => {
  const R = C.generator.scenarios.FAULTS;
  for (const type of TYPES) {
    const file = generate({ type, count: 72, seed: 17, today, faults: true });
    assert.equal(file.text, generate({ type, count: 72, seed: 17, today, faults: true }).text);
    assert.deepEqual(file.faults, generate({ type, count: 72, seed: 17, today, faults: true }).faults);
    assert.deepEqual(file.faults, generate({ type, count: 72, seed: 17, today, faults: Object.keys(R), scenario: 'allRoles' }).faults);
    assert.equal(file.faults.length, 72);
    const covered = new Set(file.faults.map(f => `${f.kind}/${f.name}/${f.role}`));
    for (const [kind, variants] of Object.entries(R)) {
      for (const v of variants.filter(x => !x.types || x.types.includes(type))) {
        assert.ok([...covered].some(c => c.startsWith(`${kind}/${v.name}/`)), `${type}: ${kind}/${v.name} не встретилось`);
      }
    }
    assert.ok(!file.faults.some(f => f.role === 'ceo' && type !== 'LEGL'), 'у ФЛ и ИП нет ЕИО');

    const loaded = load(file.text, file.fileName);
    assert.deepEqual(loaded.issues, []);
    const v2 = convertAll(loaded, { schemaVersion: 'v2' });
    const v1 = convertAll(loaded);
    for (const [i, fault] of file.faults.entries()) {
      const r = v2[i];
      const what = `${type} строка ${fault.line}: ${fault.kind}/${fault.name}/${fault.role}`;
      assert.equal(r.line, fault.line);
      assert.ok(r.xsd.ok, `${what}: XML верен по XSD`);
      const mine = r.issues.filter(x => x.message.startsWith(`${ROLE_LABEL[fault.role]}: `));
      assert.ok(mine.some(x => x.level === fault.expect), `${what}: ${JSON.stringify(r.issues)}`);
      assert.equal(r.ok, fault.expect !== 'error', what);
      assert.ok(v1[i].xsd.ok, `${what}: v1 по-прежнему строит верный XML`);
    }
  }
});

test('генератор: неизвестный сценарий или вид искажения — понятная ошибка', () => {
  assert.throws(() => generate({ type: 'PRSN', scenario: 'everything' }),
    /^Error: Неизвестный сценарий генерации «everything». Допустимо: noRoles, allRoles, separateBen, agent, sameName$/);
  assert.throws(() => generate({ type: 'PRSN', faults: ['role', 'typo'] }),
    /^Error: Неизвестный вид искажения «typo». Допустимо: role, passport, dates, length$/);
  assert.throws(() => generate({ type: 'PRSN', scenario: '' }), /Неизвестный сценарий генерации «»/);
});
