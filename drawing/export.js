/* REDUCT vector exporters. Page coordinates are A4 landscape millimetres from top left. */
;(function () {
  'use strict';

  const W = 297, H = 210, GAP = 20;
  const mm = 72 / 25.4;
  const num = n => {
    if (!Number.isFinite(n) || Math.abs(n) > 1e8) throw new RangeError('유효하지 않은 도면 좌표입니다.');
    return String(+n.toFixed(6));
  };
  const clean = value => String(value ?? '').normalize('NFC').replace(/[\x00-\x1f\x7f]/g, ' ');
  const xml = s => clean(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  const layer = o => clean(o.layer || (o.type === 'text' ? 'TEXT' : 'VISIBLE')).replace(/[^\w가-힣.-]/g,'_').slice(0,100);
  function color(o) {
    const raw = String(o.color || '').toLowerCase();
    if (/^#[\da-f]{3}$/.test(raw)) return raw.replace(/[\da-f]/g,c=>c+c);
    return /^#[\da-f]{6}$/.test(raw) ? raw : '#111111';
  }
  function validate(pages) {
    if (!Array.isArray(pages) || !pages.length) throw new Error('출력할 도면이 없습니다.');
    for (const page of pages) {
      if (!Array.isArray(page) || !page.length) throw new Error('빈 도면은 출력할 수 없습니다.');
      for (const o of page) {
        if (o.type === 'text') {
          [o.x,o.y,o.size ?? 3,o.angle ?? 0,o.maxWidth ?? 1].forEach(num);
          if (o.size <= 0 || o.maxWidth <= 0) throw new RangeError('문자 크기 또는 폭을 확인하세요.');
        } else if (o.type === 'line' && Array.isArray(o.points) && o.points.length >= (o.fill ? 3 : 2)) {
          for (const [x,y] of o.points) { num(x); num(y); }
          num(o.width ?? 0.2);
          if (o.width < 0 || (o.dash && (!Array.isArray(o.dash) || o.dash.some(n=> !Number.isFinite(n) || n <= 0))))
            throw new RangeError('선 두께 또는 패턴을 확인하세요.');
        } else throw new Error('출력할 수 없는 도면 요소입니다.');
      }
    }
  }

  // Helvetica advance widths (1/1000 em). Korean glyphs use a full em.
  const widths = [
    278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,
    556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,
    1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,
    667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,
    333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,
    556,556,333,500,278,556,500,722,500,500,500,334,260,334,584
  ];
  const extraWidths = {'Ø':778,'⌀':778,'°':400,'±':584,'−':584,'·':278,'×':584,'–':556,'—':1000,'µ':556};
  function textWidth(text, size=3) {
    let w = 0;
    for (const c of clean(text)) w += widths[c.charCodeAt(0)-32] ?? extraWidths[c] ?? 1000;
    return w * size / 1000;
  }
  function label(o) {
    const size = o.size ?? 3, text = clean(o.text);
    const w = textWidth(text,size);
    const scale = w && o.maxWidth && o.maxWidth < w ? o.maxWidth/w : 1;
    const align = ['start','middle','end'].includes(o.align) ? o.align : 'start';
    const h = align === 'middle' ? 1 : align === 'end' ? 2 : 0;
    return {size,text,align,h,scale,w:w*scale,angle:o.angle ?? 0};
  }

  function svg(page) {
    validate([page]);
    const lines = ['<svg xmlns="http://www.w3.org/2000/svg" width="297mm" height="210mm" viewBox="0 0 297 210" font-family="Arial, Malgun Gothic, Noto Sans KR, sans-serif" stroke-linejoin="round" stroke-linecap="round">',
      '<rect width="297" height="210" fill="white"/>'];
    for (const o of page) {
      const meta = 'data-layer="'+layer(o)+'"';
      const c = color(o);
      if (o.type === 'text') {
        const {size,text,align,scale,w,angle} = label(o);
        const fit = scale<1 ? ' textLength="'+num(w)+'" lengthAdjust="spacingAndGlyphs"' : '';
        lines.push('<text '+meta+' transform="translate('+num(o.x)+' '+num(o.y)+') rotate('+num(angle)+')" fill="'+c+
          '" font-size="'+num(size)+'" text-anchor="'+align+'" dominant-baseline="central" xml:space="preserve"'+fit+'>'+xml(text)+'</text>');
      } else {
        const points = o.points.map(([x,y]) => num(x)+','+num(y)).join(' ');
        const dash = o.dash?.length ? ' stroke-dasharray="'+o.dash.map(num).join(' ')+'"' : '';
        lines.push(o.fill ? '<polygon '+meta+' points="'+points+'" fill="'+c+'"/>' :
          '<polyline '+meta+' points="'+points+'" fill="none" stroke="'+c+'" stroke-width="'+num(o.width ?? 0.2)+'"'+dash+'/>');
      }
    }
    return lines.join('\n')+'\n</svg>';
  }

  // ASCII PDF syntax only, so character offsets equal xref byte offsets.
  // Western text is WinAnsi. The Korean Type0 font uses predefined Adobe-Korea1
  // CMaps. Viewers require Korean CID font support or a local font substitute.
  function pdfText(o) {
    const {text,size,scale,h,w,angle} = label(o);
    const a = angle * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    const runs = [];
    for (const ch of text) {
      const value = ({'⌀':216,'−':45,'–':150,'—':151,'…':133,'’':146,'“':147,'”':148})[ch] ?? ch.codePointAt(0);
      if (value > 65535) throw new Error('PDF에 지원되지 않는 문자가 있습니다. '+ch);
      const font = value<=255 ? 'F1' : 'F2';
      if (!runs.length || runs[runs.length-1].font !== font) runs.push({font,hex:''});
      runs[runs.length-1].hex += value.toString(16).padStart(font==='F1' ? 2 : 4,'0');
    }
    return [c,-s,s,c,o.x,H-o.y].map(num).join(' ')+' cm\nBT '+
      num(scale)+' 0 0 1 '+num(-h*w/2)+' '+num(-0.35*size)+' Tm '+
      runs.map(r=>'/'+r.font+' '+num(size)+' Tf <'+r.hex+'> Tj').join(' ')+' ET';
  }
  function content(page) {
    const out = [num(mm)+' 0 0 '+num(mm)+' 0 0 cm 1 J 1 j'];
    for (const o of page) {
      const rgb = color(o).slice(1).match(/../g).map(pair=>num(parseInt(pair,16)/255)).join(' ');
      out.push('q '+rgb+(o.fill || o.type==='text' ? ' rg' : ' RG'));
      if (o.type==='text') out.push(pdfText(o));
      else {
        if (!o.fill) {
          out.push(num(o.width ?? 0.2)+' w');
          if (o.dash?.length) out.push('['+o.dash.map(num).join(' ')+'] 0 d');
        }
        out.push(o.points.map(([x,y],i)=>num(x)+' '+num(H-y)+(i?' l':' m')).join(' ')+(o.fill?' h f':' S'));
      }
      out.push('Q');
    }
    return out.join('\n')+'\n';
  }
  function pdf(pages) {
    validate(pages);
    const objects = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Count '+pages.length+' /Kids ['+pages.map((_,i)=>(7+i*2)+' 0 R').join(' ')+'] >>',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
      '<< /Type /Font /Subtype /Type0 /BaseFont /HYGothic-Medium /Encoding /UniKS-UCS2-H /DescendantFonts [5 0 R] >>',
      '<< /Type /Font /Subtype /CIDFontType0 /BaseFont /HYGothic-Medium /CIDSystemInfo << /Registry (Adobe) /Ordering (Korea1) /Supplement 2 >> /FontDescriptor 6 0 R /DW 1000 /W [1 94 500] >>',
      '<< /Type /FontDescriptor /FontName /HYGothic-Medium /Flags 4 /FontBBox [-6 -145 1003 880] /ItalicAngle 0 /Ascent 752 /Descent -142 /CapHeight 737 /StemV 58 >>'
    ];
    for (const page of pages) {
      const data = content(page);
      objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 '+num(W*mm)+' '+num(H*mm)+'] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents '+(objects.length+2)+' 0 R >>');
      objects.push('<< /Length '+data.length+' >>\nstream\n'+data+'endstream');
    }
    let doc = '%PDF-1.7\n';
    const offsets = ['0000000000 65535 f '];
    objects.forEach((body,i) => {
      offsets.push(String(doc.length).padStart(10,'0')+' 00000 n ');
      doc += (i+1)+' 0 obj\n'+body+'\nendobj\n';
    });
    const xref = doc.length;
    doc += 'xref\n0 '+offsets.length+'\n'+offsets.join('\n')+'\ntrailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';
    return new TextEncoder().encode(doc);
  }

  // R2007 UTF-8 model-space sheets, not a 1:1 CAM profile. Text remains editable.
  const weights = [0,5,9,13,15,18,20,25,30,35,40,50,53,60,70,80,90,100,106,120,140,158,200,211];
  function weight(width) {
    const w = 100*(width ?? 0.2);
    return weights.reduce((a,b)=>Math.abs(b-w)<Math.abs(a-w)?b:a);
  }
  function dxf(pages) {
    validate(pages);
    const layers = new Set(['0','REDUCT_WATERMARK','SHEET_NOTE']);
    const patterns = new Map();
    for (const page of pages) for (const o of page) {
      layers.add(layer(o));
      if (o.dash?.length && !patterns.has(o.dash.join(','))) {
        const d = o.dash.length%2 ? o.dash.concat(o.dash) : o.dash;
        patterns.set(o.dash.join(','), {name:'DASH_'+patterns.size,d});
      }
    }
    const out = [];
    const put = (...tags) => {
      for (let i=0;i<tags.length;i+=2) out.push(String(tags[i]).padStart(3,' '),String(tags[i+1]));
    };
    let next = 16;
    const id = () => (next++).toString(16).toUpperCase();
    const xmax = (W+GAP)*pages.length-GAP;
    put(0,'SECTION',2,'HEADER',9,'$ACADVER',1,'AC1021',9,'$DWGCODEPAGE',3,'ANSI_949',
      9,'$INSUNITS',70,4,9,'$MEASUREMENT',70,1,9,'$LUNITS',70,2,9,'$LUPREC',70,4,
      9,'$EXTMIN',10,0,20,-10,30,0,9,'$EXTMAX',10,xmax,20,H,30,0,
      9,'$HANDSEED',5,'NEXT_HANDLE',0,'ENDSEC',0,'SECTION',2,'TABLES');
    const seed = out.indexOf('NEXT_HANDLE');
    function table(kind,rec,entries) {
      const owner = id();
      put(0,'TABLE',2,kind,5,owner,330,0,100,'AcDbSymbolTable',70,entries.length);
      for (const [name,handle,...data] of entries) {
        put(0,kind,5,handle || id(),330,owner,100,'AcDbSymbolTableRecord',100,'AcDb'+rec+'TableRecord',2,name,70,0,...data);
      }
      put(0,'ENDTAB');
    }
    table('VPORT','Viewport',[['*Active',null,10,0,20,0,11,1,21,1,12,xmax/2,22,100,16,0,26,0,36,1,40,Math.max(233,0.8*xmax),41,1.4]]);
    const types = [{name:'ByBlock',d:[]},{name:'ByLayer',d:[]},{name:'Continuous',d:[]},...patterns.values()];
    table('LTYPE','Linetype',types.map(({name,d})=>[name,null,3,'',72,65,73,d.length,40,num(d.reduce((a,b)=>a+b,0)),
      ...d.flatMap((v,i)=>[49,num(i%2 ? -v : v),74,0])]));
    table('LAYER','Layer',[...layers].map(name=>[name,null,62,name==='REDUCT_WATERMARK'?254:7,6,'Continuous',370,-3]));
    table('STYLE','TextStyle',[['Standard',null,40,0,41,1,50,0,71,0,42,2.5,3,'arial.ttf',4,''],
      ['REDUCT_KR',null,40,0,41,1,50,0,71,0,42,2.5,3,'malgun.ttf',4,'']]);
    table('APPID','RegApp',[['ACAD']]);
    const spaces = [['*Model_Space',id()],['*Paper_Space',id()]];
    table('BLOCK_RECORD','Block',spaces);
    put(0,'ENDSEC',0,'SECTION',2,'BLOCKS');
    for (const [name,owner] of spaces) {
      put(0,'BLOCK',5,id(),330,owner,100,'AcDbEntity',8,'0',100,'AcDbBlockBegin',2,name,70,0,10,0,20,0,30,0,3,name,1,'',
        0,'ENDBLK',5,id(),330,owner,100,'AcDbEntity',8,'0',100,'AcDbBlockEnd');
    }
    put(0,'ENDSEC',0,'SECTION',2,'ENTITIES');
    function entity(o,offset) {
      const type = o.type==='text' ? 'TEXT' : o.fill ? 'HATCH' : 'LWPOLYLINE';
      put(0,type,5,id(),330,spaces[0][1],100,'AcDbEntity',8,layer(o));
      const rgb = parseInt(color(o).slice(1),16);
      if (rgb>0x333333) put(420,rgb);
      const x = value => num(value+offset), y = value => num(H-value);
      if (type==='TEXT') {
        const {text,size,scale,h,angle} = label(o);
        // Escape user-entered CAD control codes in single-line TEXT.
        const s = text.replace(/\\/g,'\\U+005C').replace(/%%/g,'\\U+0025\\U+0025');
        put(100,'AcDbText',10,x(o.x),20,y(o.y),30,0,40,num(size*0.70),1,s,
          7,/[^\x00-\xff]/.test(text)?'REDUCT_KR':'Standard',41,num(scale),50,num(-angle),72,h,
          11,x(o.x),21,y(o.y),31,0,100,'AcDbText',73,2);
      } else if (type==='HATCH') {
        const pts = o.points, a = pts[0], b = pts[pts.length-1];
        const n = pts.length - Number(a[0]===b[0] && a[1]===b[1]);
        if (n<3) throw new Error('면의 꼭짓점이 부족합니다.');
        put(100,'AcDbHatch',10,0,20,0,30,0,210,0,220,0,230,1,2,'SOLID',70,1,71,0,91,1,92,3,72,0,73,1,93,n);
        for (let i=0;i<n;i++) put(10,x(pts[i][0]),20,y(pts[i][1]));
        put(97,0,75,0,76,1,98,0);
      } else {
        if (o.dash?.length) put(6,patterns.get(o.dash.join(',')).name);
        put(370,weight(o.width),100,'AcDbPolyline',90,o.points.length,70,128);
        for (const [u,v] of o.points) put(10,x(u),20,y(v));
      }
    }
    pages.forEach((page,i)=>{
      const offset = (W+GAP)*i;
      for (const o of page) entity(o,offset);
      entity({type:'text',x:0,y:H+5,size:3,layer:'SHEET_NOTE',
        text:'SHEET '+(i+1)+' / '+pages.length+'    PAPER mm  |  CHECK VIEW SCALE  |  DO NOT SCALE OR USE FOR CAM'},offset);
    });
    put(0,'ENDSEC',0,'EOF');
    out[seed] = id();
    return out.join('\r\n')+'\r\n';
  }

  // The browser's PDF and SVG go through the composite renderer only.
  if (typeof module==='object' && module.exports) module.exports = Object.freeze({pdf,dxf,svg,textWidth,validate});
  if (typeof window!=='undefined') window.ReductExport = Object.freeze({dxf,textWidth,validate});
})();
