/* REDUCT — ISO 286, selected cylindrical sizes. Scope and references in fits-sources.md. */
(function () {
  'use strict';

  const holes = Object.freeze(['H7', 'H8', 'K7', 'N7']);
  const shafts = Object.freeze(['h6', 'g6', 'k6', 'm6', 'p6']);
  const minDiameter = 1, maxDiameter = 180;

  // Inclusive upper diameter (mm), IT6/7/8, ES(K7), ES(N7),
  // es(g6), ei(k6), ei(m6), ei(p6). All widths and deviations in µm.
  const rows = [
    [  3,  6, 10, 14,  0,  -4,  -2, 0,  2,  6],
    [  6,  8, 12, 18,  3,  -4,  -4, 1,  4, 12],
    [ 10,  9, 15, 22,  5,  -4,  -5, 1,  6, 15],
    [ 18, 11, 18, 27,  6,  -5,  -6, 1,  7, 18],
    [ 30, 13, 21, 33,  6,  -7,  -7, 2,  8, 22],
    [ 50, 16, 25, 39,  7,  -8,  -9, 2,  9, 26],
    [ 80, 19, 30, 46,  9,  -9, -10, 2, 11, 32],
    [120, 22, 35, 54, 10, -10, -12, 3, 13, 37],
    [180, 25, 40, 63, 12, -12, -14, 3, 15, 43]
  ];

  function zone(d, code) {
    if (!Number.isFinite(d) || d < minDiameter || d > maxDiameter) {
      throw new RangeError('지원 호칭 지름은 1~180 mm입니다.');
    }
    const [, t6, t7, t8, K, N, g, k, m, p] = rows.find(row => d <= row[0]);
    // [lower, upper] in integer µm
    switch (code) {
      case 'H7': return [0, t7];
      case 'H8': return [0, t8];
      case 'K7': return [K - t7, K];
      case 'N7': return [N - t7, N];
      case 'h6': return [-t6, 0];
      case 'g6': return [g - t6, g];
      case 'k6': return [k, k + t6];
      case 'm6': return [m, m + t6];
      case 'p6': return [p, p + t6];
      default: throw new RangeError('지원하지 않는 공차 등급입니다.');
    }
  }

  function limits(d, code) {
    const [lo, hi] = zone(d, code);
    const lower = lo / 1000, upper = hi / 1000;
    return {upper, lower, max: +(d + upper).toFixed(12), min: +(d + lower).toFixed(12)};
  }

  function clearance(d, hole, shaft) {
    if (!holes.includes(hole) || !shafts.includes(shaft)) {
      throw new RangeError('구멍 등급과 축 등급의 순서 및 대소문자를 확인하세요.');
    }
    const [eiHole, esHole] = zone(d, hole), [eiShaft, esShaft] = zone(d, shaft);
    const min = (eiHole - esShaft) / 1000, max = (esHole - eiShaft) / 1000;
    const kind = min >= 0 ? '헐거운 끼워맞춤' : max <= 0 ? '억지 끼워맞춤' : '중간 끼워맞춤';
    return {min, max, kind};
  }

  const api = Object.freeze({
    limits, clearance, holes, shafts, minDiameter, maxDiameter,
    standard: 'ISO 286-1/2:2010 · Cor 1:2013',
    url: 'https://www.iso.org/standard/54915.html'
  });
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.ReductFits = api;
})();
