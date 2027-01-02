(()=>{
'use strict';
const {min,max,round,abs,floor}=Math;
let worker,unavailable=false;
function stop(){worker?.terminate();worker=null}
function reset(){stop();unavailable=false}
async function call(message,status,timeout=100000){
 worker??=new Worker('object-worker.js?v=auto14');
 return new Promise((resolve,reject)=>{
  const handle=setTimeout(()=>{stop();reject(Error('개체 분석 시간 초과'))},timeout);
  worker.onerror=e=>{clearTimeout(handle);reject(Error('개체 모델 실행 오류'))};
  worker.onmessage=({data})=>{
   if(data.note){status(data.note);return}
   clearTimeout(handle);data.error?reject(Error(data.error)):resolve(data)
  };
  worker.postMessage({...message,files:[]},message.bitmap?[message.bitmap]:[])
 })
}
// Locate foreground islands at two contrasts and sample textured areas that
// cannot be described by a background palette. Coordinates refer to clean pixels.
function proposals(c,cells){
 const W=c.width,H=c.height,k=min(1,480/W,360/H),w=round(W*k),h=round(H*k),n=w*h;
 const ctx=Engine.make(w,h).getContext('2d');ctx.drawImage(c,0,0,w,h);
 const p=ctx.getImageData(0,0,w,h).data, hist=new Map(),blocked=new Uint8Array(n);
 for(const a of cells)for(let y=max(0,floor(a.y*k));y<min(h,(a.y+a.h)*k);y++)blocked.fill(1,y*w+max(0,floor(a.x*k)),y*w+min(w,round((a.x+a.w)*k)));
 for(let i=0;i<n;i++){
  const j=i*4,r=p[j],g=p[j+1],b=p[j+2],key=(r>>5)*64+(g>>5)*8+(b>>5);
  const a=hist.get(key)||[0,0,0,0];a[0]+=r;a[1]+=g;a[2]+=b;a[3]++;hist.set(key,a)
 }
 const colors=[...hist.values()].sort((a,b)=>b[3]-a[3]).slice(0,5).filter((a,i)=>!i||a[3]>n*.07).map(a=>a.slice(0,3).map(z=>z/a[3]));
 const diff=new Float32Array(n),edge=new Float32Array(n),seeds=[],probes=[];
 for(let i=w+1;i<n-w-1;i++){
  if(blocked[i])continue;
  const j=i*4;
  diff[i]=min(...colors.map(a=>max(abs(p[j]-a[0]),abs(p[j+1]-a[1]),abs(p[j+2]-a[2]))));
  for(let v=j;v<j+3;v++)edge[i]+=abs(p[v-4]-p[v+4])+abs(p[v-w*4]-p[v+w*4])
 }
 const add=(x,y,r,b,count)=>{
  const a=r-x,d=b-y,size=a*d;
  if(min(a,d)<min(w,h)*.045||max(a/d,d/a)>5||size>n*.39||count<size*.19)return;
  if(seeds.some(s=>min(s.r,r)-max(s.x,x)>.79*max(s.r-s.x,a)&&min(s.b,b)-max(s.y,y)>.79*max(s.b-s.y,d)))return;
  const pad=max(3,round(min(a,d)*.055));
  seeds.push({x,y,r,b,count,box:[max(0,round((x-pad)/k)),max(0,round((y-pad)/k)),min(W-1,round((r+pad)/k)),min(H-1,round((b+pad)/k))],points:[]})
 };
 for(const threshold of [47,98,145]){
  const area=Uint8Array.from(diff,d=>d>threshold?1:0);
  const m=area.slice();
  for(let i=w;i<n-w;i++)if(area[i]&&area[i-1]+area[i+1]+area[i-w]+area[i+w]<3)m[i]=0;
  PixelOps.components(m,w,h,n*.0015,n*.36,a=>add(a.x,a.y,a.r,a.b,a.count))
 }
 seeds.sort((a,b)=>b.count-a.count);
 const cols=7,rows=max(3,round(h/w*cols));
 for(let j=0;j<rows;j++)for(let i=0;i<cols;i++){
  let best=0,pt,count=0;
  for(let y=floor((j+.08)*h/rows);y<(j+.92)*h/rows;y+=3)for(let x=floor((i+.08)*w/cols);x<(i+.92)*w/cols;x+=3){
   let score=0;
   for(let u=-3;u<=3;u+=2)for(let v=-3;v<=3;v+=2){
    const a=(y+u)*w+x+v;if(edge[a]>105)score++;
   }
   if(edge[y*w+x]>120)count++;
   if(score>=2&&diff[y*w+x]>23){
    const rank=score+min(6,diff[y*w+x]/29)-4*(abs(x*cols/w-i-.5)+abs(y*rows/h-j-.5));
    if(rank>best){best=rank;pt=[round(x/k),round(y/k),1]}
   }
  }
  if(pt&&count>5&&best>4)probes.push({points:[pt],rank:best+count*.03})
 }
 // Radial gradient votes supply separate prompts for touching round objects.
 const votes=new Uint16Array(n),lo=max(12,round(min(w,h)*.063)),hi=round(min(w,h)*.29);
 for(let i=w+1;i<n-w-1;i++)if(edge[i]>145){
  const j=i*4+1,dx=p[j+4]-p[j-4],dy=p[j+4*w]-p[j-4*w],len=Math.hypot(dx,dy);
  if(len<38)continue;
  for(let r=lo;r<hi;r+=2){
   const d=round(dx*r/len)+round(dy*r/len)*w;
   votes[i+d]++;votes[i-d]++
  }
 }
 const peaks=[],rings=[];
 for(let y=lo;y<h-lo;y+=2)for(let x=lo;x<w-lo;x+=2){
  let v=0;for(let a=-2;a<=2;a++)for(let b=-2;b<=2;b++)v+=votes[(y+a)*w+x+b];
  if(v>44)peaks.push({x,y,v})
 }
 const dirs=Array.from({length:80},(_,i)=>[Math.cos(i*Math.PI/40),Math.sin(i*Math.PI/40)]);
 for(const {x,y} of peaks.sort((a,b)=>b.v-a.v).slice(0,150)){
  if(rings.some(a=>Math.hypot(x-a.x,y-a.y)<a.radius))continue;
  let radius=0,best=0;
  for(let r=lo;r<=min(x-2,y-2,w-x-3,h-y-3,hi);r++){
   let hit=0;
   for(const [dx,dy] of dirs)for(let j=-1;j<=1;j++)if(edge[(y+round((r+j)*dy))*w+x+round((r+j)*dx)]>174){hit++;break}
   if(hit>=60&&hit+r*.55>best){best=hit+r*.55;radius=r}
  }
  if(!radius||rings.some(a=>Math.hypot(x-a.x,y-a.y)<.82*(a.radius+radius)))continue;
  const d=round(radius*1.16);
  rings.push({x,y,radius,ring:radius/k,points:[[round(x/k),round(y/k),1]],box:[max(0,round((x-d)/k)),max(0,round((y-d)/k)),min(W-1,round((x+d)/k)),min(H-1,round((y+d)/k))]});
  if(rings.length>=8)break
 }
 const whole=ObjectDetail.clusters(edge,w,h,k,W,H);
 const scopes=ScopeGraph.plan(edge,diff,blocked,w,h,k,W,H);
 const ordered=[...scopes.filter(s=>s.fill>.26&&!s.panel),...whole,...rings,...seeds.filter(s=>!whole.some(a=>a.box.every((v,i)=>abs(v-s.box[i])<W*.014))).slice(0,16),...probes.sort((a,b)=>b.rank-a.rank).slice(0,22)];
 ordered.scopes=scopes;return ordered
}
function candidate(mask,W,H,prompt,quality){
 const n=W*H;let l=W,t=H,r=0,b=0,count=0,stable=0;
 for(let i=0;i<n;i++)if(mask[i]){
  const x=i%W,y=i/W|0;
  l=min(l,x);r=max(r,x);t=min(t,y);b=max(b,y);count++;if(mask[i]>240)stable++
 }
 const w=r-l+1,h=b-t+1;
 if(count<n*.0014||count>n*.38||w*h>n*.53||count<w*h*.16||min(w,h)<min(W,H)*.034||max(w/h,h/w)>6||stable<count*.59||quality<.55)return;
 if(prompt.box&&count<(prompt.box[2]-prompt.box[0])*(prompt.box[3]-prompt.box[1])*.15)return;
 // A high model score may still refer to a neighboring object.
 if(prompt.box){
  const [x,y,u,v]=prompt.box.map(round);
  let inside=0;
  for(let j=max(t,y);j<min(b,v);j++)for(let i=max(l,x);i<min(r,u);i++)if(mask[j*W+i])inside++;
  if(inside<min(count,(u-x)*(v-y))*.38)return
 }
 const data=new Uint8Array(w*h);
 for(let y=0;y<h;y++)data.set(mask.subarray((t+y)*W+l,(t+y)*W+l+w),y*w);
 return {x:l,y:t,w,h,count,data,cluster:prompt.cluster,score:quality+.22*stable/count+(prompt.box?.length?.08:0)}
}
async function find(c,cells,status,seeds=proposals(c,cells)){
 const W=c.width,H=c.height,bag=[];
 for(let j=0;j<seeds.length;j++){
  const prompt=seeds[j],pt=prompt.points[0];
  if(pt&&!prompt.ring&&bag.some(a=>pt[0]>=a.x&&pt[0]<a.x+a.w&&pt[1]>=a.y&&pt[1]<a.y+a.h&&a.data[(pt[1]-a.y)*a.w+pt[0]-a.x]))continue;
  const show=()=>status('자동 개체 탐색 '+(j+1)+' / '+seeds.length);
  show();
  const result=await call({...prompt,automatic:true,bitmap:j===0?await createImageBitmap(c):null},show);
  const a=candidate(result.mask,W,H,prompt,result.quality);if(!a)continue;
  if(prompt.ring&&min(a.w,a.h)>1.55*prompt.ring)a.score+=.45;
  bag.push(a)
 }
 return bag
}
function combine(bag,W,H){
 const n=W*H,ids=new Uint16Array(n),owners=new Map();
 let id=0,total=0,area=0;
 for(const a of bag.sort((a,b)=>b.score-a.score)){
  const offset=a.y*W+a.x;
  let overlap=0;
  for(let y=0;y<a.h;y++)for(let x=0;x<a.w;x++)if(a.data[y*a.w+x]&&ids[offset+y*W+x])overlap++;
  const owner=owners.get(a.scope);
  if(overlap>(owner && !a.panel ? .76 : .23)*a.count||total+a.count-overlap>n*.66||area+a.w*a.h>3.7*n)continue;
  total+=a.count-overlap;area+=a.w*a.h;
  const slot=owner||++id;if(a.scope)owners.set(a.scope,slot);
  for(let y=0;y<a.h;y++)for(let x=0;x<a.w;x++)if(a.data[y*a.w+x]&&!ids[offset+y*W+x])ids[offset+y*W+x]=slot
 }
 return {mask:ids,photo:true,count:id}
}
function outside([x,y,r,b],[l,t,right,bottom]){
 return max(0,min(right,r)-max(l,x))*max(0,min(bottom,b)-max(t,y))<.09*(r-x)*(b-y)
}
// A caption gives a local coordinate frame. Require four measured paper
// edges and keep the whole print, including its internal light features.
function photoFrames(s,c){
 const W=c.width,H=c.height,frames=[];
 if(W!==s.w||H!==s.h)return frames;
 const src=c.getContext('2d').getImageData(0,0,W,H).data;
 const lines=s.layers.filter(a=>a.tiltBox&&a.y>H*.52&&a.tiltBox.w>W*.075&&Math.abs(a.format.rotation)<18);
 for(const a of lines){
  const x=a.x+a.w/2,y=a.y+a.h/2,angle=a.format.rotation;
  if(lines.some(b=>b!==a&&abs(b.format.rotation-angle)<2&&abs(b.x+b.w/2-x)<W*.18&&b.y>a.y+24&&b.y<a.y+H*.12))continue;
  if(!lines.some(b=>b!==a&&abs(b.format.rotation-angle)<2&&abs(b.x+b.w/2-x)<W*.19&&b.y<a.y-8&&b.y>a.y-H*.12))continue;
  const t=angle*Math.PI/180,u=Math.cos(t),v=Math.sin(t);
  function tone(i,j){
   const X=round(x+i*u-j*v),Y=round(y+j*u+i*v);
   return X<0||Y<0||X>=W||Y>=H?0:src[(Y*W+X)*4+1]
  }
  function edge(horizontal,sign,lo,hi,start,end){
   let best=0,at;
   for(let d=round(lo);d<hi;d++){
    let score=0,n=0;
    for(let q=start;q<end;q+=3){
     const inside=horizontal?tone(q,(d-4)*sign):tone((d-4)*sign,q);
     const outside=horizontal?tone(q,(d+4)*sign):tone((d+4)*sign,q);
     if(!inside||!outside)continue;
     if(inside>130)score+=max(-20,min(80,inside-outside));
     n++
    }
    score/=max(n,(end-start)*.22);
    if(score>best){best=score;at=d*sign}
   }
   return best>17?at:null
  }
  let left=edge(false,-1,W*.092,W*.29,-H*.145,8),right=edge(false,1,W*.092,W*.29,-H*.145,8);
  if(left==null||right==null)continue;
  if(abs(left+right)>.31*(right-left))continue;
  // Captions near the centre of adjacent prints may share a seam.
  if(abs(left+right)>.045*(right-left)){
   const half=min(-left,right);
   left=-half;right=half
  }
  const width=right-left;
  const bottom=edge(true,1,a.tiltBox.h*.46,H*.115,left+9,right-9),top=edge(true,-1,width*.62,width*1.58,left+20,right-20);
  if(top==null||bottom==null||width>W*.43||bottom-top<width*.98||bottom-top>width*1.58||bottom>width*.24)continue;
  const points=[[left,top],[right,top],[right,bottom],[left,bottom]].map(([i,j])=>[x+i*u-j*v,y+j*u+i*v]);
  if(points.some(([X,Y])=>X<0||X>=W||Y<0||Y>=H))continue;
  if(frames.some(f=>abs(f.x-x)<width*.65))continue;
  frames.push({x,y,u,v,left,right,top,bottom,points})
 }
 return frames
}
function ownFrames(m,frames,W,H){
 if(!frames.length)return m;
 const mask=new Uint16Array(m.mask),area=new Map(),hits=new Map();
 let next=0;
 for(const n of mask)if(n){area.set(n,(area.get(n)||0)+1);next=max(next,n)}
 for(const f of frames){
  next++;
  for(let j=0;j<H;j++)for(let i=0;i<W;i++){
   const X=(i-f.x)*f.u+(j-f.y)*f.v,Y=(j-f.y)*f.u-(i-f.x)*f.v;
   if(X<f.left||X>f.right||Y<f.top||Y>f.bottom)continue;
   const k=j*W+i,n=mask[k];
   if(n)hits.set(n,(hits.get(n)||0)+1);
   mask[k]=next
  }
 }
 for(let i=0;i<mask.length;i++)if(hits.get(mask[i])>.36*area.get(mask[i]))mask[i]=0;
 return {...m,mask,count:new Set(mask).size-1,photo:true}
}


async function separate(s,status){
 let added=0;
 for(const l of [...s.layers]){
  const inset=l.type==='object'&&l.bitmap&&l.w*l.h<=s.w*s.h*.48;
  if(l.type!=='background'&&!(l.type==='object'&&l.bitmap))continue;
  if(inset&&!s.layers.some(a=>a.type==='text'&&a.x>=l.x&&a.y>=l.y&&a.x+a.w<=l.x+l.w&&a.y+a.h<=l.y+l.h))continue;
  let c=l.canvas;
  const scene=c;
  const W=c.width,H=c.height;
  if(min(W,H)<60||l.rotation||l.rotate)continue;
  const cells=(s.plan?.cells||[]).map(a=>({...a,x:(a.x-l.x)*W/l.w,y:(a.y-l.y)*H/l.h,w:a.w*W/l.w,h:a.h*H/l.h})).filter(a=>a.x>=0&&a.y>=0&&a.x+a.w<=W&&a.y+a.h<=H);
  try{
   let pixels=c.getContext('2d').getImageData(0,0,W,H).data;
   let clear=false;for(let i=3;i<pixels.length;i+=64)if(pixels[i]<245){clear=true;break}
   if(clear)continue;
   let m,expected=0;
   status('전체 구도 및 반복 설명판 분석');
   try{m=SceneLayout.plan(c,cells)}catch(e){s.trace.push('구도 분석 보류 · '+e.message)}
   let parts,region,supports=[];
   try{region=RegionGraph.plan(c,m)}catch(e){s.trace.push('배치 분석 보류 · '+e.message)}
   status('글상자별 배경 도형과 연결 관계 검사');
   try{
    // Structured card graphs already own their individual supports.
    if(!region?.family){
     let boxes=PanelGraph.plan(s,l,c,cells);
     if(region)boxes=boxes.filter(a=>a.y>H*.58&&a.y+a.h<H*.83&&a.w>W*.25&&a.w<W*.47)
       .map(a=>({...a,x:a.x-W*.005,y:a.y-H*.008,w:a.w+W*.01,h:a.h+H*.016,tip:H*.039}));
     if(boxes.length){
      const layer=PanelGraph.lift(c,boxes);
      if(!layer)throw Error('도형 재합성 확인 필요');
      if(layer.objects.length<boxes.length)s.warnings.push('경계가 불확실한 배경 도형 '+(boxes.length-layer.objects.length)+'개 확인');
      supports=layer.objects;
      const items=layer.objects.map(a=>({...a,bitmap:true,x:l.x+a.x*l.w/W,y:l.y+a.y*l.h/H,w:a.w*l.w/W,h:a.h*l.h/H}));
      c=layer.background;
      pixels=c.getContext('2d').getImageData(0,0,W,H).data;
      if(region)region.raw.data.set(pixels);
      else m=SceneLayout.plan(c,cells);
      l.canvas=c;
      s.layers.splice(s.layers.indexOf(l)+1,0,...items);
      added+=items.length;s.trace.push('텍스트 배경 도형 · '+items.length+'개 영역 계획')
     }
    }
   }catch(e){s.warnings.push('텍스트 배경 확인 · '+e.message)}
   if(inset)continue;
   try{
    if(region){
     status('경계 추적 및 연결 관계 확인');
     const result=RegionGraph.split(region);
     if(result.objects.length===region.count&&result.error<.3){
      parts=result;m={kind:region.kind,count:region.count};
      s.trace.push('윤곽 그래프 · '+result.objects.map(a=>a.name).join(' / '))
     }
    }
   }catch(e){s.trace.push('그래프 보류 · '+e.message)}
   if(m?.count){
    s.trace.push(m.kind+' · '+m.count+'개 영역 계획');
    status(m.kind+' · '+m.count+'개 영역 분리')
   }
   if(!m?.count){
    status('반복 구조와 연결 범위 계획');
    // Preserve the original silhouette evidence for recognition. Filled
    // holes left by the panel pass must not create new segmentation cues.
    const seeds=proposals(scene,cells);
    s.trace.push('분리 전 배치 분석 · '+seeds.scopes.length+'개 영역 후보');
    try{m=AssemblyGraph.plan(seeds,pixels,W,H,cells)}catch(e){s.trace.push('반복 구조 보류 · '+e.message)}
    // Retain v1.7.1 probes on photographic scenes without independent panel evidence.
    const layout=ReuseGraph.plan(s,l,W,H,seeds,m);
    if(!layout.groups.some(g=>g.panel)){
     layout.groups=m?[]:seeds.scopes;
     layout.probes=seeds
    }
    expected=layout.expected;
    status(expected?'전체 배치 · '+expected+'개 그림 범위 우선 검사':'독립 그림과 연결부 탐색');
    if(m)s.trace.push('원형 구조 그래프 · 네 축과 외곽을 한 개체로 통합');
    if(!unavailable)try{
     // An assembly owns all of its interior, including holes. Do not
     // rediscover its spokes or let a competing box trim its silhouette.
     const remaining=m?layout.probes.filter(a=>a.box&&outside(a.box,m.box)):layout.probes;
     // Reject a second mask on the newly filled footprint of a caption.
     const bag=(await find(scene,cells,status,remaining)).filter(a=>!supports.some(b=>{
      const dx=max(0,min(a.x+a.w,b.x+b.w)-max(a.x,b.x));
      const dy=max(0,min(a.y+a.h,b.y+b.h)-max(a.y,b.y));
      return dx*dy>.72*a.w*a.h
     }));
     if(bag.length){
      status("전체 윤곽과 부분 후보 비교");
      const keep=ScopeGraph.bind(ObjectDetail.select(bag,c),layout.groups,W,H,pixels);
      const free=m?keep.filter(a=>outside([a.x,a.y,a.x+a.w,a.y+a.h],m.box)&&a.count>W*H*.014):keep;
      const other=ObjectDetail.group(combine(free,W,H),c,cells);
      if(!m)m=other;
      else if(other.count){
       for(let i=0;i<other.mask.length;i++)if(other.mask[i]&&!m.mask[i])m.mask[i]=other.mask[i]+1;
       m.count+=other.count; m.kind='그림 묶음'
      }
     }
    }catch(e){stop();unavailable=true;s.warnings.push('AI 탐색 실패 · 색상 분석으로 전환 · '+e.message)}
   }
   status('배경 복원 및 개체 재합성 검사');
   if(!m?.count)m=JiniMasks.plan(c,cells);
   if(!parts&&!m.plane){
    const frames=photoFrames(s,scene);
    if(frames.length){m=ownFrames(m,frames,W,H);s.trace.push('사진 외곽선 우선 '+frames.length+'개')}
   }
   const protectedCells=m.kind?cells.filter(b=>b.w*b.h<W*H*.016&&cells.length>=6):cells;
   if(!expected&&m.kind)expected=m.count;
   if(!parts){
    const original=()=>JiniRestore.split(c,m,protectedCells,false);
    try{parts=JiniRestore.split(c,m,protectedCells)}catch(err){
     if(!m.refined)throw err;
     parts=original();s.trace.push('경계 보정 검증 실패 · 보정 전으로 복귀')
    }
    if(parts.audit){
     const a=parts.audit;
     s.trace.push('테두리 '+a.tested+'픽셀 검사 · '+a.changed+'픽셀 보정 · 잔상 지표 '+a.before+' → '+a.after);
     if(a.risk>max(32,a.tested*.13))s.warnings.push('그림 가장자리 확인 권장')
    }
   }
   if(expected&&parts.objects.length<expected)s.warnings.push('그림 범위 확인 · 예상 '+expected+'개, 추출 '+parts.objects.length+'개');
   if(!Number.isFinite(parts.error)||parts.error>2)throw Error('재합성 오차 초과');
   if(!parts.objects.length)continue;
   const items=parts.objects.map((a,i)=>({...a,bitmap:true,name:parts.objects[i].name&&!a.name.startsWith('개체 ')?a.name:m.kind?m.kind+' '+(i+1):'자동 개체 '+(added+i+1),x:l.x+a.x*l.w/W,y:l.y+a.y*l.h/H,w:a.w*l.w/W,h:a.h*l.h/H}));
   s.layers.splice(s.layers.indexOf(l),1,{...l,canvas:parts.background},...items);
   added+=items.length;s.trace.push('재합성 평균 오차 '+parts.error.toFixed(3))
  }catch(e){s.warnings.push('개체 분리 보류 · '+e.message)}
 }
 s.method+=' · 자동 분리 '+added+'개';
 s.autoCount=added
}
window.AutoObjects={separate,find,combine,stop,reset,proposals};
})();
