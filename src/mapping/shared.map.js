/* Части маппинга, общие для нескольких типов клиентов. */
(function (C) {
  'use strict';
  const { map, required, src, konst, opt } = C.mapping.dsl;
  const t = C.mapping.transforms;

  /** Поля уровня ИнфКлиент, одинаковые для всех типов. */
  const CLIENT = [
  //    поле (выход)                 источник (вход)                    преобразование
    map('client.resident',          konst('1')                                          ),  // все пользователи системы — резиденты
    map('client.identDate',         src('reg.identDate'),              t.date           ),
    map('client.relStartDate',      src('reg.regDate'),                t.date           ),
    map('client.fillDate',          src('reg.applyDate'),              t.date           ),
    map('employee.last',            opt('employee.lastName')                            ),
    map('employee.first',           opt('employee.firstName')                           ),
    map('employee.middle',          opt('employee.middleName')                          ),
    map('client.employeePosition',  opt('employee.position')                            ),
  ];

  /**
   * Правила «физическое лицо → СведенияФЛИП»: одни и те же для основного клиента и связанных лиц.
   * @param p     префикс входной секции: main | ceo | agent | ben
   * @param o     алиасы выходных объектов: { fl, name, birth, doc } (fl/flName/flBirth/flDoc или ceoFl/ceoName/…)
   * @param opt   snils, pep — есть ли эти колонки у секции;
   *              strict — правила связанного лица (v2): невозможная дата, документ не паспорт РФ и
   *              повреждённые Excel реквизиты — ошибки строки, а не предупреждения
   */
  function personRules(p, o, { snils = false, pep = false, strict = false } = {}) {
    const date = strict ? t.strict(t.date) : t.date;
    return [
    //    поле (выход)               источник (вход)                    преобразование
      map(`${o.name}.last`,         src(`${p}.lastName`)                                ),
      map(`${o.name}.first`,        src(`${p}.firstName`)                               ),
      map(`${o.name}.middle`,       src(`${p}.middleName`)                              ),
      map(`${o.fl}.inn`,            src(`${p}.inn`),                   strict ? t.noExcel('ИНН', t.inn(12)) : t.inn(12)),
      snils && map(`${o.fl}.snils`, src(`${p}.snils`),                 strict ? t.noExcel('СНИЛС', t.snils) : t.snils),
      map(`${o.fl}.oksm`,           src(`${p}.citizenship`),           t.country('code')),
      map(`${o.fl}.country`,        src(`${p}.citizenship`),           t.country('name')),
      map(`${o.fl}.citizenshipKind`, src(`${p}.citizenship`),          t.citizenshipKind),
      map(`${o.fl}.birthDate`,      src(`${p}.birthDate`),             date             ),
      map(`${o.birth}.city`,        src(`${p}.birthPlace`)                              ),
      map(`${o.doc}.kind`,          src(`${p}.docType`),               strict ? t.passportOnly('code') : t.passport('code')),
      map(`${o.doc}.kindName`,      src(`${p}.docType`),               strict ? t.passportOnly('name') : t.passport('name')),
      map(`${o.doc}.series`,        src(`${p}.docSeries`),             strict ? t.passportPart('серия', 4) : undefined),
      map(`${o.doc}.number`,        src(`${p}.docNumber`),             strict ? t.passportPart('номер', 6) : undefined),
      map(`${o.doc}.issueDate`,     src(`${p}.docIssueDate`),          date             ),
      map(`${o.doc}.issuer`,        src(`${p}.docIssuer`)                               ),
      map(`${o.doc}.deptCode`,      src(`${p}.docDeptCode`)                             ),
      pep && map(`${o.fl}.pepFlag`, src(`${p}.pep`),                   t.pepFlag        ),
      pep && map(`${o.fl}.kinship`, src(`${p}.pepKin`),                t.kinship        ),
    ].filter(Boolean);
  }

  /** Сведения о физическом лице: общие для ФЛ (PRSN) и ИП (BUSN). */
  const PERSON = [
    ...personRules('main', { fl: 'fl', name: 'flName', birth: 'flBirth', doc: 'flDoc' }, { snils: true, pep: true }),
    map('addrReg.*',                src('main.addrReg'),               t.address        ),
    map('addrPrb.*',                src('main.addrLive'),              t.address        ),
    required('flDoc.series',        'не заполнена серия паспорта: в системе-источнике паспортные данные обязательны'),
    required('flDoc.number',        'не заполнен номер паспорта: в системе-источнике паспортные данные обязательны'),
  ];

  /* Данные, которым нет места в XSD: уходят в «Иную информацию» как «Подпись: значение». */
  const BENEFICIARY_INFO = [
    ['Бенефициар',                  'ben.kind'],
    ['Бенефициар, статус',          'ben.status'],
    ['Бенефициар, ФИО',             ['ben.lastName', 'ben.firstName', 'ben.middleName']],
    ['Бенефициар, дата рождения',   'ben.birthDate'],
    ['Бенефициар, ИНН',             'ben.inn'],
    ['Бенефициар, паспорт',         ['ben.docSeries', 'ben.docNumber']],
    ['Бенефициар, адрес',           'ben.addrReg'],
  ];
  const BANK_INFO = [
    ['Банк',                        'bank.name'],
    ['БИК',                         'bank.bik'],
    ['Расчётный счёт',              'bank.account'],
    ['Корр. счёт',                  'bank.corrAccount'],
  ];
  const INVESTOR_INFO = [
    ['Статус инвестора',            'qual.status'],
  ];
  const AGENT_INFO = [
    ['Представитель, ФИО',          ['agent.lastName', 'agent.firstName', 'agent.middleName']],
    ['Представитель, ИНН',          'agent.inn'],
    ['Представитель, СНИЛС',        'agent.snils'],
    ['Представитель, паспорт',      ['agent.docSeries', 'agent.docNumber']],
    ['Документ полномочий',         ['auth.docName', 'auth.docNumber']],
    ['Полномочия с',                'auth.issueDate'],
    ['Полномочия по',               'auth.validTo'],
  ];

  /** Сведения самого клиента для «Иной информации» по типам; заполняют prsn/busn/legl.map.js. Нужны профилю v2. */
  const OWN_INFO = {};

  C.mapping.shared = { CLIENT, PERSON, personRules, BENEFICIARY_INFO, BANK_INFO, INVESTOR_INFO, AGENT_INFO, OWN_INFO };
})(globalThis.Comita);
