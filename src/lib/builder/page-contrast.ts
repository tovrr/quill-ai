/**
 * Models sometimes write white text on a pale background, and the title of the page cannot be read.
 * This script runs in the page, where the real colours are known, and gives such a text a dark one.
 *
 * It only acts on what it can measure: light text whose whole background is one opaque light colour,
 * or a gradient of them. A picture, an overlay, a transparent layer, a shadow or a text that floats
 * over the page leaves the text as it is. It measures again when the page changes, as a theme button
 * can turn the background dark.
 */
const READABLE_TEXT_SCRIPT = `<script id="nirlo-readable-text">
(function () {
  var MARK = "data-nirlo-dark-text", MEASURE = "data-nirlo-measure", MIN_CONTRAST = 2;
  var COLOR = /(?:rgba?|hsla?|oklch|oklab|lch|lab|color)\\([^()]*\\)/g;
  var pen = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!pen || !document.body) return;
  var style = document.createElement("style");
  style.textContent = "[" + MARK + "] { color: #111827 !important; } [" + MEASURE + "] * { transition: none !important; }";
  document.head.appendChild(style);

  var known = new Map();
  function light(color) {
    if (known.has(color)) return known.get(color);
    pen.clearRect(0, 0, 1, 1);
    pen.fillStyle = color;
    pen.fillRect(0, 0, 1, 1);
    var data = pen.getImageData(0, 0, 1, 1).data;
    var parts = [0, 1, 2].map(function (index) {
      var part = data[index] / 255;
      return part <= 0.04045 ? part / 12.92 : Math.pow((part + 0.055) / 1.055, 2.4);
    });
    var result = { alpha: data[3] / 255, value: 0.2126 * parts[0] + 0.7152 * parts[1] + 0.0722 * parts[2] };
    known.set(color, result);
    return result;
  }
  function overlaps(a, b) {
    return a.width > 0 && a.height > 0 && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  }
  // The colours behind a text, or null when they cannot be known.
  function behind(element, budget) {
    var box = element.getBoundingClientRect();
    for (var node = element; node; node = node.parentElement) {
      var css = getComputedStyle(node);
      if (css.mixBlendMode !== "normal" || css.filter !== "none") return null;
      for (var layer of ["::before", "::after"]) {
        var pseudo = getComputedStyle(node, layer);
        if (pseudo.content !== "none" && pseudo.content !== "normal" && /absolute|fixed/.test(pseudo.position)) return null;
      }
      if (node !== element) {
        for (var child of node.children) {
          if ((budget.left -= 1) < 0) return null;
          if (!child.contains(element) && overlaps(child.getBoundingClientRect(), box)) return null;
        }
      }
      var inside = node.getBoundingClientRect();
      var covers = node === document.documentElement || node === document.body ||
        (inside.left <= box.left + 1 && inside.right >= box.right - 1 && inside.top <= box.top + 1 && inside.bottom >= box.bottom - 1);
      if (css.backgroundImage !== "none") {
        var stops = /url\\(|image-set|element\\(/.test(css.backgroundImage) ? null : css.backgroundImage.match(COLOR);
        if (!stops || !covers) return null;
        stops = stops.map(light);
        return stops.every(function (stop) { return stop.alpha > 0.99; }) ? stops : null;
      }
      var fill = light(css.backgroundColor);
      if (fill.alpha > 0.99) return covers ? [fill] : null;
      if (fill.alpha > 0 || /absolute|fixed|sticky/.test(css.position)) return null;
    }
    return [{ alpha: 1, value: 1 }];
  }
  function unreadable(element, budget) {
    if (!(element instanceof HTMLElement)) return false;
    var hasText = Array.prototype.some.call(element.childNodes, function (node) { return node.nodeType === 3 && node.data.trim(); });
    if (!hasText || !element.getClientRects().length) return false;
    var css = getComputedStyle(element);
    var text = light(css.color);
    if (text.alpha < 0.5 || text.value < 0.6 || css.textShadow !== "none" || css.webkitTextFillColor !== css.color) return false;
    var colors = behind(element, budget);
    return Boolean(colors) && colors.every(function (color) {
      return (Math.max(color.value, text.value) + 0.05) / (Math.min(color.value, text.value) + 0.05) < MIN_CONTRAST;
    });
  }
  function check() {
    var root = document.documentElement, budget = { left: 50000 };
    root.setAttribute(MEASURE, "");
    document.querySelectorAll("[" + MARK + "]").forEach(function (element) { element.removeAttribute(MARK); });
    var texts = Array.prototype.filter.call(document.body.querySelectorAll("*"), function (element) { return unreadable(element, budget); });
    texts.forEach(function (element) { element.setAttribute(MARK, ""); });
    getComputedStyle(document.body).color;
    root.removeAttribute(MEASURE);
  }
  var timer = 0, pause = 200;
  function soon() {
    if (!timer) timer = setTimeout(function () {
      var start = performance.now();
      timer = 0;
      check();
      // A page that changes all the time keeps nearly all of its time.
      pause = Math.max(200, 20 * (performance.now() - start));
    }, pause);
  }
  check();
  addEventListener("load", soon);
  // Once the entrance animations have ended.
  setTimeout(soon, 1500);
  new MutationObserver(soon).observe(document.documentElement, {
    attributes: true, attributeFilter: ["class", "style", "data-theme"], childList: true, subtree: true,
  });
})();
</script>`;

/** The page with that script at its end. */
export function withReadableText(html: string): string {
  if (!html.trim() || html.includes('id="nirlo-readable-text"')) return html;
  const end = [...html.matchAll(/<\/body>/gi)].at(-1)?.index;
  return end === undefined ? html + READABLE_TEXT_SCRIPT : html.slice(0, end) + READABLE_TEXT_SCRIPT + html.slice(end);
}
