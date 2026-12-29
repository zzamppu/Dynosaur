// ============================================================
// dino.js: 공룡의 '몸'. 모델을 불러오고, 뼈를 계산으로 움직입니다.
//
// 미리 만든 애니메이션 파일이 없습니다. 매 프레임 수식으로 자세를 만들기 때문에
// 울퉁불퉁한 땅에서도 발이 정확히 닿습니다.
//   FK(순운동학): 골반 → 등 → 목 → 머리처럼 부모 뼈를 돌리면 자식 뼈가 따라오는 방식
//   IK(역운동학): 발이 닿을 곳을 먼저 정하고 무릎과 발목을 거꾸로 계산하는 방식
// ============================================================
import * as THREE from 'three';
import { SPECIES, buildRig } from './species.mjs';
const V = THREE.Vector3,
  Q = THREE.Quaternion,
  M4 = THREE.Matrix4;
const clamp = THREE.MathUtils.clamp,
  lerp = THREE.MathUtils.lerp,
  smooth = (a, b, x) => THREE.MathUtils.smoothstep(x, a, b);
// damp = a에서 b로 부드럽게 다가가기(l이 클수록 빠름), wrap = 각도를 -180~180도로 정리
const damp = (a, b, l, dt) => lerp(a, b, 1 - Math.exp(-l * dt)),
  wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

let scaleTex;
function getScaleTex() {
  // 이어 붙일 수 있는 피부 무늬 (R: 비늘 높이, G: 비늘마다 다른 번호, B: 갈라진 주름)
  if (scaleTex) return scaleTex;
  const S = 512,
    G = 26,
    d = new Uint8Array(S * S * 4),
    h = (x, y, k) => {
      let n =
        Math.imul((((x % G) + G) % G) + 1, 73856093) ^
        Math.imul((((y % G) + G) % G) + 1, 19349663) ^
        (k * 83492791);
      n = Math.imul(n ^ (n >>> 13), 1274126177);
      return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
    };
  // 주름: 노이즈의 능선(값이 0.5인 곳)을 가는 골로 만듭니다
  const wr = (x, y) => {
    let o = 1;
    for (const [P, Py, w] of [
      [13, 5, 0.6],
      [27, 11, 0.75],
      [58, 26, 0.55],
    ]) {
      const n = (a, b, k) => {
        const X = Math.floor(a),
          Y = Math.floor(b),
          f = a - X,
          g = b - Y,
          U = f * f * (3 - 2 * f),
          W = g * g * (3 - 2 * g),
          q = (i, j) => {
            let m =
              Math.imul(((X + i) % P) + 1, 73856093) ^
              Math.imul(((Y + j) % Py) + 1, 19349663) ^
              (k * 83492791);
            m = Math.imul(m ^ (m >>> 13), 1274126177);
            return ((m ^ (m >>> 16)) >>> 0) / 4294967296;
          };
        return lerp(lerp(q(0, 0), q(1, 0), U), lerp(q(0, 1), q(1, 1), U), W);
      };
      const r = Math.abs(n((x / S) * P + Math.sin((y / S) * 6.2832 * 3) * 0.35 + P, (y / S) * Py, P) * 2 - 1);
      o -= w * 0.5 * Math.max(0, 1 - r * 3.6);
    }
    return clamp(o, 0, 1);
  };
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const u = (x / S) * G,
        v = (y / S) * G,
        X = Math.floor(u),
        Y = Math.floor(v);
      let a = 9,
        b = 9,
        id = 0;
      for (let j = -1; j < 2; j++)
        for (let i = -1; i < 2; i++) {
          const px = X + i + 0.15 + 0.7 * h(X + i, Y + j, 1),
            py = Y + j + 0.15 + 0.7 * h(X + i, Y + j, 2),
            r = Math.hypot(u - px, v - py);
          if (r < a) {
            b = a;
            a = r;
            id = h(X + i, Y + j, 3);
          } else if (r < b) b = r;
        }
      const e = Math.min(1, (b - a) * 2.6),
        q = (y * S + x) * 4;
      d[q] = 255 * Math.sqrt(e) * (0.72 + 0.28 * id);
      d[q + 1] = 255 * id;
      d[q + 2] = 255 * wr(x, y);
      d[q + 3] = 255;
    }
  scaleTex = new THREE.DataTexture(d, S, S);
  scaleTex.wrapS = scaleTex.wrapT = THREE.RepeatWrapping;
  scaleTex.generateMipmaps = true;
  scaleTex.minFilter = THREE.LinearMipmapLinearFilter;
  scaleTex.magFilter = THREE.LinearFilter;
  scaleTex.anisotropy = 8;
  scaleTex.needsUpdate = true;
  return scaleTex;
}

// 피부 재질: three.js 기본 재질의 셰이더에 비늘과 주름 계산을 끼워 넣습니다.
function skinMaterial(sp) {
  const m = new THREE.MeshStandardMaterial({
    roughness: 0.8,
    metalness: 0,
    side: sp.feathers ? THREE.DoubleSide : THREE.FrontSide,
  });
  const tile = 0.3 * sp.scaleSize;
  m.onBeforeCompile = (s) => {
    s.uniforms.uScale = { value: getScaleTex() };
    s.uniforms.uTile = { value: 1 / tile };
    s.vertexShader = s.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec4 aCol;attribute vec4 aAux;varying vec4 vCol;varying vec4 vAux;varying vec3 vRest;varying vec3 vRN;',
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvCol=aCol;vAux=aAux;vRest=position;vRN=normal;',
      );
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec4 vCol;varying vec4 vAux;varying vec3 vRest;varying vec3 vRN;uniform sampler2D uScale;uniform float uTile;
vec3 tri(vec3 q,vec3 w){return texture2D(uScale,q.zy).rgb*w.x+texture2D(uScale,q.xz).rgb*w.y+texture2D(uScale,q.xy).rgb*w.z;}
// 피부 높이 = 작은 비늘 + 큰 비늘(vAux.w) + 깊은 주름(vAux.z)
vec2 gId;float gW;
float triH(vec3 p,vec3 w){vec3 a=tri(p*uTile,w),b=tri(p*uTile*.29+.37,w);float bw=clamp(vAux.w,0.,1.),wr=tri(p*uTile*.14+.11,w).b;
 gId=vec2(a.g,b.g);gW=mix(1.,wr,clamp(vAux.z,0.,1.));return a.r*mix(.55,.22,bw)+b.r*mix(.22,1.15,bw)+gW*2.6-2.;}
float gH;`,
      )
      .replace(
        '#include <color_fragment>',
        `
 vec3 tw=pow(abs(vRN),vec3(4.));tw/=(tw.x+tw.y+tw.z);float sk=max(vAux.x,0.);
 ${
   sp.feathers
     ? `if(vAux.x<-.5){bool quill=vAux.z>.5;vec2 fu=vec2(fract(vAux.z*1.999)*2.-1.,vAux.w);float hw=quill?(1.-pow(fu.y,5.))*.85:sqrt(max(0.,1.-fu.y*fu.y))*.95*smoothstep(-.2,.25,fu.y);
  float barb=.5+.5*sin((fu.y*1.0-abs(fu.x)*.35)*(quill?150.:46.));if(abs(fu.x)>hw*(.86+.14*barb))discard;gH=barb*.4;}else`
     : ''
 } gH=triH(vRest,tw);float gC=clamp(gH*.8,0.,1.);
 vec3 base=pow(vCol.rgb,vec3(2.2));
 ${sp.feathers ? 'if(vAux.x<-.5){float ra=abs(fract(vAux.z*1.999)*2.-1.);base*=.75+.5*gH+.5*smoothstep(.1,.0,ra);}else' : ''}
 // 비늘마다 밝기와 색을 조금씩 다르게, 골은 어둡게
 if(vAux.x>-.5){float idv=mix(gId.x,gId.y,clamp(vAux.w+.25,0.,1.));base*=mix(1.,.62+.76*idv,sk*.8);base=mix(base,base*vec3(1.18,1.,.78),sk*(gId.y-.5)*.9);
  base*=mix(1.,(.45+.7*gC)*mix(.42,1.,gW),sk*.9);}
 diffuseColor.rgb=base;`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        'float roughnessFactor=vAux.x<-.5?.75:mix(vAux.y,.93-.34*gC*gW,sk);',
      )
      .replace(
        '#include <normal_fragment_maps>',
        `if(sk>.01){vec3 dpx=dFdx(vRest),dpy=dFdy(vRest);float hx=triH(vRest+dpx,tw)-gH,hy=triH(vRest+dpy,tw)-gH;
  vec3 sx=dFdx(-vViewPosition),sy=dFdy(-vViewPosition);vec3 r1=cross(sy,normal),r2=cross(normal,sx);float det=dot(sx,r1);float bs=${(0.0085 * sp.scaleSize).toFixed(5)}*sk;
  normal=normalize(abs(det)*normal-sign(det)*(hx*r1+hy*r2)*bs);}`,
      )
      .replace(
        '#include <aomap_fragment>',
        'float dAO=vCol.a;reflectedLight.indirectDiffuse*=dAO*dAO;reflectedLight.indirectSpecular*=dAO*dAO;reflectedLight.directDiffuse*=mix(.6,1.,dAO);',
      );
  };
  m.customProgramCacheKey = () => 'skin' + (sp.feathers ? 1 : 0) + sp.scaleSize;
  return m;
}

// 눈 재질: 홍채와 눈동자를 그립니다. 육식공룡은 세로로 긴 눈동자이고, uLid로 눈꺼풀을 움직입니다.
function eyeMaterial(sp) {
  const iris = { carnivore: [0.75, 0.38, 0.05], herb: [0.28, 0.15, 0.05] };
  const c = sp.carn ? iris.carnivore : iris.herb;
  const m = new THREE.MeshPhysicalMaterial({ roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.03 });
  m.userData.lid = { value: 0.7 };
  m.onBeforeCompile = (s) => {
    s.uniforms.uLid = m.userData.lid;
    s.uniforms.uIris = { value: new THREE.Vector3(...c) };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vL;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvL=position;');
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vL;uniform float uLid;uniform vec3 uIris;',
      )
      .replace(
        '#include <color_fragment>',
        `vec3 e=normalize(vL);float r=length(e.xy);float a=atan(e.y,e.x);float pu=length(e.xy*vec2(${sp.carn ? '2.3,.95' : '1.2,1.5'}));
 vec3 ec=uIris*(.45+.75*smoothstep(.75,.25,r))*(.75+.25*sin(a*23.+sin(a*7.)*3.));ec=mix(vec3(.004),ec,smoothstep(.3,.37,pu));ec=mix(ec,vec3(.02,.012,.008),smoothstep(.62,.8,r));
 float lid=max(step(uLid,e.y),step(e.y,-.72));diffuseColor.rgb=mix(ec,vec3(.03,.022,.016),lid);`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=mix(.12,.7,lid);')
      .replace('#include <clearcoat_normal_fragment_maps>', '#include <clearcoat_normal_fragment_maps>');
  };
  m.customProgramCacheKey = () => 'eye' + !!sp.carn;
  return m;
}

const cache = {};
// tools/bake.mjs가 만들어 둔 모델 파일(.bin)을 읽습니다.
// 파일 구조: [머리말 길이][머리말 JSON][정점 위치, 색, 뼈 정보…]
export function loadSpecies(name) {
  return (cache[name] ??= (async () => {
    const sp = SPECIES[name],
      buf = await (await fetch(`./dinos/${name}.bin`)).arrayBuffer();
    const n = new Uint32Array(buf, 0, 1)[0],
      hd = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n))),
      o = 4 + n;
    const R = Math.max(sp.H * 2, -sp.spine[0][0], sp.spine.at(-1)[1]) * 1.35;
    // LOD: 가까이 볼 정밀 모델과 멀리서 볼 간단한 모델, 두 벌이 들어 있습니다.
    const geos = hd.lods.map((l) => {
      const g = new THREE.BufferGeometry(),
        A = (k, T, off, s, nm) =>
          g.setAttribute(k, new THREE.BufferAttribute(new T(buf, o + off, l.n * s), s, nm));
      A('position', Float32Array, l.p, 3);
      A('normal', Int8Array, l.nr, 4, true);
      A('aCol', Uint8Array, l.c, 4, true);
      A('aAux', Int8Array, l.a, 4, true);
      A('skinIndex', Uint8Array, l.si, 4);
      A('skinWeight', Uint8Array, l.sw, 4, true);
      g.setIndex(new THREE.BufferAttribute(new Uint32Array(buf, o + l.i, l.ni), 1));
      g.boundingSphere = new THREE.Sphere(new V(0, sp.H, 0), R);
      g.boundingBox = new THREE.Box3(new V(-R, -R, -R), new V(R, R, R));
      return g;
    });
    return { name, sp, geos, rig: buildRig(sp), mat: skinMaterial(sp), R };
  })());
}

// ───────── 절차적 애니메이션: 척추 FK + 다리 IK + 월드 고정 발디딤 ─────────
const X = new V(1, 0, 0),
  Y = new V(0, 1, 0),
  Z = new V(0, 0, 1),
  t1 = new V(),
  t2 = new V(),
  t3 = new V(),
  t4 = new V(),
  q1 = new Q(),
  q2 = new Q(),
  mA = new M4();
// 뼈가 dir 방향을 향하고 무릎이 pole 쪽으로 꺾이도록 회전값(쿼터니언)을 만듭니다.
const frameQ = (dir, pole, out) => {
  const z = t3.copy(dir).normalize(),
    y = t4.copy(pole).addScaledVector(z, -pole.dot(z)).normalize(),
    x = new V().crossVectors(y, z);
  mA.makeBasis(x, y, z);
  return out.setFromRotationMatrix(mA);
};
// 움직이는 공룡 몸 하나
export class DinoBody {
  constructor(sd, scale = 1) {
    this.sd = sd;
    this.sp = sd.sp;
    const rig = (this.rig = sd.rig);
    this.scale = scale;
    this.group = new THREE.Group();
    this.group.scale.setScalar(scale);
    // 뼈대(Skeleton)와 피부(SkinnedMesh)를 연결합니다. 뼈가 움직이면 피부가 따라옵니다.
    this.bones = rig.bones.map((b) => {
      const o = new THREE.Bone();
      this.group.add(o);
      return o;
    });
    this.rest = rig.bones.map((b) => new V(...b.head));
    this.sk = new THREE.Skeleton(
      this.bones,
      this.rest.map((r) => new M4().makeTranslation(-r.x, -r.y, -r.z)),
    );
    this.mesh = sd.geos.map((g, i) => {
      const m = new THREE.SkinnedMesh(g, sd.mat);
      m.bind(this.sk, new M4());
      m.boundingSphere = g.boundingSphere;
      m.boundingBox = g.boundingBox;
      m.castShadow = m.receiveShadow = true;
      m.visible = i == 0;
      this.group.add(m);
      return m;
    });
    // 눈
    const sp = this.sp,
      e = sp.head.eye,
      L = sp.headL;
    this.eyeMat = eyeMaterial(sp);
    for (const s of [1, -1]) {
      const m = new THREE.Mesh((DinoBody.eg ??= new THREE.SphereGeometry(1, 20, 14)), this.eyeMat);
      const p = new V(...rig.headToModel([s * (e[0] - e[3] * 0.22), e[1], e[2]])).sub(this.rest[rig.head]);
      m.position.copy(p);
      m.scale.setScalar(e[3] * L * 0.98);
      m.rotation.y = s * 1.22;
      this.bones[rig.head].add(m);
    }
    // P = 뼈마다의 현재 위치, R = 뼈마다의 현재 회전. update()가 매 프레임 채웁니다.
    this.P = this.rest.map((r) => r.clone());
    this.R = this.rest.map(() => new Q());
    this.x = 0;
    this.z = 0;
    this.yaw = 0;
    this.y = null;
    this.pitch = 0;
    this.roll = 0;
    this.speed = 0;
    this.turn = 0;
    this.phase = Math.random();
    this.t = Math.random() * 100;
    this.amt = 0;
    this.lookYaw = 0;
    this.lookPitch = 0;
    this.low = 0;
    this.neckDown = 0;
    this.roar = 0;
    this.jaw = 0;
    this.chew = 0;
    this.blinkT = 2;
    this.tw = rig.tail.map(() => 0);
    this.tv = 0;
    this.tp = 0;
    this.seed = Math.random() * 10;
    this.legs = rig.limbs
      .filter((l) => !l.arm)
      .map((l) => {
        const j = l.j.map((p) => new V(...p)),
          up = j[1].clone().sub(j[0]),
          lo = j[2].clone().sub(j[1]),
          ha = j[2].clone().sub(j[0]);
        const pole = j[1]
          .clone()
          .sub(j[0])
          .addScaledVector(ha, -up.dot(ha) / ha.lengthSq());
        // 다리마다 발을 떼는 시점을 다르게 합니다(0~1). 왼쪽·오른쪽, 앞·뒤가 번갈아 움직여요.
        const off = l.hind ? (l.side > 0 ? 0 : 0.5) : l.side > 0 ? 0.25 : 0.75;
        return {
          l,
          j,
          a: up.length(),
          b: lo.length(),
          poleR: pole.normalize(),
          qU: frameQ(up, pole, new Q()).invert(),
          qL: frameQ(lo, pole, new Q()).invert(),
          meta: j[2].clone().sub(j[3]),
          off,
          pos: new V(),
          from: new V(),
          n: new V(0, 1, 0),
          sw: false,
          t: 0,
          init: false,
        };
      });
    this.arms = rig.limbs.filter((l) => l.arm);
    this.onStep = null;
    // 싸움용: kx/kz = 밀려나는 속도, air/va = 뛰어오른 높이와 속도, fl/fv = 맞고 휘청이는 정도와 속도
    this.kx = this.kz = this.air = this.va = this.fl = this.fv = 0;
    this.headWorld = new V();
  }
  // 순간이동해서 새 자리에 놓습니다.
  place(x, z, yaw) {
    this.x = x;
    this.z = z;
    this.yaw = yaw;
    this.legs.forEach((f) => (f.init = false));
    this.y = null;
  }
  // 밀기. 속도로 더해지고 저절로 줄어듭니다.
  push(x, z) {
    this.kx += x;
    this.kz += z;
  }
  // 뛰어오르기: v = 위로 뛰는 속도(m/s), x/z = 앞으로 나가는 속도
  hop(v, x, z) {
    this.va = v;
    this.air = 0.01;
    this.push(x, z);
  }
  // 맞아서 휘청이기: s = 방향(1 또는 -1), k = 세기
  flinch(s, k) {
    this.fv += s * k * 3.2;
  }
  // c: {speed,turn,look:Vector3|null,low,roar,chew,act}
  // 매 프레임 자세 계산: 이동 → 발 → 골반 → 등 → 목·머리 → 꼬리 → 다리 → 팔 → 눈
  update(dt, c, T) {
    dt = Math.min(dt, 0.05);
    const sp = this.sp,
      rig = this.rig,
      S = this.scale,
      H = sp.H,
      t = (this.t += dt);
    this.speed = damp(this.speed, c.speed, 2.2, dt);
    this.turn = damp(this.turn, c.turn, 3.5, dt);
    if (this.speed < 0.02) this.speed = 0;
    const v = this.speed,
      yaw = (this.yaw += this.turn * dt),
      sn = Math.sin(yaw),
      cs = Math.cos(yaw);
    this.x += (sn * v + this.kx) * dt;
    this.z += (cs * v + this.kz) * dt;
    // 공중에서는 덜 줄어들고, 땅에서는 발로 버텨 금방 멈춥니다.
    const kd = Math.exp(-(this.air > 0 ? 0.6 : 3.4) * dt);
    this.kx *= kd;
    this.kz *= kd;
    if (this.air > 0) {
      this.va -= 9.8 * dt;
      this.air = Math.max(0, this.air + this.va * dt);
    }
    // 휘청임은 용수철처럼 흔들리다 멈춥니다.
    this.fv += (-46 * this.fl - 6.5 * this.fv) * dt;
    this.fl += this.fv * dt;
    // 공격 동작: p가 0→1로 가는 동안 wd(힘 모으기) → hi(내지르기) → 제자리
    const A = c.act,
      ap = A ? A.p : 1,
      wu = A ? smooth(0, 0.3, ap) * (1 - smooth(0.34, 0.5, ap)) : 0,
      hi = A ? smooth(0.34, 0.5, ap) * (1 - smooth(0.62, 1, ap)) : 0,
      is = (k) => (A && A.k == k ? 1 : 0),
      bite = is('bite'),
      gore = is('gore'),
      swipe = is('swipe'),
      claw = is('claw') + is('leap'),
      side = A?.side || 1;
    // fr(프루드 수)은 다리 길이에 비해 얼마나 빠른지를 나타냅니다. 실제 동물 연구에서도 쓰는 값으로,
    // 덕분에 작은 공룡은 종종걸음, 큰 공룡은 느릿한 걸음이 저절로 나옵니다.
    const legL = H * 0.95 * S,
      fr = v / Math.sqrt(9.8 * legL),
      run = smooth(0.45, 1.1, fr),
      stride = legL * (0.62 + 1.55 * Math.min(fr, 1.7)),
      freq = v / stride;
    this.phase = (this.phase + freq * dt) % 1;
    const amt = (this.amt = damp(this.amt, clamp(fr * 4, 0, 1), 5, dt));
    // duty = 한 걸음 중 발이 땅에 붙어 있는 비율. 걸을 때 66%, 달릴 때 42%
    const duty = lerp(0.66, 0.42, run),
      ph = this.phase * Math.PI * 2;
    // 발 위치
    // 공룡 기준 좌표를 세계 좌표로 바꾸는 도구
    const W = (p, yw = yaw, bx = this.x, bz = this.z) => {
      const s = Math.sin(yw),
        k = Math.cos(yw);
      return t1.set(bx + (p.x * k + p.z * s) * S, 0, bz + (-p.x * s + p.z * k) * S);
    };
    let anySw = this.legs.some((f) => f.sw),
      gy = 0,
      gf = 0,
      gb = 0,
      gl = 0,
      gr = 0,
      nf = 0,
      nb = 0;
    // 발마다: 붙어 있는 동안에는 땅에 고정하고(미끄러짐 방지), 뗄 차례가 되면 다음 자리로 옮깁니다.
    for (const f of this.legs) {
      let off = f.off;
      if (!f.l.hind) off += run * 0.25;
      const p = (this.phase + off) % 1,
        moving = v > 0.12;
      if (!f.init) {
        f.pos.copy(W(f.j[3]));
        f.pos.y = T.h(f.pos.x, f.pos.z);
        f.init = true;
        f.sw = false;
      }
      if (moving) {
        if (p > duty && !f.sw && p < 0.97) {
          f.sw = true;
          f.from.copy(f.pos);
        }
        if (f.sw) {
          if (p <= duty) {
            f.sw = false;
            f.t = 0;
            f.pos.y = T.h(f.pos.x, f.pos.z);
            this.onStep?.(f.pos, run);
          } else {
            f.t = (p - duty) / (1 - duty);
            // 발이 땅에 닿을 순간의 몸 위치를 예측해 디딜 곳(tx, tz)을 정합니다.
            const rem = (1 - p) / freq,
              tx = this.x + sn * v * rem,
              tz = this.z + cs * v * rem,
              g = W(f.j[3], yaw + this.turn * rem, tx, tz),
              hs = ((v * duty) / freq) * 0.5;
            const e = f.t * f.t * (3 - 2 * f.t);
            f.pos.set(lerp(f.from.x, g.x + sn * hs, e), 0, lerp(f.from.z, g.z + cs * hs, e));
            f.pos.y =
              lerp(f.from.y, T.h(f.pos.x, f.pos.z), e) +
              Math.sin(Math.PI * Math.pow(f.t, 0.8)) * legL * lerp(0.085, 0.2, run);
          }
        }
        f.st = p / duty;
      } else {
        // 서 있을 때: 발이 제자리에서 많이 벗어나면 한 발씩 옮겨 딛습니다.
        const g = W(f.j[3]);
        if (!f.sw) {
          const er = Math.hypot(g.x - f.pos.x, g.z - f.pos.z);
          if (er > 0.11 * legL && !anySw) {
            f.sw = anySw = true;
            f.t = 0;
            f.from.copy(f.pos);
          }
        }
        if (f.sw) {
          f.t = Math.min(1, f.t + dt / (0.34 + 0.1 * Math.sqrt(legL)));
          const e = f.t * f.t * (3 - 2 * f.t);
          f.pos.set(lerp(f.from.x, g.x, e), 0, lerp(f.from.z, g.z, e));
          f.pos.y = lerp(f.from.y, T.h(f.pos.x, f.pos.z), e) + Math.sin(Math.PI * f.t) * legL * 0.07;
          if (f.t >= 1) {
            f.sw = false;
            f.t = 0;
            this.onStep?.(f.pos, 0);
          }
        }
        f.st = 0.45;
      }
    }
    // 뛰어오른 동안에는 발도 몸을 따라 떠오르고, 앞으로 내뻗습니다.
    if (this.air > 0)
      for (const f of this.legs) {
        W(f.j[3], yaw, this.x + sn * legL * 0.35, this.z + cs * legL * 0.35);
        f.pos.set(t1.x, T.h(t1.x, t1.z) + this.air + legL * 0.18, t1.z);
        f.sw = false;
        f.t = 0;
      }
    // 지면 기울기
    const df = sp.biped ? H * 0.35 * S : sp.limbs[1].j[3][2] * S * 0.55,
      hF = T.h(this.x + sn * df, this.z + cs * df),
      hB = T.h(this.x - sn * df, this.z - cs * df),
      wd = sp.width * S,
      hL = T.h(this.x + cs * wd, this.z - sn * wd),
      hR = T.h(this.x - cs * wd, this.z + sn * wd);
    const ty = sp.biped ? Math.min(T.h(this.x, this.z), (hF + hB) / 2) : T.h(this.x, this.z);
    this.y = this.y == null ? ty : damp(this.y, ty, 7, dt);
    const kP = sp.biped ? 0.25 : 0.95;
    this.pitch = damp(this.pitch, -Math.atan2(hF - hB, 2 * df) * kP, 4, dt);
    this.roll = damp(this.roll, Math.atan2(hL - hR, 2 * wd) * 0.25, 4, dt);
    const bodyY = this.y + this.air;
    this.group.position.set(this.x, bodyY, this.z);
    this.group.rotation.y = yaw;
    // 감정/동작 파라미터
    this.low = damp(this.low, c.low || 0, 1.6, dt);
    this.roar = damp(this.roar, c.roar || 0, c.roar ? 5 : 3, dt);
    this.chew = damp(this.chew, c.chew || 0, 3, dt);
    const r = this.roar,
      low = this.low,
      P = this.P,
      R = this.R,
      rest = this.rest,
      nz = (k, s) => Math.sin(t * k + this.seed * s) + 0.6 * Math.sin(t * k * 1.73 + s * 4 + this.seed);
    // 골반
    const bipedLean = sp.biped ? low * 0.42 + run * 0.07 - r * 0.06 : low * 0.03;
    P[0].copy(rest[0]);
    P[0].y +=
      H *
      (-0.025 -
        0.03 * amt -
        (sp.biped ? 0.13 * low : 0.01 * low) -
        0.03 * r * (sp.biped ? 1 : 0) +
        -Math.cos(ph * 2 + 0.6) * lerp(0.011, 0.026, run) * amt +
        Math.sin(t * 1.1 + this.seed) * 0.0035);
    P[0].z += H * ((bite + gore + claw * 0.5) * (0.2 * hi - 0.12 * wu));
    P[0].y -= H * 0.05 * (wu + Math.abs(this.fl));
    P[0].x += this.fl * H * 0.16;
    P[0].x += Math.sin(ph) * -0.016 * H * amt * (1 - run * 0.6) + nz(0.31, 1) * 0.004 * H * (1 - amt);
    // 골반의 회전. 걸음에 맞춰 살짝 좌우로 흔들리고, 달리며 돌 때는 몸을 기울입니다.
    const e1 = new THREE.Euler();
    R[0].setFromEuler(
      e1.set(
        this.pitch +
          bipedLean +
          Math.sin(ph * 2) * 0.012 * amt +
          bite * (0.16 * hi - 0.1 * wu) +
          gore * (0.07 * wu - 0.1 * hi) -
          claw * (0.42 * wu + 0.3 * hi),
        Math.sin(ph) * -0.07 * amt * (sp.biped ? 1 : 0.5) + swipe * side * (0.16 * hi - 0.12 * wu),
        this.roll - this.fl * 0.3 + Math.sin(ph) * 0.035 * amt - this.turn * v * 0.022,
        'YXZ',
      ),
    );
    // FK: 부모 뼈의 위치와 회전으로 자식 뼈의 위치를 구합니다.
    const fk = (i) => {
      const b = rig.bones[i];
      P[i].copy(rest[i]).sub(rest[b.parent]).applyQuaternion(R[b.parent]).add(P[b.parent]);
      return b.parent;
    };
    // 숨쉬기. 몸이 클수록 느리게, 달리면 빠르게 가슴이 부풀었다 줄어듭니다.
    const br = Math.sin(t * (sp.biped ? 1.5 : 1.1) * Math.pow(3 / H, 0.35) * (1 + run) + this.seed);
    rig.body.forEach((i, k) => {
      const p = fk(i);
      R[i]
        .copy(R[p])
        .multiply(
          q1.setFromEuler(
            e1.set(
              -bipedLean * (sp.biped ? 0.18 : 0) + Math.cos(ph * 2) * 0.008 * amt,
              Math.sin(ph) * 0.06 * amt + this.turn * 0.07,
              -Math.sin(ph) * 0.02 * amt,
              'YXZ',
            ),
          ),
        );
      this.bones[i].scale.set(1 + 0.014 * br + 0.03 * r, 1 + 0.009 * br, 1);
    });
    // 시선
    let ly = this.turn * 0.55,
      lp = 0;
    const hb = P[rig.neck[0]];
    // 볼 곳을 좌우 각도(ly)와 상하 각도(lp)로 바꾸고, 목뼈 여러 개에 나눠 돌립니다.
    if (c.look) {
      const dx = c.look.x - this.x,
        dz = c.look.z - this.z;
      const lx = (dx * cs - dz * sn) / S - hb.x,
        lz = (dx * sn + dz * cs) / S - hb.z,
        ld = Math.hypot(lx, lz);
      const a = Math.atan2(lx, lz);
      if (Math.abs(a) < 2.4) ly = clamp(a, -1.35, 1.35);
      lp = clamp(
        -Math.atan2((c.look.y - this.y) / S - hb.y - (rest[rig.head].y - rest[rig.neck[0]].y) * 0.8, ld),
        -0.6,
        0.7,
      );
    }
    ly += nz(0.42, 2) * 0.11 * (1 - low * 0.6);
    lp += nz(0.33, 3) * 0.045;
    this.lookYaw = damp(this.lookYaw, ly * (1 - low * 0.75), 2.6, dt);
    this.lookPitch = damp(this.lookPitch, lp * (1 - low), 2.6, dt);
    // 풀을 뜯거나 물을 마실 때: 주둥이가 목표 높이에 닿을 때까지 목을 숙입니다.
    if (low > 0.02) {
      const snout = this._snoutY ?? 1,
        tgt = c.lowY ?? 0.06 * H;
      this.neckDown = clamp(this.neckDown + ((snout - tgt) / H) * dt * 1.8, 0, 2.6);
      if (!c.low) this.neckDown = damp(this.neckDown, 0, 1.8, dt);
    } else this.neckDown = damp(this.neckDown, 0, 2, dt);
    const nn = rig.neck.length,
      nd = this.neckDown;
    rig.neck.forEach((i, k) => {
      const p = fk(i),
        f = (k + 0.5) / nn;
      const bob = Math.cos(ph * 2 + 0.8) * 0.02 * amt * (k == 0 ? 1 : -0.5);
      R[i]
        .copy(R[p])
        .multiply(
          q1.setFromEuler(
            e1.set(
              ((-bipedLean * (sp.biped ? 0.35 : 0) +
                this.lookPitch * 0.45 +
                nd * (1.25 - 0.5 * f) -
                r * (sp.biped ? 0.05 : 0.12) * (k < nn / 2 ? 2.4 : -1.2) -
                (sp.biped ? 0 : this.pitch * 0.5)) /
                nn) *
                1 +
                bob +
                (bite * (0.36 * hi - 0.5 * wu) + gore * (0.4 * wu - 0.4 * hi) + claw * 0.35 * hi) / nn +
                ((run * 0.35) / nn) * (sp.biped ? 1 : 0),
              (this.lookYaw * 0.72 + this.fl * 0.9 + bite * hi * Math.sin(t * 17) * 0.22) / nn,
              (this.lookYaw * -0.06) / nn,
              'YXZ',
            ),
          ),
        );
    });
    {
      const i = rig.head,
        p = fk(i);
      R[i]
        .copy(R[p])
        .multiply(
          q1.setFromEuler(
            e1.set(
              this.lookPitch * 0.5 -
                nd * 0.28 * (sp.biped ? 1 : 0.7) -
                run * 0.3 * (sp.biped ? 1 : 0) -
                r * 0.14 +
                bite * (0.1 * hi - 0.2 * wu) +
                gore * (0.3 * wu - 0.22 * hi) +
                Math.sin(t * 19) * 0.012 * r,
              this.lookYaw * 0.3 + Math.sin(t * 7.3) * 0.07 * r,
              Math.sin(t * 5.1) * 0.06 * r + nz(0.27, 5) * 0.035,
              'YXZ',
            ),
          ),
        );
      t2.set(0, -sp.headL * 0.25, sp.headL * 0.95)
        .applyQuaternion(R[i])
        .add(P[i]);
      this._snoutY =
        t2.y +
        (this.y - T.h(this.x + (t2.x * cs + t2.z * sn) * S, this.z + (-t2.x * sn + t2.z * cs) * S)) / S;
      fk(rig.jaw);
      // 입 벌림 = 포효 + (육식공룡의) 가벼운 헐떡임 + 씹기
      const j =
        r * 0.62 +
        (sp.carn ? -0.024 + 0.05 * run + (0.012 + 0.05 * run) * br : -0.02) +
        // 물기: 힘을 모을 때 크게 벌렸다가 내지르는 순간 콱 다뭅니다.
        (bite + claw * 0.7) * (0.62 * smooth(0, 0.3, ap) * (1 - smooth(0.46, 0.53, ap))) +
        Math.min(0.3, Math.abs(this.fl) * 0.7) +
        this.chew * (0.09 + 0.09 * Math.sin((t * 5.2) / Math.pow(H, 0.3)));
      this.jaw = damp(this.jaw, j, A ? 26 : 14, dt);
      R[rig.jaw]
        .copy(R[i])
        .multiply(q1.setFromAxisAngle(X, this.jaw))
        .multiply(q1.setFromAxisAngle(Y, this.chew * 0.05 * Math.sin(t * 2.6)));
    }
    // 꼬리: 관성 지연
    const tn = rig.tail.length,
      vy = (this.y - (this._ly ?? this.y)) / Math.max(dt, 0.001);
    this._ly = this.y;
    this.tp = damp(this.tp, clamp(vy * 0.02, -0.2, 0.2), 3, dt);
    rig.tail.forEach((i, k) => {
      const p = fk(i),
        f = k / tn,
        tg =
          this.turn * 0.16 +
          Math.sin(ph - 1 - k * 0.55) * 0.055 * amt +
          (nz(0.55, 1.5 + 0 * k) * 0.5 + Math.sin(t * 0.9 - k * 0.5 + this.seed)) * 0.022 * (1 + f * 1.6) +
          (c.tailSwing || 0) * Math.sin(t * 4.2 - k * 0.45) * 0.16 +
          // 꼬리 휘두르기, 그리고 맞았을 때 균형 잡기
          (swipe * side * (2.3 * hi - 1.3 * wu)) / tn -
          (this.fl * 1.2) / tn;
      // 꼬리 끝으로 갈수록 반응이 느려서 채찍처럼 뒤따라옵니다.
      this.tw[k] = damp(this.tw[k], tg, swipe ? 15 - 7 * f : 7 - 4.5 * f, dt);
      R[i]
        .copy(k == 0 ? R[p] : R[p])
        .multiply(
          q1.setFromEuler(
            e1.set(
              -bipedLean * 0.75 * (sp.biped ? 1 : 0) * (k < 4 ? 0.25 : 0) +
                Math.sin(ph * 2 - k * 0.5) * 0.012 * amt +
                this.tp / tn +
                Math.sin(t * 0.7 - k * 0.3) * 0.006 +
                (sp.biped ? 0 : -this.pitch * 0.12 * (k < 3 ? 1 : 0)),
              this.tw[k],
              0,
              'YXZ',
            ),
          ),
        );
    });
    // 다리 IK
    // 세계 좌표를 다시 공룡 기준 좌표로 바꾸는 도구(위 W의 반대)
    const inv = (p, o) => {
      const dx = (p.x - this.x) / S,
        dz = (p.z - this.z) / S;
      return o.set(dx * cs - dz * sn, (p.y - bodyY) / S, dx * sn + dz * cs);
    };
    for (const f of this.legs) {
      const b = f.l.bones,
        pb = f.l.parent,
        hip = P[b[0]].copy(f.j[0]).sub(rest[pb]).applyQuaternion(R[pb]).add(P[pb]);
      const ft = inv(f.pos, new V());
      ft.y += f.j[3].y;
      const A = clamp(amt + (f.sw ? 0.35 : 0), 0, 1),
        kk = f.l.toe.column ? 0.62 : 1;
      let phi,
        toe = 0;
      if (f.sw) {
        const u = f.t;
        phi = u < 0.35 ? lerp(0.55, 0.95, u / 0.35) : lerp(0.95, -0.2, smooth(0.35, 1, u));
        toe = Math.sin(Math.PI * Math.pow(u, 0.7)) * (0.85 - 0.6 * u);
      } else {
        const u = clamp(f.st, 0, 1);
        phi = u < 0.55 ? lerp(-0.2, 0, u / 0.55) : lerp(0, 0.55, Math.pow((u - 0.55) / 0.45, 1.6));
      }
      phi *= A * kk;
      toe *= A * kk;
      const heel = f.sw ? 0 : Math.max(0, phi) * 0.18 * f.j[3].y;
      q2.setFromAxisAngle(X, phi);
      const yq = q1.setFromAxisAngle(Y, 0),
        mt = new V().copy(f.meta).applyQuaternion(q2),
        ank = mt.clone().add(ft);
      ank.y += heel;
      const ha = ank.clone().sub(hip);
      let d = ha.length();
      const mx = (f.a + f.b) * 0.995;
      if (d > mx) {
        ank.copy(hip).addScaledVector(ha, mx / d);
        ha.multiplyScalar(mx / d);
        d = mx;
        const over = ank.clone().sub(mt);
        ft.copy(over);
      }
      const dir = ha.clone().normalize(),
        pole = f.poleR.clone().applyQuaternion(R[pb]);
      pole.addScaledVector(dir, -pole.dot(dir)).normalize();
      // 코사인 법칙: 허벅지 길이(a), 정강이 길이(b), 엉덩이~발목 거리(d)를 알면 무릎 위치가 정해집니다.
      const ca = clamp((f.a * f.a + d * d - f.b * f.b) / (2 * f.a * d), -1, 1),
        kn = hip
          .clone()
          .addScaledVector(dir, f.a * ca)
          .addScaledVector(pole, f.a * Math.sqrt(1 - ca * ca));
      P[b[1]].copy(kn);
      P[b[2]].copy(ank);
      P[b[3]].copy(ft);
      frameQ(kn.clone().sub(hip), pole, R[b[0]]).multiply(f.qU);
      frameQ(ank.clone().sub(kn), pole, R[b[1]]).multiply(f.qL);
      R[b[2]].copy(q2.setFromAxisAngle(X, phi));
      R[b[3]].setFromAxisAngle(X, f.sw ? toe : this.pitch * (sp.biped ? 2 : 0.8));
    }
    for (const l of this.arms) {
      const b = l.bones;
      let pr = l.parent;
      b.forEach((i, k) => {
        fk(i);
        const w = Math.sin(ph * 2 + l.side) * 0.08 * amt + nz(0.7, l.side + k) * 0.05;
        R[i]
          .copy(R[pr])
          .multiply(
            q1.setFromEuler(
              e1.set(
                (k == 0 ? 0.25 * run + w - r * 0.35 : k == 1 ? -w * 1.4 - 0.1 : w) +
                  claw * (k == 0 ? 0.5 * hi - 1.15 * wu : k == 1 ? -0.5 * hi : 0),
                0,
                l.side * (r * 0.12 + nz(0.5, 3) * 0.02),
              ),
            ),
          );
        pr = i;
      });
    }
    // 계산한 위치와 회전을 실제 뼈에 적용합니다.
    for (let i = 0; i < P.length; i++) {
      this.bones[i].position.copy(P[i]);
      this.bones[i].quaternion.copy(R[i]);
    }
    // 눈 깜빡임
    this.blinkT -= dt;
    if (this.blinkT < 0) this.blinkT = 2 + Math.random() * 5;
    const bl = this.blinkT < 0.16 ? Math.sin((this.blinkT / 0.16) * Math.PI) : 0;
    this.eyeMat.userData.lid.value = lerp(sp.carn ? 0.55 : 0.7, -0.75, bl);
    t2.set(0, 0, sp.headL * 0.5)
      .applyQuaternion(R[rig.head])
      .add(P[rig.head])
      .multiplyScalar(S);
    this.headWorld.set(this.x + t2.x * cs + t2.z * sn, this.y + t2.y, this.z - t2.x * sn + t2.z * cs);
  }
  // 거리 d에 따라 정밀 모델과 간단한 모델을 바꿔 보여 줍니다.
  lod(d) {
    const far = d > 13 + this.sp.H * 4.6;
    this.mesh[0].visible = !far;
    this.mesh[1].visible = far;
  }
}
export { clamp, lerp, smooth, damp, wrap };
