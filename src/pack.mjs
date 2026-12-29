// ============================================================
// pack.mjs: 공룡 모델 파일을 작게 접고(pack) 다시 펴는(unpack) 도구
//
// 왜 필요할까요? 접지 않은 모델 여덟 개는 약 46MB라서 첫 입장이 느립니다. 접으면 약 9MB가 됩니다.
//   pack    tools/bake.mjs가 파일을 저장할 때 씁니다(내 컴퓨터에서)
//   unpack  src/dino.js가 파일을 읽을 때 씁니다(방문자의 브라우저에서)
//
// 줄이는 방법
//   1. 위치를 소수(4바이트) 대신 0~65535의 정수(2바이트)로 적습니다. 오차는 1mm보다 작습니다.
//   2. 값을 그대로 적지 않고 '바로 앞 값과의 차이'를 적습니다. 이웃한 점끼리는 비슷해서 작은 수가 됩니다.
//   3. 같은 종류의 바이트끼리 모읍니다. 비슷한 수가 이어질수록 gzip이 훨씬 잘 줄입니다.
//   4. 마지막에 gzip으로 압축합니다. 브라우저에는 이것을 푸는 기능이 들어 있습니다.
//
// 풀고 난 파일 구조: [머리말 길이 4바이트][머리말 JSON][모델마다: 위치, 색과 뼈 정보, 삼각형 번호]
// ============================================================

// 점마다 4바이트씩 있는 정보: 법선, 색, 보조값, 뼈 번호, 뼈 무게
const QUADS = ['nr', 'c', 'a', 'si', 'sw'];

// 음수를 양수로 바꾸는 규칙(지그재그): 0, -1, 1, -2, 2 → 0, 1, 2, 3, 4
const zig = (d) => ((d << 1) ^ (d >> 31)) >>> 0,
  zag = (z) => (z >>> 1) ^ -(z & 1);

// lods = [{ p: Float32Array(점 x 3), nr, c, a, si, sw: 바이트 배열(점 x 4), i: Uint32Array(삼각형 x 3) }]
// 돌려주는 값은 아직 gzip을 하지 않은 바이트입니다.
export function pack(name, lods) {
  const planes = [],
    head = { v: 2, name, lods: [] };
  for (const l of lods) {
    const n = l.p.length / 3,
      min = [],
      size = [];
    for (let c = 0; c < 3; c++) {
      let a = Infinity,
        b = -Infinity;
      for (let i = c; i < l.p.length; i += 3) {
        a = Math.min(a, l.p[i]);
        b = Math.max(b, l.p[i]);
      }
      min.push(a);
      size.push(b - a || 1);
      const lo = new Uint8Array(n),
        hi = new Uint8Array(n);
      for (let i = 0, prev = 0; i < n; i++) {
        const q = Math.round(((l.p[i * 3 + c] - a) / size[c]) * 65535),
          // 차이도 16비트 안에서 돌고 돌게 해 2바이트에 담습니다.
          z = zig(((q - prev) << 16) >> 16);
        prev = q;
        lo[i] = z;
        hi[i] = z >> 8;
      }
      planes.push(lo, hi);
    }
    for (const k of QUADS) {
      const A = new Uint8Array(l[k].buffer, l[k].byteOffset, n * 4);
      for (let c = 0; c < 4; c++) {
        const o = new Uint8Array(n);
        for (let i = 0, prev = 0; i < n; i++) {
          o[i] = A[i * 4 + c] - prev;
          prev = A[i * 4 + c];
        }
        planes.push(o);
      }
    }
    const m = l.i.length,
      b = [0, 1, 2].map(() => new Uint8Array(m));
    for (let i = 0, prev = 0; i < m; i++) {
      const z = zig(l.i[i] - prev);
      if (z >= 1 << 24) throw new Error(name + ': 점이 너무 많아 접을 수 없습니다');
      prev = l.i[i];
      for (let k = 0; k < 3; k++) b[k][i] = z >>> (8 * k);
    }
    planes.push(...b);
    head.lods.push({ n, ni: m, min, size });
  }
  const j = new TextEncoder().encode(JSON.stringify(head)),
    out = new Uint8Array(4 + j.length + planes.reduce((s, x) => s + x.length, 0));
  new DataView(out.buffer).setUint32(0, j.length, true);
  out.set(j, 4);
  let o = 4 + j.length;
  for (const x of planes) {
    out.set(x, o);
    o += x.length;
  }
  return out;
}

// pack을 거꾸로 되돌립니다. buf = gzip을 푼 ArrayBuffer
export function unpack(buf) {
  const len = new DataView(buf).getUint32(0, true),
    head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, len)));
  let o = 4 + len;
  const take = (n) => new Uint8Array(buf, (o += n) - n, n);
  return head.lods.map(({ n, ni, min, size }) => {
    const l = { p: new Float32Array(n * 3) };
    for (let c = 0; c < 3; c++) {
      const lo = take(n),
        hi = take(n);
      for (let i = 0, q = 0; i < n; i++) {
        q = (q + zag(lo[i] | (hi[i] << 8))) & 65535;
        l.p[i * 3 + c] = min[c] + (q / 65535) * size[c];
      }
    }
    for (const k of QUADS) {
      const A = new Uint8Array(n * 4);
      for (let c = 0; c < 4; c++) {
        const s = take(n);
        for (let i = 0, v = 0; i < n; i++) A[i * 4 + c] = v = (v + s[i]) & 255;
      }
      // 법선과 보조값은 음수도 있는 형식(-127~127)으로 읽습니다.
      l[k] = k == 'nr' || k == 'a' ? new Int8Array(A.buffer) : A;
    }
    l.i = new Uint32Array(ni);
    const a = take(ni),
      b = take(ni),
      c = take(ni);
    for (let i = 0, v = 0; i < ni; i++) l.i[i] = v += zag(a[i] | (b[i] << 8) | (c[i] << 16));
    return l;
  });
}
