// C5 生态生物：基因组、取舍约束、程序化造型、命名的 Node 用例（node:test，tools/test.mjs 自动发现）
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import {
  ECO_GENES, ECO_LIMITS, ECO_LOCO, ECO_DIET, ECO_ARCHETYPES, ecoRng, ecoRandomGenome, ecoMutate, ecoCrossover, ecoConstrain,
  ecoNormalize, ecoTraits, ecoGenomeKey, ecoGenomeFromKey, ecoGenomeDistance,
} from '../../src/modes/eco/genome.js';
import {
  ECO_MAT, ECO_ANIMS, ecoPhenotype, ecoBuildPhenotype, ecoPhenotypeClearCache, ecoCacheStats, ecoSpriteDistance,
  ecoPhenotypeFingerprint, ecoBaseColor,
} from '../../src/modes/eco/phenotype.js';
import { ecoSpeciesName } from '../../src/modes/eco/naming.js';

const many = (n, seed, f = g => g) => { const r = ecoRng(seed); return Array.from({length: n}, () => f(ecoRandomGenome(r))); };
const matCount = (ph, mat, anim = 'idle', k = 0) => { let c = 0; for (const v of ph.anims[anim][k]) if (v && (v >> 2) === mat) c++; return c; };
const base = () => ecoNormalize({});

test('生态：基因、造型、命名模块不用随机数、时钟和超越函数', () => {
  for (const f of ['genome.js', 'phenotype.js', 'naming.js']) {
    const code = readFileSync(new URL('../../src/modes/eco/' + f, import.meta.url), 'utf8').replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(code, /\b(Math\.(?:random|sin|cos|tan|asin|acos|atan2?|exp|pow|log\w*|sinh|cosh|tanh|hypot)|Date|performance|crypto)\b/, f);
  }
});

test('生态：基因组可 JSON 序列化，键能往返，缺省值补齐、越界夹回', () => {
  for (const g of many(200, 11)) {
    assert.deepEqual(JSON.parse(JSON.stringify(g)), g);
    assert.deepEqual(ecoGenomeFromKey(ecoGenomeKey(g)), g);
    assert.deepEqual(ecoNormalize(g), g, '合法基因组规范化后不变');
    for (const d of ECO_GENES) assert.ok(Number.isInteger(g[d.key]) && g[d.key] >= 0 && g[d.key] <= (d.kind === 'cat' ? d.count - 1 : 255), d.key);
  }
  const g = ecoNormalize({size: 999, legs: -3, glow: 12.6, unknown: 5});
  assert.equal(g.size, 255); assert.equal(g.legs, 0); assert.equal(g.glow, 13); assert.equal(g.unknown, undefined);
  assert.equal(Object.keys(g).length, ECO_GENES.length);
});

test('生态：同一个种子 / 亲本 / 随机数状态得到同样的结果', () => {
  assert.deepEqual(many(50, 7), many(50, 7));
  const [a, b] = many(2, 3);
  assert.deepEqual(ecoMutate(a, ecoRng(5)), ecoMutate(a, ecoRng(5)));
  assert.deepEqual(ecoCrossover(a, b, ecoRng(9)), ecoCrossover(a, b, ecoRng(9)));
  assert.notDeepEqual(many(5, 7), many(5, 8));
  for (const A of ECO_ARCHETYPES) assert.ok(ecoRandomGenome(ecoRng(1), {archetype: A.id}));
  assert.throws(() => ecoRandomGenome(ecoRng(1), {archetype: 'mars'}), RangeError);
});

test('生态：随机、变异、交叉的结果都满足硬约束', () => {
  const L = ECO_LIMITS, rng = ecoRng(77);
  let pool = many(300, 21);
  const check = g => {
    assert.ok(g.shell + g.spikes + g.scales + g.fur <= L.defenseBudget, '防护预算');
    assert.ok(g.lifespan + g.fecundity <= L.lifeBudget, '寿命繁殖预算');
    if (g.locomotion === ECO_LOCO.FLY) { assert.ok(g.wings >= L.flyMinWings && g.size <= L.flyMaxSize && g.shell <= L.flyMaxShell); }
    else assert.ok(g.wings <= L.groundMaxWings, '不会飞的只有残翅');
    if (g.locomotion === ECO_LOCO.SWIM) assert.ok(g.fins >= L.swimMinFins && g.water >= L.swimMinWater);
    if (g.locomotion === ECO_LOCO.BURROW) assert.ok(g.girth <= L.burrowMaxGirth && g.spikes <= L.burrowMaxSpikes);
    assert.deepEqual(ecoConstrain({...g}), g, '约束是幂等的');
  };
  for (let gen = 0; gen < 30; gen++) {
    pool.forEach(check);
    pool = pool.map((g, i) => i & 1 ? ecoMutate(g, rng, {strength: 250, macro: 40}) : ecoCrossover(g, pool[rng.int(pool.length)], rng));
  }
  // 极端输入也会被拉回来
  check(ecoNormalize({locomotion: ECO_LOCO.FLY, size: 255, shell: 255, spikes: 255, scales: 255, fur: 255, lifespan: 255, fecundity: 255}));
});

test('生态：变异幅度可控，交叉的后代基因来自双亲', () => {
  const [a, b] = many(2, 31);
  assert.deepEqual(ecoMutate(a, ecoRng(1), {rate: 0}), a, '变异率 0 不改基因');
  const rng = ecoRng(2);
  let near = 0, far = 0;
  for (let k = 0; k < 200; k++) { near += ecoGenomeDistance(a, ecoMutate(a, rng)); const [x, y] = many(2, 100 + k); far += ecoGenomeDistance(x, y); }
  assert.ok(near * 3 < far, `变异后代应该比随机两个体接近得多（${near / 200} vs ${far / 200}）`);
  for (let k = 0; k < 200; k++) {
    const c = ecoCrossover(a, b, rng);
    for (const d of ECO_GENES) {
      if (['wings', 'size', 'shell', 'fins', 'water', 'girth', 'spikes', 'legs', 'segments', 'lifespan', 'fecundity', 'scales', 'fur'].includes(d.key)) continue;   // 可能被约束改写
      const lo = Math.min(a[d.key], b[d.key]), hi = Math.max(a[d.key], b[d.key]);
      if (d.kind === 'cat') assert.ok(c[d.key] === a[d.key] || c[d.key] === b[d.key], d.key);
      else assert.ok(c[d.key] >= lo && c[d.key] <= hi, d.key);
    }
  }
});

/* ---------- 性状取舍 ---------- */
function vary(key, values, patch = {}) { return values.map(v => ecoTraits(ecoConstrain({...base(), ...patch, [key]: v}))); }
function rising(xs) { for (let i = 1; i < xs.length; i++) if (xs[i] < xs[i - 1]) return false; return xs[xs.length - 1] > xs[0]; }
function falling(xs) { return rising(xs.map(x => -x)); }
const V = [0, 60, 120, 180, 240];

test('生态：取舍——甲壳厚就慢、要多吃；体型大就要多吃', () => {
  const sh = vary('shell', V, {spikes: 0, scales: 0, fur: 0});
  assert.ok(rising(sh.map(t => t.armor)) && falling(sh.map(t => t.speed)) && rising(sh.map(t => t.foodNeed)));
  const sz = vary('size', V);
  assert.ok(rising(sz.map(t => t.mass)) && rising(sz.map(t => t.foodNeed)) && falling(sz.map(t => t.speed)));
  assert.ok(rising(sz.map(t => t.breedInterval)), '大个子繁殖间隔更长');
  const gi = vary('girth', V);
  assert.ok(rising(gi.map(t => t.mass)) && falling(gi.map(t => t.speed)));
});

test('生态：取舍——耐热就怕冷，温幅宽要多吃，毛发耐冷不耐热', () => {
  const th = vary('thermal', V);
  assert.ok(rising(th.map(t => t.tempMin)) && rising(th.map(t => t.tempMax)), '适温整体平移：耐热的同时就怕冷');
  const wd = vary('thermalWidth', V);
  assert.ok(rising(wd.map(t => t.tempMax - t.tempMin)) && rising(wd.map(t => t.foodNeed)));
  const fu = vary('fur', V, {shell: 0, spikes: 0, scales: 0});
  assert.ok(falling(fu.map(t => t.tempMin)) && falling(fu.map(t => t.tempMax)));
  // 不存在同时耐 100°C 和 -20°C 的
  for (const g of many(3000, 41)) { const t = ecoTraits(g); assert.ok(!(t.tempMax >= 100 && t.tempMin <= -20), JSON.stringify(t)); }
});

test('生态：取舍——耐酸、发光、代谢都有代价', () => {
  assert.ok(rising(vary('acid', V).map(t => t.foodNeed)));
  const gl = vary('glow', V);
  assert.ok(rising(gl.map(t => t.visibility)) && rising(gl.map(t => t.foodNeed)), '发光更显眼也更费');
  const me = vary('metabolism', V);
  assert.ok(rising(me.map(t => t.speed === undefined ? 0 : t.foodNeed)) && falling(me.map(t => t.lifespanSteps)) && falling(me.map(t => t.breedInterval)));
  const wa = vary('water', [0, 100, 180, 200, 240]);
  assert.deepEqual(wa.map(t => t.gills), [false, false, true, true, true]);
  assert.deepEqual(wa.map(t => t.lungs), [true, true, true, true, false], '完全水生的离不开水');
});

test('生态：没有全面最优——单项都能练到很高，但八项不能同时过半', () => {
  // 八项收益都归一到 0..100：速度、护甲、省食、温幅、耐酸、寿命、一窝数、攻击
  const benefits = g => {
    const t = ecoTraits(g);
    return [t.speed, t.armor, 100 - t.foodNeed, Math.min(100, (t.tempMax - t.tempMin) * 100 / 90), t.acidResist,
      t.lifespanSteps * 100 / 84000, t.litter * 25, t.attack];
  };
  const climb = (score, seed, starts, steps) => {
    const rng = ecoRng(seed);
    let best = -1;
    for (const start of many(starts, seed + 1)) {
      let g = start, s = score(g);
      for (let k = 0; k < steps; k++) {
        const c = ecoMutate(g, rng, {rate: 60, strength: 150, macro: 20});
        const cs = score(c);
        if (cs >= s) { g = c; s = cs; }
      }
      best = Math.max(best, s);
    }
    return best;
  };
  const names = ['速度', '护甲', '省食', '温幅', '耐酸', '寿命', '一窝数', '攻击'];
  for (let i = 0; i < 8; i++) {
    const top = climb(g => benefits(g)[i], 50 + i, 3, 600);
    assert.ok(top >= 70, `单项「${names[i]}」应该能练到 70 以上，实际 ${top}`);
  }
  const allRound = climb(g => Math.min(...benefits(g)), 4242, 8, 1500);
  assert.ok(allRound <= 50, `八项同时最多过半，实际找到最差一项也有 ${allRound} 的个体`);
});

/* ---------- 造型 ---------- */
test('生态造型：尺寸、四组动画、帧数和描边', () => {
  for (const g of many(300, 51)) {
    const ph = ecoPhenotype(g);
    assert.ok(ph.w >= 8 && ph.w <= 20 && ph.h === ph.w, `尺寸 ${ph.w}`);
    for (const a of ECO_ANIMS) {
      const fr = ph.anims[a];
      assert.ok(fr.length >= 2 && fr.length <= 4, a + ' 帧数');
      for (const f of fr) { assert.equal(f.length, ph.w * ph.h); assert.ok(f.some(v => v), a + ' 不能是空帧'); }
    }
    assert.ok(matCount(ph, ECO_MAT.OUTLINE) > 4, '有描边');
    // 描边外面没有其他颜色：最外一圈只能是空或描边
    const f = ph.anims.idle[0], S = ph.w;
    for (let i = 0; i < S; i++) for (const v of [f[i], f[(S - 1) * S + i], f[i * S], f[i * S + S - 1]]) assert.ok(!v || (v >> 2) === ECO_MAT.OUTLINE, '边缘只能是描边');
    // 移动动画真的在动
    const mv = ph.anims.move;
    assert.ok(mv.some((x, i) => i && x.some((v, k) => v !== mv[0][k])), '移动动画各帧不能完全相同');
    // 死亡最后一帧是褪色调色板
    assert.ok(ph.anims.death[3].some(v => v >= 64));
  }
});

test('生态造型：确定性——同一基因组逐位相同；指纹固定（浏览器画廊显示同一个数）', () => {
  const g = many(1, 61)[0];
  const a = ecoBuildPhenotype(g), b = ecoBuildPhenotype({...g});
  assert.deepEqual(a.palette, b.palette);
  for (const k of ECO_ANIMS) assert.deepEqual(a.anims[k], b.anims[k]);
  assert.equal(ecoPhenotypeFingerprint(many(64, 2026)).toString(16), 'b5028653');
  // 命名也固定
  const names = many(64, 2026, g => { const n = ecoSpeciesName(g); return n.zh + '|' + n.latin; }).join('\n');
  assert.equal(createHash('sha256').update(names).digest('hex').slice(0, 16), '69be43327a44ab84');
});

test('生态造型：外观反映性状', () => {
  const gs = many(1500, 71);
  const red = h => h < 40 || h >= 330, blue = h => h >= 170 && h < 250;
  const share = (list, pred) => list.filter(g => pred(ecoBaseColor(g).h)).length / Math.max(1, list.length);
  const hot = gs.filter(g => g.thermal >= 225), wet = gs.filter(g => g.water >= 220 && g.thermal < 170);
  assert.ok(share(hot, red) >= 0.7, `耐热的偏红：${share(hot, red)}`);
  assert.ok(share(wet, blue) >= 0.6, `水生的偏蓝：${share(wet, blue)}`);
  for (const g of gs.slice(0, 400)) {
    const ph = ecoPhenotype(g);
    if (g.locomotion === ECO_LOCO.FLY) assert.ok(matCount(ph, ECO_MAT.WING) > 0, '会飞的有翅膀');
    if (g.locomotion === ECO_LOCO.SWIM) assert.ok(matCount(ph, ECO_MAT.FIN) > 0, '水生的有鳍');
    if (g.glow >= 140) assert.ok(ph.anims.idle.some((_, k) => matCount(ph, ECO_MAT.GLOW, 'idle', k) > 0), '发光的有光点');
  }
  // 夜行的眼睛更大（同一个基因组只改夜行基因）
  let bigger = 0, n = 0;
  for (const g of gs.slice(0, 200)) {
    if (g.eyePos === 2 || g.glow >= 140) continue;
    const day = ecoBuildPhenotype({...g, nocturnal: 0}), night = ecoBuildPhenotype({...g, nocturnal: 255});
    const eye = ph => matCount(ph, ECO_MAT.EYEW) + matCount(ph, ECO_MAT.PUPIL) + matCount(ph, ECO_MAT.GLOW);
    n++; if (eye(night) >= eye(day)) bigger++;
  }
  assert.ok(bigger / n >= 0.95, `夜行眼睛不小于昼行：${bigger}/${n}`);
  // 甲壳厚的有甲壳像素
  for (const g of gs.slice(0, 200)) if (g.shell >= 150) assert.ok(matCount(ecoBuildPhenotype(g), ECO_MAT.SHELL) + matCount(ecoBuildPhenotype(g), ECO_MAT.GLOW) > 0, '厚甲看得见');
});

test('生态造型：多样性——随机两个物种的造型差异足够大', () => {
  const phs = many(300, 81, g => ecoPhenotype(g));
  const rng = ecoRng(82);
  let sum = 0, cnt = 0;
  for (let k = 0; k < 2000; k++) { const a = rng.int(300), b = rng.int(300); if (a === b) continue; sum += ecoSpriteDistance(phs[a], phs[b]); cnt++; }
  const mean = sum / cnt;
  assert.ok(mean >= 0.5, `平均造型差异 ${mean.toFixed(3)}`);
  assert.equal(ecoSpriteDistance(phs[0], phs[0]), 0);
  const plans = new Set(phs.map(p => p.plan));
  assert.ok(plans.size >= 7, '七种体型方案都会出现');
});

test('生态造型：性能——1000 个物种全部动画帧 < 200ms，并且有缓存', () => {
  many(300, 90, g => ecoBuildPhenotype(g));   // 热身 JIT
  let best = Infinity;
  for (let rep = 0; rep < 3; rep++) {
    ecoPhenotypeClearCache();
    const gs = many(1000, 91 + rep);
    const t0 = performance.now();
    for (const g of gs) ecoPhenotype(g);
    best = Math.min(best, performance.now() - t0);
  }
  assert.ok(best < 200, `1000 个物种用了 ${best.toFixed(1)} ms`);
  const gs = many(1000, 93);
  const t0 = performance.now();
  for (const g of gs) assert.equal(ecoPhenotype(g), ecoPhenotype({...g}));
  assert.ok(performance.now() - t0 < 50, '缓存命中应该很快');
  assert.ok(ecoCacheStats.hits >= 1000);
});

/* ---------- 命名 ---------- */
test('生态命名：格式、确定性、和性状对得上', () => {
  const gs = many(400, 101);
  const zh = new Set();
  for (const g of gs) {
    const n = ecoSpeciesName(g);
    assert.match(n.zh, /^[一-鿿]{3,6}$/);
    assert.match(n.latin, /^[A-Z][a-z]+ [a-z]+$/);
    assert.deepEqual(ecoSpeciesName({...g}), n);
    zh.add(n.zh);
    if (g.locomotion === ECO_LOCO.SWIM && g.symmetry !== 1) assert.match(n.parts.cls, /^[鱼鳗螈]$/);
    if (g.locomotion === ECO_LOCO.FLY && g.symmetry !== 1) assert.match(n.parts.cls, /^[蛾蜓蝠]$/);
    if (g.thermal >= 250 && g.water < 200) assert.equal(n.parts.habitat, '熔');
  }
  assert.ok(zh.size >= gs.length * 0.75, `中文名重复太多：${zh.size}/${gs.length}`);
  // 典型例子
  const lava = ecoNormalize({thermal: 255, shell: 240, spikes: 0, scales: 0, fur: 0, water: 10, legs: 2, tail: 160, diet: ECO_DIET.MINERAL, locomotion: ECO_LOCO.CRAWL, hue: 128});
  const n1 = ecoSpeciesName(lava);
  assert.equal(n1.parts.feature, '甲'); assert.equal(n1.parts.habitat, '熔'); assert.equal(n1.parts.cls, '蜥');
  const fish = ecoNormalize({locomotion: ECO_LOCO.SWIM, water: 255, thermal: 100, fins: 255, symmetry: 0, segments: 0, legs: 0, shell: 0, spikes: 0, scales: 0, fur: 0, hue: 128});
  const n2 = ecoSpeciesName(fish);
  assert.equal(n2.parts.feature, '鳍'); assert.equal(n2.parts.cls, '鱼'); assert.match(n2.parts.color, /^[蓝青碧靛霜]$/);
});
