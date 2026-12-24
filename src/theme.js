// Light and dark theme. The colors are in src/theme.css.
//
// Load this in <head>: it applies a saved choice before the first paint, so
// the page never flashes the wrong theme. Only the word "light" or "dark" is
// saved, in this browser's localStorage.
const Theme = (() => {
  const STORAGE_KEY = "bmi-theme";
  const systemDark = window.matchMedia("(prefers-color-scheme: dark)");

  // The user's own choice, or null to follow the system.
  let choice = readChoice();
  applyChoice();

  // Storage can be blocked by browser settings, and even reading the
  // localStorage property may then throw. The toggle still works without it,
  // but the choice lasts only until the page is closed.
  function readChoice() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      return saved === "light" || saved === "dark" ? saved : null;
    } catch {
      return null;
    }
  }

  function saveChoice() {
    try {
      if (choice === null) localStorage.removeItem(STORAGE_KEY);
      else localStorage.setItem(STORAGE_KEY, choice);
    } catch {
      // See readChoice().
    }
  }

  function applyChoice() {
    if (choice === null) delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = choice;
  }

  function systemTheme() {
    return systemDark.matches ? "dark" : "light";
  }

  function otherTheme() {
    return (choice ?? systemTheme()) === "dark" ? "light" : "dark";
  }

  // The button is hidden in the markup because it does nothing without this.
  function bindToggle(button) {
    const updateLabel = () => {
      button.textContent = `Use ${otherTheme()} mode`;
    };

    button.addEventListener("click", () => {
      const next = otherTheme();
      // Choosing what the system already uses goes back to following it.
      choice = next === systemTheme() ? null : next;
      applyChoice();
      saveChoice();
      updateLabel();
    });
    systemDark.addEventListener("change", updateLabel);

    updateLabel();
    button.hidden = false;
  }

  return Object.freeze({ bindToggle });
})();
