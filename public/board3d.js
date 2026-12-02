import * as THREE from './vendor/three.module.js';

// 3D 棋盤:棋子是有厚度的圓柱,翻棋時會彈起並翻面,移動時會滑過去。
// 使用方式:const b = createBoard3D(container, { onCell }); b.update(state); b.clear();
// state = { cols, rows, cells: [null | {up, side, kind, label, energy, max}], selected, hints:Set, can:Set }

const SIDE_COLOR = { R: '#c0261a', B: '#1a1a1a', G: '#1e8a3c', U: '#1f5fd0' };
const H = 0.24; // 棋子厚度
const RAD = 0.39; // 棋子半徑
const ELEV = (90 * Math.PI) / 180; // 鏡頭仰角
const FOV = 38;

const ease = (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);

function canvasTexture(size, draw) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export function createBoard3D(container, { onCell }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); // 不支援 WebGL 時會丟出例外
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.domElement.style.display = 'block';
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 100);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x6b4d2b, 0.85));
  const sun = new THREE.DirectionalLight(0xfff2dc, 1.15);
  sun.position.set(3, 9, 6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0005;
  scene.add(sun, sun.target);

  // ---- 共用幾何與材質 ----
  const bodyGeo = new THREE.LatheGeometry(
    [
      new THREE.Vector2(0, 0),
      new THREE.Vector2(RAD - 0.04, 0),
      new THREE.Vector2(RAD, 0.035),
      new THREE.Vector2(RAD, H - 0.045),
      new THREE.Vector2(RAD - 0.035, H),
      new THREE.Vector2(0, H),
    ],
    48,
  );
  bodyGeo.translate(0, -H / 2, 0);
  const faceGeo = new THREE.CircleGeometry(RAD - 0.03, 48);
  const bodyMat = new THREE.MeshStandardMaterial({ color: '#d9b878', roughness: 0.55, metalness: 0.05 });

  const backTex = canvasTexture(256, (ctx, s) => {
    const g = ctx.createRadialGradient(s * 0.4, s * 0.35, 10, s / 2, s / 2, s * 0.7);
    g.addColorStop(0, '#a98152');
    g.addColorStop(1, '#6b4d2b');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
    ctx.strokeStyle = 'rgba(40,25,10,.45)';
    for (let r = 14; r < s / 2; r += 11) {
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(s / 2, s / 2, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.strokeStyle = '#3d2b14';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(s / 2, s / 2, s * 0.43, 0, Math.PI * 2);
    ctx.stroke();
  });
  const backMat = new THREE.MeshStandardMaterial({ map: backTex, roughness: 0.7 });

  const faceMats = new Map();
  function faceMat(side, label) {
    const key = side ? side + label : '';
    let m = faceMats.get(key);
    if (m) return m;
    const tex = canvasTexture(256, (ctx, s) => {
      const g = ctx.createRadialGradient(s * 0.38, s * 0.32, 10, s / 2, s / 2, s * 0.72);
      g.addColorStop(0, '#fffaf0');
      g.addColorStop(0.55, '#f6e8c8');
      g.addColorStop(1, '#dcc291');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, s, s);
      if (!side) return;
      const col = SIDE_COLOR[side];
      ctx.strokeStyle = col;
      ctx.lineWidth = 9;
      ctx.beginPath();
      ctx.arc(s / 2, s / 2, s * 0.43, 0, Math.PI * 2);
      ctx.stroke();
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(s / 2, s / 2, s * 0.37, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = col;
      ctx.font = `bold ${Math.round(s * 0.5)}px "PingFang TC","Microsoft JhengHei","Noto Sans TC","Heiti TC",serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, s / 2, s / 2 + s * 0.03);
    });
    m = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.4 });
    faceMats.set(key, m);
    return m;
  }

  const energyMats = new Map();
  function energyMat(energy, max) {
    const key = `${energy}/${max}`;
    let m = energyMats.get(key);
    if (m) return m;
    const tex = canvasTexture(128, (ctx, s) => {
      ctx.clearRect(0, 0, s, s);
      const y = s / 2 - 14;
      ctx.fillStyle = 'rgba(0,0,0,.6)';
      ctx.beginPath();
      ctx.roundRect(4, y, s - 8, 28, 14);
      ctx.fill();
      ctx.fillStyle = '#f2c230';
      ctx.beginPath();
      ctx.roundRect(6, y + 2, Math.max(8, (s - 12) * Math.min(1, energy / (max || Math.max(energy, 1)))), 24, 12);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 20px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.strokeStyle = 'rgba(0,0,0,.7)';
      ctx.lineWidth = 4;
      ctx.strokeText(String(energy), s / 2, y + 15);
      ctx.fillText(String(energy), s / 2, y + 15);
    });
    m = new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true });
    energyMats.set(key, m);
    return m;
  }

  const tileMats = [
    new THREE.MeshStandardMaterial({ color: '#e4c58f', roughness: 0.85 }),
    new THREE.MeshStandardMaterial({ color: '#d6b576', roughness: 0.85 }),
  ];
  const tileGeo = new THREE.BoxGeometry(0.96, 0.1, 0.96);
  const baseMat = new THREE.MeshStandardMaterial({ color: '#8a5d2e', roughness: 0.7 });
  const selGeo = new THREE.RingGeometry(0.42, 0.48, 40).rotateX(-Math.PI / 2);
  const dotGeo = new THREE.CircleGeometry(0.14, 24).rotateX(-Math.PI / 2);
  const capGeo = new THREE.RingGeometry(0.4, 0.47, 40).rotateX(-Math.PI / 2);
  const selMat = new THREE.MeshBasicMaterial({ color: '#3b82f6', transparent: true, opacity: 0.95 });
  const dotMat = new THREE.MeshBasicMaterial({ color: '#22a050', transparent: true, opacity: 0.8 });
  const capMat = new THREE.MeshBasicMaterial({ color: '#dc2828', transparent: true, opacity: 0.9 });
  const noRaycast = () => {};

  // ---- 棋盤 ----
  let cols = 0;
  let rows = 0;
  let boardGroup = null;
  let tiles = []; // 每格的 {tile, sel, dot, cap}
  const recs = []; // 每格目前的棋子 {root, sprite, sig, ...}
  let prevCells = null;
  let state = { selected: null, hints: new Set(), can: new Set() };
  let hover = -1;

  const cx = (i) => (i % cols) - (cols - 1) / 2;
  const cz = (i) => Math.floor(i / cols) - (rows - 1) / 2;

  function buildBoard(c, r) {
    clear();
    if (boardGroup) scene.remove(boardGroup);
    cols = c;
    rows = r;
    boardGroup = new THREE.Group();
    const base = new THREE.Mesh(new THREE.BoxGeometry(c + 0.5, 0.3, r + 0.5), baseMat);
    base.position.y = -0.1 - 0.15;
    base.receiveShadow = true;
    boardGroup.add(base);
    tiles = [];
    for (let i = 0; i < c * r; i++) {
      const tile = new THREE.Mesh(tileGeo, tileMats[((i % c) + Math.floor(i / c)) % 2]);
      tile.position.set(cx(i), -0.05, cz(i));
      tile.receiveShadow = true;
      tile.userData.idx = i;
      const mk = (geo, mat, y) => {
        const m = new THREE.Mesh(geo, mat);
        m.position.set(cx(i), y, cz(i));
        m.visible = false;
        m.raycast = noRaycast;
        boardGroup.add(m);
        return m;
      };
      tiles.push({ tile, sel: mk(selGeo, selMat, 0.012), dot: mk(dotGeo, dotMat, 0.012), cap: mk(capGeo, capMat, 0.012) });
      boardGroup.add(tile);
    }
    scene.add(boardGroup);
    const half = Math.max(c, r) / 2 + 1;
    Object.assign(sun.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 1, far: 30 });
    sun.shadow.camera.updateProjectionMatrix();
    resize(true);
  }

  // ---- 動畫 ----
  const tasks = [];
  function tween(dur, tick, end) {
    tasks.push({ start: performance.now(), dur, tick, end });
  }

  function disposeRec(rec) {
    scene.remove(rec.root);
    if (rec.sprite) scene.remove(rec.sprite);
  }

  function makePiece(i, c) {
    const root = new THREE.Group();
    const body = new THREE.Mesh(bodyGeo, bodyMat);
    body.castShadow = true;
    const front = new THREE.Mesh(faceGeo, c.up ? faceMat(c.side, c.label) : faceMat('', ''));
    front.rotation.x = -Math.PI / 2;
    front.position.y = H / 2 + 0.002;
    const back = new THREE.Mesh(faceGeo, backMat);
    back.rotation.x = Math.PI / 2;
    back.position.y = -H / 2 - 0.002;
    root.add(body, front, back);
    root.traverse((o) => (o.userData.idx = i));
    scene.add(root);
    const rec = { root, sprite: null, sig: c.up ? c.side + c.kind : 'down', enSig: '', x: cx(i), z: cz(i), ax: 0, ay: 0, az: 0, rx: c.up ? 0 : Math.PI, s: 1, lift: 0 };
    setEnergy(rec, c);
    return rec;
  }

  function setEnergy(rec, c) {
    if (!c.up) return;
    const sig = `${c.energy}/${c.max}`;
    if (rec.enSig === sig) return;
    rec.enSig = sig;
    const mat = energyMat(c.energy, c.max);
    if (!rec.sprite) {
      rec.sprite = new THREE.Sprite(mat);
      rec.sprite.scale.set(0.8, 0.8, 1);
      rec.sprite.renderOrder = 10;
      rec.sprite.raycast = noRaycast;
      scene.add(rec.sprite);
    } else rec.sprite.material = mat;
  }

  function fadeOut(rec) {
    tween(
      260,
      (p) => {
        rec.s = 1 - ease(p);
        rec.ay = -0.2 * p;
      },
      () => disposeRec(rec),
    );
    ghosts.add(rec);
    tasks[tasks.length - 1].end = () => {
      ghosts.delete(rec);
      disposeRec(rec);
    };
  }
  const ghosts = new Set();

  function clear() {
    for (let i = 0; i < recs.length; i++) if (recs[i]) disposeRec(recs[i]);
    recs.length = 0;
    for (const g of ghosts) disposeRec(g);
    ghosts.clear();
    tasks.length = 0;
    prevCells = null;
  }

  function update(st) {
    if (st.cols !== cols || st.rows !== rows) buildBoard(st.cols, st.rows);
    state = st;
    const cells = st.cells;
    const prev = prevCells && prevCells.length === cells.length ? prevCells : null;
    const bodySig = (c) => (c ? (c.up ? c.side + c.kind : 'down') : null);

    // 判斷這次更新是不是「一顆棋子移動(或吃子)」:恰好一格變空、一格換成同一顆棋
    let slide = null;
    if (prev) {
      const gone = [];
      const arrived = [];
      cells.forEach((c, i) => {
        const o = prev[i];
        if (o && !c) gone.push(i);
        else if (c && bodySig(c) !== bodySig(o) && !(o && !o.up && c.up)) arrived.push(i);
      });
      if (gone.length === 1 && arrived.length === 1 && bodySig(cells[arrived[0]]) === bodySig(prev[gone[0]])) slide = { from: gone[0], to: arrived[0] };
    }

    cells.forEach((c, i) => {
      const rec = recs[i];
      const sig = bodySig(c);
      if (rec && rec.sig === sig) {
        setEnergy(rec, c);
        return;
      }
      if (rec) {
        const flipped = prev && prev[i] && !prev[i].up && c && c.up;
        if (flipped || (slide && slide.from === i)) disposeRec(rec);
        else fadeOut(rec);
        recs[i] = null;
      }
      if (!c) return;
      const nr = makePiece(i, c);
      recs[i] = nr;
      if (prev && prev[i] && !prev[i].up && c.up) {
        // 翻棋:彈起、翻面、落下
        nr.rx = Math.PI;
        tween(
          650,
          (p) => {
            const e = ease(p);
            nr.rx = Math.PI * (1 - e);
            nr.ay = Math.sin(Math.PI * Math.min(1, p * 1.1)) * 0.9;
            nr.s = 1 + 0.15 * Math.sin(Math.PI * p);
          },
          () => Object.assign(nr, { rx: 0, ay: 0, s: 1 }),
        );
      } else if (slide && slide.to === i) {
        // 移動:從原位置滑過來
        const dx = cx(slide.from) - cx(i);
        const dz = cz(slide.from) - cz(i);
        const dist = Math.hypot(dx, dz);
        nr.ax = dx;
        nr.az = dz;
        tween(
          Math.min(600, 280 + dist * 70),
          (p) => {
            const e = ease(p);
            nr.ax = dx * (1 - e);
            nr.az = dz * (1 - e);
            nr.ay = Math.sin(Math.PI * p) * 0.35;
          },
          () => Object.assign(nr, { ax: 0, az: 0, ay: 0 }),
        );
      }
    });
    prevCells = cells.map((c) => c && { ...c });

    tiles.forEach((t, i) => {
      t.sel.visible = st.selected === i;
      const hint = st.hints.has(i);
      t.dot.visible = hint && !cells[i];
      t.cap.visible = hint && !!cells[i];
    });
    resize();
  }

  // ---- 尺寸與鏡頭 ----
  let lastW = 0;
  function resize(force) {
    const w = container.clientWidth;
    if (!w || !cols) return;
    if (w === lastW && !force) return;
    lastW = w;
    const h = Math.max(260, Math.round(w * (rows / cols) * 0.98 + w * 0.06));
    container.style.height = `${h}px`;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    const tanV = Math.tan((FOV * Math.PI) / 360);
    const D = rows + 0.6;
    const dv = (((D / 2) * Math.sin(ELEV) + 0.6 * Math.cos(ELEV)) / tanV) * 1.02;
    const dh = (cols + 0.3) / 2 / (tanV * camera.aspect) + (D / 2) * Math.cos(ELEV);
    const d = Math.max(dv, dh);
    camera.position.set(0, d * Math.sin(ELEV), d * Math.cos(ELEV));
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(() => resize()).observe(container);

  // ---- 點擊與懸停 ----
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  function pick(e) {
    if (!boardGroup) return -1;
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const objs = [...tiles.map((t) => t.tile), ...recs.filter(Boolean).map((r2) => r2.root)];
    const hit = ray.intersectObjects(objs, true)[0];
    return hit ? hit.object.userData.idx : -1;
  }
  renderer.domElement.addEventListener('click', (e) => {
    const i = pick(e);
    if (i >= 0) onCell(i);
  });
  renderer.domElement.addEventListener('pointermove', (e) => {
    hover = pick(e);
    renderer.domElement.style.cursor = hover >= 0 && state.can.has(hover) ? 'pointer' : 'default';
  });
  renderer.domElement.addEventListener('pointerleave', () => {
    hover = -1;
  });

  // ---- 繪製迴圈 ----
  let last = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    if (!container.clientWidth || container.hidden || !cols) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    for (let k = tasks.length - 1; k >= 0; k--) {
      const t = tasks[k];
      const p = Math.min(1, (now - t.start) / t.dur);
      t.tick(p);
      if (p >= 1) {
        tasks.splice(k, 1);
        t.end?.();
      }
    }
    recs.forEach((rec, i) => {
      if (!rec) return;
      const active = state.selected === i || (hover === i && state.can.has(i));
      const target = state.selected === i ? 0.22 + Math.sin(now / 250) * 0.03 : active ? 0.14 : 0;
      rec.lift += (target - rec.lift) * Math.min(1, dt * 14);
    });
    const place = (rec) => {
      rec.root.position.set(rec.x + rec.ax, H / 2 + rec.lift + rec.ay, rec.z + rec.az);
      rec.root.rotation.x = rec.rx;
      rec.root.scale.setScalar(rec.s);
      if (rec.sprite) rec.sprite.position.set(rec.x + rec.ax, H + 0.18 + rec.lift + rec.ay, rec.z + rec.az + 0.5);
    };
    recs.forEach((rec) => rec && place(rec));
    ghosts.forEach(place);
    renderer.render(scene, camera);
  }
  requestAnimationFrame(frame);

  return { update, clear };
}
