/* Профиль XSD v2: связанные лица клиента — ЕИО (ОрганУправления), Представитель, Бенефициар.

   Базовые правила клиента, преобразования, построитель и валидатор общие с v1. Отличия v2:
     1. правила клиента без «Иной информации», умолчания, приведение к схеме, обязательные поля;
     2. роли распознаются заново для каждой строки (detect): нет секции — нет роли, противоречие — ошибка;
     3. правила физлица роли (shared.personRules) пишут во временный набор, он приводится к схеме;
     4. проверяется рабочий минимум (MINIMUM); выполнен — роль переносится в XML, нет — ошибка,
        сведения роли уходят текстом в «Иную информацию»;
     5. поля без места в XSD и значения, не попавшие в XML, собираются целыми парами «Подпись: значение»
        в ДопИнфо роли или ИнаяИнф клиента, каждое поле — не длиннее предела схемы. */
(function (C) {
  'use strict';
  const D = C.model.dict;
  const t = C.mapping.transforms;
  const S = C.mapping.shared;
  const engine = C.mapping.engine;

  /**
   * Рабочий минимум отдельного физлица роли — правило приложения, а не XSD (схема допускает пустой
   * СведДокУдЛичн). Проверяется после приведения к схеме: значение, не попавшее в XML, не засчитывается.
   * Чтобы изменить минимум, правьте этот список: target — суффикс выходного алиаса роли, input — колонка.
   */
  const MINIMUM = [
    { target: 'Name.last',  input: 'lastName',  label: 'фамилия' },
    { target: 'Name.first', input: 'firstName', label: 'имя' },
    { target: 'Doc.kind',   input: 'docType',   label: 'вид документа «паспорт РФ»', value: D.passport.code },
    { target: 'Doc.series', input: 'docSeries', label: 'серия паспорта' },
    { target: 'Doc.number', input: 'docNumber', label: 'номер паспорта' },
  ];

  const KEPT = 'роль не создана, сведения сохранены в «Иной информации»';

  /* Поля роли без места в СведенияФЛИП. label — подпись в ДопИнфо; в ИнаяИнф — «Роль, подпись». */
  const it = (input, label, prefixed) => ({ input, label, prefixed });
  const ROLES = {
    ceo: {
      key: 'ceo', label: 'ЕИО', types: ['LEGL'], root: 'ceoRole', info: null,
      person: { snils: false, pep: true },
      service: ['position', 'confirmDoc', 'docType', 'pep', 'pepKin'],
      head: [it('position', 'должность'), it('confirmDoc', 'подтверждающий документ')],
      tail: [it('addrReg', 'адрес регистрации'), it('phone', 'телефон'), it('email', 'email')],
    },
    ben: {
      key: 'ben', label: 'Бенефициар', types: ['PRSN', 'BUSN', 'LEGL'], root: 'benRole', info: 'benRole.info',
      person: { snils: false, pep: false },
      service: ['kind', 'owns25', 'controls', 'status', 'confirmDoc', 'docType'],
      head: [
        it('kind', 'бенефициар', 'Бенефициар'), it('owns25', 'владение 25% и более'), it('controls', 'контроль действий ЮЛ'),
        it('status', 'статус'), it('confirmDoc', 'подтверждающий документ'),
      ],
      tail: [it('addrReg', 'адрес регистрации'), it('phone', 'телефон'), it('email', 'email')],
    },
    agent: {
      key: 'agent', label: 'Представитель', types: ['PRSN', 'BUSN', 'LEGL'], root: 'agentRole', info: 'agentRole.info',
      person: { snils: true, pep: false },
      service: ['userType', 'agentId', 'regDate', 'docType'],
      head: [it('userType', 'тип пользователя')],
      tail: [
        it('addrReg', 'адрес регистрации'), it('addrLive', 'адрес проживания'), it('addrPost', 'почтовый адрес'),
        it('auth.docName', 'документ полномочий'), it('auth.docNumber', 'номер документа полномочий'),
        it('auth.issueDate', 'полномочия с'), it('auth.validTo', 'полномочия по'),
      ],
    },
  };
  /** Подписи полей физлица для текста (остатки и полные сведения роли, не попавшей в XML). */
  const PERSON_LABELS = {
    lastName: 'фамилия', firstName: 'имя', middleName: 'отчество', fullName: 'ФИО полностью',
    birthDate: 'дата рождения', birthPlace: 'место рождения', citizenship: 'гражданство', docType: 'документ',
    docSeries: 'серия паспорта', docNumber: 'номер паспорта', docIssueDate: 'дата выдачи паспорта',
    docDeptCode: 'код подразделения', docIssuer: 'кем выдан паспорт', inn: 'ИНН', snils: 'СНИЛС',
    pep: 'статус ПДЛ', pepKin: 'родство с ПДЛ',
  };
  const BANK_INFO = [...S.BANK_INFO, ['ИНН банка', 'bank.inn'], ['КПП банка', 'bank.kpp']];

  const aliasOf = (role, input) => (input.includes('.') ? input : `${role.key}.${input}`);
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  const plain = item => cap(item.label);
  const prefixed = (role, item) => item.prefixed || `${role.label}, ${item.label}`;
  const clean = v => String(v ?? '').trim();
  const filled = (row, alias) => !engine.isEmpty(row[alias]) && clean(row[alias]) !== '';
  const fio = (row, p) => ['lastName', 'firstName', 'middleName'].map(k => clean(row[`${p}.${k}`])).filter(Boolean).join(' ');
  const norm = s => s.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();

  /** Правила физлица роли: те же, что у основного клиента, со строгими проверками. */
  function personRulesFor(role) {
    const o = { fl: `${role.key}Fl`, name: `${role.key}Name`, birth: `${role.key}Birth`, doc: `${role.key}Doc` };
    return S.personRules(role.key, o, { ...role.person, strict: true });
  }

  /** Роли, применимые к типу клиента, с их правилами: { key, role, rules }. */
  function rolesFor(type) {
    return Object.values(ROLES).filter(r => r.types.includes(type)).map(role => ({ role, rules: personRulesFor(role) }));
  }

  /** Базовые правила клиента для v2: без «Иной информации» (её собирает этот модуль) и без отложенных required. */
  function baseRules(type) {
    const rules = C.mapping[type] || [];
    return {
      base: rules.filter(r => r.rule !== 'required' && r.target !== 'client.other'),
      required: rules.filter(r => r.rule === 'required'),
    };
  }

  /** Все алиасы входа и выхода, которые использует v2 для типа (для проверки в specFor). */
  function declared(type) {
    const inputs = [], outputs = ['client.other'];
    const own = S.OWN_INFO[type] || [];
    for (const [, a] of [...own, ...BANK_INFO, ...S.INVESTOR_INFO]) inputs.push(...[].concat(a));
    for (const { role, rules } of rolesFor(type)) {
      outputs.push(`${role.root}.*`);
      if (role.key === 'ceo') outputs.push('ceoRole.kind');
      if (role.info) outputs.push(role.info);
      for (const r of rules) { outputs.push(r.target); inputs.push(...r.source.aliases); }
      for (const h of [...role.head, ...role.tail]) inputs.push(aliasOf(role, h.input));
      for (const k of role.service) inputs.push(aliasOf(role, k));
      if (role.key === 'agent') inputs.push('agent.fullName');
    }
    return { inputs, outputs };
  }

  // ---------- распознавание ----------
  /** Есть ли в строке данные физлица роли (служебные признаки и документ полномочий не считаются). */
  function personFilled(row, role, input) {
    return [...input.aliases].some(a => a.startsWith(`${role.key}.`) && !a.endsWith('.$marker')
      && !role.service.includes(a.slice(role.key.length + 1)) && filled(row, a));
  }
  const anyFilled = (row, input, prefix) => [...input.aliases].some(a => a.startsWith(prefix) && !a.endsWith('.$marker') && filled(row, a));
  /** Заполнено ли в секции что-то кроме самого признака. */
  const otherFilled = (row, input, prefix, flag) => [...input.aliases].some(a => a !== flag && a.startsWith(prefix) && !a.endsWith('.$marker') && filled(row, a));

  /**
   * Что делать с ролью в этой строке.
   * @returns {{ kind: 'none'|'candidate'|'text'|'error'|'warnText', message? , field? }}
   *   candidate — данные лица есть, проверить минимум; text — только признаки в ИнаяИнф (собственный бенефициар);
   *   error — противоречие, роль не создаётся, сведения текстом;
   *   warnText — неизвестный признак, остальная секция пуста: значение признака уходит текстом с предупреждением.
   */
  function detect(row, role, input) {
    const person = personFilled(row, role, input);
    const any = anyFilled(row, input, `${role.key}.`);
    if (role.key === 'ceo') {
      if (!any) return { kind: 'none' };
      if (!person) return { kind: 'error', field: 'ceo.*', message: `заполнены только служебные поля, нет данных физического лица (неполный ЕИО); ${KEPT}` };
      return { kind: 'candidate' };
    }
    if (role.key === 'agent') {
      const type = clean(row['agent.userType']);
      const auth = anyFilled(row, input, 'auth.');
      const data = person || auth;
      if (type === D.roles.agent.yes) {
        if (person) return { kind: 'candidate' };
        if (auth) return { kind: 'error', field: 'auth.*', message: `указан только документ полномочий, нет данных представителя; ${KEPT}` };
        return { kind: 'error', field: 'agent.userType', message: `тип пользователя ${type}, но нет данных представителя; роль не создана` };
      }
      if (type === D.roles.agent.no) {
        return data ? { kind: 'error', field: 'agent.userType', message: `тип пользователя ${type}, но заполнены данные представителя или полномочий; ${KEPT}` } : { kind: 'none' };
      }
      if (!type) return data ? { kind: 'error', field: 'agent.userType', message: `не указан тип пользователя (${D.roles.agent.yes} или ${D.roles.agent.no}) при заполненных данных; ${KEPT}` } : { kind: 'none' };
      return data || otherFilled(row, input, 'agent.', 'agent.userType')
        ? { kind: 'error', field: 'agent.userType', message: `неизвестный тип пользователя «${type}» при заполненной секции; ${KEPT}` }
        : { kind: 'warnText', field: 'agent.userType', message: `неизвестный тип пользователя «${type}»; ${KEPT}` };
    }
    const kind = clean(row['ben.kind']);
    if (kind === D.roles.beneficiary.other) {
      return person ? { kind: 'candidate' } : { kind: 'error', field: 'ben.kind', message: `указано «${kind}», но нет данных бенефициара; ${KEPT}` };
    }
    if (kind === D.roles.beneficiary.self) {
      return person ? { kind: 'error', field: 'ben.kind', message: `указано «${kind}», но заполнены данные отдельного лица; ${KEPT}` } : { kind: 'text' };
    }
    if (!kind) return any ? { kind: 'error', field: 'ben.kind', message: `не указан признак «Бенефициар» при заполненной секции; ${KEPT}` } : { kind: 'none' };
    return otherFilled(row, input, 'ben.', 'ben.kind')
      ? { kind: 'error', field: 'ben.kind', message: `неизвестное значение признака «${kind}» при заполненной секции; ${KEPT}` }
      : { kind: 'warnText', field: 'ben.kind', message: `неизвестное значение признака «${kind}»; сохранено в «Иной информации»` };
  }

  // ---------- текст ----------
  const item = (label, aliases, row) => ({ label, aliases: [].concat(aliases), value: [].concat(aliases).map(a => clean(row[a])).filter(Boolean).join(' ') });

  /** Все сведения роли одной группой пар «Роль, подпись: значение» — для роли, которая не попала в XML. */
  function fullText(row, role, head = role.head) {
    const p = role.key;
    const out = head.map(h => item(prefixed(role, h), aliasOf(role, h.input), row));
    out.push(item(`${role.label}, ФИО`, ['lastName', 'firstName', 'middleName'].map(k => `${p}.${k}`), row));
    if (p === 'agent' && norm(clean(row['agent.fullName'])) !== norm(fio(row, p))) out.push(item(`${role.label}, ФИО полностью`, 'agent.fullName', row));
    for (const k of ['birthDate', 'birthPlace', 'citizenship', 'docType']) out.push(item(`${role.label}, ${PERSON_LABELS[k]}`, `${p}.${k}`, row));
    out.push(item(`${role.label}, паспорт`, [`${p}.docSeries`, `${p}.docNumber`], row));
    const rest = ['docIssueDate', 'docDeptCode', 'docIssuer', 'inn'];
    if (role.person.snils) rest.push('snils');
    if (role.person.pep) rest.push('pep', 'pepKin');
    for (const k of rest) out.push(item(`${role.label}, ${PERSON_LABELS[k]}`, `${p}.${k}`, row));
    for (const h of role.tail) out.push(item(prefixed(role, h), aliasOf(role, h.input), row));
    return out;
  }

  /**
   * Значения роли, не попавшие в XML: колонка с данными, у которой хотя бы одно поле правила осталось без значения.
   * quiet — замечание о причине уже есть (преобразование или проверка по схеме), повреждение Excel не дублируется.
   */
  function leftovers(row, role, rules, temp, spec) {
    const bySource = new Map();
    for (const r of rules) {
      const a = r.source.aliases[0];
      if (!bySource.has(a)) bySource.set(a, []);
      bySource.get(a).push(spec.pathOf(r.target));
    }
    const out = [];
    for (const [alias, paths] of bySource) {
      if (!filled(row, alias)) continue;
      if (paths.every(p => temp.has(p) && temp.get(p).value !== undefined)) continue;
      out.push({ ...item(PERSON_LABELS[alias.slice(role.key.length + 1)], alias, row), quiet: true });
    }
    if (role.key === 'agent' && filled(row, 'agent.fullName') && norm(clean(row['agent.fullName'])) !== norm(fio(row, 'agent'))) {
      out.push({ ...item(PERSON_LABELS.fullName, 'agent.fullName', row), quiet: true });
    }
    return out;
  }

  /** Срок полномочий: невозможная дата и окончание раньше выдачи — ошибки, текст не в формате даты — предупреждение. */
  function checkAuthority(row, issues) {
    const day = alias => {
      const v = clean(row[alias]);
      if (!v) return undefined;
      const m = /^(\d{2})[./](\d{2})[./](\d{4})$/.exec(v);
      const name = alias === 'auth.issueDate' ? 'дата выдачи документа полномочий' : 'срок действия документа полномочий';
      if (!m) { issues.push({ level: 'warn', field: alias, message: `Представитель: ${name} «${v}» не в формате ДД.ММ.ГГГГ, передан текстом` }); return undefined; }
      const d = Date.UTC(+m[3], +m[2] - 1, +m[1]), check = new Date(d);
      if (check.getUTCMonth() !== +m[2] - 1 || check.getUTCDate() !== +m[1]) {
        issues.push({ level: 'error', field: alias, message: `Представитель: ${name} «${v}» не существует` });
        return undefined;
      }
      return d;
    };
    const from = day('auth.issueDate'), to = day('auth.validTo');
    if (from !== undefined && to !== undefined && to < from) {
      issues.push({ level: 'error', field: 'auth.validTo', message: `Представитель: срок действия документа полномочий «${clean(row['auth.validTo'])}» раньше даты выдачи «${clean(row['auth.issueDate'])}»` });
    }
  }

  /** Предел длины текстового поля из схемы (maxLength). */
  function limitOf(model, path) {
    const decl = model.find(path);
    const limits = (decl && decl.simple ? decl.simple.steps : []).map(s => s.maxLength).filter(n => n !== undefined);
    return limits.length ? Math.min(...limits) : Infinity;
  }

  /**
   * Пишет текстовое поле из пар с учётом предела, сообщает о невместившихся и повреждённых Excel значениях.
   * @param where подпись поля в замечаниях: «ИнаяИнф» или «Представитель: ДопИнфо»
   */
  function writeText(values, spec, alias, items, entry, where, issues) {
    const path = spec.pathOf(alias);
    const { text, dropped, damaged } = t.packPairs(items, limitOf(spec.model, path));
    for (const d of damaged) {
      if (!d.quiet) issues.push({ level: 'warn', field: d.aliases.join(', '), message: `«${d.label}»: значение «${d.value}» повреждено при пересохранении в Excel` });
    }
    if (dropped.length) {
      issues.push({
        level: 'warn', field: dropped.flatMap(d => d.aliases).join(', '),
        message: `${where}: не поместилось в ${limitOf(spec.model, path)} символов, не выведено: ${dropped.map(d => `«${d.label}» (${d.aliases.join(', ')})`).join('; ')}`,
      });
    }
    engine.put(values, path, text, entry);
  }

  /**
   * Конвейер v2 для одной строки.
   * @param spec { type, input, rules, required, roles, defaults, model, pathOf }
   * @returns {{ values: Map, issues, roles: { ceo, agent, ben } }} roles — что получилось: none|created|text|error
   */
  function apply(row, spec, options = {}) {
    const values = new Map();
    const issues = [];
    engine.run(row, spec, spec.rules, options, values, issues);
    engine.applyDefaults(values, spec);
    engine.fitToSchema(values, spec.model, issues);
    engine.checkRequired(values, spec, spec.required, issues);

    const other = { own: [], ceo: [], ben: [], agent: [] };
    for (const [label, a] of S.OWN_INFO[spec.type] || []) other.own.push(item(label, a, row));
    const outcome = {};
    const texts = new Map();

    for (const { role, rules } of spec.roles) {
      const found = detect(row, role, spec.input);
      outcome[role.key] = found.kind;
      if (role.key === 'agent' && (found.kind === 'candidate' || found.kind === 'error')) checkAuthority(row, issues);
      if (found.kind === 'none') continue;
      if (found.kind === 'text') { other[role.key].push(...role.head.map(h => item(prefixed(role, h), aliasOf(role, h.input), row))); continue; }
      if (found.kind === 'error' || found.kind === 'warnText') {
        issues.push({ level: found.kind === 'error' ? 'error' : 'warn', field: found.field, message: `${role.label}: ${found.message}` });
        other[role.key].push(...fullText(row, role));
        continue;
      }

      const temp = new Map();
      engine.run(row, spec, rules, options, temp, issues, { label: role.label });
      engine.fitToSchema(temp, spec.model, issues);
      const missing = MINIMUM.filter(m => {
        const e = temp.get(spec.pathOf(role.key + m.target));
        return !e || e.value === undefined || (m.value !== undefined && e.value !== m.value);
      });
      if (missing.length) {
        outcome[role.key] = 'error';
        issues.push({
          level: 'error', field: aliasOf(role, missing[0].input),
          message: `${role.label}: не хватает сведений об отдельном лице (${missing.map(m => m.label).join(', ')}); ${KEPT}`,
        });
        other[role.key].push(...fullText(row, role));
        continue;
      }

      outcome[role.key] = 'created';
      if (role.key === 'agent' && filled(row, 'agent.fullName') && norm(clean(row['agent.fullName'])) !== norm(fio(row, 'agent'))) {
        issues.push({
          level: 'warn', field: 'agent.fullName',
          message: `Представитель: ФИО «${clean(row['agent.fullName'])}» не совпадает с фамилией, именем и отчеством «${fio(row, 'agent')}»; в XML выведены отдельные поля, ФИО полностью — в ДопИнфо`,
        });
      }
      for (const [path, entry] of temp) values.set(path, entry);
      if (role.key === 'ceo') {
        values.set(spec.pathOf('ceoRole.kind'), {
          value: D.governingBody.ceo, origin: 'rule', field: 'ceoRole.kind', role: role.label,
          note: `${D.governingBody.names[D.governingBody.ceo]} (код ${D.governingBody.ceo}, рабочий справочник)`,
        });
      }
      const rest = leftovers(row, role, rules, temp, spec);
      if (role.info) {
        const extra = [...(role.key === 'ben' ? role.head : []), ...role.tail].map(h => item(plain(h), aliasOf(role, h.input), row));
        const restPlain = rest.map(r => ({ ...r, label: cap(r.label) }));
        texts.set(role.info, { items: [...extra, ...restPlain], role });
      } else {
        other[role.key].push(...[...role.head, ...role.tail].map(h => item(prefixed(role, h), aliasOf(role, h.input), row)));
        other[role.key].push(...rest.map(r => ({ ...r, label: `${role.label}, ${r.label}` })));
      }
    }

    const bank = BANK_INFO.map(([label, a]) => item(label, a, row));
    const investor = S.INVESTOR_INFO.map(([label, a]) => item(label, a, row));
    const textValues = new Map();
    for (const [alias, { items, role }] of texts) {
      const entry = { origin: 'csv', sourceLabel: `${role.label}: несколько колонок csv`, field: alias, role: role.label };
      writeText(textValues, spec, alias, items, entry, `${role.label}: ДопИнфо`, issues);
    }
    writeText(textValues, spec, 'client.other', [...other.own, ...other.ceo, ...other.ben, ...bank, ...investor, ...other.agent],
      { origin: 'csv', sourceLabel: 'несколько колонок csv' }, 'ИнаяИнф', issues);
    engine.fitToSchema(textValues, spec.model, issues);
    for (const [path, entry] of textValues) values.set(path, entry);
    return { values, issues, roles: outcome };
  }

  C.mapping.v2 = { MINIMUM, ROLES, rolesFor, baseRules, declared, detect, apply };
})(globalThis.Comita);
