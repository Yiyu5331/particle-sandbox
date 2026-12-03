'use strict';
import { ECO_DIET, ECO_LOCO, ecoGenomeHash } from './genome.js';
import { ecoBaseColor, ecoPlanOf } from './phenotype.js';
/* =====================================================================
 * 生态模式：物种命名
 * 中文名 = 色 + 特征 + 生境 + 类（例：赤甲沙蜥、蓝鳍溪虫），四个字分别来自外观颜色、最显眼的器官或防护、
 * 耐受性 / 食性决定的生境、体型方案。学名 = 属名（生境词根 + 类群词根）+ 种加词（颜色词根 + 特征词尾）。
 * 名字只由基因决定：基因相近的个体名字相同（同一个物种），差别大到改变了主色、主特征或体型才改名。
 * ===================================================================== */

// 颜色：按主色的色相 / 亮度 / 饱和度选字，学名用拉丁颜色词根
function ecoColorWord(c) {
  const {h, s, l} = c;
  if (s < 22) return l >= 66 ? ['白', 'albo'] : l <= 30 ? ['墨', 'nigro'] : ['灰', 'cinereo'];
  if (l <= 26) return h >= 330 || h < 30 ? ['绛', 'atro'] : h >= 220 && h < 300 ? ['玄', 'melano'] : ['乌', 'fusco'];
  if (h >= 345 || h < 12) return l < 38 ? ['赭', 'rufo'] : ['赤', 'rubro'];
  if (h < 28) return s < 45 ? ['褐', 'brunneo'] : ['丹', 'cinnabaro'];
  if (h < 45) return s < 45 ? ['沙', 'arenaceo'] : ['橙', 'aurantio'];
  if (h < 64) return ['金', 'aureo'];
  if (h < 90) return ['黄', 'flavo'];
  if (h < 140) return l >= 55 ? ['翠', 'prasino'] : ['绿', 'viridi'];
  if (h < 175) return ['碧', 'smaragdo'];
  if (h < 200) return ['青', 'cyano'];
  if (h < 238) return l >= 66 ? ['霜', 'glauco'] : ['蓝', 'caeruleo'];
  if (h < 262) return ['靛', 'indigo'];
  if (h < 300) return ['紫', 'purpureo'];
  return ['绯', 'roseo'];
}

// 特征：取最显眼的一项（数值减阈值后比大小），没有突出的就看花纹 / 发光 / 眼睛
function ecoFeatureWord(g) {
  const cand = [
    [g.shell - 120, '甲', 'crustat'],
    [g.spikes - 110, '棘', 'spinos'],
    [g.scales - 150, '鳞', 'squamos'],
    [g.fur - 120, '绒', 'villos'],
    [g.locomotion === ECO_LOCO.FLY ? g.wings - 100 : -1, g.fur > g.scales + g.shell ? '膜' : '翅', g.fur > g.scales + g.shell ? 'membranace' : 'alat'],
    [g.fins - 130, g.locomotion === ECO_LOCO.SWIM ? '鳍' : '帆', g.locomotion === ECO_LOCO.SWIM ? 'pinnat' : 'velat'],
    [g.symmetry === 2 ? 90 : -1, '螯', 'chelat'],
    [g.antennae - 170, '须', 'cornut'],
    [g.tail - 180, '尾', 'caudat'],
    [g.glow - 140, '萤', 'lucid'],
    [g.eyes >= 2 ? 40 + g.eyes * 10 : -1, g.eyes >= 3 ? '八目' : '六目', 'oculat'],
  ];
  let best = null;
  for (const c of cand) if (c[0] > 0 && (!best || c[0] > best[0])) best = c;
  if (best) return [best[1], best[2]];
  if (g.pattern === 1) return ['纹', 'striat'];
  if (g.pattern === 2) return ['斑', 'maculat'];
  if (g.pattern === 3) return ['晕', 'nebulos'];
  return g.girth >= 180 ? ['丰', 'obes'] : g.girth <= 60 ? ['纤', 'gracil', 3] : ['背', 'dorsal', 3];
}

// 生境：耐受性优先（最极端的那项），其次是食性、活动时间
function ecoHabitatWord(g) {
  const cand = [
    [(g.thermal - 200) * 3, '熔', 'Pyro'],
    [Math.min(g.thermal, 200) - 150 - Math.max(0, g.water - 90), '沙', 'Psammo'],
    [60 - g.thermal, '霜', 'Cryo'],
    [g.water - 200, g.locomotion === ECO_LOCO.SWIM && g.water >= 235 ? '潭' : '溪', 'Hydro'],
    [g.acid - 160, '蚀', 'Oxy'],
    [g.diet === ECO_DIET.MINERAL ? 40 : -1, '岩', 'Litho'],
    [g.locomotion === ECO_LOCO.BURROW ? 35 : -1, '穴', 'Hypo'],
    [g.nocturnal - 190, '夜', 'Nycto'],
    [g.diet === ECO_DIET.DETRITUS ? 25 : -1, '腐', 'Sapro'],
    [g.locomotion === ECO_LOCO.FLY ? 20 : -1, '林', 'Dendro'],
    [g.diet === ECO_DIET.PLANT ? 10 : -1, '草', 'Phyto'],
  ];
  let best = null;
  for (const c of cand) if (c[0] > 0 && (!best || c[0] > best[0])) best = c;
  return best ? [best[1], best[2]] : ['原', 'Geo'];
}

// 类：体型方案 + 附肢
function ecoClassWord(g, plan) {
  const legs = [0, 2, 4, 6, 8][g.legs];
  switch (plan) {
    case 'fish': return g.segments >= 3 ? ['鳗', 'murex', 'f'] : g.legs ? ['螈', 'triton', 'm'] : ['鱼', 'ichthys', 'm'];
    case 'jelly': return ['母', 'medusa', 'f'];
    case 'flyer': return g.fur > g.scales + g.shell ? ['蝠', 'pteryx', 'f'] : g.segments >= 2 ? ['蜓', 'odonta', 'f'] : ['蛾', 'phalaena', 'f'];
    case 'worm': return g.locomotion === ECO_LOCO.BURROW ? ['蚓', 'scolex', 'm'] : ['蛞', 'limax', 'm'];
    case 'hopper': return g.tail >= 120 ? (g.fur >= 120 ? ['跳鼠', 'dipus', 'm'] : ['跳蜥', 'saltator', 'm']) : ['蛙', 'batrachus', 'm'];
    case 'dome': return g.locomotion === ECO_LOCO.FLY ? ['蜉', 'aeronus', 'm'] : legs >= 6 ? ['蛛', 'arachne', 'f'] : ['球', 'sphaera', 'f'];
  }
  if (g.symmetry === 2) return ['蟹', 'carcinus', 'm'];
  if (legs === 8) return ['蛛', 'arachne', 'f'];
  if (legs === 6) return g.shell >= 120 ? ['甲虫', 'scarabus', 'm'] : ['虫', 'insectum', 'n'];
  if (legs === 2) return ['鸟', 'ornis', 'f'];
  if (g.tail >= 100) return ['蜥', 'saurus', 'm'];
  return g.fur >= 120 ? ['兽', 'therium', 'n'] : g.shell >= 120 ? ['龟', 'chelys', 'f'] : ['蜴', 'lacerta', 'f'];
}

/* 名字里的「生境 + 类」两个字有时会读成一个现成的词或重复字，换个说法 */
function ecoTidy(parts) {
  if (parts[1] === parts[2]) parts[2] = '';
  return parts.join('');
}

/* genome → {zh, latin, parts: {color, feature, habitat, cls}, plan} */
export function ecoSpeciesName(g, plan) {
  if (!plan) plan = ecoPlanOf(g);
  const c = ecoColorWord(ecoBaseColor(g));
  const f = ecoFeatureWord(g), h = ecoHabitatWord(g), k = ecoClassWord(g, plan);
  // 「沙」既是颜色又是生境时，颜色换成近义字
  let cz = c[0];
  if (cz === h[0]) cz = cz === '沙' ? '黄' : cz === '霜' ? '白' : cz;
  const zh = ecoTidy([cz, f[0], h[0], k[0]]);
  // 学名：属名首字母大写，种加词按属的性别变词尾（a / us / um 的简化版）
  const genus = h[1] + k[1];
  const end = f[2] === 3 ? (k[2] === 'n' ? 'e' : 'is') : k[2] === 'f' ? 'a' : k[2] === 'n' ? 'um' : 'us';
  const epithet = c[1] + f[1] + end;
  return {zh, latin: genus + ' ' + epithet, parts: {color: cz, feature: f[0], habitat: h[0], cls: k[0]}, plan};
}

/* 同名不同种时（图鉴里撞名），在中文名后加「·甲型 / 乙型…」，按基因哈希决定，稳定 */
export const ECO_VARIANT_MARKS = ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛'];
export function ecoVariantMark(g) { return ECO_VARIANT_MARKS[ecoGenomeHash(g) & 7] + '型'; }
