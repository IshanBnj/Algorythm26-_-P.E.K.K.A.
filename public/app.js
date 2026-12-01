'use strict';
(function(){const st=document.createElement('style');st.textContent='[hidden]{display:none!important}';document.head.appendChild(st);})();
const API_BASE = new URL('api/', document.baseURI).pathname;
const $  = n => document.querySelector(`[data-js="${n}"]`);
const $$ = n => document.querySelectorAll(`[data-js="${n}"]`);
const esc = s => String(s==null?'':s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const initials = n => (n||'?').split(/\s+/).map(x=>x[0]).slice(0,2).join('').toUpperCase();
const fmt = n => '$' + Number(n||0).toLocaleString();
let pendingRejectId=null, pendingSignProjectId=null, currentProjectId=null, landingLoaded=false;

function toast(msg, kind='info'){
  const c=$('toast-container'); if(!c) return;
  const el=document.createElement('div'); el.className=`toast ${kind}`; el.textContent=msg;
  c.appendChild(el); setTimeout(()=>el.remove(),4500);
}
let wakeTimer=null, firstCall=true, retried=false;
async function api(path, opts={}){
  const method=opts.method||'GET'; const headers=Object.assign({},opts.headers||{});
  if(opts.body && !(opts.body instanceof FormData)){ opts.body=JSON.stringify(opts.body); }
  if(method!=='GET' && !(opts.body instanceof FormData)) headers['Content-Type']='application/json';
  if(firstCall){ wakeTimer=setTimeout(()=>{const b=$('banner-wake'); if(b)b.hidden=false;},3000); }
  try{
    const ctrl=new AbortController(); const t=setTimeout(()=>ctrl.abort(), firstCall?75000:15000);
    const res=await fetch(API_BASE+path,{method,headers,credentials:'same-origin',body:opts.body,signal:ctrl.signal});
    clearTimeout(t); clearTimeout(wakeTimer); firstCall=false;
    const b=$('banner-wake'); if(b)b.hidden=true;
    const data=await res.json().catch(()=>({error:`Backend not reachable (HTTP ${res.status} from ${location.origin}${API_BASE}${path}). Run "npm run dev" and open http://localhost:3000`}));
    if(!res.ok){ const e=new Error(data.error||`HTTP ${res.status}`); e.status=res.status; throw e; }
    return data;
  }catch(e){
    clearTimeout(wakeTimer);
    if((e.name==='AbortError'||e.message==='Failed to fetch') && !retried && firstCall){ retried=true; return api(path,opts); }
    if(e.message==='Failed to fetch') throw new Error('Cannot reach the server. Is "npm run dev" running? Open http://localhost:3000');
    throw e;
  }
}
/* THEME */
function resolveTheme(t){ if(t==='system') return matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'; return t==='light'?'light':'dark'; }
function applyTheme(t){
  const r=resolveTheme(t);
  document.documentElement.setAttribute('data-theme',r); document.documentElement.style.colorScheme=r;
  try{localStorage.setItem('ff-theme',t);}catch(e){}
  const m=document.querySelector('meta[name="theme-color"]'); if(m)m.setAttribute('content',r==='light'?'#F4F6FB':'#0B0F14');
}
function currentTheme(){ return document.documentElement.getAttribute('data-theme')||'dark'; }
$$('theme-toggle').forEach(b=>b.addEventListener('click',()=>applyTheme(currentTheme()==='dark'?'light':'dark')));
/* ROUTER */
function show(el,on){ if(el) el.hidden=!on; }
function setActiveView(name){ document.querySelectorAll('[data-view]').forEach(v=>v.hidden=v.getAttribute('data-view')!==name); }
let session=null;
function parseHash(){
  const h=location.hash.replace(/^#\/?/,'');
  if(!h) return {path:'landing',params:new URLSearchParams()};
  const [p,q]=h.split('?'); return {path:p,params:new URLSearchParams(q||'')};
}
const APP_PAGES=['dashboard','browse','publish','project','proposals','history','profile','settings','notifications'];
async function route(){
  const {path,params}=parseHash();
  const page=path.split('/')[0];
  if(!session){ try{session=await api('bootstrap');}catch(e){session={user:null};} }
  const authed=session.user;
  if(page==='landing'){ show($('landing-view'),true);show($('auth-view'),false);show($('app-view'),false); if(!landingLoaded){landingLoaded=true;loadLandingExtras();} return; }
  if(page==='login'||page==='signup'){
    show($('landing-view'),false);show($('auth-view'),true);show($('app-view'),false);
    if(authed){location.hash='#/dashboard';return;}
    $('tab-login').classList.toggle('active',page==='login');
    $('tab-signup').classList.toggle('active',page==='signup');
    show($('login-form'),page==='login'); show($('signup-form'),page==='signup');
    if(page==='signup'){
      const role=params.get('role');
      if(role==='freelancer')$('role-freelancer').checked=true;
      if(role==='client')$('role-client').checked=true;
      $('auth-welcome').innerHTML='Let’s get started <span class="dot-lime">.</span>';
    } else $('auth-welcome').innerHTML='Welcome back <span class="dot-lime">.</span>';
    return;
  }
  if(!authed){
    // landing anchor links (#how, #faq...) — stay on landing, let browser scroll
    if(!APP_PAGES.includes(page)){ show($('landing-view'),true);show($('auth-view'),false);show($('app-view'),false); return; }
    location.hash='#/login'; return;
  }
  show($('landing-view'),false);show($('auth-view'),false);show($('app-view'),true);
  buildAppTabs();ensureDemoButton();
  $('app-avatar').textContent=initials(authed.name);
  $('app-greeting').innerHTML=`<h1>${greet()}, ${esc(authed.name.split(' ')[0])}<span class="dot-lime">.</span></h1><p class="lead">${authed.role==='client'?'Manage your hiring pipeline.':'Track your active work and proposals.'}</p>`;
  show($('dash-client'),authed.role==='client'); show($('dash-freelancer'),authed.role==='freelancer');
  switch(page){
    case 'dashboard': setActiveView('dashboard'); await loadDashboard(); break;
    case 'browse': setActiveView('browse'); if(authed.role==='client'){setBrowseMode(true);await loadMyProjects('browse-list');}else{setBrowseMode(false);await loadBrowse();} break;
    case 'publish': setActiveView('publish'); break;
    case 'project': setActiveView('project'); await loadProject(parseInt(path.split('/')[1]||params.get('id'))); break;
    case 'proposals': setActiveView('proposals'); {const h=document.querySelector('[data-view="proposals"] h1');if(h)h.textContent=authed.role==='client'?'Proposals received':'My proposals';} await loadProposals(); break;
    case 'history': setActiveView('history'); await loadHistory(); break;
    case 'profile': setActiveView('profile'); await loadProfile(); break;
    case 'settings': setActiveView('settings'); loadSettings(); break;
    case 'notifications': setActiveView('notifications'); await loadNotificationsPage(); break;
    default: setActiveView('notfound');
  }
  await refreshUnread();
}
function greet(){const h=new Date().getHours();return h<12?'Good morning':h<18?'Good afternoon':'Good evening';}
function buildAppTabs(){
  const tabs=session.user.role==='client'
    ?[['dashboard','Dashboard'],['browse','My Projects'],['publish','Publish'],['proposals','Proposals'],['history','History']]
    :[['dashboard','Dashboard'],['browse','Browse'],['proposals','My Proposals'],['history','History'],['profile','Profile']];
  const el=$('app-nav-tabs'); el.innerHTML='';
  const cur=location.hash.replace(/^#\/?/,'').split('/')[0]||'dashboard';
  tabs.forEach(([k,l])=>{const a=document.createElement('a');a.href='#/'+k;a.className='app-tab'+(cur===k?' active':'');a.textContent=l;el.appendChild(a);});
}
async function refreshUnread(){
  try{
    const r=await api('notifications'); const n=r.unread||0; const c=$('notif-count');
    if(c){c.textContent=n;c.hidden=n===0;}
    if($('notif-list')) $('notif-list').innerHTML=r.notifications.length
      ? r.notifications.slice(0,6).map(x=>`<li class="${x.read_at?'':'unread'}"><a href="${esc(x.link||'#')}">${esc(x.message)}</a><small>${new Date(x.created_at).toLocaleString()}</small></li>`).join('')
      : '<li class="empty">No notifications yet.</li>';
  }catch(e){}
}
/* PROGRESS + MY PROJECTS */
(function(){const st=document.createElement('style');st.textContent=`
.ff-prog{margin:12px 0}.ff-prog-top{display:flex;justify-content:space-between;font-size:13px;margin-bottom:6px}
.ff-prog-bar{height:8px;border-radius:8px;background:rgba(127,140,170,.25);overflow:hidden}
.ff-prog-bar i{display:block;height:100%;background:linear-gradient(90deg,#2F5BFF,#8fd400);border-radius:8px;transition:width .6s}
.ff-prog-steps{display:flex;gap:6px;margin-top:8px}.ff-prog-steps span{flex:1;height:6px;border-radius:6px;background:rgba(127,140,170,.3)}
.ff-prog-steps span.on{background:#8fd400}.ff-prog small{display:block;margin-top:6px;opacity:.75}
.deliv{margin-top:10px;padding:10px 12px;border:1px dashed rgba(127,140,170,.5);border-radius:12px}
.dash-prog{margin-bottom:14px}
`;document.head.appendChild(st);})();
function progressBar(done,total,extra){
  const pct=total?Math.round(done/total*100):0;
  return `<div class="ff-prog" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="Milestone progress"><div class="ff-prog-top"><span>${done}/${total} milestones approved</span><b>${pct}%</b></div><div class="ff-prog-bar"><i style="width:${pct}%"></i></div><div class="ff-prog-steps">${Array.from({length:total},(_,i)=>`<span class="${i<done?'on':''}"></span>`).join('')}</div>${extra?`<small>${extra}</small>`:''}</div>`;
}
async function loadMyProjects(listName){
  const r=await api('my/projects');const list=$(listName);if(!list)return [];
  if(!r.projects.length){list.innerHTML='<p class="empty">Nothing here yet.</p>';return [];}
  list.innerHTML=r.projects.map(p=>{
    const who=p.client_name?('Client: '+p.client_name):(p.freelancer_name?('Freelancer: '+p.freelancer_name):'Open for proposals');
    const extra=`Paid so far (simulated): ${fmt(p.paid)}${p.ms_review?` · ${p.ms_review} awaiting review`:''}`;
    return `<article class="proj-card"><div class="proj-meta"><span class="tag tag-${(p.status||'').toLowerCase().replace(' ','')}">${esc(p.status)}</span><span>${esc(p.category)}</span>${p.proposal_status?`<span class="tag tag-${p.proposal_status.toLowerCase()}">Proposal: ${esc(p.proposal_status)}</span>`:''}</div><h3>${esc(p.title)}</h3><p class="mono-label">${esc(who)} · ${fmt(p.budget)}${p.proposal_count!=null?` · ${p.proposal_count} proposals`:''}</p>${p.ms_total?progressBar(p.ms_done,p.ms_total,extra):'<p class="mono-label">No milestones yet</p>'}<div class="proj-actions"><a class="btn btn-primary" href="#/project/${p.id}">Open</a></div></article>`;}).join('');
  return r.projects;
}
function setBrowseMode(client){
  const v=document.querySelector('[data-view="browse"]');if(!v)return;
  const h=v.querySelector('h1');if(h)h.textContent=client?'My projects':'Browse projects';
  const f=v.querySelector('.filters');if(f)f.hidden=client;
}
function ensureDashProgress(){
  let b=document.querySelector('[data-js="dash-progress"]');
  if(!b){const wrap=document.querySelector('.dashboard-lists');if(!wrap)return null;
    const card=document.createElement('div');card.className='list-card';card.innerHTML='<h2>Milestone progress</h2><div data-js="dash-progress"></div>';
    wrap.insertBefore(card,wrap.firstChild);b=card.querySelector('[data-js="dash-progress"]');}
  return b;
}
/* DASHBOARD */
async function loadDashboard(){
  try{
    const d=session.data||{};
    $$('dash-active-projects').forEach(el=>el.textContent=d.activeProjects||0);
    ['dash-client-active','dash-freelancer-active'].forEach(k=>{const el=$(k);if(el)el.textContent=d.activeProjects||0;});
    if($('dash-awaiting'))$('dash-awaiting').textContent=d.awaiting||0;
    if($('dash-spent'))$('dash-spent').textContent=fmt(d.spent||0);
    if($('dash-proposals'))$('dash-proposals').textContent=d.proposals||0;
    if($('dash-earned'))$('dash-earned').textContent=fmt(d.earned||0);
    try{const mp=await api('my/projects');const box=ensureDashProgress();
      if(box){const act=mp.projects.filter(p=>p.ms_total).slice(0,4);
        box.innerHTML=act.length?act.map(p=>`<div class="dash-prog"><a href="#/project/${p.id}"><b>${esc(p.title)}</b></a>${progressBar(p.ms_done,p.ms_total)}</div>`).join(''):'<p class="empty">No milestone projects yet.</p>';}
    }catch(e){}
    let html='';
    try{ const p=await api('projects?page=1');
      html=p.projects.slice(0,4).map(x=>`<li><b>${esc(x.title)}</b><br><small class="mono-label">${new Date(x.deadline).toLocaleDateString()} · ${esc(x.category)}</small></li>`).join('');
    }catch(e){}
    if($('dash-deadlines'))$('dash-deadlines').innerHTML=html||'<li class="empty">Nothing urgent.</li>';
  }catch(e){toast(e.message,'error');}
}
/* BROWSE */
let browseState={page:1,q:'',category:'',min:'',max:'',sort:''};
async function loadBrowse(){
  const qs=new URLSearchParams();
  if(browseState.q)qs.set('q',browseState.q);
  if(browseState.category)qs.set('category',browseState.category);
  if(browseState.min)qs.set('minBudget',browseState.min);
  if(browseState.max)qs.set('maxBudget',browseState.max);
  if(browseState.sort)qs.set('sort',browseState.sort);
  qs.set('page',browseState.page);
  try{
    const r=await api('projects?'+qs.toString()); const list=$('browse-list');
    if(!r.projects.length){list.innerHTML='<p class="empty">No projects match. Adjust filters.</p>';return;}
    list.innerHTML=r.projects.map(p=>`<article class="proj-card"><div class="proj-meta"><span class="tag tag-${(p.status||'Open').toLowerCase().replace(' ','')}">${esc(p.status||'Open')}</span><span>${esc(p.category)}</span><span>${p.proposal_count} proposals</span></div><h3>${esc(p.title)}</h3><p>${esc(p.description.slice(0,140))}${p.description.length>140?'…':''}</p><div class="proj-meta"><span>Due ${new Date(p.deadline).toLocaleDateString()}</span><span>by ${esc(p.client_name)}</span></div><div class="proj-budget">${fmt(p.budget)}</div><div class="proj-actions"><a class="btn btn-primary" href="#/project/${p.id}">View & Apply</a></div></article>`).join('');
  }catch(e){toast(e.message,'error');}
}
function bindBrowse(){
  const map=[['browse-search','q'],['browse-category','category'],['browse-budget-min','min'],['browse-budget-max','max'],['browse-sort','sort']];
  let deb;
  map.forEach(([js,key])=>{const el=$(js);if(!el)return;
    const h=()=>{clearTimeout(deb);deb=setTimeout(()=>{browseState[key]=el.value;browseState.page=1;loadBrowse();},300);};
    el.addEventListener(el.tagName==='SELECT'?'change':'input',h);});
}
/* PROJECT DETAIL */
async function loadProject(id){
  if(!id){setActiveView('notfound');return;}
  currentProjectId=id;
  try{
    const r=await api('projects/'+id);
    const p=r.project,c=r.contract,ms=r.milestones||[];
    const isClient=r.myRole==='client', isFreelancer=r.myRole==='freelancer';
    const isAssigned=isFreelancer&&r.myProposal&&r.myProposal.status==='Accepted';
    const fullySigned=!!(c&&c.client_signed_at&&c.freelancer_signed_at);
    const canManage=isClient&&(!c||!c.freelancer_signed_at)&&p.status!=='Completed';
    let proposalsHtml='';
    if(isClient&&r.proposals){
      proposalsHtml=`<h3>Proposals (${r.proposals.length})</h3><div class="card-grid">${r.proposals.map(pr=>`<div class="proj-card"><div><b>${esc(pr.freelancer_name)}</b> <span class="tag tag-${(pr.status||'').toLowerCase()}">${esc(pr.status)}</span></div><p>${esc(pr.cover_letter)}</p><small class="mono-label">${fmt(pr.price)} · ${pr.days} days</small><div class="proj-actions">${pr.status==='Pending'?`<button class="btn btn-primary" data-js="accept-prop" data-id="${pr.id}">Accept</button><button class="btn btn-ghost" data-js="reject-prop" data-id="${pr.id}">Reject</button>`:''}</div></div>`).join('')}</div>`;
    } else if(r.myProposal){
      proposalsHtml=`<div class="detail-row"><dt>Your proposal</dt><dd><span class="tag tag-${(r.myProposal.status||'').toLowerCase()}">${esc(r.myProposal.status)}</span> ${fmt(r.myProposal.price)} · ${r.myProposal.days} days</dd></div>`;
    } else if(isFreelancer&&p.status==='Open'){
      proposalsHtml=`<h3>Submit proposal</h3><form data-js="proposal-form" class="form"><label>Cover letter<textarea data-js="prop-cover" rows="4" required></textarea></label><label>Price<input data-js="prop-price" type="number" min="1" required/></label><label>Days<input data-js="prop-days" type="number" min="1" required/></label><button class="btn btn-primary" type="submit">Send proposal</button></form>`;
    }
    const dels=r.deliverables||[];const doneN=ms.filter(x=>x.status==='Approved').length;
    const msHtml=ms.length?ms.map((m,i)=>{
      const locked=i>0&&ms[i-1].status!=='Approved'; const st=m.status;
      const pay=m.pay_status||(st==='Approved'?'Released':'Unpaid'); let actions='';
      if(!locked&&isAssigned&&fullySigned&&(st==='Pending'||st==='Rejected')){
        actions=`<details class="ms-submit-details"><summary class="btn btn-primary">Submit deliverable</summary><form data-js="ms-deliverable-form" data-id="${m.id}" class="form" style="margin-top:12px"><label>Upload your work (PDF / ZIP / image, up to 3 MB)<input data-js="ms-deliverable-file" type="file" accept="application/pdf,application/zip,image/*"/></label><label>Link (optional if you upload a file)<input data-js="ms-deliverable-link" type="url" placeholder="https://…"/></label><label>Notes<textarea data-js="ms-deliverable-notes" rows="2"></textarea></label><button type="submit" class="btn btn-primary">Submit</button></form></details>`;
      } else if(!locked&&isClient&&st==='Submitted'){
        actions=`<div class="proj-actions"><button class="btn btn-primary" data-js="ms-approve" data-id="${m.id}">Approve</button><button class="btn btn-ghost" data-js="ms-reject" data-id="${m.id}">Reject…</button></div>`;
      } else if(!locked&&isClient&&canManage){
        actions=`<div class="proj-actions"><button class="btn btn-ghost" data-js="ms-delete" data-id="${m.id}">Delete</button></div>`;
      }
      const dHtml=dels.filter(d=>d.milestone_id===m.id).map(d=>`<div class="deliv"><small class="mono-label">Uploaded work · ${esc(d.by_name)} · ${new Date(d.created_at).toLocaleString()}</small>${d.notes?`<p>${esc(d.notes)}</p>`:''}<div class="proj-actions">${d.file_id?`<a class="btn btn-ghost" href="${API_BASE}files/${d.file_id}" target="_blank" rel="noopener">⬇ Download file (${esc((d.mime||'').split('/')[1]||'file')}, ${Math.max(1,Math.round((d.size||0)/1024))} KB)</a>`:''}${d.link&&/^https?:\/\//i.test(d.link)?`<a class="btn btn-ghost" href="${esc(d.link)}" target="_blank" rel="noopener noreferrer">Open link</a>`:''}</div></div>`).join('');
      const lockMsg=locked?`<p><small class="mono-label">🔒 Unlocks after milestone #${ms[i-1].position} is approved</small></p>`:'';
      return `<li class="ms-item ${locked?'locked':''}"><div class="ms-head"><span class="ms-title">#${m.position} ${esc(m.title)}</span><span class="tag tag-${st.toLowerCase()}">${locked?'Locked':esc(st)}</span></div><div class="ms-amount">${fmt(m.amount)} · due ${new Date(m.deadline).toLocaleDateString()}</div>${m.reject_reason?`<p><small class="mono-label">Reason: ${esc(m.reject_reason)}</small></p>`:''}<small><span class="tag tag-simulated">Simulated</span> Payment: ${esc(pay)}</small>${lockMsg}${dHtml}${actions}</li>`;
    }).join(''):'<li class="empty">No milestones yet.</li>';
    const cStatus=!c?'No contract':fullySigned?'Fully signed':(c.client_signed_at||c.freelancer_signed_at)?'Partly signed':'Draft';
    let contractRow=`<div class="detail-row"><dt>Contract</dt><dd>${cStatus}`;
    if(fullySigned)contractRow+=` · <a href="${API_BASE}projects/${p.id}/contract/pdf" target="_blank" class="btn-text">Download PDF</a>`;
    if(c&&!fullySigned){
      if(isClient&&!c.client_signed_at)contractRow+=` · <button class="btn-text" data-js="sign-contract">Sign as client</button>`;
      if(isAssigned&&!c.freelancer_signed_at)contractRow+=` · <button class="btn-text" data-js="sign-contract">Sign as freelancer</button>`;
    }
    contractRow+=`</dd></div>`;
    const total=ms.reduce((s,m)=>s+Number(m.amount||0),0);
    const manager=canManage?`<section class="milestone-manager"><h3>Add milestone</h3><form data-js="add-milestone-form" class="form" style="max-width:100%"><label>Title<input data-js="new-ms-title" required/></label><label>Description<input data-js="new-ms-desc"/></label><label>Amount ($)<input data-js="new-ms-amount" type="number" min="1" required/></label><label>Deadline<input data-js="new-ms-deadline" type="date" required/></label><button type="submit" class="btn btn-primary">Add milestone</button></form><p class="mono-label" style="margin-top:12px">Allocated: ${fmt(total)} / ${fmt(p.budget)}</p></section>`:'';
    $('project-detail').innerHTML=`<div class="project-detail-card"><div class="proj-meta"><span class="tag tag-${p.status.toLowerCase().replace(' ','')}">${esc(p.status)}</span> <span class="mono-label">${esc(p.category)}</span></div><h1>${esc(p.title)}</h1><p>${esc(p.description)}</p><dl><div class="detail-row"><dt>Budget</dt><dd>${fmt(p.budget)}</dd></div><div class="detail-row"><dt>Deadline</dt><dd>${new Date(p.deadline).toLocaleDateString()}</dd></div><div class="detail-row"><dt>Client</dt><dd>${esc(p.client_name)}</dd></div>${p.freelancer_name?`<div class="detail-row"><dt>Freelancer</dt><dd>${esc(p.freelancer_name)}</dd></div>`:''}${contractRow}</dl>${ms.length?progressBar(doneN,ms.length,`Paid so far (simulated): ${fmt(ms.filter(x=>x.status==='Approved').reduce((s,x)=>s+Number(x.amount||0),0))} of ${fmt(total)}`):''}</div>${proposalsHtml}<h3>Milestones</h3><ul class="milestone-list">${msHtml}</ul>${manager}`;
    bindProjectActions(r);
  }catch(e){toast(e.message,'error');setActiveView('notfound');}
}
function bindProjectActions(r){
  document.querySelectorAll('[data-js="accept-prop"]').forEach(b=>b.addEventListener('click',async()=>{
    if(!confirm('Accept this proposal? All others will be rejected.'))return;
    try{await api(`proposals/${b.dataset.id}/accept`,{method:'POST'});toast('Proposal accepted','success');loadProject(currentProjectId);}catch(e){toast(e.message,'error');}
  }));
  document.querySelectorAll('[data-js="reject-prop"]').forEach(b=>b.addEventListener('click',async()=>{
    try{await api(`proposals/${b.dataset.id}/reject`,{method:'POST'});toast('Rejected');loadProject(currentProjectId);}catch(e){toast(e.message,'error');}
  }));
  const pf=$('proposal-form');
  if(pf)pf.addEventListener('submit',async e=>{e.preventDefault();
    try{await api(`projects/${currentProjectId}/proposals`,{method:'POST',body:{cover_letter:$('prop-cover').value,price:Number($('prop-price').value),days:Number($('prop-days').value)}});toast('Proposal sent','success');loadProject(currentProjectId);}catch(e){toast(e.message,'error');}});
  document.querySelectorAll('[data-js="ms-deliverable-form"]').forEach(f=>f.addEventListener('submit',async e=>{e.preventDefault();
    const link=f.querySelector('[data-js="ms-deliverable-link"]').value.trim();
    const notes=f.querySelector('[data-js="ms-deliverable-notes"]').value.trim();
    const file=f.querySelector('[data-js="ms-deliverable-file"]')?.files[0];
    if(!link&&!file)return toast('Upload a file or add a link','error');
    try{let file_id;if(file){file_id=(await uploadFile(file,'deliverable')).file.id;}
      await api(`milestones/${f.dataset.id}/deliverables`,{method:'POST',body:{file_id,link:link||undefined,notes}});toast('Deliverable submitted','success');loadProject(currentProjectId);}catch(e){toast(e.message,'error');}}));
  document.querySelectorAll('[data-js="ms-approve"]').forEach(b=>b.addEventListener('click',async()=>{
    if(!confirm('Approve this milestone? Payment flips to Released (simulated).'))return;
    try{await api(`milestones/${b.dataset.id}/review`,{method:'POST',body:{action:'approve'}});toast('Milestone approved','success');loadProject(currentProjectId);}catch(e){toast(e.message,'error');}}));
  document.querySelectorAll('[data-js="ms-reject"]').forEach(b=>b.addEventListener('click',()=>{
    pendingRejectId=b.dataset.id;$('review-reason').value='';$('review-reject-modal').hidden=false;$('review-reason').focus();}));
  document.querySelectorAll('[data-js="ms-delete"]').forEach(b=>b.addEventListener('click',async()=>{
    if(!confirm('Delete this milestone?'))return;
    try{await api(`milestones/${b.dataset.id}`,{method:'DELETE'});toast('Deleted');loadProject(currentProjectId);}catch(e){toast(e.message,'error');}}));
  const add=$('add-milestone-form');
  if(add)add.addEventListener('submit',async e=>{e.preventDefault();
    try{await api(`projects/${currentProjectId}/milestones`,{method:'POST',body:{title:$('new-ms-title').value,description:$('new-ms-desc').value,amount:Number($('new-ms-amount').value),deadline:$('new-ms-deadline').value}});toast('Milestone added','success');loadProject(currentProjectId);}catch(e){toast(e.message,'error');}});
  document.querySelectorAll('[data-js="sign-contract"]').forEach(b=>b.addEventListener('click',()=>{
    pendingSignProjectId=currentProjectId;$('contract-sign-name').value=session.user.name;$('contract-sign-agree').checked=false;$('contract-sign-modal').hidden=false;$('contract-sign-name').focus();}));
}
/* PROPOSALS / HISTORY / PROFILE / SETTINGS / NOTIFS */
async function loadProposals(){
  try{
    if(session.user.role==='freelancer'){await loadMyProjects('proposals-list');return;}
    const proj=await api('projects?page=1'); const list=$('proposals-list');
    if(!proj.projects.length){list.innerHTML='<p class="empty">No open projects.</p>';return;}
    list.innerHTML=proj.projects.map(p=>`<article class="proj-card"><h3>${esc(p.title)}</h3><div class="proj-meta">${esc(p.category)} · ${p.proposal_count} proposals</div><div class="proj-actions"><a class="btn btn-primary" href="#/project/${p.id}">Review proposals</a></div></article>`).join('');
  }catch(e){toast(e.message,'error');}
}
async function loadHistory(){
  try{
    const r=await api('history'); const filter=$('history-filter'); const list=$('history-list');
    if(filter)filter.innerHTML='<option value="">All projects</option>'+r.projects.map(p=>`<option value="${p.id}">${esc(p.title)}</option>`).join('');
    const render=x=>{ if(!x.history.length){list.innerHTML='<p class="empty">No completed milestones yet.</p>';return;}
      list.innerHTML=`<p class="mono-label">Total (simulated): ${fmt(x.total)}</p><ul class="milestone-list">${x.history.map(h=>`<li class="ms-item"><div class="ms-head"><span class="ms-title">${esc(h.title)}</span><span class="tag tag-${(h.status||'').toLowerCase()}">${esc(h.status)}</span></div><small>${esc(h.project_title)} · ${fmt(h.amount)} · ${h.reviewed_at?new Date(h.reviewed_at).toLocaleDateString():''}</small><small><span class="tag tag-simulated">Simulated</span> ${esc(h.pay_status||'Unpaid')}</small></li>`).join('')}</ul>`;};
    render(r);
    if(filter)filter.onchange=async()=>{render(await api('history'+(filter.value?'?project='+filter.value:'')));};
  }catch(e){toast(e.message,'error');}
}
async function loadProfile(){
  try{const p=(await api('profile')).profile;
    $('profile-name').value=p.name||'';$('profile-headline').value=p.headline||'';$('profile-bio').value=p.bio||'';
    $('profile-skills').value=p.skills||'';$('profile-rate').value=p.hourly_rate||'';$('profile-portfolio').value=p.portfolio_links||'';
  }catch(e){toast(e.message,'error');}
}
async function uploadFile(file,purpose){const fd=new FormData();fd.append('file',file);fd.append('purpose',purpose);return api('files',{method:'POST',body:fd});}
function loadSettings(){const sel=$('settings-theme-select');if(sel)sel.value=localStorage.getItem('ff-theme')||'dark';}
async function loadNotificationsPage(){
  try{const r=await api('notifications');const el=$('notif-page-list');if(!el)return;
    el.innerHTML=r.notifications.length?`<ul>${r.notifications.map(x=>`<li class="${x.read_at?'':'unread'}"><a href="${esc(x.link||'#')}">${esc(x.message)}</a><small>${new Date(x.created_at).toLocaleString()}</small></li>`).join('')}</ul>`:'<p class="empty">No notifications yet.</p>';
    await api('notifications/read-all',{method:'POST'});
  }catch(e){toast(e.message,'error');}
}
/* AUTH + FORMS */
async function login(email,password,keep){const r=await api('auth/login',{method:'POST',body:{email,password,keep}});session=await api('bootstrap');return r;}
function bindAuthForms(){
  const lf=$('login-form');
  if(lf)lf.addEventListener('submit',async e=>{e.preventDefault();const btn=$('login-submit');btn.disabled=true;
    try{await login($('login-email').value,$('login-password').value,$('login-keep').checked);toast('Welcome back','success');location.hash='#/dashboard';await route();}
    catch(e){$('login-error').textContent=e.message;}finally{btn.disabled=false;}});
  const eye=$('login-eye');
  if(eye)eye.addEventListener('click',()=>{const i=$('login-password');const s=i.type==='text';i.type=s?'password':'text';eye.setAttribute('aria-pressed',String(!s));});
  $('demo-client-btn')?.addEventListener('click',async()=>{try{await login('priya@demo.flow','Demo1234!',false);location.hash='#/dashboard';await route();toast('Logged in as Demo Client','success');setTimeout(openSimulator,600);}catch(e){toast(e.message,'error');}});
  $('demo-freelancer-btn')?.addEventListener('click',async()=>{try{await login('shuvam@demo.flow','Demo1234!',false);location.hash='#/dashboard';await route();toast('Logged in as Demo Freelancer','success');setTimeout(openSimulator,600);}catch(e){toast(e.message,'error');}});
  $('signup-next')?.addEventListener('click',()=>{
    const n=$('signup-name').value.trim(),em=$('signup-email').value.trim(),pw=$('signup-password').value,cf=$('signup-confirm').value;
    if(!n||!em||!pw)return toast('Fill all fields','error');
    if(pw!==cf)return toast('Passwords do not match','error');
    if(!$('signup-terms').checked)return toast('Accept the terms','error');
    $('signup-step-1').hidden=true;$('signup-step-2').hidden=false;});
  $('signup-back')?.addEventListener('click',()=>{$('signup-step-1').hidden=false;$('signup-step-2').hidden=true;});
  const sf=$('signup-form');
  if(sf)sf.addEventListener('submit',async e=>{e.preventDefault();
    const roleEl=document.querySelector('input[name="role"]:checked');if(!roleEl)return toast('Choose a role','error');
    const btn=$('signup-submit');btn.disabled=true;
    try{await api('auth/register',{method:'POST',body:{name:$('signup-name').value.trim(),email:$('signup-email').value.trim(),password:$('signup-password').value,role:roleEl.value}});
      session=await api('bootstrap');toast('Account created','success');location.hash='#/dashboard';await route();}
    catch(e){toast(e.message,'error');}finally{btn.disabled=false;}});
  $('signup-password')?.addEventListener('input',()=>{
    const pw=$('signup-password').value,email=$('signup-email').value.toLowerCase(),name=$('signup-name').value.toLowerCase().split(' ')[0];
    const checks={'pw-req-char':pw.length>=10,'pw-req-upper':/[A-Z]/.test(pw),'pw-req-lower':/[a-z]/.test(pw),'pw-req-num':/[0-9]/.test(pw),'pw-req-special':/[^A-Za-z0-9]/.test(pw),'pw-req-nomatch':pw.length>0&&(!email||!pw.toLowerCase().includes(email))&&(!name||!pw.toLowerCase().includes(name)),'pw-req-common':!['password123','12345678','qwerty123','letmein123'].includes(pw.toLowerCase())};
    let score=0;for(const[k,v]of Object.entries(checks)){const el=$(k);if(el)el.classList.toggle('ok',v);if(v)score++;}
    const bar=$('pw-meter')?.querySelector('.pw-meter-bar'),label=$('pw-meter-label'),pct=Math.round(score/7*100);
    if(bar){bar.style.width=pct+'%';bar.style.background=pct<40?'var(--danger)':pct<70?'var(--warning)':'var(--success)';}
    if(label)label.textContent='Strength: '+(score<3?'weak':score<5?'fair':score<7?'strong':'excellent');});
  $('signup-confirm')?.addEventListener('input',()=>{const m=$('confirm-match');if(!m)return;const ok=$('signup-password').value===$('signup-confirm').value;m.textContent=ok?'✓ Matches':'✗ Does not match';m.className='pw-match '+(ok?'ok':'bad');});
  $('signup-eye')?.addEventListener('click',()=>{const i=$('signup-password');const s=i.type==='text';i.type=s?'password':'text';});
  [['login-password','login-caps'],['signup-password','caps-warning']].forEach(([inp,cap])=>{
    $(inp)?.addEventListener('keyup',e=>{const c=$(cap);if(c)c.hidden=!e.getModifierState||!e.getModifierState('CapsLock');});});
  $('profile-form')?.addEventListener('submit',async e=>{e.preventDefault();
    try{let avatar_file_id,resume_file_id;
      const av=$('profile-avatar-upload')?.files[0],rs=$('profile-resume-upload')?.files[0];
      if(av){avatar_file_id=(await uploadFile(av,'avatar')).file.id;}
      if(rs){resume_file_id=(await uploadFile(rs,'resume')).file.id;}
      await api('profile',{method:'PATCH',body:{headline:$('profile-headline').value,bio:$('profile-bio').value,skills:$('profile-skills').value,hourly_rate:$('profile-rate').value,portfolio_links:$('profile-portfolio').value,avatar_file_id,resume_file_id}});
      toast('Profile saved','success');}catch(e){toast(e.message,'error');}});
  $('change-pw-form')?.addEventListener('submit',async e=>{e.preventDefault();
    try{await api('auth/change-password',{method:'POST',body:{current:$('change-pw-current').value,next:$('change-pw-next').value}});
      toast('Password changed. Please log in again.','success');session=null;location.hash='#/login';await route();}catch(e){toast(e.message,'error');}});
  $('change-pw-eye')?.addEventListener('click',()=>{const i=$('change-pw-next');i.type=i.type==='text'?'password':'text';});
  $('settings-theme-select')?.addEventListener('change',e=>applyTheme(e.target.value));
  $('logout-btn')?.addEventListener('click',async()=>{await api('auth/logout',{method:'POST'});session=null;location.hash='#/';await route();toast('Logged out');});
  $('publish-form')?.addEventListener('submit',async e=>{e.preventDefault();
    try{await api('projects',{method:'POST',body:{title:$('publish-title').value,description:$('publish-description').value,category:$('publish-category').value,skills:$('publish-skills').value,budget:Number($('publish-budget').value),deadline:$('publish-deadline').value}});
      toast('Project published','success');location.hash='#/dashboard';await route();}catch(e){toast(e.message,'error');}});
  $('notif-bell')?.addEventListener('click',e=>{e.stopPropagation();const d=$('notif-dropdown');d.hidden=!d.hidden;$('user-menu').hidden=true;refreshUnread();});
  $('user-menu-btn')?.addEventListener('click',e=>{e.stopPropagation();const d=$('user-menu');d.hidden=!d.hidden;$('notif-dropdown').hidden=true;});
  document.addEventListener('click',e=>{
    if(!e.target.closest('[data-js="notif-dropdown"],[data-js="notif-bell"]'))$('notif-dropdown').hidden=true;
    if(!e.target.closest('[data-js="user-menu"],[data-js="user-menu-btn"]'))$('user-menu').hidden=true;});
  $('notif-mark-all')?.addEventListener('click',async()=>{await api('notifications/read-all',{method:'POST'});refreshUnread();});
  $('review-reject-cancel')?.addEventListener('click',()=>{$('review-reject-modal').hidden=true;});
  $('review-reject-confirm')?.addEventListener('click',async()=>{
    const reason=$('review-reason').value.trim();if(!reason)return toast('Reason is required','error');
    try{await api(`milestones/${pendingRejectId}/review`,{method:'POST',body:{action:'reject',reason}});toast('Milestone rejected');$('review-reject-modal').hidden=true;loadProject(currentProjectId);}catch(e){toast(e.message,'error');}});
  $('contract-sign-cancel')?.addEventListener('click',()=>{$('contract-sign-modal').hidden=true;});
  $('contract-sign-confirm')?.addEventListener('click',async()=>{
    if(!$('contract-sign-agree').checked)return toast('Please tick the agreement','error');
    const sig=$('contract-sign-name').value.trim();if(!sig)return toast('Type your full name','error');
    try{await api(`projects/${pendingSignProjectId}/contract/sign`,{method:'POST',body:{signature:sig}});toast('Signed','success');$('contract-sign-modal').hidden=true;loadProject(currentProjectId);}catch(e){toast(e.message,'error');}});
  $('newsletter-form')?.addEventListener('submit',e=>{e.preventDefault();toast('Demo only — no email is sent.','info');});
}
/* LANDING */
async function loadLandingExtras(){
  try{const s=await api('stats');const vals=[s.projects,s.freelancers,s.approved];
    document.querySelectorAll('[data-count]').forEach((el,i)=>{const target=vals[i]||0;let start=null;const dur=1400;
      function step(t){if(!start)start=t;const p=Math.min((t-start)/dur,1);el.textContent=Math.round(target*p);if(p<1)requestAnimationFrame(step);}
      requestAnimationFrame(step);});}catch(e){}
  try{const r=await api('freelancers/top');const grid=$('talent-grid');if(!grid)return;
    const map={'Shuvam Chatterjee':'avatars/shuvam.jpg','Soumyadeep Das':'avatars/soumyadeep.jpg'};
    grid.innerHTML=r.freelancers.map(f=>{const src=map[f.name]||'';
      const inner=f.avatar_file_id?`<img src="${API_BASE}files/${f.avatar_file_id}" alt="${esc(f.name)}"/>`:(src?`<img src="${src}" alt="${esc(f.name)}" onerror="this.replaceWith(document.createTextNode('${esc(initials(f.name))}'))"/>`:esc(initials(f.name)));
      return `<article class="talent-card"><div class="talent-avatar">${inner}</div><div class="talent-info"><h3>${esc(f.name)}</h3><div class="talent-headline">${esc(f.headline||'Freelance specialist')}</div><div class="talent-skills">${esc(f.skills||'')}</div><div class="talent-stars">★★★★★ <small>Top rated</small></div><div class="talent-rate">$${esc(f.hourly_rate||0)}/hr <small>· ${f.wins} contracts won</small></div></div></article>`;}).join('');
  }catch(e){}
}
/* REVEAL / HEADER / CMD / MOBILE */
function setupReveal(){
  if(!('IntersectionObserver' in window)){document.querySelectorAll('.reveal').forEach(el=>el.classList.add('visible'));return;}
  const io=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting){e.target.classList.add('visible');io.unobserve(e.target);}}),{threshold:0.12});
  document.querySelectorAll('.reveal').forEach(el=>io.observe(el));
}
function setupHeaderScroll(){
  const h=document.querySelector('[data-js="site-header"]');if(!h)return;let s=false;
  window.addEventListener('scroll',()=>{if(s)return;s=true;requestAnimationFrame(()=>{h.classList.toggle('scrolled',window.scrollY>40);s=false;});},{passive:true});
}
function setupCmdPalette(){
  const palette=$('cmd-palette'),input=$('cmd-input'),results=$('cmd-results');if(!palette)return;
  const pages=[['#/dashboard','Dashboard'],['#/browse','Browse'],['#/publish','Publish project'],['#/proposals','Proposals'],['#/history','History'],['#/profile','Profile'],['#/settings','Settings'],['#/notifications','Notifications']];
  function show(){palette.hidden=false;input.value='';render('');input.focus();}
  function hide(){palette.hidden=true;}
  function render(q){const f=pages.filter(p=>p[1].toLowerCase().includes(q.toLowerCase()));
    results.innerHTML=f.map(p=>`<li data-href="${p[0]}">${p[1]}</li>`).join('');
    results.querySelectorAll('li').forEach(li=>li.addEventListener('click',()=>{location.hash=li.dataset.href;hide();}));}
  document.addEventListener('keydown',e=>{
    if((e.ctrlKey||e.metaKey)&&e.key==='k'){e.preventDefault();show();}
    else if(e.key==='Escape')hide();
    else if(e.key==='/'&&!e.target.matches('input,textarea,select')){e.preventDefault();show();}});
  input?.addEventListener('input',()=>render(input.value));
  palette.addEventListener('click',e=>{if(e.target===palette)hide();});
  $('cmd-open')?.addEventListener('click',show);
}
function trapFocus(modal){
  const f=modal.querySelectorAll('button,input,textarea,select,a[href]');if(!f.length)return;
  const first=f[0],last=f[f.length-1];
  modal.addEventListener('keydown',e=>{
    if(e.key==='Escape')modal.hidden=true;
    if(e.key!=='Tab')return;
    if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}
    else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}});
}
function setupMobileMenu(){
  const btn=$('mobile-menu-toggle'),menu=document.getElementById('mobile-menu');if(!btn||!menu)return;
  const set=o=>{menu.hidden=!o;btn.setAttribute('aria-expanded',String(o));};
  btn.addEventListener('click',()=>set(menu.hidden));
  menu.addEventListener('click',e=>{if(e.target.closest('a'))set(false);});
}
/* DEMO SIMULATOR (hackathon walkthrough) */
const DEMO_STEPS=[
  'Client publishes a project + freelancer proposal',
  'Proposal accepted · 3 milestones created',
  'Client signs the contract',
  'Freelancer signs · contract PDF ready',
  'Milestone 1 submitted',
  'Milestone 1 approved · payment released',
  'Milestone 2 submitted',
  'Milestone 2 approved · payment released',
  'Milestone 3 submitted',
  'Milestone 3 approved · payment released'
];
(function(){const st=document.createElement('style');st.textContent=`
.sim-overlay{position:fixed;inset:0;background:rgba(5,8,14,.78);backdrop-filter:blur(4px);z-index:1000;display:flex;align-items:center;justify-content:center;padding:16px}
.sim-card{width:min(960px,100%);max-height:92vh;overflow:auto;background:#0F1620;color:#fff;border:1px solid #243049;border-radius:20px;padding:24px;box-shadow:0 30px 80px rgba(0,0,0,.5)}
.sim-head{display:flex;justify-content:space-between;gap:16px;align-items:flex-start;margin-bottom:18px}
.sim-head h2{margin:2px 0 4px;font-size:26px}.sim-head p{margin:0;color:#A8B3D6}
.sim-kicker{font-family:'JetBrains Mono',monospace;font-size:11px;letter-spacing:.12em;color:#D4F53C}
.sim-x{background:none;border:1px solid #243049;color:#fff;border-radius:50%;width:36px;height:36px;cursor:pointer;font-size:16px}
.sim-body{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.3fr);gap:24px}
@media(max-width:760px){.sim-body{grid-template-columns:1fr}}
.sim-steps{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.sim-steps li{display:flex;gap:10px;align-items:center;padding:8px 10px;border-radius:12px;border:1px solid transparent;color:#7d89ad;font-size:14px}
.sim-dot{flex:none;width:24px;height:24px;border-radius:50%;border:1px solid #31405f;display:grid;place-items:center;font-size:11px;font-family:'JetBrains Mono',monospace}
.sim-steps li.active{border-color:#2F5BFF;color:#fff;background:rgba(47,91,255,.12)}
.sim-steps li.active .sim-dot{border-color:#2F5BFF}
.sim-steps li.done{color:#fff}.sim-steps li.done .sim-dot{background:#D4F53C;border-color:#D4F53C;color:#0B0F14;font-weight:800}
.sim-flow{display:flex;align-items:center;gap:12px;margin-bottom:16px}
.sim-party{flex:none;width:150px;background:#0B0F14;border:1px solid #243049;border-radius:16px;padding:14px;display:flex;flex-direction:column;gap:2px}
.sim-party b{font-size:11px;letter-spacing:.1em;color:#7B97FF;text-transform:uppercase;font-family:'JetBrains Mono',monospace}
.sim-name{font-weight:700}.sim-wallet{font-size:24px;font-weight:800;color:#D4F53C;transition:transform .3s}.sim-wallet.pop{transform:scale(1.18)}
.sim-party small{color:#7d89ad;font-size:11px}
.sim-track{position:relative;flex:1;height:2px;background:#31405f;min-width:40px}
.sim-coin{position:absolute;top:-15px;left:0;opacity:0;padding:4px 10px;border-radius:99px;background:#D4F53C;color:#0B0F14;font-weight:800;font-size:13px;white-space:nowrap}
.sim-coin.go{animation:simcoin 1.5s ease forwards}
@keyframes simcoin{0%{left:0;opacity:0}12%{opacity:1}88%{opacity:1}100%{left:calc(100% - 56px);opacity:0}}
.sim-log{min-height:74px;background:#0B0F14;border:1px solid #243049;border-radius:14px;padding:14px;line-height:1.5;color:#dfe6ff}
.sim-bar{height:6px;background:#1b2538;border-radius:6px;margin:14px 0;overflow:hidden}.sim-bar div{height:100%;width:0;background:linear-gradient(90deg,#2F5BFF,#D4F53C);transition:width .5s}
.sim-actions{display:flex;flex-wrap:wrap;gap:10px}
.sim-link{background:none;border:0;color:#7d89ad;text-decoration:underline;cursor:pointer;margin-top:12px;font-size:12px;padding:0}
.demo-run-btn{white-space:nowrap}
`;document.head.appendChild(st);})();
let sim=null;
function simQ(n){return sim&&sim.el.querySelector(`[data-sim="${n}"]`);}
function ensureDemoButton(){
  const box=document.querySelector('.app-actions');if(!box||box.querySelector('[data-js="demo-run"]'))return;
  const b=document.createElement('button');b.type='button';b.className='btn btn-primary demo-run-btn';b.setAttribute('data-js','demo-run');
  b.textContent='▶ Run demo';b.style.padding='8px 14px';b.addEventListener('click',openSimulator);box.insertBefore(b,box.firstChild);
}
function openSimulator(){
  if(sim)return;
  const el=document.createElement('div');el.className='sim-overlay';
  el.innerHTML=`<div class="sim-card" role="dialog" aria-modal="true" aria-label="Live demo simulation">
    <div class="sim-head"><div><span class="sim-kicker">HACKATHON DEMO</span><h2>Live project simulation</h2>
      <p>Proposal → contract → milestones → simulated payments. Everything is saved in the real database.</p></div>
      <button type="button" class="sim-x" data-sim="close" aria-label="Close">✕</button></div>
    <div class="sim-body">
      <ol class="sim-steps">${DEMO_STEPS.map((t,i)=>`<li data-step="${i+1}"><span class="sim-dot">${i+1}</span><span>${t}</span></li>`).join('')}</ol>
      <div class="sim-stage">
        <div class="sim-flow">
          <div class="sim-party"><b>Client</b><span class="sim-name">Priya Sharma</span><span class="sim-wallet" data-sim="client-wallet">$5,000</span><small>simulated balance</small></div>
          <div class="sim-track"><div class="sim-coin" data-sim="coin">$</div></div>
          <div class="sim-party"><b>Freelancer</b><span class="sim-name">Shuvam Chatterjee</span><span class="sim-wallet" data-sim="free-wallet">$0</span><small>simulated earnings</small></div>
        </div>
        <div class="sim-log" data-sim="log" aria-live="polite">Press “Next step” to start, or “Auto-play” to run the whole flow.</div>
        <div class="sim-bar"><div data-sim="bar"></div></div>
        <div class="sim-actions">
          <button type="button" class="btn btn-primary" data-sim="next">Next step ▶</button>
          <button type="button" class="btn btn-ghost" data-sim="auto">Auto-play</button>
          <a class="btn btn-ghost" data-sim="pdf" target="_blank" rel="noopener" hidden>⬇ Download contract PDF</a>
          <a class="btn btn-ghost" data-sim="open" href="#/dashboard" hidden>Open project</a>
        </div>
        <button type="button" class="sim-link" data-sim="reset">Clear previous demo runs</button>
      </div></div></div>`;
  document.body.appendChild(el);
  sim={el,pid:null,step:0,paid:0,auto:false,busy:false,done:false,timer:null};
  sim.onKey=e=>{if(e.key==='Escape')closeSimulator();};document.addEventListener('keydown',sim.onKey);
  el.addEventListener('click',e=>{
    if(e.target===el)return closeSimulator();
    const b=e.target.closest('[data-sim]');if(!b)return;const k=b.getAttribute('data-sim');
    if(k==='close'||k==='open')closeSimulator();
    else if(k==='next')simAdvance();
    else if(k==='auto')simToggleAuto();
    else if(k==='reset')simReset();
  });
  simPaint();simQ('next').focus();
}
function closeSimulator(){
  if(!sim)return;clearTimeout(sim.timer);document.removeEventListener('keydown',sim.onKey);sim.el.remove();sim=null;
  route();
}
function simPaint(){
  sim.el.querySelectorAll('.sim-steps li').forEach(li=>{const n=+li.dataset.step;
    li.classList.toggle('done',n<=sim.step);li.classList.toggle('active',n===sim.step+1&&!sim.done);});
  simQ('bar').style.width=(sim.step/DEMO_STEPS.length*100)+'%';
  simQ('client-wallet').textContent=fmt(5000-sim.paid);simQ('free-wallet').textContent=fmt(sim.paid);
}
async function simAdvance(){
  if(!sim||sim.busy||sim.done)return;sim.busy=true;simQ('next').disabled=true;
  try{
    const r=await api('demo/advance',{method:'POST',body:sim.pid?{project_id:sim.pid}:{}});
    if(!sim)return;
    sim.pid=r.project_id;sim.step=r.step;sim.done=!!r.done;
    simQ('log').innerHTML=`<b>${esc(r.title)}</b><br>${esc(r.detail)}`;
    if(r.pdf){const p=simQ('pdf');p.href=API_BASE+'projects/'+sim.pid+'/contract/pdf';p.hidden=false;}
    const o=simQ('open');o.href='#/project/'+sim.pid;o.hidden=false;
    if(r.payment){
      const coin=simQ('coin');coin.textContent='$'+Number(r.payment.amount).toLocaleString();coin.classList.remove('go');void coin.offsetWidth;coin.classList.add('go');
      setTimeout(()=>{if(!sim)return;sim.paid+=r.payment.amount;simPaint();
        ['client-wallet','free-wallet'].forEach(k=>{const w=simQ(k);w.classList.add('pop');setTimeout(()=>w.classList.remove('pop'),400);});},1300);
    }else simPaint();
    if(sim.done){simQ('log').innerHTML+='<br><b>✓ Simulation complete.</b> Download the contract PDF or open the project.';simQ('next').textContent='Completed ✓';sim.auto=false;simQ('auto').textContent='Auto-play';}
  }catch(e){toast(e.message,'error');if(sim)sim.auto=false;}
  finally{if(sim){sim.busy=false;simQ('next').disabled=sim.done;}}
}
function simToggleAuto(){
  if(!sim||sim.done)return;sim.auto=!sim.auto;simQ('auto').textContent=sim.auto?'Pause':'Auto-play';
  const loop=async()=>{if(!sim||!sim.auto||sim.done)return;await simAdvance();if(sim&&sim.auto&&!sim.done)sim.timer=setTimeout(loop,2600);};
  if(sim.auto)loop();else clearTimeout(sim.timer);
}
async function simReset(){
  if(!sim)return;clearTimeout(sim.timer);sim.auto=false;
  try{await api('demo/reset',{method:'POST'});toast('Demo runs cleared','success');}catch(e){return toast(e.message,'error');}
  Object.assign(sim,{pid:null,step:0,paid:0,done:false,busy:false});
  simQ('pdf').hidden=true;simQ('open').hidden=true;simQ('next').disabled=false;simQ('next').textContent='Next step ▶';simQ('auto').textContent='Auto-play';
  simQ('log').textContent='Reset. Press “Next step” to start again.';simPaint();
}
/* INIT */
window.addEventListener('hashchange',route);
window.addEventListener('DOMContentLoaded',async()=>{
  document.documentElement.classList.add('js-enabled');
  // force-hide overlays so nothing blurs the page on boot
  ['contract-sign-modal','review-reject-modal','cmd-palette','notif-dropdown','user-menu','banner-wake','banner-offline'].forEach(id=>{const el=$(id);if(el)el.hidden=true;});
  if(location.protocol==='file:'){const b=$('banner-offline');if(b){b.textContent='Open via http://localhost:3000, not file://';b.hidden=false;}}
  bindAuthForms();bindBrowse();setupReveal();setupHeaderScroll();setupCmdPalette();setupMobileMenu();
  document.querySelectorAll('.modal').forEach(trapFocus);
  const yr=$('copyright-year');if(yr)yr.textContent=new Date().getFullYear();
  const track=document.querySelector('.testimonials-track');
  $('carousel-prev')?.addEventListener('click',()=>track?.scrollBy({left:-320,behavior:'smooth'}));
  $('carousel-next')?.addEventListener('click',()=>track?.scrollBy({left:320,behavior:'smooth'}));
  // landing nav links: scroll to the section (or go back to the landing page first)
  document.addEventListener('click',e=>{
    const a=e.target.closest('[data-scroll]');if(!a)return;e.preventDefault();
    const id=a.getAttribute('data-scroll');
    const go=()=>{const t=document.getElementById(id);if(t)t.scrollIntoView({behavior:'smooth',block:'start'});};
    const lv=$('landing-view');
    if(!lv||lv.hidden){location.hash='#/';setTimeout(go,350);}else go();
  });
  await route();
});