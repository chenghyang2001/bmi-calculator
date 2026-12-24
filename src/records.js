// Saved measurements: validation, search, CSV and the stored format. Pure
// functions, no DOM, no storage, no network. Loaded after bmi.js, and a classic
// script for the same reason.
//
// A record is { date, heightCm, weightKg, note }, always metric. The BMI and the
// category are never stored: they are worked out from the record when needed.
const Records = (() => {
  const { CATEGORIES, calculateBmi, evaluateInputs, getCategory, normalizeNumberText } = typeof module === "object" ? require("./bmi.js") : Bmi;

  const MAX_NOTE_LENGTH = 200;
  // Without a limit, a small file of only line breaks uses gigabytes of memory.
  const MAX_CSV_ROWS = 100_000;
  const CSV_COLUMNS = Object.freeze(["date", "height_cm", "weight_kg", "bmi", "category", "note"]);
  const REQUIRED_COLUMNS = ["date", "height_cm", "weight_kg"];

  // Local wall-clock time, such as "2026-12-24 09:35". What is stored, shown,
  // searched and exported is the same text, whatever the time zone.
  function formatDateTime(date) {
    const pad = (number) => String(number).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
      + ` ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  // Returns "YYYY-MM-DD HH:MM" or "YYYY-MM-DD", or null when it is not a real
  // date. Also reads what spreadsheets turn the date into when they save a CSV:
  // slashes, no leading zeros, and seconds, which are dropped.
  function normalizeDate(raw) {
    const match = raw.trim().match(
      /^(\d{4})([-/])(\d{1,2})\2(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::\d{2})?)?$/,
    );
    if (match === null) return null;

    const [, year, , month, day, hour = "0", minute = "0"] = match;
    const date = new Date(year, month - 1, day);
    // The Date constructor rolls February 30 over into March.
    const isRealDay = date.getFullYear() === Number(year)
      && date.getMonth() === month - 1
      && date.getDate() === Number(day);
    if (!isRealDay || hour > 23 || minute > 59) return null;

    const pad = (text) => text.padStart(2, "0");
    const dayText = `${year}-${pad(month)}-${pad(day)}`;
    return match[5] === undefined ? dayText : `${dayText} ${pad(hour)}:${minute}`;
  }

  // The only way to make a record, whether it was typed, imported or stored.
  // Takes strings; returns { ok: false, error } or { ok: true, record }.
  function createRecord({ date, height, weight, note }) {
    const errors = [];

    const normalizedDate = normalizeDate(date);
    if (normalizedDate === null) errors.push("Date must be a real date like 2026-12-24 09:35.");

    const outcome = evaluateInputs(height, weight);
    if (!outcome.ok) errors.push(outcome.error);

    const trimmedNote = note.trim();
    if (trimmedNote.length > MAX_NOTE_LENGTH) {
      errors.push(`Note must be at most ${MAX_NOTE_LENGTH} characters.`);
    }
    if (/[\u0000-\u001F\u007F-\u009F\u2028\u2029]/.test(trimmedNote)) {
      errors.push("Note must be a single line of plain text.");
    }

    if (errors.length > 0) return { ok: false, error: errors.join(" ") };
    return {
      ok: true,
      record: {
        date: normalizedDate,
        heightCm: Number(normalizeNumberText(height)),
        weightKg: Number(normalizeNumberText(weight)),
        note: trimmedNote,
      },
    };
  }

  // Returns { bmiText, category } for a record.
  function describeRecord({ heightCm, weightKg }) {
    const { bmiText, category } = evaluateInputs(heightCm, weightKg);
    return { bmiText, category };
  }

  // Two records with the same key are the same measurement.
  function keyOf(record) {
    return JSON.stringify(toRow(record));
  }

  // Adds records and keeps the newest first. Records that are already there are
  // skipped, so a corrected CSV can be imported again.
  function addRecords(existing, added) {
    const seen = new Set(existing.map(keyOf));
    const fresh = added.filter((record) => {
      const key = keyOf(record);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const records = [...fresh, ...existing]
      .sort((a, b) => (a.date === b.date ? 0 : a.date < b.date ? 1 : -1));
    return { records, addedCount: fresh.length, duplicateCount: added.length - fresh.length };
  }

  // Leaves out one measurement and keeps the order of the others. removedCount
  // is 0 when it is not there, for example because another tab deleted it.
  function removeRecord(existing, record) {
    const key = keyOf(record);
    const records = existing.filter((other) => keyOf(other) !== key);
    return { records, removedCount: existing.length - records.length };
  }

  // Returns a function that takes a query and returns the matching records, in
  // the same order: a case-insensitive text search in the date, the category and
  // the note. An empty query matches everything. Make a new one when the list
  // changes.
  //
  // The search runs over every record for each typed character, so the
  // lower-case text is made once, here. The query is compared with the four
  // category names once, and a record's category is worked out only when that can
  // decide the match. Records are already validated, so that does not need the
  // much slower evaluateInputs().
  function createSearch(records) {
    // Neither part can contain a line break, so no match runs across it.
    const texts = records.map(({ date, note }) => `${date}\n${note}`.toLowerCase());

    return (query) => {
      const needle = query.trim().toLowerCase();
      if (needle === "") return records;
      const categories = CATEGORIES.filter((category) => category.toLowerCase().includes(needle));
      return records.filter((record, index) =>
        texts[index].includes(needle)
        || (categories.length > 0
          && categories.includes(getCategory(calculateBmi(record.heightCm, record.weightKg)))));
    };
  }

  // --- CSV ---

  // Spreadsheets run a cell that starts with one of these as a formula, even
  // when the CSV field is quoted. A leading apostrophe makes it text. Notes also
  // need one after a semicolon, which is the column separator in many regions,
  // and after a comma, for readers that misjudge where the quoted note ends.
  // Readers may also drop quotes, spaces and invisible characters (\p{C}) before
  // the formula, so the apostrophe goes directly in front of it. One that is
  // already there gets another, so importing restores the exact note.
  function escapeFormulas(text) {
    return text.replace(/(^|[;,])([\s"'\p{C}]*)(?=[=+\-@＝＋－＠])/gu, "$1$2'");
  }

  function unescapeFormulas(text) {
    return text.replace(/(^|[;,])([\s"'\p{C}]*)'(?=[=+\-@＝＋－＠])/gu, "$1$2");
  }

  // Starts with a byte order mark, without which Excel misreads non-English notes.
  function toCsv(records) {
    const lines = records.map((record) => {
      const { bmiText, category } = describeRecord(record);
      const note = escapeFormulas(record.note).replaceAll('"', '""');
      return [record.date, record.heightCm, record.weightKg, bmiText, category, `"${note}"`].join(",");
    });
    return `\uFEFF${[CSV_COLUMNS.join(","), ...lines].join("\r\n")}\r\n`;
  }

  // Splits CSV text into rows of { fields, error }, where error is null unless
  // the quoting is broken. Stops after `maxRows` rows.
  function parseCsv(text, maxRows) {
    const rows = [];
    let at = 0;

    function skipTo(pattern) {
      pattern.lastIndex = at;
      const start = at;
      at = pattern.exec(text)?.index ?? text.length;
      return text.slice(start, at);
    }

    while (at < text.length && rows.length < maxRows) {
      const row = { fields: [], error: null };
      for (;;) {
        let field = "";
        if (text[at] === '"') {
          at += 1;
          for (;;) {
            field += skipTo(/"/g);
            if (at === text.length) {
              row.error = "A quote is never closed, so the rest of the file could not be read.";
              break;
            }
            at += 1;
            if (text[at] !== '"') break;
            field += '"';
            at += 1;
          }
          if (skipTo(/[,\r\n]/g) !== "") row.error = "There is text after a closing quote.";
        } else {
          field = skipTo(/[,\r\n]/g);
        }
        row.fields.push(field);
        if (text[at] !== ",") break;
        at += 1;
      }
      at += text.startsWith("\r\n", at) ? 2 : 1;
      rows.push(row);
    }
    return rows;
  }

  // Returns { ok: false, error } when the file as a whole is unusable, otherwise
  // { ok: true, records, errors }, where errors has one { row, message } for
  // every rejected row. Rows are numbered as in a spreadsheet: the header is 1.
  // The bmi and category columns are ignored, because they follow from the rest.
  function fromCsv(text) {
    // One more than allowed for the header, and one more to notice the excess.
    const [header, ...rows] = parseCsv(text.replace(/^\uFEFF/, ""), MAX_CSV_ROWS + 2);
    if (rows.length > MAX_CSV_ROWS) {
      return { ok: false, error: `The file has more than ${MAX_CSV_ROWS.toLocaleString("en")} rows.` };
    }
    const names = (header?.fields ?? []).map((name) => name.trim().toLowerCase());
    if (header?.error || REQUIRED_COLUMNS.some((name) => !names.includes(name))) {
      return { ok: false, error: `The first row must name the columns ${REQUIRED_COLUMNS.join(", ")}.` };
    }
    const repeated = CSV_COLUMNS.find((name) => names.indexOf(name) !== names.lastIndexOf(name));
    if (repeated) return { ok: false, error: `The column ${repeated} appears more than once.` };

    const records = [];
    const errors = [];
    rows.forEach(({ fields, error }, index) => {
      const reject = (message) => errors.push({ row: index + 2, message });
      if (error !== null) return reject(error);
      if (fields.every((field) => field.trim() === "")) return;
      if (fields.length !== names.length) {
        return reject(`Expected ${names.length} columns but found ${fields.length}.`);
      }

      const field = (name) => fields[names.indexOf(name)] ?? "";
      const outcome = createRecord({
        date: field("date"),
        height: field("height_cm"),
        weight: field("weight_kg"),
        note: unescapeFormulas(field("note").trim()),
      });
      if (!outcome.ok) return reject(outcome.error);
      records.push(outcome.record);
    });
    return { ok: true, records, errors };
  }

  // --- Stored format ---

  // Rows instead of objects: browsers allow only about 5 million characters.
  function toRow({ date, heightCm, weightKg, note }) {
    return [date, heightCm, weightKg, note];
  }

  function serialize(records) {
    return JSON.stringify({ version: 1, rows: records.map(toRow) });
  }

  // Returns the records, or null when the text is not something serialize()
  // wrote. The caller must not overwrite data it could not read.
  function deserialize(text) {
    try {
      const { version, rows } = JSON.parse(text);
      if (version !== 1) return null;
      const records = rows.map(([date, height, weight, note]) =>
        createRecord({ date, height, weight, note }));
      return records.every(({ ok }) => ok) ? records.map(({ record }) => record) : null;
    } catch {
      return null;
    }
  }

  return Object.freeze({
    MAX_NOTE_LENGTH,
    formatDateTime,
    createRecord,
    describeRecord,
    addRecords,
    removeRecord,
    createSearch,
    toCsv,
    fromCsv,
    serialize,
    deserialize,
  });
})();

if (typeof module === "object") module.exports = Records;
