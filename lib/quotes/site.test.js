'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname,'../..');
const load = name => fs.readFileSync(path.join(root,name),'utf8').replace(/\r\n/g,'\n');

test('home and the original quote URL serve the same application and local assets',()=>{
  const home = load('index.html');
  assert.equal(home,load('quotes/index.html'));
  const nav = home.match(/<nav[^>]*>([\s\S]+?)<\/nav>/)[1];
  assert.deepEqual([...nav.matchAll(/href="([^"]+)"/g)].map(m=>m[1]),
    ['#board','#mine','#guide','/design','/optimization','#cases']);
  for (const [,asset] of home.matchAll(/(?:href|src)="(\/quotes\/[^"?#]+)/g)) {
    assert.ok(fs.existsSync(path.join(root,asset)),asset);
  }
  for (const file of ['design.html','optimization/index.html']) {
    const page = load(file);
    assert.match(page,/href="\/">견적 게시판<\/a>/);
    assert.match(page,/id="contactForm"/);
    for(const [,id] of page.matchAll(/href="\/(?:design|optimization)#([a-z-]+)"/g)){
      assert.ok(page.includes('id="'+id+'"'),file+' section '+id);
    }
  }
  const manifest = JSON.parse(load('quotes/manifest.webmanifest'));
  assert.equal(manifest.start_url,'/');
  assert.equal(manifest.scope,'/');
});

test('each portfolio item has a unique ID, filter, preview and all its local photos',()=>{
  const code = load('quotes/cases.js');
  const {caseProjects,caseFilters} = vm.runInNewContext(code+'\n;({caseProjects,caseFilters})',{},{timeout:1000});
  const files = new Set();
  const ids = new Set();
  for (const {id,title,category,kind,photos} of caseProjects) {
    assert.match(id,/^[a-z-]+$/);
    assert(!ids.has(id));
    ids.add(id);
    assert(title && caseFilters.includes(category));
    assert(['','cnc','print','mold','tooling','pcb','design'].includes(kind));
    assert(Number.isInteger(photos) && photos>0);
    files.add(id+'.webp');
    for(let i=1;i<=photos;i++) files.add(id+'-'+i+'.webp');
  }
  const dir=path.join(root,'quotes/work');
  assert.deepEqual(fs.readdirSync(dir).sort(),[...files].sort());
  for (const file of files) {
    const header=fs.readFileSync(path.join(dir,file));
    assert.equal(header.toString('ascii',8,12),'WEBP',file);
    assert.equal(header.readUInt32LE(4)+8,header.length,file);
  }
});
