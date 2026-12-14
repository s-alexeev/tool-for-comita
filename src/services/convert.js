/* Конвертация: строка csv → XML «Карточка клиента» (один клиент — один XML) + проверка по XSD.
   Версия профиля (v1 | v2) передаётся явно в каждом вызове, по умолчанию v1. Одна и та же модель схемы
   используется для путей, проверки значений, построения XML и дерева, финальной валидации. */
(function (C) {
  'use strict';
  const { xml } = C.core;
  const { engine, builder } = C.mapping;
  const { schema } = C.services;

  const specs = new Map();
  /** Собирает и проверяет спецификацию маппинга для пары (версия, тип клиента). Кешируется по паре. */
  function specFor(type, schemaVersion = schema.DEFAULT) {
    schema.checkVersion(schemaVersion);
    const key = `${schemaVersion}/${type}`;
    if (specs.has(key)) return specs.get(key);
    const input = C.model.input.byType[type], rules = C.mapping[type];
    if (!input || !rules) throw new Error(`Нет входной структуры или маппинга для типа «${type}»`);
    const model = schema.getModel(schemaVersion);
    const pathOf = C.model.output.clientinfo.resolve(model, schemaVersion);
    const checkInput = a => {
      if (!input.aliases.has(a)) throw new Error(`Маппинг ${type}: во входной структуре нет колонки «${a}»`);
    };
    for (const r of [...rules, ...C.mapping.defaults]) {
      pathOf(r.target);                                                  // алиас выходного поля существует
      const aliases = !r.source ? [] : r.source.kind === 'src' ? r.source.aliases
        : r.source.kind === 'parts' ? r.source.list.flatMap(([, a]) => a) : [];
      aliases.forEach(checkInput);
    }
    let spec = { type, schemaVersion, input, rules, defaults: C.mapping.defaults, model, pathOf };
    if (schemaVersion === 'v2') {
      const v2 = C.mapping.v2;
      // Правила ролей проверяются целиком, даже если в первой строке файла ролей нет.
      const { inputs, outputs } = v2.declared(type);
      outputs.forEach(pathOf);
      inputs.forEach(checkInput);
      const { base, required } = v2.baseRules(type);
      spec = { ...spec, rules: base, required, roles: v2.rolesFor(type), apply: v2.apply };
    }
    specs.set(key, spec);
    return spec;
  }

  /** Версия из настроек: не указана — v1; пустая или неизвестная — ошибка, без подмены. */
  const versionOf = options => (options.schemaVersion === undefined ? schema.DEFAULT : schema.checkVersion(options.schemaVersion));

  /**
   * @param row      строка из services.load
   * @param type     PRSN | BUSN | LEGL
   * @param options  { employee: { lastName, firstName, middleName, position }, schemaVersion: 'v1' | 'v2' }
   * @returns {{ id, type, line, fileName, schemaVersion, xml, view, issues, xsd: { ok, errors }, ok, roles? }}
   *   issues — замечания маппинга [{ level: 'warn'|'error', field, message }]
   *   ok     — XML прошёл XSD и нет ошибок входных данных (xsd.ok может быть true при ok === false)
   *   roles  — только v2: итог по ролям { ceo, agent, ben }: created | text | error | warnText | none
   */
  function convert(row, type, options = {}) {
    const schemaVersion = versionOf(options);
    const spec = specFor(type, schemaVersion);
    const { values, issues, roles } = (spec.apply || engine.apply)(row, spec, options);
    const { tree, view } = builder.build(values, spec.model);
    const text = xml.serialize(tree);
    const xsd = schema.validate(text, schemaVersion);
    const id = row['main.userId'] || `строка-${row.$line}`;
    const suffix = schemaVersion === schema.DEFAULT ? '' : `_${schemaVersion}`;
    const result = {
      id, type, line: row.$line, schemaVersion,
      title: type === 'LEGL' ? row['main.shortName'] || row['main.fullName'] : [row['main.lastName'], row['main.firstName'], row['main.middleName']].filter(Boolean).join(' '),
      fileName: `${type}_${id.replace(/[^\w.-]+/g, '_')}${suffix}.xml`,
      xml: text, view, issues, xsd,
      ok: xsd.ok && !issues.some(i => i.level === 'error'),
    };
    if (roles) result.roles = roles;
    return result;
  }

  const NAME_ISSUE = 'name';
  const nameKey = name => name.toLowerCase();

  /**
   * Уникальные имена XML в партии. Совпадение — повтор идентификатора или разные идентификаторы с одинаковым
   * безопасным именем («a/b» и «a b»), без учёта регистра (файловые системы Windows и macOS). Каждому файлу
   * группы к имени добавляется номер строки csv (__r5), при нескольких файлах csv — и номер файла (__f2_r5),
   * плюс предупреждение. Повторный вызов пересчитывает имена с нуля (UI вызывает после объединения файлов).
   * Номер файла — result.sourceNo (1, если не задан).
   */
  function assignNames(results) {
    const groups = new Map();
    for (const r of results) {
      if (!r.baseName) r.baseName = r.fileName;
      r.issues = r.issues.filter(i => i.kind !== NAME_ISSUE);
      const key = nameKey(r.baseName);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(r);
    }
    const severalFiles = new Set(results.map(r => r.sourceNo || 1)).size > 1;
    const where = r => (severalFiles ? `файл ${r.sourceNo || 1}, строка ${r.line}` : `строка ${r.line}`);
    const taken = new Set();
    for (const [key, list] of groups) if (list.length === 1) { list[0].fileName = list[0].baseName; taken.add(key); }
    for (const list of groups.values()) {
      if (list.length === 1) continue;
      for (const r of list) {
        const tail = `${r.schemaVersion === schema.DEFAULT ? '' : `_${r.schemaVersion}`}.xml`;
        const stem = r.baseName.slice(0, -tail.length);
        const mark = severalFiles ? `__f${r.sourceNo || 1}_r${r.line}` : `__r${r.line}`;
        let name = `${stem}${mark}${tail}`;
        for (let n = 2; taken.has(nameKey(name)); n++) name = `${stem}${mark}_${n}${tail}`;
        taken.add(nameKey(name));
        r.fileName = name;
        const others = list.filter(o => o !== r).map(where).join('; ');
        r.issues.push({
          level: 'warn', field: 'main.userId', kind: NAME_ISSUE,
          message: `имя файла ${r.baseName} совпадает с другими клиентами партии (${others}) — идентификатор повторяется или отличается только недопустимыми в имени символами; файл назван ${name}`,
        });
      }
    }
    return results;
  }

  /** Ошибки заголовка (строка 1): колонки сдвинуты, значения попали бы не в те поля. */
  const headerBroken = loaded => (loaded.issues || []).some(i => i.level === 'error' && i.line === 1);

  /**
   * Конвертирует все строки загруженного файла; имена XML уникальны в пределах файла (assignNames).
   * v2 не конвертирует файл с ошибками заголовка (возвращает []): причина — в loaded.issues.
   * v1 сохраняет прежнее поведение.
   */
  function convertAll(loaded, options = {}) {
    const schemaVersion = versionOf(options);
    if (schemaVersion !== schema.DEFAULT && headerBroken(loaded)) return [];
    const results = loaded.rows.map(row => convert(row, loaded.type, options));
    if (loaded.fileName) for (const r of results) r.source = loaded.fileName;
    return assignNames(results);
  }

  C.services.convert = { convert, convertAll, assignNames, specFor, headerBroken };
})(globalThis.Comita);
