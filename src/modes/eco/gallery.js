'use strict';
import { ECO_GENES, ecoConstrain, ecoCrossover, ecoMutate, ecoRandomGenome, ecoRng, ecoTraits } from './genome.js';
import { ECO_ANIMS, ecoFrameRGBA, ecoPhenotype, ecoPhenotypeClearCache, ecoPhenotypeFingerprint, ecoSpriteDistance } from './phenotype.js';
import { ecoSpeciesName } from './naming.js';
/* =====================================================================
 * 图鉴画廊（调试页面，?ecogallery=1）：200 个随机物种、变异演示、交叉演示、性状滑块、质量指标。
 * 只用于看造型和调规则，不进游戏流程；这里的 Math.random / performance.now 不影响任何世界。
 * ===================================================================== */

const ECO_GALLERY_CSS = `
body[data-page="ecogallery"] {overflow:auto;user-select:text;}
body[data-page="ecogallery"] :is(#app,#menu) {display:none;}
#ecogallery {max-width:1560px;margin:auto;padding:clamp(16px,3vw,40px);line-height:1.5;}
#ecogallery header {display:flex;align-items:baseline;justify-content:space-between;gap:16px;border-bottom:1px solid var(--line);padding-bottom:12px;flex-wrap:wrap;}
#ecogallery h1 {font-size:clamp(24px,3.4vw,40px);letter-spacing:-.03em;color:var(--text-strong);margin:0;}
#ecogallery h2 {font-size:18px;color:var(--text-strong);margin:28px 0 4px;}
#ecogallery .eg-note {color:var(--muted);margin:0 0 12px;}
#ecogallery .eg-bar {display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:8px 0 12px;}
#ecogallery button, #ecogallery select, #ecogallery input[type=number] {background:var(--panel);color:var(--text);border:1px solid var(--line-strong);border-radius:var(--radius-sm);padding:4px 10px;font:inherit;}
#ecogallery button:hover {border-color:var(--accent);}
.eg-grid {display:grid;grid-template-columns:repeat(auto-fill,minmax(112px,1fr));gap:6px;}
.eg-card {background:var(--panel);border:1px solid var(--line);border-radius:var(--radius-sm);padding:6px 4px 5px;text-align:center;cursor:pointer;min-width:0;}
.eg-card:hover, .eg-card.sel {border-color:var(--accent);}
.eg-card canvas {display:block;margin:0 auto 2px;image-rendering:pixelated;}
.eg-card b {display:block;color:var(--text-strong);font-weight:600;font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.eg-card i {display:block;color:var(--muted);font-size:10.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.eg-card small {display:block;color:var(--muted);font-size:10.5px;}
.eg-row {display:flex;gap:6px;flex-wrap:wrap;align-items:stretch;}
.eg-row .eg-card {width:120px;flex:none;}
.eg-row .eg-card.parent {border-color:var(--warn);}
.eg-arrow {align-self:center;color:var(--muted);font-size:20px;padding:0 4px;}
.eg-lab {display:grid;grid-template-columns:minmax(260px,360px) 1fr;gap:20px;align-items:start;}
.eg-stage {background:var(--panel);border:1px solid var(--line);border-radius:var(--radius);padding:12px;text-align:center;position:sticky;top:12px;}
.eg-stage canvas {image-rendering:pixelated;background:repeating-conic-gradient(#ffffff08 0 25%,transparent 0 50%) 0 0/16px 16px;border-radius:6px;}
.eg-stage .eg-anims {display:flex;justify-content:center;gap:10px;margin-top:8px;}
.eg-stage .eg-anims canvas {background:none;}
.eg-traits {text-align:left;font:11.5px/1.5 var(--font-mono);color:var(--muted);margin-top:8px;white-space:pre-wrap;}
.eg-sliders {display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:4px 18px;}
.eg-sliders label {display:grid;grid-template-columns:72px 1fr 34px;align-items:center;gap:6px;color:var(--text);}
.eg-sliders label span:last-child {font-family:var(--font-mono);color:var(--muted);text-align:right;}
.eg-sliders .eg-group {grid-column:1/-1;color:var(--muted);border-bottom:1px solid var(--line);margin-top:8px;font-size:11.5px;}
.eg-metrics {font:12px/1.6 var(--font-mono);white-space:pre-wrap;background:var(--panel);border:1px solid var(--line);border-radius:var(--radius-sm);padding:10px 12px;}
@media (max-width:760px) {.eg-lab {grid-template-columns:1fr;} .eg-stage {position:static;}}
`;

const ECO_GROUP_LABELS = {body:'体型', move:'移动', limb:'附肢', armor:'防护', toler:'耐受', diet:'食性', life:'代谢与生命', look:'外观', eye:'眼睛'};
const ECO_LOCO_LABELS = ['爬行', '游泳', '飞行', '钻地', '跳跃'];
const ECO_DIET_LABELS = ['植食', '猎食', '腐食', '矿食'];

/* 每个造型的每帧画成一张小画布（缓存），播放时按比例放大贴上去 */
const ecoFrameCanvas = new Map();
function ecoFrames(ph, anim) {
  const k = ph.key + anim;
  let list = ecoFrameCanvas.get(k);
  if (list) return list;
  list = ph.anims[anim].map(f => {
    const c = document.createElement('canvas'); c.width = ph.w; c.height = ph.h;
    c.getContext('2d').putImageData(new ImageData(ecoFrameRGBA(ph, f), ph.w, ph.h), 0, 0);
    return c;
  });
  ecoFrameCanvas.set(k, list);
  return list;
}

/* 播放器：所有在页面上的画布登记在这里，一个 rAF 循环推进 */
const ecoPlayers = new Set();
function ecoPlayer(canvas, ph, anim, scale, box) {
  const p = {canvas, ph, anim, scale, box: box || 22, last: -1};
  canvas.width = canvas.height = p.box * scale;
  ecoPlayers.add(p);
  return p;
}
function ecoTick(now) {
  for (const p of ecoPlayers) {
    if (!p.canvas.isConnected) { ecoPlayers.delete(p); continue; }
    const frames = ecoFrames(p.ph, p.anim);
    const fps = p.ph.fps[p.anim];
    const idx = p.anim === 'death' ? Math.min(frames.length - 1, Math.floor(now * fps / 1000) % (frames.length + 4)) : Math.floor(now * fps / 1000) % frames.length;
    if (idx === p.last) continue;
    p.last = idx;
    const g = p.canvas.getContext('2d');
    g.imageSmoothingEnabled = false;
    g.clearRect(0, 0, p.canvas.width, p.canvas.height);
    // 脚底对齐：放在方框底部居中
    const ox = ((p.box - p.ph.w) >> 1) * p.scale, oy = (p.box - 1 - p.ph.h) * p.scale;
    g.drawImage(frames[idx], ox, oy, p.ph.w * p.scale, p.ph.h * p.scale);
  }
  requestAnimationFrame(ecoTick);
}

function ecoCard(g, opts = {}) {
  const ph = ecoPhenotype(g), nm = ecoSpeciesName(g, ph.plan), t = ecoTraits(g);
  const el = document.createElement('div');
  el.className = 'eg-card' + (opts.cls ? ' ' + opts.cls : '');
  const cv = document.createElement('canvas');
  ecoPlayer(cv, ph, opts.anim || 'idle', opts.scale || 4);
  cv.style.width = cv.style.height = (22 * (opts.scale || 4)) + 'px';
  el.append(cv);
  el.insertAdjacentHTML('beforeend', `<b>${nm.zh}</b><i>${nm.latin}</i><small>${ECO_LOCO_LABELS[g.locomotion]}·${ECO_DIET_LABELS[g.diet]}·${t.tempMin}~${t.tempMax}°C</small>`);
  el.title = ecoTraitText(g);
  el.genome = g;
  return el;
}

function ecoTraitText(g) {
  const t = ecoTraits(g), nm = ecoSpeciesName(g);
  return [
    `${nm.zh}  ${nm.latin}`,
    `体型 ${t.mass}  速度 ${t.speed}  护甲 ${t.armor}  攻击 ${t.attack}`,
    `食量 ${t.foodNeed}  寿命 ${t.lifespanSteps} 步  一窝 ${t.litter}  间隔 ${t.breedInterval} 步`,
    `适温 ${t.tempMin}~${t.tempMax}°C  耐酸 ${t.acidResist}%  需水 ${t.waterNeed}  ${t.gills ? (t.lungs ? '两栖' : '鳃') : '肺'}`,
    `视力 ${t.vision}  显眼 ${t.visibility}  ${t.nocturnal ? '夜行' : '昼行'}${t.glows ? ' · 发光' : ''}`,
  ].join('\n');
}

export function openEcoGallery() {
  document.body.dataset.page = 'ecogallery'; document.title = '生物图鉴画廊 · 粒子沙盘';
  const st = document.createElement('style'); st.textContent = ECO_GALLERY_CSS; document.head.append(st);
  const root = document.createElement('main'); root.id = 'ecogallery';
  root.innerHTML = `<header><h1>生物图鉴画廊</h1><span class="eg-note">基因组 → 程序化像素造型（C5）。点任意卡片设为下面几个演示的亲本。</span></header>
    <h2>随机物种</h2><div class="eg-bar"><label>种子 <input type="number" data-seed value="1" min="0" step="1" style="width:90px"></label>
      <label>数量 <select data-count><option>50</option><option selected>200</option><option>400</option></select></label>
      <label>动画 <select data-anim>${ECO_ANIMS.map(a => `<option value="${a}">${{idle:'待机', move:'移动', eat:'进食', death:'死亡'}[a]}</option>`).join('')}</select></label>
      <button data-next>换一批</button></div>
    <div class="eg-grid" data-grid></div>
    <h2>变异演示</h2><p class="eg-note">亲本（黄框）和 8 个变异后代（每个基因 8% 概率变异，含小概率大突变）。</p>
    <div class="eg-bar"><button data-remut>重新变异</button><label>强度 <select data-strength><option value="60">弱</option><option value="100" selected>中</option><option value="200">强</option></select></label></div>
    <div class="eg-row" data-mut></div>
    <h2>交叉演示</h2><p class="eg-note">两个亲本（黄框）和 8 个后代：按连锁群整组遗传，数值基因偶尔取中间值。点卡片设亲本 A，按住 Shift 点设亲本 B。</p>
    <div class="eg-bar"><button data-recross>重新交叉</button></div>
    <div class="eg-row" data-cross></div>
    <h2>性状滑块</h2><p class="eg-note">拖动基因看外观实时变化。硬约束会把说不通的组合拉回来（比如选了飞行，翅膀至少 128、体型和甲壳有上限），滑块会跳到约束后的值。</p>
    <div class="eg-lab"><div class="eg-stage"><canvas data-big></canvas><div class="eg-anims" data-anims></div><div class="eg-traits" data-traits></div></div>
      <div class="eg-sliders" data-sliders></div></div>
    <h2>质量指标</h2><div class="eg-bar"><button data-measure>重新测量</button></div><div class="eg-metrics" data-metrics>测量中…</div>
    <h2>最相似的 10 对（撞脸检查）</h2><div class="eg-row" data-twins></div>`;
  document.body.append(root);
  const $ = s => root.querySelector(s);
  let species = [], parentA = null, parentB = null, lab = null;

  function fillGrid() {
    const seed = +$('[data-seed]').value >>> 0, n = +$('[data-count]').value, anim = $('[data-anim]').value;
    const rng = ecoRng(seed * 7919 + 1);
    species = Array.from({length: n}, () => ecoRandomGenome(rng));
    const grid = $('[data-grid]'); grid.replaceChildren();
    for (const g of species) grid.append(ecoCard(g, {anim, scale: 4}));
    if (!parentA) { parentA = species[0]; parentB = species[1]; setLab(species[0]); }
  }
  function fillMut() {
    const row = $('[data-mut]'); row.replaceChildren();
    row.append(ecoCard(parentA, {cls: 'parent'}));
    row.insertAdjacentHTML('beforeend', '<span class="eg-arrow">→</span>');
    const rng = ecoRng((Math.random() * 4294967296) >>> 0);
    for (let k = 0; k < 8; k++) row.append(ecoCard(ecoMutate(parentA, rng, {strength: +$('[data-strength]').value})));
  }
  function fillCross() {
    const row = $('[data-cross]'); row.replaceChildren();
    row.append(ecoCard(parentA, {cls: 'parent'}), ecoCard(parentB, {cls: 'parent'}));
    row.insertAdjacentHTML('beforeend', '<span class="eg-arrow">→</span>');
    const rng = ecoRng((Math.random() * 4294967296) >>> 0);
    for (let k = 0; k < 8; k++) row.append(ecoCard(ecoCrossover(parentA, parentB, rng)));
  }

  // 性状滑块
  const sliders = $('[data-sliders]');
  let group = '';
  for (const d of ECO_GENES) {
    if (d.group !== group) { group = d.group; sliders.insertAdjacentHTML('beforeend', `<div class="eg-group">${ECO_GROUP_LABELS[group]}</div>`); }
    const lb = document.createElement('label');
    if (d.kind === 'cat') lb.innerHTML = `<span>${d.label}</span><select data-gene="${d.key}">${d.options.map((o, i) => `<option value="${i}">${o}</option>`).join('')}</select><span></span>`;
    else lb.innerHTML = `<span>${d.label}</span><input type="range" min="0" max="255" data-gene="${d.key}"><span></span>`;
    sliders.append(lb);
  }
  function setLab(g) {
    lab = {...g};
    for (const el of sliders.querySelectorAll('[data-gene]')) { el.value = lab[el.dataset.gene]; el.nextElementSibling.textContent = el.tagName === 'INPUT' ? lab[el.dataset.gene] : ''; }
    const ph = ecoPhenotype(lab);
    const big = $('[data-big]');
    ecoPlayer(big, ph, 'move', 12); big.style.width = big.style.height = '264px';
    for (const p of ecoPlayers) if (p.canvas === big && p.ph !== ph) ecoPlayers.delete(p);
    const an = $('[data-anims]'); an.replaceChildren();
    for (const a of ECO_ANIMS) { const c = document.createElement('canvas'); ecoPlayer(c, ph, a, 3); c.style.width = c.style.height = '66px'; c.title = a; an.append(c); }
    $('[data-traits]').textContent = ecoTraitText(lab);
  }
  sliders.addEventListener('input', e => {
    const k = e.target.dataset.gene; if (!k) return;
    lab[k] = +e.target.value;
    setLab(ecoConstrain(lab));
  });

  root.addEventListener('click', e => {
    const card = e.target.closest('.eg-card'); if (!card || !card.genome) return;
    if (e.shiftKey) parentB = card.genome; else parentA = card.genome;
    root.querySelectorAll('.eg-card.sel').forEach(c => c.classList.remove('sel'));
    card.classList.add('sel');
    fillMut(); fillCross(); if (!e.shiftKey) setLab(card.genome);
  });
  $('[data-next]').onclick = () => { $('[data-seed]').value = (+$('[data-seed]').value + 1); fillGrid(); measure(); };
  $('[data-seed]').onchange = $('[data-count]').onchange = $('[data-anim]').onchange = () => { fillGrid(); measure(); };
  $('[data-remut]').onclick = fillMut;
  $('[data-strength]').onchange = fillMut;
  $('[data-recross]').onclick = fillCross;
  $('[data-measure]').onclick = measure;

  function measure() {
    const out = [];
    // 多样性：两两造型差异
    const phs = species.map(g => ecoPhenotype(g));
    const rng = ecoRng(12345);
    let sum = 0, cnt = 0;
    for (let k = 0; k < 2000; k++) { const a = rng.int(phs.length), b = rng.int(phs.length); if (a === b) continue; sum += ecoSpriteDistance(phs[a], phs[b]); cnt++; }
    const pairs = [];
    for (let a = 0; a < phs.length; a++) for (let b = a + 1; b < phs.length; b++) pairs.push([ecoSpriteDistance(phs[a], phs[b]), a, b]);
    pairs.sort((x, y) => x[0] - y[0]);
    const nn = phs.map((_, a) => { let m = 9; for (let b = 0; b < phs.length; b++) if (b !== a) m = Math.min(m, ecoSpriteDistance(phs[a], phs[b])); return m; });
    const plans = {}; for (const p of phs) plans[p.plan] = (plans[p.plan] || 0) + 1;
    const names = new Set(species.map(g => ecoSpeciesName(g).zh));
    out.push(`造型两两差异（随机 ${cnt} 对）：平均 ${(sum / cnt).toFixed(3)}`);
    out.push(`最近邻差异：平均 ${(nn.reduce((a, b) => a + b, 0) / nn.length).toFixed(3)}，最小 ${pairs[0][0].toFixed(3)}`);
    out.push(`体型方案：${Object.entries(plans).map(([k, v]) => k + ' ' + v).join('  ')}`);
    out.push(`中文名不重复：${names.size} / ${species.length}`);
    // 性能：1000 个新物种的全部动画帧
    ecoPhenotypeClearCache();
    const r2 = ecoRng(999), gs = Array.from({length: 1000}, () => ecoRandomGenome(r2));
    const t0 = performance.now();
    for (const g of gs) ecoPhenotype(g);
    const t1 = performance.now();
    for (const g of gs) ecoPhenotype(g);
    const t2 = performance.now();
    out.push(`生成 1000 个物种（每个 15 帧）：${(t1 - t0).toFixed(1)} ms；再取一遍（缓存）：${(t2 - t1).toFixed(2)} ms`);
    const fr = ecoRng(2026);
    out.push(`造型指纹（种子 2026 的 64 个物种，Node 测试里有同一个数）：${ecoPhenotypeFingerprint(Array.from({length: 64}, () => ecoRandomGenome(fr))).toString(16)}`);
    $('[data-metrics]').textContent = out.join('\n');
    const tw = $('[data-twins]'); tw.replaceChildren();
    for (const [d, a, b] of pairs.slice(0, 10)) {
      const box = document.createElement('div'); box.className = 'eg-row'; box.style.gap = '2px';
      box.append(ecoCard(species[a], {scale: 3}), ecoCard(species[b], {scale: 3}));
      box.title = '差异 ' + d.toFixed(3);
      tw.append(box);
    }
  }

  fillGrid(); fillMut(); fillCross();
  requestAnimationFrame(ecoTick);
  setTimeout(measure, 50);
  window.ecoGallery = {species: () => species, measure};
}
