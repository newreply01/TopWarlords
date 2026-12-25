// 單機錦標賽回合結算回歸測試：node test/test_tournament_round.js
// 以真實的 TournamentEngine 從開賽打到完賽，確認玩家與 AI 的每一局都能正常結算，
// 且戰史保存的陣容、陣形、教條、地形與種子足以重播出完全相同的戰果。
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const code = ['historical-audit.js', 'data.js', 'engine.js', 'tournament.js']
  .map(f => fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'))
  .join('\n');
const E = new Function(code + '\nreturn { TournamentEngine, DOCTRINES, resolveBattle, randomDeck, mulberry32, battleFingerprint, getBattleEnvironment, getRecommendedFormations, getSmartFormationsForDeck };')();
const T = E.TournamentEngine;

// 抽籤、戰區與 AI 種子固定，失敗時可重現
Math.random = E.mulberry32(20261225);

const TOURNAMENTS = 24;
const seen = { playerGames: 0, playerAsB: 0, aiGames: 0, roughGames: 0 };

// 推演時玩家固定為 A 方；玩家抽中 B 隊的場次以 swapped 標記，重播時換回原本的兩側
function replay(h) {
  const [a, b] = h.swapped ? ['B', 'A'] : ['A', 'B'];
  return E.resolveBattle(h[`deck${a}`], h[`deck${b}`], {
    seed: h.seed, event: h.event, terrain: h.terrain,
    docA: h[`doc${a}`], docB: h[`doc${b}`],
    formationsA: h[`formations${a}`], formationsB: h[`formations${b}`]
  });
}

function playPlayerMatch(match, deck, doctrine) {
  const playerIsA = Boolean(match.teamA.isMe);
  const opponent = playerIsA ? match.teamB : match.teamA;
  const event = T.getCurrentRoundTheater();
  const fieldTerrain = E.getBattleEnvironment(event, 'plain').terrain;
  while (match.status !== 'finished') {
    const seed = (Math.random() * 4294967296) >>> 0;
    const res = E.resolveBattle(deck, opponent.deck, {
      seed, event, terrain: 'plain', docA: doctrine, docB: opponent.doctrine,
      formationsA: E.getSmartFormationsForDeck(deck, fieldTerrain),
      formationsB: E.getRecommendedFormations(opponent.deck, fieldTerrain)
    });
    const played = match.history.length;
    T.submitPlayerRoundResult(match.id, res, res.seed, event);

    const h = match.history[played];
    assert(h, `${match.id} 結算後沒有寫入戰史`);
    assert.strictEqual(E.battleFingerprint(replay(h)), E.battleFingerprint(res), `${match.id} 第 ${played + 1} 局重播結果與當時不同`);
    const playerSide = playerIsA ? 'A' : 'B', enemySide = playerIsA ? 'B' : 'A';
    assert.deepStrictEqual(h[`deck${playerSide}`], deck, `${match.id} 戰史的玩家陣容放錯邊`);
    assert.strictEqual(h.winner, res.winner === 'B' ? enemySide : playerSide, `${match.id} 戰史的勝方與戰果不符`);
    seen.playerGames++;
    if (!playerIsA) seen.playerAsB++;
  }
}

for (let i = 0; i < TOURNAMENTS; i++) {
  const deck = E.randomDeck(E.mulberry32(i + 1));
  const doctrine = E.DOCTRINES[i % E.DOCTRINES.length].id;
  const formations = Array(5).fill('square');
  T.create([4, 8, 16][i % 3], ['bo1', 'hybrid', 'bo3'][Math.floor(i / 3) % 3], {
    uid: 'me', name: '測試指揮官', flag: '🇹🇼', isMe: true, isAI: false, deck, doctrine, formations, terrain: 'plain'
  }, 'locked');
  T.start(deck, doctrine, formations, 'plain');

  for (let match = T.getMyMatch(); match && match.status !== 'finished'; match = T.getMyMatch()) {
    playPlayerMatch(match, deck, doctrine);
  }

  // 純 AI 場次：依該輪戰區的實際地形布陣，戰史同樣可重播
  for (const match of Object.values(T.getState().matches)) {
    if (!match.teamA?.isAI || !match.teamB?.isAI) continue;
    for (const h of match.history) {
      const fieldTerrain = E.getBattleEnvironment(h.event, h.terrain).terrain;
      for (const side of ['A', 'B']) {
        if (Array.isArray(match[`team${side}`].formations)) continue;
        assert.deepStrictEqual(h[`formations${side}`], E.getRecommendedFormations(h[`deck${side}`], fieldTerrain), `${match.id} AI 未依實際地形（${fieldTerrain}）布陣`);
      }
      const again = replay(h);
      assert.deepStrictEqual([again.vp.A.total, again.vp.B.total], [h.scoreA, h.scoreB], `${match.id} AI 場次重播分數不同`);
      if (again.winner !== 'draw') assert.strictEqual(again.winner, h.winner, `${match.id} AI 場次重播勝方不同`);
      seen.aiGames++;
      if (fieldTerrain !== 'plain') seen.roughGames++;
    }
  }
}

for (const [name, count] of Object.entries(seen)) assert(count > 0, `測試未涵蓋 ${name}`);
console.log(`[PASS] 錦標賽 ${TOURNAMENTS} 屆：玩家 ${seen.playerGames} 局（抽中 B 隊 ${seen.playerAsB} 局）、AI ${seen.aiGames} 局（山岳 ${seen.roughGames} 局），全數可重播`);
