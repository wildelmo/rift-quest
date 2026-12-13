import { renderScore } from './synth.js';

self.onmessage = ({ data: bank }) => {
  const emit = clip => self.postMessage(clip, clip.channels.map(c => c.buffer));
  renderScore(emit, null, bank)
    .then(() => self.postMessage({ done: true }))
    .catch(error => self.postMessage({ error: String(error) }));
};
