'use strict';
import { ECO_DIET, ECO_LOCO, ecoGenomeHash, ecoGenomeKey, ecoHash32 } from './genome.js';
/* =====================================================================
 * 生态模式：程序化像素造型（基因 → 8×8..20×20 的像素生物，4 组动画）
 *
 * 做法：先按体型方案搭一副「骨架」（体节椭圆、腿、翅、鳍、尾的几何参数），每一帧按姿势把骨架画进
 * 材质缓冲（每格一个材质 + 4 级明暗），再做表面处理（腹部、甲壳、花纹、鳞片纹理）、去杂点、
 * 选择性描边，最后合成成调色板下标。颜色全部由性状决定，见 docs/ECO.md「外观映射」。
 *
 * 确定性：只用整数和 IEEE 基本四则运算（+ - * / Math.round），不用 Math.random / 三角函数；
 * 方向向量都是写死的整数表。同一个基因组在任何浏览器、Node 里得到逐位相同的帧。
 * ===================================================================== */

// 材质（调色板下标 = 材质 * 4 + 明暗；死亡帧再加 64 用褪色调色板）
export const ECO_MAT = {EMPTY:0, OUTLINE:1, BODY:2, BELLY:3, ACCENT:4, SHELL:5, LIMB:6, LIMBFAR:7, WING:8, FIN:9, SPIKE:10, EYEW:11, PUPIL:12, MOUTH:13, GLOW:14, FUR:15};
export const ECO_DEAD_OFFSET = 64;
export const ECO_ANIMS = ['idle', 'move', 'eat', 'death'];
export const ECO_ANIM_FPS = {idle:4, move:8, eat:6, death:4};
export const ECO_PLANS = ['walker', 'fish', 'jelly', 'flyer', 'worm', 'hopper', 'dome'];

const EM = ECO_MAT;
/* ---------- 绘制缓冲（模块级，复用，最大 24×24） ---------- */
let ecoS = 0;
const ecoMat = new Uint8Array(576), ecoTone = new Uint8Array(576), ecoPv = new Int8Array(576), ecoSeg = new Uint8Array(576);
const ecoTmp = new Uint8Array(576);
let ecoBx = 0, ecoBy = 0;        // 本帧身体整体位移（花纹用身体坐标，动画时不会「游」）

function ecoClear(S) { ecoS = S; const n = S * S; ecoMat.fill(0, 0, n); ecoTone.fill(0, 0, n); ecoPv.fill(0, 0, n); ecoSeg.fill(0, 0, n); }
function ecoPut(x, y, mat, tone) {
  x = Math.round(x); y = Math.round(y);
  if (x < 0 || y < 0 || x >= ecoS || y >= ecoS) return;
  const i = y * ecoS + x; ecoMat[i] = mat; ecoTone[i] = tone; ecoSeg[i] = 0;
}
function ecoGet(x, y) { return x < 0 || y < 0 || x >= ecoS || y >= ecoS ? 0 : ecoMat[y * ecoS + x]; }

/* 明暗：法线 (wu, wv) ∈ [-64, 64]，光从左上来 */
function ecoShade(wu, wv, shiny) {
  const lit = -(wu * 2 + wv * 5);
  if (shiny && lit > 210 && wu * wu + wv * wv > 700) return 3;
  if (lit > 75) return 2;
  if (lit < -115) return 0;
  return 1;
}

/* 椭圆（可旋转）：中心、半轴用像素（可带小数），(ax, ay) 是长轴方向 ×64；
 * shade：0 球面明暗，1 有高光的球面，2 固定明暗 tone；seg：身体部件编号（>0 时记录纵向坐标给表面处理）；
 * clipY：只画 y <= clipY 的部分（水母伞、背帆） */
function ecoEllipse(cx, cy, rx, ry, ax, ay, mat, shade, tone, seg, clipY) {
  const CX = Math.round(cx * 16), CY = Math.round(cy * 16);
  const RX = Math.max(7, Math.round(rx * 16)), RY = Math.max(7, Math.round(ry * 16));
  const R = RX > RY ? RX : RY, S = ecoS;
  let x0 = (CX - R) >> 4, x1 = (CX + R) >> 4, y0 = (CY - R) >> 4, y1 = (CY + R) >> 4;
  if (x0 < 0) x0 = 0; if (y0 < 0) y0 = 0; if (x1 > S - 1) x1 = S - 1; if (y1 > S - 1) y1 = S - 1;
  if (clipY !== undefined && y1 > clipY) y1 = clipY;
  const RX2 = RX * RX, RY2 = RY * RY, RR = RX2 * RY2;
  for (let y = y0; y <= y1; y++) {
    const dy = y * 16 + 8 - CY;
    for (let x = x0; x <= x1; x++) {
      const dx = x * 16 + 8 - CX;
      const u = (dx * ax + dy * ay) / 64, v = (dy * ax - dx * ay) / 64;
      if (u * u * RY2 + v * v * RX2 > RR) continue;
      const nu = u * 64 / RX, nv = v * 64 / RY;
      const i = y * S + x;
      ecoMat[i] = mat;
      ecoTone[i] = shade === 2 ? tone : ecoShade((nu * ax - nv * ay) / 64, (nu * ay + nv * ax) / 64, shade === 1);
      ecoSeg[i] = seg | 0;
      ecoPv[i] = seg ? Math.round((nu * ay + nv * ax) / 64) : 0;
    }
  }
}

/* 直线（Bresenham），thick = 2 时右边再加一列 */
function ecoLine(x0, y0, x1, y1, mat, tone, thick) {
  x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
  const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (let k = 0; k < 64; k++) {
    ecoPut(x0, y0, mat, tone);
    if (thick === 2) ecoPut(x0 + 1, y0, mat, tone);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x0 += sx; }
    if (e2 <= dx) { err += dx; y0 += sy; }
  }
}

/* 方向表（×64）：0 前 → 顺时针每 22.5° 一个，下标 0..15；y 轴向下 */
const ECO_DIR = [[64,0],[59,24],[45,45],[24,59],[0,64],[-24,59],[-45,45],[-59,24],[-64,0],[-59,-24],[-45,-45],[-24,-59],[0,-64],[24,-59],[45,-45],[59,-24]];
function ecoDir(k) { return ECO_DIR[((k % 16) + 16) % 16]; }

/* ---------- 颜色：整数 HSL → RGB ---------- */
function ecoHueToward(h, target, amount) {
  let d = ((target - h + 540) % 360) - 180;
  if (d > amount) d = amount; else if (d < -amount) d = -amount;
  return (h + d + 360) % 360;
}
function ecoHsl(h, s, l) {
  s = s < 0 ? 0 : s > 100 ? 100 : s; l = l < 3 ? 3 : l > 97 ? 97 : l;
  const c = (100 - Math.abs(2 * l - 100)) * s / 100;          // 0..100
  const hp = h / 60, x = c * (1 - Math.abs((hp % 2) - 1)), m = l - c / 2;
  let r = 0, g = 0, b = 0;
  if (hp < 1) { r = c; g = x; } else if (hp < 2) { r = x; g = c; } else if (hp < 3) { g = c; b = x; }
  else if (hp < 4) { g = x; b = c; } else if (hp < 5) { r = x; b = c; } else { r = c; b = x; }
  return [Math.round((r + m) * 2.55), Math.round((g + m) * 2.55), Math.round((b + m) * 2.55)];
}
function ecoPack(rgb, a) { return ((a << 24) | (rgb[2] << 16) | (rgb[1] << 8) | rgb[0]) >>> 0; }   // ImageData 小端 ABGR

/* 四级明暗的色阶：暗部偏冷（往蓝紫转），亮部偏暖（往黄转），像素画常用的色相偏移 */
function ecoRamp(h, s, l) {
  return [
    [ecoHueToward(h, 250, 16), s + 6, l - 18],
    [h, s, l],
    [ecoHueToward(h, 55, 10), s - 4, l + 13],
    [ecoHueToward(h, 55, 18), s - 18, l + 27],
  ];
}

/* 主色：由性状投票。每个锚点 = [色相, 饱和, 亮度, 得分]，得分最高的定调，第二名接近时往它偏一点 */
export function ecoBaseColor(g) {
  const A = [
    [4, 68, 31, Math.max(0, g.thermal - 168) * 3 + (g.shell >> 3)],                                     // 熔岩暗红
    [36, 52, 57, Math.max(0, g.thermal - 120) + Math.max(0, 90 - g.water) * 2 - (g.thermal > 212 ? 90 : 0)], // 沙黄
    [196, 32, 76, Math.max(0, 70 - g.thermal) * 3 + (g.fur >> 3)],                                     // 冰原白蓝
    [210, 62, 46, Math.max(0, g.water - 160) * 2],                                                      // 水蓝
    [82, 72, 45, Math.max(0, g.acid - 120) * 3],                                                        // 酸绿
    [100 + ((g.hue2 & 3) * 22), 46, 44, (g.diet === ECO_DIET.PLANT ? 42 : 0) + Math.max(0, 30 - (Math.abs(g.thermal - 115) >> 1))],  // 草绿 / 黄绿 / 青绿
    [(g.hue * 360 / 256) | 0, 50, 50, 52],                                                               // 中性：没有突出适应时由色相基因自由决定
    [250, 14, 52, (g.diet === ECO_DIET.MINERAL ? 95 : 0) + (g.shell >> 3)],                            // 岩灰
    [27, 40, 34, g.diet === ECO_DIET.DETRITUS ? 85 : 0],                                               // 腐褐
    [348, 60, 42, (g.diet === ECO_DIET.PREY ? 80 : 0) + (g.spikes >> 3)],                              // 猎食者绯红
    [268, 44, 33, Math.max(0, g.nocturnal - 150) * 2],                                                  // 夜行靛紫
  ];
  const neutral = 6;
  let b = 0, c = -1;
  for (let i = 1; i < A.length; i++) if (A[i][3] > A[b][3]) b = i;
  for (let i = 0; i < A.length; i++) if (i !== b && (c < 0 || A[i][3] > A[c][3])) c = i;
  let [h, s, l] = A[b];
  if (A[c][3] * 4 >= A[b][3] * 3 && A[c][3] > 0) {
    h = ecoHueToward(h, A[c][0], 40); s = (s * 2 + A[c][1]) / 3 | 0; l = (l * 2 + A[c][2]) / 3 | 0;
  }
  if (b !== neutral) h = (h + ((g.hue - 128) * 22 / 128 | 0) + 360) % 360;
  l += ((g.hue >> 4) & 7) - 3 - (g.nocturnal >= 170 ? 5 : 0);
  s += ((g.hue2 >> 3) & 7) - 3;
  if (l < 36) l = 36;
  return {h, s, l, anchor: b, second: c};
}

function ecoGlowHue(g) {
  if (g.acid >= 150) return 88;
  if (g.thermal >= 200) return 32;
  if (g.water >= 170 || g.nocturnal >= 180) return 178;
  return 62;
}

/* 调色板：128 个 ABGR 颜色，前 64 个活着的、后 64 个死亡褪色的 */
function ecoPalette(g) {
  const base = ecoBaseColor(g);
  const {h, s, l} = base;
  const hot = g.thermal >= 212, acidic = g.acid >= 170;
  // 副色：类似色 / 互补色 / 分裂互补 / 同色浅调
  const mode = g.hue2 >> 6;
  const h2 = mode === 0 ? (h + 40) % 360 : mode === 1 ? (h + 180) % 360 : mode === 2 ? (h + 310) % 360 : h;
  const s2 = mode === 3 ? s - 20 : Math.min(80, s + 8), l2 = mode === 3 ? l + 22 : Math.max(30, Math.min(70, l + 8));
  const glowH = ecoGlowHue(g);
  const insectWing = g.fur < g.scales + g.shell;
  const mats = [];
  mats[EM.EMPTY] = null;
  const oh = ecoHueToward(h, 250, 28);
  mats[EM.OUTLINE] = [[oh, Math.min(s, 46), 9], [oh, Math.min(s, 50), 18], [oh, 40, 18], [oh, 40, 18]];
  mats[EM.BODY] = ecoRamp(h, s, l);
  mats[EM.BELLY] = mode === 3 ? ecoRamp(h2, s2, l2) : ecoRamp(ecoHueToward(h, 50, 14), s - 16, l + 20);
  mats[EM.ACCENT] = ecoRamp(h2, s2, mode === 3 ? l - 18 : l2);
  mats[EM.SHELL] = hot ? ecoRamp(8, 24, 21) : ecoRamp(ecoHueToward(h, 30, 12), s * 3 / 4 | 0, l >= 50 ? l - 13 : l + 15);   // 甲壳和身体拉开明度差
  mats[EM.LIMB] = ecoRamp(h, s * 4 / 5 | 0, l - 10);
  mats[EM.LIMBFAR] = ecoRamp(ecoHueToward(h, 250, 10), s * 3 / 4 | 0, l - 22);
  mats[EM.WING] = insectWing ? ecoRamp(ecoHueToward(h, 190, 50), 28, 80) : ecoRamp(h2, Math.max(35, s2), Math.abs(l2 - l) < 12 ? l2 + 16 : l2);
  mats[EM.FIN] = ecoRamp(h2, s2, Math.min(68, l2 + 4));
  mats[EM.SPIKE] = hot ? ecoRamp(16, 70, 52) : acidic ? ecoRamp(80, 62, 66) : ecoRamp(ecoHueToward(h, 45, 30), 22, 78);
  mats[EM.EYEW] = [[50, 10, 80], [50, 10, 92], [50, 10, 96], [0, 0, 100]];
  mats[EM.PUPIL] = [[240, 30, 7], [240, 30, 9], [240, 30, 12], [240, 30, 12]];
  mats[EM.MOUTH] = [[350, 45, 18], [350, 55, 34], [350, 55, 40], [350, 55, 40]];
  mats[EM.GLOW] = [[glowH, 90, 56], [glowH, 95, 68], [glowH, 100, 82], [glowH, 100, 93]];
  mats[EM.FUR] = ecoRamp(ecoHueToward(h, 55, 6), s * 3 / 4 | 0, l + 6);
  const pal = new Uint32Array(128);
  for (let m = 1; m < 16; m++) {
    const alpha = m === EM.WING && insectWing ? 200 : m === EM.FIN ? 235 : 255;
    for (let t = 0; t < 4; t++) {
      const [ch, cs, cl] = mats[m][t];
      pal[m * 4 + t] = ecoPack(ecoHsl(ch, cs, cl), alpha);
      // 死亡：褪成灰，亮度往中间收
      pal[64 + m * 4 + t] = ecoPack(ecoHsl(ch, cs / 5, cl * 3 / 4 + 10), alpha);
    }
  }
  return {pal, base, h2, glowH, insectWing};
}

/* =====================================================================
 * 骨架：只和基因有关的几何参数，每个基因组算一次
 * ===================================================================== */
export function ecoPlanOf(g) {
  const radial = g.symmetry === 1;
  if (g.locomotion === ECO_LOCO.SWIM) return radial ? 'jelly' : 'fish';
  if (radial) return 'dome';
  if (g.locomotion === ECO_LOCO.FLY) return 'flyer';
  if (g.locomotion === ECO_LOCO.HOP) return 'hopper';
  if (g.legs === 0) return 'worm';
  return 'walker';
}

function ecoRig(g) {
  const plan = ecoPlanOf(g);
  // 飞行的要给翅膀留地方，鱼要给尾鳍留地方
  const S = Math.min(20, 9 + ((g.size * 11 + 127) / 255 | 0) + (plan === 'flyer' ? 2 : plan === 'fish' || plan === 'worm' ? 1 : 0));
  const hash = ecoGenomeHash(g);
  const r = {g, S, plan, hash, G: S - 2, pairs: g.legs, n: g.segments + 1};
  const small = S < 12;
  r.eyeN = small ? 1 : g.eyes + 1;
  r.nocturnal = g.nocturnal >= 140;
  r.es = S >= 15 && r.nocturnal ? 3 : (S >= 11 || r.nocturnal) ? 2 : 1;      // 眼睛大小
  if (plan === 'worm' && g.locomotion === ECO_LOCO.BURROW) r.es = 1;           // 钻地的眼睛退化
  r.glow = g.glow >= 140;
  r.glowEyes = r.glow && r.nocturnal;
  r.shiny = g.shell >= 110 || g.scales >= 150;
  r.tailLen = g.tail >= 60 ? S * (small ? 0.08 + g.tail * 0.16 / 255 : 0.1 + g.tail * 0.26 / 255) : 0;
  r.antLen = g.antennae >= 80 ? Math.min(small ? 2 : 9, 1 + g.antennae * S * 0.2 / 255) : 0;
  r.spikeN = g.spikes >= 70 ? 2 + (g.spikes * 4 / 256 | 0) : 0;
  r.spikeH = g.spikes >= 70 ? (small ? 1 : 1 + (g.spikes * S * 0.1 / 255 | 0)) : 0;
  r.sail = !small && plan !== 'fish' && plan !== 'jelly' && g.fins >= 120;
  r.claw = g.symmetry === 2;
  r.legThick = (r.pairs <= 2 && S >= 15 && g.girth >= 110) ? 2 : 1;
  return r;
}

/* =====================================================================
 * 一帧：pose = {bob, ph(移动相位 0..3), wing(翅相位), tail(尾摆 -1..1), dip(低头), mouth, blink, ant, hop, dead}
 * ===================================================================== */
const ECO_STEP = [-1, 0, 1, 0], ECO_LIFT = [0, 0, 0, 1], ECO_WAVE = [0, -1, 0, 1];

function ecoDrawFrame(r, p) {
  ecoClear(r.S);
  ecoBx = 0; ecoBy = p.bob | 0;
  const head = {x: 0, y: 0, rx: 1, ry: 1};
  switch (r.plan) {
    case 'fish': ecoDrawFish(r, p, head); break;
    case 'jelly': ecoDrawJelly(r, p, head); break;
    case 'flyer': ecoDrawFlyer(r, p, head); break;
    case 'worm': ecoDrawWorm(r, p, head); break;
    case 'hopper': ecoDrawHopper(r, p, head); break;
    case 'dome': ecoDrawDome(r, p, head); break;
    default: ecoDrawWalker(r, p, head);
  }
  const S = r.S;
  // 发光基因高、但画完一个光点都没留下的（花纹被覆盖、触角尖出界）：在背上点一对发光器
  if (r.glow) {
    let any = false, top = -1, topPv = 99;
    for (let y = 1; y < S - 1 && !any; y++) for (let x = 1; x < S - 1; x++) {
      const i = y * S + x, m = ecoMat[i];
      if (m === EM.GLOW) { any = true; break; }
      if (ecoSeg[i] && ecoSeg[i] !== 200 && (m === EM.BODY || m === EM.SHELL || m === EM.ACCENT) && ecoPv[i] > -40 && ecoPv[i] < topPv) { topPv = ecoPv[i]; top = i; }
    }
    if (!any && top >= 0) { ecoMat[top] = EM.GLOW; ecoTone[top] = 3; if (top % S > 1 && ecoMat[top - 1]) { ecoMat[top - 1] = EM.GLOW; ecoTone[top - 1] = 2; } }
  }
  // 最外一圈留给描边：画出界的部分削掉，保证轮廓闭合
  for (let k = 0; k < S; k++) { ecoMat[k] = ecoMat[(S - 1) * S + k] = ecoMat[k * S] = ecoMat[k * S + S - 1] = 0; }
  ecoClean();
  ecoOutline();
}

/* 体节链（从后往前），返回各节 {x,y,rx,ry} */
function ecoChain(n, x0, x1, ry, cy, headScale) {
  // 体节不能拉得太长（长宽比受高度限制），整条链靠前，后面空出来的给尾巴
  const b = Math.min((x1 - x0) / (2 + 1.3 * (n - 1)), ry * (n === 1 ? 1.45 : 1.6));
  x0 = x1 - b * (2 + 1.3 * (n - 1));
  const segs = [];
  for (let i = 0; i < n; i++) {
    let k = 1;
    if (n >= 3) k = i === 0 ? 1.12 : i === n - 1 ? headScale : 0.86;
    else if (n === 2 && i === 1) k = headScale;
    const rx = b * k * (n === 1 ? 1 : 1.08), sry = Math.min(ry * k, b * 1.25 * k + 0.5);
    segs.push({x: x0 + b + i * 1.3 * b, y: cy + (i === n - 1 && n > 1 ? -sry * 0.25 : 0), rx, ry: sry});
  }
  return segs;
}

function ecoDrawSegs(r, segs, dip) {
  const shade = r.shiny ? 1 : 0, n = segs.length;
  for (let i = 0; i < n; i++) {
    const s = segs[i];
    const y = s.y + (i === n - 1 ? dip : i === n - 2 ? dip * 0.5 : 0);
    ecoEllipse(s.x, y, s.rx, s.ry, 64, 0, EM.BODY, shade, 0, i + 1);
  }
}

/* 尾巴：从身体后端出发，沿方向表一段段转弯（bend = 总共往上转几个 22.5°；长尾巴卷成钩） */
function ecoDrawTail(r, base, len, ry, p, bend) {
  if (len < 1) return;
  const k = Math.max(3, Math.round(len / 1.1)), stepLen = len / k;
  const turn = r.g.tail >= 190 ? bend + 4 : bend;
  let x = base.x, y = base.y;
  for (let j = 1; j <= k; j++) {
    const f = j / k;
    const d = ecoDir(8 + Math.round(turn * f * f));
    x += d[0] * stepLen / 64; y += d[1] * stepLen / 64 + (p.tail || 0) * 0.3 * f;
    const rad = Math.max(0.55, ry * (0.55 - 0.38 * f));
    ecoEllipse(x, y, rad, rad, 64, 0, EM.BODY, 0, 0, 200);
  }
  if (r.glow && r.g.pattern === 0 && r.g.antennae < 80) ecoPut(x, y, EM.GLOW, 3);
}

function ecoLeg(hx, hy, fx, fy, mat, tone, thick, kneeOut) {
  const kx = hx + (fx - hx) * 0.5 + kneeOut * 1.5, ky = kneeOut ? hy - 1.2 : hy + (fy - hy) * 0.45;
  ecoLine(hx, hy, kx, ky, mat, tone, thick);
  ecoLine(kx, ky, fx, fy, mat, tone, thick);
}

function ecoLegs(r, p, xa, xb, hipY, footY, near, scaleStep) {
  const n = r.pairs; if (!n) return;
  const insect = n >= 3;
  for (let i = 0; i < n; i++) {
    const hx = n === 1 ? xa + (xb - xa) * 0.15 + (near ? 1 : 0) : xa + (xb - xa) * i / (n - 1);
    const ph = ((p.ph || 0) + i * 2 + (near ? 0 : 2)) & 3;
    const moving = p.ph !== undefined;
    const st = moving ? ECO_STEP[ph] * scaleStep : 0, lift = moving ? ECO_LIFT[ph] : 0;
    const splay = insect ? (i - (n - 1) / 2) * 1.1 : n === 1 && !moving ? (near ? 1 : -1) : 0;
    const fx = hx + splay + st + (near ? 0 : -1), fy = footY - lift;
    const kneeOut = insect ? (i < n / 2 ? -1 : 1) : 0;
    if (n === 1 && r.S >= 11) {   // 两足：粗壮的大腿，膝盖朝前
      const th = ecoDir(3);
      ecoEllipse(hx + (near ? 0 : -1) + 0.5, hipY + 0.6, r.S * 0.11, r.S * 0.075 + 0.4, th[0], th[1], near ? EM.LIMB : EM.LIMBFAR, near ? 0 : 2, 0, 0);
      ecoLine(hx + (near ? 1 : 0), hipY + r.S * 0.1, fx, fy, near ? EM.LIMB : EM.LIMBFAR, near ? 2 : 0, near ? r.legThick : 1);
    } else ecoLeg(hx + (near ? 0 : -1), hipY, fx, fy, near ? EM.LIMB : EM.LIMBFAR, near ? 2 : 0, near ? r.legThick : 1, kneeOut);
    if (!insect && r.S >= 12) ecoPut(fx + 1, fy, near ? EM.LIMB : EM.LIMBFAR, near ? 1 : 0);   // 脚掌
  }
}

function ecoAntennae(r, head, p, far) {
  if (!r.antLen) return;
  const bx = head.x + head.rx * 0.15 - (far ? 1 : 0), by = head.y - head.ry * 0.7;
  const L = r.antLen, sway = p.ant ? -1 : 0;
  const tx = bx + L * 0.5 + 0.5 + sway, ty = by - L;
  ecoLine(bx, by, tx, ty, far ? EM.LIMBFAR : EM.LIMB, 0, 1);
  if (r.g.antennae >= 200 && L >= 3) ecoPut(tx + 1, ty, far ? EM.LIMBFAR : EM.LIMB, 0);   // 末端弯钩
  if (!far && r.glow) ecoPut(tx + (r.g.antennae >= 200 && L >= 3 ? 1 : 0), ty, EM.GLOW, 3);
}

function ecoEye(x, y, es, r, p) {
  x = Math.round(x); y = Math.round(y);
  const W = r.glowEyes ? EM.GLOW : EM.EYEW;
  if (p.blink) { for (let k = 0; k < es; k++) ecoPut(x + k, y + es - 1, EM.OUTLINE, 0); return; }
  if (p.dead) {
    if (es === 1) ecoPut(x, y, EM.PUPIL, 1);
    else { ecoPut(x, y, EM.PUPIL, 1); ecoPut(x + 1, y + 1, EM.PUPIL, 1); ecoPut(x + 1, y, EM.PUPIL, 1); ecoPut(x, y + 1, EM.PUPIL, 1); }
    return;
  }
  if (es === 1) { ecoPut(x, y, r.glowEyes ? EM.GLOW : EM.PUPIL, r.glowEyes ? 3 : 1); return; }
  if (es === 2) { ecoPut(x, y, W, 2); ecoPut(x + 1, y, W, 1); ecoPut(x, y + 1, W, 1); ecoPut(x + 1, y + 1, EM.PUPIL, 1); return; }
  for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) ecoPut(x + i, y + j, W, j === 0 ? 2 : 1);
  ecoPut(x + 1, y + 1, EM.PUPIL, 1); ecoPut(x + 2, y + 1, EM.PUPIL, 1); ecoPut(x + 1, y + 2, EM.PUPIL, 1); ecoPut(x + 2, y + 2, EM.PUPIL, 1);
}

/* 侧面的眼睛：前、顶、眼柄 */
function ecoEyesSide(r, head, p) {
  const N = r.eyeN, pos = r.g.eyePos, es = pos === 2 ? Math.min(2, r.es) : r.es;
  if (pos === 2) {
    for (let k = 0; k < Math.min(N, 2); k++) {
      const bx = head.x + head.rx * 0.25 - k * 2, by = head.y - head.ry * 0.6;
      const L = 2 + (r.S >= 15 ? 1 : 0);
      ecoLine(bx, by, bx + 1 - k, by - L, k ? EM.LIMBFAR : EM.LIMB, 1, 1);
      ecoEye(bx + 1 - k - (es > 1 ? 1 : 0), by - L - es + (es > 1 ? 1 : 0), es, r, p);
    }
    for (let k = 2; k < N; k++) ecoEye(head.x + head.rx * 0.35 - (k - 2) * (es + 1), head.y - head.ry * 0.1, 1, r, p);
    return;
  }
  let ex = head.x + head.rx * (pos === 1 ? 0.05 : 0.32) - (es - 1) * 0.5, ey = pos === 1 ? head.y - head.ry * 0.95 : head.y - head.ry * 0.35 - (es - 1) * 0.5;
  for (let k = 0; k < N; k++) {
    const e = k === 0 ? es : Math.max(1, es - 1);
    ecoEye(ex, ey, e, r, p);
    if (pos === 1) ex -= e + 1; else { ex -= e + 0.5; ey -= e * 0.7; }
  }
}

/* 嘴：找头部最前面的像素 */
function ecoMouth(r, head, p) {
  const my = Math.round(head.y + head.ry * 0.4);
  if (my < 0 || my >= ecoS) return;
  let mx = -1;
  for (let x = ecoS - 1; x >= 0; x--) { const m = ecoMat[my * ecoS + x]; if (m === EM.BODY || m === EM.BELLY || m === EM.ACCENT || m === EM.SHELL) { mx = x; break; } }
  if (mx < 0) return;
  const d = r.g.diet;
  if (d === ECO_DIET.DETRITUS && r.S >= 11) { ecoLine(mx + 1, my, mx + 2, my + 1, EM.LIMB, 0, 1); }       // 吸管口器
  if (d === ECO_DIET.MINERAL) { ecoPut(mx + 1, my, EM.SPIKE, 1); if (p.mouth) ecoPut(mx + 1, my - 1, EM.SPIKE, 2); }  // 磨石颚
  if (p.mouth) { ecoPut(mx, my, EM.MOUTH, 0); ecoPut(mx - 1, my, EM.MOUTH, 1); ecoPut(mx, my + 1, EM.MOUTH, 1); }
  else ecoPut(mx - 1, my, EM.MOUTH, 0);
  if (d === ECO_DIET.PREY && r.S >= 10) ecoPut(mx, my + 1, EM.EYEW, 1);                                       // 獠牙
}

/* 大螯（偏侧对称） */
function ecoClaw(r, head, p) {
  if (!r.claw) return;
  const cr = r.S * 0.12 + 0.6;
  const cx = Math.min(r.S - 2 - cr, head.x + head.rx * 0.9 + cr * 0.6), cy = head.y + head.ry * 0.55 + (p.dip || 0);
  ecoLine(head.x + head.rx * 0.3, head.y + head.ry * 0.5, cx - cr * 0.6, cy, EM.LIMB, 1, 1);
  ecoEllipse(cx, cy, cr * 1.15, cr * 0.85, 64, 0, EM.ACCENT, 1, 0, 0);
  const gap = p.mouth ? 2 : 1;
  for (let k = 0; k < gap; k++) ecoPut(cx + cr * 1.15 - k, cy + 0.2, EM.EMPTY, 0);
}

/* 背上的尖刺：每根找所在列最高的身体像素 */
function ecoSpikes(r, xa, xb) {
  const n = r.spikeN; if (!n) return;
  for (let k = 0; k < n; k++) {
    const x = Math.round(xa + (xb - xa) * (n === 1 ? 0.5 : k / (n - 1)));
    let ty = -1;
    for (let y = 0; y < ecoS; y++) { const m = ecoGet(x, y); if (m === EM.BODY || m === EM.SHELL || m === EM.ACCENT || m === EM.FUR) { ty = y; break; } }
    if (ty < 1) continue;
    for (let j = 1; j <= r.spikeH; j++) {
      const lean = j >= 2 ? -1 : 0;
      ecoPut(x + lean, ty - j, EM.SPIKE, j === r.spikeH ? 2 : 1);
      if (j === 1 && r.spikeH >= 3) ecoPut(x - 1, ty - 1, EM.SPIKE, 0);
    }
  }
}

/* 背帆 */
function ecoSail(r, cx, top, len) {
  if (!r.sail) return;
  const h = 1 + r.g.fins * r.S * 0.14 / 255;
  ecoEllipse(cx, top + 1, len, h + 1, 64, 0, EM.FIN, 2, 1, 0, Math.round(top));
  for (let x = Math.round(cx - len) + 1; x < cx + len; x += 2) for (let y = 0; y <= top; y++) if (ecoGet(x, y) === EM.FIN) ecoTone[y * ecoS + x] = 0;
}

/* 表面：腹部、甲壳、花纹、发光斑、鳞片纹理、毛发边 */
function ecoSurface(r, bellyOn) {
  const g = r.g, S = ecoS, n = S * S, hash = r.hash;
  const shellLine = g.shell >= 60 ? -14 + (g.shell * 46 / 255 | 0) : -999;
  const pat = g.pattern, ps = g.patternScale;
  const period = 2 + (ps * 3 / 256 | 0), bandW = period >= 4 ? 2 : 1;
  const cell = (S < 12 ? 3 : 4) + (ps >= 170 ? 1 : 0);
  const patMat = r.glow ? EM.GLOW : EM.ACCENT;
  const scaled = g.scales >= 90 && g.shell < 150;
  for (let i = 0; i < n; i++) {
    if (ecoMat[i] !== EM.BODY || !ecoSeg[i]) continue;
    const seg = ecoSeg[i], pv = ecoPv[i];
    const x = i % S, y = (i / S) | 0, lx = x - ecoBx + 32, ly = y - ecoBy + 32;
    if (bellyOn && seg !== 200 && pv > 26) { ecoMat[i] = EM.BELLY; if (ecoTone[i] > 2) ecoTone[i] = 2; continue; }
    if (seg !== 200 && pv < shellLine) {
      ecoMat[i] = EM.SHELL;
      if (pv >= shellLine - 12) ecoTone[i] = 0;               // 甲壳边缘
    }
    if (pv < 22) {
      let on = false;
      if (pat === 1) on = ((lx + (hash & 3)) % period) < bandW;
      else if (pat === 2) {
        const cx = (lx / cell) | 0, cy = (ly / cell) | 0;
        const hh = ecoHash32([hash, cx, cy]);
        if (hh % 3) { const ox = 1 + hh % (cell - 2), oy = 1 + (hh >>> 8) % (cell - 2); on = (lx % cell === ox || (S >= 15 && lx % cell === ox + 1)) && ly % cell === oy; }
      } else if (pat === 3) on = pv < -16 || (pv < -6 && ((lx + ly) & 1) === 0);
      if (on) { ecoMat[i] = patMat; if (patMat === EM.GLOW && ecoTone[i] < 1) ecoTone[i] = 1; }
    }
    if (scaled && ecoMat[i] !== EM.SHELL && ecoTone[i] >= 1 && (ly & 1) === 0 && ((lx + ((ly >> 1) & 1) * 2) & 3) === 0) ecoTone[i]--;
  }
  // 熔岩种：甲壳边缘透出红光
  if (g.thermal >= 215 && g.shell >= 60) for (let i = 0; i < n; i++) if (ecoMat[i] === EM.SHELL && ecoTone[i] === 0 && (i & 1)) { ecoMat[i] = EM.GLOW; ecoTone[i] = 1; }
  // 毛发：沿上轮廓长出一圈参差的毛
  if (g.fur >= 90) {
    const tall = g.fur >= 190;
    for (let x = 0; x < S; x++) {
      let ty = -1;
      for (let y = 0; y < S; y++) { const m = ecoMat[y * S + x]; if (m) { ty = (m === EM.BODY || m === EM.ACCENT || m === EM.SHELL || m === EM.GLOW) && ecoSeg[y * S + x] ? y : -1; break; } }
      if (ty < 1) continue;
      const lx = x - ecoBx;
      if (((lx + (hash >> 4)) & 1) === 0) { ecoPut(x, ty - 1, EM.FUR, 1); if (tall && ty >= 2 && ((lx + (hash >> 5)) & 3) === 0) ecoPut(x, ty - 2, EM.FUR, 2); }
      ecoTone[ty * S + x] = Math.min(ecoTone[ty * S + x], 2);
    }
  }
}

/* 去掉孤立的单个像素（8 邻域都空） */
function ecoClean() {
  const S = ecoS;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x;
    if (!ecoMat[i]) continue;
    let c = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && ecoGet(x + dx, y + dy)) c++;
    if (!c) ecoMat[i] = 0;
  }
}

/* 选择性描边：空格挨着实体就描；在形体上方/左方的描边稍亮（受光），下方/右方最暗 */
function ecoOutline() {
  const S = ecoS, n = S * S;
  ecoTmp.fill(0, 0, n);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x;
    if (ecoMat[i]) continue;
    const dn = y + 1 < S && ecoMat[i + S], rt = x + 1 < S && ecoMat[i + 1];
    const up = y > 0 && ecoMat[i - S], lf = x > 0 && ecoMat[i - 1];
    if (dn || rt || up || lf) ecoTmp[i] = (dn || rt) && !up && !lf ? 2 : 1;
  }
  for (let i = 0; i < n; i++) if (ecoTmp[i]) { ecoMat[i] = EM.OUTLINE; ecoTone[i] = ecoTmp[i] - 1; }
}

/* ---------------- 各体型方案 ---------------- */
function ecoDrawWalker(r, p, head) {
  const S = r.S, G = r.G, g = r.g;
  // 两足：身体短而高，头抬到身体前上方（有脖子的样子），腿在重心下面，尾巴平伸作配重
  const biped = r.pairs === 1;
  const n = biped ? Math.min(3, Math.max(2, r.n)) : r.n;
  const legH = r.pairs ? Math.max(2, Math.round(S * (biped ? 0.24 : 0.15) + (g.girth < 90 ? 1 : 0))) : 0;
  let ry = Math.max(biped ? 2.2 : 2, S * (biped ? 0.16 + g.girth * 0.08 / 255 : 0.13 + g.girth * 0.1 / 255));
  ry = Math.min(ry, (G - legH - 1 - r.spikeH) / 2);
  const tail = r.tailLen;
  const x0 = 1 + tail * 0.75, x1 = S - 1.5 - (r.claw ? S * 0.18 : 0) - (biped ? S * 0.06 : 0);
  const cy = G - legH - ry + 0.5 + (p.bob || 0) + (p.hop || 0);
  ecoBy = (p.bob || 0) + (p.hop || 0);
  const segs = ecoChain(n, x0, x1, ry, cy, n >= 3 ? 0.78 : 0.86);
  const h = segs[segs.length - 1];
  if (biped) {
    const b = segs[segs.length - 2];
    h.rx = h.ry = Math.max(1.6, Math.min(h.rx, ry * 0.8));
    h.x = Math.min(S - 1.6 - h.rx, b.x + b.rx * 0.8); h.y = cy - ry * 0.85;
  }
  head.x = h.x; head.y = h.y + (p.dip || 0); head.rx = h.rx; head.ry = h.ry;
  const back = segs[0], body = segs[Math.max(0, segs.length - 2)];
  const mid = biped ? (back.x + body.x) / 2 : 0;
  const xa = biped ? mid - 0.5 : n === 1 ? back.x - back.rx * 0.45 : back.x, xb = biped ? mid - 0.5 : n === 1 ? back.x + back.rx * 0.45 : body.x + body.rx * 0.3;
  const hipY = cy + ry * 0.5, step = S >= 13 ? 2 : 1;
  ecoLegs(r, p, xa, xb, hipY, G, false, step);
  ecoAntennae(r, head, p, true);
  ecoSail(r, (back.x + body.x) / 2, cy - ry, Math.max(1.5, (body.x - back.x) * 0.6 + 1));
  ecoDrawTail(r, {x: back.x - back.rx * 0.7, y: cy - ry * 0.15}, tail, ry, p, biped ? 0 : 1);
  ecoDrawSegs(r, segs, p.dip || 0);
  ecoSurface(r, true);
  ecoSpikes(r, back.x - back.rx * 0.4, body.x + (n === 1 ? body.rx * 0.3 : 0));
  ecoLegs(r, p, xa, xb, hipY, G, true, step);
  ecoAntennae(r, head, p, false);
  ecoClaw(r, head, p);
  ecoEyesSide(r, head, p);
  ecoMouth(r, head, p);
}

function ecoDrawFish(r, p, head) {
  const S = r.S, g = r.g;
  const eel = r.n >= 4;
  const rx = (S - 2) * (eel ? 0.4 : 0.31);
  const ry = Math.max(2, Math.min(S * 0.36, rx * (eel ? 0.34 : 0.5 + g.girth * 0.22 / 255)));
  const fl = S * (0.13 + g.fins * 0.11 / 255);
  const cx = S - 1.6 - rx, cy = S / 2 + (p.bob || 0) * 0.5;
  ecoBy = Math.round((p.bob || 0) * 0.5);
  head.x = cx + rx * 0.55; head.y = cy - ry * 0.1; head.rx = rx * 0.45; head.ry = ry * 0.9;
  const tx = cx - rx * 0.92, wag = p.tail || 0;
  // 尾鳍：上下两片
  const up = ecoDir(10 + wag), dn = ecoDir(6 + wag);
  ecoEllipse(tx - fl * 0.45, cy - fl * 0.35 + wag * 0.4, fl * 0.62, fl * 0.26, up[0], up[1], EM.FIN, 2, 1, 0);
  ecoEllipse(tx - fl * 0.45, cy + fl * 0.35 + wag * 0.4, fl * 0.62, fl * 0.26, dn[0], dn[1], EM.FIN, 2, 1, 0);
  // 背鳍
  const d = ecoDir(11);
  ecoEllipse(cx - rx * 0.1, cy - ry * 0.95, fl * 0.55, fl * 0.24, d[0], d[1], EM.FIN, 2, 1, 0);
  // 小腿（两栖）
  if (r.pairs) for (let k = 0; k < Math.min(2, r.pairs); k++) ecoLine(cx - rx * 0.3 + k * rx * 0.6, cy + ry * 0.7, cx - rx * 0.3 + k * rx * 0.6 - 1, cy + ry + 1, EM.LIMBFAR, 1, 1);
  // 身体：尾柄 + 主体
  ecoEllipse(cx - rx * 0.62 + wag * 0.3, cy, rx * 0.5, ry * 0.5, 64, 0, EM.BODY, r.shiny ? 1 : 0, 0, 1);
  ecoEllipse(cx + (p.dip ? 0.5 : 0), cy, rx, ry, 64, 0, EM.BODY, r.shiny ? 1 : 0, 0, 2);
  ecoSurface(r, true);
  ecoSpikes(r, cx - rx * 0.5, cx + rx * 0.2);
  // 胸鳍
  const pd = ecoDir(5 + (p.ph & 1));
  ecoEllipse(cx + rx * 0.05, cy + ry * 0.35, fl * 0.42, fl * 0.2, pd[0], pd[1], EM.FIN, 2, 2, 0);
  if (r.antLen) { const bx = cx + rx * 0.8, by = cy + ry * 0.35, L = Math.min(3, r.antLen * 0.6 + 1); ecoLine(bx, by, bx - 1, by + L, EM.LIMB, 1, 1); if (r.glow) ecoPut(bx - 1, by + L, EM.GLOW, 3); }
  ecoClaw(r, head, p);
  ecoEyesSide(r, head, p);
  ecoMouth(r, head, p);
}

function ecoDrawJelly(r, p, head) {
  const S = r.S, g = r.g;
  const rx = S * (0.3 + g.girth * 0.08 / 255), ry = S * 0.28;
  const cx = S / 2, cy = S * 0.38 + ((p.bob || 0) ? 1 : 0) - (p.ph === 1 || p.ph === 2 ? 1 : 0);
  ecoBy = Math.round(cy - S * 0.38);
  const m = 3 + r.pairs;
  const L = Math.min(S - 2 - cy, S * 0.3 + g.tail * S * 0.25 / 255);
  for (let k = 0; k < m; k++) {
    const x0 = cx - rx * 0.75 + rx * 1.5 * k / (m - 1);
    const far = k & 1;
    for (let j = 1; j <= L; j++) {
      const sway = j > 1 ? ECO_WAVE[(j + (p.ph | 0) + k) & 3] * (j > 3 ? 1 : 0.5) : 0;
      ecoPut(x0 + sway, cy + ry * 0.2 + j, far ? EM.LIMBFAR : EM.ACCENT, far ? 0 : 1);
    }
    if (r.glow && !far) ecoPut(x0 + ECO_WAVE[(Math.floor(L) + (p.ph | 0) + k) & 3], cy + ry * 0.2 + Math.floor(L), EM.GLOW, 3);
  }
  ecoEllipse(cx, cy, rx, ry, 64, 0, EM.BODY, 1, 0, 1, Math.round(cy + ry * 0.3));
  // 伞缘
  for (let x = Math.round(cx - rx); x <= cx + rx; x++) { const y = Math.round(cy + ry * 0.3); if (ecoGet(x, y) === EM.BODY) { ecoMat[y * S + x] = EM.FIN; ecoTone[y * S + x] = (x & 1) ? 1 : 2; } }
  ecoSurface(r, false);
  ecoSpikes(r, cx - rx * 0.6, cx + rx * 0.6);
  head.x = cx; head.y = cy; head.rx = rx; head.ry = ry;
  ecoEyesFront(r, cx, cy - ry * 0.05, p);
}

/* 正面朝向的眼睛（辐射对称体）：一对一对左右排开 */
function ecoEyesFront(r, cx, cy, p) {
  const es = Math.min(r.es, 2), N = r.eyeN;
  for (let k = 0; k < N; k++) {
    const row = k >> 1, off = (k & 1) ? 1 : -1;
    const dx = (es + 1) * (0.5 + row * 0.9) * off, y = cy - row * (es + 0.5);
    ecoEye(cx + dx - (es - 1) * 0.5 - (off < 0 ? 0.5 : -0.5), y, es, r, p);
  }
}

function ecoDrawFlyer(r, p, head) {
  const S = r.S, g = r.g;
  const ry = S * (0.12 + g.girth * 0.07 / 255);
  const bob = p.wing === 2 ? -1 : 0;
  const cy = S * 0.62 + bob + (p.bob || 0);
  ecoBy = bob + (p.bob || 0);
  const tail = r.tailLen * 0.7;
  const segs = ecoChain(r.n, 1 + tail * 0.8 + S * 0.08, S - 1.5 - (r.claw ? S * 0.16 : 0), ry + 0.5, cy, 0.82);
  const h = segs[segs.length - 1];
  head.x = h.x; head.y = h.y + (p.dip || 0); head.rx = h.rx; head.ry = h.ry;
  const th = segs[Math.max(0, segs.length - 2)];
  const ax = th.x, ay = th.y - th.ry * 0.5;
  const insect = ecoPaletteInsect(g);
  const WL = Math.min((ay - 0.5) / 0.95, S * (0.34 + g.wings * 0.14 / 255)), WW = WL * (insect ? 0.44 : 0.56);
  const phase = p.wing | 0;
  const dirs = [11, 10, 9, 7];
  const wd = ecoDir(dirs[phase]), fd = ecoDir(dirs[phase] + 1);
  const legsOn = S >= 12;
  // 远侧翅膀：短一点、暗一点，只在上扬时露出来
  if (phase <= 1) ecoEllipse(ax - 1 + fd[0] * WL * 0.4 / 64, ay + fd[1] * WL * 0.4 / 64, WL * 0.42, WW * 0.42, fd[0], fd[1], EM.WING, 2, 0, 0);
  if (legsOn) ecoLegs(r, {ph: undefined}, th.x - th.rx * 0.3, th.x + th.rx * 0.3, cy + ry * 0.6, Math.min(S - 2, cy + ry + 2), false, 1);
  ecoAntennae(r, head, p, true);
  ecoDrawTail(r, {x: segs[0].x - segs[0].rx * 0.6, y: cy}, tail, ry, p, 0);
  ecoDrawSegs(r, segs, p.dip || 0);
  ecoSurface(r, true);
  ecoSpikes(r, segs[0].x, th.x);
  if (legsOn) ecoLegs(r, {ph: undefined}, th.x - th.rx * 0.3, th.x + th.rx * 0.3, cy + ry * 0.6, Math.min(S - 2, cy + ry + 2), true, 1);
  // 近侧翅膀 + 翅脉
  ecoEllipse(ax + wd[0] * WL * 0.5 / 64, ay + wd[1] * WL * 0.5 / 64, WL * 0.55, WW * 0.55, wd[0], wd[1], EM.WING, 2, insect ? 2 : 1, 0);
  if (WL >= 4) for (let k = 1; k < WL * 0.8; k++) ecoPut(ax + wd[0] * k / 64, ay + wd[1] * k / 64, EM.WING, 0);
  if (!insect && WL >= 5) for (let k = 2; k < WL * 0.8; k += 2) { const t = ecoDir(dirs[phase] + 2); ecoPut(ax + wd[0] * k / 64 + t[0] / 64, ay + wd[1] * k / 64 + t[1] / 64, EM.WING, 0); }
  ecoAntennae(r, head, p, false);
  ecoClaw(r, head, p);
  ecoEyesSide(r, head, p);
  ecoMouth(r, head, p);
}
function ecoPaletteInsect(g) { return g.fur < g.scales + g.shell; }

function ecoDrawWorm(r, p, head) {
  const S = r.S, g = r.g, G = r.G;
  const burrow = g.locomotion === ECO_LOCO.BURROW;
  const r0 = Math.max(2.2, S * (0.16 + g.girth * 0.08 / 255));
  const room = S - 2.5 - (burrow ? S * 0.12 : 0) - (r.claw ? S * 0.15 : 0);
  // 体节数受空间限制：小个子少几节，而不是把节压扁
  const m = Math.max(3, Math.min(3 + g.segments + (burrow ? 1 : 0), Math.floor((room - 2 * r0) / (r0 * 1.05)) + 1));
  let sp = Math.min(r0 * 1.3, (room - 2 * r0) / (m - 1));
  const ph = p.ph | 0, moving = p.ph !== undefined;
  const segs = [];
  let x = 1 + r0 * 0.7;
  for (let i = 0; i < m; i++) {
    const k = i === 0 ? 0.62 : i === 1 ? 0.82 : i === m - 1 ? 0.96 : 1;
    const rad = Math.max(0.8, r0 * k);
    const lift = moving ? Math.max(0, -ECO_WAVE[(i + ph) & 3]) : 0;
    segs.push({x, y: G - rad + 0.5 - lift + (p.bob && i === m - 1 ? 0 : 0), rx: rad, ry: rad});
    x += sp * (moving ? (ECO_WAVE[(i + ph + 1) & 3] ? 0.9 : 1.1) : 1);
  }
  const h = segs[m - 1];
  head.x = h.x; head.y = h.y + (p.dip || 0); head.rx = h.rx; head.ry = h.ry;
  ecoAntennae(r, head, p, true);
  ecoSail(r, (segs[1].x + segs[m - 2].x) / 2, G - 2 * r0 + 0.5, (segs[m - 2].x - segs[1].x) * 0.45 + 1);
  for (let i = 0; i < m; i++) { const s = segs[i]; ecoEllipse(s.x, s.y + (i === m - 1 ? p.dip || 0 : 0), s.rx, s.ry, 64, 0, EM.BODY, r.shiny ? 1 : 0, 0, i + 1); }
  ecoSurface(r, true);
  ecoSpikes(r, segs[1].x, segs[m - 2].x);
  if (burrow && S >= 12) {   // 钻头一样的吻（小个子不画，免得糊成一团）
    const sx = h.x + h.rx * 0.9, sl = S * 0.12 + 0.5;
    ecoEllipse(sx + sl * 0.4, head.y + 0.3, sl * 0.75, Math.max(0.7, h.ry * 0.55), 64, 0, EM.SHELL, 1, 0, 0);
  }
  ecoAntennae(r, head, p, false);
  ecoClaw(r, head, p);
  ecoEyesSide(r, head, p);
  ecoMouth(r, head, p);
}

function ecoDrawHopper(r, p, head) {
  const S = r.S, g = r.g, G = r.G;
  const hop = p.hop || 0;
  const rx = S * 0.27, ry = S * (0.2 + g.girth * 0.07 / 255);
  const cx = S * 0.44 + r.tailLen * 0.3, cy = G - ry - S * 0.08 + (p.bob || 0) + hop;
  ecoBy = (p.bob || 0) + hop;
  const ax = ecoDir(15);
  head.x = cx + rx * 0.72; head.y = cy - ry * 0.62 + (p.dip || 0); head.rx = ry * 0.78; head.ry = ry * 0.72;
  // 后腿（远侧）
  const tx = cx - rx * 0.3, ty = cy + ry * 0.35;
  const air = hop <= -2;
  ecoLine(tx - 1, ty, tx - (air ? 3 : 1), air ? ty + 3 : G, EM.LIMBFAR, 0, 1);
  ecoAntennae(r, head, p, true);
  ecoDrawTail(r, {x: cx - rx * 0.85, y: cy + ry * 0.2}, r.tailLen, ry, p, 2);
  ecoEllipse(cx, cy, rx, ry, ax[0], ax[1], EM.BODY, r.shiny ? 1 : 0, 0, 1);
  ecoEllipse(head.x, head.y, head.rx, head.ry, 64, 0, EM.BODY, r.shiny ? 1 : 0, 0, 2);
  ecoSurface(r, true);
  ecoSpikes(r, cx - rx * 0.6, cx + rx * 0.2);
  // 大腿 + 脚掌
  const thd = ecoDir(air ? 1 : 14);
  ecoEllipse(tx, ty, rx * 0.55, ry * 0.42, thd[0], thd[1], EM.LIMB, 0, 0, 0);
  if (air) ecoLine(tx - rx * 0.4, ty + 1, tx - rx * 0.4 - 2, ty + 3, EM.LIMB, 1, 1);
  else { ecoLine(tx - rx * 0.45, ty + ry * 0.3, tx - rx * 0.45, G, EM.LIMB, 1, 1); ecoLine(tx - rx * 0.45, G, tx + rx * 0.35, G, EM.LIMB, 1, 1); }
  // 前腿
  if (r.pairs >= 2 || g.legs >= 1) ecoLine(cx + rx * 0.5, cy + ry * 0.5, cx + rx * 0.6 + (air ? 1 : 0), air ? cy + ry + 1 : G, EM.LIMB, 1, 1);
  ecoAntennae(r, head, p, false);
  ecoClaw(r, head, p);
  ecoEyesSide(r, head, p);
  ecoMouth(r, head, p);
}

function ecoDrawDome(r, p, head) {
  const S = r.S, g = r.g, G = r.G;
  const fly = g.locomotion === ECO_LOCO.FLY;
  const legH = r.pairs ? Math.max(1, Math.round(S * 0.12)) : 0;
  const rad = Math.max(2.2, Math.min(S * (0.24 + g.girth * 0.08 / 255), (G - legH - r.spikeH - 1) / 2));
  const cx = S / 2, cy = (fly ? S * 0.55 + (p.wing === 2 ? -1 : 0) : G - legH - rad + 0.5) + (p.bob || 0) + (p.hop || 0);
  ecoBy = Math.round(cy - (fly ? S * 0.55 : G - legH - rad + 0.5));
  head.x = cx; head.y = cy; head.rx = rad; head.ry = rad;
  if (fly) {
    const WL = Math.min(cy - 0.5, rad * 1.5, S * (0.28 + g.wings * 0.12 / 255)), ph = p.wing | 0;
    const dirsR = [13, 14, 0, 2], d = ecoDir(dirsR[ph]);
    for (const s of [1, -1]) ecoEllipse(cx + s * (rad * 0.6 + d[0] * WL * 0.5 / 64), cy - rad * 0.3 + d[1] * WL * 0.5 / 64, WL * 0.55, WL * 0.24, d[0] * s, d[1], EM.WING, 2, 1, 0);
  }
  // 腿：左右对称地向外撑开
  if (r.pairs && !fly) {
    for (let i = 0; i < r.pairs; i++) {
      const moving = p.ph !== undefined;
      for (const s of [1, -1]) {
        const ph = ((p.ph | 0) + i + (s > 0 ? 0 : 2)) & 3;
        const hx = cx + s * rad * (0.2 + 0.5 * i / Math.max(1, r.pairs - 1)), hy = cy + rad * 0.5;
        const fx = cx + s * (rad * 0.55 + 1 + i * 1.2) + (moving ? ECO_STEP[ph] : 0), fy = G - (moving ? ECO_LIFT[ph] : 0);
        ecoLeg(hx, hy, Math.max(1, Math.min(S - 2, fx)), fy, i & 1 ? EM.LIMBFAR : EM.LIMB, i & 1 ? 0 : 1, 1, s);
      }
    }
  }
  ecoEllipse(cx, cy, rad, rad * 0.92, 64, 0, EM.BODY, 1, 0, 1);
  ecoSurface(r, false);
  // 放射状尖刺
  if (r.spikeN) for (let k = 0; k < r.spikeN + 1; k++) {
    const d = ecoDir(9 + Math.round(6 * k / r.spikeN));
    for (let j = 0; j < r.spikeH; j++) ecoPut(cx + d[0] * (rad + 0.6 + j) / 64, cy + d[1] * (rad + 0.6 + j) / 64, EM.SPIKE, j === r.spikeH - 1 ? 2 : 1);
  }
  if (r.antLen) for (const s of [1, -1]) ecoLine(cx + s * rad * 0.3, cy - rad * 0.85, cx + s * (rad * 0.3 + r.antLen * 0.5 + (p.ant ? 1 : 0)), cy - rad * 0.85 - r.antLen, EM.LIMB, 0, 1);
  ecoEyesFront(r, cx, cy - rad * 0.3 + (p.dip || 0), p);
  // 嘴在正下方
  const my = Math.round(cy + rad * 0.45 + (p.dip || 0));
  ecoPut(cx - 0.5, my, EM.MOUTH, 0); if (p.mouth) { ecoPut(cx + 0.5, my, EM.MOUTH, 1); ecoPut(cx - 0.5, my + 1, EM.MOUTH, 1); }
}

/* =====================================================================
 * 动画表：每组 2..4 帧的姿势
 * ===================================================================== */
function ecoPoses(r) {
  const plan = r.plan;
  const idle = [{}, {bob: 1}, {bob: 1, ant: 1}, {blink: 1}];
  let move;
  if (plan === 'flyer' || (plan === 'dome' && r.g.locomotion === ECO_LOCO.FLY)) move = [{wing: 0}, {wing: 1}, {wing: 2}, {wing: 3}];
  else if (plan === 'fish') move = [{tail: -1, ph: 0}, {tail: 0, ph: 1}, {tail: 1, ph: 2}, {tail: 0, ph: 3}];
  else if (plan === 'hopper') move = [{bob: 1}, {hop: -2}, {hop: -3}, {bob: 1}];
  else if (plan === 'jelly') move = [{ph: 0}, {ph: 1}, {ph: 2}, {ph: 3}];
  else move = [{ph: 0}, {ph: 1, bob: 1}, {ph: 2}, {ph: 3, bob: 1}];
  if (plan === 'flyer' || plan === 'dome' && r.g.locomotion === ECO_LOCO.FLY) for (let k = 0; k < 4; k++) idle[k].wing = [0, 1, 2, 1][k];
  if (plan === 'fish') for (let k = 0; k < 4; k++) idle[k].tail = [0, 0, 1, 0][k];
  if (plan === 'jelly') for (let k = 0; k < 4; k++) idle[k].ph = k;
  const eat = [{dip: 1, mouth: 1}, {dip: 2}, {dip: 1, mouth: 1}];
  if (plan === 'flyer') for (const e of eat) e.wing = 1;
  return {idle, move, eat};
}

/* 把材质缓冲合成成调色板下标 */
function ecoCompose(S, deadOff) {
  const n = S * S, out = new Uint8Array(n);
  for (let i = 0; i < n; i++) { const m = ecoMat[i]; if (m) out[i] = m * 4 + ecoTone[i] + deadOff; }
  return out;
}

/* 死亡：受击（X 眼）→ 翻倒（上下翻转，贴地）→ 褪色 → 消散 */
function ecoDeathFrames(r) {
  const S = r.S;
  ecoDrawFrame(r, {dead: 1, mouth: 1});
  const hit = ecoCompose(S, 0);
  let top = S, bot = -1;
  for (let i = 0; i < S * S; i++) if (hit[i]) { const y = (i / S) | 0; if (y < top) top = y; if (y > bot) bot = y; }
  const flip = (src, off, fade) => {
    const out = new Uint8Array(S * S);
    const shift = (S - 1) - bot;   // 翻转后贴到底边
    for (let y = top; y <= bot; y++) {
      const ny = top + bot - y + shift;
      if (ny < 0 || ny >= S) continue;
      for (let x = 0; x < S; x++) {
        const v = src[y * S + x]; if (!v) continue;
        if (fade && ((x + ny) & 1) && (v >> 2) !== EM.OUTLINE) continue;
        out[ny * S + x] = v + off;
      }
    }
    return out;
  };
  return [hit, flip(hit, 0, false), flip(hit, ECO_DEAD_OFFSET, false), flip(hit, ECO_DEAD_OFFSET, true)];
}

/* =====================================================================
 * 对外接口
 * ===================================================================== */
const ecoCache = new Map();
export const ECO_CACHE_MAX = 4096;
export const ecoCacheStats = {hits: 0, misses: 0};

/* 基因组 → 造型（有缓存）：
 *   {key, w, h, plan, palette: Uint32Array(128), anims: {idle, move, eat, death: Uint8Array[]}, fps,
 *    foot: {x, y}（脚底中点，实体坐标对齐用）, color: {h, s, l}} */
export function ecoPhenotype(genome) {
  const key = ecoGenomeKey(genome);
  const hit = ecoCache.get(key);
  if (hit) { ecoCacheStats.hits++; return hit; }
  ecoCacheStats.misses++;
  const ph = ecoBuildPhenotype(genome, key);
  if (ecoCache.size >= ECO_CACHE_MAX) ecoCache.delete(ecoCache.keys().next().value);
  ecoCache.set(key, ph);
  return ph;
}
export function ecoPhenotypeClearCache() { ecoCache.clear(); ecoCacheStats.hits = ecoCacheStats.misses = 0; }

export function ecoBuildPhenotype(genome, key) {
  const r = ecoRig(genome);
  const P = ecoPalette(genome);
  const poses = ecoPoses(r);
  const anims = {};
  for (const name of ['idle', 'move', 'eat']) anims[name] = poses[name].map(p => { ecoDrawFrame(r, p); return ecoCompose(r.S, 0); });
  anims.death = ecoDeathFrames(r);
  return {
    key: key || ecoGenomeKey(genome), w: r.S, h: r.S, plan: r.plan, palette: P.pal, anims, fps: ECO_ANIM_FPS,
    foot: {x: r.S >> 1, y: r.S - 2}, color: P.base, glowHue: P.glowH,
  };
}

/* 下标 → RGBA 字节（Uint8ClampedArray，可直接 new ImageData） */
export function ecoFrameRGBA(ph, frame) {
  const n = ph.w * ph.h, out = new Uint8ClampedArray(n * 4), pal = ph.palette;
  for (let i = 0; i < n; i++) {
    const v = frame[i]; if (!v) continue;
    const c = pal[v];
    out[i * 4] = c & 255; out[i * 4 + 1] = (c >>> 8) & 255; out[i * 4 + 2] = (c >>> 16) & 255; out[i * 4 + 3] = c >>> 24;
  }
  return out;
}

/* 造型差异 0..1：两只生物的待机第 0 帧，脚底对齐放进 20×20，在两者像素的并集上比颜色和有无 */
export function ecoSpriteDistance(a, b) {
  const fa = a.anims.idle[0], fb = b.anims.idle[0];
  let sum = 0, cnt = 0;
  for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) {
    const va = ecoSample(a, fa, x, y), vb = ecoSample(b, fb, x, y);
    if (!va && !vb) continue;
    cnt++;
    if (!va || !vb) { sum += 1; continue; }
    const ca = a.palette[va], cb = b.palette[vb];
    const d = Math.abs((ca & 255) - (cb & 255)) + Math.abs(((ca >>> 8) & 255) - ((cb >>> 8) & 255)) + Math.abs(((ca >>> 16) & 255) - ((cb >>> 16) & 255));
    sum += d / 765;
  }
  return cnt ? sum / cnt : 0;
}
function ecoSample(ph, f, x, y) {
  const sx = x - 10 + (ph.w >> 1), sy = y - 20 + ph.h;
  return sx < 0 || sy < 0 || sx >= ph.w || sy >= ph.h ? 0 : f[sy * ph.w + sx];
}

/* 造型指纹：一组基因组的全部调色板和动画帧的 32 位哈希。Node 测试和画廊页各算一遍，用来确认跨环境逐位一致 */
export function ecoPhenotypeFingerprint(genomes) {
  let h = 0x811c9dc5;
  const mix = v => { h ^= v & 255; h = Math.imul(h, 0x01000193); };
  for (const g of genomes) {
    const ph = ecoBuildPhenotype(g);
    for (let i = 0; i < ph.palette.length; i++) { const c = ph.palette[i]; mix(c); mix(c >>> 8); mix(c >>> 16); mix(c >>> 24); }
    for (const a of ECO_ANIMS) for (const f of ph.anims[a]) { mix(f.length); for (let i = 0; i < f.length; i++) mix(f[i]); }
  }
  return h >>> 0;
}
