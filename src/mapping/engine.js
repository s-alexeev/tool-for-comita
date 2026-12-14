/* Движок маппинга: строка csv + правила → значения полей выходной структуры.
   Результат — Map «путь в XML → запись»:
     { value: строка | [строки], origin: 'csv' | 'rule' | 'settings' | 'default',
       source: 'main.inn', sourceLabel: 'ИНН', note, rejected }
   Сам XML здесь не строится — это делает mapping/builder.js по XSD-модели. */
(function (C) {
  'use strict';
  const { checkSimple } = C.core.xsdModel;

  const isEmpty = v => v == null || v === '' || (Array.isArray(v) && !v.length);
  const getOption = (options, name) => name.split('.').reduce((o, k) => (o == null ? o : o[k]), options);

  /** Записывает значение по пути, если оно непустое и путь ещё не занят: первое правило побеждает. */
  function put(values, path, value, entry) {
    if (isEmpty(value) || values.has(path)) return;
    values.set(path, { ...entry, value });
  }

  /**
   * Применяет правила по порядку и пишет значения в values, замечания — в issues.
   * role — { label } для правил связанного лица (v2): замечание получает имя роли и исходный алиас
   * колонки (ceo.inn, agent.inn, ben.inn), подпись источника — имя роли.
   */
  function run(row, spec, rules, options, values, issues, role) {
    const headerOf = alias => (spec.input.columns.find(c => c.alias === alias) || {}).header || alias;
    const say = message => (role ? `${role.label}: ${message}` : message);

    /** Читает источник правила: { value, origin, source, sourceLabel }. */
    function read(source) {
      if (source.kind === 'const') return { value: source.value, origin: 'rule' };
      if (source.kind === 'opt') return { value: getOption(options, source.name), origin: 'settings', sourceLabel: 'настройки конвертера' };
      if (source.kind === 'parts') {
        const items = source.list.map(([label, aliases]) => ({ label, value: [].concat(aliases).map(a => row[a] || '').filter(Boolean).join(' ') }));
        return { value: items, origin: 'csv', sourceLabel: 'несколько колонок csv' };
      }
      const alias = source.aliases.find(a => !isEmpty(row[a])) || source.aliases[0];
      if (!spec.input.aliases.has(alias)) throw new Error(`Маппинг ${spec.type}: во входной структуре нет колонки «${alias}»`);
      return { value: row[alias], origin: 'csv', source: alias, sourceLabel: say(headerOf(alias).trim()) };
    }

    for (const r of rules) {
      const path = spec.pathOf(r.target);
      if (r.rule === 'required') {
        if (!values.has(path)) issues.push({ level: 'error', field: r.target, message: r.message });
        continue;
      }
      const input = read(r.source);
      if (isEmpty(input.value)) continue;
      const field = role ? input.source || r.target : r.target;
      const entry = { origin: input.origin, source: input.source, sourceLabel: input.sourceLabel };
      if (role) Object.assign(entry, { field, role: role.label });
      if (r.note) entry.note = r.note;
      if (r.transform && r.transform.exact) entry.exact = true;
      const ctx = {
        row, type: spec.type, options,
        warn: message => { issues.push({ level: 'warn', field, message: say(message) }); },
        error: message => { issues.push({ level: 'error', field, message: say(message) }); },
        asDefault: note => { entry.origin = 'default'; entry.note = note; },
      };
      const result = r.transform ? r.transform(input.value, ctx) : input.value;
      if (r.target.endsWith('.*')) {
        for (const [tag, v] of Object.entries(result || {})) put(values, `${path}/${tag}`, v, entry);
      } else put(values, path, result, entry);
    }
  }

  /** Значения по умолчанию (mapping/defaults.js) для полей, оставшихся пустыми. */
  function applyDefaults(values, spec) {
    for (const d of spec.defaults) {
      if (d.only && !d.only.includes(spec.type)) continue;
      put(values, spec.pathOf(d.target), d.value, { origin: 'default', note: d.reason });
    }
  }

  /** Обязательные поля после проверки по схеме: значение, не выведенное в XML, не считается заполненным. */
  function checkRequired(values, spec, rules, issues) {
    for (const r of rules) {
      if (r.rule !== 'required') continue;
      const entry = values.get(spec.pathOf(r.target));
      if (!entry || entry.value === undefined) issues.push({ level: 'error', field: r.target, message: r.message });
    }
  }

  /**
   * Профиль v1: правила по порядку (required — в момент своей очереди), умолчания, приведение к схеме.
   * @param row      { алиас колонки: значение }
   * @param spec     { type, input (входная структура), rules, defaults, model, pathOf }
   * @param options  настройки конвертера
   * @returns {{ values: Map, issues: [{ level, field, message }] }}
   */
  function apply(row, spec, options = {}) {
    const values = new Map();
    const issues = [];
    run(row, spec, spec.rules, options, values, issues);
    applyDefaults(values, spec);
    fitToSchema(values, spec.model, issues);
    return { values, issues };
  }

  /**
   * Приводит значения к ограничениям XSD: слишком длинный текст обрезается,
   * значение, которое всё равно не проходит по схеме, не выводится. В обоих случаях — предупреждение.
   * Реквизит с entry.exact (номер документа связанного лица) не обрезается: превышение длины — ошибка, значение не выводится.
   */
  function fitToSchema(values, model, issues) {
    for (const [path, entry] of values) {
      const decl = model.find(path);
      if (!decl || !decl.simple) throw new Error(`Маппинг: «${path}» не является простым элементом схемы`);
      const name = decl.name;
      const field = entry.field || name;
      const lead = entry.role ? `${entry.role}: ${name}` : name;
      const fit = raw => {
        let v = String(raw).replace(/[\r\n\v\f]+/g, ' ').trim();
        const tooLong = checkSimple(decl.simple, v).find(p => p.facet === 'maxLength');
        if (tooLong && entry.exact) {
          issues.push({ level: 'error', field, message: `${lead}: значение «${v}» длиннее ${tooLong.limit} символов (ограничение XSD), не обрезано и не выведено` });
          entry.rejected = v;
          return undefined;
        }
        if (tooLong) {
          issues.push({ level: 'warn', field, message: `${lead}: текст длиннее ${tooLong.limit} символов, обрезан` });
          v = [...v].slice(0, tooLong.limit).join('').trim();
        }
        const problems = checkSimple(decl.simple, v);
        if (!problems.length) return v;
        issues.push({ level: 'warn', field, message: `${lead}: значение «${v}» ${problems[0].message}, не выведено` });
        entry.rejected = v;
        return undefined;
      };
      const fitted = Array.isArray(entry.value) ? entry.value.map(fit).filter(v => v !== undefined) : fit(entry.value);
      entry.value = isEmpty(fitted) ? undefined : fitted;
    }
  }

  C.mapping.engine = { apply, run, put, applyDefaults, fitToSchema, checkRequired, isEmpty };
})(globalThis.Comita);
