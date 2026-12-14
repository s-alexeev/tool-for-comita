/* Схема «Карточка клиента»: модели XSD по версиям профиля и проверка XML по ним.
   Тексты схем лежат в schemas/clientinfo.xsd.js — реестр { v1: { main, includes }, v2: … },
   его генерирует build.js из schemas/<версия>/. Версия всегда передаётся явно; по умолчанию — v1. */
(function (C) {
  'use strict';
  const { xml, xsdModel, xsdValidate } = C.core;

  const DEFAULT = 'v1';
  const models = new Map();

  function registry() {
    const r = C.schemas.clientinfo;
    if (!r || typeof r !== 'object') throw new Error('Схемы не загружены: нет schemas/clientinfo.xsd.js (запустите node build.js)');
    return r;
  }

  /** Известные версии профиля в порядке реестра. */
  const versions = () => Object.keys(registry());

  /** Версия профиля или ошибка с перечнем допустимых. Пустое значение не заменяется версией по умолчанию. */
  function checkVersion(version) {
    const known = versions();
    if (typeof version !== 'string' || !known.includes(version)) {
      throw new Error(`Неизвестная версия XSD «${version}». Допустимо: ${known.join(', ')}`);
    }
    return version;
  }

  /** Модель схемы выбранной версии (строится один раз на версию). */
  function getModel(version = DEFAULT) {
    checkVersion(version);
    if (!models.has(version)) {
      const { main, includes } = registry()[version];
      if (typeof main !== 'string') throw new Error(`Схема ${version}: нет текста главной схемы (запустите node build.js)`);
      try { models.set(version, xsdModel.build(main, { includes })); }
      catch (e) { throw new Error(`Схема ${version}: ${e.message}`); }
    }
    return models.get(version);
  }

  /**
   * Проверка XML-текста по схеме выбранной версии.
   * @returns {{ ok: boolean, errors: [{ path, line, message }] }}
   */
  function validate(xmlText, version = DEFAULT) {
    const model = getModel(version);
    let root;
    try { root = xml.parse(xmlText); }
    catch (e) { return { ok: false, errors: [{ path: '', line: 0, message: e.message }] }; }
    const errors = xsdValidate.validate(root, model);
    return { ok: errors.length === 0, errors };
  }

  C.services.schema = { DEFAULT, versions, checkVersion, getModel, validate };
})(globalThis.Comita);
