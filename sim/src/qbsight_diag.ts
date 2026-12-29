// 실제의 QB가 무엇을 보고 던지는지 재는 자료를 만든다 (N43의 진단). 실제의 던지는 순간에 루트를 달리던 선수마다:
//   re: 엔진의 공에 반응하는 규칙으로 계산한 도착 때의 거리, dr: 수비수가 지금 속도로 간다고 본 거리, now: 던질 때의 거리, st: 수비수가 제자리에 있다고 본 거리, s5와 hf: 지금 속도로 0.5초까지만, 비행 시간의 절반까지만 간다고 본 거리 (검수가 더한 기준선), y: 타깃인지.
//   도착점은 실제 궤적의 k프레임 뒤 (re, dr) 또는 지금 속도로 늘인 곳 (re2, dr2). 타깃에는 실제의 도착 때의 거리(act)와, 실제의 비행 시간으로 계산한 거리(reA)도.
// 사용법: node src/qbsight_diag.ts → data/derived/qb_sight.json (저장소에 넣지 않는다). 그다음 python3 -I analysis/qb_sight.py
import { writeFileSync } from "node:fs";
import { loadDropbacks, LOS } from "./pass_check.ts";
import { breakOnBall } from "./ballreact.ts";
import { airTime } from "./qb.ts";
import { limits, localPath } from "./realroutes.ts";
import { POSITION_GROUP } from "./sim.ts";
const D=(a:any,b:any)=>Math.hypot(a.x-b.x,a.y-b.y), out:any[]=[];
for(const f of ["pass_dropbacks_2018_fit","pass_dropbacks_2017"]) for(const c of loadDropbacks("arrive",`data/derived/${f}.json`).cases){ const d=c.real,T=d.throw; if(d.res==="S"||d.arrive==null||d.target==null) continue;
 const qb=c.who.get("QB")!.path[T], cov=[...c.who].filter(([s,w])=>w.group==="man"||w.group==="zone"), tgt=`O${d.offense.findIndex(p=>p.id===d.target)+1}`, rows:any[]=[];
 for(const [s,w] of c.who){ if(w.group!=="route") continue; const p=w.path[T],q=w.path[T-1],q3=w.path[Math.max(0,T-3)], v={x:(p.x-q3.x)/0.3,y:(p.y-q3.y)/0.3}; let aim={...p}, k=1;
  for(let i=0;i<5;i++){ k=Math.max(1,Math.round(airTime(D(qb,aim))/0.1)); aim={x:p.x+v.x*k*0.1,y:p.y+v.y*k*0.1}; }
  // 리시버의 도착점: 타깃이면 실제 궤적이 있지만, 타깃이 아닌 쪽과 같게 모두 지금 속도로 늘인다 (꺾임은 모름). 다른 하나는 실제 궤적의 k프레임 뒤
  const real=w.path[Math.min(w.path.length-1,T+k)];
  const see=(a:any)=>{ let re=99,dr=99; for(const [ds,dw] of cov){ const a0=dw.path[T],b0=dw.path[Math.max(0,T-1)],vv={x:(a0.x-b0.x)/0.1,y:(a0.y-b0.y)/0.1}; const pos=d.defense[+ds.slice(1)-1].pos; const e=breakOnBall(a0,vv,a,k,limits[POSITION_GROUP[pos as keyof typeof POSITION_GROUP]]); re=Math.min(re,D(e[e.length-1],a)); dr=Math.min(dr,D({x:a0.x+vv.x*k*0.1,y:a0.y+vv.y*k*0.1},a)); } return [re,dr]; };
  const go=(a:any,sec:number)=>Math.min(...cov.map(([,dw])=>{ const p0=dw.path[T],b0=dw.path[Math.max(0,T-1)]; return D({x:p0.x+(p0.x-b0.x)*sec/0.1,y:p0.y+(p0.y-b0.y)*sec/0.1},a); })), st=go(real,0), s5=go(real,Math.min(0.5,k*0.1)), hf=go(real,k*0.05), st2=go(aim,0), s52=go(aim,Math.min(0.5,k*0.1)), hf2=go(aim,k*0.05);
  const [re,dr]=see(real),[re2,dr2]=see(aim), now=Math.min(...cov.map(([,dw])=>D(dw.path[T],p)));
  rows.push({y:s===tgt?1:0,re,dr,re2,dr2,st,s5,hf,st2,s52,hf2,now,depth:real.y-LOS,depth2:aim.y-LOS,air:D(qb,real),back:c.routes.find(r=>r.slot===s)?.back?1:0}); }
 {const A=d.arrive!,tp=c.who.get(tgt)?.path; const m=rows.find(r=>r.y); if(m&&tp?.[A]) {m.act=Math.min(...cov.filter(([,w])=>w.path[A]).map(([,w])=>D(w.path[A],tp[A]))); m.kf=A-T; m.k=Math.max(1,Math.round(airTime(D(qb,tp[A]))/0.1)); const a=tp[A]; let re=99; for(const [ds,dw] of cov){ const a0=dw.path[T],b0=dw.path[T-1],vv={x:(a0.x-b0.x)/0.1,y:(a0.y-b0.y)/0.1}; const pos=d.defense[+ds.slice(1)-1].pos; const e=breakOnBall(a0,vv,a,A-T,limits[POSITION_GROUP[pos as keyof typeof POSITION_GROUP]]); re=Math.min(re,D(e[e.length-1],a)); } m.reA=re;} }
 if(rows.some(r=>r.y)&&rows.length>1) out.push({f:f.slice(-4)==="2017"?17:18,g:d.g,type:d.type,rows}); }
writeFileSync(localPath("data/derived/qb_sight.json"),JSON.stringify(out)); console.log(out.length);
