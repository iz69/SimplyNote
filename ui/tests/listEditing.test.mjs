import assert from 'node:assert/strict';
import test from 'node:test';
import { getCheckboxClickEdit, getListButtonEdit, getListEnterEdit, getMarker, isMarkerHit } from '../src/listEditing.ts';

function selection(start, end = start, direction = 'none') {
  return { start, end, direction };
}

function apply(value, edit) {
  assert.ok(edit);
  return value.slice(0, edit.start) + edit.text + value.slice(edit.end);
}

test('recognizes indented markers, including both legacy variation selectors', () => {
  assert.deepEqual(getMarker('\t  ☐ 内容'), { indent: '\t  ', symbol: '☐', kind: 'unchecked', prefixLength: 5 });
  for (const symbol of ['☑', '☑\uFE0E', '☑\uFE0F']) {
    assert.equal(getMarker(` ${symbol} task`).kind, 'legacyCheckedSymbol');
  }
  for (const line of ['', 'text ☐ body', '☐body']) assert.equal(getMarker(line), null);
});

test('buttons insert after indentation and retain caret positions in the body', () => {
  for (const [value, caret] of [['', 0], ['abc', 2], ['\nabc', 0], ['first\n\t abc', 9]]) {
    for (const [button, marker] of [['checkbox', '☐ '], ['bullet', '• ']]) {
      const edit = getListButtonEdit(value, selection(caret), button);
      const start = value.startsWith('first') ? 8 : 0;
      assert.equal(apply(value, edit), value.slice(0, start) + marker + value.slice(start));
      assert.deepEqual(edit.selection, selection(caret + marker.length));
    }
  }
  const edit = getListButtonEdit('\t  text', selection(1), 'checkbox');
  assert.equal(apply('\t  text', edit), '\t  ☐ text');
  assert.deepEqual(edit.selection, selection(1));
});

test('buttons toggle canonical markers and convert legacy prefixes', () => {
  const cases = [
    ['☐ ', '☒ ', '• '], ['☒ ', '☐ ', '• '], ['• ', '☐ ', ''],
    ['- [ ] ', '☒ ', '• '], ['- [x] ', '☐ ', '• '], ['- [X] ', '☐ ', '• '], ['- ', '☐ ', ''],
    ['☑ ', '☒ ', '• '], ['☑\uFE0E ', '☒ ', '• '], ['☑\uFE0F ', '☒ ', '• '],
  ];
  for (const [prefix, checkbox, bullet] of cases) {
    const value = `\t ${prefix}項目`;
    for (const [button, result] of [['checkbox', checkbox], ['bullet', bullet]]) {
      const edit = getListButtonEdit(value, selection(value.length), button);
      const expected = `\t ${result}項目`;
      assert.equal(apply(value, edit), expected);
      assert.deepEqual(edit.selection, selection(expected.length));
    }
  }
});

test('buttons preserve selections and their direction across marker length changes', () => {
  for (const direction of ['forward', 'backward']) {
    const value = '\t- [x] 本文';
    const edit = getListButtonEdit(value, selection(7, 9, direction), 'checkbox');
    assert.equal(apply(value, edit), '\t☐ 本文');
    assert.deepEqual(edit.selection, selection(3, 5, direction));
  }

  const value = 'one\n- two\nthree';
  const forward = getListButtonEdit(value, selection(1, 8, 'forward'), 'bullet');
  assert.equal(apply(value, forward), 'one\ntwo\nthree');
  assert.deepEqual(forward.selection, selection(1, 6, 'forward'));

  const backward = getListButtonEdit(value, selection(1, 8, 'backward'), 'bullet');
  assert.equal(apply(value, backward), '• one\n- two\nthree');
  assert.deepEqual(backward.selection, selection(3, 10, 'backward'));
});

test('Enter continues each list with the same indent and a canonical next marker', () => {
  const cases = [
    ['☐ ', '☐ ', '☐ '], ['☒ ', '☒ ', '☐ '], ['• ', '• ', '• '],
    ['- [ ] ', '- [ ] ', '☐ '], ['- [x] ', '- [x] ', '☐ '], ['- ', '- ', '• '],
    ['☑\uFE0F ', '☒ ', '☐ '],
  ];
  for (const [prefix, retained, next] of cases) {
    const value = `\t ${prefix}前後`;
    const edit = getListEnterEdit(value, selection(value.length - 1));
    const expectedPrefix = `\t ${retained}前\n\t ${next}`;
    assert.equal(apply(value, edit), expectedPrefix + '後');
    assert.deepEqual(edit.selection, selection(expectedPrefix.length));
  }

  const value = '☐ 前削除後';
  const edit = getListEnterEdit(value, selection(3, 5, 'backward'));
  assert.equal(apply(value, edit), '☐ 前\n☐ 後');
  assert.deepEqual(edit.selection, selection(6));
  assert.equal(getListEnterEdit('text', selection(4)), null);
  assert.equal(getListEnterEdit('☐ text', selection(1)), null);
});

test('Enter on an empty marker line removes its marker and indentation without adding a row', () => {
  for (const marker of ['☐', '☐ ', '☒ ', '• ', '- [ ] ', '- [x] ', '- ', '☑\uFE0E ']) {
    const line = `\t ${marker} \t`;
    const value = 'before\n' + line + '\nafter';
    const edit = getListEnterEdit(value, selection(7 + line.length));
    assert.equal(apply(value, edit), 'before\n\nafter');
    assert.deepEqual(edit.selection, selection(7));
  }
});

test('click candidates are confined to the edges of line-start checkbox glyphs', () => {
  const value = 'intro\n\t ☐ ☐ text';
  for (const caret of [8, 9]) {
    const edit = getCheckboxClickEdit(value, selection(caret));
    assert.equal(apply(value, edit), 'intro\n\t ☒ ☐ text');
    assert.deepEqual(edit.selection, selection(caret));
  }
  for (const caret of [7, 10, 11, 14]) assert.equal(getCheckboxClickEdit(value, selection(caret)), null);
  assert.equal(getCheckboxClickEdit(value, selection(8, 9, 'forward')), null);
  assert.equal(getCheckboxClickEdit('- [ ] task', selection(0)), null);
  assert.equal(getCheckboxClickEdit('• task', selection(0)), null);
  assert.equal(apply('☒ task', getCheckboxClickEdit('☒ task', selection(1))), '☐ task');
  const legacy = getCheckboxClickEdit('☑\uFE0F task', selection(2));
  assert.equal(apply('☑\uFE0F task', legacy), '☒ task');
  assert.deepEqual(legacy.selection, selection(1));
});

test('click hit-testing rejects the space side of the shared caret boundary', () => {
  const bounds = { left: 10, right: 20, top: 30, bottom: 50 };
  assert.equal(isMarkerHit(11, 40, bounds), true);
  assert.equal(isMarkerHit(19.9, 40, bounds), true);
  for (const [x, y] of [[20, 40], [20.1, 40], [9, 40], [15, 29], [15, 50]]) {
    assert.equal(isMarkerHit(x, y, bounds), false);
  }
});
