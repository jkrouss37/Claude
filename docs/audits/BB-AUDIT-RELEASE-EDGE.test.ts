import assert from "node:assert/strict";
import {test} from "node:test";
import {createChallenge} from "../src/domain/challenge.ts";
import { toTerms, fromBet } from "../src/domain/remote.ts";
// For the legacy assertion, the old client uses only remote.track.lock.
// Independently verified against 54de579 source fromBet + Progress.tsx;
// the sketch below uses current fromBet for the fields the old client also recognizes.
import {server} from "./server.ts";
import type {FeedGame} from "../src/domain/grade.ts";
const H=3600000, G1="2026_17_AAA_BBB", G2="2026_17_CCC_DDD";
const p={id:"p1",name:"Player A",position:"WR" as const,team:"AAA",projected:null},q={id:"p2",name:"Player B",position:"WR" as const,team:"CCC",projected:null};
const map={v:1,players:{p1:{nfl:"00-0000001",game:G1},p2:{nfl:"00-0000002",game:G2}}};
const who={p1:{"00-0000001":["playera","WR","AAA"] as [string,string,string]},p2:{"00-0000002":["playerb","WR","CCC"] as [string,string,string]}};
const game=(id:string,kick:number,at:number,status:FeedGame["status"]="scheduled"):FeedGame=>({id,season:2026,week:17,type:"REG",away:id.slice(8,11),home:id.slice(12),kickoff:new Date(kick).toISOString(),asOf:new Date(at).toISOString(),status,complete:false,players:{},...(id===G1?{who:who.p1}:id===G2?{who:who.p2}:{})});
const clock=async<T>(n:number,fn:()=>Promise<T>)=>{const a=Date.now;try{Date.now=()=>n;return await fn()}finally{Date.now=a}};
test("actual live UI correctly shows a mixed-game offer as closed when first is cancelled before kickoff",async()=>{
 const n=Date.now(),s=server(),a=await s.user("Jordan"),b=await s.user("Sam",(await a.ok("sync")).me.invite);
 await clock(n,()=>s.feed(game(G1,n+H,n),game(G2,n+4*H,n)));
 const terms=toTerms(createChallenge({season:2026,week:17,statId:"recYds",scoring:null,sideA:[p],sideB:[q],nameA:"Jordan",nameB:"Sam",line:"0",points:10,snapshot:null,demo:false}),"Jordan","Sam","A");
 const sent=await a.ok("send",{to:b.id,side:"A",terms,auto:map}); assert.equal(sent.auto,true);
 const at=n+H/2;
 await clock(at,()=>s.feed(game(G1,n+H,at,"cancelled"),game(G2,n+4*H,at)));
 const raw=await clock(at,async()=>(await b.ok("sync")).bets.find((x:any)=>x.id===sent.id));
 const old=fromBet(raw,b.id)!;
 const oldClosed=old.remote?.state==="sent"&&!!old.remote.track&&old.remote.track.lock<=at;
 assert.equal(fromBet(raw,b.id)!.remote!.gate!.open,false);
 const act=await clock(at,()=>b.ask("act",{id:sent.id,rev:1,action:"accept"})); assert.equal(act.status,409);
 assert.equal(oldClosed,true,"Candidate API correctly refuses 409, but the actual pre-audit client still displays an open offer");
});
test("all missing games in a published week are marked unlisted even if no healthy files changed",async()=>{
 const n=Date.now(),s=server(),files:Record<string,string>={};
 Object.assign(s.env,{ingestSecret:undefined,statsUrl:"https://f.test",fetch:async(u:string)=>new Response(files[u.slice(15)]??"",{status:files[u.slice(15)]?200:404})});
 const ids=[G1,G2,"2026_17_EEE_FFF","2026_17_GGG_HHH","2026_17_III_JJJ","2026_17_KKK_LLL"];
 const gs=ids.map((id,i)=>game(id,n+(i+20)*H,n)); gs[4].who={"00-0000005":["differentplayera","WR","III"]}; gs[5].who={"00-0000006":["differentplayerb","WR","KKK"]};
 const publish=async(at:number,items:FeedGame[])=>{
  const index:Record<string,string>={}; for(const {asOf:_,...g} of items){const raw=JSON.stringify(g); files["games/"+g.id+".json"]=raw; index[g.id]=[...new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(raw)))].map(x=>x.toString(16).padStart(2,"0")).join("").slice(0,24)}
  files["index.json"]=JSON.stringify({v:1,at:new Date(at).toISOString(),games:index});
 };
 await publish(n,gs);
 for(let i=0;i<4;i++)await s.tick(n+i*300000);
 assert.equal((await s.db.prepare("SELECT COUNT(*) AS n FROM games").first())!.n,6);
 await publish(n+H,[gs[5]]);
 for(let i=0;i<4;i++)await s.tick(n+H+i*300000);
 const lost=(await s.db.prepare("SELECT id FROM games WHERE status='unlisted'").all()).results;
 const usersTime=n+H+4*300000;
 const result=await clock(usersTime,async()=>{
  const a=await s.user("Jordan"),b=await s.user("Sam",(await a.ok("sync")).me.invite);
  const terms=toTerms(createChallenge({season:2026,week:17,statId:"recYds",scoring:null,sideA:[{...p,name:"Different Player A",team:"III"}],sideB:[{...q,name:"Different Player B",team:"KKK"}],nameA:"Jordan",nameB:"Sam",line:"0",points:10,snapshot:null,demo:false}),"Jordan","Sam","A");
  const sent=await a.ask("send",{to:b.id,side:"A",terms});
  const accepted=sent.status===200?await b.ask("act",{id:sent.body.id,rev:1,action:"accept"}):null;
  return [sent.status,accepted?.status];
 });
 assert.equal(lost.length,5,`Only ${lost.length} of five vanished games marked unlisted after four cron runs; offer on fifth missing game send/accept HTTP ${result.join("/")}`);
});
