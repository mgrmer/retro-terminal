import { GIFEncoder, quantize } from "./vendor/gifenc.js";

const phosphor = [152, 248, 165];
const darkGlass = [4, 12, 6];
const minimumFrameDelay = 20;

function choosePalette(rgba) {
  const colors = quantize(rgba, 182, { format: "rgb565" });
  // The initial frame is mostly dark glass. Reserve colors for the characters,
  // cursor, and green phosphor glow that appear later.
  for (let shade = 1; shade <= 73; shade++) {
    colors.push(darkGlass.map((dark, channel) =>
      Math.round(dark + (phosphor[channel] - dark) * shade / 73)
    ));
  }
  return colors;
}

function paletteLookup(colors) {
  // Use an extra bit for green so nearby CRT raster lines stay distinct.
  const cache = new Int16Array(1 << 17).fill(-1);
  return (rgba, offset) => {
    const red = rgba[offset];
    const green = rgba[offset + 1];
    const blue = rgba[offset + 2];
    const key = ((red >> 3) << 12) | ((green >> 1) << 5) | (blue >> 3);
    if (cache[key] >= 0) return cache[key];

    let bestIndex = 0;
    let bestDistance = Infinity;
    for (let index = 0; index < colors.length; index++) {
      const [colorRed, colorGreen, colorBlue] = colors[index];
      const distance = 2 * (red - colorRed) ** 2 + 4 * (green - colorGreen) ** 2 + (blue - colorBlue) ** 2;
      if (distance < bestDistance) {
        bestDistance = distance;
        bestIndex = index;
      }
    }
    cache[key] = bestIndex;
    return bestIndex;
  };
}

function addDeltaFrame(encoder, packed, region, delay, transparentIndex) {
  // gifenc 1.0.3 writes the 8-byte graphic control extension immediately
  // before the image descriptor. Set the descriptor's GIF89a left/top fields.
  const descriptorOffset = encoder.bytesView().length + 8;
  encoder.writeFrame(packed, region.width, region.height, {
    delay,
    dispose: 1,
    transparent: true,
    transparentIndex,
  });
  const bytes = encoder.bytesView();
  if (bytes[descriptorOffset] !== 0x2c) {
    throw new Error("GIF-exporten kunde inte skriva bildrutans position.");
  }
  const descriptor = new DataView(bytes.buffer, bytes.byteOffset + descriptorOffset, 10);
  descriptor.setUint16(1, region.left, true);
  descriptor.setUint16(3, region.top, true);
}

function assertActive(signal) {
  if (signal?.aborted) throw new DOMException("GIF-exporten avbröts.", "AbortError");
}

export async function encodeGif({ canvas, animation, paint, onProgress, signal }) {
  const { width, height } = canvas;
  const total = animation.frames.length;
  if (!width || !height || !total) throw new Error("Det finns inga bildrutor att exportera.");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Webbläsaren kan inte exportera terminalens bildrutor.");
  const pixelCount = width * height;
  const pixelColors = new Uint8Array(pixelCount);
  const changes = new Uint8Array(pixelCount);
  const packed = new Uint8Array(pixelCount);
  const encoder = GIFEncoder({ initialCapacity: 2 ** 18 });

  assertActive(signal);
  onProgress?.(0, total);
  paint(0);
  let rgba = context.getImageData(0, 0, width, height).data;
  const colors = choosePalette(rgba);
  const lookup = paletteLookup(colors);
  const transparentIndex = colors.length;
  const palette = [...colors, [0, 0, 0]];
  let previous = new Uint32Array(rgba.buffer, rgba.byteOffset, pixelCount);
  for (let i = 0; i < pixelCount; i++) pixelColors[i] = lookup(rgba, i * 4);
  encoder.writeFrame(pixelColors, width, height, {
    palette,
    repeat: -1,
    dispose: 1,
    delay: Math.max(minimumFrameDelay, animation.frames[0].delay),
  });
  onProgress?.(1, total);
  let lastYield = performance.now();

  for (let index = 1; index < total; index++) {
    assertActive(signal);
    paint(index);
    rgba = context.getImageData(0, 0, width, height).data;
    const current = new Uint32Array(rgba.buffer, rgba.byteOffset, pixelCount);
    changes.fill(transparentIndex);
    let left = width;
    let right = -1;
    let top = height;
    let bottom = -1;

    for (let y = 0, pixel = 0; y < height; y++) {
      for (let x = 0; x < width; x++, pixel++) {
        if (previous[pixel] === current[pixel]) continue;
        const color = lookup(rgba, pixel * 4);
        if (pixelColors[pixel] === color) continue;
        pixelColors[pixel] = color;
        changes[pixel] = color;
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        bottom = y;
      }
    }
    previous = current;

    const delay = Math.max(minimumFrameDelay, animation.frames[index].delay);
    if (right < 0) {
      // Preserve timing for an unchanged frame without growing the file.
      packed[0] = transparentIndex;
      addDeltaFrame(encoder, packed.subarray(0, 1), { left: 0, top: 0, width: 1, height: 1 }, delay, transparentIndex);
    } else {
      const patchWidth = right - left + 1;
      const patchHeight = bottom - top + 1;
      for (let row = 0; row < patchHeight; row++) {
        const start = (top + row) * width + left;
        packed.set(changes.subarray(start, start + patchWidth), row * patchWidth);
      }
      addDeltaFrame(encoder, packed.subarray(0, patchWidth * patchHeight), {
        left, top, width: patchWidth, height: patchHeight,
      }, delay, transparentIndex);
    }
    onProgress?.(index + 1, total);

    if (performance.now() - lastYield >= 32) {
      // Let the browser paint progress and handle cancellation during long exports.
      await new Promise(resolve => setTimeout(resolve, 0));
      lastYield = performance.now();
    }
  }

  assertActive(signal);
  encoder.finish();
  return new Blob([encoder.bytesView()], { type: "image/gif" });
}
