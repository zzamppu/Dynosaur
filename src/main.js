// ============================================================
// main.js: 게임의 시작점. 여기서부터 읽으면 전체가 보입니다.
//
// 흐름: 홈 화면(카드) → enter() → 3D 세계에서 매 프레임 tick() → 포탈에 닿으면 leave() → 홈 화면
//
// 이 파일의 순서
//   1. 화면 준비(렌더러, 카메라)
//   2. World 클래스: 한 시대의 땅, 식물, 공룡, 포탈을 만들고 관리
//   3. 플레이어: 키보드/마우스/터치 입력과 걷기
//   4. HUD: 공룡 이름표, 발견 수, 포탈 신호
//   5. 전환: 카드 → 3D, 포탈 → 홈
//   6. 홈 화면 카드 넘기기
//   7. 게임 루프 tick(): 1초에 수십 번 반복되는 심장
//
// 자주 나오는 짧은 이름
//   dt = 지난 프레임부터 흐른 시간(초), T = 지형(Terrain), W = 세계(World)
//   x, z = 땅 위의 위치(미터), y = 높이. 카메라는 기본으로 -z 방향을 봅니다.
// ============================================================
import * as THREE from 'three';
import './style.css';
import { ERAS } from './eras.js';
import { G, Terrain, installFog, makeSky, noiseTex, farMountains, rng, LAKE, BOUND } from './world.js';
import { Flora } from './flora.js';
import { loadSpecies, clamp, damp, smooth, lerp } from './dino.js';
import { Agent } from './brain.js';
import { findFight, startFight } from './fight.js';
import { Post, makeWater, makeMotes, makeMist, makeDust, makePortal } from './post.js';
import { makeFlyers } from './flyers.js';
import { Sound } from './audio.js';
import { SPECIES } from './species.mjs';
// $ = HTML 요소 찾기, Q = 주소창의 ?뒤 옵션, frame = 화면이 멈추지 않게 잠깐 쉬기
const $ = (s) => document.querySelector(s),
  Q = new URLSearchParams(location.search),
  V = THREE.Vector3,
  frame = () => new Promise((r) => setTimeout(r, 0));
// ── 1. 화면 준비 ──
// WebGLRenderer가 GPU로 3D 장면을 canvas에 그립니다.
// 색 보정(톤매핑)은 post.js에서 직접 하므로 여기서는 끕니다.
const canvas = $('#gl');
// 화면 아래에 안내문을 띄웁니다. 빈 글자를 주면 숨깁니다.
const oops = (msg) => {
  if (msg) $('#oops').textContent = msg;
  $('#oops').classList.toggle('show', !!msg);
};
// 3D(WebGL)를 쓸 수 없는 기기에서는 빈 화면 대신 이유를 알려 줍니다.
const makeRenderer = () => {
  try {
    return new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  } catch (e) {
    oops('이 브라우저에서는 3D 화면을 열 수 없어요. 최신 Chrome, Safari, Edge에서 다시 열어 주세요.');
    throw e;
  }
};
const r = makeRenderer();
r.outputColorSpace = THREE.LinearSRGBColorSpace;
r.toneMapping = THREE.NoToneMapping;
r.shadowMap.enabled = true;
r.shadowMap.type = THREE.PCFShadowMap;
r.info.autoReset = false;
// 사람의 눈 역할을 하는 카메라. 68 = 시야각(도), 0.08~3200 = 보이는 거리(m)
const cam = new THREE.PerspectiveCamera(68, 1, 0.08, 3200),
  post = new Post(r),
  snd = new Sound();
const touch = matchMedia('(pointer:coarse)').matches,
  SHADOW = touch ? 2048 : 4096;
// q = 화질 배율(1이면 최고). auto가 켜져 있으면 adapt()가 자동으로 조절합니다.
let q = touch ? 0.8 : 1,
  auto = true;
// 창 크기가 바뀌면 그림 크기와 카메라 비율도 맞춥니다.
const resize = () => {
  const w = innerWidth,
    h = innerHeight,
    p = Math.min(devicePixelRatio, 1.5) * q;
  r.setPixelRatio(1);
  r.setSize(Math.round(w * p), Math.round(h * p), false);
  cam.aspect = w / h;
  cam.updateProjectionMatrix();
  post.size(Math.round(w * p), Math.round(h * p));
};
addEventListener('resize', resize);
resize();

// ── 세계 ──
// 시대 하나 = World 하나. build()는 처음 한 번만 실행되고, 다시 입장하면 reset()만 합니다.
class World {
  constructor(era) {
    this.era = era;
  }
  // 세계를 순서대로 조립합니다. 중간의 await frame()은 화면이 멈춰 보이지 않게 쉬어 가는 지점입니다.
  async build() {
    const e = this.era,
      az = (e.sun.az * Math.PI) / 180,
      el = (e.sun.el * Math.PI) / 180,
      // 방위각(az)과 고도(el)를 태양 쪽을 가리키는 방향 벡터로 바꿉니다.
      sd = (this.sunDir = new V(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)));
    this.shaft = e.id == 'jurassic' ? 0.8 : 0.5;
    this.time = 0;
    // scene = 땅, 나무, 공룡 같은 불투명한 것. overlay = 물, 먼지, 안개, 포탈처럼 그 위에 덧그리는 것
    const S = (this.scene = new THREE.Scene()),
      O = (this.overlay = new THREE.Scene());
    S.matrixWorldAutoUpdate = true;
    const T = (this.T = new Terrain(e));
    await frame();
    this.flora = new Flora(e, T);
    await frame();
    // 이 시대에 사는 공룡 모델 파일을 동시에 내려받습니다.
    const kinds = await Promise.all(e.dinos.map((d) => loadSpecies(d[0])));
    this.fogFn = installFog(e, sd);
    S.fog = new THREE.FogExp2(0, 0.001);
    this.sky = makeSky(e, sd);
    const ss = new THREE.Scene();
    this.sky.material.uniforms.uSunVis.value = 0.06;
    ss.add(this.sky);
    // 하늘을 상하좌우 6면으로 찍어 두고, 물체에 비치는 주변 빛(환경광)으로 씁니다.
    const cr = new THREE.WebGLCubeRenderTarget(256, {
      type: THREE.HalfFloatType,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
    });
    new THREE.CubeCamera(0.1, 10, cr).update(r, ss);
    const pm = new THREE.PMREMGenerator(r);
    S.environment = pm.fromCubemap(cr.texture).texture;
    S.environmentIntensity = e.env;
    S.add(this.sky);
    // 태양빛과 그림자. 그림자는 카메라 앞쪽 144m x 144m 범위에만 4096픽셀로 선명하게 만듭니다.
    // 휴대폰은 메모리가 적어서 2048픽셀로 줄입니다.
    const L = (this.sun = new THREE.DirectionalLight(new THREE.Color(...e.sun.col), e.sun.int));
    L.castShadow = true;
    L.shadow.mapSize.set(SHADOW, SHADOW);
    Object.assign(L.shadow.camera, { left: -72, right: 72, top: 72, bottom: -72, near: 1, far: 420 });
    L.shadow.bias = -0.0004;
    L.shadow.normalBias = 0.06;
    L.shadow.radius = 2;
    S.add(L, L.target);
    S.add(new THREE.HemisphereLight(new THREE.Color(...e.sky.hor), new THREE.Color(...e.ground.ca), 0.35));
    S.add(
      T.build(
        r,
        this.flora.trees.filter((t) => t.H > 1),
        sd,
      ),
    );
    await frame();
    this.flora.build(T.tex);
    S.add(this.flora.group);
    S.add(farMountains(e));
    await frame();
    // 물, 안개, 포탈 셰이더가 함께 쓰는 값(uniform). tC = 장면 색, tD = 장면 깊이, tN = 노이즈
    this.overlayU = {
      tC: { value: null },
      tD: { value: null },
      tN: { value: noiseTex() },
      tE: { value: cr.texture },
      uR: { value: new THREE.Vector2() },
      uPI: { value: new THREE.Matrix4() },
      uPr: { value: new THREE.Matrix4() },
      uT: G.time,
      uSunD: { value: sd },
      uSunC: { value: new V(...e.sun.col) },
    };
    O.add(makeWater(e, this.overlayU, this.fogFn), makeMotes(e, this.overlayU));
    O.add((this.dust = makeDust(e, this.overlayU)));
    if (e.mist) O.add(makeMist(e, this.overlayU, T, rng(5)));
    this.portal = makePortal(e, this.overlayU);
    S.add(this.portal.grp);
    O.add(this.portal.og);
    // 격자 공간 분할(충돌)
    this.grid = new Map();
    for (const t of this.flora.trees) {
      const k = (t.x >> 4) + ',' + (t.z >> 4);
      // t.x >> 4 는 16으로 나눈 몫입니다. 16m 칸마다 나무를 나눠 담아,
      // 충돌 검사 때 모든 나무가 아니라 가까운 칸의 나무만 봅니다.
      (this.grid.get(k) || this.grid.set(k, []).get(k)).push(t);
    }
    this.player = { x: 0, z: 9, speed: 0, eye: new V(), H: 1.7 };
    this.dinos = [];
    // 종마다 정해진 수만큼 공룡을 만듭니다. pack = 같은 무리의 친구 목록
    kinds.forEach((sdn, k) => {
      const [, n, carn] = e.dinos[k];
      const pack = [];
      for (let i = 0; i < n; i++) {
        const a = new Agent(sdn, this, null, i == 0 ? 1 : 0.84 + Math.random() * 0.2);
        a.b.group.traverse((o) => {
          o.frustumCulled = o.isSkinnedMesh ? true : o.frustumCulled;
        });
        a.pack = pack;
        pack.push(a);
        this.dinos.push(a);
        S.add(a.b.group);
      }
    });
    this.fly = makeFlyers(e.flyer, LAKE.x, LAKE.z - 10);
    S.add(this.fly);
    // 시대마다 안개 셰이더가 다르므로, 이름표를 붙여 서로 섞이지 않게 합니다.
    const tag = 'ERA_' + e.id.toUpperCase();
    S.traverse((o) => {
      for (const m of [o.material, o.customDepthMaterial].flat())
        if (m && m.isMaterial) {
          m.defines = { ...m.defines, [tag]: '' };
        }
    });
    this.reset();
    cam.position.set(0, T.h(0, 9) + 1.68, 9);
    cam.lookAt(-4, 3, -40);
    cam.updateMatrixWorld();
    this.flora.update(cam.position, true);
    this.follow();
    // 셰이더를 미리 컴파일해 입장하는 순간의 끊김을 줄입니다.
    await r.compileAsync(S, cam);
    await frame();
    post.render(this, cam);
    this.ready = true;
    return this;
  }
  // 처음 보이는 장면 연출: 물가의 무리
  // 공룡과 포탈을 새로 배치합니다. 숫자는 공룡마다 [x, z, 바라보는 각도(라디안)]입니다.
  reset() {
    const e = this.era,
      L = {
        triassic: [
          [-9, -9.5, 1.95],
          [-20, -19, 1.2],
          [9, -27, -1.7],
          [17, -22, -2.3],
          [-33, -13, 2.2],
          [5.5, -7, -1.9],
          [7.8, -9.4, -2.2],
          [3.8, -11, -1.3],
          [10.5, -8, -2.6],
          [36, 9, 0],
          [39, 13, 1],
          [42, 7, 2],
          [37, 16, 2],
        ],
        jurassic: [
          [-15, -30, 1.75],
          [23, -42, -1.5],
          [-38, -56, 1.2],
          [40, -20, -2],
          [8.5, -10, -1.95],
          [14, -20, -2.4],
          [-10, -13, 2.1],
          [30, -9, -1.2],
          [78, 46, -2],
          [-92, 30, 1],
        ],
        cretaceous: [
          [-8.5, -10, 1.75],
          [-19, -21, 1.4],
          [-24, -8, 2.2],
          [20, -26, -2],
          [29, -15, -1.6],
          [13, -17, -1.05],
          [-80, -62, 1],
          [6.4, -6.5, -2.1],
          [8.6, -8.4, -1.7],
          [48, 24, 0],
          [51, 27, 1],
          [46, 30, 2],
          [53, 22, 2],
        ],
      }[e.id];
    this.dinos.forEach((d, i) => {
      let [x, z, y] = L[i] || [30 + i * 3, 20, 0];
      // 물속이거나 나무와 겹치면 조금씩 옮기며 빈자리를 찾습니다.
      for (let k = 0; k < 60 && (this.T.h(x, z) < 0.35 || this.block(x, z, d.rad)); k++) {
        z += 1;
        x += Math.sin(k) * 0.8;
      }
      d.b.place(x, z, y);
      d.home = { x, z };
      d.state = i % 3 == 1 ? 'graze' : 'look';
      d.t = 3 + Math.random() * 9;
      d.c.look = null;
      d.fight = d.act = d.after = d.rt = null;
      d.cool = 14 + Math.random() * 20;
      d.callT = 4 + Math.random() * 50;
    });
    // 화면에 나오기 전에 2초쯤 미리 움직여, 뻣뻣한 기본 자세로 보이지 않게 합니다.
    for (let k = 0; k < 50; k++) for (const d of this.dinos) d.b.update(0.04, d.c, this.T);
    const P = this.portal;
    // 포탈 자리 찾기: 중심에서 150~240m 떨어진 곳 중, 물이 아니고 평평하고 막히지 않은 곳
    for (let i = 0; i < 800; i++) {
      const a = Math.random() * 6.283,
        rr = 150 + Math.random() * 90,
        x = Math.sin(a) * rr,
        z = Math.cos(a) * rr;
      if (this.T.h(x, z) < 1.2 || this.T.slope(x, z, 3) > 0.28 || this.block(x, z, 5.5) || z < -15) continue;
      const y = this.T.h(x, z) - 0.12,
        yaw = Math.atan2(-x, -z);
      for (const g of [P.grp, P.og]) {
        g.position.set(x, y, z);
        g.rotation.y = yaw;
      }
      P.x = x;
      P.z = z;
      P.y = y;
      break;
    }
    this.time = 0;
    // 첫 싸움까지 남은 시간(초)
    this.fightT = 14;
  }
  // 싸움 붙이기. 콘솔에서 game.world.fight() 또는 game.world.fight('trex', 'triceratops') 로 불러 보세요.
  // 싸울 짝을 찾으면 true
  fight(a, b) {
    const f = findFight(this, a && [a, b]);
    if (f) startFight(this, ...f);
    return !!f;
  }
  // (x, z)에서 R 안쪽 칸에 있는 나무마다 함수 f를 실행합니다.
  near(x, z, R, f) {
    const a = (x - R) >> 4,
      b = (x + R) >> 4,
      c = (z - R) >> 4,
      d = (z + R) >> 4;
    for (let i = a; i <= b; i++)
      for (let j = c; j <= d; j++) {
        const l = this.grid.get(i + ',' + j);
        if (l) for (const t of l) f(t);
      }
  }
  // 그 자리가 나무나 바위로 막혀 있으면 true. 키 큰 공룡(H > 1.5)은 작은 덤불을 무시합니다.
  block(x, z, R, H = 1) {
    let k = false;
    this.near(x, z, R + 3, (t) => {
      if (!t.big && t.H > 0.2 && t.H < 3 && H > 1.5) return;
      if ((t.x - x) ** 2 + (t.z - z) ** 2 < (R + t.r) ** 2) k = true;
    });
    return k;
  }
  // 무리의 중심. 실제 평균 위치 55% + 원래 살던 곳 45%라서, 무리가 너무 멀리 떠나지 않습니다.
  groupCenter(a) {
    let x = 0,
      z = 0;
    for (const o of a.pack) {
      x += o.x;
      z += o.z;
    }
    return {
      x: (x / a.pack.length) * 0.55 + a.home.x * 0.45,
      z: (z / a.pack.length) * 0.55 + a.home.z * 0.45,
    };
  }
  // 한 마리가 놀라면 18m 안의 무리도 같이 도망갑니다.
  alarm(a) {
    for (const o of a.pack)
      if (o !== a && Math.hypot(o.x - a.x, o.z - a.z) < 18) {
        o.threat = a.threat;
        o.set('flee', 3 + Math.random() * 3);
      }
  }
  // 포효하면 소리를 내고, 큰 공룡이 가까이 있으면 화면을 흔듭니다.
  onRoar(a) {
    const d = a.dp ?? 99;
    snd.roar(a, a.rt === this.player);
    if (a.H > 1.9) game.shake = Math.max(game.shake, clamp(1 - d / 45, 0, 1) * 0.55 * (a.H / 3));
  }
  // 공격이 맞았을 때: 소리, 흙먼지, 화면 흔들림. a = 때린 공룡, q = 맞은 공룡, k = 세기
  onHit(a, q, x, z, k) {
    const y = this.T.h(x, z),
      d = Math.hypot(x - this.player.x, z - this.player.z);
    snd.hit(x, y + q.H * 0.7, z, a.H, k);
    // 맞은 공룡은 가끔 짧게 울부짖습니다.
    if (Math.random() < 0.45) snd.roar(q, false);
    this.dust.puff(q.x, this.T.h(q.x, q.z), q.z, Math.min(q.H, a.H * 1.6) * 0.55, 7);
    game.shake = Math.max(game.shake, clamp(1 - d / 32, 0, 1) * 0.16 * Math.min(a.H, 3.5));
  }
  // 허공을 물었을 때
  onSnap(a) {
    const h = a.b.headWorld;
    if (a.sp.carn) snd.snap(h.x, h.y, h.z, a.H);
  }
  // 공룡의 발이 땅에 닿을 때마다 불립니다. 무거울수록 쿵 소리와 흔들림이 커집니다.
  onDinoStep(a, p, run) {
    const d = Math.hypot(p.x - this.player.x, p.z - this.player.z);
    // 달리거나 싸우는 발밑에서는 흙먼지가 납니다(물속은 제외).
    if (d < 70 && p.y > 0.05 && (run > 0.4 || (a.state == 'fight' && a.H > 1)))
      this.dust.puff(p.x, p.y, p.z, a.H * 0.24, 1 + (run > 0.4));
    if (a.H > 1.5 && d < 60) {
      snd.thump(p.x, p.y, p.z, a.H, run);
      game.shake = Math.max(game.shake, clamp(1 - d / (a.H * 6), 0, 1) * 0.075 * a.H);
    }
  }
  // 그림자 범위가 카메라를 따라오게 합니다. 일정 간격(s)으로만 옮겨 그림자 떨림을 막습니다.
  follow() {
    const c = cam.position,
      f = new V();
    cam.getWorldDirection(f);
    f.y = 0;
    f.normalize();
    const s = (144 / SHADOW) * 8,
      L = this.sun,
      x = Math.round((c.x + f.x * 42) / s) * s,
      z = Math.round((c.z + f.z * 42) / s) * s,
      y = this.T.h(c.x, c.z);
    L.target.position.set(x, y, z);
    L.position.copy(L.target.position).addScaledVector(this.sunDir, 210);
    L.target.updateMatrixWorld();
  }
  // 매 프레임: 공룡 → 익룡 → 식물 → 그림자 순서로 한 걸음씩 진행합니다.
  update(dt) {
    this.time += dt;
    G.time.value += dt;
    // 30~55초마다 플레이어 가까운 곳에서 싸움을 하나 붙입니다. 진행 중인 싸움이 있으면 기다려요.
    if (!this.calm && (this.fightT -= dt) < 0)
      this.fightT = this.dinos.some((d) => d.fight) || !this.fight() ? 5 : 30 + Math.random() * 25;
    for (const d of this.dinos) d.update(dt, this.T);
    this.fly.tick(dt, G.time.value);
    this.flora.update(cam.position);
    this.follow();
    G.player.value.set(cam.position.x, cam.position.y - 1.6, cam.position.z);
  }
}

// ── 플레이어 ──
// 지금 게임의 상태를 모두 담은 상자. 브라우저 콘솔에서 game 이라고 치면 볼 수 있습니다.
// yaw/pitch = 좌우/상하 시선, vx/vz = 이동 속도, vy = 점프 속도, bob = 걸음 흔들림
const game = {
  on: false,
  world: null,
  yaw: 0,
  pitch: 0,
  vx: 0,
  vz: 0,
  y: 0,
  vy: 0,
  bob: 0,
  shake: 0,
  keys: {},
  joy: [0, 0],
  paused: false,
  // 발견한 공룡은 localStorage에 저장되어 브라우저를 껐다 켜도 남습니다.
  found: (() => {
    try {
      return JSON.parse(localStorage.getItem('dino-found') || '[]');
    } catch {
      return [];
    }
  })(),
  sens: 1,
};
// 포인터 잠금: 마우스 커서를 숨기고 움직임만 받아, 끝없이 둘러볼 수 있게 합니다.
const lock = () => {
  if (touch) return;
  try {
    const p = canvas.requestPointerLock();
    p?.catch?.(() => {});
  } catch {}
};
// 어떤 키가 눌려 있는지 keys에 적어 두고, 실제 이동은 playerStep()에서 처리합니다.
addEventListener('keydown', (e) => {
  game.keys[e.code] = 1;
  if (!game.on) return;
  if (e.code == 'Space') e.preventDefault();
  if (e.code == 'Escape' || e.code == 'KeyP') pause(!game.paused);
});
addEventListener('keyup', (e) => (game.keys[e.code] = 0));
addEventListener('blur', () => (game.keys = {}));
// 마우스가 움직인 만큼 시선을 돌립니다. clamp는 고개가 뒤로 넘어가지 않게 막습니다.
const look = (dx, dy, k = 0.0021) => {
  game.yaw -= dx * k * game.sens;
  game.pitch = clamp(game.pitch - dy * k * game.sens, -1.45, 1.45);
};
addEventListener('mousemove', (e) => {
  if (game.on && !game.paused && (document.pointerLockElement == canvas || game.drag))
    look(
      clamp(e.movementX, -180, 180),
      clamp(e.movementY, -180, 180),
      game.drag && !document.pointerLockElement ? 0.0036 : 0.0021,
    );
});
canvas.addEventListener('mousedown', () => {
  if (game.on && !game.paused) {
    game.drag = true;
    if (!document.pointerLockElement) lock();
  }
});
addEventListener('mouseup', () => (game.drag = false));
// Esc로 마우스 잠금이 풀리면 자동으로 일시정지합니다.
document.addEventListener('pointerlockchange', () => {
  if (document.pointerLockElement) game.hadLock = true;
  else if (game.on && game.hadLock && !game.leaving) {
    game.hadLock = false;
    pause(true);
  }
});
{
  // 터치 조작: 화면 왼쪽 42%는 이동 조이스틱, 나머지는 시선 돌리기
  const T = {};
  canvas.addEventListener(
    'touchstart',
    (e) => {
      for (const t of e.changedTouches)
        T[t.identifier] = {
          x: t.clientX,
          y: t.clientY,
          ox: t.clientX,
          oy: t.clientY,
          l: t.clientX < innerWidth * 0.42,
        };
      e.preventDefault();
    },
    { passive: false },
  );
  canvas.addEventListener(
    'touchmove',
    (e) => {
      for (const t of e.changedTouches) {
        const o = T[t.identifier];
        if (!o) continue;
        if (o.l) {
          const x = (t.clientX - o.ox) / 55,
            y = (t.clientY - o.oy) / 55,
            l = Math.max(1, Math.hypot(x, y));
          game.joy = [x / l, y / l];
          const j = $('#joy');
          j.style.cssText = `display:block;left:${o.ox}px;top:${o.oy}px`;
          j.firstElementChild.style.transform = `translate(${(x / l) * 34}px,${(y / l) * 34}px)`;
        } else look(t.clientX - o.x, t.clientY - o.y, 0.005);
        o.x = t.clientX;
        o.y = t.clientY;
      }
      e.preventDefault();
    },
    { passive: false },
  );
  const end = (e) => {
    for (const t of e.changedTouches) {
      if (T[t.identifier]?.l) {
        game.joy = [0, 0];
        $('#joy').style.display = 'none';
      }
      delete T[t.identifier];
    }
  };
  canvas.addEventListener('touchend', end);
  canvas.addEventListener('touchcancel', end);
}
// 일시정지. 홈으로 가는 버튼은 일부러 없습니다. 포탈을 찾아야 나갈 수 있어요.
function pause(p) {
  if (!game.on || game.leaving) return;
  game.paused = p;
  $('#pause').classList.toggle('show', p);
  snd.hush(p);
  if (p) {
    document.exitPointerLock?.();
  } else lock();
}
$('#resume').onclick = () => pause(false);
$('#vol').oninput = (e) => snd.setVol(+e.target.value);
$('#sens').oninput = (e) => (game.sens = +e.target.value);
$('#menuBtn').onclick = () => pause(true);
// 다른 탭이나 앱으로 가면 게임을 멈춥니다. 홈 화면에서는 소리만 멈췄다가 돌아오면 다시 냅니다.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) game.paused || snd.hush(false);
  else if (game.on && !game.busy) pause(true);
  else snd.hush(true);
});
// 점프 버튼(터치 화면): 누르는 동안 Space를 누른 것과 같습니다.
$('#jump').addEventListener('pointerdown', () => (game.keys.Space = 1));
for (const n of ['pointerup', 'pointercancel', 'pointerleave'])
  $('#jump').addEventListener(n, () => (game.keys.Space = 0));

// 플레이어 한 걸음: 입력 → 속도 → 충돌 → 높이 → 카메라 순서로 계산합니다.
function playerStep(dt) {
  const W = game.world,
    P = W.player,
    k = game.keys,
    T = W.T;
  // f = 앞뒤, s = 좌우 입력(-1~1). 대각선이 더 빨라지지 않도록 길이를 1로 맞춥니다.
  let f = (k.KeyW || k.ArrowUp ? 1 : 0) - (k.KeyS || k.ArrowDown ? 1 : 0) - game.joy[1],
    s = (k.KeyD || k.ArrowRight ? 1 : 0) - (k.KeyA || k.ArrowLeft ? 1 : 0) + game.joy[0];
  const l = Math.hypot(f, s);
  if (l > 1) {
    f /= l;
    s /= l;
  }
  // gh = 발밑 높이. 수면이 0이므로 -0.05보다 낮으면 물속입니다.
  // 속도: 걷기 3.1, 달리기 7.4 m/s. 물이 깊을수록 느려집니다.
  const gh = T.h(P.x, P.z),
    wet = gh < -0.05,
    run = (k.ShiftLeft || k.ShiftRight || (touch && l > 0.97)) && f > 0,
    sp = (run ? 7.4 : 3.1) * (wet ? clamp(1 + gh * 0.62, 0.35, 1) : 1),
    sn = Math.sin(game.yaw),
    cs = Math.cos(game.yaw);
  // 입력을 바라보는 방향 기준으로 돌립니다(sin, cos를 쓰는 2차원 회전).
  const tx = (-sn * f + cs * s) * sp,
    tz = (-cs * f - sn * s) * sp;
  const a = game.air ? 1.2 : 9;
  // damp는 목표값으로 부드럽게 다가가는 함수. 공중에서는 1.2로 낮춰 방향을 바꾸기 어렵게 합니다.
  game.vx = damp(game.vx, tx, a, dt);
  game.vz = damp(game.vz, tz, a, dt);
  let x = P.x + game.vx * dt,
    z = P.z + game.vz * dt;
  const h1 = T.h(x, z);
  // 가슴보다 깊은 물에는 들어가지 못합니다.
  if (h1 < -1.15 && h1 < gh) {
    x = P.x;
    z = P.z;
  }
  const dl = Math.hypot(x - P.x, z - P.z);
  // 너무 가파른 오르막은 거의 올라가지 못합니다.
  if (dl > 1e-4 && (h1 - gh) / dl > 1.15 && !game.air) {
    x = lerp(P.x, x, 0.12);
    z = lerp(P.z, z, 0.12);
  }
  // 나무 충돌: 겹치면 나무 바깥쪽으로 밀어냅니다. 바로 아래의 공룡 충돌도 같은 방식입니다.
  W.near(x, z, 4, (t) => {
    if (t.H < 3.2 && t.H > 0.2 && !t.big) return;
    const dx = x - t.x,
      dz = z - t.z,
      d = Math.hypot(dx, dz),
      m = t.r + 0.38;
    if (d < m && d > 0.001) {
      x = t.x + (dx / d) * m;
      z = t.z + (dz / d) * m;
    }
  });
  for (const d of W.dinos) {
    const dx = x - d.x,
      dz = z - d.z,
      D = Math.hypot(dx, dz),
      m = d.rad + 0.45;
    if (D < m && D > 0.001) {
      x = d.x + (dx / D) * m;
      z = d.z + (dz / D) * m;
    }
  }
  // 세계의 끝(중심에서 BOUND 미터)을 넘지 못하게 합니다.
  const R = Math.hypot(x, z);
  if (R > BOUND) {
    x *= BOUND / R;
    z *= BOUND / R;
  }
  P.speed = damp(P.speed, Math.hypot(x - P.x, z - P.z) / Math.max(dt, 0.001), 8, dt);
  P.x = x;
  P.z = z;
  const g = T.h(x, z);
  // 점프: 위로 5.1 m/s로 뛰고, 매초 15씩 속도가 줄며 떨어집니다(중력).
  if (game.air) {
    game.vy -= 15 * dt;
    game.y += game.vy * dt;
    if (game.y <= g) {
      game.y = g;
      game.air = false;
      game.land = 0.12;
      snd.step(wet, true);
    }
  } else {
    game.y = damp(game.y, g, 16, dt);
    if (k.Space && !wet) {
      game.vy = 5.1;
      game.air = true;
    }
  }
  game.land = damp(game.land || 0, 0, 9, dt);
  const o = game.bob;
  if (!game.air) game.bob += P.speed * dt * (run ? 0.36 : 0.62);
  // bob이 정수를 하나 넘을 때마다 한 걸음으로 보고 발소리를 냅니다.
  if (Math.floor(o * 1) != Math.floor(game.bob * 1) && P.speed > 0.6 && !game.air) snd.step(wet, run);
  const am = clamp(P.speed / 3, 0, 1.5),
    b = game.bob * Math.PI,
    t = G.time.value;
  game.shake = damp(game.shake, 0, 3.2, dt);
  const sh = game.shake;
  // 눈높이 1.68m에 걸음 흔들림, 착지 충격, 숨쉬기를 조금씩 더합니다.
  cam.position.set(
    x + cs * Math.sin(b) * 0.022 * am,
    Math.max(game.y, -1.15) +
      1.68 -
      Math.abs(Math.sin(b)) * 0.045 * am +
      0.02 -
      game.land +
      Math.sin(t * 1.4) * 0.006,
    z - sn * Math.sin(b) * 0.022 * am,
  );
  // 여러 sin을 섞어 만든 불규칙한 흔들림. 공룡이 포효하거나 쿵쿵 걸을 때 쓰입니다.
  const n = (a, b) => Math.sin(t * a + b) + Math.sin(t * a * 1.7 + b * 3);
  cam.rotation.set(
    game.pitch + n(31, 1) * 0.012 * sh,
    game.yaw + n(27, 4) * 0.012 * sh,
    Math.sin(b) * 0.0022 * am - s * 0.006 + n(23, 2) * 0.015 * sh,
    'YXZ',
  );
  P.eye.copy(cam.position);
  // 달리면 시야각이 살짝 넓어져 속도감이 납니다.
  const fov = 68 + (run ? clamp(P.speed - 3, 0, 5) * 1.3 : 0) + game.fovK;
  if (Math.abs(cam.fov - fov) > 0.01) {
    cam.fov = damp(cam.fov, fov, game.fovK ? 60 : 6, dt);
    cam.updateProjectionMatrix();
  }
}
game.fovK = 0;

// ── HUD: 관찰·발견·포탈 신호 ──
let focus = null,
  ft = 0;
const dir = new V(),
  tmp = new V();
// 화면 위의 안내 정보를 갱신합니다.
function hud(dt) {
  const W = game.world;
  cam.getWorldDirection(dir);
  let b = null,
    bs = 0.0;
  for (const d of W.dinos) {
    tmp
      .copy(d.b.headWorld)
      .lerp(new V(d.x, d.b.y + d.H * 0.8, d.z), 0.5)
      .sub(cam.position);
    const D = tmp.length();
    if (D > 75) continue;
    // 두 방향의 내적(dot)이 1에 가까울수록 화면 한가운데에 있다는 뜻입니다.
    const c = tmp.normalize().dot(dir),
      lim = Math.cos(Math.atan2(d.H * 1.0, D) * 0.8 + 0.035);
    if (c > lim && c > bs) {
      bs = c;
      b = d;
    }
  }
  const n = b?.sd.name;
  if (n != focus?.n) {
    focus = n ? { n, d: b } : null;
    ft = 0;
  }
  ft += dt;
  const el = $('#tag');
  // 0.45초 이상 바라보면 이름표를 띄우고 '발견'으로 기록합니다.
  if (focus && ft > 0.45) {
    const s = SPECIES[focus.n];
    if (el.dataset.n != focus.n) {
      el.dataset.n = focus.n;
      el.innerHTML = `<b>${s.ko}</b><i>${s.sci}</i><p>${s.len} · ${s.diet}</p><p>${s.note}</p>`;
    }
    el.classList.add('show');
    if (!game.found.includes(focus.n)) {
      game.found.push(focus.n);
      try {
        localStorage.setItem('dino-found', JSON.stringify(game.found));
      } catch {}
      snd.chime();
      count();
    }
  } else el.classList.remove('show');
  // 포탈 신호: 바라보는 방향이 맞을수록(al), 거리가 가까울수록(D) 세집니다.
  const P = W.portal,
    dx = P.x - cam.position.x,
    dz = P.z - cam.position.z,
    D = Math.hypot(dx, dz),
    al = (dx * dir.x + dz * dir.z) / D / Math.max(0.2, Math.hypot(dir.x, dir.z)),
    sig = clamp((al * 0.5 + 0.5) ** 2 * (1 - D / 420) * 1.05 + smooth(40, 8, D) * 0.4, 0, 1);
  document.querySelectorAll('#sig span').forEach((e, i) => e.classList.toggle('on', sig > (i + 0.5) / 9));
  $('#sigT').textContent =
    D < 14
      ? '포탈이 바로 앞에 있어요'
      : sig > 0.72
        ? '이쪽이에요. 신호가 강해요'
        : sig > 0.4
          ? '신호가 잡혀요'
          : '신호가 약해요';
  if (snd.amb) {
    snd.listener(cam.position, dir);
    const p = snd.portal;
    p.positionX.value = P.x;
    p.positionY.value = P.y + 1.7;
    p.positionZ.value = P.z;
    let w = 0;
    for (const [a, b] of [
      // 내 주변 다섯 곳 중 물인 곳의 수로 물소리 크기를 정합니다.
      [0, 0],
      [9, 0],
      [-9, 0],
      [0, 9],
      [0, -9],
    ])
      if (W.T.h(cam.position.x + a, cam.position.z + b) < 0) w += 0.2;
    snd.water(w);
  }
  // 포탈 통과
  if (D < 1.25 && !game.leaving) leave();
}
function count() {
  const l = game.world.era.dinos.map((d) => d[0]);
  $('#cnt').textContent = `발견 ${l.filter((n) => game.found.includes(n)).length} / ${l.length}`;
}

// ── 전환 ──
// 한 번 만든 세계는 worlds에 보관해 다시 쓰고, get.lock으로 한 번에 하나씩만 만듭니다.
const worlds = {};
const get = (e) => {
  if (!worlds[e.id]) {
    const before = get.lock,
      w = (worlds[e.id] = (async () => {
        await before;
        return new World(e).build();
      })());
    // 실패하면 보관함에서 지워, 다음에 누를 때 처음부터 다시 만들게 합니다.
    get.lock = w.catch(() => {
      delete worlds[e.id];
    });
  }
  return worlds[e.id];
};
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
// ms 동안 매 프레임 f(진행률 0~1)를 부르는 작은 애니메이션 도구
const anim = (ms, f) =>
  new Promise((res) => {
    const s = performance.now();
    const g = () => {
      const t = Math.min(1, (performance.now() - s) / ms);
      f(t);
      t < 1 ? requestAnimationFrame(g) : res();
    };
    g();
  });
// 카드 → 3D 세계
//   ① 카드 그림이 화면 전체로 커지고 ② 그동안 세계를 준비하고 ③ 그림을 투명하게 지우며 3D로 이어집니다.
// 카드 그림을 게임의 시작 위치에서 찍었기 때문에 자연스럽게 연결됩니다.
async function enter(i, card) {
  if (game.busy) return;
  game.busy = true;
  oops('');
  const e = ERAS[i];
  snd.start();
  lock();
  snd.whoosh(true);
  const im = $('#zoom'),
    rc = card.getBoundingClientRect();
  im.style.backgroundImage = `url(./cards/${e.id}.jpg)`;
  im.classList.add('show');
  document.body.classList.add('entering');
  // 여기서는 준비를 시작만 하고 기다리지 않습니다. 기다리는 곳은 아래의 await w 입니다.
  const w = get(e);
  w.catch(() => {}); // 실패는 아래의 await w 에서 처리합니다
  const loadT = setTimeout(() => $('#load').classList.add('show'), 900);
  await anim(720, (t) => {
    const k = ease(t),
      x = rc.left * (1 - k),
      y = rc.top * (1 - k);
    im.style.cssText += `;left:${x}px;top:${y}px;width:${lerp(rc.width, innerWidth, k)}px;height:${lerp(rc.height, innerHeight, k)}px;border-radius:${26 * (1 - k)}px;opacity:1`;
  });
  const W = await w.catch((err) => console.error(err));
  clearTimeout(loadT);
  $('#load').classList.remove('show');
  // 인터넷이 끊기는 등으로 세계를 만들지 못했으면, 카드 화면으로 되돌리고 알려 줍니다.
  if (!W) {
    document.exitPointerLock?.();
    im.classList.remove('show');
    document.body.classList.remove('entering');
    game.busy = false;
    oops('시대를 불러오지 못했어요. 인터넷 연결을 확인하고 카드를 다시 눌러 주세요.');
    return;
  }
  W.reset();
  game.world = W;
  Object.assign(W.player, { x: 0, z: 9, speed: 0 });
  Object.assign(game, {
    yaw: 0.09,
    pitch: 0.035,
    vx: 0,
    vz: 0,
    y: W.T.h(0, 9),
    air: false,
    shake: 0,
    leaving: false,
    paused: false,
  });
  const U = post.U;
  U.uExp.value = e.exposure;
  U.uGr.value.set(...e.grade);
  U.uSunC.value.setRGB(...e.sun.col);
  cam.position.set(0, game.y + 1.68, 9);
  W.flora.update(cam.position, true);
  document.body.style.setProperty('--ac', e.accent);
  count();
  $('#home').classList.add('off');
  game.on = true;
  acc = -2500;
  nf = 0;
  snd.enter(e.id);
  $('#title').innerHTML = `<small>${e.mya}</small><h2>${e.ko}</h2>`;
  anim(420, (t) => (im.style.opacity = 1 - t)).then(() => im.classList.remove('show'));
  await anim(1250, (t) => {
    const k = Math.pow(1 - t, 2.4);
    U.uWarp.value = k;
    U.uFade.value = Math.max(0, 0.55 - t * 3.2);
    game.fovK = k * 46;
  });
  U.uWarp.value = U.uFade.value = 0;
  game.fovK = 0;
  $('#hud').classList.add('show');
  $('#title').classList.add('show');
  setTimeout(() => $('#title').classList.remove('show'), 4200);
  const helps = document.querySelectorAll('#help, #helpT');
  setTimeout(() => helps.forEach((h) => h.classList.add('gone')), 12000);
  helps.forEach((h) => h.classList.remove('gone'));
  game.busy = false;
}
// 포탈 통과 → 화면이 빨려 들어가듯 휘고, 번쩍인 뒤 홈으로 돌아갑니다.
async function leave() {
  game.leaving = true;
  game.busy = true;
  snd.whoosh(false);
  snd.leave();
  $('#hud').classList.remove('show');
  const U = post.U;
  await anim(900, (t) => {
    U.uWarp.value = t;
    U.uFade.value = Math.pow(t, 3);
    game.fovK = t * 50;
  });
  document.exitPointerLock?.();
  game.hadLock = false;
  $('#flash').classList.add('show');
  $('#home').classList.remove('off');
  document.body.classList.remove('entering');
  drawCards();
  await new Promise((r) => setTimeout(r, 60));
  game.on = false;
  U.uWarp.value = U.uFade.value = 0;
  game.fovK = 0;
  $('#flash').classList.remove('show');
  game.busy = false;
}

// ── 홈: 시대 카드 ──
// cur = 선택한 카드 번호, pos = 카드의 현재 위치(소수). pos가 cur를 부드럽게 따라갑니다.
let cur = 1,
  pos = 1,
  dragX = null;
const deck = $('#deck');
deck.innerHTML = ERAS.map(
  (e, i) =>
    `<button class="card" data-i="${i}" style="--c:${e.accent}" aria-label="${e.ko}로 들어가기"><span class="img" style="background-image:url(./cards/${e.id}.jpg)"></span><span class="sh"></span><span class="tx"><em>${e.mya}</em><strong>${e.ko}</strong><span class="tg">${e.tag}</span><span class="ds">${e.desc}</span><span class="ft"><u class="go">들어가기</u><u class="fd"></u></span></span></button>`,
).join('');
const cards = [...document.querySelectorAll('.card')];
// 카드마다 '공룡 2/3 발견' 글자를 새로 씁니다.
function drawCards() {
  cards.forEach((c, i) => {
    const l = ERAS[i].dinos.map((d) => d[0]);
    c.querySelector('.fd').textContent =
      `공룡 ${l.filter((n) => game.found.includes(n)).length}/${l.length} 발견`;
  });
}
drawCards();
// 아래쪽 연대표: 각 시대의 [시작, 끝](백만 년 전). 막대 길이가 실제 기간에 비례합니다.
const MA = [
  [252, 201],
  [201, 145],
  [145, 66],
];
$('#line').innerHTML =
  MA.map(
    ([a, b], i) => `<button data-i="${i}" style="flex:${a - b}"><span>${ERAS[i].ko}</span></button>`,
  ).join('') + '<i id="mark"></i>';
document.querySelectorAll('#line button').forEach((b) => (b.onclick = () => go(+b.dataset.i)));
// i번 카드로 이동합니다. 0.65초 머무르면 그 시대를 미리 만들어 두어 입장이 빨라집니다.
function go(i) {
  i = clamp(i, 0, 2);
  if (i != cur) snd.tick();
  cur = i;
  const e = ERAS[i];
  $('#bg').style.backgroundImage = `url(./cards/${e.id}.jpg)`;
  document.body.style.setProperty('--ac', e.accent);
  cards.forEach((c, k) => c.classList.toggle('on', k == i));
  document.querySelectorAll('#line button').forEach((c, k) => c.classList.toggle('on', k == i));
  $('#prev').disabled = i == 0;
  $('#next').disabled = i == 2;
  clearTimeout(go.t);
  if (!Q.has('nopre')) go.t = setTimeout(() => get(ERAS[cur]).catch(() => {}), 650);
}
let moved = 0,
  vel = 0,
  mx = 0,
  my = 0;
const home = $('#home');
// 드래그로 넘기기: 누른 곳(dragX)에서 움직인 거리만큼 카드를 밀고, 놓으면 가까운 카드로 붙습니다.
home.addEventListener('pointerdown', (e) => {
  dragX = e.clientX;
  moved = 0;
  dragP = pos;
});
let dragP = 1;
addEventListener('pointermove', (e) => {
  mx = e.clientX / innerWidth - 0.5;
  my = e.clientY / innerHeight - 0.5;
  if (dragX != null && !game.on) {
    const d = e.clientX - dragX;
    moved = Math.max(moved, Math.abs(d));
    pos = clamp(dragP - d / Math.min(520, innerWidth * 0.8), -0.25, 2.25);
  }
});
addEventListener('pointerup', () => {
  if (dragX != null) {
    dragX = null;
    if (moved > 8) {
      let n = Math.round(pos);
      if (n == cur && Math.abs(pos - cur) > 0.12) n = cur + Math.sign(pos - cur);
      go(n);
    }
  }
});
let wl = 0;
home.addEventListener(
  'wheel',
  (e) => {
    const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY,
      t = performance.now();
    if (Math.abs(d) > 14 && t - wl > 420) {
      wl = t;
      go(cur + Math.sign(d));
    }
  },
  { passive: true },
);
cards.forEach((c, i) =>
  c.addEventListener('click', () => {
    // 8px 넘게 끌었다면 클릭이 아니라 드래그로 봅니다.
    if (moved > 8) return;
    i == cur ? enter(i, c) : go(i);
  }),
);
$('#prev').onclick = () => go(cur - 1);
$('#next').onclick = () => go(cur + 1);
addEventListener('keydown', (e) => {
  if (game.on || game.busy) return;
  if (e.code == 'ArrowLeft') go(cur - 1);
  if (e.code == 'ArrowRight') go(cur + 1);
  if (e.code == 'Enter' && !document.activeElement?.closest?.('button')) enter(cur, cards[cur]);
});
// 홈 화면의 매 프레임: 가운데에서 멀수록 카드를 뒤로 보내고, 돌리고, 어둡게 합니다.
function homeStep(dt) {
  if (dragX == null) pos = damp(pos, cur, 9, dt);
  const w = Math.min(innerWidth * 0.8, 430);
  cards.forEach((c, i) => {
    const o = i - pos,
      a = Math.abs(o);
    c.style.transform = `translate(-50%,-50%) translateX(${o * w * 0.93}px) translateZ(${-a * 230}px) rotateY(${clamp(-o * 34, -46, 46) + (a < 0.5 ? mx * 7 : 0)}deg) rotateX(${a < 0.5 ? -my * 5 : 0}deg)`;
    c.style.zIndex = 10 - Math.round(a * 3);
    c.style.filter = `brightness(${1 - Math.min(a, 1.5) * 0.42}) saturate(${1 - Math.min(a, 1) * 0.35})`;
    const im = c.firstElementChild;
    im.style.transform = `scale(1.14) translate(${-o * 26 - mx * 16}px,${-my * 12}px)`;
  });
  const [a, b] = [Math.floor(clamp(pos, 0, 1.999)), clamp(pos, 0, 2) % 1];
  const m = (k) => {
    const [s, e] = MA[k];
    return ((252 - (s + e) / 2) / 186) * 100;
  };
  $('#mark').style.left = lerp(m(a), m(Math.min(2, a + 1)), pos >= 2 ? 1 : b) + '%';
}

// 화질 자동 조절: 낮춰도 빨라지지 않으면(브라우저 자체 제한) 원래 화질로 되돌린다
let tried = null;
// f = 최근 평균 fps. 42보다 낮으면 해상도를 줄이고, 70보다 높으면 다시 올립니다.
function adapt(f) {
  const set = (v) => {
    q = v;
    resize();
  };
  if (tried) {
    const t = tried;
    tried = null;
    if (f < t.f * 1.12) {
      set(t.q);
      auto = false;
      setTimeout(() => (auto = true), 20000);
      return;
    }
  }
  if (f < 12) return;
  if (f < 42 && q > 0.55) {
    tried = { f, q };
    set(Math.max(0.55, q * 0.84));
  } else if (f > 70 && q < 1) set(Math.min(1, q * 1.12));
}
// ── 루프 ──
let last = performance.now(),
  acc = 0,
  nf = 0;
const stat = { fps: 0 };
// 게임 루프. 브라우저가 화면을 새로 그릴 때마다(보통 1초에 60번 이상) 불립니다.
//   시간 계산 → 플레이어 이동 → 세계 진행 → HUD → 그리기
function tick(now) {
  requestAnimationFrame(tick);
  // dt를 곱해 움직이면 컴퓨터가 빠르든 느리든 같은 속도로 걷습니다.
  // 한 번에 0.05초까지만 진행해, 잠깐 멈췄다 와도 순간이동하지 않습니다.
  const dt = Math.min(0.05, (now - last) / 1000);
  const raw = now - last;
  last = now;
  if (game.on && game.world && !game.hold) {
    if (!game.paused) {
      playerStep(dt);
      game.world.update(dt);
      if (!game.leaving) hud(dt);
    }
    r.info.reset();
    post.render(game.world, cam);
    acc += raw;
    nf++;
    if (acc < 0) nf = 0;
    if (acc > 1500) {
      stat.fps = (nf / acc) * 1000;
      stat.tri = r.info.render.triangles;
      stat.calls = r.info.render.calls;
      acc = nf = 0;
      if (auto && !document.hidden && !game.paused) adapt(stat.fps);
    }
  }
  if (!game.on || game.busy) homeStep(dt);
}
// 공부/디버그용: 브라우저 콘솔에서 game, stat, cam 등을 바로 만져 볼 수 있습니다.
Object.assign(window, {
  game,
  worlds,
  cam,
  stat,
  ERAS,
  enter,
  go,
  post,
  cards,
  THREE_: THREE,
  get,
  setQ: (v) => {
    auto = false;
    q = v;
    resize();
  },
});
// 카드 이미지 촬영 모드(개발용): ?shot=jurassic
if (Q.has('shot')) {
  (async () => {
    for (const id of Q.get('shot').split(',')) {
      const e = ERAS.find((x) => x.id == id),
        W = await get(e);
      game.world = W;
      const w = 1680,
        h = 1050;
      r.setSize(w, h, false);
      cam.aspect = w / h;
      post.size(w, h);
      cam.fov = 68;
      cam.updateProjectionMatrix();
      const U = post.U;
      U.uExp.value = e.exposure;
      U.uGr.value.set(...e.grade);
      U.uSunC.value.setRGB(...e.sun.col);
      cam.position.set(0, W.T.h(0, 9) + 1.68, 9);
      cam.rotation.set(0.035, 0.09, 0, 'YXZ');
      cam.updateMatrixWorld();
      W.player.eye.copy(cam.position);
      W.calm = true;
      W.flora.update(cam.position, true);
      for (let i = 0; i < 40; i++) W.update(0.033);
      post.render(W, cam);
      const b = await new Promise((q) => canvas.toBlob(q, 'image/jpeg', 0.9));
      await fetch('/__shot?n=' + id, { method: 'POST', body: b });
    }
    document.title = 'SHOT DONE';
    $('#home').classList.add('off');
  })();
} else {
  go(1);
  requestAnimationFrame(tick);
}
