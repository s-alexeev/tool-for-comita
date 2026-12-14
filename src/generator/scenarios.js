/* Сценарии и искажения связанных лиц (ЕИО, бенефициар, представитель) — для проверки профиля v2.
   Обычный режим их не использует. Сценарий меняет состав ролей уже созданного клиента, искажение портит
   секции ролей в готовой строке csv. Оба работают от отдельного генератора с производным зерном, поэтому
   основная последовательность случайных чисел и файлы существующих режимов не меняются. */
(function (C) {
  'use strict';
  const E = C.generator.entities;
  const D = C.generator.data;
  const R = C.model.dict.roles;

  /** Производное зерно для сценариев и искажений. */
  const seedOf = seed => ((Number(seed) || 0) ^ 0x9E3779B9) >>> 0;

  const otherBeneficiary = (rnd, ctx) => ({
    kind: R.beneficiary.other, owns25: rnd.pick(['Да', 'Нет']), controls: rnd.pick(['Да', 'Нет']),
    status: rnd.pick(D.beneficiary.statuses), confirmDoc: rnd.pick(D.beneficiary.documents),
    person: E.person(rnd, ctx),
  });
  const withAgent = (c, rnd, ctx) => { c.agent = E.agent(rnd, 'LEGL', c.reg, ctx); };  // для LEGL представитель есть всегда
  const allRoles = (c, rnd, ctx) => { c.ben = otherBeneficiary(rnd, ctx); withAgent(c, rnd, ctx); };

  /** Одинаковые ФИО у всех лиц роли и клиента (у ЮЛ — как у ЕИО), паспорта разные. */
  function sameName(c, rnd, ctx) {
    allRoles(c, rnd, ctx);
    const base = c.org ? c.org.ceo : c.person;
    const used = new Set([`${base.docSeries} ${base.docNumber}`]);
    for (const p of [c.ben.person, c.agent.person]) {
      Object.assign(p, { lastName: base.lastName, firstName: base.firstName, middleName: base.middleName });
      p.fullName = `${p.lastName} ${p.firstName} ${p.middleName}`;
      while (used.has(`${p.docSeries} ${p.docNumber}`)) p.docNumber = String(rnd.int(100000, 999999));
      used.add(`${p.docSeries} ${p.docNumber}`);
    }
  }

  /** Сценарии состава ролей: (клиент, rnd, ctx) → меняет клиента на месте. */
  const SCENARIOS = {
    noRoles(c) {                                       // секции ролей пусты целиком
      c.ben = { person: {} };
      c.agent = { person: {}, authority: {} };
      if (c.org) c.org.ceo = {};
    },
    allRoles,                                          // ЮЛ: ЕИО + отдельный бенефициар + представитель; ФЛ, ИП: бенефициар + представитель
    separateBen(c, rnd, ctx) { c.ben = otherBeneficiary(rnd, ctx); },
    agent: withAgent,                                  // представитель есть (в том числе у ФЛ и ИП)
    sameName,
  };

  // ---------- искажения строки csv ----------
  const PERSON = ['lastName', 'firstName', 'middleName', 'birthDate', 'birthPlace', 'citizenship', 'addrReg', 'docType',
    'docSeries', 'docNumber', 'docIssueDate', 'docDeptCode', 'docIssuer', 'inn', 'phone', 'email', 'snils', 'fullName', 'addrLive', 'addrPost'];
  const clear = (row, prefix, keys = PERSON) => keys.forEach(k => { if (`${prefix}.${k}` in row) row[`${prefix}.${k}`] = ''; });
  /** Запись только в существующую колонку: искажение не должно пропасть молча. */
  const set = (row, key, value) => {
    if (!(key in row)) throw new Error(`искажение ссылается на отсутствующую колонку ${key}`);
    row[key] = typeof value === 'function' ? value(row[key]) : value;
  };
  const LONG = Array.from({ length: 300 }, (_, i) => `корпус ${i + 1}`).join(', ');   // длиннее 2000 символов

  /** Варианты искажений: { role, apply(row), expect } — expect: 'error' | 'warn' (что должен выдать v2). */
  const FAULTS = {
    role: [
      { name: 'агент без лица, только полномочия', role: 'agent', expect: 'error', apply: r => clear(r, 'agent') },
      { name: 'NOAGENT с данными представителя', role: 'agent', expect: 'error', apply: r => set(r, 'agent.userType', R.agent.no) },
      { name: 'собственный бенефициар с данными лица', role: 'ben', expect: 'error', apply: r => set(r, 'ben.kind', R.beneficiary.self) },
      { name: 'отдельный бенефициар без данных', role: 'ben', expect: 'error', apply: r => clear(r, 'ben') },
      { name: 'неизвестный признак бенефициара', role: 'ben', expect: 'error', apply: r => set(r, 'ben.kind', 'Не определён') },
      { name: 'неполный ЕИО', role: 'ceo', types: ['LEGL'], expect: 'error', apply: r => clear(r, 'ceo') },
    ],
    passport: [
      { name: 'пустой паспорт', expect: 'error', apply: (r, p) => clear(r, p, ['docSeries', 'docNumber']) },
      { name: 'неизвестный документ', expect: 'error', apply: (r, p) => set(r, `${p}.docType`, 'foreignPassport') },
      { name: 'серия повреждена Excel', expect: 'error', apply: (r, p) => set(r, `${p}.docSeries`, '4,5E+03') },
      { name: 'номер из 5 цифр', expect: 'warn', apply: (r, p) => set(r, `${p}.docNumber`, v => v.slice(1)) },
    ],
    dates: [
      { name: 'несуществующая дата рождения', expect: 'error', apply: (r, p) => set(r, `${p}.birthDate`, '31.02.1980') },
      { name: 'полномочия заканчиваются раньше выдачи', role: 'agent', expect: 'error', apply: r => set(r, 'auth.validTo', '01.01.2000') },
      { name: 'несуществующая дата документа полномочий', role: 'agent', expect: 'error', apply: r => set(r, 'auth.issueDate', '30.02.2024') },
    ],
    length: [
      { name: 'текст длиннее 2000 символов', role: 'agent', expect: 'warn', apply: r => set(r, 'agent.addrPost', LONG) },
      { name: 'текст длиннее 2000 символов', role: 'ben', expect: 'warn', apply: r => set(r, 'ben.confirmDoc', LONG) },
    ],
  };
  const KINDS = Object.keys(FAULTS);
  const rolesOf = type => (type === 'LEGL' ? ['ceo', 'ben', 'agent'] : ['ben', 'agent']);

  /** Проверяет параметры генерации. @returns {{ scenario, faults: string[] }} */
  function check({ scenario, faults }) {
    if (scenario !== undefined && !SCENARIOS[scenario]) {
      throw new Error(`Неизвестный сценарий генерации «${scenario}». Допустимо: ${Object.keys(SCENARIOS).join(', ')}`);
    }
    const list = faults === undefined || faults === false ? [] : faults === true ? KINDS : [].concat(faults);
    for (const f of list) if (!FAULTS[f]) throw new Error(`Неизвестный вид искажения «${f}». Допустимо: ${KINDS.join(', ')}`);
    return { scenario, faults: list };
  }

  /** Меняет состав ролей клиента. Искажениям нужны все роли — без сценария берётся allRoles. */
  function shape(client, scenario, rnd, ctx) { SCENARIOS[scenario](client, rnd, ctx); }

  /**
   * Портит строку: строка i получает вид faults[i % n] и вариант по кругу. Детерминировано, без случайности.
   * @returns {{ kind, name, role, expect }}
   */
  function spoil(row, type, faults, i) {
    const kind = faults[i % faults.length];
    const round = Math.floor(i / faults.length);
    const variants = FAULTS[kind].filter(v => !v.types || v.types.includes(type));
    const v = variants[round % variants.length];
    const roles = rolesOf(type);
    const role = v.role || roles[round % roles.length];
    v.apply(row, role);
    return { kind, name: v.name, role, expect: v.expect };
  }

  C.generator.scenarios = { SCENARIOS, FAULTS, seedOf, check, shape, spoil };
})(globalThis.Comita);
