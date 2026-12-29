"use strict";
const $=id=>document.getElementById(id),all=s=>[...document.querySelectorAll(s)];
const CONFIG_KEY="homepanel-cloud-project-v2",SESSION_PREFIX="homepanel-cloud-session:";
let config=null,session=null,panel=null,panels=[],view="home",signup=false,busy=false,refreshing=false,refreshPromise=null,feedbackTimer,sessionGeneration=0;
function read(key){try{return JSON.parse(localStorage.getItem(key)||"null");}catch{return null;}}
function save(key,value){try{localStorage.setItem(key,JSON.stringify(value));}catch{}}
function remove(key){try{localStorage.removeItem(key);}catch{}}
function validConfig(url,key){
  url=String(url||"").trim().replace(/\/$/,"");key=String(key||"").trim();
  if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url))throw Error("Enter the HTTPS Supabase project URL.");
  if(/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)&&key.length<=300)return{url,key};
  try{const b=key.split(".");const encoded=b[1].replace(/-/g,"+").replace(/_/g,"/");const payload=JSON.parse(atob(encoded+"=".repeat((4-encoded.length%4)%4)));
    if(b.length===3&&payload.role==="anon"&&key.length<2000)return{url,key};
  }catch{}
  throw Error("Use your public publishable or legacy anon key, never a secret/service-role key.");
}
function sessionKey(){return SESSION_PREFIX+config.url;}
function feedback(message,error=false){
  $("feedback").textContent=message;$("feedback").classList.toggle("error",error);$("feedback").hidden=false;
  clearTimeout(feedbackTimer);feedbackTimer=setTimeout(()=>$("feedback").hidden=true,error?7000:3500);
}
function screen(name){for(const id of ["setup","auth","dashboard"])$(id==="dashboard"?id:id+"-screen").hidden=id!==name;$("profile-button").hidden=name!=="dashboard";}
function setBusy(on){busy=on;$("auth-submit").disabled=on;refreshControls();}
class ApiError extends Error{constructor(message,status){super(message);this.status=status;}}
async function api(path,{method="GET",body,token,representation=false}={}){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000);
  try{
    const headers={"apikey":config.key,"Accept":"application/json","Content-Type":"application/json"};
    if(representation)headers.Prefer="return=representation";if(token)headers.Authorization="Bearer "+token;
    const r=await fetch(config.url+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),signal:controller.signal,redirect:"error",cache:"no-store"});
    const raw=await r.text();let data=null;try{data=raw?JSON.parse(raw):null;}catch{}
    if(!r.ok)throw new ApiError(data?.msg||data?.message||data?.error_description||"Cloud request failed.",r.status);
    return data;
  }catch(e){if(e instanceof ApiError)throw e;throw new Error("Cannot reach your cloud project. Check your internet connection and project URL.");}finally{clearTimeout(timer);}
}
function adopt(data){
  if(!data?.access_token||!data?.refresh_token)throw Error("No account session returned. Confirm your email and sign in.");
  session={access_token:data.access_token,refresh_token:data.refresh_token,expires:Date.now()+Math.max(1,Number(data.expires_in)||3600)*1000,email:data.user?.email||session?.email||$("email").value};
  save(sessionKey(),session);
}
function clearSession(){clearSpotify();catalog.clear();clearPhone();window.hpDual?.stop();stopWatch();resetSearch();sessionGeneration++;if(config)remove(sessionKey());session=null;panel=null;panels=[];screen("auth");setMode(false);}
async function refreshToken(force=false){
  if(!session)throw new ApiError("Sign in first.",401);
  if(!force&&session.expires>Date.now()+60000)return session.access_token;
  if(refreshPromise)return refreshPromise;
  const generation=sessionGeneration,starting=session.refresh_token;
  const task=async()=>{
    if(generation!==sessionGeneration||!session)throw Error("Signed out.");
    // Other open tabs may already have rotated the refresh token.
    const saved=read(sessionKey());
    if(saved?.refresh_token&&saved.refresh_token!==starting&&saved.expires>Date.now()+60000){session=saved;return session.access_token;}
    try{
      const data=await api("/auth/v1/token?grant_type=refresh_token",{method:"POST",body:{refresh_token:session.refresh_token}});
      if(generation!==sessionGeneration)throw Error("Signed out.");
      adopt(data);return session.access_token;
    }catch(e){if(e.status===400||e.status===401||e.status===403)clearSession();throw e;}
  };
  refreshPromise=(navigator.locks?navigator.locks.request("hp-refresh:"+config.url,task):task());
  try{return await refreshPromise;}finally{refreshPromise=null;}
}
async function authorized(path,opts={}){
  let token=await refreshToken();
  try{return await api(path,{...opts,token});}catch(e){
    if(e.status!==401)throw e;
    token=await refreshToken(true);return api(path,{...opts,token});
  }
}
function setMode(create){
  signup=create;$("auth-title").textContent=create?"Create your account":"Welcome home.";
  $("auth-description").textContent=create?"Use this same account on your laptop to link it automatically.":"Sign in to link your HomePanel display and devices.";
  $("auth-submit").textContent=create?"Create account":"Sign in";$("auth-toggle").textContent=create?"Already have an account? Sign in":"Create an account";$("password").autocomplete=create?"new-password":"current-password";
}
async function configure(){
  try{
    const supplied=window.HP_CONFIG||{};
    if(supplied.url&&supplied.publishableKey)config=validConfig(supplied.url,supplied.publishableKey);
    else{const stored=read(CONFIG_KEY);if(stored)config=validConfig(stored.url,stored.key);}
  }catch(e){feedback(e.message,true);}
  if(!config){screen("setup");return;}
  session=read(sessionKey());
  if(session?.refresh_token){
    try{await refreshToken();await authorized("/auth/v1/user");signedIn();return;}catch(e){
      if(session&&!(e.status===401||e.status===403)){signedIn();feedback("Cloud connection interrupted. Retrying…",true);return;}
      clearSession();
    }
  }
  screen("auth");
}
$("setup-form").addEventListener("submit",e=>{
  e.preventDefault();try{config=validConfig($("project-url").value,$("public-key").value);save(CONFIG_KEY,config);session=read(sessionKey());screen("auth");setMode(false);if(session?.refresh_token)configure();}catch(e){feedback(e.message,true);}
});
$("change-project").addEventListener("click",()=>{if(config){$("project-url").value=config.url;$("public-key").value=config.key;}screen("setup");});
$("auth-toggle").addEventListener("click",()=>{if(!busy)setMode(!signup);});
$("auth-form").addEventListener("submit",async e=>{
  e.preventDefault();if(busy)return;setBusy(true);
  const email=$("email").value.trim(),password=$("password").value;$("password").value="";
  try{
    if(signup){
      if(password.length<8)throw Error("Choose a password with at least eight characters.");
      const redirect=location.origin+location.pathname;
      const data=await api("/auth/v1/signup?redirect_to="+encodeURIComponent(redirect),{method:"POST",body:{email,password}});
      if(data?.access_token){adopt(data);signedIn();}
      else{setMode(false);feedback("Check your email to confirm your account, then sign in.");}
    }else{
      const data=await api("/auth/v1/token?grant_type=password",{method:"POST",body:{email,password}});
      adopt(data);signedIn();feedback("Signed in. Looking for your laptop…");
    }
  }catch(e){feedback(e.message,true);}finally{setBusy(false);}
});
function signedIn(){
  screen("dashboard");$("account-email").textContent=session?.email||"Your account";
  $("profile-button").textContent=(session?.email||"H").slice(0,1).toUpperCase();
  $("account-project").textContent=config.url;nav("home");fetchPanels();
}
const screenNames={home:"Home screen",speaker:"Speaker",media:"Media",lights:"Smart lights",weather:"Weather",timers:"Timers",settings:"Settings",youtube:"YouTube",ambient:"Clock",security:"Security"};
function online(){return !!panel&&Date.now()-Date.parse(panel.last_seen)<22000&&Date.now()-Date.parse(panel.last_seen)>-10000;}
function state(){return panel?.state||{};}
let targetCache="",targetOptions=[];
function chosenLight(){
 const l=state().light||{},sel=$("light-target");
 $("target-wrap").hidden=!l.devices;
 if(!l.devices){targetCache="";return l;}
 const key=JSON.stringify([panel.id,l.devices,l.groups,l.ids]);
 if(key!==targetCache){
  targetCache=key;
  targetOptions=[["Laptop selection",l.ids],["All lights",Object.keys(l.devices)],...Object.entries(l.groups),...Object.entries(l.devices).map(([id,n])=>[n,[id]])];
  sel.replaceChildren(...targetOptions.map(([name],i)=>{const o=document.createElement("option");o.value=String(i);o.textContent=name;return o;}));
  sel.value="0";
 }
 const [name,ids]=targetOptions[Number(sel.value)]||targetOptions[0];
 if(sel.value==="0")return l;
 const vals=ids.map(i=>l.states[i]).filter(Boolean);
 const v={...vals[0]};
 const mixed=vals.some(w=>w.power!==v.power);
 if(mixed)v.power=false;
 return {...l,name:name+(mixed?" · Mixed power":""),ids,state:v,connected:!!vals.length};
}
$("light-target").addEventListener("change",renderPanel);
function refreshControls(){
  youtubeControls();phoneControls();
  const active=online()&&!busy, sp=state().speaker||{}, light=chosenLight(), d=state().display||{}, c=state().security||{};
  all("[data-action]").forEach(b=>{
    const a=b.dataset.action;let available=active;
    if(a.startsWith("speaker_"))available=available&&sp.connected;
    if(["speaker_play","speaker_pause","speaker_stop"].includes(a))available=available&&!!sp.media?.state;
    if(a==="open_security")available=available&&d.connected&&c.cloud_allowed;
    if(["stop_security","display_home","video_stop"].includes(a))available=available&&d.connected;
    b.disabled=!available;
  });
  $("video-play").disabled=!active||!d.connected||searching;
  all(".youtube-result").forEach(b=>b.disabled=!active||!d.connected||searching);
  $("volume").disabled=!active||!sp.connected||typeof sp.volume!=="number";
  $("light-power").disabled=!active||!light.connected||typeof light.state?.power!=="boolean";
  $("brightness").disabled=!active||!light.connected||typeof light.state?.brightness!=="number";
  $("light-color").disabled=!active||!light.connected;
}
function renderDiscord(){
  const d=online()?state().discord:null;
  const statuses={online:"Connected",off:"Off",connecting:"Connecting",disconnected:"Disconnected",unavailable:"Unavailable","channel unavailable":"Channel unavailable"};
  const status=!panel?"No laptop selected":!online()?"Laptop offline":
    Object.hasOwn(statuses,d?.status)?statuses[d.status]:"Not reported";
  const connected=d?.status==="online";
  const flag=v=>v===true?"On":v===false?"Off":"—";
  $("dc-badge").textContent=$("dc-state").textContent=status;
  $("dc-panel").textContent=panel?.name||"Select a linked laptop.";
  $("dc-count").textContent=connected&&d.events===true&&Number.isSafeInteger(d.count)&&d.count>=0?String(d.count):"—";
  $("dc-time").textContent=connected&&d.events===true&&Number.isInteger(d.last)&&d.last>0&&d.last<=Date.now()/1000+60?new Date(d.last*1000).toLocaleString():"—";
  $("dc-events").textContent=connected?flag(d.events):"—";
  $("dc-commands").textContent=connected?flag(d.commands):"—";
  $("dc-dnd").textContent=d?flag(d.dnd):"—";
  const calls={off:"Off",listening:"Listening",unavailable:"Unavailable","permission required":"Permission required"};
  $("dc-calls").textContent=Object.hasOwn(calls,d?.calls)?calls[d.calls]:"—";
  $("dc-actions").hidden=!connected||d.commands!==true;
  $("dc-guide").textContent=!connected?"Configure the bot on your laptop with Setup-Discord.cmd.":d.commands===true?"Commands are restricted to the configured user and channel.":"Device commands are currently unavailable.";
}
$("dc-refresh").onclick=fetchPanels;
function renderPanel(){
  renderDiscord();
  const linked=!!panel;
  $("unlinked").hidden=linked||view==="account";
  $("linked-content").hidden=!linked||view==="account";
  $("home-name").textContent=panel?.name||"My home";
  $("panel-select-wrap").hidden=panels.length<=1||view==="account";
  $("online-pill").textContent=linked?(online()?"Online":"Offline"):"Not linked";
  $("online-pill").classList.toggle("on",online());
  if(!linked){refreshControls();return;}
  const s=state(),d=s.display||{},sp=s.speaker||{},light=chosenLight(),ls=light.state||{},cam=s.security||{};
  const connected=online(),display=connected&&d.connected, speaker=connected&&sp.connected,lamp=connected&&light.connected;
  $("display-name").textContent=panel.name;
  $("display-badge").textContent=display?"Connected":"Display offline";
  $("display-now").textContent=display?(d.video_open?(d.title||"YouTube video"):screenNames[d.screen]||"Home screen"):"Open HomePanel on your laptop";
  $("home-speaker-name").textContent=$("speaker-name").textContent=sp.name||"Speaker";
  $("home-speaker-state").textContent=$("speaker-status").textContent=speaker?(sp.muted?"Muted":(sp.volume??"—")+"% volume"):"Offline";
  $("speaker-track").textContent=sp.media?.title?[sp.media.title,sp.media.artist].filter(Boolean).join(" · "):"";
  if(document.activeElement!==$("volume"))$("volume").value=typeof sp.volume==="number"?sp.volume:0;
  $("volume-value").textContent=speaker&&typeof sp.volume==="number"?sp.volume+"%":"—";
  $("mute").textContent=sp.muted?"Unmute":"Mute";
  $("home-light-name").textContent=$("light-name").textContent=light.name||"Govee light";
  $("home-light-state").textContent=$("light-status").textContent=lamp?(ls.power===true?"On":ls.power===false?"Off":"Connected"):light.configured?"Offline":"Not configured";
  $("light-power").classList.toggle("on",lamp&&ls.power===true);
  if(document.activeElement!==$("brightness"))$("brightness").value=ls.brightness??1;
  $("brightness-value").textContent=lamp&&typeof ls.brightness==="number"?ls.brightness+"%":"—";
  if(document.activeElement!==$("light-color")&&/^#[0-9a-f]{6}$/i.test(ls.color||""))$("light-color").value=ls.color;
  const laptopLive=connected&&cam.laptop_live,pcLive=connected&&cam.pc_live;
  $("camera-status").textContent=!connected?"Laptop offline":cam.active?"Security view active":"Cameras off";
  $("laptop-camera-state").textContent=laptopLive?"Live on laptop":connected?"Off":"Offline";
  $("pc-camera-state").textContent=pcLive?"Live on laptop":connected&&cam.pc_connected?"Connected · off":"Not linked";
  $("laptop-camera-dot").classList.toggle("live",!!laptopLive);
  $("pc-camera-dot").classList.toggle("live",!!pcLive);
  refreshControls();
}
function clearSpotify(){
  $("sp-player").replaceChildren();
  $("sp-actions").hidden=true;
  $("sp-open").removeAttribute("href");
  $("sp-query").value="";
  $("sp-go").textContent="Open player";
  $("sp-note").textContent="Paste a Spotify link or enter a search to open in Spotify.";
}
function spotifyTarget(value){
  const q=value.trim();
  if(!q)return null;
  let path;
  if(/^spotify:/i.test(q))path=q.slice(8).replaceAll(":","/");
  else if(/^(?:https?:|open\.spotify\.com\/)/i.test(q)){
    let url;
    try{url=new URL(/^open\./i.test(q)?"https://"+q:q);}catch{return null;}
    if(url.origin!=="https://open.spotify.com"||url.username||url.password)return null;
    path=url.pathname.replace(/^\/(?:intl-[a-z-]+\/)?(?:embed\/)?/i,"").replace(/\/$/,"");
  }else return /^[\w+.-]+:|^\/\//.test(q)?null:{search:encodeURIComponent(q)};
  return /^(track|album|playlist|artist|show|episode)\/[a-zA-Z0-9]{22}$/.test(path)?{path}:null;
}
function openSpotify(){
  const target=spotifyTarget($("sp-query").value);
  if(!target){$("sp-note").textContent="Enter a search or use a full open.spotify.com share link.";return;}
  const root="https://open.spotify.com/";
  if(target.search){window.open(root+"search/"+target.search,"_blank","noopener,noreferrer");return;}
  const frame=document.createElement("iframe");
  frame.title="Spotify player";
  frame.allow="autoplay; encrypted-media; fullscreen; picture-in-picture";
  frame.referrerPolicy="no-referrer";
  frame.src=root+"embed/"+target.path;
  $("sp-player").replaceChildren(frame);
  $("sp-actions").hidden=false;
  $("sp-open").href=root+target.path;
  $("sp-note").textContent="If the player is unavailable, open the link in Spotify.";
}
$("sp-query").addEventListener("input",()=>{
  $("sp-go").textContent=spotifyTarget($("sp-query").value)?.search?"Search on Spotify ↗":"Open player";
});
$("sp-query").addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.isComposing)openSpotify();});
$("sp-go").addEventListener("click",openSpotify);
$("sp-stop").addEventListener("click",clearSpotify);
function nav(name){
  if(name!=="security")stopWatch();
  if(name!=="media")resetSearch();
  if(name==="security")window.hpDual?.refresh();else window.hpDual?.stop();
  if(name!=="settings")$("phone-message").textContent="";
  view=name;
  all("[data-view]").forEach(el=>el.hidden=el.dataset.view!==name);
  all(".nav [data-nav]").forEach(b=>{const selected=b.dataset.nav===name;b.classList.toggle("selected",selected);if(selected)b.setAttribute("aria-current","page");else b.removeAttribute("aria-current");});
  renderPanel();window.scrollTo(0,0);
  if(name==="media"&&!feed&&state().youtube?.popular===true)browse("popular");
}
all("[data-nav]").forEach(b=>b.addEventListener("click",()=>nav(b.dataset.nav)));
$("profile-button").addEventListener("click",()=>nav("account"));
$("panels").addEventListener("change",()=>{stopWatch();clearPhone();resetSearch();panel=panels.find(p=>p.id===$("panels").value)||null;renderPanel();});
async function fetchPanels(){
  if(!session||refreshing||document.hidden)return;
  refreshing=true;const generation=sessionGeneration;
  try{
    const rows=await authorized("/rest/v1/hp_panels?select=id,name,state,last_seen&order=last_seen.desc");
    if(generation!==sessionGeneration)return;
    const selected=panel?.id;panels=Array.isArray(rows)?rows:[];
    panel=panels.find(p=>p.id===selected)||panels[0]||null;
    if(selected&&panel?.id!==selected){stopWatch();clearPhone();resetSearch();}
    $("panels").replaceChildren(...panels.map(p=>{const option=document.createElement("option");option.value=p.id;option.textContent=p.name;return option;}));
    if(panel)$("panels").value=panel.id;
    renderPanel();
  }catch(e){if(session){renderPanel();feedback("Connection: "+e.message,true);}}finally{refreshing=false;}
}
async function send(action,payload={}){
  if(action.startsWith("light_")&&chosenLight().ids)payload.ids=chosenLight().ids;
  if(busy||!session||!online())return;
  if(action==="open_security"&&!state().security?.cloud_allowed){feedback("Enable cloud camera opening on the laptop first.",true);return;}
  setBusy(true);
  try{
    const id=await authorized("/rest/v1/rpc/hp_send",{method:"POST",body:{p_panel:panel.id,p_action:action,p_payload:payload}});
    if(typeof id!=="string"||!/^[0-9a-f-]{36}$/i.test(id))throw Error("Command was not accepted.");
    feedback("Command queued. Waiting for HomePanel…");
    let answered=false;
    for(let i=0;i<7;i++){
      await new Promise(r=>setTimeout(r,1900));
      if(!session)break;
      const rows=await authorized("/rest/v1/hp_commands?select=status,result&id=eq."+encodeURIComponent(id));
      const row=rows?.[0];
      if(row?.status==="done"||row?.status==="error"){
        answered=true;feedback(row.result|| (row.status==="done"?"Delivered to HomePanel.":"Command failed."),row.status==="error");break;
      }
    }
    if(!answered&&session)feedback("Command queued; delivery not confirmed. Refresh to see the latest state.",true);
  }catch(e){feedback(e.message,true);}finally{setBusy(false);fetchPanels();}
}
all("[data-action]").forEach(b=>b.addEventListener("click",()=>{if(b.dataset.action==="stop_security")stopWatch();send(b.dataset.action);}));

$("volume").addEventListener("input",()=>$("volume-value").textContent=$("volume").value+"%");
$("volume").addEventListener("change",()=>send("speaker_volume",{value:Number($("volume").value)}));
$("brightness").addEventListener("input",()=>$("brightness-value").textContent=$("brightness").value+"%");
$("brightness").addEventListener("change",()=>send("light_brightness",{value:Number($("brightness").value)}));
$("light-color").addEventListener("change",()=>send("light_color",{value:$("light-color").value}));
$("light-power").addEventListener("click",()=>send("light_power",{value:chosenLight().state.power!==true}));
$("refresh-unlinked").addEventListener("click",fetchPanels);
$("refresh-account").addEventListener("click",fetchPanels);
$("sign-out").addEventListener("click",async()=>{
  const token=session?.access_token;clearSession();try{if(token)await api("/auth/v1/logout?scope=local",{method:"POST",body:{},token});}catch{}feedback("Signed out.");
});
window.addEventListener("storage",e=>{if(config&&e.key===sessionKey()){const current=read(sessionKey());if(current?.refresh_token)session=current;else if(session)clearSession();}});
document.addEventListener("visibilitychange",()=>{if(!document.hidden)fetchPanels();});
setInterval(()=>{if(session&&!document.hidden){renderPanel();fetchPanels();}},5000);
// Do not persist or display tokens in email confirmation redirects.
if(location.hash.includes("access_token=")||location.hash.includes("error=")){history.replaceState(null,"",location.pathname+location.search);feedback("Email confirmation completed or returned. Sign in to continue.");}

function youtubeLink(query){
 try{const u=new URL(query);return u.protocol==="https:"&&["youtube.com","www.youtube.com","m.youtube.com","youtu.be"].includes(u.hostname);}catch{return false;}
}
function paintResults(items){
 const dest=$("youtube-results");dest.replaceChildren();
 for(const item of Array.isArray(items)?items:[]){
  if(!/^[A-Za-z0-9_-]{11}$/.test(item?.id))continue;
  const b=document.createElement("button");b.className="youtube-result";b.type="button";
  const img=document.createElement("img");img.src="https://i.ytimg.com/vi/"+item.id+"/mqdefault.jpg";img.alt="";img.loading="lazy";
  const details=document.createElement("span"),title=document.createElement("strong"),channel=document.createElement("small"),label=document.createElement("small");
  title.textContent=String(item.title||"YouTube video");channel.textContent=String(item.channel||"");label.textContent="Play on HomePanel";
  details.append(title,channel,label);b.append(img,details);b.onclick=()=>send("video_play",{query:"https://www.youtube.com/watch?v="+item.id});dest.append(b);
 }
 $("youtube-status").textContent=dest.childElementCount?"Select a video to play on HomePanel.":"No matching embeddable videos found.";
}
// YouTube pages stay in memory and are isolated by account, display and query.
const catalog=new Map(), TTL=15*60*1000, PAGE=5;
let searching=false,searchEpoch=0,feed=null,pageIndex=0;
function resetSearch(){
  searchEpoch++;searching=false;feed=null;pageIndex=0;
  $("youtube-results").replaceChildren();$("page-numbers").replaceChildren();
  $("yt-pages").hidden=true;$("video-query").value="";
  $("youtube-status").textContent="Search by title, or paste a YouTube link to play directly.";
}
function catalogKey(mode,query){
  return JSON.stringify([sessionGeneration,session?.email,panel?.id,mode,query]);
}
function youtubeControls(){
  const ready=!!session&&online()&&!!state().display?.connected&&!busy;
  const popular=state().youtube?.popular===true;
  $("yt-popular").disabled=!ready||!popular||searching;
  $("yt-popular").setAttribute("aria-pressed",String(feed?.mode==="popular"));
  $("yt-support").textContent=!panel?"Link a laptop to browse videos.":!online()?"Laptop offline.":!popular?"Popular videos require laptop support. Search and direct links are still available.":"Recommendations use YouTube’s popular chart.";
  $("yt-prev").disabled=!ready||searching||pageIndex===0;
  $("yt-jump").disabled=!ready||searching||!feed;
  if(!searching)$("yt-jump").value=String(pageIndex+1);
  $("yt-next").disabled=!ready||searching||!feed||(feed.items.length<=(pageIndex+1)*PAGE&&!feed.next);
  for(const b of $("page-numbers").children)b.disabled=!ready||searching||b.dataset.current==="true";
  $("youtube-results").setAttribute("aria-busy",String(searching));
  $("yt-playing").textContent=online()&&state().display?.video_open?"Playing on laptop · "+(state().display.title||"YouTube"):"";
}
function showPages(direction){
  const count=Math.ceil(feed.items.length/PAGE);
  const start=pageIndex*PAGE;
  paintResults(feed.items.slice(start,start+PAGE));
  const results=$("youtube-results");
  if(count){
    $("youtube-status").textContent=(feed.mode==="popular"?"Popular on YouTube":"Results for “"+feed.query+"”")+" · Page "+(pageIndex+1);
    if(direction&&results.animate&&!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
      results.animate([{transform:"translateX("+direction*32+"px)",opacity:.3},{transform:"translateX(0)",opacity:1}],{duration:240,easing:"ease-out"});
  }
  $("yt-pages").hidden=!count;
  const numbers=$("page-numbers");numbers.replaceChildren();
  const reachable=count+(feed.next?1:0);
  const jump=$("yt-jump");jump.replaceChildren();
  for(let i=1;i<=reachable;i++){
    const opt=document.createElement("option");
    opt.value=String(i);opt.textContent="Page "+i+(i>count?" · load":"");jump.append(opt);
  }
  jump.value=String(pageIndex+1);
  const first=Math.max(0,Math.min(pageIndex-1,reachable-3));
  for(let i=first;i<Math.min(reachable,first+3);i++){
    const b=document.createElement("button");b.type="button";b.textContent=String(i+1);
    b.dataset.current=String(i===pageIndex);b.setAttribute("aria-label","Page "+(i+1));
    if(i===pageIndex)b.setAttribute("aria-current","page");
    b.onclick=()=>browse(feed.mode,feed.query,i);numbers.append(b);
  }
  youtubeControls();
}
async function readPage(source,epoch){
  const valid=()=>searchEpoch===epoch&&!!session&&panel?.id===source.panel;
  const payload=source.mode==="popular"?{mode:"popular",query:""}:{query:source.query};
  if(source.next)payload.pageToken=source.next;
  const command=await authorized("/rest/v1/rpc/hp_send",{method:"POST",body:{p_panel:source.panel,p_action:"youtube_search",p_payload:payload}});
  if(typeof command!=="string"||!/^[0-9a-f-]{36}$/i.test(command))throw Error("Search was not accepted.");
  for(let i=0;i<15&&valid();i++){
    await new Promise(r=>setTimeout(r,1500));
    if(!valid())return;
    const rows=await authorized("/rest/v1/hp_commands?select=status,response&id=eq."+encodeURIComponent(command));
    if(!valid())return;
    const row=rows?.[0];
    if(row?.status==="error")throw Error("The laptop could not load YouTube. Check its API configuration or quota.");
    if(row?.status==="done"){
      if(row.response?.configured===false)throw Error("Configure YouTube on the laptop first.");
      if(!Array.isArray(row.response?.items))throw Error("This laptop returned an unsupported YouTube response.");
      return row.response;
    }
  }
  if(valid())throw Error("YouTube request timed out. Check the laptop connection.");
}
async function browse(mode,query="",target=0){
  if(!session||!online()||busy||!state().display?.connected||target<0)return;
  if(mode==="popular"&&state().youtube?.popular!==true)return;
  const epoch=++searchEpoch,key=catalogKey(mode,query),now=Date.now();
  for(const [k,v] of catalog)if(now-v.created>=TTL)catalog.delete(k);
  let source=catalog.get(key);
  const old=feed===source?pageIndex:0;
  if(!source){
    target=0;
    source={mode,query,panel:panel.id,created:now,items:[],ids:new Set(),tokens:new Set(),next:"",loaded:false};
    if(catalog.size>=20)catalog.delete(catalog.keys().next().value);
    catalog.set(key,source);
  }
  if(feed!==source){
    feed=source;pageIndex=0;$("youtube-results").replaceChildren();$("yt-pages").hidden=true;
  }
  searching=true;refreshControls();$("youtube-status").textContent="Loading videos…";
  try{
    let requests=0;
    while(source.items.length<(target+1)*PAGE&&(!source.loaded||source.next)){
      if(++requests>6)throw Error("Too few new videos. Try loading this page again.");
      const data=await readPage(source,epoch);
      if(epoch!==searchEpoch||!data)return;
      source.loaded=true;
      for(const item of data.items){
        if(typeof item?.id!=="string"||!/^[A-Za-z0-9_-]{11}$/.test(item.id)||source.ids.has(item.id))continue;
        source.ids.add(item.id);
        source.items.push({id:item.id,title:String(item.title||"YouTube video"),channel:String(item.channel||"")});
      }
      const token=data.nextPageToken;
      source.next=typeof token==="string"&&token.length<=1024&&!source.tokens.has(token)?token:"";
      if(source.next)source.tokens.add(source.next);
    }
    pageIndex=Math.max(0,Math.min(target,Math.ceil(source.items.length/PAGE)-1));
    showPages(Math.sign(pageIndex-old));
    if(pageIndex<target)$("youtube-status").textContent="End of results · Page "+(pageIndex+1);
  }catch(e){
    if(epoch===searchEpoch){
      if(!source.loaded)catalog.delete(key);
      $("youtube-status").textContent=e.message;
    }
  }finally{if(epoch===searchEpoch){searching=false;refreshControls();}}
}
$("yt-jump").onchange=()=>{
  const index=Number($("yt-jump").value)-1;
  if(feed&&!searching&&Number.isInteger(index)&&index>=0&&index<$("yt-jump").children.length)
    return browse(feed.mode,feed.query,index);
};
$("yt-prev").onclick=()=>browse(feed.mode,feed.query,pageIndex-1);
$("yt-next").onclick=()=>browse(feed.mode,feed.query,pageIndex+1);
$("yt-popular").onclick=()=>{ $("video-query").value="";return browse("popular"); };
$("video-form").addEventListener("submit",e=>{
  e.preventDefault();const query=$("video-query").value.trim();
  if(!query||busy||!session||!online()||!state().display?.connected)return;
  if(youtubeLink(query)){send("video_play",{query});return;}
  if(query.length>160){feedback("Search titles must be 160 characters or fewer.",true);return;}
  return browse("search",query,0);
});

// Only explicit, typed preferences are allowed on the wire.
const phoneKeys=["calls","ringtone","volume","snapchat","messenger"];
let phonePending=null;
function phoneSupported(key,phone=state().phone_link){
  if(!phoneKeys.includes(key)||!Array.isArray(phone?.supported)||!phone.supported.includes(key))return false;
  const current=phone.settings?.[key];
  return key==="volume"?Number.isInteger(current)&&current>=0&&current<=100:typeof current==="boolean";
}
function phoneControls(){
  const phone=state().phone_link;
  const ready=!!session&&online();
  const available=phoneKeys.some(k=>phoneSupported(k));
  $("phone-status").textContent=!panel?"No laptop selected":!ready?"Laptop offline":!available?"This laptop has not reported Phone Link settings.":phone.connected===true?"Phone Link connected":phone.connected===false?"Phone Link disconnected":"Phone Link connection unknown";
  $("settings-device").textContent=panel?.name||"No display selected";
  for(const k of phoneKeys){
    const input=$("phone-"+k),ok=phoneSupported(k);
    input.disabled=!ready||!ok||busy||!!phonePending;
    if(k==="volume"){
      if(input.disabled||document.activeElement!==input){
        input.value=ok?phone.settings[k]:0;
        $("phone-level").textContent=ok?phone.settings[k]+"%":"—";
      }
    }else input.checked=ok&&phone.settings[k];
    $("support-"+k).textContent=!ok?"Unavailable":"";
  }
}
async function setPhone(key,value){
  if(!session||!online()||busy||phonePending||!phoneSupported(key))return phoneControls();
  if(key==="volume"?(!Number.isInteger(value)||value<0||value>100):typeof value!=="boolean")return phoneControls();
  const pending=phonePending={panel:panel.id,generation:sessionGeneration};
  const valid=()=>phonePending===pending&&session&&pending.panel===panel?.id&&pending.generation===sessionGeneration;
  const message=$("phone-message");
  message.textContent="Waiting for laptop confirmation…";phoneControls();
  try{
    const command=await authorized("/rest/v1/rpc/hp_send",{method:"POST",body:{p_panel:pending.panel,p_action:"phone_link_settings",p_payload:{key,value}}});
    if(!/^[0-9a-f-]{36}$/i.test(command))throw Error();
    for(let i=0;i<10&&valid();i++){
      await new Promise(r=>setTimeout(r,1500));
      if(!valid())return;
      const rows=await authorized("/rest/v1/hp_commands?select=status&id=eq."+encodeURIComponent(command));
      if(!valid())return;
      if(rows?.[0]?.status==="error")throw Error();
      if(rows?.[0]?.status==="done"){
        await fetchPanels();
        if(!valid())return;
        if(phoneSupported(key)&&state().phone_link.settings[key]===value){
          message.textContent="Confirmed by the laptop.";return;
        }
      }
    }
    if(valid())message.textContent="Change not confirmed. Refresh to check the laptop.";
  }catch{if(valid())message.textContent="Could not confirm this preference. Check laptop and database support.";}
  finally{if(phonePending===pending){phonePending=null;phoneControls();}}
}
for(const key of phoneKeys){
  const input=$("phone-"+key);
  input.addEventListener("change",()=>setPhone(key,key==="volume"?Number(input.value):input.checked));
}
$("phone-volume").addEventListener("input",()=>{$("phone-level").textContent=$("phone-volume").value+"%";});
$("phone-refresh").onclick=fetchPanels;
function clearPhone(){phonePending=null;$("phone-message").textContent="";}

const SOURCES=["laptop","pc"];
const STUN={urls:"stun:stun.l.google.com:19302"};
const peers=new Map();
let watching=false,watchEpoch=0,talkSource=null,talkTrack=null,talkEpoch=0;
function control(type,source){return document.querySelector('[data-'+type+'="'+source+'"]');}
function rpc(name,body){return authorized("/rest/v1/rpc/"+name,{method:"POST",body});}
function validPeer(p){return watching&&peers.get(p.source)===p&&p.epoch===watchEpoch&&session&&panel?.id===p.panel;}
function uuid(){return crypto.randomUUID();}
function cameraMessage(source,msg){$("empty-"+source).textContent=msg;}
function sendTalk(p,on){if(p?.channel?.readyState==="open")try{p.channel.send(on?"talk-on":"talk-off");}catch{}}
function updateCamera(p){
 const source=p.source,v=$("feed-"+source),live=validPeer(p)&&p.pc.connectionState==="connected"&&p.status.live&&p.video;
 v.hidden=!live;$("empty-"+source).hidden=!!live;
 if(!live)cameraMessage(source,p.message||"Waiting for camera — open Security on the laptop.");
 control("enlarge",source).disabled=!live;
 control("mute",source).disabled=!live||!p.status.mic||talkSource===source;
 control("talk",source).disabled=!live||!p.status.speaker||p.channel?.readyState!=="open";
 control("mute",source).textContent=v.muted?"Unmute":"Mute";
 control("mute",source).setAttribute("aria-pressed",String(!v.muted));
 control("talk",source).textContent=talkSource===source?"Stop talking":"Talk";
 control("talk",source).setAttribute("aria-pressed",String(talkSource===source));
 $("sound-"+source).textContent=!live?"Audio off":talkSource===source?"Talking through "+(source==="pc"?"Main PC":"Laptop")+" speakers":!p.status.mic?"Microphone unavailable or not allowed":v.muted?"Audio muted":"Listening";
}
function stopTalk(){
 talkEpoch++;
 const source=talkSource;talkSource=null;
 if(source){const p=peers.get(source);sendTalk(p,false);if(p)p.sender.replaceTrack(null).catch(()=>{});}
 if(talkTrack){talkTrack.stop();talkTrack=null;}
 if(source&&peers.has(source))updateCamera(peers.get(source));
}
function blankCamera(source,msg="Not connected"){
 const v=$("feed-"+source);v.pause();v.srcObject=null;v.hidden=true;v.muted=true;
 $("empty-"+source).hidden=false;cameraMessage(source,msg);$("sound-"+source).textContent="Audio off";
 for(const k of ["mute","talk","enlarge"]){control(k,source).disabled=true;control(k,source).setAttribute("aria-pressed","false");}
 control("mute",source).textContent="Unmute";control("talk",source).textContent="Talk";
}
function closePeer(p,notify=true){
 if(talkSource===p.source)stopTalk();
 if(peers.get(p.source)===p)peers.delete(p.source);
 clearTimeout(p.retry);try{p.channel.close();p.pc.close();}catch{}
 blankCamera(p.source,p.message||"Not connected");
 if($("camera-dialog").open&&$("large-camera").srcObject===p.stream)$("camera-dialog").close();
 if(notify&&p.offered&&session)rpc("hp_rtc_close",{p_panel:p.panel,p_source:p.source,p_session:p.sid}).catch(()=>{});
}
function stopWatch(){
 watching=false;watchEpoch++;stopTalk();
 for(const p of [...peers.values()])closePeer(p);
 for(const source of SOURCES)blankCamera(source);
 $("watch-cameras").textContent="Watch live cameras";$("relay-status").textContent="Remote viewing is off.";
 if($("camera-dialog").open)$("camera-dialog").close();
}
function gather(pc){
 if(pc.iceGatheringState==="complete")return Promise.resolve();
 return new Promise(resolve=>{
  let timer;const done=()=>{clearTimeout(timer);pc.removeEventListener("icegatheringstatechange",change);resolve();};
  const change=()=>{if(pc.iceGatheringState==="complete")done();};
  pc.addEventListener("icegatheringstatechange",change);timer=setTimeout(done,8000);change();
 });
}
async function connectCamera(source,epoch,retries=0){
 if(!watching||epoch!==watchEpoch||!session||!panel)return;
 const pc=new RTCPeerConnection({iceServers:[STUN]});
 const p={source,epoch,panel:panel.id,sid:uuid(),pc,stream:new MediaStream(),status:{live:false,mic:false,speaker:false},message:"Connecting…",offered:false,answer:false,started:Date.now(),lastPoll:Date.now(),retries};
 peers.set(source,p);blankCamera(source,p.message);
 pc.addTransceiver("video",{direction:"recvonly"});
 p.sender=pc.addTransceiver("audio",{direction:"sendrecv"}).sender;
 p.channel=pc.createDataChannel("homepanel-control");
 p.channel.onmessage=e=>{
  if(!validPeer(p))return;
  try{const m=JSON.parse(e.data);p.status={live:m.live===true,mic:m.mic===true,speaker:m.speaker===true};if(!p.status.live&&talkSource===source)stopTalk();updateCamera(p);}catch{}
 };
 p.channel.onclose=()=>{if(validPeer(p)){p.status={live:false,mic:false,speaker:false};if(talkSource===source)stopTalk();updateCamera(p);}};
 pc.ontrack=e=>{
  if(!validPeer(p)){e.track.stop();return;}
  p.stream.addTrack(e.track);if(e.track.kind==="video")p.video=true;
  const v=$("feed-"+source);v.srcObject=p.stream;v.play().catch(()=>{});updateCamera(p);
 };
 pc.onconnectionstatechange=()=>{
  if(!validPeer(p))return;
  if(pc.connectionState==="failed"||pc.connectionState==="closed"){retryPeer(p,"Direct connection failed. Trying again…");}
  else if(pc.connectionState==="disconnected"){
   p.status.live=false;if(talkSource===source)stopTalk();updateCamera(p);
   clearTimeout(p.retry);p.retry=setTimeout(()=>{if(validPeer(p)&&pc.connectionState!=="connected")retryPeer(p,"Connection interrupted.");},5000);
  }else if(pc.connectionState==="connected"){clearTimeout(p.retry);p.message="Waiting for live camera.";updateCamera(p);}
 };
 try{
  await pc.setLocalDescription(await pc.createOffer());await gather(pc);if(!validPeer(p))return;
  const ok=await rpc("hp_rtc_offer",{p_panel:p.panel,p_source:source,p_session:p.sid,p_offer:pc.localDescription.sdp});
  p.offered=ok===true;
  if(!validPeer(p)){if(p.offered&&session)rpc("hp_rtc_close",{p_panel:p.panel,p_source:source,p_session:p.sid}).catch(()=>{});return;}
  if(!p.offered)throw Error("Camera offer was not accepted.");
  p.started=Date.now();p.lastPoll=Date.now();
 }catch(e){if(validPeer(p)){p.message=e.message;closePeer(p);cameraMessage(source,p.message);}}
}
function retryPeer(p,msg){
 if(!validPeer(p))return;
 p.message=msg;const {source,epoch,retries}=p;closePeer(p);
 if(retries<2&&watching&&epoch===watchEpoch)setTimeout(()=>{if(watching&&epoch===watchEpoch&&!peers.has(source))connectCamera(source,epoch,retries+1).catch(e=>cameraMessage(source,e.message));},1500);
 else cameraMessage(source,"Direct connection failed. Try home Wi-Fi or Tailscale; stop and watch again.");
}
async function pollPeer(p){
 if(!validPeer(p)||!p.offered||p.polling||Date.now()-(p.lastAttempt||0)<2200)return;
 p.lastAttempt=Date.now();p.polling=true;
 try{
  const row=await rpc("hp_rtc_poll",{p_panel:p.panel,p_source:p.source,p_session:p.sid});
  if(!validPeer(p))return;
  if(!row){p.message="Viewing session expired or replaced. Stop and watch again.";closePeer(p);return;}
  p.lastPoll=Date.now();
  if(row.error){p.message=row.error;closePeer(p);return;}
  if(row.answer&&!p.answer){await p.pc.setRemoteDescription({type:"answer",sdp:row.answer});p.answer=true;}
 }catch(e){if(validPeer(p)){p.message=e.message;if(Date.now()-p.lastPoll>8500){closePeer(p);}}}
 finally{p.polling=false;}
}
$("watch-cameras").addEventListener("click",()=>{
 if(watching){stopWatch();return;}
 if(!session||!online()||!state().security?.cloud_allowed){feedback("Enable cloud camera access on the laptop first.",true);return;}
 if(!window.RTCPeerConnection||!window.isSecureContext){feedback("Open your HTTPS HomePanel website in a modern browser.",true);return;}
 watching=true;const epoch=++watchEpoch;$("watch-cameras").textContent="Stop watching";$("relay-status").textContent="Connecting private WebRTC streams…";
 for(const source of SOURCES)connectCamera(source,epoch).catch(e=>cameraMessage(source,e.message));
});
all("[data-mute]").forEach(b=>b.addEventListener("click",async()=>{
 const source=b.dataset.mute,p=peers.get(source);if(!p||!validPeer(p)||!p.status.mic)return;
 const v=$("feed-"+source);v.muted=!v.muted;
 try{await v.play();}catch{v.muted=true;feedback("Browser blocked audio playback. Tap Unmute again.",true);}
 updateCamera(p);
}));
all("[data-talk]").forEach(b=>b.addEventListener("click",async()=>{
 const source=b.dataset.talk,p=peers.get(source);
 if(talkSource===source){stopTalk();return;}
 if(!p||!validPeer(p)||!p.status.speaker||p.channel.readyState!=="open")return;
 stopTalk();const epoch=++talkEpoch;
 try{
  const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false});
  const track=stream.getAudioTracks()[0];
  if(epoch!==talkEpoch||!validPeer(p)||!p.status.speaker){stream.getTracks().forEach(t=>t.stop());return;}
  talkTrack=track;talkSource=source;
  // Mute this camera while talking to minimize feedback; the other camera is independent.
  $("feed-"+source).muted=true;
  await p.sender.replaceTrack(track);
  if(epoch!==talkEpoch||!validPeer(p)){track.stop();if(p.sender.track===track)await p.sender.replaceTrack(null);return;}
  sendTalk(p,true);track.onended=()=>{if(talkTrack===track)stopTalk();};updateCamera(p);
 }catch(e){if(epoch===talkEpoch){stopTalk();feedback("Phone microphone unavailable or permission denied.",true);}}
}));
all("[data-enlarge]").forEach(b=>b.addEventListener("click",()=>{
 const p=peers.get(b.dataset.enlarge);if(!p||!validPeer(p)||!p.status.live)return;
 const v=$("large-camera");v.srcObject=p.stream;v.muted=true;$("camera-dialog").showModal();v.play().catch(()=>{});
}));
$("close-camera-dialog").addEventListener("click",()=>$("camera-dialog").close());
$("camera-dialog").addEventListener("close",()=>{$("large-camera").srcObject=null;});
document.addEventListener("visibilitychange",()=>{if(document.hidden)stopWatch();});
window.addEventListener("pagehide",stopWatch);
setInterval(()=>{
 if(!watching)return;
 if(!session||document.hidden||view!=="security"||!online()||!state().security?.cloud_allowed||[...peers.values()].some(p=>p.panel!==panel.id)){stopWatch();return;}
 for(const p of [...peers.values()]){
  if(p.offered&&Date.now()-p.lastPoll>10000){p.message="Cloud connection lost. Stop and watch again.";closePeer(p);continue;}
  if(p.offered&&p.pc.connectionState!=="connected"&&Date.now()-p.started>25000){retryPeer(p,"Connection timed out.");continue;}
  if(talkSource===p.source)sendTalk(p,true);
  pollPeer(p);updateCamera(p);
 }
 $("relay-status").textContent=[...peers.values()].some(p=>p.status.live)?"Live · encrypted direct connection":peers.size?"Connecting or waiting for cameras…":"No streams connected. Stop and watch again.";
},1000);
configure();
