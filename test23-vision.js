(()=>{
'use strict';
let worker,busy=Promise.resolve(),offline=false;
const {max,min,round,abs}=Math;
function stop(){worker?.terminate();worker=null;offline=false}
async function infer(c,limit=1344){
 if(offline)throw Error('모델 로딩 실패');
 const image=await createImageBitmap(c);
 return new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>fail('시간 초과'),150000);
  function fail(reason){clearTimeout(timer);stop();offline=true;reject(Error(reason))}
  try{
   worker??=new Worker('test23-vision-worker.js?v=23dev');
   worker.onerror=e=>fail(e.message||'실행 실패');
   worker.onmessage=({data})=>{clearTimeout(timer);if(data.error)fail(data.error);else resolve(data.rows)};
   worker.postMessage({im:image,limit},[image])
  }catch(e){image.close();fail(e.message)}
 })
}
const norm=t=>t.replace(/\s/g,'').toLowerCase();
async function check(c,b){
 const scale=min(4,48/b.h,2100/b.w),w=round(b.w*scale),h=round(b.h*scale);
 const crop=Engine.make(w+40,h+40),ctx=crop.getContext('2d');
 ctx.fillStyle='#fff';ctx.fillRect(0,0,w+40,h+40);
 const p=c.getContext('2d').getImageData(b.x,b.y,b.w,b.h).data;
 let sum=0;for(let i=1;i<p.length;i+=4)sum+=p[i]
 ctx.filter=(sum*4/p.length<128?'invert(1) ':'')+'grayscale(1) contrast(160%)';
 ctx.drawImage(c,b.x,b.y,b.w,b.h,20,20,w,h);
 const rows=await JiniOCR.read(crop,7);
 if(!rows.length)return;
 const other=rows.map(r=>r.text).join(' '),score=min(...rows.map(r=>r.confidence));
 if(norm(other)===norm(b.text)){b.confidence=max(b.confidence,score);return}
 if(score>=75&&score>b.confidence+10&&(!/[가-힣]/.test(b.text)||/[가-힣]/.test(other))&&!/\d/.test(b.text)){
  b.text=other;b.confidence=score
 }
 b.disputed=true
}
function overlap(a,b){return JiniInk.intersect(a,b)/max(1,min(a.w*a.h,b.w*b.h))}
async function isolated(c,raw,scan){
 const w=c.width,h=c.height,src=c.getContext('2d').getImageData(0,0,w,h).data,mask=new Uint8Array(w*h);
 for(let i=0;i<mask.length;i++)if(src[i*4+1]>207&&src[i*4+2]>166&&src[i*4]>212)mask[i]=1;
 const candidates=[],added=[];
 PixelOps.components(mask,w,h,10,round(h*h*.003),p=>{
  const W=p.r-p.x,H=p.b-p.y;
  if(H<h*.012||H>h*.087||W<.21*H||W>H*.93||p.count<.16*W*H||p.count>.78*W*H)return;
  const a={x:p.x,y:p.y,w:W,h:H};
  if(raw.some(b=>b.text&&b.confidence>=65&&overlap(b,a)>.3))return;
  const nearby=raw.some(b=>b.text&&b.confidence>=70&&b.y>=p.b-H*.18&&b.y<p.b+H*1.4&&abs(b.x+b.w/2-p.x-W/2)<H*.7&&b.h>H*.63&&b.h<3*H);
  if(!nearby)return;
  let bright=0;
  for(let j=p.y;j<p.b;j++)for(const x of [p.x-2,p.r+1])if(src[(j*w+x)*4+1]>180)bright++;
  if(bright>H*.8)return;
  candidates.push(a)
 });
 for(const a of candidates.slice(0,18)){
  const votes={};
  for(const fraction of [.21,.32,.13]){
   const pad=max(2,round(a.h*fraction)),crop=Engine.make(a.w+pad*2,a.h+pad*2);
   crop.getContext('2d').drawImage(c,pad-a.x,pad-a.y);
   const r=(await scan(crop))[0];
   if(!r||!/^\d$/.test(r.text)||r.confidence<81)continue;
   if(votes[r.text]&&max(votes[r.text],r.confidence)>=92){
    added.push({...a,text:r.text,confidence:min(r.confidence,votes[r.text]),digit:true,prob:1});break
   }
   votes[r.text]=r.confidence
  }
 }
 return added
}
// Normalize line boxes before comparing neighbouring baselines.
// Exclude paper and frame pixels outside the oriented strip from the mask.
function lineInk(b,src,W,H,dots){
 const x=b.x+b.w/2,y=b.y+b.h/2,r=b.angle*Math.PI/180,co=Math.cos(r),si=Math.sin(r);
 const points=[],samples=[];
 for(let j=b.y;j<Math.min(H,b.y+b.h);j++)for(let i=b.x;i<Math.min(W,b.x+b.w);i++){
  const dx=i+.5-x,dy=j+.5-y;
  if(abs(dx*co+dy*si)>b.rw/2||abs(dy*co-dx*si)>b.rh*.47)continue;
  const k=j*W+i;points.push(k);samples.push(src[4*k+1])
 }
 samples.sort((a,b)=>a-b);
 const avg=samples[Math.floor(samples.length*.64)];
 const light=avg>=130;
 const ref=samples[Math.floor(samples.length*(light?.84:.16))];
 for(const k of points)if((src[k*4+1]-ref)*(light?-1:1)>32)dots.push(k);
}
function duplicate(a,b){
 if(!a.oriented||!b.oriented||abs(a.angle-b.angle)>5)return overlap(a,b)>.66;
 const r=b.angle*Math.PI/180;
 return abs((a.y+a.h/2-b.y-b.h/2)*Math.cos(r)-(a.x+a.w/2-b.x-b.w/2)*Math.sin(r))<.48*min(a.rh,b.rh)&&overlap(a,b)>.55
}
async function process(s,c,cells,status,summary,tiltedLayers){
 status('한국어 AI로 글자 위치 분석 중 · 첫 실행 시 모델 다운로드');
 const run=busy.then(()=>infer(c));busy=run.catch(()=>{});
 let raw=await run;
 const scan=image=>{const r=busy.then(()=>infer(image,-1));busy=r.catch(()=>{});return r};
 const arc=await JiniArc.read(c,status,[],scan).catch(()=>({areas:[],boxes:[],dots:[]}));
 // A false circular reading of a few words must not suppress a long
 // straight heading. Resolve ownership per arc, not per slide.
 const blocked=new Set();
 for(const a of arc.boxes)if(raw.some(b=>!b.angle&&b.confidence>=83&&
   b.w>max(7*b.h,1.45*a.w)&&JiniInk.intersect(a,b)>.25*a.w*a.h))blocked.add(a.arcLine);
 if(blocked.size){
  arc.boxes=arc.boxes.filter(a=>!blocked.has(a.arcLine));
  arc.areas=arc.boxes.map(({x,y,w,h})=>({x,y,w,h}));
  arc.dots=arc.dots.filter(i=>arc.areas.some(a=>i%c.width>=a.x-3&&i%c.width<a.x+a.w+3&&
    Math.floor(i/c.width)>=a.y-3&&Math.floor(i/c.width)<a.y+a.h+3));
  s.trace.push('직선 글줄 우선 복원 '+blocked.size+'곳')
 }
 const onArc=b=>arc.areas.some(a=>overlap(a,b)>.28);
 if(arc.boxes.length){
  raw=raw.filter(b=>!onArc(b));
  s.trace.push('원호 회전 글상자 '+arc.boxes.length+'개');
  s.warnings.push('원형 글자의 띄어쓰기와 숫자를 확인하세요')
 }
 const numbers=await isolated(c,raw,scan).catch(()=>[]);
 raw.push(...numbers);
 // Dense strokes in a bold heading can resemble a row of very narrow
 // cells. A single band cannot clip a much wider, confident OCR line.
 const falseTables=new Set();
 for(const b of raw){
  if(b.confidence<80||b.w<2*b.h||b.angle)continue;
  for(const a of cells){
   if(a.table==null||a.w>b.w*.48||JiniInk.intersect(a,b)<.55*a.w*a.h)continue;
   const group=cells.filter(t=>t.table===a.table);
   if(group.every(t=>t.row===a.row)&&group.filter(t=>JiniInk.intersect(t,b)>.5*t.w*t.h).length>=2)
    falseTables.add(a.table)
  }
 }
 if(falseTables.size){
  cells=cells.filter(a=>!falseTables.has(a.table));
  s.trace.push('글줄 내부의 잘못된 표 경계 제외 '+falseTables.size+'곳')
 }
 if(numbers.length)s.trace.push('독립 숫자 '+numbers.length+'개');
 const rows=[],pending=[],reads=[],src=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
 let comparisons=0;
 for(const b of raw.sort((a,b)=>b.confidence-a.confidence)){
  if(rows.some(a=>duplicate(a,b)))continue;
  if((b.confidence<88||/\(\s*\)|\d[.,]\d|\d%/.test(b.text))&&!b.oriented&&comparisons<16){
   status('숫자 및 불확실한 글줄 교차 확인 '+(++comparisons));
   try{await check(c,b)}catch{b.disputed=true}
  }
  if(!b.text||b.confidence<64||!/[가-힣a-zA-Z0-9]/.test(b.text)||b.text.length===1&&b.confidence<86){pending.push(b);continue}
  b.cell=cells.find(a=>b.x+b.w/2>=a.x&&b.x+b.w/2<a.x+a.w&&b.y+b.h/2>=a.y&&b.y+b.h/2<a.y+a.h&&
    JiniInk.intersect(a,b)>=.8*b.w*b.h&&a.w>=b.w*.9&&a.h>=b.h*.78);
  if(b.cell&&cells.filter(a=>JiniInk.intersect(a,b)>.2*b.w*b.h).length>1){pending.push(b);continue}
  rows.push(b)
 }
 if(!rows.length&&!arc.boxes.length)return false;
 status('본문과 표 글상자 생성 및 배경 복원');
 const layers=[...arc.boxes],erase=[];
 for(const cell of [undefined,...cells]){
  const group=rows.filter(b=>b.cell===cell).sort((a,b)=>a.y-b.y||a.x-b.x);
  if(!group.length)continue;
  const pieces=group.map(b=>{
   const style=Precise.style(src,c.width,c.height,b);
   if(b.digit){style.color="#fff2df";style.weight=700;style.size=b.h*1.18}
   if(b.angle)return tiltedLayers({boxes:[{...style,x:b.x+(b.w-b.rw)/2,y:b.y+(b.h-b.rh)/2,w:b.rw,h:b.rh,text:b.text,rotation:b.angle}]})[0];
   const layer=Precise.textLayer({...style,x:b.x,y:b.y,w:b.w,h:b.h,text:b.text});
   layer.confidence=b.confidence;layer.needsReview=b.disputed||b.confidence<90;
   return layer
  });
  const merged=[...JiniParagraph.merge(pieces.filter(a=>!a.tiltBox)),...pieces.filter(a=>a.tiltBox)];
  for(const l of merged){
   if(cell)l.cell=cell;
   if(group.some(r=>(r.disputed||r.confidence<90)&&overlap(l,r)>.45))l.needsReview=true;
   layers.push(l)
  }
  if(cell)reads.push({cell,text:merged.map(l=>l.text).join('\n'),lines:group});
  erase.push(...group.map(b=>{
   if(!cell)return b;
   const x=max(cell.x+3,b.x),y=max(cell.y+3,b.y);
   return {...b,x,y,w:min(cell.x+cell.w-3,b.x+b.w)-x,h:min(cell.y+cell.h-3,b.y+b.h)-y,protectedCell:true}
  }).filter(b=>b.w>0&&b.h>0))
 }
 const audit={checked:0,repaired:0,before:0,after:0,unresolved:0};
 status('글줄 연결 · 배경색 검사 및 재복원');
 const dots=[];
 for(const b of erase)if(b.oriented)lineInk(b,src,c.width,c.height,dots);
 let bg=JiniInk.erase(c,erase.filter(b=>!b.oriented),[arc,{dots}],audit);
 // Search the restored slide once more at a different resolution. Only erase
 // a new region when a matching editable text box has been made.
 status('복원 배경에서 남은 글자 재검사');
 let more=0;
 try{
  const second=busy.then(()=>infer(bg,960));busy=second.catch(()=>{});
  const found=await second,extra=[],repair=new Set();
  for(const b of found){
   if(b.oriented||onArc(b)||b.confidence<70||!/[가-힣0-9A-Za-z]{2}/.test(b.text))continue;
   const owner=rows.find(a=>overlap(a,b)>.56&&!a.angle&&a.text.length>1);
   if(owner&&b.confidence>=81&&/[가-힣A-Za-z0-9]{2}/.test(b.text)&&
      [...norm(b.text)].filter(ch=>norm(owner.text).includes(ch)).length>=2){
    repair.add(owner);continue
   }
   if(rows.some(a=>overlap(a,b)>.32)||extra.some(a=>overlap(a,b)>.32)){pending.push(b);continue}
   if(b.confidence<91||cells.some(a=>JiniInk.intersect(a,b)>.14*b.w*b.h)){pending.push(b);continue}
   const style=Precise.style(src,c.width,c.height,b);
   const layer=Precise.textLayer({...style,x:b.x,y:b.y,w:b.w,h:b.h,text:b.text});
   layer.needsReview=true;layer.confidence=b.confidence;
   extra.push(b);layers.push(layer)
  }
  if(extra.length||repair.size){
   const retry=erase.filter(b=>[...repair].some(a=>a===b||a.cell&&a.cell===b.cell&&a.text===b.text))
    .map(b=>({...b,manual:true,verified:true,prob:0}));
   bg=JiniInk.erase(bg,[...extra,...retry],[],audit);more=extra.length;
   s.trace.push('글상자와 중복된 이미지 글줄 재복원 '+retry.length+'개')
  }
 }catch{ s.warnings.push('배경 재검사 실패 · 배경만 보기에서 확인') }

 // Check again at native slide scale. Thin words and captions on highlighter
 // strokes may disappear at 960px and straddle two layers after segmentation.
 try{
  const task=busy.then(()=>infer(bg,1376));busy=task.catch(()=>{});
  const remaining=await task,redo=[];
  for(const b of remaining){
   if(b.confidence<90||b.angle||b.h<12||b.w<1.55*b.h||b.h>c.height*.15||
      !/[가-힣]{2}|[a-zA-Z]{5}|\d{4}/.test(b.text)||onArc(b))continue;
   const hit=layers.filter(a=>JiniInk.intersect(a,b)>.19*b.w*b.h);
   if(hit.length&&!hit.some(a=>[...norm(b.text)].filter(ch=>norm(a.text||'').includes(ch)).length>=2))continue;
   if(!hit.length){
    const style=Precise.style(src,c.width,c.height,b);
    const layer=Precise.textLayer({...style,x:b.x,y:b.y,w:b.w,h:b.h,text:b.text});
    layer.needsReview=true;layer.confidence=b.confidence;layers.push(layer);more++
   }
   redo.push({...b,prob:0,verified:true,manual:true})
  }
  if(redo.length){
   bg=JiniInk.erase(bg,redo,[],audit);
   s.trace.push('분리 전 원본 크기 잔여 글자 복원 '+redo.length+'곳')
  }
 }catch{ s.warnings.push('원본 크기 잔여 검사 미완료') }
 const residue=JiniInk.plan(bg).filter(a=>a.strokes>=4&&a.w>2.2*a.h);
 s.layers[0].canvas=bg;s.layers.push(...layers);
 if(audit.plaques)s.warnings.push('밝은 명판 '+audit.plaques+'곳 · 작은 글자와 한자 대조 필요');
 if(audit.bands)s.trace.push('어두운 배경 복원 '+audit.bands+'줄');
 s.trace.push('배경색 검사 '+audit.checked+'줄 · 재복원 '+audit.repaired+'줄 · 이상 픽셀 '+audit.before+' → '+audit.after);
 if(audit.unresolved)s.warnings.push('배경색 불일치 '+audit.unresolved+'곳 · 배경만 보기에서 확인');
 s.plan={cells,reads,pending,residue,more,audit};s.ocr=true;
 s.trace.push('배경 추가 인식 '+more+'개','한국어 AI 글줄 '+rows.length+'개','교차 확인 '+comparisons+'개','잔여 후보 '+residue.length+'곳');
 if(pending.length||residue.length)s.warnings.push('인식 영역에서 누락·잔여 후보 확인');
 if(rows.some(b=>b.disputed))s.warnings.push('판독이 다른 문구 확인');
 s.method='한국어 AI · '+summary(s);return true
}
// Inspect the actual visible raster layers without editable text.
// Recheck individual foregrounds on neutral grey to catch text hidden by compositing.
// Estimate a tilted baseline from the density of ink on a light label.
// Rectify only the selected object, preserving all untouched source pixels.
async function deskew(a,anchor,scan,tilt,existing){
 const W=a.canvas.width,H=a.canvas.height;
 if(a.w!==W||a.h!==H||W<120||H<55||a.native||a.nativeTable||a.rotation||a.rotate||!tilt)return;
 const ctx=a.canvas.getContext('2d'),src=ctx.getImageData(0,0,W,H),p=src.data;
 const pts=[],cx=anchor.x+anchor.w/2-a.x,cy=anchor.y+anchor.h/2-a.y;
 const r=max(3,min(9,round(anchor.h*.2)));
 for(let y=r;y<H-r;y++)for(let x=r;x<W-r;x++){
  const i=(y*W+x)*4;
  if(abs(x-cx)>420||abs(y-cy)>240||p[i+3]<248||p[i+1]>105)continue;
  let near=0;
  for(const d of [-4*r,4*r,-4*W*r,4*W*r])if(p[i+d+3]>245&&p[i+d+1]>155)near++;
  if(near>=2)pts.push([x-W/2,y-H/2])
 }
 if(pts.length<180||pts.length>48000)return;
 const L=W+H+8;
 let win=0,best=0,flat=0;
 for(let deg=-28;deg<=28;deg++){
  const rad=deg*Math.PI/180,co=Math.cos(rad),si=Math.sin(rad),bins=new Uint32Array(L);
  let score=0;
  for(const [x,y] of pts)score+=bins[round(L/2+y*co-x*si)]++;
  if(deg===0)flat=score;
  if(score>best){best=score;win=deg}
 }
 if(abs(win)<4||best<flat*1.15)return;
 const angle=win*Math.PI/180,co=Math.cos(angle),si=Math.sin(angle);
 const w=Math.ceil(W*co+H*abs(si))+12,h=Math.ceil(H*co+W*abs(si))+12;
 const c=Engine.make(w,h),g=c.getContext('2d');
 g.fillStyle='#eee';g.fillRect(0,0,w,h);
 g.translate(w/2,h/2);g.rotate(-angle);g.drawImage(a.canvas,-W/2,-H/2);
 const pixels=g.getImageData(0,0,w,h).data,rows=await scan(c,1320);
 // Test overlap in rectified coordinates. Long neighbouring tilted lines
 // have intersecting bounding rectangles back on the original slide.
 rows.push(...await scan(c,896));rows.sort((a,b)=>b.confidence-a.confidence);
 const add=[],mask=[];
 for(const b of rows){
  if(b.confidence<79||b.angle||b.w<b.h*1.6||!/[가-힣]{2}|[0-9]{3}/.test(b.text))continue;
  const tx=b.x+b.w/2-w/2,ty=b.y+b.h/2-h/2;
  const X=a.x+W/2+co*tx-si*ty,Y=a.y+H/2+si*tx+co*ty;
  const style=Precise.style(pixels,w,h,b);
  const l=tilt({boxes:[{...style,x:X-b.w/2,y:Y-b.h/2,w:b.w,h:b.h,text:b.text,rotation:win}]})[0];
  if(mask.some(t=>overlap(t,b)>.45)||existing.some(t=>t.type==='text'&&overlap(t,l)>.52&&
     norm(t.text).length>1&&norm(b.text).includes(norm(t.text))))continue;
  add.push(l);mask.push({...b,manual:true,prob:0})
 }
 if(!add.length)return;
 const erased=JiniInk.erase(c,mask),clean=erased.getContext('2d').getImageData(0,0,w,h).data;
 for(let y=0;y<H;y++)for(let x=0;x<W;x++){
  const u=round(w/2+(x-W/2)*co+(y-H/2)*si),v=round(h/2+(y-H/2)*co-(x-W/2)*si);
  const k=4*(v*w+u),i=4*(y*W+x);
  if(p[i+3]===255&&abs(clean[k+1]-pixels[k+1])>3)for(let j=0;j<3;j++)p[i+j]=clean[k+j]
 }
 a.canvas=PixelOps.canvas(W,H,p);existing.push(...add);
 return add.length
}
async function inspectRaster(s,status,tilt){
 const {w,h}=s;
 const base=s.layers.find(a=>a.type==='background'),objects=s.layers.filter(a=>a.type==='object');
 if(!base||!w||!h)return;
 const scan=(canvas,limit)=>{
  const task=busy.then(()=>infer(canvas,limit));busy=task.catch(()=>{});return task
 };
 function compose(parts,grey){
  const c=Engine.make(w,h),g=c.getContext('2d');
  if(grey){g.fillStyle='#888';g.fillRect(0,0,w,h)}
  for(const a of parts)g.drawImage(a.canvas,a.x,a.y,a.w,a.h);
  return c
 }
 const raster=s.layers.filter(a=>a.type!=='text');
 const valid=b=>b.confidence>=74&&b.h>=10&&b.w>=13&&/[가-힣]{2}|[a-zA-Z]{4}|\d{3}/.test(b.text);
 const verify=async()=>{
  const all=compose(raster,false),found=[];
  for(const [img,size] of [[all,1376],...(objects.length?[[compose([base],false),960],[compose(objects,true),960]]:[])]){
   for(const a of await scan(img,size))if(valid(a)&&!found.some(b=>overlap(b,a)>.6))found.push(a)
  }
  return found
 };
 status('글상자 제외 · 배경과 개체 잔여 문자 검사');
 let found=await verify(),fixed=0;
 const tried=new Set();
 for(const b of found){
  for(const a of objects){
   if(tried.has(a)||JiniInk.intersect(a,b)<.45*b.w*b.h)continue;
   tried.add(a);
   const count=await deskew(a,b,scan,tilt,s.layers);
   if(count){fixed+=count;s.warnings.push('기울어진 글줄 '+count+'개 복원 · 원본 대조 권장')}
  }
 }
 if(fixed)found=await verify();
 for(const b of found){
  const owner=s.layers.find(a=>a.type==='text'&&overlap(a,b)>.55&&
    [...norm(b.text)].filter(ch=>norm(a.text||'').includes(ch)).length>=2);
  if(b.angle||b.w<b.h*1.25||b.h>h*.14||b.confidence<(owner?82:91)||!/[가-힣]{2}|\d{4}/.test(b.text))continue;
  if(!owner&&s.layers.some(a=>a.type==='text'&&overlap(a,b)>.24))continue;
  // Only replace a supported opaque patch. Transparent edges, rotations and
  // split ownership require review rather than punching holes in the drawing.
  for(const a of [...raster].reverse()){
   if(![base,...objects].includes(a)||a.native||a.nativeTable||a.rotation||a.rotate||a.canvas.width!==a.w||a.canvas.height!==a.h)continue;
   const x=b.x-a.x,y=b.y-a.y;
   if(x<2||y<2||x+b.w>a.w-2||y+b.h>a.h-2)continue;
   const ctx=a.canvas.getContext('2d'),data=ctx.getImageData(x,y,b.w,b.h).data;
   let opaque=0;
   for(let i=3;i<data.length;i+=4)if(data[i]>245)opaque++;
   if(opaque<b.w*b.h*.965)continue;
   const hits=await scan(a.canvas,1376);
   const match=hits.find(r=>overlap(r,{...b,x,y})>.61&&r.confidence>=75&&
     [...norm(b.text)].filter(ch=>norm(r.text).includes(ch)).length>=2);
   if(!match)continue;
   let layer;
   if(!owner){
    const style=Precise.style(ctx.getImageData(0,0,a.w,a.h).data,a.w,a.h,{...b,x,y});
    layer=Precise.textLayer({...style,x:b.x,y:b.y,w:b.w,h:b.h,text:b.text});
    layer.needsReview=true;layer.confidence=b.confidence
   }
   const out=JiniInk.erase(a.canvas,[{...b,x,y,prob:0,manual:true,verified:true}]);
   if(layer)s.layers.push(layer);
   a.canvas=out;fixed++;break
  }
 }
 if(fixed)found=await verify();
 s.trace.push('그림 글자 재복원 '+fixed+'곳 · 잔여 의심 '+found.length+'곳');
 if(found.length){
  s.warnings.push('그림에 남은 글자 확인 · '+found.slice(0,5).map(b=>b.text.slice(0,24)).join(' / '));
  if(s.plan)s.plan.residue=[...(s.plan.residue||[]),...found]
 }
}
window.JiniVision={process,stop,inspectRaster}
})();
