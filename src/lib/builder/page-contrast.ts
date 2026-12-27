/**
 * Models sometimes write white text on a pale background, and the title of the page cannot be read.
 * This script runs in the page, where the real colours are known, and gives such a title or
 * paragraph a dark colour.
 *
 * It only acts on what it can measure: light text whose whole background is one opaque light colour,
 * or a gradient of them. A picture, an overlay, a transparent layer, a shadow, an animation or a text
 * that floats over the page leaves the text as it is. It measures twice, once the page is loaded and
 * once its entrance animations are over, within a limit of texts and of time, and adds nothing to a
 * page without such a text. On the others it follows the background of those texts only, as a theme
 * button or a pointer over a card can turn it dark: the text then takes its own colour back.
 */
const READABLE_TEXT_SCRIPT = `<script id="nirlo-readable-text">
(function () {
  var MARK = "data-nirlo-dark-text", MIN_CONTRAST = 2, MAX_TEXTS = 300, MAX_MS = 40;
  var COLOR = /(?:rgba?|hsla?|oklch|oklab|lch|lab|color)\\([^()]*\\)/g;
  var pen = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!pen || !document.body || !document.getAnimations) return;

  function light(color) {
    pen.clearRect(0, 0, 1, 1);
    pen.fillStyle = color;
    pen.fillRect(0, 0, 1, 1);
    var data = pen.getImageData(0, 0, 1, 1).data;
    var parts = [0, 1, 2].map(function (index) {
      var part = data[index] / 255;
      return part <= 0.04045 ? part / 12.92 : Math.pow((part + 0.055) / 1.055, 2.4);
    });
    return { alpha: data[3] / 255, value: 0.2126 * parts[0] + 0.7152 * parts[1] + 0.0722 * parts[2] };
  }
  function overlaps(a, b) {
    return a.width > 0 && a.height > 0 && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  }
  // The elements that move or change colour now: what is read on them is not their final look.
  function moving() {
    return new Set(document.getAnimations().map(function (animation) {
      return animation.playState === "running" && animation.effect ? animation.effect.target : null;
    }));
  }
  // The colours behind a text, or null when they cannot be known.
  function behind(element, limit) {
    var box = element.getBoundingClientRect();
    for (var node = element; node; node = node.parentElement) {
      if (limit.moving.has(node) || performance.now() > limit.end) {
        limit.wait = true;
        return null;
      }
      var css = getComputedStyle(node);
      if (css.mixBlendMode !== "normal" || css.filter !== "none") return null;
      for (var layer of ["::before", "::after"]) {
        var pseudo = getComputedStyle(node, layer);
        if (pseudo.content !== "none" && pseudo.content !== "normal" && /absolute|fixed/.test(pseudo.position)) return null;
      }
      if (node !== element) {
        for (var child of node.children) {
          if (performance.now() > limit.end) {
            limit.wait = true;
            return null;
          }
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
  function tooClose(text, colors) {
    return colors.every(function (color) {
      return (Math.max(color.value, text) + 0.05) / (Math.min(color.value, text) + 0.05) < MIN_CONTRAST;
    });
  }
  function start() {
    return { moving: moving(), end: performance.now() + MAX_MS, wait: false };
  }

  // Each corrected text, with the light of its own colour.
  var corrected = new Map(), following = false;
  function measure() {
    var limit = start();
    var texts = Array.prototype.slice.call(document.body.querySelectorAll("h1,h2,h3,h4,h5,h6,p"), 0, MAX_TEXTS);
    var found = texts.filter(function (element) {
      if (performance.now() > limit.end || corrected.has(element) || !element.textContent.trim()) return false;
      // A link or a button has colours of its own when it is pointed at.
      if (element.closest("a,button,label,summary,[role=button]") || element.querySelector("a,button")) return false;
      var css = getComputedStyle(element), text = light(css.color);
      if (text.alpha < 0.5 || text.value < 0.6 || css.textShadow !== "none" || css.webkitTextFillColor !== css.color) return false;
      var colors = element.getClientRects().length ? behind(element, limit) : null;
      if (!colors || !tooClose(text.value, colors)) return false;
      corrected.set(element, text.value);
      return true;
    });
    if (!found.length) return;
    if (!following) follow();
    found.forEach(function (element) { element.setAttribute(MARK, ""); });
  }

  // From the first corrected text on. The background of a text does not depend on its colour.
  function follow() {
    following = true;
    var style = document.createElement("style");
    style.textContent = "[" + MARK + "] { color: #111827 !important; }";
    document.head.appendChild(style);
    var timer = 0, pause = 60;
    function update() {
      var began = performance.now(), limit = start();
      corrected.forEach(function (text, element) {
        if (!element.isConnected) return corrected.delete(element);
        limit.wait = false;
        var colors = behind(element, limit);
        if (!limit.wait) element.toggleAttribute(MARK, Boolean(colors) && tooClose(text, colors));
      });
      timer = 0;
      // A long page keeps nearly all of its time.
      pause = Math.max(60, 20 * (performance.now() - began));
    }
    ["click", "pointerover", "focusin", "transitionend", "animationend"].forEach(function (name) {
      addEventListener(name, function () { timer = timer || setTimeout(update, pause); }, { passive: true });
    });
  }

  function begin() {
    measure();
    setTimeout(measure, 1500);
  }
  if (document.readyState === "complete") begin();
  else addEventListener("load", begin);
})();
</script>`;

/** The page with that script at its end. */
export function withReadableText(html: string): string {
  if (!html.trim() || html.includes('id="nirlo-readable-text"')) return html;
  const end = [...html.matchAll(/<\/body>/gi)].at(-1)?.index;
  return end === undefined ? html + READABLE_TEXT_SCRIPT : html.slice(0, end) + READABLE_TEXT_SCRIPT + html.slice(end);
}
