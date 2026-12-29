"""Fits the numbers in FIT (src/domain/nfl.ts) on one season and checks them on the next.

  python3 scripts/fit-projections.py stats_player_week_2025.csv stats_player_week_2026.csv

Files: https://github.com/nflverse/nflverse-data/releases (stats_player). "sdz" near 1 on the
second season means the spreads are the right width; "meanz" near 0 means no lean. The app uses
the simpler variance = phi * estimate, so its phi values are rounded from both columns.
"""
import csv, math, sys, statistics as st
from collections import defaultdict

def load(f):
  g=defaultdict(list)
  for x in csv.DictReader(open(f)):
    if x['season_type']=='REG' and x['position'] in('QB','RB','WR','TE'): g[(x['player_id'],x['position'])].append(x)
  for v in g.values(): v.sort(key=lambda x:int(x['week']))
  return g
def f(x): return float(x or 0)
comps={'passing_yards':['QB'],'completions':['QB'],'attempts':['QB'],'passing_tds':['QB'],'passing_interceptions':['QB'],'rushing_yards':['QB','RB'],'carries':['QB','RB'],'rushing_tds':['QB','RB'],'receiving_yards':['RB','WR','TE'],'receptions':['RB','WR','TE'],'targets':['RB','WR','TE'],'receiving_tds':['RB','WR','TE']}
g25,g26=load(sys.argv[1]),load(sys.argv[2])
def rows(g,c,pos):
  o=[]
  for (pid,p),v in g.items():
    if p!=pos: continue
    s=[f(x[c]) for x in v]
    for i in range(3,len(s)):
      h=s[max(0,i-10):i];w=[.5**((len(h)-1-k)/6) for k in range(len(h))];m=sum(a*b for a,b in zip(h,w))/sum(w)
      o.append((m,st.variance(h),s[i]))
  return o
def ols(r):
  mx=st.mean(x[0] for x in r);my=st.mean(x[2] for x in r);b=sum((x[0]-mx)*(x[2]-my) for x in r)/sum((x[0]-mx)**2 for x in r);return my-b*mx,b
for c,ps in comps.items():
  for p in ps:
    tr=rows(g25,c,p);te=rows(g26,c,p)
    lim={'passing_yards':100}.get(c,0); tr=[x for x in tr if x[0]>lim];te=[x for x in te if x[0]>lim]
    a,b=ols(tr); adj=lambda x:max(.01,a+b*x[0])
    phi=st.mean((x[2]-adj(x))**2 for x in tr)/st.mean(adj(x) for x in tr)
    # var = c0*m + c1*m^2 fit
    best=None
    for k in [i/20 for i in range(0,21)]:
      for w in (0,.25,.5):
        tot=st.mean((x[2]-adj(x))**2 for x in tr)
        M=st.mean(adj(x) for x in tr);M2=st.mean(adj(x)**2 for x in tr)
        v=lambda x:(1-w)*( (1-k)*tot*adj(x)/M + k*tot*adj(x)**2/M2)+w*x[1]+1e-6
        ll=st.mean(-.5*math.log(v(x))-.5*(x[2]-adj(x))**2/v(x) for x in tr)
        if best is None or ll>best[0]: best=(ll,k,w,(1-k)*tot/M,k*tot/M2)
    ll,k,w,c0,c1=best
    big=[x for x in te if adj(x)>st.median(adj(y) for y in te)]
    z=[(x[2]-adj(x))/math.sqrt((1-w)*(c0*adj(x)+c1*adj(x)**2)+w*x[1]+1e-6) for x in big]
    print(f"{c},{p}: a={a:.3f} b={b:.3f} w={w} c0={c0:.3f} c1={c1:.3f} | 2026 n={len(big)} meanz={st.mean(z):.2f} sdz={st.pstdev(z):.2f} pois={st.mean((x[2]-adj(x))**2 for x in big)/st.mean(adj(x) for x in big):.2f}")
