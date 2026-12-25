'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const {spawnSync} = require('node:child_process');
const exporter = path.join(__dirname,'../../drawing/export.js');
const source = fs.readFileSync(exporter,'utf8');
const context = {module:{exports:{}}, TextEncoder};
vm.runInNewContext(source, context);
const E = context.module.exports;
const label = (x,y,text,options={})=>({type:'text',text,x,y,size:5,align:'middle',...options});
const page = [
  {type:'line',points:[[10,10],[287,10],[287,200],[10,200],[10,10]],width:0.3,layer:'FRAME'},
  label(148.5,112,'무단 사용 및 배포 금지',{layer:'REDUCT_WATERMARK',angle:-30,size:12,color:'#dfdfdf'}),
  label(148.5,25,'Ø25 K7   +0.006 / −0.015 mm    ±0.05   3 × 45°',{layer:'DIM'}),
  label(148.5,43,'한글 도면 · 기준면 A · 구멍 공차 검토'),
  label(20,110,'25.00',{angle:-90,layer:'DIM'}),
  label(247,185,'ABC 012345678901234567890',{maxWidth:45}),
  label(105,183,'<test> & "데이텀"',{align:'end'}),
  {type:'line',points:[[90,70],[200,70]],dash:[3,1,0.7,1],width:0.15,layer:'HIDDEN'},
  {type:'line',points:[[90,155],[115,155],[115,173],[90,173]],fill:true,layer:'LOGO'},
  {type:'line',points:[[93,158],[112,158],[112,170],[93,170]],fill:true,layer:'LOGO',color:'#ffffff'}
];
const pages = [page,[label(145,25,'SHEET 2'),...page.slice(1)]];
test('works as a script and CommonJS', () => {
  const c = {window:{}, TextEncoder};
  vm.runInNewContext(source,c);
  assert.equal(c.window.ReductExport.textWidth('한글',3),6);
  assert.equal(c.window.ReductExport.dxf(pages),E.dxf(pages));
  assert.equal(c.window.ReductExport.svg,undefined);
  assert.equal(c.window.ReductExport.pdf,undefined);
  assert.ok(E.pdf(pages) instanceof Uint8Array);
});
test('SVG vector geometry, XML escaping, labels, color and layer',()=>{
  const svg = E.svg(page);
  assert.match(svg,/viewBox="0 0 297 210"/);
  assert.match(svg,/textLength="45" lengthAdjust="spacingAndGlyphs"/);
  assert.match(svg,/&lt;test&gt; &amp; &quot;데이텀&quot;/);
  assert.match(svg,/data-layer="REDUCT_WATERMARK"/);
  assert.match(svg,/stroke-dasharray="3 1 0.7 1"/);
  assert.match(svg,/fill="#ffffff"/);
});
test('invalid inputs and control codes',()=>{
  for (const o of [{...page[0],points:[[0,0],[NaN,1]]},label(12,3,'X',{maxWidth:-1}),{type:'invalid'}]) {
    assert.throws(()=>E.dxf([[o]]));
    assert.throws(()=>E.svg([o]));
    assert.throws(()=>E.pdf([[o]]));
  }
  const doc = E.dxf([[label(15,17,'a\n  0\nENDSEC\n%%d')]]).replace(/\r/g,'');
  assert.equal(doc.match(/\nENDSEC\n/g).length,4);
  assert.ok(!doc.includes('%%d'));
});
test('PDF cross references and page objects',()=>{
  const pdf = Buffer.from(E.pdf(pages)).toString('ascii');
  const offset = +pdf.match(/startxref\n(\d+)/)[1];
  assert.equal(pdf.slice(offset,offset+4),'xref');
  const entries = pdf.slice(offset).split('\n');
  for(let i=1;i<+entries[1].split(' ')[1];i++) {
    assert.ok(pdf.slice(+entries[i+2].slice(0,10)).startsWith(i+' 0 obj'));
  }
  assert.equal(pdf.match(/\/Type \/Page\b/g).length,2);
  assert.ok(!pdf.includes('/Image'));
});
test('DXF R2007 in sheet mm, editable labels on separate layers',()=>{
  const dxf = E.dxf(pages).replace(/\r/g,'');
  for (const value of ['AC1021','REDUCT_WATERMARK','무단 사용 및 배포 금지','HATCH','SHEET_NOTE','LWPOLYLINE','TEXT','DASH_0'])
    assert.ok(dxf.includes(value));
  assert.ok(!dxf.includes('NEXT_HANDLE'));
  assert.match(dxf,/\$INSUNITS\n 70\n4\n/);
  assert.ok(dxf.endsWith('EOF\n'));
});
test('independent PDF and DXF parsers', {skip:!process.env.CHECK_CAD_EXPORT},()=>{
  const dir = process.env.DRAWING_QA_DIR || fs.mkdtempSync(path.join(os.tmpdir(),'reduct-export-'));
  try {
    fs.writeFileSync(path.join(dir,'check.pdf'),E.pdf(pages));
    fs.writeFileSync(path.join(dir,'check.dxf'),E.dxf(pages));
    fs.writeFileSync(path.join(dir,'check.svg'),E.svg(page));
    const check = spawnSync('python',['-c',`
import fitz, ezdxf, xml.etree.ElementTree as ET
ET.parse('check.svg')
pdf=fitz.open('check.pdf')
assert len(pdf)==2 and not pdf.is_repaired
for p in pdf:
    assert abs(p.rect.width*25.4/72-297)<0.001 and abs(p.rect.height*25.4/72-210)<0.001
    text=p.get_text()
    for s in ('Ø25 K7','한글','무단','배포','검토','데이텀'):
        assert s in text, (s,text)
    assert not p.get_images()
    assert len(p.get_drawings()) >= 3
    p.get_pixmap(matrix=fitz.Matrix(1.5,1.5)).save('sheet%d.png'%p.number)
d=ezdxf.readfile('check.dxf')
assert d.dxfversion=='AC1021' and d.units==4
audit=d.audit()
for item in audit.errors+audit.fixes: print(item.code,item.message)
assert not audit.errors and not audit.fixes
m=d.modelspace()
assert len(m.query('HATCH'))==4
assert len(m.query('TEXT[layer=="REDUCT_WATERMARK"]'))==2
assert m.query('TEXT[layer=="REDUCT_WATERMARK"]')[0].dxf.text=='무단 사용 및 배포 금지'
assert len(m.query('LWPOLYLINE[layer=="HIDDEN"]'))==2
assert m.query('LWPOLYLINE[layer=="HIDDEN"]')[1].get_points()[0][:2]==(407,140)
assert m.query('TEXT[layer=="DIM"]')[1].dxf.rotation==90
`],{cwd:dir,encoding:'utf8'});
    assert.equal(check.status,0,check.stdout+check.stderr);
  } finally {if(!process.env.DRAWING_QA_DIR) fs.rmSync(dir,{recursive:true,force:true});}
});
