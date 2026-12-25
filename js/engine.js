'use strict';
/* =====================================================
   戰鬥引擎：確定性（種子化）三階段古戰場推演 (TopWarlords)
   同一組輸入（兩副名將陣容 + 戰場 + 教條 + 種子）永遠得到相同結果

   【命名對照】本引擎沿用前作 TopClash（現代軍武）的內部識別碼，與存檔、天梯資料、
   all_warlords.json 相容，故不改名。閱讀與調整數值時請依下表對照：
     兵種 cat：air=⚡奔雷突騎　armor=🛡️重甲陷陣　air_defense=🏹神射強弩
               naval=⚔️先登奇兵　support=📜軍師奇謀
     能力值：ew=謀略值　stealth=隱匿　navHit/navMult=先登命中／傷害
             droneMult=奇謀火計傷害　landMult=陸戰主力傷害　adHit=神射命中
     戰場事件 mod：armorDmg=重甲傷害　navalDmg=先登傷害　artyDmg=攻城火砲傷害
             droneDmg=奇謀火計／忍軍傷害　airHit=突騎／神射命中修正　ewMult=謀略倍率
     陣法羈絆 id：cec=八陣神機網　mumt=奇正相生陣　asw_net=水陸伏波破暗陣
             iron_fist=步騎火砲合圍
     教條 id：舊值 electronic → deception、air_sup → strike（normDoc 自動轉換）
   修改數值後請執行 node test/test_engine_golden.js 檢視戰果變化。
   ===================================================== */
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const other = s => (s === 'A' ? 'B' : 'A');

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/* ---------- 古戰場環境（賽前公開，每場輪動，Meta 不會固化） ---------- */
const EVENTS = [
  { id: 'plain',  icon: '🌾', name: '開闊曠野', desc: '平野利於大軍衝殺：重甲與突騎火力 +20%，先登奇兵伏擊 −25%。', mod: { armorDmg: 1.2, navalDmg: 0.75 } },
  { id: 'strait', icon: '🏞️', name: '險峻峽谷', desc: '江河水網林地險阻：先登奇兵火力 +25%，中軍重甲火力 −15%；屬山岳地形，長蛇、四夷陣得地利。', mod: { navalDmg: 1.25, armorDmg: 0.85 } },
  { id: 'storm',  icon: '⛈', name: '暴雨雷暴', desc: '暴風驟雨視線昏暗：突騎與神射命中率 −15%，奇謀火計暗襲 −25%。', mod: { airHit: -0.15, droneDmg: 0.75 } },
  { id: 'urban',  icon: '🏯', name: '城下巷戰', desc: '城防隘口地狹：攻城火砲 −25%、重甲 −10%，忍軍死士奇襲 +30%。', mod: { artyDmg: 0.75, droneDmg: 1.3, armorDmg: 0.9 } },
  { id: 'em',     icon: '🌫', name: '大霧彌天', desc: '天地莫測：軍師謀略效果 ×1.6；全軍隱匿 +10。', mod: { ewMult: 1.6, stealthAdd: 10 } },
  { id: 'clear',  icon: '☀', name: '秋高氣爽', desc: '標準古戰場，天時地利無任何修正。', mod: {} }
];

/* ---------- 兵法戰術教條（賽前 3 選 1，源自《孫子兵法》與風林火山） ---------- */
const DOCTRINES = [
  { id: 'strike',    icon: '🌪️', name: '疾如風', desc: '奇襲破敵：階段一、二攻擊 +19%、階段三攻擊 +16%，但承受傷害 +3%。' },
  { id: 'defense',   icon: '⛰️', name: '不動如山', desc: '固守待援：承受傷害 −11%，神射攔截命中 +6%。' },
  { id: 'deception', icon: '🌑', name: '難知如陰', desc: '虛實奇謀：軍師謀略值 ×1.13；敵方全體命中率 −2.3%。' }
];
const DOC_FX = {
  strike:     { atkEarly: 1.19, atkLate: 1.16, taken: 1.03, adHit: 0,    ewMult: 1.0,  enemyPen: 0 },
  defense:    { atkEarly: 1,    atkLate: 1,    taken: 0.89, adHit: 0.06, ewMult: 1.0,  enemyPen: 0 },
  deception:  { atkEarly: 1,    atkLate: 1,    taken: 1,    adHit: 0,    ewMult: 1.13, enemyPen: 0.023 },
  electronic: { atkEarly: 1,    atkLate: 1,    taken: 1,    adHit: 0,    ewMult: 1.13, enemyPen: 0.023 },
  air_sup:    { atkEarly: 1.19, atkLate: 1.16, taken: 1.03, adHit: 0,    ewMult: 1.0,  enemyPen: 0 }
};

/* ---------- 武將戰術標記 (Role Flags) 判定輔助函式 ---------- */
function hasRoleFlag(u, flag) {
  if (!u) return false;
  if (Array.isArray(u.roleFlags) && u.roleFlags.includes(flag)) return true;
  if (u.raw && Array.isArray(u.raw.roleFlags) && u.raw.roleFlags.includes(flag)) return true;
  // 向後相容 UNIT_MAP 上的欄位
  if (typeof UNIT_MAP !== 'undefined' && UNIT_MAP[u.id]) {
    const d = UNIT_MAP[u.id];
    if (Array.isArray(d.roleFlags) && d.roleFlags.includes(flag)) return true;
  }
  return false;
}

function unitHasTrueAt(u, ammo) {
  return ((u.traits || []).includes('TRUE_AT') || hasRoleFlag(u, 'HEAVY_AP')) && ammo.canTrueAt;
}

function getAmmoProfile(u) {
  const bonus = hasRoleFlag(u, 'STAMINA_DEEP') ? 1 : 0;
  const s = u.shots || 0;
  if (s < 5 + bonus) {
    return { tier: 1, dmgMult: 1.00, hitMod: 0, canSat: true, canSwarm: true, canTrueAt: true };
  }
  if (s < 8 + bonus) {
    return { tier: 2, dmgMult: 0.82, hitMod: 0, canSat: false, canSwarm: true, canTrueAt: true };
  }
  return { tier: 3, dmgMult: 0.60, hitMod: -0.05, canSat: false, canSwarm: false, canTrueAt: hasRoleFlag(u, 'HEAVY_AP') };
}

function getCombatRoleSummary(unit) {
  return ({
    air: '突騎：衝擊側翼，提防神射攔截',
    armor: '重甲：正面護陣，提防破甲攻擊',
    air_defense: '神射：優先攔截突騎，失去掩護才近戰',
    naval: '先登：側翼突襲，依特性破陣',
    support: '軍師：後方號令，依專屬戰法支援'
  })[unit.cat] || '依武將特性與專屬戰法交戰';
}

function getCombatMatchup(attacker, target, phase, trueDamage = false, skillProc = false, armorPierce = 0) {
  if (trueDamage && armorPierce > 0) return `極致破甲：貫穿玄甲且增傷 +${Math.round(armorPierce * 20)}%`;
  if (trueDamage || armorPierce >= 1) return '破甲：本次忽略護甲';
  if (armorPierce > 0 && target.def > 0) return `破甲：護甲效果降低 ${Math.round(armorPierce * 100)}%`;
  if (attacker.cat === 'air_defense' && target.cat === 'air') return '神射攔截突騎';
  if (skillProc && attacker.skill?.phase === `P${phase}` && attacker.skill.effects?.bonusVs?.[target.cat]) return '專屬戰法兵種加成';
  if (attacker.cat === 'air' && target.cat === 'armor') return '突騎衝擊重甲';
  if (target.cat === 'armor' && target.def > 0) return '重甲承受護甲減傷';
  return '';
}

function canTriggerUnitSkill(unit, phase, round = 2) {
  if (!unit || !unit.skill) return false;
  const skillPhase = Number(String(unit.skill.phase || '').replace('P', ''));
  if (!unit.skillUsed) return skillPhase === phase && (phase !== 3 || round >= 2);
  return Boolean(unit.skillAwakenedReady && unit.cat !== 'support' && (unit.skillCount || 0) < 2 && phase >= skillPhase);
}

function getSkillAttackModifiers(attacker, target, phase, terrain = 'plain', round = 2) {
  const active = canTriggerUnitSkill(attacker, phase, round);
  const effects = active ? attacker.skill.effects : null;
  const missingHp = clamp(1 - attacker.hp / attacker.hpMax, 0, 1);
  const targetMissingHp = clamp(1 - target.hp / target.hpMax, 0, 1);
  const isHighCostMatchup = target.cost > attacker.cost || (attacker.cost >= 4 && target.cost >= 4);
  return {
    damage: active ? (effects ? (effects.damage || 1)
      + missingHp * (effects.missingHpDamage || 0)
      + targetMissingHp * (effects.woundedTargetDamage || 0)
      + (isHighCostMatchup ? effects.highCostDamage || 0 : 0)
      + (['mountain', 'forest'].includes(terrain) ? effects.terrainDamage || 0 : 0)
      + (effects.bonusVs?.[target.cat] || 0)
      : ({ 1: 1.12, 2: 1.15, 3: 1.18 }[phase] || 1)) : 1,
    armorPierce: effects?.armorPierce || 0,
    hit: effects?.hit || 0
  };
}

function resolveBrevityAndSfx(at, t, tier, skillProc = false) {
  if (hasRoleFlag(at, 'STRATEGIST') || (hasRoleFlag(at, 'FORMATION_SHIELD') && t && t.cat !== 'air')) {
    const label = skillProc && at.skill && at.skill.name
      ? at.skill.name
      : (tier === 1 ? (at.skill && at.skill.name ? at.skill.name : '軍師號令') : (tier === 2 ? '謀略調度' : '運籌決勝'));
    return { brv: label, sfxOverride: 'strategy_gong', isC4isr: true };
  }
  if (skillProc && at.skill && at.skill.name) {
    return { brv: at.skill.name, sfxOverride: null, isC4isr: false };
  }
  if (tier === 1) {
    let brv = '絕技破敵';
    if (at.cat === 'air') {
      brv = (t.cat === 'air') ? (at.traits.includes('LR') ? '馳騎奔射' : '騎兵交鋒') : '側翼突襲';
    } else if (at.cat === 'air_defense' || (at.traits.includes('AEGIS') && t.cat === 'air')) {
      brv = (t.cat === 'air') ? '萬箭齊發' : '連弩平射';
    } else if (at.cat === 'armor') {
      brv = (at.traits.includes('TRUE_AT') ? '陌刀破甲' : '鐵盾重擊');
    } else if (at.cat === 'naval') {
      brv = at.traits.includes('SUB') ? '夜襲刺殺' : '先登斬將';
    } else if (at.cat === 'support') {
      if (at.traits.includes('SEAD')) brv = '先制破陣';
      else if (at.traits.includes('DEEP')) brv = '十面埋伏';
      else if (at.traits.includes('TRUE_AT')) brv = '火牛破敵';
      else if (at.traits.includes('EW') || at.traits.includes('SPOT')) brv = '奇謀引導';
      else brv = '霹靂砲轟';
    }
    return { brv, sfxOverride: null, isC4isr: false };
  }
  if (tier === 2) {
    if (at.cat === 'air') {
      return t.cat === 'air'
        ? { brv: '長槍挑刺', sfxOverride: 'blade_clash', isC4isr: false }
        : { brv: '游騎馳射', sfxOverride: 'arrow_volley', isC4isr: false };
    }
    if (at.cat === 'armor') return { brv: '長刀橫掃', sfxOverride: 'blade_clash', isC4isr: false };
    if (at.cat === 'naval') {
      return at.traits.includes('SUB')
        ? { brv: '短兵伏擊', sfxOverride: 'blade_clash', isC4isr: false }
        : { brv: '中軍接戰', sfxOverride: 'blade_clash', isC4isr: false };
    }
    if (at.cat === 'air_defense') {
      return t.cat === 'air'
        ? { brv: '神射快箭', sfxOverride: 'arrow_volley', isC4isr: false }
        : { brv: '短弓防守', sfxOverride: 'arrow_volley', isC4isr: false };
    }
    const isDrone = typeof DRONE_IDS !== 'undefined' && DRONE_IDS.has(at.id);
    return isDrone
      ? { brv: '死士再襲', sfxOverride: 'fire_attack', isC4isr: false }
      : { brv: '投石連擊', sfxOverride: 'war_drum', isC4isr: false };
  }
  // Tier 3：主次武技告罄、氣力見底，切換佩劍/匕首貼身肉搏
  if (at.cat === 'air') return { brv: '佩劍格殺', sfxOverride: 'blade_clash', isC4isr: false };
  if (at.cat === 'armor') return { brv: '貼身肉搏', sfxOverride: 'blade_clash', isC4isr: false };
  if (at.cat === 'naval') {
    return at.traits.includes('SUB')
      ? { brv: '匕首死戰', sfxOverride: 'blade_clash', isC4isr: false }
      : { brv: '短兵死守', sfxOverride: 'blade_clash', isC4isr: false };
  }
  if (at.cat === 'air_defense') {
    return hasRoleFlag(at, 'FORMATION_SHIELD')
      ? { brv: '大陣死守', sfxOverride: 'war_drum', isC4isr: false }
      : { brv: '拔劍自衛', sfxOverride: 'blade_clash', isC4isr: false };
  }
  return { brv: '親衛死守', sfxOverride: 'blade_clash', isC4isr: false };
}

/* ---------- 主戰鬥函式 ---------- */
const DMG_SCALE = 1.0;


const FOUR_YI_ELIGIBLE_IDS = ['MENGHUO', 'MALONG', 'JIANGWEI', 'DENGAI', 'LIJING'];

/* 陣形數值。魚鱗是基準（武將定價以雙方皆魚鱗校準，請勿更動），其餘各陣以 tools/balance_guard.js 對魚鱗校準：
   平地整軍同陣勝率約 50%（長蛇、四夷專精山林，平地略弱），山林中長蛇、四夷約 59～63%。
   terrainMultiplier 只在山岳／森林生效；supplyCut 為每隊截糧削減的敵軍攻勢；rearShot 為神射狙擊後陣的傷害倍率。 */
const BATTLE_FORMATION_DEFS = [
  { id: 'fishscale', name: '魚鱗', desc: '野戰均衡、攻守穩定，戰法發動率提高。', attack: 1, damageTaken: 1, hit: 0, tacticChance: 0.06, tacticDamage: 1.08, layout: 'line' },
  { id: 'spearhead', name: '鋒矢', desc: '突擊高傷、戰法較易發動，但承受傷害增加。', attack: 1.08, damageTaken: 1.1, hit: 0.01, tacticChance: 0.12, tacticDamage: 1.2, layout: 'wedge' },
  { id: 'square', name: '方圓', desc: '穩守持久，減少承受傷害；攻勢較弱且不發動戰法。', attack: 0.9, damageTaken: 0.88, hit: -0.01, tacticChance: 0, tacticDamage: 1, layout: 'square', duelImmune: true },
  { id: 'goose', name: '雁行', desc: '遠距火力與命中提升，神射可越過前排狙擊敵軍後陣；但防禦較弱，無法俘虜敵將。', attack: 1.05, damageTaken: 1.12, hit: 0.02, tacticChance: 0.03, tacticDamage: 1.15, layout: 'staggered', ranged: true, rearShot: 1.3, canCapture: false },
  { id: 'crane', name: '鶴翼', desc: '展開兩翼包抄並控制戰場，略增攻勢與命中；兵力分散，承傷略增。', attack: 1.03, damageTaken: 1.04, hit: 0.01, tacticChance: 0.04, tacticDamage: 1.15, layout: 'wings', occupation: true },
  { id: 'longsnake', name: '長蛇', desc: '山岳、森林中攻防提升 10%；平地攻勢略弱。', attack: 0.97, damageTaken: 1, hit: 0, tacticChance: 0.02, tacticDamage: 1.15, layout: 'column', terrainMultiplier: 1.1 },
  { id: 'cone', name: '錐行', desc: '高速穿插、承傷較低，每隊截斷糧道使敵軍攻勢再減 3%；自身攻勢較弱且不發動戰法。', attack: 0.84, damageTaken: 0.94, hit: 0, tacticChance: 0, tacticDamage: 1, layout: 'cone', mobility: 1.5, supplyCut: 0.03 },
  { id: 'fourYi', name: '四夷', desc: '由孟獲、馬隆、姜維、鄧艾或李靖領軍解鎖；全軍在山岳、森林中攻防提升 10%，容易發動戰法。', attack: 0.97, damageTaken: 1, hit: 0, tacticChance: 0.14, tacticDamage: 1.2, layout: 'wedge', terrainMultiplier: 1.1, eligibleUnitIds: FOUR_YI_ELIGIBLE_IDS }
];

/* 各槽位（突騎、重甲、神射、先登、軍師）的推薦陣形，第一項為首選；智能分陣、★ 標記與五軍隨機分陣共用此表。
   前排較吃承傷、後排較吃攻擊，山林則由後三軍改列長蛇。陣容有四夷領袖時，長蛇自動升級為四夷。 */
const SLOT_FORMATION_PICKS = {
  open: [['cone', 'square'], ['square', 'cone'], ['goose', 'spearhead'], ['spearhead', 'cone'], ['crane', 'goose']],
  rough: [['cone', 'longsnake'], ['square', 'longsnake'], ['longsnake', 'goose'], ['longsnake', 'spearhead'], ['longsnake', 'crane']]
};

const BATTLE_TERRAINS = [
  { id: 'plain', name: '平原' },
  { id: 'mountain', name: '山岳' },
  { id: 'forest', name: '森林' }
];

function getBattleFormation(id) {
  return BATTLE_FORMATION_DEFS.find(formation => formation.id === id) || BATTLE_FORMATION_DEFS[0];
}

function isRoughTerrain(terrain) {
  return terrain === 'mountain' || terrain === 'forest';
}

function hasFourYiLeader(deck) {
  return Array.isArray(deck) && deck.some(unit => FOUR_YI_ELIGIBLE_IDS.includes(unit));
}

/* AI 整軍陣形：平地魚鱗，山林長蛇（有四夷領袖則用四夷） */
function getRecommendedFormations(deck, terrain = 'plain') {
  const id = !isRoughTerrain(terrain) ? 'fishscale' : hasFourYiLeader(deck) ? 'fourYi' : 'longsnake';
  return (deck || []).map(() => id);
}

/* 單一槽位在指定地形的推薦陣形（依優先順序） */
function getSlotFormationPicks(slotIdx, deck, terrain = 'plain') {
  const picks = (isRoughTerrain(terrain) ? SLOT_FORMATION_PICKS.rough : SLOT_FORMATION_PICKS.open)[slotIdx] || ['fishscale'];
  return hasFourYiLeader(deck) ? picks.map(id => (id === 'longsnake' ? 'fourYi' : id)) : picks.slice();
}

/* 智能分陣：依兵種與「實際戰場地形」為五軍各取首選 */
function getSmartFormationsForDeck(deck, terrain = 'plain') {
  return Array.from({ length: 5 }, (_, i) => getSlotFormationPicks(i, deck, terrain)[0]);
}

/* 全軍同陣的隨機池：山林只抽得地利的陣形，平地則排除它們 */
function getUniformFormationPool(deck, terrain = 'plain') {
  const rough = isRoughTerrain(terrain);
  return BATTLE_FORMATION_DEFS
    .filter(formation => (formation.terrainMultiplier > 1) === rough && (!formation.eligibleUnitIds || hasFourYiLeader(deck)))
    .map(formation => formation.id);
}

function normalizeArmyFormations(values, deck = null, fallback = 'fishscale') {
  const raw = typeof values === 'string'
    ? Array(5).fill(values)
    : Array.isArray(values)
      ? (values.length === 1 ? Array(5).fill(values[0]) : values)
      : [];
  const defaultId = raw.find(id => BATTLE_FORMATION_DEFS.some(formation => formation.id === id)) || fallback;
  return Array.from({ length: 5 }, (_, i) => {
    const candidate = raw[i];
    const selected = BATTLE_FORMATION_DEFS.some(formation => formation.id === candidate) ? candidate : defaultId;
    const formation = getBattleFormation(selected);
    const id = formation.eligibleUnitIds && deck && !deck.some(unit => formation.eligibleUnitIds.includes(unit))
      ? fallback : formation.id;
    return id;
  });
}

function getBattleEnvironment(event, terrain = 'plain') {
  const weather = event?.id || 'clear';
  const selected = BATTLE_TERRAINS.some(item => item.id === terrain) ? terrain : 'plain';
  return {
    scene: weather === 'strait' ? 'canyon' : weather === 'urban' ? 'city'
      : weather === 'plain' ? 'grassland' : weather === 'em' ? 'fog' : weather === 'storm' ? 'storm' : selected,
    terrain: weather === 'strait' ? 'mountain' : ['plain', 'urban'].includes(weather) ? 'plain' : selected,
    weather
  };
}

function makeTeam(ids, side, formationIds, terrain) {
  const armyFormations = normalizeArmyFormations(formationIds, ids);
  return ids.map((id, i) => {
    const d = UNIT_MAP[id] || {
      name: '主力名將', cat: 'air', cost: 1, v: 'A',
      traits: [], roleFlags: [], hp: 120, atk: 60, def: 0, st: 0, ew: 0
    };
    const formation = getBattleFormation(armyFormations[i]);
    const terrainMultiplier = isRoughTerrain(terrain) ? (formation.terrainMultiplier || 1) : 1;
    return {
      uid: `${id}-${side}${i}`, side, id, name: d.name, cat: d.cat, cost: d.cost, v: d.v,
      traits: d.traits || [], roleFlags: d.roleFlags || [], hpMax: d.hp, hp: d.hp, atk: d.atk, def: d.def,
      stealth: d.st || 0, ew: d.ew || 0, skill: d.skill || null, alive: true, apsUsed: false, abmUsed: false,
      skillUsed: false, skillCount: 0, skillAwakened: false, skillAwakenedReady: false, ambushUsed: false, skillGuard: 0,
      shots: 0, dmgDone: 0, dmgTaken: 0, skillDmg: 0, statusDmg: 0, healed: 0, dodges: 0, blocks: 0, counterStrike: 0,
      statuses: { burn: 0, burnCaster: null, sunder: 0, confuse: 0, rally: 0, stagger: 0, mark: 0 }, killedBy: null,
      formation: formation.id,
      formationName: formation.name,
      formationAttack: formation.attack * terrainMultiplier,
      formationDefense: terrainMultiplier,
      formationDamageTaken: formation.damageTaken,
      formationHit: formation.hit,
      formationTacticChance: formation.tacticChance,
      formationTacticDamage: formation.tacticDamage,
      formationLayout: formation.layout,
      formationMobility: formation.mobility || 1,
      formationRanged: Boolean(formation.ranged),
      formationRearShot: formation.rearShot || 1,
      formationSupplyCut: formation.supplyCut || 0,
      formationOccupation: Boolean(formation.occupation || formation.id === 'cone'),
      formationDuelImmune: Boolean(formation.duelImmune),
      formationCanCapture: formation.canCapture !== false,
      captured: false,
      duelUsed: false,
      lastStandUsed: false
    };
  });
}
function resolveBattle(deckA, deckB, opts) {
  opts = opts || {};
  const seed = opts.seed == null ? (Math.random() * 4294967296) >>> 0 : opts.seed;
  const rng = mulberry32(seed);
  const ev = opts.event || EVENTS[EVENTS.length - 1];
  const m = Object.assign({ armorDmg: 1, navalDmg: 1, artyDmg: 1, droneDmg: 1, airHit: 0, ewMult: 1, stealthAdd: 0 }, ev.mod || {});
  const terrain = getBattleEnvironment(ev, opts.terrain).terrain;
  const T = {
    A: makeTeam(deckA, 'A', opts.formationsA, terrain),
    B: makeTeam(deckB, 'B', opts.formationsB, terrain)
  };
  const normDoc = d => (d === 'electronic' ? 'deception' : d === 'air_sup' ? 'strike' : (DOC_FX[d] ? d : 'defense'));
  const docs = { A: normDoc(opts.docA), B: normDoc(opts.docB) };
  const S = {
    A: Object.assign({ hitPen: 0, ewBonus: 0, atkAll: 1, navHit: 0, navMult: 1, droneMult: 1, landMult: 1 }, DOC_FX[docs.A]),
    B: Object.assign({ hitPen: 0, ewBonus: 0, atkAll: 1, navHit: 0, navMult: 1, droneMult: 1, landMult: 1 }, DOC_FX[docs.B])
  };
  S.A.hitPen = S.B.enemyPen;
  S.B.hitPen = S.A.enemyPen;

  const syn = {
    A: typeof getDeckSynergies === 'function' ? getDeckSynergies(T.A) : [],
    B: typeof getDeckSynergies === 'function' ? getDeckSynergies(T.B) : []
  };
  const bonds = {
    A: typeof getDeckHistoricalBonds === 'function' ? getDeckHistoricalBonds(T.A) : [],
    B: typeof getDeckHistoricalBonds === 'function' ? getDeckHistoricalBonds(T.B) : []
  };
  for (const s of ['A', 'B']) {
    for (const sy of syn[s]) {
      if (sy.id === 'cec') { S[s].ewBonus += 4; S[s].adHit += 0.02; }
      if (sy.id === 'mumt') { S[s].droneMult *= 1.07; T[s].forEach(u => { u.stealth += 3; }); }
      if (sy.id === 'asw_net') { S[s].navHit += 0.06; S[s].navMult *= 1.12; }
      if (sy.id === 'iron_fist') { S[s].landMult *= 1.10; }
    }
    for (const b of bonds[s]) {
      if (b.bonus?.ew) S[s].ewBonus += b.bonus.ew;
      if (b.bonus?.atk) S[s].atkAll = (S[s].atkAll || 1) * (1 + b.bonus.atk);
      if (b.bonus?.hit) S[s].bondHit = (S[s].bondHit || 0) + b.bonus.hit;
      if (b.bonus?.taken) S[s].taken *= b.bonus.taken;
    }
  }

  const frames = [];
  const keys = [];
  const alive = (s, f) => T[s].filter(u => u.alive && (!f || f(u)));
  const over = () => alive('A').length === 0 || alive('B').length === 0;
  const snap = () => { const o = {}; for (const s of ['A', 'B']) for (const u of T[s]) o[u.uid] = Math.round(u.hp); return o; };
  const pushFrame = (phase, title, lines, metadata) => {
    if (!lines.length) lines = [{ side: 'N', kind: 'info', text: '本輪無有效交鋒。' }];
    frames.push(Object.assign({ phase, title, lines, hp: snap() }, metadata || {}));
  };
  const addKey = (imp, text, side) => keys.push({ frame: frames.length, imp, text, side });

  function pickTop(list) {
    if (!list.length) return null;
    if (rng() < 0.3) return list[Math.floor(rng() * list.length)];
    return list.slice().sort((a, b) => b.cost - a.cost || b.hpMax - a.hpMax)[0];
  }
  function pickN(list, n) {
    if (!list.length) return [];
    const first = pickTop(list);
    const out = [first];
    const rest = list.filter(u => u !== first);
    while (out.length < n && rest.length) out.push(rest.splice(Math.floor(rng() * rest.length), 1)[0]);
    return out;
  }
  function hitP(att, tgt, base, w, extra, stealthScale) {
    const sc = stealthScale == null ? 1 : stealthScale;
    return base - (((tgt.stealth + m.stealthAdd) * sc) / 100) * w - S[att.side].hitPen + (extra || 0) + (att.formationHit || 0);
  }

  function applySkillEffects(unit, lines, target = null) {
    const effects = unit.skill?.effects || {};
    unit.skillGuard = Math.max(unit.skillGuard, effects.guard || 0);
    const hpBefore = unit.hp;
    unit.hp = Math.min(unit.hpMax, unit.hp + unit.hpMax * (effects.heal || 0));
    unit.healed += Math.max(0, unit.hp - hpBefore);
    S[unit.side].skillGuard = Math.max(S[unit.side].skillGuard || 0, effects.teamGuard || 0);
    S[unit.side].skillHit = Math.max(S[unit.side].skillHit || 0, effects.teamHit || 0);
    S[other(unit.side)].skillHitPen = Math.max(S[other(unit.side)].skillHitPen || 0, effects.enemyHit || 0);
    if (effects.commandAttack) S[unit.side].atkAll = (S[unit.side].atkAll || 1) * (1 + effects.commandAttack);
    const resolvedFx = unit.skill?.fx
      ? { fx: unit.skill.fx, fxLabel: unit.skill.fxLabel || null, fxIcon: unit.skill.fxIcon || '⚡' }
      : (typeof resolveSkillFx === 'function'
          ? resolveSkillFx(unit.id, unit.cat, unit.skill, effects, unit.traits)
          : { fx: null, fxLabel: null, fxIcon: '⚡' });
    const statusNotes = [];
    const statusKeys = [];
    const primaryTgt = (target && target.alive) ? target : pickTop(alive(other(unit.side)));
    if (resolvedFx.fx === 'fire_storm' && primaryTgt && primaryTgt.alive) {
      primaryTgt.statuses.burn = 2;
      primaryTgt.statuses.burnCaster = unit;
      statusKeys.push('burn');
      statusNotes.push(`🔥 灼燒 ${primaryTgt.name} (2輪)`);
    } else if ((resolvedFx.fx === 'overlord_cleave' || (effects.armorPierce || 0) >= 0.35) && primaryTgt && primaryTgt.alive) {
      primaryTgt.statuses.sunder = 2;
      statusKeys.push('sunder');
      statusNotes.push(`💔 破盾 ${primaryTgt.name} (防禦-30%)`);
    } else if ((resolvedFx.fx === 'bagua_array' || resolvedFx.fx === 'shadow_ambush') && (effects.enemyHit || 0) > 0 && primaryTgt && primaryTgt.alive) {
      primaryTgt.statuses.confuse = 2;
      statusKeys.push('confuse');
      statusNotes.push(`😵 混亂 ${primaryTgt.name} (命中-6%)`);
    } else if ((resolvedFx.fx === 'thunder_strike' || resolvedFx.fx === 'shadow_ambush') && primaryTgt && primaryTgt.alive) {
      primaryTgt.statuses.stagger = 2;
      statusKeys.push('stagger');
      statusNotes.push(`⚡ 震懾 ${primaryTgt.name} (攻擊-10%)`);
    } else if ((resolvedFx.fx === 'piercing_volley' || resolvedFx.fx === 'tidal_surge') && primaryTgt && primaryTgt.alive) {
      primaryTgt.statuses.mark = 2;
      statusKeys.push('mark');
      statusNotes.push(`🎯 破綻 ${primaryTgt.name} (受傷+10%)`);
    }
    if (resolvedFx.fx === 'aegis_command' || effects.heal || effects.teamGuard || effects.commandAttack) {
      unit.statuses.rally = 2;
      unit.statuses.burn = 0;
      unit.statuses.confuse = 0;
      unit.statuses.stagger = 0;
      unit.statuses.mark = 0;
      statusKeys.push('rally');
      statusNotes.push(`📯 振奮 +淨化`);
    }
    if (effects.dispel) {
      const sup = clamp(effects.dispel, 0, 1);
      S[other(unit.side)].guardSuppress = Math.max(S[other(unit.side)].guardSuppress || 0, sup);
      for (const eu of alive(other(unit.side))) {
        if (eu.statuses) eu.statuses.rally = 0;
      }
      statusKeys.push('dispel');
      statusNotes.push(`✨ 破陣驅散 (削弱敵盾${Math.round(sup * 100)}%)`);
    }
    if (effects.counterStrike) {
      unit.counterStrike = Math.max(unit.counterStrike || 0, effects.counterStrike);
      statusNotes.push(`⚔️ 反擊蓄勢 (${Math.round(effects.counterStrike * 100)}%)`);
    }
    lines.push({
      side: unit.side, kind: 'info', auid: unit.uid, tuid: (primaryTgt ? primaryTgt.uid : (target ? target.uid : undefined)),
      brevity: unit.skill.name,
      skillActivation: true, skillEffects: effects, hpRestored: unit.hp - hpBefore,
      attackerHpAfter: unit.hp > hpBefore ? Math.round(unit.hp) : undefined,
      skillFx: resolvedFx.fx, skillFxLabel: resolvedFx.fxLabel, skillFxIcon: resolvedFx.fxIcon,
      statusApplied: statusNotes,
      statusKeys,
      statusTargetUid: primaryTgt ? primaryTgt.uid : (target ? target.uid : undefined),
      text: `[${unit.skill.name}] ${unit.name}：${unit.skill.desc}${statusNotes.length ? ' 【' + statusNotes.join(' · ') + '】' : ''}`
    });
  }

  /* 同步結算：先全部擲骰，再統一套用傷害 */
  function volley(attacks, vOpts) {
    vOpts = vOpts || {};
    const lines = vOpts.prefixLines ? vOpts.prefixLines.slice() : [];
    const rolled = [];
    for (const a of attacks) {
      if (!a.tgt) continue;
      if (a.att.skillUsed && a.att.cat !== 'support' && (a.att.skillCount || 0) < 2 && !a.att.skillAwakened && a.att.hp > 0 && (a.att.hp / a.att.hpMax) < 0.45) {
        a.att.skillAwakened = true;
        a.att.skillAwakenedReady = true;
      }
      const skillModifiers = getSkillAttackModifiers(a.att, a.tgt, vOpts.phase, terrain, vOpts.round ?? 2);
      const statusHitMod = (a.att.statuses?.confuse > 0 ? -0.06 : 0) + (S[a.att.side].bondHit || 0);
      const p = clamp(a.hit + skillModifiers.hit + statusHitMod + (S[a.att.side].skillHit || 0) - (S[a.att.side].skillHitPen || 0), 0.08, 0.96);
      const ok = rng() < p;
      const skillProc = Boolean(ok && canTriggerUnitSkill(a.att, vOpts.phase, vOpts.round ?? 2));
      const ambushProc = Boolean(ok && !a.att.ambushUsed && a.att.traits.includes('AMBUSH') && (a.tgt.cost >= a.att.cost + 2 || (a.att.cost >= 4 && a.tgt.cost >= 4)));
      if (skillProc) {
        a.att.skillUsed = true;
        a.att.skillCount = (a.att.skillCount || 0) + 1;
        a.att.skillAwakenedReady = false;
      }
      if (ambushProc) a.att.ambushUsed = true;
      const tacticProc = ok && a.att.formationTacticChance > 0 && rng() < a.att.formationTacticChance;
      const canDuel = vOpts.allowDuels && ok && ['air', 'armor', 'naval'].includes(a.att.cat) && ['air', 'armor', 'naval'].includes(a.tgt.cat)
        && !a.att.formationDuelImmune && !a.tgt.formationDuelImmune && !a.att.duelUsed && !a.tgt.duelUsed;
      const duelProc = Boolean(canDuel && rng() < 0.20);
      if (duelProc) {
        a.att.duelUsed = true;
        a.tgt.duelUsed = true;
      }
      rolled.push({
        a, p, ok, tacticProc, duelProc, skillProc, ambushProc, skillModifiers,
        raw: a.dmg * (0.85 + rng() * 0.3) * DMG_SCALE * (S[a.att.side].atkAll || 1) * (vOpts.phase === 3 ? (S[a.att.side].atkLate || 1) : 1) * a.att.formationAttack * (a.att.statuses?.rally > 0 ? 1.06 : 1) * (a.att.statuses?.stagger > 0 ? 0.90 : 1) * (tacticProc ? a.att.formationTacticDamage : 1) * (duelProc ? 1.12 : 1) * skillModifiers.damage * (ambushProc ? 1.25 : 1)
      });
    }
    const preSunderSet = new Set();
    const preMarkSet = new Set();
    for (const roll of rolled) {
      if (roll.a?.tgt?.statuses?.sunder > 0) preSunderSet.add(roll.a.tgt);
      if (roll.a?.tgt?.statuses?.mark > 0) preMarkSet.add(roll.a.tgt);
    }
    for (const roll of rolled) {
      if (roll.skillProc) applySkillEffects(roll.a.att, lines, roll.a.tgt);
      if (roll.ambushProc) lines.push({
        side: roll.a.att.side, kind: 'info', auid: roll.a.att.uid, tuid: roll.a.tgt.uid,
        brevity: '奇襲突擊', ambushActivation: true,
        text: `[奇襲突擊] ${roll.a.att.name} 對高價目標 ${roll.a.tgt.name} 發起一次性伏擊，本次傷害 ×1.25。`
      });
    }
    for (const r of rolled) {
      const a = r.a, t = a.tgt, at = a.att;
      if (!t.alive) continue;
      const pct = Math.round(r.p * 100);
      const tier = a.ammoTier || 1;
      const meta = resolveBrevityAndSfx(at, t, tier, r.skillProc);
      const brv = r.skillProc ? meta.brv : (r.ambushProc ? '奇襲突擊' : meta.brv);
      const matchup = getCombatMatchup(at, t, vOpts.phase, a.trueDmg, r.skillProc, r.skillModifiers.armorPierce);
      const fxMeta = at.skill?.fx
        ? { fx: at.skill.fx, fxLabel: at.skill.fxLabel || null, fxIcon: at.skill.fxIcon || '⚡' }
        : (typeof resolveSkillFx === 'function'
            ? resolveSkillFx(at.id, at.cat, at.skill, at.skill?.effects, at.traits)
            : { fx: null, fxLabel: null, fxIcon: '⚡' });
      let skillTag = null;
      if (r.skillProc) {
        const eff = at.skill?.effects || {};
        if (eff.multiHit) skillTag = '連擊';
        else if (eff.lifesteal) skillTag = '浴血';
        else if (eff.splash) skillTag = '濺射';
        else if (eff.dispel) skillTag = '破陣';
        else if (eff.counterStrike) skillTag = '反擊';
        else if (r.skillModifiers.armorPierce > 0) skillTag = '破甲';
        else if (eff.woundedTargetDamage) skillTag = '斬殺';
        else if (eff.missingHpDamage) skillTag = '背水';
        else if (eff.highCostDamage && (t.cost > at.cost || (at.cost >= 4 && t.cost >= 4))) skillTag = '克敵';
        else if (eff.bonusVs?.[t.cat]) skillTag = '特攻';
        else if (eff.terrainDamage && ['mountain', 'forest'].includes(terrain)) skillTag = '地形';
        else if (eff.heal) skillTag = '回春';
        else if (eff.guard || eff.teamGuard) skillTag = '鐵壁';
        else if (eff.commandAttack || eff.teamHit || eff.enemyHit) skillTag = '號令';
      }

      if (!r.ok) {
        t.dodges++;
        const missCode = tier === 3 ? '力竭偏差' : '身法規避';
        const missDesc = meta.isC4isr
          ? `[身法規避] ${at.name} 指揮合圍 ${t.name}：敵將機敏避開（${pct}% 機率）`
          : (tier === 3
              ? `[力竭偏差] ${at.name} → ${t.name}：氣力不支招式偏斜（${pct}% 機率）`
              : `[身法規避] ${at.name} → ${t.name}：招式落空未中（${pct}% 機率）`);
        lines.push({
          side: at.side,
          kind: 'miss',
          auid: at.uid,
          tuid: t.uid,
          brevity: missCode,
          ammoTier: tier,
          sfxOverride: meta.sfxOverride,
          text: missDesc,
          hpAfter: Math.round(t.hp)
        });
        continue;
      }

      // 八陣護軍（如諸葛亮、戚繼光）：階段一護軍大陣阻絕敵方先制刺殺與破陣奇謀
      if (vOpts.allowAbm && !hasRoleFlag(at, 'STRATEGIST')) {
        const abm = alive(t.side, u => hasRoleFlag(u, 'FORMATION_SHIELD') && !u.abmUsed)[0];
        if (abm) {
          abm.abmUsed = true;
          abm.apsUsed = true;
          abm.shots++;
          if (rng() < 0.78) {
            lines.push({
              side: t.side,
              kind: 'block',
              auid: abm.uid,
              tuid: at.uid,
              brevity: '八陣護主',
              sfxOverride: 'strategy_gong',
              text: `[八陣護軍] ${abm.name} 佈下防禦大陣，及時擋下了 ${at.name} 的先制奇襲（庇護 ${t.name}）！`,
              hpAfter: Math.round(at.hp)
            });
            addKey(4, `${abm.name} 結成護軍大陣化解了 ${at.name} 的先手奇謀`, t.side);
            continue;
          }
        }
      }

      if (t.traits.includes('APS') && !t.apsUsed) {
        t.apsUsed = true;
        t.blocks++;
        lines.push({
          side: t.side,
          kind: 'block',
          auid: at.uid,
          tuid: t.uid,
          brevity: '盾陣格擋',
          text: `[重盾格擋] ${t.name} 舉盾硬生生格擋下 ${at.name} 首波衝擊！`,
          hpAfter: Math.round(t.hp)
        });
        addKey(3, `${t.name} 的重盾格擋阻斷了 ${at.name} 的首波攻勢`, t.side);
        continue;
      }
      const sunderMult = preSunderSet.has(t) ? 0.70 : 1.0;
      const markMult = preMarkSet.has(t) ? 1.10 : 1.0;
      const effectiveDef = Math.min(0.9, t.def * t.formationDefense * sunderMult);
      const skillArmorPierce = r.skillModifiers.armorPierce || 0;
      const hasTrueAndSkillPierce = Boolean(a.trueDmg && skillArmorPierce > 0);
      const heavyFloor = (t.traits.includes('HEAVY') && !hasTrueAndSkillPierce) ? 0.25 : 0;
      const pierceFrac = a.trueDmg ? 1 : clamp(skillArmorPierce, 0, 1);
      const defAfterPierce = effectiveDef * (1 - pierceFrac * (1 - heavyFloor));
      const skillPierceBonus = hasTrueAndSkillPierce ? (1 + skillArmorPierce * 0.20) : 1;
      const effectiveGuard = Math.max(t.skillGuard, S[t.side].skillGuard || 0) * (1 - (S[t.side].guardSuppress || 0));
      const dailyMult = (vOpts.dailyBuffer && t.side === 'A' && (vOpts.phase < 3 || (vOpts.round || 1) <= 4)) ? 0.75 : 1.0;
      const d = r.raw * skillPierceBonus * markMult * (1 - defAfterPierce) * S[t.side].taken * t.formationDamageTaken * (1 - effectiveGuard) * dailyMult;
      const hpBeforeHit = t.hp;
      t.hp -= d;
      let triggeredLastStand = false;
      if (t.cat === 'armor' && !t.lastStandUsed && t.hp <= 0 && hpBeforeHit >= t.hpMax * 0.25) {
        t.lastStandUsed = true;
        triggeredLastStand = true;
        t.blocks++;
        t.hp = Math.max(1, Math.round(t.hpMax * 0.06));
      }
      t.dmgTaken += d;
      at.dmgDone += d;
      if (r.skillProc) at.skillDmg += d;
      let lifestealAmt = 0;
      if (r.skillProc && at.skill?.effects?.lifesteal && at.alive && d > 0) {
        const beforeHeal = at.hp;
        at.hp = Math.min(at.hpMax, at.hp + d * at.skill.effects.lifesteal);
        lifestealAmt = Math.round(at.hp - beforeHeal);
        at.healed += Math.max(0, at.hp - beforeHeal);
      }
      if (t.hp <= 0 && !triggeredLastStand) {
        t.hp = 0; t.alive = false; t.killedBy = at;
        const captured = at.formationCanCapture && rng() < 0.18;
        t.captured = captured;
        const killCode = (t.cat === 'air') ? '陣斬落馬' : (t.cat === 'armor') ? '重創破陣' : '力竭戰死';
        const killLabel = (t.cat === 'air') ? '斬落馬下' : (t.cat === 'armor') ? '潰敗破陣' : '陣前討取';
        const actionVerb = meta.isC4isr ? '指揮聯合圍剿討取' : '擊破討取';
        const stealNote = lifestealAmt > 0 ? `，浴血回復 +${lifestealAmt}` : '';
        lines.push({
          side: at.side,
          kind: captured ? 'capture' : 'kill',
          matchup,
          formation: at.formation,
          formationTactic: r.tacticProc,
          duel: r.duelProc,
          captured,
          auid: at.uid,
          tuid: t.uid,
          brevity: r.skillProc ? at.skill.name : (r.ambushProc ? '奇襲突擊' : killCode),
          skillTriggered: Boolean(r.skillProc),
          ambushTriggered: Boolean(r.ambushProc),
          skillFx: fxMeta.fx,
          skillFxLabel: fxMeta.fxLabel,
          skillFxIcon: fxMeta.fxIcon,
          skillTag: skillTag || null,
          ammoTier: tier,
          sfxOverride: meta.sfxOverride,
          dmg: Math.round(d),
          hpHealed: lifestealAmt,
          attackerHpAfter: lifestealAmt > 0 ? Math.round(at.hp) : undefined,
          text: captured
            ? `[俘虜] ${r.skillProc ? `【${at.skill.name}】 ` : (r.ambushProc ? '[奇襲] ' : '')}${at.name} 擒獲 ${t.name}！${stealNote}`
            : r.duelProc
            ? `[一騎單挑] ${at.name} 與 ${t.name} 正面交鋒後 ${actionVerb}！${stealNote}`
            : r.skillProc
              ? `[${at.skill.name}] ${at.name} 施展專屬戰法，${actionVerb} ${t.name}！${stealNote}`
              : r.ambushProc
                ? `[奇襲突擊] ${at.name} 趁隙突襲 ${t.name}！`
                : `[${killCode} ${killLabel}] ${at.name} ${actionVerb} ${t.name}！`,
          hpAfter: 0
        });
        addKey(t.cost * 2 + Math.max(0, t.cost - at.cost) * 2, captured
          ? `${at.name}（$${at.cost}）擒獲 ${t.name}（$${t.cost}）`
          : `${at.name}（$${at.cost}）陣斬 ${t.name}（$${t.cost}）`, at.side);
        if (at.cat !== 'support' && (at.skillCount || 0) < 2 && !at.skillAwakened) {
          at.skillAwakened = true;
          at.skillAwakenedReady = true;
        }
      } else {
        const hitArrow = meta.isC4isr ? '調兵圍攻 →' : '→';
        const stealNote = lifestealAmt > 0 ? `，浴血回復 +${lifestealAmt}` : '';
        lines.push({
          side: at.side,
          kind: 'hit',
          matchup: triggeredLastStand ? '重甲死守殘陣' : matchup,
          duel: r.duelProc,
          lastStand: triggeredLastStand,
          auid: at.uid,
          tuid: t.uid,
          formation: at.formation,
          formationTactic: r.tacticProc,
          brevity: triggeredLastStand ? '死守殘陣' : (r.duelProc ? '一騎單挑' : brv),
          skillTriggered: Boolean(r.skillProc),
          ambushTriggered: Boolean(r.ambushProc),
          skillFx: fxMeta.fx,
          skillFxLabel: fxMeta.fxLabel,
          skillFxIcon: fxMeta.fxIcon,
          skillTag: skillTag || null,
          ammoTier: tier,
          sfxOverride: triggeredLastStand ? 'shield_block' : meta.sfxOverride,
          dmg: Math.round(d),
          hpHealed: lifestealAmt,
          attackerHpAfter: lifestealAmt > 0 ? Math.round(at.hp) : undefined,
          text: triggeredLastStand
            ? `[死守殘陣] ${t.name} 拼死撐住重甲防線，強忍 ${at.name} 重創留存一息戰力（剩餘 ${Math.round(t.hp / t.hpMax * 100)}%）！${stealNote}`
            : r.duelProc
            ? `[一騎單挑] ${at.name} 與 ${t.name} 近身交鋒：重創 −${Math.round(d / t.hpMax * 100)}%（剩餘 ${Math.round(t.hp / t.hpMax * 100)}% 戰力）${stealNote}`
            : `[${brv}] ${at.name} ${hitArrow} ${t.name}：重創 −${Math.round(d / t.hpMax * 100)}%（剩餘 ${Math.round(t.hp / t.hpMax * 100)}% 戰力）${stealNote}`,
          hpAfter: Math.round(t.hp)
        });
        if (triggeredLastStand) {
          addKey(4, `${t.name} 觸發死守殘陣硬扛致死一擊，穩住前線`, t.side);
        }
        if (r.skillProc && at.skill?.effects?.multiHit > 0 && t.alive && d > 0) {
          const d2 = d * at.skill.effects.multiHit;
          t.hp -= d2;
          t.dmgTaken += d2;
          at.dmgDone += d2;
          at.skillDmg += d2;
          if (t.hp <= 0) {
            t.hp = 0; t.alive = false; t.killedBy = at;
            const cap2 = at.formationCanCapture && rng() < 0.18;
            t.captured = cap2;
            lines.push({
              side: at.side, kind: cap2 ? 'capture' : 'kill', matchup: '專屬連擊',
              formation: at.formation, followUp: true, captured: cap2,
              auid: at.uid, tuid: t.uid, brevity: `${at.skill.name}·連擊`,
              ammoTier: tier, sfxOverride: meta.sfxOverride, dmg: Math.round(d2),
              text: `[${at.skill.name}·連擊] ${at.name} 乘勢追擊，再${cap2 ? '擒獲' : '擊破'} ${t.name}！`,
              hpAfter: 0
            });
            addKey(t.cost * 2 + Math.max(0, t.cost - at.cost) * 2, `${at.name}（$${at.cost}）連擊擊破 ${t.name}`, at.side);
          } else {
            lines.push({
              side: at.side, kind: 'hit', matchup: '專屬連擊',
              formation: at.formation, followUp: true,
              auid: at.uid, tuid: t.uid, brevity: `${at.skill.name}·連擊`,
              ammoTier: tier, sfxOverride: meta.sfxOverride, dmg: Math.round(d2),
              text: `[${at.skill.name}·連擊] ${at.name} 乘勢追擊 ${t.name}：追加重創 −${Math.round(d2 / t.hpMax * 100)}%（剩餘 ${Math.round(t.hp / t.hpMax * 100)}% 戰力）`,
              hpAfter: Math.round(t.hp)
            });
          }
        }
      }
      if (r.skillProc && at.skill?.effects?.splash > 0 && d > 0) {
        const splashPool = alive(t.side, u => u !== t);
        const spTgt = splashPool.length ? pickTop(splashPool) : null;
        if (spTgt) {
          const dSp = d * at.skill.effects.splash;
          spTgt.hp -= dSp;
          spTgt.dmgTaken += dSp;
          at.dmgDone += dSp;
          at.skillDmg += dSp;
          if (spTgt.hp <= 0) {
            spTgt.hp = 0; spTgt.alive = false; spTgt.killedBy = at;
            lines.push({
              side: at.side, kind: 'kill', matchup: '餘波濺射',
              formation: at.formation, followUp: true,
              auid: at.uid, tuid: spTgt.uid, brevity: `${at.skill.name}·餘波`,
              ammoTier: tier, sfxOverride: meta.sfxOverride, dmg: Math.round(dSp),
              text: `[${at.skill.name}·餘波] ${at.name} 戰法威勢波及，順勢潰滅 ${spTgt.name}！`,
              hpAfter: 0
            });
            addKey(spTgt.cost * 2, `${at.name} 戰法餘波潰滅 ${spTgt.name}`, at.side);
          } else {
            lines.push({
              side: at.side, kind: 'hit', matchup: '餘波濺射',
              formation: at.formation, followUp: true,
              auid: at.uid, tuid: spTgt.uid, brevity: `${at.skill.name}·餘波`,
              ammoTier: tier, sfxOverride: meta.sfxOverride, dmg: Math.round(dSp),
              text: `[${at.skill.name}·餘波] ${at.name} 餘波震傷 ${spTgt.name}：−${Math.round(dSp / spTgt.hpMax * 100)}%（剩餘 ${Math.round(spTgt.hp / spTgt.hpMax * 100)}% 戰力）`,
              hpAfter: Math.round(spTgt.hp)
            });
          }
        }
      }
    }
    if (vOpts.phase === 3) {
      const counteredThisVolley = new Set();
      for (const r of rolled) {
        const at = r.a.att, t = r.a.tgt;
        if (!r.ok || !t.alive || !at.alive || t.counterStrike <= 0 || counteredThisVolley.has(t.uid)) continue;
        if (!['air', 'armor', 'naval'].includes(at.cat)) continue;
        counteredThisVolley.add(t.uid);
        const cd = t.atk * t.counterStrike * (0.9 + rng() * 0.2) * (1 - Math.min(0.6, at.def));
        at.hp -= cd;
        at.dmgTaken += cd;
        t.dmgDone += cd;
        t.skillDmg += cd;
        if (at.hp <= 0) {
          at.hp = 0; at.alive = false; at.killedBy = t;
          lines.push({
            side: t.side, kind: 'kill', matchup: '鐵壁反擊',
            formation: t.formation, followUp: true, isCounter: true,
            auid: t.uid, tuid: at.uid, brevity: '鐵壁反擊',
            ammoTier: 1, sfxOverride: 'blade_clash', dmg: Math.round(cd),
            text: `[鐵壁反擊] ${t.name} 乘隙反刺，陣斬迎敵的 ${at.name}！`,
            hpAfter: 0
          });
          addKey(at.cost * 2, `${t.name} 反擊陣斬 ${at.name}`, t.side);
        } else {
          lines.push({
            side: t.side, kind: 'hit', matchup: '鐵壁反擊',
            formation: t.formation, followUp: true, isCounter: true,
            auid: t.uid, tuid: at.uid, brevity: '鐵壁反擊',
            ammoTier: 1, sfxOverride: 'blade_clash', dmg: Math.round(cd),
            text: `[鐵壁反擊] ${t.name} 反擊 ${at.name}：重創 −${Math.round(cd / at.hpMax * 100)}%（剩餘 ${Math.round(at.hp / at.hpMax * 100)}% 戰力）`,
            hpAfter: Math.round(at.hp)
          });
        }
      }
    }
    return lines;
  }

  /* ===== 三階段推演（各階段實作見下方 runPhase1/2/3，共享本函式閉包中的戰況狀態） ===== */
  const { ewA, ewB, advSide } = runPhase1();
  runPhase2();
  runPhase3();

  /* ===== 戰功與勝負裁定 (VP 結算) ===== */
  const airPow = t => t.filter(u => u.cat === 'air').reduce((x, u) => x + u.cost * u.hp / u.hpMax, 0);
  const navPow = t => t.filter(u => u.cat === 'naval').reduce((x, u) => x + u.cost * u.hp / u.hpMax, 0);
  function calcVP(s) {
    const us = T[s], en = T[other(s)];
    const remain = us.reduce((x, u) => x + u.cost * (u.hp / u.hpMax), 0) * 4;
    const armorHp = us.filter(u => u.cat === 'armor').reduce((x, u) => x + u.hp / u.hpMax, 0);
    const armorCtl = 15 * Math.min(1, armorHp); // 中軍戰線分 15 分
    const airSup = airPow(us) > airPow(en) ? 10 : 0; // 先機突騎分 10 分
    const navCtl = navPow(us) > navPow(en) ? 5 : 0;  // 先登奇兵分 5 分
    const occupationStrength = us.filter(u => u.formationOccupation && u.alive).reduce((sum, u) => sum + u.hp / u.hpMax, 0);
    const occupationCtl = 6 * Math.min(1, occupationStrength / 2);
    let upset = 0; // 以小博大越級戰功
    for (const u of en) if (!u.alive && u.killedBy && u.killedBy.side === s) upset += Math.max(0, u.cost - u.killedBy.cost) * 2;
    upset = Math.min(12, upset);
    const control = armorCtl + airSup + navCtl;
    return { remain, armorCtl, airSup, navCtl, occupationCtl, control, upset, total: remain + control + occupationCtl + upset };
  }
  const vp = { A: calcVP('A'), B: calcVP('B') };
  const aDead = alive('A').length === 0, bDead = alive('B').length === 0;
  let winner, wipeout = false, ammoDepleted = false, finale = false;
  if (aDead && bDead) { winner = 'draw'; wipeout = true; }
  else if (aDead && !bDead) { winner = 'B'; wipeout = true; }
  else if (bDead && !aDead) { winner = 'A'; wipeout = true; }
  else {
    ammoDepleted = true;
    const d = vp.A.total - vp.B.total;
    let tieBrokenByFinalCharge = false;
    if (Math.abs(d) < 0.5) {
      const remainingStrength = side => alive(side).reduce((sum, unit) => sum + unit.hp / unit.hpMax, 0);
      const strengthDelta = remainingStrength('A') - remainingStrength('B');
      winner = Math.abs(strengthDelta) < 0.01 ? (rng() < 0.5 ? 'A' : 'B') : (strengthDelta > 0 ? 'A' : 'B');
      tieBrokenByFinalCharge = true;
    } else {
      winner = d > 0 ? 'A' : 'B';
    }
    finale = true;
    pushFrame(3, '終章 · 兩軍總衝鋒', [{
      side: 'N',
      kind: 'info',
      finaleStart: true,
      brevity: '總衝鋒',
      text: tieBrokenByFinalCharge
        ? `十輪戰功難分高下，兩軍主將親率殘部總衝鋒；以戰線保存與最後一擊決出勝負！（${vp.A.total.toFixed(1)} : ${vp.B.total.toFixed(1)} 戰功）`
        : `十輪鏖戰後戰線全面崩解，${winner === 'A' ? '我軍' : '敵軍'}主將率殘部發起最後衝鋒！（戰功 ${vp.A.total.toFixed(1)} : ${vp.B.total.toFixed(1)}）`
    }], { finale: 'charge' });

    const sidesToFinish = [winner];
    const finalLines = [];
    const finalStrikes = [];
    for (const winningSide of sidesToFinish) {
      const attackers = alive(winningSide);
      const defeatedSide = other(winningSide);
      const targets = alive(defeatedSide).sort((a, b) =>
        Number(b.cat === 'support') - Number(a.cat === 'support') ||
        b.cost - a.cost ||
        a.uid.localeCompare(b.uid)
      );
      targets.forEach((target, index) => {
        const attacker = attackers[index % attackers.length];
        finalStrikes.push({ winningSide, attacker, target });
      });
    }
    finalStrikes.forEach(({ winningSide, attacker, target }) => {
      const damage = Math.round(target.hp);
      target.hp = 0;
      target.alive = false;
      target.killedBy = attacker;
      target.dmgTaken += damage;
      attacker.dmgDone += damage;
      finalLines.push({
        side: winningSide,
        kind: 'kill',
        finale: true,
        auid: attacker.uid,
        tuid: target.uid,
        brevity: '總衝鋒殲滅',
        dmg: damage,
        text: `[總衝鋒殲滅] ${attacker.name} 率軍突入敵陣，陣斬 ${target.name}！`,
        hpAfter: 0
      });
    });
    pushFrame(3, '終章 · 敗軍全線潰滅', finalLines);
    wipeout = true;
    addKey(10, `${winner === 'A' ? '我軍' : '敵軍'}發起總衝鋒，殲滅敵方殘部`, winner);
  }
  const mvp = {};
  for (const s of ['A', 'B']) mvp[s] = T[s].slice().sort((a, b) => b.dmgDone - a.dmgDone)[0];
  const key = keys.slice().sort((a, b) => b.imp - a.imp).slice(0, 4).sort((a, b) => a.frame - b.frame);

  return { seed, winner, wipeout, ammoDepleted, finale, vp, frames, key, mvp, ev, docs, ewA, ewB, advSide, syn, bonds, terrain, formationDefs: BATTLE_FORMATION_DEFS, final: T };

  /* ===== 階段一：軍師謀略博弈與先制奇襲 ===== */
  function runPhase1() {
    const ewOf = s => (alive(s).reduce((x, u) => x + u.ew, 0) + S[s].ewBonus) * S[s].ewMult * m.ewMult;
    const ewA = ewOf('A'), ewB = ewOf('B');
    let advSide = null;
    const l1 = [];
    const terrainName = BATTLE_TERRAINS.find(item => item.id === terrain).name;
    const formatTeamDeployment = team => {
      const unique = new Set(team.map(unit => unit.formationName));
      if (unique.size === 1) return team.map(unit => unit.formationName).join('、');
      return team.map(unit => `${unit.name}【${unit.formationName}】`).join('、');
    };
    l1.push({ side: 'N', kind: 'info', text: `戰場地形：${terrainName}` });
    l1.push({ side: 'A', kind: 'info', text: `我軍布陣：${formatTeamDeployment(T.A)}` });
    l1.push({ side: 'B', kind: 'info', text: `敵軍布陣：${formatTeamDeployment(T.B)}` });
    if (syn.A.length) l1.push({ side: 'A', kind: 'info', text: `我方啟動軍陣協同體系：${syn.A.map(x => x.icon + ' ' + x.name).join('、')}` });
    if (syn.B.length) l1.push({ side: 'B', kind: 'info', text: `敵方啟動軍陣協同體系：${syn.B.map(x => x.icon + ' ' + x.name).join('、')}` });
    if (bonds.A.length) l1.push({ side: 'A', kind: 'info', text: `我方名將共鳴：${bonds.A.map(x => x.icon + ' ' + x.name).join('、')}` });
    if (bonds.B.length) l1.push({ side: 'B', kind: 'info', text: `敵方名將共鳴：${bonds.B.map(x => x.icon + ' ' + x.name).join('、')}` });
    l1.push({ side: 'N', kind: 'info', text: `全軍謀略值：我方 ${ewA.toFixed(0)} ／ 敵方 ${ewB.toFixed(0)}` });
    if (Math.abs(ewA - ewB) >= 10) {
      advSide = ewA > ewB ? 'A' : 'B';
      const ratio = clamp(Math.abs(ewA - ewB) / 45, 0, 1);
      const pen = 0.10 * ratio, boost = 0.08 * ratio;
      S[other(advSide)].hitPen += pen;
      S[advSide].atkAll = (S[advSide].atkAll || 1) * (1 + boost);
      l1.push({ side: advSide, kind: 'info', text: `${advSide === 'A' ? '我方' : '敵方'}運籌決勝取得謀略先機：對手命中率 −${Math.round(pen * 100)}%，己方全軍戰意 +${Math.round(boost * 100)}%。` });
      if (ratio >= 0.5) addKey(4, `${advSide === 'A' ? '我方' : '敵方'}智勝一籌取得戰局先手（謀略 ${ewA.toFixed(0)} vs ${ewB.toFixed(0)}）`, advSide);
    } else {
      l1.push({ side: 'N', kind: 'info', text: '雙方軍師旗鼓相當，謀略互不相讓。' });
    }

    for (const s of ['A', 'B']) {
      for (const commander of alive(s, unit => hasRoleFlag(unit, 'STRATEGIST') && unit.skill?.phase === 'P1' && !unit.skillUsed)) {
        commander.skillUsed = true;
        applySkillEffects(commander, l1);
      }
    }
    for (const s of ['A', 'B']) {
      if ((S[s].guardSuppress || 0) > 0) {
        for (const u of alive(s)) {
          if (u.statuses) u.statuses.rally = 0;
        }
      }
    }
    if (opts.dailyBuffer) {
      l1.push({ side: 'A', kind: 'info', brevity: '以逸待勞', text: '[以逸待勞] 面對超標精銳，我軍構築前沿拒馬守勢，前段與白刃前四輪承受傷害 −25%。' });
    }
    pushFrame(1, '階段一 · 軍師謀略博弈', l1);

    {
      const at = [];
      for (const s of ['A', 'B']) {
        const e = other(s);
        for (const u of alive(s, x => x.traits.includes('SEAD') || x.traits.includes('DEEP'))) {
          let t;
          let passiveIrPen = 0;
          if (u.traits.includes('DEEP')) {
            t = pickTop(alive(e));
          } else {
            // 先制破陣：優先鎖定敵方神射箭陣；隱蔽伏弩名將不顯軍旗，難以直接被點殺
            const radarAds = alive(e, x => x.cat === 'air_defense' && !hasRoleFlag(x, 'PASSIVE_VOLLEY'));
            const radarEmitters = alive(e, x => x.traits.includes('AEGIS') || x.ew >= 15);
            t = pickTop(radarAds) || pickTop(radarEmitters) || pickTop(alive(e, x => x.cat === 'naval')) || pickTop(alive(e));
            if (t && hasRoleFlag(t, 'PASSIVE_VOLLEY')) passiveIrPen = -0.18;
          }
          if (!t) continue;
          const ammo = getAmmoProfile(u);
          u.shots++;
          at.push({
            att: u, tgt: t, ammoTier: ammo.tier,
            hit: hitP(u, t, 0.82, 0.55, ammo.hitMod + passiveIrPen),
            trueDmg: unitHasTrueAt(u, ammo),
            dmg: u.atk * 1.80 * S[s].atkEarly * ammo.dmgMult
          });
        }
      }
      pushFrame(1, '階段一 · 先制破陣（斬首／奇襲破陣）', volley(at, { allowAbm: true, phase: 1, dailyBuffer: Boolean(opts.dailyBuffer) }));
    }
    return { ewA, ewB, advSide };
  }

  /* ===== 階段二：神射攔截、先鋒爭先與先登奇兵對決 ===== */
  function runPhase2() {
    if (!over()) {
      // 2-1 神射弩陣萬箭齊發，攔截敵方奔雷突騎
      const at = [];
      for (const s of ['A', 'B']) {
        const e = other(s);
        const shooters = alive(s, x => x.cat === 'air_defense' || x.traits.includes('AEGIS'));
        for (const u of shooters) {
          const t = pickTop(alive(e, x => x.cat === 'air'));
          if (!t) continue;
          const ammo = getAmmoProfile(u);
          const isTrueAt = unitHasTrueAt(u, ammo);
          u.shots++;
          const f = u.cat === 'air_defense' ? 1 : 0.55;
          const hit = hitP(u, t, 0.82 + (u.traits.includes('AA_LONG') ? 0.08 : 0) + S[s].adHit, 0.56, m.airHit + ammo.hitMod);
          at.push({ att: u, tgt: t, ammoTier: ammo.tier, trueDmg: isTrueAt, hit, dmg: u.atk * 1.75 * f * S[s].atkEarly * ammo.dmgMult });
        }
      }
      pushFrame(2, '階段二 · 神射箭雨攔截', volley(at, { phase: 2, dailyBuffer: Boolean(opts.dailyBuffer) }));
    }
    if (!over()) {
      // 2-2 奔雷突騎交鋒（爭奪先機權 10 分）
      const at = [];
      for (const s of ['A', 'B']) {
        const e = other(s);
        for (const u of alive(s, x => x.cat === 'air')) {
          const airPool = alive(e, x => x.cat === 'air');
          if (!airPool.length) continue;
          const ammo = getAmmoProfile(u);
          const tgts = (u.traits.includes('SAT') && ammo.canSat) ? pickN(airPool, 2) : [pickTop(airPool)];
          u.shots++;
          for (const t of tgts) {
            if (!t) continue;
            const hit = hitP(u, t, 0.66 + (u.traits.includes('LR') ? 0.06 : 0) + (u.stealth - t.stealth) / 250, 0.3, m.airHit + ammo.hitMod);
            at.push({ att: u, tgt: t, ammoTier: ammo.tier, hit, dmg: u.atk * 1.10 * (tgts.length > 1 ? 0.75 : 1) * S[s].atkEarly * ammo.dmgMult });
          }
        }
      }
      pushFrame(2, '階段二 · 奔雷突騎爭先', volley(at, { phase: 2, dailyBuffer: Boolean(opts.dailyBuffer) }));
    }
    if (!over()) {
      // 2-3 先登奇兵對決（虎賁破陣 vs 潛行夜襲，爭奪先登權 5 分）
      const at = [];
      for (const s of ['A', 'B']) {
        const e = other(s);
        for (const u of alive(s, x => x.cat === 'naval')) {
          const navs = alive(e, x => x.cat === 'naval');
          const pool = navs.length ? navs : alive(e, x => x.cat === 'armor');
          if (!pool.length) continue;
          const ammo = getAmmoProfile(u);
          const tgts = (u.traits.includes('SWARM') && ammo.canSwarm) ? pickN(pool, 2) : [pickTop(pool)];
          const isTrueAt = unitHasTrueAt(u, ammo);
          u.shots++;
          for (const t of tgts) {
            if (!t) continue;
            let mult = (navs.length ? 0.90 : 0.75);
            // ASW 看破反伏專精：專剋潛行夜襲 (SUB) 造成 1.6 倍傷害
            if (t.traits.includes('SUB') && u.traits.includes('ASW')) mult *= 1.6;
            // SUB 潛行夜襲：對未設防目標造成 1.3 倍傷害
            if (u.traits.includes('SUB') && !t.traits.includes('SUB')) mult *= 1.3;
            if (tgts.length > 1) mult *= 0.6;
            at.push({
              att: u, tgt: t, ammoTier: ammo.tier, trueDmg: isTrueAt,
              hit: hitP(u, t, 0.76 + S[s].navHit, 0.45, ammo.hitMod),
              dmg: u.atk * mult * S[s].navMult * m.navalDmg * S[s].atkEarly * ammo.dmgMult
            });
          }
        }
      }
      pushFrame(2, '階段二 · 先登奇兵交鋒', volley(at, { phase: 2, dailyBuffer: Boolean(opts.dailyBuffer) }));
    }
  }

  /* ===== 階段三：中軍主力決戰與氣力三階消耗（上限 10 輪，未全殲則鳴金收兵由戰功 VP 裁定） ===== */
  function runPhase3() {
    let r = 1;
    const MAX_ROUNDS = 10;
    while (!over() && r <= MAX_ROUNDS) {
      const at = [];
      const prefixLines = [];
      // 第 6 輪起：陣形拉鋸方位盡露，展開死鬥合圍（微幅提升命中，不虛胖攻擊力）
      const stealthScale = r >= 6 ? 0.75 : 1.0;
      const lockBonus = r >= 6 ? 0.05 : 0.0;

      if (r === 4) {
        const hpRatio = side => T[side].reduce((sum, u) => sum + Math.max(0, u.hp), 0) / Math.max(1, T[side].reduce((sum, u) => sum + u.hpMax, 0));
        const rA = hpRatio('A'), rB = hpRatio('B');
        if (Math.abs(rA - rB) >= 0.12) {
          const under = rA < rB ? 'A' : 'B';
          S[under].atkAll = (S[under].atkAll || 1) * 1.07;
          S[other(under)].hitPen = (S[other(under)].hitPen || 0) + 0.03;
          prefixLines.push({
            side: under, kind: 'info', brevity: '背水奮戰', moraleShift: true,
            text: `${under === 'A' ? '我軍' : '敵軍'}見前線吃緊激發背水死志：全軍攻擊 +7%，敵軍命中 −3%！`
          });
        }
      }
      if (r === 6) {
        prefixLines.push({
          side: 'N', kind: 'info', brevity: '短兵相接',
          text: '兩軍大陣徹底咬合，近身死鬥展開（隱匿效果降低，命中率提升）！'
        });
      } else if (r === 8) {
        prefixLines.push({
          side: 'N', kind: 'info', brevity: '氣力漸竭',
          text: '戰局進入白熱化，主力名將氣力見底，拔出佩刀短匕展開最後死鬥！'
        });
      }

      for (const s of ['A', 'B']) {
        const e = other(s);
        const enemyAlive = alive(e);
        if (!enemyAlive.length) continue;

        const myAlive = alive(s);
        const enemyArmor = alive(e, x => x.cat === 'armor');
        const enemyAir = alive(e, x => x.cat === 'air');
        const enemyNaval = alive(e, x => x.cat === 'naval');
        const frontlineGround = enemyArmor.length ? enemyArmor : enemyAlive;
        const rearGround = alive(e, x => x.cat === 'support' || x.cat === 'air_defense');
        const adAlive = alive(e, x => x.cat === 'air_defense').length;
      
        const hasIdleAbmRadar = !enemyAir.length && myAlive.some(x => hasRoleFlag(x, 'FORMATION_SHIELD'));
        const spot = (myAlive.some(x => x.traits.includes('SPOT')) || hasIdleAbmRadar) ? 1.15 : 1;
        const abmTrackBonus = hasIdleAbmRadar ? 0.04 : 0;
        const ciws = alive(e, x => x.traits.includes('CIWS')).length > 0;
        // 錐行截糧：依存活進入白刃戰的錐行隊數累加，單隊混搭不會獲得全額效果
        const raiders = r === 1 ? myAlive.filter(unit => unit.formationSupplyCut > 0) : [];
        if (raiders.length) {
          const cut = raiders.reduce((sum, unit) => sum + unit.formationSupplyCut, 0);
          S[e].atkAll = (S[e].atkAll || 1) * (1 - cut);
          prefixLines.push({
            side: s,
            kind: 'info',
            brevity: '截斷糧道',
            text: `${s === 'A' ? '我軍' : '敵軍'} ${raiders.length} 隊錐行高速穿插，截斷糧道！${s === 'A' ? '敵軍' : '我軍'}全軍攻勢減弱 ${Math.round(cut * 100)}%。`
          });
          addKey(3, `${s === 'A' ? '我軍' : '敵軍'}錐行部隊截斷${s === 'A' ? '敵軍' : '我軍'}糧道，削弱其持續作戰能力`, s);
        }

        const isSwarmOrDrone = u => (typeof DRONE_IDS !== 'undefined' && DRONE_IDS.has(u.id)) || u.traits.includes('SWARM');

        for (const u of myAlive) {
          const ground = u.cat === 'air_defense' && u.formationRanged && rearGround.length
            ? rearGround
            : frontlineGround;
          const droneScale = isSwarmOrDrone(u) ? S[s].droneMult * m.droneDmg * (ciws ? 0.85 : 1) : 1;
          if (u.cat === 'air') {
            // 突騎繞後側翼包抄重甲（霍去病、源義經優先穿插敵方後陣）
            const isRearRaider = u.id === 'HUO' || u.id === 'YOSHITSUNE';
            const airPool = isRearRaider && rearGround.length ? rearGround : ground;
            const ammo = getAmmoProfile(u);
            const ts = (u.traits.includes('SAT') && ammo.canSat) ? pickN(airPool, 2) : [pickTop(airPool)];
            const isTrueAt = unitHasTrueAt(u, ammo);
            const mult = u.traits.includes('CAS') ? 1.74 : (isTrueAt ? 1.60 : 1.15);
            u.shots++;
            for (const t of ts) {
              if (!t) continue;
              at.push({
                att: u, tgt: t, ammoTier: ammo.tier, trueDmg: isTrueAt,
                hit: hitP(u, t, 0.82 - Math.min(0.3, adAlive * 0.07), 0.15, m.airHit + lockBonus + abmTrackBonus + ammo.hitMod, stealthScale),
                dmg: u.atk * mult * (ts.length > 1 ? 0.75 : 1) * (t.cat === 'armor' ? (isTrueAt ? 1.25 : 1.1) : 0.86) * ammo.dmgMult
              });
            }
          } else if (u.cat === 'naval') {
            // 先登奇兵進攻
            const ammo = getAmmoProfile(u);
            const pool = !u.formationRanged && enemyNaval.length ? enemyNaval : ground;
            const ts = (u.traits.includes('SWARM') && ammo.canSwarm) ? pickN(pool, 2) : [pickTop(pool)];
            const isTrueAt = unitHasTrueAt(u, ammo);
            u.shots++;
            for (const t of ts) {
              if (!t) continue;
              let nMult = 0.80 * S[s].navMult;
              if (t.traits.includes('SUB') && u.traits.includes('ASW')) nMult *= 1.35;
              if (ts.length > 1) nMult *= 0.65;
              at.push({
                att: u, tgt: t, ammoTier: ammo.tier, trueDmg: isTrueAt,
                hit: hitP(u, t, 0.78 + S[s].navHit, 0.25, lockBonus + abmTrackBonus + ammo.hitMod, stealthScale),
                dmg: u.atk * nMult * m.navalDmg * droneScale * ammo.dmgMult
              });
            }
          } else if (u.cat === 'armor') {
            // 重甲中軍正面對決（楊業、岳飛優先迎擊敵方突騎）
            const isAntiAirArmor = u.id === 'YANGYE' || u.id === 'YUEFEI';
            const armorPool = (isAntiAirArmor && enemyAir.length) ? enemyAir : ground;
            const t = pickTop(armorPool);
            if (!t) continue;
            const ammo = getAmmoProfile(u);
            const isTrueAt = unitHasTrueAt(u, ammo);
            u.shots++;
            const vsFactor = t.cat === 'armor'
              ? (isTrueAt ? 1.16 : 1.1)
              : (isAntiAirArmor && t.cat === 'air' ? 1.05 : 0.9);
            at.push({
              att: u, tgt: t, ammoTier: ammo.tier, trueDmg: isTrueAt,
              hit: hitP(u, t, 0.85, 0.2, lockBonus + abmTrackBonus + ammo.hitMod, stealthScale),
              dmg: u.atk * (isTrueAt ? 1.46 : 1.38) * S[s].landMult * m.armorDmg * vsFactor * ammo.dmgMult
            });
          } else if (u.cat === 'support') {
            // 軍師奇計／火器攻城
            const ammo = getAmmoProfile(u);
            u.shots++;
            if (u.traits.includes('TRUE_AT') || hasRoleFlag(u, 'HEAVY_AP')) {
              const isTrueAt = ammo.canTrueAt;
              const ts = (u.traits.includes('SWARM') && ammo.canSwarm) ? pickN(ground, 2) : [pickTop(ground)];
              for (const t of ts) {
                if (!t) continue;
                at.push({
                  att: u, tgt: t, ammoTier: ammo.tier,
                  hit: hitP(u, t, 0.78, 0.35, lockBonus + abmTrackBonus + ammo.hitMod, stealthScale),
                  trueDmg: isTrueAt,
                  dmg: u.atk * 1.65 * (ts.length > 1 ? 0.65 : 1) * S[s].droneMult * m.droneDmg * (ciws ? 0.8 : 1) * ammo.dmgMult
                });
              }
            } else if (u.traits.includes('ARTY')) {
              const ts = (u.traits.includes('SAT') && ammo.canSat) ? pickN(ground, 2) : [pickTop(ground)];
              for (const t of ts) {
                if (!t) continue;
                at.push({
                  att: u, tgt: t, ammoTier: ammo.tier,
                  hit: hitP(u, t, 0.78, 0.3, lockBonus + abmTrackBonus + ammo.hitMod, stealthScale),
                  dmg: u.atk * 1.22 * (ts.length > 1 ? 0.75 : 1) * S[s].landMult * m.artyDmg * spot * droneScale * ammo.dmgMult
                });
              }
            } else {
              const t = pickTop(ground);
              if (t) {
                const supScale = isSwarmOrDrone(u) ? droneScale : S[s].droneMult;
                at.push({
                  att: u, tgt: t, ammoTier: ammo.tier,
                  hit: hitP(u, t, 0.80, 0.25, lockBonus + abmTrackBonus + ammo.hitMod, stealthScale),
                  dmg: u.atk * (1.12 + Math.max(0, u.ew - 60) * 0.006) * supScale * spot * ammo.dmgMult
                });
              }
            }
          } else if (u.cat === 'air_defense') {
            // 神射弩陣平射支援
            if (enemyAir.length) {
              const t = pickTop(enemyAir);
              if (t) {
                const ammo = getAmmoProfile(u);
                const ts = (u.traits.includes('SAT') && ammo.canSat) ? pickN(enemyAir, 2) : [t];
                const isTrueAt = unitHasTrueAt(u, ammo);
                u.shots++;
                for (const airTgt of ts) {
                  if (!airTgt) continue;
                  at.push({
                    att: u, tgt: airTgt, ammoTier: ammo.tier, trueDmg: isTrueAt,
                    hit: hitP(u, airTgt, 0.88 + (u.traits.includes('AA_LONG') ? 0.06 : 0) + S[s].adHit, 0.36, m.airHit + lockBonus + ammo.hitMod, stealthScale),
                    dmg: u.atk * 1.85 * (ts.length > 1 ? 0.75 : 1) * droneScale * ammo.dmgMult
                  });
                }
              }
            } else {
              const t = pickTop(ground);
              if (t) {
                const ammo = getAmmoProfile(u);
                const ts = (u.traits.includes('SAT') && ammo.canSat) ? pickN(ground, 2) : [t];
                const isTrueAt = unitHasTrueAt(u, ammo);
                const abmScale = (hasRoleFlag(u, 'FORMATION_SHIELD') ? 0.56 : 0.78) * (ground === rearGround ? u.formationRearShot : 1);
                u.shots++;
                for (const gTgt of ts) {
                  if (!gTgt) continue;
                  at.push({
                    att: u, tgt: gTgt, ammoTier: ammo.tier, trueDmg: isTrueAt,
                    hit: clamp(0.72 + lockBonus + ammo.hitMod, 0.08, 0.96),
                    dmg: u.atk * abmScale * (ts.length > 1 ? 0.75 : 1) * droneScale * ammo.dmgMult
                  });
                }
              }
            }
          }
        }
      }
      const phaseLabel = r === 1
        ? `階段三 · 先鋒接陣試探（第 1 輪）`
        : (r <= 5 ? `階段三 · 中軍死鬥合圍（第 ${r} 輪）` : (r <= 7 ? `階段三 · 短兵相接鏖戰（第 ${r} 輪）` : `階段三 · 氣力見底苦戰（第 ${r} 輪）`));
      const roundLines = volley(at, { prefixLines, allowDuels: true, phase: 3, round: r, dailyBuffer: Boolean(opts.dailyBuffer) });
      for (const sideKey of ['A', 'B']) {
        for (const u of T[sideKey]) {
          if (!u.alive || !u.statuses) continue;
          if (u.statuses.burn > 0) {
            const burnDmg = Math.max(10, Math.round(u.hpMax * 0.05));
            u.hp -= burnDmg;
            u.dmgTaken += burnDmg;
            const caster = u.statuses.burnCaster;
            if (caster) {
              caster.dmgDone += burnDmg;
              caster.statusDmg += burnDmg;
            }
            if (u.hp <= 0) {
              u.hp = 0; u.alive = false; u.killedBy = caster || u.killedBy;
              roundLines.push({
                side: caster ? caster.side : other(sideKey), kind: 'kill', auid: caster?.uid, tuid: u.uid,
                brevity: '烈焰灼燒', dmg: burnDmg, text: `[烈焰灼燒] ${u.name} 遭火攻持續焚傷潰滅！`, hpAfter: 0
              });
            } else {
              roundLines.push({
                side: caster ? caster.side : other(sideKey), kind: 'hit', auid: caster?.uid, tuid: u.uid,
                brevity: '灼燒蔓延', dmg: burnDmg, text: `[灼燒] ${u.name} 受火勢持續損傷 -${burnDmg}`, hpAfter: Math.round(u.hp)
              });
            }
            u.statuses.burn--;
          }
          if (u.statuses.sunder > 0) u.statuses.sunder--;
          if (u.statuses.confuse > 0) u.statuses.confuse--;
          if (u.statuses.rally > 0) u.statuses.rally--;
          if (u.statuses.stagger > 0) u.statuses.stagger--;
          if (u.statuses.mark > 0) u.statuses.mark--;
        }
      }
      pushFrame(3, phaseLabel, roundLines);
      r++;
    }
  }
}

/* ---------- 戰果指紋：同一組輸入必得同一指紋，用於回歸快照與線上兩端結果比對 ---------- */
function battleFingerprint(res) {
  if (!res || !res.final) return '';
  const parts = [res.winner, res.frames ? res.frames.length : 0, res.wipeout ? 1 : 0];
  for (const s of ['A', 'B']) {
    for (const u of res.final[s] || []) parts.push(`${u.uid}:${Math.round(u.hp)}:${Math.round(u.dmgDone || 0)}`);
  }
  if (res.vp) parts.push(res.vp.A.total.toFixed(2), res.vp.B.total.toFixed(2));
  return hashStr(parts.join('|')).toString(16).padStart(8, '0');
}

/* ---------- 陣容驗證 / 代碼 ---------- */
function deckCost(ids) {
  return (ids || []).reduce((x, id) => x + (id && UNIT_MAP[id] ? UNIT_MAP[id].cost : 0), 0);
}

function validateDeck(ids, budget, banned) {
  budget = budget == null ? BUDGET : budget;
  banned = banned || [];
  const errs = [];
  if (!Array.isArray(ids) || ids.length !== SLOTS.length) return ['陣容槽位數量錯誤'];
  ids.forEach((id, i) => {
    if (!id) { errs.push(`${SLOTS[i].label}尚未配置`); return; }
    const u = UNIT_MAP[id];
    if (!u) { errs.push(`未知名將：${id}`); return; }
    if (SLOTS[i].fixed && u.cat !== SLOTS[i].fixed) errs.push(`兵種槽位錯誤：${SLOTS[i].label}`);
    if (banned.includes(id)) errs.push(`${u.name} 已被戰術禁用 (BANNED)`);
  });
  const cats = ids.filter(Boolean).map(id => UNIT_MAP[id] && UNIT_MAP[id].cat).filter(Boolean);
  if (new Set(cats).size !== cats.length) errs.push('同一軍種不可重複配置');
  if (new Set(ids.filter(Boolean)).size !== ids.filter(Boolean).length) errs.push('同一位名將不可重複配置');
  if (deckCost(ids.filter(id => id && UNIT_MAP[id])) > budget) errs.push(`軍令預算超標（上限 $${budget}）`);
  return errs;
}
const encodeDeck = ids => ids.join('.');
function decodeDeck(code) {
  const ids = String(code || '').trim().toUpperCase().split(/[.\-,\s]+/).filter(Boolean);
  return ids.length === SLOTS.length && ids.every(id => UNIT_MAP[id]) ? ids : null;
}

/* ---------- AI 風格與陣容生成（嚴格五大兵種各 1 位） ---------- */
const ARCHETYPES = [
  { id: 'armor',    name: '中軍鐵壁', desc: '重金投入重甲陷陣與攻城火器，主打正面死鬥。', plan: [['air', 2], ['armor', 5], ['air_defense', 3], ['naval', 2], ['support', 3]] },
  { id: 'air',      name: '神騎破陣', desc: '頂級飛將突騎引領衝鋒，掌控戰場先機。',   plan: [['air', 5], ['armor', 2], ['air_defense', 2], ['naval', 3], ['support', 3]] },
  { id: 'hedgehog', name: '固守待援', desc: '神射強弩連陣加先登死士，專打防守反擊。',   plan: [['air', 2], ['armor', 3], ['air_defense', 5], ['naval', 3], ['support', 2]] },
  { id: 'balanced', name: '五行兼備', desc: '五大兵種均衡配置，各司其職無明顯弱點。',   plan: [['air', 3], ['armor', 3], ['air_defense', 3], ['naval', 3], ['support', 3]] },
  { id: 'naval',    name: '先登奇襲', desc: '以先登鬥將與水陸夜襲為核心，以小博大。',   plan: [['air', 3], ['armor', 2], ['air_defense', 2], ['naval', 5], ['support', 3]] },
  { id: 'ew',       name: '智聖奇謀', desc: '頂尖軍師運籌帷幄，騎甲穩住正面再以奇兵破局。', plan: [['air', 3], ['armor', 3], ['air_defense', 2], ['naval', 2], ['support', 5]] }
];

/* 精選破局（每日挑戰）：對手預算 $19~$25 元超標階梯配置（玩家僅 $15，以小博大破局挑戰） */
const DAILY_PLANS = [
  // --- $19 超標階梯 ---
  { id: 'cavalry-19',        cost: 19, name: '超標鐵騎洪流',     desc: '5元頂級突騎衝陣＋雙4元重甲神射護翼，強襲壓迫極強。', plan: [['air', 5], ['armor', 4], ['air_defense', 4], ['naval', 3], ['support', 3]] },
  { id: 'phalanx-19',        cost: 19, name: '超標重甲鐵壁',     desc: '5元重甲柱國鎮守中軍，4元突騎與奇兵兩翼夾擊。',     plan: [['air', 4], ['armor', 5], ['air_defense', 3], ['naval', 4], ['support', 3]] },
  { id: 'archer-19',         cost: 19, name: '超標萬箭齊發陣',   desc: '5元絕世神射遠程覆蓋，搭配4元突騎與先登攔截突圍。', plan: [['air', 4], ['armor', 3], ['air_defense', 5], ['naval', 4], ['support', 3]] },
  { id: 'stratagem-19',      cost: 19, name: '超標奇謀暗襲陣',   desc: '5元不世軍師全軍增幅，配合雙4元前排構築鐵陣。',     plan: [['air', 3], ['armor', 4], ['air_defense', 4], ['naval', 3], ['support', 5]] },

  // --- $20 雙核主力階梯 ---
  { id: 'twin-spear-20',     cost: 20, name: '超標騎兵雙絕陣',   desc: '5元突騎＋5元先登奇兵雙星突刺，輔以4元神射壓陣。',   plan: [['air', 5], ['armor', 3], ['air_defense', 4], ['naval', 5], ['support', 3]] },
  { id: 'twin-fortress-20',  cost: 20, name: '超標重盾強弩營',   desc: '5元重甲＋5元神射構築銅牆鐵壁，正面難以撼動。',     plan: [['air', 3], ['armor', 5], ['air_defense', 5], ['naval', 4], ['support', 3]] },

  // --- $21 精銳集團階梯 ---
  { id: 'assault-21',        cost: 21, name: '超標龍騎陷陣營',   desc: '5元飛將突騎＋5元重甲陷陣，搭配雙4元神射與奇兵。',   plan: [['air', 5], ['armor', 5], ['air_defense', 4], ['naval', 4], ['support', 3]] },
  { id: 'net-21',            cost: 21, name: '超標天羅伏波網',   desc: '5元突騎＋5元神射＋5元奇兵三路並進，步步封鎖。',     plan: [['air', 5], ['armor', 3], ['air_defense', 5], ['naval', 5], ['support', 3]] },

  // --- $22 三核重裝階梯 ---
  { id: 'tri-flank-22',      cost: 22, name: '超標三核奔襲戰陣', desc: '5元突騎＋5元神射＋5元奇兵＋4元重甲，三軍立體夾殺。', plan: [['air', 5], ['armor', 4], ['air_defense', 5], ['naval', 5], ['support', 3]] },
  { id: 'tri-bulwark-22',    cost: 22, name: '超標三核重甲水寨', desc: '5元重甲＋5元神射＋5元奇兵＋4元軍師，攻守兼備無懈可擊。', plan: [['air', 3], ['armor', 5], ['air_defense', 5], ['naval', 5], ['support', 4]] },

  // --- $23 準神裝狂瀾階梯 ---
  { id: 'apex-vanguard-23',  cost: 23, name: '超標三柱神將軍團', desc: '突騎、重甲、神射全滿5元頂配，雙4元奇兵軍師助陣。',   plan: [['air', 5], ['armor', 5], ['air_defense', 5], ['naval', 4], ['support', 4]] },
  { id: 'apex-mastermind-23',cost: 23, name: '超標天策四維霸府', desc: '5元突騎＋5元奇兵＋5元軍師＋雙4元重甲神射，全場壓制。', plan: [['air', 5], ['armor', 4], ['air_defense', 4], ['naval', 5], ['support', 5]] },

  // --- $24 四天王準全神裝 ---
  { id: 'four-marshals-24',  cost: 24, name: '超標四大柱國聯軍', desc: '四大戰鬥兵種全數配置5元傳奇名將，唯有軍師位略留破綻。', plan: [['air', 5], ['armor', 5], ['air_defense', 5], ['naval', 5], ['support', 4]] },

  // --- $25 終極滅世五星神裝 (極限挑戰) ---
  { id: 'pantheon-25',       cost: 25, name: '五神將滅世聯軍',   desc: '【終極滅世挑戰】五大兵種全部配置 $5 傳奇名將！考驗極限以小博大！', plan: [['air', 5], ['armor', 5], ['air_defense', 5], ['naval', 5], ['support', 5]] },
  { id: 'hegemon-25',        cost: 25, name: '千古霸業終極決戰陣', desc: '【終極滅世挑戰】全兵種頂配神將，唯有精準教條與陣型克制能破敵！', plan: [['air', 5], ['armor', 5], ['air_defense', 5], ['naval', 5], ['support', 5]] }
];

function buildFromPlan(plan, rng) {
  const ids = [];
  for (const [cat, cost] of plan) {
    const c = UNITS.filter(u => u.cat === cat && u.cost === cost && !ids.includes(u.id));
    ids.push(c[Math.floor(rng() * c.length)].id);
  }
  return ids;
}

/* 隨機補滿（嚴格五大槽位各 1 位，杜絕重複） */
function randomDeck(rng, budget, locked, banned) {
  rng = (typeof rng === 'function') ? rng : Math.random;
  budget = budget == null ? BUDGET : budget;
  locked = locked || [];
  banned = banned || [];
  let fixedSpent = 0;
  const unlockedIdx = [];
  for (let i = 0; i < SLOTS.length; i++) {
    if (locked[i]) {
      const u = UNIT_MAP[locked[i]];
      if (!u) return null;
      fixedSpent += u.cost;
    } else {
      unlockedIdx.push(i);
    }
  }
  if (fixedSpent > budget) return null;
  if (!unlockedIdx.length) {
    const fixedOut = locked.slice(0, SLOTS.length);
    return validateDeck(fixedOut, budget, banned).length === 0 ? fixedOut : null;
  }
  for (let attempt = 0; attempt < 300; attempt++) {
    const ids = [];
    for (let i = 0; i < SLOTS.length; i++) if (locked[i]) ids[i] = locked[i];
    let spent = fixedSpent, ok = true;
    const order = unlockedIdx.slice();
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = order[i]; order[i] = order[j]; order[j] = tmp;
    }
    const exactFill = attempt < 150;
    for (let k = 0; k < order.length; k++) {
      const i = order[k];
      const rest = order.length - 1 - k;
      const maxCost = Math.min(5, budget - spent - rest);
      const minCost = exactFill ? Math.max(1, budget - spent - 5 * rest) : 1;
      if (maxCost < minCost) { ok = false; break; }
      const cat = SLOTS[i].fixed;
      const cand = UNITS.filter(u =>
        u.cat === cat && u.cost >= minCost && u.cost <= maxCost
        && !ids.includes(u.id) && !locked.includes(u.id) && !banned.includes(u.id)
      );
      if (!cand.length) { ok = false; break; }
      const tiers = [];
      for (const u of cand) if (!tiers.includes(u.cost)) tiers.push(u.cost);
      const chosenCost = tiers[Math.floor(rng() * tiers.length)];
      const tierPool = cand.filter(u => u.cost === chosenCost);
      const pick = tierPool[Math.floor(rng() * tierPool.length)];
      ids[i] = pick.id; spent += pick.cost;
    }
    if (ok) {
      const out = [];
      for (let i = 0; i < SLOTS.length; i++) out.push(locked[i] || ids[i]);
      if (validateDeck(out, budget, banned).length === 0) return out;
    }
  }
  return null;
}

/* ---------- 批次模擬（沙盒／平衡工具） ----------
   formationsA／formationsB 可傳固定陣形，或 (event) => 陣形，讓各天候依實際地形布陣。 */
function simulate(deckA, deckB, n, opts) {
  opts = opts || {};
  const formationsFor = (value, ev) => (typeof value === 'function' ? value(ev) : value);
  const out = { n, win: 0, lose: 0, draw: 0, sumA: 0, sumB: 0, byEvent: {} };
  EVENTS.forEach(e => { out.byEvent[e.id] = { win: 0, n: 0 }; });
  const rng = mulberry32((opts.seed || 12345) >>> 0);
  for (let i = 0; i < n; i++) {
    const ev = opts.event || EVENTS[i % EVENTS.length];
    const docA = opts.docA || DOCTRINES[Math.floor(rng() * 3)].id;
    const docB = opts.docB || DOCTRINES[Math.floor(rng() * 3)].id;
    const r = resolveBattle(deckA, deckB, {
      seed: Math.floor(rng() * 4294967296), event: ev, docA, docB,
      formationsA: formationsFor(opts.formationsA, ev), formationsB: formationsFor(opts.formationsB, ev)
    });
    if (r.winner === 'A') { out.win++; out.byEvent[ev.id].win++; }
    else if (r.winner === 'B') out.lose++;
    else out.draw++;
    out.byEvent[ev.id].n++;
    out.sumA += r.vp.A.total; out.sumB += r.vp.B.total;
  }
  return out;
}
