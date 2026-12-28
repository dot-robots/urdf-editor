// The pictures on materials, small enough for the Materials tab.
const SIZE = 256; // px, the longest side
const made = new WeakMap(); // an image -> its small one

function small(image) {
  if (!made.has(image)) {
    const scale = Math.min(1, SIZE / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    made.set(image, { url: canvas.toDataURL(), width: image.width, height: image.height });
  }
  return made.get(image);
}

/** The pictures in a loaded mesh (MeshLibrary's entry.value): { found: Map of material name -> { url, width, height }, loading: are there more to come? } */
export function picturesOf({ object }) {
  const found = new Map();
  let loading = false;
  object?.traverse((o) => o.isMesh && [o.material].flat().forEach((m) => {
    const image = m.map?.image;
    if (!m.map || found.has(m.name)) return;
    if (!image?.width) loading = true;
    else if (image instanceof HTMLImageElement || image instanceof HTMLCanvasElement || image instanceof ImageBitmap) found.set(m.name, small(image)); // not the raw pixels of a .tga
  }));
  return { found, loading };
}

/** html for a picture and its size. */
export const pictureHtml = ({ url, width, height }) => `<figure class="texture"><img src="${url}" alt="The picture on it" />${width ? `<figcaption>${width} × ${height} px</figcaption>` : ''}</figure>`;
