import '../chroma-key.js';
let input = '';
for await (const chunk of process.stdin) input += chunk;
const { width, height, bgra, garment } = JSON.parse(input);
const rgba = new Uint8ClampedArray(Buffer.from(bgra, 'base64'));
for (let i = 0; i < rgba.length; i += 4) [rgba[i], rgba[i + 2]] = [rgba[i + 2], rgba[i]];
const result = {};
const measurements = {};
for (const [name, shadowGreen] of [['before', false], ['after', true]]) {
  const data = rgba.slice();
  globalThis.FormChromaKey.removeGreenScreen({ data, width, height }, {
    shadowGreen: !garment && shadowGreen,
    despill: true,
    refineEdges: name === 'after',
  });
  // This supplied cream-thread design also has neutral black background specks.
  // Use the app's explicit black-key operation only for this diagnostic asset.
  if (!garment && shadowGreen) globalThis.FormChromaKey.removeBlackScreen({ data, width, height }, { forceBlack: { bgLuma: 8 } });
  measurements[name] = { roofAlpha: data[(520 * width + 780) * 4 + 3] };
  for (let i = 0; i < data.length; i += 4) [data[i], data[i + 2]] = [data[i + 2], data[i]];
  result[name] = Buffer.from(data).toString('base64');
}
console.log(JSON.stringify({ ...result, measurements }));
