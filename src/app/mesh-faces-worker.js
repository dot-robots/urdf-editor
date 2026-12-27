// Changing a 3D file beside the page, which stays quick meanwhile. In: { ext, data } and keys for without() or level for simplified().
// Out: { progress }, then { done: what that gives } or { error }.
import { simplified, without } from './mesh-faces.js';
import { ready } from './mesh-simplify.js';

self.onmessage = async ({ data: { ext, data, keys, level } }) => {
  const onProgress = (progress) => self.postMessage({ progress });
  try {
    await ready;
    const done = keys ? { out: without(ext, data, keys, onProgress) } : simplified(ext, data, level, onProgress);
    self.postMessage({ done }, [done.out.buffer]);
  } catch (err) {
    self.postMessage({ error: err.message });
  }
};
