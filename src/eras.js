// ============================================================
// eras.js: 시대별 설정표. 숫자만 바꿔도 세계가 달라져서 실험하기 가장 좋은 파일입니다!
// 저장하면 브라우저가 자동으로 새로고침됩니다.
//
//   mya, tag, desc    카드에 나오는 글
//   accent            그 시대의 강조 색
//   seed              지형을 만드는 씨앗 숫자. 바꾸면 완전히 다른 땅이 나옵니다.
//   sun               az 방위각, el 고도(낮을수록 노을), col 색, int 세기
//   sky               zen 머리 위 색, hor 지평선 색, glow 태양 주변 빛, cover 구름, cloud 구름 색
//   fog               col 안개 색, den 안개 농도, k 높이에 따라 옅어지는 정도
//   env, exposure     주변 빛의 세기, 사진의 노출처럼 화면 전체의 밝기
//   grade             최종 색감 [빨강, 초록, 파랑]
//   ground            a·b·c 땅 텍스처 번호, ca·cb·cc 각각의 색
//   water             물 색
//   terrain           지형 종류: desert 사막, valley 계곡, plains 평원
//   mist, dust        땅에 깔리는 안개, 떠다니는 먼지 색
//   flora             식물과 바위의 수 또는 밀도
//   leaf              잎 색
//   dinos             [종 이름, 마리 수, 육식이면 1]
//   flyer             익룡: n 마리 수, span 날개폭(m), h 나는 높이(m), col 색
// 색은 [빨강, 초록, 파랑]이고 대부분 0~1입니다. 1보다 크면 그만큼 눈부신 빛이에요.
// ============================================================
export const ERAS = [
  {
    id: 'triassic',
    ko: '트라이아스기',
    en: 'TRIASSIC',
    mya: '2억 5190만 – 2억 140만 년 전',
    tag: '붉은 사막, 첫 공룡의 시대',
    desc: '하나로 뭉친 대륙 판게아. 메마른 붉은 땅의 오아시스 곁에서 최초의 공룡들이 태어났다.',
    accent: '#ff9a5a',
    seed: 11,
    sun: { az: -108, el: 30, col: [1, 0.8, 0.58], int: 4.6 },
    sky: {
      zen: [0.1, 0.22, 0.44],
      hor: [0.72, 0.6, 0.48],
      glow: [1.3, 0.72, 0.36],
      cover: 0.6,
      cloud: [1, 0.93, 0.86],
    },
    fog: { col: [0.62, 0.48, 0.37], den: 0.0014, k: 0.022 },
    env: 0.8,
    exposure: 0.86,
    grade: [1.05, 1, 0.93],
    ground: {
      a: 0,
      b: 1,
      c: 2,
      ca: [0.52, 0.29, 0.16],
      cb: [0.4, 0.21, 0.12],
      cc: [0.47, 0.25, 0.15],
      strata: 1,
    },
    water: [0.05, 0.13, 0.12],
    terrain: 'desert',
    mist: 0.0,
    dust: [1, 0.75, 0.5],
    flora: {
      conifer: 70,
      fernTree: 26,
      cycad: 260,
      deadTree: 22,
      rock: 460,
      fern: 0.42,
      horsetail: 0.5,
      low: 0.6,
      nearWater: true,
    },
    leaf: [0.92, 0.92, 0.62],
    dinos: [
      ['plateosaurus', 5, 0],
      ['coelophysis', 8, 1],
    ],
    flyer: { n: 5, span: 1.3, h: 22, col: [0.36, 0.24, 0.15] },
  },
  {
    id: 'jurassic',
    ko: '쥐라기',
    en: 'JURASSIC',
    mya: '2억 140만 – 1억 4500만 년 전',
    tag: '거인들이 거닐던 안개 숲',
    desc: '습하고 따뜻한 거대한 숲. 키가 20미터를 넘는 침엽수 사이로 역사상 가장 큰 동물들이 걸어 다닌다.',
    accent: '#9fd68a',
    seed: 23,
    sun: { az: -74, el: 30, col: [1, 0.88, 0.7], int: 4.4 },
    sky: {
      zen: [0.13, 0.27, 0.42],
      hor: [0.66, 0.72, 0.7],
      glow: [1.05, 0.86, 0.58],
      cover: 0.52,
      cloud: [1, 0.97, 0.92],
    },
    fog: { col: [0.5, 0.57, 0.54], den: 0.0025, k: 0.035 },
    env: 1,
    exposure: 0.95,
    grade: [0.98, 1.02, 0.98],
    ground: {
      a: 3,
      b: 1,
      c: 2,
      ca: [0.19, 0.165, 0.1],
      cb: [0.22, 0.165, 0.11],
      cc: [0.3, 0.29, 0.26],
      strata: 0,
      moss: 0.6,
    },
    water: [0.035, 0.1, 0.075],
    terrain: 'valley',
    mist: 1,
    dust: [1, 0.95, 0.75],
    flora: {
      conifer: 420,
      redwood: 230,
      fernTree: 210,
      cycad: 170,
      deadTree: 30,
      rock: 130,
      fern: 1.6,
      horsetail: 0.8,
      low: 1.7,
    },
    leaf: [0.72, 0.95, 0.62],
    dinos: [
      ['brachiosaurus', 4, 0],
      ['stegosaurus', 4, 0],
      ['allosaurus', 2, 1],
    ],
    flyer: { n: 9, span: 1.6, h: 26, col: [0.2, 0.16, 0.13] },
  },
  {
    id: 'cretaceous',
    ko: '백악기',
    en: 'CRETACEOUS',
    mya: '1억 4500만 – 6600만 년 전',
    tag: '폭군과 꽃, 그리고 화산',
    desc: '꽃이 피기 시작한 평원 너머로 화산이 연기를 뿜는다. 티라노사우루스가 지배하는 마지막 공룡의 시대.',
    accent: '#ff6f4d',
    seed: 37,
    sun: { az: -106, el: 17, col: [1, 0.66, 0.38], int: 4.8 },
    sky: {
      zen: [0.12, 0.18, 0.36],
      hor: [0.8, 0.52, 0.36],
      glow: [1.7, 0.68, 0.25],
      cover: 0.47,
      cloud: [1, 0.8, 0.66],
    },
    fog: { col: [0.54, 0.4, 0.34], den: 0.0016, k: 0.024 },
    env: 1.15,
    exposure: 1.22,
    grade: [1.05, 0.99, 0.95],
    ground: {
      a: 4,
      b: 1,
      c: 2,
      ca: [0.25, 0.25, 0.12],
      cb: [0.3, 0.21, 0.13],
      cc: [0.26, 0.235, 0.21],
      strata: 0,
      moss: 0.35,
    },
    water: [0.04, 0.09, 0.09],
    terrain: 'plains',
    mist: 0.25,
    dust: [1, 0.7, 0.4],
    volcano: true,
    flora: {
      broadleaf: 190,
      redwood: 70,
      palm: 110,
      fernTree: 60,
      cycad: 90,
      deadTree: 18,
      rock: 150,
      fern: 1.1,
      horsetail: 0.6,
      low: 1.6,
      flower: 1,
    },
    leaf: [0.92, 0.95, 0.58],
    dinos: [
      ['triceratops', 5, 0],
      ['trex', 2, 1],
      ['velociraptor', 6, 1],
    ],
    flyer: { n: 6, span: 5.5, h: 42, col: [0.42, 0.34, 0.27] },
  },
];
