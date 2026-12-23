/* ===== Back end: every request goes through the site's /api/booking (functions/api/booking.js),
   which checks the bot test and passes it on to the Apps Script back end. Blank = offline demo mode. ===== */
const API_URL = "/api/booking";
const mmTS = window.mmTS || { render(){}, async token(){ return ""; }, reset(){} };   // bot check (assets/js/turnstile.js)

/* ===== Business settings (pulled from the current BoothBook setup) ===== */
const CFG = {
  deposit: 250, freeMiles: 20, perMile: 0.85,
  eventTypes: ["Baby Shower","Corporate Event","Family Event","Graduation","Holiday & Theme Party","Other","Restaurant, Nightclub or Bar Event","University or Member Event","Wedding"],
  packages: [
    {id:"bronze",name:"Bronze Package",hours:3,price:650,lines:["Three hours of runtime","Unlimited sessions, 2 prints per session","High-quality 4x6 prints","Text and email sharing","Professional DSLR camera and lighting","2 friendly on-site attendants","Creative props and accessories","Private online photo gallery"],extras:[]},
    {id:"silver",name:"Silver Package",hours:4,price:850,lines:["Four hours of runtime","Unlimited sessions and prints","High-quality 4x6 prints","Text and email sharing","Professional DSLR camera and lighting","2 friendly on-site attendants","Creative props and accessories","Private online photo gallery"],extras:["1 custom print design","USB drive of all event photos"]},
    {id:"gold",name:"Gold Package",hours:5,price:1100,lines:["Five hours of runtime","Unlimited sessions and prints","High-quality 4x6 prints","Text and email sharing","Professional DSLR camera and lighting","2 friendly on-site attendants","Creative props and accessories","Private online photo gallery"],extras:["3 custom print designs","Professional photo booth backdrop","USB drive of all event photos"]}
  ],
  prints: [
    {id:"tpl",name:"Template Design Print-out",desc:"Pick from our collection of professionally designed templates.",price:0,img:"/booking/img/print-template.png"},
    {id:"cus",name:"Custom Design Print-out",desc:"We'll design a one-of-a-kind print just for your event.",price:75,img:"/booking/img/print-custom.png"}
  ],
  times: [
    {id:"t30",name:"Additional Time (30 minutes)",desc:"Add an additional half-hour of time to your rental period.",price:75,img:"/booking/img/time-30.png"},
    {id:"t60",name:"Additional Time (1 hour)",desc:"Add an additional hour of time to your rental period.",price:100,img:"/booking/img/time-60.png"},
    {id:"t120",name:"Additional Time (2 hour)",desc:"Add an additional two hours of time to your rental period.",price:150,img:"/booking/img/time-120.png"}
  ]
};

/* ===== Helpers ===== */
const $ = id => document.getElementById(id);
const esc = t => String(t==null?"":t).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
const USD = new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"});
const money = n => USD.format(n);
const LONGDATE = new Intl.DateTimeFormat("en-US",{weekday:"long",month:"long",day:"numeric",year:"numeric"});
const SMOOTH = matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
const fmtDate = d => `${String(d.getMonth()+1).padStart(2,"0")}/${String(d.getDate()).padStart(2,"0")}/${d.getFullYear()}`;
const store = {
  get(){ try{ return JSON.parse(localStorage.getItem("mmrs_bookings")||"[]"); }catch(e){ return []; } },
  set(v){ try{ localStorage.setItem("mmrs_bookings", JSON.stringify(v)); }catch(e){} }
};
let memBookings = store.get();
/* Private booking keys this browser has opened, so returning clients go straight in */
const keys = {
  all(){ try{ return JSON.parse(localStorage.getItem("mmrs_keys")||"{}"); }catch(e){ return {}; } },
  get(id){ return this.all()[String(id)]||""; },
  set(id,k){ if(!k) return; try{ const a=this.all(); a[String(id)]=k; localStorage.setItem("mmrs_keys",JSON.stringify(a)); }catch(e){} }
};
const auth=()=>({ id:S.cur.id, key:S.cur.key||"", ln:S.cur.ln });
let takenDates = new Set();
const HEAD={ home:["Book now","Pick your date, package and extras below. A $250 deposit holds your date. Already booked? Look up your booking with your Booking ID and last name."],
  book:["Book now","Four quick steps. Your total updates as you go, and nothing is charged until you choose to pay."],
  portal:["Your booking","Everything for your event in one place: payments, contract, print design and messages."] };
function show(view){ ["home","book","portal"].forEach(v=>$("v-"+v).classList.toggle("hidden",v!==view));
  $("pageTitle").textContent=HEAD[view][0]; $("pageLede").textContent=HEAD[view][1]; window.scrollTo(0,0); }

/* ===== State ===== */
const today = new Date(); today.setHours(0,0,0,0);
const S = { date:new Date(today), view:new Date(today.getFullYear(),today.getMonth(),1), eventType:"", pkg:null, print:null, times:new Set(), payOpt:"later", tip:0, tipPick:0, summaryShown:false, travel:{key:"",miles:0,fee:0} };

/* ===== Calendar ===== */
const MONTHS=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
MONTHS.forEach((m,i)=>$("mSel").add(new Option(m,i)));
for(let y=today.getFullYear(); y<=today.getFullYear()+3; y++) $("ySel").add(new Option(y,y));
CFG.eventTypes.forEach(t=>$("et").add(new Option(t[0]+t.slice(1).toLowerCase(),t)));
function drawCal(){
  const v=S.view; $("mSel").value=v.getMonth(); $("ySel").value=v.getFullYear();
  $("prev").disabled = v.getFullYear()===today.getFullYear() && v.getMonth()===today.getMonth();
  const g=$("calGrid"); g.innerHTML="";
  ["Mo","Tu","We","Th","Fr","Sa","Su"].forEach(d=>g.insertAdjacentHTML("beforeend",`<div class="dow">${d}</div>`));
  const first=(new Date(v.getFullYear(),v.getMonth(),1).getDay()+6)%7;
  const days=new Date(v.getFullYear(),v.getMonth()+1,0).getDate();
  for(let i=0;i<first;i++) g.insertAdjacentHTML("beforeend","<div></div>");
  for(let d=1; d<=days; d++){
    const dt=new Date(v.getFullYear(),v.getMonth(),d);
    const b=document.createElement("button"); b.type="button"; b.className="day"; b.textContent=d;
    let lbl=LONGDATE.format(dt);
    if(dt<today){ b.classList.add("past"); b.disabled=true; }
    else if(isBooked(dt)){ b.classList.add("past","taken"); b.disabled=true; b.title="Fully booked"; lbl+=", fully booked"; }
    b.setAttribute("aria-label",lbl);
    b.setAttribute("aria-pressed", +dt===+S.date ? "true" : "false");
    if(+dt===+S.date) b.classList.add("sel");
    b.onclick=()=>{ S.date=dt; drawCal(); };
    g.appendChild(b);
  }
}
$("prev").onclick=()=>{ S.view.setMonth(S.view.getMonth()-1); drawCal(); };
$("next").onclick=()=>{ S.view.setMonth(S.view.getMonth()+1); drawCal(); };
$("mSel").onchange=$("ySel").onchange=()=>{ S.view=new Date(+$("ySel").value,+$("mSel").value,1); drawCal(); };
drawCal();

/* ===== API ===== */
async function api(params, body){
  if(S.demo){ const a=(body||params||{}).action; return a==="template"||a==="messages" ? {ok:true,messages:[]} : {ok:false}; }
  const res = await fetch(API_URL, { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(body||params) });
  return res.json();
}
const TOO_MANY="Too many tries from this device. Please wait a while, or email inquiries@magicmirrorrentalservices.com.";
const BOT="We couldn't confirm you're not a robot. Please wait a moment and try again.";
async function loadTaken(){
  if(!API_URL) return;
  try{ const r = await api({action:"dates"}); if(r.ok){ takenDates = new Set(r.taken); drawCal(); } }catch(e){}
}
loadTaken();
if(!API_URL && /magicmirrorrentalservices\.com$/.test(location.hostname)){
  $("v-home").innerHTML = '<div class="home"><div><h2>Online booking is being updated</h2><p>Please email inquiries@magicmirrorrentalservices.com and we will get you booked.</p></div></div>';
}

function isBooked(d){
  if(API_URL) return takenDates.has(fmtDate(d));
  return memBookings.some(b=>b.date===fmtDate(d) && b.status!=="Cancelled");
}
$("checkBtn").onclick=()=>{
  const msg=$("homeMsg");
  if(!$("et").value){ msg.textContent="Please choose an event type."; $("et").focus(); return; }
  if(isBooked(S.date)){ msg.textContent="Sorry, we're fully booked on that date. Please choose another."; return; }
  msg.textContent=""; S.eventType=$("et").value;
  $("bDate").textContent=LONGDATE.format(S.date); $("bType").textContent=" · "+S.eventType; show("book"); goStep(1,true); refresh();
};
$("changeDate").onclick=()=>show("home");

/* ===== Manage booking =====
   With a key saved in this browser (from an email link or an earlier visit) the booking opens straight away.
   Otherwise we email a 6-digit code to the address on the booking. */
function openWithBooking(b,isNew){ keys.set(b.id,b.key); renderPortal(b,isNew); }
$("searchBtn").onclick=async()=>{
  const id=$("mId").value.trim(), ln=$("mSur").value.trim();
  if(API_URL){
    if(!id||!ln){ $("manageMsg").textContent="Enter your Booking ID and last name."; return; }
    $("manageMsg").textContent="Searching…"; $("searchBtn").disabled=true;
    try{
      const k=keys.get(id);
      if(k){ const r=await api(null,{action:"lookup",id,key:k});
        if(r.ok && String(r.booking.ln).toLowerCase()===ln.toLowerCase()){ $("manageMsg").textContent=""; openWithBooking(r.booking,false); return; } }
      const r=await api(null,{action:"portalCode",id,ln,ts:await mmTS.token($("tsManage"))});
      mmTS.reset($("tsManage"));
      if(r.ok){ $("codeBox").classList.remove("hidden"); $("mCode").value=""; $("mCode").focus();
        $("manageMsg").textContent="If those details match a booking, we've emailed a 6-digit code to the address on it. It expires in 10 minutes."; return; }
      if(r.error==="Unknown action"){   // older back end: look up by last name
        const o=await api(null,{action:"lookup",id,ln});
        if(o.ok){ $("manageMsg").textContent=""; renderPortal(o.booking,false); return; } }
      $("manageMsg").textContent = r.error==="TOO_MANY"?TOO_MANY : r.error==="BOT_CHECK"?BOT : "No booking found. Check your Booking ID and last name.";
    }catch(e){ $("manageMsg").textContent="We couldn't reach the booking system. Please try again."; }
    finally{ $("searchBtn").disabled=false; }
    return;
  }
  const b=memBookings.find(x=>String(x.id)===id && x.ln.toLowerCase()===ln.toLowerCase());
  if(!b){ $("manageMsg").textContent="No booking found. Check your Booking ID and last name."; return; }
  $("manageMsg").textContent=""; renderPortal(b,false);
};
$("codeBtn").onclick=async()=>{
  const id=$("mId").value.trim(), code=$("mCode").value.trim();
  if(!/^\d{6}$/.test(code)){ $("manageMsg").textContent="Enter the 6-digit code from the email."; return; }
  $("codeBtn").disabled=true; $("manageMsg").textContent="Checking…";
  try{ const r=await api(null,{action:"portalVerify",id,code});
    if(r.ok){ $("codeBox").classList.add("hidden"); $("manageMsg").textContent=""; openWithBooking(r.booking,false); }
    else $("manageMsg").textContent = r.error==="CODE_WRONG"?"That code isn't right. Check the email and try again." : r.error==="TOO_MANY"?TOO_MANY : "That code has expired. Click Search to get a new one.";
  }catch(e){ $("manageMsg").textContent="We couldn't reach the booking system. Please try again."; }
  $("codeBtn").disabled=false;
};

/* ===== Packages & extras =====
   Package cards show only what differs; what every package includes is listed once underneath. */
const COMMON=CFG.packages[0].lines.filter(l=>CFG.packages.every(p=>p.lines.includes(l)));
$("allInc").innerHTML=COMMON.map(l=>`<li>${esc(l)}</li>`).join("");
function radioKeys(box){ // arrow keys move between options in a radiogroup
  box.onkeydown=e=>{ const els=[...box.querySelectorAll('[role="radio"]')]; let k=els.indexOf(document.activeElement); if(k<0) return;
    if(["ArrowRight","ArrowDown"].includes(e.key)) k=(k+1)%els.length; else if(["ArrowLeft","ArrowUp"].includes(e.key)) k=(k-1+els.length)%els.length; else return;
    e.preventDefault(); els[k].click(); box.querySelectorAll('[role="radio"]')[k].focus(); };
}
function drawPkgs(){
  const box=$("pkgs"); box.innerHTML="";
  CFG.packages.forEach((p,i)=>{
    const on=S.pkg===p.id, own=p.lines.slice(1).filter(l=>!COMMON.includes(l)).concat(p.extras);
    const el=document.createElement("button"); el.type="button"; el.className="pkg"+(p.id==="gold"?" gold":"");
    el.setAttribute("role","radio"); el.setAttribute("aria-checked",on); el.tabIndex=(on||(!S.pkg&&i===0))?0:-1;
    el.innerHTML=`<span class="pname">${esc(p.name.replace(" Package",""))}</span><span class="pprice">${money(p.price).replace(".00","")}</span><span class="phours">${p.hours} hours of runtime</span>
      <ul>${own.map(l=>`<li>${esc(l.replace(" - ",", "))}</li>`).join("")}</ul><span class="pick">${on?"Selected":"Select "+esc(p.name.replace(" Package",""))}</span>`;
    el.onclick=()=>{ S.pkg=p.id; clearStepErr(); refresh(); };
    box.appendChild(el);
  });
  radioKeys(box);
}
function drawExtras(){
  const pr=$("printRow"); pr.innerHTML="";
  CFG.prints.forEach((x,i)=>{ const on=S.print===x.id, b=document.createElement("button"); b.type="button"; b.className="opt";
    b.setAttribute("role","radio"); b.setAttribute("aria-checked",on); b.tabIndex=(on||(!S.print&&i===0))?0:-1;
    b.innerHTML=`<b><span>${esc(x.name.replace(" Print-out",""))}</span> <i>${x.price?"+"+money(x.price).replace(".00",""):"Free"}</i></b><small>${esc(x.desc)}</small>`;
    b.onclick=()=>{ S.print=x.id; $("printErr").classList.add("hidden"); refresh(); }; pr.appendChild(b); });
  radioKeys(pr);
  const tr=$("timeRow"); tr.innerHTML="";
  CFG.times.forEach(x=>{ const on=S.times.has(x.id), b=document.createElement("button"); b.type="button"; b.className="opt"; b.setAttribute("aria-pressed",on);
    const short=x.id==="t30"?"+30 min":x.id==="t60"?"+1 hour":"+2 hours";
    b.innerHTML=`<b><span>${short}</span> <i>${money(x.price).replace(".00","")}</i></b><small>${esc(x.desc)}</small>`;
    b.setAttribute("aria-label",`${x.name}, ${money(x.price)}`);
    b.onclick=()=>{ S.times.has(x.id)?S.times.delete(x.id):S.times.add(x.id); refresh(); }; tr.appendChild(b); });
}

/* ===== Times ===== */
(function(){
  const opts=["Please select"]; for(let i=0;i<96;i++){ const m=(5*60+i*15)%(24*60); const h=Math.floor(m/60), mm=m%60; const h12=((h+11)%12)+1; opts.push(`${h12}:${String(mm).padStart(2,"0")} ${h<12?"am":"pm"}`); }
  ["tStart","tEnd"].forEach(id=>opts.forEach((o,i)=>$(id).add(new Option(o,i?o:""))));
})();

/* ===== Travel fee ===== */
// Worked out by the back end from Google Maps (round-trip miles to the venue). The client never types miles.
function travelFee(){ return S.travel.fee||0; }
let travelTimer=0, travelSeq=0;
function travelLookup(){
  clearTimeout(travelTimer);
  const addr=$("vAddr").value.trim(), zip=$("vZip").value.trim(), key=(addr+"|"+zip).toLowerCase();
  const set=(t,miles,fee)=>{ S.travel={key,miles,fee}; $("vFeeTxt").innerHTML=t; drawPay(); refreshLight(); };
  if(addr.length<4||zip.replace(/\D/g,"").length<5){ if(S.travel.key) set("Travel fee: enter the venue address and ZIP code.",0,0); return; }
  if(key===S.travel.key) return;
  travelTimer=setTimeout(async()=>{
    const seq=++travelSeq; $("vFeeTxt").textContent="Working out the travel fee…";
    let r=null; try{ r=API_URL?await api(null,{action:"travel",vAddr:addr,vZip:zip}):null; }catch(e){}
    if(seq!==travelSeq) return;
    if(r&&r.ok) set(r.fee>0?`About ${r.miles} round-trip miles. Travel fee: <b>${money(r.fee)}</b>`:`About ${r.miles} round-trip miles. <b>No travel fee.</b>`,r.miles,r.fee);
    else set("We couldn't look up that address, so we'll confirm any travel fee with you.",0,0);
  },700);
}
$("vAddr").addEventListener("input",travelLookup); $("vZip").addEventListener("input",travelLookup);

/* ===== Address suggestions (Google Places through /api/places) =====
   Off until GOOGLE_PLACES_KEY is set in Cloudflare; then the venue name, venue address and the client's own
   address suggest real places as you type, and the venue address has to be one Google knows (or the client
   says to use it as typed). */
var PL={on:false,ok:true,session:"",typed:false,picked:""};
const newSession=()=>{ try{ return crypto.randomUUID(); }catch(e){ return String(Date.now())+Math.random().toString(36).slice(2); } };
async function plCall(body){
  const r=await fetch("/api/places",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(Object.assign({session:PL.session},body))});
  return r.json();
}
function plAttach(input,onPick){
  const wrap=input.parentElement; wrap.classList.add("ac-wrap");
  const list=document.createElement("ul"); list.className="ac hidden"; list.id=input.id+"-ac"; list.setAttribute("role","listbox");
  input.insertAdjacentElement("afterend",list);
  input.setAttribute("role","combobox"); input.setAttribute("aria-autocomplete","list"); input.setAttribute("aria-controls",list.id); input.setAttribute("aria-expanded","false");
  let items=[], cur=-1, timer=0, seq=0;
  const close=()=>{ list.classList.add("hidden"); input.setAttribute("aria-expanded","false"); input.removeAttribute("aria-activedescendant"); cur=-1; };
  const mark=i=>{ cur=i; [...list.children].forEach((li,k)=>li.setAttribute("aria-selected",k===i)); if(i>=0) input.setAttribute("aria-activedescendant",list.id+"-"+i); };
  const pick=async i=>{ const it=items[i]; if(!it) return; close();
    try{ const r=await plCall({action:"place",id:it.id}); PL.session=newSession(); if(r.ok) onPick(r.place,it); }catch(e){ PL.ok=false; } };
  input.addEventListener("input",()=>{
    if(!PL.on) return; clearTimeout(timer); const q=input.value.trim();
    if(q.length<3){ close(); return; }
    timer=setTimeout(async()=>{ const n=++seq; if(!PL.session) PL.session=newSession();
      let r=null; try{ r=await plCall({action:"suggest",q}); }catch(e){}
      if(n!==seq) return;
      if(!r||!r.ok){ if(r&&r.error!=="OFF") PL.ok=false; close(); return; }
      PL.ok=true; items=r.list;
      if(!items.length){ close(); return; }
      list.innerHTML=items.map((it,i)=>`<li role="option" id="${list.id}-${i}" aria-selected="false"><b>${esc(it.main)}</b>${it.sub?`<small>${esc(it.sub)}</small>`:""}</li>`).join("")+`<li class="ac-by" aria-hidden="true">Suggestions from Google</li>`;
      [...list.querySelectorAll("li[role=option]")].forEach((li,i)=>{ li.onmousedown=e=>{ e.preventDefault(); pick(i); }; });
      list.classList.remove("hidden"); input.setAttribute("aria-expanded","true"); cur=-1; },250);
  });
  input.addEventListener("keydown",e=>{
    if(list.classList.contains("hidden")) return;
    if(e.key==="ArrowDown"){ e.preventDefault(); mark(Math.min(items.length-1,cur+1)); }
    else if(e.key==="ArrowUp"){ e.preventDefault(); mark(Math.max(0,cur-1)); }
    else if(e.key==="Enter"&&cur>=0){ e.preventDefault(); pick(cur); }
    else if(e.key==="Escape"){ close(); }
  });
  input.addEventListener("blur",()=>setTimeout(close,150));
}
const plLine=p=>[p.street,p.city,p.state].filter(Boolean).join(", ")||p.formatted.replace(/, USA$/,"");
function plVenue(p,fromName){
  if(p.name && (fromName || !$("vName").value.trim())) $("vName").value=p.name;
  $("vAddr").value=plLine(p); if(p.zip) $("vZip").value=p.zip;
  PL.picked=$("vAddr").value; PL.typed=false; plNote("");
  clearErr($("vAddr")); clearErr($("vName")); if(p.zip) clearErr($("vZip"));
  if(!p.exact) plNote("That place has no street number. If the venue has one, please add it.");
  travelLookup(); refreshLight();
}
function plNote(t){ let n=$("vAddrNote"); if(!n){ n=document.createElement("div"); n.id="vAddrNote"; n.className="help ac-note"; ($("vAddr-ac")||$("vAddr")).insertAdjacentElement("afterend",n); } n.textContent=t; n.classList.toggle("hidden",!t); }
$("vAddr").addEventListener("input",()=>{ if($("vAddr").value.trim()!==PL.picked) PL.typed=false; });
// Venue address must be one Google found, unless lookups are down or the client chooses to keep their own.
function venueAddrProblem(){
  return !!PL && PL.on && PL.ok && !PL.typed && $("vAddr").value.trim() && $("vAddr").value.trim()!==PL.picked;
}
function showAddrProblem(){
  const el=$("vAddr"); setErr(el,"Please choose the venue address from the suggestions so we can confirm it. ");
  const e=$("vAddr-err"), b=document.createElement("button"); b.type="button"; b.className="linkbtn"; b.textContent="Use the address as I typed it";
  b.onclick=()=>{ PL.typed=true; clearErr(el); clearStepErr(); }; e.appendChild(b);
  const w=$("bottomWarn"); w.textContent="Please confirm the venue address."; w.classList.remove("hidden");
  el.scrollIntoView({behavior:SMOOTH,block:"center"}); el.focus({preventScroll:true});
}
if(!S.demo) fetch("/api/config").then(r=>r.ok?r.json():{}).then(c=>{
  if(!c.places) return; PL.on=true;
  $("vAddr").placeholder="Start typing the venue's address"; $("vName").placeholder="e.g. The Langham, Boston (pick it from the list to fill the address)";
  plAttach($("vName"),p=>plVenue(p,true));
  plAttach($("vAddr"),p=>plVenue(p,false));
  plAttach($("street"),p=>{ $("street").value=plLine(p); if(p.zip) $("zip").value=p.zip; });
}).catch(()=>{});

/* ===== Totals ===== */
function lineItems(){
  const items=[];
  if(S.pkg){ const p=CFG.packages.find(p=>p.id===S.pkg); items.push(["Magic Mirror Booth - "+p.name,p.price]); }
  if(S.print){ const x=CFG.prints.find(p=>p.id===S.print); items.push([x.name,x.price]); }
  CFG.times.filter(t=>S.times.has(t.id)).forEach(t=>items.push([t.name,t.price]));
  const off=promoOff(items.reduce((s,i)=>s+i[1],0));
  if(off>0) items.push([S.promo.label,-off]);
  items.push(["Travel",travelFee()]);
  if(S.tip>0) items.push([TIP_LABEL,S.tip]);
  return items;
}
/* ===== Optional tip: preset amounts or Other. Kept in S.tip and added to the total. ===== */
const TIP_LABEL="Tip for your attendants", TIPS=[50,75,100];
const tipVal=v=>{ const n=Math.round(parseFloat(String(v||"").replace(/[^\d.]/g,""))*100)/100; return n>0?Math.min(2000,n):0; };
function tipTiles(box,pick,withNone,onPick){
  const opts=(withNone?[[0,"No tip","$0"]]:[]).concat(TIPS.map(v=>[v,"Tip","$"+v]),[["other","Other","$ …"]]);
  box.innerHTML=opts.map(([v,l,big])=>`<button type="button" data-v="${v}" class="${String(pick)===String(v)?"on":""}" aria-pressed="${String(pick)===String(v)}"><small>${l}</small><span>${big}</span></button>`).join("");
  box.querySelectorAll("button").forEach(btn=>btn.onclick=()=>onPick(btn.dataset.v==="other"?"other":+btn.dataset.v));
}
function drawTip(){
  tipTiles($("tipRow"),S.tipPick,true,v=>{ S.tipPick=v; $("tipOther").classList.toggle("hidden",v!=="other");
    S.tip=v==="other"?tipVal($("tipIn").value):v; drawTip(); refreshLight(); drawPay(); if(v==="other") $("tipIn").focus(); });
}
$("tipIn").addEventListener("input",()=>{ S.tip=tipVal($("tipIn").value); refreshLight(); drawPay(); });
/* ===== Promo code: checked by the back end, which also re-checks it when the booking is made ===== */
// Same rule as the back end: off the package, prints and extra time, never travel.
function promoOff(sub){
  const p=S.promo; if(!p||!(sub>0)) return 0;
  const off=p.type==="percent"?sub*Math.min(100,p.amount)/100:p.amount;
  return Math.round(Math.min(sub,Math.max(0,off))*100)/100;
}
const normCode=v=>String(v||"").trim().toUpperCase().replace(/\s+/g,"");
function promoMsg(text,kind){ const m=$("promoMsg"); m.textContent=text; m.classList.toggle("promo-ok",kind==="ok"); m.classList.toggle("promo-bad",kind==="bad"); }
async function applyPromo(){
  const code=normCode($("coupon").value);
  if(!code){ S.promo=null; promoMsg("Enter a promo code, then press Apply.","bad"); refresh(); return false; }
  if(S.promo&&S.promo.code===code) return true;
  const btn=$("promoBtn"); btn.disabled=true; promoMsg("Checking…");
  try{
    const r=await api(null,{action:"checkPromo",code});
    if(r.ok){ S.promo=r.promo; $("coupon").value=r.promo.code; refresh();
      const sub=lineItems().filter(i=>i[1]<0).reduce((s,i)=>s-i[1],0);
      promoMsg(`${r.promo.code} applied: ${r.promo.type==="percent"?r.promo.amount+"% off":money(r.promo.amount)+" off"} your package and extras${S.pkg?` (you save ${money(sub)})`:""}.`,"ok"); return true; }
    S.promo=null; refresh(); promoMsg(r.error==="TOO_MANY"?TOO_MANY:(r.error||"That promo code isn't valid."),"bad"); return false;
  }catch(e){ promoMsg("We couldn't check that code. Please try again.","bad"); return false; }
  finally{ btn.disabled=false; }
}
$("promoBtn").onclick=applyPromo;
$("coupon").addEventListener("keydown",e=>{ if(e.key==="Enter"){ e.preventDefault(); applyPromo(); } });
$("coupon").addEventListener("input",()=>{ if(S.promo&&normCode($("coupon").value)!==S.promo.code){ S.promo=null; promoMsg("Press Apply to use this code."); refresh(); } });
const total=()=>lineItems().reduce((s,i)=>s+i[1],0);
function drawPay(){
  const t=total(), dep=Math.min(CFG.deposit,t);
  const opts=[["later","Pay later","Pay from your booking page any time"],["deposit",money(dep),"Deposit now, holds your date"],["full",money(t),"Pay in full now"]];
  $("pay").innerHTML=opts.map(([v,big,l])=>`<label class="${S.payOpt===v?"on":""}"><input type="radio" name="pay" value="${v}" ${S.payOpt===v?"checked":""}><span>${big}</span><small>${l}</small></label>`).join("");
  $("pay").querySelectorAll("input").forEach(r=>r.onchange=()=>{ S.payOpt=r.value; drawPay(); });
}
const STEP_REQ={1:["pkg"],2:["print"],3:[...document.querySelectorAll("#v-book [data-req]")].map(e=>e.id),4:["terms"]};
function missing(step){
  const m=[], steps=step?[step]:[1,2,3,4];
  steps.forEach(n=>STEP_REQ[n].forEach(id=>{
    if(id==="pkg"){ if(!S.pkg) m.push(id); } else if(id==="print"){ if(!S.print) m.push(id); }
    else if(id==="terms"){ if(!$("terms").checked) m.push(id); }
    else if(!$(id).value.trim() || (id==="email" && !/^\S+@\S+\.\S+$/.test($(id).value.trim()))) m.push(id); }));
  return m;
}
const shortName=n=>String(n).replace(/^(Magic Mirror|Mirror Me) Booth - /,"").replace(" Print-out"," print").replace(/^Additional Time \((.+?)\)$/,(m,t)=>"Extra time, "+t.replace("2 hour","2 hours")).replace(/^Travel$/,"Travel fee");
function refresh(){ drawPkgs(); drawExtras(); drawTip(); drawPay(); refreshLight(); }
// cheap update while typing: totals and checks only, no card redraw
function refreshLight(){
  document.querySelectorAll("#v-book [data-req]").forEach(el=>{ if(el.value.trim() && !(el.id==="vAddr" && venueAddrProblem())) clearErr(el); });
  if($("terms").checked) clearErr($("terms"));
  const items=lineItems().filter(i=>i[0]!=="Travel"||i[1]>0), t=total();
  $("sumBody").innerHTML = S.pkg||items.length ? items.map(([n,p])=>`<tr${p<0?' class="off"':""}><td>${esc(shortName(n))}</td><td>${p<0?"−"+money(-p):money(p)}</td></tr>`).join("") : '<tr><td class="empty">Pick a package to start.</td><td></td></tr>';
  $("stickyTotal").textContent=$("barTotal").textContent=money(t);
  $("sumDep").textContent = t>0 ? `A ${money(Math.min(CFG.deposit,t))} deposit holds your date.` : "";
  if(S.step===4) drawReview();
}
document.querySelectorAll("#v-book [data-req], #v-book #terms").forEach(el=>el.addEventListener(el.type==="checkbox"?"change":"input",refreshLight));
function setErr(el,msg){ el.setAttribute("aria-invalid","true"); let e=$(el.id+"-err"); if(!e){ e=document.createElement("div"); e.id=el.id+"-err"; e.className="field-err"; (el.type==="checkbox"?el.parentElement:el).insertAdjacentElement("afterend",e); el.setAttribute("aria-describedby",e.id); } e.textContent=msg; }
function clearErr(el){ el.removeAttribute("aria-invalid"); const e=$(el.id+"-err"); if(e) e.remove(); }
function clearStepErr(){ $("bottomWarn").classList.add("hidden"); }
$("flyer").onchange=e=>{ const f=e.target.files[0]; if(f && f.size>2*1024*1024){ e.target.value=""; $("bottomWarn").textContent="That file is over 2 MB. Please email it to us instead."; $("bottomWarn").classList.remove("hidden"); } };

/* ===== Steps ===== */
S.step=1;
function goStep(n,quiet){
  S.step=n;
  document.querySelectorAll("#v-book .step").forEach(el=>el.classList.toggle("hidden",+el.dataset.step!==n));
  document.querySelectorAll("#stepper li").forEach(li=>{ const k=+li.dataset.step, b=li.querySelector("button");
    li.classList.toggle("cur",k===n); li.classList.toggle("done",k<n);
    if(k===n) b.setAttribute("aria-current","step"); else b.removeAttribute("aria-current");
    b.disabled=!(k<n); });
  $("backBtn").hidden = n===1;
  $("nextStepBtn").textContent = $("barNext").textContent = n===4 ? "Book now" : "Continue";
  $("nextStepBtn").classList.toggle("hidden",n===4);
  clearStepErr();
  if(n===4){ drawReview(); if(API_URL) mmTS.render($("tsBook")); }
  if(!quiet){ $("v-book").scrollIntoView({behavior:SMOOTH,block:"start"}); const h=document.querySelector(`#v-book .step[data-step="${n}"] .step-title`); if(h) h.focus({preventScroll:true}); }
}
function showMissing(m){
  S.tried=true;
  m.forEach(id=>{ const el=$(id); if(el && id!=="pkg" && id!=="print") setErr(el, id==="terms" ? "Please accept the terms to book." : id==="email"&&el.value.trim() ? "Please enter a valid email address." : "This field is required."); });
  if(m.includes("print")) $("printErr").classList.remove("hidden");
  const w=$("bottomWarn");
  w.textContent = m[0]==="pkg" ? "Please choose a package to continue." : m[0]==="print" ? "Please choose a print design to continue." : `Please complete the ${m.length} highlighted field${m.length>1?"s":""}.`;
  w.classList.remove("hidden");
  const first = m[0]==="pkg" ? document.querySelector("#pkgs .pkg") : m[0]==="print" ? document.querySelector("#printRow .opt") : $(m[0]);
  if(first){ first.scrollIntoView({behavior:SMOOTH,block:"center"}); first.focus({preventScroll:true}); }
}
function nextStep(){
  if(S.step===4){ $("bookBtn").click(); return; }
  const m=missing(S.step); if(m.length){ showMissing(m); return; }
  if(S.step===3 && venueAddrProblem()){ showAddrProblem(); return; }
  goStep(S.step+1);
}
$("nextStepBtn").onclick=$("barNext").onclick=nextStep;
$("backBtn").onclick=()=>goStep(Math.max(1,S.step-1));
document.querySelectorAll("#stepper li").forEach(li=>li.querySelector("button").onclick=()=>{ const k=+li.dataset.step; if(k<S.step) goStep(k); });
function drawReview(){
  const kv=(k,v)=>v?`<div class="kv"><b>${k}</b><span>${esc(v)}</span></div>`:"";
  const pk=CFG.packages.find(p=>p.id===S.pkg), pr=CFG.prints.find(p=>p.id===S.print);
  const time=$("tStart").value+($("tEnd").value?" – "+$("tEnd").value:"");
  $("review").innerHTML=`<h3 class="kicker">Your booking <button type="button" class="linkbtn" data-go="3">Edit</button></h3>`
    +kv("Date",LONGDATE.format(S.date))+kv("Time",time)+kv("Event",$("evName").value)+kv("Venue",[$("vName").value,$("vAddr").value,$("vZip").value].filter(Boolean).join(", "))
    +kv("Package",pk&&`${pk.name}, ${pk.hours} hours`)+kv("Print design",pr&&pr.name.replace(" Print-out",""))
    +kv("Name",`${$("fn").value} ${$("ln").value}`.trim())+kv("Email",$("email").value)+kv("Mobile",$("phone").value);
  $("review").querySelector("[data-go]").onclick=()=>goStep(3);
}

$("bookBtn").onclick=async()=>{
  const m=missing();
  if(m.length){
    const st=[1,2,3,4].find(n=>missing(n).length);
    if(st!==S.step) goStep(st,true);
    showMissing(missing(st)); return;
  }
  // a typed code that wasn't applied yet: apply it first, and stop if it isn't valid
  if(normCode($("coupon").value)&&!S.promo&&API_URL){ if(!(await applyPromo())){ $("coupon").scrollIntoView({behavior:SMOOTH,block:"center"}); $("coupon").focus({preventScroll:true}); return; } }
  const id = (memBookings.reduce((mx,b)=>Math.max(mx,b.id),150))+1;
  const toMin=s=>{ const [t,ap]=s.split(" "); let [h,mm]=t.split(":").map(Number); if(ap==="pm"&&h!==12)h+=12; if(ap==="am"&&h===12)h=0; return h*60+mm; };
  const fromMin=n=>{ n=(n+1440)%1440; const h=Math.floor(n/60),mm=n%60; return `${((h+11)%12)+1}:${String(mm).padStart(2,"0")} ${h<12?"am":"pm"}`; };
  const st=$("tStart").value, en=$("tEnd").value;
  const b={ id, date:fmtDate(S.date), eventType:S.eventType, status:"Unconfirmed",
    start:st, end:en, arrive:fromMin(toMin(st)-60), depart:en?fromMin(toMin(en)+30):"",
    evName:$("evName").value, vName:$("vName").value, vAddr:$("vAddr").value, vZip:$("vZip").value,
    fn:$("fn").value, ln:$("ln").value, email:$("email").value, phone:$("phone").value,
    items:lineItems().filter(i=>i[0]!=="Travel"||i[1]>0), total:total(), paid:0, payOpt:S.payOpt };
  if(API_URL){
    const btn=$("bookBtn"); btn.disabled=true; btn.textContent="Booking…"; $("barNext").disabled=true;
    const payload={ action:"book", date:b.date, eventType:b.eventType, pkg:S.pkg, print:S.print, times:[...S.times],
      email:b.email, phone:b.phone, evName:b.evName, start:b.start, end:b.end,
      arrive:b.arrive, depart:b.depart, vName:b.vName, vAddr:b.vAddr, vZip:b.vZip, fn:b.fn, ln:b.ln,
      street:$("street").value, zip:$("zip").value, coupon:S.promo?S.promo.code:"", ref:$("ref").value,
      payOpt:S.payOpt, tip:S.tip, terms:$("terms").checked };
    try{
      payload.ts=await mmTS.token($("tsBook"));
      const r=await api(null,payload);
      mmTS.reset($("tsBook"));
      if(r.ok){ takenDates.add(b.date); openWithBooking(r.booking,true);
        if(S.payOpt!=="later"){ const amt=S.payOpt==="full"?r.booking.total:Math.min(CFG.deposit,r.booking.total); startPay(amt,$("payBtn")); } }
      else{
        const w=$("bottomWarn");
        if(r.error==="PROMO"){ S.promo=null; refresh(); promoMsg(r.message||"That promo code can't be used.","bad"); }
        w.textContent = r.error==="PROMO" ? (r.message||"That promo code can't be used.")+" Remove it or try another code." : r.error==="DATE_TAKEN" ? "Sorry, that date was just booked. Please choose another date." : r.error==="TOO_MANY" ? TOO_MANY : r.error==="BOT_CHECK" ? BOT : "Something went wrong: "+r.error;
        w.classList.remove("hidden");
      }
    }catch(e){
      $("bottomWarn").textContent="We couldn't reach the booking system. Please try again or email inquiries@magicmirrorrentalservices.com.";
      $("bottomWarn").classList.remove("hidden");
    }
    btn.disabled=false; btn.textContent="Book now"; $("barNext").disabled=false;
    return;
  }
  memBookings.push(b); store.set(memBookings);
  renderPortal(b,true);
};

/* ===== Portal ===== */
// Booking dates arrive as 06/14/2027 (sheet) or 2027-06-14; read both as local dates so the day never shifts.
function parseDay(v){ const t=String(v||"").trim(); let m;
  if((m=t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/))) return new Date(+m[3],+m[1]-1,+m[2]);
  if((m=t.match(/^(\d{4})-(\d{2})-(\d{2})/))) return new Date(+m[1],+m[2]-1,+m[3]);
  const d=new Date(t); return isNaN(d)?null:d; }
const NICEDATE=new Intl.DateTimeFormat("en-US",{weekday:"short",month:"long",day:"numeric",year:"numeric"});
const niceDate=v=>{ const d=parseDay(v); return d?NICEDATE.format(d):String(v||""); };
const kvRows=rows=>rows.filter(([,v])=>v!=null&&String(v).trim()!=="").map(([k,v,c])=>`<div class="kv${c?" "+c:""}"><b>${k}</b><span>${esc(v)}</span></div>`).join("");
function renderPortal(b,isNew){
  $("thanks").classList.toggle("hidden",!isNew);
  const time=b.start+(b.end?" – "+b.end:"");
  $("pOrder").innerHTML=kvRows([["Date",niceDate(b.date)],["Event time",time],["We arrive",b.arrive],["We leave",b.depart],["Event",b.evName],["Venue",b.vName],["Address",[b.vAddr,b.vZip].filter(Boolean).join(" ")]]);
  $("pYou").innerHTML=kvRows([["Name",`${b.fn||""} ${b.ln||""}`.trim()],["Email",b.email],["Mobile",b.phone],["Booking ID",b.id]]);
  $("pLines").innerHTML=b.items.map(([n,p])=>`<tr${p<0?' class="off"':""}><td>${esc(shortName(n))}</td><td>${p<0?"−"+money(-p):money(p)}</td></tr>`).join("");
  const due=Math.max(0,b.total-b.paid);
  $("pTotals").innerHTML=kvRows([["Total",money(b.total)],["Paid",money(b.paid)],["Balance due",money(due),"big"]]);
  const tiles=[["Deposit",Math.min(CFG.deposit,due)],["Half",due/2],["Full balance",due]].filter((t,i)=>i===2||b.paid<CFG.deposit||i===1);
  const def=b.paid<Math.min(CFG.deposit,b.total)?0:tiles.length-1;
  $("payTiles").innerHTML=tiles.map(([l,v],i)=>`<button type="button" class="paytile${i===def?" on":""}" data-v="${v}" aria-pressed="${i===def}"><small>${l}</small><span>${money(v)}</span></button>`).join("");
  $("payAmt").value=(+tiles[def][1]).toFixed(2);
  $("payTiles").querySelectorAll(".paytile").forEach(t=>t.onclick=()=>{ $("payTiles").querySelectorAll(".paytile").forEach(x=>{ x.classList.remove("on"); x.setAttribute("aria-pressed","false"); }); t.classList.add("on"); t.setAttribute("aria-pressed","true"); $("payAmt").value=(+t.dataset.v).toFixed(2); });
  $("payNote").textContent="";
  $("payBtn").onclick=()=>startPay($("payAmt").value,$("payBtn"));
  $("payBtn").disabled=!(due>0.005); $("payCard").classList.toggle("paid",!(due>0.005));
  if(!(due>0.005)) $("payNote").textContent="Your booking is paid in full. Thank you!";
  drawTipCard(b,due);
  const ok=/^(booked|confirmed|paid)/i.test(b.status||"");
  $("phead").innerHTML=`<div><h2>${esc(b.evName||"Your event")}</h2><p>${esc(niceDate(b.date))}${b.start?" · "+esc(time):""}${b.vName?" · "+esc(b.vName):""}</p></div><span class="pill${ok?" ok":""}">${esc(b.status||"")}</span>`;
  S.cur=b; S.tab="bookings";
  renderTabs(); selectTab("bookings"); show("portal");
}

/* ===== Portal: optional tip card. Takes the payment card's place once the booking is paid in full. ===== */
function drawTipCard(b,due){
  const card=$("tipCard"), done=!(due>0.005), tip=+b.tip||0;
  card.classList.toggle("hidden",b.status==="Cancelled"); card.classList.toggle("wide",!done); $("payCard").classList.toggle("hidden",done);
  const past=(parseDay(b.date)||new Date(8.64e15))<new Date(new Date().toDateString());
  $("tipLead").innerHTML= tip>0&&done ? `<b>Thank you for your ${money(tip)} tip!</b> You're welcome to add more any time.`
    : tip>0 ? `<b>Your ${money(tip)} tip is included in your balance.</b> Thank you!`
    : done&&past ? `<b>Your booking is paid in full.</b> If our attendants made your night, you can leave them an optional tip.`
    : `Want to thank your attendants? You can leave an optional tip now or after your event.`;
  S.ptip=S.ptip||75;
  const pick=v=>{ S.ptip=v; tipTiles($("pTipRow"),v,false,pick); if(v!=="other"){ $("pTipAmt").value=(+v).toFixed(2); } else { $("pTipAmt").value=""; $("pTipAmt").focus(); } label(); };
  const label=()=>{ const v=tipVal($("pTipAmt").value); $("tipBtn").textContent=v?`Leave a ${money(v).replace(".00","")} tip`:"Leave a tip"; };
  tipTiles($("pTipRow"),S.ptip,false,pick); if(S.ptip!=="other") $("pTipAmt").value=(+S.ptip).toFixed(2); label();
  $("pTipAmt").oninput=()=>{ const v=tipVal($("pTipAmt").value); const m=TIPS.includes(v)?v:"other"; if(m!==S.ptip){ S.ptip=m; tipTiles($("pTipRow"),m,false,pick); } label(); };
  $("tipNote").textContent="";
  $("tipBtn").onclick=()=>startTip($("pTipAmt").value,$("tipBtn"));
}

/* ===== Portal: to-do list + simple tabs ===== */
const TABS=[["bookings","Overview"],["contract","Contract"],["template","Print design"],["details","Event details"],["invoice","Invoice"],["messages","Messages"]];
const live=()=>!!API_URL && S.cur && (S.cur.key||S.cur.ln) && S.cur.status!=="Cancelled";
function todos(){
  const b=S.cur, due=Math.max(0,b.total-b.paid), depOk=b.paid>=Math.min(CFG.deposit,b.total)-0.005;
  return [
    ["pay", depOk?(due>0.005?"Deposit paid":"Paid in full"):"Pay your deposit", depOk?(due>0.005?`${money(due)} left, due 14 days before`:"Thank you!"):`${money(Math.min(CFG.deposit,due))} holds your date`, depOk, depOk?(due>0.005?"Pay balance":"View"):"Pay deposit"],
    ["contract", "Sign your contract", b.signedAt?"Signed":"Takes about 2 minutes", !!b.signedAt, b.signedAt?"View":"Sign"],
    ["template", "Choose your print design", b.template?String(b.template):"Pick from our designs", !!b.template, b.template?"Change":"Choose"],
    ["details", "Confirm event details", b.detailsAt?"Confirmed":"Who to contact on the day", !!b.detailsAt, b.detailsAt?"Edit":"Confirm"]
  ];
}
function renderTabs(){
  const cur=S.tab||"bookings";
  $("tabs").innerHTML=TABS.map(([id,label])=>{
    const cnt=id==="messages"&&S.msgCount?`<span class="cnt" aria-hidden="true">${S.msgCount}</span>`:"";
    return `<button type="button" role="tab" class="tab" id="tab-${id}" data-tab="${id}" aria-controls="pane-${id}" aria-selected="${id===cur}" tabindex="${id===cur?0:-1}" aria-label="${label}${cnt?", "+S.msgCount+" messages":""}">${label}${cnt}</button>`;
  }).join("");
  $("tabs").querySelectorAll(".tab").forEach(t=>t.onclick=()=>selectTab(t.dataset.tab));
  $("tabs").onkeydown=e=>{ const ids=TABS.map(t=>t[0]); let k=ids.indexOf(S.tab);
    if(e.key==="ArrowRight") k=(k+1)%ids.length; else if(e.key==="ArrowLeft") k=(k-1+ids.length)%ids.length; else return;
    e.preventDefault(); selectTab(ids[k]); $("tab-"+ids[k]).focus(); };
  if(S.cur.status==="Cancelled"){ $("todo").classList.add("hidden"); return; }
  const list=todos(), done=list.filter(t=>t[3]).length;
  $("todo").classList.remove("hidden");
  $("todo").innerHTML=`<div class="todo-head"><h3>${done===list.length?"You're all set":"Your to-do list"}</h3><span>${done} of ${list.length} done</span></div>
    <div class="todo-bar" aria-hidden="true"><i style="width:${done/list.length*100}%"></i></div>
    <ol>${list.map(([id,t,sub,ok,btn],i)=>`<li class="${ok?"done":""}"><span class="ti"><span class="dot" aria-hidden="true">${ok?"✓":i+1}</span>${esc(t)}<span class="visually-hidden">${ok?", done":", to do"}</span></span><small>${esc(sub)}</small><button type="button" class="btn" data-todo="${id}">${btn}</button></li>`).join("")}</ol>`;
  $("todo").querySelectorAll("[data-todo]").forEach(bt=>bt.onclick=()=>{
    const id=bt.dataset.todo;
    if(id==="pay"){ selectTab("bookings"); $("payCard").scrollIntoView({behavior:SMOOTH,block:"center"}); $("payBtn").focus({preventScroll:true}); return; }
    selectTab(id); $("tabs").scrollIntoView({behavior:SMOOTH,block:"start"}); });
}
function selectTab(id){
  S.tab=id;
  TABS.forEach(([t])=>{ $("pane-"+t).classList.toggle("hidden",t!==id); const b=$("tab-"+t); if(b){ b.setAttribute("aria-selected",t===id); b.tabIndex=t===id?0:-1; } });
  if(id==="invoice") drawInvoice();
  if(id==="contract") openContract();
  if(id==="template") drawTemplates();
  if(id==="messages") loadMessages();
  if(id==="details") fillDetails();
}
const needLive=(el)=>{ if(live()) return true; $(el).innerHTML='<p class="intro">This is available once your booking is saved online. Please email inquiries@magicmirrorrentalservices.com.</p>'; return false; };

/* Invoice: same layout and numbers as the PDF invoice the back end emails (invoiceModel_ in Code.gs). */
function drawInvoice(){
  const b=S.cur, total=+b.total||0, paid=+b.paid||0, due=Math.round((total-paid)*100)/100;
  const ev=parseDay(b.date), dueBy=ev?new Date(ev):null; if(dueBy) dueBy.setDate(dueBy.getDate()-14);
  const made=parseDay(b.created)||new Date(), late=dueBy&&dueBy<=made;
  const SHORT=new Intl.DateTimeFormat("en-US",{month:"long",day:"numeric",year:"numeric"});
  const fee=Math.min(CFG.deposit,total), rest=Math.round((total-fee)*100)/100;
  const sched=[["Reservation fee (non-refundable)","Due now to reserve your date",fee,paid>=fee-0.005]];
  if(rest>0.005) sched.push(["Remaining balance",late?"Due now (your event is 14 days away or less)":dueBy?"Due by "+SHORT.format(dueBy):"Due 14 days before your event",rest,paid>=total-0.005]);
  const state=due<=0.005?"Paid in full":paid>0.005?"Partly paid":"Payment due";
  const time=[b.start,b.end].filter(Boolean).join(" – ");
  const pays=(b.payments||[]);
  const card=(h,body)=>`<div><h4>${h}</h4>${body}</div>`;
  $("invoiceDoc").innerHTML=`<div class="inv-band"><img src="/images/brand/logo.webp" alt="Magic Mirror Rental Services" width="96" height="59"><span class="inv-chip">Invoice #${esc(b.id)}</span></div>
    <div class="inv-body">
    <div class="inv-title"><h3>Invoice</h3><p>Issued <b>${esc(SHORT.format(made))}</b><br>Status <b>${state}</b></p></div>
    <div class="inv-cards">
      ${card("From","<b>Magic Mirror Rental Services</b><br>Greater Boston, MA<br>magicmirrorrentalservices.com")}
      ${card("Bill to",`<b>${esc(b.fn)} ${esc(b.ln)}</b>${b.email?"<br>"+esc(b.email):""}${b.phone?"<br>"+esc(b.phone):""}${b.street?"<br>"+esc(b.street)+" "+esc(b.zip||""):""}`)}
      ${card("Event",`<b>${esc(b.evName)}</b><br>${esc(ev?LONGDATE.format(ev):b.date)}${time?"<br>"+esc(time):""}${b.vName?"<br>"+esc(b.vName):""}${b.vAddr?"<br>"+esc(b.vAddr)+" "+esc(b.vZip||""):""}`)}
    </div>
    <table class="inv-tbl"><thead><tr><th>Description</th><th>Amount</th></tr></thead><tbody>${b.items.map(([n,p])=>`<tr${p<0?' class="off"':""}><td>${esc(n)}</td><td>${money(p)}</td></tr>`).join("")}</tbody></table>
    <div class="inv-split">
      <table class="inv-tbl inv-sched"><thead><tr><th>Payment schedule</th><th></th></tr></thead><tbody>${sched.map(([l,d,a,ok])=>`<tr><td><b>${l}</b><span>${esc(d)}</span></td><td>${money(a)}<span class="flag${ok?" ok":""}">${ok?"Paid":"Open"}</span></td></tr>`).join("")}${pays.map(x=>`<tr class="rcv"><td>${x.tip?"Tip received":"Received"} ${esc(SHORT.format(parseDay(x.date)||new Date()))} · ${esc(x.method)}</td><td>${money(x.amount)}</td></tr>`).join("")}</tbody></table>
      <div><table class="inv-tbl"><thead><tr><th>Summary</th><th></th></tr></thead><tbody><tr><td><b>Total</b></td><td><b>${money(total)}</b></td></tr><tr><td>Paid to date</td><td>${money(paid)}</td></tr></tbody></table>
        <div class="inv-due"><b>Balance due</b><span>${money(Math.max(0,due))}</span></div></div>
    </div>
    <p class="inv-note"><b>How to pay.</b> Pay securely by card from the Overview tab of this page. The ${money(CFG.deposit)} reservation fee is non-refundable and holds your date. Questions? Email inquiries@magicmirrorrentalservices.com.</p>
    </div>`;
}
$("pdfInvoice").onclick=async()=>{
  const btn=$("pdfInvoice"), msg=$("invoiceMsg"); msg.textContent=""; msg.classList.remove("err");
  if(!live()){ msg.textContent="The PDF is available once your booking is saved online. You can still print this page."; return; }
  btn.disabled=true; const was=btn.textContent; btn.textContent="Preparing PDF…";
  try{
    const r=await api(null,{action:"invoice",...auth()});
    if(!r.ok) throw new Error(r.error==="TOO_MANY"?TOO_MANY:"We couldn't make the PDF just now. Please try again.");
    const bin=atob(r.pdf), bytes=new Uint8Array(bin.length); for(let i=0;i<bin.length;i++) bytes[i]=bin.charCodeAt(i);
    const url=URL.createObjectURL(new Blob([bytes],{type:"application/pdf"})), a=document.createElement("a");
    a.href=url; a.download=r.name||("Invoice "+S.cur.id+".pdf"); document.body.appendChild(a); a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  }catch(e){ msg.textContent=e.message; msg.classList.add("err"); }
  finally{ btn.disabled=false; btn.textContent=was; }
};
$("printInvoice").onclick=()=>window.print();

/* New wedding, birthday, holiday, graduation, baby shower and corporate collections (print-designs/): real artwork for each photo count, files <f>-<n>.webp.
   [file prefix, name, shape, occasions, size, windows [x0,y0,x1,y1] per photo count, window corners: 1 = cut, "r" = rounded] */
const SETS=[
  ["wedding-ivory-script","Ivory Script","l","wedding",[1800, 1200],{1:[[310,72,1490,858]],2:[[90,90,875,613],[925,90,1710,613]],3:[[145,75,1145,742],[1189,75,1656,386],[1189,431,1656,742]]}],
  ["wedding-champagne-toast","Champagne Toast","l","wedding",[1800, 1200],{1:[[310,72,1490,858]],2:[[90,90,875,613],[925,90,1710,613]],3:[[145,75,1145,742],[1189,75,1656,386],[1189,431,1656,742]]}],
  ["wedding-navy-and-gold","Navy & Gold","l","wedding",[1800, 1200],{1:[[310,72,1490,858]],2:[[90,90,875,613],[925,90,1710,613]],3:[[145,75,1145,742],[1189,75,1656,386],[1189,431,1656,742]]}],
  ["wedding-sage-garden","Sage Garden","l","wedding",[1800, 1200],{1:[[615,160,1740,1040]],2:[[950,60,1740,575],[950,625,1740,1140]],3:[[930,55,1745,575],[55,625,870,1145],[930,625,1745,1145]]}],
  ["wedding-black-tie","Black Tie","l","wedding",[1800, 1200],{1:[[615,160,1740,1040]],2:[[950,60,1740,575],[950,625,1740,1140]],3:[[930,55,1745,575],[55,625,870,1145],[930,625,1745,1145]]}],
  ["wedding-blush-linen","Blush Linen","l","wedding",[1800, 1200],{1:[[615,160,1740,1040]],2:[[950,60,1740,575],[950,625,1740,1140]],3:[[930,55,1745,575],[55,625,870,1145],[930,625,1745,1145]]}],
  ["wedding-modern-serif","Modern Serif","p","wedding",[1200, 1800],{1:[[110,110,1090,845]],2:[[110,110,1090,720],[110,770,1090,1380]],3:[[110,110,1090,510],[110,555,1090,955],[110,1000,1090,1400]]}],
  ["wedding-monogram-crest","Monogram Crest","p","wedding",[1200, 1800],{1:[[110,110,1090,845]],2:[[110,110,1090,720],[110,770,1090,1380]],3:[[110,110,1090,510],[110,555,1090,955],[110,1000,1090,1400]]}],
  ["wedding-gilded-frame","Gilded Frame","p","wedding",[1200, 1800],{1:[[100,640,1100,1390]],2:[[100,430,1100,1045],[100,1095,1100,1710]],3:[[100,400,1100,810],[100,860,1100,1270],[100,1320,1100,1730]]},1],
  ["wedding-emerald-frame","Emerald Frame","p","wedding",[1200, 1800],{1:[[100,640,1100,1390]],2:[[100,430,1100,1045],[100,1095,1100,1710]],3:[[100,400,1100,810],[100,860,1100,1270],[100,1320,1100,1730]]},1],
  ["birthday-confetti-pop","Confetti Pop","l","birthday",[1800, 1200],{1:[[310,72,1490,858]],2:[[90,90,875,613],[925,90,1710,613]],3:[[145,75,1145,742],[1189,75,1656,386],[1189,431,1656,742]]}],
  ["birthday-party-streamers","Party Streamers","l","birthday",[1800, 1200],{1:[[310,72,1490,858]],2:[[90,90,875,613],[925,90,1710,613]],3:[[145,75,1145,742],[1189,75,1656,386],[1189,431,1656,742]]}],
  ["birthday-midnight-sparkle","Midnight Sparkle","l","birthday",[1800, 1200],{1:[[310,72,1490,858]],2:[[90,90,875,613],[925,90,1710,613]],3:[[145,75,1145,742],[1189,75,1656,386],[1189,431,1656,742]]}],
  ["birthday-echo","Echo","l","birthday",[1800, 1200],{1:[[615,160,1740,1040]],2:[[950,60,1740,575],[950,625,1740,1140]],3:[[930,55,1745,575],[55,625,870,1145],[930,625,1745,1145]]}],
  ["birthday-retro-sunset","Retro Sunset","l","birthday",[1800, 1200],{1:[[615,160,1740,1040]],2:[[950,60,1740,575],[950,625,1740,1140]],3:[[930,55,1745,575],[55,625,870,1145],[930,625,1745,1145]]}],
  ["birthday-marquee-lights","Marquee Lights","l","birthday",[1800, 1200],{1:[[615,160,1740,1040]],2:[[950,60,1740,575],[950,625,1740,1140]],3:[[930,55,1745,575],[55,625,870,1145],[930,625,1745,1145]]}],
  ["birthday-sprinkles","Sprinkles","p","birthday",[1200, 1800],{1:[[110,110,1090,845]],2:[[110,110,1090,720],[110,770,1090,1380]],3:[[110,110,1090,510],[110,555,1090,955],[110,1000,1090,1400]]}],
  ["birthday-terrazzo","Terrazzo","p","birthday",[1200, 1800],{1:[[110,110,1090,845]],2:[[110,110,1090,720],[110,770,1090,1380]],3:[[110,110,1090,510],[110,555,1090,955],[110,1000,1090,1400]]}],
  ["birthday-party-ticket","Party Ticket","p","birthday",[1200, 1800],{1:[[110,660,1090,1395]],2:[[110,460,1090,1060],[110,1100,1090,1700]],3:[[110,430,1090,830],[110,870,1090,1270],[110,1310,1090,1710]]},"r"],
  ["birthday-bunting-party","Bunting Party","p","birthday",[1200, 1800],{1:[[110,660,1090,1395]],2:[[110,460,1090,1060],[110,1100,1090,1700]],3:[[110,430,1090,830],[110,870,1090,1270],[110,1310,1090,1710]]},"r"],
  ["holiday-papercut-pines","Papercut Pines","l","holiday",[1800, 1200],{1:[[310,72,1490,858]],2:[[90,90,875,613],[925,90,1710,613]],3:[[145,75,1145,742],[1189,75,1656,386],[1189,431,1656,742]]}],
  ["holiday-fireworks","Fireworks","l","holiday",[1800, 1200],{1:[[310,72,1490,858]],2:[[90,90,875,613],[925,90,1710,613]],3:[[145,75,1145,742],[1189,75,1656,386],[1189,431,1656,742]]}],
  ["holiday-evergreen-wreath","Evergreen Wreath","l","holiday",[1800, 1200],{1:[[615,160,1740,1040]],2:[[950,60,1740,575],[950,625,1740,1140]],3:[[930,55,1745,575],[55,625,870,1145],[930,625,1745,1145]]}],
  ["holiday-midnight-clock","Midnight Clock","l","holiday",[1800, 1200],{1:[[615,160,1740,1040]],2:[[950,60,1740,575],[950,625,1740,1140]],3:[[930,55,1745,575],[55,625,870,1145],[930,625,1745,1145]]}],
  ["holiday-harvest-moon","Harvest Moon","l","holiday",[1800, 1200],{1:[[615,160,1740,1040]],2:[[950,60,1740,575],[950,625,1740,1140]],3:[[930,55,1745,575],[55,625,870,1145],[930,625,1745,1145]]}],
  ["holiday-nordic-knit","Nordic Knit","p","holiday",[1200, 1800],{1:[[110,110,1090,845]],2:[[110,110,1090,720],[110,770,1090,1380]],3:[[110,110,1090,510],[110,555,1090,955],[110,1000,1090,1400]]}],
  ["holiday-candy-stripe","Candy Stripe","p","holiday",[1200, 1800],{1:[[110,110,1090,845]],2:[[110,110,1090,720],[110,770,1090,1380]],3:[[110,110,1090,510],[110,555,1090,955],[110,1000,1090,1400]]}],
  ["holiday-frost","Frost","p","holiday",[1200, 1800],{1:[[110,110,1090,845]],2:[[110,110,1090,720],[110,770,1090,1380]],3:[[110,110,1090,510],[110,555,1090,955],[110,1000,1090,1400]]}],
  ["holiday-gift-tag","Gift Tag","p","holiday",[1200, 1800],{1:[[110,660,1090,1395]],2:[[110,470,1090,1070],[110,1110,1090,1710]],3:[[110,440,1090,840],[110,880,1090,1280],[110,1320,1090,1720]]},"r"],
  ["holiday-apothecary","Apothecary","p","holiday",[1200, 1800],{1:[[110,660,1090,1395]],2:[[110,470,1090,1070],[110,1110,1090,1710]],3:[[110,440,1090,840],[110,880,1090,1280],[110,1320,1090,1720]]},"r"],
  ["graduation-diploma","Diploma","l","graduation",[1800, 1200],{1:[[310,72,1490,858]],2:[[90,90,875,613],[925,90,1710,613]],3:[[145,75,1145,742],[1189,75,1656,386],[1189,431,1656,742]]}],
  ["graduation-chalk-notes","Chalk Notes","l","graduation",[1800, 1200],{1:[[310,72,1490,858]],2:[[90,90,875,613],[925,90,1710,613]],3:[[145,75,1145,742],[1189,75,1656,386],[1189,431,1656,742]]}],
  ["graduation-felt-pennant","Felt Pennant","l","graduation",[1800, 1200],{1:[[310,72,1490,858]],2:[[90,90,875,613],[925,90,1710,613]],3:[[145,75,1145,742],[1189,75,1656,386],[1189,431,1656,742]]}],
  ["graduation-gold-tassel","Gold Tassel","l","graduation",[1800, 1200],{1:[[615,160,1740,1040]],2:[[950,60,1740,575],[950,625,1740,1140]],3:[[930,55,1745,575],[55,625,870,1145],[930,625,1745,1145]]}],
  ["graduation-graduate-stack","Graduate Stack","l","graduation",[1800, 1200],{1:[[615,160,1740,1040]],2:[[950,60,1740,575],[950,625,1740,1140]],3:[[930,55,1745,575],[55,625,870,1145],[930,625,1745,1145]]}],
  ["graduation-embossed-seal","Embossed Seal","l","graduation",[1800, 1200],{1:[[615,160,1740,1040]],2:[[950,60,1740,575],[950,625,1740,1140]],3:[[930,55,1745,575],[55,625,870,1145],[930,625,1745,1145]]}],
  ["graduation-varsity-letter","Varsity Letter","p","graduation",[1200, 1800],{1:[[110,110,1090,845]],2:[[110,110,1090,720],[110,770,1090,1380]],3:[[110,110,1090,510],[110,555,1090,955],[110,1000,1090,1400]]}],
  ["graduation-composition-book","Composition Book","p","graduation",[1200, 1800],{1:[[110,110,1090,845]],2:[[110,110,1090,720],[110,770,1090,1380]],3:[[110,110,1090,510],[110,555,1090,955],[110,1000,1090,1400]]}],
  ["graduation-library-card","Library Card","p","graduation",[1200, 1800],{1:[[110,660,1090,1395]],2:[[110,470,1090,1070],[110,1110,1090,1710]],3:[[110,440,1090,840],[110,880,1090,1280],[110,1320,1090,1720]]},"r"],
  ["graduation-commencement","Commencement","p","graduation",[1200, 1800],{1:[[110,660,1090,1395]],2:[[110,470,1090,1070],[110,1110,1090,1710]],3:[[110,440,1090,840],[110,880,1090,1280],[110,1320,1090,1720]]},"r"],
  ["babyshower-muslin-swaddle","Muslin Swaddle","l","baby",[1800, 1200],{1:[[310,72,1490,858]],2:[[90,90,875,613],[925,90,1710,613]],3:[[145,75,1145,742],[1189,75,1656,386],[1189,431,1656,742]]}],
  ["babyshower-letter-beads","Letter Beads","l","baby",[1800, 1200],{1:[[310,72,1490,858]],2:[[90,90,875,613],[925,90,1710,613]],3:[[145,75,1145,742],[1189,75,1656,386],[1189,431,1656,742]]}],
  ["babyshower-gingham-label","Gingham","l","baby",[1800, 1200],{1:[[310,72,1490,858]],2:[[90,90,875,613],[925,90,1710,613]],3:[[145,75,1145,742],[1189,75,1656,386],[1189,431,1656,742]]}],
  ["babyshower-alphabet-blocks","Alphabet Blocks","l","baby",[1800, 1200],{1:[[615,160,1740,1040]],2:[[950,60,1740,575],[950,625,1740,1140]],3:[[930,55,1745,575],[55,625,870,1145],[930,625,1745,1145]]}],
  ["babyshower-nursery-mobile","Nursery Mobile","l","baby",[1800, 1200],{1:[[615,160,1740,1040]],2:[[950,60,1740,575],[950,625,1740,1140]],3:[[930,55,1745,575],[55,625,870,1145],[930,625,1745,1145]]}],
  ["babyshower-oh-baby","Oh Baby","l","baby",[1800, 1200],{1:[[615,160,1740,1040]],2:[[950,60,1740,575],[950,625,1740,1140]],3:[[930,55,1745,575],[55,625,870,1145],[930,625,1745,1145]]}],
  ["babyshower-christening-lace","Christening Lace","p","baby",[1200, 1800],{1:[[170,140,1030,785]],2:[[170,120,1030,700],[170,740,1030,1320]],3:[[170,110,1030,510],[170,550,1030,950],[170,990,1030,1390]]}],
  ["babyshower-cross-stitch","Cross-Stitch","p","baby",[1200, 1800],{1:[[110,110,1090,845]],2:[[110,110,1090,720],[110,770,1090,1380]],3:[[110,110,1090,510],[110,555,1090,955],[110,1000,1090,1400]]}],
  ["babyshower-babys-breath","Baby's Breath","p","baby",[1200, 1800],{1:[[110,660,1090,1395]],2:[[110,470,1090,1070],[110,1110,1090,1710]],3:[[110,440,1090,840],[110,880,1090,1280],[110,1320,1090,1720]]},"r"],
  ["babyshower-airmail","Airmail Reveal","p","baby",[1200, 1800],{1:[[110,660,1090,1395]],2:[[110,470,1090,1070],[110,1110,1090,1710]],3:[[110,440,1090,840],[110,880,1090,1280],[110,1320,1090,1720]]},"r"],
  ["corporate-lobby-sign","Lobby Sign","l","corporate",[1800, 1200],{1:[[310,72,1490,858]],2:[[90,90,875,613],[925,90,1710,613]],3:[[145,75,1145,742],[1189,75,1656,386],[1189,431,1656,742]]}],
  ["corporate-step-and-repeat","Step and Repeat","l","corporate",[1800, 1200],{1:[[310,72,1490,858]],2:[[90,90,875,613],[925,90,1710,613]],3:[[145,75,1145,742],[1189,75,1656,386],[1189,431,1656,742]]}],
  ["corporate-velvet-rope","Velvet Rope","l","corporate",[1800, 1200],{1:[[310,72,1490,858]],2:[[90,90,875,613],[925,90,1710,613]],3:[[145,75,1145,742],[1189,75,1656,386],[1189,431,1656,742]]}],
  ["corporate-letter-board","Letter Board","l","corporate",[1800, 1200],{1:[[615,160,1740,1040]],2:[[950,60,1740,575],[950,625,1740,1140]],3:[[930,55,1745,575],[55,625,870,1145],[930,625,1745,1145]]}],
  ["corporate-dinner-menu","Dinner Menu","l","corporate",[1800, 1200],{1:[[615,160,1740,1040]],2:[[950,60,1740,575],[950,625,1740,1140]],3:[[930,55,1745,575],[55,625,870,1145],[930,625,1745,1145]]}],
  ["corporate-color-chip","Color Chip","l","corporate",[1800, 1200],{1:[[615,160,1740,1040]],2:[[950,60,1740,575],[950,625,1740,1140]],3:[[930,55,1745,575],[55,625,870,1145],[930,625,1745,1145]]}],
  ["corporate-annual-report","Annual Report","l","corporate",[1800, 1200],{1:[[615,160,1740,1040]],2:[[950,60,1740,575],[950,625,1740,1140]],3:[[930,55,1745,575],[55,625,870,1145],[930,625,1745,1145]]}],
  ["corporate-lanyard-badge","Lanyard Badge","p","corporate",[1200, 1800],{1:[[110,620,1090,1355]],2:[[110,560,1090,1120],[110,1150,1090,1710]],3:[[110,520,1090,900],[110,925,1090,1305],[110,1330,1090,1710]]}],
  ["corporate-leather-folio","Leather Folio","p","corporate",[1200, 1800],{1:[[110,660,1090,1395]],2:[[110,470,1090,1070],[110,1110,1090,1710]],3:[[110,440,1090,840],[110,880,1090,1280],[110,1320,1090,1720]]},"r"],
  ["corporate-brass-plaque","Brass Plaque","p","corporate",[1200, 1800],{1:[[110,110,1090,845]],2:[[110,110,1090,720],[110,770,1090,1380]],3:[[110,110,1090,510],[110,555,1090,955],[110,1000,1090,1400]]}]
].map(([f,name,shape,occ,size,vers,cut])=>({f,name,shape,occ:occ.split(" "),size,vers,cut:cut===1,round:cut==="r",wins:vers[2]}));
/* The print designs offered in Choose Template. Names are what gets saved to the booking.
   The older designs were retired from the picker on 2026-11-25 (their images still exist for the Print templates page). */
const TEMPLATES=SETS;
/* Photo-count versions. A design's own layout is shown as-is; other counts are a mock-up of how the
   photos would sit in its photo area until real artwork for that version is added. */
const VERSIONS=[1,2,3];
const vLabel=n=>n+" photo"+(n>1?"s":"");
const nativeN=t=>t.vers?2:t.wins.length;
const hasN=(t,n)=>t.vers?!!t.vers[n]:n===t.wins.length;
const tplValue=(name,n)=>name+" · "+vLabel(n);
const parseTpl=v=>{ const m=/^(.*) · (\d) photos?$/.exec(v||""); return m?[m[1],+m[2]]:[v||"",0]; };
const OCCASIONS=[["all","All"],["wedding","Wedding"],["birthday","Birthday"],["holiday","Holiday"],["graduation","Graduation"],["baby","Baby shower"],["corporate","Corporate"]];
const SHAPES=[["all","All"],["l","Landscape"],["p","Portrait"]];
const ZOOM='<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21M10.5 7.5v6M7.5 10.5h6"/></svg>';
const tplByName=n=>TEMPLATES.find(t=>t.name===n);
const tplSrc=(t,thumb,n)=>`/images/templates/${t.f}${t.vers?"-"+(n||nativeN(t)):""}${thumb?"-thumb":""}.webp`;
S.tplOcc="all"; S.tplShape="all";
function drawChips(){
  const count=(o,sh)=>TEMPLATES.filter(t=>(o==="all"||t.occ.includes(o))&&(sh==="all"||t.shape===sh)).length;
  $("tplOcc").innerHTML=OCCASIONS.map(([id,l])=>`<button type="button" class="chip" data-v="${id}" aria-pressed="${S.tplOcc===id}">${l}<small>${count(id,S.tplShape)}</small></button>`).join("");
  $("tplShape").innerHTML=SHAPES.map(([id,l])=>`<button type="button" class="chip" data-v="${id}" aria-pressed="${S.tplShape===id}">${l}</button>`).join("");
  $("tplOcc").querySelectorAll(".chip").forEach(c=>c.onclick=()=>{ S.tplOcc=c.dataset.v; drawChips(); drawTplGrid(); });
  $("tplShape").querySelectorAll(".chip").forEach(c=>c.onclick=()=>{ S.tplShape=c.dataset.v; drawChips(); drawTplGrid(); });
}
function drawTplGrid(){
  const list=TEMPLATES.filter(t=>(S.tplOcc==="all"||t.occ.includes(S.tplOcc))&&(S.tplShape==="all"||t.shape===S.tplShape));
  const tile=t=>`<div class="tpl"><button type="button" role="radio" class="tplopt" aria-checked="${S.tplPick===t.name}" data-name="${esc(t.name)}"><img src="${tplSrc(t,1)}" alt="" width="600" height="${t.shape==="p"?900:400}" loading="lazy"><span>${esc(t.name)}<small>${t.vers?"1–3 photos":vLabel(nativeN(t))}</small></span><i class="tplzoom" aria-hidden="true">${ZOOM}</i></button></div>`;
  const sec=(sh,label)=>{ const g=list.filter(t=>t.shape===sh); return g.length?`<section class="tplsec"><h4>${label} · ${g.length}</h4><div class="tplgrid ${sh==="l"?"land":"port"}">${g.map(tile).join("")}</div></section>`:""; };
  $("tplGrid").innerHTML=sec("l","Landscape prints")+sec("p","Portrait prints");
  $("tplEmpty").classList.toggle("hidden",list.length>0);
  $("tplGrid").querySelectorAll(".tplopt").forEach(o=>o.onclick=()=>{ pickTpl(o.dataset.name); openTplView(o.dataset.name); });
}
function pickTpl(name,n){
  const t=tplByName(name);
  S.tplPick=t?name:""; S.tplN=t?(n||S.tplN&&S.tplPick===name&&S.tplN||nativeN(t)):0;
  $("tplGrid").querySelectorAll(".tplopt").forEach(x=>x.setAttribute("aria-checked",x.dataset.name===S.tplPick));
  $("tplSel").textContent=t?t.name:"None chosen yet";
  $("tplSelImg").classList.toggle("hidden",!t); if(t) $("tplSelImg").src=tplSrc(t,1,S.tplN);
  $("tplBarVers").classList.toggle("hidden",!t);
  $("tplBarVers").innerHTML=VERSIONS.map(n=>`<button type="button" class="chip" role="radio" data-n="${n}" aria-checked="${n===S.tplN}">${vLabel(n)}</button>`).join("");
  $("tplBarVers").querySelectorAll(".chip").forEach(c=>c.onclick=()=>pickTpl(S.tplPick,+c.dataset.n));
  $("tplMsg").textContent=""; $("tplMsg").classList.remove("err");
}
/* Where the photos sit for a given count, in the design's own pixels */
function tplSlots(t,n){
  if(t.vers&&t.vers[n]) return t.vers[n];
  if(n===nativeN(t)) return t.wins;
  const x0=Math.min(...t.wins.map(w=>w[0])), y0=Math.min(...t.wins.map(w=>w[1])), x1=Math.max(...t.wins.map(w=>w[2])), y1=Math.max(...t.wins.map(w=>w[3]));
  const W=x1-x0, H=y1-y0, g=Math.round(Math.min(W,H)*.03);
  if(n===1) return [[x0,y0,x1,y1]];
  if(W>=H){ if(n===2){ const m=x0+(W-g)/2; return [[x0,y0,m,y1],[m+g,y0,x1,y1]]; }
    const m=x0+(W-g)*.6, h=y0+(H-g)/2; return [[x0,y0,m,y1],[m+g,y0,x1,h],[m+g,h+g,x1,y1]]; }
  const h=(H-g*(n-1))/n; return Array.from({length:n},(_,i)=>[x0,y0+i*(h+g),x1,y0+i*(h+g)+h]);
}
const CAM='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>';
function drawTplPreview(){
  const t=tplByName(S.tplViewing), n=S.tplViewN, [W,H]=t.size, pc=(v,d)=>(v/d*100).toFixed(2)+"%";
  const box=(r,cls,inner)=>`<div class="${cls}" style="left:${pc(r[0],W)};top:${pc(r[1],H)};width:${pc(r[2]-r[0],W)};height:${pc(r[3]-r[1],H)}${t.cut&&cls==="tplslot"?";clip-path:"+cutPath(r):""}${t.round&&cls==="tplslot"?";border-radius:"+(36/(r[2]-r[0])*100).toFixed(2)+"%/"+(36/(r[3]-r[1])*100).toFixed(2)+"%":""}">${inner||""}</div>`;
  const cutPath=r=>{ const w=r[2]-r[0],h=r[3]-r[1],x=(44/w*100).toFixed(2)+"%",y=(44/h*100).toFixed(2)+"%",X=(100-44/w*100).toFixed(2)+"%",Y=(100-44/h*100).toFixed(2)+"%"; return `polygon(${x} 0,${X} 0,100% ${y},100% ${Y},${X} 100%,${x} 100%,0 ${Y},0 ${y})`; };
  const native=hasN(t,n);
  $("tplViewImg").src=tplSrc(t,0,n);
  const x0=Math.min(...t.wins.map(w=>w[0])), y0=Math.min(...t.wins.map(w=>w[1])), x1=Math.max(...t.wins.map(w=>w[2])), y1=Math.max(...t.wins.map(w=>w[3]));
  $("tplSlots").innerHTML=(native?"":box([x0,y0,x1,y1],"tplmat"))+tplSlots(t,n).map((r,i)=>box(r,"tplslot",CAM+"<b>Photo "+(i+1)+"</b>")).join("");
  $("tplVers").querySelectorAll(".chip").forEach(c=>c.setAttribute("aria-checked",+c.dataset.n===n));
  $("tplVerNote").textContent=t.vers?"This design is made for "+vLabel(n)+". Your names and date replace the sample ones.":native?"This is the design's original layout.":"Mock-up: we'll adjust the artwork for "+vLabel(n)+" and show it on your proof.";
  $("tplViewPick").textContent="Choose this design";
}
function openTplView(name){
  const t=tplByName(name); if(!t) return; S.tplViewing=name;
  S.tplViewN = S.tplPick===name&&S.tplN ? S.tplN : nativeN(t);
  const occ=t.occ.map(o=>OCCASIONS.find(x=>x[0]===o)[1]).join(" · ");
  $("tplViewTags").textContent=occ+" · "+(t.shape==="p"?"Portrait":"Landscape");
  $("tplViewName").textContent=t.name;
  $("tplViewPrint").className="tplprint"+(t.shape==="p"?" port":"")+(t.vers?" named":"");
  $("tplViewImg").src=tplSrc(t,0);
  $("tplVers").innerHTML=VERSIONS.map(n=>`<button type="button" class="chip" role="radio" data-n="${n}">${vLabel(n)}</button>`).join("");
  $("tplVers").querySelectorAll(".chip").forEach(c=>c.onclick=()=>{ S.tplViewN=+c.dataset.n; if(S.tplPick===S.tplViewing) pickTpl(S.tplPick,S.tplViewN); drawTplPreview(); });
  $("tplViewText").value=$("tplText").value; $("tplViewOv").textContent=$("tplText").value;
  drawTplPreview();
  const d=$("tplView"); if(d.showModal) d.showModal(); else d.setAttribute("open","");
}
function closeTplView(){ const d=$("tplView"); if(d.close) d.close(); else d.removeAttribute("open"); }
$("tplViewClose").onclick=closeTplView;
$("tplView").addEventListener("click",e=>{ if(e.target===$("tplView")) closeTplView(); });
$("tplViewText").oninput=()=>{ $("tplText").value=$("tplViewText").value; $("tplViewOv").textContent=$("tplViewText").value; };
$("tplViewPick").onclick=()=>{ pickTpl(S.tplViewing,S.tplViewN); closeTplView(); const o=$("tplGrid").querySelector(`.tplopt[aria-checked="true"]`); if(o) o.focus(); };
function drawTemplates(){
  if(!needLive("tplGrid")) return;
  const b=S.cur;
  if(!S.tplPick){ const [n,c]=parseTpl(b.template); S.tplPick=n; S.tplN=c; }
  if(b.customPrint) $("tplIntro").textContent="You chose a custom design. Pick the closest style below as a starting point, and add your text. We'll send you a proof.";
  drawChips(); drawTplGrid(); pickTpl(S.tplPick,S.tplN);
  if(!$("tplText").value) $("tplText").value=b.templateText||"";
  $("tplMsg").textContent = b.template ? `Saved: ${b.template}.` : "";
}
$("tplSave").onclick=async()=>{
  const m=$("tplMsg"); m.classList.remove("err");
  if(!S.tplPick){ m.classList.add("err"); m.textContent="Please choose a template."; return; }
  const val=tplValue(S.tplPick,S.tplN);
  const btn=$("tplSave"); btn.disabled=true; btn.textContent="Saving…";
  try{ const r=await api(null,{action:"template",...auth(),template:val,templateText:$("tplText").value});
    if(r.ok){ S.cur.template=val; S.cur.templateText=$("tplText").value; m.textContent=`Saved: ${val}. We'll send you a proof before your event.`; renderTabs(); }
    else { m.classList.add("err"); m.textContent="We couldn't save your template. Please try again."; } }
  catch(e){ m.classList.add("err"); m.textContent="We couldn't reach the booking system. Please try again."; }
  btn.disabled=false; btn.textContent="Save template";
};

/* Messages */
function drawThread(list){
  S.msgCount=list.length;
  $("thread").innerHTML = list.length ? list.map(x=>`<div class="bubble${x.from==="You"?" me":""}"><small>${esc(x.from)} · ${esc(x.at)}</small></div>`).join("") : '<p class="empty">No messages yet.</p>';
  $("thread").querySelectorAll(".bubble").forEach((el,i)=>{
    el.appendChild(document.createTextNode(list[i].text));
    const files=list[i].files||[]; if(!files.length) return;
    const box=document.createElement("div"); box.className="mfiles";
    box.innerHTML=files.map((f,j)=>`<button type="button" class="mfile" data-j="${j}"><span aria-hidden="true">${/\.(jpe?g|png|gif|webp|heic|heif)$/i.test(f.name)?"🖼":"📄"}</span> <b>${esc(f.name)}</b> <small>${f.size>=1048576?(f.size/1048576).toFixed(1)+" MB":Math.max(1,Math.round(f.size/1024))+" KB"} · Download</small></button>`).join("");
    box.onclick=e=>{ const b=e.target.closest("button[data-j]"); if(b) downloadFile(files[Number(b.dataset.j)],b); };
    el.appendChild(box);
  });
}
// A file we sent with a message: fetched through the booking system, then saved by the browser.
async function downloadFile(f,btn){
  const st=$("msgStatus"); st.classList.remove("err"); btn.disabled=true;
  try{
    const r=await api(null,{action:"file",...auth(),file:f.id});
    if(!r.ok) throw new Error(r.error==="TOO_MANY"?TOO_MANY:(r.error||"We couldn't download that file. Please try again."));
    const bin=atob(r.data), bytes=new Uint8Array(bin.length); for(let i=0;i<bin.length;i++) bytes[i]=bin.charCodeAt(i);
    const url=URL.createObjectURL(new Blob([bytes],{type:r.type||"application/octet-stream"})), a=document.createElement("a");
    a.href=url; a.download=r.name||f.name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  }catch(e){ st.classList.add("err"); st.textContent=e.message||"We couldn't download that file."; }
  finally{ btn.disabled=false; }
}
async function loadMessages(){
  if(!needLive("thread")) return;
  $("thread").innerHTML='<p class="empty">Loading messages…</p>';
  try{ const r=await api(null,{action:"messages",...auth()}); if(r.ok){ drawThread(r.messages); renderTabs(); } }
  catch(e){ $("thread").innerHTML='<p class="empty">We couldn\'t load your messages.</p>'; }
}
/* Files attached to a message: each uploads as soon as it is picked, then Send passes their ids. */
const FILE_MAX=10*1024*1024, FILES_MAX=20*1024*1024, FILES_PER_MSG=5;
const FILE_OK=/\.(pdf|jpe?g|png|gif|webp|heic|heif|docx?|xlsx?|pptx?|txt|csv|rtf|pages|numbers|key)$/i;
let ATT=[];
const fsize=n=>n>=1048576?(n/1048576).toFixed(1)+" MB":Math.max(1,Math.round(n/1024))+" KB";
const UPLOAD_ERR={TYPE:"This type of file can't be attached. Send photos, PDFs or documents.",TOO_BIG:"Files can be up to 10 MB each.",FULL:"This booking has reached its file limit. Please email us instead.",TOO_MANY:TOO_MANY};
function attDraw(){
  const total=ATT.reduce((a,f)=>a+f.size,0);
  $("mFiles").innerHTML=ATT.map((a,i)=>`<span class="mchip${a.err?" bad":a.id?"":" up"}"><b>${esc(a.name)}</b><span>${a.err?"Didn't upload":a.id?fsize(a.size):"Uploading…"}</span><button type="button" aria-label="Remove ${esc(a.name)}" data-rm="${i}">×</button></span>`).join("");
  $("mMeter").classList.toggle("hidden",!ATT.length); $("mMeter").firstElementChild.style.width=Math.min(100,total/FILES_MAX*100)+"%";
  $("mHint").textContent=ATT.length?`${fsize(total)} of 20 MB`:"Photos, PDFs or documents · up to 5 files, 20 MB in all";
}
const toB64=file=>new Promise((ok,no)=>{ const r=new FileReader(); r.onload=()=>ok(String(r.result).split(",")[1]||""); r.onerror=()=>no(new Error("read")); r.readAsDataURL(file); });
function attAdd(list){
  const st=$("msgStatus"); st.classList.remove("err"); st.textContent=""; let msg="";
  if(!live()){ st.textContent="Files can be attached once your booking is saved online."; return; }
  for(const file of list){
    if(ATT.length>=FILES_PER_MSG){ msg=`You can attach up to ${FILES_PER_MSG} files to one message.`; break; }
    if(!FILE_OK.test(file.name)){ msg=`${file.name}: please attach photos, PDFs or documents.`; continue; }
    if(!file.size){ msg=`${file.name} is empty.`; continue; }
    if(file.size>FILE_MAX){ msg=`${file.name} is ${fsize(file.size)}. Files can be up to 10 MB each.`; continue; }
    if(ATT.reduce((a,f)=>a+f.size,0)+file.size>FILES_MAX){ msg=`${file.name} would take this message over 20 MB.`; continue; }
    const a={name:file.name,size:file.size,id:"",err:""}; ATT.push(a);
    (async()=>{
      try{ const r=await api(null,{action:"upload",...auth(),name:file.name,data:await toB64(file)});
        if(!r.ok) throw new Error(UPLOAD_ERR[r.error]||"We couldn't upload that file. Please try again.");
        a.id=r.file.id; if(a.gone) api(null,{action:"discard",...auth(),file:a.id}).catch(()=>{}); }
      catch(e){ a.err=1; st.classList.add("err"); st.textContent=`${file.name}: ${e.message==="read"||e instanceof TypeError?"We couldn't upload that file. Please try again.":e.message}`; }
      attDraw(); })();
  }
  if(msg){ st.classList.add("err"); st.textContent=msg; }
  attDraw();
}
$("mPick").onclick=()=>$("mFile").click();
$("mFile").onchange=e=>{ attAdd(e.target.files); e.target.value=""; };
$("mFiles").onclick=e=>{ const b=e.target.closest("button[data-rm]"); if(!b) return;
  const a=ATT.splice(Number(b.dataset.rm),1)[0]; if(a){ if(a.id) api(null,{action:"discard",...auth(),file:a.id}).catch(()=>{}); else a.gone=true; } attDraw(); };
{ const d=$("mDrop");
  d.ondragover=e=>{ e.preventDefault(); d.classList.add("over"); };
  d.ondragleave=e=>{ if(!d.contains(e.relatedTarget)) d.classList.remove("over"); };
  d.ondrop=e=>{ e.preventDefault(); d.classList.remove("over"); if(e.dataTransfer&&e.dataTransfer.files.length) attAdd(e.dataTransfer.files); }; }

$("msgSend").onclick=async()=>{
  const t=$("msgText").value.trim(), st=$("msgStatus"); st.classList.remove("err");
  if(ATT.some(a=>!a.id&&!a.err)){ st.textContent="Wait a moment for your files to finish uploading."; return; }
  if(ATT.some(a=>a.err)){ st.classList.add("err"); st.textContent="Remove the files that didn't upload, then send."; return; }
  if(!t&&!ATT.length){ st.classList.add("err"); st.textContent="Please type a message."; $("msgText").focus(); return; }
  const btn=$("msgSend"); btn.disabled=true; btn.textContent="Sending…";
  try{ const r=await api(null,{action:"message",...auth(),text:t,files:ATT.map(a=>a.id)});
    if(r.ok){ drawThread(r.messages); renderTabs(); $("msgText").value=""; ATT=[]; attDraw(); st.textContent="Message sent. We'll reply by email and here."; }
    else { st.classList.add("err"); st.textContent=r.error==="TOO_MANY"?TOO_MANY:/attached file/.test(r.error||"")?r.error:"We couldn't send your message. Please try again."; } }
  catch(e){ st.classList.add("err"); st.textContent="We couldn't reach the booking system. Please email inquiries@magicmirrorrentalservices.com."; }
  btn.disabled=false; btn.textContent="Send message";
};

/* Confirm details */
function fillDetails(){
  const b=S.cur, kv=(k,v)=>`<div class="kv"><b>${k}</b><span>${esc(v||"")}</span></div>`;
  $("detailsSummary").innerHTML=kv("Event",b.evName)+kv("Date",niceDate(b.date))+kv("Time",b.start+(b.end?" – "+b.end:""))+kv("Venue",b.vName)+kv("Address",(b.vAddr||"")+" "+(b.vZip||""));
  $("dName").value=b.onsiteName||$("dName").value||`${b.fn} ${b.ln}`; $("dPhone").value=b.onsitePhone||$("dPhone").value||b.phone||"";
  $("dGuests").value=b.guests||$("dGuests").value; $("dNotes").value=b.setupNotes||$("dNotes").value;
  $("dMsg").classList.remove("err"); $("dMsg").textContent=b.detailsAt?`Confirmed on ${b.detailsAt}. You can update and confirm again any time.`:"";
  if(!live()){ $("dSave").disabled=true; $("dMsg").textContent="Available once your booking is saved online."; }
}
$("detailsForm").addEventListener("submit",async e=>{
  e.preventDefault(); const m=$("dMsg"); m.classList.remove("err");
  ["dName","dPhone","dConfirm"].forEach(id=>$(id).removeAttribute("aria-invalid"));
  const bad=(t,id)=>{ m.classList.add("err"); m.textContent=t; $(id).setAttribute("aria-invalid","true"); $(id).focus(); };
  if(!$("dName").value.trim()) return bad("Please enter an on-site contact name.","dName");
  if(!$("dPhone").value.trim()) return bad("Please enter an on-site contact phone.","dPhone");
  if(!$("dConfirm").checked) return bad("Please confirm the details are correct.","dConfirm");
  const btn=$("dSave"); btn.disabled=true; btn.textContent="Saving…";
  const body={action:"details",...auth(),onsiteName:$("dName").value,onsitePhone:$("dPhone").value,guests:$("dGuests").value,setupNotes:$("dNotes").value,confirm:true};
  try{ const r=await api(null,body);
    if(r.ok){ Object.assign(S.cur,{onsiteName:body.onsiteName,onsitePhone:body.onsitePhone,guests:body.guests,setupNotes:body.setupNotes,detailsAt:r.detailsAt}); m.textContent=`Thank you. Details confirmed on ${r.detailsAt}.`; renderTabs(); }
    else { m.classList.add("err"); m.textContent="We couldn't save your details. Please try again."; } }
  catch(err){ m.classList.add("err"); m.textContent="We couldn't reach the booking system. Please try again."; }
  btn.disabled=false; btn.textContent="Confirm details";
});

/* ===== Contract signing ===== */
async function openContract(){
  const b=S.cur;
  if(!live()){ $("contractDoc").textContent="Your contract is available once your booking is saved online."; $("signForm").classList.add("hidden"); return; }
  $("contractDoc").textContent="Loading contract…"; $("signMsg").textContent="";
  $("signForm").classList.add("hidden"); $("signedNote").classList.add("hidden");
  try{
    const r=await api(null,{action:"contract",...auth()});
    if(!r.ok){ $("contractDoc").textContent="We couldn't load your contract. Please email inquiries@magicmirrorrentalservices.com."; return; }
    $("contractDoc").innerHTML=r.html; $("consentText").textContent=r.consent;
    const signed=!!r.signedAt;
    $("signForm").classList.toggle("hidden",signed);
    $("signedNote").classList.toggle("hidden",!signed);
    if(signed) $("signedNote").textContent=`Signed by ${r.signer} on ${r.signedAt}. A copy was emailed to you.`;
    else { if(!$("signerName").value) $("signerName").value=`${b.fn} ${b.ln}`; sizePad(); }
  }catch(e){ $("contractDoc").textContent="We couldn't reach the booking system. Please try again."; }
}

// signature pad: draw with mouse/finger, or type a name
const pad=$("sigPad"), pctx=pad.getContext("2d"); let drawing=false, inked=false, sigMode="draw";
function sizePad(){
  const r=pad.getBoundingClientRect(), dpr=window.devicePixelRatio||1;
  pad.width=Math.round(r.width*dpr); pad.height=Math.round(r.height*dpr);
  pctx.setTransform(dpr,0,0,dpr,0,0); clearPad();
}
function clearPad(){ pctx.fillStyle="#ffffff"; pctx.fillRect(0,0,pad.width,pad.height); inked=false; if(sigMode==="type") drawTyped(); }
function pos(e){ const r=pad.getBoundingClientRect(); return [e.clientX-r.left,e.clientY-r.top]; }
pad.addEventListener("pointerdown",e=>{ if(sigMode!=="draw") return; drawing=true; pad.setPointerCapture(e.pointerId); const [x,y]=pos(e); pctx.beginPath(); pctx.moveTo(x,y); });
pad.addEventListener("pointermove",e=>{ if(!drawing) return; const [x,y]=pos(e); pctx.lineTo(x,y); pctx.strokeStyle="#17121b"; pctx.lineWidth=2.4; pctx.lineCap="round"; pctx.lineJoin="round"; pctx.stroke(); inked=true; });
["pointerup","pointercancel","pointerleave"].forEach(t=>pad.addEventListener(t,()=>{ drawing=false; }));
function drawTyped(){
  const t=$("sigTyped").value.trim(); const r=pad.getBoundingClientRect();
  pctx.fillStyle="#ffffff"; pctx.fillRect(0,0,r.width,r.height);
  if(!t){ inked=false; return; }
  pctx.fillStyle="#17121b"; pctx.font='600 46px "Dancing Script", cursive'; pctx.textBaseline="middle"; pctx.fillText(t,24,r.height/2,r.width-48); inked=true;
}
function setMode(m){
  sigMode=m; $("modeDraw").setAttribute("aria-pressed",m==="draw"); $("modeType").setAttribute("aria-pressed",m==="type");
  $("typeWrap").classList.toggle("hidden",m!=="type");
  $("sigHelp").textContent = m==="draw" ? "Click and drag with your mouse, or sign with your finger on a phone or tablet." : "Your typed name is shown in the box as your signature.";
  clearPad(); if(m==="type"){ if(!$("sigTyped").value) $("sigTyped").value=$("signerName").value; document.fonts.load('600 46px "Dancing Script"').then(drawTyped); $("sigTyped").focus(); }
}
$("modeDraw").onclick=()=>setMode("draw"); $("modeType").onclick=()=>setMode("type");
$("sigTyped").addEventListener("input",drawTyped);
$("sigClear").onclick=()=>{ if(sigMode==="type") $("sigTyped").value=""; clearPad(); };
window.addEventListener("resize",()=>{ if(!$("pane-contract").classList.contains("hidden") && !inked) sizePad(); });

$("signForm").addEventListener("submit",async e=>{
  e.preventDefault();
  const msg=$("signMsg"), name=$("signerName").value.trim(), title=$("signerTitle").value.trim();
  const fail=(t,el)=>{ msg.textContent=t; if(el){ el.setAttribute("aria-invalid","true"); el.focus(); } };
  ["signerName","signerTitle","esignConsent"].forEach(id=>$(id).removeAttribute("aria-invalid"));
  if(!inked) return fail("Please add your signature in the box.", sigMode==="type"?$("sigTyped"):$("modeDraw"));
  if(!name) return fail("Please enter the signer's name.",$("signerName"));
  if(!title) return fail("Please enter the signer's title, e.g. Client.",$("signerTitle"));
  if(!$("esignConsent").checked) return fail("Please agree to sign electronically.",$("esignConsent"));
  const btn=$("signBtn"); btn.disabled=true; btn.textContent="Signing…"; msg.textContent="";
  const body={ action:"sign", ...auth(), signerName:name, signerTitle:title,
    modelRelease:$("modelRelease").checked, consent:true, signature:pad.toDataURL("image/png") };
  let r=null;
  try{ r=await api(null,body); }catch(err){}
  btn.disabled=false; btn.textContent="Accept & sign";
  if(r && r.ok){
    S.cur.signedAt=r.signedAt; openContract(); renderTabs();
  } else if(r && r.error==="ALREADY_SIGNED"){ openContract(); }
  else msg.textContent="We couldn't save your signature. Please try again, or email inquiries@magicmirrorrentalservices.com.";
});

/* ===== Online payment (Stripe Checkout) ===== */
async function startPay(amount,btn){
  const note=$("payNote"), amt=Math.round(parseFloat(String(amount).replace(/[^\d.]/g,""))*100)/100;
  if(!(amt>=1)){ note.textContent="Enter an amount of at least $1.00."; $("payAmt").focus(); return; }
  btn.disabled=true; btn.textContent="Opening secure payment…"; note.textContent="";
  try{ const r=await api(null,{action:"pay",...auth(),amount:amt});
    if(r.ok&&r.url){ location.href=r.url; return; }
    note.textContent=r.error==="NOT_FOUND"?"We couldn't find your booking. Please look it up again.":(r.error||"We couldn't start the payment. Please try again.");
  }catch(e){ note.textContent="We couldn't reach the payment system. Please try again, or email inquiries@magicmirrorrentalservices.com."; }
  btn.disabled=false; btn.textContent="Make payment";
}

async function startTip(amount,btn){
  const note=$("tipNote"), amt=tipVal(amount), was=btn.textContent;
  if(!(amt>=1)){ note.textContent="Enter a tip of at least $1.00."; $("pTipAmt").focus(); return; }
  btn.disabled=true; btn.textContent="Opening secure payment…"; note.textContent="";
  try{ const r=await api(null,{action:"tip",...auth(),amount:amt});
    if(r.ok&&r.url){ location.href=r.url; return; }
    note.textContent=r.error==="Unknown action"?"Tips aren't available just yet. Please try again soon.":(r.error||"We couldn't start the payment. Please try again.");
  }catch(e){ note.textContent="We couldn't reach the payment system. Please try again, or email inquiries@magicmirrorrentalservices.com."; }
  btn.disabled=false; btn.textContent=was;
}

/* ===== Deep link from emails and Stripe: /booking/?id=123&k=<private key>[&paid=cs_…|&paycancel=1]
   Older emails use &ln=Smith instead of a key; those go through the emailed-code step. ===== */
(async()=>{ const q=new URLSearchParams(location.search), id=q.get("id"), ln=q.get("ln");
  if(!id) return;
  const key=q.get("k")||keys.get(id), paid=q.get("paid"), cancelled=q.get("paycancel"), wantTip=q.get("tip");
  $("mId").value=id; if(ln) $("mSur").value=ln;
  history.replaceState(null,"",location.pathname+"?id="+encodeURIComponent(id));   // keep the key out of the address bar
  if(!key){ if(ln) $("searchBtn").click(); return; }
  try{
    if(paid){
      $("manageMsg").textContent="Confirming your payment…";
      const r=await api(null,{action:"confirmPay",id,key,session:paid});
      if(r.ok){ openWithBooking(r.booking,false); $("manageMsg").textContent="";
        if(r.tip){ $("tipCard").scrollIntoView({block:"center"}); $("tipNote").textContent="Thank you! Your "+money(r.amount)+" tip was received. A receipt is on its way to your email."; return; }
        $("payBtn").scrollIntoView({block:"center"});
        $("payNote").textContent="Thank you! Your payment of "+money(r.amount)+" was received. A receipt is on its way to your email."; return; }
      $("manageMsg").textContent=r.error||"We couldn't confirm your payment yet. If you were charged, we'll update your booking shortly.";
    }
    const r=await api(null,{action:"lookup",id,key});
    if(!r.ok){ $("manageMsg").textContent="That link has expired. Enter your last name and click Search, and we'll email you a code."; return; }
    if(!paid) $("manageMsg").textContent="";
    openWithBooking(r.booking,false);
    if(cancelled){ const tc=!$("tipCard").classList.contains("hidden")&&$("payCard").classList.contains("hidden");
      (tc?$("tipCard"):$("payBtn")).scrollIntoView({block:"center"}); $(tc?"tipNote":"payNote").textContent="Payment cancelled. Nothing was charged."; }
    else if(wantTip&&!$("tipCard").classList.contains("hidden")){ $("tipCard").scrollIntoView({block:"center"}); $("tipBtn").focus({preventScroll:true}); }
  }catch(e){ $("manageMsg").textContent="We couldn't reach the booking system. Please try again."; }
})();

/* ===== Preview-only demo: on a pages.dev preview or localhost, /booking/?demo=template opens a sample
   booking on the Choose Template tab so designs can be reviewed without a real booking. Nothing is sent
   to the booking system. Never runs on the live domain. ===== */
if(/\.pages\.dev$|^localhost$|^127\./.test(location.hostname) && new URLSearchParams(location.search).get("demo")){
  S.demo=true;
  renderPortal({id:"DEMO",key:"demo",date:"06/14/2027",start:"6:00 PM",end:"10:00 PM",arrive:"5:00 PM",depart:"10:30 PM",evName:"Sample wedding",vName:"Sample venue",vAddr:"Boston, MA",vZip:"",status:"Booked",fn:"Sample",ln:"Client",email:"",phone:"",items:[["Magic Mirror Booth - Silver Package",850],["Custom Design Print-out",75],["Additional Time (1 hour)",100],["Travel",12.75]],total:1037.75,paid:250,created:"12/02/2026 9:15 PM EST",payments:[{date:"12/02/2026",method:"Card (online)",amount:250}],tip:0,signedAt:"demo"},false);
  const t=new URLSearchParams(location.search).get("demo"); if(TABS.some(x=>x[0]===t)) selectTab(t);
}
