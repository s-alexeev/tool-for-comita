'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../node-loader.js');
const { checksums: s, csv, xml } = C.core;

test('контрольные суммы: известные настоящие реквизиты', () => {
  assert.ok(s.checkInn('7707083893'), 'ИНН Сбербанка');
  assert.ok(s.checkInn('500100732259'), 'ИНН физлица');
  assert.ok(!s.checkInn('7707083894'));
  assert.ok(s.checkOgrn('1027700132195'), 'ОГРН Сбербанка');
  assert.ok(s.checkOgrn('304500116000157'), 'ОГРНИП');
  assert.ok(!s.checkOgrn('1027700132196'));
  assert.ok(s.checkSnils('11223344595'));
  assert.ok(!s.checkSnils('11223344596'));
  assert.ok(s.checkOkpo('00032537'), 'ОКПО Сбербанка');
  assert.ok(s.checkAccount('30101810400000000225', '044525225', true), 'корсчёт Сбербанка');
  assert.ok(s.checkAccount('30101810200000000593', '044525593', true), 'корсчёт Альфа-Банка');
});

test('контрольные суммы: make* даёт значение, которое проходит check*', () => {
  const rnd = C.core.random.create(5);
  for (let i = 0; i < 500; i++) {
    assert.ok(s.checkInn(s.makeInn10(rnd.digits(9))));
    assert.ok(s.checkInn(s.makeInn12(rnd.digits(10))));
    assert.ok(s.checkOgrn(s.makeOgrn(rnd.digits(12))));
    assert.ok(s.checkOgrn(s.makeOgrn(rnd.digits(14))));
    assert.ok(s.checkSnils(s.makeSnils('1' + rnd.digits(8))));
    assert.ok(s.checkOkpo(s.makeOkpo(rnd.digits(7))));
    assert.ok(s.checkAccount(s.makeAccount('40702810' + rnd.digits(12), '044525225'), '044525225'));
  }
});

test('csv: кавычки, разделитель и переносы строк внутри значения', () => {
  const rows = [['a;b', 'он сказал "да"', 'две\r\nстроки', ''], ['1', '2', '3', '4']];
  assert.deepEqual(csv.parse(csv.stringify(rows)), rows);
  assert.equal(csv.stringify([['x']]).charCodeAt(0), 0xFEFF);
});

test('xml: запись и разбор, экранирование, комментарий перед элементом', () => {
  const tree = { tag: 'А', attrs: {}, text: '', children: [{ tag: 'Б', attrs: {}, children: [], text: 'ООО "Рога & <копыта>"', comment: 'пояснение' }] };
  const text = xml.serialize(tree);
  assert.match(text, /<!-- пояснение -->\s*<Б>ООО "Рога &amp; &lt;копыта&gt;"<\/Б>/);
  assert.equal(xml.parse(text).children[0].text, 'ООО "Рога & <копыта>"');
  assert.throws(() => xml.parse('<А><Б></А>'));
});

test('xml: недопустимые в XML 1.0 символы и ссылки на них отклоняются, экранированный текст — нет', () => {
  assert.deepEqual(xml.invalidChar('a\u0001b'), { index: 1, code: 'U+0001' });
  for (const s of ['\u000B', '\u000C', '\u001F', '\uFFFE', '\uFFFF', '\uD800']) assert.ok(xml.invalidChar(`x${s}`), JSON.stringify(s));
  for (const s of ['\t', '\n', '\r', ' ', 'я', '\uE000', '😀']) assert.equal(xml.invalidChar(`x${s}`), null, JSON.stringify(s));

  assert.throws(() => xml.parse('<a>x\u0001y</a>'), /строка 1: недопустимый в XML символ U\+0001/);
  assert.throws(() => xml.parse('<a>\n\n\u001B</a>'), /строка 3: недопустимый в XML символ U\+001B/);
  for (const ref of ['&#1;', '&#x1F;', '&#xb;', '&#0;', '&#xFFFE;', '&#xD800;', '&#1114112;']) {
    assert.throws(() => xml.parse(`<a>${ref}</a>`), /недопустимый символ/, ref);
    assert.throws(() => xml.parse(`<a b="${ref}"/>`), /недопустимый символ/, `${ref} в атрибуте`);
  }
  assert.equal(xml.parse('<a>&amp;#1;</a>').text, '&#1;', 'экранированный амперсанд — обычный текст');
  assert.equal(xml.parse('<a>&#9;&#xA;&#x1F600;</a>').text, '\t\n😀');
  assert.equal(xml.parse('\uFEFF<a/>').tag, 'a', 'BOM в начале документа допустим');
});
