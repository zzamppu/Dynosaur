// ============================================================
// fight.js: 공룡끼리의 싸움. 누가, 언제, 어떤 무기로 싸울지 정합니다.
//
// 싸움 하나의 흐름
//   startFight() → 서로 마주 보고 포효 → 다가가기·빙빙 돌기 → 공격 → 맞으면 휘청 → 진 쪽이 도망
//
// 투지(grit)가 0이 되면 집니다. 죽거나 피가 나지는 않고, 진 공룡은 달아나 나중에 다시 어울립니다.
// 콘솔 실험: game.world.fight() 라고 치면 가까운 곳에서 바로 싸움이 시작돼요.
// ============================================================
import { clamp, wrap } from './dino.js';
const R = (a, b) => a + Math.random() * (b - a);

// 종마다의 싸움 방식
//   act = 공격 동작(몸짓은 dino.js의 '공격 동작'에 있음), len = 동작 시간(초), pow = 힘
//   grit = 투지, wait = 다음 공격까지 쉬는 시간의 최솟값과 최댓값
export const STYLE = {
  trex: { act: 'bite', len: 1.15, pow: 1.3, grit: 5, wait: [0.7, 1.8] },
  allosaurus: { act: 'bite', len: 0.95, pow: 1, grit: 4, wait: [0.6, 1.6] },
  coelophysis: { act: 'bite', len: 0.55, pow: 0.6, grit: 2.5, wait: [0.5, 1.6] },
  velociraptor: { act: 'leap', len: 0.75, pow: 0.7, grit: 2, wait: [0.8, 2.4] },
  triceratops: { act: 'gore', len: 1.05, pow: 1.3, grit: 5, wait: [0.8, 2] },
  stegosaurus: { act: 'swipe', len: 1.0, pow: 1.5, grit: 5, wait: [0.7, 1.9] },
  plateosaurus: { act: 'claw', len: 0.95, pow: 1, grit: 4, wait: [0.8, 2] },
};
// 누가 누구를 공격하는지: [공격하는 종, 상대 종, 공격하는 수, 우선순위]. 같은 종끼리는 자리다툼입니다.
export const MATCH = [
  ['trex', 'triceratops', 1, 45],
  ['trex', 'trex', 1],
  ['velociraptor', 'triceratops', 4],
  ['velociraptor', 'velociraptor', 1],
  ['triceratops', 'triceratops', 1],
  ['allosaurus', 'stegosaurus', 1, 15],
  ['allosaurus', 'allosaurus', 1],
  ['stegosaurus', 'stegosaurus', 1],
  ['coelophysis', 'plateosaurus', 4],
  ['coelophysis', 'coelophysis', 1],
  ['plateosaurus', 'plateosaurus', 1],
];
// 싸움을 시작할 수 있을 만큼 한가한 상태인가
const free = (a) => ['look', 'graze', 'walk', 'drink', 'alert', 'stalk', 'threat'].includes(a.state);

// 플레이어 근처에서 싸울 만한 짝을 찾습니다. only = [공격 종, 상대 종]을 주면 그 짝만 찾아요.
export function findFight(W, only) {
  let best = null,
    bs = 1e9;
  for (const [an, dn, n, first = 0] of MATCH) {
    if (only && (only[0] != an || only[1] != dn)) continue;
    for (const d of W.dinos) {
      if (d.sd.name != dn || !free(d)) continue;
      const near = W.dinos
        .filter((a) => a !== d && a.sd.name == an && free(a))
        .map((a) => [Math.hypot(a.x - d.x, a.z - d.z), a])
        .sort((p, q) => p[0] - q[0]);
      if (!near.length || near[0][0] > 95) continue;
      // 점수가 낮을수록 좋은 짝: 서로 가깝고, 플레이어에게도 가까운 싸움. 방금 본 짝은 뒤로 미룹니다.
      const s =
        near[0][0] +
        Math.max(0, d.dp - 25) * 1.2 +
        (an == dn ? 22 : 0) +
        (W.lastFight == an + dn ? 70 : 0) +
        R(0, 30) -
        first;
      if (s < bs) {
        bs = s;
        best = [near.slice(0, n).map((q) => q[1]), d];
      }
    }
  }
  return best;
}
// 싸움 시작: atk = 공격하는 공룡들, foe = 상대
export function startFight(W, atk, foe) {
  W.lastFight = atk[0].sd.name + foe.sd.name;
  const F = { atk, foe, t: 0, over: false };
  for (const a of [...atk, foe]) {
    a.fight = F;
    a.act = null;
    a.grit = STYLE[a.sd.name].grit * R(0.8, 1.2);
    a.side = Math.random() < 0.5 ? 1 : -1;
    a.circle = 0;
    a.wait = R(0.4, 1.4);
    a.set('fight', 99);
    a.c.look = null;
  }
  // 여럿이 공격할 때는 방어하는 쪽이 더 끈질깁니다.
  if (atk.length > 1) foe.grit *= 1.8;
  // 상대를 향해 포효하고 시작합니다(roar 상태가 끝나면 after 상태인 fight로 돌아와요).
  for (const [a, q] of [
    [atk[0], foe],
    [foe, atk[0]],
  ]) {
    a.rt = q;
    a.after = 'fight';
    if (a === atk[0] || Math.random() < 0.6) a.roar();
    else a.after = null;
  }
  return F;
}
// 한 마리가 싸움에서 빠집니다. lost = 져서 도망가는가
function quit(a, lost, from) {
  a.fight = a.act = null;
  a.cool = R(30, 55);
  a.after = null;
  if (lost && from) {
    a.threat = from;
    a.set('flee', R(6, 9));
  } else a.set('look', R(3, 6));
}
function finish(F, winner) {
  if (F.over) return;
  F.over = true;
  for (const a of [...F.atk, F.foe])
    if (a.fight === F && a !== winner) quit(a, true, winner || (a === F.foe ? F.atk[0] : F.foe));
  // 이긴 쪽은 달아나는 상대를 향해 승리의 포효를 합니다.
  if (winner && winner.fight === F) {
    const q = winner === F.foe ? F.atk[0] : F.foe;
    quit(winner);
    winner.rt = q;
    winner.after = 'look';
    winner.roar();
  }
}
// 상대 몸에서 나와 가장 가까운 점. 공룡은 길쭉하므로 꼬리 밑동~목을 잇는 선분으로 봅니다.
function nearest(q, x, z) {
  const s = Math.sin(q.b.yaw),
    c = Math.cos(q.b.yaw),
    t = clamp((x - q.x) * s + (z - q.z) * c, -0.45 * q.H, q.front * 0.85);
  return [q.x + s * t, q.z + c * t];
}
// 싸움 중인 공룡의 한 프레임. 돌려주는 값: want = 갈 곳, sf = 속도, face = 바라볼 곳
export function fightStep(a, dt) {
  const F = a.fight,
    st = STYLE[a.sd.name];
  if (!F || F.over) return (quit(a), {});
  // 시간은 상대 공룡 쪽에서 한 번만 잽니다. 45초가 지나면 투지가 덜 남은 쪽이 물러납니다.
  if (a === F.foe && (F.t += dt) > 45) {
    const l = F.atk.filter((o) => o.fight === F);
    return (finish(F, l[0] && l[0].grit > a.grit ? l[0] : a), {});
  }
  // 상대 고르기: 방어하는 쪽은 가장 가까운 공격자를 봅니다.
  let q = F.foe;
  if (a === F.foe) {
    q = null;
    for (const o of F.atk)
      if (o.fight === F && (!q || Math.hypot(o.x - a.x, o.z - a.z) < Math.hypot(q.x - a.x, q.z - a.z))) q = o;
    if (!q) return (finish(F, a), {});
  }
  const [nx, nz] = nearest(q, a.x, a.z),
    dx = nx - a.x,
    dz = nz - a.z,
    d = Math.hypot(dx, dz) || 0.01,
    dir = Math.atan2(dx, dz),
    tail = st.act == 'swipe',
    // reach = 무기가 닿는 거리. 꼬리로 치는 공룡은 꼬리 길이, 나머지는 머리까지의 길이로 정합니다.
    reach =
      (tail ? a.back * 0.8 : a.front * (st.act == 'gore' ? 1.12 : st.act == 'leap' ? 2.2 : 1)) + q.rad * 0.7,
    err = Math.abs(wrap(dir + (tail ? Math.PI : 0) - a.b.yaw)),
    c = a.c;
  // 머리가 상대 몸속으로 파고들면 그만큼 뒤로 물립니다.
  {
    const h = a.b.headWorld,
      [hx, hz] = nearest(q, h.x, h.z),
      hd = Math.hypot(hx - h.x, hz - h.z),
      // 몸통 쪽은 두껍고 머리 쪽으로 갈수록 가늘어집니다.
      ahead = clamp(((hx - q.x) * Math.sin(q.b.yaw) + (hz - q.z) * Math.cos(q.b.yaw)) / q.front, 0, 1),
      need = q.rad * (0.95 - 0.35 * ahead) + a.sp.headL * a.b.scale * 0.3;
    if (hd < need && !tail) {
      const k = (need - hd) * Math.min(1, dt * 9);
      a.b.x -= (dx / d) * k;
      a.b.z -= (dz / d) * k;
    }
  }
  // 상대의 몸통 높이를 노려봅니다.
  c.look = a.lookP.set(nx, q.b.y + q.H * 0.95, nz);
  if (q.H > a.H * 1.5) c.look.y = q.b.y + q.H * 0.75;
  // 공격 동작 중: 동작의 절반 지점에서 맞았는지 판정합니다.
  if (a.act) {
    const A = a.act;
    A.p += dt / st.len;
    c.act = A;
    if (!A.hit && A.p > 0.5) {
      A.hit = true;
      if (d < reach * 1.25 && err < (tail ? 1.1 : 0.7)) strike(a, q, st, nx, nz);
      else a.W.onSnap(a);
      if (F.over) return {};
    }
    if (A.p >= 1) {
      a.act = null;
      a.wait = R(...st.wait);
      a.circle = Math.random() < 0.65 ? R(0.8, 2.2) : 0;
      if (Math.random() < 0.3) a.side *= -1;
    }
    return { face: tail ? [a.x - dx, a.z - dz] : [nx, nz], quick: 1 };
  }
  a.wait -= dt;
  // 너무 붙으면 뒷걸음질
  if (d < reach * 0.85) a.b.push((-dx / d) * dt * a.H * 2.4, (-dz / d) * dt * a.H * 2.4);
  // 멀면 달려가고, 가까우면 걷습니다.
  if (d > reach * 1.1 && !(a === F.foe && d > reach * 2.2)) {
    const far = clamp((d - reach) / (a.H * 5), 0, 1);
    return { want: [nx, nz], sf: a.sp.walk * 1.3 + (a.sp.run * 0.8 - a.sp.walk * 1.3) * far, quick: 1 };
  }
  // 공격 사이에는 상대 둘레를 돌며 빈틈을 노립니다.
  if (a.circle > 0 && !tail && a !== F.foe) {
    a.circle -= dt;
    const o = Math.atan2(a.x - nx, a.z - nz) + 0.55 * a.side,
      k = Math.max(d, reach * 1.05);
    return { want: [nx + Math.sin(o) * k, nz + Math.cos(o) * k], sf: a.sp.walk * 1.5, quick: 1 };
  }
  // 사정거리 안이고 방향이 맞으면 공격!
  if (a.wait < 0 && err < (tail ? 0.8 : 0.45) && d < reach * 1.15) {
    a.act = { k: st.act, p: 0, side: a.side, hit: false };
    if (st.act == 'leap') a.b.hop(3.1, (dx / d) * 2.6, (dz / d) * 2.6);
    else if (st.act != 'swipe') a.b.push((dx / d) * a.H * 0.3, (dz / d) * a.H * 0.3);
  }
  // 스테고사우루스는 상대에게 등을 돌려 꼬리 가시를 겨눕니다.
  c.tailSwing = tail ? 1.2 : 0.3;
  if (st.act == 'gore') {
    c.low = 0.35;
    c.lowY = 0.4 * a.sp.H;
  }
  return { face: tail ? [a.x - dx, a.z - dz] : [nx, nz], quick: 1 };
}
// 공격이 맞았을 때: a가 q를 쳤습니다.
function strike(a, q, st, x, z) {
  const dx = q.x - a.x,
    dz = q.z - a.z,
    d = Math.hypot(dx, dz) || 1,
    // 무게 비율. 몸무게는 키의 세제곱에 비례하므로, 작은 공룡이 큰 공룡을 밀기는 어렵습니다.
    m = clamp((a.H / q.H) ** 1.5, 0.15, 2.2),
    k = st.pow * m;
  q.grit -= st.pow * clamp(m, 0.45, 2);
  q.b.push((dx / d) * k * 1.7, (dz / d) * k * 1.7);
  // 맞은 쪽이 왼쪽인지 오른쪽인지에 따라 반대로 휘청입니다.
  q.b.flinch(Math.sign(dx * Math.cos(q.b.yaw) - dz * Math.sin(q.b.yaw)) || 1, clamp(k, 0.25, 1.4));
  // 세게 맞으면 하던 공격이 끊깁니다.
  if (k > 0.8 && q.act && q.act.p < 0.5) q.act = null;
  q.wait = Math.max(q.wait, 0.35);
  a.W.onHit(a, q, x, z, k);
  if (q.grit > 0) return;
  const F = a.fight;
  if (q === F.foe) finish(F, a);
  else {
    quit(q, true, a);
    if (!F.atk.some((o) => o.fight === F)) finish(F, a);
  }
}
