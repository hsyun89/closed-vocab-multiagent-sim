// @ts-nocheck 한 번 재는 도구
// 공이 떠 있는 동안 공과 함께 도착하는 규칙(F1, F2, F3)을 고르고 잰다 (docs/nodes/N71.md). 모은 값만 찍는다.
// 사용법: node src/ballflight_fit.ts                     맞추는 절반에서 고르기
//         node src/ballflight_fit.ts [--held] --pick=F3,0.3   고른 하나와 지금 (남긴 절반은 고른 뒤 한 번만)
import fs from "node:fs";
import { breakOnBall, DEFAULT_BALL_RULE as R0 } from "./ballreact.ts";
import { stepTowardVelocity } from "./coverage.ts";
import { limits, localPath, mean, quantile } from "./realroutes.ts";
const V=p=>({x:p[0],y:p[1]}),D=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y),L=p=>p==="CB"?limits.CB:/S|DB/.test(p)?limits.S:limits.LB;
// kind: now | F1 | F2 | F3
export function go(kind,c,pos,vel,aim,rec0,n,lim){
  if(kind==="now")return breakOnBall(pos,vel,aim,n,lim,R0);
  const out=[{...pos}],dt=.02,reacts=D(aim,pos)<=R0.breakRange;let p={...pos},v={...vel},goal=aim;
  if(kind==="F3"){const dx=pos.x-rec0.x,dy=pos.y-rec0.y,d=Math.hypot(dx,dy);if(d>1e-6){const m=Math.min(c,d);goal={x:aim.x+dx/d*m,y:aim.y+dy/d*m};}}
  for(let k=1;k<=n;k++){
    if(!reacts||k*.1<=R0.reactionDelay+1e-9)p={x:p.x+v.x*.1,y:p.y+v.y*.1};
    else for(let q=0;q<5;q++){const dx=goal.x-p.x,dy=goal.y-p.y,d=Math.hypot(dx,dy),rest=kind==="F2"?Math.max(0,d-c):d,left=(n-k+1)*.1-q*dt,sp=Math.min(lim.vMax,rest/left);
      const s=stepTowardVelocity(p,v,d>1e-6?{x:dx/d*sp,y:dy/d*sp}:{x:0,y:0},lim,R0.accelScale,dt);p=s.pos;v=s.vel;}
    out.push({...p});}
  return out;}
const raw=JSON.parse(fs.readFileSync(localPath("data/derived/ball_reaction_samples.json"),"utf8"));
const held=process.argv.includes("--held"),half=held?1:0;
const S=raw.filter((_,i)=>i%2===half).map(s=>({aim:V(s.aim),rec:s.rec.map(V),defs:s.defs.map(d=>({path:d.path.map(V),lim:L(d.pos)}))})).filter(s=>s.defs.length&&s.defs[0].path.length>2);
// 표본의 점의 수: path[0]은 던지기 한 프레임 전, path[1]이 던지는 순간. rec도 같은 차례
const evalOne=(s,kind,c)=>{const n=s.defs[0].path.length-2,R=s.rec,rec0=R[1],recEnd=R.at(-1);let pe=0,m=0,sep=1/0,real=1/0;const each=[];
  for(const d of s.defs){const P=d.path,p0=P[1],v0={x:(P[1].x-P[0].x)/.1,y:(P[1].y-P[0].y)/.1},w=go(kind,c,p0,v0,s.aim,rec0,n,d.lim),e=w.at(-1),r=P.at(-1);
    if(D(p0,s.aim)<=20){pe+=D(e,r);m++;}sep=Math.min(sep,D(e,recEnd));real=Math.min(real,D(r,recEnd));each.push(w);}
  return {pe:m?pe/m:0,m,se:Math.abs(sep-real),loss:(m?pe/m:0)+Math.abs(sep-real),sep,real,each,n};};
const over=(w,aim)=>{const ds=w.map(p=>D(p,aim)),a=Math.min(...ds);return a<1.5&&ds.at(-1)-a>1;};
const early=s=>{const n=s.defs[0].path.length-2;return s.defs.map(d=>{const P=d.path,w=go("now",0,P[1],{x:(P[1].x-P[0].x)/.1,y:(P[1].y-P[0].y)/.1},s.aim,s.rec[1],n,d.lim),f=w.findIndex(p=>D(p,s.aim)<1);return D(P[1],s.aim)<=20&&f>=0&&(n-f)/10>=.3;});};
const long=S.filter(s=>s.defs[0].path.length-2>=15);
console.log(held?"남긴 절반":"맞추는 절반","패스",S.length,"비행 1.5초 이상",long.length);
const L1=(set,k,c)=>mean(set.map(s=>evalOne(s,k,c).loss));
if(!held){
  const base=L1(long,"now",0);console.log("지금의 손실 (1.5초 이상)",base.toFixed(4));
  console.log("F1",L1(long,"F1",0).toFixed(4));
  for(const k of["F2","F3"]){const v=[];for(let c=0;c<=2.0001;c+=.1)v.push([+c.toFixed(1),L1(long,k,c)]);v.sort((a,b)=>a[1]-b[1]);console.log(k,"가장 작은 셋",v.slice(0,3).map(x=>x[0]+": "+x[1].toFixed(4)).join(", "),"| c=0",v.find(x=>x[0]===0)[1].toFixed(4));}
}
const pick=process.argv.find(a=>a.startsWith("--pick="))?.slice(7).split(",");
const list=held?[["now",0],[pick[0],+pick[1]]]:pick?[["now",0],["F1",0],[pick[0],+pick[1]]]:[];
const q=v=>[.25,.5,.75].map(p=>quantile(v,p).toFixed(2)).join(" / ");
if(list.length)for(const [name,set] of [["비행 1.5초 이상",long],["모든 패스",S]]){
  const E=set.map(early),A=list.map(([k,c])=>set.map(s=>evalOne(s,k,c)));
  const rate=f=>{let a=0,b=0;set.forEach((s,i)=>s.defs.forEach((d,j)=>{if(E[i][j]){b++;a+=+f(i,j,s,d);}}));return [100*a/b,b];};
  const real=rate((i,j,s,d)=>over(d.path.slice(1),s.aim));
  console.log(`\n${name} n${set.length}  먼저 닿는 수비수 ${real[1]}  지나친 몫 실제 ${real[0].toFixed(1)}%  가장 가까운 수비수의 거리 실제 ${q(A[0].map(x=>x.real))}`);
  list.forEach(([k,c],m)=>console.log(`  ${(k+(c?" "+c:"")).padEnd(8)} 손실 ${mean(A[m].map(x=>x.loss)).toFixed(4)} (자리 ${mean(A[m].map(x=>x.pe)).toFixed(4)}, 거리 ${mean(A[m].map(x=>x.se)).toFixed(4)})  지나친 몫 ${rate((i,j,s)=>over(A[m][i].each[j],s.aim))[0].toFixed(1)}%  거리 ${q(A[m].map(x=>x.sep))}`));
  // 다시 뽑기 2000번 (패스 단위), 고른 것 − 지금
  let u=12345;const rnd=()=>{u=(Math.imul(u,1664525)+1013904223)>>>0;return u/4294967296;};
  const d=A.at(-1).map((x,i)=>x.loss-A[0][i].loss),B=[];for(let b=0;b<2000;b++){let t=0;for(let i=0;i<d.length;i++)t+=d[Math.floor(rnd()*d.length)];B.push(t/d.length);}
  console.log(`  차 ${mean(d).toFixed(4)} (95% ${quantile(B,.025).toFixed(4)} ~ ${quantile(B,.975).toFixed(4)})`);
}
