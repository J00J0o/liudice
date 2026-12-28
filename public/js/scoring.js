/**
 * 六骰计分规则 —— 服务端与浏览器共用。
 *
 * 本桌规则（按规则图）：
 *  - 单方块：单个 1 = 100，单个 5 = 50
 *  - 顺子：1-2-3-4-5 = 500；2-3-4-5-6 = 750；1-2-3-4-5-6 = 1500
 *  - 三对（三个不同点数各两颗）= 1000
 *  - 三同点：三个 1 = 1000；三个 2~6 = 数字 × 100（200~600）
 *  - 四同点 = 三同点 × 2；五同点 = 三同点 × 4；六同点 = 三同点 × 8
 *    因此四个 1 = 2000、五个 1 = 4000、六个 1 = 8000；其余点数同理递增
 *  - 只有同一次掷出的骰子才能组合；多组可同时计分（例如 1,1,5 = 250）
 *  - 组合按“只使用选中的骰子、且每颗都要计分”来校验
 */

export const DICE_SIDES = 6;
export const LOW_STRAIGHT_SCORE = 500;
export const HIGH_STRAIGHT_SCORE = 750;
export const STRAIGHT_SCORE = 1500;
export const THREE_PAIRS_SCORE = 1000;

/**
 * 每个点数取 k 颗、全部按同点数组合计分时的最优分值。
 * null 表示这 k 颗不能单独作为同点数组合（例如 2 个 2）。
 * 1 和 5 取 1~2 颗时按单方块计分（例如两个 1 = 200，两个 5 = 100）。
 */
const VALUE_TABLE = {
  1: [0, 100, 200, 1000, 2000, 4000, 8000],
  2: [0, null, null, 200, 400, 800, 1600],
  3: [0, null, null, 300, 600, 1200, 2400],
  4: [0, null, null, 400, 800, 1600, 3200],
  5: [0, 50, 100, 500, 1000, 2000, 4000],
  6: [0, null, null, 600, 1200, 2400, 4800],
};

const NEG = Number.NEGATIVE_INFINITY;

/**
 * 只用“单方块 / 同点数组合”对给定计数求完全覆盖的最高分。
 * 没有任何合法方案时返回 NEG。
 */
function scoreKinds(counts, total) {
  let dp = new Array(total + 1).fill(NEG);
  dp[0] = 0;

  for (let face = 1; face <= DICE_SIDES; face += 1) {
    const next = new Array(total + 1).fill(NEG);
    const count = counts[face];
    for (let used = 0; used <= total; used += 1) {
      if (dp[used] === NEG) continue;
      for (let k = 0; k <= count && used + k <= total; k += 1) {
        const kindScore = VALUE_TABLE[face][k];
        if (kindScore === null) continue;
        const candidate = dp[used] + kindScore;
        if (candidate > next[used + k]) next[used + k] = candidate;
      }
    }
    dp = next;
  }

  return dp[total];
}

/**
 * 计算“选中骰子”的得分：选中的每一颗都必须被某个计分组合使用。
 * 无法全部计分时返回 0。
 *
 * @param {number[]} faces 选中的骰子点数（1~6），最多 6 颗
 * @returns {number}
 */
export function scoreExact(faces) {
  if (!Array.isArray(faces)) return 0;
  const n = faces.length;
  if (n === 0 || n > DICE_SIDES) return 0;

  const counts = [0, 0, 0, 0, 0, 0, 0];
  for (const face of faces) {
    if (!Number.isInteger(face) || face < 1 || face > DICE_SIDES) return 0;
    counts[face] += 1;
  }

  // 方案一：全部由单方块 / 同点数组合覆盖
  let best = scoreKinds(counts, n);

  // 方案二：五颗顺子 + 剩余骰子（剩余只可能是 0~1 颗，且必须能计分，例如 1 或 5）
  if (n >= 5) {
    for (const [start, straightScore] of [
      [1, LOW_STRAIGHT_SCORE],
      [2, HIGH_STRAIGHT_SCORE],
    ]) {
      let hasStraight = true;
      for (let face = start; face < start + 5; face += 1) {
        if (counts[face] < 1) {
          hasStraight = false;
          break;
        }
      }
      if (!hasStraight) continue;
      const rest = counts.slice();
      for (let face = start; face < start + 5; face += 1) rest[face] -= 1;
      const restScore = scoreKinds(rest, n - 5);
      if (restScore !== NEG) best = Math.max(best, straightScore + restScore);
    }
  }

  if (n === DICE_SIDES) {
    // 六颗顺子：1~6 各一颗
    let isStraight = true;
    for (let face = 1; face <= DICE_SIDES; face += 1) {
      if (counts[face] !== 1) {
        isStraight = false;
        break;
      }
    }
    if (isStraight) best = Math.max(best, STRAIGHT_SCORE);

    // 三对：恰好三个不同点数各两颗
    let pairFaces = 0;
    let hasOtherCount = false;
    for (let face = 1; face <= DICE_SIDES; face += 1) {
      if (counts[face] === 2) pairFaces += 1;
      else if (counts[face] !== 0) hasOtherCount = true;
    }
    if (!hasOtherCount && pairFaces === 3) best = Math.max(best, THREE_PAIRS_SCORE);
  }

  return best === NEG ? 0 : best;
}

/**
 * 从一次掷出的全部骰子中，挑出得分最高的合法子集。
 * 用于空掷检测以及超时自动托管；平局时优先保留更多骰子。
 *
 * @param {number[]} faces 本次掷出的骰子点数，最多 6 颗
 * @returns {{ indices: number[], score: number }}
 */
export function bestSelection(faces) {
  if (!Array.isArray(faces) || faces.length === 0 || faces.length > DICE_SIDES) {
    return { indices: [], score: 0 };
  }
  const n = faces.length;
  let best = { indices: [], score: 0 };
  const limit = 1 << n;
  for (let mask = 1; mask < limit; mask += 1) {
    const indices = [];
    const picked = [];
    for (let i = 0; i < n; i += 1) {
      if (mask & (1 << i)) {
        indices.push(i);
        picked.push(faces[i]);
      }
    }
    const score = scoreExact(picked);
    if (
      score > best.score ||
      (score > 0 && score === best.score && indices.length > best.indices.length)
    ) {
      best = { indices, score };
    }
  }
  return best;
}

/** 这次掷出的骰子是否至少存在一种得分方式 */
export function canScoreRoll(faces) {
  return bestSelection(faces).score > 0;
}

/** 计分速查表（供界面展示，顺序与规则图一致） */
export const SCORE_GUIDE = [
  { key: 'singleOne', label: '单方块 · 1', score: 100 },
  { key: 'singleFive', label: '单方块 · 5', score: 50 },
  { key: 'lowStraight', label: '顺子 1-2-3-4-5', score: 500 },
  { key: 'highStraight', label: '顺子 2-3-4-5-6', score: 750 },
  { key: 'straight', label: '顺子 1-2-3-4-5-6', score: 1500 },
  { key: 'threePairs', label: '三对（三个不同对子）', score: 1000 },
  { key: 'tripleOne', label: '三同点 · 1', score: 1000 },
  { key: 'tripleTwo', label: '三同点 · 2', score: 200 },
  { key: 'tripleThree', label: '三同点 · 3', score: 300 },
  { key: 'tripleFour', label: '三同点 · 4', score: 400 },
  { key: 'tripleFive', label: '三同点 · 5', score: 500 },
  { key: 'tripleSix', label: '三同点 · 6', score: 600 },
  { key: 'fourKind', label: '四同点', score: '三同点 × 2' },
  { key: 'fiveKind', label: '五同点', score: '三同点 × 4' },
  { key: 'sixKind', label: '六同点', score: '三同点 × 8' },
];
