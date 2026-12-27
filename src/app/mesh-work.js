/** Changes a 3D file in a worker: what goes in and comes out is in mesh-faces-worker.js. signal: stops it. */
export function changeMesh(message, { onProgress, signal }) {
  const worker = new Worker(new URL('./mesh-faces-worker.js', import.meta.url), { type: 'module' });
  return new Promise((resolve, reject) => {
    worker.onmessage = ({ data: { progress, done, error } }) => {
      if (done) resolve(done);
      else if (error) reject(new Error(error));
      else onProgress(progress);
    };
    worker.onerror = () => reject(new Error('there may not be enough memory for this file'));
    signal.addEventListener('abort', () => reject(signal.reason));
    worker.postMessage(message, [message.data.buffer]);
  }).finally(() => worker.terminate());
}

/** ms: how long it may take to get to value (0 to 1). The browser moves the bar by itself, also while the page is busy. */
export function moveBar(bar, value, ms = 200) {
  bar.setAttribute('aria-valuenow', Math.round(value * 100));
  bar.firstElementChild.style.transition = value ? `transform ${ms}ms ${ms > 1000 ? 'cubic-bezier(0.2, 0.6, 0.4, 1)' : 'linear'}` : 'none';
  bar.firstElementChild.style.transform = `scaleX(${value})`;
}
