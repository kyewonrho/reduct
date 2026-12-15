'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname,'../..');
const read = file => fs.readFileSync(path.join(root,file),'utf8').replace(/\r\n/g,'\n');
const entry = read('quotes/display.js');

function visit(page,small=true,stored='',blocked=false) {
  const result = {stored};
  const location = {href:'https://www.reduct.co.kr'+page,replace:url=>{result.redirect=new URL(url)}};
  const sessionStorage = {
    getItem(){if(blocked)throw Error('disabled');return stored},
    setItem(key,value){if(blocked)throw Error('disabled');result.stored=value}
  };
  const history = {replaceState:(_state,_title,url)=>{result.cleaned=new URL(url)}};
  const window={};
  vm.runInNewContext(entry,{window,sessionStorage,history,URL,location,matchMedia:()=>({matches:small})},{timeout:1000});
  return {...result,...window.redDisplay};
}

test('small-screen visitors receive the touch app, preserving language, campaign and deep links',()=>{
  for(const path of ['/','/quotes','/quotes/']){
    for(const hash of ['','#board','#cases','#staff/cases','#write/pcb','#view/125/new','#login/write/mold']){
      const page=path+'?lang=ja&utm_source=share'+hash;
      const {mobile,redirect}=visit(page);
      assert.equal(mobile,true);
      assert.equal(redirect.href,'https://www.reduct.co.kr/m?lang=ja&utm_source=share'+hash);
      assert.equal(visit(page,false).redirect,undefined);
    }
  }
  for(const page of ['/m','/m/','/#about','/?career_submitted=1','/en','/ja/optimization','/design']){
    assert.equal(visit(page).redirect,undefined,page);
  }
  assert.equal(visit('/#write/cnc',true,'',true).redirect.href,'https://www.reduct.co.kr/m#write/cnc');
});

test('explicit layout choices take priority, work without a redirect loop and remain local to the tab',()=>{
  const pc=visit('/?lang=en&layout=desktop#mine',true);
  assert.equal(pc.mobile,false);
  assert.equal(pc.stored,'desktop');
  assert.equal(pc.cleaned.href,'https://www.reduct.co.kr/?lang=en#mine');
  assert.equal(visit('/quotes',true,pc.stored).redirect,undefined);
  assert.equal(visit('/m?layout=desktop#requests').redirect.href,'https://www.reduct.co.kr/#board');
  const touch=visit('/m?layout=mobile#cases',false,pc.stored);
  assert.equal(touch.mobile,true);
  assert.equal(touch.stored,'mobile');
  assert.equal(touch.cleaned.hash,'#cases');
  assert.equal(visit('/design',false,touch.stored).mobile,true);
  assert.equal(visit('/m',false).stored,'mobile');
  assert.equal(visit('/m',true,'desktop').mobile,true);
});

test('the dedicated mobile shell has its own board views and uses the same account, order and portfolio modules',()=>{
  const html=read('m/index.html'),home=read('index.html');
  assert.match(html,/<body class="mobile-app">/);
  assert.match(html,/id="touchShell"/);
  assert.match(html,/src="\/m\/board-mobile.js/);
  assert.doesNotMatch(home,/\/m\/board-mobile/);
  for(const [,asset] of html.matchAll(/(?:href|src)="(\/(?:m|quotes)\/[^"?#]+)/g)){
    assert.ok(fs.existsSync(path.join(root,asset)),asset);
  }
  for(const script of ['display','shared-nav','i18n','board','catalog','estimate','order','cases','case-editor']){
    const tag=home.match(new RegExp('src="/quotes/'+script+'\\.js[^"]*"'))[0];
    assert.ok(html.includes(tag),script);
  }
  assert.ok(html.indexOf('touch-nav.js')<html.indexOf('i18n.js'));
  assert.ok(html.indexOf('board-mobile.js')<html.indexOf('i18n.js'));
  assert.ok(html.indexOf('i18n.js')<html.indexOf('/quotes/board.js'));
});
