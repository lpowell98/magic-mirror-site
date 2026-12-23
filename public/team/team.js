// Team portal: the events a worker is on, open shifts, pay, check-in, packing list and event report.
// Talks to /api/booking (functions/api/booking.js) with team* actions; Apps Script checks the session each time.
const $=id=>document.getElementById(id);
const esc=t=>String(t==null?"":t).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
const money=n=>"$"+(Math.round((n||0)*100)/100).toLocaleString("en-US",{minimumFractionDigits:(n||0)%1?2:0,maximumFractionDigits:2});
const mmTS=window.mmTS||{ render(){}, async token(){ return ""; }, reset(){} };
const store={ get:k=>{ try{ return localStorage.getItem(k); }catch(e){ return null; } }, set:(k,v)=>{ try{ v==null?localStorage.removeItem(k):localStorage.setItem(k,v); }catch(e){} } };
const DEMO=/^(localhost|127\.0\.0\.1)$|\.pages\.dev$/.test(location.hostname)&&new URLSearchParams(location.search).has("demo");
let TOKEN=store.get("mmTeamToken"), D=null, view="events";

async function post(body){ const r=await fetch("/api/booking",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}); return r.json(); }
async function call(fn,...args){
  if(DEMO) return demoCall(fn,args);
  const r=await post({action:"teamCall",token:TOKEN,fn,args});
  if(r.ok) return r.value;
  if(r.error==="SIGNED_OUT"){ signOut(true); throw new Error("Please sign in again"); }
  throw new Error(r.error==="TOO_MANY"?"Too many tries. Wait a little and try again.":r.error||"Something went wrong");
}
function toast(t){ const el=$("toast"); el.textContent=t; el.classList.remove("hidden"); clearTimeout(toast.t); toast.t=setTimeout(()=>el.classList.add("hidden"),3000); }
async function busy(btn,fn){ if(btn) btn.disabled=true; try{ await fn(); }catch(e){ toast(e.message||String(e)); } if(btn&&btn.isConnected) btn.disabled=false; }

/* ---------- sign in ---------- */
function showOnly(id){ document.querySelectorAll("main>section,#loading").forEach(s=>s.classList.toggle("hidden",s.id!==id)); }
function signOut(silent){
  if(TOKEN&&!silent&&!DEMO) post({action:"teamLogout",token:TOKEN}).catch(()=>{});
  TOKEN=null; D=null; store.set("mmTeamToken",null); store.set("mmTeamData1",null);
  $("tabs").classList.add("hidden"); $("hi").textContent=""; showOnly("v-login");
  $("codeForm").classList.add("hidden"); $("emailForm").classList.remove("hidden");
  $("lMsg").textContent=silent?"Your session ended. Please sign in again.":"";
}
$("emailForm").onsubmit=async e=>{ e.preventDefault(); const btn=e.submitter||e.target.querySelector("button"); btn.disabled=true; $("lMsg").textContent="Sending…";
  try{ const r=await post({action:"teamCode",email:$("lEmail").value.trim(),ts:await mmTS.token($("tsLogin"))}); mmTS.reset($("tsLogin"));
    if(!r.ok){ $("lMsg").textContent=r.error==="BOT_CHECK"?"We couldn't confirm you're not a robot. Wait a moment and try again.":r.error==="TOO_MANY"?"Too many tries. Wait 15 minutes and try again.":r.error; btn.disabled=false; return; }
    store.set("mmTeamEmail",$("lEmail").value.trim());
    $("emailForm").classList.add("hidden"); $("codeForm").classList.remove("hidden");
    $("lMsg").textContent="If "+$("lEmail").value.trim()+" is on the team, a code is on its way. It expires in 10 minutes."; $("lCode").value=""; $("lCode").focus();
  }catch(err){ $("lMsg").textContent="Couldn't connect. Check your signal and try again."; } btn.disabled=false; };
$("codeForm").onsubmit=async e=>{ e.preventDefault(); const btn=e.submitter||e.target.querySelector("button"); btn.disabled=true; $("lMsg").textContent="Checking…";
  try{ const r=await post({action:"teamVerify",email:$("lEmail").value.trim(),code:$("lCode").value.trim()});
    if(r.ok){ TOKEN=r.token; store.set("mmTeamToken",r.token); $("lMsg").textContent=""; setData(r.data); }
    else $("lMsg").textContent=r.error;
  }catch(err){ $("lMsg").textContent="Couldn't connect. Check your signal and try again."; } btn.disabled=false; };
$("backBtn").onclick=()=>{ $("codeForm").classList.add("hidden"); $("emailForm").classList.remove("hidden"); $("lMsg").textContent=""; $("lEmail").focus(); };

// The last data is kept on this phone and shown at once; fresh data loads in the background. Cleared on sign-out.
async function load(){
  if(!TOKEN&&!DEMO){ $("lEmail").value=store.get("mmTeamEmail")||""; showOnly("v-login"); return; }
  let old=null; try{ old=DEMO?null:JSON.parse(store.get("mmTeamData1")||"null"); }catch(e){}
  if(old&&old.me) setData(old,true); else showOnly("loading");
  try{ setData(await call("teamData")); }catch(e){ if(!(TOKEN||DEMO)) return; if(old&&old.me) toast("Showing saved info. Couldn't refresh: "+e.message); else $("loading").textContent="Couldn't load your events: "+e.message; }
}
function setData(d,fromCache){ D=d; if(!fromCache&&!DEMO&&TOKEN) store.set("mmTeamData1",JSON.stringify(d));
  $("hi").textContent="Hi, "+(d.me.name||"").split(" ")[0]; $("tabs").classList.remove("hidden");
  // Don't redraw an event page while someone is typing a report.
  const a=document.activeElement; if(!fromCache&&a&&/^(INPUT|TEXTAREA)$/.test(a.tagName)&&a.closest("#rep")) return;
  route(); }

/* ---------- views ---------- */
document.querySelectorAll("#tabs button").forEach(b=>b.onclick=()=>{ location.hash=b.dataset.v==="events"?"":b.dataset.v; });
window.addEventListener("hashchange",()=>{ if(D) route(); });
function route(){
  const h=location.hash.slice(1), m=/^e(\d+)$/.exec(h);
  if(m&&D.events.some(e=>e.id===Number(m[1]))){ drawEvent(Number(m[1])); return; }
  view=["open","pay","account"].includes(h)?h:"events";
  document.querySelectorAll("#tabs button").forEach(b=>b.setAttribute("aria-selected",String(b.dataset.v===view)));
  showOnly("v-"+view); ({events:drawEvents,open:drawOpen,pay:drawPay,account:drawAccount})[view]();
}
const pillFor=e=>e.reply==="Confirmed"?`<span class="pill yes">Confirmed</span>`:e.reply==="Can't make it"?`<span class="pill no">Can't make it</span>`:`<span class="pill wait">Please confirm</span>`;
const when=e=>e.until===0?"Today":e.until===1?"Tomorrow":e.dayText;
const timeLine=e=>[e.arrive?"Arrive "+e.arrive:"",e.start?("Event "+e.start+(e.end?" to "+e.end:"")):""].filter(Boolean).join(" · ");
const place=e=>[e.vName,e.vAddr].filter(Boolean).join(", ");

function drawEvents(){
  const next=D.events.filter(e=>e.until>=0), past=D.events.filter(e=>e.until<0).reverse();
  $("v-events").innerHTML=`<h1>My events</h1><h2 style="margin-top:0">Next up</h2>`+(next.length?next.map(e=>`
    <div class="card"><a href="#e${e.id}" style="text-decoration:none;color:inherit;display:block">
      <div class="row"><span class="date">${esc(when(e))}</span>${pillFor(e)}</div>
      <div class="t">${esc(e.evName)}</div><div class="m">${esc(timeLine(e))}<br>${esc(place(e))}</div>
      <div class="m" style="color:var(--ink);margin-top:4px">Pay: <b>${money(e.pay)}</b>${e.onCount?` · <span style="color:var(--muted)">${e.onCount} already on the team for this</span>`:""}</div></a>
      ${e.reply!=="Confirmed"?`<div class="two"><button type="button" class="btn" data-yes="${e.id}">I'll be there</button>${e.reply==="Can't make it"?"":`<button type="button" class="btn ghost" data-no="${e.id}">Can't make it</button>`}</div>`:""}
    </div>`).join(""):`<div class="empty">No upcoming events yet. Check Available to pick one up.</div>`)+
    (past.length?`<h2>Past events</h2>`+past.map(e=>`<a class="card" href="#e${e.id}"><div class="row"><span class="date">${esc(e.dayText)}</span><span class="m">${e.report?"Report sent ✓":e.reply==="Can't make it"?"Didn't work":"Report not sent"}</span></div><div class="t" style="font-size:15px">${esc(e.evName)}</div></a>`).join(""):"");
  wireReply($("v-events"));
}
function wireReply(root){
  root.querySelectorAll("[data-yes]").forEach(b=>b.onclick=()=>busy(b,async()=>{ setData(await call("teamRespond",Number(b.dataset.yes),true)); toast("Thanks, you're confirmed"); }));
  root.querySelectorAll("[data-no]").forEach(b=>b.onclick=()=>{ if(!confirm("Let Magic Mirror know you can't make this event?")) return; busy(b,async()=>{ setData(await call("teamRespond",Number(b.dataset.no),false)); toast("Got it. We'll let them know."); }); });
}
function drawOpen(){
  $("v-open").innerHTML=`<h1>Available events</h1><p class="lead">Every confirmed event you're not on yet. Tap <b>I can work this</b> on the ones you're free for. You'll get an email once it's approved.</p>`+
    (D.open.length?D.open.map(e=>`<div class="card"><div class="row"><span class="date">${esc(e.dayText)}</span>${e.reply==="Requested"?`<span class="pill wait">Requested</span>`:e.reply==="Request declined"?`<span class="pill">Covered</span>`:""}</div>
      <div class="t">${esc(e.evName)}</div><div class="m">${esc(timeLine(e))}<br>${esc(e.vName||e.vAddr)}${e.pkg?" · "+esc(e.pkg):""}</div>
      <div class="m" style="color:var(--ink);margin-top:4px">Pay: <b>${money(e.pay)}</b>${e.onCount?` · <span style="color:var(--muted)">${e.onCount} already on the team for this</span>`:""}</div>
      ${e.reply==="Requested"?`<p class="m" style="margin:8px 0 0">Waiting for approval.</p><button type="button" class="btn ghost wide" style="margin-top:10px" data-unask="${e.id}">I can't anymore</button>`
        :e.reply==="Request declined"?"":`<button type="button" class="btn wide" style="margin-top:12px" data-ask="${e.id}">I can work this</button>`}</div>`).join("")
      :`<div class="empty">No confirmed events to pick up right now.</div>`);
  $("v-open").querySelectorAll("[data-ask]").forEach(b=>b.onclick=()=>busy(b,async()=>{ setData(await call("teamRequest",Number(b.dataset.ask))); toast("Sent. You'll get an email once it's approved"); }));
  $("v-open").querySelectorAll("[data-unask]").forEach(b=>b.onclick=()=>busy(b,async()=>{ setData(await call("teamUnrequest",Number(b.dataset.unask))); toast("Taken back"); }));
}
function drawPay(){
  const owed=D.pay.owed.reduce((s,x)=>s+x.pay,0);
  $("v-pay").innerHTML=`<h1>Pay</h1><div class="stat"><div class="big">${money(owed)}</div><span class="muted small">Owed to you · ${D.pay.owed.length?D.pay.owed.length+(D.pay.owed.length===1?" event":" events")+" not paid yet":"you're all paid up"}</span></div>`+
    D.pay.owed.map(x=>`<div class="card row"><span>${esc(x.evName)}<br><span class="m">${esc(x.dayText)}</span></span><b>${money(x.pay)}</b></div>`).join("")+
    (D.pay.paid.length?`<h2>Paid</h2>`+D.pay.paid.slice(0,30).map(x=>`<div class="card row"><span class="m">${esc(x.dayText)} · ${esc(x.evName)}</span><span class="m">${money(x.pay)} · paid ${esc(x.paid)}</span></div>`).join(""):"")+
    `<p class="muted small" style="margin-top:16px">Pay is a flat amount per event. Upcoming events show their pay on My events. Questions about pay? Reply to any team email.</p>`;
}
function drawAccount(){
  $("v-account").innerHTML=`<h1>Account</h1><div class="card"><div class="t" style="margin:0">${esc(D.me.name)}</div><div class="m">${esc(D.me.email)}</div></div>
    <p class="muted small">To change your name, email or phone, reply to any team email.</p><button type="button" class="btn ghost wide" id="out">Sign out</button>`;
  $("out").onclick=()=>signOut(false);
}

/* ---------- one event ---------- */
function drawEvent(id){
  const e=D.events.find(x=>x.id===id); showOnly("v-event"); window.scrollTo(0,0);
  document.querySelectorAll("#tabs button").forEach(b=>b.setAttribute("aria-selected",String(b.dataset.v==="events")));
  const tel=String(e.contactPhone||"").replace(/[^\d+]/g,""), maps="https://www.google.com/maps/search/?api=1&query="+encodeURIComponent(place(e));
  const day=e.until===0||e.until===-1, started=e.until<=0, declined=e.reply==="Can't make it";
  const step=(k,label)=>`<div class="step"><span>${label}</span>${e[k]?`<b class="ok">${esc(e[k].toUpperCase())} ✓</b>`:`<span class="m">Not yet</span>`}</div>`;
  const next=!e.arrived?["arrived","I've arrived"]:!e.setup?["setup","Set up and tested"]:!e.done?["done","Done, packed up"]:null;
  $("v-event").innerHTML=`<a class="back" href="#">‹ My events</a>
    <div class="row"><span class="date">${esc(e.dayText)} · Booking #${e.id}</span>${pillFor(e)}</div>
    <h1>${esc(e.evName)}</h1>
    <div class="card"><dl class="kv">
      <dt>Arrive</dt><dd><b>${esc(e.arrive||"Ask Magic Mirror")}</b></dd>
      <dt>Event</dt><dd>${esc([e.start,e.end].filter(Boolean).join(" to ")||"—")}</dd>
      <dt>Venue</dt><dd>${esc(e.vName)}${e.vName&&e.vAddr?"<br>":""}${esc(e.vAddr)}</dd>
      <dt>Package</dt><dd>${esc([e.pkg,e.xtime].filter(Boolean).join(" + ")||"—")}</dd>
      <dt>Prints</dt><dd>${esc([e.print,e.template].filter(Boolean).join(" · ")||"—")}</dd>
      ${e.guests?`<dt>Guests</dt><dd>${esc(e.guests)}</dd>`:""}
      <dt>Day-of contact</dt><dd>${esc([e.contact,e.contactPhone].filter(Boolean).join(" · ")||"—")}</dd>
      <dt>Also working</dt><dd>${esc(e.others.join(", ")||"Just you")}</dd>
      <dt>Your pay</dt><dd>${money(e.pay)}${e.paid?` · paid ${esc(e.paid)}`:""}</dd>
    </dl>
    <div class="two" style="margin:16px 0 0">${place(e)?`<a class="btn ghost" href="${maps}" target="_blank" rel="noopener">Directions</a>`:""}${tel?`<a class="btn ghost" href="tel:${esc(tel)}">Call contact</a>`:""}</div></div>
    ${e.setupNotes?`<div class="note"><b>Setup notes from the client:</b> ${esc(e.setupNotes)}</div>`:""}
    ${e.teamNotes?`<div class="note"><b>Team notes:</b> ${esc(e.teamNotes)}</div>`:""}
    ${e.reply!=="Confirmed"&&e.until>=0?`<div class="two"><button type="button" class="btn" data-yes="${e.id}">I'll be there</button>${declined?"":`<button type="button" class="btn ghost" data-no="${e.id}">Can't make it</button>`}</div>`:""}
    ${declined?"":`
    <h2>Packing list</h2><div class="card"><p class="muted small" style="margin-bottom:4px">Built from what the client booked.</p>
    <div id="pack">${e.packList.map((t,i)=>`<label class="chk"><input type="checkbox" value="${i}" ${e.packed.includes(i)?"checked":""}><span></span>${esc(t)}</label>`).join("")}</div></div>
    <h2>At the venue</h2><div class="card">
    ${day?step("arrived","Arrived")+step("setup","Set up and tested")+step("done","Done, packed up")+
      `<div class="photo"><button type="button" class="btn ghost" id="phBtn">📷 ${e.photo?"Replace setup photo":"Add setup photo"}</button>${e.photo?`<span class="m">Photo added ✓</span>`:`<span class="m">A photo of the finished setup</span>`}<input type="file" id="phFile" accept="image/*" hidden></div>`+
      (next?`<button type="button" class="btn wide" id="clk" data-step="${next[0]}">${next[1]}</button>`:`<p class="m" style="margin:12px 0 0">All done. Thank you!</p>`)
      :`<p class="m" style="margin:0">${e.until>0?"Check-in opens on the day of the event.":"Check-in was on the day of the event."}${e.arrived?` You arrived at ${esc(e.arrived)}${e.done?" and finished at "+esc(e.done):""}.`:""}</p>`}</div>
    ${started?`<h2>Event report</h2>${e.report?`<p class="m">Sent ${esc(e.report.at)}. You can change it and send it again.</p>`:""}
      <form id="rep" class="card">
        <label class="f" for="rPrints">Prints used</label><input id="rPrints" inputmode="numeric" maxlength="20" value="${esc(e.report?e.report.prints:"")}">
        <label class="f" for="rPaper">Paper left in the printer</label><input id="rPaper" maxlength="200" placeholder="For example: about half a roll" value="${esc(e.report?e.report.paper:"")}">
        <label class="f" for="rIssues">Any issues or damage?</label><textarea id="rIssues" maxlength="2000">${esc(e.report?e.report.issues:"")}</textarea>
        <label class="f" for="rRestock">Anything we should restock?</label><textarea id="rRestock" maxlength="1000">${esc(e.report?e.report.restock:"")}</textarea>
        <button type="submit" class="btn wide" style="margin-top:14px">${e.report?"Send updated report":"Send report"}</button></form>`:""}`}`;
  wireReply($("v-event"));
  const pack=$("pack");
  if(pack) pack.onchange=()=>{ const ticks=[...pack.querySelectorAll("input:checked")].map(x=>Number(x.value));
    call("teamPack",id,ticks).then(d=>{ D=d; }).catch(err=>toast("That didn't save: "+err.message)); };
  if($("clk")) $("clk").onclick=ev=>busy(ev.currentTarget,async()=>{ setData(await call("teamClock",id,ev.currentTarget.dataset.step)); toast("Saved"); });
  if($("phBtn")){ $("phBtn").onclick=()=>$("phFile").click();
    $("phFile").onchange=()=>{ const f=$("phFile").files[0]; if(!f) return; busy($("phBtn"),async()=>{ $("phBtn").textContent="Uploading…";
      const p=await shrink(f); setData(await call("teamPhoto",id,p.name,p.data)); toast("Photo added"); }); }; }
  if($("rep")) $("rep").onsubmit=ev=>{ ev.preventDefault(); busy(ev.submitter,async()=>{
    setData(await call("teamReport",id,{prints:$("rPrints").value,paper:$("rPaper").value,issues:$("rIssues").value,restock:$("rRestock").value})); toast("Report sent. Thank you!"); }); };
}
// Phone photos are big: scale to 1800 px on the long side as a JPEG before upload (falls back to the original file).
async function shrink(file){
  const raw=()=>new Promise((res,rej)=>{ if(file.size>10*1024*1024) return rej(new Error("Photos can be up to 10 MB"));
    const r=new FileReader(); r.onload=()=>res({name:file.name||"setup.jpg",data:String(r.result).split(",")[1]}); r.onerror=()=>rej(new Error("That photo could not be read")); r.readAsDataURL(file); });
  try{
    const bmp=await createImageBitmap(file), k=Math.min(1,1800/Math.max(bmp.width,bmp.height));
    const c=document.createElement("canvas"); c.width=Math.round(bmp.width*k); c.height=Math.round(bmp.height*k);
    c.getContext("2d").drawImage(bmp,0,0,c.width,c.height);
    return {name:"setup.jpg",data:c.toDataURL("image/jpeg",0.85).split(",")[1]};
  }catch(e){ return raw(); }
}

/* ---------- sample data for previews (?demo on localhost / pages.dev) ---------- */
function demoData(){
  const pk=["Magic mirror booth in its padded case, with the hand truck","Camera, battery and charger","Printer and 2 rolls of 4x6 print paper","Props box","Extension cord, power strip and gaffer tape","Microfiber cloth for the mirror","Photo booth backdrop and stand","USB drive for the client's photos"];
  return {me:{name:"Jonah Simon",email:"jonah@example.com"},today:"06/14/2027",
    events:[
      {id:162,date:"05/31/2027",dayText:"Mon, May 31",until:-14,status:"Completed",evName:"Rivera Sweet 16",type:"Birthday",start:"6:00 PM",end:"10:00 PM",arrive:"5:00 PM",vName:"Lombardo's",vAddr:"6 Billings St, Randolph 02368",pkg:"Silver Package",print:"Template Design Print-out",xtime:"",template:"Echo",guests:"120",contact:"Ana Rivera",contactPhone:"(617) 555-0199",setupNotes:"",teamNotes:"",others:[],pay:140,reply:"Confirmed",arrived:"4:52 pm",setup:"5:31 pm",done:"10:44 pm",photo:true,packList:pk.slice(0,6).concat(pk[7]),packed:[0,1,2,3,4,5,6],report:{prints:"188",paper:"Half a roll",issues:"",restock:"",at:"05/31/2027 10:52 PM"},paid:""},
      {id:171,date:"06/14/2027",dayText:"Sat, June 14",until:0,status:"Confirmed",evName:"Lee Wedding",type:"Wedding",start:"5:00 PM",end:"9:00 PM",arrive:"4:00 PM",vName:"The Barn at Gibbet Hill",vAddr:"61 Lowell Rd, Groton 01450",pkg:"Gold Package",print:"Custom Design Print-out",xtime:"Additional Time (1 hour)",template:"",guests:"150",contact:"Sam Lee",contactPhone:"(617) 555-0142",setupNotes:"Ceremony is outside, reception in the barn.",teamNotes:"Load in through the side door. Couple wants the mirror by the dance floor.",others:["Lans"],pay:160,reply:"Confirmed",arrived:"3:52 pm",setup:"",done:"",photo:false,packList:pk.concat(["A spare roll of print paper (extra time booked)","Custom print design loaded on the booth"]),packed:[0,1,2,6],report:null,paid:""},
      {id:174,date:"06/27/2027",dayText:"Fri, June 27",until:13,status:"Confirmed",evName:"Acme Summer Party",type:"Corporate",start:"6:30 PM",end:"10:30 PM",arrive:"5:30 PM",vName:"Seaport Hotel",vAddr:"1 Seaport Ln, Boston 02210",pkg:"Silver Package",print:"Template Design Print-out",xtime:"",template:"Letter Board",guests:"200",contact:"Dana Ortiz",contactPhone:"(617) 555-0110",setupNotes:"",teamNotes:"",others:[],pay:140,reply:"Waiting",arrived:"",setup:"",done:"",photo:false,packList:pk.slice(0,6).concat(pk[7]),packed:[],report:null,paid:""}],
    open:[{id:180,date:"07/12/2027",dayText:"Sat, July 12",evName:"Patel Graduation",type:"Graduation",start:"2:00 PM",end:"6:00 PM",arrive:"1:00 PM",vName:"",vAddr:"40 Highland Ave, Needham",pkg:"Bronze Package",pay:140,reply:"",onCount:1},
      {id:183,date:"08/02/2027",dayText:"Sat, August 2",evName:"Nguyen Wedding",type:"Wedding",start:"6:00 PM",end:"11:00 PM",arrive:"5:00 PM",vName:"Granite Links",vAddr:"Quincy",pkg:"Gold Package",pay:160,reply:"Requested"}],
    pay:{owed:[{id:162,date:"05/31/2027",dayText:"Mon, May 31",evName:"Rivera Sweet 16",pay:140,paid:""},{id:158,date:"05/18/2027",dayText:"Sun, May 18",evName:"Kim Baby Shower",pay:160,paid:""}],
      paid:[{id:150,date:"04/26/2027",dayText:"Sat, April 26",evName:"Ortiz Prom",pay:160,paid:"05/02/2027"}]}};
}
function demoCall(fn,args){
  D=D||demoData(); const e=D.events.find(x=>x.id===args[0]);
  if(fn==="teamRespond") e.reply=args[1]?"Confirmed":"Can't make it";
  if(fn==="teamClock"){ const t=new Date().toLocaleTimeString("en-US",{hour:"numeric",minute:"2-digit"}).toLowerCase(); e[args[1]]=t; if(args[1]==="setup"&&!e.arrived) e.arrived=t; }
  if(fn==="teamPack") e.packed=args[1];
  if(fn==="teamPhoto") e.photo=true;
  if(fn==="teamReport") e.report=Object.assign({at:"just now"},args[1]);
  if(fn==="teamRequest") D.open.find(x=>x.id===args[0]).reply="Requested";
  if(fn==="teamUnrequest") D.open.find(x=>x.id===args[0]).reply="";
  return Promise.resolve(JSON.parse(JSON.stringify(D)));
}
if(DEMO) D=demoData();
load();
