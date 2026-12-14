/* Генерация тестового csv: клиенты (generator/entities.js) → строки по описанию колонок (generator/*.gen.js). */
(function (C) {
  'use strict';
  const { csv, random } = C.core;
  const G = C.generator;

  /** Имена файлов выгрузки системы-источника. */
  const FILE_NAMES = {
    PRSN: 'prsn_registered_users_profile_info.csv',
    BUSN: 'busn_registered_users_profile_info.csv',
    LEGL: 'legal_registered_users_profile_info.csv',
  };

  const get = (object, path) => path.split('.').reduce((o, k) => (o == null ? o : o[k]), object);

  const plans = {};
  /** Сверяет описание генерации со входной структурой (один раз для типа). */
  function planFor(type) {
    if (plans[type]) return plans[type];
    const input = C.model.input.byType[type], rules = G[type];
    if (!input || !rules) throw new Error(`Нет входной структуры или описания генерации для типа «${type}»`);
    const seen = new Set();
    for (const r of rules) {
      if (!input.aliases.has(r.column)) throw new Error(`Генерация ${type}: во входной структуре нет колонки «${r.column}»`);
      if (seen.has(r.column)) throw new Error(`Генерация ${type}: колонка «${r.column}» описана дважды`);
      seen.add(r.column);
    }
    return (plans[type] = { input, rules });
  }

  /**
   * @param type      PRSN | BUSN | LEGL
   * @param count     число строк (клиентов)
   * @param seed      зерно: одинаковые зерно и дата → одинаковый файл
   * @param dirty     добавить «грязные» значения (generator/dirty.js)
   * @param today     дата, от которой считаются возраст и сроки (по умолчанию — сегодня)
   * @param scenario  необязательно: состав связанных лиц — noRoles | allRoles | separateBen | agent | sameName
   * @param faults    необязательно: искажения ролей для отрицательных тестов — true (все) или список
   *                  из role, passport, dates, length; без сценария роли берутся по allRoles
   * @returns {{ fileName, text, count, faults? }} faults — [{ line, kind, name, role, expect }] по строкам csv
   */
  function generate({ type, count = 10, seed = 1, dirty = false, today = new Date(), scenario, faults }) {
    const { input, rules } = planFor(type);
    const extra = G.scenarios.check({ scenario, faults });
    const rnd = random.create(seed);
    const shapeAs = extra.scenario || (extra.faults.length ? 'allRoles' : null);
    const side = shapeAs ? random.create(G.scenarios.seedOf(seed)) : null;   // отдельный поток: основной не сдвигается
    const day = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()));
    const table = [input.columns.map(c => c.header)];
    const applied = [];
    for (let i = 0; i < count; i++) {
      const client = G.entities.client(rnd, type, { today: day });
      if (shapeAs) G.scenarios.shape(client, shapeAs, side, { today: day });
      const row = Object.fromEntries(rules.map(r => [r.column, get(client, r.from) ?? '']));
      if (dirty) G.dirty.spoil(row, rnd);
      if (extra.faults.length) applied.push({ line: i + 2, ...G.scenarios.spoil(row, type, extra.faults, i) });
      table.push(input.columns.map(c => (c.marker ? '' : row[c.alias] ?? '')));
    }
    const file = { fileName: FILE_NAMES[type], text: csv.stringify(table), count };
    if (extra.faults.length) file.faults = applied;
    return file;
  }

  C.services.generate = { generate, FILE_NAMES };
})(globalThis.Comita);
