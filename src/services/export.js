/* Выгрузка результатов конвертации: содержимое файлов (без работы с DOM).
   v1 — прежний формат: все XML и отчёт.csv. v2 — суффикс _v2 у XML, ZIP и отчёта; в архив попадают только
   документы, готовые к импорту; в отчёте есть версия, готовность и замечания загрузки (пропущенные строки).
   Браузер (ZIP) и CLI (папка) берут один и тот же список files(). */
(function (C) {
  'use strict';
  const { zip, csv } = C.core;
  const { schema } = C.services;

  const ROLE_TAGS = [['ceo', 'ОрганУправления'], ['agent', 'Представитель'], ['ben', 'Бенефициар']];

  const versionOf = options => (options.schemaVersion === undefined ? schema.DEFAULT : schema.checkVersion(options.schemaVersion));
  const suffix = v => (v === schema.DEFAULT ? '' : `_${v}`);

  /** Имена архива и отчёта для профиля: v1 — прежние, остальные — с суффиксом версии. */
  function names(schemaVersion = schema.DEFAULT) {
    const s = suffix(schema.checkVersion(schemaVersion));
    return { archive: `clientinfo_xml${s}.zip`, report: `отчёт${s}.csv` };
  }

  /** Состав выгрузки: [{ name, text }]. options: { schemaVersion, loadIssues }. */
  function files(results, options = {}) {
    const v = versionOf(options);
    const ready = v === schema.DEFAULT ? results : results.filter(r => r.ok);
    return [
      ...ready.map(r => ({ name: r.fileName, text: r.xml })),
      { name: names(v).report, text: report(results, options) },
    ];
  }

  /** ZIP выгрузки. @returns {Uint8Array} */
  function archive(results, options = {}) {
    return zip.build(files(results, options));
  }

  /** Отчёт csv: по строке на каждое замечание и на каждого клиента без замечаний. */
  function report(results, options = {}) {
    const v = versionOf(options);
    if (v === schema.DEFAULT) return reportV1(results);
    const rows = [['Версия XSD', 'Файл XML', 'Тип', 'Идентификатор', 'Клиент', 'Строка csv', 'Проверка XSD', 'Готов к импорту', 'Роли в XML', 'Вид замечания', 'Поле', 'Замечание']];
    for (const i of options.loadIssues || []) {
      rows.push([v, '', '', '', '', i.line || '', '', 'нет', '', i.level === 'error' ? 'ошибка загрузки' : 'предупреждение загрузки', '', i.message]);
    }
    for (const r of results) {
      const roles = ROLE_TAGS.filter(([k]) => r.roles && r.roles[k] === 'created').map(([, tag]) => tag).join(', ');
      const head = [v, r.fileName, r.type, r.id, r.title, r.line, r.xsd.ok ? 'пройдена' : 'не пройдена', r.ok ? 'да' : 'нет, не включён в архив', roles];
      const notes = [
        ...r.xsd.errors.map(e => ['ошибка XSD', e.path, e.message]),
        ...r.issues.map(i => [i.level === 'error' ? 'ошибка данных' : 'предупреждение', i.field, i.message]),
      ];
      if (!notes.length) rows.push([...head, '', '', '']);
      for (const n of notes) rows.push([...head, ...n]);
    }
    return csv.stringify(rows);
  }

  function reportV1(results) {
    const rows = [['Файл XML', 'Тип', 'Идентификатор', 'Клиент', 'Проверка XSD', 'Вид замечания', 'Поле', 'Замечание']];
    for (const r of results) {
      const head = [r.fileName, r.type, r.id, r.title, r.xsd.ok ? 'пройдена' : 'не пройдена'];
      const notes = [
        ...r.xsd.errors.map(e => ['ошибка XSD', e.path, e.message]),
        ...r.issues.map(i => [i.level === 'error' ? 'ошибка данных' : 'предупреждение', i.field, i.message]),
      ];
      if (!notes.length) rows.push([...head, '', '', '']);
      for (const n of notes) rows.push([...head, ...n]);
    }
    return csv.stringify(rows);
  }

  C.services.exporter = { names, files, archive, report };
})(globalThis.Comita);
