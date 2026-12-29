import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Item, Layout, Project, Rect } from '../core/types';
import { bottom, bounds, faceSize, overlap, right } from '../core/geometry';
import { COLUMN, DOOR_HEAD, indoorMeta, shellParts } from '../core/indoor';
import { M, type View } from '../core/views';
const CUT = 100;

const OAKD = '#8c6a48';

export class HomeScene {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(45, 1, 0.05, 200);
  renderer: THREE.WebGLRenderer;
  controls: OrbitControls;
  cut = true;
  private home = new THREE.Group();
  private walls: { m: THREE.Mesh; h0: number; h1: number; glass?: boolean }[] = [];
  private tall: { m: THREE.Mesh; h0: number; h1: number }[] = [];
  private ceil: THREE.Object3D[] = [];
  private tags: THREE.Sprite[] = [];
  private pick: THREE.Mesh[] = [];
  private mats = new Map<string, THREE.MeshStandardMaterial>();
  private fov = 45;
  private dirty = true;
  private raf = 0;
  private anim: { p0: THREE.Vector3; t0: THREE.Vector3; p1: THREE.Vector3; t1: THREE.Vector3; start: number } | null = null;
  private wood = woodTexture();
  onPick: (i: Item | null) => void = () => {};

  constructor(private host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    // 不做色調映射，避免木質與灰色偏白
    this.renderer.toneMapping = THREE.NoToneMapping;
    host.append(this.renderer.domElement);
    this.renderer.domElement.style.touchAction = 'none';
    this.scene.background = new THREE.Color('#ebe6df');
    this.scene.add(new THREE.HemisphereLight('#ffffff', '#d9d2c8', 1.75));
    const sun = new THREE.DirectionalLight('#fff4e4', 1.45);
    sun.position.set(-1.5, 14, -3); sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.02;
    Object.assign(sun.shadow.camera, { left: -11, right: 11, top: 11, bottom: -11, near: 1, far: 40 });
    sun.target.position.set(4.6, 0, 5);
    this.scene.add(sun, sun.target, this.home);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true; this.controls.maxPolarAngle = Math.PI * 0.495; this.controls.minDistance = 0.3;
    this.controls.addEventListener('change', () => { this.dirty = true; });
    let down: [number, number] | null = null;
    this.renderer.domElement.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; this.anim = null; });
    this.renderer.domElement.addEventListener('pointerup', e => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
      const r = this.renderer.domElement.getBoundingClientRect(), ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.camera);
      const hit = ray.intersectObjects(this.pick.filter(m => m.visible))[0];
      this.onPick(hit ? (hit.object.userData.item as Item) : null);
    });
    this.resize();
    const loop = (t: number) => {
      this.raf = requestAnimationFrame(loop);
      if (this.anim) {
        const k = Math.min(1, (t - this.anim.start) / 800), e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
        this.camera.position.lerpVectors(this.anim.p0, this.anim.p1, e); this.controls.target.lerpVectors(this.anim.t0, this.anim.t1, e);
        if (k === 1) this.anim = null;
        this.dirty = true;
      }
      this.controls.update();
      if (this.dirty) { this.renderer.render(this.scene, this.camera); this.dirty = false; }
    };
    this.raf = requestAnimationFrame(loop);
  }

  resize() {
    const w = Math.max(1, this.host.clientWidth), h = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h; this.camera.fov = this.fovFor(w / h);
    this.camera.updateProjectionMatrix(); this.dirty = true;
  }

  /** 橫式畫面 fov 乘 0.8；直式時把剖切視角放寬，左右才不會被切掉 */
  private fovFor(aspect: number) {
    if (aspect >= 1) return this.fov * 0.8;
    if (!this.cut) return this.fov;
    return Math.min(88, (Math.atan(Math.tan((this.fov * Math.PI) / 360) / aspect ** 0.9) * 360) / Math.PI);
  }

  dispose() {
    cancelAnimationFrame(this.raf); this.clear(); this.controls.dispose(); this.renderer.dispose(); this.renderer.forceContextLoss(); this.renderer.domElement.remove();
  }

  private clear() {
    this.home.traverse(o => { if (o instanceof THREE.Mesh) o.geometry.dispose(); if (o instanceof THREE.Sprite) { o.material.map?.dispose(); o.material.dispose(); } });
    this.home.clear(); this.walls = []; this.tall = []; this.ceil = []; this.tags = []; this.pick = [];
  }

  private mat(c: string, o: THREE.MeshStandardMaterialParameters = {}) {
    const k = c + JSON.stringify(o);
    let m = this.mats.get(k);
    if (!m) this.mats.set(k, (m = new THREE.MeshStandardMaterial({ color: c, roughness: 0.85, ...o })));
    return m;
  }

  private box(x: number, y: number, w: number, d: number, h0: number, h1: number, c: string, item?: Item, o?: THREE.MeshStandardMaterialParameters) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(M(w), M(h1 - h0), M(d)), this.mat(c, o));
    m.position.set(M(x + w / 2), M((h0 + h1) / 2), M(y + d / 2));
    m.castShadow = m.receiveShadow = true;
    if (item) { m.userData.item = item; this.pick.push(m); }
    this.home.add(m);
    return m;
  }

  private cyl(cx: number, cy: number, r: number, h0: number, h1: number, c: string, item?: Item) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(M(r), M(r), M(h1 - h0), 28), this.mat(c));
    m.position.set(M(cx), M((h0 + h1) / 2), M(cy)); m.castShadow = m.receiveShadow = true;
    if (item) { m.userData.item = item; this.pick.push(m); }
    this.home.add(m);
    return m;
  }

  build(p: Project, layout: Layout) {
    this.clear();
    const H = p.shell.height;
    for (const r of p.rooms) for (const q of r.rects) {
      const wood = !['bath', 'entry', 'balcony', 'acdeck'].includes(r.kind);
      const g = new THREE.BoxGeometry(M(q.w), 0.02, M(q.d));
      if (wood) { const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * M(q.w)) / 1.6, (uv.getY(i) * M(q.d)) / 1.6); }
      const m = new THREE.Mesh(g, wood ? this.woodMat() : this.mat(r.kind === 'bath' ? '#b4b2ae' : r.kind === 'entry' ? '#e9e6e1' : '#dcd8d1'));
      m.position.set(M(q.x + q.w / 2), -0.01, M(q.y + q.d / 2)); m.receiveShadow = true; this.home.add(m);
      if (r.kind !== 'balcony' && r.kind !== 'acdeck') { const c = this.box(q.x, q.y, q.w, q.d, H, H + 2, '#f7f5f1'); c.castShadow = false; this.ceil.push(c); }
    }
    const b = bounds(p.rooms.length ? p.rooms.flatMap(r => r.rects) : [{ x: 0, y: 0, w: 500, d: 500 }]);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), this.mat('#e9e4dc'));
    ground.rotation.x = -Math.PI / 2; ground.position.set(M(b.x + b.w / 2), -0.03, M(b.y + b.d / 2)); ground.receiveShadow = true; this.home.add(ground);

    // 牆：門窗處切開，上下補實
    const piece = (r: Rect, h0: number, h1: number, c = '#f3efe8') => { if (h1 - h0 > 0.5) this.walls.push({ m: this.box(r.x, r.y, r.w, r.d, h0, h1, c), h0, h1 }); };
    const holes = [...p.shell.windows.map(w => ({ r: w as Rect, h0: w.sill, h1: w.head, glass: true })), ...layout.doors.map(d => ({ r: d as Rect, h0: 0, h1: DOOR_HEAD, glass: false }))];
    for (const w of p.shell.walls) {
      const hz = w.w >= w.d, a0 = hz ? w.x : w.y, a1 = hz ? right(w) : bottom(w);
      const at = (s: number, e: number): Rect => hz ? { x: s, y: w.y, w: e - s, d: w.d } : { x: w.x, y: s, w: w.w, d: e - s };
      let cur = a0;
      for (const h of holes.filter(h => overlap(h.r, w)).map(h => ({ ...h, s: Math.max(a0, hz ? h.r.x : h.r.y), e: Math.min(a1, hz ? right(h.r) : bottom(h.r)) })).sort((i, j) => i.s - j.s)) {
        if (h.s - cur > 0.5) piece(at(cur, h.s), 0, H);
        piece(at(h.s, h.e), 0, h.h0); piece(at(h.s, h.e), h.h1, H);
        if (h.glass) {
          const r = at(h.s, h.e), thin: Rect = hz ? { x: r.x, y: r.y + r.d / 2 - 1, w: r.w, d: 2 } : { x: r.x + r.w / 2 - 1, y: r.y, w: 2, d: r.d };
          const m = this.box(thin.x, thin.y, thin.w, thin.d, h.h0, h.h1, '#cfe3ee', undefined, { transparent: true, opacity: 0.28, roughness: 0.05 });
          m.castShadow = false; this.walls.push({ m, h0: h.h0, h1: h.h1, glass: true });
          const f = this.box(hz ? r.x + r.w / 2 - 2 : thin.x, hz ? thin.y : r.y + r.d / 2 - 2, hz ? 4 : 3, hz ? 3 : 4, h.h0, h.h1, '#3d3d3d');
          this.walls.push({ m: f, h0: h.h0, h1: h.h1, glass: true });
        }
        cur = Math.max(cur, h.e);
      }
      if (a1 - cur > 0.5) piece(at(cur, a1), 0, H);
    }
    p.shell.columns.forEach(c => piece(c, 0, H, COLUMN));
    p.shell.shafts.forEach(c => piece(c, 0, H, '#d9d6d0'));

    for (const i of layout.items) this.item(i, layout, H);
    for (const r of p.rooms) if (r.kind !== 'acdeck') { const q = bounds(r.rects); this.tag(r.name, q.x + q.w / 2, q.y + q.d * 0.62); }
    this.applyCut();
  }

  private woodMat() { const m = this.mat('#ffffff', { roughness: 0.7 }); if (!m.map) { m.map = this.wood; m.needsUpdate = true; } return m; }

  private tbox(i: Item, x: number, y: number, w: number, d: number, h0: number, h1: number, c: string) {
    const m = this.box(x, y, w, d, h0, h1, c, i);
    if (h1 > CUT) this.tall.push({ m, h0, h1 });
    return m;
  }

  /** 在物件的本地座標放方塊：u 沿寬、v 離背面多遠 */
  private lbox(i: Item, u: number, v: number, w: number, d: number, h0: number, h1: number, c: string) {
    let r: Rect;
    switch (i.back) {
      case 'e': r = { x: right(i) - v - d, y: i.y + u, w: d, d: w }; break;
      case 's': r = { x: right(i) - u - w, y: bottom(i) - v - d, w, d }; break;
      case 'w': r = { x: i.x + v, y: bottom(i) - u - w, w: d, d: w }; break;
      default: r = { x: i.x + u, y: i.y + v, w, d };
    }
    return this.tbox(i, r.x, r.y, r.w, r.d, h0, h1, c);
  }

  private item(i: Item, layout: Layout, H: number) {
    const c = /^#[0-9a-f]{6}$/i.test(i.color ?? '') ? i.color! : '#c9b79c';
    const { width: W, depth: D } = faceSize(i), dark = '#3f3f3f', B = (u: number, v: number, w: number, d: number, h0: number, h1: number, col = c) => this.lbox(i, u, v, w, d, h0, h1, col);
    const legs = (h: number) => [[3, 3], [W - 7, 3], [3, D - 7], [W - 7, D - 7]].forEach(([u, v]) => B(u, v, 4, 4, 0, h, dark));
    switch (i.model) {
      case 'sofa': { B(0, 0, W, D, 0, 42); B(0, 0, W, 22, 42, i.top); B(0, 0, 16, D, 42, 62); B(W - 16, 0, 16, D, 42, 62); const k = Math.max(1, Math.round((W - 32) / 60)); for (let q = 0; q < k; q++) B(17 + (q * (W - 32)) / k, 22, (W - 32) / k - 2, D - 26, 42, 52, '#a9a6a0'); break; }
      case 'bed': B(0, 0, W, D, 0, 35); B(2, 2, W - 4, D - 4, 35, i.top, '#f3f1ec'); B(2, D * 0.36, W - 4, D * 0.62, i.top, i.top + 5, '#bfbab1'); B(0, 0, W, 6, 0, 105); B(9, 9, W / 2 - 14, 28, i.top, i.top + 12, '#fafafa'); B(W / 2 + 5, 9, W / 2 - 14, 28, i.top, i.top + 12, '#fafafa'); break;
      case 'loft': { const fr = '#eeebe5'; B(0, 0, W, D, i.z, i.z + 8); B(6, 6, W - 12, D - 12, i.z + 8, i.z + 24, '#d9d9d6'); B(12, 10, Math.min(60, W - 24), 28, i.z + 24, i.z + 33, '#fafafa'); [[0, 0], [W - 6, 0], [0, D - 6], [W - 6, D - 6]].forEach(([u, v]) => B(u, v, 6, 6, 0, i.top, fr)); B(0, 0, W, 5, i.z, i.top, fr); B(W - 5, 0, 5, D, i.top - 18, i.top, fr); B(0, 0, 5, D, i.top - 18, i.top, fr); break; }
      case 'steps': { const n = 4, s = W / n; for (let q = 0; q < n; q++) B(q * s, 0, s, D, 0, (i.top * (i.back === 'w' || i.back === 's' ? q + 1 : n - q)) / n, q % 2 ? c : '#eeebe5'); break; }
      case 'table': case 'desk': B(0, 0, W, D, i.top - 4, i.top); legs(i.top - 4); break;
      case 'chair': B(0, 3, W, D - 3, 42, 47); [[3, 5], [W - 6, 5], [3, D - 6], [W - 6, D - 6]].forEach(([u, v]) => B(u, v, 3, 3, 0, 42, dark)); B(0, 0, W, 5, 47, i.top); break;
      case 'round': this.cyl(i.x + i.w / 2, i.y + i.d / 2, i.w / 2, i.top - 4, i.top, c, i); this.cyl(i.x + i.w / 2, i.y + i.d / 2, 3.5, 0, i.top - 4, dark, i); break;
      case 'counter': B(0, 0, W, D, 0, 82); B(0, 0, W, D + 2, 82, 86, '#f7f6f3'); B(0, 0, W, 1.5, 86, 145, '#e9eeee'); B(14, 10, 52, 42, 86, 86.6, '#a9b0b4'); B(W - 78, 6, 70, 50, 86, 86.8, '#111111'); break;
      case 'toilet': B(4, 0, W - 8, 20, 0, i.top); this.cyl(...center(i, 0.62), Math.min(W, D) * 0.4, 0, 42, c, i); break;
      case 'basin': B(0, 0, W, D, i.z, 80); B(0, 0, W, D + 2, 80, 85, '#f1ece2'); B(4, 0, W - 8, 3, 110, 190, '#dfe7ea'); break;
      case 'shower': this.box(i.x, i.y, i.w, i.d, 0, 1, c, i); { const m = this.box(i.x, bottom(i) - 1, i.w * 0.7, 2, 0, 200, '#cfe3ee', i, { transparent: true, opacity: 0.35, roughness: 0.05 }); m.castShadow = false; this.tall.push({ m, h0: 0, h1: 200 }); } break;
      case 'cabinet': case 'wardrobe': case 'bookcase': case 'upper': {
        const secs = layout.sections.filter(s => s.cabinet === i.id);
        if (!secs.length) { B(0, 0, W, D, i.z, i.top); this.seams(i, W, D, i.z, i.top, i.slidingDoor ? 90 : 48); break; }
        // 背板與側板，再依分格放門片或層板
        B(0, 0, W, 2, i.z, i.top, OAKD);
        for (const s of secs) {
          const u = i.back === 'e' || i.back === 'n' ? s.u : W - s.u - s.w;
          const u2 = i.back === 'n' || i.back === 'e' ? u : i.back === 's' || i.back === 'w' ? s.u : u;
          if (s.type === 'open' || s.type === 'shelf') {
            B(u2, 0, 2, D, s.z0, s.z1); B(u2 + s.w - 2, 0, 2, D, s.z0, s.z1); B(u2, 0, s.w, D, s.z1 - 2, s.z1);
            if (!s.noBase) B(u2, 0, s.w, D, s.z0, s.z0 + 2);
            if (s.type === 'shelf' && s.z1 - s.z0 > 90) for (let z = s.z0 + 40; z < s.z1 - 20; z += 40) B(u2, 0, s.w, D - 2, z, z + 2);
            if (s.led) B(u2 + 3, D - 5, s.w - 6, 1.5, s.z1 - 3.5, s.z1 - 2, '#ffd98a');
            if (s.device === 'robot') { B(u2 + s.w / 2 - 15, 3, 30, 20, 2, 42, '#e8e8e8'); this.cyl(...local(i, u2 + s.w / 2, D - 14), 16, 1, 10, '#f4f4f4', i); }
            if (s.device === 'vacuum') { B(u2 + s.w * 0.4, 8, 5, 5, 8, 118, '#8d8d92'); B(u2 + s.w * 0.4 - 10, 5, 25, 16, 2, 9, '#5d5d63'); }
          } else {
            B(u2, 0, s.w, D, s.z0, s.z1);
            const n = Math.max(1, Math.round(s.w / (i.slidingDoor ? 90 : 48)));
            for (let k = 0; k <= n; k++) B(Math.min(W - 0.8, u2 + (k * s.w) / n), D, 0.8, 0.6, s.z0, s.z1, OAKD);
            B(u2, D, s.w, 0.6, s.z1 - 0.8, s.z1, OAKD);
          }
        }
        break;
      }
      case 'fridge': case 'washer': case 'ac': B(0, 0, W, D, i.z, i.top); if (i.model === 'fridge') B(2, D, W - 4, 0.8, 70, 71.5, '#8a8d90'); break;
      case 'rug': this.box(i.x, i.y, i.w, i.d, 0, 1, c, i); break;
      case 'plant': this.cyl(i.x + i.w / 2, i.y + i.d / 2, Math.min(i.w, i.d) / 4, 0, 32, '#d7d2ca', i); { const s = new THREE.Mesh(new THREE.SphereGeometry(M(Math.min(i.w, i.d) / 2), 16, 12), this.mat('#7f9a5f')); s.position.set(M(i.x + i.w / 2), M(55), M(i.y + i.d / 2)); s.castShadow = true; s.userData.item = i; this.home.add(s); } break;
      case 'hood': B(0, 0, W, D, i.z, i.top); B(W / 2 - 16, 0, 32, 25, i.top, H, '#b9bdbf'); break;
      default: B(0, 0, W, D, i.z, i.top);
    }
  }

  private seams(i: Item, W: number, D: number, z0: number, z1: number, step: number) {
    const n = Math.max(1, Math.round(W / step));
    for (let k = 1; k < n; k++) this.lbox(i, (k * W) / n - 0.4, D, 0.8, 0.6, z0, z1, OAKD);
    if (z1 > 250 && z0 < 200) this.lbox(i, 0, D, W, 0.6, 239.5, 240.5, OAKD);
  }

  private tag(t: string, x: number, y: number) {
    const c = document.createElement('canvas'); c.width = 512; c.height = 128;
    const g = c.getContext('2d')!;
    g.fillStyle = 'rgba(255,255,255,.92)'; g.beginPath(); g.roundRect(8, 16, 496, 96, 48); g.fill();
    g.fillStyle = '#26333a'; g.font = '700 54px "Noto Sans TC","Noto Sans CJK TC","PingFang TC",sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t, 256, 66);
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false, sizeAttenuation: false }));
    s.scale.set(0.13, 0.0325, 1); s.position.set(M(x), 1.5, M(y)); s.renderOrder = 9; this.home.add(s); this.tags.push(s);
  }

  private applyCut() {
    const set = (q: { m: THREE.Mesh; h0: number; h1: number }) => {
      const h1 = this.cut ? Math.min(q.h1, CUT) : q.h1;
      q.m.visible = h1 - q.h0 > 0.4;
      if (!q.m.visible) return;
      q.m.scale.y = (h1 - q.h0) / (q.h1 - q.h0); q.m.position.y = M((q.h0 + h1) / 2);
    };
    this.walls.forEach(w => (w.glass ? (w.m.visible = !this.cut) : set(w)));
    this.tall.forEach(set);
    this.ceil.forEach(m => (m.visible = !this.cut));
    this.tags.forEach(t => (t.visible = this.cut));
    this.dirty = true;
  }

  setCut(v: boolean) { this.cut = v; this.applyCut(); }

  go(v: View, instant = false) {
    this.fov = v.fov; this.setCut(v.cut); this.resize();
    const p1 = new THREE.Vector3(...v.pos), t1 = new THREE.Vector3(...v.target);
    if (instant || matchMedia('(prefers-reduced-motion: reduce)').matches) { this.anim = null; this.camera.position.copy(p1); this.controls.target.copy(t1); this.controls.update(); this.dirty = true; return; }
    this.anim = { p0: this.camera.position.clone(), t0: this.controls.target.clone(), p1, t1, start: performance.now() };
  }

  /** 整間房子（含天花板、柱子、家具）匯出成 GLB，給 SnapAero 算室內氣流 */
  async indoorGlb(p: Project): Promise<Blob> {
    const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
    const out = new THREE.Scene(), mats = new Map<string, THREE.MeshStandardMaterial>();
    const mat = (color: string, opacity = 1) => { const k = color + opacity; let m = mats.get(k); if (!m) mats.set(k, (m = new THREE.MeshStandardMaterial({ color, roughness: 0.85, transparent: opacity < 1, opacity }))); return m; };
    out.name = 'home'; out.userData = { indoor: indoorMeta(p) };
    for (const q of shellParts(p)) {
      const size = q.max.map((v, i) => v - q.min[i]), o = new THREE.Mesh(new THREE.BoxGeometry(size[0], size[1], size[2]), mat(q.color, q.glass ? 0.28 : 1));
      o.position.set((q.min[0] + q.max[0]) / 2, (q.min[1] + q.max[1]) / 2, (q.min[2] + q.max[2]) / 2);
      o.name = `${q.part}:${q.id}`; o.userData = q.part === 'pane' ? { part: q.part, opening: q.id } : { part: q.part, id: q.id }; out.add(o);
    }
    const keep = this.cut; this.setCut(false);
    for (const s of this.home.children) {
      const i = s.userData.item as Item | undefined; if (!i || !(s instanceof THREE.Mesh)) continue;
      const k = s.material as THREE.MeshStandardMaterial, o = new THREE.Mesh(s.geometry, mat(`#${k.color.getHexString()}`, k.opacity));
      o.position.copy(s.position); o.scale.copy(s.scale);
      o.name = `item:${i.id}`; o.userData = { part: 'item', item: i.id, name: i.name, model: i.model }; out.add(o);
    }
    this.setCut(keep);
    const buf = (await new GLTFExporter().parseAsync(out, { binary: true })) as ArrayBuffer;
    mats.forEach(m => m.dispose());
    return new Blob([buf], { type: 'model/gltf-binary' });
  }

  /** 截一張構圖參考圖；不含房名標籤 */
  async shot(v: View | null, w = 1536, h = 1024): Promise<Blob> {
    const keep = { pos: this.camera.position.clone(), t: this.controls.target.clone(), cut: this.cut, fov: this.fov };
    if (v) this.go(v, true);
    this.tags.forEach(t => (t.visible = false));
    const pr = this.renderer.getPixelRatio();
    this.renderer.setPixelRatio(1); this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h; this.camera.fov = v ? v.fov * 0.8 : this.camera.fov; this.camera.updateProjectionMatrix();
    this.renderer.render(this.scene, this.camera);
    const blob = await new Promise<Blob | null>(res => this.renderer.domElement.toBlob(res, 'image/png'));
    this.renderer.setPixelRatio(pr);
    this.fov = keep.fov; this.setCut(keep.cut); this.camera.position.copy(keep.pos); this.controls.target.copy(keep.t); this.controls.update(); this.resize();
    if (!blob) throw new Error('截圖失敗');
    return blob;
  }
}

const local = (i: Item, u: number, v: number): [number, number] => i.back === 'e' ? [right(i) - v, i.y + u] : i.back === 's' ? [right(i) - u, bottom(i) - v] : i.back === 'w' ? [i.x + v, bottom(i) - u] : [i.x + u, i.y + v];
const center = (i: Item, k: number): [number, number] => { const f = faceSize(i); return local(i, f.width / 2, f.depth * k); };

function woodTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 512; const g = c.getContext('2d')!;
  g.fillStyle = '#d2b48c'; g.fillRect(0, 0, 512, 512);
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 2600; i++) { g.fillStyle = `rgba(120,85,50,${rnd() * 0.05})`; g.fillRect(rnd() * 512, rnd() * 512, 1 + rnd() * 60, 1); }
  g.strokeStyle = 'rgba(140,105,70,.35)'; g.lineWidth = 2;
  for (let k = 0; k <= 8; k++) { const y = k * 64; g.beginPath(); g.moveTo(0, y); g.lineTo(512, y); g.stroke(); const off = (k * 173) % 512; g.beginPath(); g.moveTo(off, y); g.lineTo(off, y + 64); g.stroke(); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; return t;
}

