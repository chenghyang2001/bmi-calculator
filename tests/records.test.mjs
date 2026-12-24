// Tests for src/records.js: validation, search, CSV and the stored format.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import Records from '../src/records.js';
import { createRandom, rounds } from './helpers/random.mjs';

const { createRecord, addRecords, removeRecord, createSearch, toCsv, fromCsv, serialize, deserialize } = Records;

const record = (date, heightCm, weightKg, note = '') => ({ date, heightCm, weightKg, note });
const HEADER = 'date,height_cm,weight_kg,bmi,category,note';
const importRows = (...rows) => fromCsv([HEADER, ...rows].join('\r\n'));

describe('createRecord', () => {
  const create = (changes) => createRecord({ date: '2026-12-24 09:35', height: '170', weight: '65', note: '', ...changes });

  test('reads numbers as the form does, and trims the note', () => {
    assert.deepEqual(create({ height: ' 170,5 ', weight: '６５', note: '  after lunch ' }), {
      ok: true,
      record: record('2026-12-24 09:35', 170.5, 65, 'after lunch'),
    });
  });

  const dates = [
    ['2026-12-24', '2026-12-24'],
    ['2026-12-24T09:35', '2026-12-24 09:35'],
    ['2026/1/2 9:05', '2026-01-02 09:05'], // as saved by Excel
    ['2026-12-24 9:35:59', '2026-12-24 09:35'], // as saved by Google Sheets
    ['2024-02-29', '2024-02-29'],
  ];
  for (const [typed, expected] of dates) {
    test(`date ${typed} becomes ${expected}`, () => {
      assert.equal(create({ date: typed }).record.date, expected);
    });
  }

  for (const date of ['', 'yesterday', '24/12/2026', '2026-02-29', '2026-13-01', '2026-00-10', '2026-12-24 24:00', '2026-12-24 09:60', '2026-12/24']) {
    test(`date ${JSON.stringify(date)} is rejected`, () => {
      assert.deepEqual(create({ date }), { ok: false, error: 'Date must be a real date like 2026-12-24 09:35.' });
    });
  }

  test('a note has at most 200 characters on one line', () => {
    assert.equal(create({ note: 'x'.repeat(200) }).ok, true);
    assert.equal(create({ note: 'x'.repeat(201) }).error, 'Note must be at most 200 characters.');
    assert.equal(create({ note: 'a\nb' }).error, 'Note must be a single line of plain text.');
  });

  test('reports every problem at once', () => {
    assert.equal(
      create({ date: 'x', height: '1.7', weight: '' }).error,
      'Date must be a real date like 2026-12-24 09:35. Height must be between 50 and 300 cm. Weight is required.',
    );
  });
});

describe('addRecords', () => {
  test('keeps the newest first and skips records that are already there', () => {
    const [old, middle, recent] = ['2026-01-01', '2026-06-01 08:00', '2026-12-01'].map((date) => record(date, 170, 65));
    assert.deepEqual(addRecords([middle], [old, middle, recent, recent]), {
      records: [recent, middle, old],
      addedCount: 2,
      duplicateCount: 2,
    });
  });

  test('records that differ only in the note are both kept', () => {
    assert.equal(addRecords([record('2026-01-01', 170, 65)], [record('2026-01-01', 170, 65, 'x')]).addedCount, 1);
  });
});

describe('removeRecord', () => {
  // The same date throughout, so that only the whole record tells them apart.
  const records = [
    record('2026-12-24', 170, 65, 'a'),
    record('2026-12-24', 170, 65, 'b'),
    record('2026-12-24', 170, 66, 'a'),
    record('2026-12-24', 171, 65, 'a'),
  ];

  for (const [index, removed] of records.entries()) {
    test(`removes only record ${index + 1} of 4 with the same date, and keeps the order`, () => {
      assert.deepEqual(removeRecord(records, { ...removed }), {
        records: records.filter((other) => other !== removed),
        removedCount: 1,
      });
    });
  }

  test('a record that is not there changes nothing', () => {
    assert.deepEqual(removeRecord(records, record('2026-12-23', 170, 65, 'a')), { records, removedCount: 0 });
    assert.deepEqual(removeRecord([], records[0]), { records: [], removedCount: 0 });
  });

  test('does not change the list it was given', () => {
    const given = [...records];
    removeRecord(given, records[1]);
    assert.deepEqual(given, records);
  });
});

describe('createSearch', () => {
  const searchRecords = (records, query) => createSearch(records)(query);
  const records = [
    record('2026-12-24 09:35', 170, 65, 'After Lunch (100%)'), // Normal
    record('2026-11-02 07:00', 160, 90, '早餐前'), // Obese
    record('2025-12-01', 175, 50), // Underweight
  ];
  const cases = [
    ['', [0, 1, 2]],
    ['   ', [0, 1, 2]],
    ['after lunch', [0]],
    [' LUNCH ', [0]],
    ['(100%)', [0]],
    ['.*', []],
    ['早餐', [1]],
    ['2026-1', [0, 1]],
    ['obese', [1]],
    ['weight', [2]],
    ['no such text', []],
  ];
  for (const [query, expected] of cases) {
    test(`${JSON.stringify(query)} finds ${JSON.stringify(expected)}`, () => {
      assert.deepEqual(searchRecords(records, query), expected.map((index) => records[index]));
    });
  }

  // Guards the speed without a stopwatch, which would fail at random in CI.
  test('works out no BMI for a query that is in no category name', () => {
    const untouchable = { date: '2026-12-24', note: 'lunch', get heightCm() { throw new Error('height was read'); } };
    assert.deepEqual(searchRecords([untouchable], 'dinner'), []);
    assert.throws(() => searchRecords([untouchable], 'obese'), /height was read/);
  });

  // The expected matches are worked out here, in whole numbers, without src/.
  test('finds exactly the records whose date, category or note contains the query', () => {
    const { int, pick, string } = createRandom(20261224);
    const categoryOf = (heightMm, weightHg) => {
      const reaches = (tenfoldCutOff) => weightHg * 1_000_000 >= tenfoldCutOff * heightMm ** 2;
      if (reaches(300)) return 'obese';
      if (reaches(250)) return 'overweight';
      return reaches(185) ? 'normal' : 'underweight';
    };
    for (let round = 1; round <= 1000; round += 1) {
      const samples = Array.from({ length: 20 }, () => {
        const [heightMm, weightHg] = [int(1400, 2000), int(400, 1300)];
        const date = `202${int(0, 6)}-1${int(0, 2)}-2${int(0, 8)}`;
        const note = string([...'aBeNoRwİ早É2-', ' over', 'Weight'], 8).trim();
        return {
          saved: record(date, heightMm / 10, weightHg / 10, note),
          texts: [date, note.toLowerCase(), categoryOf(heightMm, weightHg)],
        };
      });
      const source = pick(pick(samples).texts);
      const start = int(0, source.length);
      const query = pick([source.slice(start, start + int(1, 6)), string([...'ovErnm早2- '], 3)]);
      const needle = query.trim().toLowerCase();
      assert.deepEqual(
        searchRecords(samples.map(({ saved }) => saved), query),
        samples.filter(({ texts }) => texts.some((text) => text.includes(needle))).map(({ saved }) => saved),
        `round ${round}, query ${JSON.stringify(query)}`,
      );
    }
  });
});

describe('toCsv', () => {
  test('writes metric values with a byte order mark and quoted notes', () => {
    assert.equal(
      toCsv([record('2026-12-24 09:35', 170.5, 65, 'said "hi", left')]),
      `\uFEFF${HEADER}\r\n2026-12-24 09:35,170.5,65,22.4,Normal,"said ""hi"", left"\r\n`,
    );
  });

  // Each note would be run as a formula by a spreadsheet if written as is.
  const formulas = [
    ['=1+1', "'=1+1"],
    ['+1', "'+1"],
    ['-1', "'-1"],
    ['@SUM(A1)', "'@SUM(A1)"],
    ['＝1+1', "'＝1+1"],
    ["'=1", "''=1"],
    ['a;=1+1;b', "a;'=1+1;b"], // where the column separator is a semicolon
    ['a; ;-1', "a; ;'-1"],
    // Some readers drop the quotes before the formula in the second column.
    ['a;"=1+1;b', `a;""'=1+1;b`],
    ['a;"" "=1+1', `a;"""" ""'=1+1`],
    [`a;"'=1+1`, `a;""''=1+1`],
    [`a;'"=1+1`, `a;'""'=1+1`],
    ['"=1+1"', `""'=1+1""`],
    ['a;\u200B=1+1', "a;\u200B'=1+1"], // zero-width space
    ['a;\u00A0"@x', `a;\u00A0""'@x`],
    ['a",=1+1', `a"",'=1+1`], // where a doubled quote ends the field
    ['a-1=b', 'a-1=b'],
    ["it's; fine", "it's; fine"],
  ];
  for (const [note, written] of formulas) {
    test(`note ${note} is written as ${written} and imported unchanged`, () => {
      const records = [record('2026-12-24', 170, 65, note)];
      const csv = toCsv(records);
      assert.ok(csv.endsWith(`,"${written}"\r\n`), csv);
      assert.deepEqual(fromCsv(csv), { ok: true, records, errors: [] });
    });
  }
});

describe('fromCsv', () => {
  test('needs only the date, height and weight columns, in any order and case', () => {
    assert.deepEqual(fromCsv('Weight_kg, DATE ,extra,height_cm\n65,2026-12-24,?,170'), {
      ok: true,
      records: [record('2026-12-24', 170, 65)],
      errors: [],
    });
  });

  test('ignores the bmi and category columns', () => {
    assert.deepEqual(importRows('2026-12-24,170,65,99,Obese,').records, [record('2026-12-24', 170, 65)]);
  });

  test('a quoted decimal comma is a number, an unquoted one is a column too many', () => {
    const { records, errors } = importRows('2026-12-24,"170,5",65,,,', '2026-12-24,170,5,65,,,');
    assert.deepEqual(records, [record('2026-12-24', 170.5, 65)]);
    assert.deepEqual(errors, [{ row: 3, message: 'Expected 6 columns but found 7.' }]);
  });

  test('reports each bad row by its spreadsheet row number and keeps the good ones', () => {
    const { records, errors } = importRows(
      '2026-12-24,170,65,,,first',
      '2026-12-24,1.7,65,,,',
      '',
      ',,,,,',
      'soon,170,abc,,,',
      '2026-12-24,170',
      '2026-12-24,170,65,,,"two\nlines"',
      '2026-12-24,170,65,,,"x"y',
      '2026-12-25,170,66,,,last',
    );
    assert.deepEqual(records, [record('2026-12-24', 170, 65, 'first'), record('2026-12-25', 170, 66, 'last')]);
    assert.deepEqual(errors, [
      { row: 3, message: 'Height must be between 50 and 300 cm.' },
      { row: 6, message: 'Date must be a real date like 2026-12-24 09:35. Weight must be a number.' },
      { row: 7, message: 'Expected 6 columns but found 2.' },
      { row: 8, message: 'Note must be a single line of plain text.' },
      { row: 9, message: 'There is text after a closing quote.' },
    ]);
  });

  test('a quote that is never closed is reported where it starts', () => {
    const { records, errors } = importRows('2026-12-24,170,65,,,ok', '2026-12-25,170,65,,,"oops', '2026-12-26,170,65,,,');
    assert.equal(records.length, 1);
    assert.deepEqual(errors, [
      { row: 3, message: 'A quote is never closed, so the rest of the file could not be read.' },
    ]);
  });

  for (const newline of ['\n', '\r\n', '\r']) {
    test(`reads lines ending in ${JSON.stringify(newline)}`, () => {
      const csv = [HEADER, '2026-12-24,170,65,,,a', '2026-12-25,170,65,,,b', ''].join(newline);
      const { records, errors } = fromCsv(csv);
      assert.deepEqual([records.map(({ note }) => note), errors], [['a', 'b'], []]);
    });
  }

  for (const text of ['', '\uFEFF', 'hello', 'date;height_cm;weight_kg\n2026-12-24;170;65', '"date,height_cm,weight_kg']) {
    test(`rejects the whole file ${JSON.stringify(text)}`, () => {
      assert.deepEqual(fromCsv(text), {
        ok: false,
        error: 'The first row must name the columns date, height_cm, weight_kg.',
      });
    });
  }

  test('rejects a repeated column, which would be ambiguous', () => {
    assert.deepEqual(fromCsv('date,height_cm,weight_kg,date\n'), {
      ok: false,
      error: 'The column date appears more than once.',
    });
  });

  test('accepts 100,000 rows and refuses a file with more', () => {
    const rows = (count) => `date,height_cm,weight_kg\n${'2026-12-24,170,65\n'.repeat(count)}`;
    assert.equal(fromCsv(rows(100_000)).records.length, 100_000);
    const refused = { ok: false, error: 'The file has more than 100,000 rows.' };
    assert.deepEqual(fromCsv(rows(100_001)), refused);
    assert.deepEqual(fromCsv('\n'.repeat(10_000_000)), refused);
  });

  // Guards against backtracking on hostile files.
  test('a field of 1,000,000 apostrophes, semicolons or spaces is rejected quickly', () => {
    const start = performance.now();
    for (const char of ["'", ';', ' ']) {
      const { errors } = importRows(`2026-12-24,170,65,,,x${char.repeat(1_000_000)}x`);
      assert.equal(errors.length, 1);
    }
    const elapsed = performance.now() - start;
    assert.ok(elapsed < 2000, `took ${Math.round(elapsed)} ms`);
  });
});

describe('stored format', () => {
  test('is null for anything serialize() did not write', () => {
    const texts = ['', 'null', '{}', '[]', '{"version":2,"rows":[]}', '{"version":1}', '{"version":1,"rows":[null]}',
      '{"version":1,"rows":[["2026-12-24",170,65]]}', '{"version":1,"rows":[["2026-12-24",1.7,65,""]]}'];
    for (const text of texts) assert.equal(deserialize(text), null, text);
  });
});

describe('round trips', () => {
  const SEED = 20261224;
  const ROUNDS = 1000;
  const NOTE_CHARACTERS = [...'ab \'"",;;=+-@＝早😀<&\\\u200B'];

  test(`random records survive CSV and storage unchanged (${ROUNDS} rounds, seed ${SEED})`, () => {
    const random = createRandom(SEED);
    let formulaLike = 0;
    for (const round of rounds(ROUNDS)) {
      const records = Array.from({ length: random.int(0, 4) }, () => record(
        `20${random.int(10, 99)}-0${random.int(1, 9)}-${random.int(10, 28)}${random.pick(['', ' 07:05', ' 23:59'])}`,
        random.int(5000, 30000) / 100,
        // Unrounded, as after a conversion from pounds.
        random.int(23, 1433) * 0.45359237,
        random.string(NOTE_CHARACTERS, 12).trim(),
      ));
      formulaLike += records.filter(({ note }) => /(^|[;,])[\s"'\u200B]*[=+\-@＝]/.test(note)).length;
      const context = `seed ${SEED}, round ${round}, ${JSON.stringify(records)}`;

      const csv = toCsv(records);
      assert.deepEqual(fromCsv(csv), { ok: true, records, errors: [] }, context);
      // Wherever a reader starts a new cell and however it treats quotes, the
      // cell must not start with a formula.
      for (const line of csv.trimEnd().split('\r\n').slice(1)) {
        const note = line.split(',').slice(5).join(',');
        for (const cell of note.split(/[;,]/)) {
          assert.doesNotMatch(cell.replace(/[\s"\u200B]/g, ''), /^[=+\-@＝]/, context);
        }
      }
      assert.deepEqual(deserialize(serialize(records)), records, context);
    }
    assert.ok(formulaLike > 100, `only ${formulaLike} formula-like notes generated`);
  });
});
