// Tests for the saved measurements on the page: src/records-panel.js wired to
// index.html and localStorage.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { fakeStorage, loadPage } from './helpers/page.mjs';

const KEY = 'bmi-calculator.records';
const HEADER = 'date,height_cm,weight_kg,note';

function calculate(page, height, weight) {
  page.element('height').value = height;
  page.element('weight').value = weight;
  page.element('bmi-form').dispatch('submit');
}

function save(page, height, weight, note = '') {
  calculate(page, height, weight);
  page.element('record-note').value = note;
  return page.element('record-form').dispatch('submit');
}

async function importBytes(page, bytes, size = bytes.length) {
  const input = page.element('records-file');
  input.files = [{ size, arrayBuffer: async () => bytes }];
  input.dispatch('change');
  await new Promise((resolve) => { setImmediate(resolve); });
}
const importText = (page, text) => importBytes(page, new TextEncoder().encode(text));

// The texts of each listed measurement, without its Delete button.
const shown = (page) => page.element('records-list').children
  .map((item) => item.children.filter(({ tagName }) => tagName !== 'BUTTON').map(({ textContent }) => textContent));
const deleteButtons = (page) => page.element('records-list').children
  .map((item) => item.children.find(({ tagName }) => tagName === 'BUTTON'));
const savedRows = (...rows) => ({ [KEY]: JSON.stringify({ version: 1, rows }) });
const rowsIn = (storage) => JSON.parse(storage.getItem(KEY)).rows;
const text = (page, id) => (page.element(id).hidden ? '' : page.element(id).textContent);

describe('saving', () => {
  test('Save keeps the measurement and note across a reload', () => {
    const storage = fakeStorage();
    const event = save(loadPage({ storage }), '170', '65', 'after lunch');
    assert.equal(event.defaultPrevented, true);

    const [[bmi, date, size, note], ...others] = shown(loadPage({ storage }));
    assert.deepEqual([bmi, size, note], ['22.5 Normal', '170 cm, 65 kg', 'after lunch']);
    assert.match(date, /^\d{4}-\d\d-\d\d \d\d:\d\d$/);
    assert.equal(others.length, 0);
  });

  test('Reset clears the form but keeps saved measurements', () => {
    const page = loadPage();
    save(page, '170', '65');
    page.element('bmi-form').dispatch('reset');
    assert.equal(shown(page).length, 1);
  });

  test('Reset discards a note that was not saved', () => {
    const page = loadPage();
    calculate(page, '170', '65');
    page.element('record-note').value = 'private draft';
    page.element('bmi-form').dispatch('reset');
    assert.equal(page.element('record-note').value, '');
    calculate(page, '180', '80');
    page.element('record-form').dispatch('submit');
    assert.equal(shown(page)[0].length, 3); // BMI, date and size, but no note
  });

  test('imperial input is stored in cm and kg, even after switching units', () => {
    const storage = fakeStorage();
    const page = loadPage({ storage });
    // Left over in the metric fields; must not be what is saved.
    page.element('height').value = '200';
    page.element('weight').value = '100';
    page.element('unit-imperial').click();
    for (const [id, value] of [['height-ft', '5'], ['height-in', '10'], ['weight-lb', '154']]) {
      page.element(id).value = value;
      page.element(id).dispatch('input');
    }
    page.element('bmi-form').dispatch('submit');
    page.element('unit-metric').click();
    page.element('record-form').dispatch('submit');

    const [[, height, weight]] = JSON.parse(storage.getItem(KEY)).rows;
    assert.ok(Math.abs(height - 177.8) < 1e-9, `height ${height}`); // 70 in x 2.54
    assert.ok(Math.abs(weight - 69.85322498) < 1e-9, `weight ${weight}`); // 154 lb x 0.45359237
    assert.equal(shown(page)[0][2], '177.8 cm, 69.85 kg');
    assert.equal(shown(page)[0][0], `${text(page, 'bmi-value')} ${text(page, 'bmi-category')}`);
  });

  test('nothing is stored before Save is pressed', () => {
    const storage = fakeStorage();
    calculate(loadPage({ storage }), '170', '65');
    assert.equal(storage.getItem(KEY), null);
  });

  test('Save is offered only while a result is shown', () => {
    const page = loadPage();
    const form = page.element('record-form');
    const hideAgain = [
      () => calculate(page, '1.7', '65'),
      () => page.element('height').dispatch('input'),
      () => page.element('bmi-form').dispatch('reset'),
      () => form.dispatch('submit'),
    ];
    for (const hide of hideAgain) {
      calculate(page, '170', '65');
      assert.equal(form.hidden, false);
      hide();
      assert.equal(form.hidden, true, String(hide));
    }
  });

  test('a note that is too long is refused and can be corrected', () => {
    const page = loadPage();
    save(page, '170', '65', 'x'.repeat(201));
    assert.equal(text(page, 'records-error'), 'Note must be at most 200 characters.');
    assert.equal(page.element('record-form').hidden, false);
    assert.equal(shown(page).length, 0);
  });

  test('a measurement saved in another tab is kept and shown', () => {
    const storage = fakeStorage();
    const [first, second] = [loadPage({ storage }), loadPage({ storage })];
    save(first, '170', '65', 'one');
    save(second, '170', '66', 'two');
    first.storageChanged(KEY);
    assert.equal(shown(first).length, 2);
    assert.equal(shown(second).length, 2);
  });
});

describe('storage problems', () => {
  test('full storage is reported and the measurement is not listed', () => {
    const page = loadPage({ storage: { ...fakeStorage(), setItem() { throw new Error('QuotaExceededError'); } } });
    save(page, '170', '65');
    assert.match(text(page, 'records-error'), /^Nothing was saved/);
    assert.equal(shown(page).length, 0);
  });

  test('the calculator works when storage is blocked', () => {
    const page = loadPage({ storageBlocked: true });
    assert.match(text(page, 'records-error'), /does not allow/);
    calculate(page, '170', '65');
    assert.equal(text(page, 'bmi-value'), '22.5');
  });

  test('unreadable data is never overwritten, only deleted on request', () => {
    const storage = fakeStorage({ [KEY]: '{"version":2}' });
    const page = loadPage({ storage });
    save(page, '170', '65');
    assert.match(text(page, 'records-error'), /could not be read/);
    assert.equal(storage.getItem(KEY), '{"version":2}');

    assert.equal(page.element('records-delete').hidden, false);
    page.element('records-delete').click();
    save(page, '170', '65');
    assert.equal(shown(page).length, 1);
  });
});

describe('search and delete', () => {
  test('typing filters the list and shows how many match', () => {
    const page = loadPage();
    save(page, '170', '65', 'morning');
    save(page, '170', '66', 'evening');
    page.element('records-search').value = 'MORN';
    page.element('records-search').dispatch('input');
    assert.deepEqual(shown(page).map((item) => item.at(-1)), ['morning']);
    assert.equal(text(page, 'records-count'), '1 of 2 measurements match.');
  });

  test('a search in progress also covers measurements saved, changed in another tab or deleted', () => {
    const storage = fakeStorage();
    const page = loadPage({ storage });
    const notes = () => shown(page).map((item) => item.at(-1));
    save(page, '170', '65', 'morning 1');
    page.element('records-search').value = 'morn';
    save(page, '170', '66', 'morning 2');
    assert.deepEqual(notes().sort(), ['morning 1', 'morning 2']);

    save(loadPage({ storage }), '170', '67', 'morning 3');
    page.storageChanged(KEY);
    assert.deepEqual(notes().sort(), ['morning 1', 'morning 2', 'morning 3']);

    page.element('records-delete').click();
    page.element('records-search').value = 'morn';
    page.element('records-search').dispatch('input');
    assert.deepEqual(notes(), []);
  });

  test('a long list shows the newest 100', async () => {
    const page = loadPage();
    const rows = Array.from({ length: 1234 }, (_, index) => `2026-12-24,170,${10 + index / 10},`);
    await importText(page, [HEADER, ...rows].join('\n'));
    assert.equal(shown(page).length, 100);
    assert.equal(text(page, 'records-count'), '1,234 measurements, newest 100 shown.');
  });

  test('Delete all removes every measurement and nothing else, but only after confirmation', () => {
    const storage = fakeStorage({ 'bmi-theme': 'dark' });
    save(loadPage({ storage }), '170', '65');

    const refused = loadPage({ storage, confirm: () => false });
    refused.element('records-delete').click();
    assert.equal(shown(refused).length, 1);
    assert.notEqual(storage.getItem(KEY), null);

    const confirmed = loadPage({ storage });
    confirmed.element('records-delete').click();
    assert.equal(shown(confirmed).length, 0);
    assert.deepEqual(storage.entries(), { 'bmi-theme': 'dark' });
    assert.equal(text(confirmed, 'records-count'), 'No saved measurements yet.');
  });
});

describe('deleting one measurement', () => {
  const MORNING = ['2026-12-24 09:35', 170, 65, 'morning'];
  const EVENING = ['2026-12-24 09:35', 170, 66, 'evening'];
  const OLDER = ['2026-12-01', 160, 64, 'morning, older'];
  const search = (page, query) => {
    page.element('records-search').value = query;
    page.element('records-search').dispatch('input');
  };

  test('Delete removes only that measurement, after a confirmation that describes it', () => {
    const storage = fakeStorage({ 'bmi-theme': 'dark', ...savedRows(MORNING, EVENING, OLDER) });
    const questions = [];
    const page = loadPage({ storage, confirm: (question) => { questions.push(question); return true; } });
    deleteButtons(page)[1].click();

    assert.deepEqual(questions, ['Delete the measurement from 2026-12-24 09:35 (22.8 Normal, 170 cm, 66 kg)? This cannot be undone.']);
    assert.deepEqual(rowsIn(storage), [MORNING, OLDER]);
    assert.equal(storage.getItem('bmi-theme'), 'dark');
    assert.deepEqual(shown(page).map((item) => item.at(-1)), ['morning', 'morning, older']);
    assert.equal(text(page, 'records-count'), '2 measurements.');
    assert.equal(text(page, 'records-message'), 'Measurement deleted.');
    assert.equal(page.focusedId(), 'records-heading');
  });

  test('refusing the confirmation changes nothing', () => {
    const storage = fakeStorage(savedRows(MORNING, EVENING));
    const before = storage.entries();
    const page = loadPage({ storage, confirm: () => false });
    deleteButtons(page)[0].click();
    assert.deepEqual(storage.entries(), before);
    assert.equal(shown(page).length, 2);
    assert.equal(text(page, 'records-message'), '');
    assert.equal(page.focusedId(), null);
  });

  test('a click beside the button asks and deletes nothing', () => {
    const storage = fakeStorage(savedRows(MORNING));
    const page = loadPage({ storage, confirm: () => assert.fail('asked for confirmation') });
    page.element('records-list').children[0].children[0].click();
    page.element('records-list').click();
    assert.deepEqual(rowsIn(storage), [MORNING]);
  });

  test('during a search, the listed measurement is deleted and the search stays', () => {
    const storage = fakeStorage(savedRows(EVENING, MORNING, OLDER));
    const page = loadPage({ storage });
    search(page, 'evening');
    search(page, 'morning');
    deleteButtons(page)[0].click();
    assert.deepEqual(rowsIn(storage), [EVENING, OLDER]);
    assert.equal(page.element('records-search').value, 'morning');
    assert.deepEqual(shown(page).map((item) => item.at(-1)), ['morning, older']);
    assert.equal(text(page, 'records-count'), '1 of 2 measurements match.');
  });

  test('deleting the last measurement leaves the same storage as Delete all', () => {
    const storage = fakeStorage({ 'bmi-theme': 'dark', ...savedRows(MORNING) });
    const page = loadPage({ storage });
    deleteButtons(page)[0].click();
    assert.deepEqual(storage.entries(), { 'bmi-theme': 'dark' });
    assert.equal(text(page, 'records-count'), 'No saved measurements yet.');
    assert.equal(page.element('records-delete').hidden, true);
  });

  test('a measurement that another tab added is kept and shown', () => {
    const storage = fakeStorage(savedRows(MORNING));
    const page = loadPage({ storage });
    storage.setItem(KEY, savedRows(MORNING, OLDER)[KEY]);
    deleteButtons(page)[0].click();
    assert.deepEqual(rowsIn(storage), [OLDER]);
    assert.deepEqual(shown(page).map((item) => item.at(-1)), ['morning, older']);
  });

  test('a measurement that another tab already deleted is reported and no longer listed', () => {
    const storage = fakeStorage(savedRows(MORNING, OLDER));
    const page = loadPage({ storage });
    storage.setItem(KEY, savedRows(OLDER)[KEY]);
    deleteButtons(page)[0].click();
    assert.equal(text(page, 'records-message'), 'This measurement was already deleted.');
    assert.deepEqual(rowsIn(storage), [OLDER]);
    assert.deepEqual(shown(page).map((item) => item.at(-1)), ['morning, older']);
    assert.equal(page.focusedId(), 'records-heading');
  });

  const refuse = () => { throw new Error('storage is read-only'); };
  for (const [what, rows] of [['one of two measurements', [MORNING, OLDER]], ['the last measurement', [MORNING]]]) {
    test(`when storage refuses to delete ${what}, it is reported and stays listed`, () => {
      const storage = { ...fakeStorage(savedRows(...rows)), setItem: refuse, removeItem: refuse };
      const page = loadPage({ storage });
      deleteButtons(page)[0].click();
      assert.equal(text(page, 'records-error'), "Nothing was deleted: the browser's storage could not be changed.");
      assert.equal(text(page, 'records-message'), '');
      assert.deepEqual(rowsIn(storage), rows);
      assert.equal(shown(page).length, rows.length);
    });
  }

  test('storage that became unreadable is reported and not overwritten', () => {
    const storage = fakeStorage(savedRows(MORNING, OLDER));
    const page = loadPage({ storage });
    storage.setItem(KEY, '{"version":2}');
    deleteButtons(page)[0].click();
    assert.match(text(page, 'records-error'), /could not be read/);
    assert.equal(storage.getItem(KEY), '{"version":2}');
  });

  test('the form, the result and an unsaved note stay as they are', () => {
    const page = loadPage({ saved: savedRows(MORNING) });
    calculate(page, '180', '80');
    page.element('record-note').value = 'draft';
    deleteButtons(page)[0].click();
    assert.equal(page.element('height').value, '180');
    assert.equal(page.element('weight').value, '80');
    assert.equal(text(page, 'bmi-value'), '24.7');
    assert.equal(page.element('record-form').hidden, false);
    assert.equal(page.element('record-note').value, 'draft');
  });

  test('the button names its measurement, but never contains the note', () => {
    const note = '"><img src=x onerror=alert(1)>';
    const page = loadPage({ saved: savedRows(['2026-12-24 09:35', 170, 65, note]) });
    const [button] = deleteButtons(page);
    assert.equal(button.textContent, 'Delete');
    assert.equal(button.type, 'button');
    assert.equal(button.getAttribute('aria-label'), 'Delete measurement 2026-12-24 09:35, 22.5 Normal, 170 cm, 65 kg');
    assert.equal(shown(page)[0].at(-1), note);
  });

  test('two measurements from the same minute with the same BMI can be told apart', () => {
    const questions = [];
    const page = loadPage({
      saved: savedRows(['2026-12-24 09:35', 170, 65, ''], ['2026-12-24 09:35', 170, 65.1, '']),
      confirm: (question) => { questions.push(question); return false; },
    });
    for (const button of deleteButtons(page)) button.click();
    assert.deepEqual(questions, [
      'Delete the measurement from 2026-12-24 09:35 (22.5 Normal, 170 cm, 65 kg)? This cannot be undone.',
      'Delete the measurement from 2026-12-24 09:35 (22.5 Normal, 170 cm, 65.1 kg)? This cannot be undone.',
    ]);
    assert.deepEqual(deleteButtons(page).map((button) => button.getAttribute('aria-label')), [
      'Delete measurement 2026-12-24 09:35, 22.5 Normal, 170 cm, 65 kg',
      'Delete measurement 2026-12-24 09:35, 22.5 Normal, 170 cm, 65.1 kg',
    ]);
  });

  test('after searching and clearing the search, the list and its buttons are right again', () => {
    const storage = fakeStorage(savedRows(MORNING, EVENING, OLDER));
    const page = loadPage({ storage });
    const all = shown(page);
    // Lists of the same length with other measurements, and an empty one.
    for (const [query, expected] of [['evening', [all[1]]], ['older', [all[2]]], ['no such text', []], ['morning', [all[0], all[2]]], ['', all]]) {
      search(page, query);
      assert.deepEqual(shown(page), expected, `search ${JSON.stringify(query)}`);
    }
    deleteButtons(page)[1].click();
    assert.deepEqual(rowsIn(storage), [MORNING, OLDER]);
    assert.deepEqual(shown(page), [all[0], all[2]]);
  });

  test('a search that lists the same measurements leaves the list alone', () => {
    const page = loadPage({ saved: savedRows(MORNING, EVENING, OLDER) });
    const list = page.element('records-list');
    search(page, 'morn');
    const before = [...list.children];
    list.replaceChildren = () => assert.fail('the list was replaced');
    search(page, 'morning');
    assert.equal(before.length, 2);
    assert.ok(before.every((item, index) => item === list.children[index]));
  });

  test('when another tab changes a measurement, neither the old one nor its button stays', () => {
    const storage = fakeStorage(savedRows(MORNING, OLDER));
    const page = loadPage({ storage });
    storage.setItem(KEY, savedRows(EVENING, OLDER)[KEY]);
    page.storageChanged(KEY);
    assert.deepEqual(shown(page).map((item) => item.at(-1)), ['evening', 'morning, older']);
    deleteButtons(page)[0].click();
    assert.equal(text(page, 'records-message'), 'Measurement deleted.');
    assert.deepEqual(rowsIn(storage), [OLDER]);
  });
});

describe('CSV files', () => {
  test('an exported file restores the same list in an empty browser', async () => {
    const page = loadPage();
    save(page, '170,5', '65', '=1+1, "早餐"');
    save(page, '160', '64');
    page.element('records-export').click();
    const [{ name, blob }] = page.downloads;
    assert.equal(name, 'bmi-measurements.csv');

    const other = loadPage();
    await importBytes(other, new Uint8Array(await blob.arrayBuffer()));
    assert.equal(text(other, 'records-message'), 'Imported 2 measurements.');
    assert.deepEqual(shown(other), shown(page));
  });

  test('good rows are imported, and each bad row is listed', async () => {
    const page = loadPage();
    await importText(page, `${HEADER}\n2026-12-24,170,65,ok\n2026-12-24,170,,\nsoon,170,65,`);
    assert.equal(text(page, 'records-message'), 'Imported 1 measurement.');
    assert.equal(text(page, 'records-error'), '2 rows could not be imported:');
    assert.deepEqual(page.element('records-row-errors').children.map(({ textContent }) => textContent), [
      'Row 3: Weight is required.',
      'Row 4: Date must be a real date like 2026-12-24 09:35.',
    ]);

    // The corrected file can be imported as a whole.
    await importText(page, `${HEADER}\n2026-12-24,170,65,ok\n2026-12-24,170,66,`);
    assert.equal(text(page, 'records-message'), 'Imported 1 measurement. Skipped 1 already saved.');
    assert.equal(text(page, 'records-error'), '');
    assert.equal(page.element('records-row-errors').hidden, true);
  });

  test('HTML in a note stays text', async () => {
    const page = loadPage();
    const note = '<img src=x onerror=alert(1)>';
    await importText(page, `${HEADER}\n2026-12-24,170,65,${note}`);
    assert.equal(shown(page)[0].at(-1), note);
  });

  const refusedFiles = [
    ['without the needed columns', new TextEncoder().encode('hello'), undefined, /^The first row must name the columns/],
    ['that is not UTF-8', new Uint8Array([0xA6, 0xAD]), undefined, /CSV UTF-8/], // 早 in Big5
    ['over 10 MB', new Uint8Array(), 10 * 1024 * 1024 + 1, /larger than 10 MB/],
  ];
  for (const [name, bytes, size, message] of refusedFiles) {
    test(`a file ${name} is refused and changes nothing`, async () => {
      const storage = fakeStorage();
      const page = loadPage({ storage });
      await importBytes(page, bytes, size);
      assert.match(text(page, 'records-error'), message);
      assert.equal(storage.getItem(KEY), null);
    });
  }
});
