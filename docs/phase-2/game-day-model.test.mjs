import test from 'node:test';
import assert from 'node:assert/strict';
import {latestById,gameDay,rankSuggestions,counterOffer,evaluateForecasts} from './game-day-model.mjs';
const row=(id,patch={})=>({id,rev:1,season:2026,week:17,participants:['a','b'],status:'open',awaiting:'a',lockAt:3000,terms:{lineA:29.5,points:10,stat:'recYds'},...patch});
const day={viewerId:'a',season:2026,week:17,now:2000,staleMs:100};
test('current revision only, corrections flip season record once',()=>{
 const r=gameDay([row('x',{status:'final',outcome:'win',winnerId:'a',viewerPoints:10}),row('x',{rev:2,status:'final',outcome:'win',winnerId:'b',viewerPoints:-10})],day);
 assert.deepEqual(r.record,{wins:0,losses:1,pushes:0,points:-10});
});
test('omits outsiders, demo, prior season and expired offers',()=>{
 const r=gameDay([row('one'),row('expired',{lockAt:2000}),row('demo',{demo:true}),row('outside',{participants:['c','d']}),row('old',{season:2025})],day);
 assert.deepEqual(r.actions.map(x=>x.id),['one']);
});
test('active progress and freshness; prior week unfinished offer still actionable',()=>{
 const r=gameDay([row('p',{status:'in_play',statUpdatedAt:1800}),row('fresh',{status:'awaiting_stats',statUpdatedAt:1960}),row('s',{status:'accepted'}),row('x',{week:16})],day);
 assert.equal(r.activeCount,3); assert.equal(r.progress.find(c=>c.id==='p').stale,true); assert.equal(r.progress.find(c=>c.id==='fresh').stale,false); assert.equal(r.actions[0].id,'x');
});
test('void and provisional outcomes do not enter official record',()=>{
 const r=gameDay([row('p',{status:'provisional',winnerId:'a'}),row('v',{status:'void'}),row('z',{status:'final',outcome:'push',viewerPoints:0})],day);
 assert.deepEqual(r.record,{wins:0,losses:0,pushes:1,points:0}); assert.equal(r.recent.length,3);
});
test('equal revision with conflicting content raises diagnostic',()=>{
 assert.throws(()=>latestById([row('a'),row('a',{status:'void'})]),/Conflicting copies/);
});
const opt={buddyId:'b',now:2000,maxAgeMs:2000};
const market=(patch={})=>({buddyId:'b',eligible:true,season:2026,week:17,stat:'recYds',scoring:'ppr',sideA:['p1'],sideB:['p2'],lockAt:3000,pricedAt:1500,lineA:29.5,pA:.5,pB:.5,pPush:0,confidence:'medium',...patch});
test('deduplicates reversed pairings and prefers higher supported estimates',()=>{
 const r=rankSuggestions([market(),market({sideA:['p2'],sideB:['p1'],lineA:-29.5,confidence:'high'}),market({stat:'rushYds',sideA:['p3','p4'],sideB:['p5']})],opt);
 assert.equal(r.length,2); assert.equal(r[0].confidence,'high'); assert.equal(r[0].lineA,-29.5);
});
test('filters stale, locked, unauthorized, duplicate-player and missing-price markets',()=>{
 const r=rankSuggestions([market({eligible:false}),market({buddyId:'c'}),market({lockAt:1999}),market({pricedAt:-1}),market({pricedAt:2001}),market({sideA:['p1','p2']}),market({pA:NaN}),market({pA:1,pB:1})],opt);
 assert.deepEqual(r,[]);
});
test('already offered market can be excluded',()=>{
 const [s]=rankSuggestions([market()],opt);assert.deepEqual(rankSuggestions([market()],{...opt,existingKeys:[s.key]}),[]);
});
const context={actorId:'a',now:2000,linked:true,minLine:-500,maxLine:500,maxPoints:100};
test('counteroffer updates only proposed terms, transfers action and requires new pricing',()=>{
 const c=row('a',{terms:{lineA:29.5,points:10,stat:'recYds',playerIds:['p1','p2']},price:{pA:.5}});
 const next=counterOffer(c,{expectedRev:1,lineA:34.5,points:12},context);
 assert.equal(c.terms.lineA,29.5);assert.equal(next.terms.lineA,34.5);assert.deepEqual(next.terms.playerIds,['p1','p2']);assert.equal(next.rev,2);assert.equal(next.awaiting,'b');assert.equal(next.price,null);assert.equal(next.status,'open');
});
test('counteroffer rejects accepted, stale, wrong actor, locked and unlinked',()=>{
 const input={expectedRev:1,lineA:34.5,points:10};
 for(const [c,ctx] of [[row('x',{status:'accepted'}),context],[row('x',{rev:2}),context],[row('x'),{...context,actorId:'b'}],[row('x'),{...context,now:3000}],[row('x'),{...context,linked:false}]])assert.throws(()=>counterOffer(c,input,ctx));
 assert.throws(()=>counterOffer(row('x'),{...input,lineA:501},context),/Invalid line/);
 assert.throws(()=>counterOffer(row('x'),{...input,points:1.5},context),/Invalid virtual points/);
});
const obs=(patch={})=>({pA:.5,pB:.5,pPush:0,outcome:'A',forecastAt:1000,kickoff:2000,observedAt:4000,...patch});
test('three-class score matches arithmetic and keeps pushes',()=>{
 const r=evaluateForecasts([obs(),obs({pA:.25,pB:.25,pPush:.5,outcome:'push'})]);
 assert.equal(r.count,2);assert.equal(r.brier,.4375);assert.ok(Math.abs(r.logLossClipped-Math.log(2))<1e-12);assert.equal(r.aCalibration[5].count,1);
});
test('missing forecast, lookahead, invalid probability, future result and void excluded',()=>{
 const r=evaluateForecasts([obs({forecastAt:2000}),obs({forecastAt:null}),obs({pPush:.1}),obs({observedAt:5001}),obs({outcome:'void'})],{asOf:5000});
 assert.equal(r.count,0);assert.equal(r.invalid,4);assert.equal(r.voids,1);assert.equal(r.brier,null);
});
test('zero assigned probability stays visible under log clipping',()=>{
 const r=evaluateForecasts([obs({pA:0,pB:1})]);assert.equal(r.zeroHits,1);assert.equal(r.brier,2);assert.ok(r.logLossClipped>34);
});
