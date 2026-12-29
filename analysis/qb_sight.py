"""실제의 QB가 고른 타깃을 조건부 로짓으로 설명한다 (N43의 진단). 도착 때의 거리를 어떻게 셈한 것이 잘 맞는가 (반응까지 계산, 지금 속도로, 제자리에, 짧게만).

입력: data/derived/qb_sight.json (sim/src/qbsight_diag.ts). 값은 던진 패스마다의 로그 가능도의 평균 (경기의 반으로 맞추고 나머지 반에서 잼)이고, 섞은 비율 w의 줄은 같은 자료에서 맞추고 잰 것이다.
끝에 타깃의 도착 때의 거리가 계산과 얼마나 다른지, 계산한 거리마다 타깃이 되는 비율을 낸다.
"""
import json, numpy as np
P=json.load(open('data/derived/qb_sight.json'))
def f(s): s=np.clip(s,0,9); return np.stack([s]+[np.maximum(0,s-k) for k in (1.5,3,5)],1)
def dep(d): return np.stack([d<0,(d>=10)&(d<20),d>=20,np.clip(d,-5,35)/10],1).astype(float)
def fit(cols,plays,it=60,l2=1e-2):
    X=[np.concatenate([c(p) for c in cols],1) for p in plays]; y=[int(np.argmax([r['y'] for r in p['rows']])) for p in plays]
    k=X[0].shape[1]; w=np.zeros(k); A=np.concatenate(X); idx=np.repeat(np.arange(len(X)),[len(x) for x in X]); st=np.r_[0,np.cumsum([len(x) for x in X])]; t=st[:-1]+np.array(y)
    for _ in range(it):
        u=A@w; m=np.maximum.reduceat(u,st[:-1]); e=np.exp(u-m[idx]); z=np.add.reduceat(e,st[:-1]); p=e/z[idx]
        mu=np.add.reduceat(A*p[:,None],st[:-1]); g=A[t].sum(0)-mu.sum(0)-l2*w; H=(A*p[:,None]).T@A-mu.T@mu+l2*np.eye(k)
        s=np.linalg.solve(H,g); w=w+s
        if abs(s).max()<1e-7: break
    return w
def ll(w,cols,plays):
    t=0
    for p in plays:
        u=np.concatenate([c(p) for c in cols],1)@w; u-=u.max(); y=int(np.argmax([r['y'] for r in p['rows']])); t+=u[y]-np.log(np.exp(u).sum())
    return t/len(plays)
g=lambda k:lambda p:np.array([r[k] for r in p['rows']],float)
for suf,name in (('','실제 궤적의 도착점'),('2','지금 속도로 늘인 도착점')):
    base=[lambda p:dep(g('depth'+suf)(p)),lambda p:g('back')(p)[:,None]]
    R=lambda p:f(g('re'+suf)(p)); Dr=lambda p:f(g('dr'+suf)(p)); N=lambda p:f(g('now')(p))
    print(name)
    for yr in (18,17):
        A=[p for p in P if p['f']==yr]; gs=sorted({p['g'] for p in A}); a=[p for p in A if gs.index(p['g'])%2==0]; b=[p for p in A if gs.index(p['g'])%2]
        if yr==18: pass
        res={}
        for n,c in (('깊이만',base),('+반응',base+[R]),('+지금 속도',base+[Dr]),('+던질 때의 거리',base+[N]),*((n_,base+[lambda p,k=k_:f(g(k+suf)(p))]) for n_,k_ in (('+제자리','st'),('+0.5초','s5'),('+비행의 절반','hf'))),('+반응+지금 속도',base+[R,Dr])):
            w=fit(c,a); res[n]=ll(w,c,b)
        print(yr,len(A),{k:round(v,4) for k,v in res.items()})
    # 섞은 비율 w: s=(1-w)*dr+w*re
    for yr in (18,17):
        A=[p for p in P if p['f']==yr]; o=[]
        for w in np.arange(0,1.01,0.1):
            M=lambda p,w=w:f(w*g('re'+suf)(p)+(1-w)*g('dr'+suf)(p)); c=base+[M]; o.append(round(ll(fit(c,A),c,A),4))
        print(yr,'w 0..1',o)

q = lambda v: "/".join("%.1f" % x for x in np.percentile(v, [10, 25, 50, 75, 90]))
for yr in (18, 17):
    T = [(r["re"], r["reA"], r["act"], r["depth"]) for p in P if p["f"] == yr for r in p["rows"] if r["y"] and "act" in r]
    for lo, hi in ((0, 10), (10, 20), (20, 99)):
        a = np.array([t for t in T if lo <= t[3] < hi]); e = a[:, 2] - a[:, 1]
        R = [(r["re"], r["y"]) for p in P if p["f"] == yr for r in p["rows"] if lo <= r["depth"] < hi]
        print(yr, f"{lo}~{hi}", len(a), "계산한 거리", q(a[:, 0]), " 실제", q(a[:, 2]), " 실제 − 계산: 평균 %.2f 표준편차 %.2f" % (e.mean(), e.std()), " 계산이 1.5야드 밑인 타깃 %.0f%%" % (100 * (a[:, 0] < 1.5).mean()))
        print("   타깃이 되는 비율 (0, .5, 1, 1.5, 2, 3, 5야드로 끊음):", " ".join("%.0f%%" % (100 * np.mean([y for s, y in R if u <= s < v])) for u, v in ((0, .5), (.5, 1), (1, 1.5), (1.5, 2), (2, 3), (3, 5), (5, 99))))
