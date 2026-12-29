// ============================================================
// bake.mjs: 공룡 3D 모델을 만드는 공장. 게임 중에는 실행되지 않습니다.
// 설계도(species.mjs)를 읽어 public/dinos/*.bin 파일을 만들어요.
//   전부 만들기:   npm run bake
//   하나만 만들기: npm run bake -- trex
//
// 순서
//   1. makeSDF       찰흙 빚기: 공·관 모양을 부드럽게 이어 붙인 수식을 만듭니다
//   2. mesh          그 수식의 표면을 삼각형으로 바꿉니다
//   3. skinAndPaint  각 점이 어느 뼈를 따라갈지 정하고 색을 칠합니다
//   4. extras        이빨, 발톱, 뿔, 골판, 깃털을 붙입니다
//   5. write         파일로 저장합니다
// ============================================================
import fs from 'fs';
import { SPECIES, buildRig } from '../src/species.mjs';
const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x),
  mix = (a, b, t) => a + (b - a) * t,
  ss = (a, b, x) => {
    x = clamp((x - a) / (b - a));
    return x * x * (3 - 2 * x);
  };
const mix3 = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
// smin = 두 모양을 찰흙처럼 매끄럽게 이어 붙이기, smax = 매끄럽게 깎기
const smin = (a, b, k) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};
const smax = (a, b, k) => -smin(-a, -b, k);
const hash = (x, y, z) => {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
// 3차원 노이즈(무늬와 울퉁불퉁함의 재료)
function noise(x, y, z) {
  const X = Math.floor(x),
    Y = Math.floor(y),
    Z = Math.floor(z);
  x -= X;
  y -= Y;
  z -= Z;
  const u = x * x * (3 - 2 * x),
    v = y * y * (3 - 2 * y),
    w = z * z * (3 - 2 * z);
  const f = (a, b, c) => hash(X + a, Y + b, Z + c);
  return mix(
    mix(mix(f(0, 0, 0), f(1, 0, 0), u), mix(f(0, 1, 0), f(1, 1, 0), u), v),
    mix(mix(f(0, 0, 1), f(1, 0, 1), u), mix(f(0, 1, 1), f(1, 1, 1), u), v),
    w,
  );
}
const fbm = (x, y, z, o = 4) => {
  let a = 0.5,
    s = 0;
  for (let i = 0; i < o; i++) {
    s += a * noise(x, y, z);
    x = x * 2.03 + 7.1;
    y = y * 2.03 + 3.3;
    z = z * 2.03 + 5.7;
    a *= 0.5;
  }
  return s / (1 - Math.pow(0.5, o));
};
let seed = 7;
const rnd = () => {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
};
const len = (a, b, c) => Math.sqrt(a * a + b * b + c * c),
  sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  add = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s],
  norm = (a) => {
    const l = len(...a) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  },
  cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

// SDF 기본 모양: 점 (x, y, z)에서 표면까지의 거리를 돌려줍니다. 안쪽이면 음수예요.
// roundCone = 양끝 굵기가 다른 막대(팔다리), ellip = 타원체
function roundCone(x, y, z, a, b, r1, r2) {
  const bx = b[0] - a[0],
    by = b[1] - a[1],
    bz = b[2] - a[2],
    l2 = bx * bx + by * by + bz * bz,
    px = x - a[0],
    py = y - a[1],
    pz = z - a[2];
  const t = clamp((px * bx + py * by + pz * bz) / l2),
    dx = px - bx * t,
    dy = py - by * t,
    dz = pz - bz * t;
  return Math.sqrt(dx * dx + dy * dy + dz * dz) - mix(r1, r2, t);
}
const ellip = (x, y, z, c, r) => {
  x -= c[0];
  y -= c[1];
  z -= c[2];
  const a = len(x / r[0], y / r[1], z / r[2]),
    b = len(x / r[0] / r[0], y / r[1] / r[1], z / r[2] / r[2]);
  return b < 1e-9 ? -Math.min(...r) : (a * (a - 1)) / b;
};
// 단면이 변하는 관(loft): sam=[z,y,rx,ry,...]
const LO = { d: 0, i: 0, t: 0, v: 0 };
function loft(x, y, z, sam, ridge = 0) {
  let bi = 0,
    bt = 0,
    bd = 1e9;
  for (let i = 0; i < sam.length - 1; i++) {
    const A = sam[i],
      B = sam[i + 1],
      bz = B[0] - A[0],
      by = B[1] - A[1],
      pz = z - A[0],
      py = y - A[1];
    const t = clamp((pz * bz + py * by) / (bz * bz + by * by)),
      ez = pz - bz * t,
      ey = py - by * t,
      d = ez * ez + ey * ey;
    if (d < bd) {
      bd = d;
      bi = i;
      bt = t;
    }
  }
  const A = sam[bi],
    B = sam[bi + 1];
  let tz = B[0] - A[0],
    ty = B[1] - A[1];
  const l = Math.hypot(tz, ty);
  tz /= l;
  ty /= l;
  const cz = mix(A[0], B[0], bt),
    cy = mix(A[1], B[1], bt);
  let rx = mix(A[2], B[2], bt);
  const ry = mix(A[3], B[3], bt);
  const v = (y - cy) * tz - (z - cz) * ty,
    w = (z - cz) * tz + (y - cy) * ty,
    vn = v / ry;
  if (ridge) rx *= 1 - ridge * clamp(vn, 0, 1.2) * 0.5;
  const k0 = Math.hypot(x / rx, v / ry),
    k1 = Math.hypot(x / rx / rx, v / ry / ry);
  let d = k1 < 1e-9 ? -Math.min(rx, ry) : (k0 * (k0 - 1)) / k1;
  if ((bi == 0 && bt == 0) || (bi == sam.length - 2 && bt == 1))
    d = Math.sqrt(Math.max(d, 0) ** 2 + w * w) + Math.min(d, 0);
  LO.i = bi;
  LO.t = bt;
  LO.v = vn;
  LO.d = d;
  return d;
}

// 종별 무늬: 피부의 위치를 받아 색 [빨강, 초록, 파랑]을 돌려줍니다.
const PAT = {
  trex: (p, q) => {
    let c = mix3([0.33, 0.25, 0.17], [0.17, 0.12, 0.085], ss(0.1, 0.75, q.v + q.n * 0.7 - 0.25));
    c = mix3(
      c,
      [0.1, 0.07, 0.05],
      ss(0.5, 0.66, fbm(p[2] * 2.6 + q.n * 2, p[1] * 0.6, 3, 3) + (q.f - 0.5) * 0.5) *
        ss(-0.35, 0.4, q.v) *
        0.65,
    );
    c = mix3(c, [0.56, 0.46, 0.35], ss(-0.1, -0.85, q.v));
    if (q.head) c = mix3(c, [0.25, 0.13, 0.08], ss(0.02, 0.2, q.hy) * 0.55);
    return c;
  },
  allo: (p, q) => {
    let c = mix3([0.43, 0.33, 0.19], [0.24, 0.19, 0.11], ss(-0.2, 0.8, q.v));
    const st = Math.sin(p[2] * 11 + q.n * 7 + q.v * 1.6);
    c = mix3(c, [0.075, 0.065, 0.05], ss(0.3, 0.75, st + (q.f - 0.5) * 2.2) * ss(-0.45, 0.35, q.v) * 0.72);
    c = mix3(c, [0.62, 0.53, 0.39], ss(-0.2, -0.85, q.v));
    if (q.head) c = mix3(c, [0.36, 0.17, 0.09], ss(0.08, 0.2, q.hy) * 0.55);
    return c;
  },
  coelo: (p, q) => {
    let c = mix3([0.46, 0.33, 0.18], [0.27, 0.17, 0.09], ss(-0.2, 0.7, q.v));
    const sp = ss(0.55, 0.68, fbm(p[0] * 16, p[1] * 16, p[2] * 9, 2));
    c = mix3(c, [0.1, 0.07, 0.05], sp * ss(-0.2, 0.3, q.v) * 0.8);
    const ring = ss(0.2, 0.7, Math.sin(q.s * 46));
    if (q.tail) c = mix3(c, [0.12, 0.08, 0.05], ring * 0.8 * ss(0.55, 0.3, q.s));
    c = mix3(c, [0.7, 0.6, 0.44], ss(-0.1, -0.8, q.v));
    return c;
  },
  plateo: (p, q) => {
    let c = mix3([0.42, 0.36, 0.22], [0.25, 0.24, 0.14], ss(-0.1, 0.8, q.v));
    c = mix3(
      c,
      [0.27, 0.18, 0.1],
      ss(0.46, 0.66, fbm(p[0] * 3, p[1] * 2.4, p[2] * 5, 3) + (q.f - 0.5) * 0.6) * ss(-0.3, 0.3, q.v) * 0.7,
    );
    c = mix3(c, [0.6, 0.52, 0.38], ss(-0.15, -0.85, q.v));
    return c;
  },
  raptor: (p, q) => {
    let c = mix3([0.42, 0.27, 0.15], [0.23, 0.13, 0.07], ss(-0.2, 0.7, q.v));
    c = mix3(c, [0.82, 0.74, 0.6], ss(-0.1, -0.75, q.v));
    const b = ss(0.1, 0.6, Math.sin(q.s * 58));
    if (q.tail) c = mix3(c, [0.08, 0.06, 0.05], b * 0.85);
    if (q.head) c = mix3(c, [0.36, 0.3, 0.25], 0.7);
    return c;
  },
  brachio: (p, q) => {
    let c = mix3([0.36, 0.35, 0.3], [0.24, 0.255, 0.23], ss(-0.2, 0.8, q.v));
    c = mix3(c, [0.17, 0.17, 0.15], ss(0.48, 0.7, fbm(p[0] * 0.9, p[1] * 0.9, p[2] * 0.7, 4)) * 0.7);
    c = mix3(c, [0.54, 0.5, 0.42], ss(-0.1, -0.9, q.v) * 0.8);
    if (q.neck) {
      const st = ss(0.3, 0.8, Math.sin(q.s * 110 + q.n * 5));
      c = mix3(c, [0.4, 0.29, 0.19], st * 0.16);
    }
    return c;
  },
  stego: (p, q) => {
    let c = mix3([0.33, 0.31, 0.17], [0.19, 0.2, 0.11], ss(-0.2, 0.7, q.v));
    c = mix3(
      c,
      [0.37, 0.29, 0.15],
      ss(0.46, 0.7, fbm(p[0] * 3.2, p[1] * 3.2, p[2] * 3.2, 3) + (q.f - 0.5) * 0.6) * 0.5,
    );
    c = mix3(c, [0.55, 0.48, 0.32], ss(-0.15, -0.85, q.v));
    return c;
  },
  trike: (p, q) => {
    let c = mix3([0.44, 0.38, 0.3], [0.29, 0.26, 0.21], ss(-0.2, 0.8, q.v));
    c = mix3(
      c,
      [0.17, 0.14, 0.11],
      ss(0.46, 0.7, fbm(p[0] * 2.2, p[1] * 2.2, p[2] * 1.8, 4) + (q.f - 0.5) * 0.6) *
        ss(-0.5, 0.4, q.v) *
        0.6,
    );
    c = mix3(c, [0.52, 0.45, 0.35], ss(-0.15, -0.85, q.v));
    return c;
  },
};

// 1단계: 몸통, 머리, 팔다리, 근육을 하나의 거리 함수로 합칩니다.
function makeSDF(sp, rig) {
  const H = sp.H,
    h = sp.head,
    L = sp.headL,
    hb = rig.bones[rig.head].head,
    coarse = rig.sam.filter((_, i) => i % 3 == 0);
  const up = dense(h.upper),
    lo = dense(h.lower);
  function dense(P) {
    const o = [];
    for (let i = 0; i <= 24; i++) {
      const u = (i / 24) * (P.length - 1),
        k = Math.min(P.length - 2, u | 0),
        t = u - k;
      const A = P[Math.max(0, k - 1)],
        B = P[k],
        C = P[k + 1],
        D = P[Math.min(P.length - 1, k + 2)];
      o.push(
        [0, 1, 2, 3].map(
          (j) =>
            0.5 *
            (2 * B[j] +
              (-A[j] + C[j]) * t +
              (2 * A[j] - 5 * B[j] + 4 * C[j] - D[j]) * t * t +
              (-A[j] + 3 * B[j] - 3 * C[j] + D[j]) * t * t * t),
        ),
      );
    }
    return o;
  }
  const parts = []; // 팔다리
  for (const l of rig.limbs.filter((l) => l.side > 0)) {
    const j = l.j,
      r = l.r,
      t0 = l.toe,
      cs = [];
    const th = [mix(j[0][0], j[1][0], 0.1), j[0][1] - (l.arm ? 0 : r[0] * 0.12), j[0][2]];
    cs.push([th, j[1], r[0] * (l.arm ? 1 : 0.84), r[1] * (l.arm ? 1 : 0.86), 0]);
    const calf = add(mix3(j[1], j[2], 0.3), [0, 0, -(l.shinBulge || 0) * 0.28 * l.pole]);
    // 근육 덩어리를 따로 빚어 사이에 골이 생기게 합니다(5번 = 좁게 이어 붙이기)
    if (!l.arm || r[0] > 0.1 * H) {
      const z = (p, dz, dy = 0, dx = 0) => [p[0] + dx, p[1] + dy, p[2] + dz],
        R0 = r[0],
        R1 = r[1];
      if (l.hind) {
        // 허벅지 앞(대퇴사두근), 뒤(햄스트링), 무릎뼈
        cs.push([z(th, R0 * 0.42, R0 * 0.1, R0 * 0.12), z(j[1], R1 * 0.28), R0 * 0.62, R1 * 0.72, 5]);
        cs.push([
          z(th, -R0 * 0.55, -R0 * 0.05, R0 * 0.08),
          z(calf, -R1 * 0.3, R1 * 0.4),
          R0 * 0.56,
          R1 * 0.42,
          5,
        ]);
        cs.push([z(j[1], R1 * 0.5, R1 * 0.15), z(j[1], R1 * 0.45, -R1 * 0.4), R1 * 0.5, R1 * 0.36, 5]);
      } else {
        // 어깨(삼각근), 팔꿈치 뒤(상완삼두근)
        cs.push([
          z(th, R0 * 0.3, R0 * 0.35, R0 * 0.1),
          z(mix3(j[0], j[1], 0.7), R1 * 0.4, 0, R1 * 0.2),
          R0 * 0.6,
          R1 * 0.55,
          5,
        ]);
        cs.push([z(th, -R0 * 0.5, 0, R0 * 0.05), z(j[1], -R1 * 0.35, R1 * 0.2), R0 * 0.58, R1 * 0.66, 5]);
      }
      // 아킬레스건: 종아리에서 발뒤꿈치로 이어지는 힘줄
      if (l.shinBulge)
        cs.push([
          z(calf, -l.shinBulge * 0.4 * l.pole),
          z(j[2], -r[2] * 0.62 * l.pole, r[2] * 0.2),
          l.shinBulge * 0.5,
          r[2] * 0.42,
          5,
        ]);
      // 발등의 힘줄 두 줄
      if (!t0.column)
        for (const q of [-1, 1])
          cs.push([
            z(j[2], r[2] * 0.35, 0, q * r[2] * 0.4),
            z(j[3], r[3] * 0.55, r[3] * 0.3, q * r[3] * 0.75),
            r[2] * 0.5,
            r[3] * 0.45,
            5,
          ]);
    }
    if (l.shinBulge) cs.push([j[1], calf, r[1] * 0.86, l.shinBulge, 1], [calf, j[2], l.shinBulge, r[2], 1]);
    else cs.push([j[1], j[2], r[1] * 0.9, r[2], 1]);
    cs.push([j[2], j[3], r[2], r[3], 2]);
    const t = l.toe,
      toes = [];
    if (t.column) {
      cs.push([
        add(j[3], [0, 0.0, 0.0]),
        [j[3][0], t.column * 0.28, j[3][2] + t.column * 0.12],
        r[3],
        t.column * 0.86,
        3,
      ]);
      for (let i = 0; i < t.nails; i++) {
        const a = (i - (t.nails - 1) / 2) * 0.55;
        const d = [Math.sin(a), 0, Math.cos(a)];
        toes.push({
          nail: true,
          p: add([j[3][0], t.column * 0.17, j[3][2] + t.column * 0.1], d, t.column * 0.88),
          d,
          r: t.column * 0.21,
        });
      }
    } else
      for (let i = 0; i < t.n; i++) {
        const a = t.n == 1 ? 0 : (i - (t.n - 1) / 2) * t.spread * (t.hand ? 0.7 : 1),
          len_ = t.len * (i == (t.n - 1) / 2 ? 1 : 0.82);
        const dn = t.hand ? norm(sub(j[3], j[2])) : [0, 0, 1],
          d = norm(add(t.hand ? dn : [0, 0, 1], [1, 0, 0], Math.tan(a)));
        const b0 = j[3],
          m = add(add(b0, d, len_ * 0.55), t.hand ? [0, 0, 0] : [0, t.r * 0.15 - b0[1] * 0.32, 0]),
          e = add(b0, d, len_);
        if (!t.hand) e[1] = t.r * 0.8;
        cs.push([b0, m, r[3] * 0.72, t.r * 1.12, 3], [m, e, t.r * 1.12, t.r * 0.74, 3]);
        if (!t.hand) {
          cs.push([m, add(m, [0, 0.001, 0]), t.r * 1.25, t.r * 1.25, 3]);
        }
        // 발가락 마디의 볼록한 살
        if (!t.hand)
          for (const q of [0.45, 0.72, 0.95])
            cs.push(
              [add(b0, d, len_ * q), add(b0, d, len_ * q + 0.001), t.r * (1.2 - q * 0.25), t.r, 3].map(
                (v, i) => (i < 2 ? [v[0], t.r * 0.95, v[2]] : v),
              ),
            );
        toes.push({ p: e, d, r: t.r * 0.74, claw: t.claw, hand: t.hand });
      }
    if (t.sickle)
      toes.push({
        p: add(j[3], [-r[3] * 0.8, r[3] * 0.9, r[3] * 0.8]),
        d: norm([-0.1, 0.55, 1]),
        r: t.r * 0.8,
        claw: t.sickle,
        sickle: true,
      });
    if (!t.column && !t.hand)
      cs.push([j[3], add(j[3], [0, -j[3][1] * 0.4, -t.len * 0.16]), r[3] * 0.9, r[3] * 0.7, 3]);
    parts.push({ l, cs, toes });
  }
  // 피부 아래 뼈와 근육의 흔적: 몸 표면을 따라 [위치, 각도] 점들을 잇는 두둑을 만듭니다.
  // 각도 0 = 옆구리, +1.57 = 등, -1.57 = 배. kr = 두둑의 굵기, kp = 튀어나온 정도(몸통 두께에 대한 비율)
  const marks = [];
  const surf = (q, ang, kr, kp) => {
    let i = 0;
    while (i < rig.sam.length - 2 && rig.sam[i + 1][5] < q) i++;
    const a = rig.sam[i],
      b = rig.sam[i + 1],
      t = clamp((q - a[5]) / (b[5] - a[5])),
      T = norm([0, b[1] - a[1], b[0] - a[0]]),
      ry = mix(a[3], b[3], t),
      sn = Math.sin(ang),
      rx = mix(a[2], b[2], t) * (1 - 0.25 * clamp(sn)),
      r = ry * kr,
      ins = r - ry * kp;
    return [
      [
        Math.max(0, (rx - ins) * Math.cos(ang)),
        mix(a[1], b[1], t) + T[2] * (ry - ins) * sn,
        mix(a[0], b[0], t) - T[1] * (ry - ins) * sn,
      ],
      r,
    ];
  };
  const mark = (pts, kr, kp, k = 0.35) => {
    // 점 사이를 잘게 나눠 굽은 몸을 따라가게 합니다
    const P = [];
    pts.forEach(([q, a, m = 1], i) => {
      const [q1, a1, m1 = 1] = pts[Math.min(i + 1, pts.length - 1)],
        n = i == pts.length - 1 ? 1 : 5;
      for (let t = 0; t < n; t++)
        P.push(surf(mix(q, q1, t / n), mix(a, a1, t / n), kr * mix(m, m1, t / n), kp));
    });
    for (let i = 0; i < P.length - 1; i++)
      marks.push([P[i][0], P[i + 1][0], P[i][1], P[i + 1][1], Math.min(P[i][1], P[i + 1][1]) * k]);
  };
  const bo = (t) => mix(rig.sh, rig.sc, t),
    ne = (t) => mix(rig.sc, rig.se, t),
    ta = (t) => mix(rig.sh, 0, t);
  mark(
    [
      [bo(1.0), -0.15],
      [bo(0.78), 0.45],
      [bo(0.52), 0.95, 0.8],
    ],
    0.2,
    0.05,
  ); // 어깨뼈(견갑골)
  mark(
    [
      [bo(1.02), -0.2],
      [bo(0.98), -0.9],
    ],
    0.26,
    0.04,
  ); // 가슴 근육
  mark(
    [
      [ta(0.07), 0.72],
      [bo(0.12), 0.85],
      [bo(0.34), 0.8, 0.7],
    ],
    0.2,
    0.05,
  ); // 골반(장골)
  mark(
    [
      [ta(0.02), -0.4],
      [ta(0.25), -0.4, 0.9],
      [ta(0.55), -0.3, 0.7],
    ],
    0.5,
    0.055,
  ); // 꼬리 아래 근육
  mark(
    [
      [bo(0.1), 0.75],
      [ta(0.3), 0.7],
      [ta(0.75), 0.6, 0.9],
    ],
    0.42,
    0.045,
  ); // 꼬리 위 근육
  mark(
    [
      [bo(0.95), 0.95],
      [ne(0.35), 0.75],
      [ne(0.92), 0.6],
    ],
    0.42,
    0.05,
  ); // 목덜미 근육
  mark(
    [
      [bo(0.98), -0.45],
      [ne(0.3), -0.25],
      [ne(0.95), 0.0],
    ],
    0.36,
    0.055,
  ); // 목 옆 근육
  mark(
    [
      [ne(0.05), -1.35],
      [ne(0.5), -1.4],
      [ne(0.95), -1.3],
    ],
    0.36,
    0.05,
  ); // 숨통
  mark(
    [
      [ta(0.7), 1.5],
      [bo(0.4), 1.5],
      [ne(0.1), 1.5],
      [ne(0.6), 1.5],
    ],
    0.14,
    0.035,
  ); // 등뼈 줄
  const info = {};
  const pw = (P) => {
    const T = [];
    for (let i = 0; i <= 60; i++) T.push(prf(P, i / 60));
    return (z) => T[(clamp(z) * 60) | 0];
  };
  const wU = pw(h.upper);
  function f(x, y, z, full) {
    const ax = Math.abs(x);
    let d = loft(x, y, z, full ? rig.sam : coarse, 0.5);
    const vn = LO.v,
      s = full ? mix(rig.sam[LO.i][5], rig.sam[LO.i + 1][5], LO.t) : 0;
    const dSp = d;
    if (full && Math.abs(dSp) < 0.12 * H)
      for (const m of marks)
        if (z > Math.min(m[0][2], m[1][2]) - m[2] * 1.6 && z < Math.max(m[0][2], m[1][2]) + m[2] * 1.6)
          d = smin(d, roundCone(ax, y, z, m[0], m[1], m[2], m[3]), m[4]);
    // 머리
    const Y = y - hb[1],
      Z = z - hb[2],
      qy = (Y * rig.hc + Z * rig.hs) / L,
      qz = (Z * rig.hc - Y * rig.hs) / L,
      qx = ax / L;
    let dh = 1e9,
      jawW = 0;
    if (qz > -0.9 && qz < 1.4 && qy < 1.3 && qy > -1 && qx < 1) {
      let u = loft(qx, qy, qz, up, 0.15),
        w = loft(qx, qy, qz, lo, 0);
      const gap = 0.0125,
        mo = ss(h.hinge - 0.06, h.hinge + 0.05, qz);
      const my = h.mouthY - 0.02 * Math.sin(clamp((qz - h.hinge) / (1 - h.hinge)) * Math.PI * 1.6);
      const e = h.eye;
      if (h.brow)
        u = smin(
          u,
          roundCone(
            qx,
            qy,
            qz,
            [e[0] * 0.86, e[1] + 0.045 + h.brow * 0.35, e[2] - 0.05],
            [e[0] * 0.78, e[1] + 0.04 + h.brow * 0.3, e[2] + 0.12],
            h.brow * 0.55 + 0.012,
            0.012,
          ),
          0.05,
        );
      {
        // 광대뼈, 턱 근육, 관자놀이
        const wx = wU(e[2] - 0.12);
        u = smin(
          u,
          roundCone(
            qx,
            qy,
            qz,
            [wU(e[2]) * 0.86, e[1] - 0.09, e[2] + 0.08],
            [wx * 0.88, h.mouthY + 0.05, h.hinge],
            0.03,
            0.045,
          ),
          0.045,
        );
        u = smin(u, ellip(qx, qy, qz, [wx * 0.8, -0.01, 0.07], [0.07, 0.11, 0.09]), 0.05);
        if (!h.frill)
          u = smax(u, -ellip(qx, qy, qz, [wx * 1.12, e[1] - 0.01, e[2] - 0.13], [0.05, 0.05, 0.05]), 0.05);
        // 콧등의 울퉁불퉁한 능선
        if (sp.carn)
          u = smin(
            u,
            roundCone(
              qx,
              qy,
              qz,
              [e[0] * 0.6, e[1] + 0.055, e[2] + 0.1],
              [wU(0.8) * 0.45, h.upper[5][1] + h.upper[5][3] * 0.84, 0.82],
              0.028,
              0.02,
            ),
            0.035,
          );
      }
      u = smax(
        u,
        -ellip(qx, qy, qz, [e[0] + 0.012, e[1], e[2]], [e[3] * 0.95, e[3] * 0.95, e[3] * 1.12]),
        0.02,
      );
      // 눈꺼풀 테두리
      u = smin(
        u,
        Math.hypot(Math.hypot(qy - e[1], qz - e[2]) - e[3] * 1.12, qx - e[0] - e[3] * 0.12) - e[3] * 0.27,
        e[3] * 0.4,
      );
      if (sp.carn)
        u = smax(u, -ellip(qx, qy, qz, [h.upper[3][2] * 1.18, 0.05, 0.5], [0.042, 0.06, 0.1]), 0.04);
      const nn = h.nostril;
      u = smax(u, -ellip(qx, qy, qz, [nn[0], nn[1], nn[2]], [nn[3], nn[3] * 0.8, nn[3] * 1.4]), 0.012);
      if (mo > 0) {
        // 입술: 위턱의 바깥 가장자리를 아래로 내려, 입을 다물면 이빨이 가려집니다
        const lip = (sp.carn ? 0.036 : 0.02) * ss(0.7, 0.9, qx / wU(qz)) * (h.beak ? 0 : 1);
        const cu = my + gap - lip - qy,
          cl = qy - (my - gap - lip);
        const inU = ellip(qx, qy, qz, [0, my, 0.55], [h.upper[4][2] * 0.68, 0.05, 0.42]),
          inL = ellip(qx, qy, qz, [0, my, 0.52], [h.lower[2][2] * 0.72, 0.045, 0.4]);
        const u2 = Math.max(u, cu, -inU),
          w2 = Math.max(w, cl, -inL);
        u = mix(u, u2, mo);
        w = mix(w, w2, mo);
      }
      jawW = qz > h.hinge ? (u < w ? 0 : 1) : ss(-0.05, 0.05, u - w) * ss(-0.02, h.hinge, qz);
      let hd = Math.min(u, w);
      if (qz < h.hinge + 0.12) hd = mix(smin(u, w, 0.08), hd, ss(h.hinge - 0.02, h.hinge + 0.12, qz));
      if (h.frill) {
        // 프릴: 휘어진 원판
        const cz = -0.22,
          cy = 0.36,
          a = 0.72,
          Z2 = qz - cz,
          Y2 = qy - cy,
          n = Z2 * Math.cos(a) + Y2 * Math.sin(a),
          t = -Z2 * Math.sin(a) + Y2 * Math.cos(a);
        const rr = Math.hypot(qx / 0.5, t / 0.47),
          th = Math.atan2(t, qx),
          edge = 1 + 0.045 * Math.pow(Math.abs(Math.cos(th * 7.5)), 0.7),
          cur = n + 0.32 * qx * qx + 0.08 * t * t - 0.05;
        const fr = Math.max((rr / edge - 1) * 0.42, Math.abs(cur) - mix(0.045, 0.026, clamp(rr)));
        u = 1;
        hd = smin(hd, fr - 0.008, 0.09);
        // 뿔 밑동
        hd = smin(hd, roundCone(qx, qy, qz, [0.13, 0.17, 0.26], [0.15, 0.29, 0.31], 0.075, 0.055), 0.05);
        hd = smin(hd, roundCone(qx, qy, qz, [0, 0.1, 0.72], [0, 0.17, 0.75], 0.05, 0.035), 0.05);
        hd = smin(hd, roundCone(qx, qy, qz, [0.22, -0.02, 0.18], [0.3, -0.1, 0.12], 0.06, 0.02), 0.06);
      }
      dh = hd * L;
    }
    const kH = Math.min(sp.spine.at(-1)[2], L * 0.15);
    d = smin(d, dh, kH);
    // 팔다리
    let bestL = null,
      dl = 1e9;
    for (const P of parts) {
      let e = 1e9,
        k = P.l.r[2] * 0.8;
      for (const c of P.cs)
        e = smin(
          e,
          roundCone(ax, y, z, c[0], c[1], c[2], c[3]),
          c[4] == 3 ? P.l.r[3] * 0.4 : c[4] == 5 ? k * 0.55 : k,
        );
      if (e < dl) {
        dl = e;
        bestL = P;
      }
      d = smin(d, e, P.l.arm ? P.l.r[0] * 0.6 : P.l.r[0] * 0.34);
    }
    if (full == 2) {
      info.s = s;
      info.v = vn;
      info.dSp = dSp;
      info.dh = dh;
      info.dl = dl;
      info.limb = bestL;
      info.q = [qx, qy, qz];
      info.jaw = jawW;
    }
    // 근육·주름
    if (full) {
      const m = clamp(d / (0.02 * H) + 1.5, 0, 1.5);
      if (m < 1.5) {
        const a = H * 0.012;
        d -= a * (fbm((ax * 3.2) / H, (y * 3.2) / H, (z * 3.2) / H, 3) - 0.5) * 1.6;
        if (s > rig.sc && dh > 0)
          d -=
            a *
            0.3 *
            Math.sin(((s - rig.sc) / H) * 55 + noise((ax * 9) / H, (y * 9) / H, (z * 9) / H) * 5) *
            ss(0.8, -0.3, vn) *
            ss(rig.sc + 0.22 * (rig.se - rig.sc), rig.sc + 0.5 * (rig.se - rig.sc), s);
        // 갈비뼈: 비스듬히 기운 두둑. 노이즈로 군데군데 흐리게 합니다
        if (s > rig.sh && s < rig.sc && dl > 0) {
          const u = (s - rig.sh) / (rig.sc - rig.sh),
            rb = Math.sin(u * 44 + vn * 2.6);
          d -=
            a *
            0.5 *
            rb *
            ss(0.3, 0.48, u) *
            ss(1, 0.85, u) *
            ss(-0.85, -0.3, vn) *
            ss(0.7, 0.25, vn) *
            ss(0.35, 0.6, noise((ax * 4) / H, (y * 4) / H, (z * 4) / H));
        }
        // 머리의 오돌토돌한 비늘 혹
        if (dh < 0.03 * L && qy > -0.02)
          d -= L * 0.007 * (noise(qx * 26, qy * 26, qz * 26) - 0.5) * ss(-0.02, 0.1, qy);
      }
    }
    return d;
  }
  return { f, info, parts };
}

// 2단계: 공간을 격자로 나눠 거리가 0인 곳(표면)에 점을 놓고 잇습니다(surface nets 방식).
// 머리 쪽 격자는 더 촘촘합니다. q가 크면 성긴 모델(멀리서 볼 때 사용)이 됩니다.
function mesh(sp, rig, sdf, q) {
  const H = sp.H,
    L = sp.headL,
    hb = rig.bones[rig.head].head;
  const c = (sp.feathers ? 0.0205 : sp.biped ? 0.0165 : 0.0185) * H * q,
    cf = Math.min((L / 82) * q, c);
  const wx = Math.max(sp.width * 1.7, L * 0.62),
    ymax = Math.max(...sp.spine.map((p) => p[1] + p[3]), hb[1] + L * (sp.head.frill ? 0.95 : 0.4)) + 0.1 * H;
  const zmin = sp.spine[0][0] - 0.1 * H,
    zmax = hb[2] + L * 1.12;
  const axis = (a, b, fine) => {
    const o = [a];
    while (o.at(-1) < b) {
      const x = o.at(-1);
      let w = 0;
      for (const [f0, f1] of fine)
        w = Math.max(w, Math.min(ss(f0 - 0.35 * L - 0.05, f0, x), ss(f1 + 0.35 * L + 0.05, f1, x)));
      o.push(x + mix(c, cf, w));
    }
    return o;
  };
  const fh = sp.head.frill ? 0.95 : 0.32;
  const X = axis(0, wx, [[0, L * 0.24]]);
  for (let i = X.length - 1; i > 0; i--) X.unshift(-X[X.length - 1 - (X.length - 1 - i)]);
  X.sort((a, b) => a - b);
  const Ys = axis(-0.06 * H, ymax, [
      [-0.06 * H, 0.07 * H],
      [hb[1] - L * 0.45, hb[1] + L * Math.min(fh, 0.4)],
    ]),
    Zs = axis(zmin, zmax, [[hb[2] - 0.1 * L, zmax]]);
  const nx = X.length,
    ny = Ys.length,
    nz = Zs.length,
    id = (i, j, k) => i + nx * (j + ny * k),
    D = new Float32Array(nx * ny * nz).fill(9);
  const B = 4;
  for (let k = 0; k < nz; k += B)
    for (let j = 0; j < ny; j += B)
      for (let i = 0; i < nx; i += B) {
        const ie = Math.min(i + B, nx),
          je = Math.min(j + B, ny),
          ke = Math.min(k + B, nz),
          cx = (X[i] + X[ie - 1]) / 2,
          cy = (Ys[j] + Ys[je - 1]) / 2,
          cz = (Zs[k] + Zs[ke - 1]) / 2,
          R = len(X[ie - 1] - cx, Ys[je - 1] - cy, Zs[ke - 1] - cz) + c;
        const d = sdf.f(cx, cy, cz, 0);
        if (Math.abs(d) > R * 2.0 + 0.03 * H) {
          for (let a = k; a < ke; a++)
            for (let b = j; b < je; b++) for (let e = i; e < ie; e++) D[id(e, b, a)] = d;
          continue;
        }
        for (let a = k; a < ke; a++)
          for (let b = j; b < je; b++)
            for (let e = i; e < ie; e++) D[id(e, b, a)] = sdf.f(X[e], Ys[b], Zs[a], 1);
      }
  // surface nets
  const V = [],
    I = [],
    vid = new Int32Array(nx * ny * nz).fill(-1);
  const E = [
    [0, 1],
    [2, 3],
    [4, 5],
    [6, 7],
    [0, 2],
    [1, 3],
    [4, 6],
    [5, 7],
    [0, 4],
    [1, 5],
    [2, 6],
    [3, 7],
  ];
  for (let k = 0; k < nz - 1; k++)
    for (let j = 0; j < ny - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        let m = 0;
        const g = [];
        for (let q = 0; q < 8; q++) {
          const v = D[id(i + (q & 1), j + ((q >> 1) & 1), k + (q >> 2))];
          g.push(v);
          if (v < 0) m |= 1 << q;
        }
        if (m == 0 || m == 255) continue;
        let x = 0,
          y = 0,
          z = 0,
          n = 0;
        for (const [a, b] of E)
          if (g[a] < 0 != g[b] < 0) {
            const t = g[a] / (g[a] - g[b]);
            const P = (q) => [X[i + (q & 1)], Ys[j + ((q >> 1) & 1)], Zs[k + (q >> 2)]];
            const A = P(a),
              C = P(b);
            x += mix(A[0], C[0], t);
            y += mix(A[1], C[1], t);
            z += mix(A[2], C[2], t);
            n++;
          }
        vid[id(i, j, k)] = V.length;
        V.push([x / n, y / n, z / n]);
      }
  const quad = (a, b, c, d, fl) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (fl) I.push(a, b, c, a, c, d);
    else I.push(a, c, b, a, d, c);
  };
  for (let k = 1; k < nz - 1; k++)
    for (let j = 1; j < ny - 1; j++)
      for (let i = 1; i < nx - 1; i++) {
        const s = D[id(i, j, k)] < 0;
        if (s != D[id(i + 1, j, k)] < 0)
          quad(vid[id(i, j - 1, k - 1)], vid[id(i, j, k - 1)], vid[id(i, j, k)], vid[id(i, j - 1, k)], s);
        if (s != D[id(i, j + 1, k)] < 0)
          quad(vid[id(i - 1, j, k - 1)], vid[id(i - 1, j, k)], vid[id(i, j, k)], vid[id(i, j, k - 1)], s);
        if (s != D[id(i, j, k + 1)] < 0)
          quad(vid[id(i - 1, j - 1, k)], vid[id(i, j - 1, k)], vid[id(i, j, k)], vid[id(i - 1, j, k)], s);
      }
  return { V, I };
}

const prf = (P, z) => {
  let k = 0;
  while (k < P.length - 2 && P[k + 1][0] < z) k++;
  return mix(P[k][2], P[k + 1][2], clamp((z - P[k][0]) / (P[k + 1][0] - P[k][0])));
};
// 3단계: 뼈 가중치와 색
function skinAndPaint(sp, rig, sdf, M) {
  const { V, I } = M,
    n = V.length,
    H = sp.H,
    L = sp.headL,
    NB = rig.bones.length,
    h = sp.head;
  const adj = Array.from({ length: n }, () => []);
  for (let i = 0; i < I.length; i += 3) {
    adj[I[i]].push(I[i + 1]);
    adj[I[i + 1]].push(I[i + 2]);
    adj[I[i + 2]].push(I[i]);
  }
  for (let it = 0; it < 2; it++) {
    const o = V.map((p, i) => {
      let s = [0, 0, 0];
      for (const a of adj[i]) s = add(s, V[a]);
      return adj[i].length
        ? mix3(
            p,
            s.map((v) => v / adj[i].length),
            0.4,
          )
        : p;
    });
    for (let i = 0; i < n; i++) V[i] = o[i];
  }
  const MN = V.map(() => [0, 0, 0]);
  for (let i = 0; i < I.length; i += 3) {
    const a = V[I[i]],
      c = cross(sub(V[I[i + 1]], a), sub(V[I[i + 2]], a));
    for (let k = 0; k < 3; k++) MN[I[i + k]] = add(MN[I[i + k]], c);
  }
  for (let i = 0; i < n; i++) MN[i] = norm(MN[i]);
  const N = [],
    C = [],
    A = [],
    U = [],
    W = new Float32Array(n * NB),
    e = 0.006 * H,
    pat = PAT[sp.pattern];
  for (let i = 0; i < n; i++) {
    let p = V[i],
      g;
    const inHead = len(...sub(p, rig.bones[rig.head].head)) < L * 1.3,
      ee = inHead ? L * 0.008 : e;
    g = [0, 1, 2].map((a) => {
      const q = [...p],
        r = [...p];
      q[a] += ee;
      r[a] -= ee;
      return sdf.f(...q, 1) - sdf.f(...r, 1);
    });
    let nn = norm(g);
    const dt = nn[0] * MN[i][0] + nn[1] * MN[i][1] + nn[2] * MN[i][2];
    nn = dt > 0.8 ? norm(add(nn, MN[i])) : MN[i];
    N.push(nn);
    sdf.f(...p, 2);
    const k = { ...sdf.info };
    let ao = 1;
    for (const s of [0.03, 0.08, 0.18]) {
      const d = sdf.f(p[0] + nn[0] * s * H, p[1] + nn[1] * s * H, p[2] + nn[2] * s * H, 0);
      ao -= clamp((s * H - d) / (s * H)) * 0.24;
    }
    const isHead = k.dh < k.dSp - 0.01 * L || k.q[2] > 0.05,
      ns = fbm(((p[0] * 2.6) / H) * 2, ((p[1] * 2.6) / H) * 2, ((p[2] * 2.6) / H) * 2, 3) - 0.5;
    // 가중치
    const wl = k.limb ? ss(-0.12, 0.12, ((k.dSp - k.dl) / k.limb.l.r[0]) * 1.0) * (isHead ? 0 : 1) : 0,
      wh = ss(-0.12, 0.1, k.q[2]) * (k.dh < k.dSp + 0.1 * L ? 1 : 0);
    const J = rig.spineJ;
    let bi = 0;
    while (bi < J.length - 1 && J[bi + 1][0] <= k.s) bi++;
    const put = (b, w) => (W[i * NB + b] += w);
    const base = 1 - wl;
    const addSp = (w) => {
      // 척추 마디 사이 부드럽게
      const isT = k.s < rig.sh;
      if (!isT) {
        const a = J[bi],
          b = J[Math.min(J.length - 1, bi + 1)],
          sp_ = b[0] - a[0] || 1,
          t = (k.s - a[0]) / sp_;
        const w2 = ss(0.55, 1, t) * 0.5,
          prev = J[bi - 1] && J[bi - 1][0] >= rig.sh - 1e-6 ? J[bi - 1] : a,
          w0 = ss(0.45, 0, t) * 0.5;
        put(a[1], w * (1 - w2 - w0));
        put(b[1] === rig.jaw ? a[1] : b[1], w * w2);
        put(prev[1], w * w0);
      } else {
        const T = rig.tail,
          t = (rig.sh - k.s) / rig.sh,
          u = ((t - 0.1) / 0.9) * T.length - 0.5,
          b = Math.floor(u),
          fr = ss(0, 1, u - b),
          g = (x) => (x < 0 ? 0 : T[Math.min(x, T.length - 1)]);
        put(g(b), w * (1 - fr));
        put(g(b + 1), w * fr);
      }
    };
    if (wh > 0 && (k.q[2] > 0.02 || k.dh < k.dSp)) {
      const jw = k.jaw;
      put(rig.jaw, wh * jw);
      put(rig.head, wh * (1 - jw));
      addSp(1 - wh);
    } else {
      addSp(base);
      if (wl > 0) {
        const lim = rig.limbs.find((x) => x.name == k.limb.l.name && x.side == (p[0] >= 0 ? 1 : -1)),
          j = lim.j;
        let bd = 1e9,
          u = 0;
        for (let q = 0; q < 3; q++) {
          const a = j[q],
            b = j[q + 1],
            ab = sub(b, a),
            ap = sub(p, a),
            t = clamp(
              (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / (ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2),
            ),
            d =
              len(
                ...sub(
                  ap,
                  ab.map((v) => v * t),
                ),
              ) / mix(lim.r[q], lim.r[q + 1], t);
          if (d < bd) {
            bd = d;
            u = q + t;
          }
        }
        const toeZone = lim.arm
          ? ss(2.9, 3, u)
          : lim.toe.column
            ? ss(lim.j[3][1] * 1.15, lim.j[3][1] * 0.7, p[1])
            : Math.max(
                ss(lim.j[3][1] * 1.1, lim.j[3][1] * 0.55, p[1]),
                ss(lim.j[3][2] + 0.02 * H, lim.j[3][2] + 0.06 * H, p[2]) *
                  ss(j[3][1] * 2.6, j[3][1] * 1.7, p[1]),
              );
        u = Math.min(u, 2.999);
        const b = Math.min(2, Math.floor(u)),
          t = u - b;
        let ws = [0, 0, 0, 0];
        ws[b] = 1;
        if (t > 0.72 && b < 2) {
          const x = ss(0.72, 1.28, t) * 1;
          ws[b] -= x;
          ws[b + 1] += x;
        }
        if (t < 0.28 && b > 0) {
          const x = ss(0.28, -0.28, t);
          ws[b] -= x;
          ws[b - 1] += x;
        }
        ws = ws.map((v) => v * (1 - toeZone));
        ws[3] += toeZone;
        ws.forEach((v, q) => put(lim.bones[q], wl * v));
      }
    }
    // 색
    const sN = k.s / rig.se;
    const col = pat(p, {
      v: isHead ? clamp(nn[1] * 1.1, -1, 1) : mix(k.v, nn[1], wl * 0.6) * 1,
      n: ns,
      s: sN,
      tail: k.s < rig.sh,
      neck: k.s > rig.sc,
      head: isHead,
      hy: k.q[1],
      f: fbm((p[0] * 11) / H + 3, (p[1] * 11) / H, (p[2] * 11) / H, 3),
      limb: wl,
    });
    let c = col.map((v) => v * (1 + ns * 0.35)),
      sc = 1,
      ro = 1;
    if (wl > 0.5 && p[1] < 0.25 * H && !k.limb.l.arm)
      c = mix3(
        c,
        c.map((v) => v * 0.62),
        ss(0.25 * H, 0.05 * H, p[1]),
      );
    if (isHead && k.q[2] > h.hinge * 0.8) {
      const my = h.mouthY - 0.02 * Math.sin(clamp((k.q[2] - h.hinge) / (1 - h.hinge)) * Math.PI * 1.6);
      const inside =
        Math.abs(k.q[1] - my) < 0.05 &&
        (Math.abs(nn[1]) > 0.55 || Math.abs(k.q[0]) < h.lower[2][2] * 0.62) &&
        Math.abs(k.q[0]) < prf(h.upper, k.q[2]) * 0.8 &&
        k.q[2] < 0.9 &&
        ((k.jaw > 0.5 && nn[1] > 0.1) || (k.jaw <= 0.5 && nn[1] < -0.1));
      if (inside && Math.abs(k.q[1] - my) < 0.055) {
        c = mix3([0.36, 0.12, 0.11], [0.16, 0.05, 0.05], ss(0.8, 0.3, k.q[2]));
        sc = 0.12;
        ro = 0.4;
        ao = Math.min(ao, 0.8);
      }
      if (h.beak && k.q[2] > h.beak - 0.02) {
        c = mix3(c, [0.16, 0.135, 0.11], ss(h.beak - 0.02, h.beak + 0.05, k.q[2]));
        sc = 0.3;
        ro = 0.55;
      }
    }
    if (isHead) {
      const e = h.eye,
        dE = len(k.q[0] - e[0], k.q[1] - e[1], k.q[2] - e[2]);
      c = mix3(c, [0.035, 0.028, 0.025], ss(e[3] * 2, e[3] * 1.05, dE) * 0.8);
      if (h.frill) {
        const Z2 = k.q[2] + 0.22,
          Y2 = k.q[1] - 0.36,
          t = -Z2 * Math.sin(0.72) + Y2 * Math.cos(0.72),
          rr = Math.hypot(k.q[0] / 0.5, t / 0.47);
        if (k.q[2] < 0.2 && k.q[1] > -0.05) {
          const b = ss(0.62, 0.8, rr) * ss(1.02, 0.92, rr);
          c = mix3(c, [0.36, 0.16, 0.09], b * 0.6 * (nn[2] > -0.3 ? 1 : 0.3));
          const ey = ss(0.2, 0.08, Math.hypot(k.q[0] - 0.24, t - 0.14));
          c = mix3(c, [0.47, 0.33, 0.16], ey * 0.75);
        }
      }
    }
    // 자잘한 얼룩, 등은 햇볕에 바래고 다리와 배는 흙먼지가 묻게
    {
      const f1 = fbm((p[0] * 15) / H, (p[1] * 15) / H, (p[2] * 15) / H, 3) - 0.5,
        f2 = fbm((p[0] * 5) / H + 9, (p[1] * 5) / H, (p[2] * 5) / H, 3) - 0.5;
      if (sc > 0.5) {
        c = c.map((v) => v * (1 + f1 * 0.75 + f2 * 0.35));
        const du = ss(0.42 * H, 0.0, p[1] + f2 * 0.35 * H) * 0.55;
        c = mix3(c, [0.4, 0.33, 0.25], du);
        c = mix3(
          c,
          c.map((v) => v * 0.55),
          ss(0.62, 0.25, ao) * 0.6,
        );
      }
    }
    C.push([...c.map((v) => clamp(v)), clamp(ao, 0.15, 1)]);
    A.push([sc, ro]);
    // 셰이더로 넘기는 값: 주름의 세기, 큰 비늘의 세기
    const joint = k.limb ? Math.exp(-(((k.dSp - k.dl) / (0.055 * H)) ** 2)) : 0,
      kne = k.limb
        ? Math.max(
            ...k.limb.l.j
              .slice(1, 3)
              .map((q) =>
                Math.exp(-((len(Math.abs(p[0]) - q[0], p[1] - q[1], p[2] - q[2]) / (0.11 * H)) ** 2)),
              ),
          )
        : 0;
    U.push([
      clamp(
        (sp.biped ? 0.22 : 0.42) +
          joint * 0.6 +
          kne * 0.5 +
          (k.s > rig.sc && !isHead ? 0.3 : 0) +
          ss(-0.2, -0.8, k.v) * 0.25,
      ) * (isHead ? 0.35 : 1),
      clamp(
        isHead
          ? 0.75 * ss(-0.05, 0.1, k.q[1]) + 0.2
          : Math.max(
              ss(0.72, 0.95, k.v) * 0.6 * (1 - wl),
              ss(0.3 * H, 0.1 * H, p[1]) * wl * 0.9,
              sp.scutes || 0,
            ),
      ),
    ]);
  }
  // 가중치 스무딩
  const nb = Array.from({ length: n }, () => new Set());
  for (let i = 0; i < I.length; i += 3) {
    const [a, b, c] = [I[i], I[i + 1], I[i + 2]];
    nb[a].add(b).add(c);
    nb[b].add(a).add(c);
    nb[c].add(a).add(b);
  }
  let cur = W;
  for (let it = 0; it < M.smooth; it++) {
    const nx = new Float32Array(cur.length);
    for (let i = 0; i < n; i++) {
      const hd = cur[i * NB + rig.jaw] + cur[i * NB + rig.head] > 0.9;
      if (hd) {
        for (let b = 0; b < NB; b++) nx[i * NB + b] = cur[i * NB + b];
        continue;
      }
      const k = 1 / (nb[i].size + 1);
      for (let b = 0; b < NB; b++) {
        let s = cur[i * NB + b];
        for (const q of nb[i]) s += cur[q * NB + b];
        nx[i * NB + b] = s * k;
      }
    }
    cur = nx;
  }
  const SI = [],
    SW = [];
  for (let i = 0; i < n; i++) {
    const l = [];
    for (let b = 0; b < NB; b++) if (cur[i * NB + b] > 0.002) l.push([cur[i * NB + b], b]);
    l.sort((a, b) => b[0] - a[0]);
    while (l.length < 4) l.push([0, 0]);
    l.length = 4;
    const s = l.reduce((a, b) => a + b[0], 0) || 1;
    SI.push(l.map((x) => x[1]));
    const w = l.map((x) => Math.round((x[0] / s) * 255));
    w[0] += 255 - w.reduce((a, b) => a + b, 0);
    SW.push(w.map((x) => x / 255));
  }
  return { P: V, N, C, A, SI, SW, I, U };
}

// 4단계: 이빨, 발톱, 뿔, 골판, 깃털
function extras(sp, rig, sdf, G, lod) {
  const H = sp.H,
    L = sp.headL,
    h = sp.head,
    seg = lod ? 5 : 9;
  const push = (p, n, c, a, si, sw, u = [0, 0]) => {
    G.P.push(p);
    G.N.push(n);
    G.C.push(c);
    G.A.push(a);
    G.SI.push(si);
    G.SW.push(sw);
    G.U.push(u);
    return G.P.length - 1;
  };
  // 휘어진 원뿔: 곡선점들, 반지름, 뼈
  function horn(pts, rads, bone, c0, c1, rough = 0.45, sg = seg) {
    const rings = [];
    for (let i = 0; i < pts.length; i++) {
      const t = norm(sub(pts[Math.min(i + 1, pts.length - 1)], pts[Math.max(0, i - 1)]));
      const a = norm(cross(t, Math.abs(t[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0])),
        b = cross(t, a),
        r = [];
      for (let k = 0; k <= sg; k++) {
        const th = (k / sg) * Math.PI * 2,
          d = add(
            a.map((v) => v * Math.cos(th)),
            b,
            Math.sin(th),
          );
        const f = i / (pts.length - 1);
        const st = 1 + 0.12 * (noise(k * 2.1, f * 9, bone) - 0.5);
        r.push(
          push(
            add(pts[i], d, rads[i]),
            d,
            [...mix3(c0, c1, f).map((v) => v * st), mix(0.6, 1, Math.min(1, f * 3))],
            [0.05, rough],
            [bone, 0, 0, 0],
            [1, 0, 0, 0],
          ),
        );
      }
      rings.push(r);
    }
    for (let i = 0; i < rings.length - 1; i++)
      for (let k = 0; k < sg; k++) {
        const a = rings[i][k],
          b = rings[i][k + 1],
          c = rings[i + 1][k],
          d = rings[i + 1][k + 1];
        G.I.push(a, c, b, b, c, d);
      }
  }
  const curve = (p, d, bend, l, n, r) => {
    const P = [],
      R = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      P.push(add(add(p, d, l * t), bend, l * t * t));
      R.push(r * Math.pow(1 - t, 0.75) + r * 0.02);
    }
    return [P, R];
  };
  const iv = [0.78, 0.71, 0.56],
    iv2 = [0.88, 0.84, 0.72],
    dk = [0.09, 0.075, 0.06],
    hm = (p) => rig.headToModel(p),
    dir = (d) => norm(sub(hm(d), hm([0, 0, 0])));
  if (h.teeth) {
    const t = h.teeth;
    for (const side of [1, -1])
      for (let i = 0; i < t.n; i++) {
        const f = (i + 0.5) / t.n,
          z = mix(h.hinge + 0.14, 0.955, f);
        const prof = (P) => {
          let k = 0;
          while (k < P.length - 2 && P[k + 1][0] < z) k++;
          return mix(P[k][2], P[k + 1][2], clamp((z - P[k][0]) / (P[k + 1][0] - P[k][0])));
        };
        const my = h.mouthY - 0.02 * Math.sin(clamp((z - h.hinge) / (1 - h.hinge)) * Math.PI * 1.6),
          sz = t.len * (0.62 + 0.5 * Math.sin(f * 2.6) + (hash(i, side + 2, 3) - 0.5) * 0.35);
        const ux = prof(h.upper) * 0.7 * Math.min(1, (1.03 - z) * 7),
          lx = prof(h.lower) * 0.66 * Math.min(1, (1.0 - z) * 7);
        let [P, R] = curve(
          hm([side * ux, my + 0.018, z]),
          dir([side * 0.12, -1, 0.05]),
          dir([0, 0, -1]).map((v) => v * 0.22),
          (sz + 0.018) * L,
          lod ? 2 : 4,
          t.r * L * 1.15,
        );
        horn(P, R, rig.head, iv, iv2, 0.28, lod ? 4 : 6);
        if (i < t.n - 1) {
          [P, R] = curve(
            hm([side * lx, my - 0.018, z - 0.018]),
            dir([side * 0.1, 1, 0.05]),
            dir([0, 0, -1]).map((v) => v * 0.2),
            (sz * 0.72 + 0.018) * L,
            lod ? 2 : 4,
            t.r * L,
          );
          horn(P, R, rig.jaw, iv, iv2, 0.28, lod ? 4 : 6);
        }
      }
  }
  if (h.teeth && sp.carn)
    for (let i = 0; i < 5; i++) {
      const a = (i - 2) * 0.42,
        w = prf(h.upper, 0.92),
        x = Math.sin(a) * w * 0.62,
        z = 0.925 + Math.cos(a) * 0.02,
        my = h.mouthY;
      let [P, R] = curve(
        hm([x, my + 0.02, z]),
        dir([0, -1, 0.1]),
        [0, 0, 0],
        h.teeth.len * 0.75 * L,
        lod ? 2 : 4,
        h.teeth.r * L * 0.95,
      );
      horn(P, R, rig.head, iv, iv2, 0.28, lod ? 4 : 6);
      if (i < 4) {
        [P, R] = curve(
          hm([(i - 1.5) * w * 0.36, my - 0.02, z - 0.03]),
          dir([0, 1, 0.05]),
          [0, 0, 0],
          h.teeth.len * 0.6 * L,
          lod ? 2 : 4,
          h.teeth.r * L * 0.85,
        );
        horn(P, R, rig.jaw, iv, iv2, 0.28, lod ? 4 : 6);
      }
    }
  for (const P of sdf.parts)
    for (const s of [1, -1]) {
      const l = rig.limbs.find((x) => x.name == P.l.name && x.side == s);
      for (const t of P.toes) {
        const m = (p) => [p[0] * s, p[1], p[2]];
        if (t.nail) {
          const [a, b] = curve(
            m(add(t.p, t.d, -t.r * 0.9)),
            m(norm(add(t.d, [0, -0.35, 0]))),
            [0, -0.1, 0],
            t.r * 1.9,
            5,
            t.r * 1.45,
          );
          b.forEach((_, i) => (b[i] = t.r * 1.45 * Math.sqrt(1.02 - (i / 5) ** 2)));
          horn(a, b, l.bones[3], [0.24, 0.2, 0.16], [0.36, 0.31, 0.25], 0.5);
        } else {
          const [a, b] = curve(
            m(add(t.p, t.d, -t.r * 0.6)),
            m(norm(add(t.d, [0, t.hand ? 0 : 0.12, 0]))),
            t.hand ? [0, -0.45, -0.2] : [0, t.sickle ? -0.75 : -0.42, 0],
            t.claw,
            5,
            t.r * (t.sickle ? 0.95 : 0.92),
          );
          horn(a, b, l.bones[3], [0.13, 0.11, 0.09], dk, 0.32);
        }
      }
    }
  if (h.frill)
    for (const s of [1, -1]) {
      let [a, b] = curve(
        hm([s * 0.145, 0.25, 0.3]),
        dir([s * 0.32, 0.95, 0.62]),
        dir([-s * 0.05, -0.2, 0.75]).map((v) => v * 0.42),
        (0.92 / 1.45) * L,
        12,
        0.075 * L,
      );
      horn(a, b, rig.head, [0.3, 0.25, 0.19], [0.72, 0.65, 0.52], 0.42, lod ? 7 : 14);
      if (s > 0) {
        [a, b] = curve(
          hm([0, 0.14, 0.74]),
          dir([0, 0.95, 0.35]),
          dir([0, -0.1, 0.8]).map((v) => v * 0.25),
          0.2 * L,
          8,
          0.05 * L,
        );
        horn(a, b, rig.head, [0.3, 0.25, 0.19], [0.66, 0.58, 0.46], 0.42, lod ? 7 : 12);
      }
    }
  const place = (q) => {
    let i = 0;
    while (i < rig.sam.length - 2 && rig.sam[i + 1][5] < q) i++;
    const a = rig.sam[i],
      b = rig.sam[i + 1];
    return { p: [0, a[1], a[0]], t: norm([0, b[1] - a[1], b[0] - a[0]]), ry: a[3], rx: a[2] };
  };
  const boneAt = (q) => {
    if (q < rig.sh) {
      const t = (rig.sh - q) / rig.sh;
      return t < 0.1
        ? 0
        : rig.tail[Math.min(rig.tail.length - 1, Math.floor(((t - 0.1) / 0.9) * rig.tail.length))];
    }
    let b = 0;
    for (const [s, k] of rig.spineJ) if (s >= rig.sh - 1e-6 && s <= q) b = k;
    return b;
  };
  // 이구아나처럼 등을 따라 난 작은 가시
  if (sp.spines)
    for (let i = 0, n = lod ? 30 : 74; i < n; i++) {
      const f = i / (n - 1),
        o = place(mix(rig.se * 0.95, rig.se * 0.12, f)),
        up = [0, o.t[2], -o.t[1]],
        sz = sp.spines * H * (0.45 + 0.55 * Math.sin(Math.PI * clamp(f * 1.15))) * (0.75 + 0.5 * rnd());
      const [a, b] = curve(
        add(o.p, up, o.ry * 1.0),
        norm(add(up, o.t, -0.55)),
        [0, 0, -0.2],
        sz,
        4,
        sz * 0.34,
      );
      horn(
        a,
        b,
        boneAt(mix(rig.se * 0.95, rig.se * 0.12, f)),
        [0.16, 0.12, 0.08],
        [0.3, 0.23, 0.15],
        0.6,
        lod ? 4 : 6,
      );
    }
  if (sp.plates) {
    // 골판
    const T = 17;
    for (let i = 0; i < T; i++) {
      const f = i / (T - 1),
        q = mix(rig.se * 0.93, rig.se * 0.17, f),
        o = place(q),
        sd = i % 2 ? 1 : -1,
        sz = (0.2 + 0.98 * Math.pow(Math.sin(Math.PI * Math.pow(clamp(f * 0.93 + 0.05), 0.92)), 1.35)) * 0.78,
        up = [0, o.t[2], -o.t[1]],
        bone = boneAt(q);
      const base = add(add(o.p, up, o.ry * 0.86), [1, 0, 0], sd * o.rx * 0.2),
        U = norm(add(up, [1, 0, 0], sd * 0.26)),
        F = o.t,
        S = norm(cross(U, F)),
        nu = lod ? 5 : 12,
        nv = lod ? 6 : 16;
      for (const fc of [1, -1]) {
        const g = [];
        for (let b = 0; b <= nv; b++) {
          const v = b / nv,
            row = [];
          const hw =
            sz *
            0.44 *
            (v < 0.32 ? mix(0.55, 1, ss(0, 0.32, v)) : Math.pow(1 - (v - 0.32) / 0.68, 0.72)) *
            (1 + 0.03 * Math.sin(v * 31 + i));
          for (let a = 0; a <= nu; a++) {
            const u = (a / nu) * 2 - 1;
            const th = sz * 0.05 * Math.sqrt(Math.max(0, 1 - u * u)) * (1 - v * 0.75) + 0.002,
              bump = 0.004 * (noise(u * 7, v * 9, i) - 0.5) * (lod ? 0 : 3);
            const p = add(
              add(add(base, U, v * sz * 1.06 - 0.05), F, u * hw - v * sz * 0.1),
              S,
              fc * (th + bump),
            );
            const n = norm(
              add(
                add(
                  S.map((x) => x * fc),
                  F,
                  u * 0.55,
                ),
                U,
                v * 0.2,
              ),
            );
            const ve = fbm(u * 5 + i, v * 3.2, i * 1.7, 3),
              c = mix3(
                mix3([0.24, 0.2, 0.12], [0.41, 0.2, 0.11], ss(0.12, 0.75, v + ve * 0.35 - 0.15)),
                [0.62, 0.42, 0.2],
                ss(0.86, 1, Math.max(Math.abs(u), v)) * 0.55,
              );
            row.push(
              push(
                p,
                n,
                [...c.map((x) => x * (0.75 + ve * 0.5)), mix(0.45, 1, ss(0, 0.25, v))],
                [0.45, 0.7],
                [bone, 0, 0, 0],
                [1, 0, 0, 0],
              ),
            );
          }
          g.push(row);
        }
        for (let b = 0; b < nv; b++)
          for (let a = 0; a < nu; a++) {
            const p = g[b][a],
              q2 = g[b][a + 1],
              r = g[b + 1][a],
              s = g[b + 1][a + 1];
            const d = cross(sub(G.P[q2], G.P[p]), sub(G.P[r], G.P[p])),
              flip = d[0] * S[0] * fc + d[1] * S[1] * fc + d[2] * S[2] * fc < 0;
            if (flip) G.I.push(p, r, q2, q2, r, s);
            else G.I.push(p, q2, r, q2, s, r);
          }
      }
    }
    for (const q of [0.035, 0.1])
      for (const s of [1, -1]) {
        const o = place(rig.se * q);
        const [a, b] = curve(
          add(o.p, [s, 0, 0], o.rx * 0.3),
          norm([s * 0.95, 0.42, -0.5]),
          [0, 0.12, -0.1],
          0.78,
          8,
          0.065,
        );
        horn(a, b, boneAt(rig.se * q), [0.36, 0.3, 0.21], [0.74, 0.67, 0.52], 0.45, lod ? 6 : 10);
      }
  }
  // 깃털 카드
  if (sp.feathers) {
    const nTri = G.I0 / 3,
      cum = [];
    let tot = 0;
    for (let i = 0; i < nTri; i++) {
      const [a, b, c] = [0, 1, 2].map((k) => G.P[G.I[i * 3 + k]]);
      tot += len(...cross(sub(b, a), sub(c, a)));
      cum.push(tot);
    }
    const head = rig.bones[rig.head].head,
      cnt = lod ? 1500 : 7500;
    const card = (p, n, d, l, w, c, si, sw, lift, type) => {
      const s = norm(cross(d, n)),
        r = [];
      for (let i = 0; i <= 2; i++) {
        const t = i / 2;
        for (const k of [-1, 1])
          r.push(
            push(
              add(add(add(p, d, l * t), n, lift * l * t * (1.2 - t * 0.7) + 0.0015), s, k * w * 0.5),
              norm(add(n, s, k * 0.35)),
              [...c, mix(0.5, 1, t)],
              [-1, 0.8],
              si,
              sw,
              [((k + 1) / 2) * 0.5 + (type ? 0.5 : 0), t],
            ),
          );
      }
      for (let i = 0; i < 2; i++) {
        const a = r[i * 2],
          b = r[i * 2 + 1],
          e = r[i * 2 + 2],
          f = r[i * 2 + 3];
        G.I.push(a, b, e, b, f, e);
      }
    };
    for (let i = 0; i < cnt; i++) {
      const x = rnd() * tot;
      let a = 0,
        b = nTri - 1;
      while (a < b) {
        const m = (a + b) >> 1;
        if (cum[m] < x) a = m + 1;
        else b = m;
      }
      const v = G.I[a * 3 + ((rnd() * 3) | 0)],
        p = G.P[v],
        n = G.N[v],
        hz = (p[2] - head[2]) / L;
      if (p[1] < 0.42 * H || (hz > 0.42 && Math.abs(p[1] - head[1]) < L)) continue;
      const c = G.C[v],
        flow = norm(add([0, -0.45, -1], n, -(-n[2] - 0.45 * n[1]) * 1));
      const small = hz > -0.2 ? 0.45 : 1,
        j = 0.8 + rnd() * 0.45;
      card(
        p,
        n,
        norm(add(flow, [rnd() - 0.5, rnd() - 0.5, 0], 0.25)),
        0.115 * H * small * j * (lod ? 1.8 : 1),
        0.036 * H * small * j * (lod ? 2 : 1),
        ((b) => c.slice(0, 3).map((q) => q * b))(0.78 + rnd() * 0.42),
        G.SI[v],
        G.SW[v],
        0.16,
        0,
      );
    }
    // 날개깃, 꼬리깃
    for (const l of rig.limbs.filter((l) => l.arm))
      for (let i = 0; i < (lod ? 9 : 20); i++) {
        const f = (i / 19) * (lod ? 2.1 : 1),
          a = f < 0.55 ? mix3(l.j[1], l.j[2], f / 0.55) : mix3(l.j[2], l.j[3], (f - 0.55) / 0.45),
          b = f < 0.55 ? l.bones[1] : l.bones[2];
        const d = norm([l.side * 0.25, -0.38 + f * 0.1, -1 + f * 0.35]);
        card(
          a,
          [l.side, 0.15, 0],
          d,
          (0.28 + 0.2 * f) * H,
          0.07 * H * (lod ? 2 : 1),
          mix3([0.3, 0.18, 0.1], [0.09, 0.07, 0.06], (i % 3) / 2),
          [b, 0, 0, 0],
          [1, 0, 0, 0],
          0.02,
          1,
        );
      }
    for (let i = 0; i < (lod ? 16 : 46); i++) {
      const f = i / (lod ? 15 : 45),
        q = rig.sh * mix(0.5, 0.01, f),
        k = rig.sam.find((s) => s[5] >= q),
        b = rig.tail[Math.min(8, Math.floor((((rig.sh - q) / rig.sh - 0.1) / 0.9) * 9))];
      for (const s of [1, -1])
        card(
          [s * k[2] * 0.5, k[1], k[0]],
          [0, 1, 0],
          norm([s * 0.75, 0.02, -1]),
          (0.1 + 0.2 * f) * H,
          0.075 * H * (lod ? 1.8 : 1),
          i % 6 < 3 ? [0.1, 0.07, 0.055] : [0.5, 0.34, 0.2],
          [b, 0, 0, 0],
          [1, 0, 0, 0],
          0.04,
          1,
        );
    }
  }
}

// 5단계: 숫자를 작은 형식으로 압축해 파일 하나로 저장합니다. 읽는 쪽은 dino.js의 loadSpecies입니다.
function write(name, lods, meta) {
  const chunks = [];
  let off = 0;
  const hdr = { ...meta, lods: [] };
  const put = (a) => {
    const b = Buffer.from(a.buffer, a.byteOffset, a.byteLength),
      pad = (4 - (b.length % 4)) % 4;
    chunks.push(b, Buffer.alloc(pad));
    const o = off;
    off += b.length + pad;
    return o;
  };
  for (const G of lods) {
    const n = G.P.length,
      f = (A, k, T, s = 1) => {
        const o = new T(n * k);
        for (let i = 0; i < n; i++)
          for (let j = 0; j < k; j++) o[i * k + j] = s == 1 ? A[i][j] : Math.round(clamp(A[i][j], -1, 1) * s);
        return o;
      };
    hdr.lods.push({
      n,
      ni: G.I.length,
      p: put(f(G.P, 3, Float32Array)),
      nr: put(
        f(
          G.N.map((x) => [...x, 0]),
          4,
          Int8Array,
          127,
        ),
      ),
      c: put(
        f(
          G.C.map((c) => c.map((v, i) => v)),
          4,
          Uint8Array,
          255,
        ),
      ),
      a: put(
        f(
          G.A.map((a, i) => [...a, ...G.U[i]]),
          4,
          Int8Array,
          127,
        ),
      ),
      si: put(f(G.SI, 4, Uint8Array)),
      sw: put(f(G.SW, 4, Uint8Array, 255)),
      i: put(new Uint32Array(G.I)),
    });
  }
  const j = Buffer.from(JSON.stringify(hdr));
  const jp = Buffer.concat([j, Buffer.alloc((4 - (j.length % 4)) % 4, 32)]),
    l = Buffer.alloc(4);
  l.writeUInt32LE(jp.length);
  fs.writeFileSync(`public/dinos/${name}.bin`, Buffer.concat([l, jp, ...chunks]));
  return off;
}

// 여기서 실제로 실행됩니다. 이름을 주면 그 공룡만 만듭니다.
const only = process.argv.slice(2);
for (const [name, sp] of Object.entries(SPECIES)) {
  if (only.length && !only.includes(name)) continue;
  const t = Date.now(),
    rig = buildRig(sp),
    sdf = makeSDF(sp, rig),
    lods = [];
  for (const q of [1, 2.3]) {
    const M = mesh(sp, rig, sdf, q);
    M.smooth = q == 1 ? 7 : 2;
    const G = skinAndPaint(sp, rig, sdf, M);
    G.I0 = G.I.length;
    extras(sp, rig, sdf, G, q > 1);
    lods.push(G);
  }
  const b = write(name, lods, { name });
  console.log(
    name,
    lods.map((l) => `${l.P.length}v ${l.I.length / 3}t`).join(' | '),
    (b / 1e6).toFixed(1) + 'MB',
    ((Date.now() - t) / 1000).toFixed(1) + 's',
  );
}
