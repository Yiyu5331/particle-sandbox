'use strict';
/* =====================================================================
 * 生态模式：基因组（C5 参考实现，X7 接手扩展遗传算法）
 *
 * 基因组是一个普通对象 {键: 整数}，能直接 JSON 序列化，存进实体的 data。
 * 每个基因要么是 0..255 的数值基因（num），要么是 0..count-1 的分类基因（cat）。
 * 规格、取舍表、外观映射见 docs/ECO.md。
 *
 * 确定性：这里只用整数运算和 ecoRng（xorshift32），不用 Math.random / 时钟 / 超越函数。
 * 构建会把所有模块拼进同一个作用域，所以顶层名字一律以 eco 开头。
 * ===================================================================== */

export const ECO_GENOME_VERSION = 1;

/* 基因表：顺序固定（交叉、哈希、距离都按这个顺序）。新增基因只能追加在末尾，并给出 def（缺省值），
 * 旧存档读进来时 ecoNormalize 会补上缺省值。
 *   group：连锁群，交叉时同一群的基因一起遗传（让后代的造型不至于东拼西凑）
 *   step：数值基因每次变异的典型幅度 */
export const ECO_GENES = [
  // 体型
  {key:'size',       label:'体型',     group:'body',  kind:'num', def:110, step:22},
  {key:'segments',   label:'体节数',   group:'body',  kind:'cat', def:1, count:5, options:['1节','2节','3节','4节','5节']},
  {key:'symmetry',   label:'对称方式', group:'body',  kind:'cat', def:0, count:3, options:['两侧对称','辐射对称','偏侧（单侧大螯）']},
  {key:'girth',      label:'胖瘦',     group:'body',  kind:'num', def:128, step:24},
  // 移动方式
  {key:'locomotion', label:'移动方式', group:'move',  kind:'cat', def:0, count:5, options:['爬行','游泳','飞行','钻地','跳跃']},
  // 附肢
  {key:'legs',       label:'腿',       group:'limb',  kind:'cat', def:2, count:5, options:['无腿','2条','4条','6条','8条']},
  {key:'fins',       label:'鳍',       group:'limb',  kind:'num', def:0, step:30},
  {key:'wings',      label:'翅膀',     group:'limb',  kind:'num', def:0, step:30},
  {key:'antennae',   label:'触角',     group:'limb',  kind:'num', def:60, step:30},
  {key:'tail',       label:'尾巴',     group:'limb',  kind:'num', def:90, step:28},
  // 防护
  {key:'shell',      label:'甲壳',     group:'armor', kind:'num', def:40, step:26},
  {key:'spikes',     label:'尖刺',     group:'armor', kind:'num', def:20, step:26},
  {key:'scales',     label:'鳞片',     group:'armor', kind:'num', def:40, step:26},
  {key:'fur',        label:'毛发',     group:'armor', kind:'num', def:40, step:26},
  // 耐受性（数值都映射到沙盘的物理量，见 ecoTraits）
  {key:'thermal',    label:'适温',     group:'toler', kind:'num', def:100, step:18},
  {key:'thermalWidth', label:'温幅',   group:'toler', kind:'num', def:90, step:20},
  {key:'acid',       label:'耐酸',     group:'toler', kind:'num', def:20, step:22},
  {key:'water',      label:'需水',     group:'toler', kind:'num', def:100, step:22},
  // 食性
  {key:'diet',       label:'食性',     group:'diet',  kind:'cat', def:0, count:4, options:['吃植物','吃其他生物','吃腐烂物','吃矿物']},
  // 代谢与生命
  {key:'metabolism', label:'代谢',     group:'life',  kind:'num', def:128, step:22},
  {key:'lifespan',   label:'寿命',     group:'life',  kind:'num', def:140, step:22},
  {key:'fecundity',  label:'繁殖率',   group:'life',  kind:'num', def:140, step:22},
  {key:'nocturnal',  label:'夜行',     group:'life',  kind:'num', def:60, step:30},
  // 外观
  {key:'hue',        label:'主色偏移', group:'look',  kind:'num', def:128, step:20},
  {key:'hue2',       label:'副色',     group:'look',  kind:'num', def:64, step:28},
  {key:'pattern',    label:'花纹',     group:'look',  kind:'cat', def:0, count:4, options:['无','条纹','斑点','渐变']},
  {key:'patternScale', label:'花纹尺度', group:'look', kind:'num', def:128, step:30},
  {key:'glow',       label:'发光',     group:'look',  kind:'num', def:0, step:30},
  {key:'eyes',       label:'眼睛数',   group:'eye',   kind:'cat', def:0, count:4, options:['1对','2对','3对','4对']},
  {key:'eyePos',     label:'眼睛位置', group:'eye',   kind:'cat', def:0, count:3, options:['头前','头顶','眼柄']},
];
export const ECO_GENE_INDEX = Object.fromEntries(ECO_GENES.map((g, i) => [g.key, i]));
export const ECO_LOCO = {CRAWL:0, SWIM:1, FLY:2, BURROW:3, HOP:4};
export const ECO_DIET = {PLANT:0, PREY:1, DETRITUS:2, MINERAL:3};

/* 硬约束（预算）：任何随机、变异、交叉的结果都过一遍 ecoConstrain，保证不出现全面最优或说不通的组合 */
export const ECO_LIMITS = {
  defenseBudget: 420,   // 甲壳 + 尖刺 + 鳞片 + 毛发
  lifeBudget: 340,      // 寿命 + 繁殖率（长寿就少生，多生就短命）
  flyMaxSize: 150, flyMaxShell: 90, flyMinWings: 128,
  swimMinFins: 100, swimMinWater: 150,
  burrowMaxWings: 40, burrowMaxGirth: 170, burrowMaxSpikes: 110,
  groundMaxWings: 100,  // 不会飞的只能有残翅
};

/* ---------- 随机数：xorshift32（和引擎同一种算法，独立的状态） ---------- */
export function ecoRng(seed) {
  let s = (seed >>> 0) || 0x9e3779b9;
  const r = {
    next() { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s; },
    int(n) { return n <= 1 ? 0 : r.next() % n; },          // 0..n-1
    chance(p256) { return (r.next() & 255) < p256; },        // 概率 = p256/256
    state() { return s; },
  };
  return r;
}

/* 32 位整数哈希（字符串或整数序列） */
export function ecoHash32(values) {
  let h = 0x811c9dc5;
  for (let i = 0; i < values.length; i++) {
    let v = typeof values === 'string' ? values.charCodeAt(i) : values[i] | 0;
    h ^= v & 255; h = Math.imul(h, 0x01000193);
    h ^= (v >>> 8) & 255; h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12;
  return h >>> 0;
}

function ecoClamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function ecoGeneMax(g) { return g.kind === 'cat' ? g.count - 1 : 255; }

/* 补齐缺省值、取整、夹到合法范围、再过一遍约束。读旧存档、接收外部基因组时用 */
export function ecoNormalize(obj) {
  const g = {};
  for (const d of ECO_GENES) {
    const v = obj && Number.isFinite(obj[d.key]) ? Math.round(obj[d.key]) : d.def;
    g[d.key] = ecoClamp(v, 0, ecoGeneMax(d));
  }
  return ecoConstrain(g);
}

/* 硬约束：就地修改并返回 g。顺序固定（确定性） */
export function ecoConstrain(g) {
  const L = ECO_LIMITS;
  // 移动方式要有对应的器官，器官也限制体型和防护
  if (g.locomotion === ECO_LOCO.FLY) {
    g.wings = Math.max(g.wings, L.flyMinWings);
    g.size = Math.min(g.size, L.flyMaxSize);
    g.shell = Math.min(g.shell, L.flyMaxShell);
    if (g.legs > 3) g.legs = 3;
  } else g.wings = Math.min(g.wings, L.groundMaxWings);
  if (g.locomotion === ECO_LOCO.SWIM) {
    g.fins = Math.max(g.fins, L.swimMinFins);
    g.water = Math.max(g.water, L.swimMinWater);
  }
  if (g.locomotion === ECO_LOCO.BURROW) {
    g.wings = Math.min(g.wings, L.burrowMaxWings);
    g.girth = Math.min(g.girth, L.burrowMaxGirth);
    g.spikes = Math.min(g.spikes, L.burrowMaxSpikes);
  }
  if (g.locomotion === ECO_LOCO.HOP && g.legs < 1) g.legs = 1;
  if (g.locomotion === ECO_LOCO.CRAWL && g.legs === 0 && g.segments < 2) g.segments = 2; // 无腿爬行 = 蠕动，至少 3 节
  // 防护预算：超出部分按比例削减（整数，保持相对大小）
  const def = g.shell + g.spikes + g.scales + g.fur;
  if (def > L.defenseBudget) {
    for (const k of ['shell', 'spikes', 'scales', 'fur']) g[k] = (g[k] * L.defenseBudget / def) | 0;
  }
  // 寿命 / 繁殖预算
  const life = g.lifespan + g.fecundity;
  if (life > L.lifeBudget) {
    g.lifespan = (g.lifespan * L.lifeBudget / life) | 0;
    g.fecundity = (g.fecundity * L.lifeBudget / life) | 0;
  }
  return g;
}

/* ---------- 随机生成：先抽一个栖息地原型，再在原型附近取值，让随机物种本身就说得通 ---------- */
// 范围 [lo, hi]；loco/diet 是各选项的权重；armor 是偏好的防护（同时提高它的取值）
export const ECO_ARCHETYPES = [
  {id:'temperate', label:'温带草地', thermal:[90,140], water:[60,150], acid:[0,50],   night:40,  glow:20,  loco:[5,1,3,1,3], diet:[6,2,2,0], armor:'scales'},
  {id:'desert',    label:'沙漠',     thermal:[140,195], water:[0,55],   acid:[0,60],   night:110, glow:10,  loco:[5,0,1,3,3], diet:[3,3,2,1], armor:'shell'},
  {id:'volcanic',  label:'火山',     thermal:[200,255], water:[0,60],   acid:[30,140], night:40,  glow:70,  loco:[5,0,1,2,1], diet:[1,2,1,5], armor:'shell'},
  {id:'glacial',   label:'冰原',     thermal:[0,55],    water:[50,170], acid:[0,40],   night:70,  glow:30,  loco:[5,1,1,2,2], diet:[2,4,2,0], armor:'fur'},
  {id:'river',     label:'溪流湖泊', thermal:[70,140],  water:[175,255],acid:[0,60],   night:60,  glow:40,  loco:[2,7,1,0,1], diet:[3,3,2,0], armor:'scales'},
  {id:'acidmarsh', label:'酸沼',     thermal:[100,170], water:[120,220],acid:[150,255],night:80,  glow:110, loco:[4,3,2,1,2], diet:[2,2,4,1], armor:'spikes'},
  {id:'cave',      label:'洞穴',     thermal:[60,130],  water:[60,170], acid:[0,90],   night:230, glow:160, loco:[4,1,2,3,1], diet:[1,3,3,3], armor:'shell'},
  {id:'canopy',    label:'林冠',     thermal:[110,160], water:[90,170], acid:[0,40],   night:90,  glow:40,  loco:[2,0,6,0,3], diet:[5,3,1,0], armor:'fur'},
];

function ecoPickWeighted(rng, weights) {
  let sum = 0; for (const w of weights) sum += w;
  let r = rng.int(sum);
  for (let i = 0; i < weights.length; i++) { r -= weights[i]; if (r < 0) return i; }
  return weights.length - 1;
}
function ecoRange(rng, lo, hi) { return lo + rng.int(hi - lo + 1); }

/* rng：ecoRng 对象或整数种子；opts.archetype 指定原型 id */
export function ecoRandomGenome(rng, opts = {}) {
  if (typeof rng === 'number') rng = ecoRng(rng);
  const A = opts.archetype ? ECO_ARCHETYPES.find(a => a.id === opts.archetype) : ECO_ARCHETYPES[rng.int(ECO_ARCHETYPES.length)];
  if (!A) throw new RangeError('未知的原型：' + opts.archetype);
  const g = {};
  // 先全部均匀随机（固定顺序），再按原型覆盖
  for (const d of ECO_GENES) g[d.key] = rng.int(ecoGeneMax(d) + 1);
  g.locomotion = ecoPickWeighted(rng, A.loco);
  g.diet = ecoPickWeighted(rng, A.diet);
  g.thermal = ecoRange(rng, A.thermal[0], A.thermal[1]);
  g.water = ecoRange(rng, A.water[0], A.water[1]);
  g.acid = ecoRange(rng, A.acid[0], A.acid[1]);
  g.nocturnal = ecoClamp(A.night + rng.int(81) - 40, 0, 255);
  g.glow = rng.chance(A.glow) ? 120 + rng.int(136) : rng.int(70);
  // 体型取两个均匀数的平均（三角分布）：极小、极大的少一些
  g.size = (rng.int(256) + rng.int(256)) >> 1;
  // 器官、体节和移动方式相互配合
  g.segments = ecoPickWeighted(rng, [3, 4, 3, 2, 1]);
  g.legs = ecoPickWeighted(rng, [1, 3, 4, 3, 2]);
  g.symmetry = ecoPickWeighted(rng, [14, 2, 2]);
  g.fins = rng.chance(50) ? 90 + rng.int(166) : rng.int(60);
  g.wings = rng.int(70);
  g.eyes = ecoPickWeighted(rng, [9, 4, 2, 1]);
  g.eyePos = ecoPickWeighted(rng, [7, 3, 2]);
  if (g.locomotion === ECO_LOCO.SWIM) { g.legs = rng.chance(170) ? 0 : 2; g.fins = 130 + rng.int(126); }
  if (g.locomotion === ECO_LOCO.FLY) { g.wings = 140 + rng.int(116); g.legs = rng.int(4); g.size = rng.int(150); g.segments = ecoPickWeighted(rng, [3, 4, 3, 1, 0]); }
  if (g.locomotion === ECO_LOCO.BURROW) { g.segments = 2 + rng.int(3); g.legs = rng.chance(140) ? 0 : 1 + rng.int(2); g.girth = rng.int(140); }
  if (g.locomotion === ECO_LOCO.HOP) { g.legs = 1 + rng.int(2); g.segments = rng.int(3); }
  // 原型偏好的防护
  const def = ['shell', 'spikes', 'scales', 'fur'];
  for (const k of def) g[k] = rng.int(110);
  g[A.armor] = 120 + rng.int(136);
  if (rng.chance(70)) g[def[rng.int(4)]] = 100 + rng.int(156);
  // 生命史：r 策略或 K 策略
  if (rng.chance(128)) { g.lifespan = 40 + rng.int(110); g.fecundity = 150 + rng.int(106); }
  else { g.lifespan = 150 + rng.int(106); g.fecundity = 40 + rng.int(110); }
  return ecoConstrain(g);
}

/* ---------- 变异 ---------- */
// 近似正态的整数扰动：三个均匀数之和，均值 0，典型幅度约 step
function ecoJitter(rng, step) {
  const s = step | 0;
  return rng.int(s + 1) + rng.int(s + 1) + rng.int(s + 1) - ((3 * s) >> 1);
}

/* opts.rate：每个基因变异的概率（0..256，缺省 20 ≈ 8%）；opts.strength：幅度倍率百分比（缺省 100）；
 * opts.macro：大突变概率（0..256，缺省 6）：某个分类基因跳到任意值，或数值基因重抽 */
export function ecoMutate(genome, rng, opts = {}) {
  if (typeof rng === 'number') rng = ecoRng(rng);
  const rate = opts.rate ?? 20, strength = opts.strength ?? 100, macro = opts.macro ?? 6;
  const g = {...genome};
  for (const d of ECO_GENES) {
    if (!rng.chance(rate)) continue;
    if (d.kind === 'cat') {
      // 分类基因：多数时候挪到相邻选项，偶尔跳到任意选项
      if (rng.chance(macro * 8)) g[d.key] = rng.int(d.count);
      else g[d.key] = ecoClamp(g[d.key] + (rng.chance(128) ? 1 : -1), 0, d.count - 1);
    } else if (rng.chance(macro)) g[d.key] = rng.int(256);
    else g[d.key] = ecoClamp(g[d.key] + ((ecoJitter(rng, d.step) * strength / 100) | 0), 0, 255);
  }
  return ecoConstrain(g);
}

/* ---------- 交叉：按连锁群整组遗传，数值基因偶尔取两亲的中间值 ---------- */
export function ecoCrossover(a, b, rng, opts = {}) {
  if (typeof rng === 'number') rng = ecoRng(rng);
  const blend = opts.blend ?? 48;
  const pick = {};
  const g = {};
  for (const d of ECO_GENES) {
    if (!(d.group in pick)) pick[d.group] = rng.chance(128);
    const from = pick[d.group] ? a : b;
    if (d.kind === 'num' && rng.chance(blend)) g[d.key] = (a[d.key] + b[d.key] + (rng.int(2))) >> 1;
    else g[d.key] = from[d.key];
  }
  return ecoConstrain(g);
}

/* ---------- 标识 ---------- */
export function ecoGenomeArray(g) { return ECO_GENES.map(d => g[d.key] | 0); }
export function ecoGenomeKey(g) { return ecoGenomeArray(g).map(v => v.toString(16).padStart(2, '0')).join(''); }
export function ecoGenomeFromKey(key) {
  const g = {};
  ECO_GENES.forEach((d, i) => { g[d.key] = parseInt(key.slice(i * 2, i * 2 + 2), 16) || 0; });
  return ecoNormalize(g);
}
export function ecoGenomeHash(g) { return ecoHash32(ecoGenomeArray(g)); }

/* 遗传距离 0..1000：数值基因按差值，分类基因不同算满分；外观基因权重低（只换颜色不算新物种） */
export function ecoGenomeDistance(a, b) {
  let sum = 0, wsum = 0;
  for (const d of ECO_GENES) {
    const w = d.group === 'look' ? 1 : 3;
    const diff = d.kind === 'cat' ? (a[d.key] === b[d.key] ? 0 : 255) : Math.abs(a[d.key] - b[d.key]);
    sum += diff * w; wsum += 255 * w;
  }
  return (sum * 1000 / wsum) | 0;
}

/* =====================================================================
 * 派生属性：基因 → 玩法数值（X10 的实体逻辑读这些，不直接读基因）
 * 全部是整数；温度单位是 °C（和引擎 getField('temp') 相同），其余多数是 0..100 的相对值。
 * ===================================================================== */
const ECO_LOCO_SPEED = [40, 62, 82, 22, 58];   // 爬行 游泳 飞行 钻地 跳跃 的基础速度
const ECO_LEG_COUNT = [0, 2, 4, 6, 8];

export function ecoTraits(g) {
  const legs = ECO_LEG_COUNT[g.legs];
  // 体型：质量 6..100
  const mass = (((10 + g.size * 90 / 255) * (160 + g.girth * 96 / 255)) / 256) | 0;
  // 防护
  const armor = ((g.shell * 60 + g.scales * 24 + g.spikes * 16) / 255) | 0;
  const thorns = (g.spikes * 100 / 255) | 0;               // 被咬时反伤
  // 速度：基础 × (1 - 负重)，负重来自甲壳、尖刺、胖、体型
  const burden = g.shell * 120 / 255 + g.spikes * 30 / 255 + g.scales * 24 / 255 + g.girth * 40 / 255 + mass * 30 / 100 + (g.symmetry === 2 ? 18 : 0);
  let organ = 0;
  if (g.locomotion === ECO_LOCO.FLY) organ = (g.wings - 128) * 30 / 127;
  else if (g.locomotion === ECO_LOCO.SWIM) organ = (g.fins - 100) * 12 / 155 + g.tail * 6 / 255;
  else if (g.locomotion === ECO_LOCO.CRAWL) organ = legs === 0 ? -10 : legs * 3 - (legs > 6 ? 4 : 0);
  else if (g.locomotion === ECO_LOCO.HOP) organ = g.tail * 8 / 255;
  // 代谢慢的动作也慢（50% 代谢 → 0.75 倍速度，150% → 1.25 倍）
  const metab = 50 + g.metabolism * 100 / 255;               // 50..150 %
  const speed = ecoClamp(((ECO_LOCO_SPEED[g.locomotion] * (256 - burden) / 256 + organ) * (50 + metab / 2) / 100) | 0, 1, 100);
  // 耐受：适温中心 -30..100 °C，半幅 8..36 °C；毛发让它更耐冷但更怕热，甲壳略隔热
  const center = -30 + ((g.thermal * 130 / 255) | 0);
  const half = 8 + ((g.thermalWidth * 28 / 255) | 0);
  const tempMin = center - half - ((g.fur * 14 / 255) | 0);
  const tempMax = center + half - ((g.fur * 10 / 255) | 0) + ((g.shell * 6 / 255) | 0);
  const acidResist = (g.acid * 100 / 255) | 0;               // 接触酸液时每步掉血的减免百分比
  const waterNeed = (g.water * 100 / 255) | 0;               // 0 = 几乎不用喝水，100 = 离开水就渴
  const gills = g.water >= 170;                               // 能在水里呼吸
  const lungs = g.water <= 220;                               // 能在空气里呼吸（170..220 两栖）
  // 维持开销：防护、宽温幅、耐酸、发光、繁殖都要吃饭养着；这部分是「材料成本」，不随代谢打折
  const upkeep = (g.shell * 6 + g.spikes * 3 + g.scales * 3 + g.fur * 3 + g.thermalWidth * 5 + g.acid * 5 + g.glow * 2 + g.fecundity * 4) * 3.5 / 255;
  const foodNeed = ecoClamp((mass * 0.6 * metab / 100 + upkeep) | 0, 1, 100);
  // 寿命（模拟步）：代谢越快越短命
  const lifespanSteps = ((6000 + g.lifespan * 36000 / 255) * 100 / metab) | 0;
  // 繁殖：一窝 1..4 个，间隔随繁殖率缩短，大个子间隔更长
  const litter = 1 + ((g.fecundity * 4 / 256) | 0);
  const breedInterval = ((2400 + (255 - g.fecundity) * 30 + mass * 40) * 100 / metab) | 0;
  // 攻击：体型、尖刺、偏侧大螯；不是捕食者的攻击只用于自卫
  const claw = g.symmetry === 2 ? 25 : 0;
  const attack = ecoClamp(((mass * 0.5 + g.spikes * 15 / 255 + claw) * (g.diet === ECO_DIET.PREY ? 100 : 50) / 100 * (60 + metab * 0.4) / 100) | 0, 0, 100);
  // 感知与活动时间
  const nocturnal = g.nocturnal >= 128;
  const eyesN = (g.eyes + 1) * 2;
  const vision = ecoClamp(20 + eyesN * 6 + (nocturnal ? 15 : 0) + (g.eyePos === 2 ? 10 : 0), 0, 100);
  const visibility = ecoClamp((mass * 0.5 + g.glow * 40 / 255 + (g.pattern === 0 ? 0 : 8)) | 0, 0, 100);
  return {
    mass, armor, thorns, speed, attack, vision, visibility,
    tempMin, tempMax, acidResist, waterNeed, gills, lungs,
    foodNeed, lifespanSteps, litter, breedInterval,
    locomotion: g.locomotion, diet: g.diet, legs, nocturnal,
    glows: g.glow >= 140, burrows: g.locomotion === ECO_LOCO.BURROW, flies: g.locomotion === ECO_LOCO.FLY,
  };
}
