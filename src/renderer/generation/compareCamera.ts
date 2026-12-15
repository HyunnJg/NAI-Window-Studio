// Zoom is relative to each fitted original. A shared focus is an image coordinate
// (0..1), never a pixel offset from the other viewport.
export type Size = { width: number; height: number };
export type Point = { x: number; y: number };
export type Side = 0 | 1;
export type View = { box: Size; image: Size };
export type Camera = { step: number; linked: boolean; active: Side; centers: [Point,Point] };
export const scales = [1, 1.25, 1.5, 2, 3, 4, 6, 8];
const middle = { x: 0.5, y: 0.5 };
export const fit = (linked = false): Camera => ({ step: 0, linked, active: 0, centers: [middle, middle] });
const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));

function axis(length: number, box: number, desired: number) {
  const edge = Math.min(0.5, box / (2 * length));
  return clamp(desired, edge, 1 - edge);
}

// If one side has letterboxing on an axis, keep it centered on that axis.
// The other side can still pan through its full range.
export function frame(view: View, step: number, desired: Point) {
  const { box, image } = view;
  const scale = scales[step] * Math.min(box.width / image.width, box.height / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  const center = { x:axis(width,box.width,desired.x), y:axis(height,box.height,desired.y) };
  return { width, height, center, left:box.width/2 - center.x*width, top:box.height/2 - center.y*height };
}

function move(camera: Camera, side: Side, focus: Point): Camera {
  const centers: [Point,Point] = [...camera.centers];
  centers[side] = focus;
  if (camera.linked) centers[side === 0 ? 1 : 0] = focus;
  return { ...camera, active:side, centers };
}

export function link(camera: Camera): Camera {
  const { active } = camera;
  return move({ ...camera, linked:!camera.linked }, active, camera.centers[active]);
}

export function pan(start: Camera, side: Side, view: View, delta: Point): Camera {
  const desired = start.centers[side];
  const { width, height, center } = frame(view,start.step,desired);
  return move(start,side,{
    x:width > view.box.width ? axis(width,view.box.width,center.x - delta.x/width) : desired.x,
    y:height > view.box.height ? axis(height,view.box.height,center.y - delta.y/height) : desired.y,
  });
}

export function zoom(camera: Camera, direction: number, anchor?: { side:Side; view:View; pointer:Point }): Camera {
  const step = clamp(camera.step + Math.sign(direction),0,scales.length - 1);
  if (step === camera.step) return camera;
  if (!step) return fit(camera.linked);
  if (!anchor) return { ...camera, step };
  const { side, view, pointer } = anchor;
  const { box } = view;
  const before = frame(view,camera.step,camera.centers[side]);
  // Anchor to the nearest point on the image even if the wheel is over a margin.
  const ratio = scales[step] / scales[camera.step];
  function focus(length: number, bound: number, position: number, origin: number, old: number) {
    const next = length * ratio;
    if (next <= bound) return old;
    const offset = clamp(position - bound/2, -length/2, length/2);
    return axis(next,bound,origin + offset * (1/length - 1/next));
  }
  return move({ ...camera,step },side,{
    x:focus(before.width,box.width,pointer.x,before.center.x,camera.centers[side].x),
    y:focus(before.height,box.height,pointer.y,before.center.y,camera.centers[side].y),
  });
}
