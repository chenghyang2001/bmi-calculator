// Runs inside the page and returns { problems, measured }: every layout problem
// visible right now, and how many boxes were looked at. Playwright sends this
// function to the browser as text, so it cannot use anything outside itself.
export function measureLayout() {
  const TOLERANCE = 1; // Browsers round positions to fractions of a pixel.
  const MIN_TARGET = 24; // WCAG 2.2, 2.5.8: smallest width and height of a control.
  const problems = [];
  const root = document.documentElement;

  const nameOf = (element) => {
    if (element.id) return `#${element.id}`;
    const own = element.tagName.toLowerCase() + [...element.classList].map((name) => `.${name}`).join('');
    const parent = element.closest('[id]');
    return parent ? `#${parent.id} ${own}` : own;
  };
  const isVisible = (element) => element.checkVisibility({ visibilityProperty: true });
  const scrolls = (element) => /auto|scroll|hidden|clip/.test(getComputedStyle(element).overflowY);
  const isControl = (element) => element.matches('button, input');

  const elements = [...document.body.querySelectorAll('*')].filter(isVisible)
    .filter((element) => !element.matches('script, style'));

  // 1. Nothing scrolls sideways: not the page, not a list inside it.
  if (root.scrollWidth > root.clientWidth) {
    problems.push(`the page scrolls sideways: ${root.scrollWidth}px of content in ${root.clientWidth}px`);
  }
  for (const element of elements) {
    // Free text may be longer than its field; a number must be readable in full.
    if (element.matches('#record-note, #records-search')) continue;
    if ((scrolls(element) || element.matches('input')) && element.scrollWidth > element.clientWidth) {
      problems.push(`${nameOf(element)} cuts off its content: ${element.scrollWidth}px in ${element.clientWidth}px`);
    }
  }

  // The boxes a user sees: controls, and each line of text.
  const boxes = [];
  for (const element of elements) {
    if (isControl(element)) {
      const { left, right, top, bottom, width, height } = element.getBoundingClientRect();
      boxes.push({ owner: element, label: nameOf(element), left, right, top, bottom });
      if (width < MIN_TARGET || height < MIN_TARGET) {
        problems.push(`${nameOf(element)} is too small to tap: ${Math.round(width)}×${Math.round(height)}px`);
      }
    }
    for (const node of element.childNodes) {
      if (node.nodeType !== Node.TEXT_NODE || node.data.trim() === '') continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const { left, right, top, bottom, height } of range.getClientRects()) {
        // The rectangle has empty room above and below the letters, which may
        // overlap the next line when the line height is small.
        const spare = height * 0.15;
        boxes.push({
          owner: element, isText: true, label: `text “${node.data.trim().slice(0, 30)}” in ${nameOf(element)}`,
          left, right, top: top + spare, bottom: bottom - spare,
        });
      }
    }
  }

  // 2. Everything is inside the window and inside each element around it.
  for (const box of boxes) {
    if (box.left < -TOLERANCE || box.right > root.clientWidth + TOLERANCE) {
      problems.push(`${box.label} is outside the window`);
    }
    for (let around = box.isText ? box.owner : box.owner.parentElement; around !== document.body; around = around.parentElement) {
      const outer = around.getBoundingClientRect();
      // Inline elements have no box of their own to stay in.
      if (getComputedStyle(around).display === 'inline') continue;
      if (box.left < outer.left - TOLERANCE || box.right > outer.right + TOLERANCE) {
        problems.push(`${box.label} sticks out of the side of ${nameOf(around)}`);
      }
      if (scrolls(around)) {
        // Rows scrolled out of view are not on screen.
        box.top = Math.max(box.top, outer.top);
        box.bottom = Math.min(box.bottom, outer.bottom);
      } else if (box.top < box.bottom && (box.top < outer.top - TOLERANCE || box.bottom > outer.bottom + TOLERANCE)) {
        problems.push(`${box.label} sticks out of the top or bottom of ${nameOf(around)}`);
      }
    }
  }

  // 3. Nothing covers anything else. Text inside its own button is fine.
  const onScreen = boxes.filter((box) => box.bottom > box.top);
  onScreen.forEach((a, index) => {
    for (const b of onScreen.slice(index + 1)) {
      if (a.owner.contains(b.owner) || b.owner.contains(a.owner)) continue;
      const width = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (width > TOLERANCE && height > TOLERANCE) problems.push(`${a.label} overlaps ${b.label}`);
    }
  });

  return { problems: [...new Set(problems)], measured: boxes.length };
}
