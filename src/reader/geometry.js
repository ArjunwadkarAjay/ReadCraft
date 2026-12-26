// Page geometry. Everything stored on a page (highlights, notes, drawings, text
// boxes) uses the page's own orientation, as 0..1 fractions of its width and
// height with the origin top-left. Rotating the view only changes how they are
// drawn, so rotating never moves a mark.

// Where a point lands after turning the page `deg` clockwise (0, 90, 180, 270).
export function rotPoint([x, y], deg) {
  switch (((deg % 360) + 360) % 360) {
    case 90:
      return [1 - y, x];
    case 180:
      return [1 - x, 1 - y];
    case 270:
      return [y, 1 - x];
    default:
      return [x, y];
  }
}

// A rectangle { x, y, w, h } turned `deg` clockwise.
export function rotRect(r, deg) {
  const d = ((deg % 360) + 360) % 360;
  if (!d) return r;
  const [ax, ay] = rotPoint([r.x, r.y], d);
  const [bx, by] = rotPoint([r.x + r.w, r.y + r.h], d);
  return { ...r, x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(bx - ax), h: Math.abs(by - ay) };
}

export const unrot = (deg) => (360 - (((deg % 360) + 360) % 360)) % 360;
export const swaps = (deg) => ((deg % 180) + 180) % 180 === 90;
