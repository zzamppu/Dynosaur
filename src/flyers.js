// flyers.js: 하늘을 나는 익룡
// 익룡은 공룡과 가까운 친척이지만 공룡은 아니라서 '발견' 수에 넣지 않았습니다.
import * as THREE from 'three';
import { G } from './world.js';
// 익룡 무리: 정점 셰이더로 날갯짓
// f = 시대 설정의 flyer, (cx, cz) = 선회하는 중심(호수 근처)
export function makeFlyers(f, cx, cz) {
  const p = [],
    n = [],
    idx = [],
    a = [];
  const S = f.span / 2;
  const add = (x, y, z, fl) => {
    p.push(x, y, z);
    a.push(fl);
    return p.length / 3 - 1;
  };
  for (const s of [1, -1]) {
    const N = 16,
      rows = [];
    for (let i = 0; i <= N; i++) {
      const u = i / N,
        x = s * u * S,
        le = (u < 0.32 ? (u / 0.32) * 0.16 : 0.16 - ((u - 0.32) / 0.68) * 0.42) * S + 0.1 * S,
        te = (-0.34 + u * 0.1 + 0.09 * Math.sin(u * Math.PI * 1.0)) * S * (1 - u * 0.0),
        r = [];
      const l = le,
        t = Math.min(te, l - 0.01 - (1 - u) * 0.12 * S);
      for (let k = 0; k <= 5; k++) {
        const q = k / 5;
        r.push(add(x, Math.sin(q * Math.PI) * 0.035 * S * (1 - u * 0.4), l + (t - l) * q, u));
      }
      rows.push(r);
    }
    for (let i = 0; i < N; i++)
      for (let k = 0; k < 5; k++) {
        const A = rows[i][k],
          B = rows[i][k + 1],
          C = rows[i + 1][k],
          D = rows[i + 1][k + 1];
        idx.push(A, C, B, B, C, D);
      }
  }
  const tube = (P, sg = 8) => {
    const rows = [];
    P.forEach(([y, z, rx, ry]) => {
      const r = [];
      for (let k = 0; k <= sg; k++) {
        const t = (k / sg) * 6.283;
        r.push(add(Math.cos(t) * rx * S, (y + Math.sin(t) * ry) * S, z * S, 0));
      }
      rows.push(r);
    });
    for (let i = 0; i < rows.length - 1; i++)
      for (let k = 0; k < sg; k++)
        idx.push(
          rows[i][k],
          rows[i][k + 1],
          rows[i + 1][k],
          rows[i + 1][k],
          rows[i][k + 1],
          rows[i + 1][k + 1],
        );
  };
  tube([
    [0, -0.34, 0.004, 0.004],
    [0, -0.26, 0.045, 0.04],
    [0.0, -0.05, 0.085, 0.085],
    [0.0, 0.12, 0.075, 0.08],
    [0.03, 0.22, 0.035, 0.045],
    [0.06, 0.36, 0.028, 0.034],
    [0.07, 0.44, 0.045, 0.055],
    [0.055, 0.54, 0.026, 0.035],
    [0.035, 0.78, 0.004, 0.008],
  ]);
  tube([
    [0.09, 0.46, 0.012, 0.03],
    [0.15, 0.32, 0.006, 0.022],
    [0.19, 0.2, 0.001, 0.004],
  ]);
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('aF', new THREE.Float32BufferAttribute(a, 1));
  g.setIndex(idx);
  g.computeVertexNormals();
  const m = new THREE.MeshStandardMaterial({
    color: new THREE.Color(...f.col),
    roughness: 0.75,
    side: THREE.DoubleSide,
  });
  m.onBeforeCompile = (s) => {
    s.uniforms.uT = G.time;
    const v = `float fk=sin(uT*.23+aP*3.)*.5+.5;float fw=sin(uT*${(7.5 / Math.pow(f.span, 0.55)).toFixed(2)}+aP-aF*1.1)*smoothstep(.35,.7,fk)*.62+.12;`;
    s.vertexShader = s.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute float aF;attribute float aP;uniform float uT;varying float vF;',
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>\nvF=aF;${v}float sx=abs(position.x);transformed.y+=sin(fw)*sx*1.0;transformed.x*=mix(1.,cos(fw),.9);`,
      );
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vF;')
      .replace(
        '#include <color_fragment>',
        'diffuseColor.rgb*=mix(1.,.62,smoothstep(.0,.2,vF))*(.8+.2*sin(vF*60.));',
      )
      .replace(
        '#include <opaque_fragment>',
        'outgoingLight+=diffuseColor.rgb*smoothstep(.05,.2,vF)*directionalLights[0].color*.10;\n#include <opaque_fragment>',
      );
  };
  g.setAttribute(
    'aP',
    new THREE.InstancedBufferAttribute(
      new Float32Array(f.n).map(() => Math.random() * 6.28),
      1,
    ),
  );
  const im = new THREE.InstancedMesh(g, m, f.n);
  im.frustumCulled = false;
  // 한 마리씩: a 각도, r 도는 반지름, h 높이, v 속도, d 도는 방향
  const B = Array.from({ length: f.n }, (_, i) => ({
    a: Math.random() * 6.28,
    r: 28 + Math.random() * 70,
    h: f.h * (0.7 + Math.random() * 0.8),
    v: (5 + Math.random() * 3) * Math.pow(f.span, 0.25),
    o: Math.random() * 9,
    d: i % 3 ? 1 : -1,
  }));
  const M = new THREE.Matrix4(),
    e = new THREE.Euler(),
    q = new THREE.Quaternion(),
    one = new THREE.Vector3(1, 1, 1),
    P = new THREE.Vector3();
  // 매 프레임 원을 그리며 날고, 도는 쪽으로 몸을 기울입니다.
  im.tick = (dt, t) => {
    B.forEach((b, i) => {
      b.a += ((b.d * b.v) / b.r) * dt;
      const r = b.r + Math.sin(t * 0.11 + b.o) * 14;
      P.set(cx + Math.cos(b.a) * r * 1.4, b.h + Math.sin(t * 0.19 + b.o) * 5, cz + Math.sin(b.a) * r);
      const yaw = Math.atan2(-Math.sin(b.a) * 1.4 * b.d, Math.cos(b.a) * b.d);
      e.set(-Math.cos(t * 0.19 + b.o) * 0.12, yaw, b.d * 0.42 * (28 / b.r + 0.25) * 1, 'YXZ');
      M.compose(P, q.setFromEuler(e), one);
      im.setMatrixAt(i, M);
    });
    im.instanceMatrix.needsUpdate = true;
  };
  return im;
}
