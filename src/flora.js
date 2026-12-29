// ============================================================
// flora.js: 나무, 풀, 바위
//
// 수만 포기의 풀을 빠르게 그리는 비결 세 가지
//   1. 인스턴싱: 모양 하나를 GPU에 올리고 '위치만 바꿔 여러 번' 그립니다(InstancedMesh).
//   2. LOD: 가까운 나무는 정밀한 모델, 먼 나무는 간단한 모델
//   3. 순환 배치: 풀은 플레이어 주변에만 있습니다. 걸으면 뒤쪽 풀이 앞쪽으로 옮겨 와요.
// ============================================================
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { G, rng, n2, fbm, SIZE, RES, BOUND, LAKE, noiseTex } from './world.js';
const V = THREE.Vector3,
  clamp = THREE.MathUtils.clamp,
  lerp = THREE.MathUtils.lerp;
// ── 잎 텍스처 (캔버스 드로잉) ──
const texC = {};
// 잎 그림을 캔버스에 직접 그립니다. 빈 곳은 투명해서 네모난 판이 잎 모양으로 보입니다.
function leafTex(kind) {
  if (texC[kind]) return texC[kind];
  const S = 512,
    c = document.createElement('canvas');
  c.width = c.height = S;
  const x = c.getContext('2d'),
    R = rng(kind.length * 77 + kind.charCodeAt(0));
  const g = (a, l, s = 0) => `hsl(${a + R() * 14 - 7 + s},${lerp(38, 58, R())}%,${l * (0.75 + R() * 0.5)}%)`;
  const blade = (px, py, a, len, w, col, bend = 0) => {
    const dx = Math.cos(a),
      dy = Math.sin(a),
      nx = -dy,
      ny = dx,
      mx = px + dx * len * 0.45 + nx * bend * len,
      my = py + dy * len * 0.45 + ny * bend * len,
      ex = px + dx * len + nx * bend * len * 2.2,
      ey = py + dy * len + ny * bend * len * 2.2;
    x.fillStyle = col;
    x.beginPath();
    x.moveTo(px, py);
    x.quadraticCurveTo(mx + nx * w, my + ny * w, ex, ey);
    x.quadraticCurveTo(mx - nx * w, my - ny * w, px, py);
    x.fill();
    x.strokeStyle = 'rgba(255,255,190,.16)';
    x.lineWidth = Math.max(1, w * 0.12);
    x.beginPath();
    x.moveTo(px, py);
    x.quadraticCurveTo(mx, my, ex, ey);
    x.stroke();
  };
  // 텍스처 아래(v=0)가 줄기 쪽
  if (kind == 'fern' || kind == 'palm' || kind == 'cycad') {
    const n = kind == 'fern' ? 25 : kind == 'palm' ? 38 : 44;
    for (let i = n; i >= 0; i--) {
      const f = i / n,
        y = S * (0.985 - f * 0.96);
      const L =
        S *
        (kind == 'fern'
          ? 0.44 * Math.pow(Math.sin(Math.PI * Math.min(1, f * 0.86 + 0.13)), 0.75)
          : kind == 'palm'
            ? 0.47 * Math.pow(Math.sin(Math.PI * (f * 0.8 + 0.17)), 0.55)
            : 0.42 * Math.pow(Math.sin(Math.PI * (f * 0.86 + 0.1)), 0.5));
      const up = kind == 'fern' ? 0.32 + f * 0.35 : kind == 'palm' ? 0.62 + f * 0.5 : 0.42 + f * 0.55;
      for (const s of [-1, 1]) {
        const a = s < 0 ? Math.PI + up : -up;
        if (kind == 'fern') {
          const m = 17;
          for (let k = 0; k < m; k++) {
            const q = (k + 0.5) / m,
              px = S / 2 + Math.cos(a) * L * q,
              py = y + Math.sin(a) * L * q,
              l2 = L * 0.052 * Math.pow(1 - q, 0.4) + 4.5;
            for (const t of [-1, 1]) blade(px, py, a + t * 1.05, l2, l2 * 0.3, g(92, 27), 0);
          }
          x.strokeStyle = '#46501f';
          x.lineWidth = 2;
          x.beginPath();
          x.moveTo(S / 2, y);
          x.lineTo(S / 2 + Math.cos(a) * L * 0.95, y + Math.sin(a) * L * 0.95);
          x.stroke();
        } else
          blade(
            S / 2,
            y,
            a + (R() - 0.5) * 0.08,
            L,
            kind == 'palm' ? S * 0.013 : S * 0.0095,
            g(kind == 'palm' ? 84 : 98, 25),
            s * -0.05,
          );
      }
    }
    x.strokeStyle = kind == 'cycad' ? '#5c5a2a' : '#5d5428';
    x.lineWidth = kind == 'fern' ? 5 : 7;
    x.beginPath();
    x.moveTo(S / 2, S);
    x.lineTo(S / 2, S * 0.04);
    x.stroke();
  }
  if (kind == 'conifer' || kind == 'arauc') {
    const twig = (px, py, a, L, d) => {
      x.strokeStyle = '#4a3a24';
      x.lineWidth = d ? 2 : 5;
      x.beginPath();
      x.moveTo(px, py);
      x.lineTo(px + Math.cos(a) * L, py + Math.sin(a) * L);
      x.stroke();
      const n = Math.floor(L / (kind == 'arauc' ? 5 : 3.6));
      for (let i = 0; i < n; i++) {
        const f = i / n,
          qx = px + Math.cos(a) * L * f,
          qy = py + Math.sin(a) * L * f;
        for (const t of [-1, 1])
          blade(
            qx,
            qy,
            a + t * (kind == 'arauc' ? 0.62 : 0.95) + (R() - 0.5) * 0.3,
            (kind == 'arauc' ? 19 : 17) * (1.1 - f * 0.4),
            kind == 'arauc' ? 5 : 2.6,
            g(104, 19 + f * 7),
          );
      }
    };
    for (let i = 0; i < 15; i++) {
      const f = i / 15,
        y = S * (0.96 - f * 0.86),
        L = S * 0.44 * Math.pow(1 - f, 0.55) * (0.8 + R() * 0.3);
      for (const s of [-1, 1]) twig(S / 2, y, s < 0 ? Math.PI + 0.62 + R() * 0.15 : -0.62 - R() * 0.15, L, 1);
    }
    twig(S / 2, S, -Math.PI / 2, S * 0.95, 0);
  }
  if (kind == 'broad' || kind == 'flower') {
    for (let k = 0; k < 7; k++) {
      const a = -Math.PI / 2 + (k - 3) * 0.36,
        L = S * (0.62 + R() * 0.25);
      x.strokeStyle = '#4b3c26';
      x.lineWidth = 4;
      x.beginPath();
      x.moveTo(S / 2, S);
      x.lineTo(S / 2 + Math.cos(a) * L * 0.8, S + Math.sin(a) * L);
      x.stroke();
      for (let i = 0; i < 22; i++) {
        const f = 0.22 + 0.78 * R(),
          px = S / 2 + Math.cos(a) * L * 0.8 * f + (R() - 0.5) * 50,
          py = S + Math.sin(a) * L * f + (R() - 0.5) * 50;
        blade(
          px,
          py,
          a + (R() - 0.5) * 2.6,
          44 + R() * 30,
          15 + R() * 7,
          g(88, 24 + f * 8),
          (R() - 0.5) * 0.2,
        );
      }
    }
    if (kind == 'flower')
      for (let i = 0; i < 13; i++) {
        const px = S * (0.2 + R() * 0.6),
          py = S * (0.12 + R() * 0.5),
          r = 17 + R() * 13;
        for (let p = 0; p < 7; p++)
          blade(
            px,
            py,
            (p / 7) * 6.28 + R() * 0.3,
            r * 1.5,
            r * 0.55,
            `hsl(${340 + R() * 30},${30 + R() * 35}%,${80 + R() * 12}%)`,
          );
        x.fillStyle = '#d9a93a';
        x.beginPath();
        x.arc(px, py, r * 0.32, 0, 7);
        x.fill();
      }
  }
  if (kind == 'low') {
    for (let i = 0; i < 46; i++) {
      const px = S * (0.12 + R() * 0.76),
        a = -Math.PI / 2 + (px / S - 0.5) * 1.1 + (R() - 0.5) * 0.5,
        L = S * (0.35 + R() * 0.6);
      blade(px, S, a, L, 5 + R() * 8, g(82, 27), (R() - 0.5) * 0.25);
    }
  }
  if (kind == 'horse') {
    for (let i = 0; i < 7; i++) {
      const px = S * (0.14 + i * 0.12 + R() * 0.04),
        L = S * (0.6 + R() * 0.36);
      x.strokeStyle = g(100, 26);
      x.lineWidth = 9;
      x.beginPath();
      x.moveTo(px, S);
      x.lineTo(px + (R() - 0.5) * 20, S - L);
      x.stroke();
      for (let k = 1; k < 12; k++) {
        const y = S - (L * k) / 12,
          l = 34 * (1.15 - k / 12);
        x.fillStyle = '#3a3a1a';
        x.fillRect(px - 6, y, 12, 4);
        for (const s of [-1, 1])
          for (let q = 0; q < 3; q++)
            blade(px, y, s < 0 ? Math.PI + 0.35 + q * 0.25 : -0.35 - q * 0.25, l, 2.4, g(100, 28));
      }
    }
  }
  const im = x.getImageData(0, 0, S, S),
    d = im.data;
  let r = 0,
    gg = 0,
    b = 0,
    n = 0;
  for (let i = 0; i < d.length; i += 4)
    if (d[i + 3] > 200) {
      r += d[i];
      gg += d[i + 1];
      b += d[i + 2];
      n++;
    }
  r /= n;
  gg /= n;
  b /= n;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3] / 255;
    if (a < 0.98) {
      d[i] = lerp(r, d[i], a * a);
      d[i + 1] = lerp(gg, d[i + 1], a * a);
      d[i + 2] = lerp(b, d[i + 2], a * a);
    }
  }
  const flip = new Uint8Array(d.length);
  for (let y = 0; y < S; y++) flip.set(d.subarray((S - 1 - y) * S * 4, (S - y) * S * 4), y * S * 4);
  const t = new THREE.DataTexture(flip, S, S);
  t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return (texC[kind] = t);
}

// WIND = 바람에 흔들리는 움직임, LEAFDIR = 잎이 햇빛을 받을 때의 계산(둘 다 GPU 코드)
const WIND = `vec3 windOff(vec3 w,float a,float t){float g=sin(w.x*.045+w.z*.03+t*.7)*.5+.5;float s=sin(t*1.3+w.x*.21+w.z*.17)+.5*sin(t*2.9+w.x*.6+w.y*.4)+.22*sin(t*6.1+w.z*1.9+w.x*1.3);return vec3(s*.8+.5*g,-.12*abs(s),s*.45)*a*(.35+.9*g);}`;
const LEAFDIR = `#undef RE_Direct
void RE_Direct_Leaf(const in IncidentLight dl,const in vec3 gp,const in vec3 gn,const in vec3 gv,const in vec3 gc,const in PhysicalMaterial m,inout ReflectedLight rl){RE_Direct_Physical(dl,gp,gn,gv,gc,m,rl);float w=saturate(-dot(gn,dl.direction)*.7+.3),b=pow(saturate(dot(-gv,dl.direction)),4.);rl.directDiffuse+=dl.color*m.diffuseContribution*vec3(.95,1.1,.38)*(w*.24+b*.34)*RECIPROCAL_PI;}
#define RE_Direct RE_Direct_Leaf`;
// 잎 셰이더에 바람을 넣고, 풀은 플레이어가 지나가면 옆으로 눕게 합니다.
function patchLeaf(s, ground, terrain, depth) {
  s.uniforms.uT = G.time;
  s.uniforms.uPl = G.player;
  if (terrain) s.uniforms.tH = { value: terrain.hTex };
  s.vertexShader = s.vertexShader
    .replace(
      '#include <common>',
      `#include <common>\nattribute vec4 aD;uniform float uT;uniform vec3 uPl;varying vec4 vD;${WIND}`,
    )
    .replace(
      '#include <project_vertex>',
      `mat4 iMt=mat4(1.);\n#ifdef USE_INSTANCING\niMt=instanceMatrix;\n#endif
 vec4 wp=modelMatrix*iMt*vec4(transformed,1.);vD=aD;wp.xyz+=windOff(wp.xyz,aD.x,uT);
 ${ground ? `vec2 pd=wp.xz-uPl.xz;float pl=length(pd);wp.xz+=pd/max(pl,.1)*smoothstep(1.1,.1,pl)*aD.x*2.2;wp.y-=smoothstep(1.,.1,pl)*aD.x*1.4;` : ''}
 vec4 mvPosition=viewMatrix*wp;gl_Position=projectionMatrix*mvPosition;`,
    );
  if (depth)
    s.vertexShader = s.vertexShader.replace(
      'vHighPrecisionZW = gl_Position.zw;',
      'vHighPrecisionZW = gl_Position.zw;',
    );
}
// 잎의 재질
function leafMat(kind, tint, ground) {
  const m = new THREE.MeshStandardMaterial({
    map: leafTex(kind),
    alphaTest: 0.5,
    side: THREE.DoubleSide,
    roughness: 0.62,
    color: new THREE.Color(...tint),
  });
  m.alphaToCoverage = true;
  m.onBeforeCompile = (s) => {
    patchLeaf(s, ground);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec4 vD;')
      .replace(
        '#include <lights_physical_pars_fragment>',
        '#include <lights_physical_pars_fragment>\n' + LEAFDIR,
      )
      .replace(
        '#include <alphatest_fragment>',
        `{vec2 tx=vMapUv*512.;float lod=max(0.,.5*log2(max(dot(dFdx(tx),dFdx(tx)),dot(dFdy(tx),dFdy(tx)))));float a=diffuseColor.a*(1.+lod*.13);a=(a-.45)/max(fwidth(a),.0001)+.5;if(a<.02)discard;diffuseColor.a=clamp(a,0.,1.);}diffuseColor.rgb*=vD.y*(1.+vD.w*vec3(.35,.05,-.25));`,
      )
      .replace(
        '#include <normal_fragment_begin>',
        'vec3 normal=normalize(vNormal);vec3 nonPerturbedNormal=normal;float faceDirection=1.;',
      )
      .replace(
        '#include <aomap_fragment>',
        'reflectedLight.indirectDiffuse*=vD.z;reflectedLight.indirectSpecular*=vD.z*.5;reflectedLight.directSpecular*=.55;',
      );
  };
  m.customProgramCacheKey = () => 'leaf' + +!!ground;
  return m;
}
// 그림자용 재질. 이게 없으면 잎 그림자가 네모난 판으로 나옵니다.
function leafDepth(kind, ground) {
  const m = new THREE.MeshDepthMaterial({ map: leafTex(kind), alphaTest: 0.42, side: THREE.DoubleSide });
  m.onBeforeCompile = (s) => {
    patchLeaf(s, ground, null, true);
    s.fragmentShader = s.fragmentShader.replace(
      '#include <alphatest_fragment>',
      'if(diffuseColor.a<.4)discard;',
    );
  };
  m.customProgramCacheKey = () => 'leafD' + +!!ground;
  return m;
}
// 나무껍질의 재질
function barkMat(col, scaly) {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.95, color: new THREE.Color(...col) });
  m.onBeforeCompile = (s) => {
    patchLeaf(s, false);
    s.uniforms.tN = { value: noiseTex() };
    s.vertexShader = s.vertexShader
      .replace('varying vec4 vD;', 'varying vec4 vD;varying vec2 vB;varying vec3 vBP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvB=uv;vBP=position;');
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\nvarying vec4 vD;varying vec2 vB;varying vec3 vBP;uniform sampler2D tN;float bk(vec2 u){${scaly ? 'vec2 q=u*vec2(10.,3.2);q.x+=.5*mod(floor(q.y),2.);vec2 f=fract(q)-.5;return smoothstep(.75,.1,length(f*vec2(1.,1.5)))*.8+texture2D(tN,u*.7).b*.35;' : 'float a=texture2D(tN,u*vec2(1.,.09)).b,b=texture2D(tN,u*vec2(2.,.23)+.4).b;return smoothstep(.22,.62,1.-abs(a*2.-1.)*1.5)*.0+(1.-abs(a-.5)*3.2)*-.45+.6+b*.45;'}}`,
      )
      .replace(
        '#include <color_fragment>',
        'float bh=bk(vB);diffuseColor.rgb*=(.35+.95*bh)*(.75+.5*texture2D(tN,vB*.13).r)*vD.y;diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.09,.12,.04),smoothstep(.55,.75,texture2D(tN,vB*.21+.2).g)*' +
          (scaly ? '.2' : '.45') +
          ');',
      )
      .replace(
        '#include <normal_fragment_maps>',
        '{vec2 e=vec2(.012,0.);float hx=dFdx(bh),hy=dFdy(bh);vec3 sx=dFdx(-vViewPosition),sy=dFdy(-vViewPosition);vec3 r1=cross(sy,normal),r2=cross(normal,sx);float det=dot(sx,r1);normal=normalize(abs(det)*normal-sign(det)*(hx*r1+hy*r2)*.05);}',
      )
      .replace(
        '#include <aomap_fragment>',
        'reflectedLight.indirectDiffuse*=vD.z*(.5+.5*bh);reflectedLight.indirectSpecular*=.4;',
      );
  };
  m.customProgramCacheKey = () => 'bark' + scaly;
  return m;
}

// ── 형상 빌더 ──
// 3D 모양을 직접 쌓는 도구. p = 점의 위치, n = 면의 방향, u = 텍스처 좌표, d = 바람·밝기 정보, i = 삼각형 목록
class Geo {
  constructor() {
    this.p = [];
    this.n = [];
    this.u = [];
    this.d = [];
    this.i = [];
  }
  v(p, n, u, d) {
    this.p.push(p.x, p.y, p.z);
    this.n.push(n.x, n.y, n.z);
    this.u.push(u[0], u[1]);
    this.d.push(...d);
    return this.p.length / 3 - 1;
  }
  // 점을 따라가는 관: 줄기와 가지
  tube(pts, rad, sg, w0 = 0, w1 = 0) {
    const rows = [];
    let L = 0;
    const ref = new V(1, 0, 0);
    for (let i = 0; i < pts.length; i++) {
      if (i) L += pts[i].distanceTo(pts[i - 1]);
      const t = pts[Math.min(i + 1, pts.length - 1)]
          .clone()
          .sub(pts[Math.max(0, i - 1)])
          .normalize(),
        a = new V().crossVectors(t, Math.abs(t.x) > 0.9 ? new V(0, 0, 1) : ref).normalize(),
        b = new V().crossVectors(t, a),
        r = [];
      const f = i / (pts.length - 1);
      for (let k = 0; k <= sg; k++) {
        const th = (k / sg) * 6.28318,
          d = a.clone().multiplyScalar(Math.cos(th)).addScaledVector(b, Math.sin(th));
        r.push(
          this.v(
            pts[i].clone().addScaledVector(d, rad[i]),
            d,
            [(k / sg) * Math.max(1, Math.round(rad[0] * 4)), L * 1],
            [lerp(w0, w1, f), 1, 1, 0],
          ),
        );
      }
      rows.push(r);
    }
    for (let i = 0; i < rows.length - 1; i++)
      for (let k = 0; k < sg; k++) {
        const a = rows[i][k],
          b = rows[i][k + 1],
          c = rows[i + 1][k],
          d = rows[i + 1][k + 1];
        this.i.push(a, b, c, b, d, c);
      }
  }
  // 휘는 잎 카드. dir 방향으로 뻗으며 droop만큼 처진다. V자 단면으로 입체감
  frond(o, dir, len, wid, droop, seg, w, br, ao, hue, cen = null, fold = 0.16, roll = 0) {
    const d = dir.clone().normalize(),
      s = new V().crossVectors(d, new V(0, 1, 0));
    if (s.lengthSq() < 0.01) s.set(1, 0, 0);
    s.normalize();
    if (roll) s.applyAxisAngle(d, roll);
    let p = o.clone(),
      cur = d.clone();
    const rows = [];
    for (let k = 0; k <= seg; k++) {
      const f = k / seg,
        up = new V().crossVectors(s, cur).normalize(),
        r = [];
      for (const q of fold ? [-1, 0, 1] : [-1, 1]) {
        const P = p
          .clone()
          .addScaledVector(s, q * wid * 0.5)
          .addScaledVector(up, -Math.abs(q) * wid * fold);
        let n = up.clone().addScaledVector(s, q * 0.35);
        if (cen) {
          n.lerp(P.clone().sub(cen).normalize(), 0.7);
        }
        n.normalize();
        r.push(
          this.v(
            P,
            n,
            [(q + 1) / 2, f],
            [w[0] + (w[1] - w[0]) * f * f, br * (0.72 + 0.38 * f), ao * (0.45 + 0.55 * f), hue],
          ),
        );
      }
      rows.push(r);
      cur.y -= droop / seg;
      cur.normalize();
      p = p.clone().addScaledVector(cur, len / seg);
    }
    const m = rows[0].length - 1;
    for (let k = 0; k < seg; k++)
      for (let q = 0; q < m; q++) {
        const a = rows[k][q],
          b = rows[k][q + 1],
          c = rows[k + 1][q],
          e = rows[k + 1][q + 1];
        this.i.push(a, b, c, b, e, c);
      }
  }
  // 모은 숫자를 three.js의 모양(BufferGeometry)으로 바꿉니다.
  geo() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    g.setAttribute('aD', new THREE.Float32BufferAttribute(this.d, 4));
    g.setIndex(this.i);
    return g;
  }
}

// 나무 도감. H = 기준 높이, cr = 잎이 퍼진 반지름, r = 줄기 굵기, build = 만드는 방법(lo면 간단하게)
// conifer 침엽수, redwood 거목, fernTree 나무고사리, cycad 소철, palm 야자형 나무, broadleaf 활엽수, deadTree 고목
const TREES = {
  conifer: {
    H: 23,
    cr: 4.6,
    leaf: 'arauc',
    bark: [0.26, 0.19, 0.14],
    r: 0.5,
    build(R, lo) {
      const b = new Geo(),
        l = new Geo(),
        H = 21 + R() * 5,
        pts = [],
        rad = [];
      for (let i = 0; i <= (lo ? 4 : 12); i++) {
        const f = i / (lo ? 4 : 12);
        pts.push(new V(Math.sin(f * 3 + R() * 0.1) * 0.25 * f, H * f - 0.6, Math.cos(f * 2.3) * 0.3 * f));
        rad.push(0.46 * Math.pow(1 - f * 0.93, 0.75) * (1 + 0.7 * Math.exp(-f * 16)));
      }
      b.tube(pts, rad, lo ? 6 : 12, 0, 0.12);
      const n = lo ? 12 : 25;
      for (let i = 0; i < n; i++) {
        const f = lerp(0.38, 1, Math.pow(i / (n - 1), 0.85)),
          y = H * f - 0.6,
          L = lerp(5.2, 1.1, Math.pow((f - 0.38) / 0.62, 1.5)) * (0.85 + 0.3 * R()),
          k = lo ? 4 : 7,
          ph = R() * 6;
        for (let q = 0; q < k; q++) {
          const a = ph + (q / k) * 6.283 + R() * 0.25,
            d = new V(Math.cos(a), 0.05 + 0.6 * (f - 0.4) + (R() - 0.5) * 0.4, Math.sin(a)),
            o = new V(0, y + R() * 0.4, 0),
            e = o.clone().addScaledVector(d, L * 0.55);
          if (!lo) b.tube([o, e.clone().add(new V(0, -0.15, 0))], [0.07, 0.025], 4, 0.1, 0.18);
          const c = new V(0, y - 1.2, 0);
          l.frond(
            o.clone().addScaledVector(d, L * 0.24),
            d,
            L * 0.86,
            L * (lo ? 1.15 : 0.72),
            0.5,
            lo ? 1 : 3,
            [0.1, 0.3],
            0.85 + R() * 0.35,
            lerp(0.6, 1, f),
            R() * 0.5 - 0.25,
            c,
            0.12,
            (R() - 0.5) * 0.9,
          );
          if (!lo) {
            for (const s of [-1, 1]) {
              const d2 = d.clone().applyAxisAngle(new V(0, 1, 0), s * 0.55);
              l.frond(
                o.clone().addScaledVector(d, L * 0.4),
                d2,
                L * 0.58,
                L * 0.5,
                0.6,
                2,
                [0.12, 0.32],
                0.8 + R() * 0.35,
                lerp(0.55, 0.95, f),
                R() * 0.5 - 0.25,
                c,
                0.12,
              );
            }
          }
        }
      }
      return [b, l, H];
    },
  },
  redwood: {
    H: 33,
    cr: 5.2,
    leaf: 'conifer',
    bark: [0.27, 0.155, 0.1],
    r: 0.95,
    build(R, lo) {
      const b = new Geo(),
        l = new Geo(),
        H = 31 + R() * 7,
        pts = [],
        rad = [],
        N = lo ? 4 : 14;
      for (let i = 0; i <= N; i++) {
        const f = i / N;
        pts.push(new V(0, H * f - 0.8, 0));
        rad.push(0.85 * Math.pow(1 - f * 0.96, 0.9) * (1 + 0.75 * Math.exp(-f * 22)));
      }
      b.tube(pts, rad, lo ? 6 : 14, 0, 0.1);
      const n = lo ? 34 : 84;
      for (let i = 0; i < n; i++) {
        const f = lerp(0.24, 0.99, i / (n - 1)),
          y = H * f,
          L = lerp(5.4, 0.7, Math.pow((f - 0.24) / 0.76, 1.15)) * (0.7 + 0.5 * R()),
          k = lo ? 2 : 3,
          ph = i * 2.4 + R();
        for (let q = 0; q < k; q++) {
          const a = ph + (q / k) * 6.283 + R() * 0.6,
            d = new V(Math.cos(a), -0.2 + 0.55 * (f - 0.3) + (R() - 0.5) * 0.35, Math.sin(a)),
            o = new V(0, y + (R() - 0.5) * 0.5, 0);
          if (!lo && f < 0.85 && i % 2)
            b.tube([o, o.clone().addScaledVector(d, L * 0.7)], [0.06, 0.02], 3, 0.1, 0.2);
          l.frond(
            o.clone().addScaledVector(d, L * 0.12),
            d,
            L * 1.02,
            L * (lo ? 0.95 : 0.62),
            0.55,
            lo ? 1 : 3,
            [0.08, 0.34],
            0.75 + R() * 0.4,
            lerp(0.5, 1, f),
            R() * 0.4 - 0.2,
            new V(0, y - 1.6, 0),
            0.14,
            (R() - 0.5) * 0.9,
          );
        }
      }
      return [b, l, H];
    },
  },
  fernTree: {
    H: 6,
    cr: 3,
    leaf: 'fern',
    bark: [0.17, 0.125, 0.09],
    scaly: true,
    r: 0.2,
    build(R, lo) {
      const b = new Geo(),
        l = new Geo(),
        H = 3.6 + R() * 3,
        pts = [],
        rad = [];
      for (let i = 0; i <= 6; i++) {
        const f = i / 6;
        pts.push(new V(Math.sin(f * 2) * 0.35 * f, H * f - 0.3, 0.2 * f * f));
        rad.push(0.17 * (1 + 0.5 * Math.exp(-f * 7)) * (1 - 0.15 * f));
      }
      b.tube(pts, rad, lo ? 5 : 9, 0, 0.05);
      const t = pts[6],
        n = lo ? 9 : 20;
      for (let i = 0; i < n; i++) {
        const a = i * 2.4 + R() * 0.3,
          e = i / n;
        l.frond(
          t.clone(),
          new V(Math.cos(a), lerp(1.35, 0.15, e), Math.sin(a)),
          2.7 + R() * 0.7,
          1.15,
          1.35,
          lo ? 2 : 6,
          [0.03, 0.34],
          0.85 + R() * 0.4,
          lerp(1, 0.6, e),
          R() * 0.5 - 0.2,
          null,
          0.13,
        );
      }
      if (!lo)
        for (let i = 0; i < 6; i++) {
          const a = R() * 6.28;
          l.frond(
            t.clone().add(new V(0, -0.15, 0)),
            new V(Math.cos(a), -0.6, Math.sin(a)),
            1.5,
            0.6,
            1.2,
            3,
            [0.02, 0.2],
            0.55,
            0.6,
            1.6,
            null,
            0.1,
          );
        }
      return [b, l, H + 1];
    },
  },
  cycad: {
    H: 2.2,
    cr: 1.7,
    leaf: 'cycad',
    bark: [0.2, 0.15, 0.1],
    scaly: true,
    r: 0.3,
    build(R, lo) {
      const b = new Geo(),
        l = new Geo(),
        H = 0.5 + R() * 1.1;
      b.tube([new V(0, -0.3, 0), new V(0, H * 0.5, 0), new V(0.03, H, 0)], [0.3, 0.27, 0.2], lo ? 6 : 10);
      const n = lo ? 12 : 28;
      for (let i = 0; i < n; i++) {
        const a = i * 2.4,
          e = i / n;
        l.frond(
          new V(0.03, H - 0.05, 0),
          new V(Math.cos(a), lerp(1.9, 0.1, e), Math.sin(a)),
          1.55 + R() * 0.35,
          0.52,
          0.75,
          lo ? 2 : 5,
          [0.0, 0.13],
          0.8 + R() * 0.4,
          lerp(1, 0.55, e),
          R() * 0.4 - 0.2,
          null,
          0.18,
        );
      }
      return [b, l, H + 1.4];
    },
  },
  palm: {
    H: 9,
    cr: 3.2,
    leaf: 'palm',
    bark: [0.25, 0.2, 0.15],
    scaly: true,
    r: 0.24,
    build(R, lo) {
      const b = new Geo(),
        l = new Geo(),
        H = 7 + R() * 4,
        pts = [],
        rad = [],
        be = 0.6 + R() * 1.2;
      for (let i = 0; i <= 9; i++) {
        const f = i / 9;
        pts.push(new V(be * f * f, H * f - 0.4, 0));
        rad.push(0.2 * (1 + 0.55 * Math.exp(-f * 9)) * (1 - 0.25 * f));
      }
      b.tube(pts, rad, lo ? 5 : 9, 0, 0.16);
      const t = pts[9],
        n = lo ? 11 : 24;
      for (let i = 0; i < n; i++) {
        const a = i * 2.4,
          e = i / n;
        l.frond(
          t.clone(),
          new V(Math.cos(a), lerp(1.6, -0.25, e), Math.sin(a)),
          3.1 + R() * 0.6,
          1.35,
          1.5,
          lo ? 2 : 6,
          [0.16, 0.55],
          0.85 + R() * 0.35,
          lerp(1, 0.6, e),
          R() * 0.4 - 0.1,
          null,
          0.2,
        );
      }
      return [b, l, H + 1.5];
    },
  },
  broadleaf: {
    H: 13,
    cr: 5.4,
    leaf: 'broad',
    bark: [0.24, 0.2, 0.16],
    r: 0.42,
    build(R, lo) {
      const b = new Geo(),
        l = new Geo(),
        H = 11 + R() * 4,
        tips = [];
      const grow = (o, d, L, r, dp) => {
        const e = o.clone().addScaledVector(d, L),
          m = o
            .clone()
            .lerp(e, 0.5)
            .add(new V((R() - 0.5) * L * 0.14, 0, (R() - 0.5) * L * 0.14));
        if (!lo || dp < 2)
          b.tube([o, m, e], [r, r * 0.8, r * 0.6], lo ? 5 : dp ? 6 : 11, dp * 0.05, dp * 0.05 + 0.05);
        if (dp >= 3 || L < 1.1) {
          tips.push(e);
          return;
        }
        if (dp >= 1) tips.push(m);
        const n = dp ? 2 + (R() > 0.5) : 4;
        for (let i = 0; i < n; i++) {
          const a = (i / n) * 6.28 + R() * 1.2,
            s = 0.55 + R() * 0.35;
          const q = new V(Math.cos(a), 0, Math.sin(a));
          grow(
            e,
            d
              .clone()
              .multiplyScalar(1 - s * 0.5)
              .addScaledVector(q, s)
              .add(new V(0, 0.18, 0))
              .normalize(),
            L * (0.62 + R() * 0.16),
            r * 0.58,
            dp + 1,
          );
        }
      };
      b.tube([new V(0, -0.6, 0), new V(0, 0.4, 0)], [0.75, 0.42], lo ? 6 : 11);
      grow(new V(0, 0.4, 0), new V((R() - 0.5) * 0.15, 1, (R() - 0.5) * 0.15).normalize(), H * 0.34, 0.4, 0);
      const c = new V(0, H * 0.62, 0);
      const st = lo ? 3 : 1;
      for (let i = 0; i < tips.length; i += st) {
        const t = tips[i];
        for (let q = 0; q < (lo ? 3 : 7); q++) {
          const d = t
              .clone()
              .sub(c)
              .normalize()
              .add(new V((R() - 0.5) * 1.5, (R() - 0.25) * 1.2, (R() - 0.5) * 1.5))
              .normalize(),
            s = (lo ? 3.6 : 2.1) * (0.8 + R() * 0.5);
          l.frond(
            t.clone().addScaledVector(d, -s * 0.3),
            d,
            s,
            s,
            0.4,
            lo ? 1 : 2,
            [0.1, 0.24],
            0.75 + R() * 0.45,
            clamp(0.45 + (t.distanceTo(c) / H) * 1.2, 0.4, 1),
            R() * 0.7 - 0.3,
            c,
            0.12,
            (R() - 0.5) * 2.6,
          );
        }
      }
      return [b, l, H];
    },
  },
  deadTree: {
    H: 7,
    cr: 0.6,
    leaf: null,
    bark: [0.33, 0.29, 0.25],
    r: 0.3,
    build(R, lo) {
      const b = new Geo(),
        H = 5 + R() * 4;
      const grow = (o, d, L, r, dp) => {
        const e = o.clone().addScaledVector(d, L),
          m = o
            .clone()
            .lerp(e, 0.5)
            .add(new V((R() - 0.5) * L * 0.25, (R() - 0.5) * L * 0.1, (R() - 0.5) * L * 0.25));
        b.tube([o, m, e], [r, r * 0.75, r * 0.42], lo ? 5 : dp ? 5 : 10);
        if (dp >= 3) return;
        for (let i = 0; i < 2 + (R() > 0.6); i++)
          grow(
            R() > 0.4 ? e : m,
            d
              .clone()
              .multiplyScalar(0.6)
              .add(new V((R() - 0.5) * 1.7, R() * 0.5, (R() - 0.5) * 1.7))
              .normalize(),
            L * (0.4 + R() * 0.22),
            r * 0.45,
            dp + 1,
          );
      };
      b.tube([new V(0, -0.5, 0), new V(0, 0.5, 0)], [0.6, 0.32], 10);
      grow(new V(0, 0.5, 0), new V(0.08, 1, 0.05).normalize(), H * 0.55, 0.3, 0);
      return [b, null, H];
    },
  },
};

// 바위: 공을 여러 평면으로 깎고 노이즈로 울퉁불퉁하게 만듭니다.
function rockGeo(s) {
  const g = new THREE.IcosahedronGeometry(1, 14),
    p = g.attributes.position,
    v = new V();
  const R = rng(s),
    pl = [];
  for (let i = 0; i < 11; i++)
    pl.push([new V(R() - 0.5, R() - 0.35, R() - 0.5).normalize(), 0.6 + R() * 0.28]);
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const d = v.clone();
    let r = 1;
    for (const [n, h] of pl) {
      const c = d.dot(n);
      if (c > 0) r = Math.min(r, h / c);
    }
    r *=
      1 +
      (fbm(d.x * 2.2 + 9 + s, d.y * 2.2 + d.z * 2.7 + 9, s, 4) - 0.5) * 0.22 +
      (fbm(d.x * 7 + d.y * 5 + 20, d.z * 7 + 20, s, 3) - 0.5) * 0.07;
    v.copy(d).multiplyScalar(r);
    v.y *= 0.72;
    p.setXYZ(i, v.x, v.y, v.z);
  }
  // 정점 용접 후 부드러운 노멀
  const m = new Map(),
    idx = [],
    P = [];
  for (let i = 0; i < p.count; i++) {
    const k = [p.getX(i), p.getY(i), p.getZ(i)].map((q) => q.toFixed(3)).join();
    if (!m.has(k)) {
      m.set(k, P.length / 3);
      P.push(p.getX(i), p.getY(i), p.getZ(i));
    }
    idx.push(m.get(k));
  }
  const o = new THREE.BufferGeometry();
  o.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  o.setIndex(idx);
  o.computeVertexNormals();
  return o;
}

// 이 거리(m)보다 가까우면 정밀한 나무로 보여 줍니다. 아주 큰 나무는 85m부터입니다.
const HI = 62;
// 한 시대의 식물 전체
export class Flora {
  constructor(era, T) {
    this.era = era;
    this.T = T;
    this.group = new THREE.Group();
    this.sets = [];
    this.trees = [];
    this.last = new V(1e9, 0, 0);
    const R = (this.R = rng(era.seed * 7 + 1)),
      f = era.flora;
    const dens = (x, z) => fbm(x * 0.014 + 30, z * 0.014 + 30, era.seed + 5, 3);
    for (const k in TREES) {
      const n = f[k];
      if (!n) continue;
      const def = TREES[k],
        vars = [];
      for (let v = 0; v < 2; v++) {
        const s = era.seed * 31 + v * 7 + k.length,
          hi = def.build(rng(s), false),
          lo = def.build(rng(s), true);
        vars.push({ hi, lo });
      }
      const inst = vars.map(() => []);
      let tr = 0,
        c = 0;
      // 무작위로 자리를 찍고, 조건에 맞지 않으면 버리고 다시 찍습니다.
      // 조건: 물이 아닐 것, 가파르지 않을 것, 시작할 때의 시야를 가리지 않을 것, 다른 나무와 겹치지 않을 것
      while (c < n && tr++ < n * 40) {
        const a = R() * 6.283,
          r =
            k == 'cycad' || k == 'fernTree' ? 12 + Math.pow(R(), 0.75) * 250 : 16 + Math.pow(R(), 0.62) * 440,
          x = Math.cos(a) * r,
          z = Math.sin(a) * r,
          h = T.h(x, z);
        if (h < 0.75 || T.slope(x, z) > (k == 'conifer' || k == 'redwood' ? 0.8 : 0.5)) continue;
        const vw = Math.abs(x + 2) < 13 + Math.max(0, -z) * 0.32 && z < 14 && z > -175,
          big = def.H > 8;
        if (vw && (big || (z > -26 && Math.abs(x) < 6))) continue;
        if (big && Math.hypot(x, z) < 22) continue;
        const d = dens(x, z);
        if (era.terrain == 'desert') {
          const w = clamp(1 - (h - 0.8) / 3.5, 0, 1);
          if (R() > w * 0.95 + (k == 'deadTree' || k == 'cycad' ? 0.12 : 0.02)) continue;
        } else if (
          big &&
          R() >
            (era.terrain == 'valley'
              ? THREE.MathUtils.smoothstep(d, 0.36, 0.56)
              : THREE.MathUtils.smoothstep(d, 0.5, 0.64) * 0.95 + 0.05)
        )
          continue;
        if (
          this.trees.some(
            (t) => (t.x - x) ** 2 + (t.z - z) ** 2 < (big ? (t.r + def.r + 1.6) ** 2 * 1.6 : 1.1),
          )
        )
          continue;
        const s = 0.72 + R() * 0.6,
          q = new THREE.Quaternion().setFromEuler(
            new THREE.Euler((R() - 0.5) * 0.07, R() * 6.28, (R() - 0.5) * 0.07),
          );
        const m = new THREE.Matrix4().compose(new V(x, h - 0.05, z), q, new V(s, s * (0.9 + R() * 0.2), s));
        const v = (R() * 2) | 0;
        inst[v].push({ x, z, m });
        this.trees.push({ x, z, r: def.r * s, H: def.H * s, cr: def.cr * s, big });
        c++;
      }
      const lm = def.leaf && leafMat(def.leaf, era.leaf),
        ld = def.leaf && leafDepth(def.leaf),
        bm = barkMat(def.bark, !!def.scaly);
      vars.forEach((v, i) => {
        const L = inst[i];
        if (!L.length) return;
        const set = {
          list: L,
          hi: [],
          lo: [],
          far: def.H < 4 ? 170 : def.H < 8 ? 260 : 900,
          near: def.H > 20 ? 85 : HI,
        };
        for (const q of ['hi', 'lo'])
          v[q].slice(0, 2).forEach((g, j) => {
            if (!g) return;
            const im = new THREE.InstancedMesh(
              g.geo(),
              j ? lm : bm,
              q == 'hi' ? Math.min(L.length, 260) : L.length,
            );
            im.frustumCulled = false;
            im.castShadow = q == 'hi';
            im.receiveShadow = true;
            if (j) im.customDepthMaterial = ld;
            im.count = 0;
            set[q].push(im);
            this.group.add(im);
          });
        this.sets.push(set);
      });
    }
    // 바위
    this.rocks = [];
    const rg = [1, 2, 3].map(rockGeo),
      RL = rg.map(() => []);
    for (let i = 0; i < (f.rock || 0); i++) {
      const a = R() * 6.283,
        r = 9 + Math.pow(R(), 1.1) * 300,
        x = Math.cos(a) * r,
        z = Math.sin(a) * r;
      if (Math.abs(x) < 7 && z < 5 && z > -60) continue;
      const s = 0.18 + Math.pow(R(), 5) * 2.6,
        h = T.h(x, z);
      if (h < -1) continue;
      const m = new THREE.Matrix4().compose(
        new V(x, h + s * 0.12, z),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(R() * 0.6, R() * 6.28, R() * 0.6)),
        new V(s * (1 + R() * 0.5), s, s * (1 + R() * 0.3)),
      );
      RL[i % 3].push(m);
      if (s > 0.6) this.trees.push({ x, z, r: s * 1.05, H: 0.1, cr: 0.1 });
    }
    this.rockDef = { rg, RL };
  }
  // 바위와 땅에 깔리는 풀·고사리·속새·꽃을 만듭니다.
  build(tex) {
    const e = this.era; // 바위 재질: 지형 바위 텍스처 삼면 투영
    const rm = new THREE.MeshStandardMaterial({ roughness: 0.92 });
    rm.onBeforeCompile = (s) => {
      s.uniforms.tC = { value: tex[2].a };
      s.uniforms.tN = { value: noiseTex() };
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWP;varying vec3 vWN;')
        .replace(
          '#include <project_vertex>',
          '#include <project_vertex>\nvWP=(modelMatrix*instanceMatrix*vec4(position,1.)).xyz;vWN=mat3(instanceMatrix)*normal;',
        );
      s.fragmentShader = s.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>\nvarying vec3 vWP;varying vec3 vWN;uniform sampler2D tC,tN;vec4 tri(vec3 p){vec3 w=pow(abs(normalize(vWN)),vec3(4.));w/=w.x+w.y+w.z;return texture2D(tC,p.zy)*w.x+texture2D(tC,p.xz)*w.y+texture2D(tC,p.xy)*w.z;}`,
        )
        .replace(
          '#include <color_fragment>',
          `vec4 k=tri(vWP*.33);vec3 c=k.rgb*k.rgb/.62*vec3(${e.ground.cc.map((v) => (v * 2).toFixed(3))});${e.ground.moss ? `float ms=smoothstep(.45,.8,normalize(vWN).y*.6+texture2D(tN,vWP.xz*.09).g*.7);c=mix(c,vec3(.10,.145,.04)*(.4+k.a),ms*.8);` : ''}diffuseColor.rgb=c*(.5+.7*k.a);`,
        )
        .replace(
          '#include <normal_fragment_maps>',
          '{float bh=k.a,hx=dFdx(bh),hy=dFdy(bh);vec3 sx=dFdx(-vViewPosition),sy=dFdy(-vViewPosition);vec3 r1=cross(sy,normal),r2=cross(normal,sx);float det=dot(sx,r1);normal=normalize(abs(det)*normal-sign(det)*(hx*r1+hy*r2)*.14);}',
        );
    };
    this.rockDef.rg.forEach((g, i) => {
      const L = this.rockDef.RL[i];
      if (!L.length) return;
      const im = new THREE.InstancedMesh(g, rm, L.length);
      L.forEach((m, j) => im.setMatrixAt(j, m));
      im.castShadow = im.receiveShadow = true;
      im.frustumCulled = false;
      this.group.add(im);
    });
    this.patches = [];
    const f = e.flora;
    // clump = 가운데에서 사방으로 퍼지는 포기, cross = 판을 엇갈려 세운 풀(가볍고 풍성해 보임)
    const clump = (kind, n, len, wid, droop, seg, w, up, spread = 0.12) => {
      const g = new Geo(),
        R = rng(kind.length * 3 + n);
      for (let i = 0; i < n; i++) {
        const a = i * 2.4 + R() * 0.5,
          r = spread * R();
        g.frond(
          new V(Math.cos(a) * r, -0.03, Math.sin(a) * r),
          new V(Math.cos(a), up * (0.6 + R() * 0.8), Math.sin(a)),
          len * (0.7 + R() * 0.5),
          wid,
          droop,
          seg,
          [0, w],
          0.8 + R() * 0.4,
          0.95,
          R() * 0.6 - 0.3,
          null,
          0,
        );
      }
      return g.geo();
    };
    const cross = (kind, n, h, w, ww) => {
      const g = new Geo(),
        R = rng(n * 5 + kind.length);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * 3.14159 + R() * 0.3,
          s = new V(Math.cos(a), 0, Math.sin(a)),
          o = [];
        for (let k = 0; k < 2; k++)
          for (const q of [-1, 1])
            o.push(
              g.v(
                new V(s.x * q * w * 0.5 + (R() - 0.5) * 0.1, k * h - 0.03, s.z * q * w * 0.5),
                new V(s.z * 0.3, 1, -s.x * 0.3).normalize(),
                [(q + 1) / 2, k],
                [k * ww, 0.75 + 0.4 * k, 0.55 + 0.45 * k, R() * 0.6 - 0.3],
              ),
            );
        g.i.push(o[0], o[1], o[2], o[1], o[3], o[2]);
      }
      return g.geo();
    };
    const add = (kind, geo, count, rad, sc, mode, cast) => this.patch(kind, geo, count, rad, sc, mode, cast);
    if (f.low)
      add(
        'low',
        cross('low', 3, 0.42, 0.62, 0.12),
        Math.round(26000 * f.low),
        46,
        [0.55, 1.25],
        'low',
        false,
      );
    if (f.fern) {
      add(
        'fern',
        clump('fern', 9, 0.95, 0.38, 1.15, 3, 0.13, 1.1),
        Math.round(3600 * f.fern),
        58,
        [0.5, 1.35],
        'fern',
        true,
      );
    }
    if (f.horsetail)
      add(
        'horse',
        cross('horse', 3, 1.15, 0.85, 0.12),
        Math.round(2600 * f.horsetail),
        55,
        [0.5, 1.2],
        'wet',
        true,
      );
    if (f.flower) add('flower', cross('flower', 4, 0.95, 1.05, 0.09), 700, 60, [0.55, 1.2], 'fern', true);
  }
  patch(kind, geo, count, rad, sc, mode, cast) {
    // 플레이어를 따라 순환 배치되는 지표 식생
    const R = rng(kind.length * 91 + count),
      T = this.T,
      cell = Math.sqrt(count),
      W = rad * 2;
    const im = new THREE.InstancedMesh(
      geo,
      leafMat(
        kind,
        kind == 'low' ? this.era.leaf.map((v, i) => v * [1.0, 0.95, 0.9][i]) : this.era.leaf,
        true,
      ),
      count,
    );
    im.customDepthMaterial = leafDepth(kind, true);
    im.frustumCulled = false;
    im.receiveShadow = true;
    im.castShadow = cast;
    this.group.add(im);
    this.patches.push({
      im,
      W,
      seed: Array.from({ length: count }, () => [
        R() * W,
        R() * W,
        R() * 6.28,
        lerp(sc[0], sc[1], Math.pow(R(), 1.6)),
        R(),
      ]),
      mode,
      i: 0,
      cx: null,
      cz: null,
      cells: new Int32Array(count * 2).fill(1e8),
    });
  }
  // 그 자리에 풀이 자랄 확률(0~1). 물속이나 절벽이면 0이고, 사막은 물가에서만 자랍니다.
  density(mode, x, z) {
    const T = this.T,
      h = T.h(x, z),
      e = this.era;
    if (h < (mode == 'wet' ? -0.12 : 0.3)) return 0;
    const s = T.slope(x, z);
    if (s > 0.62) return 0;
    const d = fbm(x * 0.03 + 90, z * 0.03 + 90, e.seed + 77, 3),
      d2 = fbm(x * 0.13, z * 0.13, e.seed + 78, 2);
    const wet = clamp(1 - (h - 0.35) / 2.2, 0, 1);
    if (mode == 'wet')
      return h > 1.15 ? (e.terrain == 'valley' ? 0.04 : 0) : THREE.MathUtils.smoothstep(d2, 0.42, 0.56);
    let v =
      mode == 'low'
        ? THREE.MathUtils.smoothstep(d * 0.6 + d2 * 0.4, e.terrain == 'valley' ? 0.12 : 0.2, 0.42)
        : THREE.MathUtils.smoothstep(d * 0.65 + d2 * 0.35, 0.42, 0.58);
    if (e.terrain == 'desert') v *= wet > 0.35 ? wet * 1.4 : 0;
    return v * (1 - THREE.MathUtils.smoothstep(s, 0.35, 0.6));
  }
  // 플레이어에게서 멀어진 풀을 반대편으로 옮깁니다. 한 프레임에 최대 4000포기만 확인해 끊김을 막아요.
  updatePatch(p, x, z, all) {
    const n = p.seed.length,
      W = p.W,
      m = new THREE.Matrix4(),
      q = new THREE.Quaternion(),
      Y = new V(0, 1, 0),
      steps = all ? n : Math.min(n, 4000);
    const pos = new V(),
      sc = new V();
    let ch = false;
    const lim = (W / 2) * (W / 2);
    for (let k = 0; k < steps; k++) {
      const i = (p.i = (p.i + 1) % n),
        s = p.seed[i];
      const cx = Math.floor((x - s[0]) / W + 0.5),
        cz = Math.floor((z - s[1]) / W + 0.5);
      if (p.cells[i * 2] == cx && p.cells[i * 2 + 1] == cz) continue;
      p.cells[i * 2] = cx;
      p.cells[i * 2 + 1] = cz;
      const wx = s[0] + cx * W,
        wz = s[1] + cz * W;
      const d = this.density(p.mode, wx, wz),
        ok = d > s[4] ? 1 : 0;
      const S = ok * s[3] * (0.6 + 0.4 * d);
      pos.set(wx, this.T.h(wx, wz), wz);
      q.setFromAxisAngle(Y, s[2]);
      sc.setScalar(S || 1e-5);
      m.compose(pos, q, sc);
      p.im.setMatrixAt(i, m);
      ch = true;
    }
    if (ch) p.im.instanceMatrix.needsUpdate = true;
  }
  // 5m 넘게 움직였을 때만 나무를 가까운 것과 먼 것으로 다시 나눕니다.
  update(cam, force) {
    const x = cam.x,
      z = cam.z;
    if (force || Math.hypot(x - this.last.x, z - this.last.z) > 5) {
      this.last.set(x, 0, z);
      for (const s of this.sets) {
        let a = 0,
          b = 0;
        const cap = s.hi[0]?.instanceMatrix.count ?? 0;
        for (const t of s.list) {
          const d = (t.x - x) ** 2 + (t.z - z) ** 2;
          if (d < s.near * s.near && a < cap) {
            s.hi.forEach((m) => m.setMatrixAt(a, t.m));
            a++;
          } else if (d < s.far * s.far) {
            s.lo.forEach((m) => m.setMatrixAt(b, t.m));
            b++;
          }
        }
        s.hi.forEach((m) => {
          m.count = a;
          m.instanceMatrix.needsUpdate = true;
        });
        s.lo.forEach((m) => {
          m.count = b;
          m.instanceMatrix.needsUpdate = true;
        });
      }
    }
    for (const p of this.patches) this.updatePatch(p, x, z, force);
  }
}
