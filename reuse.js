(()=>{
'use strict';
const {abs,min,max,round,floor}=Math;
const area=([l,t,r,b])=>(r-l)*(b-t);
function overlap(a,b){return max(0,min(a[2],b[2])-max(a[0],b[0]))*max(0,min(a[3],b[3])-max(a[1],b[1]))}
// Project text and diagram regions into one coordinate system. An independent
// caption in each column is evidence against treating the row as a single item.
function plan(s,l,w,h,seeds,assembly){
 const labels=s.layers.filter(a=>a.type==='text'&&a.text?.trim()).map(a=>[(a.x-l.x)*w/l.w,(a.y-l.y)*h/l.h,(a.x+a.w-l.x)*w/l.w,(a.y+a.h-l.y)*h/l.h])
  .filter(b=>area(b)>0&&b[2]-b[0]<w*.58&&b[1]>h*.09&&b[3]<h*.96);
 const groups=[];
 for(const p of seeds.scopes.slice().sort((a,b)=>area(b.box)-area(a.box))){
  const b=p.box;
  if(p.fill<=.26||p.count<=100||assembly&&overlap(b,assembly.box)>.1*area(b))continue;
  if(groups.some(g=>overlap(g.box,b)>.82*area(b)))continue;
  const captions=labels.filter(q=>overlap(b,q)>.72*area(q));
  groups.push({...p,captions})
 }
 // Separate comparable neighbors when both have their own captions.
 for(const a of groups)for(const b of groups){
  if(a===b||!a.captions.length||!b.captions.length||area(a.box)>1.6*area(b.box)||overlap(a.box,b.box)>.08*area(a.box))continue;
  const [x,y,r,d]=a.box,[u,v,e,f]=b.box;
  if(abs(y-v)+abs(d-f)<.38*(d-y)||abs(x-u)+abs(r-e)<.38*(r-x))a.panel=b.panel=true
 }
 const probes=seeds.filter(a=>!a.id||groups.some(g=>g.id===a.id&&!g.panel));
 return {groups,probes,expected:groups.length+(assembly?1:0)}
}
// A transfer test evaluates the edge independently on black and white.
// Minimize residual contrast against the repaired backing while keeping
// both composites close to the original cutout and preserving thin lines.
function refine(src,bg,replacement,ids,halo,w,h){
 let tested=0,changed=0,before=0,after=0,risk=0;
 for(let i=0;i<ids.length;i++){
  if(!ids[i]||!halo[i]||halo[i]===255)continue;
  const k=4*i,a=halo[i]/255,x=i%w;
  let inner=-1,best=0;
  for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){
   const j=i+dy*w+dx;
   if(x+dx<0||x+dx>=w||ids[j]!==ids[i]||j===i)continue;
   const score=(halo[j]||255)-9*(dx*dx+dy*dy);
   if(score>best){inner=j*4;best=score}
  }
  if(inner<0||best<150)continue;
  tested++;
  // If the observed edge lies on the line between a solid inner pixel and
  // the healed plate, solve one common alpha for all three channels.
  let dot=0,norm=0,residual=0,gap=0;
  for(let q=0;q<3;q++){
   const d=src[inner+q]-replacement[k+q];
   dot+=(src[k+q]-replacement[k+q])*d;norm+=d*d;
   gap+=abs(bg[k+q]-replacement[k+q])
  }
  const fit=min(1,max(0,dot/(norm||1)));
  for(let q=0;q<3;q++)residual+=abs(src[k+q]-replacement[k+q]-fit*(src[inner+q]-replacement[k+q]));
  if(best>=215&&norm>2400&&gap>24&&fit>.08&&abs(fit-a)<.34&&residual<15){
   for(let q=0;q<3;q++)bg[k+q]=replacement[k+q];
   halo[i]=round(255*fit);before+=gap;changed++;continue
  }
  let old=0,next=0,lo=0,hi=0,sourceErr=0;
  const proposal=[];
  for(let q=0;q<3;q++){
   const z=k+q,s=src[z],b=bg[z],base=replacement[z],f=src[inner+q];
   // Solve for the backing that makes the boundary match the nearest
   // opaque foreground. Limit variation to avoid bleeding adjacent colors.
   const target=(s-a*f)/(1-a);
   const delta=max(-34,min(34,target-b));
   const v=round(max(0,min(255,b+delta*.65)));
   proposal.push(v);
   const opacity=(base)=>max(a,s<base?1-s/base:s>base?(s-base)/(255-base):0);
   const av=opacity(v),ab=opacity(b);
   const black=s-(1-av)*v,white=black+(1-av)*255;
   const prior=s-(1-ab)*b;
   lo+=abs(black-a*f);hi+=abs(white-(a*f+(1-a)*255));
   sourceErr+=min(abs(prior-a*f),abs(prior+(1-ab)*255-(a*f+(1-a)*255)));
   old+=abs(b-base);next+=abs(v-base)
  }
  before+=old;
  if(old>48&&next<old-3&&max(lo,hi)<sourceErr&&max(lo,hi)<92){
   for(let q=0;q<3;q++)bg[k+q]=proposal[q];
   changed++;after+=next
  }else after+=old;
  if(max(lo,hi)>110&&old>110)risk++
 }
 return {tested,changed,before:round(before),after:round(after),risk}
}
window.ReuseGraph={plan,refine};
})();
