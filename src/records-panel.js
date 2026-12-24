// The "Saved measurements" part of the page: connects the #records markup to
// Records and localStorage. Notes and imported files are untrusted, so notes only
// ever reach the page through textContent, and no text is turned into HTML.
const RecordsPanel = (() => {
  // Pages on the same host share localStorage, hence the prefix.
  const STORAGE_KEY = "bmi-calculator.records";
  const MAX_SHOWN = 100;
  const MAX_ERRORS_SHOWN = 100;
  const MAX_FILE_BYTES = 10 * 1024 * 1024;

  const UNREADABLE = "Your saved measurements could not be read, so they were left as they are. "
    + "Delete all removes them and starts over.";
  const UNAVAILABLE = "This browser does not allow this page to save measurements.";
  const NOT_SAVED = "Nothing was saved: the browser's storage is full or turned off.";
  const NOT_DELETED = "Nothing was deleted: the browser's storage could not be changed.";

  const element = (id) => document.getElementById(id);
  const count = (number, noun) => `${number.toLocaleString("en")} ${noun}${number === 1 ? "" : "s"}`;

  let records = [];
  let search = Records.createSearch(records);
  let offered = null;
  // The list item of each record that is listed right now, in order. The next
  // render() reuses them, because most typed characters change few or none.
  // Keyed by the record object: load() makes new ones, so an item can never be
  // reused for other data.
  let listedItems = new Map();
  // Which record each Delete button belongs to. Weak, so that the buttons of
  // items that are no longer listed can be freed.
  const recordOfButton = new WeakMap();

  // The only place that may change `records`, so that the search never lags behind.
  function show(newRecords) {
    records = newRecords;
    search = Records.createSearch(records);
    render();
  }

  // --- Storage ---

  // Returns { ok: true, records } or { ok: false, error }.
  function load() {
    let text;
    try {
      text = localStorage.getItem(STORAGE_KEY);
    } catch {
      return { ok: false, error: UNAVAILABLE };
    }
    const stored = text === null ? [] : Records.deserialize(text);
    return stored === null ? { ok: false, error: UNREADABLE } : { ok: true, records: stored };
  }

  // Reads storage again first, so that measurements saved in another tab are
  // kept. Returns { ok: true, addedCount, duplicateCount } or { ok: false, error }.
  function store(added) {
    const loaded = load();
    if (!loaded.ok) return loaded;
    const { records: merged, ...counts } = Records.addRecords(loaded.records, added);
    try {
      localStorage.setItem(STORAGE_KEY, Records.serialize(merged));
    } catch {
      return { ok: false, error: NOT_SAVED };
    }
    show(merged);
    return { ok: true, ...counts };
  }

  // Reads storage again first, for the same reason as store(). Returns
  // { ok: true, removedCount } or { ok: false, error }.
  function remove(record) {
    const loaded = load();
    if (!loaded.ok) return loaded;
    const { records: remaining, removedCount } = Records.removeRecord(loaded.records, record);
    if (removedCount > 0) {
      try {
        // No key at all, as after Delete all, rather than an empty list.
        if (remaining.length === 0) localStorage.removeItem(STORAGE_KEY);
        else localStorage.setItem(STORAGE_KEY, Records.serialize(remaining));
      } catch {
        return { ok: false, error: NOT_DELETED };
      }
    }
    show(remaining);
    return { ok: true, removedCount };
  }

  // --- Display ---

  function textElement(tag, className, text) {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
  }

  // Returns the texts shown for a record, such as "22.5 Normal" and "170 cm, 65 kg".
  function describe(record) {
    const { bmiText, category } = Records.describeRecord(record);
    const round = (value) => Number(value.toFixed(2));
    return {
      result: `${bmiText} ${category}`,
      size: `${round(record.heightCm)} cm, ${round(record.weightKg)} kg`,
    };
  }

  // The clicks are handled by deleteOne(), once for the whole list: the search
  // makes up to 100 of these for each typed character.
  function deleteButton(record, { result, size }) {
    const button = textElement("button", "record-delete", "Delete");
    button.type = "button";
    // Says which measurement it deletes. The note is untrusted, so it stays out.
    button.setAttribute("aria-label", `Delete measurement ${record.date}, ${result}, ${size}`);
    recordOfButton.set(button, record);
    return button;
  }

  function recordItem(record) {
    const texts = describe(record);
    const item = document.createElement("li");
    item.append(
      textElement("span", "record-bmi", texts.result),
      textElement("span", "record-date", record.date),
      textElement("span", "record-size", texts.size),
      deleteButton(record, texts),
    );
    if (record.note !== "") item.append(textElement("span", "record-note", record.note));
    return item;
  }

  function list(shown) {
    const before = [...listedItems.values()];
    listedItems = new Map(shown.map((record) => [record, listedItems.get(record) ?? recordItem(record)]));
    const items = [...listedItems.values()];
    // Even putting the same items back makes the browser lay out all of them again.
    const isSame = items.length === before.length && items.every((item, index) => item === before[index]);
    if (!isSame) element("records-list").replaceChildren(...items);
  }

  function render() {
    const matches = search(element("records-search").value);
    const shown = matches.slice(0, MAX_SHOWN);
    list(shown);

    let summary = "No saved measurements yet.";
    if (records.length > 0) {
      summary = matches.length === records.length
        ? count(records.length, "measurement")
        : `${matches.length.toLocaleString("en")} of ${count(records.length, "measurement")} match`;
      if (matches.length > shown.length) summary += `, newest ${shown.length} shown`;
      summary += ".";
    }
    element("records-count").textContent = summary;
    element("records-find").hidden = records.length === 0;
    element("records-export").hidden = records.length === 0;
    element("records-delete").hidden = records.length === 0;
  }

  // Replaces the previous message. Each entry of rowErrors gets its own line.
  function report({ message = "", error = "", rowErrors = [] }) {
    element("records-message").textContent = message;
    element("records-error").textContent = error;
    element("records-error").hidden = error === "";

    const lines = rowErrors.slice(0, MAX_ERRORS_SHOWN)
      .map(({ row, message: reason }) => `Row ${row}: ${reason}`);
    if (rowErrors.length > lines.length) {
      lines.push(`And ${count(rowErrors.length - lines.length, "more row")}.`);
    }
    element("records-row-errors").replaceChildren(...lines.map((line) => textElement("li", "", line)));
    element("records-row-errors").hidden = lines.length === 0;
  }

  function reload() {
    const loaded = load();
    show(loaded.ok ? loaded.records : []);
    if (!loaded.ok) {
      report(loaded);
      element("records-count").textContent = "";
      element("records-delete").hidden = loaded.error !== UNREADABLE;
    }
  }

  // --- Actions ---

  // Offers to save the measurement behind the result on screen. Takes the same
  // metric strings that were given to Bmi.evaluateInputs().
  function offer(height, weight) {
    offered = { height, weight };
    element("record-form").hidden = false;
  }

  // Call this when the result is hidden, except on Reset, which is handled here.
  // Keeps the note: the user may only be correcting the height or weight.
  function withdraw() {
    offered = null;
    element("record-form").hidden = true;
  }

  function saveOffered(event) {
    event.preventDefault();
    if (offered === null) return;

    const outcome = Records.createRecord({
      ...offered,
      date: Records.formatDateTime(new Date()),
      note: element("record-note").value,
    });
    if (!outcome.ok) return report(outcome);
    const stored = store([outcome.record]);
    if (!stored.ok) return report(stored);

    report({ message: stored.addedCount === 1 ? "Measurement saved." : "This measurement was already saved." });
    element("record-note").value = "";
    withdraw();
    // The focused button was just hidden; keep keyboard users in place.
    element("records-heading").focus();
  }

  async function importFile() {
    const input = element("records-file");
    const [file] = input.files;
    if (file === undefined) return;

    if (file.size > MAX_FILE_BYTES) {
      input.value = "";
      return report({ error: "The file is larger than 10 MB. Nothing was imported." });
    }

    let text;
    try {
      const bytes = await file.arrayBuffer();
      // "fatal" rejects other encodings instead of importing garbled notes.
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      return report({ error: "The file could not be read. Save it as “CSV UTF-8” and try again." });
    } finally {
      input.value = ""; // So that choosing the same file again is noticed.
    }

    const parsed = Records.fromCsv(text);
    if (!parsed.ok) return report({ error: `${parsed.error} Nothing was imported.` });
    const { errors: rowErrors } = parsed;
    const stored = store(parsed.records);
    if (!stored.ok) return report({ error: stored.error, rowErrors });

    let message = `Imported ${count(stored.addedCount, "measurement")}.`;
    if (stored.duplicateCount > 0) message += ` Skipped ${stored.duplicateCount.toLocaleString("en")} already saved.`;
    const error = rowErrors.length === 0 ? "" : `${count(rowErrors.length, "row")} could not be imported:`;
    report({ message, error, rowErrors });
  }

  function exportFile() {
    const url = URL.createObjectURL(new Blob([Records.toCsv(records)], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "bmi-measurements.csv";
    link.click();
    // Some browsers read the blob only after click() has returned.
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    report({ message: `Exported ${count(records.length, "measurement")}.` });
  }

  function deleteOne({ target }) {
    const button = target.closest(".record-delete");
    if (button === null) return; // Somewhere else in the list.
    const record = recordOfButton.get(button);
    // The date alone is not enough: two measurements can be from the same minute.
    const { result, size } = describe(record);
    if (!window.confirm(`Delete the measurement from ${record.date} (${result}, ${size})? This cannot be undone.`)) return;

    const removed = remove(record);
    if (!removed.ok) return report(removed);
    report({ message: removed.removedCount > 0 ? "Measurement deleted." : "This measurement was already deleted." });
    // The focused button is gone; keep keyboard users in place.
    element("records-heading").focus();
  }

  function deleteAll() {
    if (!window.confirm("Delete all saved measurements from this browser? This cannot be undone.")) return;
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      return report({ error: UNAVAILABLE });
    }
    element("records-search").value = "";
    report({ message: "All saved measurements were deleted." });
    reload();
    element("records-heading").focus();
  }

  element("record-note").maxLength = Records.MAX_NOTE_LENGTH;
  element("record-form").addEventListener("submit", saveOffered);
  // The note is outside #bmi-form, so the browser does not empty it on Reset.
  element("bmi-form").addEventListener("reset", () => {
    element("record-note").value = "";
    withdraw();
  });
  element("records-search").addEventListener("input", render);
  element("records-list").addEventListener("click", deleteOne);
  element("records-import").addEventListener("click", () => element("records-file").click());
  element("records-file").addEventListener("change", importFile);
  element("records-export").addEventListener("click", exportFile);
  element("records-delete").addEventListener("click", deleteAll);
  // Fires when another tab changes the storage; the key is null when it was emptied.
  window.addEventListener("storage", ({ key }) => {
    if (key === STORAGE_KEY || key === null) reload();
  });
  reload();

  return Object.freeze({ offer, withdraw });
})();
