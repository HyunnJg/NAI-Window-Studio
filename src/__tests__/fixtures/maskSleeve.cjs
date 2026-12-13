// Synthetic 2:3 test chart. Labels: 0 background, 1 sleeve, 2 hand, 3 torso.
function sleeve(width, height, joined) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  const truth = new Uint8Array(width * height);
  for (let i = 0; i < truth.length; i++) {
    const x = (((i % width) + 0.5) * 512) / width;
    const y = ((Math.floor(i / width) + 0.5) * 768) / height;
    const center = 136 - 0.12 * (y - 320);
    const shade = Math.round(12 * Math.sin((x + y) / 20));
    const blue = [51 + shade, 98 + shade, 160 + shade];
    let color = [234, 231, 209];
    if (y >= 192 && y < 470 && Math.abs(x - center) < 43) {
      truth[i] = 1;
      color = blue;
    } else if (y >= 470 && ((x - 116) / 34) ** 2 + ((y - 489) / 49) ** 2 <= 1) {
      truth[i] = 2;
      color = [229, 161, 117];
    } else if (x >= center + 43 && x < 352 && y >= 184 && y < 452) {
      truth[i] = 3;
      color = joined || x > center + 49 ? blue : [13, 29, 49];
    }
    rgba.set(color, i * 4);
    rgba[i * 4 + 3] = 255;
  }
  return { width, height, rgba, truth };
}
function measure(truth, mask) {
  const counts = [0, 0, 0, 0],
    hits = [0, 0, 0, 0];
  for (let i = 0; i < truth.length; i++) {
    counts[truth[i]]++;
    if (mask[i]) hits[truth[i]]++;
  }
  const rate = (i) => Math.round((10000 * hits[i]) / counts[i]) / 100;
  return {
    sleeve: rate(1),
    hand: rate(2),
    background: rate(0),
    torso: rate(3),
  };
}
module.exports = { sleeve, measure };
