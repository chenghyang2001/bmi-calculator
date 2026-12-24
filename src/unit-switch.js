// Connects the Metric / Imperial buttons to the form. The page reads the form
// only through UnitSwitch.readMetric(), so everything after it stays metric.
const UnitSwitch = (() => {
  const element = (id) => document.getElementById(id);
  const UNITS = ["metric", "imperial"];

  // Metric raw text goes to Bmi.evaluateInputs() as typed, which validates it.
  const quantities = [
    {
      fields: { metric: ["height"], imperial: ["height-ft", "height-in"] },
      toMetric: () => Units.heightToMetric(element("height-ft").value, element("height-in").value),
      showImperial() {
        const shown = Units.heightFromMetric(element("height").value);
        element("height-ft").value = shown === null ? "" : shown.feet;
        element("height-in").value = shown === null ? "" : shown.inches;
        return shown !== null;
      },
    },
    {
      fields: { metric: ["weight"], imperial: ["weight-lb"] },
      toMetric: () => Units.weightToMetric(element("weight-lb").value),
      showImperial() {
        const shown = Units.weightFromMetric(element("weight").value);
        element("weight-lb").value = shown === null ? "" : shown;
        return shown !== null;
      },
    },
  ];

  let unit = "metric";

  // `typedIn` is the unit the user last typed this quantity in. Values shown
  // after a switch are rounded, so calculations keep using the typed ones:
  // switching units can never change a BMI or its category.
  for (const quantity of quantities) {
    quantity.typedIn = unit;
    for (const typedUnit of UNITS) {
      for (const id of quantity.fields[typedUnit]) {
        element(id).addEventListener("input", () => {
          quantity.typedIn = typedUnit;
        });
      }
    }
  }

  function showMetric(quantity) {
    const converted = quantity.toMetric();
    element(quantity.fields.metric[0]).value = converted.ok ? Units.roundText(Number(converted.text)) : "";
    return converted.ok;
  }

  function switchTo(newUnit) {
    if (newUnit === unit) return;
    unit = newUnit;
    for (const quantity of quantities) {
      if (quantity.typedIn === unit) continue;
      const shown = unit === "imperial" ? quantity.showImperial() : showMetric(quantity);
      // Nothing valid to carry over: start again from the emptied fields.
      if (!shown) quantity.typedIn = unit;
    }
    for (const name of UNITS) {
      element(`${name}-fields`).hidden = name !== unit;
      element(`unit-${name}`).setAttribute("aria-pressed", String(name === unit));
    }
    // An error names the old unit's fields and limits. A result stays correct.
    element("error").textContent = "";
    element("error").hidden = true;
    // The hint is about the two metric fields, which are no longer the same ones.
    element("swap-hint").hidden = true;
  }

  for (const name of UNITS) {
    element(`unit-${name}`).addEventListener("click", () => switchTo(name));
  }

  // Reset empties every field but keeps the chosen unit.
  element("bmi-form").addEventListener("reset", () => {
    for (const quantity of quantities) quantity.typedIn = unit;
  });

  // Returns { ok: true, heightRaw, weightRaw } in cm and kg, for
  // Bmi.evaluateInputs(), or { ok: false, error } for bad imperial input.
  function readMetric() {
    const [height, weight] = quantities.map((quantity) =>
      quantity.typedIn === "imperial"
        ? quantity.toMetric()
        : { ok: true, text: element(quantity.fields.metric[0]).value });
    const errors = [height, weight].filter(({ ok }) => !ok).map(({ error }) => error);
    if (errors.length > 0) return { ok: false, error: errors.join(" ") };
    return { ok: true, heightRaw: height.text, weightRaw: weight.text };
  }

  // Whether the user sees the metric fields right now.
  const isMetric = () => unit === "metric";

  return Object.freeze({ readMetric, isMetric });
})();
