import test from 'node:test';
import assert from 'node:assert/strict';
import {
  scoreExact,
  bestSelection,
  canScoreRoll,
  SCORE_GUIDE,
  LOW_STRAIGHT_SCORE,
  HIGH_STRAIGHT_SCORE,
  STRAIGHT_SCORE,
  THREE_PAIRS_SCORE,
} from '../public/js/scoring.js';

test('单方块：1 = 100，5 = 50，其余单颗或两颗不计分', () => {
  assert.equal(scoreExact([1]), 100);
  assert.equal(scoreExact([5]), 50);
  for (const face of [2, 3, 4, 6]) {
    assert.equal(scoreExact([face]), 0, `单颗 ${face} 不应计分`);
    assert.equal(scoreExact([face, face]), 0, `两颗 ${face} 不应计分`);
  }
  assert.equal(scoreExact([1, 5]), 150);
  assert.equal(scoreExact([1, 5, 5]), 200);
  assert.equal(scoreExact([1, 1, 5, 5]), 300);
});

test('三同点：1 为 1000，2~6 为点数 × 100', () => {
  assert.equal(scoreExact([1, 1, 1]), 1000);
  assert.equal(scoreExact([2, 2, 2]), 200);
  assert.equal(scoreExact([3, 3, 3]), 300);
  assert.equal(scoreExact([4, 4, 4]), 400);
  assert.equal(scoreExact([5, 5, 5]), 500);
  assert.equal(scoreExact([6, 6, 6]), 600);
});

test('四同点 = 三同点×2，五同点 = 三同点×4，六同点 = 三同点×8', () => {
  const triple = [1000, 200, 300, 400, 500, 600];
  for (let face = 1; face <= 6; face += 1) {
    assert.equal(scoreExact(new Array(4).fill(face)), triple[face - 1] * 2, `${face}×4`);
    assert.equal(scoreExact(new Array(5).fill(face)), triple[face - 1] * 4, `${face}×5`);
    assert.equal(scoreExact(new Array(6).fill(face)), triple[face - 1] * 8, `${face}×6`);
  }
  assert.equal(scoreExact([1, 1, 1, 1]), 2000);
  assert.equal(scoreExact([1, 1, 1, 1, 1]), 4000);
  assert.equal(scoreExact([1, 1, 1, 1, 1, 1]), 8000);
  assert.equal(scoreExact([5, 5, 5, 5]), 1000);
  assert.equal(scoreExact([5, 5, 5, 5, 5]), 2000);
  assert.equal(scoreExact([5, 5, 5, 5, 5, 5]), 4000);
  assert.equal(scoreExact([2, 2, 2, 2]), 400);
  assert.equal(scoreExact([2, 2, 2, 2, 2]), 800);
  assert.equal(scoreExact([2, 2, 2, 2, 2, 2]), 1600);
  assert.equal(scoreExact([6, 6, 6, 6]), 1200);
  assert.equal(scoreExact([6, 6, 6, 6, 6]), 2400);
  assert.equal(scoreExact([6, 6, 6, 6, 6, 6]), 4800);

  // 同点数组合与其余得分骰可以相加
  assert.equal(scoreExact([1, 1, 1, 5]), 1050);
  assert.equal(scoreExact([1, 1, 1, 1, 5]), 2050);
  assert.equal(scoreExact([2, 2, 2, 2, 1]), 500); // 四个 2 = 400 + 单 1 = 100
  assert.equal(scoreExact([5, 5, 5, 5, 1]), 1100);
  assert.equal(scoreExact([6, 6, 6, 6, 6, 1]), 2500);
});

test('多组合同一次掷出可合并计分', () => {
  assert.equal(scoreExact([1, 1, 1, 2, 2, 2]), 1200);
  assert.equal(scoreExact([1, 1, 1, 5, 5]), 1100);
  assert.equal(scoreExact([2, 2, 2, 5, 5]), 300);
  assert.equal(scoreExact([6, 6, 6, 1, 5]), 750);
  assert.equal(scoreExact([4, 4, 4, 5, 5, 5]), 900);
  assert.equal(scoreExact([1, 1, 5, 5, 5, 5]), 1200); // 四个 5 = 1000 + 两个 1 = 200
  assert.equal(scoreExact([2, 2, 2, 3, 3, 3]), 500);
});

test('顺子：1-5 = 500，2-6 = 750，1-6 = 1500，剩余得分骰可相加', () => {
  assert.equal(LOW_STRAIGHT_SCORE, 500);
  assert.equal(HIGH_STRAIGHT_SCORE, 750);
  assert.equal(STRAIGHT_SCORE, 1500);
  assert.equal(scoreExact([1, 2, 3, 4, 5]), 500);
  assert.equal(scoreExact([5, 4, 3, 2, 1]), 500);
  assert.equal(scoreExact([2, 3, 4, 5, 6]), 750);
  assert.equal(scoreExact([6, 5, 4, 3, 2]), 750);
  assert.equal(scoreExact([1, 2, 3, 4, 5, 6]), 1500);
  assert.equal(scoreExact([6, 5, 4, 3, 2, 1]), 1500);

  // 五颗顺子之外剩下的那颗如果是 1 或 5，可以一起计分
  assert.equal(scoreExact([1, 1, 2, 3, 4, 5]), 600);
  assert.equal(scoreExact([1, 2, 3, 4, 5, 5]), 550);
  assert.equal(scoreExact([2, 3, 4, 5, 6, 5]), 800);
  assert.equal(scoreExact([1, 2, 3, 4, 5, 2]), 0); // 多出的 2 不能计分，整组无效
  assert.equal(bestSelection([1, 1, 2, 3, 4, 5]).score, 600);
  assert.equal(bestSelection([1, 1, 2, 3, 4, 5]).indices.length, 6);
  assert.equal(bestSelection([2, 3, 4, 5, 6, 2]).score, 750);
  assert.equal(bestSelection([2, 3, 4, 5, 6, 2]).indices.length, 5);
  assert.equal(bestSelection([1, 2, 3, 4, 6, 6]).score, 100);
});

test('三对：三个不同点数各两颗 = 1000', () => {
  assert.equal(THREE_PAIRS_SCORE, 1000);
  assert.equal(scoreExact([2, 2, 4, 4, 6, 6]), 1000);
  assert.equal(scoreExact([1, 1, 3, 3, 5, 5]), 1000);
  assert.equal(scoreExact([1, 1, 2, 2, 3, 3]), 1000);
  assert.equal(scoreExact([1, 1, 1, 1, 2, 2]), 0); // 四条 1 + 一对 2，不是三对
  assert.equal(scoreExact([2, 2, 2, 2, 3, 3]), 0);
  assert.equal(bestSelection([1, 1, 1, 1, 2, 2]).score, 2000); // 四个 1
  assert.equal(bestSelection([2, 2, 2, 2, 3, 3]).score, 400); // 四个 2
  assert.equal(bestSelection([2, 2, 4, 4, 6, 6]).score, 1000);
});

test('选中的每一颗骰子都必须参与计分，否则整组无效', () => {
  assert.equal(scoreExact([2, 3, 4, 6]), 0);
  assert.equal(scoreExact([2, 2, 2, 2, 3]), 0);
  assert.equal(scoreExact([1, 2]), 0); // 2 不计分，选上 2 后整组无效；只能只选 1
  assert.equal(scoreExact([1, 1, 5, 2, 3]), 0);
  assert.equal(scoreExact([5, 2, 3, 4, 6]), 750); // 2-6 顺子
  assert.equal(scoreExact([5, 2, 3, 4, 6, 2]), 0); // 多出的 2 不计分
  assert.equal(scoreExact([1, 2, 3, 4, 6]), 0);
  assert.equal(scoreExact([1, 2, 3, 4, 5, 6, 1]), 0); // 超过 6 颗
  assert.equal(scoreExact([]), 0);
});

test('输入校验', () => {
  assert.equal(scoreExact([0]), 0);
  assert.equal(scoreExact([7]), 0);
  assert.equal(scoreExact([1.5]), 0);
  assert.equal(scoreExact(['1']), 0);
  assert.equal(scoreExact(null), 0);
  assert.equal(scoreExact('123'), 0);
  assert.equal(scoreExact([1, 1, 1, 1, 1, 1, 1]), 0);
});

test('bestSelection：找最高分组合，用于空掷检测与超时托管', () => {
  assert.deepEqual(bestSelection([2, 3, 4, 6, 6, 2]), { indices: [], score: 0 });
  assert.equal(canScoreRoll([2, 3, 4, 6, 6, 2]), false);
  assert.equal(canScoreRoll([2, 3, 4, 5, 6, 6]), true); // 2-6 顺子
  assert.deepEqual(bestSelection([1, 2, 3, 4, 6, 6]), { indices: [0], score: 100 });
  assert.deepEqual(bestSelection([1, 5, 2, 2, 3, 4]), { indices: [0, 1, 2, 4, 5], score: 500 }); // 1-5 顺子
  assert.deepEqual(bestSelection([1, 5, 2, 6, 3, 6]), { indices: [0, 1], score: 150 });
  assert.deepEqual(bestSelection([1, 1, 5]), { indices: [0, 1, 2], score: 250 });
  assert.deepEqual(bestSelection([2, 2, 2, 5, 5]), { indices: [0, 1, 2, 3, 4], score: 300 });
  assert.deepEqual(bestSelection([1, 2, 3, 4, 5, 6]), { indices: [0, 1, 2, 3, 4, 5], score: 1500 });
  assert.deepEqual(bestSelection([2, 3, 4, 5, 6]), { indices: [0, 1, 2, 3, 4], score: 750 });
  assert.equal(bestSelection([1, 1, 1, 1, 1, 1]).score, 8000);
  assert.equal(bestSelection([5, 5, 5, 5, 5, 5]).score, 4000);
  assert.equal(bestSelection([3, 3, 3, 3, 3, 3]).score, 2400);
  assert.equal(canScoreRoll([2, 2, 4, 4, 6, 6]), true);
  assert.equal(bestSelection([]).score, 0);
});

test('计分速查表包含规则图中的全部条目', () => {
  assert.equal(SCORE_GUIDE.length, 15);
  assert.ok(SCORE_GUIDE.every((item) => typeof item.key === 'string' && typeof item.label === 'string'));
  const byKey = Object.fromEntries(SCORE_GUIDE.map((item) => [item.key, item.score]));
  assert.equal(byKey.singleOne, 100);
  assert.equal(byKey.singleFive, 50);
  assert.equal(byKey.lowStraight, 500);
  assert.equal(byKey.highStraight, 750);
  assert.equal(byKey.straight, 1500);
  assert.equal(byKey.threePairs, 1000);
  assert.equal(byKey.tripleOne, 1000);
  assert.equal(byKey.tripleTwo, 200);
  assert.equal(byKey.tripleSix, 600);
  assert.equal(byKey.fourKind, '三同点 × 2');
  assert.equal(byKey.fiveKind, '三同点 × 4');
  assert.equal(byKey.sixKind, '三同点 × 8');
});
