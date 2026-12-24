'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../../drawing/fits.js'), 'utf8');
const context = {module: {exports: {}}};
vm.runInNewContext(source, context); // Works inside either CJS or type=module projects
const {limits, clearance, holes, shafts} = context.module.exports;

test('script tag and CommonJS agree', () => {
  const browser = {window: {}};
  vm.runInNewContext(source, browser);
  assert.equal(browser.window.ReductFits.limits(25, 'K7').min, 24.985);
  assert.equal(browser.window.ReductFits.standard, context.module.exports.standard);
});

test('independent limits, lower and upper in mm', () => {
  for (const [d, code, lo, hi] of [
    [1,'H7',0,10], [2,'K7',-10,0], [3,'N7',-14,-4], [4,'K7',-9,3],
    [6,'g6',-12,-4], [8,'K7',-10,5], [10,'H8',0,22], [16,'H7',0,18],
    [18,'h6',-11,0], [25,'K7',-15,6], [25,'N7',-28,-7], [28.125,'m6',8,21],
    [40,'N7',-33,-8], [50,'p6',26,42], [60,'H8',0,46], [80,'k6',2,21],
    [100,'g6',-34,-12], [120,'p6',37,59], [125,'K7',-28,12], [150,'k6',3,28],
    [180,'N7',-52,-12]
  ]) {
    const z = limits(d, code);
    assert.deepEqual([z.lower, z.upper, z.min, z.max],
      [lo/1000, hi/1000, (1000*d+lo)/1000, (1000*d+hi)/1000], d+code);
  }
});

test('every range is upper-inclusive, next starts strictly above', () => {
  const edges = [3,6,10,18,30,50,80,120,180];
  const t7 = [10,12,15,18,21,25,30,35,40];
  edges.forEach((d, i) => {
    assert.equal(limits(d, 'H7').upper, t7[i]/1000);
    if (d < 180) assert.equal(limits(d + 0.000001,'H7').upper, t7[i+1]/1000);
    for (const h of holes) for (const s of shafts) {
      const a = limits(d,h), b = limits(d,s), c = clearance(d,h,s);
      assert.equal(+(a.min-b.max).toFixed(5), c.min);
      assert.equal(+(a.max-b.min).toFixed(5), c.max);
      assert.ok(c.max>c.min && a.min<a.max && b.min<b.max);
    }
  });
});

test('signed diametral gap, including touching zones', () => {
  for (const [d,h,s,min,max,kind] of [
    [25,'H7','g6',0.007,0.041,'헐거운'],
    [25,'H7','h6',0,0.034,'헐거운'],
    [25,'H7','k6',-0.015,0.019,'중간'],
    [25,'H7','p6',-0.035,-0.001,'억지'],
    [10,'H7','p6',-0.024,0,'억지'],
    [3,'H7','p6',-0.012,0.004,'중간'],
    [25,'K7','h6',-0.015,0.019,'중간']
  ]) assert.deepEqual({...clearance(d,h,s)}, {min,max,kind:kind+' 끼워맞춤'});
});

test('do not silently coerce or extrapolate', () => {
  const range = {name:'RangeError'};
  for (const d of [NaN,Infinity,-2,0,0.9999,180.00001,'25',null,undefined]) {
    assert.throws(() => limits(d,'H7'), range);
    assert.throws(() => clearance(d,'H7','h6'), range);
  }
  for (const c of ['h7','H9','__proto__','H7 ','',undefined,['H7']])
    assert.throws(() => limits(25,c),range);
  for (const pair of [['h6','H7'],['H7','H8'],['h6','k6'],['K7','P6']])
    assert.throws(() => clearance(25,...pair), range);
});
