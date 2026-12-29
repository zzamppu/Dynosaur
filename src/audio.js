// 모든 소리는 실시간 합성
// ============================================================
// 소리 파일이 하나도 없습니다. Web Audio로 파형을 만들어 바로 재생해요.
//   오실레이터 = 음(웅~), 노이즈 = 바람·물·발소리(쉬~), 필터 = 특정 높이의 소리만 통과
//   .connect()로 [소리 → 필터 → 음량 → 스피커]처럼 전선을 잇듯 연결합니다.
// ============================================================
export class Sound {
  constructor() {
    this.cache = {};
    this.vol = 0.8;
  }
  // 브라우저는 사용자가 클릭하기 전에 소리를 막기 때문에, 카드를 누를 때 시작합니다.
  start() {
    if (this.ac) {
      this.ac.resume();
      return;
    }
    const ac = (this.ac = new (window.AudioContext || window.webkitAudioContext)());
    this.out = ac.createGain();
    this.out.gain.value = this.vol;
    const cp = ac.createDynamicsCompressor();
    cp.threshold.value = -14;
    this.out.connect(cp).connect(ac.destination);
    this.world = ac.createGain();
    this.world.gain.value = 0;
    this.world.connect(this.out);
    const n = ac.sampleRate * 3,
      b = (this.noise = ac.createBuffer(1, n, ac.sampleRate)),
      d = b.getChannelData(0);
    let l = 0;
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    // 울림(리버브): 점점 작아지는 잡음으로 넓은 공간의 메아리를 흉내 냅니다.
    const ir = ac.createBuffer(2, ac.sampleRate * 2.8, ac.sampleRate);
    for (let c = 0; c < 2; c++) {
      const q = ir.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < q.length; i++) {
        const t = i / q.length;
        lp += (Math.random() * 2 - 1 - lp) * (0.5 - 0.42 * t);
        q[i] = lp * Math.pow(1 - t, 3.2) * (i < 900 ? i / 900 : 1);
      }
    }
    this.rev = ac.createConvolver();
    this.rev.buffer = ir;
    const rg = ac.createGain();
    rg.gain.value = 0.55;
    this.rev.connect(rg).connect(this.world);
  }
  // 일시정지하거나 다른 탭으로 가면 소리를 멈추고, 돌아오면 이어서 냅니다.
  hush(on) {
    if (!this.ac) return;
    (on ? this.ac.suspend() : this.ac.resume()).catch(() => {});
  }
  setVol(v) {
    this.vol = v;
    if (this.out) this.out.gain.setTargetAtTime(v, this.ac.currentTime, 0.05);
  }
  // 끊임없이 나는 잡음 한 줄. f = 필터 주파수, q = 필터의 날카로움, g = 음량
  nz(f, q, type, g, dst) {
    const s = this.ac.createBufferSource();
    s.buffer = this.noise;
    s.loop = true;
    const fl = this.ac.createBiquadFilter();
    fl.type = type;
    fl.frequency.value = f;
    fl.Q.value = q;
    const a = this.ac.createGain();
    a.gain.value = g;
    s.connect(fl)
      .connect(a)
      .connect(dst || this.world);
    s.start(0, Math.random() * 3);
    return { s, fl, a };
  }
  // 시대에 들어갈 때 배경음을 켭니다: 바람, 물, 풀벌레, 포탈의 낮은 울림
  enter(id) {
    if (!this.ac) return;
    this.leave(0.01);
    const ac = this.ac,
      t = ac.currentTime;
    this.amb = [];
    this.world.gain.cancelScheduledValues(t);
    this.world.gain.setTargetAtTime(1, t, 0.7);
    const w = this.nz(320, 0.4, 'lowpass', 0.13),
      w2 = this.nz(900, 0.9, 'bandpass', 0.028);
    this.wat = this.nz(1300, 0.5, 'bandpass', 0);
    this.wat2 = this.nz(420, 0.7, 'bandpass', 0);
    this.amb.push(w, w2, this.wat, this.wat2);
    for (const [n, f, d] of [
      [w, 0.07, 0.06],
      [w2, 0.11, 0.018],
    ]) {
      const o = ac.createOscillator(),
        g = ac.createGain();
      o.frequency.value = f;
      g.gain.value = d;
      o.connect(g).connect(n.a.gain);
      o.start();
      this.amb.push({ s: o });
    }
    for (const [f, r, g] of id == 'triassic'
      ? [[5200, 9, 0.007]]
      : [
          [4300, 13, 0.012],
          [5600, 21, 0.007],
          [3300, 5.3, 0.006],
        ]) {
      const c = this.nz(f, 28, 'bandpass', g * 2.2),
        o = ac.createOscillator(),
        m = ac.createGain();
      o.type = 'square';
      o.frequency.value = r;
      m.gain.value = g * 2.2;
      o.connect(m).connect(c.a.gain);
      o.start();
      this.amb.push(c, { s: o });
    }
    const p = this.pan(0, 0, 0, 5, 1.5);
    const g = ac.createGain();
    g.gain.value = 0.16;
    for (const f of [55, 82.6, 110.4, 220.7, 331]) {
      const o = ac.createOscillator();
      o.type = f > 200 ? 'sine' : 'triangle';
      o.frequency.value = f;
      const k = ac.createGain();
      k.gain.value = f > 200 ? 0.12 : 0.4;
      const l = ac.createOscillator(),
        lg = ac.createGain();
      l.frequency.value = 0.13 + f * 0.002;
      lg.gain.value = f * 0.006;
      l.connect(lg).connect(o.frequency);
      l.start();
      o.connect(k).connect(g);
      o.start();
      this.amb.push({ s: o }, { s: l });
    }
    g.connect(p);
    this.portal = p;
  }
  // 나갈 때 서서히 작아지며 꺼집니다.
  leave(tc = 0.35) {
    if (!this.ac || !this.amb) return;
    const t = this.ac.currentTime;
    this.world.gain.setTargetAtTime(0, t, tc);
    for (const a of this.amb)
      try {
        a.s.stop(t + tc * 5);
      } catch {}
    this.amb = null;
  }
  // 3D 위치가 있는 소리. 멀면 작아지고, 왼쪽에 있으면 왼쪽 귀에서 들립니다.
  pan(x, y, z, ref = 6, ro = 1.1) {
    const p = this.ac.createPanner();
    p.panningModel = 'HRTF';
    p.distanceModel = 'inverse';
    p.refDistance = ref;
    p.rolloffFactor = ro;
    p.positionX.value = x;
    p.positionY.value = y;
    p.positionZ.value = z;
    p.connect(this.world);
    return p;
  }
  // 듣는 사람의 위치와 방향 = 카메라
  listener(c, f) {
    if (!this.ac) return;
    const l = this.ac.listener,
      t = this.ac.currentTime;
    if (l.positionX) {
      l.positionX.value = c.x;
      l.positionY.value = c.y;
      l.positionZ.value = c.z;
      l.forwardX.value = f.x;
      l.forwardY.value = f.y;
      l.forwardZ.value = f.z;
      l.upX.value = 0;
      l.upY.value = 1;
      l.upZ.value = 0;
    } else {
      l.setPosition(c.x, c.y, c.z);
      l.setOrientation(f.x, f.y, f.z, 0, 1, 0);
    }
  }
  // 주변에 물이 많을수록 물소리를 키웁니다.
  water(k) {
    if (this.amb) {
      const t = this.ac.currentTime;
      this.wat.a.gain.setTargetAtTime(k * 0.022, t, 0.3);
      this.wat2.a.gain.setTargetAtTime(k * 0.05, t, 0.3);
    }
  }
  // 공룡 울음소리 만들기: 톱니파와 잡음을 섞고, 두 개의 필터로 목구멍의 울림을 흉내 냅니다.
  // 기본 음높이가 낮은 큰 공룡(100Hz 미만)은 소리를 떨게 해 그르렁거리게 합니다. 한 번 만들면 다시 씁니다.
  voice(name, v) {
    if (this.cache[name]) return this.cache[name];
    const ac = this.ac,
      sr = ac.sampleRate,
      L = v.len * 1.15,
      n = (L * sr) | 0,
      b = ac.createBuffer(1, n, sr),
      d = b.getChannelData(0);
    let ph = 0,
      ph2 = 0,
      j = 0,
      l1 = 0,
      b1 = 0,
      l2 = 0,
      b2 = 0,
      ns = 0;
    const big = v.f < 100;
    for (let i = 0; i < n; i++) {
      const t = i / n,
        ts = i / sr;
      j += ((Math.random() * 2 - 1) * 0.12 - j) * 0.004;
      const f =
        v.f *
        (1 + 0.42 * Math.sin(Math.PI * Math.min(1, t * 1.25)) - 0.25 * t) *
        (1 + j * 8 + 0.03 * Math.sin(ts * 6.283 * 5.3));
      ph += f / sr;
      ph2 += (f * (big ? 1.51 : 2.02)) / sr;
      const saw = 2 * (ph % 1) - 1,
        s2 = 2 * (ph2 % 1) - 1;
      ns += (Math.random() * 2 - 1 - ns) * (big ? 0.16 : 0.4);
      const gr = big ? 0.55 + 0.45 * Math.sin(ts * 6.283 * (23 + 9 * t) + Math.sin(ts * 31)) : 1;
      let x = (saw * 0.55 + s2 * 0.3) * gr + ns * (big ? 1.5 : 0.35) * (0.45 + 0.55 * gr);
      const F1 = v.f * (big ? 6.5 : 2.6) * (1 + 0.6 * Math.sin(Math.PI * t)),
        F2 = v.f * (big ? 15 : 5.2);
      let g = 2 * Math.sin((Math.PI * Math.min(F1, sr * 0.2)) / sr);
      b1 += g * (x - l1 - 0.35 * b1);
      l1 += g * b1;
      g = 2 * Math.sin((Math.PI * Math.min(F2, sr * 0.2)) / sr);
      b2 += g * (x - l2 - 0.4 * b2);
      l2 += g * b2;
      const e = Math.min(1, t * (big ? 9 : 16)) * Math.pow(1 - t, 0.75);
      d[i] = Math.tanh((l1 * 0.8 + b1 * 0.7 + b2 * 0.55) * 1.5) * e;
    }
    let m = 0;
    for (const q of d) m = Math.max(m, Math.abs(q));
    for (let i = 0; i < n; i++) d[i] /= m;
    return (this.cache[name] = b);
  }
  // 공룡 머리 위치에서 울음소리를 냅니다.
  roar(a, close) {
    if (!this.amb) return;
    const v = a.sp.voice,
      s = this.ac.createBufferSource();
    s.buffer = this.voice(a.sd.name, v);
    s.playbackRate.value = 0.92 + Math.random() * 0.16;
    const g = this.ac.createGain();
    g.gain.value = close ? 1.5 : 0.75;
    const h = a.b.headWorld,
      p = this.pan(h.x, h.y, h.z, 4 + a.H * 4, 1);
    s.connect(g).connect(p);
    const r = this.ac.createGain();
    r.gain.value = 0.5;
    p.connect(r).connect(this.rev);
    s.start();
  }
  // 쿵 하는 발소리. 몸이 클수록 낮고 큽니다.
  thump(x, y, z, H, run) {
    if (!this.amb) return;
    const ac = this.ac,
      t = ac.currentTime,
      p = this.pan(x, y, z, 1.5 + H * 1.6, 1.4),
      o = ac.createOscillator(),
      g = ac.createGain();
    o.frequency.setValueAtTime(95 / Math.pow(H, 0.45), t);
    o.frequency.exponentialRampToValueAtTime(28, t + 0.2);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(Math.min(1, 0.16 * H) * (1 + run * 0.6), t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.32);
    o.connect(g).connect(p);
    o.start(t);
    o.stop(t + 0.35);
    this.burst(t, 420, 0.05 * Math.min(H, 3), 0.14, p);
  }
  // 싸움 소리: 몸이 부딪히는 둔한 소리 + 짧은 타격음. k = 세기, H = 공격한 공룡의 키
  hit(x, y, z, H, k) {
    if (!this.amb) return;
    const t = this.ac.currentTime,
      p = this.pan(x, y, z, 4 + H * 3, 1.1);
    this.thump(x, y, z, H * 1.4, 1);
    this.burst(t, 700 / Math.sqrt(H), 0.5 * Math.min(1.5, k + 0.3), 0.2, p);
    this.burst(t + 0.01, 1900, 0.1, 0.07, p, 'bandpass');
  }
  // 이빨이 허공에서 딱 부딪히는 소리
  snap(x, y, z, H) {
    if (!this.amb) return;
    const t = this.ac.currentTime,
      p = this.pan(x, y, z, 3 + H * 2, 1.2);
    this.burst(t, 1500 / Math.sqrt(H), 0.35, 0.06, p, 'bandpass');
    this.burst(t + 0.012, 420, 0.25, 0.09, p);
  }
  // 짧게 터지는 잡음. 발소리와 물 튀는 소리의 재료
  burst(t, f, g0, len, dst, type = 'lowpass') {
    const s = this.ac.createBufferSource();
    s.buffer = this.noise;
    const f1 = this.ac.createBiquadFilter();
    f1.type = type;
    f1.frequency.value = f;
    const g = this.ac.createGain();
    g.gain.setValueAtTime(g0, t);
    g.gain.exponentialRampToValueAtTime(0.0008, t + len);
    s.connect(f1).connect(g).connect(dst);
    s.start(t, Math.random() * 2);
    s.stop(t + len);
  }
  // 플레이어의 발소리: 물이면 첨벙, 땅이면 저벅
  step(wet, run) {
    if (!this.amb) return;
    const t = this.ac.currentTime,
      k = run ? 1.4 : 1;
    if (wet) {
      this.burst(t, 1500, 0.16 * k, 0.28, this.world, 'bandpass');
      this.burst(t + 0.05, 700, 0.12 * k, 0.2, this.world, 'bandpass');
    } else {
      this.burst(t, 260, 0.32 * k, 0.09, this.world);
      this.burst(t + 0.015, 3200, 0.028 * k, 0.11, this.world, 'bandpass');
      this.burst(t + 0.06, 2400, 0.018 * k, 0.09, this.world, 'bandpass');
    }
  }
  // 시대로 들어가고 나올 때의 바람 소리
  whoosh(up) {
    if (!this.ac) return;
    const t = this.ac.currentTime,
      { s, fl, a } = this.nz(200, 1.2, 'bandpass', 0, this.out);
    a.gain.setValueAtTime(0.001, t);
    a.gain.exponentialRampToValueAtTime(0.5, t + 0.55);
    a.gain.exponentialRampToValueAtTime(0.001, t + 1.7);
    fl.frequency.setValueAtTime(up ? 160 : 2600, t);
    fl.frequency.exponentialRampToValueAtTime(up ? 3200 : 120, t + 1.1);
    s.stop(t + 1.8);
    const o = this.ac.createOscillator(),
      g = this.ac.createGain();
    o.frequency.setValueAtTime(up ? 48 : 140, t);
    o.frequency.exponentialRampToValueAtTime(up ? 130 : 34, t + 1.1);
    g.gain.setValueAtTime(0.001, t);
    g.gain.exponentialRampToValueAtTime(0.4, t + 0.4);
    g.gain.exponentialRampToValueAtTime(0.001, t + 1.5);
    o.connect(g).connect(this.out);
    o.start();
    o.stop(t + 1.6);
  }
  // 카드를 넘길 때의 짧은 '톡'
  tick() {
    if (!this.ac) return;
    const t = this.ac.currentTime,
      o = this.ac.createOscillator(),
      g = this.ac.createGain();
    o.frequency.value = 660;
    o.type = 'sine';
    g.gain.setValueAtTime(0.06, t);
    g.gain.exponentialRampToValueAtTime(0.0005, t + 0.12);
    o.connect(g).connect(this.out);
    o.start();
    o.stop(t + 0.13);
  }
  // 새 공룡을 발견했을 때의 '도-솔-도'
  chime() {
    if (!this.ac) return;
    [523, 784, 1047].forEach((f, i) => {
      const t = this.ac.currentTime + i * 0.09,
        o = this.ac.createOscillator(),
        g = this.ac.createGain();
      o.frequency.value = f;
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.09, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0005, t + 0.9);
      o.connect(g).connect(this.out);
      o.start(t);
      o.stop(t + 1);
    });
  }
}
