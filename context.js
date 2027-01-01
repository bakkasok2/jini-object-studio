// Resolve a slide as a whole before committing the individual cutouts.
// All distances are relative to the clean image, never to the preview.
(()=>{
'use strict';
const {round,abs,max,min,hypot}=Math;
const area=a=>a.w*a.h;
const overlap=(a,b)=>max(0,min(a.x+a.w,b.x+b.w)-max(a.x,b.x))*max(0,min(a.y+a.h,b.y+b.h)-max(a.y,b.y));
function measure(c){
 const W=c.width,H=c.height,p=c.getContext('2d').getImageData(0,0,W,H).data;
 const v=new Uint8Array(W*H);let mean=0;
 for(let i=0;i<v.length;i++)mean+=v[i]=(p[4*i]+2*p[4*i+1]+p[4*i+2])>>2;
 function lines(vertical,start,end,threshold,dist){
  const n=vertical?W:H,list=[];
  for(let i=2;i<n-2;i++){
   let strength=0,hits=0;
   for(let j=max(1,round(start));j<min(round(end),vertical?H:W);j+=2){
    const k=vertical?j*W+i:i*W+j,d=abs(v[k]-v[k-(vertical?1:W)]);
    strength+=min(55,d);if(d>=5)hits++
   }
   const score=strength*2/(end-start);
   if(score>threshold&&hits*2>.43*(end-start))list.push({i,score})
  }
  const keep=[];
  for(const a of list.sort((a,b)=>b.score-a.score))if(!keep.some(b=>abs(a.i-b.i)<dist))keep.push(a);
  return keep.map(a=>a.i).sort((a,b)=>a-b)
 }
 const cols=lines(true,.25*H,.85*H,6,.013*W);
 let screen;
 for(const left of cols.filter(x=>x>.06*W&&x<.26*W))for(const right of cols.filter(x=>x>.74*W&&x<.94*W)){
  let n=0;
  for(let y=round(.2*H);y<.85*H;y++){
   const i=y*W;
   if(v[i+left-7]<80&&v[i+right+7]<80&&v[i+left+7]>155&&v[i+right-7]>155)n++
  }
  if(n<.42*H)continue;
  const rows=lines(false,left+10,right-10,21,.025*H);
  const top=rows.filter(y=>y<.21*H).pop(),bottom=rows.find(y=>y>.81*H&&v[(y+5)*W+round(left+.19*(right-left))]<95);
  if(top&&bottom)screen={x:left+2,y:top+2,w:right-left-4,h:bottom-top-4}
 }
 return {W,H,p,v,mean:mean/v.length,cols,screen,lines}
}
// Link co-linear structural edges with repeated intervals and OCR support.
// Only accept complete runs. Isolated rules and texture are not cards.
function rails(m,text){
 const {W,H,lines,cols,mean,screen}=m,boxes=[];
 if(!screen&&(mean<180||cols.length>16))return boxes;
 for(let j=0;j<cols.length-1;j++){
  const x=cols[j],w=cols[j+1]-x;
  if(w<W*.18||w>W*.49||screen&&(x<screen.x||x+w>screen.x+screen.w+6))continue;
  const rows=lines(false,x+w*.09,x+w*.91,8,H*.023);
  const cells=[];
  for(const y of rows)for(const end of rows){
   const h=end-y;
   if(h<H*.06||h>H*.3||screen&&(y<screen.y+.09*H||end>screen.y+screen.h+4))continue;
   const b={x,y,w,h};
   let hits=0,cut=0;
   for(const t of text){
    const f=overlap(t,b)/area(t);
    if(f>.79)hits++;else if(f>.16)cut++
   }
   if(hits&&!cut&&y>.08*H)cells.push({...b,hits})
  }
  let best=[],score=0;
  function extend(run){
   const a=run[0],last=run.at(-1);
   const value=run.reduce((v,k)=>v+k.hits+1+k.h/H,0)-.25*(a.y+last.y)/H;
   if((run.length>=3||run.length===2&&a.h>H*.18)&&value>score){score=value;best=run}
   if(run.length>=7||cells.length>48)return;
   for(const b of cells){
    const gap=b.y-last.y-last.h;
    if(gap<0||gap>H*.06||abs(a.h-b.h)>.12*a.h)continue;
    if(run.length>=2&&abs((b.y-last.y)-(run[1].y-a.y))>H*.024)continue;
    extend([...run,b])
   }
  }
  for(const a of cells)extend([a]);
  for(const b of best)boxes.push({...b,rad:min(9,b.h*.05),verified:true})
 }
 return boxes
}
function hull(parts){
 const pts=[];
 for(const a of parts){
  const {width:w,height:h}=a.canvas,d=a.canvas.getContext('2d').getImageData(0,0,w,h).data;
  for(let x=0;x<w;x++)for(const s of [-1,1]){
   for(let y=s>0?0:h-1;y>=0&&y<h;y+=s)if(d[4*(y*w+x)+3]>140){pts.push([a.x+x,a.y+y]);break}
  }
 }
 pts.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
 function chain(arr){
  const out=[];
  for(const p of arr){
   while(out.length>1){
    const a=out.at(-2),b=out.at(-1);
    if((b[0]-a[0])*(p[1]-a[1])>(b[1]-a[1])*(p[0]-a[0]))break;
    out.pop()
   }
   out.push(p)
  }
  out.pop();return out
 }
 return [...chain(pts),...chain(pts.reverse())]
}
function snap(m,boxes,text){
 const {v,W,H}=m;
 const good=[];
 for(const b of boxes){
  if(b.path){good.push(b);continue}
  // Evaluate the two sides independently, allowing a sloping one-pixel edge.
  function support(y){
   let sides=0;
   for(const x of [b.x,b.x+b.w]){
    let d=0;
    for(let i=y*W+x-4;i<=y*W+x+4;i++)d=max(d,abs(v[i]-v[i-1]));
    if(d>=7)sides++
   }
   return sides===2
  }
  let hits=0;
  for(let y=b.y;y<b.y+b.h;y++)if(support(y))hits++;
  if(hits<.64*b.h)continue;
  const k=max(8,round(.024*H));
  function continued(y){
   let ok=0;
   for(let j=y;j<y+k;j++)if(support(j))ok++;
   return ok>=k*.81
  }
  let top=b.y,bot=b.y+b.h;
  const rows=m.lines(false,b.x+b.w*.1,b.x+b.w*.9,6,H*.015);
  if(continued(bot+4)&&!boxes.some(a=>a!==b&&overlap(a,{...b,y:bot,h:k+4}))){
   const alt=rows.filter(y=>y>bot+k&&y<bot+.31*H&&continued(y-k-8)&&!continued(y+4)).pop();
   let stop=bot;
   while(stop<H-k-5&&stop-bot<H*.31&&continued(stop+1))stop+=4;
   const edge=alt&&abs(alt-stop)<.06*H?alt:min(H-1,stop+k);
   if(edge-bot>H*.08&&text.some(a=>overlap(a,{...b,y:bot,h:edge-bot})>area(a)*.5))bot=edge
  }
  const next={...b,y:top,h:bot-top};
  if(!good.some(a=>overlap(a,next)))good.push(next)
 }
 return good
}
// A note may cross the display edge. Fit a rotated rectangle to a coherent
// colour patch, requiring OCR centres and matching pixels on BOTH sides.
function crossing(m,text){
 const {W,H,p,screen:r}=m;
 if(!r)return [];
 const out=[];
 for(const t of text){
  const cx=round(t.x+t.w/2),cy=round(t.y+t.h/2);
  if(cy<0||cy>=H||cx<0||cx>=W||out.some(b=>overlap(t,b)))continue;
  const edge=abs(cx-r.x)<abs(cx-r.x-r.w)?r.x:r.x+r.w;
  if(abs(cx-edge)>.06*W||!(t.x<edge&&t.x+t.w>edge))continue;
  const at=4*(cy*W+cx),[red,green,blue]=p.subarray(at,at+3);
  if(max(red,green,blue)-min(red,green,blue)<67||m.v[at/4]<127)continue;
  let pts=[];
  for(let y=max(0,cy-round(.23*H));y<min(H,cy+.23*H);y+=2)
   for(let x=max(0,cx-round(.125*W));x<min(W,cx+.125*W);x+=2){
    const i=4*(y*W+x);
    if(abs(p[i]-red)+abs(p[i+1]-green)+abs(p[i+2]-blue)<69)pts.push([x,y])
   }
  if(pts.length<.003*W*H)continue;
  // Ignore nearby unrelated highlights with a similar hue.
  const candidates=new Set(pts.map(([x,y])=>y*W+x));
  let main=[];
  for(const seed of candidates){
   const queue=[seed];candidates.delete(seed);
   for(let i=0;i<queue.length;i++)for(const step of [2,-2,2*W,-2*W]){
    const idx=queue[i]+step;
    if(candidates.delete(idx))queue.push(idx)
   }
   if(queue.length>main.length)main=queue
  }
  pts=main.map(k=>[k%W,Math.floor(k/W)]);
  if(pts.length<.003*W*H)continue;
  let best,loss=Infinity;
  for(let deg=-20;deg<=20;deg++){
   const c=Math.cos(deg*Math.PI/180),s=Math.sin(deg*Math.PI/180);
   const xs=pts.map(([x,y])=>x*c+y*s).sort((a,b)=>a-b);
   const ys=pts.map(([x,y])=>y*c-x*s).sort((a,b)=>a-b);
   const k=round(.005*pts.length);
   const l=xs[k]-2,u=ys[k]-2,d=xs.at(-1-k)+2,f=ys.at(-1-k)+2;
   const size=(d-l)*(f-u);
   if(size>=loss)continue;
   loss=size;
   best=[[l,u],[d,u],[d,f],[l,f]].map(([x,y])=>[x*c-y*s,x*s+y*c])
  }
  if(pts.length*4<loss*.66)continue;
  const xs=best.map(a=>a[0]),ys=best.map(a=>a[1]),x=Math.floor(min(...xs)),y=Math.floor(min(...ys));
  if(x<0||y<0||max(...xs)>=W||max(...ys)>=H||x>edge-25||max(...xs)<edge+25)continue;
  out.push({x,y,w:Math.ceil(max(...xs)-x),h:Math.ceil(max(...ys)-y),verified:true,path:best,note:true})
 }
 return out
}
// Link pairs of horizontal edges only when matching uprights exist at both ends.
// Require support from real text; a header can own a long panel on its own.
function frames(m,text){
 const {W,H,lines,mean,screen}=m;
 if(mean<116&&!screen)return [];
 const frames=[];
 for(const a of text){
  if(a.w<W*.12||a.h>H*.18)continue;
  const cx=a.x+a.w/2,cy=a.y+a.h/2;
  const rows=lines(false,cx-.39*a.w,cx+.39*a.w,8,.019*H)
    .filter(y=>abs(y-cy)<.315*H&&(!screen||y>screen.y+5&&y<screen.y+screen.h-6));
  for(const y of rows.filter(k=>k<=a.y+4).slice(-3))for(const bot of rows.filter(k=>k>=a.y+a.h-4).slice(0,4)){
   const h=bot-y;if(h<H*.061||h>H*.36)continue;
   const cols=lines(true,y+h*.12,bot-h*.12,6,.014*W).filter(x=>abs(x-cx)<a.w*.5+.18*W);
   const x=cols.filter(u=>u<=a.x+5).pop(),end=cols.find(u=>u>=a.x+a.w-5);
   if(!x||!end||screen&&(x<screen.x+3||end>screen.x+screen.w-3))continue;
   const w=end-x;
   if(w<.19*W||abs(cx-x-w/2)>w*.23||w>.55*W&&a.w<w*.7)continue;
   const b={x,y,w,h,rad:min(h*.11,W*.012),verified:true};
   if(frames.some(t=>overlap(t,b)>.94*max(area(t),area(b))))continue;
   const bars=lines(false,x+w*.08,end-w*.08,7,.012*H);
   if(!bars.some(k=>abs(k-y)<5)||!bars.some(k=>abs(k-bot)<5))continue;
   if(text.some(t=>{const z=overlap(t,b)/area(t);return z>.2&&z<.76}))continue;
   const hits=text.filter(t=>overlap(t,b)>.77*area(t));
   if(hits.length<2&&abs(cy-y-h/2)>.21*h)continue;
   frames.push({...b,hits:hits.length})
  }
 }
 const result=[];
 for(const b of frames.sort((a,b)=>b.hits-a.hits||area(b)-area(a))){
  if(result.some(t=>overlap(t,b)>.02*min(area(t),area(b))))continue;
  const peer=frames.some(t=>t!==b&&!overlap(t,b)&&(
   abs(t.x-b.x)<.016*W&&abs(t.w-b.w)<.022*W&&abs(t.h-b.h)<.03*H||
   abs(t.y-b.y)<.012*H&&abs(t.h-b.h)<.02*H));
  if(peer||b.w>W*.61&&b.y<.22*H&&b.h<H*.2&&(b.y<.22*H||b.y>.7*H))result.push(b)
 }
 return result
}
// Look for complete ink / paper islands inside the device, excluding its bezel.
// Use runs of nearby foreground pixels for topology, then return to full resolution.
function paper(m,boxes,text){
 const {W,H,v,p,screen:r}=m;
 if(!r)return [];
 const step=max(3,round(W/290)),w=Math.ceil(r.w/step),h=Math.ceil(r.h/step);
 const cells=new Uint8Array(w*h),score=new Uint8Array(W*H),queue=new Int32Array(w*h);
 let base=0,total=0;
 for(let y=r.y;y<r.y+r.h;y+=4)for(let x=r.x;x<r.x+r.w;x+=4){
  const l=v[y*W+x];if(l>=227){base+=l;total++}
 }
 if(total<area(r)/65)return [];
 base=base/total;
 const mid=r.x+r.w/2;
 for(let y=r.y+5;y<r.y+r.h-7;y++)for(let x=r.x+3;x<r.x+r.w-4;x++){
  if(y>r.y+r.h-22&&abs(x-mid)<r.w*.17)continue;
  if(boxes.some(b=>b.note&&x<b.x+b.w&&y<b.y+b.h&&x>=b.x&&y>=b.y))continue;
  const i=y*W+x,j=i*4;
  const d=max(base-v[i],max(p[j],p[j+1],p[j+2])-min(p[j],p[j+1],p[j+2])-26);
  score[i]=max(0,min(255,(d-9)*21));
  if(d>=15)cells[Math.floor((y-r.y)/step)*w+Math.floor((x-r.x)/step)]++
 }
 const out=[];
 for(let i=0;i<cells.length;i++){
  if(cells[i]<3)continue;
  let n=1,l=w,u=h,right=0,bottom=0;
  queue[0]=i;cells[i]=0;
  for(let k=0;k<n;k++){
   const a=queue[k],x=a%w,y=Math.floor(a/w);
   l=min(l,x);u=min(u,y);right=max(right,x);bottom=max(bottom,y);
   for(let b=max(0,y-1);b<=min(h-1,y+1);b++)for(let c=max(0,x-1);c<=min(w-1,x+1);c++){
    const j=b*w+c;
    if(cells[j]>=3){cells[j]=0;queue[n++]=j}
   }
  }
  const x=r.x+step*l,y=r.y+step*u;
  const b={x,y,w:min(step*(right-l+1),r.x+r.w-x),h:min(step*(bottom-u+1),r.y+r.h-y)};
  if(area(b)<.009*W*H||area(b)>.31*W*H||b.w<W*.055||b.h<H*.07||n*step*step<area(b)*.23||
     boxes.some(a=>!a.note&&overlap(b,a)>.09*min(area(a),area(b))))continue;
  const g=Engine.make(b.w,b.h).getContext('2d'),img=g.createImageData(b.w,b.h);
  const mask=new Uint8Array(b.w*b.h);
  for(let k=0;k<n;k++){
   const a=queue[k],dx=(a%w-l)*step,dy=(Math.floor(a/w)-u)*step;
   for(let row=dy;row<min(dy+step,b.h);row++)for(let col=dx;col<min(dx+step,b.w);col++){
    mask[row*b.w+col]=score[(y+row)*W+x+col]
   }
  }
  // Flood only from the exterior. Preserve white interiors enclosed by outlines.
  const stack=new Int32Array(mask.length),outside=new Uint8Array(mask.length);
  let len=0;
  function visit(i){if(!outside[i]&&mask[i]<125){stack[len++]=i;outside[i]=1}}
  for(let k=0;k<b.w;k++){visit(k);visit(mask.length-k-1)}
  for(let k=0;k<mask.length;k+=b.w){visit(k);visit(k+b.w-1)}
  for(let k=0;k<len;k++){
   const j=stack[k];if(j%b.w)visit(j-1);if(j%b.w!==b.w-1)visit(j+1);
   if(j>=b.w)visit(j-b.w);if(j<mask.length-b.w)visit(j+b.w)
  }
  let count=0;
  for(let j=0;j<mask.length;j++){
   const i=(y+Math.floor(j/b.w))*W+x+j%b.w;
   const alpha=outside[j]?mask[j]:255;
   if(!alpha)continue;
   img.data.set(p.subarray(4*i,4*i+3),4*j);img.data[j*4+3]=alpha;
   count+=alpha/255
  }
  if(count<area(b)*.31||b.h<H*.12&&count<area(b)*.72)continue;
  g.putImageData(img,0,0);
  out.push({...b,type:'object',bitmap:true,canvas:g.canvas,name:'화면 안 그림 '+(1+out.length)})
 }
 return out
}
// Require evidence on both flanks before bridging a gap in a translucent object.
function solid(m,objects,text){
 const {W,H,mean,v}=m;
 if(mean<185||objects.length<2||objects.length>5)return;
 const x=min(...objects.map(a=>a.x)),y=min(...objects.map(a=>a.y));
 const w=max(...objects.map(a=>a.x+a.w))-x,h=max(...objects.map(a=>a.y+a.h))-y;
 if(w>W*.37||h<H*.25||w<W*.08||x<5||x+w>W-5||text.some(a=>overlap(a,{x,y,w,h})>.2*area(a)))return;
 for(const col of [x,x+w]){
  let hit=0;
  for(let j=y;j<y+h;j++){
   for(let k=j*W+col-4;k<=j*W+col+4;k++)if(abs(v[k]-v[k-1])>7){hit++;break}
  }
  if(hit<h*.58)return
 }
 const path=hull(objects);
 if(path.length>3)return {x,y,w,h,path,verified:true}
}
// Matched top pieces can be the caps of tall, repeated panels. Require
// a common baseline and continuous evidence down both vertical sides.
function columns(m,objects,text){
 const {W,H,v,lines}=m;
 for(const seed of objects){
  if(seed.w<W*.2||seed.w>W*.36||seed.y<H*.12||seed.y>H*.33)continue;
  const peers=objects.filter(a=>abs(seed.y-a.y)<H*.02&&abs(seed.w-a.w)<W*.025)
    .sort((a,b)=>a.x-b.x).filter((a,i,arr)=>!i||a.x-arr[i-1].x>seed.w*.9);
  if(peers.length<2)continue;
  const y=round(peers.reduce((s,a)=>s+a.y,0)/peers.length);
  const rows=lines(false,peers[0].x,peers.at(-1).x+peers.at(-1).w,8,H*.029);
  const end=rows.filter(k=>k-y>.47*H&&k<H*.91).pop();
  if(!end||!rows.some(k=>abs(k-y)<H*.02))continue;
  const boxes=[];
  for(const a of peers){
   const h=end-y;
   const b={x:a.x,y,w:a.w,h,rad:min(a.w*.09,h*.07),verified:true};
   if(!text.some(t=>overlap(t,b)>.7*area(t)))continue;
   let ok=true;
   for(const x of [a.x,a.x+a.w]){
    let hits=0;
    for(let j=y+15;j<end-15;j++){
     for(let k=j*W+x-7;k<j*W+x+7;k++)if(abs(v[k]-v[k-1])>7){hits++;break}
    }
    if(hits<.58*h)ok=false
   }
   if(ok)boxes.push(b)
  }
  if(boxes.length===peers.length)return boxes
 }
 return []
}
function resolve(m,objects,text,cells){
 const {W,H,screen,mean}=m;
 let panels=columns(m,objects,text);
 if(!panels.length)panels=snap(m,[...rails(m,text),...crossing(m,text)],text);
 if(cells.length<6&&!objects.some(a=>/중앙|지도와|장식판/.test(a.name))){
  for(const b of snap(m,frames(m,text),text))if(!panels.some(a=>overlap(a,b)))panels.push(b)
 }
 const prism=!panels.length&&solid(m,objects,text);
 if(prism)return {boxes:[prism],keep:[],reason:'연속 외곽 복원'};
 const keep=[],reason=new Set();
 if(panels.length)reason.add('반복 설명판');
 for(const a of objects){
  const inside=screen?overlap(a,screen)/area(a):1;
  const right=a.x+a.w,bottom=a.y+a.h;
  const side=min(a.x,W-right)<W*.015,end=min(a.y,H-bottom)<H*.015;
  const support=text.some(t=>overlap(a,t)>area(t)*.58);
  if(inside<.55||screen&&inside<.86&&a.w>W*.26){
   reason.add('화면 밖 장식 제외');continue
  }
  if(panels.length&&(panels.some(b=>overlap(a,b)>.19*area(a)||a.x>=b.x-8&&right<=b.x+b.w+8&&a.y>b.y-H*.06&&bottom<b.y+b.h+H*.06)||
      (side||end)&&area(a)<W*H*.06&&!support)){
   reason.add('중복 조각 제외');continue
  }
  if(!screen&&!support&&a.name.startsWith('자동 개체')&&objects.length>=2&&
     (side&&a.w<W*.145&&a.h<H*.49||end&&a.h<H*.165&&a.w<W*.33||side&&end&&a.h<H*.32&&a.w<W*.4)&&
     objects.some(b=>area(b)>area(a)*1.4&&b.x>0&&b.y>0)){
   reason.add('잘린 가장자리 제외');continue
  }
  if(!screen&&side&&end&&!support&&mean<120&&a.w<W*.3&&a.h<H*.7&&
     (cells.length>=6||objects.some(b=>area(b)>area(a)&&b!==a))){
   reason.add('모서리 조각 제외');continue
  }
  keep.push(a)
 }
 if(screen){
  for(const a of paper(m,panels,text)){
   const related=keep.filter(b=>overlap(a,b)>.35*min(area(a),area(b)));
   if(related.some(b=>area(b)>.78*area(a))||related.length>5)continue;
   for(const b of related)keep.splice(keep.indexOf(b),1);
   keep.push(a);reason.add('화면 내부 윤곽 복원')
  }
 }
 return {keep,boxes:panels,reason:[...reason].join(' · ')}
}
function refine(s,clean){
 const [bg,...layers]=s.layers;
 if(!clean||bg?.type!=='background'||clean.width!==s.w||clean.height!==s.h||layers.some(a=>!['text','object'].includes(a.type)))return;
 const objects=layers.filter(a=>a.type==='object'),text=layers.filter(a=>a.type==='text');
 const m=measure(clean);
 const {W,H}=m;
 const {keep,boxes,reason}=resolve(m,objects,text,s.plan?.cells||[]);
 if(!reason)return;
 const lifted=boxes.length?PanelGraph.lift(clean,boxes):null;
 if(boxes.length&&lifted?.objects.length!==boxes.length)throw Error('새 경계 검증 실패');
 const extra=lifted?.objects||[];
 if(boxes[0]?.path&&!boxes[0].note)extra[0].name='연결된 입체 그림';
 const base=lifted?.background||clean;
 const ctx=base.getContext('2d'),src=ctx.getImageData(0,0,W,H);
 const holes=new Uint8Array(W*H),mask=new Uint8Array(W*H);
 for(const a of keep){
  const d=a.canvas.getContext('2d').getImageData(0,0,a.w,a.h).data;
  for(let y=0;y<a.h;y++)for(let x=0;x<a.w;x++){
   const alpha=d[(y*a.w+x)*4+3];
   if(!alpha)continue;
   const i=x+a.x,j=y+a.y;
   mask[j*W+i]=max(mask[j*W+i],alpha);
   for(let k=max(j-2,0);k<=min(j+2,H-1);k++)holes.fill(1,k*W+max(i-2,0),k*W+min(i+3,W))
  }
 }
 const dst=src.data.slice();
 if(keep.length){
  const heal=PixelOps.heal(src.data,holes,W,H);
  const prev=bg.canvas.getContext('2d').getImageData(0,0,W,H).data;
  for(let i=0;i<mask.length;i++)if(mask[i]){
   for(let j=4*i;j<4*i+3;j++)dst[j]=mask[i]===255?heal[j]:prev[j]
  }
 }
 if(m.screen){
  const r=m.screen,colors=[[],[],[]];
  for(let y=r.y+8;y<r.y+r.h-8;y+=6)for(let x=r.x+8;x<r.x+r.w-8;x+=6){
   const i=y*W+x;
   if(m.v[i]>228&&!mask[i]&&!boxes.some(b=>x>=b.x&&x<b.x+b.w&&y>=b.y&&y<b.y+b.h)){
    for(let k=0;k<3;k++)colors[k].push(m.p[4*i+k])
   }
  }
  if(colors[0].length>200){
   const fill=colors.map(c=>c.sort((a,b)=>a-b)[c.length>>1]);
   for(let y=r.y;y<r.y+r.h;y++)for(let x=r.x;x<r.x+r.w;x++){
    const i=y*W+x;
    if(!mask[i]&&!boxes.some(b=>!b.note&&x>b.x+3&&x<b.x+b.w-3&&y>b.y+3&&y<b.y+b.h-3))continue;
    for(let k=0;k<3;k++)dst[4*i+k]=round(m.p[4*i+k]+(fill[k]-m.p[4*i+k])*(mask[i]||255)/255)
   }
  }
 }
 const result=PixelOps.canvas(W,H,dst),g=Engine.make(W,H).getContext('2d');
 g.drawImage(result,0,0);
 for(const a of [...keep,...extra])g.drawImage(a.canvas,a.x,a.y);
 const out=g.getImageData(0,0,W,H).data;
 let error=0,bad=0;
 for(let i=0;i<out.length;i++){
  const d=abs(out[i]-m.p[i]);error+=d;if(d>30)bad++
 }
 error/=3*W*H;
 if(error>.65||bad>.006*W*H)throw Error('원본 대조 오차 초과');
 const next=[...keep,...extra.map(a=>({...a,bitmap:true}))];
 s.layers=[{...bg,canvas:result},...next,...text];
 s.autoCount=next.length;
 s.method=s.method?.replace(/자동 분리 \d+개/,'자동 분리 '+next.length+'개');
 s.trace.push(reason+' · 재합성 오차 '+error.toFixed(3));
 return {reason,error}
}
window.ContextGraph={measure,resolve,refine};
})();
