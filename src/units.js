// Imperial units: converts what the user types in ft, in and lb to the metric
// text that Bmi.evaluateInputs() takes, and metric text back for display.
//
// Everything else in the app is metric. Like src/bmi.js this is a classic
// script of pure functions: no DOM, no storage, no network.
const Units = ((Bmi) => {
  // Both factors are exact by definition.
  const CM_PER_INCH = 2.54;
  const KG_PER_POUND = 0.45359237;
  const INCHES_PER_FOOT = 12;

  const isBlank = (raw) => String(raw).trim() === "";
  const failure = (error) => ({ ok: false, error });

  // Returns { ok: true, text } with the height in cm, or { ok: false, error }.
  // Either part may be left blank: "6 ft" and "70 in" are both heights.
  function heightToMetric(feetRaw, inchesRaw) {
    if (isBlank(feetRaw) && isBlank(inchesRaw)) return failure("Height is required.");

    const feetText = isBlank(feetRaw) ? "0" : feetRaw;
    const inchesText = isBlank(inchesRaw) ? "0" : inchesRaw;
    const error = [
      Bmi.validateNumber("Height (ft)", feetText),
      Bmi.validateNumber("Height (in)", inchesText),
    ].filter((message) => message !== null).join(" ");
    if (error !== "") return failure(error);

    const feet = Bmi.parseNumber(feetText);
    const inches = Bmi.parseNumber(inchesText);
    // People write 5'11" as 5.11, which as a decimal would be 5 ft 1.3 in.
    // Hundreds of digits become Infinity: out of range, not a fraction.
    if (Number.isFinite(feet) && !Number.isInteger(feet)) {
      return failure("Height (ft) must be a whole number. Enter the rest in inches.");
    }
    if (feet > 0 && inches >= INCHES_PER_FOOT) return failure("Height (in) must be less than 12.");

    const { min, max } = Bmi.HEIGHT_LIMITS;
    return toMetric("Height", feet * INCHES_PER_FOOT + inches, CM_PER_INCH, Bmi.HEIGHT_LIMITS, () =>
      `${formatHeight(tenthsUp(min / CM_PER_INCH))} and ${formatHeight(tenthsDown(max / CM_PER_INCH))}`);
  }

  // Returns { ok: true, text } with the weight in kg, or { ok: false, error }.
  function weightToMetric(poundsRaw) {
    const error = Bmi.validateNumber("Weight", poundsRaw);
    if (error !== null) return failure(error);

    const { min, max } = Bmi.WEIGHT_LIMITS;
    return toMetric("Weight", Bmi.parseNumber(poundsRaw), KG_PER_POUND, Bmi.WEIGHT_LIMITS, () =>
      `${tenthsUp(min / KG_PER_POUND) / 10} and ${tenthsDown(max / KG_PER_POUND) / 10} lb`);
  }

  // The limits are the metric ones; only the message is in imperial units.
  function toMetric(label, value, factor, { min, max }, describeLimits) {
    if (value === 0) return failure(`${label} must be greater than 0.`);
    const metric = value * factor;
    if (metric < min || metric > max) {
      return failure(`${label} must be between ${describeLimits()}.`);
    }
    return { ok: true, text: String(metric) };
  }

  // Limits are rounded inwards, so the values in a message are always accepted.
  const tenthsUp = (value) => Math.ceil(value * 10);
  const tenthsDown = (value) => Math.floor(value * 10);

  // Splits after rounding, so 182.8 cm is 6 ft 0 in and never 5 ft 12 in.
  function splitHeight(tenthsOfInch) {
    const tenthsPerFoot = INCHES_PER_FOOT * 10;
    return {
      feet: String(Math.floor(tenthsOfInch / tenthsPerFoot)),
      inches: String((tenthsOfInch % tenthsPerFoot) / 10),
    };
  }

  function formatHeight(tenthsOfInch) {
    const { feet, inches } = splitHeight(tenthsOfInch);
    return `${feet} ft ${inches} in`;
  }

  // Display values, rounded to one decimal. Null when the metric text is not a
  // valid height or weight.
  function heightFromMetric(cmRaw) {
    if (Bmi.validateField("Height", cmRaw, Bmi.HEIGHT_LIMITS) !== null) return null;
    return splitHeight(Math.round((Bmi.parseNumber(cmRaw) / CM_PER_INCH) * 10));
  }

  function weightFromMetric(kgRaw) {
    if (Bmi.validateField("Weight", kgRaw, Bmi.WEIGHT_LIMITS) !== null) return null;
    return roundText(Bmi.parseNumber(kgRaw) / KG_PER_POUND);
  }

  // One decimal, without a trailing ".0".
  const roundText = (value) => String(Math.round(value * 10) / 10);

  return Object.freeze({
    heightToMetric,
    weightToMetric,
    heightFromMetric,
    weightFromMetric,
    roundText,
  });
})(typeof module === "object" ? require("./bmi.js") : Bmi);

if (typeof module === "object") module.exports = Units;
