(()=>{
'use strict';
const {abs,min,max,round,floor,ceil}=Math;
function plan(s,l,c,cells){
 const W=c.width,H=c.height,w=min(1050,W),h=round(H*w/W),n=w*h;
 const ctx=Engine.make(w,h).getContext('2d');
 ctx.drawImage(c,0,0,w,h);
 const p=ctx.getImageData(0,0,w,h).data;
 const labels=s.layers.filter(a=>a.type==='text').map(a=>({
  x:(a.x+a.w/2-l.x)*w/l.w,y:(a.y+a.h/2-l.y)*h/l.h,w:a.w*w/l.w,h:a.h*h/l.h
 })).filter(a=>a.x>0&&a.y>0&&a.x<w&&a.y<h);
 const nodes=[];
 function add(x,y,r,b,score,shape,rad=0){
  const dx=r-x,dy=b-y;
  if(x<1||y<1||r>=w-1||b>=h-1||dx<w*.036||dy<h*.026||dx*dy>n*.28||dx*dy<n*.00135)return;
  const anchors=labels.filter(a=>a.x>x&&a.x<r&&a.y>y&&a.y<b&&a.w<dx*1.35&&a.h<dy*1.6);
  if(!anchors.length||cells.some(a=>cells.length>=6&&abs((a.x+a.w/2)*w/W-(x+r)/2)<dx*.12&&abs((a.y+a.h/2)*h/H-(y+b)/2)<dy*.12&&abs(a.w*w/W-dx)<dx*.18&&abs(a.h*h/H-dy)<dy*.18))return;
  nodes.push({x,y,r,b,score,shape,rad,anchors,area:dx*dy})
 }
 const diff=(i,j)=>max(abs(p[i*4]-p[j*4]),abs(p[i*4+1]-p[j*4+1]),abs(p[i*4+2]-p[j*4+2]));
 // Connected interiors bounded by color discontinuities. Multiple text
 // lines inside one contour share its node. Test both soft and hard rims.
 const queue=new Int32Array(n),seen=new Uint8Array(n);
 for(const threshold of [13,30]){
  seen.fill(0);
  for(let i=0;i<n;i++){
   if(seen[i])continue;
   let x=w,y=h,r=0,b=0,end=1;queue[0]=i;seen[i]=1;
   for(let t=0;t<end;t++){
    const k=queue[t],u=k%w,v=floor(k/w);
    x=min(x,u);r=max(r,u);y=min(y,v);b=max(b,v);
    for(const j of [k-1,k+1,k-w,k+w])if(j>=0&&j<n&&!seen[j]&&abs(u-j%w)<=1&&diff(k,j)<threshold&&diff(i,j)<threshold*3){
     queue[end++]=j;seen[j]=1
    }
   }
   const dx=r-x+1,dy=b-y+1,fill=end/(dx*dy);
   if(end<n*.0013||end>n*.29||fill<.72||x<2||y<2||r>w-3||b>h-3)continue;
   const rows=new Int32Array(dy),cols=new Int32Array(dx);
   for(let t=0;t<end;t++){const k=queue[t];rows[floor(k/w)-y]++;cols[k%w-x]++}
   const full=rows.filter(v=>v>dx*.92).length/dy,wide=cols.filter(v=>v>dy*.92).length/dx;
   const oval=fill<.85&&abs(dx/dy-1)<.33&&full>.2&&wide>.2;
   if(!oval&&(fill<.85||full<.38||wide<.42))continue;
   // Reject components whose edges were made by a gradual color drift.
   let strong=0,total=0;
   for(const [a,d,stride,step] of [[y*w+x,dx,1,w],[b*w+x,dx,1,-w],[y*w+x,dy,w,1],[y*w+r,dy,w,-1]]){
    for(let j=floor(d*.22);j<d*.78;j++){
     const i=a+j*stride;total++;if(diff(i+step,i-step*2)>24)strong++
    }
   }
   if(strong<total*(oval?.22:.58))continue;
   const rad=min(dx*.45,dy*.45,max(0,(dx-rows[1])*.75));
   add(x,y,r+1,b+1,fill+strong/total+.43,oval?'oval':'rect',rad)
  }
 }

 // Match horizontal rules above and below each label, then require side
 // evidence. An open paragraph or a single separator never makes a box.
 const runs=[];
 for(let y=2;y<h-2;y++){
  let start=0,last=0;
  for(let x=2;x<w;x++){
   const i=y*w+x;
   if(x<w-2&&diff(i-w,i+w)>38){
    if(!start)start=x;
    last=x
   }else if(start&&(x-last>2||x===w-1)){
    if(last-start>w*.045)runs.push({x:start,r:last,y});
    start=0
   }
  }
 }
 for(const a of labels){
  const near=runs.filter(t=>t.x<a.x&&t.r>a.x&&t.r-t.x>a.w*.6&&abs(t.y-a.y)<max(h*.12,a.h*1.5)&&abs(t.y-a.y)>a.h*.26);
  const top=near.filter(t=>t.y<a.y).slice(-16),bottom=near.filter(t=>t.y>a.y).slice(0,16);
  for(const u of top)for(const v of bottom){
   const d=v.y-u.y,len=u.r-u.x;
   if(d<a.h*.68||d<h*.029||d>h*.29||abs(u.x-v.x)+abs(u.r-v.r)>len*.29||d>len*1.25)continue;
   let x=min(u.x,v.x),r=max(u.r,v.r);
   function side(t,dir){
    let best=0,z=t;
    for(let k=-3;k<=min(d*.52,len*.23);k++){
     const xx=t+dir*k;if(xx<2||xx>w-3)continue;
     let hits=0;
     for(let j=ceil(d*.19);j<d*.81;j++){const i=(u.y+j)*w+xx;if(diff(i-1,i+1)>28)hits++}
     if(hits>best){best=hits;z=xx}
    }
    return [z,best/(d*.62)]
   }
   const [l1,f]=side(x,-1),[r1,g]=side(r,1);
   if(min(f,g)<.54||len>d*2.8&&(abs(l1-x)+abs(r1-r)>d*.45))continue;
   const pad=max(0,min(d*.33,((x-l1)+(r1-r))*.52));
   add(l1-1,u.y-1,r1+2,v.y+2,1.25+(f+g)*.5-abs((u.y+v.y)/2-a.y)/d*.15,'rect',pad)
  }
 }
 // Signs on photographs can have grain or a sloping edge. Vote along
 // four independent strips and require a quiet interior between them.
 for(const a of labels){
  if(a.w>w*.4||a.w<w*.05||a.h>h*.16||a.h<h*.026||a.w<a.h*1.65)continue;
  function boundary(vertical,sign){
   const axis=vertical?a.x:a.y,d=vertical?a.w:a.h,span=vertical?a.h:a.w;
   let best=0,pos=0;
   for(let u=round(d*.42);u<=d*(vertical?.66:.88);u++){
    const k=round(axis+sign*u);
    if(k<4||k>=(vertical?w:h)-4)continue;
    let votes=0,energy=0,total=0;
    for(let j=-floor(span*.36);j<=span*.36;j++){
     const t=round((vertical?a.y:a.x)+j);
     if(t<0||t>=(vertical?h:w))continue;
     const i=vertical?t*w+k:k*w+t,step=vertical?1:w;
     const v=diff(i-step*2,i+step*2);
     energy+=min(70,v);if(v>23)votes++;total++
    }
    const score=(votes+energy/70)/total-(vertical?1.6:.55)*abs(u/d-.57);
    if(score>best){best=score;pos=k}
   }
   return [pos,best]
  }
  const edges=[boundary(true,-1),boundary(true,1),boundary(false,-1),boundary(false,1)];
  const [[x],[r],[y],[b]]=edges;
  if(edges.some(e=>e[1]<.82)||edges.reduce((v,e)=>v+e[1],0)<5.25)continue;
  let calm=0,total=0;
  const mid=round(a.y)*w+round(a.x);
  for(let v=y+3;v<b-2;v+=2)for(let u=x+3;u<r-2;u+=2){
   if(diff(mid,v*w+u)<34)calm++;total++
  }
  if(total&&calm>total*.72)add(x-1,y-1,r+2,b+2,1.15,'rect',min(4,(b-y)*.1))
 }
 const accepted=[];
 for(const a of nodes.sort((a,b)=>b.score-a.score||b.area-a.area)){
  if(accepted.some(b=>max(0,min(a.r,b.r)-max(a.x,b.x))*max(0,min(a.b,b.b)-max(a.y,b.y))>.12*min(a.area,b.area)))continue;
  accepted.push(a)
 }
 // Find a contrasting outer rule before cropping a dark caption field.
 const gold=(x,y)=>{
  if(x<0||x>=w||y<0||y>=h)return false;
  const i=(y*w+x)*4;
  return p[i]>84&&p[i]>p[i+2]+34&&p[i]>=p[i+1]
 };
 for(const a of accepted){
  const {x,y,r,b}=a,dx=r-x,dy=b-y;
  if(dx<dy*2||a.shape==='oval')continue;
  const cx=floor((x+r)/2),cy=floor((y+b)/2);
  if(gold(cx,cy)&&gold(cx-floor(dx*.23),cy)&&gold(cx+floor(dx*.23),cy)&&dx<w*.2){
   a.metal=true;continue
  }
  if(dx<w*.4)continue;
  function rim(pos,dir){
   let best=0;
   for(let d=-2;d<=min(10,dy*.18);d++){
    let hits=0;
    for(let j=x+5;j<r-5;j++)if(gold(j,pos+dir*d))hits++;
    if(hits>dx*.68)best=d+1
   }
   return max(0,best)
  }
  const up=rim(y,-1),down=rim(b,1);
  if(up&&down){a.y-=up;a.b+=down;a.x-=min(6,up);a.r+=min(6,down);a.rad=2}
 }
 return accepted.map(a=>({...a,x:a.x*W/w,y:a.y*H/h,w:(a.r-a.x)*W/w,h:(a.b-a.y)*H/h,rad:a.rad*W/w}))
}
// Peel text supports first. The main detector sees their repaired backing,
// so it cannot absorb them into the parent illustration.
function lift(c,boxes){
 const W=c.width,H=c.height;
 if(!boxes.length)return;
 const source=c.getContext('2d').getImageData(0,0,W,H).data;
 const mask=new Uint16Array(W*H),halo=new Uint8Array(W*H),holes=new Uint8Array(W*H);
 let count=0;
 for(const [idx,b] of boxes.entries()){
  const {x,y,w,h,rad}=b,tip=b.tip||0,mid=y+h/2;
  const left=max(0,floor(x-tip-2)),top=max(0,floor(y-2)),width=min(W-left,ceil(w+2*tip+5)),height=min(H-top,ceil(h+5));
  const g=Engine.make(width,height).getContext('2d');g.translate(-left,-top);
  g.beginPath();
  if(tip){
   for(const [u,v] of [[x,y],[x+w,y],[x+w,mid-tip],[x+w+tip,mid],[x+w,mid+tip],[x+w,y+h],[x,y+h],[x,mid+tip],[x-tip,mid],[x,mid-tip]])g.lineTo(u,v)
  }else if(b.shape==='oval')g.ellipse(x+w/2,mid,w/2,h/2,0,0,2*Math.PI);
  else g.roundRect(x,y,w,h,min(rad,h/2,w/2));
  g.closePath();g.fill();
  const a=g.getImageData(0,0,width,height).data;
  for(let i=0;i<width*height;i++)if(a[i*4+3]){
   const j=left+i%width+(top+floor(i/width))*W;
   if(mask[j]||source[4*j+3]!==255)continue;
   if(b.metal){
    const u=j%W,v=floor(j/W),edge=min(u-x,x+w-u);
    const k=4*j;
    if((edge<w*.14||min(v-y,y+h-v)<h*.16)&&
       (source[k]<68||source[k]-source[k+2]<25||source[k]+3<source[k+1]))continue;
   }
   mask[j]=idx+1;halo[j]=a[4*i+3];count++;
   for(let dy=-2;dy<=2;dy++){
    const row=floor(j/W)+dy;if(row>=0&&row<H)holes.fill(1,row*W+max(0,j%W-2),row*W+min(W,j%W+3))
   }
  }
 }
 if(!count||count>.76*W*H)return;
 const healed=PixelOps.heal(source,holes,W,H),bg=source.slice();
 for(let i=0;i<mask.length;i++)if(mask[i]){
  for(let j=4*i;j<4*i+3;j++)bg[j]=healed[j]
 }
 // Raster supports retain texture and alpha. Reserve panel for native OOXML.
 const objects=PixelOps.separate(source,bg,mask,W,H,'object',true,halo);
 if(objects.length!==boxes.length)return;
 objects.forEach((o,i)=>o.name='텍스트 배경 도형 '+(i+1));
 const check=PixelOps.canvas(W,H,bg).getContext('2d');
 for(const o of objects)check.drawImage(o.canvas,o.x,o.y);
 const rgba=check.getImageData(0,0,W,H).data;
 let error=0;
 for(let i=0;i<rgba.length;i++){
  const d=abs(rgba[i]-source[i]);if(d>4)return;error+=d
 }
 return {background:PixelOps.canvas(W,H,bg),objects,error:error/(3*W*H)}
}
window.PanelGraph={plan,lift};
})();
