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
  const checkAssets = page=>{
    for (const [,asset] of page.matchAll(/(?:href|src)="(\/quotes\/[^"?#]+)/g)) {
      assert.ok(fs.existsSync(path.join(root,asset)),asset);
    }
  };
  assert.match(home,/src="\/quotes\/shared-nav\.js/);
  const {servicePath} = vm.runInNewContext(load('quotes/shared-nav.js')+'\n;window.redNav',
    {window:{},location:{search:''},URLSearchParams},{timeout:1000});
  for (const lang of ['ko','en','ja']) {
    for (const view of ['design','optimization']) {
      const prefix = lang==='ko'?'':'/'+lang;
      const route = view==='design'?prefix||'/design':prefix+'/optimization';
      assert.equal(servicePath(view,lang),route);
      const file = route==='/design'?'design.html':route.slice(1)+'/index.html';
      const page = load(file);
      assert.ok(page.includes('<html lang="'+lang+'">'),file);
      assert.ok(page.includes('<div id="serviceNav" data-view="'+view+'"></div>'),file);
      assert.doesNotMatch(page,/<(?:header|nav)\b[^>]*(?:siteHeader|business-mode-tabs)/,file);
      assert.match(page,/href="\/quotes\/service-nav\.css/,file);
      const scripts = [...page.matchAll(/<script defer src="([^"?]+)/g)].map(m=>m[1]);
      const shared = scripts.indexOf('/quotes/shared-nav.js');
      assert.ok(shared>=0 && scripts.indexOf('/quotes/service-nav.js')>shared,file);
      checkAssets(page);
      assert.match(page,/id="contact"/,file);
      if (lang==='ko') assert.match(page,/id="contactForm"/,file);
      for(const [,destination,id] of page.matchAll(/<a\b[^>]*href="([^"#]*)#([\w-]+)"/g)){
        if (!destination || destination.replace(/\/$/,'')===route) {
          assert.ok(page.includes('id="'+id+'"'),file+' section '+id);
        }
      }
    }
  }
  checkAssets(home);
  const manifest = JSON.parse(load('quotes/manifest.webmanifest'));
  assert.equal(manifest.start_url,'/');
  assert.equal(manifest.scope,'/');
});

test('each portfolio item has a unique ID, filter, preview and all its local photos',()=>{
  const code = load('quotes/cases.js');
  const caseProjects = JSON.parse(load("lib/quotes/cases.json"));
  const caseFilters = vm.runInNewContext(code+'\n;caseFilters',{},{timeout:1000});
  const files = new Set();
  const ids = new Set();
  for (const {id,title,category,kind,photos} of caseProjects) {
    assert.match(id,/^[a-z-]+$/);
    assert(!ids.has(id));
    ids.add(id);
    assert(title && caseFilters.includes(category));
    assert(['','cnc','print','mold','tooling','pcb','design'].includes(kind));
    assert(Array.isArray(photos) && photos.length>0);
    files.add(id+'.webp');
    for(const photo of photos) files.add(photo+'.webp');
  }
  const dir=path.join(root,'quotes/work');
  assert.deepEqual(fs.readdirSync(dir).sort(),[...files].sort());
  for (const file of files) {
    const header=fs.readFileSync(path.join(dir,file));
    assert.equal(header.toString('ascii',8,12),'WEBP',file);
    assert.equal(header.readUInt32LE(4)+8,header.length,file);
  }
});
