// @ts-nocheck 한 번 재는 도구
// 공이 떠 있는 동안 대인을 맡은 수비수와 지역을 맡은 수비수의 (떨어지는 거리의 끝 c, 던질 때의 거리의 몫 a)를 따로 고르고 잰다 (docs/nodes/N74.md). 모은 값만 찍는다.
// 사용법: node src/ballflight_split.ts                          2018 시즌의 맞추는 절반에서 고르기
//         node src/ballflight_split.ts --pick=<지역 c>,<지역 a>,<대인 c>,<대인 a>     고른 것과 지금과 F3 0.3
//         node src/ballflight_split.ts --cross     경기를 번갈아 둘로 나눠 한쪽에서 고르고 다른 쪽에서 잰다 (두 방향)
import { ballRuleFor, breakOnBall, DEFAULT_BALL_RULE as R0 } from "./ballreact.ts";
import { loadDropbacks } from "./pass_check.ts";
import { limits, mean, quantile } from "./realroutes.ts";
import { POSITION_GROUP } from "./sim.ts";
const D=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y),Q=[.1,.25,.5,.75,.9];
const cases=loadDropbacks("arrive","data/derived/pass_dropbacks_2018_fit.json").cases;
// 던진 패스마다: 던진 프레임, 떠 있던 프레임 수, 도착점, 커버리지 수비수의 실제 궤적
const S=cases.flatMap(c=>{const d=c.real,T=d.throw,A=d.arrive,rec=d.target==null?undefined:c.who.get(`O${d.offense.findIndex(p=>p.id===d.target)+1}`)?.path;
  if(d.res==="S"||A==null||A-T<10||!rec?.[A])return[];
  const defs=[...c.who].filter(([,w])=>(w.group==="man"||w.group==="zone")&&w.path[A]&&w.path[T-1]).map(([s,w])=>({man:w.group==="man",P:w.path,lim:limits[POSITION_GROUP[d.defense[+s.slice(1)-1].pos]]}));
  return defs.length?[{type:d.type,g:d.g,T,A,n:A-T,at:rec[T],aim:rec[A],defs}]:[];});
const end=(s,d,rule)=>breakOnBall(d.P[s.T],{x:(d.P[s.T].x-d.P[s.T-1].x)/.1,y:(d.P[s.T].y-d.P[s.T-1].y)/.1},s.aim,s.n,d.lim,ballRuleFor(rule,d.man),undefined,.02,s.at).at(-1);
const real=s=>Math.min(...s.defs.map(d=>D(d.P[s.A],s.aim)));
const parts=(set,rule)=>{const r=set.map(real),W=set.map(s=>s.defs.map(d=>end(s,d,rule))),sep=set.map((s,i)=>Math.min(...W[i].map(p=>D(p,s.aim))));
  const place=set.map((s,i)=>{const v=s.defs.flatMap((d,j)=>D(d.P[s.T],s.aim)<=20?[D(W[i][j],d.P[s.A])]:[]);return v.length?mean(v):0;});
  const place1=mean(place),pair=mean(sep.map((x,i)=>Math.abs(x-r[i]))),shape=mean(Q.map(p=>Math.abs(quantile(sep,p)-quantile(r,p))));
  return {loss:place1+pair+shape,place:place1,pair,shape,sep,r,bias:mean(sep)-mean(r)};};
const of=(t,v=S)=>v.filter(s=>s.type===t),Z=of("Zone"),M=of("Man"),A=[1,.8,.6,.4],C=[.3,.6,1,1.5,2,3],F3={...R0,arrive:.3};
const line=(k,x)=>`  ${k.padEnd(26)} 손실 ${x.loss.toFixed(3)} (자리 ${x.place.toFixed(3)}, 거리 ${x.pair.toFixed(3)}, 모양 ${x.shape.toFixed(3)})  평균의 차 ${x.bias.toFixed(2)}  분위수 ${Q.map(p=>quantile(x.sep,p).toFixed(1)).join("/")} (실제 ${Q.map(p=>quantile(x.r,p).toFixed(1)).join("/")})`;
console.log(`2018 시즌의 맞추는 절반, 1초 넘게 뜬 공: 지역 ${Z.length}, 대인 ${M.length}`);
const pick=process.argv.find(a=>a.startsWith("--pick="))?.slice(7).split(",").map(Number);
const pickFrom=(Z,M)=>{
  // 차가 0.02 안이면 a가 1에 가까운 것, 그다음 c가 작은 것
  const choose=(set,make)=>{const v=A.flatMap(a=>C.map(c=>({a,c,x:parts(set,make(a,c))}))).sort((p,q)=>p.x.loss-q.x.loss);v.slice(0,8).forEach(o=>console.log(line(`c ${o.c}, a ${o.a}`,o.x)));
    const best=v.filter(o=>o.x.loss<=v[0].x.loss+.02).sort((p,q)=>q.a-p.a||p.c-q.c)[0];console.log(`  고른 것: c ${best.c}, a ${best.a}`);return best;};
  console.log("지역 수비의 플레이");console.log(line("지금",parts(Z,R0)));console.log(line("F3 0.3",parts(Z,F3)));const z=choose(Z,(a,c)=>({...R0,arrive:c,keep:a}));
  console.log("대인 수비의 플레이");console.log(line("지금",parts(M,R0)));console.log(line("F3 0.3",parts(M,F3)));const m=choose(M,(a,c)=>({...R0,arrive:z.c,keep:z.a,arriveMan:c,keepMan:a}));
  console.log(`--pick=${z.c},${z.a},${m.c},${m.a}`);return[z.c,z.a,m.c,m.a];};
const show=(pick,Z,M)=>{const[c,a,cm,am]=pick,F4={...R0,arrive:c,keep:a,arriveMan:cm,keepMan:am};
  for(const[n,set]of[["지역",Z],["대인",M]]){console.log(`${n} ${set.length}`);for(const[k,r]of[["지금",R0],["F3 0.3",F3],[`F4 ${pick.join(",")}`,F4]])console.log(line(k,parts(set,r)));}};
if(process.argv.includes("--cross")){const games=[...new Set(S.map(s=>s.g))].sort((a,b)=>a-b),half=[0,1].map(h=>S.filter(s=>games.indexOf(s.g)%2===h));
  for(const h of[0,1]){console.log(`\n== ${h?"둘째":"첫째"} 쪽에서 고르기`);const p=pickFrom(of("Zone",half[h]),of("Man",half[h]));console.log("-- 다른 쪽에서 재기");show(p,of("Zone",half[1-h]),of("Man",half[1-h]));}
}else if(pick)show(pick,Z,M);else pickFrom(Z,M);
