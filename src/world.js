// ============================================================
// world.js: 땅, 하늘, 안개, 먼 산과 화산
//
// 모든 풍경은 그림 파일 없이 '노이즈'로 만듭니다.
// 노이즈는 부드럽게 이어지는 무작위 값이고, 큰 노이즈에 작은 노이즈를 겹치면(fbm) 자연스러운 지형이 됩니다.
//
// `...` 안의 긴 문자열은 GLSL이라는 GPU용 언어(셰이더)입니다. 화면의 점마다 색을 계산하는 부분이라
// 가장 어렵습니다. 처음에는 건너뛰어도 괜찮아요.
// ============================================================
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
const clamp = THREE.MathUtils.clamp,
  lerp = THREE.MathUtils.lerp,
  sst = (a, b, x) => {
    x = clamp((x - a) / (b - a), 0, 1);
    return x * x * (3 - 2 * x);
  };
// 모든 셰이더가 함께 보는 값: 시간, 바람, 플레이어 위치
export const G = { time: { value: 0 }, wind: { value: 1 }, player: { value: new THREE.Vector3() } };
// SIZE = 땅 한 변(m), RES = 격자 칸 수, BOUND = 갈 수 있는 반지름, LAKE = 호수의 위치와 크기
export const SIZE = 960,
  RES = 480,
  BOUND = 345,
  LAKE = { x: -14, z: -96, r: 62 };
// 씨앗이 같으면 항상 같은 순서로 나오는 무작위 수. 그래서 시대마다 지형이 늘 똑같습니다.
export function rng(s) {
  return () => {
    s |= 0;
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// 좌표를 넣으면 늘 같은 0~1 값이 나오는 함수(해시)
const hsh = (x, y, s) => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
// 2차원 노이즈: 격자 네 꼭짓점의 무작위 값을 부드럽게 섞습니다.
export const n2 = (x, y, s = 0) => {
  const X = Math.floor(x),
    Y = Math.floor(y);
  x -= X;
  y -= Y;
  x = x * x * (3 - 2 * x);
  y = y * y * (3 - 2 * y);
  return lerp(lerp(hsh(X, Y, s), hsh(X + 1, Y, s), x), lerp(hsh(X, Y + 1, s), hsh(X + 1, Y + 1, s), x), y);
};
// 노이즈를 점점 잘게(x2), 점점 약하게(x0.5) 겹칩니다. 큰 언덕 위에 작은 굴곡이 생겨요.
export const fbm = (x, y, s, o = 4) => {
  let a = 0.5,
    r = 0,
    t = 0;
  for (let i = 0; i < o; i++) {
    r += a * n2(x, y, s + i);
    t += a;
    x *= 2.03;
    y *= 2.03;
    a *= 0.5;
  }
  return r / t;
};

// ── 공용 GLSL ──
const v3 = (a) => `vec3(${a.map((v) => v.toFixed(4)).join(',')})`;
// three.js의 기본 안개를 우리 것으로 바꿉니다. 낮은 곳이 더 짙고, 태양 쪽은 환하게 물듭니다.
export function installFog(era, sunDir) {
  const f = era.fog,
    g = era.sky.glow;
  const C = THREE.ShaderChunk;
  C.fog_pars_vertex = '#ifdef USE_FOG\nvarying vec3 vFogP;\n#endif';
  C.fog_vertex = '#ifdef USE_FOG\nvFogP=transpose(mat3(viewMatrix))*mvPosition.xyz;\n#endif';
  const fn = `vec3 eraFog(vec3 col,vec3 p){float d=length(p);vec3 rd=p/d;float k=${f.k.toFixed(4)},y=max(cameraPosition.y,-2.);float a=rd.y*k*d;float hf=abs(a)<1e-3?1.:(1.-exp(-a))/a;float od=${f.den.toFixed(5)}*d*(.35+1.25*exp(-k*y)*hf);float fa=1.-exp(-od);float s=max(dot(rd,${v3(sunDir.toArray())}),0.);vec3 fc=${v3(f.col)}+${v3(g)}*(pow(s,6.)*.30+pow(s,40.)*.35);return mix(col,fc,min(fa,1.));}`;
  C.fog_pars_fragment = '#ifdef USE_FOG\nvarying vec3 vFogP;\n' + fn + '\n#endif';
  C.fog_fragment = '#ifdef USE_FOG\ngl_FragColor.rgb=eraFog(gl_FragColor.rgb,vFogP);\n#endif';
  return fn;
}

let noiseT;
// 노이즈를 그림(텍스처)으로 구워 GPU에서 빠르게 꺼내 씁니다. 가장자리가 이어지게 만들어 반복해도 티가 안 나요.
export function noiseTex() {
  if (noiseT) return noiseT;
  const S = 256,
    d = new Uint8Array(S * S * 4);
  const per = (x, y, p, s) => {
    const X = Math.floor(x),
      Y = Math.floor(y);
    x -= X;
    y -= Y;
    x = x * x * (3 - 2 * x);
    y = y * y * (3 - 2 * y);
    const h = (a, b) => hsh(((a % p) + p) % p, ((b % p) + p) % p, s);
    return lerp(lerp(h(X, Y), h(X + 1, Y), x), lerp(h(X, Y + 1), h(X + 1, Y + 1), x), y);
  };
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++)
      for (let c = 0; c < 4; c++) {
        let r = 0,
          a = 0.5,
          t = 0,
          p = [4, 8, 16, 32][c];
        for (let i = 0; i < (c == 3 ? 1 : 5); i++) {
          r += a * per((x / S) * p, (y / S) * p, p, c * 10 + i);
          t += a;
          a *= 0.52;
          p *= 2;
          if (p > 128) break;
        }
        d[(y * S + x) * 4 + c] = 255 * clamp((r / t - 0.5) * 1.45 + 0.5, 0, 1);
      }
  noiseT = new THREE.DataTexture(d, S, S);
  noiseT.wrapS = noiseT.wrapT = THREE.RepeatWrapping;
  noiseT.minFilter = THREE.LinearMipmapLinearFilter;
  noiseT.magFilter = THREE.LinearFilter;
  noiseT.generateMipmaps = true;
  noiseT.anisotropy = 4;
  noiseT.needsUpdate = true;
  return noiseT;
}

// ── 하늘 ──
// 하늘: 큰 공의 안쪽에 하늘색, 태양, 흐르는 구름을 계산해 그립니다.
export function makeSky(era, sunDir) {
  const s = era.sky;
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: { uT: G.time, uN: { value: noiseTex() }, uSunVis: { value: 1 } },
    vertexShader:
      'varying vec3 vD;void main(){vD=position;vec4 p=projectionMatrix*mat4(mat3(viewMatrix))*vec4(position,1.);gl_Position=p.xyww;}',
    fragmentShader: `varying vec3 vD;uniform float uT,uSunVis;uniform sampler2D uN;const vec3 SD=${v3(sunDir.toArray())},SC=${v3(era.sun.col)},CC=${v3(s.cloud)};
  float cl(vec2 p){vec2 w=vec2(uT*.0011,uT*.0004);float a=texture2D(uN,p*.055+w).r*.62+texture2D(uN,p*.16+w*1.7).g*.27+texture2D(uN,p*.52+w*2.6).b*.13;return a;}
  void main(){vec3 d=normalize(vD);float y=max(d.y,0.),mu=max(dot(d,SD),0.);
   vec3 c=mix(${v3(s.hor)},${v3(s.zen)},pow(1.-exp(-y*4.2),.85));vec3 fc=${v3(era.fog.col)};
   float low=exp(-y*5.);c+=${v3(s.glow)}*(pow(mu,5.)*.22*(.4+low)+pow(mu,32.)*.38+pow(mu,300.)*.8);
   if(d.y>.005){vec2 p=d.xz/(d.y+.16)*2.4;float cv=${s.cover.toFixed(2)};float n=cl(p),den=smoothstep(cv-.045,cv+.17,n);
     vec2 to=(SD.xz/(SD.y+.3))*.16;float occ=0.;for(int i=1;i<4;i++)occ+=smoothstep(cv-.05,cv+.2,cl(p+to*float(i)));occ/=3.;
     vec3 lit=SC*CC*(1.55+2.6*pow(mu,14.));vec3 sh=mix(${v3(s.zen)}*1.7+.09,${v3(s.hor)}*.62,.55);vec3 cc=mix(lit,sh,clamp(occ*.95+den*.14,0.,1.));cc=mix(cc,lit*1.25,(1.-den)*den*1.6*pow(mu,3.));
     float ci=smoothstep(.52,.86,texture2D(uN,vec2(p.x*.05+p.y*.02,p.y*.24)+uT*.0006).g)*.3;c=mix(c,SC*1.15,ci*(1.-low));
     c=mix(c,cc,den*smoothstep(.015,.16,d.y)*.95);}
   float disk=smoothstep(.99992,.99997,dot(d,SD));c+=SC*disk*34.*uSunVis;
   c=mix(c,fc+${v3(s.glow)}*(pow(mu,6.)*.30+pow(mu,40.)*.35),smoothstep(.17,-.02,d.y)*.88);
   gl_FragColor=vec4(c,1.);}`,
  });
  const o = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), m);
  o.frustumCulled = false;
  o.renderOrder = -10;
  return o;
}

// ── 지형 텍스처 (GPU에서 즉시 합성) ──
const TEXGLSL = `varying vec2 vUv;uniform int uK;
float h1(vec2 p,float P,float s){p=mod(p,P);return fract(sin(dot(p,vec2(127.1,311.7))+s*17.3)*43758.5453);}
float vn(vec2 u,float P,float s){u*=P;vec2 i=floor(u),f=fract(u);f=f*f*(3.-2.*f);return mix(mix(h1(i,P,s),h1(i+vec2(1,0),P,s),f.x),mix(h1(i+vec2(0,1),P,s),h1(i+vec2(1,1),P,s),f.x),f.y);}
float fb(vec2 u,float P,float s){float a=.5,r=0.;for(int i=0;i<6;i++){r+=a*vn(u,P,s+float(i));P*=2.;a*=.5;}return r;}
vec4 pebb(vec2 u,float P,float s,float dens){u*=P;vec2 i=floor(u);float best=0.,id=0.;for(int y=-1;y<2;y++)for(int x=-1;x<2;x++){vec2 c=i+vec2(x,y);float r0=h1(c,P,s+3.);if(r0>dens)continue;vec2 o=c+.2+.6*vec2(h1(c,P,s),h1(c,P,s+1.));float a=h1(c,P,s+2.)*6.28;vec2 d=u-o;d=vec2(d.x*cos(a)+d.y*sin(a),-d.x*sin(a)+d.y*cos(a));d.y*=1.+h1(c,P,s+5.)*.8;float R=.22+.3*h1(c,P,s+4.);float w=1.-pow(length(d)/R,2.4);if(w>best){best=w;id=h1(c,P,s+6.);}}return vec4(sqrt(best),id,0,0);}
vec4 leafs(vec2 u,float P,float s,float len,float wid){u*=P;vec2 i=floor(u);float best=0.,id=0.,rib=0.;for(int y=-1;y<2;y++)for(int x=-1;x<2;x++){vec2 c=i+vec2(x,y);vec2 o=c+vec2(h1(c,P,s),h1(c,P,s+1.));float a=h1(c,P,s+2.)*6.28;vec2 d=u-o;d=vec2(d.x*cos(a)+d.y*sin(a),-d.x*sin(a)+d.y*cos(a));float t=d.x/len;float w=1.-abs(d.y+.15*t*t)/(wid*max(0.,1.-t*t));if(abs(t)<1.&&w>0.){float z=.35+.65*h1(c,P,s+3.);if(z>best){best=z;id=h1(c,P,s+6.);rib=w;}}}return vec4(best,id,rib,0);}
void main(){vec2 u=vUv;vec3 c=vec3(1);float h=.5;
 if(uK==0){float w=fb(u,4.,1.),r=sin((u.y*26.+w*5.+fb(u,8.,3.)*1.4)*6.2831)*.5+.5;h=.35+r*.16*smoothstep(.35,.6,fb(u,3.,9.))+fb(u,64.,2.)*.22;c*=.78+.34*fb(u,6.,4.)+.16*r;c*=.85+.3*vn(u,512.,3.);vec4 p=pebb(u,34.,3.,.2);if(p.x>0.){h=max(h,.42+.4*p.x);c=mix(c,vec3(.95,.88,.82)*(.55+.7*p.y),min(1.,p.x*3.));}p=pebb(u,90.,5.,.22);if(p.x>0.){h=max(h,.42+.2*p.x);c=mix(c,vec3(1.,.9,.8)*(.45+.8*p.y),min(1.,p.x*3.));}}
 if(uK==1){h=.2+fb(u,8.,1.)*.45+fb(u,80.,2.)*.15;c*=.55+.8*fb(u,10.,4.);for(int i=0;i<3;i++){float P=i==0?14.:i==1?36.:90.;vec4 p=pebb(u,P,float(i)*7.+2.,.42);float hh=.3+p.x*(i==0?.6:i==1?.35:.2);if(p.x>0.&&hh>h){h=hh;c=mix(c,vec3(1.05,1.,.95)*(.5+.9*p.y)*(.8+.4*fb(u,60.,7.)),min(1.,p.x*4.));}}}
 if(uK==2){vec2 q=u+.06*vec2(fb(u,5.,1.),fb(u,5.,2.));float r=1.-abs(fb(q,6.,3.)*2.-1.);float cr=smoothstep(.0,.09,abs(fb(q,5.,8.)-.5));float cr2=smoothstep(.0,.05,abs(fb(q,14.,18.)-.5));h=.25+.45*r*r+.25*fb(u,24.,5.);h*=.45+.55*cr;h*=.75+.25*cr2;c*=(.55+.7*fb(u,7.,6.))*(.5+.5*cr)*(.8+.2*cr2)*(.85+.3*fb(u,90.,4.));}
 if(uK==3){h=.15+fb(u,20.,1.)*.25;c*=.45+.3*fb(u,12.,2.);for(int i=0;i<5;i++){float fi=float(i);vec4 l=leafs(u,i<2?20.:i<4?34.:16.,fi*11.,i==4?.95:.62,i==4?.035:.13);if(l.x>0.){float hh=.2+fi*.09+l.x*.22+.08*l.z;if(hh>h){h=hh;c=(i==4?vec3(.55,.45,.36):mix(vec3(1.15,.82,.52),vec3(.66,.60,.40),l.y))*(.62+.45*l.z)*(.5+.6*l.y);}}}float m=smoothstep(.52,.66,fb(u,5.,31.)+.12*fb(u,60.,6.));c=mix(c,vec3(.55,.72,.30)*(.35+.8*fb(u,140.,3.)),m*.7);h=mix(h,h*.6+.25+.25*fb(u,140.,3.),m);}
 if(uK==4){h=.25+fb(u,30.,1.)*.3;c*=.55+.5*fb(u,9.,2.);for(int i=0;i<4;i++){float fi=float(i);vec4 l=leafs(u,38.,fi*9.,.85,.06);if(l.x>0.){float hh=.25+fi*.1+l.x*.25;if(hh>h){h=hh;c=mix(vec3(1.15,.95,.48),vec3(.62,1.,.36),step(.45,l.y))*(.65+.4*l.z)*(.55+.5*l.y);}}}vec4 p=pebb(u,44.,3.,.07);if(p.x>0.&&.35+.5*p.x>h){h=.35+.5*p.x;c=vec3(1.1,1.05,1.)*(.6+.6*p.y);}}
 gl_FragColor=vec4(sqrt(clamp(c*.62,0.,1.)),clamp(h,0.,1.));}`;
// 땅 텍스처를 시작할 때 GPU로 그려 냅니다. a = 색, n = 울퉁불퉁함(노멀맵)
// 번호: 0 모래, 1 자갈, 2 바위, 3·4 잎이 깔린 흙
export function groundTextures(r, ids) {
  const S = 1024,
    sc = new THREE.Scene(),
    cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1),
    quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  sc.add(quad);
  const vs = 'varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}';
  const mk = () =>
    new THREE.WebGLRenderTarget(S, S, {
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      anisotropy: 8,
      depthBuffer: false,
    });
  const a = new THREE.ShaderMaterial({
      uniforms: { uK: { value: 0 } },
      vertexShader: vs,
      fragmentShader: TEXGLSL,
      depthTest: false,
      blending: THREE.NoBlending,
    }),
    n = new THREE.ShaderMaterial({
      uniforms: { t: { value: null }, K: { value: 7 } },
      vertexShader: vs,
      depthTest: false,
      blending: THREE.NoBlending,
      fragmentShader: `varying vec2 vUv;uniform sampler2D t;uniform float K;void main(){float e=1./${S}.;float a=texture2D(t,vUv-vec2(e,0)).a-texture2D(t,vUv+vec2(e,0)).a,b=texture2D(t,vUv-vec2(0,e)).a-texture2D(t,vUv+vec2(0,e)).a;gl_FragColor=vec4(normalize(vec3(a*K,b*K,1.))*.5+.5,1.);}`,
    });
  const old = r.getRenderTarget(),
    tm = r.toneMapping;
  const out = ids.map((k) => {
    const A = mk(),
      N = mk();
    a.uniforms.uK.value = k;
    quad.material = a;
    r.setRenderTarget(A);
    r.render(sc, cam);
    n.uniforms.t.value = A.texture;
    n.uniforms.K.value = k > 2 ? 3.2 : 6;
    quad.material = n;
    r.setRenderTarget(N);
    r.render(sc, cam);
    return { a: A.texture, n: N.texture, A, N };
  });
  r.setRenderTarget(old);
  return out;
}

// ── 지형 ──
// 땅의 높이를 481 x 481개의 숫자로 저장하고, 누구든 h(x, z)로 물어볼 수 있게 합니다.
export class Terrain {
  constructor(era) {
    this.era = era;
    const N = RES + 1,
      d = (this.d = new Float32Array(N * N)),
      s = era.seed,
      type = era.terrain;
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const x = (i / RES - 0.5) * SIZE,
          z = (j / RES - 0.5) * SIZE,
          R = Math.hypot(x, z);
        let h;
        // 큰 언덕(big) + 중간 굴곡(mid) + 잔굴곡(sm)
        const big = fbm(x * 0.006 + 50, z * 0.006 + 50, s, 4),
          mid = fbm(x * 0.022, z * 0.022, s + 9, 4),
          sm = fbm(x * 0.09, z * 0.09, s + 19, 3);
        h =
          2.1 +
          (big - 0.45) * (type == 'plains' ? 11 : type == 'valley' ? 19 : 13) +
          (mid - 0.5) * 4.2 +
          (sm - 0.5) * 0.75;
        if (type == 'desert') {
          // 메사와 모래언덕
          const dn = 1 - Math.abs(fbm(x * 0.011 + z * 0.004, z * 0.02, s + 31, 3) * 2 - 1);
          h += dn * dn * 3 * sst(60, 140, R);
          const me = fbm(x * 0.0085 + 7, z * 0.0085 + 3, s + 41, 4) + sst(170, 400, R) * 0.2;
          let c = sst(0.62, 0.665, me) * 17 + sst(0.7, 0.73, me) * 15;
          c += (fbm(x * 0.05, z * 0.05, s + 43, 3) - 0.5) * 4 * sst(0.6, 0.66, me);
          h += c * sst(95, 170, R);
        }
        // 가장자리로 갈수록 높아지는 산이 자연스러운 울타리가 됩니다.
        const rim = sst(300, 470, R);
        h +=
          rim *
          (type == 'plains' ? 42 : type == 'valley' ? 75 : 46) *
          (0.45 + fbm(x * 0.012, z * 0.012, s + 51, 4) * 1.1);
        if (type == 'valley') {
          const rg = 1 - Math.abs(fbm(x * 0.009, z * 0.009, s + 61, 4) * 2 - 1);
          h += rg * rg * rg * 24 * sst(110, 230, R);
        }
        // 시작 지점 근처는 평평하게 다듬습니다.
        const flat = sst(75, 18, Math.hypot(x - 4, z + 12));
        h = lerp(h, 2.3 + (mid - 0.5) * 1.6 + (sm - 0.5) * 0.5, flat * 0.9);
        // 호수 + 개울
        const lr =
          Math.hypot(x - LAKE.x, (z - LAKE.z) * 1.35) / LAKE.r +
          (fbm(x * 0.02, z * 0.02, s + 71, 3) - 0.5) * 0.75;
        const k = sst(1.5, 0.72, lr);
        h = lerp(h, Math.min(h, 1.05), k * 0.95);
        h = lerp(h, -3.8, sst(1.02, 0.45, lr));
        const rv = Math.abs(
            z + 96 + Math.sin(x * 0.017 + s) * 34 + Math.sin(x * 0.041) * 9 - sst(0, 300, Math.abs(x)) * 26,
          ),
          rw = sst(26, 6, rv) * sst(20, 60, Math.abs(x - LAKE.x));
        h = lerp(
          h,
          Math.min(h, 1.1),
          sst(44, 16, rv) * sst(20, 60, Math.abs(x - LAKE.x)) * 0.93 * (1 - rim * 0.4),
        );
        h = lerp(h, -1.25, rw * (1 - rim * 0.35));
        d[j * N + i] = h;
      }
    this.N = N;
  }
  // (x, z)의 땅 높이. 가까운 격자점의 높이를 거리에 맞춰 섞습니다. 게임 전체에서 가장 많이 불려요.
  h(x, z) {
    const N = this.N,
      u = clamp((x / SIZE + 0.5) * RES, 0, RES - 0.001),
      v = clamp((z / SIZE + 0.5) * RES, 0, RES - 0.001),
      i = u | 0,
      j = v | 0,
      a = u - i,
      b = v - j,
      d = this.d,
      k = j * N + i,
      h00 = d[k],
      h10 = d[k + 1],
      h01 = d[k + N],
      h11 = d[k + N + 1];
    return a + b < 1
      ? h00 + (h10 - h00) * a + (h01 - h00) * b
      : h11 + (h01 - h11) * (1 - a) + (h10 - h11) * (1 - b);
  }
  // 경사: 조금 떨어진 곳과의 높이 차이로 구합니다.
  slope(x, z, e = 1.5) {
    return Math.hypot(this.h(x + e, z) - this.h(x - e, z), this.h(x, z + e) - this.h(x, z - e)) / (2 * e);
  }
  // 숫자로 된 높이를 실제 3D 땅으로 만들고 재질을 입힙니다.
  build(r, trees, sunDir) {
    const N = this.N,
      g = new THREE.PlaneGeometry(SIZE, SIZE, RES, RES);
    g.rotateX(-Math.PI / 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setY(i, this.d[i]);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    // 높이맵 텍스처(식물 배치용), 숲 그늘맵
    this.hTex = new THREE.DataTexture(this.d, N, N, THREE.RedFormat, THREE.FloatType);
    this.hTex.minFilter = this.hTex.magFilter = THREE.NearestFilter;
    this.hTex.needsUpdate = true;
    const c = document.createElement('canvas');
    c.width = c.height = 1024;
    const x = c.getContext('2d');
    x.fillStyle = '#fff';
    x.fillRect(0, 0, 1024, 1024);
    const S = 1024 / SIZE,
      el = Math.max(sunDir.y, 0.25);
    // 먼 나무의 그림자를 한 장의 그림에 미리 그려 둡니다. 실시간 그림자는 가까운 곳만 계산하기 때문입니다.
    for (const t of trees) {
      const L = Math.min((t.H * 0.62) / el, 60),
        cx = (t.x - sunDir.x * L * 0.75 + SIZE / 2) * S,
        cy = (t.z - sunDir.z * L * 0.75 + SIZE / 2) * S;
      x.save();
      x.translate(cx, cy);
      x.rotate(Math.atan2(sunDir.z, sunDir.x));
      const g = x.createRadialGradient(0, 0, 0, 0, 0, 1);
      g.addColorStop(0, 'rgba(0,0,0,.62)');
      g.addColorStop(0.6, 'rgba(0,0,0,.34)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      x.scale(L * 0.75 * S + t.cr * S, t.cr * 1.15 * S);
      x.fillStyle = g;
      x.beginPath();
      x.arc(0, 0, 1, 0, 7);
      x.fill();
      x.restore();
    }
    this.shade = new THREE.CanvasTexture(c);
    this.shade.flipY = false;
    this.shade.generateMipmaps = true;
    const e = this.era,
      gr = e.ground,
      T = (this.tex = groundTextures(r, [gr.a, gr.b, gr.c]));
    // 땅 재질: 높이, 경사, 물과의 거리에 따라 풀밭·흙·바위를 섞고 물가는 젖어 보이게 합니다.
    const m = new THREE.MeshStandardMaterial({ roughness: 0.95 });
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, {
        tA: { value: T[0].a },
        nA: { value: T[0].n },
        tB: { value: T[1].a },
        nB: { value: T[1].n },
        tC: { value: T[2].a },
        nC: { value: T[2].n },
        tN: { value: noiseTex() },
        tS: { value: this.shade },
      });
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWP;varying vec3 vWN;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWP=position;vWN=normal;');
      s.fragmentShader = s.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
varying vec3 vWP;varying vec3 vWN;uniform sampler2D tA,nA,tB,nB,tC,nC,tN,tS;vec3 gN;float gR;float gAO;
vec4 two(sampler2D t,vec2 u,float k){vec2 v=mat2(.8,.6,-.6,.8)*u*.73+.31;return mix(texture2D(t,u),texture2D(t,v),k);}
vec3 dec(vec4 c){return c.rgb*c.rgb/.62;}`,
        )
        .replace(
          '#include <color_fragment>',
          `vec2 P=vWP.xz;vec3 wn=normalize(vWN);float dist=length(vWP-cameraPosition);
 vec4 n0=texture2D(tN,P*.0043),n1=texture2D(tN,P*.021),n2_=texture2D(tN,P*.13);float k=smoothstep(.42,.58,n1.g);
 vec2 ua=P*.4,ub=P*.31;vec4 A=two(tA,ua,k),B=two(tB,ub,k);vec4 NA=two(nA,ua,k),NB=two(nB,ub,k);
 vec4 A2=texture2D(tA,P*.043);A.rgb=mix(A.rgb,A2.rgb*.55+A.rgb*.45,smoothstep(12.,70.,dist)*.7);
 float sl=1.-wn.y;vec2 uc=abs(wn.x)>abs(wn.z)?vWP.zy:vWP.xy;vec4 C=texture2D(tC,uc*.11),C2=texture2D(tC,uc*.027);vec4 NC=texture2D(nC,uc*.11);
 vec3 ca=dec(A)*${v3(gr.ca)}*2.3,cb=dec(B)*${v3(gr.cb)}*2.1,cc=dec(C)*${v3(gr.cc)}*(1.1+1.5*C2.a);
 ${gr.strata ? `float st=vWP.y+n1.r*2.5;float s1=texture2D(tN,vec2(.37,st*.043)).r,s2=texture2D(tN,vec2(.71,st*.21)).g;cc*=mix(vec3(.62,.46,.42),vec3(1.38,1.22,1.05),smoothstep(.3,.7,s1))*(.7+.6*s2);` : ''}
 ${gr.moss ? `float ms=smoothstep(.5,.72,n1.b+.2*n2_.g)*smoothstep(.35,.1,sl);ca=mix(ca,vec3(.10,.15,.035)*(.5+1.1*A.a),ms*${gr.moss.toFixed(2)});cc=mix(cc,vec3(.09,.12,.035)*(.5+C.a),smoothstep(.55,.75,n1.g)*.6);` : ''}
 float shore=smoothstep(1.35,.35,vWP.y+(n1.r-.5)*.9);
 float wb=clamp(smoothstep(.5,.7,n0.g+.18*(n2_.r-.5))*.85+shore+smoothstep(.10,.2,sl)*.6,0.,1.);wb=smoothstep(.32,.68,wb+(B.a-A.a)*.45);
 float wc=smoothstep(.19,.33,sl+(C.a-.5)*.12+(n1.r-.5)*.06);
 vec3 c=mix(mix(ca,cb,wb),cc,wc);float hgt=mix(mix(A.a,B.a,wb),C.a,wc);
 c*=.72+.56*n0.b;c*=.82+.36*n1.a;float wet=smoothstep(.62,-.02,vWP.y+(n2_.r-.5)*.22);c*=mix(1.,.42,wet);
 diffuseColor.rgb=c;gR=mix(mix(.96,.8,wb*.4),.30,wet*.85);gAO=mix(.45,1.,smoothstep(.08,.55,hgt));
 vec3 nm=mix(mix(NA.xyz,NB.xyz,wb),NC.xyz,wc)*2.-1.;float nf=.8*smoothstep(160.,6.,dist);nm.xy*=nf;
 vec3 Tn=wc>.5?(abs(wn.x)>abs(wn.z)?vec3(0,nm.y,nm.x):vec3(nm.x,nm.y,0)):vec3(nm.x,0,nm.y);gN=normalize(wn+Tn);`,
        )
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=gR;')
        .replace('#include <normal_fragment_maps>', 'normal=normalize((viewMatrix*vec4(gN,0.)).xyz);')
        .replace(
          '#include <aomap_fragment>',
          `float shd=texture2D(tS,vWP.xz/${SIZE}.+.5).r;reflectedLight.directDiffuse*=mix(1.,shd,smoothstep(50.,72.,dist))*mix(.7,1.,gAO);reflectedLight.indirectDiffuse*=gAO*mix(.5,1.,shd);reflectedLight.indirectSpecular*=gAO*mix(.4,1.,shd);reflectedLight.directSpecular*=mix(.3,1.,shd);`,
        );
    };
    const o = new THREE.Mesh(g, m);
    o.receiveShadow = true;
    this.mesh = o;
    return o;
  }
}

// 걸어갈 수 없는 먼 산의 고리와, 백악기의 화산(용암과 연기)
export function farMountains(era) {
  const g = new THREE.PlaneGeometry(1, 1, 220, 16),
    p = g.attributes.position,
    s = era.seed;
  const col = [];
  for (let j = 0; j <= 16; j++)
    for (let i = 0; i <= 220; i++) {
      const a = (i / 220) * Math.PI * 2,
        f = j / 16,
        r = 440 + f * 1500,
        x = Math.sin(a) * r,
        z = Math.cos(a) * r;
      const n = fbm(x * 0.0021 + 9, z * 0.0021 + 4, s + 80, 5),
        rg = 1 - Math.abs(fbm(x * 0.0035, z * 0.0035, s + 90, 5) * 2 - 1);
      let h =
        -14 +
        sst(0, 0.55, f) *
          sst(1.05, 0.55, f) *
          (era.terrain == 'plains' ? 170 : era.terrain == 'valley' ? 330 : 210) *
          (n * n * 1.7 + rg * rg * 0.35);
      if (era.terrain == 'desert') h = Math.round(h / 34) * 34 * 0.7 + h * 0.3;
      p.setXYZ(j * 221 + i, x, h, z);
    }
  g.computeVertexNormals();
  const m = new THREE.MeshStandardMaterial({
    color: new THREE.Color(...era.ground.cc)
      .lerp(new THREE.Color(...(era.ground.moss ? [0.07, 0.1, 0.045] : era.ground.cc)), era.ground.moss || 0)
      .multiplyScalar(0.75),
    roughness: 1,
    side: THREE.DoubleSide,
  });
  const o = new THREE.Mesh(g, m);
  const gr = new THREE.Group();
  gr.add(o);
  if (era.volcano) {
    const R = 560,
      vg = new THREE.CylinderGeometry(1, 1, 1, 120, 50, true),
      q = vg.attributes.position;
    for (let i = 0; i < q.count; i++) {
      const a = Math.atan2(q.getX(i), q.getZ(i)),
        t = 0.5 - q.getY(i),
        rr = 52 + Math.pow(t, 1.55) * R,
        rid = (fbm(a * 7 + 20, t * 4, 3, 4) - 0.5) * (18 + 110 * t) * Math.min(1, t * 5);
      q.setXYZ(
        i,
        Math.sin(a) * (rr + rid),
        400 * (1 - t) + (fbm(a * 9, t * 9, 7, 3) - 0.5) * 22 - 10,
        Math.cos(a) * (rr + rid),
      );
    }
    vg.computeVertexNormals();
    const vm = new THREE.MeshStandardMaterial({ color: 0x2a2320, roughness: 1 });
    vm.onBeforeCompile = (s) => {
      s.uniforms.uT = G.time;
      s.uniforms.uN = { value: noiseTex() };
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vP;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvP=position;');
      s.fragmentShader = s.fragmentShader
        .replace(
          '#include <common>',
          '#include <common>\nvarying vec3 vP;uniform float uT;uniform sampler2D uN;',
        )
        .replace(
          '#include <emissivemap_fragment>',
          `float an=atan(vP.x,vP.z);float r=texture2D(uN,vec2(an*.9,vP.y*.0011+.2)).r;float lav=smoothstep(.035,.0,abs(r-.52))*smoothstep(120.,390.,vP.y);float fl=.6+.4*texture2D(uN,vec2(an*3.,vP.y*.006+uT*.012)).g;totalEmissiveRadiance+=vec3(3.4,.62,.08)*lav*fl*1.4;diffuseColor.rgb*=.6+.8*texture2D(uN,vec2(an*4.,vP.y*.01)).b;`,
        );
    };
    const v = new THREE.Mesh(vg, vm);
    v.position.set(210, 0, -1080);
    gr.add(v);
    // 연기 기둥
    const n = 46,
      ig = new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(1, 1));
    ig.instanceCount = n;
    ig.setAttribute(
      'aI',
      new THREE.InstancedBufferAttribute(
        new Float32Array(n).map((_, i) => i / n),
        1,
      ),
    );
    const sm = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      fog: false,
      uniforms: { uT: G.time, uN: { value: noiseTex() } },
      vertexShader: `attribute float aI;uniform float uT;varying vec2 vU;varying float vA,vI;void main(){vU=uv;vI=aI;float a=fract(aI+uT*.006);vA=a;vec3 c=vec3(210.+a*a*620.+sin(aI*50.)*30.*a,385.+pow(a,.62)*560.,-1080.+sin(aI*31.)*55.*a);float s=70.+a*430.;float r=aI*6.28+uT*.02;vec2 q=mat2(cos(r),sin(r),-sin(r),cos(r))*position.xy;vec4 mv=viewMatrix*vec4(c,1.);mv.xy+=q*s;gl_Position=projectionMatrix*mv;}`,
      fragmentShader: `varying vec2 vU;varying float vA,vI;uniform sampler2D uN;uniform float uT;void main(){vec2 p=vU*2.-1.;float n=texture2D(uN,vU*.55+vI*7.).r*.65+texture2D(uN,vU*1.3+vI*3.+uT*.003).g*.35;float a=smoothstep(1.,.15,length(p)+(.5-n)*1.1)*smoothstep(0.,.05,vA)*smoothstep(1.,.45,vA)*.62;vec3 c=mix(vec3(.17,.125,.12),vec3(.95,.52,.32),smoothstep(.35,.8,n+(-p.x*.25+p.y*.2)))*.75;c+=vec3(2.2,.45,.08)*smoothstep(.13,.0,vA)*.7;c=mix(c,${v3(era.fog.col)},.32);gl_FragColor=vec4(c,a);}`,
    });
    const so = new THREE.Mesh(ig, sm);
    so.frustumCulled = false;
    so.renderOrder = 2;
    gr.add(so);
  }
  return gr;
}
