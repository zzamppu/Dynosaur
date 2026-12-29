// ============================================================
// brain.js: 공룡의 '뇌'. 무엇을 할지 결정합니다. (몸을 움직이는 일은 dino.js)
//
// 상태 머신: 공룡은 항상 한 가지 상태에 있고, 시간이 지나거나 사건이 생기면 다른 상태로 바뀝니다.
//   look 둘러보기   graze 풀 뜯기   drink 물 마시기   walk 걷기
//   alert 경계      flee 도망       threat 위협하기   roar 포효
//   stalk 뒤쫓기    charge 돌진     sniff 냄새 맡기   fight 싸움(fight.js)
//
// 성격(temper, species.mjs에 있음)에 따라 반응이 다릅니다.
//   skittish 겁쟁이, calm 온순, giant 거대해서 태평, defender 방어적, pack 무리 사냥, hunter 사냥꾼
// ============================================================
import * as THREE from 'three';
import { DinoBody, clamp, wrap } from './dino.js';
import { LAKE, BOUND } from './world.js';
import { fightStep } from './fight.js';
// R(a, b) = a와 b 사이의 무작위 수. 같은 공룡이라도 행동이 제각각인 이유입니다.
const R = (a, b) => a + Math.random() * (b - a),
  V = THREE.Vector3;
// 공룡 한 마리
export class Agent {
  constructor(sd, W, home, scale) {
    this.W = W;
    this.sd = sd;
    this.sp = sd.sp;
    this.b = new DinoBody(sd, scale);
    this.H = sd.sp.H * scale;
    this.home = home;
    this.state = 'look';
    // t = 지금 상태가 끝날 때까지 남은 시간(초)
    this.t = R(1, 6);
    // c = 뇌가 몸(DinoBody)에 보내는 명령: 속도, 회전, 볼 곳, 고개 숙임, 포효, 씹기
    this.c = { speed: 0, turn: 0, look: null, low: 0, roar: 0, chew: 0 };
    this.tx = 0;
    this.tz = 0;
    // cool = 다음 사냥이나 위협까지 쉬는 시간, scan = 다음에 주변을 살필 때까지의 시간
    this.cool = R(8, 30);
    this.scan = Math.random();
    this.avoid = 0;
    this.rad = sd.sp.width * scale * 1.05;
    // front = 엉덩이에서 주둥이까지, back = 엉덩이에서 꼬리 끝까지의 길이. 싸울 때 닿는 거리를 잽니다.
    const rg = sd.rig;
    this.front = (rg.bones[rg.head].head[2] + sd.sp.headL * 0.85) * scale;
    this.back = -rg.bones[rg.tail[rg.tail.length - 1]].head[2] * scale;
    this.lookP = new V();
    this.callT = R(10, 50);
    this.b.onStep = (p, run) => W.onDinoStep(this, p, run);
  }
  get x() {
    return this.b.x;
  }
  get z() {
    return this.b.z;
  }
  // 상태 바꾸기: s 상태로 t초 동안
  set(s, t) {
    this.state = s;
    this.t = t;
  }
  // (x, z)로 걸어가고, 도착하면 then 상태가 됩니다.
  goto(x, z, then = 'graze', run = 0) {
    this.tx = x;
    this.tz = z;
    this.then = then;
    this.runf = run;
    this.set('walk', 40);
  }
  // 무리 주변의 갈 만한 곳을 최대 14번 찍어 보고, 물·절벽·나무가 아니면 그리로 갑니다.
  wander() {
    const g = this.W.groupCenter(this);
    for (let i = 0; i < 14; i++) {
      const a = R(0, 6.28),
        r = R(8, 34) + this.H * 4,
        x = g.x + Math.cos(a) * r,
        z = g.z + Math.sin(a) * r;
      if (
        Math.hypot(x, z) < BOUND - 40 &&
        this.W.T.h(x, z) > 0.4 &&
        this.W.T.slope(x, z, 3) < 0.4 &&
        !this.W.block(x, z, this.rad + 0.6)
      )
        return this.goto(x, z, this.sp.carn ? 'look' : Math.random() < 0.7 ? 'graze' : 'look');
    }
    this.set('look', 4);
  }
  roar() {
    if (this.state == 'roar') return;
    this.prev = this.state;
    this.set('roar', this.sp.voice.len + 0.5);
    this.W.onRoar(this);
  }
  // 매 프레임 실행: 감각 → 상태별 행동 → 방향 잡기 → 몸 움직이기 → 겹침 풀기
  update(dt, T) {
    const W = this.W,
      sp = this.sp,
      c = this.c,
      p = W.player,
      dxp = p.x - this.x,
      dzp = p.z - this.z,
      dp = Math.hypot(dxp, dzp);
    this.dp = dp;
    this.t -= dt;
    this.cool -= dt;
    this.callT -= dt;
    c.low = c.roar = c.chew = 0;
    c.tailSwing = 0;
    c.act = null;
    // want = 가고 싶은 곳, sf = 원하는 속도, face = 제자리에서 바라볼 곳
    let want = null,
      sf = 0,
      face = null,
      quick = 1;
    const see = dp < 26 + this.H * 9;
    // 감각: 0.3초마다 위협·먹이 판단
    if ((this.scan -= dt) < 0) {
      this.scan = 0.3;
      this.sense(dp);
    }
    // 놀라서 도망가는 등 다른 상태로 바뀌었다면 싸움에서 빠진 것입니다.
    if (this.fight && this.state != 'fight' && this.state != 'roar') this.fight = this.act = null;
    const st = this.state;
    if (st == 'look') {
      // 가끔 고개를 돌립니다. 플레이어가 보이면 60% 확률로 플레이어를 쳐다봐요.
      if (!c.look || Math.random() < dt * 0.25) {
        if (see && Math.random() < 0.6) c.look = p.eye;
        else {
          const a = this.b.yaw + R(-1.3, 1.3),
            d = this.H * 8;
          c.look = this.lookP.set(
            this.x + Math.sin(a) * d,
            this.b.y + this.H * R(0.6, 1.5),
            this.z + Math.cos(a) * d,
          );
        }
      }
      if (this.t < 0) {
        c.look = null;
        const r = Math.random();
        if (!sp.carn && r < 0.45) this.set('graze', R(8, 20));
        else if (r < 0.6) this.drink();
        else this.wander();
      }
    } else if (st == 'graze') {
      // 브라키오사우루스는 땅의 풀 대신 11m쯤 높이의 나뭇잎을 먹습니다.
      if (sp.temper == 'giant') {
        const a = this.b.yaw + Math.sin(this.b.t * 0.13 + this.b.seed) * 0.9;
        c.look = this.lookP.set(
          this.x + Math.sin(a) * 11,
          this.b.y + 11 + Math.sin(this.b.t * 0.21 + this.b.seed * 2) * 4,
          this.z + Math.cos(a) * 11,
        );
      } else {
        c.low = 1;
        c.lowY = 0.05 * sp.H;
        c.look = null;
      }
      c.chew = 1;
      if (this.t < 0) {
        c.look = null;
        this.set(Math.random() < 0.6 ? 'look' : 'graze', R(3, 8));
        if (Math.random() < 0.45) this.wander();
      }
    } else if (st == 'drink') {
      c.low = 1;
      c.look = null;
      c.lowY = clamp((0 - this.b.y) / this.b.scale, -0.25 * sp.H, 0.1 * sp.H);
      c.chew = 0.7;
      face = [LAKE.x, LAKE.z];
      if (this.t < 0) this.wander();
    } else if (st == 'walk') {
      want = [this.tx, this.tz];
      sf = this.runf ? this.runf * sp.run : sp.walk;
      const d = Math.hypot(this.tx - this.x, this.tz - this.z);
      if (d < 1.2 + this.H * 0.9 || this.t < 0) {
        this.set(this.then, this.then == 'drink' ? R(6, 12) : R(4, 14));
      }
      if (see && dp < 14 + this.H * 3 && Math.random() < dt * 0.6) c.look = c.look ? null : p.eye;
    } else if (st == 'flee') {
      const q = this.threat;
      // 위협의 정반대 방향으로 달립니다.
      const a = Math.atan2(this.x - q.x, this.z - q.z);
      want = [this.x + Math.sin(a) * 20, this.z + Math.cos(a) * 20];
      sf = sp.run * (sp.temper == 'giant' ? 0.7 : 0.9);
      c.look = null;
      const d = Math.hypot(this.x - q.x, this.z - q.z);
      if (this.t < 0 || d > 38 + this.H * 8) {
        this.set('look', R(3, 6));
        this.home = { x: this.x, z: this.z };
      }
    } else if (st == 'alert') {
      c.look = this.threat.eye || this.threat.b?.headWorld;
      face = [this.threat.x, this.threat.z];
      if (this.t < 0) this.set('look', 3);
    } else if (st == 'threat') {
      c.look = p.eye;
      face = [p.x, p.z];
      c.low = 0.32 + 0.2 * Math.sin(this.b.t * 2.2);
      c.lowY = 0.45 * sp.H;
      c.tailSwing = sp.plates ? 1.4 : 0.4;
      if (dp < 7 && this.cool < 0) {
        this.cool = 9;
        this.roar();
      }
      if (this.t < 0 || dp > 24) this.set('look', 4);
    } else if (st == 'roar') {
      c.look = this.rt?.eye || null;
      if (this.rt) face = [this.rt.x, this.rt.z];
      // 포효의 앞뒤는 입을 다물고, 가운데 구간에서만 크게 벌립니다.
      const f = 1 - this.t / (sp.voice.len + 0.5);
      c.roar = f > 0.08 && f < 0.86 ? 1 : 0;
      if (this.t < 0) (this.set(this.after || 'look', R(3, 7)), (this.after = null));
    } else if (st == 'stalk') {
      c.look = p.eye;
      // 일정 거리(k)까지 다가온 뒤에는 플레이어 주위를 빙빙 돕니다.
      const k = sp.temper == 'pack' ? 9 + this.b.seed : 16;
      if (dp > k) {
        want = [p.x, p.z];
        sf = sp.walk * (dp > 30 ? 2.2 : 1.15);
      } else {
        const a = Math.atan2(this.x - p.x, this.z - p.z) + 0.35 * (this.b.seed > 5 ? 1 : -1);
        want = [p.x + Math.sin(a) * k, p.z + Math.cos(a) * k];
        sf = sp.walk * 0.9;
      }
      if (this.t < 0 || dp > 70) {
        this.cool = R(25, 50);
        this.wander();
      }
    } else if (st == 'charge') {
      const q = this.rt;
      c.look = q.eye || q.b?.headWorld;
      const d = Math.hypot(q.x - this.x, q.z - this.z),
        stop = this.H * 1.55 + (q.H || 0) * 1.2 + 1;
      want = [q.x, q.z];
      // 가까워지면 속도를 줄이고, 부딪히기 전에 멈춰서 포효합니다. 플레이어는 죽지 않아요.
      sf = d < stop * 2 ? sp.run * 0.45 : sp.run * 0.88;
      if (d < stop) {
        this.cool = R(35, 60);
        this.after = 'sniff';
        this.roar();
      }
      if (this.t < 0) {
        this.cool = R(25, 45);
        this.set('look', 4);
      }
    } else if (st == 'sniff') {
      c.look = p.eye;
      face = [p.x, p.z];
      if (this.t < 0 || dp > 18) {
        const a = Math.atan2(this.x - p.x, this.z - p.z) + R(-0.6, 0.6);
        this.goto(this.x + Math.sin(a) * 45, this.z + Math.cos(a) * 45, 'look');
      }
    }
    if (st == 'fight') {
      const o = fightStep(this, dt);
      want = o.want || null;
      sf = o.sf || 0;
      face = o.face || null;
      quick = 1.7;
    }
    // 가끔 이유 없이 울음소리를 냅니다. 먼 곳에서 공룡 소리가 들리는 이유입니다.
    if (this.callT < 0) {
      this.callT = R(18, 60);
      if (['look', 'graze', 'walk'].includes(this.state) && dp < 140) {
        this.rt = null;
        this.roar();
      }
    }
    // 조향 + 장애물 회피
    let turn = 0,
      sp_ = sf;
    // mt = 1초에 돌 수 있는 최대 각도. 몸이 클수록 천천히 돕니다.
    const mt = clamp(1.75 / Math.pow(this.H, 0.62), 0.28, 2.4) * (1 + sf / sp.run) * quick;
    if (want) {
      const a = this.steer(Math.atan2(want[0] - this.x, want[1] - this.z), sf);
      const d = wrap(a - this.b.yaw);
      turn = clamp(d * 1.8, -mt, mt);
      // 많이 돌아야 할 때는 속도를 줄입니다.
      sp_ *= clamp(1.15 - Math.abs(d) * 0.55, 0.25, 1);
    } else if (face) {
      const d = wrap(Math.atan2(face[0] - this.x, face[1] - this.z) - this.b.yaw);
      if (Math.abs(d) > 0.35) {
        turn = clamp(d, -mt * 0.6, mt * 0.6);
      }
    }
    c.turn = turn;
    c.speed = sp_ * (st == 'roar' ? 0 : 1);
    // 결정한 명령을 몸에 전달하고, 거리에 맞는 정밀도의 모델을 고릅니다.
    this.b.update(dt, c, T);
    this.b.lod(dp);
    // 겹침 방지
    for (const o of W.dinos)
      if (o !== this) {
        const x = this.x - o.x,
          z = this.z - o.z,
          d = Math.hypot(x, z),
          m = (this.rad + o.rad) * 1.5;
        if (d < m && d > 0.01) {
          const k = ((m - d) / d) * dt * 1.2;
          this.b.x += x * k;
          this.b.z += z * k;
        }
      }
    W.near(this.x, this.z, this.rad + 2, (t) => {
      if (!t.big && t.H < 3 && this.H > 1.5) return;
      const x = this.x - t.x,
        z = this.z - t.z,
        d = Math.hypot(x, z),
        m = this.rad + t.r;
      if (d < m && d > 0.01) {
        this.b.x += (x / d) * (m - d) * 0.2;
        this.b.z += (z / d) * (m - d) * 0.2;
      }
    });
  }
  // 장애물 피하기: 가고 싶은 방향과 그 좌우를 합쳐 9방향을 살펴보고, 벌점이 가장 낮은 쪽을 고릅니다.
  steer(a, sf) {
    const W = this.W,
      L = 2.5 + this.H * 1.9 + sf * 1.1;
    let best = 1e9,
      ba = a;
    for (const o of [0, 0.35, -0.35, 0.75, -0.75, 1.25, -1.25, 1.9, -1.9]) {
      const q = a + o;
      let k = Math.abs(o) * 0.9 + Math.abs(wrap(q - this.b.yaw)) * 0.35;
      for (const f of [0.45, 1]) {
        const x = this.x + Math.sin(q) * L * f,
          z = this.z + Math.cos(q) * L * f,
          h = W.T.h(x, z);
        // 벌점: 깊은 물 6, 절벽 5, 세계의 끝 8, 나무 4, 다른 공룡 2.5
        if (h < -0.12 * this.H) k += 6;
        if (W.T.slope(x, z, 2) > 0.55) k += 5;
        if (Math.hypot(x, z) > BOUND - 15) k += 8;
        if (W.block(x, z, this.rad * 0.9 + 0.3, this.H)) k += 4;
        for (const d of W.dinos)
          if (d !== this && Math.hypot(d.x - x, d.z - z) < this.rad + d.rad * 1.6) k += 2.5;
      }
      if (k < best) {
        best = k;
        ba = q;
      }
    }
    return ba;
  }
  // 호수 가장자리를 바깥에서 안쪽으로 훑어 물가를 찾고, 그 앞까지 걸어갑니다.
  drink() {
    if (Math.hypot(this.x - LAKE.x, this.z - LAKE.z) > 130 || this.sp.temper == 'giant') return this.wander();
    const a0 = Math.atan2(this.x - LAKE.x, this.z - LAKE.z) + R(-0.5, 0.5);
    for (let r = 150; r > 10; r -= 1.5) {
      const x = LAKE.x + Math.sin(a0) * r,
        z = LAKE.z + Math.cos(a0) * r;
      if (this.W.T.h(x, z) < 0.25) {
        const k = r + this.H * 0.75;
        return this.goto(LAKE.x + Math.sin(a0) * k, LAKE.z + Math.cos(a0) * k, 'drink');
      }
    }
    this.wander();
  }
  // 주변을 살펴 상태를 바꿀지 정합니다. dp = 플레이어까지의 거리(m)
  sense(dp) {
    const sp = this.sp,
      W = this.W,
      p = W.player,
      busy = ['flee', 'roar', 'charge', 'fight'].includes(this.state);
    // calm은 카드 사진을 찍을 때 쓰는 '평화 모드'입니다. 콘솔에서 game.world.calm = true 로 켤 수 있어요.
    if (W.calm) return;
    // 초식공룡: 돌진해 오는 육식공룡이 있으면 도망가거나 맞서고, 가까이만 있으면 경계합니다.
    if (!sp.carn && !busy)
      for (const o of W.dinos)
        if (o.sp.carn && o.H > this.H * 0.55) {
          const d = Math.hypot(o.x - this.x, o.z - this.z);
          if ((o.state == 'charge' || o.state == 'fight') && d < 22 + this.H * 2) {
            this.threat = o;
            return sp.temper == 'defender' && Math.random() < 0.6
              ? this.state != 'alert' && this.set('alert', 5)
              : this.set('flee', R(6, 10));
          }
          if (d < 26 && this.state != 'alert' && Math.random() < 0.12) {
            this.threat = o;
            this.set('alert', R(2, 5));
          }
        }
    // 겁쟁이: 플레이어가 빨리 움직일수록 더 멀리서부터 알아채고 도망갑니다. 천천히 다가가 보세요.
    if (sp.temper == 'skittish' && !busy && dp < 7 + p.speed * 1.3) {
      this.threat = p;
      this.set('flee', R(3, 6));
      this.W.alarm(this);
      return;
    }
    if (sp.temper == 'skittish' && !busy)
      for (const o of W.dinos)
        if (o.H > this.H * 1.6 && o.b.speed > 1 && Math.hypot(o.x - this.x, o.z - this.z) < o.H * 1.8) {
          this.threat = o;
          return this.set('flee', 2);
        }
    // 온순한 공룡: 골판이 있는 스테고사우루스는 위협하고, 나머지는 뛰어오면 피합니다.
    if (!busy && dp < 9 + this.H * 1.6 && sp.temper == 'calm' && this.state != 'threat') {
      if (sp.plates) {
        return this.set('threat', R(6, 10));
      }
      if (p.speed > 4 && dp < 9) {
        this.threat = p;
        return this.set('flee', 4);
      }
      if (this.state == 'graze' && Math.random() < 0.15) {
        this.threat = p;
        return this.set('alert', R(2, 4));
      }
    }
    if (!busy && sp.temper == 'defender' && dp < 17 && this.state != 'threat')
      return this.set('threat', R(7, 12));
    // 벨로키랍토르: 48m 안에 들어온 플레이어를 뒤쫓습니다.
    if (sp.temper == 'pack' && !busy && this.state != 'stalk' && this.cool < 0 && dp < 48)
      return this.set('stalk', R(14, 26));
    // 티라노와 알로사우루스: 입장 25초 뒤부터 44m 안의 플레이어에게 포효하고 돌진합니다.
    if (sp.temper == 'hunter' && !busy && this.cool < 0) {
      if (dp < 44 && W.time > 25) {
        this.rt = p;
        this.after = 'charge';
        this.roar();
        return;
      }
    }
  }
}
