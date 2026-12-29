const $=id=>document.getElementById(id);
const esc=t=>String(t==null?"":t).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
const money=n=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(n||0);
// Requests go through the site's /api/booking, which checks the bot test and forwards to Apps Script.
const API_URL="/api/booking";
const mmTS=window.mmTS||{ render(){}, async token(){ return ""; }, reset(){} };
const store={ get:k=>{ try{ return localStorage.getItem(k); }catch(e){ return null; } }, set:(k,v)=>{ try{ v==null?localStorage.removeItem(k):localStorage.setItem(k,v); }catch(e){} } };
let TOKEN=store.get("mmrsToken");
async function post(body){ const r=await fetch(API_URL,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}); return r.json(); }
const loginError=r=>r.error==="BOT_CHECK"?"We couldn't confirm you're not a robot. Wait a moment and try again.":r.error==="TOO_MANY"?"Too many tries. Wait 15 minutes and try again.":r.error;
async function run(fn,...args){
  const r=await post({action:"adminCall",token:TOKEN,fn,args});
  if(r.ok) return r.value;
  if(r.error==="SIGNED_OUT"){ signOut(true); throw new Error("Please sign in again"); }
  throw new Error(r.error||"Something went wrong");
}
const key=d=>{ const m=/^(\d{2})\/(\d{2})\/(\d{4})$/.exec(d||""); return m?Number(m[3]+m[1]+m[2]):0; };
const fromKey=k=>new Date(Math.floor(k/10000),Math.floor(k/100)%100-1,k%100);
const SHORT=new Intl.DateTimeFormat("en-US",{weekday:"short",month:"short",day:"numeric",year:"numeric"});
const pretty=d=>key(d)?SHORT.format(fromKey(key(d))):d;
const bal=b=>b.status==="Cancelled"?0:Math.round((b.total-b.paid)*100)/100;   // a cancelled booking owes nothing
let D=null, cur=null, view="overview", calM=null;

function toast(t){ const el=$("toast"); el.textContent=t; el.classList.remove("hidden"); clearTimeout(toast.t); toast.t=setTimeout(()=>el.classList.add("hidden"),2600); }
function fail(e){ toast("That didn't save: "+(e&&e.message||e)+". Click Refresh and try again."); }

function setAuthed(on){
  document.querySelector("header nav").classList.toggle("hidden",!on);
  ["refresh","acctBtn"].forEach(id=>$(id).classList.toggle("hidden",!on));
  $("v-login").classList.toggle("hidden",on);
  if(!on){ document.querySelectorAll("main>section:not(#v-login)").forEach(s=>s.classList.add("hidden")); $("loading").classList.add("hidden"); }
}
/* Fast reopen: the last data is kept on this device and shown at once, then fresh data loads in the background
   (Apps Script takes a few seconds). Cleared on sign-out. */
const CACHE_KEY="mmrsData1";
function cacheData(d){ if(d&&TOKEN) store.set(CACHE_KEY,JSON.stringify({email:store.get("mmrsEmail")||"",d})); }
function cachedData(){ try{ const c=JSON.parse(store.get(CACHE_KEY)||"null"); return c&&c.d&&c.email===(store.get("mmrsEmail")||"")?c.d:null; }catch(e){ return null; } }
async function load(){
  if(!TOKEN){ setAuthed(false); $("lEmail").focus(); return; }
  setAuthed(true); $("who").textContent=store.get("mmrsEmail")||"";
  const old=cachedData();
  if(old){ D=old; $("loading").classList.add("hidden"); setup(); restore(); updating(true); }
  else { $("loading").classList.remove("hidden"); $("loading").textContent="Loading bookings…"; }
  let fresh; try{ fresh=await run("adminData"); }catch(e){ updating(false); if(!TOKEN) return; if(old){ toast("Showing saved data. Couldn't refresh: "+(e.message||e)); return; } $("loading").textContent="Couldn't load: "+(e.message||e); return; }
  updating(false);
  if(old){ setData(fresh); return; }
  D=fresh; cacheData(fresh); $("loading").classList.add("hidden"); setup(); restore();
}
function updating(on){ const b=$("refresh"); b.disabled=on; b.classList.toggle("busy",on); b.setAttribute("aria-label",on?"Updating":"Refresh"); const l=b.querySelector(".lbl"); if(l) l.textContent=on?"Updating…":"Refresh"; }
function signOut(silent){
  if(TOKEN&&!silent) post({action:"adminLogout",token:TOKEN}).catch(()=>{});
  TOKEN=null; store.set("mmrsToken",null); store.set(CACHE_KEY,null); closeDrawer&&cur&&closeDrawer();
  setAuthed(false); $("pwForm").classList.remove("hidden"); $("emailForm").classList.add("hidden"); $("codeForm").classList.add("hidden");
  $("lMsg").textContent=silent?"Your session ended. Please sign in again.":"";
}
$("signout").onclick=()=>signOut(false);
$("signoutAll").onclick=async()=>{
  if(!confirm("Sign out on every phone and computer, including this one?")) return;
  try{ await post({action:"adminSignOutAll",token:TOKEN}); }catch(e){}
  signOut(true); $("lMsg").textContent="You're signed out everywhere. Sign in again to continue.";
};
// The sign-in answer usually carries the dashboard data too, so it opens without a second request.
function signedIn(r){ TOKEN=r.token; store.set("mmrsToken",r.token); store.set("mmrsEmail",r.email); $("lMsg").textContent=""; $("lCode").value=""; $("lPw").value="";
  if(!r.data){ load(); return; }
  setAuthed(true); $("who").textContent=r.email||""; D=r.data; cacheData(r.data); $("loading").classList.add("hidden"); setup(); restore(); }
$("pwForm").onsubmit=async e=>{ e.preventDefault(); const btn=e.target.querySelector("button[type=submit]"); btn.disabled=true; $("lMsg").textContent="Signing in…";
  try{ const r=await post({action:"adminLogin",email:$("lEmail").value,password:$("lPw").value,ts:await mmTS.token($("tsLogin"))}); mmTS.reset($("tsLogin")); if(r.ok) signedIn(r); else $("lMsg").textContent=loginError(r); }
  catch(err){ $("lMsg").textContent="Couldn't reach the booking system. Try again."; } btn.disabled=false; };
$("useCode").onclick=()=>{ if(!$("lEmail").reportValidity()) return; $("codeTo").textContent=$("lEmail").value; $("pwForm").classList.add("hidden"); $("emailForm").classList.remove("hidden"); $("lMsg").textContent=""; };
$("usePw").onclick=()=>{ $("emailForm").classList.add("hidden"); $("pwForm").classList.remove("hidden"); $("lMsg").textContent=""; };
$("pwBtn").onclick=()=>{ $("pwUser").value=store.get("mmrsEmail")||""; $("pw1").value=""; $("pw2").value=""; $("pwMsg").textContent=""; $("pwDlg").showModal(); $("pw1").focus(); };
$("pwCancel").onclick=()=>$("pwDlg").close();
$("setPwForm").onsubmit=async e=>{ e.preventDefault();
  if($("pw1").value!==$("pw2").value){ $("pwMsg").textContent="The two passwords don't match."; return; }
  $("pwSave").disabled=true; $("pwMsg").textContent="Saving…";
  try{ const r=await post({action:"adminSetPassword",token:TOKEN,password:$("pw1").value});
    if(r.ok){ $("pwDlg").close(); toast("Password saved"); } else if(r.error==="SIGNED_OUT"){ $("pwDlg").close(); signOut(true); } else $("pwMsg").textContent=r.error;
  }catch(err){ $("pwMsg").textContent="Couldn't reach the booking system. Try again."; } $("pwSave").disabled=false; };
$("emailForm").onsubmit=async e=>{ e.preventDefault(); const btn=e.target.querySelector("button"); btn.disabled=true; $("lMsg").textContent="Sending…";
  try{ const r=await post({action:"adminCode",email:$("lEmail").value,ts:await mmTS.token($("tsLogin"))}); mmTS.reset($("tsLogin"));
    if(!r.ok){ $("lMsg").textContent=loginError(r); btn.disabled=false; return; }
    $("emailForm").classList.add("hidden"); $("pwForm").classList.add("hidden"); $("codeForm").classList.remove("hidden");
    $("codeSent").textContent="If "+$("lEmail").value+" is an owner account, a code is on its way. It expires in 10 minutes."; $("lMsg").textContent=""; $("lCode").focus();
  }catch(err){ $("lMsg").textContent="Couldn't reach the booking system. Try again."; } btn.disabled=false; };
$("codeForm").onsubmit=async e=>{ e.preventDefault(); const btn=e.target.querySelector("button[type=submit]"); btn.disabled=true; $("lMsg").textContent="Checking…";
  try{ const r=await post({action:"adminVerify",email:$("lEmail").value,code:$("lCode").value});
    if(r.ok) signedIn(r);
    else $("lMsg").textContent=r.error;
  }catch(err){ $("lMsg").textContent="Couldn't reach the booking system. Try again."; } btn.disabled=false; };
$("backBtn").onclick=()=>{ $("codeForm").classList.add("hidden"); $("pwForm").classList.remove("hidden"); $("lMsg").textContent=""; $("lEmail").focus(); };
function setData(d){ D=d; cacheData(d); draw(); if(cur){ const p=pending(); openBooking(cur, true); restorePending(p); } }
// Unsaved choices in the open booking (status, staff, pay) survive a refresh of the data.
function pending(){
  const p={};
  if($("dDirty")&&$("dDirty").textContent){ p.status=$("dStatus").value; p.staff=[...document.querySelectorAll(".dStaff:checked")].map(x=>x.value); }
  if($("crDirty")&&$("crDirty").textContent){ p.pay={}; document.querySelectorAll(".crPay").forEach(i=>{ if(Number(i.value)!==Number(i.defaultValue)) p.pay[i.dataset.n]=i.value; }); }
  return p;
}
function restorePending(p){
  if(p.status!==undefined&&$("dStatus")){ $("dStatus").value=p.status; document.querySelectorAll(".dStaff").forEach(c=>c.checked=p.staff.includes(c.value)); $("dStatus").onchange(); }
  if(p.pay){ let any; document.querySelectorAll(".crPay").forEach(i=>{ if(p.pay[i.dataset.n]!==undefined){ i.value=p.pay[i.dataset.n]; any=i; } }); if(any) any.oninput(); }
}
const unsavedDrawer=()=>!!(($("dDirty")&&$("dDirty").textContent)||($("crDirty")&&$("crDirty").textContent));

/* ---------- account menu ---------- */
function menu(open){ $("acctMenu").classList.toggle("hidden",!open); $("acctBtn").setAttribute("aria-expanded",String(open)); }
$("acctBtn").onclick=e=>{ e.stopPropagation(); menu($("acctMenu").classList.contains("hidden")); };
$("acctMenu").addEventListener("click",e=>{ if(e.target.closest("button")) menu(false); });
document.addEventListener("click",e=>{ if(!e.target.closest(".acct")) menu(false); });

let didSetup=false;
function setup(){
  if(didSetup) return; didSetup=true;
  D.statuses.forEach(s=>$("fstatus").add(new Option(s,s)));
  $("fstatus").add(new Option("Needs reply","_reply"));
  [...new Set(D.bookings.map(b=>b.type).filter(Boolean))].sort().forEach(t=>$("ftype").add(new Option(t,t)));
  D.staff.forEach(s=>$("fstaff").add(new Option(s,s)));
  METHODS.forEach(m=>$("qMethod").add(new Option(m,m)));
  const t=key(D.today); calM=new Date(Math.floor(t/10000),Math.floor(t/100)%100-1,1);
}

function show(v){
  view=v; document.querySelectorAll("nav button").forEach(b=>b.setAttribute("aria-selected",b.dataset.v===v));
  document.querySelectorAll("main>section").forEach(s=>s.classList.toggle("hidden",s.id!=="v-"+v));
}
document.querySelectorAll("nav button").forEach(b=>b.onclick=()=>{ show(b.dataset.v); draw(); saveState(); window.scrollTo(0,0); });
$("refresh").onclick=async()=>{ $("refresh").disabled=true; try{ setData(await run("adminData")); toast("Up to date"); }catch(e){fail(e);} $("refresh").disabled=false; };

/* ---------- derived ---------- */
const today=()=>key(D.today);
const live=b=>b.status!=="Cancelled";
const upcoming=()=>D.bookings.filter(b=>live(b)&&key(b.date)>=today()).sort((a,b)=>key(a.date)-key(b.date));
// "Email button" rows only note that an email went out; they aren't part of the conversation.
const isTalk=x=>x.via!=="Email button";

/* ---------- reply attachments ----------
   Each picked file uploads right away (adminUpload saves it to Drive) and shows as a chip; Send and Schedule
   pass the uploaded file ids. Kept per booking in ATT, so a redraw of the drawer doesn't lose them. */
const FILE_MAX=10*1024*1024, FILES_MAX=20*1024*1024, FILES_PER_MSG=5;
const FILE_BLOCKED=/\.(ade|adp|apk|appx|appxbundle|bat|cab|chm|cmd|com|cpl|diagcab|diagcfg|diagpack|dll|dmg|ex|ex_|exe|hta|img|ins|iso|isp|jar|jnlp|js|jse|lib|lnk|mde|msc|msi|msix|msixbundle|msp|mst|nsh|pif|ps1|scr|sct|shb|sys|vb|vbe|vbs|vhd|vxd|wsc|wsf|wsh|xll)$/i;
const ATT={};
const fsize=b=>b>=1048576?(b/1048576).toFixed(1)+" MB":Math.max(1,Math.round(b/1024))+" KB";
const ficon=n=>/\.(jpe?g|png|gif|webp|heic|heif)$/i.test(n)?"🖼":"📄";
// Files on a sent or scheduled message; open in Drive (you own them).
function fileChips(files,link){
  if(!files||!files.length) return "";
  return `<span class="files">${files.map(f=>link?`<a class="chip" href="https://drive.google.com/file/d/${encodeURIComponent(f.id)}/view" target="_blank" rel="noopener">${ficon(f.name)} <b>${esc(f.name)}</b><span>${fsize(f.size)}</span></a>`
    :`<span class="chip">${ficon(f.name)} <b>${esc(f.name)}</b><span>${fsize(f.size)}</span></span>`).join("")}</span>`;
}
const attIds=id=>(ATT[id]||[]).filter(a=>a.fid).map(a=>a.fid);
function attReady(id){
  const l=ATT[id]||[];
  if(l.some(a=>!a.fid&&!a.err)){ toast("Wait for the files to finish uploading"); return false; }
  if(l.some(a=>a.err)){ toast("Remove the files that didn't upload first"); return false; }
  return true;
}
function attDraw(id){
  if(cur!==id||!$("rFiles")) return;
  const l=ATT[id]||[], total=l.reduce((a,f)=>a+f.size,0);
  $("rFiles").innerHTML=l.map((a,i)=>`<span class="chip${a.err?" bad":a.fid?"":" up"}">${ficon(a.name)} <b>${esc(a.name)}</b><span>${a.err?esc(a.err):a.fid?fsize(a.size):"Uploading…"}</span><button type="button" aria-label="Remove ${esc(a.name)}" data-rm="${i}">×</button></span>`).join("");
  $("rMeter").classList.toggle("hidden",!l.length);
  $("rMeter").firstElementChild.style.width=Math.min(100,total/FILES_MAX*100)+"%";
  $("rHint").textContent=l.length?`${fsize(total)} of 20 MB`:"or drop files here · up to 5 files, 20 MB in all";
}
const b64=file=>new Promise((ok,no)=>{ const r=new FileReader(); r.onload=()=>ok(String(r.result).split(",")[1]||""); r.onerror=()=>no(new Error("Couldn't read the file")); r.readAsDataURL(file); });
function attAdd(id,list){
  const l=ATT[id]=ATT[id]||[]; let msg="";
  for(const file of list){
    if(l.length>=FILES_PER_MSG){ msg=`Up to ${FILES_PER_MSG} files per message.`; break; }
    if(FILE_BLOCKED.test(file.name)){ msg=`${file.name}: Gmail doesn't allow this type of file.`; continue; }
    if(!file.size){ msg=`${file.name} is empty.`; continue; }
    if(file.size>FILE_MAX){ msg=`${file.name} is ${fsize(file.size)}. Files can be up to 10 MB each.`; continue; }
    if(l.reduce((a,f)=>a+f.size,0)+file.size>FILES_MAX){ msg=`${file.name} would take this message over 20 MB.`; continue; }
    const a={name:file.name,size:file.size,fid:"",err:""}; l.push(a);
    (async()=>{ try{ const r=await run("adminUpload",id,file.name,await b64(file)); a.fid=r.id; a.name=r.name; if(a.gone) run("adminDiscardUpload",id,r.id).catch(()=>{}); }
      catch(e){ a.err=e.message==="Request too large"?"Too big":"Didn't upload"; toast(`${file.name}: ${e.message||e}`); }
      attDraw(id); })();
  }
  if($("rErr")) $("rErr").textContent=msg;
  attDraw(id);
}
function attSetup(id){
  const drop=$("rDrop"); if(!drop) return;
  $("rPick").onclick=()=>$("rFile").click();
  $("rFile").onchange=e=>{ attAdd(id,e.target.files); e.target.value=""; };
  $("rFiles").onclick=e=>{ const btn=e.target.closest("button[data-rm]"); if(!btn) return;
    const l=ATT[id]||[], a=l.splice(Number(btn.dataset.rm),1)[0]; $("rErr").textContent="";
    if(a){ if(a.fid) run("adminDiscardUpload",id,a.fid).catch(()=>{}); else a.gone=true; }
    attDraw(id); };
  drop.ondragover=e=>{ e.preventDefault(); drop.classList.add("over"); };
  drop.ondragleave=e=>{ if(!drop.contains(e.relatedTarget)) drop.classList.remove("over"); };
  drop.ondrop=e=>{ e.preventDefault(); drop.classList.remove("over"); if(e.dataTransfer&&e.dataTransfer.files.length) attAdd(id,e.dataTransfer.files); };
  attDraw(id);
}
// "Clear" (Dashboard): items hidden for everyone until their sig changes (a new message, a new amount due…)
const isCleared=(k,sig)=>!!(D.cleared&&Object.prototype.hasOwnProperty.call(D.cleared,k)&&D.cleared[k]===String(sig));
async function clearItems(items,undo,btn){ if(btn) btn.disabled=true;
  try{ setData(await run("adminClear",items,!!undo)); toast(undo?"Brought back":items.length>1?"Cleared":"Cleared"); }catch(e){ fail(e); if(btn) btn.disabled=false; } }
function convos(){
  const m={}; D.messages.filter(isTalk).forEach(x=>{ (m[x.id]=m[x.id]||[]).push(x); });
  return Object.keys(m).map(id=>{ const list=m[id].sort((a,b)=>a.ts-b.ts); const last=list[list.length-1];
    const asked=last.from==="Client", done=asked&&isCleared("msg:"+id,last.ts);
    return { id:Number(id), list, last, needs:asked&&!done, done }; }).sort((a,b)=>(b.needs-a.needs)||(b.last.ts-a.last.ts));
}
const byId=id=>D.bookings.find(b=>b.id===Number(id));
const daysTo=b=>Math.round((fromKey(key(b.date))-fromKey(today()))/864e5);
const inDays=n=>n===0?"Today":n===1?"Tomorrow":n<0?`${-n} days ago`:`In ${n} days`;
const waiting=()=>{ const s=new Set(); convos().forEach(c=>{ if(c.needs) s.add(c.id); }); return s; };

function draw(){
  $("loading").classList.add("hidden");
  const n=waiting().size; $("msgBadge").innerHTML=n?`<span class="badge" aria-label="${n} waiting">${n}</span>`:"";
  const tn=teamNeeds().length; $("teamBadge").innerHTML=tn?`<span class="badge" aria-label="${tn} waiting">${tn}</span>`:"";
  ({overview:drawOverview,bookings:drawBookings,calendar:drawCal,messages:drawMessages,money:drawMoney,team:drawTeam,blocked:drawBlocked})[view]();
  show(view);
}

/* ---------- rows + quick actions ---------- */
// One-tap actions shown next to a booking: Confirm, Mark paid, Reply.
function quick(b,opts){
  opts=opts||{}; const out=[];
  if(b.status==="Unconfirmed") out.push(`<button type="button" class="qa go" data-act="confirm" data-bid="${b.id}">Confirm</button>`);
  if(bal(b)>0 && live(b)) out.push(`<button type="button" class="qa" data-act="pay" data-bid="${b.id}">Mark paid</button>`);
  if(opts.reply) out.push(`<button type="button" class="qa" data-act="reply" data-bid="${b.id}">Reply</button>`);
  return out.join("");
}
function rowHtml(b,sub,o){
  o=o||{};
  const d=pretty(b.date).replace(/, \d{4}$/,"");
  return `<div class="row"><button type="button" class="rowmain" data-id="${b.id}"${o.focus?` data-focus="${o.focus}"`:""}>
    <span class="when">${esc(d)}${o.soon?`<em>${esc(o.soon)}</em>`:""}</span>
    <span class="what"><b>${esc(b.evName||"(no name)")}</b>${sub?`<small>${esc(sub)}</small>`:""}${o.tags||""}</span>
    ${o.pill===false?"":`<span class="pill s-${esc(b.status)}">${esc(b.status)}</span>`}</button>
    ${o.actions?`<div class="side">${o.actions}</div>`:""}</div>`;
}
function bindRows(el){
  el.querySelectorAll("[data-id]").forEach(r=>r.onclick=()=>openBooking(Number(r.dataset.id),false,r.dataset.focus));
  el.querySelectorAll("[data-act]").forEach(btn=>btn.onclick=e=>{ e.stopPropagation(); act(btn.dataset.act,Number(btn.dataset.bid),btn); });
}
async function act(what,id,btn){
  const b=byId(id); if(!b) return;
  if(what==="reply") return openBooking(id,false,"msgs");
  if(what==="pay") return payDialog(b);
  if(what==="confirm"){ btn.disabled=true;
    try{ setData(await run("adminUpdate",id,{status:"Confirmed"})); toast(`#${id} confirmed`); }catch(e){ fail(e); btn.disabled=false; } }
}
function payDialog(b){
  $("payFor").textContent=`#${b.id} · ${b.evName} · ${money(bal(b))} still owed`;
  $("qAmt").value=bal(b)>0?bal(b):""; $("qMethod").selectedIndex=0;
  $("qDate").value=`${D.today.slice(6)}-${D.today.slice(0,2)}-${D.today.slice(3,5)}`;
  $("qPayForm").dataset.id=b.id; $("payDlg").showModal(); $("qAmt").focus();
}
$("qCancel").onclick=()=>$("payDlg").close();
$("qPayForm").onsubmit=async e=>{ e.preventDefault(); const id=Number(e.target.dataset.id), [py,pm,pd]=($("qDate").value||"").split("-");
  $("qSave").disabled=true;
  try{ setData(await run("adminAddPayment",id,{amount:$("qAmt").value,method:$("qMethod").value,date:py?`${pm}/${pd}/${py}`:"",note:""})); $("payDlg").close(); toast("Payment saved"); }
  catch(err){ fail(err); } $("qSave").disabled=false; };

/* ---------- overview ---------- */
// Collects every open issue per upcoming booking, so each booking shows once with tags.
// Each tag: [class, label, kind, sig]. Cleared tags go to issues.hidden so they can be brought back.
function issues(){
  const out=[], cs={}; out.hidden=[];
  convos().forEach(c=>cs[c.id]=c);
  const push=(b,all,score,d)=>{ const keep=[], gone=[];
    all.forEach(x=>(isCleared(x[2]+":"+b.id,x[3])?gone:keep).push(x));
    if(keep.length) out.push({b,t:keep,score,d}); if(gone.length) out.hidden.push({b,t:gone,d}); };
  upcoming().forEach(b=>{
    const d=daysTo(b);
    const all=[]; let score=1000-d;
    const c=cs[b.id]; if(c&&(c.needs||c.done)){ all.push(["msg","Message waiting","msg",c.last.ts]); if(c.needs) score+=2000; }
    if(b.status==="Unconfirmed") all.push(["","Not confirmed","unconf",1]);
    if(!b.signedAt && !/imported/i.test(b.notes)) all.push(["","Contract not signed","contract",1]);
    if(bal(b)>0 && d<=14){ all.push(["hot",`${money(bal(b))} due`,"due",bal(b)]); score+=500; }
    if(!b.staff && d<=21) all.push([d<=7?"hot":"","No staff","staff",d<=7?"hot":"soon"]);
    if(d<=7) score+=800;
    push(b,all,score,d);
  });
  // a message on a past or unknown booking still needs a reply
  convos().filter(c=>c.needs&&!out.some(x=>x.b.id===c.id)).forEach(c=>{ const b=byId(c.id); if(b) push(b,[["msg","Message waiting","msg",c.last.ts]],3000,daysTo(b)); });
  return out.sort((a,b)=>b.score-a.score);
}
function drawOverview(){
  const up=upcoming(), yr=String(today()).slice(0,4);
  const thisYear=D.bookings.filter(b=>live(b)&&String(key(b.date)).slice(0,4)===yr);
  const unconf=up.filter(b=>b.status==="Unconfirmed").length;
  const owed=up.reduce((s,b)=>s+Math.max(0,bal(b)),0);
  const next30=up.filter(b=>daysTo(b)<=30).length;
  $("stats").innerHTML=[
    [up.length,"Upcoming events","hero"],[next30,"In the next 30 days",""],[unconf,"Unconfirmed",""],
    [money(owed),"Still owed (upcoming)","gold"],[money(thisYear.reduce((s,b)=>s+b.paid,0)),yr+" collected",""],[thisYear.length,yr+" bookings",""]
  ].map(([v,l,c])=>`<div class="stat ${c}"><b>${v}</b><span>${l}</span></div>`).join("");
  const list=issues();
  $("attnCount").textContent=list.length?`${list.length} booking${list.length===1?"":"s"}`:"";
  const enc=(b,t)=>esc(JSON.stringify(t.map(x=>({key:x[2]+":"+b.id,sig:x[3]}))));
  $("attnList").innerHTML=list.slice(0,10).map(({b,t,d})=>rowHtml(b,"",{
    soon:inDays(d), focus:t.some(x=>x[2]==="msg")?"msgs":"", pill:false,
    tags:`<span class="tags">${t.map(([c,l])=>`<span class="tag ${c}">${esc(l)}</span>`).join("")}</span>`,
    actions:quick(b,{reply:t.some(x=>x[2]==="msg")})+`<button type="button" class="qa clr" data-clear="${enc(b,t)}" title="Hide these items until something changes">Clear</button>`})).join("")||`<div class="empty">All caught up.</div>`;
  const hid=list.hidden||[];
  $("attnHidden").innerHTML=hid.length?`<details><summary>Cleared (${hid.length})</summary>${hid.map(({b,t})=>`<div class="clrrow"><span>#${b.id} ${esc(b.evName||"")} · ${t.map(x=>esc(x[1])).join(", ")}</span><button type="button" class="qa clr" data-unclear="${enc(b,t)}">Bring back</button></div>`).join("")}</details>`:"";
  $("attnHidden").querySelectorAll("[data-unclear]").forEach(btn=>btn.onclick=()=>clearItems(JSON.parse(btn.dataset.unclear),true,btn));
  $("nextList").innerHTML=up.slice(0,8).map(b=>rowHtml(b,`${b.start}–${b.end} · ${b.vName||b.vAddr}`,{soon:daysTo(b)<=7?inDays(daysTo(b)):""})).join("")||`<div class="empty">No upcoming events.</div>`;
  bindRows($("nextList")); bindRows($("attnList"));
  $("attnList").querySelectorAll("[data-clear]").forEach(btn=>btn.onclick=e=>{ e.stopPropagation(); clearItems(JSON.parse(btn.dataset.clear),false,btn); });
}

/* ---------- bookings ---------- */
["fq","fwhen","fstatus","fpaid","ftype","fstaff"].forEach(id=>$(id).addEventListener("input",drawBookings));
function drawBookings(){
  const q=$("fq").value.trim().toLowerCase(), w=$("fwhen").value, st=$("fstatus").value, pd=$("fpaid").value, ty=$("ftype").value, sf=$("fstaff").value, t=today();
  const wait=waiting(), needTag=b=>wait.has(b.id)?` <span class="pill s-Unconfirmed">Needs reply</span>`:"";
  let list=D.bookings.filter(b=>{
    const k=key(b.date);
    if(w==="up"&&k<t) return false; if(w==="past"&&k>=t) return false;
    if(st==="_reply"){ if(!wait.has(b.id)) return false; } else if(st&&b.status!==st) return false; if(ty&&b.type!==ty) return false;
    if(pd==="owe"&&!(bal(b)>0)) return false; if(pd==="paid"&&bal(b)>0) return false;
    if(sf==="-"&&b.staff) return false; if(sf&&sf!=="-"&&b.staff.split(",").map(s=>s.trim()).indexOf(sf)===-1) return false;
    if(q&&![b.id,b.fn,b.ln,b.evName,b.vName,b.email,b.phone,b.vAddr].join(" ").toLowerCase().includes(q)) return false;
    return true;
  });
  list.sort((a,b)=>w==="up"?key(a.date)-key(b.date):key(b.date)-key(a.date));
  $("tbody").innerHTML=list.map(b=>`<tr data-id="${b.id}"><td><button type="button" class="idbtn" aria-label="Open booking ${b.id}, ${esc(b.fn+" "+b.ln)}">#${b.id}</button></td><td>${esc(pretty(b.date))}</td><td>${esc(b.fn+" "+b.ln)}${needTag(b)}</td>
    <td class="ev">${esc(b.evName)}</td><td>${esc(b.pkg.replace(" Package",""))}</td><td><span class="pill s-${esc(b.status)}">${esc(b.status)}</span></td>
    <td class="num">${money(b.total)}</td><td class="num ${bal(b)>0?"owe":""}">${money(bal(b))}</td><td>${esc(b.staff||"—")}</td></tr>`).join("")
    ||`<tr><td colspan="9" class="empty">No bookings match.</td></tr>`;
  $("tbody").querySelectorAll("tr[data-id]").forEach(r=>{ r.onclick=()=>openBooking(Number(r.dataset.id)); });
  // phone view: the same list as cards
  $("bcards").innerHTML=list.map(b=>rowHtml(b,`#${b.id} · ${b.fn} ${b.ln} · ${b.pkg.replace(" Package","")}`,{
    tags:`<span class="tags">${wait.has(b.id)?`<span class="tag hot">Needs reply</span>`:""}${bal(b)>0?`<span class="tag hot">${money(bal(b))} owed</span>`:`<span class="tag">Paid in full</span>`}<span class="tag">${esc(b.staff||"No staff")}</span></span>`,
    actions:quick(b)})).join("")||`<div class="empty">No bookings match.</div>`;
  bindRows($("bcards"));
  $("count").textContent=`${list.length} booking${list.length===1?"":"s"} · ${money(list.reduce((s,b)=>s+b.total,0))} total · ${money(list.reduce((s,b)=>s+Math.max(0,bal(b)),0))} owed`;
}

/* ---------- calendar ---------- */
const MONTH=new Intl.DateTimeFormat("en-US",{month:"long",year:"numeric"});
const DOW=new Intl.DateTimeFormat("en-US",{weekday:"short"});
$("calPrev").onclick=()=>{ calM.setMonth(calM.getMonth()-1); drawCal(); };
$("calNext").onclick=()=>{ calM.setMonth(calM.getMonth()+1); drawCal(); };
$("calToday").onclick=()=>{ const t=today(); calM=new Date(Math.floor(t/10000),Math.floor(t/100)%100-1,1); drawCal(); };
const k8=d=>d.getFullYear()*10000+(d.getMonth()+1)*100+d.getDate();
function drawCal(){
  $("calTitle").textContent=MONTH.format(calM);
  const start=new Date(calM); start.setDate(1-start.getDay());
  const blocked={}; D.blocked.forEach(x=>blocked[key(x.date)]=x.reason||"Blocked");
  const byDay={}; D.bookings.forEach(b=>{ (byDay[key(b.date)]=byDay[key(b.date)]||[]).push(b); });
  const chip=(b,long)=>`<button type="button" class="chip s-${esc(b.status)}" data-id="${b.id}" title="${esc(b.evName)}">${esc(b.start)} ${esc(b.evName)}${long?` · ${esc(b.vName||b.vAddr)}`:""}</button>`;
  let h=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"].map(d=>`<div class="dow">${d}</div>`).join("");
  for(let i=0;i<42;i++){
    const d=new Date(start); d.setDate(start.getDate()+i); const k=k8(d);
    const cls=["day"]; if(d.getMonth()!==calM.getMonth()) cls.push("out"); if(k===today()) cls.push("today"); if(blocked[k]) cls.push("blocked");
    h+=`<div class="${cls.join(" ")}" ${blocked[k]?`title="${esc(blocked[k])}"`:""}><span class="n">${d.getDate()}</span>${(byDay[k]||[]).map(b=>chip(b)).join("")}
      ${blocked[k]?`<span class="chip" style="background:none;color:var(--muted);cursor:default">⛔ ${esc(blocked[k])}</span>`:""}</div>`;
  }
  $("cal").innerHTML=h; bindRows($("cal"));
  // phone view: only the days in this month that have something on them
  const days=[], last=new Date(calM.getFullYear(),calM.getMonth()+1,0).getDate();
  for(let i=1;i<=last;i++){ const d=new Date(calM.getFullYear(),calM.getMonth(),i), k=k8(d); if(byDay[k]||blocked[k]) days.push([d,k]); }
  $("agenda").innerHTML=days.map(([d,k])=>`<div class="aday${k===today()?" today":""}"><div class="d"><small>${DOW.format(d)}</small><b>${d.getDate()}</b></div><div class="evs">
    ${(byDay[k]||[]).map(b=>chip(b,true)).join("")}${blocked[k]?`<span class="chip" style="background:none;color:var(--muted);cursor:default">⛔ Blocked · ${esc(blocked[k])}</span>`:""}</div></div>`).join("")
    ||`<div class="empty">Nothing booked or blocked in ${esc(MONTH.format(calM))}.</div>`;
  bindRows($("agenda"));
}

/* ---------- messages ---------- */
function drawMessages(){
  const cs=convos();
  $("convList").innerHTML=cs.map(c=>{ const b=byId(c.id)||{id:c.id,evName:"Booking #"+c.id,fn:"",ln:"",date:"",status:""};
    return `<div class="row"><button type="button" class="rowmain" data-id="${c.id}" data-focus="msgs"><span class="when">${esc(c.last.at.split(" ")[0])}</span>
      <span class="what"><b>${esc((b.fn+" "+b.ln).trim()||"Client")} · #${c.id} ${esc(b.evName)}</b><small>${esc((c.last.from==="Client"?"":"You: ")+c.last.text)}</small></span>
      ${c.needs?`<span class="pill s-Unconfirmed">Needs reply</span>`:c.done?`<span class="pill">Handled</span>`:""}</button>
      ${c.needs?`<div class="side"><button type="button" class="qa clr" data-handled="${c.id}" data-ts="${c.last.ts}" title="No reply needed">Mark handled</button></div>`:""}</div>`; }).join("")||`<div class="empty">No messages yet. Clients can message you from their booking portal.</div>`;
  bindRows($("convList"));
  $("convList").querySelectorAll("[data-handled]").forEach(btn=>btn.onclick=e=>{ e.stopPropagation(); clearItems([{key:"msg:"+btn.dataset.handled,sig:btn.dataset.ts}],false,btn); });
}

/* ---------- money ---------- */
const MON=new Intl.DateTimeFormat("en-US",{month:"short"});
const MONY=new Intl.DateTimeFormat("en-US",{month:"long",year:"numeric"});
function drawMoney(){
  const t=today(), y=Math.floor(t/10000), m=Math.floor(t/100)%100-1;
  // 12 months: the 5 before this one, this one, and the 6 after
  const months=[]; for(let i=-5;i<=6;i++){ const d=new Date(y,m+i,1); months.push({d,ym:d.getFullYear()*100+d.getMonth()+1,paid:0,owed:0,n:0}); }
  const idx={}; months.forEach((x,i)=>idx[x.ym]=i);
  D.bookings.filter(live).forEach(b=>{ const i=idx[Math.floor(key(b.date)/100)]; if(i===undefined) return;
    months[i].paid+=Math.min(b.paid,b.total); months[i].owed+=Math.max(0,bal(b)); months[i].n++; });
  const max=Math.max(1,...months.map(x=>x.paid+x.owed));
  const step=[100,250,500,1000,2500,5000,10000].find(s=>max/s<=4)||Math.ceil(max/4/1000)*1000, top=Math.ceil(max/step)*step;
  let grid=""; for(let v=step;v<=top;v+=step) grid+=`<div class="gridline" style="bottom:${v/top*100}%"><span>${money(v).replace(".00","")}</span></div>`;
  $("chart").innerHTML=grid+months.map((x,i)=>`<div class="bar${i===5?" now":""}" tabindex="0" data-i="${i}" aria-label="${MONYformat(x)}">
    ${x.paid?`<i class="p" style="height:${x.paid/top*100}%"></i>`:""}${x.owed?`<i class="o" style="height:${x.owed/top*100}%"></i>`:""}</div>`).join("");
  $("months").innerHTML=months.map((x,i)=>`<span class="${i===5?"now":""}">${MON.format(x.d)}</span>`).join("");
  $("chartTbl").innerHTML=`<thead><tr><th>Month</th><th class="num">Events</th><th class="num">Paid</th><th class="num">Still owed</th></tr></thead><tbody>`+
    months.map(x=>`<tr style="cursor:default"><td>${MONY.format(x.d)}</td><td class="num">${x.n}</td><td class="num">${money(x.paid)}</td><td class="num">${money(x.owed)}</td></tr>`).join("")+`</tbody>`;
  const tip=$("tip"), card=$("chart").parentElement;
  $("chart").querySelectorAll(".bar").forEach(bar=>{
    const x=months[Number(bar.dataset.i)];
    const showTip=()=>{ tip.innerHTML=`<b>${MONY.format(x.d)}</b><div><span><i style="background:var(--c-paid)"></i>Paid</span><span>${money(x.paid)}</span></div><div><span><i style="background:var(--c-owed)"></i>Still owed</span><span>${money(x.owed)}</span></div><div><span>Events</span><span>${x.n}</span></div>`;
      tip.classList.remove("hidden"); const r=bar.getBoundingClientRect(), c=card.getBoundingClientRect();
      const left=Math.min(Math.max(8,r.left-c.left+r.width/2-tip.offsetWidth/2),c.width-tip.offsetWidth-8);
      tip.style.left=left+"px"; tip.style.top=Math.max(8,r.top-c.top+r.height-(x.paid+x.owed)/top*r.height-tip.offsetHeight-10)+"px"; };
    bar.onmouseenter=showTip; bar.onfocus=showTip; bar.onclick=showTip;
    bar.onmouseleave=()=>tip.classList.add("hidden"); bar.onblur=()=>tip.classList.add("hidden");
  });
  const up=upcoming(), yr=String(y);
  const owed=up.reduce((s,b)=>s+Math.max(0,bal(b)),0), soon=up.filter(b=>daysTo(b)<=30).reduce((s,b)=>s+Math.max(0,bal(b)),0);
  const ytd=D.bookings.filter(b=>live(b)&&String(key(b.date)).slice(0,4)===yr);
  $("mStats").innerHTML=[[money(owed),"Still owed (all upcoming)","hero"],[money(soon),"Due in the next 30 days","gold"],
    [money(ytd.reduce((s,b)=>s+b.paid,0)),yr+" collected",""],[money(ytd.reduce((s,b)=>s+b.total,0)),yr+" booked",""],
    [money(ytd.reduce((s,b)=>s+(b.tip||0),0)),yr+" tips",""]]
    .map(([v,l,c])=>`<div class="stat ${c}"><b>${v}</b><span>${l}</span></div>`).join("");
  const due=up.filter(b=>bal(b)>0);
  $("dueCount").textContent=due.length?`${due.length} booking${due.length===1?"":"s"}`:"";
  $("dueList").innerHTML=due.map(b=>{ const d=daysTo(b);
    return rowHtml(b,`${b.fn} ${b.ln} · ${money(b.paid)} of ${money(b.total)} paid`,{soon:inDays(d),
      tags:`<span class="tags"><span class="tag ${d<=14?"hot":""}">${money(bal(b))} owed</span></span>`,actions:quick(b)}); }).join("")||`<div class="empty">Every upcoming booking is paid in full.</div>`;
  bindRows($("dueList"));
  drawPromos();
}

/* ---------- promo codes ---------- */
const promoOffText=p=>p.type==="percent"?`${+p.amount}% off`:`${money(p.amount)} off`;
function drawPromos(){
  const list=(D.promos||[]).slice().sort((a,b)=>(b.problem?0:1)-(a.problem?0:1)||String(b.created).localeCompare(String(a.created)));
  const live=list.filter(p=>!p.problem).length;
  $("promoCount").textContent=list.length?`${live} active`:"";
  $("promoList").innerHTML=list.map(p=>{
    const used=D.bookings.filter(b=>String(b.coupon||"").toUpperCase()===p.code);
    const state=p.problem?(!p.active?"Paused":/expired/.test(p.problem)?"Expired":"Used up"):"Active";
    const pill=state==="Active"?"s-Confirmed":state==="Paused"?"s-Completed":"s-Cancelled";
    const sub=[promoOffText(p), `${p.uses} use${p.uses===1?"":"s"}${p.maxUses?` of ${p.maxUses}`:""}`, p.expires?`expires ${pretty(p.expires)}`:"no expiry", p.note].filter(Boolean).join(" · ");
    return `<div class="row"><div class="rowmain" style="cursor:default"><span class="when" style="color:var(--accent);font-weight:800;letter-spacing:.04em">${esc(p.code)}</span>
      <span class="what"><b>${esc(promoOffText(p))}</b><small>${esc(sub)}</small>${used.length?`<span class="tags">${used.slice(0,4).map(b=>`<button type="button" class="tag" data-id="${b.id}" style="border:0;cursor:pointer">#${b.id} ${esc(b.evName)}</button>`).join("")}${used.length>4?`<span class="tag">+${used.length-4} more</span>`:""}</span>`:""}</span>
      <span class="pill ${pill}">${state}</span></div>
      <div class="side"><button type="button" class="qa" data-promo="${esc(p.code)}" data-on="${p.active?"0":"1"}">${p.active?"Pause":"Turn on"}</button></div></div>`;
  }).join("")||`<div class="empty">No promo codes yet. Create one above.</div>`;
  $("promoList").querySelectorAll("[data-id]").forEach(t=>t.onclick=()=>openBooking(Number(t.dataset.id)));
  $("promoList").querySelectorAll("[data-promo]").forEach(btn=>btn.onclick=async()=>{ btn.disabled=true;
    try{ setData(await run("adminPromoActive",btn.dataset.promo,btn.dataset.on==="1")); toast(btn.dataset.on==="1"?btn.dataset.promo+" is on":btn.dataset.promo+" paused"); }catch(e){ fail(e); btn.disabled=false; } });
}
$("prType").onchange=()=>{ $("prAmt").max=$("prType").value==="percent"?"100":""; };
$("prType").onchange();
$("promoForm").onsubmit=async e=>{ e.preventDefault();
  const code=$("prCode").value.trim().toUpperCase(), ex=$("prExp").value, [y,m,d]=ex?ex.split("-"):[];
  if((D.promos||[]).some(p=>p.code===code)){ toast("There's already a code named "+code); return; }
  $("prSave").disabled=true;
  try{ setData(await run("adminPromoSave",{code,type:$("prType").value,amount:$("prAmt").value,expires:ex?`${m}/${d}/${y}`:"",maxUses:$("prMax").value,note:$("prNote").value}));
    $("promoForm").reset(); $("prType").onchange(); toast(code+" created"); }
  catch(err){ fail(err); } $("prSave").disabled=false; };
function MONYformat(x){ return `${MONY.format(x.d)}: ${money(x.paid)} paid, ${money(x.owed)} still owed, ${x.n} event${x.n===1?"":"s"}`; }

/* ---------- blocked ---------- */
function drawBlocked(){
  const list=[...D.blocked].sort((a,b)=>key(a.date)-key(b.date)).filter(x=>key(x.date)>=today());
  $("blockList").innerHTML=list.map(x=>`<div class="row"><div class="rowmain" style="cursor:default"><span class="when">${esc(pretty(x.date).replace(/, \d{4}$/,""))}</span><span class="what"><b>${esc(x.reason||"Blocked")}</b><small>${esc(pretty(x.date))}</small></span></div>
    <div class="side"><button type="button" class="qa" data-un="${esc(x.date)}">Unblock</button></div></div>`).join("")||`<div class="empty">No upcoming blocked dates.</div>`;
  $("blockList").querySelectorAll("[data-un]").forEach(b=>b.onclick=async()=>{ if(!confirm(`Unblock ${b.dataset.un}? Clients will be able to book it again.`)) return; b.disabled=true; try{ setData(await run("adminUnblock",b.dataset.un)); toast("Date unblocked"); }catch(e){fail(e); b.disabled=false;} });
}
$("blockForm").onsubmit=async e=>{ e.preventDefault(); const v=$("bDate").value; if(!v) return;
  const [y,m,d]=v.split("-"); const date=`${m}/${d}/${y}`;
  if(D.bookings.some(b=>live(b)&&b.date===date) && !confirm("There's already a booking on this date. Block it anyway?")) return;
  try{ setData(await run("adminBlock",date,$("bReason").value)); $("blockForm").reset(); toast("Blocked "+date); }catch(err){fail(err);} };

/* ---------- booking drawer ---------- */
const METHODS=["Credit card (Square)","PayPal","Stripe","Cash","Check","Zelle","Venmo","Other"];
let opener=null;
function openBooking(id,keep,focus){
  const b=byId(id); if(!b) return; if(!keep){ opener=document.activeElement; } cur=id; if(!keep) saveState();
  menu(false); document.querySelector("header").inert=true; document.querySelector("main").inert=true;
  const scroll=keep&&$("dscroll")?$("dscroll").scrollTop:0;
  const sched=(D.scheduled||[]).filter(m=>m.id===id&&!m.kind).sort((a,c)=>a.at-c.at);
  const recent=Date.now()-14*864e5, emSched=(D.scheduled||[]).filter(m=>m.id===id&&m.kind&&(m.status==="Scheduled"||m.at>recent)).sort((a,c)=>a.at-c.at);
  const conv=convos().find(c=>c.id===id);
  const pays=D.payments.filter(p=>p.id===id), thread=D.messages.filter(m=>m.id===id).sort((a,c)=>a.ts-c.ts);
  const staff=b.staff.split(",").map(s=>s.trim()).filter(Boolean);
  const [y,m,d]=[D.today.slice(6),D.today.slice(0,2),D.today.slice(3,5)];
  const dd=daysTo(b);
  $("drawer").innerHTML=`<div class="dscroll" id="dscroll">
    <div class="dh"><div><h2 id="dTitle">#${b.id} · ${esc(b.evName)}</h2><p>${esc(pretty(b.date))} · ${esc(b.start)}–${esc(b.end)} · ${esc(b.type)}${dd>=0&&dd<=60?` · <b style="color:var(--accent)">${esc(inDays(dd))}</b>`:""}</p></div>
      <button type="button" class="x" id="dClose" aria-label="Close">×</button></div>
    <div class="f" style="margin-bottom:4px;gap:16px">
      <label>Status<select id="dStatus">${D.statuses.map(s=>`<option ${s===b.status?"selected":""}>${s}</option>`).join("")}</select></label>
      <fieldset><legend>Staff</legend><div class="checks">${[...new Set(D.staff.concat(staff))].map(s=>`<label><input type="checkbox" class="dStaff" value="${esc(s)}" ${staff.includes(s)?"checked":""}> ${esc(s)}</label>`).join("")}</div></fieldset>
      <div class="savebar"><button type="button" class="btn" id="dSave" disabled>Save</button><span class="unsaved" id="dDirty"></span></div>
    </div>
    ${crewHtml(b)}
    <div class="sec"><h3>Client & event</h3><dl>
      <dt>Client</dt><dd>${esc(b.fn+" "+b.ln)}</dd>
      <dt>Email</dt><dd><a href="mailto:${esc(b.email)}">${esc(b.email)}</a></dd>
      <dt>Phone</dt><dd><a href="tel:${esc(b.phone.replace(/[^\d+]/g,""))}">${esc(b.phone)}</a></dd>
      <dt>Venue</dt><dd>${b.vName?esc(b.vName)+"<br>":""}<a href="https://maps.google.com/?q=${encodeURIComponent(b.vAddr+" "+b.vZip)}">${esc(b.vAddr)} ${esc(b.vZip)}</a></dd>
      <dt>Arrive / leave</dt><dd>${esc(b.arrive||"—")} / ${esc(b.depart||"—")}</dd>
      <dt>Package</dt><dd>${esc([b.pkg,b.print,b.xtime].filter(Boolean).join(" · "))}</dd>
      ${b.coupon?`<dt>Promo code</dt><dd><b style="color:var(--accent)">${esc(b.coupon)}</b>${(()=>{ const p=(D.promos||[]).find(x=>x.code===String(b.coupon).toUpperCase()); return p?` · ${esc(promoOffText(p))}`:""; })()}</dd>`:""}
      ${b.ref?`<dt>Referral</dt><dd><b style="color:var(--accent)">${esc(b.ref)}</b></dd>`:""}
      <dt>Round-trip miles</dt><dd>${esc(b.miles||"—")}</dd>
      <dt>Booked</dt><dd>${esc(b.created)}</dd>
      ${b.notes?`<dt>Notes</dt><dd>${esc(b.notes)}</dd>`:""}
    </dl></div>
    ${D.prices?editForm(b):""}
    <div class="sec" id="pays"><h3>Payments</h3>
      <div class="money"><div><b>${money(b.total)}</b><span>Total${b.tip>0?` (incl. ${money(b.tip)} tip)`:""}</span></div><div><b>${money(b.paid)}</b><span>Paid</span></div>${b.status==="Cancelled"?`<div><b>${money(b.paid)}</b><span>Kept (cancelled)</span></div>`:`<div><b class="${bal(b)>0?"owe":""}">${money(bal(b))}</b><span>Balance</span></div>`}</div>
      ${pays.length?`<table class="paytbl" style="margin-bottom:10px"><tbody>${pays.map(p=>`<tr style="cursor:default"><td>${esc(p.date)}</td><td>${esc(p.method)}</td><td>${esc(p.note)}</td><td class="num ${p.amount<0?"owe":""}">${money(p.amount)}</td></tr>`).join("")}</tbody></table>`:""}
      <div class="btns" style="margin-bottom:12px"><button type="button" class="btn ghost" id="bInvoice">Download invoice PDF</button></div>
      <form class="f" id="payForm">
        <label style="flex:1 1 110px">Type<select id="pType" style="width:100%"><option value="pay">Payment</option><option value="tip">Tip</option><option value="refund">Refund</option></select></label>
        <label style="flex:1 1 100px">Amount<input type="number" id="pAmt" name="payment-amount" min="0.01" step="0.01" inputmode="decimal" style="width:100%" required value="${bal(b)>0?bal(b):""}"></label>
        <label style="flex:1 1 150px">Method<select id="pMethod" style="width:100%">${METHODS.map(x=>`<option>${x}</option>`).join("")}</select></label>
        <label style="flex:1 1 140px">Date<input type="date" id="pDate" name="payment-date" value="${y}-${m}-${d}" style="width:100%"></label>
        <label style="flex:1 1 140px">Note<input type="text" id="pNote" name="payment-note" autocomplete="off" maxlength="300" style="width:100%"></label>
        <button class="btn" type="submit">Add payment</button>
      </form></div>
    <div class="sec"><h3>Contract</h3>${b.signedAt?`<p style="margin:0">Signed by <b>${esc(b.signer)}</b> on ${esc(b.signedAt)}${b.pdf?` · <a href="${esc(b.pdf)}" target="_blank" rel="noopener">Open signed PDF</a>`:""}</p>`:`<p style="color:var(--muted);margin:0">Not signed${/imported/i.test(b.notes)?" here (signed in BoothBook if it was a past booking)":""}.</p>`}</div>
    <div class="sec"><h3>Template & details</h3><dl>
      <dt>Template</dt><dd>${tplName(b.template)}${b.templateText?`<br><small style="color:var(--muted)">${esc(b.templateText)}</small>`:""}</dd>
      <dt>On-site contact</dt><dd>${esc([b.onsiteName,b.onsitePhone].filter(Boolean).join(" · ")||"—")}</dd>
      <dt>Guests</dt><dd>${esc(b.guests||"—")}</dd>
      <dt>Setup notes</dt><dd>${esc(b.setupNotes||"—")}</dd>
      <dt>Confirmed</dt><dd>${esc(b.detailsAt||"Not yet")}</dd></dl></div>
    <div class="sec"><h3>Email the client</h3><div class="btns">
      <button type="button" class="btn ghost" data-send="portal">Booking link</button>
      <button type="button" class="btn ghost" data-send="contract">Sign contract</button>
      <button type="button" class="btn ghost" data-send="template"${b.print==="Template Design Print-out"?"":` disabled title="Only for bookings with the Template Design Print-out"`}>Choose template</button>
      <button type="button" class="btn ghost" data-send="details">Confirm details</button>
      <button type="button" class="btn ghost" data-send="invoice">Invoice</button>
      <button type="button" class="btn ghost" data-send="payment">Payment reminder</button></div>
      <p class="hint" style="margin:10px 0 0;color:var(--muted);font-size:13px">Each button shows you the email first. Then send it now or schedule it.${b.print==="Template Design Print-out"?"":" Choose template is off because this booking has a "+esc(b.print||"different print option")+"."}</p>
      ${emSched.length?`<div id="emSched"><h4>Scheduled emails</h4>${emSched.map(m=>`<div class="later-e ${m.status==="Scheduled"?"":"bad"}"><div><b>${esc(EM_LABEL[m.kind]||m.text)}</b><small>${m.status==="Scheduled"?"Sends "+esc(etTime(m.at)):esc(m.status)+" · "+esc(etTime(m.at))+(m.note?" · "+esc(m.note):"")}</small></div>
        ${m.status==="Scheduled"?`<div class="acts"><button type="button" class="linkbtn" data-emresched="${m.row}">Preview or change time</button><button type="button" class="linkbtn" data-unsched="${m.row}">Cancel</button></div>`:""}</div>`).join("")}</div>`:""}</div>
    <div class="sec"><h3>Notes</h3>
      <div class="f"><label style="width:100%">Admin notes (only you)<textarea id="nAdmin" name="admin-notes">${esc(b.adminNotes)}</textarea></label>
      <label style="width:100%">Team notes (shown to your team in their portal and emails)<textarea id="nTeam" name="team-notes">${esc(b.teamNotes)}</textarea></label>
      <button type="button" class="btn" id="nSave">Save notes</button></div></div>
    <div class="sec" id="msgs"><h3>Messages</h3>${conv&&conv.needs?`<div class="handled"><span>Waiting for your reply.</span> <button type="button" class="qa clr" id="bHandled">Mark handled (no reply needed)</button></div>`:conv&&conv.done?`<div class="handled"><span>Marked handled.</span> <button type="button" class="qa clr" id="bUnhandled">Undo</button></div>`:""}
      <div class="thread">${thread.map(x=>!isTalk(x)?`<div class="mnote">✉ ${esc(x.text)} · ${esc(x.at)}</div>`
        :`<div class="bubble ${x.from==="Client"?"":"me"}"><small>${esc(x.from==="Client"?b.fn:"You")} · ${esc(x.at)}${x.via==="Email"?" · by email":x.via==="Scheduled"?" · scheduled":x.via==="Sheet"?" · from the sheet":""}</small>${esc(x.text)}${fileChips(x.files,true)}</div>`).join("")||`<div class="empty">No messages.</div>`}</div>
      ${sched.length?`<div class="sched"><h4>Scheduled</h4>${sched.map(m=>`<div class="bubble me later ${m.status!=="Scheduled"?"bad":""}"><small>${m.status==="Scheduled"?"Sends":esc(m.status)} · ${esc(etTime(m.at))}${m.note?" · "+esc(m.note):""}</small>${esc(m.text)}${fileChips(m.files,true)}
        ${m.status==="Scheduled"?`<button type="button" class="linkbtn" data-resched="${m.row}">Change time</button><button type="button" class="linkbtn" data-unsched="${m.row}">Cancel</button>`:""}</div>`).join("")}</div>`:""}
      <div class="f"><label style="width:100%">Reply (emails ${esc(b.email)} and shows in their portal)<textarea id="rText" name="reply" maxlength="2000"></textarea></label>
      <div class="attz" id="rDrop">
        <button type="button" class="attb" id="rPick">📎 Attach files</button>
        <span class="atth" id="rHint"></span>
        <input type="file" id="rFile" multiple hidden>
        <div class="files" id="rFiles"></div>
        <div class="meter" id="rMeter" aria-hidden="true"><i></i></div>
        <div class="aterr" id="rErr" role="status"></div>
      </div>
      <button type="button" class="btn" id="rSend">Send reply</button>
      <span class="or">or</span>
      <label style="flex:0 1 220px">Send later at<input type="datetime-local" id="rAt" name="send-at" style="width:100%"></label>
      <button type="button" class="btn ghost" id="rLater">Schedule</button></div></div>
    <div class="sec"><h3>Delete booking</h3>
      <p style="margin:0 0 10px;color:var(--muted);font-size:14px">For test bookings. Removes the booking, its messages and payments for good. To keep a record of a real booking, set Status to Cancelled instead.</p>
      <button type="button" class="btn ghost danger" id="bDelete">Delete booking #${b.id}</button></div>
    </div>
    <div class="dbar">
      ${b.status==="Unconfirmed"?`<button type="button" class="btn" id="bConfirm">Confirm booking</button>`:""}
      ${bal(b)>0&&live(b)?`<button type="button" class="btn ${b.status==="Unconfirmed"?"ghost":""}" id="bPay">Record payment</button>`:""}
      ${D.prices?`<button type="button" class="btn ghost" id="bEdit">Edit</button>`:""}
      <button type="button" class="btn ghost" id="bReply">Reply</button>
      <a class="btn ghost" href="tel:${esc(b.phone.replace(/[^\d+]/g,""))}" style="text-decoration:none;text-align:center">Call</a>
    </div>`;
  $("drawer").classList.remove("hidden"); $("scrim").classList.remove("hidden"); document.body.style.overflow="hidden";
  $("dscroll").scrollTop=scroll;
  if(focus==="msgs"){ $("msgs").scrollIntoView(); if(!keep) $("rText").focus({preventScroll:true}); } else if(!keep) $("dClose").focus();
  $("dClose").onclick=closeDrawer;
  if($("bHandled")) $("bHandled").onclick=e=>clearItems([{key:"msg:"+id,sig:conv.last.ts}],false,e.currentTarget);
  if($("bUnhandled")) $("bUnhandled").onclick=e=>clearItems([{key:"msg:"+id,sig:conv.last.ts}],true,e.currentTarget);
  document.querySelectorAll(".tplname").forEach(x=>x.onclick=()=>showTpl(x));
  $("bDelete").onclick=e=>{ const typed=prompt(`Delete booking #${id} (${b.fn} ${b.ln}, ${b.date}) for good?${b.paid?`\nIts ${money(b.paid)} in recorded payments will be removed too.`:""}\nThis cannot be undone. Type ${id} to confirm.`);
    if(typed===null) return; if(typed.trim()!==String(id)){ toast("Not deleted: the number didn't match"); return; }
    const btn=e.currentTarget; btn.disabled=true;
    run("adminDeleteBooking",id,typed.trim()).then(d=>{ closeDrawer(); setData(d); toast(`Booking #${id} deleted`); }).catch(err=>{ fail(err); btn.disabled=false; }); };
  const busy=async(btn,fn)=>{ btn.disabled=true; try{ await fn(); }catch(e){ fail(e); } btn.disabled=false; };
  if($("bConfirm")) $("bConfirm").onclick=e=>busy(e.target,async()=>{ setData(await run("adminUpdate",id,{status:"Confirmed"})); toast(`#${id} confirmed`); });
  if($("bPay")) $("bPay").onclick=()=>{ $("pays").scrollIntoView({behavior:"smooth"}); $("pAmt").focus({preventScroll:true}); };
  if(D.prices) wireEdit(b,busy);
  $("bReply").onclick=()=>{ $("msgs").scrollIntoView({behavior:"smooth"}); $("rText").focus({preventScroll:true}); };
  // Status and Staff save together with one Save button (no autosave on every click).
  const staffNow=()=>[...document.querySelectorAll(".dStaff:checked")].map(x=>x.value).join(", ");
  const staffWas=staff.join(", ");
  const dDirty=()=>{ const ch=[]; if($("dStatus").value!==b.status) ch.push("status"); if(staffNow()!==staffWas) ch.push("staff");
    $("dSave").disabled=!ch.length; $("dDirty").textContent=ch.length?"Not saved yet":""; return ch.length; };
  $("dStatus").onchange=dDirty; document.querySelectorAll(".dStaff").forEach(c=>c.onchange=dDirty);
  $("dSave").onclick=e=>{ const st=$("dStatus").value, v=staffNow(), f={};
    if(st!==b.status){ if(st==="Cancelled"&&!confirm(`Cancel booking #${id}? The date ${b.date} will open up for new bookings.`)) return; f.status=st; }
    if(v!==staffWas) f.staff=v;
    const btn=e.currentTarget; btn.textContent="Saving…"; $("dDirty").textContent="";
    busy(btn,async()=>{ try{ setData(await run("adminUpdate",id,f)); toast("Saved"+(f.status?" · "+f.status:"")+(f.staff!==undefined?(v?" · staff: "+v:" · staff cleared"):"")); }
      finally{ if(document.body.contains(btn)){ btn.textContent="Save"; dDirty(); } } }); };
  wireCrew(b,busy);
  $("bInvoice").onclick=async e=>{ const btn=e.currentTarget, was=btn.textContent; btn.disabled=true; btn.textContent="Preparing PDF…";
    try{ const r=await run("adminInvoicePdf",id);
      const bin=atob(r.pdf), bytes=new Uint8Array(bin.length); for(let i=0;i<bin.length;i++) bytes[i]=bin.charCodeAt(i);
      const url=URL.createObjectURL(new Blob([bytes],{type:"application/pdf"})), a=document.createElement("a");
      a.href=url; a.download=r.name||`Invoice ${id}.pdf`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(url),30000);
    }catch(err){ toast(/Unknown action/.test(err.message)?"The invoice download needs the latest Google Script version.":"Couldn't make the PDF: "+err.message); }
    btn.disabled=false; btn.textContent=was; };
  $("payForm").onsubmit=e=>{ e.preventDefault(); const btn=e.submitter||e.target.querySelector("button");
    const [py,pm,pd]=($("pDate").value||"").split("-");
    const refund=$("pType").value==="refund";
    if(refund&&!confirm(`Record a refund of ${money(Number($("pAmt").value)||0)} to ${b.fn} ${b.ln}? This only records it: send the money back through ${$("pMethod").value} yourself.`)) return;
    const tip=$("pType").value==="tip";
    busy(btn,async()=>{ setData(await run("adminAddPayment",id,{amount:$("pAmt").value,method:$("pMethod").value,date:py?`${pm}/${pd}/${py}`:"",note:$("pNote").value,refund,tip})); toast(refund?"Refund recorded":tip?"Tip recorded":"Payment added"); }); };
  $("pType").onchange=e=>{ const r=e.target.value==="refund", t=e.target.value==="tip"; $("pAmt").value=r?(b.paid>0?b.paid:""):t?"":(bal(b)>0?bal(b):""); $("pAmt").max=r?b.paid:"";
    e.target.closest("form").querySelector("button[type=submit]").textContent=r?"Record refund":t?"Add tip":"Add payment"; };
  $("nSave").onclick=e=>busy(e.target,async()=>{ setData(await run("adminUpdate",id,{adminNotes:$("nAdmin").value,teamNotes:$("nTeam").value})); toast("Notes saved"); });
  if(!D.scheduled){ $("rAt").closest("label").remove(); $("rLater").remove(); document.querySelector("#msgs .or").remove(); }
  else {
    const soon=new Date(Date.now()+864e5); soon.setHours(9,0,0,0);   // default: tomorrow 9:00 AM
    const loc=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}T${String(d.getHours()).padStart(2,"0")}:${String(d.getMinutes()).padStart(2,"0")}`;
    $("rAt").value=loc(soon); $("rAt").min=loc(new Date());
    $("rLater").onclick=e=>{ const text=$("rText").value.trim(), at=new Date($("rAt").value).getTime();
      if(!attReady(id)) return;
      if(!text&&!attIds(id).length){ toast("Write the message first"); $("rText").focus(); return; }
      if(!(at>Date.now()+60000)){ toast("Pick a time at least a minute from now"); $("rAt").focus(); return; }
      busy(e.target,async()=>{ const d=await run("adminScheduleReply",id,text,at,attIds(id)); ATT[id]=[]; setData(d); toast("Scheduled for "+etTime(at)); }); };
    document.querySelectorAll("[data-resched]").forEach(btn=>btn.onclick=()=>{ const m=sched.find(x=>x.row===Number(btn.dataset.resched)); if(m) openEmail(b,"",{row:m.row,at:m.at,reply:m.text}); });
    document.querySelectorAll("[data-emresched]").forEach(btn=>btn.onclick=()=>{ const m=emSched.find(x=>x.row===Number(btn.dataset.emresched)); if(m) openEmail(b,m.kind,{row:m.row,at:m.at}); });
    document.querySelectorAll("[data-unsched]").forEach(btn=>btn.onclick=()=>{ if(!confirm("Cancel this scheduled message? It won't be sent.")) return;
      busy(btn,async()=>{ setData(await run("adminCancelScheduled",id,Number(btn.dataset.unsched))); toast("Scheduled message cancelled"); }); });
  }
  $("rSend").onclick=e=>{ if(!attReady(id)) return; if(!$("rText").value.trim()&&!attIds(id).length) return;
    busy(e.target,async()=>{ const d=await run("adminReply",id,$("rText").value,attIds(id)); ATT[id]=[]; setData(d); toast("Reply sent"); }); };
  attSetup(id);
  document.querySelectorAll("[data-send]").forEach(btn=>btn.onclick=()=>openEmail(b,btn.dataset.send));
}
/* ---------- edit a booking ---------- */
const EVENT_TYPES=["Baby Shower","Corporate Event","Family Event","Graduation","Holiday & Theme Party","Other","Restaurant, Nightclub or Bar Event","University or Member Event","Wedding"];
const keyOf=(tbl,name)=>Object.keys(tbl).find(k=>tbl[k][0]===name)||"";
const isoDate=d=>{ const m=/^(\d{2})\/(\d{2})\/(\d{4})$/.exec(d||""); return m?`${m[3]}-${m[1]}-${m[2]}`:""; };
// What the booking had, as price keys (the sheet stores display names)
function editWas(b){ const P=D.prices; return { pkg:keyOf(P.packages,b.pkg), print:keyOf(P.prints,b.print),
  times:String(b.xtime||"").split(", ").map(n=>keyOf(P.times,n)).filter(Boolean), miles:Math.max(0,parseFloat(b.miles)||0) }; }
// Same sums as the back end (price_ in Code.gs), so the preview matches what gets saved
function editPrice(s,promo){ const P=D.prices; let sub=0;
  if(P.packages[s.pkg]) sub+=P.packages[s.pkg][1]; if(P.prints[s.print]) sub+=P.prints[s.print][1];
  s.times.forEach(t=>{ if(P.times[t]) sub+=P.times[t][1]; });
  let off=0; if(promo&&sub>0){ off=promo.type==="percent"?sub*Math.min(100,promo.amount)/100:promo.amount; off=Math.round(Math.min(sub,Math.max(0,off))*100)/100; }
  const fee=Math.round(Math.max(0,s.miles-P.freeMiles)*P.perMile*100)/100;
  return Math.round((sub-off+fee)*100)/100; }
function editPromo(b){ if(!b.coupon) return null;
  const p=(D.promos||[]).find(x=>x.code===String(b.coupon).toUpperCase()); if(p) return p;
  const gap=Math.round((editPrice(editWas(b),null)-(b.total-(b.tip||0)))*100)/100; return gap>0?{type:"amount",amount:gap}:null; }
function editForm(b,isNew){
  const P=D.prices, w=editWas(b), types=EVENT_TYPES.includes(b.type)||!b.type?EVENT_TYPES:[b.type,...EVENT_TYPES];
  const inp=(id,label,val,extra="",grow="1 1 140px")=>`<label style="flex:${grow}">${label}<input type="text" id="${id}" value="${esc(val)}" autocomplete="off" style="width:100%" ${extra}></label>`;
  return `${isNew?`<div class="edit" id="editSec">`:`<details class="sec edit" id="editSec"><summary><h3>Edit booking</h3><span>Change what the client submitted</span></summary>`}
    <form id="editForm" novalidate>${isNew?`<div class="f"><label style="flex:1 1 180px">Status<select id="eStatus" style="width:100%"><option>Unconfirmed</option><option selected>Confirmed</option></select></label></div>`:""}
      <h4>Event</h4><div class="f">
        <label style="flex:1 1 150px">Date<input type="date" id="eDate" value="${isoDate(b.date)}" required style="width:100%"></label>
        <label style="flex:1 1 180px">Event type<select id="eType" style="width:100%">${isNew?`<option value="">Choose…</option>`:""}${types.map(t=>`<option ${t===b.type?"selected":""}>${esc(t)}</option>`).join("")}</select></label>
        ${inp("eName","Event name",b.evName,'maxlength="150" required',"1 1 100%")}
        ${inp("eStart","Start",b.start,'maxlength="20" placeholder="7:00 pm" required',"1 1 100px")}
        ${inp("eEnd","End",b.end,'maxlength="20" placeholder="11:00 pm"',"1 1 100px")}
        ${inp("eArrive","Arrive",b.arrive,'maxlength="20" placeholder="5:30 pm"',"1 1 100px")}
        ${inp("eDepart","Leave",b.depart,'maxlength="20" placeholder="12:00 am"',"1 1 100px")}</div>
      <h4>Venue</h4><div class="f">
        ${inp("eVName","Venue name",b.vName,'maxlength="150"',"1 1 100%")}
        ${inp("eVAddr","Address",b.vAddr,'maxlength="300" required',"3 1 220px")}
        ${inp("eVZip","ZIP",b.vZip,'maxlength="20" inputmode="numeric" required',"1 1 90px")}
        <label style="flex:1 1 90px">Round-trip miles<input type="number" id="eMiles" value="${esc(b.miles===""||b.miles==null?"":b.miles)}" min="0" max="1000" step="0.1" inputmode="decimal" style="width:100%"></label></div>
      <h4>Client</h4><div class="f">
        ${inp("eFn","First name",b.fn,'maxlength="80" required')}
        ${inp("eLn","Last name",b.ln,'maxlength="80" required')}
        <label style="flex:2 1 200px">Email<input type="email" id="eEmail" value="${esc(b.email)}" maxlength="200" required autocomplete="off" style="width:100%"></label>
        ${inp("ePhone","Phone",b.phone,'maxlength="40" inputmode="tel" required')}
        ${inp("eStreet","Street",b.street||"",'maxlength="200"',"3 1 220px")}
        ${inp("eZip","ZIP",b.zip||"",'maxlength="20" inputmode="numeric"',"1 1 90px")}</div>
      <h4>Package</h4><div class="f">
        <label style="flex:1 1 180px">Package<select id="ePkg" style="width:100%" ${isNew?"required":""}>${w.pkg?"":`<option value="" selected>${esc(isNew?"Choose…":b.pkg||"None")}</option>`}${Object.keys(P.packages).map(k=>`<option value="${k}" ${k===w.pkg?"selected":""}>${esc(P.packages[k][0])} (${money(P.packages[k][1])})</option>`).join("")}</select></label>
        <label style="flex:1 1 220px">Prints<select id="ePrint" style="width:100%" ${isNew?"required":""}>${w.print?"":`<option value="" selected>${esc(isNew?"Choose…":b.print||"None")}</option>`}${Object.keys(P.prints).map(k=>`<option value="${k}" ${k===w.print?"selected":""}>${esc(P.prints[k][0])} (${money(P.prints[k][1])})</option>`).join("")}</select></label>
        <fieldset style="flex:1 1 100%"><legend>Extra time</legend><div class="checks">${Object.keys(P.times).map(k=>`<label><input type="checkbox" class="eTime" value="${k}" ${w.times.includes(k)?"checked":""}> ${esc(P.times[k][0].replace(/^Additional Time \((.*)\)$/,"$1"))} (${money(P.times[k][1])})</label>`).join("")}</div></fieldset>
        ${isNew?`<label style="flex:1 1 160px">Promo code<input type="text" id="eCoupon" maxlength="30" autocomplete="off" style="width:100%;text-transform:uppercase"></label>
        <label style="flex:2 1 220px">How they found you<input type="text" id="eRef" maxlength="150" autocomplete="off" placeholder="e.g. phone call, referral" style="width:100%"></label>`:""}
        <label style="flex:1 1 120px">Tip for attendants<input type="number" id="eTip" value="${b.tip>0?b.tip:""}" min="0" max="2000" step="0.01" inputmode="decimal" placeholder="0.00" style="width:100%"></label></div>
      <p class="etotal" id="eTotal" aria-live="polite"></p>
      <div class="f" style="align-items:center;gap:14px">
        ${isNew?`<label class="echeck"><input type="checkbox" id="eNotify" checked> Email the client their booking confirmation, invoice and booking link (you'll see it first)</label>`
          :`<label class="echeck"><input type="checkbox" id="eNotify"> Email ${esc(b.email)} the updated booking and invoice (you'll see it first)</label>
        ${b.signedAt?`<label class="echeck"><input type="checkbox" id="eResign"> Ask them to sign the updated contract (their signature on file is cleared; the old PDF is kept in admin notes)</label>`:""}`}
        <span style="flex:1"></span>
        <button type="button" class="btn ghost" id="eCancel">Cancel</button>
        <button type="submit" class="btn" id="eSave">${isNew?"Create booking":"Save changes"}</button></div>
      <p class="emsg" id="eMsg" role="alert"></p>
    </form>${isNew?"</div>":"</details>"}`;
}
function editValues(){
  const [y,m,d]=($("eDate").value||"").split("-"), v=x=>$(x).value.trim();
  const f={ date:y?`${m}/${d}/${y}`:"", type:$("eType").value, evName:v("eName"), start:v("eStart"), end:v("eEnd"), arrive:v("eArrive"), depart:v("eDepart"),
    vName:v("eVName"), vAddr:v("eVAddr"), vZip:v("eVZip"), fn:v("eFn"), ln:v("eLn"), email:v("eEmail"), phone:v("ePhone"), street:v("eStreet"), zip:v("eZip"),
    times:[...document.querySelectorAll(".eTime:checked")].map(x=>x.value) };
  if($("ePkg").value) f.pkg=$("ePkg").value; if($("ePrint").value) f.print=$("ePrint").value;
  if($("eMiles").dataset.touched&&$("eMiles").value!=="") f.miles=$("eMiles").value;
  f.tip=Math.max(0,Math.round((Number($("eTip").value)||0)*100)/100);
  return f;
}
function wireEdit(b,busy){
  const sec=$("editSec"), form=$("editForm"), w=editWas(b), promo=editPromo(b);
  $("eMiles").addEventListener("input",e=>{ e.target.dataset.touched="1"; });
  const show=()=>{ const f=editValues(), s={pkg:f.pkg||w.pkg, print:f.print||w.print, times:f.times, miles:f.miles!==undefined?Math.max(0,Number(f.miles)||0):w.miles};
    const moved=f.miles===undefined&&(f.vAddr!==b.vAddr||f.vZip!==b.vZip);
    const tipSame=Math.abs(f.tip-(b.tip||0))<0.005;
    const same=s.pkg===w.pkg&&s.print===w.print&&s.times.join()===w.times.join()&&s.miles===w.miles&&tipSame;
    const t=same?b.total:Math.round(((s.pkg===w.pkg&&s.print===w.print&&s.times.join()===w.times.join()&&s.miles===w.miles?b.total-(b.tip||0):editPrice(s,promo))+f.tip)*100)/100;
    $("eTotal").innerHTML=same?`Total stays <b>${money(b.total)}</b>`:`New total <b>${money(t)}</b> (was ${money(b.total)})`+
      (b.paid>0?` · balance after save <b>${money(Math.round((t-b.paid)*100)/100)}</b>`:"")+(b.coupon?` · promo ${esc(b.coupon)} still applies`:"")+(moved?`<br><small>New venue: the miles and travel fee will be worked out again from Google Maps when you save.</small>`:"");
    $("eNotify").checked=$("eNotify").dataset.touched?$("eNotify").checked:!(same&&!moved&&f.date===b.date);
    if($("eResign")&&!$("eResign").dataset.touched){ const keys=["date","start","end","vName","vAddr","vZip","fn","ln"];
      $("eResign").checked=!same||moved||keys.some(k=>String(f[k]||"")!==String(b[k]||"")); }
    if($("eResign")&&$("eResign").checked){ $("eNotify").checked=true; $("eNotify").disabled=true; } else $("eNotify").disabled=false; };
  if($("eResign")) $("eResign").addEventListener("change",e=>{ e.target.dataset.touched="1"; });
  form.oninput=show; form.onchange=show; $("eNotify").onchange=e=>{ e.target.dataset.touched="1"; };
  $("bEdit").onclick=()=>{ sec.open=true; sec.scrollIntoView({behavior:"smooth"}); $("eDate").focus({preventScroll:true}); };
  $("eCancel").onclick=()=>{ form.reset(); delete $("eNotify").dataset.touched; delete $("eMiles").dataset.touched; if($("eResign")) delete $("eResign").dataset.touched; $("eMsg").textContent=""; show(); sec.open=false; };
  form.onsubmit=e=>{ e.preventDefault(); $("eMsg").textContent="";
    const bad=[...form.querySelectorAll("input,select")].find(x=>!x.checkValidity());
    if(bad){ $("eMsg").textContent=`Check “${(bad.closest("label")||{}).firstChild?.textContent?.trim()||"this field"}”.`; bad.focus(); return; }
    const f=editValues(), notify=$("eNotify").checked, resign=!!($("eResign")&&$("eResign").checked);
    const save=async force=>{ try{ return await run("adminEditBooking",b.id,f,{notify,force,resign,preview:true}); }
      catch(err){ if(String(err.message)==="DATE_TAKEN"&&!force){
          if(confirm(`${f.date} is already booked or blocked. Save this booking on that date anyway?`)) return save(true);
          $("eMsg").textContent="Not saved: that date is already booked or blocked."; return null; }
        $("eMsg").textContent="Not saved: "+err.message; return null; } };
    busy($("eSave"),async()=>{ const d=await save(false); if(!d) return;
      const ed=d.edit||{}; setData(d);
      toast(!ed.changed||!ed.changed.length?"No changes to save":`#${b.id} updated`+(ed.newTotal!==ed.oldTotal?` · total ${money(ed.newTotal)}`:"")+(ed.sentTo?` · emailed ${ed.sentTo}`:"")+(ed.resign?" · contract opened for signing":"")+(ed.milesNote?` · ${ed.milesNote}`:""));
      if(ed.email&&byId(b.id)) openEmail(byId(b.id),ed.email,{after:true}); }); };
  show();
}
// New booking taken by phone or email: same form, empty, in the drawer
const BLANK={id:"",date:"",type:"",evName:"",start:"",end:"",arrive:"",depart:"",vName:"",vAddr:"",vZip:"",miles:"",fn:"",ln:"",email:"",phone:"",street:"",zip:"",pkg:"",print:"",xtime:"",total:0,paid:0,coupon:"",signedAt:""};
function openNewBooking(){
  if(!D||!D.prices){ toast("Adding bookings needs the latest Google Script version."); return; }
  opener=document.activeElement; cur=null; menu(false); document.querySelector("header").inert=true; document.querySelector("main").inert=true;
  $("drawer").innerHTML=`<div class="dscroll" id="dscroll"><div class="dh"><div><h2 id="dTitle">New booking</h2><p>For a client who booked by phone or email</p></div>
    <button type="button" class="x" id="dClose" aria-label="Close">×</button></div>${editForm(BLANK,true)}</div>`;
  $("drawer").classList.remove("hidden"); $("scrim").classList.remove("hidden"); document.body.style.overflow="hidden";
  $("dClose").onclick=closeDrawer; $("eDate").focus();
  const form=$("editForm"), miles=$("eMiles");
  miles.addEventListener("input",()=>{ miles.dataset.touched="1"; });
  const show=()=>{ const f=editValues(); if(!f.pkg||!f.print){ $("eTotal").textContent="Choose a package and prints to see the total."; return; }
    const promo=(D.promos||[]).find(x=>x.code===$("eCoupon").value.trim().toUpperCase())||null;
    const t=editPrice({pkg:f.pkg,print:f.print,times:f.times,miles:f.miles!==undefined?Math.max(0,Number(f.miles)||0):0},promo)+f.tip;
    $("eTotal").innerHTML=`Total <b>${money(t)}</b>`+(f.miles===undefined?" plus travel, worked out from the venue address by Google Maps":"")+(promo?` · promo ${esc(promo.code)} applied`:""); };
  form.oninput=show; form.onchange=show; show();
  $("eCancel").onclick=closeDrawer;
  form.onsubmit=e=>{ e.preventDefault(); $("eMsg").textContent="";
    const bad=[...form.querySelectorAll("input,select")].find(x=>!x.checkValidity()) || (!$("eType").value&&$("eType"));
    if(bad){ $("eMsg").textContent=`Check “${(bad.closest("label")||{}).firstChild?.textContent?.trim()||"this field"}”.`; bad.focus(); return; }
    const v=editValues(), f={eventType:v.type,evName:v.evName,date:v.date,start:v.start,end:v.end,arrive:v.arrive,depart:v.depart,vName:v.vName,vAddr:v.vAddr,vZip:v.vZip,
      fn:v.fn,ln:v.ln,email:v.email,phone:v.phone,street:v.street,zip:v.zip,pkg:v.pkg,print:v.print,times:v.times,coupon:$("eCoupon").value.trim(),ref:$("eRef").value.trim(),tip:v.tip};
    const opts={status:$("eStatus").value,notify:$("eNotify").checked,miles:v.miles,preview:true};
    const save=async force=>{ try{ return await run("adminCreateBooking",f,{...opts,force}); }
      catch(err){ if(String(err.message)==="DATE_TAKEN"&&!force){
          if(confirm(`${f.date} is already booked or blocked. Add this booking on that date anyway?`)) return save(true);
          $("eMsg").textContent="Not saved: that date is already booked or blocked."; return null; }
        $("eMsg").textContent="Not saved: "+err.message; return null; } };
    const btn=$("eSave"); btn.disabled=true;
    save(false).then(d=>{ btn.disabled=false; if(!d) return; const c=d.created||{}; setData(d); if(c.id){ openBooking(c.id); toast(`Booking #${c.id} added`+(c.sentTo?` · emailed ${c.sentTo}`:"")); if(c.email&&byId(c.id)) openEmail(byId(c.id),c.email,{after:true}); } }); };
}
// A time shown in the business time zone, e.g. "Thu, Dec 3, 9:00 AM ET"
const etTime=ms=>new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",weekday:"short",month:"short",day:"numeric",hour:"numeric",minute:"2-digit"}).format(new Date(ms))+" ET";
function closeDrawer(){ if(cur&&unsavedDrawer()&&!confirm("You have changes you haven't saved. Close without saving?")) return; cur=null; $("drawer").classList.add("hidden"); $("scrim").classList.add("hidden"); document.body.style.overflow="";
  document.querySelector("header").inert=false; document.querySelector("main").inert=false; saveState();
  if(opener&&document.contains(opener)) opener.focus(); opener=null; }

/* ---------- keep tab and open booking in the URL (survives reload) ---------- */
function saveState(){ const q=new URLSearchParams(); if(view!=="overview") q.set("v",view); if(cur) q.set("b",String(cur)); const s=q.toString(); try{ history.replaceState(null,"",location.pathname+(s?"?"+s:"")); }catch(e){} }
function restore(){ const p=new URLSearchParams(location.search); const v=p.get("v"); if(v&&v!=="login"&&$("v-"+v)) view=v; draw(); const b=p.get("b"); if(b&&byId(b)) openBooking(Number(b)); }
$("scrim").onclick=closeDrawer;
$("newBooking").onclick=openNewBooking;
document.addEventListener("keydown",e=>{ if(e.key==="Escape"){ if(document.querySelector("dialog[open]")) return; if(cur) closeDrawer(); menu(false); } });

/* ---------- team ----------
   D.team: people on the Team tab. D.crew: one row per worker per event (pay, reply, clock times, report, paid).
   A worker on a booking's Staff list with no crew row yet is "Waiting" at their usual pay. */
const member=n=>(D.team||[]).find(m=>m.name===n);
const staffNames=b=>String(b.staff||"").split(",").map(s=>s.trim()).filter(Boolean);
function crewOf(b,n){ const x=(D.crew||[]).find(c=>c.id===b.id&&c.name===n); if(x) return x; const m=member(n);
  return {id:b.id,name:n,pay:m?m.pay:0,reply:m&&m.owner?"Confirmed":"Waiting",arrived:"",setup:"",done:"",photo:"",report:"",paid:"",virtual:true}; }
const replyPill=r=>`<span class="pill ${r==="Can't make it"||r==="Request declined"?"r-no":"r-"+esc(r)}">${esc(r)}</span>`;
// Shift requests waiting on you, and upcoming events someone turned down.
function teamNeeds(){
  if(!D.crew) return [];
  const out=[];
  D.crew.forEach(c=>{ const b=byId(c.id); if(!b||!live(b)||key(b.date)<today()) return;
    if(c.reply==="Requested"&&!staffNames(b).includes(c.name)) out.push({kind:"ask",b,c});
    if(c.reply==="Can't make it"&&staffNames(b).includes(c.name)) out.push({kind:"no",b,c}); });
  return out.sort((x,y)=>key(x.b.date)-key(y.b.date));
}
// Events that have happened (or were marked done) and aren't paid yet, per worker. You (the owner) are left out.
function payOwed(){
  const by={};
  D.bookings.filter(b=>live(b)&&key(b.date)<=today()).forEach(b=>staffNames(b).forEach(n=>{ const m=member(n); if(!m||m.owner) return;
    const c=crewOf(b,n); if(c.reply==="Can't make it"||c.paid||!(c.pay>0)) return; if(key(b.date)===today()&&!c.done) return;
    (by[n]=by[n]||[]).push({b,c}); }));
  return by;
}
/* Print designs a client can choose (name -> image file prefix, "|p" = portrait). Copied from SETS in /booking/booking.js: update both together. */
const TPL_FILES={"Ivory Script":"wedding-ivory-script","Champagne Toast":"wedding-champagne-toast","Navy & Gold":"wedding-navy-and-gold","Sage Garden":"wedding-sage-garden","Black Tie":"wedding-black-tie","Blush Linen":"wedding-blush-linen","Modern Serif":"wedding-modern-serif|p","Monogram Crest":"wedding-monogram-crest|p","Gilded Frame":"wedding-gilded-frame|p","Emerald Frame":"wedding-emerald-frame|p","Confetti Pop":"birthday-confetti-pop","Party Streamers":"birthday-party-streamers","Midnight Sparkle":"birthday-midnight-sparkle","Echo":"birthday-echo","Retro Sunset":"birthday-retro-sunset","Marquee Lights":"birthday-marquee-lights","Sprinkles":"birthday-sprinkles|p","Terrazzo":"birthday-terrazzo|p","Party Ticket":"birthday-party-ticket|p","Bunting Party":"birthday-bunting-party|p","Papercut Pines":"holiday-papercut-pines","Fireworks":"holiday-fireworks","Evergreen Wreath":"holiday-evergreen-wreath","Midnight Clock":"holiday-midnight-clock","Harvest Moon":"holiday-harvest-moon","Nordic Knit":"holiday-nordic-knit|p","Candy Stripe":"holiday-candy-stripe|p","Frost":"holiday-frost|p","Gift Tag":"holiday-gift-tag|p","Apothecary":"holiday-apothecary|p","Diploma":"graduation-diploma","Chalk Notes":"graduation-chalk-notes","Felt Pennant":"graduation-felt-pennant","Gold Tassel":"graduation-gold-tassel","Graduate Stack":"graduation-graduate-stack","Embossed Seal":"graduation-embossed-seal","Varsity Letter":"graduation-varsity-letter|p","Composition Book":"graduation-composition-book|p","Library Card":"graduation-library-card|p","Commencement":"graduation-commencement|p","Muslin Swaddle":"babyshower-muslin-swaddle","Letter Beads":"babyshower-letter-beads","Gingham":"babyshower-gingham-label","Alphabet Blocks":"babyshower-alphabet-blocks","Nursery Mobile":"babyshower-nursery-mobile","Oh Baby":"babyshower-oh-baby","Christening Lace":"babyshower-christening-lace|p","Cross-Stitch":"babyshower-cross-stitch|p","Baby's Breath":"babyshower-babys-breath|p","Airmail Reveal":"babyshower-airmail|p","Lobby Sign":"corporate-lobby-sign","Step and Repeat":"corporate-step-and-repeat","Velvet Rope":"corporate-velvet-rope","Letter Board":"corporate-letter-board","Dinner Menu":"corporate-dinner-menu","Color Chip":"corporate-color-chip","Annual Report":"corporate-annual-report","Lanyard Badge":"corporate-lanyard-badge|p","Leather Folio":"corporate-leather-folio|p","Brass Plaque":"corporate-brass-plaque|p"};
// The chosen design's name as a button that pops up the design, in the photo count the client picked ("Name · 2 photos").
function tplName(v){
  const mm=/^(.*) · (\d) photos?$/.exec(v||""), f=mm&&TPL_FILES[mm[1]]; if(!f) return esc(v||"Not chosen");
  const [file,shape]=f.split("|");
  return `<button type="button" class="linkbtn tplname" data-tpl="/images/templates/${file}-${mm[2]}.webp" data-shape="${shape||"l"}">${esc(v)}</button>`;
}
function showTpl(btn){
  $("tplDlgTitle").textContent=btn.textContent; $("tplDlg").classList.toggle("port",btn.dataset.shape==="p");
  $("tplDlgImg").src=btn.dataset.tpl; $("tplDlgImg").alt=btn.textContent+" design"; $("tplDlgOpen").href=btn.dataset.tpl;
  $("tplDlg").showModal();
}
$("tplDlgClose").onclick=()=>$("tplDlg").close();
$("tplDlg").addEventListener("click",e=>{ if(e.target===$("tplDlg")) $("tplDlg").close(); });
function crewHtml(b){
  const names=staffNames(b); if(!names.length||!D.crew) return "";
  return `<div class="sec"><h3>Team on this event</h3><div class="crew">${names.map(n=>{ const c=crewOf(b,n), m=member(n);
    const times=[c.arrived&&"arrived "+c.arrived,c.setup&&"set up "+c.setup,c.done&&"done "+c.done].filter(Boolean).join(" · ");
    return `<div class="cm"><b>${esc(n)}</b>${replyPill(c.reply)}${m&&m.owner?"":`<label style="display:flex;gap:6px;align-items:center">Pay $<input type="number" min="0" max="5000" step="1" class="crPay" data-n="${esc(n)}" value="${c.pay}"></label>
      ${c.paid?`<small>Paid ${esc(c.paid)}</small> <button type="button" class="qa crPaid" data-n="${esc(n)}" data-v="0">Undo paid</button>`:key(b.date)<today()||c.done?`<button type="button" class="qa crPaid" data-n="${esc(n)}" data-v="1">Mark paid</button>`:""}`}
      ${times?`<small>${esc(times)}</small>`:""}${c.photo?`<a href="https://drive.google.com/file/d/${encodeURIComponent(c.photo)}/view" target="_blank" rel="noopener">Setup photo</a>`:""}
      ${c.report?`<small style="flex-basis:100%">Report (${esc(c.report)}): ${esc(c.prints||"?")} prints, paper left: ${esc(c.paper||"?")}${c.issues?". Issues: "+esc(c.issues):""}${c.restock?". Restock: "+esc(c.restock):""}</small>`:""}</div>`; }).join("")}</div>
    <div class="savebar"><button type="button" class="btn" id="crSave" disabled>Save pay</button><span class="unsaved" id="crDirty"></span></div>
    <p class="hint" style="margin:8px 0 0;color:var(--muted);font-size:13px">Change pay, then tap Save pay. Workers see their pay, the event details, the packing list and your team notes. They never see prices or what the client paid.</p></div>`;
}
function wireCrew(b,busy){
  const pays=[...document.querySelectorAll(".crPay")], changed=()=>pays.filter(i=>Number(i.value)!==Number(i.defaultValue));
  const crDirty=()=>{ if(!$("crSave")) return; const n=changed().length; $("crSave").disabled=!n; $("crDirty").textContent=n?"Not saved yet":""; };
  pays.forEach(i=>i.oninput=crDirty);
  if($("crSave")) $("crSave").onclick=e=>{ const btn=e.currentTarget, list=changed(); if(!list.length) return; btn.textContent="Saving…"; $("crDirty").textContent="";
    busy(btn,async()=>{ try{ let d; for(const i of list) d=await run("adminCrewSet",b.id,i.dataset.n,{pay:i.value}); setData(d);
      toast(list.map(i=>`${i.dataset.n}: ${money(Number(i.value))}`).join(" · ")); }
      finally{ if(document.body.contains(btn)){ btn.textContent="Save pay"; crDirty(); } } }); };
  document.querySelectorAll(".crPaid").forEach(x=>x.onclick=()=>busy(x,async()=>{ setData(await run("adminCrewSet",b.id,x.dataset.n,{paid:x.dataset.v==="1"})); toast(x.dataset.v==="1"?"Marked paid":"Paid removed"); }));
}
let tEditing="";
function drawTeam(){
  if(!D.team){ $("tPeople").innerHTML=`<div class="empty">The team needs the latest Google Script version.</div>`; return; }
  const need=teamNeeds(); $("tNeedCount").textContent=need.length?`(${need.length})`:"";
  $("tNeed").innerHTML=need.map(x=>rowHtml(x.b,x.kind==="ask"?`${x.c.name} can work this · pay ${money(x.c.pay)}${staffNames(x.b).length?" · already on it: "+staffNames(x.b).join(", "):""}`:`${x.c.name} can't make it. Pick someone else.`,{
    soon:inDays(daysTo(x.b)),pill:false,actions:x.kind==="ask"?`<button type="button" class="qa go" data-ok="${x.b.id}" data-n="${esc(x.c.name)}">Approve</button><button type="button" class="qa" data-dec="${x.b.id}" data-n="${esc(x.c.name)}">Decline</button>`:""})).join("")
    ||`<div class="empty">Nothing waiting. Shift requests and "can't make it" replies show here.</div>`;
  const owed=payOwed(), names=Object.keys(owed).sort();
  $("tOwed").innerHTML=names.map(n=>{ const l=owed[n], sum=l.reduce((s,x)=>s+x.c.pay,0);
    return `<div class="row"><div class="rowmain" style="cursor:default"><span class="what"><b>${esc(n)} · ${money(sum)}</b><small>${l.map(x=>`${esc(pretty(x.b.date).replace(/, \d{4}$/,""))} ${esc(x.b.evName)} ${money(x.c.pay)}`).join(" · ")}</small></span></div>
      <div class="side"><button type="button" class="qa go" data-paid="${esc(n)}">Mark paid</button></div></div>`; }).join("")||`<div class="empty">Nobody is owed anything.</div>`;
  const reps=(D.crew||[]).filter(c=>c.report&&byId(c.id)).sort((a,c)=>key(byId(c.id).date)-key(byId(a.id).date)).slice(0,12);
  $("tReports").innerHTML=reps.map(c=>rowHtml(byId(c.id),`${c.name}: ${c.prints||"?"} prints · paper left: ${c.paper||"?"}${c.issues?" · Issues: "+c.issues:""}${c.restock?" · Restock: "+c.restock:""}`,{pill:false,
    tags:c.issues||c.restock?`<span class="tags">${c.issues?`<span class="tag hot">Issue</span>`:""}${c.restock?`<span class="tag">Restock</span>`:""}</span>`:""})).join("")||`<div class="empty">No reports yet. Workers send one after each event.</div>`;
  const up=m=>D.bookings.filter(b=>live(b)&&key(b.date)>=today()&&staffNames(b).includes(m.name)).length;
  $("tPeople").innerHTML=D.team.map(m=>`<div class="row"><div class="rowmain" style="cursor:default"><span class="what"><b>${esc(m.name)}${m.owner?" (you)":""}</b>
    <small>${esc([m.email||"No email, so they can't sign in",m.phone,"Pay "+money(m.pay)+" per event",up(m)+" upcoming"].filter(Boolean).join(" · "))}</small>
    ${m.active?"":`<span class="tags"><span class="tag">Not active</span></span>`}</span></div>
    <div class="side"><button type="button" class="qa" data-edit="${esc(m.name)}">Edit</button></div></div>`).join("");
  bindRows($("tNeed")); bindRows($("tReports"));
  $("tNeed").querySelectorAll("[data-ok],[data-dec]").forEach(btn=>btn.onclick=async e=>{ e.stopPropagation(); const ok=!!btn.dataset.ok, id=Number(btn.dataset.ok||btn.dataset.dec);
    if(!ok&&!confirm(`Decline ${btn.dataset.n}'s request? They'll get a short email saying it's covered.`)) return;
    btn.disabled=true; try{ setData(await run("adminShiftDecide",id,btn.dataset.n,ok)); toast(ok?`${btn.dataset.n} is on #${id}`:"Request declined"); }catch(err){ fail(err); btn.disabled=false; } });
  $("tOwed").querySelectorAll("[data-paid]").forEach(btn=>btn.onclick=async()=>{ const n=btn.dataset.paid, l=owed[n], sum=l.reduce((s,x)=>s+x.c.pay,0);
    if(!confirm(`Mark ${money(sum)} for ${l.length} event${l.length===1?"":"s"} paid to ${n}? This only records it: pay them yourself.`)) return;
    btn.disabled=true; try{ setData(await run("adminCrewPaid",n,l.map(x=>x.b.id))); toast(`${n} marked paid`); }catch(err){ fail(err); btn.disabled=false; } });
  $("tPeople").querySelectorAll("[data-edit]").forEach(btn=>btn.onclick=()=>{ const m=member(btn.dataset.edit); tEditing=m.name;
    $("tName").value=m.name; $("tName").readOnly=true; $("tEmail").value=m.email; $("tPhone").value=m.phone; $("tPay").value=m.pay; $("tActive").checked=m.active; $("tWelcome").checked=false;
    $("tSave").textContent="Save changes"; $("tCancel").classList.remove("hidden"); $("tForm").scrollIntoView({behavior:"smooth",block:"center"}); $("tEmail").focus({preventScroll:true}); });
}
function tReset(){ tEditing=""; $("tForm").reset(); $("tName").readOnly=false; $("tSave").textContent="Add person"; $("tCancel").classList.add("hidden"); }
$("tCancel").onclick=tReset;
$("tForm").onsubmit=async e=>{ e.preventDefault(); $("tSave").disabled=true;
  try{ setData(await run("adminTeamSave",{name:$("tName").value,email:$("tEmail").value,phone:$("tPhone").value,pay:$("tPay").value,active:$("tActive").checked,welcome:$("tWelcome").checked,isNew:!tEditing}));
    toast(tEditing?"Saved":`${$("tName").value.trim()} added`+($("tWelcome").checked&&$("tEmail").value?" and emailed":"")); tReset(); }
  catch(err){ fail(err); } $("tSave").disabled=false; };

load();

// Add to Event List: builds the line for content/events.txt, copies it and opens the list on GitHub
const EV_MONTHS=["January","February","March","April","May","June","July","August","September","October","November","December"];
EV_MONTHS.forEach(m=>$("evMonth").add(new Option(m,m)));
function evFileName(){ return $("evFileWrap").style.display==="none" ? $("evPick").value : $("evFile").value.trim(); }
function evThumb(){ const o=$("evPick").selectedOptions[0]; const t=$("evThumb"); const n=$("evOrient"); if(o&&o.dataset.thumb&&$("evFileWrap").style.display==="none"){ t.src=o.dataset.thumb; t.style.display="block"; n.textContent=o.dataset.port?"Portrait print: it goes in the gallery's portrait section and can show on the Magic Mirror page. Everywhere else uses landscape prints only.":"Landscape print: it shows in the gallery and everywhere else on the site."; n.style.display="block"; } else { t.style.display="none"; n.style.display="none"; } }
async function evLoad(){
  let items=[]; try{ const r=await fetch("/app/unlisted.json",{cache:"no-store"}); if(r.ok) items=await r.json(); }catch(err){}
  const sel=$("evPick"); sel.innerHTML="";
  items.forEach(it=>{ const o=new Option(it.file,it.file); o.dataset.thumb=it.thumb; o.dataset.port=it.port?"1":""; sel.add(o); });
  const none=!items.length;
  $("evPickWrap").style.display=none?"none":""; $("evNone").style.display=none?"block":"none"; $("evFileWrap").style.display=none?"":"none";
  evThumb(); evShow();
}
function evLine(){ const f=evFileName(), n=$("evName").value.trim(), m=$("evMonth").value, y=$("evYear").value.trim(), t=$("evType").value;
  const parts=[f||"photo-file.jpg", n, m&&y?`${m} ${y}`:"", t]; while(parts.length>1&&!parts[parts.length-1]) parts.pop(); return parts.join(" | "); }
function evShow(){ $("evLine").textContent=evLine(); }
["evFile","evName","evMonth","evYear","evType","evPick"].forEach(id=>$(id).addEventListener("input",evShow));
$("evPick").addEventListener("change",()=>{ evThumb(); evShow(); });
$("evBtn").onclick=()=>{ const d=new Date(); $("evForm").reset(); $("evMonth").value=EV_MONTHS[d.getMonth()]; $("evYear").value=d.getFullYear(); $("evMsg").textContent=""; evShow(); $("evDlg").showModal(); evLoad().then(()=>($("evFileWrap").style.display==="none"?$("evName"):$("evFile")).focus()); };
$("evCancel").onclick=()=>$("evDlg").close();
$("evForm").onsubmit=async e=>{ e.preventDefault();
  const f=evFileName();
  if(!/\.(jpe?g|png)$/i.test(f)){ $("evMsg").textContent="Type the photo's file name exactly as uploaded, ending in .jpg or .png."; return; }
  if($("evMonth").value&&!/^\d{4}$/.test($("evYear").value.trim())){ $("evMsg").textContent="Add the year, like 2026."; return; }
  const line=evLine(); let copied=false;
  try{ await navigator.clipboard.writeText(line); copied=true; }catch(err){}
  window.open("https://github.com/lpowell98/magic-mirror-site/edit/main/content/events.txt","_blank","noopener");
  if(copied){ $("evDlg").close(); toast("Line copied. Paste it at the top of the list, then Commit changes."); }
  else $("evMsg").textContent="Copy the line above, paste it at the top of the list, then Commit changes.";
};

/* ---------- email preview popup ----------
   Every "Email the client" button, and the email after New booking / Edit booking, opens this first:
   the exact email, then Send now or Schedule for later. Also used to change the time of anything scheduled.
   Scheduled emails are built on the day they send, so balances and progress are current then. */
const EM_LABEL={portal:"Booking link",contract:"Sign contract",template:"Choose template",details:"Confirm details",invoice:"Invoice",payment:"Payment reminder",
  welcome:"Booking confirmation",updated:"Booking updated",resign:"Sign updated contract"};
const pad2=n=>String(n).padStart(2,"0");
function etParts(ms){ const o={}; new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"})
  .formatToParts(new Date(ms)).forEach(x=>o[x.type]=x.value); return {y:+o.year,m:+o.month,d:+o.day,h:+o.hour%24,mi:+o.minute}; }
// A date and time on the Boston clock, as milliseconds.
function etMs(y,m,d,h,mi){ const want=Date.UTC(y,m-1,d,h,mi); let t=want;
  for(let i=0;i<2;i++){ const p=etParts(t); t+=want-Date.UTC(p.y,p.m-1,p.d,p.h,p.mi); } return t; }
function emPicks(b){
  const n=etParts(Date.now()), out=[], add=(label,ms)=>{ if(ms>Date.now()+60000) out.push([label,ms]); };
  add("Tomorrow 9 AM",etMs(n.y,n.m,n.d+1,9,0));
  const dow=new Date(Date.UTC(n.y,n.m-1,n.d)).getUTCDay(); add("Monday 9 AM",etMs(n.y,n.m,n.d+((8-dow)%7||7),9,0));
  const k=key(b.date); if(k){ const y=Math.floor(k/10000),m=Math.floor(k/100)%100,d=k%100;
    add("2 weeks before the event",etMs(y,m,d-14,9,0)); add("1 week before the event",etMs(y,m,d-7,9,0)); }
  return out;
}
let EMC=null;
function emSetWhen(ms){ const p=etParts(ms); $("emD").value=`${p.y}-${pad2(p.m)}-${pad2(p.d)}`; $("emT").value=`${pad2(p.h)}:${pad2(p.mi)}`; }
function emMode(){ const later=!!(EMC&&EMC.o.row)||document.querySelector('input[name="emWhen"]:checked').value==="later";
  $("emWhen").classList.toggle("hidden",!later);
  $("emOk").textContent=EMC&&EMC.o.row?"Save new time":later?"Schedule email":"Send now";
  $("emNote").textContent=EMC&&EMC.o.reply?"The reply goes out within 5 minutes of the time you pick.":later?"Built on the day it sends, so the balance and progress are current then. Skipped if it's no longer needed.":"Sends from inquiries@magicmirrorrentalservices.com."; }
async function openEmail(b,kind,o){
  o=o||{}; EMC={b,kind,o}; const dlg=$("emDlg"), reply=o.reply!=null;
  $("emKicker").textContent=o.row?"Change the send time":o.after?"Saved. Now the email":"Preview";
  $("emTitle").textContent=reply?"Scheduled reply":`${EM_LABEL[kind]||"Client"} email`;
  ["emMeta","emFrame"].forEach(x=>$(x).classList.toggle("hidden",reply)); $("emReply").classList.toggle("hidden",!reply); $("emReply").textContent=reply?o.reply:"";
  $("emTo").textContent=`${b.fn} ${b.ln} <${b.email}>`; $("emSub").textContent="…"; $("emAttL").classList.add("hidden"); $("emAtt").classList.add("hidden"); $("emSkip").classList.add("hidden");
  $("emIfr").srcdoc=""; $("emLoad").textContent="Loading the email…"; $("emLoad").classList.remove("hidden");
  $("emOpts").classList.toggle("hidden",!!o.row); document.querySelector('input[name="emWhen"][value="now"]').checked=true;
  const picks=emPicks(b); $("emChips").innerHTML=picks.map((c,i)=>`<button type="button" class="chip" data-pick="${i}">${esc(c[0])}</button>`).join("");
  $("emChips").querySelectorAll("[data-pick]").forEach(c=>c.onclick=()=>{ $("emChips").querySelectorAll(".chip").forEach(x=>x.classList.remove("on")); c.classList.add("on"); emSetWhen(picks[+c.dataset.pick][1]); });
  if(o.at) emSetWhen(o.at); else if(picks.length){ emSetWhen(picks[0][1]); $("emChips").firstChild.classList.add("on"); }
  const today=etParts(Date.now()); $("emD").min=`${today.y}-${pad2(today.m)}-${pad2(today.d)}`;
  $("emCancel").textContent=o.after?"Don't send":"Cancel"; $("emOk").disabled=false; emMode();
  if(!dlg.open) dlg.showModal(); $("emX").focus();
  if(reply) return;
  try{ const p=await run("adminEmailPreview",b.id,kind); if(!EMC||EMC.kind!==kind||EMC.b.id!==b.id||!dlg.open) return;
    $("emTo").textContent=`${p.name} <${p.to}>`; $("emSub").textContent=p.subject;
    if(p.attach){ $("emAtt").innerHTML=`<span class="att">${esc(p.attach)}</span>`; $("emAttL").classList.remove("hidden"); $("emAtt").classList.remove("hidden"); }
    if(p.skip&&!o.after){ $("emSkip").textContent=`Heads up: ${p.skip.toLowerCase()}. Send now still sends it, but a scheduled send would be skipped.`; $("emSkip").classList.remove("hidden"); }
    $("emIfr").srcdoc='<!doctype html><meta charset="utf-8"><base target="_blank"><body style="margin:0">'+p.html; $("emLoad").classList.add("hidden"); }
  catch(e){ $("emLoad").textContent="Couldn't load the preview: "+(e.message||e); }
}
document.querySelectorAll('input[name="emWhen"]').forEach(r=>r.onchange=emMode);
$("emX").onclick=$("emCancel").onclick=()=>$("emDlg").close();
$("emDlg").addEventListener("close",()=>{ EMC=null; $("emIfr").srcdoc=""; });
$("emOk").onclick=async()=>{
  if(!EMC) return; const {b,kind,o}=EMC, btn=$("emOk");
  const later=!!o.row||document.querySelector('input[name="emWhen"]:checked').value==="later";
  let at=0;
  if(later){ const [y,m,d]=($("emD").value||"").split("-").map(Number), [h,mi]=($("emT").value||"").split(":").map(Number);
    at=y&&h!=null&&!isNaN(mi)?etMs(y,m,d,h,mi):0;
    if(!(at>Date.now()+60000)){ toast("Pick a time at least a minute from now"); $("emD").focus(); return; } }
  btn.disabled=true;
  try{
    if(o.row){ setData(await run("adminReschedule",b.id,o.row,at)); toast("Now sends "+etTime(at)); }
    else if(later){ setData(await run("adminScheduleEmail",b.id,kind,at)); toast(`${EM_LABEL[kind]} email scheduled for ${etTime(at)}`); }
    else { const r=await run("adminResend",b.id,kind); if(r.data) setData(r.data); toast("Sent to "+r.sentTo); }
    $("emDlg").close();
  }catch(e){ fail(e); }
  btn.disabled=false;
};
