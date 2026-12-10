import * as THREE from 'three';

/**
 * What a camera sees of the floor (the world's z = 0 plane): the outline of its view, and its
 * picture laid on the floor. The camera: its pose in the world (optical frame: x right, y down,
 * z out of the lens) and its lens as Spotter describes it (fx, fy, cx, cy, width, height and
 * OpenCV's dist: k1, k2, p1, p2, k3). The picture is drawn through the lens model in a shader,
 * so a wide lens's bending comes out straight on the floor.
 */
export class CameraFloor {
  constructor(parent) {
    this.group = new THREE.Group();
    this.group.name = 'camera-floor';
    parent.add(this.group);
    this.outline = new THREE.LineLoop(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xc73737, transparent: true, opacity: 0.9 }));
    this.outline.renderOrder = 3;
    this.texture = new THREE.Texture();
    this.texture.flipY = false; // an ImageBitmap: row 0 is the top of the picture
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        tex: { value: this.texture },
        worldToCam: { value: new THREE.Matrix4() },
        focal: { value: new THREE.Vector4() }, // fx, fy, cx, cy
        size: { value: new THREE.Vector2(1, 1) },
        k: { value: new THREE.Vector3() }, // k1, k2, k3
        p: { value: new THREE.Vector2() }, // p1, p2
        rMax: { value: 10 }, // beyond this (undistorted) radius, the lens model folds back: nothing
        opacity: { value: 0.85 },
      },
      vertexShader: `varying vec3 vWorld;
        void main() { vWorld = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform sampler2D tex; uniform mat4 worldToCam; uniform vec4 focal; uniform vec2 size;
        uniform vec3 k; uniform vec2 p; uniform float rMax; uniform float opacity; varying vec3 vWorld;
        void main() {
          vec4 c = worldToCam * vec4(vWorld, 1.0);
          if (c.z <= 1e-4) discard;
          vec2 q = c.xy / c.z;
          float r2 = dot(q, q);
          if (r2 > rMax * rMax) discard;
          float radial = 1.0 + r2 * (k.x + r2 * (k.y + r2 * k.z));
          vec2 d = q * radial + vec2(2.0 * p.x * q.x * q.y + p.y * (r2 + 2.0 * q.x * q.x), p.x * (r2 + 2.0 * q.y * q.y) + 2.0 * p.y * q.x * q.y);
          vec2 uv = (d * focal.xy + focal.zw + 0.5) / size;
          if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) discard;
          gl_FragColor = vec4(texture2D(tex, uv).rgb, opacity);
          #include <colorspace_fragment>
        }`,
    });
    this.plane = new THREE.Mesh(new THREE.BufferGeometry(), this.material);
    this.plane.renderOrder = 2;
    this.group.add(this.plane, this.outline);
    this.key = '';
    this.hasImage = false;
  }

  /**
   * camWorld: the camera's pose in the world (Matrix4), or null (not placed yet). lens: Spotter's.
   * show: {outline, image, opacity}.
   */
  update(camWorld, lens, show) {
    const ok = !!(camWorld && lens?.fx && lens?.width);
    this.outline.visible = ok && !!show.outline;
    this.plane.visible = ok && !!show.image && this.hasImage;
    if (!ok || (!show.outline && !show.image)) return;
    this.material.uniforms.opacity.value = show.opacity ?? 0.85;
    const key = `${camWorld.elements.map((v) => v.toFixed(5)).join()}|${JSON.stringify(lens)}`;
    if (key === this.key) return;
    this.key = key;
    const pts = footprint(camWorld, lens);
    this.outline.geometry.dispose();
    this.outline.geometry = new THREE.BufferGeometry().setFromPoints(pts.map((v) => new THREE.Vector3(v.x, v.y, 0.002)));
    // The picture: a floor rectangle around the outline, the shader keeps what the camera sees.
    const box = new THREE.Box2();
    for (const v of pts) box.expandByPoint(new THREE.Vector2(v.x, v.y));
    const { min, max } = box;
    const quad = [min.x, min.y, 0.001, max.x, min.y, 0.001, max.x, max.y, 0.001, min.x, max.y, 0.001];
    this.plane.geometry.dispose();
    this.plane.geometry = new THREE.BufferGeometry();
    this.plane.geometry.setAttribute('position', new THREE.Float32BufferAttribute(quad, 3));
    this.plane.geometry.setIndex([0, 1, 2, 0, 2, 3]);
    const u = this.material.uniforms;
    u.worldToCam.value.copy(camWorld).invert();
    u.focal.value.set(lens.fx, lens.fy, lens.cx, lens.cy);
    u.size.value.set(lens.width, lens.height);
    const [k1 = 0, k2 = 0, p1 = 0, p2 = 0, k3 = 0] = lens.dist || [];
    u.k.value.set(k1, k2, k3);
    u.p.value.set(p1, p2);
    u.rMax.value = maxRadius(lens) * 1.02;
  }

  /** The newest picture (an ImageBitmap, kept until the next one). */
  setImage(bitmap) {
    this.texture.image?.close?.();
    this.texture.image = bitmap;
    this.texture.needsUpdate = true;
    this.hasImage = true;
  }

  dispose() {
    this.texture.image?.close?.();
    this.texture.dispose();
    this.material.dispose();
    this.plane.geometry.dispose();
    this.outline.geometry.dispose();
    this.group.removeFromParent();
  }
}

const MAX_RANGE = 25; // m: rays that reach the floor further than this (near the horizon) stop here

/** Where the edges of the picture land on the floor: a loop of world points (z = 0). */
function footprint(camWorld, lens) {
  const o = new THREE.Vector3().setFromMatrixPosition(camWorld);
  const rot = new THREE.Matrix4().extractRotation(camWorld);
  const { width: W, height: H } = lens;
  const n = 24;
  const border = [];
  for (let i = 0; i < n; i++) border.push([(W * i) / n, 0]);
  for (let i = 0; i < n; i++) border.push([W, (H * i) / n]);
  for (let i = n; i > 0; i--) border.push([(W * i) / n, H]);
  for (let i = n; i > 0; i--) border.push([0, (H * i) / n]);
  const pts = [];
  for (const [u, v] of border) {
    const [x, y] = undistort(u, v, lens);
    const d = new THREE.Vector3(x, y, 1).applyMatrix4(rot).normalize();
    // Toward the floor: as far as it reaches, or MAX_RANGE along the floor (above the horizon).
    const t = d.z < -1e-6 ? -o.z / d.z : Infinity;
    const flat = new THREE.Vector2(d.x, d.y);
    const reach = Math.min(t * Math.hypot(d.x, d.y), MAX_RANGE);
    if (flat.lengthSq() < 1e-12) continue;
    flat.normalize().multiplyScalar(reach);
    pts.push(new THREE.Vector2(o.x + flat.x, o.y + flat.y));
  }
  return pts;
}

/** A pixel -> the ray's (x, y) at z = 1, through the lens model (OpenCV's undistortPoints). */
function undistort(u, v, lens) {
  const [k1 = 0, k2 = 0, p1 = 0, p2 = 0, k3 = 0] = lens.dist || [];
  const x0 = (u - lens.cx) / lens.fx;
  const y0 = (v - lens.cy) / lens.fy;
  let x = x0;
  let y = y0;
  for (let i = 0; i < 20; i++) {
    const r2 = x * x + y * y;
    const radial = 1 + r2 * (k1 + r2 * (k2 + r2 * k3));
    const dx = 2 * p1 * x * y + p2 * (r2 + 2 * x * x);
    const dy = p1 * (r2 + 2 * y * y) + 2 * p2 * x * y;
    x = (x0 - dx) / radial;
    y = (y0 - dy) / radial;
  }
  return [x, y];
}

/** The largest undistorted radius the picture reaches (its corners). */
function maxRadius(lens) {
  let r = 0;
  for (const [u, v] of [[0, 0], [lens.width, 0], [0, lens.height], [lens.width, lens.height]]) {
    const [x, y] = undistort(u, v, lens);
    r = Math.max(r, Math.hypot(x, y));
  }
  return r;
}
