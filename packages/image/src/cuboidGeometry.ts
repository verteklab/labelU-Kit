import type { CuboidVertex } from './annotations/Cuboid.annotation';
import type { AxisPoint } from './shapes';

export const cuboidCorners = ['tl', 'tr', 'br', 'bl'] as const;

export function cuboidRectangle(left: number, top: number, right: number, bottom: number): CuboidVertex {
  return {
    tl: { x: left, y: top },
    tr: { x: right, y: top },
    br: { x: right, y: bottom },
    bl: { x: left, y: bottom },
  };
}

export function cuboidFacesShareCorner(front: CuboidVertex, back: CuboidVertex): boolean {
  return cuboidCorners.some((first) =>
    cuboidCorners.some(
      (second) => Math.abs(front[first].x - back[second].x) < 1e-7 && Math.abs(front[first].y - back[second].y) < 1e-7,
    ),
  );
}

function cross(a: AxisPoint, b: AxisPoint, c: AxisPoint) {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function segmentsIntersect(a: AxisPoint, b: AxisPoint, c: AxisPoint, d: AxisPoint) {
  return (
    Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x)) <= Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x)) &&
    Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y)) <= Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y)) &&
    cross(a, b, c) * cross(a, b, d) <= 0 &&
    cross(c, d, a) * cross(c, d, b) <= 0
  );
}

export function validCuboidFace({ tl, tr, br, bl }: CuboidVertex): boolean {
  return (
    Math.abs(cross(tl, tr, br) + cross(tl, br, bl)) > 1e-7 &&
    !segmentsIntersect(tl, tr, br, bl) &&
    !segmentsIntersect(tr, br, bl, tl)
  );
}
