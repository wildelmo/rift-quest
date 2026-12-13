import { solarSky } from './sky-art.js';

self.onmessage = () => {
  try {
    const sky = solarSky(() => new OffscreenCanvas(1, 1));
    const bitmap = sky.transferToImageBitmap();
    self.postMessage(bitmap, [bitmap]);
  } catch {
    // The renderer has a synchronous fallback for limited canvas support.
    self.postMessage(null);
  }
};
