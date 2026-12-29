// ============================================================
// post.js: 사진 보정에 해당하는 마무리와 물, 먼지, 안개, 포탈
//
// 한 프레임이 그려지는 순서 (Post.render)
//   장면 → 물·포탈 덧그리기 → 구석 그늘(AO) → 햇살 → 빛 번짐(블룸) → 합치며 색 보정 → 계단 현상 제거(FXAA)
// `...` 안은 GPU 코드(GLSL)입니다.
// ============================================================
import * as THREE from 'three';
import { G, noiseTex, LAKE } from './world.js';
const VS = 'varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}';
const COM = `varying vec2 vUv;uniform mat4 uPI,uP;uniform vec2 uR;vec3 vpos(vec2 u,float d){d=min(d,.99999);vec4 p=uPI*vec4(vec3(u,d)*2.-1.,1.);return p.xyz/p.w;}`;
// 화면 보정 담당
export class Post {
  constructor(r) {
    this.r = r;
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.sc = new THREE.Scene();
    this.q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.q.frustumCulled = false;
    this.sc.add(this.q);
    // 보정 셰이더에 넘기는 값. uExp 밝기, uGr 색감, uWarp 화면 휘기, uFade 화면 덮기(전환 효과)
    const U = (this.U = {
      tC: { value: null },
      tD: { value: null },
      tAO: { value: null },
      tB: { value: null },
      tS: { value: null },
      uPI: { value: new THREE.Matrix4() },
      uP: { value: new THREE.Matrix4() },
      uR: { value: new THREE.Vector2() },
      uSun: { value: new THREE.Vector3() },
      uSunC: { value: new THREE.Color() },
      uT: G.time,
      uExp: { value: 1 },
      uGr: { value: new THREE.Vector3(1, 1, 1) },
      uWarp: { value: 0 },
      uFade: { value: 0 },
      uShaft: { value: 1 },
      uE: { value: new THREE.Vector2() },
      uK: { value: 0 },
    });
    const M = (fs, o = {}) =>
      new THREE.ShaderMaterial({
        uniforms: U,
        vertexShader: VS,
        fragmentShader: fs,
        depthTest: false,
        depthWrite: false,
        blending: THREE.NoBlending,
        toneMapped: false,
        ...o,
      });
    this.copy = M('varying vec2 vUv;uniform sampler2D tC;void main(){gl_FragColor=texture2D(tC,vUv);}');
    // AO: 물체 사이 구석진 곳을 어둡게 해 입체감을 냅니다.
    this.ao = M(
      COM +
        `uniform sampler2D tD;void main(){vec2 uv0=(floor(vUv*uR)+.5)/uR;float d=texture2D(tD,uv0).r;vec3 p=vpos(uv0,d);if(d>=.99999||-p.z>75.){gl_FragColor=vec4(1.,min(-p.z,9000.),0.,1.);return;}vec2 e=1./uR;
      vec3 px=vpos(uv0+vec2(e.x,0),texture2D(tD,uv0+vec2(e.x,0)).r)-p,nx=p-vpos(uv0-vec2(e.x,0),texture2D(tD,uv0-vec2(e.x,0)).r),py=vpos(uv0+vec2(0,e.y),texture2D(tD,uv0+vec2(0,e.y)).r)-p,ny=p-vpos(uv0-vec2(0,e.y),texture2D(tD,uv0-vec2(0,e.y)).r);
      vec3 n=normalize(cross(abs(px.z)<abs(nx.z)?px:nx,abs(py.z)<abs(ny.z)?py:ny));float a=fract(52.98*fract(dot(floor(gl_FragCoord.xy),vec2(.0671,.00584))))*6.283,o=0.;float R=.9,rs=R*uP[1][1]*.5/max(-p.z,.4);rs=min(rs,.09);
      for(int i=0;i<12;i++){float f=(float(i)+.5)/12.;float t=a+float(i)*2.399;vec2 u=uv0+vec2(cos(t)*uR.y/uR.x,sin(t))*rs*f;u=(floor(u*uR)+.5)/uR;if(u.x<0.||u.y<0.||u.x>1.||u.y>1.)continue;vec3 q=vpos(u,texture2D(tD,u).r)-p;float l=length(q);o+=max(0.,dot(n,q)/max(l,.001)-.12)*smoothstep(R*1.6,R*.3,l);}
      o=1.-o/12.*2.1;gl_FragColor=vec4(mix(clamp(o,0.,1.),1.,smoothstep(25.,75.,-p.z)),-p.z,0.,1.);}`,
    );
    // bright → down → up: 밝은 부분만 골라 흐리게 퍼뜨리는 빛 번짐
    this.bright = M(
      `varying vec2 vUv;uniform sampler2D tC;uniform vec2 uE;void main(){vec3 c=vec3(0);for(int y=-1;y<2;y+=2)for(int x=-1;x<2;x+=2){vec3 s=min(texture2D(tC,vUv+vec2(x,y)*uE*.5).rgb,vec3(24.));c+=s/(1.+dot(s,vec3(.33))*.4);}c*=.25;float l=max(c.r,max(c.g,c.b));gl_FragColor=vec4(c*smoothstep(.55,2.2,l),1.);}`,
    );
    this.down = M(
      `varying vec2 vUv;uniform sampler2D tC;uniform vec2 uE;void main(){vec3 c=texture2D(tC,vUv).rgb*4.;for(int y=-1;y<2;y+=2)for(int x=-1;x<2;x+=2)c+=texture2D(tC,vUv+vec2(x,y)*uE).rgb;gl_FragColor=vec4(c/8.,1.);}`,
    );
    this.up = M(
      `varying vec2 vUv;uniform sampler2D tC;uniform vec2 uE;void main(){vec3 c=vec3(0);for(int y=-1;y<2;y++)for(int x=-1;x<2;x++)c+=texture2D(tC,vUv+vec2(x,y)*uE).rgb*float((2-abs(x))*(2-abs(y)));gl_FragColor=vec4(c/16.*.85,1.);}`,
      { blending: THREE.AdditiveBlending, transparent: true },
    );
    // 태양에서 뻗어 나오는 햇살
    this.shaft = M(
      `varying vec2 vUv;uniform sampler2D tC,tD;uniform vec3 uSun;uniform float uT;void main(){vec2 d=(uSun.xy-vUv);float j=fract(52.98*fract(dot(gl_FragCoord.xy,vec2(.0671,.00584))));float a=0.;d*=.9/28.;vec2 u=vUv+d*j;float w=1.;for(int i=0;i<28;i++){if(u.x>0.&&u.y>0.&&u.x<1.&&u.y<1.){float s=step(.99999,texture2D(tD,u).r);float g=exp(-dot(u-uSun.xy,u-uSun.xy)*9.);a+=s*w*g;}u+=d;w*=.965;}gl_FragColor=vec4(a/28.*uSun.z*.13);}`,
    );
    // 모두 합치고 ACES(영화에서 쓰는 톤매핑)로 색을 다듬습니다. 비네트와 미세한 필름 입자도 여기서 넣어요.
    this.comp = M(
      COM +
        `uniform sampler2D tC,tAO,tB,tS;uniform vec3 uSunC,uGr;uniform float uExp,uWarp,uFade,uT,uShaft;
      vec3 aces(vec3 v){v=mat3(.59719,.076,.0284,.35458,.90834,.13383,.04823,.01566,.83777)*v;v=(v*(v+.0245786)-.000090537)/(v*(.983729*v+.432951)+.238081);return clamp(mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602)*v,0.,1.);}
      void main(){vec2 c=vUv-.5;vec2 u=vUv;vec3 col;float r2=dot(c,c);if(uWarp>.002){col=vec3(0);float j=fract(sin(dot(gl_FragCoord.xy,vec2(12.98,78.2)))*43758.5);for(int i=0;i<14;i++){float f=(float(i)+j)/14.;col+=texture2D(tC,.5+c*(1.-f*uWarp*.55)).rgb;}col/=14.;}
        else{vec2 k=c*r2*.0035;col=vec3(texture2D(tC,u+k).r,texture2D(tC,u).g,texture2D(tC,u-k).b);}
        vec2 e=2./uR;float z=texture2D(tAO,u).g,ao=0.,w=0.;for(int y=-1;y<3;y++)for(int x=-1;x<3;x++){vec4 s=texture2D(tAO,u+(vec2(x,y)-.5)*e);float k=exp(-abs(s.g-z)*3./(1.+z*.08));ao+=s.r*k;w+=k;}ao=(ao+.05)/(w+.05);col*=mix(vec3(ao*ao*.4+ao*.6),vec3(1.),.05);
        col+=texture2D(tB,u).rgb*.024;col+=uSunC*texture2D(tS,u).r*uShaft;
        col*=uExp*(1.-r2*.62);col=aces(col*1.25);col=pow(col,vec3(1./2.2));float l=dot(col,vec3(.3,.59,.11));col=mix(vec3(l),col,1.09)*uGr;col=mix(col,col*col*(3.-2.*col),.22);
        col+=(fract(sin(dot(gl_FragCoord.xy+mod(uT*60.,97.),vec2(12.9898,78.233)))*43758.5453)-.5)*.022*(1.-l*.6);col=mix(col,vec3(1.,.985,.95),uFade);gl_FragColor=vec4(col,1.);}`,
    );
    // 물체 가장자리의 계단 현상을 부드럽게 만듭니다.
    this.fxaa = M(
      `varying vec2 vUv;uniform sampler2D tC;uniform vec2 uE;float L(vec3 c){return dot(c,vec3(.299,.587,.114));}void main(){vec3 m=texture2D(tC,vUv).rgb;float a=L(texture2D(tC,vUv+vec2(-1,-1)*uE).rgb),b=L(texture2D(tC,vUv+vec2(1,-1)*uE).rgb),c=L(texture2D(tC,vUv+vec2(-1,1)*uE).rgb),d=L(texture2D(tC,vUv+vec2(1,1)*uE).rgb),l=L(m),mn=min(l,min(min(a,b),min(c,d))),mx=max(l,max(max(a,b),max(c,d)));vec3 o=m;if(mx-mn>max(.05,mx*.14)){vec2 g=vec2(-((a+b)-(c+d)),(a+c)-(b+d));g=clamp(g/(min(abs(g.x),abs(g.y))+max((a+b+c+d)*.03,.008)),-6.,6.)*uE;vec3 A=.5*(texture2D(tC,vUv+g*(1./3.-.5)).rgb+texture2D(tC,vUv+g*(2./3.-.5)).rgb),B=A*.5+.25*(texture2D(tC,vUv-g*.5).rgb+texture2D(tC,vUv+g*.5).rgb);float q=L(B);o=(q<mn||q>mx)?A:B;}gl_FragColor=vec4(o,1.);}`,
    );
  }
  // 화면 크기에 맞춰 중간 결과를 담을 그림판(렌더 타깃)을 만듭니다.
  size(w, h) {
    if (w == this.w && h == this.h) return;
    this.w = w;
    this.h = h;
    this.all?.forEach((t) => t.dispose());
    const H = { type: THREE.HalfFloatType, depthBuffer: false },
      mk = (a, b, o = {}) =>
        new THREE.WebGLRenderTarget(Math.max(1, a | 0), Math.max(1, b | 0), { ...H, ...o });
    const dt = new THREE.DepthTexture(w, h, THREE.FloatType);
    this.main = mk(w, h, { depthBuffer: true, depthTexture: dt, samples: 4 });
    this.wat = mk(w, h);
    this.aoT = mk(w / 2, h / 2, { minFilter: THREE.NearestFilter, magFilter: THREE.LinearFilter });
    this.shT = mk(w / 3, h / 3);
    this.ldr = mk(w, h, { type: THREE.UnsignedByteType });
    this.bl = [];
    let a = w / 2,
      b = h / 2;
    for (let i = 0; i < 6; i++) {
      this.bl.push(mk(a, b));
      a /= 2;
      b /= 2;
    }
    this.all = [this.main, this.wat, this.aoT, this.shT, this.ldr, ...this.bl];
    this.U.uR.value.set(w, h);
  }
  // 화면 전체에 셰이더 m을 한 번 돌려 결과를 t에 담습니다. t가 null이면 진짜 화면입니다.
  pass(m, t, src) {
    if (src) this.U.tC.value = src.texture;
    if (src) this.U.uE.value.set(1 / src.width, 1 / src.height);
    this.q.material = m;
    this.r.setRenderTarget(t);
    this.r.render(this.sc, this.cam);
  }
  // 한 프레임 그리기
  render(W, cam) {
    const r = this.r,
      U = this.U;
    r.autoClear = false;
    U.uPI.value.copy(cam.projectionMatrixInverse);
    U.uP.value.copy(cam.projectionMatrix);
    r.setRenderTarget(this.main);
    r.clear();
    r.render(W.scene, cam);
    U.tD.value = this.main.depthTexture;
    this.pass(this.copy, this.wat, this.main);
    const ov = W.overlayU;
    ov.tC.value = this.main.texture;
    ov.tD.value = this.main.depthTexture;
    ov.uR.value.copy(U.uR.value);
    ov.uPI.value.copy(cam.projectionMatrixInverse);
    ov.uPr.value.copy(cam.projectionMatrix);
    r.setRenderTarget(this.wat);
    r.render(W.overlay, cam);
    this.pass(this.ao, this.aoT);
    // 태양이 화면의 어디에 있는지 계산합니다. 태양 쪽을 볼 때만 햇살을 그립니다.
    const s = W.sunDir.clone().multiplyScalar(1000).add(cam.position).project(cam),
      f = new THREE.Vector3();
    cam.getWorldDirection(f);
    const on = THREE.MathUtils.smoothstep(f.dot(W.sunDir), 0.05, 0.6);
    U.uSun.value.set(s.x * 0.5 + 0.5, s.y * 0.5 + 0.5, on);
    if (on > 0) this.pass(this.shaft, this.shT);
    U.uShaft.value = on > 0 ? W.shaft : 0;
    this.pass(this.bright, this.bl[0], this.wat);
    for (let i = 1; i < 6; i++) this.pass(this.down, this.bl[i], this.bl[i - 1]);
    for (let i = 5; i > 0; i--) this.pass(this.up, this.bl[i - 1], this.bl[i]);
    U.tAO.value = this.aoT.texture;
    U.tB.value = this.bl[0].texture;
    U.tS.value = this.shT.texture;
    this.pass(this.comp, this.ldr, this.wat);
    this.pass(this.fxaa, null, this.ldr);
  }
}
// ── 오버레이(물·입자·포탈): 불투명 장면의 색/깊이를 읽어 굴절과 화면공간 반사를 계산 ──
const OV = `uniform sampler2D tC,tD,tN;uniform samplerCube tE;uniform vec2 uR;uniform mat4 uPI,uPr;uniform float uT;
float lz(float d){vec4 p=uPI*vec4(0.,0.,d*2.-1.,1.);return -p.z/p.w;}`;
// 물: 아래는 굴절되어 비치고, 표면에는 하늘과 주변이 반사됩니다. 얕은 각도로 볼수록 거울 같아져요(프레넬 효과).
export function makeWater(era, ov, fogFn) {
  const m = new THREE.ShaderMaterial({
    uniforms: ov,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    vertexShader:
      'varying vec3 vW;varying vec4 vC;void main(){vec4 w=modelMatrix*vec4(position,1.);vW=w.xyz;vC=projectionMatrix*viewMatrix*w;gl_Position=vC;}',
    fragmentShader:
      OV +
      `varying vec3 vW;varying vec4 vC;uniform vec3 uSunD,uSunC;${fogFn}
  vec2 gr(vec2 p,float s){float e=.004;float a=texture2D(tN,p).b,b=texture2D(tN,p+vec2(e,0)).b,c=texture2D(tN,p+vec2(0,e)).b;return vec2(a-b,a-c)*s;}
  void main(){vec2 u=gl_FragCoord.xy/uR;float d0=texture2D(tD,u).r;float zS=lz(d0),zW=vC.w;if(zS<zW)discard;vec3 V=vW-cameraPosition;float dist=length(V);V/=dist;
   vec2 p=vW.xz;float at=1./(1.+dist*.018);vec2 g=gr(p*.021+uT*vec2(.0042,.0031),1.)+gr(p*.057-uT*vec2(.0061,-.0035),.8)+gr(p*.19+uT*vec2(-.011,.013),.45);vec3 N=normalize(vec3(g.x*.95*at,1.,g.y*.95*at));
   float th=(zS-zW)*dist/zW;vec2 ru=u+N.xz*.35*clamp(th*.4,0.,1.)*at;float zr=lz(texture2D(tD,ru).r);if(zr<zW)ru=u;else th=(zr-zW)*dist/zW;
   vec3 bot=texture2D(tC,ru).rgb;vec3 ab=exp(-th*vec3(1.05,.55,.62)*.85);vec3 wc=${`vec3(${era.water})`}*(.55+.45*uSunC);vec3 refr=bot*ab+wc*(1.-ab)*.85;
   vec3 R=reflect(V,N);R.y=abs(R.y);vec3 sky=textureCube(tE,vec3(R.x,max(R.y,.02),R.z)).rgb;
   // 화면공간 반사
   vec3 P0=(viewMatrix*vec4(vW,1.)).xyz,Rv=normalize((viewMatrix*vec4(R,0.)).xyz);float hit=0.;vec2 hu=u;float st=.35+dist*.012,t=st;float jit=fract(52.98*fract(dot(gl_FragCoord.xy,vec2(.0671,.00584))));t*=.5+jit;
   for(int i=0;i<34;i++){vec3 q=P0+Rv*t;vec4 c=uPr*vec4(q,1.);if(c.w<=0.)break;vec2 s=c.xy/c.w*.5+.5;if(s.x<0.||s.x>1.||s.y<0.||s.y>1.)break;float ds=texture2D(tD,s).r;float z=lz(ds);if(z<-q.z&&ds<.99999){if(-q.z-z<st*3.5+1.2){float lo=t-st,hi=t;for(int k=0;k<5;k++){float mi=.5*(lo+hi);vec3 qq=P0+Rv*mi;vec4 cc=uPr*vec4(qq,1.);vec2 ss=cc.xy/cc.w*.5+.5;if(lz(texture2D(tD,ss).r)<-qq.z){hi=mi;s=ss;}else lo=mi;}hu=s;vec2 ed=smoothstep(0.,.09,s)*smoothstep(1.,.91,s);hit=ed.x*ed.y;break;}}t+=st;st*=1.13;}
   vec3 refl=mix(sky,texture2D(tC,hu).rgb,hit);float F=.02+.98*pow(1.-max(dot(-V,N),0.),5.);F=min(F,.93);
   vec3 c=mix(refr,refl,F);vec3 hv=normalize(uSunD-V);c+=uSunC*pow(max(dot(N,hv),0.),700.)*22.*(1.-hit);
   float foam=smoothstep(.16,.0,th)*smoothstep(.42,.75,texture2D(tN,p*.35+uT*.01).a*.6+.4*texture2D(tN,p*.11-uT*.006).b);c=mix(c,vec3(.55)*uSunC,foam*.35);c=mix(c,eraFog(c,vW-cameraPosition),1.);
   gl_FragColor=vec4(c,smoothstep(0.,.10,th));}`,
  });
  const g = new THREE.PlaneGeometry(1400, 1400);
  g.rotateX(-Math.PI / 2);
  const o = new THREE.Mesh(g, m);
  o.frustumCulled = false;
  return o;
}
// 공기 중에 떠다니는 먼지 700개
export function makeMotes(era, ov) {
  const n = 700,
    g = new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(1, 1));
  g.instanceCount = n;
  const a = new Float32Array(n * 4);
  for (let i = 0; i < n * 4; i++) a[i] = Math.random();
  g.setAttribute('aR', new THREE.InstancedBufferAttribute(a, 4));
  const m = new THREE.ShaderMaterial({
    uniforms: ov,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: `attribute vec4 aR;uniform float uT;varying vec2 vU;varying float vA,vZ;uniform vec3 uSunD;void main(){vU=uv*2.-1.;vec3 b=vec3(26.,9.,26.);vec3 p=aR.xyz*b+vec3(sin(uT*.21+aR.w*40.),sin(uT*.33+aR.x*30.)*.5,cos(uT*.17+aR.y*50.))*.9+vec3(uT*.28,0.,uT*.12);p=mod(p-cameraPosition,b)-b*.5+cameraPosition;vec4 mv=viewMatrix*vec4(p,1.);float d=length(mv.xyz);vZ=-mv.z;vec3 V=normalize(p-cameraPosition);vA=(.12+.88*pow(max(dot(V,uSunD),0.),3.))*smoothstep(13.,6.,d)*smoothstep(.5,1.5,d)*(.4+.6*sin(uT*1.7+aR.w*60.)*.5+.5*aR.w);mv.xy+=position.xy*(.012+.022*aR.w*aR.w);gl_Position=projectionMatrix*mv;}`,
    fragmentShader:
      OV +
      `varying vec2 vU;varying float vA,vZ;uniform vec3 uSunC;void main(){if(lz(texture2D(tD,gl_FragCoord.xy/uR).r)<vZ)discard;float a=smoothstep(1.,.1,length(vU));gl_FragColor=vec4(uSunC*vec3(${era.dust})*a*vA*1.1,1.);}`,
  });
  const o = new THREE.Mesh(g, m);
  o.frustumCulled = false;
  o.renderOrder = 5;
  return o;
}
// 흙먼지: 싸우거나 달릴 때 발밑에서 피어오릅니다.
// 먼지 덩이 140개를 돌려 가며 다시 씁니다. puff(x, y, z, 크기, 개수)로 뿜어요.
export function makeDust(era, ov) {
  const n = 140,
    g = new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(1, 1));
  g.instanceCount = n;
  // aP = 태어난 자리와 시각, aV = 날아가는 속도와 크기
  const P = new THREE.InstancedBufferAttribute(new Float32Array(n * 4).fill(-99), 4),
    Vv = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
  g.setAttribute('aP', P);
  g.setAttribute('aV', Vv);
  const m = new THREE.ShaderMaterial({
    uniforms: ov,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    vertexShader: `attribute vec4 aP,aV;uniform float uT;varying vec2 vU;varying float vZ,vA,vI;void main(){float a=(uT-aP.w)/2.6;vU=uv;vI=fract(aP.w*7.3+aV.x*3.1);vA=a<0.||a>1.?0.:smoothstep(0.,.08,a)*pow(1.-a,1.6);
     vec3 p=aP.xyz+aV.xyz*(1.-exp(-a*5.))*.6+vec3(0.,a*.5*aV.w,0.);vec4 mv=viewMatrix*vec4(p,1.);float s=aV.w*(.55+1.5*sqrt(max(a,0.)));mv.xy+=position.xy*s*(vA>0.?1.:0.);vZ=-mv.z;gl_Position=projectionMatrix*mv;}`,
    fragmentShader:
      OV +
      `varying vec2 vU;varying float vZ,vA,vI;uniform vec3 uSunC;void main(){vec2 q=vU*2.-1.;float s=lz(texture2D(tD,gl_FragCoord.xy/uR).r);float n=texture2D(tN,vU*.35+vI*7.).r;float a=smoothstep(1.,.15,length(q)+.7*(n-.5))*vA*clamp((s-vZ)/.7,0.,1.)*smoothstep(.3,1.6,vZ)*.8;gl_FragColor=vec4(vec3(${era.ground.ca})*(uSunC*.45+vec3(${era.fog.col})*.8)*(.8+.5*n),a);}`,
  });
  const o = new THREE.Mesh(g, m);
  o.frustumCulled = false;
  o.renderOrder = 4;
  let i = 0;
  o.puff = (x, y, z, size, count) => {
    for (let k = 0; k < count; k++, i = (i + 1) % n) {
      const a = Math.random() * 6.283,
        v = size * (0.6 + Math.random());
      P.setXYZW(i, x, y + size * 0.15, z, ov.uT.value + Math.random() * 0.08);
      Vv.setXYZW(
        i,
        Math.cos(a) * v,
        size * (0.15 + 0.5 * Math.random()),
        Math.sin(a) * v,
        size * (0.7 + 0.7 * Math.random()),
      );
    }
    P.needsUpdate = Vv.needsUpdate = true;
  };
  return o;
}
// 땅에 깔리는 안개
export function makeMist(era, ov, T, rnd) {
  const n = 90,
    g = new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(1, 1));
  g.instanceCount = n;
  const a = [];
  while (a.length < n * 4) {
    const x = (rnd() - 0.5) * 340,
      z = -60 + (rnd() - 0.5) * 340,
      h = T.h(x, z);
    if (h < 6) a.push(x, Math.max(h, 0) + 1.2 + rnd() * 2.2, z, rnd());
  }
  g.setAttribute('aR', new THREE.InstancedBufferAttribute(new Float32Array(a), 4));
  const m = new THREE.ShaderMaterial({
    uniforms: ov,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    vertexShader:
      'attribute vec4 aR;uniform float uT;varying vec2 vU;varying float vZ,vI,vD;void main(){vU=uv;vI=aR.w;vec3 p=aR.xyz+vec3(sin(uT*.03+aR.w*20.)*9.,0.,cos(uT*.023+aR.w*33.)*7.);vec4 mv=viewMatrix*vec4(p,1.);mv.xy+=position.xy*vec2(38.+22.*aR.w,8.+6.*aR.w);vZ=-mv.z;vD=length(mv.xyz);gl_Position=projectionMatrix*mv;}',
    fragmentShader:
      OV +
      `varying vec2 vU;varying float vZ,vI,vD;uniform vec3 uSunC;void main(){vec2 q=vU*2.-1.;float s=lz(texture2D(tD,gl_FragCoord.xy/uR).r);float n=texture2D(tN,vU*vec2(.5,.16)+vI*5.+uT*.0025).r;float a=smoothstep(1.,.1,length(q))*smoothstep(.34,.72,n)*clamp((s-vZ)/5.,0.,1.)*smoothstep(7.,24.,vD)*${(era.mist * 0.42).toFixed(3)};gl_FragColor=vec4(vec3(${era.fog.col})*1.12+uSunC*.05,a);}`,
  });
  const o = new THREE.Mesh(g, m);
  o.frustumCulled = false;
  o.renderOrder = 3;
  return o;
}
// 포탈: 룬이 빛나는 돌 고리(ring) + 소용돌이 원판(disc) + 하늘로 솟는 빛기둥(beam)
// grp는 일반 장면에, og는 덧그리는 장면에 들어갑니다.
export function makePortal(era, ov) {
  const grp = new THREE.Group(),
    R = 1.75; // 돌 고리
  const g = new THREE.TorusGeometry(R, 0.34, 22, 90),
    p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i),
      a = Math.atan2(y, x),
      seg = Math.abs((((((a / 6.28318) * 14) % 1) + 1) % 1) - 0.5),
      k = 1 + (seg > 0.46 ? -0.1 : 0),
      r = Math.hypot(x, y);
    const n = Math.sin(a * 37) * Math.sin(z * 17 + a * 9) * 0.022;
    const dr = (r - R) * k * 1.08 + n;
    p.setXYZ(i, Math.cos(a) * (R + dr), Math.sin(a) * (R + dr), z * k * 1.15 + n);
  }
  g.computeVertexNormals();
  const sm = new THREE.MeshStandardMaterial({ color: 0x4a4640, roughness: 0.8 });
  sm.onBeforeCompile = (s) => {
    s.uniforms.uT = G.time;
    s.uniforms.tN = { value: noiseTex() };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvP=position;');
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vP;uniform float uT;uniform sampler2D tN;',
      )
      .replace(
        '#include <color_fragment>',
        'float a=atan(vP.y,vP.x),r=length(vP.xy);vec2 q=vec2(a*2.,r+vP.z);float n=texture2D(tN,q*.4).b;diffuseColor.rgb*=.35+1.1*n*texture2D(tN,q*1.3).b*1.6;',
      )
      .replace(
        '#include <emissivemap_fragment>',
        `float cell=a*8.;vec2 f=vec2(fract(cell)-.5,(r-${R.toFixed(2)})*3.2);float k=floor(cell);float h1=fract(sin(k*12.7)*437.5),h2=fract(sin(k*31.1)*917.3),h3=fract(sin(k*7.9)*253.7);float bx=step(abs(f.y),.34)*step(abs(f.x),.3);float gl=smoothstep(.055,.015,abs(f.x-(h1-.5)*.36))+smoothstep(.05,.015,abs(f.y-f.x*(h2>.5?1.1:-1.1)-(h3-.5)*.34))*step(.18,h2)+smoothstep(.05,.015,abs(f.y+(h2-.5)*.5))*step(.45,h3)*step(0.,f.x*(h1-.5));gl=min(gl,1.)*bx;totalEmissiveRadiance+=vec3(.25,.85,1.)*gl*(1.6+sin(uT*2.+k)*.9);`,
      );
  };
  const ring = new THREE.Mesh(g, sm);
  ring.castShadow = true;
  ring.position.y = 1.75;
  grp.add(ring);
  const l = new THREE.PointLight(0x66d9ff, 46, 20, 1.8);
  l.position.set(0, 1.9, 0.9);
  grp.add(l);
  const dm = new THREE.ShaderMaterial({
    uniforms: ov,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader:
      'varying vec2 vP;varying float vZ;void main(){vP=position.xy;vec4 mv=modelViewMatrix*vec4(position,1.);vZ=-mv.z;gl_Position=projectionMatrix*mv;}',
    fragmentShader:
      OV +
      `varying vec2 vP;varying float vZ;void main(){vec2 u=gl_FragCoord.xy/uR;if(lz(texture2D(tD,u).r)<vZ)discard;float r=length(vP)/${(R * 0.92).toFixed(2)},a=atan(vP.y,vP.x);if(r>1.)discard;float sw=a+2.6/(r+.25)-uT*.8;vec2 q=vec2(cos(sw),sin(sw))*r;float n=texture2D(tN,q*.35+uT*.02).r*.6+texture2D(tN,q*.9-uT*.03).g*.4;float arm=.5+.5*sin(sw*3.+n*7.);vec2 of=normalize(vP+1e-4)*(n-.5)*.09;vec3 bg=texture2D(tC,u+of).rgb;
   vec3 c=mix(vec3(.01,.05,.13),vec3(.10,.55,.95),smoothstep(.3,.85,n*.7+arm*.4));c+=vec3(.6,.95,1.)*pow(arm*n*1.5,4.)*1.8;c+=vec3(.9,1.,1.)*exp(-r*r*26.)*2.4;c+=vec3(.3,.8,1.)*smoothstep(.75,1.,r)*2.4;c=mix(bg,c,.86);gl_FragColor=vec4(c,1.);}`,
  });
  const disc = new THREE.Mesh(new THREE.CircleGeometry(R * 0.92, 64), dm);
  disc.position.y = 1.75;
  disc.renderOrder = 4;
  const og = new THREE.Group();
  og.add(disc);
  // 하늘로 새는 희미한 빛기둥
  const bm = new THREE.ShaderMaterial({
    uniforms: ov,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader:
      'varying vec2 vU;varying float vZ,vD;void main(){vU=uv;vec4 c=modelMatrix*vec4(0.,0.,0.,1.);vec3 d=c.xyz-cameraPosition;vD=length(d.xz);vec2 s=normalize(vec2(-d.z,d.x));vec3 w=c.xyz+vec3(s.x,0.,s.y)*position.x*(1.2+vD*.006)+vec3(0.,(position.y+.5)*70.,0.);vec4 mv=viewMatrix*vec4(w,1.);vZ=-mv.z;gl_Position=projectionMatrix*mv;}',
    fragmentShader:
      OV +
      'varying vec2 vU;varying float vZ,vD;void main(){if(lz(texture2D(tD,gl_FragCoord.xy/uR).r)<vZ)discard;float x=abs(vU.x*2.-1.);float a=exp(-x*x*7.)*pow(1.-vU.y,1.6)*(.75+.25*sin(uT*1.3+vU.y*20.))*smoothstep(3.,14.,vD);gl_FragColor=vec4(vec3(.25,.75,1.)*a*.38*(1.-.55*smoothstep(60.,240.,vD)),1.);}',
  });
  const beam = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 1), bm);
  beam.frustumCulled = false;
  beam.renderOrder = 4;
  og.add(beam);
  return { grp, og, light: l, R };
}
