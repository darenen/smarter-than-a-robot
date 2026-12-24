// Draws any compiled MjModel with three.js, straight from the model arrays
// (geoms, meshes, materials, textures, lights, cameras). World is Z-up like
// MuJoCo; three.js cameras are given up = +Z.

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

const NTEXROLE_RGB = 1;
// MuJoCo's classic renderer does its lighting arithmetic directly on the
// colour values it displays. Reproduce that: no colour management, linear
// output, and light intensities scaled by PI to undo three's Lambert 1/PI.
THREE.ColorManagement.enabled = false;
const PI = Math.PI;
const RETRO_LINES = 300;

export class MjRenderer {
  constructor(container) {
    this.container = container;
    const r = (this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' }));
    // phones: fewer pixels and smaller shadow maps keep it smooth
    this.lowPower = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.outputColorSpace = THREE.LinearSRGBColorSpace;
    r.toneMapping = THREE.NoToneMapping;
    container.appendChild(r.domElement);
    r.domElement.classList.add('sim-canvas');

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.01, 100);
    this.camera.up.set(0, 0, 1);
    this.controls = new OrbitControls(this.camera, r.domElement);
    this.controls.enableDamping = true;
    this.controls.enabled = false;

    this.cameraMode = { kind: 'model', id: 0 };
    this._resize = () => this.resize();
    this._ro = new ResizeObserver(this._resize);
    this._ro.observe(container);
    this.resize();
  }

  /** Old-console picture: draw about RETRO_LINES rows and let CSS scale them up with hard pixels. */
  setRetro(on) {
    this.retro = on;
    this.renderer.domElement.classList.toggle('retro', on);
    this.resize();
  }

  resize() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    // by the shorter side, so a phone held upright isn't a few pixels wide
    this.renderer.setPixelRatio(this.retro ? Math.min(1, RETRO_LINES / Math.min(w, h)) : Math.min(window.devicePixelRatio, this.lowPower ? 1.5 : 2));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    if (this.shiftX || this.shiftY) this.camera.setViewOffset(w, h, -(this.shiftX ?? 0) * w, -(this.shiftY ?? 0) * h, w, h);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
    this.onResize?.(); // a still picture (nothing rendering each frame) redraws itself here
  }

  /**
   * Square first-person view (Memory Maze): model cameras draw into a centred
   * square, like the benchmark's 64x64 image, inside a border of `setBorder`'s
   * colour (the benchmark paints the target colour on the image's edge).
   */
  setSquare(on) { this.square = on; this.border = null; }
  setBorder(rgb) { this.border = rgb; }

  /** Slide the picture right (and down) by a fraction of the width (height), 0 = centred, e.g. to clear a menu. */
  setShift(fx, fy = 0) {
    if ((this.shiftX ?? 0) === fx && (this.shiftY ?? 0) === fy) return;
    this.shiftX = fx;
    this.shiftY = fy;
    this.resize();
  }

  dispose() {
    this._ro.disconnect();
    this.clear();
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  clear() {
    this.scene.traverse((o) => {
      o.geometry?.dispose();
      if (o.isLight) o.dispose?.(); // its shadow map
      if (o.material) [].concat(o.material).forEach((m) => { m.map?.dispose(); m.dispose(); });
    });
    this.scene.clear();
    this.scene.background?.dispose?.();
    this.scene.background = null;
    this.textures?.forEach((t) => t?.dispose());
  }

  /**
   * Build the scene for a model.
   * @param {import('../core/physics.js').Physics} physics
   * @param {{freeCams?: Array<{name:string,pos:number[],target:number[],fov?:number}>, hideSites?: (name:string)=>boolean, background?: string}} opts
   */
  setModel(physics, opts = {}) {
    this.clear();
    this.physics = physics;
    this.opts = opts;
    const { model, mj } = physics;
    this.textures = this._buildTextures(model, mj);
    this.materials = this._buildMaterials(model);
    this._buildSky(model);
    this._buildGeoms(model, mj);
    this._buildSites(model, mj, opts);
    this._buildTendons(model);
    this._buildLights(model);

    // Camera list: model cameras, then free presets, then orbit.
    const names = [];
    if (opts.modelCameras !== false) {
      for (let i = 0; i < model.ncam; i++) names.push({ kind: 'model', id: i, name: physics.mj.mj_id2name?.(model, physics._obj.camera, i) ?? `cam${i}` });
    }
    for (const fc of opts.freeCams ?? []) names.push({ kind: 'free', ...fc });
    names.push({ kind: 'orbit', name: 'Free orbit' });
    this.cameraList = names;
    this.helpers = [];
    this.inset = null;
    this.insetLayout = null;
    this.sync();
  }

  /** Add an object that is updated every frame: update(physics, object3d). */
  addHelper(object3d, update) {
    this.scene.add(object3d);
    this.helpers.push({ object3d, update });
    return object3d;
  }

  /** Picture-in-picture view from a fixed free camera ({pos,target,fov}). */
  setInset(def) {
    if (!def) { this.inset = null; return; }
    const cam = new THREE.PerspectiveCamera(def.fov ?? 45, 4 / 3, 0.01, 100);
    cam.up.set(0, 0, 1);
    cam.position.set(...def.pos);
    cam.lookAt(...def.target);
    this.inset = { cam, def };
  }

  /** Unit vectors (in the xy plane) for the current view's screen-right and screen-up. */
  screenAxesXY() {
    const e = this.camera.matrixWorld.elements;
    let fx = -e[8], fy = -e[9];
    if (Math.hypot(fx, fy) < 0.25) { fx = e[4]; fy = e[5]; } // looking straight down: use camera up
    const ang = Math.atan2(fy, fx);
    const snapped = Math.round(ang / (Math.PI / 2)) * (Math.PI / 2);
    const f = [Math.cos(snapped), Math.sin(snapped)];
    return { forward: f, right: [f[1], -f[0]] };
  }

  /** Select camera by index into cameraList, by name, or a one-off free camera {pos, target, fov}. */
  setCamera(sel) {
    let cam;
    if (typeof sel === 'object') cam = { kind: 'free', name: 'Custom', ...sel };
    else if (typeof sel === 'number') cam = this.cameraList[sel % this.cameraList.length];
    else cam = this.cameraList.find((c) => c.name === sel) ?? this.cameraList[0];
    this.cameraMode = cam;
    this.cameraIndex = this.cameraList.indexOf(cam);
    this.controls.enabled = cam.kind === 'orbit';
    this.camera.far = cam.far ?? 100;
    this.camera.updateProjectionMatrix();
    if (cam.kind === 'free') {
      this.camera.matrixAutoUpdate = true;
      this.camera.position.set(...cam.pos);
      this.camera.up.set(0, 0, 1);
      this.camera.lookAt(...cam.target);
      this.camera.fov = cam.fov ?? 45;
      this.camera.updateProjectionMatrix();
    } else if (cam.kind === 'orbit') {
      this.camera.matrixAutoUpdate = true;
      // start orbit from wherever the camera currently is
      const p = new THREE.Vector3().setFromMatrixPosition(this.camera.matrixWorld);
      const dir = new THREE.Vector3(0, 0, -1).transformDirection(this.camera.matrixWorld);
      this.camera.position.copy(p);
      this.camera.up.set(0, 0, 1);
      this.controls.target.copy(p.clone().addScaledVector(dir, 1.5));
      this.controls.update();
    }
    return cam;
  }

  cycleCamera() {
    return this.setCamera(((this.cameraIndex ?? 0) + 1) % this.cameraList.length);
  }

  // ---- textures & materials -------------------------------------------------
  _buildTextures(model, mj) {
    const out = [];
    const T2D = mj.mjtTexture.mjTEXTURE_2D.value;
    for (let t = 0; t < model.ntex; t++) {
      const w = model.tex_width[t], h = model.tex_height[t], nc = model.tex_nchannel[t];
      const type = model.tex_type[t];
      if (type !== T2D && type !== mj.mjtTexture.mjTEXTURE_CUBE.value) { out.push(null); continue; }
      // cube textures from a single image: use the first square face as a 2D map
      const fh = type === T2D ? h : Math.min(h, w);
      const src = model.tex_data;
      const adr = model.tex_adr[t];
      const rgba = new Uint8Array(w * fh * 4);
      for (let i = 0; i < w * fh; i++) {
        rgba[i * 4] = src[adr + i * nc];
        rgba[i * 4 + 1] = src[adr + i * nc + (nc > 1 ? 1 : 0)];
        rgba[i * 4 + 2] = src[adr + i * nc + (nc > 2 ? 2 : 0)];
        rgba[i * 4 + 3] = nc === 4 ? src[adr + i * nc + 3] : 255;
      }
      const tex = new THREE.DataTexture(rgba, w, fh, THREE.RGBAFormat);
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.colorSpace = THREE.NoColorSpace;
      tex.magFilter = THREE.LinearFilter;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.generateMipmaps = true;
      tex.anisotropy = 8;
      tex.needsUpdate = true;
      out.push(tex);
    }
    return out;
  }

  _buildMaterials(model) {
    const mats = [];
    for (let m = 0; m < model.nmat; m++) {
      const texid = model.mat_texid[m * 10 + NTEXROLE_RGB];
      mats.push({
        rgba: Array.from(model.mat_rgba.subarray(m * 4, m * 4 + 4)),
        specular: model.mat_specular[m],
        shininess: model.mat_shininess[m],
        reflectance: model.mat_reflectance[m],
        emission: model.mat_emission[m],
        texid: texid >= 0 ? texid : -1,
        texrepeat: [model.mat_texrepeat[m * 2], model.mat_texrepeat[m * 2 + 1]],
        texuniform: !!model.mat_texuniform[m],
      });
    }
    return mats;
  }

  _material(rgba, mat, size, isPlane) {
    const color = new THREE.Color(rgba[0], rgba[1], rgba[2]);
    const spec = mat ? mat.specular : 0.5;
    const shin = mat ? mat.shininess : 0.5;
    const params = {
      color,
      // three's normalized Blinn-Phong peaks at (n/2+1)/4; MuJoCo's doesn't.
      specular: new THREE.Color(spec, spec, spec).multiplyScalar(1.2 / (0.5 * Math.max(1, shin * 128) + 1)),
      shininess: Math.max(1, shin * 128),
      transparent: rgba[3] < 1,
      opacity: rgba[3],
      depthWrite: rgba[3] >= 1,
    };
    if (mat?.emission) params.emissive = color.clone().multiplyScalar(mat.emission);
    if (mat && mat.texid >= 0 && this.textures[mat.texid]) {
      const tex = this.textures[mat.texid].clone();
      tex.needsUpdate = true;
      let [rx, ry] = mat.texrepeat;
      if (isPlane && mat.texuniform) { rx *= size[0]; ry *= size[1]; }
      tex.repeat.set(rx, ry);
      params.map = tex;
    }
    return new THREE.MeshPhongMaterial(params);
  }

  _buildSky(model) {
    // Use the model's skybox gradient colours (sampled from the texture data).
    let top = [0.4, 0.6, 0.8], bottom = [0, 0, 0], stars = 0;
    for (let t = 0; t < model.ntex; t++) {
      if (model.tex_type[t] === 2) {
        const w = model.tex_width[t], h = model.tex_height[t], nc = model.tex_nchannel[t], adr = model.tex_adr[t];
        const fh = Math.floor(h / 6);
        // Average each of the 6 stacked faces; brightest = zenith, darkest = nadir.
        const faces = [];
        let bright = 0, total = 0;
        for (let f = 0; f < 6; f++) {
          const acc = [0, 0, 0];
          let n = 0;
          for (let y = f * fh; y < (f + 1) * fh; y += Math.max(1, Math.floor(fh / 24))) {
            for (let x = 0; x < w; x += Math.max(1, Math.floor(w / 24))) {
              const o = adr + (y * w + x) * nc;
              const v = [model.tex_data[o], model.tex_data[o + 1], model.tex_data[o + 2]];
              if (v[0] > 240 && v[1] > 240 && v[2] > 240) { bright++; total++; continue; }
              total++;
              for (let k = 0; k < 3; k++) acc[k] += v[k] / 255;
              n++;
            }
          }
          faces.push(acc.map((a) => a / Math.max(1, n)));
        }
        const lum = (c) => c[0] + c[1] + c[2];
        faces.sort((a, b) => lum(b) - lum(a));
        top = faces[0];
        bottom = faces[5];
        stars = bright / Math.max(1, total);
      }
    }
    const c1 = new THREE.Color(...top);
    const c2 = new THREE.Color(...bottom);
    const geo = new THREE.SphereGeometry(50, 32, 16);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: { top: { value: c1 }, bottom: { value: c2 }, stars: { value: stars > 0 ? 1 : 0 } },
      vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0);} `,
      fragmentShader: `uniform vec3 top; uniform vec3 bottom; uniform float stars; varying vec3 vDir;
        float hash(vec3 p){ p=fract(p*0.3183099+.1); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
        void main(){ float h = clamp(vDir.z*0.5+0.5,0.0,1.0); vec3 c = mix(bottom, top, h);
          vec3 q = floor(vDir*560.0); float s = stars * step(0.991, hash(q));
          gl_FragColor = vec4(mix(c, vec3(1.0), s*0.85), 1.0);
        }`,
    });
    this.sky = new THREE.Mesh(geo, mat);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -1;
    this.scene.add(this.sky);
  }

  _buildGeoms(model, mj) {
    const G = mj.mjtGeom;
    this.geomMeshes = [];
    const meshCache = new Map();
    for (let i = 0; i < model.ngeom; i++) {
      if (model.geom_group[i] > 2) continue;
      const type = model.geom_type[i];
      const size = Array.from(model.geom_size.subarray(i * 3, i * 3 + 3));
      const matid = model.geom_matid[i];
      let rgba = Array.from(model.geom_rgba.subarray(i * 4, i * 4 + 4));
      const mat = matid >= 0 ? this.materials[matid] : null;
      const isDefault = Math.abs(rgba[0] - 0.5) < 1e-6 && Math.abs(rgba[1] - 0.5) < 1e-6 && Math.abs(rgba[2] - 0.5) < 1e-6 && rgba[3] === 1;
      if (mat && isDefault) rgba = mat.rgba;
      if (rgba[3] <= 0.001) continue;

      let geo;
      let isPlane = false;
      switch (type) {
        case G.mjGEOM_PLANE.value: {
          isPlane = true;
          const sx = size[0] > 0 ? size[0] : 20, sy = size[1] > 0 ? size[1] : 20;
          size[0] = sx; size[1] = sy;
          geo = new THREE.PlaneGeometry(2 * sx, 2 * sy);
          break;
        }
        case G.mjGEOM_SPHERE.value: geo = new THREE.SphereGeometry(size[0], 32, 20); break;
        case G.mjGEOM_ELLIPSOID.value: geo = new THREE.SphereGeometry(1, 32, 20); geo.scale(size[0], size[1], size[2]); break;
        case G.mjGEOM_CAPSULE.value: geo = new THREE.CapsuleGeometry(size[0], 2 * size[1], 10, 24); geo.rotateX(Math.PI / 2); break;
        case G.mjGEOM_CYLINDER.value: geo = new THREE.CylinderGeometry(size[0], size[0], 2 * size[1], 32); geo.rotateX(Math.PI / 2); break;
        case G.mjGEOM_BOX.value: geo = new THREE.BoxGeometry(2 * size[0], 2 * size[1], 2 * size[2]); break;
        case G.mjGEOM_MESH.value: {
          const mid = model.geom_dataid[i];
          if (!meshCache.has(mid)) meshCache.set(mid, this._meshGeometry(model, mid));
          geo = meshCache.get(mid);
          break;
        }
        default:
          continue;
      }
      if (mat && mat.texid >= 0 && !isPlane && type !== G.mjGEOM_BOX.value) {
        if (type === G.mjGEOM_MESH.value && !geo.attributes.uv) geo = boxProjectUVs(geo.clone(), 4);
      }
      const material = this._material(rgba, mat, size, isPlane);
      const mesh = new THREE.Mesh(geo, material);
      mesh.matrixAutoUpdate = false;
      mesh.castShadow = !isPlane && rgba[3] > 0.5;
      mesh.receiveShadow = true;
      mesh.userData.geom = i;
      this.scene.add(mesh);
      this.geomMeshes.push(mesh);
    }
  }

  _meshGeometry(model, mid) {
    const vadr = model.mesh_vertadr[mid];
    const fadr = model.mesh_faceadr[mid];
    const nf = model.mesh_facenum[mid];
    const nadr = model.mesh_normaladr[mid];
    const tadr = model.mesh_texcoordadr[mid];
    const V = model.mesh_vert, F = model.mesh_face, N = model.mesh_normal, FN = model.mesh_facenormal;
    const pos = new Float32Array(nf * 9);
    const nor = new Float32Array(nf * 9);
    const uv = tadr >= 0 ? new Float32Array(nf * 6) : null;
    const T = model.mesh_texcoord, FT = model.mesh_facetexcoord;
    for (let f = 0; f < nf; f++) {
      for (let k = 0; k < 3; k++) {
        const vi = vadr + F[(fadr + f) * 3 + k];
        const ni = nadr + FN[(fadr + f) * 3 + k];
        for (let c = 0; c < 3; c++) {
          pos[f * 9 + k * 3 + c] = V[vi * 3 + c];
          nor[f * 9 + k * 3 + c] = N[ni * 3 + c];
        }
        if (uv) {
          const ti = tadr + FT[(fadr + f) * 3 + k];
          uv[f * 6 + k * 2] = T[ti * 2];
          uv[f * 6 + k * 2 + 1] = 1 - T[ti * 2 + 1];
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    if (uv) g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.computeBoundingSphere();
    return g;
  }

  _buildSites(model, mj, opts) {
    const G = mj.mjtGeom;
    this.siteMeshes = [];
    for (let i = 0; i < model.nsite; i++) {
      if (model.site_group[i] > 2) continue;
      const rgba = Array.from(model.site_rgba.subarray(i * 4, i * 4 + 4));
      if (rgba[3] <= 0.001) continue;
      const name = this.physics.mj.mj_id2name?.(model, this.physics._obj.site, i) ?? '';
      if (opts.showSite && !opts.showSite(name)) continue;
      const size = Array.from(model.site_size.subarray(i * 3, i * 3 + 3));
      const type = model.site_type[i];
      let geo;
      if (type === G.mjGEOM_BOX.value) geo = new THREE.BoxGeometry(2 * size[0], 2 * size[1], 2 * size[2]);
      else if (type === G.mjGEOM_CAPSULE.value) { geo = new THREE.CapsuleGeometry(size[0], 2 * size[1], 8, 16); geo.rotateX(Math.PI / 2); }
      else if (type === G.mjGEOM_CYLINDER.value) { geo = new THREE.CylinderGeometry(size[0], size[0], 2 * size[1], 24); geo.rotateX(Math.PI / 2); }
      else if (type === G.mjGEOM_ELLIPSOID.value) { geo = new THREE.SphereGeometry(1, 24, 16); geo.scale(size[0], size[1], size[2]); }
      else geo = new THREE.SphereGeometry(size[0], 24, 16);
      const mesh = new THREE.Mesh(geo, this._material(rgba, null, size, false));
      mesh.matrixAutoUpdate = false;
      mesh.userData.site = i;
      this.scene.add(mesh);
      this.siteMeshes.push(mesh);
    }
  }

  _buildTendons(model) {
    this.tendonLines = [];
    for (let i = 0; i < model.ntendon; i++) {
      const rgba = model.tendon_rgba ? Array.from(model.tendon_rgba.subarray(i * 4, i * 4 + 4)) : [0.9, 0.9, 0.9, 1];
      if (rgba[3] <= 0.001) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3 * 32), 3));
      const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: new THREE.Color(rgba[0], rgba[1], rgba[2]) }));
      line.frustumCulled = false;
      line.userData.tendon = i;
      this.scene.add(line);
      this.tendonLines.push(line);
    }
  }

  _buildLights(model) {
    const hl = model.vis.headlight;
    let amb = hl.ambient[0];
    for (let i = 0; i < model.nlight; i++) amb += model.light_ambient[i * 3];
    this.ambient = new THREE.AmbientLight(0xffffff, amb * PI);
    this.scene.add(this.ambient);
    this.headlight = new THREE.DirectionalLight(0xffffff, hl.diffuse[0] * PI);
    this.scene.add(this.headlight);
    this.scene.add(this.headlight.target);

    this.lights = [];
    for (let i = 0; i < model.nlight; i++) {
      const directional = model.light_type ? model.light_type[i] === 1 : false;
      const d = model.light_diffuse[i * 3];
      let L;
      if (directional) {
        L = new THREE.DirectionalLight(0xffffff, d * PI);
        const sc = L.shadow.camera;
        sc.left = sc.bottom = -4; sc.right = sc.top = 4; sc.near = 0.1; sc.far = 30;
      } else {
        L = new THREE.SpotLight(0xffffff, d * PI, 0, Math.min(Math.PI / 2.2, (model.light_cutoff[i] * Math.PI) / 180), 0.5, 0);
        L.shadow.camera.near = 0.1;
        L.shadow.camera.far = 40;
      }
      L.castShadow = !!model.light_castshadow?.[i] || i === 0;
      L.shadow.mapSize.set(this.lowPower ? 1024 : 2048, this.lowPower ? 1024 : 2048);
      L.shadow.bias = -0.0005;
      L.shadow.normalBias = 0.02;
      this.scene.add(L);
      this.scene.add(L.target);
      this.lights.push(L);
    }
  }

  // ---- per-frame -----------------------------------------------------------
  sync() {
    const data = this.physics?.data;
    if (!data) return; // physics disposed (e.g. evicted from the env cache)
    const m4 = new THREE.Matrix4();
    const gx = data.geom_xpos, gm = data.geom_xmat;
    for (const mesh of this.geomMeshes) {
      const i = mesh.userData.geom;
      setFromMj(mesh.matrix, gx, gm, i);
      mesh.matrixWorldNeedsUpdate = true;
    }
    const sx = data.site_xpos, sm = data.site_xmat;
    for (const mesh of this.siteMeshes) {
      setFromMj(mesh.matrix, sx, sm, mesh.userData.site);
      mesh.matrixWorldNeedsUpdate = true;
    }
    if (this.tendonLines.length) {
      const wadr = data.ten_wrapadr, wnum = data.ten_wrapnum, wx = data.wrap_xpos;
      for (const line of this.tendonLines) {
        const i = line.userData.tendon;
        const n = Math.min(32, wnum[i]);
        const pos = line.geometry.attributes.position;
        for (let k = 0; k < n; k++) pos.setXYZ(k, wx[(wadr[i] + k) * 3], wx[(wadr[i] + k) * 3 + 1], wx[(wadr[i] + k) * 3 + 2]);
        pos.needsUpdate = true;
        line.geometry.setDrawRange(0, n);
      }
    }
    const lp = data.light_xpos, ld = data.light_xdir;
    this.lights.forEach((L, i) => {
      L.position.set(lp[i * 3], lp[i * 3 + 1], lp[i * 3 + 2]);
      L.target.position.set(lp[i * 3] + ld[i * 3], lp[i * 3 + 1] + ld[i * 3 + 1], lp[i * 3 + 2] + ld[i * 3 + 2]);
      if (L.isDirectionalLight) {
        // keep the shadow frustum around the scene centre
        L.position.set(lp[i * 3] - ld[i * 3] * 6, lp[i * 3 + 1] - ld[i * 3 + 1] * 6, lp[i * 3 + 2] - ld[i * 3 + 2] * 6);
      }
      L.target.updateMatrixWorld();
    });

    for (const h of this.helpers ?? []) h.update(this.physics, h.object3d);

    const cm = this.cameraMode;
    if (cm.kind === 'model') {
      const i = cm.id;
      this.camera.matrixAutoUpdate = false;
      setFromMj(m4, data.cam_xpos, data.cam_xmat, i);
      this.camera.matrix.copy(m4);
      this.camera.matrixWorld.copy(m4);
      this.camera.matrixWorldInverse.copy(m4).invert();
      let fovy = this.physics.model.cam_fovy[i];
      // portrait screens (phones): open the view up, or the body fills the
      // whole height and the HUD and touch buttons cover its head and feet
      const asp = this.camera.aspect;
      if (asp < 1) fovy = (360 / PI) * Math.atan(Math.tan((fovy * PI) / 360) / Math.max(asp, 0.5));
      if (this.camera.fov !== fovy) { this.camera.fov = fovy; this.camera.updateProjectionMatrix(); }
    } else if (cm.kind === 'orbit') {
      this.controls.update();
    }
    // headlight follows the camera
    const cp = new THREE.Vector3().setFromMatrixPosition(this.camera.matrixWorld);
    const dir = new THREE.Vector3(0, 0, -1).transformDirection(this.camera.matrixWorld);
    this.headlight.position.copy(cp);
    this.headlight.target.position.copy(cp.clone().add(dir));
    this.headlight.target.updateMatrixWorld();
    this.sky.position.copy(cp);
  }

  render() {
    const r = this.renderer;
    const W = this.container.clientWidth || 1, H = this.container.clientHeight || 1;
    const sq = this.square && this.cameraMode.kind === 'model';
    const aspect = sq ? 1 : W / H;
    if (Math.abs(this.camera.aspect - aspect) > 1e-6) {
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
    }
    if (sq) {
      const s = Math.max(64, Math.min(W, H));
      const x = Math.floor((W - s) / 2), y = Math.floor((H - s) / 2);
      const b = Math.round((s * 2) / 64); // the benchmark's 2 px border on 64 px
      r.setScissorTest(true);
      r.setScissor(0, 0, W, H);
      r.setViewport(0, 0, W, H);
      r.setClearColor(0x0b0e14, 1);
      r.clear();
      if (this.border) {
        r.setScissor(x, y, s, s);
        r.setViewport(x, y, s, s);
        r.setClearColor(new THREE.Color(...this.border.map((v) => v * 0.7)), 1);
        r.clear();
      }
      r.setScissor(x + b, y + b, s - 2 * b, s - 2 * b);
      r.setViewport(x + b, y + b, s - 2 * b, s - 2 * b);
      r.render(this.scene, this.camera);
      r.setScissorTest(false);
      r.setViewport(0, 0, W, H);
      r.setClearColor(0x000000, 1);
      return;
    }
    r.setScissorTest(false);
    r.render(this.scene, this.camera);
    if (this.inset) {
      const W = this.container.clientWidth, H = this.container.clientHeight;
      // default: top-right, under the score box. Touch mode moves it to the
      // left, between the HUD and the stick (insetLayout: px kept free).
      const L = this.insetLayout ?? { side: 'right', top: 150, bottom: 16 };
      const room = H - L.top - L.bottom;
      const w = Math.round(Math.max(96, Math.min(W * 0.28, 360, room / 0.75))), h = Math.round(w * 0.75);
      const x = L.side === 'left' ? 16 : W - w - 16, y = Math.max(L.bottom, H - h - L.top);
      this.inset.cam.aspect = w / h;
      this.inset.cam.updateProjectionMatrix();
      r.setScissorTest(true);
      r.setScissor(x - 2, y - 2, w + 4, h + 4);
      r.setViewport(x - 2, y - 2, w + 4, h + 4);
      r.setClearColor(0xffcc33, 1);
      r.clear();
      r.setScissor(x, y, w, h);
      r.setViewport(x, y, w, h);
      this.sky.position.copy(this.inset.cam.position);
      r.render(this.scene, this.inset.cam);
      r.setScissorTest(false);
      r.setViewport(0, 0, W, H);
      this.sky.position.setFromMatrixPosition(this.camera.matrixWorld);
    }
  }
}

function setFromMj(target, pos, mat, i) {
  const p = i * 3, m = i * 9;
  target.set(
    mat[m], mat[m + 1], mat[m + 2], pos[p],
    mat[m + 3], mat[m + 4], mat[m + 5], pos[p + 1],
    mat[m + 6], mat[m + 7], mat[m + 8], pos[p + 2],
    0, 0, 0, 1,
  );
}

/** Generate UVs by projecting each triangle onto its dominant axis plane. */
function boxProjectUVs(geo, scale) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const pos = g.attributes.position;
  const uv = new Float32Array(pos.count * 2);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += 3) {
    a.fromBufferAttribute(pos, i); b.fromBufferAttribute(pos, i + 1); c.fromBufferAttribute(pos, i + 2);
    n.subVectors(b, a).cross(c.clone().sub(a));
    const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
    for (let k = 0; k < 3; k++) {
      const v = [a, b, c][k];
      let u, w;
      if (az >= ax && az >= ay) { u = v.x; w = v.y; } else if (ax >= ay) { u = v.y; w = v.z; } else { u = v.x; w = v.z; }
      uv[(i + k) * 2] = u * scale;
      uv[(i + k) * 2 + 1] = w * scale;
    }
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}
