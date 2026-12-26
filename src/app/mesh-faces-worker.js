// without() beside the page, which stays quick meanwhile. In: { ext, data, keys }. Out: { progress }, then { out } or { error }.
import { without } from './mesh-faces.js';

self.onmessage = ({ data: { ext, data, keys } }) => {
  try {
    const out = without(ext, data, keys, (progress) => self.postMessage({ progress }));
    self.postMessage({ out }, [out.buffer]);
  } catch (err) {
    self.postMessage({ error: err.message });
  }
};
