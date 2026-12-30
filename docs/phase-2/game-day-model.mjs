// Reference domain helpers. Map and authorize real records on the server
// before using these functions. No network, persistence, clock or model fitting.
const finite = Number.isFinite;
const id = value => typeof value === 'string' && value.length > 0;
const effectiveStates = new Set(['accepted','in_play','awaiting_stats','provisional','final','void']);
const conf = {low: 0, medium: 1, high: 2};

export function latestById(rows) {
  const latest = new Map();
  for (const row of rows) {
    if (!id(row.id) || !Number.isSafeInteger(row.rev) || row.rev < 0) continue;
    const prev = latest.get(row.id);
    if (!prev || row.rev > prev.rev) latest.set(row.id, row);
    if (prev && row.rev === prev.rev && JSON.stringify(row) !== JSON.stringify(prev)) {
      throw new Error('Conflicting copies at the same revision: ' + row.id);
    }
  }
  return [...latest.values()];
}

export function gameDay(rows, {viewerId, season, week, now, staleMs = 120_000}) {
  if (!id(viewerId) || !Number.isSafeInteger(season) || !Number.isSafeInteger(week) || !finite(now)) throw new Error('Invalid dashboard context');
  const mine = latestById(rows).filter(c => !c.demo && c.season === season && Array.isArray(c.participants) && c.participants.includes(viewerId));
  const current = mine.filter(c => c.week === week);
  const due = c => finite(c.lockAt) ? c.lockAt : Infinity;
  const byDue = (a,b) => due(a) - due(b) || a.id.localeCompare(b.id);
  const byRecent = (a,b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || a.id.localeCompare(b.id);
  const actions = mine.filter(c => c.status === 'open' && c.awaiting === viewerId && now < due(c)).sort(byDue);
  const upcoming = current.filter(c => c.status === 'accepted').sort(byDue);
  const progress = current.filter(c => ['in_play','awaiting_stats','provisional'].includes(c.status)).map(c => ({
    ...c, stale: !finite(c.statUpdatedAt) || now - c.statUpdatedAt > staleMs
  })).sort(byDue);
  const recent = mine.filter(c => ['final','void','provisional'].includes(c.status)).sort(byRecent);
  const record = {wins:0,losses:0,pushes:0,points:0};
  for (const c of mine.filter(c => c.status === 'final')) {
    if (c.outcome === 'push') record.pushes++;
    else if (c.winnerId === viewerId && c.outcome === 'win') record.wins++;
    else if (c.participants.includes(c.winnerId) && c.outcome === 'win') record.losses++;
    else throw new Error('Invalid final result: ' + c.id);
    if (!finite(c.viewerPoints)) throw new Error('Missing effective points: ' + c.id);
    record.points += c.viewerPoints;
  }
  return {actions, upcoming, progress, recent, record, activeCount:mine.filter(c=>effectiveStates.has(c.status)&&!['final','void'].includes(c.status)).length};
}

// Input must come from a validated roster pairing and existing pricing service.
// Probability is unconditional (A, B, push). Ranking does not change any price.
export function rankSuggestions(candidates, {buddyId, now, limit = 5, favoriteStat = '', maxAgeMs = 24*3600_000, existingKeys = []}) {
  if (!id(buddyId) || !finite(now) || !Number.isSafeInteger(limit) || limit < 1) throw new Error('Invalid suggestion context');
  const used = new Set(existingKeys), best = new Map(), shortlist = [];
  const key = c => [c.season,c.week,c.stat,c.scoring,[c.sideA.slice().sort().join(','),c.sideB.slice().sort().join(',')].sort().join('|')].join('/');
  for (const c of candidates) {
    if (c.buddyId !== buddyId || c.eligible !== true || c.demo || !Array.isArray(c.sideA) || !Array.isArray(c.sideB) ||
       !c.sideA.length || !c.sideB.length || !finite(c.lockAt) || now >= c.lockAt ||
       !finite(c.pricedAt) || c.pricedAt > now || now-c.pricedAt > maxAgeMs ||
       !finite(c.lineA) || !id(c.stat) || !id(c.scoring) || !Object.hasOwn(conf,c.confidence) ||
       ![c.pA,c.pB,c.pPush].every(p=>finite(p)&&p>=0&&p<=1) || Math.abs(c.pA+c.pB+c.pPush-1)>1e-8 || c.pA+c.pB<=0) continue;
    const ps = [...c.sideA,...c.sideB];
    if (!ps.every(id) || new Set(ps).size !== ps.length) continue;
    const k = key(c);
    if (used.has(k)) continue;
    const balance = 1 - 2*Math.abs(c.pA/(c.pA+c.pB)-.5);
    const score = 3*conf[c.confidence] + 2*balance - c.pPush + (favoriteStat === c.stat ? .5 : 0);
    const entry = {c,k,score,ps};
    if (!best.has(k) || score > best.get(k).score) best.set(k,entry);
  }
  const entries = [...best.values()];
  const types = new Set(), players = new Set();
  while(entries.length && shortlist.length<limit) {
    const quality = e=> e.score + (!types.has(e.c.stat) ? 1 : 0) - .35*e.ps.filter(p=>players.has(p)).length;
    entries.sort((a,b)=>quality(b)-quality(a)||a.k.localeCompare(b.k));
    const e = entries.shift();
    types.add(e.c.stat);
    e.ps.forEach(p=>players.add(p));
    shortlist.push({...e.c,key:e.k});
  }
  return shortlist;
}

// Pure reference transition. Server must authenticate actor, validate participant
// membership and current prices, enforce mutation IDs, and commit with CAS/outbox.
// No automatic acceptance, money handling or concurrent write here.
export function counterOffer(challenge, input, {actorId, now, linked, minLine, maxLine, maxPoints}) {
  if (challenge.status !== 'open' || challenge.awaiting !== actorId || !challenge.participants?.includes(actorId) || linked!==true) throw new Error('Counteroffer unavailable');
  if (challenge.rev !== input.expectedRev) throw new Error('Offer changed');
  if (!Number.isSafeInteger(challenge.rev) || !finite(now) || !finite(challenge.lockAt) || now >= challenge.lockAt) throw new Error('Offer locked');
  if (!finite(minLine)||!finite(maxLine)||!finite(input.lineA)||input.lineA<minLine||input.lineA>maxLine) throw new Error('Invalid line');
  if (!Number.isSafeInteger(input.points)||input.points<1||!Number.isSafeInteger(maxPoints)||input.points>maxPoints) throw new Error('Invalid virtual points');
  const other = challenge.participants.find(p=>p!==actorId);
  if (challenge.participants.length!==2 || !id(other)) throw new Error('Invalid participants');
  return {...challenge, rev:challenge.rev+1, awaiting:other, proposedBy:actorId, modifiedAt:now,
    terms:{...challenge.terms,lineA:input.lineA,points:input.points},
    price:null, requiresPricing:true, priorTerms:challenge.terms};
}

// Scoring diagnostic for frozen forecast observations. Probability triples need
// to sum to one; outcomes are A, B, push or void. Void never contributes a score.
export function evaluateForecasts(observations, {asOf=Infinity, bins=10}={}) {
  if (!Number.isSafeInteger(bins)||bins<1||bins>100) throw new Error('Invalid probability bins');
  const groups = Array.from({length:bins},()=>({count:0,predicted:0,observed:0}));
  let count=0,invalid=0,voids=0,brier=0,logLoss=0,zeroHits=0;
  for (const x of observations) {
    if (x.outcome==='void') {voids++;continue;}
    const k=['A','B','push'].indexOf(x.outcome);
    const p=[x.pA,x.pB,x.pPush];
    if(k<0||!finite(x.forecastAt)||!finite(x.kickoff)||!finite(x.observedAt)||x.forecastAt>=x.kickoff||x.observedAt<x.kickoff||x.observedAt>asOf||!p.every(v=>finite(v)&&v>=0&&v<=1)||Math.abs(p.reduce((a,v)=>a+v,0)-1)>1e-8){invalid++;continue;}
    count++;
    brier+=p.reduce((sum,v,i)=>sum+(v-(i===k?1:0))**2,0);
    if(p[k]===0)zeroHits++;
    logLoss-=Math.log(Math.max(p[k],1e-15));
    const group=groups[Math.min(bins-1,Math.floor(p[0]*bins))];
    group.count++;
    group.predicted+=p[0];
    group.observed+=k===0?1:0;
  }
  return {count,invalid,voids,brier:count?brier/count:null,logLossClipped:count?logLoss/count:null,epsilon:1e-15,zeroHits,
    aCalibration:groups.map((g,i)=>({from:i/bins,to:(i+1)/bins,count:g.count,predicted:g.count?g.predicted/g.count:null,observed:g.count?g.observed/g.count:null}))};
}
