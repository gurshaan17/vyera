// backdrop/word: one oversized word behind the speaker.
//
// Shows the most recent emphasised word (decisions.emphasis) from the moment it is spoken
// until the next one starts, or `hold` frames after it ends, whichever is first. It lands
// with a short scale-down and fades out. Render it behind the subject (`behindSubject: true`)
// so the speaker stands in front of it.
//
// Props (all optional):
//   y        vertical centre as a fraction of the frame height (default 0.17: in the headroom,
//            so the top of the head overlaps the word; lower it for clips with more headroom)
//   hold     frames at 30 fps to stay after the word ends (default 45)
//   opacity  0–1 (default 1)
//   colour   a CSS colour or `palette:<name>` (default palette:word, then palette:text)
//
// Theme: typography.word (size is the largest the word may be; long words shrink to fit),
// motion.word (duration of the entrance, frames at 30 fps).

// Width the word may fill, in pixels of the 1080-wide frame.
const MAX_WIDTH = 1000;

Vyera.define("word", {
  render: (_frame, props, theme, ctx) => {
    const words = ctx.words || [];
    let current = null;
    let next = null;
    for (const w of words) {
      if (!(w.emphasis > 0)) continue;
      if (w.from <= ctx.frame) current = w;
      else {
        next = w;
        break;
      }
    }
    if (!current) return "";

    const per30 = ctx.fps[0] / ctx.fps[1] / 30;
    const hold = Math.round(Vyera.num(props.hold, 45) * per30);
    const end = Math.min(next ? next.from : Infinity, current.to + hold);
    if (ctx.frame >= end) return "";

    const motion = theme.motion?.word || {};
    const enter = Math.max(1, Math.round(Vyera.num(motion.duration, 8) * per30));
    const leave = Math.max(1, Math.round(6 * per30));
    const t = Vyera.ease.out((ctx.frame - current.from + 1) / enter);
    const fade = Vyera.clamp((end - ctx.frame) / leave);
    const scale = Vyera.lerp(1.18, 1, t);
    const opacity = Vyera.clamp(Vyera.num(props.opacity, 1)) * Vyera.clamp(t * 1.5) * fade;

    const text = String(current.text).replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
    if (!text) return "";
    const style = theme.typography?.word || {};
    const largest = Vyera.num(style.size, 400);
    const size = Math.min(largest, (largest * MAX_WIDTH) / Vyera.measure(text, "word", largest));
    const palette = theme.palette || {};
    const colour = Vyera.colour(props.colour, palette.word || palette.text || "#FFFFFF");
    const y = Vyera.num(props.y, 0.17) * ctx.height;

    return (
      '<div style="position:absolute;left:0;width:' +
      ctx.width +
      "px;top:" +
      y.toFixed(1) +
      "px;text-align:center;white-space:nowrap;color:" +
      Vyera.esc(colour) +
      ";opacity:" +
      opacity.toFixed(3) +
      ";transform:translateY(-50%) scale(" +
      scale.toFixed(4) +
      ");" +
      Vyera.type("word", { size: largest, weight: 400, lineHeight: 0.9 }) +
      ";font-size:" +
      size.toFixed(1) +
      'px">' +
      Vyera.esc(text) +
      "</div>"
    );
  },
});
