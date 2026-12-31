(()=>{
'use strict';
const {min,max,abs,hypot,round,floor,ceil}=Math;
// Ring nodes are detected before SAM. Require a closed four-edge cycle,
// compatible scale, short gaps and repeated rims. A row of icons is not a cycle.
function cycles(seeds){
 const nodes=seeds.filter(s=>s.ring).map(s=>({x:s.points[0][0],y:s.points[0][1],r:s.ring}));
 const edges=(a,b,horizontal)=>{
  const dx=b.x-a.x,dy=b.y-a.y,d=horizontal?dx:dy,t=horizontal?dy:dx;
  return d>1.6*max(a.r,b.r)&&d<3.38*min(a.r,b.r)&&abs(t)<.16*d
 };
 const plans=[];
 // A high-contrast highlight can suppress a center vote. Infer a missing
 // corner from two perpendicular edges, then test its actual rim below.
 const add=(points)=>{
  const ordered=points.slice().sort((a,b)=>a.y-b.y),[a,b]=ordered.slice(0,2).sort((a,b)=>a.x-b.x),[c,d]=ordered.slice(2).sort((a,b)=>a.x-b.x);
  const dx=(b.x-a.x+d.x-c.x)/2,dy=(c.y-a.y+d.y-b.y)/2;
  if(min(dx,dy)<max(dx,dy)*.79)return;
  plans.push({nodes:[a,b,c,d],r:(dx+dy)/4})
 };
 for(const a of nodes)for(const b of nodes)if(edges(a,b,true))
 for(const c of nodes)if(edges(a,c,false))for(const d of nodes)if(edges(b,d,false)&&edges(c,d,true)){
  add([a,b,c,d])
 }
 if(!plans.length)for(const a of nodes)for(const b of nodes)for(const c of nodes){
  const dx=b.x-a.x,dy=c.y-a.y;
  if(abs(b.y-a.y)>.17*abs(dx)||abs(c.x-a.x)>.17*abs(dy)||min(abs(dx),abs(dy))<a.r*1.7||max(abs(dx),abs(dy))>3.2*a.r)continue;
  add([a,b,c,{x:b.x,y:c.y,r:a.r}])
 }
 return plans.sort((a,b)=>b.r-a.r)
}
// Refine each axis by accumulating gradient energy on concentric circles.
// Use several radii so a single bright tooth cannot shift the whole contour.
function refine(node,p,w,h,r){
 const dirs=Array.from({length:40},(_,i)=>[Math.cos(i*Math.PI/20),Math.sin(i*Math.PI/20)]);
 let best=-1,res=node;
 for(const step of [max(2,round(r/29)),1]){
  const range=step===1?max(2,round(r/25)):round(r*.26),x0=res.x,y0=res.y;
  for(let y=y0-range;y<=y0+range;y+=step)for(let x=x0-range;x<=x0+range;x+=step){
   if(x<r||y<r||x>=w-r||y>=h-r)continue;
   let score=0;
   for(let rad=round(r*.12);rad<r*.95;rad+=max(1,round(r/85))){
    let g=0;
    for(const [a,b] of dirs){
     const j=4*((y+round(rad*b))*w+x+round(rad*a));
     g+=min(100,abs(p[j-4]-p[j+4])+abs(p[j-4*w]-p[j+4*w]))
    }
    score+=g*g*g
   }
   if(score>best){best=score;res={x,y,r:node.r}}
  }
 }
 return res
}
function outline(plan,p,w,h,cells){
 const n=w*h;
 if(plan.r<h*.06||plan.nodes.some(a=>a.x<0||a.y<0||a.x>=w||a.y>=h))return;
 const nodes=plan.nodes.map(a=>refine(a,p,w,h,plan.r));
 const [a,b,c,d]=nodes;
 const r=max(b.x-a.x,d.x-c.x,c.y-a.y,d.y-b.y)/2;
 if(min(b.x-a.x,d.x-c.x,c.y-a.y,d.y-b.y)<1.54*r)return;
 const l=max(0,floor(min(...nodes.map(a=>a.x))-1.15*r)),t=max(0,floor(min(...nodes.map(a=>a.y))-1.15*r));
 const right=min(w,ceil(max(...nodes.map(a=>a.x))+1.15*r)),bottom=min(h,ceil(max(...nodes.map(a=>a.y))+1.15*r));
 if((right-l)*(bottom-t)>n*.58||r<h*.06)return;
 if(cells.some(a=>a.x<right&&a.y<bottom&&a.x+a.w>l&&a.y+a.h>t))return;
 // Estimate the local field from repeated colors between spokes and outside rims.
 const hist=new Map();
 for(let y=t;y<bottom;y+=2)for(let x=l;x<right;x+=2){
  const i=4*(y*w+x),a=p[i],b=p[i+1],c=p[i+2],key=(a>>5)*64+(b>>5)*8+(c>>5);
  let z=hist.get(key);if(!z)hist.set(key,z=[0,0,0,0]);
  z[0]+=a;z[1]+=b;z[2]+=c;z[3]++
 }
 const bg=[...hist.values()].sort((a,b)=>b[3]-a[3])[0];
 if(bg[3]*4<(right-l)*(bottom-t)*.085)return;
 for(let i=0;i<3;i++)bg[i]/=bg[3];
 function diff(x,y){
  const j=4*(y*w+x),a=p[j]-bg[0],b=p[j+1]-bg[1],c=p[j+2]-bg[2];
  return max(abs(a),abs(b),abs(c),abs(a-b),abs(a-c),abs(b-c))
 }
 const coverage=nodes.map(a=>{
  const radii=[];
  for(let j=0;j<144;j++){
   const theta=Math.PI*j/72,dx=Math.cos(theta),dy=Math.sin(theta);
   let peak=0,run=0;
   for(let k=floor(r*1.09);k>=r*.62;k--){
    const x=round(a.x+dx*k),y=round(a.y+dy*k);
    if(x<0||x>=w||y<0||y>=h)continue;
    if(diff(x,y)>70){if(++run>=max(2,r*.035)){peak=k+run-1;break}}else run=0
   }
   radii.push(peak)
  }
  return radii.filter(v=>v>.78*r).length/144
 });
 if(min(...coverage)<.61||coverage.reduce((a,b)=>a+b,0)<3.18)return;
 const mask=new Uint16Array(n);
 const high=bg.indexOf(max(...bg.slice(0,3))),low=bg.indexOf(min(...bg.slice(0,3)));
 const chromatic=bg[high]-bg[low]>24;
 const cx=nodes.reduce((sum,a)=>sum+a.x,0)/4,cy=nodes.reduce((sum,a)=>sum+a.y,0)/4;
 for(let y=t;y<bottom;y++)for(let x=l;x<right;x++){
  const central=abs(x-cx)<.70*r&&abs(y-cy)<1.91*r;
  let dist=Infinity;
  for(const a of nodes)dist=min(dist,(x-a.x)**2+(y-a.y)**2);
  if(!central&&dist>(1.005*r)**2)continue;
  const j=4*(y*w+x),contrast=diff(x,y);
  if(chromatic&&dist>(.82*r)**2&&!central&&p[j+low]-p[j+high]<7&&contrast<135)continue;
  if(contrast>46)mask[y*w+x]=1
 }
 // Keep attached teeth and bridges. Remove line fragments outside the motif.
 PixelOps.components(mask,w,h,1,n,(a,list)=>{
  if(a.count<r*r*.025||min(a.r-a.x,a.b-a.y)<r*.046)
   for(let j=0;j<a.count;j++)mask[list[j]]=0
 });
 // Open only the outer band. Thin spokes and lettering inside are untouched.
 const clean=mask.slice(),step=max(1,round(r*.012));
 for(let y=t+step;y<bottom-step;y++)for(let x=l+step;x<right-step;x++){
  const i=y*w+x;
  if(!clean[i]||nodes.some(a=>(x-a.x)**2+(y-a.y)**2<(.83*r)**2)||abs(x-cx)<.72*r)continue;
  let solid=false;
  for(let u=-step;u<=step&&!solid;u++)for(let v=-step;v<=step;v++){
   const j=i+u+v*w;
   if(clean[j]&&clean[j-step]&&clean[j+step]&&clean[j-step*w]&&clean[j+step*w]){solid=true;break}
  }
  if(!solid)mask[i]=0
 }
 const holes=Uint8Array.from(mask,v=>1-v);
 PixelOps.components(holes,w,h,1,r*r*.004,(a,list)=>{
  if(a.x>l&&a.y>t&&a.r<right&&a.b<bottom)for(let i=0;i<a.count;i++)mask[list[i]]=1
 });
 for(const a of nodes){
  let area=0;
  for(let y=max(0,floor(a.y-r));y<min(h,a.y+r);y++)for(let x=max(0,floor(a.x-r));x<min(w,a.x+r);x++)
   if(mask[y*w+x]&&(x-a.x)**2+(y-a.y)**2<=r*r)area++;
  if(area<r*r*.68||area>r*r*3.04)return
 }
 return {mask,graphic:{nodes,r,bg,box:[l,t,right,bottom]},count:1,kind:'연결된 원형 구조',refined:true,photo:true,box:[l,t,right,bottom]}
}
function plan(seeds,p,w,h,cells){
 for(const cycle of cycles(seeds).slice(0,4)){
  const result=outline(cycle,p,w,h,cells);if(result)return result
 }
}
window.AssemblyGraph={plan};
})();