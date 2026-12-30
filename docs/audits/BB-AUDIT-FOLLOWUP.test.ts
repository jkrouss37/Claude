// Independent follow-up tests on 989c167. No production access.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createChallenge } from "../src/domain/challenge.ts";
import { fromBet, toTerms } from "../src/domain/remote.ts";
import type { FeedGame } from "../src/domain/grade.ts";
import { server } from "./server.ts";
const H = 3600e3;
const G1 = "2026_17_AAA_BBB", G2 = "2026_17_CCC_DDD";
const p = { id: "p1", name: "Player A", position: "WR" as const, team: "AAA", projected: null };
const q = { id: "p2", name: "Player B", position: "WR" as const, team: "CCC", projected: null };
const map = (g1: string, g2: string) => ({v:1,players:{p1:{nfl:"00-0000001",game:g1},p2:{nfl:"00-0000002",game:g2}}});
const game = (id: string, kick: number, at: number, status: FeedGame["status"] = "scheduled"): FeedGame => ({
  id, season: 2026, week: Number(id.slice(5,7)), type:"REG", away:id.slice(8,11), home:id.slice(12), kickoff:new Date(kick).toISOString(), asOf:new Date(at).toISOString(), status, complete:false, players:{}
});
const clock = async <T>(n:number,f:()=>Promise<T>) => {const real=Date.now;try{Date.now=()=>n;return await f()}finally{Date.now=real}};
async function fixture(){
  const now=Date.now(),s=server(),a=await s.user("Jordan"),b=await s.user("Sam",(await a.ok("sync")).me.invite);
  const feed=(at:number,...gs:FeedGame[])=>clock(at,async()=>{assert.equal((await s.feed(...gs)).status,200)});
  const send=(p1=p,p2=q,auto:object|null=null,statId:"recYds"|"longRec"="recYds",week=17)=>a.ask("send",{to:b.id,side:"A",terms:toTerms(createChallenge({season:2026,week,statId,scoring:null,sideA:[p1],sideB:[p2],nameA:"Jordan",nameB:"Sam",line:"0",points:10,snapshot:null,demo:false}),"Jordan","Sam","A"),...(auto?{auto}:{})});
  return {now,s,a,b,feed,send};
}
test("FOLLOWUP-01 unverified app mapping must not exempt an unmatched player from weekly kickoff",async()=>{
 const x=await fixture(),n=x.now;
 await x.feed(n,game(G1,n-H,n,"live"),game(G2,n+H,n));
 const missing={...p,team:""};
 const missingMap=await x.send(missing,q);
 assert.equal(missingMap.status,409,"unmatched player without map is correctly refused");
 const r=await x.send(missing,q,map(G2,G2));
 if(r.status===200){
  const accept=await x.b.ask("act",{id:r.body.id,rev:1,action:"accept"});
  assert.equal(accept.status,409,`Unverified mapping bypassed unmatched-player fallback; send HTTP ${r.status}, accept HTTP ${accept.status}, auto=${r.body.auto}`);
 }else assert.equal(r.status,409);
});
test("FOLLOWUP-02 manual offer must retain every known game checked at send time",async()=>{
 const x=await fixture(),n=x.now;
 await x.feed(n,game(G1,n+H,n),game(G2,n+3*H,n));
 const r=await x.send({...p,team:"CCC"},q,map(G1,G2),"longRec");
 assert.equal(r.status,200); assert.equal(r.body.auto,false);
 const sent=(await x.b.ok("sync")).bets.find((b:any)=>b.id===r.body.id);
 assert.equal(sent.closes,n+H);
 const late=await clock(n+2*H,()=>x.b.ask("act",{id:r.body.id,rev:1,action:"accept"}));
 assert.equal(late.status,409,`Send-time earlier game closed at ${sent.closes}; manual accept HTTP ${late.status}`);
});
test("FOLLOWUP-03 postponed pre-existing automatic offer is open in API and client",async()=>{
 const x=await fixture(),n=x.now;
 await x.feed(n,game(G1,n+H,n));
 const r=await x.send(p,{...q,team:"BBB"},map(G1,G1)); assert.equal(r.status,200);assert.equal(r.body.auto,true);
 const late=n+2*H;
 await x.feed(late,game(G1,n+H,late,"postponed"));
 const raw=(await x.b.ok("sync")).bets.find((b:any)=>b.id===r.body.id);
 const remote=fromBet(raw,x.b.id)!.remote!;
 const closes=remote.closes??remote.track?.lock??null; // same expression as src/ui/Progress.tsx closesAt; no React needed.
 const uiClosed=remote.state==="sent"&&closes!==null&&closes<=late;
 const accept=await clock(late,()=>x.b.ask("act",{id:r.body.id,rev:1,action:"accept"}));
 assert.equal(accept.status,200);
 assert.equal(uiClosed,false,`Server accepts postponed offer (HTTP 200), but UI closes it: closes=${remote.closes}, track.lock=${remote.track?.lock}`);
});
test("FOLLOWUP-04 a later suspended game proves a missing earlier week has begun",async()=>{
 const x=await fixture(),n=x.now;
 await x.feed(n,game("2026_18_AAA_BBB",n-H,n,"suspended"));
 const r=await x.send();
 assert.equal(r.status,409,`Earlier missing week remained open despite later suspended game, HTTP ${r.status}`);
});
