/**
 * The pure parts of taking a picture of the map: reading pixels back, checking
 * they show something, and encoding them. The drawing is in GalaxyView.tsx.
 */

/** Whether every pixel has the same colour, which no map drawn to a picture does. */
export function isUniform(rgba: Uint8Array): boolean {
  for (let at = 4; at < rgba.length; at += 4) {
    if (
      rgba[at] !== rgba[0] ||
      rgba[at + 1] !== rgba[1] ||
      rgba[at + 2] !== rgba[2]
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Pixels read back from a render target run bottom row first, and carry
 * whatever alpha the sky left. Turn them to read top row first and opaque, in
 * place.
 */
export function uprightOpaque(
  rgba: Uint8Array,
  width: number,
  height: number,
): Uint8Array {
  const stride = width * 4;
  const row = new Uint8Array(stride);
  for (let y = 0; y < Math.floor(height / 2); y += 1) {
    const topAt = y * stride;
    const bottomAt = (height - 1 - y) * stride;
    row.set(rgba.subarray(topAt, topAt + stride));
    rgba.copyWithin(topAt, bottomAt, bottomAt + stride);
    rgba.set(row, bottomAt);
  }
  for (let at = 3; at < rgba.length; at += 4) rgba[at] = 255;
  return rgba;
}

/** The pixels as a JPEG. */
export async function encodePicture(
  rgba: Uint8Array,
  width: number,
  height: number,
): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("the map's picture could not be encoded");
  context.putImageData(
    new ImageData(new Uint8ClampedArray(rgba), width, height),
    0,
    0,
  );
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", 0.9),
  );
  if (!blob) throw new Error("the map's picture could not be encoded");
  return blob;
}

/**
 * Let other tasks run. A hidden window runs timers once a second, so a long
 * piece of work yields on a message instead, which it does not slow.
 */
export function nextTask(): Promise<void> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(null);
  });
}
