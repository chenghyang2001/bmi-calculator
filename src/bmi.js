// BMI core logic: pure functions, no DOM, no storage, no network.
//
// This is a classic script on purpose. Browsers refuse to load ES modules from
// file://, and the page must work when index.html is opened directly.
// In the browser it defines the global `Bmi`; in Node, import or require it.
const Bmi = (() => {
  // Returns the unrounded BMI: kg / m^2.
  function calculateBmi(heightCm, weightKg) {
    const heightM = heightCm / 100;
    return weightKg / (heightM * heightM);
  }

  // The BMI as shown to the user: one decimal, rounded half up. Use this for
  // every BMI on screen. toFixed() alone is not enough: 200 cm and 89.8 kg is
  // exactly 22.45, but the nearest floating-point number is just below that, so
  // it needs the same tiny tolerance as getCategory().
  function formatBmi(bmi) {
    return (bmi + 1e-9).toFixed(1);
  }

  // Every value getCategory() can return.
  const CATEGORIES = Object.freeze(["Underweight", "Normal", "Overweight", "Obese"]);

  // WHO adult cut-offs. Expects the unrounded BMI, so 24.96 is still Normal.
  // The tiny tolerance absorbs floating-point error: 160 cm and 64 kg is
  // exactly 25, but computes as 24.999999999999996.
  function getCategory(bmi) {
    const value = bmi + 1e-9;
    if (value < 18.5) return "Underweight";
    if (value < 25) return "Normal";
    if (value < 30) return "Overweight";
    return "Obese";
  }

  // Generous limits: they catch typos and wrong units, such as 1.7 for 1.7 m.
  const HEIGHT_LIMITS = Object.freeze({ min: 50, max: 300, unit: "cm" });
  const WEIGHT_LIMITS = Object.freeze({ min: 10, max: 650, unit: "kg" });

  // Rewrites what common keyboards produce into the form Number() reads:
  // full-width characters from East Asian input methods become ASCII, and a
  // decimal comma becomes a point, because many phone keypads offer only a
  // comma. A comma is never a thousands separator here: no accepted metric
  // value reaches 1,000, so "65,000" is read as 65.000. Pounds can reach 1,433,
  // but "1,200" is then read as 1.2 lb, which is rejected as too small.
  function normalizeNumberText(raw) {
    return String(raw)
      .replace(/[\uFF01-\uFF5E]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xFEE0))
      .replace(/,/g, ".")
      .trim();
  }

  // Only meaningful for text that passed validateNumber().
  function parseNumber(raw) {
    return Number(normalizeNumberText(raw));
  }

  // Returns an error message, or null when both raw strings are valid.
  function validateInputs(heightRaw, weightRaw) {
    const errors = [
      validateField("Height", heightRaw, HEIGHT_LIMITS),
      validateField("Weight", weightRaw, WEIGHT_LIMITS),
    ].filter((message) => message !== null);

    return errors.length > 0 ? errors.join(" ") : null;
  }

  // Checks one number without looking at its size: zero is allowed.
  function validateNumber(label, raw) {
    const text = normalizeNumberText(raw);
    if (text === "") return `${label} is required.`;

    // Plain decimals only: Number() alone would also accept "0x10" and "1e3".
    // Digits can match in only one way, so very long input stays fast.
    if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(text)) return `${label} must be a number.`;

    if (Number(text) < 0) return `${label} cannot be negative.`;
    return null;
  }

  function validateField(label, raw, { min, max, unit }) {
    const error = validateNumber(label, raw);
    if (error !== null) return error;

    const value = parseNumber(raw);
    if (value === 0) return `${label} must be greater than 0.`;
    if (value < min || value > max) {
      return `${label} must be between ${min} and ${max} ${unit}.`;
    }
    return null;
  }

  // The only source of results for the page. Takes the raw input strings and returns
  // either { ok: false, error } or { ok: true, bmi, bmiText, category }, so
  // invalid input can never carry a result.
  function evaluateInputs(heightRaw, weightRaw) {
    const error = validateInputs(heightRaw, weightRaw);
    if (error !== null) return { ok: false, error };

    const bmi = calculateBmi(parseNumber(heightRaw), parseNumber(weightRaw));
    return { ok: true, bmi, bmiText: formatBmi(bmi), category: getCategory(bmi) };
  }

  // Limits for looksSwapped(). A real BMI is almost never above 100, so a value
  // above it suggests a mistake. A high but possible BMI must not be questioned:
  // missing a mistake is better than doubting someone's real measurements.
  const HIGHEST_REAL_BMI = 100;
  // Swapping has to give an ordinary BMI. Otherwise the mistake is another one,
  // such as a typo, and the hint would point the wrong way.
  const PLAUSIBLE_BMI = Object.freeze({ min: 10, max: 60 });

  // Whether the height was probably typed as the weight and the other way round.
  // Only a hint: it never changes what evaluateInputs() returns. Takes metric raw
  // strings. The tolerance is the one in getCategory(): 130 cm and 16.9 kg is
  // exactly 10, but computes as 9.999999999999998.
  function looksSwapped(heightRaw, weightRaw) {
    // Also rejects anything that is not a readable, non-negative number, because
    // both fields are checked here, each as the other one.
    if (validateInputs(weightRaw, heightRaw) !== null) return false;

    const height = parseNumber(heightRaw);
    const weight = parseNumber(weightRaw);
    const swappedBmi = calculateBmi(weight, height);
    if (swappedBmi < PLAUSIBLE_BMI.min - 1e-9 || swappedBmi > PLAUSIBLE_BMI.max + 1e-9) return false;

    return validateInputs(heightRaw, weightRaw) !== null
      || calculateBmi(height, weight) > HIGHEST_REAL_BMI + 1e-9;
  }

  return Object.freeze({
    normalizeNumberText,
    calculateBmi,
    formatBmi,
    getCategory,
    parseNumber,
    validateNumber,
    validateField,
    validateInputs,
    evaluateInputs,
    looksSwapped,
    CATEGORIES,
    HEIGHT_LIMITS,
    WEIGHT_LIMITS,
  });
})();

if (typeof module === "object") module.exports = Bmi;
