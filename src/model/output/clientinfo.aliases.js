/* Выходная структура «Карточка клиента»: алиасы объектов и полей.
   Сама структура (порядок, кратность, типы) берётся из XSD; здесь только короткие имена для маппинга.
   «@алиас/…» — путь относительно объекта. objects и fields общие для всех версий XSD,
   extensions[версия] — пути, которые есть только в этой версии (роли v2).
   При запуске сверяются со схемой общие алиасы и расширения выбранной версии (resolve). */
(function (C) {
  'use strict';

  const objects = {
    client:   'СведКлиент/ИнфКлиент',
    org:      '@client/СведОрг',
    ul:       '@org/СведенияЮЛ',
    fl:       '@org/СведенияФЛИП',
    flName:   '@fl/ФИОФЛИП',
    flBirth:  '@fl/МестоРожд',
    flDoc:    '@fl/СведДокУдЛичн',
    addrReg:  '@client/АдрРег',
    addrPrb:  '@client/АдрПреб',
    employee: '@client/ФИОСотрудника',
  };

  const fields = {
    // ---- ИнфКлиент ----
    'client.active':           '@client/КлиентАктив',
    'client.identDate':        '@client/ДатаИдент',
    'client.type':             '@client/ТипКлиента',
    'client.resident':         '@client/ПризнакРезидент',
    'client.counterparty':     '@client/ПризнакКонтрагент',
    'client.phone':            '@client/Телефон',
    'client.identFlag':        '@client/ПризнакИдентКлиента',
    'client.relStartDate':     '@client/ДатаНачалоОтн',
    'client.fillDate':         '@client/ДатаЗаполнения',
    'client.other':            '@client/ИнаяИнф',
    'client.riskInfo':         '@client/ИнфСтепеньРиск',
    'client.passportValid':    '@client/ПаспортВалид',
    'client.relPurpose':       '@client/ИнфЦельОтношения',
    'client.relNature':        '@client/ИнфХарактерОтношения',
    'client.businessPurpose':  '@client/ИнфЦельФХД',
    'client.reputation':       '@client/ИнфРепутация',
    'client.finances':         '@client/ИнфФинансы',
    'client.fundsOrigin':      '@client/ИнфПроисхождениеДеньги',
    'client.employeePosition': '@client/ДолжностьСотрудника',
    'client.riskLevel':        '@client/СтепеньРиска',
    'employee.last':           '@employee/Фам',
    'employee.first':          '@employee/Имя',
    'employee.middle':         '@employee/Отч',
    // ---- адреса: отдельные поля; объект целиком заполняется через «addrReg.*» ----
    'addrReg.region':          '@addrReg/КодСубъектаПоОКАТО',
    'addrPrb.region':          '@addrPrb/КодСубъектаПоОКАТО',
    // ---- СведенияЮЛ ----
    'ul.fullName':             '@ul/ПолнНаимЮЛ',
    'ul.shortName':            '@ul/КратНаимЮЛ',
    'ul.okopf':                '@ul/ОКОПФЮЛ',
    'ul.inn':                  '@ul/ИННЮЛ',
    'ul.kpp':                  '@ul/КППЮЛ',
    'ul.okpo':                 '@ul/ОКПОЮЛ',
    'ul.ogrn':                 '@ul/ОГРН',
    'ul.regAuthority':         '@ul/НаименРегОрганаЮл',
    'ul.regDate':              '@ul/ДатаРегЮл',
    'ul.okved2':               '@ul/ОКВЭД2ЮЛ',
    'ul.bik':                  '@ul/БИК',
    // ---- СведенияФЛИП ----
    'flName.last':             '@flName/Фам',
    'flName.first':            '@flName/Имя',
    'flName.middle':           '@flName/Отч',
    'fl.inn':                  '@fl/ИННФЛИП',
    'fl.regAuthority':         '@fl/НаименРегОргана',
    'fl.ogrnip':               '@fl/ОГРНИП',
    'fl.regDate':              '@fl/ДатаРегИП',
    'fl.oksm':                 '@fl/КодОКСМ',
    'fl.country':              '@fl/СтранаНаименование',
    'fl.birthDate':            '@fl/ДатаРождения',
    'flBirth.city':            '@flBirth/Пункт',
    'fl.citizenshipKind':      '@fl/ВидГражданства',
    'flDoc.kind':              '@flDoc/ВидДокКод',
    'flDoc.kindName':          '@flDoc/ВидДокНаименование',
    'flDoc.series':            '@flDoc/СерияДок',
    'flDoc.number':            '@flDoc/НомДок',
    'flDoc.issueDate':         '@flDoc/ДатВыдачиДок',
    'flDoc.issuer':            '@flDoc/КемВыданДок',
    'flDoc.deptCode':          '@flDoc/КодПодр',
    'fl.pepFlag':              '@fl/ПризнакПринПубЛицо',
    'fl.kinship':              '@fl/Родство',
    'fl.identKind':            '@fl/ВидИдентификации',
    'fl.snils':                '@fl/СНИЛСФЛИП',
    'fl.okved2':               '@fl/ОКВЭД2ИП',
  };

  /* v2: связанные лица — прямые дочерние элементы ИнфКлиент. У каждой роли свой СведенияФЛИП,
     поэтому значения ЕИО, представителя и бенефициара лежат по разным путям и не конкурируют. */
  const ROLES = { ceo: 'ОрганУправления', agent: 'Представитель', ben: 'Бенефициар' };
  /** Поля физического лица внутри СведенияФЛИП роли: суффиксы те же, что у основного клиента (fl.*, flName.*, …). */
  const PERSON_FIELDS = {
    'Name.last': 'Name/Фам', 'Name.first': 'Name/Имя', 'Name.middle': 'Name/Отч',
    'Fl.inn': 'Fl/ИННФЛИП', 'Fl.oksm': 'Fl/КодОКСМ', 'Fl.country': 'Fl/СтранаНаименование',
    'Fl.birthDate': 'Fl/ДатаРождения', 'Birth.city': 'Birth/Пункт', 'Fl.citizenshipKind': 'Fl/ВидГражданства',
    'Doc.kind': 'Doc/ВидДокКод', 'Doc.kindName': 'Doc/ВидДокНаименование', 'Doc.series': 'Doc/СерияДок',
    'Doc.number': 'Doc/НомДок', 'Doc.issueDate': 'Doc/ДатВыдачиДок', 'Doc.issuer': 'Doc/КемВыданДок',
    'Doc.deptCode': 'Doc/КодПодр', 'Fl.pepFlag': 'Fl/ПризнакПринПубЛицо', 'Fl.kinship': 'Fl/Родство',
    'Fl.snils': 'Fl/СНИЛСФЛИП',
  };
  const v2 = { objects: {}, fields: {
    'ceoRole.kind':            '@ceoRole/ВидОрганУправления',
    'agentRole.info':          '@agentRole/ДопИнфо',
    'benRole.info':            '@benRole/ДопИнфо',
  } };
  for (const [role, tag] of Object.entries(ROLES)) {
    Object.assign(v2.objects, {
      [`${role}Role`]:  `@client/${tag}`,
      [`${role}Fl`]:    `@${role}Role/СведенияФЛИП`,
      [`${role}Name`]:  `@${role}Fl/ФИОФЛИП`,
      [`${role}Birth`]: `@${role}Fl/МестоРожд`,
      [`${role}Doc`]:   `@${role}Fl/СведДокУдЛичн`,
    });
    for (const [suffix, p] of Object.entries(PERSON_FIELDS)) v2.fields[role + suffix] = `@${role}${p}`;
  }
  const extensions = { v1: { objects: {}, fields: {} }, v2 };

  const expander = known => function expand(p) {
    return p.replace(/^@([^/]+)/, (m, a) => {
      if (!(a in known)) throw new Error(`Выходная структура: неизвестный объект «${a}»`);
      return expand(known[a]);
    });
  };

  /**
   * Сверяет общие алиасы и расширения версии со схемой и возвращает функцию «алиас → путь в XML».
   * Алиас вида «объект.*» означает объект целиком и возвращает путь объекта.
   */
  function resolve(model, version = 'v1') {
    const ext = Object.prototype.hasOwnProperty.call(extensions, version) ? extensions[version] : null;
    if (!ext) throw new Error(`Выходная структура: нет алиасов для версии XSD «${version}»`);
    const allObjects = { ...objects, ...ext.objects };
    const expand = expander(allObjects);
    const paths = new Map();
    for (const [alias, p] of Object.entries(allObjects)) paths.set(`${alias}.*`, expand(p));
    for (const [alias, p] of Object.entries({ ...fields, ...ext.fields })) paths.set(alias, expand(p));
    for (const [alias, p] of paths) {
      if (!model.find(p)) throw new Error(`Выходная структура: алиас «${alias}» указывает на путь «${p}», которого нет в XSD`);
    }
    return alias => {
      if (!paths.has(alias)) throw new Error(`Выходная структура: неизвестный алиас «${alias}»`);
      return paths.get(alias);
    };
  }

  C.model.output.clientinfo = { objects, fields, extensions, resolve };
})(globalThis.Comita);
