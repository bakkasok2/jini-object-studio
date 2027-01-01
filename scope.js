(()=>{
'use strict';
const {abs,min,max,floor,ceil,round}=Math;
// Build the region adjacency graph before requesting any decoder masks.
// Dense regions are nodes. Weak pixels may support an edge but never seed
// a node by themselves. This keeps long leader lines out of object boxes.
function plan(edge,diff,blocked,w,h,k,W,H){
 const step=max(3,round(min(w,h)/72)),cols=ceil(w/step),rows=ceil(h/step);
 const n=cols*rows,active=new Uint8Array(n),barrier=new Uint8Array(n),support=new Uint8Array(n);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const i=y*w+x,j=floor(y/step)*cols+floor(x/step);
  if(blocked[i])barrier[j]=1;
  if(edge[i]>130&&diff[i]>22)active[j]++;
  if(edge[i]>88||diff[i]>58)support[j]++
 }
 for(let j=0;j<n;j++)active[j]=!barrier[j]&&active[j]>=ceil(step*step*.24)?1:0;
 const nodes=[];
 const labels=PixelOps.components(active,cols,rows,2,n,(a)=>nodes.push(a));
 const links=new Map(),parent=Array.from({length:n+1},(_,i)=>i);
 function root(i){while(i!==parent[i])i=parent[i];return i}
 for(let j=0;j<n;j++){
  if(!active[j])continue;
  for(const d of [1,cols]){
   for(let t=1;t<=4;t++){
    const b=j+d*t;
    if(b>=n||barrier[b]||d===1&&b%cols<j%cols)break;
    if(active[b]){
     const a=min(labels[j],labels[b]),z=max(labels[j],labels[b]);
     if(a!==z){
      const key=a*(n+1)+z,e=links.get(key)||{a,z,hits:0};
      e.hits+=1/(t-1);links.set(key,e)
     }
     break
    }
    if(support[b]<step*step*.13)break
   }
  }
 }
 for(const {a,z,hits} of links.values())if(hits>=1.45)parent[root(z)]=root(a);
 const groups=new Map();
 for(const node of nodes){
  const id=root(node.id),g=groups.get(id)||{l:cols,t:rows,r:0,b:0,count:0};
  g.l=min(g.l,node.x);g.t=min(g.t,node.y);g.r=max(g.r,node.r);g.b=max(g.b,node.b);
  g.count+=node.count;groups.set(id,g)
 }
 const result=[];
 for(const [id,g] of groups){
  const col=new Uint16Array(cols);
  for(let y=g.t;y<g.b;y++)for(let x=g.l;x<g.r;x++){
   const j=y*cols+x;
   if(active[j]&&root(labels[j])===id)col[x]++
  }
  // A one-cell leader must not pull a whole adjacent panel into the box.
  if(g.count>100&&g.count<.32*(g.r-g.l)*(g.b-g.t)){
   const limit=max(3,round((g.b-g.t)*.14));
   let left=g.l,right=g.r;
   while(left<right&&col[left]<limit)left++;
   while(right>left&&col[right-1]<limit)right--;
   let kept=0;for(let x=left;x<right;x++)kept+=col[x];
   if(kept>g.count*.68){g.l=left;g.r=right;g.count=kept}
  }
  const width=g.r-g.l,height=g.b-g.t,size=width*height;
  if(size<n*.012||size>n*.43||min(width,height)<rows*.12||g.count<size*.17||g.count<n*.0055)continue;
  let forbidden=false;
  for(let y=g.t;y<g.b;y++)for(let x=g.l;x<g.r;x++)if(barrier[y*cols+x])forbidden=true;
  if(forbidden)continue;
  const pad=max(1,min(width,height)*.055);
  const box=[max(0,floor((g.l-pad)*step/k)),max(0,floor((g.t-pad)*step/k)),min(W-1,ceil((g.r+pad)*step/k)),min(H-1,ceil((g.b+pad)*step/k))];
  result.push({id,box,count:g.count,fill:g.count/size,points:[],cluster:true,col})
 }
 // Repeated photos separated by a narrow gutter have independent ownership.
 const scopes=[];
 let serial=n+1;
 for(const a of result){
  const [x,y,r,b]=a.box,dx=r-x,dy=b-y;
  const peer=result.find(o=>o!==a&&abs(o.box[1]-y)<dy*.12&&abs(o.box[3]-b)<dy*.12&&(o.box[2]-o.box[0])/dx>.33&&(o.box[2]-o.box[0])/dx<.63);
  if(peer&&dx>dy*1.5){
   const mid=(x+r)*k/(2*step),rad=dx*k*.12/step;
   let cut=round(mid),score=Infinity;
   for(let j=ceil(mid-rad);j<=floor(mid+rad);j++){
    const v=a.col[j-1]+2*a.col[j]+a.col[j+1]+abs(mid-j);
    if(v<score){score=v;cut=j}
   }
   const line=round((cut+.5)*step/k);
   peer.panel=true;
   for(const box of [[x,y,line,b],[line,y,r,b]])scopes.push({...a,box,id:serial++,panel:true,count:a.count/2})
  }else scopes.push(a)
 }
 return scopes.filter(a=>a.box[2]-a.box[0]<(a.box[3]-a.box[1])*1.85).sort((a,b)=>b.count-a.count).slice(0,10)
}
// Commit to a scope before decoding. Bind masks to one planned region
// only when that region covers the proposal and has strong texture.
// Flat OCR repairs can form confident masks. Keep simple silhouettes when
// the boundary is visible, but reject low-contrast, textureless remnants.
function supported(a,p,w,h){
 const hist=new Uint32Array(256),stride=max(1,floor(min(a.w,a.h)/100));
 let sampled=0,texture=0,rim=0,visible=0;
 for(let y=0;y<a.h;y+=stride)for(let x=0;x<a.w;x+=stride){
  const i=y*a.w+x;if(!a.data[i])continue;
  const u=x+a.x,v=y+a.y,k=(v*w+u)*4;
  hist[round((p[k]+2*p[k+1]+p[k+2])/4)]++;sampled++;
  if(x+1<a.w&&a.data[i+1]&&max(abs(p[k]-p[k+4]),abs(p[k+1]-p[k+5]),abs(p[k+2]-p[k+6]))>21)texture++;
  for(const d of [-stride,stride]){
   if(u+d<0||u+d>=w||x+d>=0&&x+d<a.w&&a.data[i+d])continue;
   rim++;
   if(max(abs(p[k]-p[k+d*4]),abs(p[k+1]-p[k+d*4+1]),abs(p[k+2]-p[k+d*4+2]))>55)visible++
  }
 }
 if(!sampled)return false;
 let l=0,r=255,tail=sampled*.05;
 while(l<255&&(tail-=hist[l])>0)l++;
 tail=sampled*.05;
 while(r>0&&(tail-=hist[r])>0)r--;
 return r-l>=38||texture>sampled*.025||visible>rim*.75
}
function bind(keep,plans,w,h,p){
 const anchors=plans.filter(p=>p.fill>.26&&p.count>100);
 for(const a of keep){
  let best=0;
  for(const {id,box:[x,y,r,b],panel} of anchors){
   const dx=min(r,a.x+a.w)-max(x,a.x),dy=min(b,a.y+a.h)-max(y,a.y);
   const ratio=dx*dy/(a.w*a.h),extent=(r-x)*(b-y);
   if(dx<=0||dy<=0||ratio<.84||a.w*a.h<extent*.033||max((r-x)/(b-y),(b-y)/(r-x))>1.95)continue;
   const fit=ratio*Math.sqrt(a.w*a.h/extent);
   if(fit>best){best=fit;a.scope=id;a.panel=panel}
  }
  if(a.scope)a.score+=.42*best
 }
 return keep.filter(a=>{
  if(!supported(a,p,w,h))return false;
  if(a.scope)return true;
  // Reject a competing wide mask across two independent frames.
  let hits=0;
  for(const p of anchors)if(p.panel){
   const [x,y,r,b]=p.box;
   if(max(0,min(r,a.x+a.w)-max(x,a.x))*max(0,min(b,a.y+a.h)-max(y,a.y))>.48*(r-x)*(b-y))hits++
  }
  return hits<2
 })
}
window.ScopeGraph={plan,bind};
})();