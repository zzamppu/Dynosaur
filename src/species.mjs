// ============================================================
// species.mjs: 공룡 여덟 종의 '설계도'
//
// 체형 숫자(척추, 다리, 머리)를 바꿨다면 모델을 다시 만들어야 보입니다:  npm run bake -- trex
// 이름, 설명, walk/run 속도, temper 성격은 저장만 하면 바로 반영됩니다.
// ============================================================
// 공룡 해부 데이터 — 조형(bake)과 런타임 리깅이 함께 사용한다. 단위: m, +Z 앞, +Y 위
const lerp = (a, b, t) => a + (b - a) * t;

// 수각류(두 발) 공통 체형 생성기. H=골반 높이
// 두 발로 걷는 공룡은 체형이 비슷해서, 비율만 넣으면 뼈대를 만들어 주는 함수로 묶었습니다.
// 모든 길이를 골반 높이 H에 대한 비율로 적어, H만 바꾸면 전체 크기가 함께 바뀝니다.
function theropod(o) {
  const H = o.H,
    b = o.bulk ?? 1,
    T = o.tail ?? 2.25,
    n = o.neck ?? 0.62,
    na = o.neckAngle ?? 0.85,
    nt = o.neckThick ?? 1;
  const chz = o.chestZ ?? 0.66,
    S = (z, y, rx, ry) => [z * H, y * H, rx * H, ry * H];
  const hy = 0.985,
    cy = o.chestY ?? 1.0;
  // 척추: 꼬리 끝부터 가슴까지. S(앞뒤 위치, 높이, 몸통 반너비, 몸통 반높이)
  const spine = [
    S(-T, 1.0, 0.008, 0.009),
    S(-T * 0.86, 0.99, 0.028 * b, 0.034 * b),
    S(-T * 0.66, 0.985, 0.062 * b, 0.08 * b),
    S(-T * 0.44, 0.985, 0.108 * b, 0.142 * b),
    S(-T * 0.22, 0.99, 0.155 * b, 0.205 * b),
    S(0, hy, 0.185 * b, 0.255 * b),
    S(chz * 0.48, hy - 0.03, 0.222 * b, 0.3 * b),
    S(chz * 0.85, cy - 0.03, 0.215 * b, 0.285 * b),
    S(chz * 1.12, cy + 0.06, 0.16 * b, 0.225 * b),
  ];
  const chest = 8,
    p0 = [chz * 1.12, cy + 0.06];
  const N = 4;
  for (let i = 1; i <= N; i++) {
    const t = i / N;
    const a = na * (0.72 + 0.42 * Math.sin(Math.PI * (t * 0.95)));
    p0[0] += (n / N) * Math.cos(a);
    p0[1] += (n / N) * Math.sin(a);
    const r = lerp(0.15, 0.088, t) * nt;
    spine.push(S(p0[0], p0[1], r * 0.84, r * 1.12));
  }
  const L = o.leg ?? 1,
    w = 0.15 * Math.sqrt(b) * (o.stance ?? 1),
    lr = o.legR ?? 1;
  // 다리 관절 j: 엉덩이 → 무릎 → 발목 → 발. 왼쪽만 적으면 오른쪽은 buildRig에서 뒤집어 만듭니다.
  const legs = [
    {
      name: 'leg',
      side: 1,
      pole: 1,
      hind: true,
      j: [
        [w, 0.93, 0],
        [w * 1.2, 0.635, 0.235],
        [w * 1.12, 0.29, -0.09],
        [w * 1.1, 0.055, 0.055],
      ].map((p) => p.map((v) => v * H)),
      r: [0.2 * b * lr, 0.1 * b * lr, 0.05 * lr, 0.05 * lr].map((v) => v * H),
      shinBulge: 0.08 * b * lr * H,
      toe: {
        n: 3,
        len: (o.toe ?? 0.24) * H,
        r: 0.032 * lr * H,
        spread: 0.42,
        claw: (o.claw ?? 0.07) * H,
        sickle: o.sickle ? o.sickle * H : 0,
      },
    },
  ];
  const a = o.arm ?? 0.2,
    sx = 0.15 * b,
    sy = cy - 0.12,
    sz = chz * 0.98;
  const arms = [
    {
      name: 'arm',
      side: 1,
      pole: -1,
      arm: true,
      j: [
        [sx, sy, sz],
        [sx * 1.25, sy - a * 0.72, sz - a * 0.34],
        [sx * 1.2, sy - a * 1.12, sz + a * 0.26],
        [sx * 1.1, sy - a * 1.4, sz + a * 0.42],
      ].map((p) => p.map((v) => v * H)),
      r: [0.075 * b, 0.042, 0.026, 0.02].map((v) => v * H * (o.armR ?? 1)),
      toe: {
        n: o.fingers ?? 3,
        len: a * 0.3 * H,
        r: 0.013 * H * (o.armR ?? 1),
        spread: 0.3,
        claw: a * 0.26 * H,
        hand: true,
      },
    },
  ];
  return {
    biped: true,
    H,
    spine,
    hip: 5,
    chest,
    limbs: [...legs, ...arms],
    headL: o.headL * H,
    headPitch: o.headPitch ?? 0.12,
    nTail: 9,
    nBody: 2,
    nNeck: 4,
    width: 0.3 * b * H,
  };
}

// 머리 모양: 위턱과 아래턱의 단면을 뒤통수(0)에서 주둥이 끝(1)까지 적은 목록
const theropodHead = (w = 1, h = 1, o = {}) => ({
  upper: [
    [-0.04, 0.0, 0.17 * w, 0.2 * h],
    [0.12, 0.05, 0.225 * w, 0.235 * h],
    [0.3, 0.055, 0.2 * w, 0.225 * h],
    [0.48, 0.03, 0.145 * w, 0.19 * h],
    [0.68, 0.015, 0.12 * w, 0.172 * h],
    [0.86, 0.0, 0.1 * w, 0.145 * h],
    [0.965, -0.03, 0.07 * w, 0.095 * h],
    [1, -0.045, 0.035 * w, 0.05 * h],
  ],
  lower: [
    [0.02, -0.12, 0.17 * w, 0.12 * h],
    [0.2, -0.165 * h, 0.17 * w, 0.115 * h],
    [0.45, -0.17 * h, 0.125 * w, 0.085 * h],
    [0.72, -0.165 * h, 0.1 * w, 0.07 * h],
    [0.95, -0.15 * h, 0.055 * w, 0.045 * h],
  ],
  mouthY: -0.115 * h,
  hinge: 0.16,
  eye: [0.165 * w, 0.115 * h, 0.3, 0.038],
  nostril: [0.055 * w, 0.035 * h, 0.9, 0.018],
  teeth: { n: 13, len: 0.075, r: 0.014, w: 0.092 * w },
  brow: 0.05,
  ...o,
});

// 여기부터 종별 데이터
//   ko/sci 이름과 학명, len/diet/note 이름표에 나오는 글
//   walk/run 걷기와 달리기 속도(m/s), temper 성격(brain.js 참고), carn 육식 여부
//   pattern 몸 색 무늬, scaleSize 비늘 크기, voice 울음소리의 f 음높이(Hz)와 len 길이(초)
export const SPECIES = {
  coelophysis: {
    ko: '코엘로피시스',
    sci: 'Coelophysis bauri',
    era: 'triassic',
    len: '몸길이 약 3m',
    diet: '육식',
    note: '속이 빈 가벼운 뼈로 빠르게 달리던 초기 수각류',
    ...theropod({
      H: 0.92,
      tail: 1.9,
      bulk: 0.66,
      neck: 0.72,
      neckAngle: 0.95,
      neckThick: 0.62,
      headL: 0.33,
      headPitch: 0.1,
      arm: 0.3,
      toe: 0.2,
      claw: 0.035,
      legR: 0.78,
    }),
    head: theropodHead(0.62, 0.72, {
      eye: [0.115, 0.075, 0.3, 0.05],
      teeth: { n: 15, len: 0.035, r: 0.008, w: 0.06 },
      brow: 0.02,
    }),
    walk: 1.1,
    run: 7.5,
    temper: 'skittish',
    carn: true,
    pattern: 'coelo',
    scaleSize: 0.35,
    voice: { f: 420, len: 0.5 },
  },
  plateosaurus: {
    ko: '플라테오사우루스',
    sci: 'Plateosaurus trossingensis',
    era: 'triassic',
    len: '몸길이 약 7m',
    diet: '초식',
    note: '긴 목으로 높은 잎을 뜯던 초기 대형 초식공룡',
    ...theropod({
      H: 1.75,
      tail: 1.85,
      bulk: 1.08,
      neck: 0.98,
      neckAngle: 0.78,
      neckThick: 0.72,
      headL: 0.21,
      headPitch: 0.18,
      arm: 0.44,
      armR: 1.75,
      toe: 0.19,
      claw: 0.05,
      legR: 1.12,
      chestZ: 0.74,
    }),
    head: theropodHead(0.78, 0.78, {
      eye: [0.15, 0.085, 0.34, 0.05],
      teeth: { n: 14, len: 0.028, r: 0.009, w: 0.07 },
      brow: 0.015,
    }),
    walk: 1.0,
    run: 4,
    temper: 'calm',
    carn: false,
    pattern: 'plateo',
    scaleSize: 0.55,
    voice: { f: 120, len: 1.1 },
  },
  allosaurus: {
    ko: '알로사우루스',
    sci: 'Allosaurus fragilis',
    era: 'jurassic',
    len: '몸길이 약 8.5m',
    diet: '육식',
    note: '눈 위의 뿔 모양 돌기가 특징인 쥐라기 최상위 포식자',
    ...theropod({
      H: 2.15,
      tail: 2.2,
      bulk: 0.9,
      neck: 0.54,
      neckAngle: 0.8,
      neckThick: 1.28,
      headL: 0.43,
      arm: 0.3,
      armR: 1.2,
      toe: 0.24,
      claw: 0.07,
    }),
    head: theropodHead(0.8, 0.96, {
      teeth: { n: 14, len: 0.055, r: 0.012, w: 0.075 },
      brow: 0.085,
      eye: [0.135, 0.105, 0.3, 0.036],
    }),
    walk: 1.5,
    run: 8,
    temper: 'hunter',
    carn: true,
    pattern: 'allo',
    spines: 0.05, // 등 가시의 크기(골반 높이 대비)
    scaleSize: 0.6,
    voice: { f: 85, len: 1.8 },
  },
  trex: {
    ko: '티라노사우루스',
    sci: 'Tyrannosaurus rex',
    era: 'cretaceous',
    len: '몸길이 약 12m',
    diet: '육식',
    note: '뼈까지 부수는, 육상동물 역사상 가장 강한 턱',
    ...theropod({
      H: 3.2,
      tail: 2.15,
      bulk: 1.06,
      neck: 0.47,
      neckAngle: 0.86,
      neckThick: 1.42,
      headL: 0.49,
      arm: 0.13,
      armR: 0.9,
      fingers: 2,
      toe: 0.25,
      claw: 0.065,
      legR: 1.08,
    }),
    head: theropodHead(1, 1, {
      upper: [
        [-0.06, 0.02, 0.24, 0.235],
        [0.12, 0.075, 0.325, 0.262],
        [0.28, 0.08, 0.285, 0.25],
        [0.44, 0.055, 0.185, 0.22],
        [0.62, 0.045, 0.165, 0.2],
        [0.8, 0.035, 0.155, 0.178],
        [0.93, 0.01, 0.125, 0.135],
        [1.0, -0.02, 0.065, 0.08],
      ],
      lower: [
        [0.0, -0.13, 0.24, 0.15],
        [0.2, -0.19, 0.25, 0.14],
        [0.45, -0.195, 0.175, 0.11],
        [0.72, -0.185, 0.145, 0.09],
        [0.9, -0.165, 0.11, 0.075],
        [0.97, -0.155, 0.06, 0.045],
      ],
      eye: [0.232, 0.14, 0.345, 0.034],
      nostril: [0.09, 0.085, 0.9, 0.022],
      brow: 0.095,
      teeth: { n: 12, len: 0.062, r: 0.015, w: 0.1 },
    }),
    walk: 1.7,
    run: 7,
    temper: 'hunter',
    carn: true,
    pattern: 'trex',
    scaleSize: 0.8,
    voice: { f: 52, len: 2.6 },
  },
  velociraptor: {
    ko: '벨로키랍토르',
    sci: 'Velociraptor mongoliensis',
    era: 'cretaceous',
    len: '몸길이 약 2m',
    diet: '육식',
    note: '온몸이 깃털로 덮였던 칠면조만 한 영리한 사냥꾼',
    ...theropod({
      H: 0.62,
      tail: 2.0,
      bulk: 0.74,
      neck: 0.62,
      neckAngle: 0.98,
      neckThick: 0.8,
      headL: 0.4,
      headPitch: 0.12,
      arm: 0.46,
      armR: 1.05,
      toe: 0.2,
      claw: 0.05,
      legR: 0.8,
      sickle: 0.13,
    }),
    head: theropodHead(0.6, 0.66, {
      eye: [0.115, 0.07, 0.32, 0.052],
      teeth: { n: 13, len: 0.035, r: 0.009, w: 0.055 },
      brow: 0.02,
    }),
    walk: 1.0,
    run: 8,
    temper: 'pack',
    carn: true,
    feathers: true,
    pattern: 'raptor',
    scaleSize: 0.3,
    voice: { f: 520, len: 0.45 },
  },
  brachiosaurus: {
    ko: '브라키오사우루스',
    sci: 'Brachiosaurus altithorax',
    era: 'jurassic',
    len: '몸길이 약 21m',
    diet: '초식',
    note: '앞다리가 더 길어 기린처럼 나무 꼭대기 잎을 먹던 거인',
    H: 4.8,
    width: 1.7,
    hip: 4,
    chest: 6,
    nTail: 9,
    nBody: 2,
    nNeck: 7,
    headL: 0.92,
    headPitch: 0.35,
    spine: [
      [-9.3, 1.9, 0.04, 0.05],
      [-7, 2.7, 0.16, 0.19],
      [-4.5, 3.65, 0.4, 0.46],
      [-2, 4.4, 0.85, 0.98],
      [0, 4.75, 1.2, 1.42],
      [2, 5.0, 1.5, 1.8],
      [3.9, 5.5, 1.38, 1.7],
      [5.05, 6.6, 0.86, 1.1],
      [6.0, 8.0, 0.58, 0.74],
      [6.9, 9.6, 0.44, 0.55],
      [7.65, 11.1, 0.34, 0.42],
      [8.25, 12.2, 0.25, 0.31],
    ],
    head: {
      upper: [
        [-0.05, 0, 0.17, 0.19],
        [0.15, 0.05, 0.23, 0.22],
        [0.32, 0.09, 0.21, 0.24],
        [0.5, 0.05, 0.17, 0.17],
        [0.72, -0.02, 0.18, 0.115],
        [0.93, -0.035, 0.15, 0.085],
      ],
      lower: [
        [0.02, -0.1, 0.17, 0.11],
        [0.25, -0.14, 0.17, 0.09],
        [0.55, -0.14, 0.155, 0.07],
        [0.9, -0.13, 0.13, 0.05],
      ],
      mouthY: -0.095,
      hinge: 0.2,
      eye: [0.195, 0.05, 0.27, 0.045],
      nostril: [0.09, 0.2, 0.42, 0.03],
      teeth: { n: 10, len: 0.045, r: 0.013, w: 0.13 },
      brow: 0.02,
    },
    limbs: [
      {
        name: 'leg',
        side: 1,
        pole: 1,
        hind: true,
        j: [
          [0.78, 4.2, -0.05],
          [0.98, 2.5, 0.38],
          [0.94, 0.95, -0.08],
          [0.94, 0.3, 0.04],
        ],
        r: [1.02, 0.52, 0.33, 0.36],
        shinBulge: 0.44,
        toe: { column: 0.42, nails: 4 },
      },
      {
        name: 'fore',
        side: 1,
        pole: -1,
        j: [
          [0.9, 4.75, 3.6],
          [1.12, 2.85, 3.25],
          [1.02, 1.05, 3.55],
          [1.02, 0.3, 3.6],
        ],
        r: [0.82, 0.42, 0.27, 0.3],
        shinBulge: 0.35,
        toe: { column: 0.34, nails: 1 },
      },
    ],
    walk: 1.2,
    run: 2.4,
    temper: 'giant',
    carn: false,
    pattern: 'brachio',
    scaleSize: 1.2,
    voice: { f: 38, len: 3.4 },
  },
  stegosaurus: {
    ko: '스테고사우루스',
    sci: 'Stegosaurus stenops',
    era: 'jurassic',
    len: '몸길이 약 7m',
    diet: '초식',
    note: '등의 골판과 꼬리의 가시로 몸을 지킨 갑옷 초식공룡',
    H: 2.15,
    width: 0.95,
    hip: 4,
    chest: 6,
    nTail: 8,
    nBody: 2,
    nNeck: 3,
    headL: 0.5,
    headPitch: 0.25,
    spine: [
      [-4.2, 1.75, 0.04, 0.045],
      [-3.1, 1.72, 0.14, 0.16],
      [-2, 1.82, 0.29, 0.34],
      [-1, 2.03, 0.48, 0.6],
      [0, 2.12, 0.66, 0.92],
      [1, 1.98, 0.76, 1.0],
      [1.95, 1.62, 0.6, 0.78],
      [2.5, 1.4, 0.36, 0.45],
      [2.95, 1.28, 0.24, 0.3],
      [3.35, 1.2, 0.17, 0.2],
    ],
    head: {
      upper: [
        [-0.05, 0, 0.2, 0.2],
        [0.15, 0.03, 0.21, 0.2],
        [0.4, 0.01, 0.18, 0.17],
        [0.7, -0.03, 0.13, 0.12],
        [0.95, -0.06, 0.08, 0.07],
      ],
      lower: [
        [0.02, -0.11, 0.18, 0.11],
        [0.3, -0.15, 0.16, 0.09],
        [0.65, -0.15, 0.12, 0.07],
        [0.92, -0.14, 0.075, 0.05],
      ],
      mouthY: -0.11,
      hinge: 0.25,
      eye: [0.185, 0.06, 0.33, 0.045],
      nostril: [0.05, 0.01, 0.86, 0.02],
      brow: 0.03,
      beak: 0.8,
    },
    limbs: [
      {
        name: 'leg',
        side: 1,
        pole: 1,
        hind: true,
        j: [
          [0.46, 1.85, -0.02],
          [0.6, 1.12, 0.27],
          [0.56, 0.42, -0.05],
          [0.56, 0.13, 0.05],
        ],
        r: [0.56, 0.3, 0.15, 0.17],
        shinBulge: 0.2,
        toe: { column: 0.2, nails: 3 },
      },
      {
        name: 'fore',
        side: 1,
        pole: -1,
        j: [
          [0.44, 1.4, 1.8],
          [0.68, 0.82, 1.56],
          [0.58, 0.32, 1.78],
          [0.58, 0.12, 1.84],
        ],
        r: [0.42, 0.22, 0.13, 0.15],
        shinBulge: 0.18,
        toe: { column: 0.18, nails: 4 },
      },
    ],
    plates: true,
    walk: 0.9,
    run: 2.6,
    temper: 'calm',
    carn: false,
    pattern: 'stego',
    scaleSize: 0.7,
    voice: { f: 95, len: 1.2 },
  },
  triceratops: {
    ko: '트리케라톱스',
    sci: 'Triceratops horridus',
    era: 'cretaceous',
    len: '몸길이 약 8m',
    diet: '초식',
    note: '세 개의 뿔과 거대한 프릴로 티라노에 맞선 초식공룡',
    H: 2.3,
    width: 1.15,
    hip: 3,
    chest: 5,
    nTail: 7,
    nBody: 2,
    nNeck: 2,
    headL: 1.45,
    headPitch: 0.42,
    spine: [
      [-3.5, 1.15, 0.045, 0.05],
      [-2.5, 1.45, 0.2, 0.23],
      [-1.4, 1.85, 0.45, 0.52],
      [0, 2.2, 0.84, 1.02],
      [1.2, 2.22, 1.02, 1.2],
      [2.35, 2.02, 0.88, 1.02],
      [3.0, 1.95, 0.62, 0.72],
      [3.45, 1.98, 0.46, 0.54],
    ],
    head: {
      upper: [
        [-0.05, 0.0, 0.22, 0.22],
        [0.14, 0.04, 0.25, 0.23],
        [0.32, 0.04, 0.21, 0.22],
        [0.52, 0.0, 0.155, 0.19],
        [0.72, -0.05, 0.1, 0.165],
        [0.86, -0.12, 0.06, 0.14],
        [0.95, -0.2, 0.03, 0.07],
      ],
      lower: [
        [0.03, -0.14, 0.19, 0.12],
        [0.25, -0.2, 0.17, 0.11],
        [0.5, -0.22, 0.12, 0.09],
        [0.75, -0.22, 0.06, 0.07],
      ],
      mouthY: -0.155,
      hinge: 0.3,
      eye: [0.215, 0.08, 0.3, 0.03],
      nostril: [0.085, 0.0, 0.7, 0.035],
      brow: 0.03,
      beak: 0.74,
      frill: true,
    },
    limbs: [
      {
        name: 'leg',
        side: 1,
        pole: 1,
        hind: true,
        j: [
          [0.62, 1.9, -0.02],
          [0.82, 1.2, 0.36],
          [0.78, 0.46, -0.05],
          [0.78, 0.15, 0.08],
        ],
        r: [0.66, 0.36, 0.19, 0.22],
        shinBulge: 0.27,
        toe: { column: 0.26, nails: 4 },
      },
      {
        name: 'fore',
        side: 1,
        pole: -1,
        j: [
          [0.66, 1.7, 2.15],
          [0.98, 1.02, 1.88],
          [0.86, 0.4, 2.16],
          [0.86, 0.14, 2.24],
        ],
        r: [0.54, 0.29, 0.17, 0.2],
        shinBulge: 0.24,
        toe: { column: 0.24, nails: 4 },
      },
    ],
    walk: 1.1,
    run: 6,
    temper: 'defender',
    carn: false,
    pattern: 'trike',
    scutes: 0.55, // 온몸의 큰 비늘
    scaleSize: 0.9,
    voice: { f: 70, len: 1.6 },
  },
};

// 척추 곡선(Catmull-Rom)과 뼈 목록 생성
// 설계도의 점들을 부드러운 곡선으로 잇고, 그 위에 뼈를 일정한 간격으로 놓습니다.
export function buildRig(sp) {
  const P = sp.spine,
    N = 180,
    sam = [];
  // Catmull-Rom 곡선: 점들을 모두 지나는 매끄러운 곡선 공식
  const cr = (a, b, c, d, t) =>
    0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t);
  for (let i = 0; i <= N; i++) {
    const u = (i / N) * (P.length - 1),
      k = Math.min(P.length - 2, Math.floor(u)),
      t = u - k;
    const A = P[Math.max(0, k - 1)],
      B = P[k],
      C = P[k + 1],
      D = P[Math.min(P.length - 1, k + 2)];
    sam.push(
      [0, 1, 2, 3]
        .map((j) => {
          let v = cr(A[j], B[j], C[j], D[j], t);
          return j > 1 ? Math.max(v, 0.004) : v;
        })
        .concat(u),
    );
  }
  let s = 0;
  sam[0].push(0);
  for (let i = 1; i <= N; i++) {
    s += Math.hypot(sam[i][0] - sam[i - 1][0], sam[i][1] - sam[i - 1][1]);
    sam[i].push(s);
  }
  const sAt = (u) => {
    const x = (u / (P.length - 1)) * N,
      i = Math.min(N - 1, Math.floor(x));
    return lerp(sam[i][5], sam[i + 1][5], x - i);
  };
  const at = (q) => {
    let i = 0;
    while (i < N - 1 && sam[i + 1][5] < q) i++;
    const t = (q - sam[i][5]) / (sam[i + 1][5] - sam[i][5]);
    return [0, lerp(sam[i][1], sam[i + 1][1], t), lerp(sam[i][0], sam[i + 1][0], t)];
  };
  const sh = sAt(sp.hip),
    sc = sAt(sp.chest),
    se = s,
    bones = [],
    spineJ = [];
  // 뼈 추가. parent = 부모 뼈 번호(-1이면 맨 위 뿌리)
  const add = (name, parent, head, q) => {
    bones.push({ name, parent, head, s: q });
    if (q != null) spineJ.push([q, bones.length - 1]);
    return bones.length - 1;
  };
  // 뼈의 순서: 골반(root) → 몸통 → 목 → 머리 → 턱, 그리고 골반 → 꼬리
  add('root', -1, at(sh), sh);
  let prev = 0;
  const body = [],
    neck = [],
    tail = [];
  for (let i = 1; i <= sp.nBody; i++) {
    const q = lerp(sh, sc, i / (sp.nBody + 0.35));
    prev = add('body' + i, prev, at(q), q);
    body.push(prev);
  }
  for (let i = 0; i < sp.nNeck; i++) {
    const q = lerp(sc, se, i / sp.nNeck);
    prev = add('neck' + i, prev, at(q), q);
    neck.push(prev);
  }
  const head = add('head', prev, at(se), se);
  const hb = bones[head].head,
    c = Math.cos(sp.headPitch),
    sn = Math.sin(sp.headPitch),
    L = sp.headL;
  const headToModel = (p) => [
    p[0] * L,
    hb[1] + (p[1] * c - p[2] * sn) * L,
    hb[2] + (p[2] * c + p[1] * sn) * L,
  ];
  const jaw = add('jaw', head, headToModel([0, sp.head.mouthY, sp.head.hinge * 0.55]), null);
  prev = 0;
  for (let i = 0; i < sp.nTail; i++) {
    const q = lerp(sh, 0, 0.1 + (0.9 * i) / sp.nTail);
    prev = add('tail' + i, prev, at(q), q);
    tail.push(prev);
  }
  const limbs = [];
  for (const l of sp.limbs)
    for (const side of [1, -1]) {
      const j = l.j.map((p) => [p[0] * side, p[1], p[2]]);
      const par = l.hind ? 0 : body[body.length - 1];
      const b = ['a', 'b', 'c', 'd'].map((x) => 0);
      let p = par;
      for (let k = 0; k < 4; k++) {
        p = add(l.name + (side > 0 ? 'L' : 'R') + k, p, j[k], null);
        b[k] = p;
      }
      limbs.push({ ...l, side, j, bones: b, parent: par });
    }
  spineJ.sort((a, b) => a[0] - b[0]);
  return { bones, sam, spineJ, body, neck, tail, head, jaw, limbs, sh, sc, se, headToModel, hc: c, hs: sn };
}
