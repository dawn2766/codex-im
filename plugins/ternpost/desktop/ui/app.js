/* Same-origin UI only. No local tokens, external QR service, analytics or SDK. */
'use strict';
const $ = (s,root=document) => root.querySelector(s);
const $$ = (s,root=document) => [...root.querySelectorAll(s)];
const form = $('#settingsForm');
const field = name => form.elements.namedItem(name);
const codes = ['weixin','qq'];
const E = {
  skip:'Skip to main content',title:'Control room',subtitle:'A private line from WeChat and QQ to Codex on this computer.',
  connecting:'Connecting to this computer…',overview:'Channels',settings:'Settings',diagnostics:'Diagnostics',
  yourChannels:'Message channels',manage:'Manage',rebind:'Pair again',unbind:'Unbind',weixin:'WeChat',qq:'QQ',
  currentWork:'Current workspace',configure:'Configure workspace',life:'Closing this page does not stop background listeners. Keep this computer awake and online. To stop receiving tasks, use the channel’s Stop button.',
  settingsTitle:'Workspace & permissions',environment:'Runtime',workspace:'Project workspace',workspaceHelp:'Enter the absolute path of an existing project, not an entire drive or home directory.',
  codexPath:'Codex executable',codexPh:'Enter a path or detect automatically',detect:'Detect',browse:'Browse…',timeout:'Task timeout (minutes)',
  channelProfiles:'Channel permissions & identities',profileHint:'An identity changes how Codex responds, not its privileges. Workspace write can modify project files. Additional system permissions cannot be approved from a phone.',
  permissions:'Task permissions',readonly:'Read only',writable:'Workspace write',preset:'Identity preset',assistant:'General assistant',reviewer:'Code reviewer',developer:'Developer',model:'Model (optional)',modelPh:'Use Codex default',
  export:'Native file delivery',allowFiles:'Allow files from an authorized directory',fileHint:'Files are sent only when explicitly requested, to a locally paired account. Check the directory before enabling.',
  fileRoot:'Authorized export directory',rootPh:'Leave blank to use the workspace',fileMax:'Max file size (MiB)',saveHint:'Saving locally does not start listeners or send messages.',discard:'Discard changes',save:'Save settings',
  health:'Local diagnostics',signals:'Runtime signals',private:'For local management only. Do not share pairing codes, one-time phrases or verification codes.',
  footer:'Runs locally · Owner-bound private messages',pairing:'Pair your account',pin:'Verification code from your phone',submit:'Submit',cancelPair:'Cancel pairing',confirmPhone:'This is my account',secretHint:'Use this computer only. Never forward the QR code, phrase or PIN.',back:'Back',confirm:'Confirm',quit:'Quit background service',
  manualTitle:'Use an existing QQ bot',manualHint:'For a bot you manage on QQ Open Platform. A one-time private message from your account will be required.',manualNext:'Verify private chat',startupTitle:'Windows sign-in'
};
const Z = {};
for (const n of $$('[data-i]')) Z[n.dataset.i] ??= n.textContent;
for (const n of $$('[data-ph]')) Z[n.dataset.ph] ??= n.placeholder;
const dynamic = {
  online:['已连接本机','Connected locally'],lost:['本机未连接','Not connected'],quitDone:['后台已退出。双击 Codex IM 快捷方式可重新打开。','The background service has quit. Reopen it with the Codex IM shortcut.'],
  offline:['无法连接本机后台。请用 Codex IM 快捷方式重新打开控制台。','The local service is unavailable. Reopen the control room using the Codex IM shortcut.'],
  expired:['此页面的本机授权已失效，请用 Codex IM 快捷方式重新打开。','This local session is no longer authorized. Reopen it using the Codex IM shortcut.'],
  badReply:['本机后台返回了无效响应。','The local service returned an invalid response.'],requestFailed:['操作未完成，请查看本地诊断。','The operation did not complete. Check local diagnostics.'],
  unbound:['未绑定','Not paired'],bound:['已绑定','Paired'],stopped:['已停止','Stopped'],starting:['启动中','Starting'],running:['接收中','Listening'],retrying:['重连中','Reconnecting'],external:['外部占用','In use externally'],error:['需检查','Needs attention'],stopping:['停止中','Stopping'],unknown:['未知','Unknown'],
  start:['启动接收','Start listening'],stop:['停止接收','Stop listening'],pairBtn:['扫码绑定','Pair with QR'],wait:['请稍候…','Please wait…'],busyChannel:['通道被占用','Channel in use'],
  unboundDesc:['绑定自己的账号后，即可在私聊中给 Codex 发布任务。','Pair your own account to send tasks to Codex in a private chat.'],
  dormantDesc:['账号已绑定。启动接收后即可从手机发送任务。','Account paired. Start listening to accept tasks from your phone.'],
  noWorkDesc:['账号已绑定。请先在配置中选择项目工作区。','Account paired. Choose a project workspace in Settings first.'],
  runningDesc:['后台正等待已绑定账号的私聊任务。','Listening in the background for the paired owner’s private messages.'],
  externalDesc:['此通道已被其他监听或配对进程占用。请在原进程中停止。','Another listener or pairing process is using this channel. Stop it there first.'],
  retryDesc:['后台正在重试连接，无需保持此页面打开。','The listener is reconnecting. This page can be closed.'],
  errorDesc:['通道未正常运行。请查看诊断后重试。','The channel is not running normally. Check diagnostics, then try again.'],
  changingDesc:['后台正在更新通道状态。','The background service is updating this channel.'],
  needWork:['设置工作区','Set workspace'],unset:['尚未指定','Not configured'],unsaved:['有未保存的更改','Unsaved changes'],saved:['配置已保存到本机。','Settings saved on this computer.'],
  activeCount:['运行中','listening'],detectMiss:['未检测到 Codex，请浏览或输入可执行文件的绝对路径。','Codex was not detected. Browse or enter its executable path.'],
  detectOK:['已填入检测到的 Codex 路径；保存配置后生效。','Detected Codex path filled in. Save settings to apply.'],
  disconnected:['未连接','Disconnected'],localService:['本机控制服务','Local control service'],softwareVer:['插件版本','Plugin version'],
  activeJobs:['通道接收状态','Channel listeners'],roleSeparator:[' · ',' · '],
  rebindTitle:['替换此通道的绑定？','Replace this channel’s pairing?'],rebindBody:['将开始新的二维码配对。只有成功完成后，新的账号才会替换原绑定。请只使用自己的账号。','This begins a new QR pairing. Only a successful pairing replaces the existing account. Use your own account only.'],
  unbindTitle:['解除本机绑定？','Remove the local pairing?'],unbindBody:['将移除此通道在本机的凭据与回复上下文，Codex 会话会保留。要再次使用需重新绑定；如需撤销平台授权，请在微信或 QQ 端操作。','This removes local credentials and reply context, but keeps your Codex chats. You must pair again to reconnect. To revoke provider authorization, use WeChat or QQ.'],
  unboundOK:['已解除本机绑定。','Local pairing removed.'],startOK:['已请求启动后台接收。','Background start requested.'],stopOK:['已请求停止此通道。','Stop requested for this channel.'],
  stopTitle:['停止后台接收？','Stop listening?'],stopBody:['此通道将不再接收新任务，正在执行的任务可能中断。绑定和配置会保留。','This channel will stop receiving new tasks and an active task may be interrupted. Its pairing and settings will be kept.'],
  sensitiveTitle:['确认更新授权范围','Review scope change'],sensitiveBody:['请确认下列配置是你有意授予的范围，再保存。','Confirm the following changes are intentional before saving.'],
  exportScope:['文件可从以下目录发送：','Files may be sent from: '],workScope:['任务工作区：','Task workspace: '],allowWrite:['允许修改工作区文件','may modify workspace files'],
  workspaceFallback:['（未设置）','(not set)'],discardTitle:['放弃未保存的更改？','Discard unsaved changes?'],discardBody:['将重新载入已保存的本机配置。','The last saved local settings will be restored.'],
  pairStart:['正在准备官方配对流程…','Preparing the provider pairing flow…'],scanHint:['请使用自己的手机扫描二维码，并在官方页面核对后确认。','Scan with your own phone and confirm the details on the provider’s page.'],
  phraseHint:['请用本人的账号将下方一次性短语私聊发送给机器人。','Send the one-time phrase below to the bot in a private message from your own account.'],
  pinHint:['请在这里输入手机上显示的验证码。','Enter the verification code displayed on your phone.'],
  confirmHint:['请核对手机上授权的账号和机器人。只在确认是你本人时继续。','Check the account and bot on your phone. Continue only if they belong to you.'],
  pairWait:['等待手机端确认…','Waiting for confirmation on your phone…'],pairSave:['正在保存到本机…','Saving to this computer…'],
  pairDone:['绑定完成。不会自动开始监听或发送消息。','Pairing complete. No listener or outgoing message has been started.'],
  pairFailed:['未能完成配对。请关闭后重试。','Pairing did not complete. Close this dialog and try again.'],close:['关闭','Close'],
  invalidPin:['请输入手机上显示的数字验证码。','Enter the numeric verification code from your phone.'],quitTitle:['退出整个 Codex IM 后台？','Quit the entire Codex IM service?'],
  quitBody:['两个通道都将停止接收消息，正在执行的任务可能中断。只想关闭控制台的话，直接关掉浏览器标签页即可。','Both channels will stop listening and active tasks may be interrupted. To close only the control room, close this tab instead.'],
  preparing:['正在读取状态…','Reading status…'],bindFirst:['先绑定自己的账号','Pair your account first'],editLocal:['编辑范围：','Edit scope: ']
};
Object.assign(dynamic, {
  newThreads:['切换工作区后，两个通道将在新工作区开始新会话。原有 Codex 对话和账号绑定会保留。','After switching workspaces, both channels start new conversations in the new workspace. Existing Codex chats and account pairings are kept.'],
  startupEnable:['登录时恢复当前监听','Resume listeners at sign-in'],startupDisable:['取消登录启动','Disable at sign-in'],
  startupOn:['下次 Windows 登录时将恢复：','Will resume at the next Windows sign-in: '],
  startupOff:['默认关闭。先启动所需通道，再启用；只记住当前由桌面管理器启动的监听。','Off by default. Start the desired channels, then enable. Only currently managed listeners are remembered.'],
  startupEnableBody:['将在下次 Windows 登录时恢复以下通道，不要求打开终端。电脑关闭或休眠时不能接收。','These listeners will resume at the next Windows sign-in, without a terminal. A sleeping or powered-off computer cannot receive tasks.'],
  startupDisableBody:['将移除下次登录启动。已启动的监听不会停止。','This removes the next sign-in launch. Currently running listeners will not stop.']
});
let lang = 'zh';
try { if (localStorage.getItem('ternpost.ui.lang') === 'en') lang='en'; } catch {}
const tr = k => dynamic[k] ? dynamic[k][lang==='en'?1:0] : (lang==='en'?E[k]:Z[k]) || k;
const text = (node,value) => { const next=String(value??''); if(node.textContent!==next) node.textContent=next; };
function iconUse(n,id) {n?.setAttribute('href','#i-'+id);}
const state={snap:null,revision:null,dirty:false,busy:false,online:null,ended:false,panel:'overview',seq:0,timer:0,toast:null};
function feedback(msg,error=false) {
  state.toast=msg?{msg,error}:null;
  const box=$('#feedback');box.hidden=!msg;box.dataset.error=String(error);
  text($('span',box), msg||'');
}
function pairError(msg='') { const node=$('#pairError');text(node,msg);node.hidden=!msg; }
const pinInput=$('#pin');
function currentLang(){
  document.documentElement.lang=lang==='zh'?'zh-CN':'en';
  document.title='Codex IM · '+tr('title');
  for(const n of $$('[data-i]')) text(n,tr(n.dataset.i));
  for(const n of $$('[data-ph]')) n.placeholder=tr(n.dataset.ph);
  text($('#lang span'),lang==='zh'?'English':'中文');
  $('#lang').setAttribute('aria-label',lang==='zh'?'Switch to English':'切换为中文');
  render();
}
function panel(name) {
  state.panel=name;
  for(const n of $$('[data-view]')) {
    if(n.dataset.view===name)n.setAttribute('aria-current','page');else n.removeAttribute('aria-current');
  }
  for(const n of $$('[data-panel]')) n.hidden=n.dataset.panel!==name;
}
function toggleDirty(dirty) {state.dirty=dirty;text($('#dirtyBadge'),dirty?tr('unsaved'):'');}
function setFields(snapshot) {
  const c=snapshot.config||{};
  for(const n of ['workspace','codexPath','fileRoot','fileMaxMiB','turnTimeoutMinutes']) field(n).value=c[n]??'';
  field('filesEnabled').checked=c.filesEnabled===true;
  for(const ch of codes) {
    field(ch+'-permission').value=c[ch]?.permission||'read-only';
    field(ch+'-preset').value=c[ch]?.preset||'assistant';
    field(ch+'-model').value=c[ch]?.model||'';
  }
  state.revision=snapshot.revision;
  toggleDirty(false);updateControls();
}
function readFields(){
  const c={};
  for(const n of ['workspace','codexPath','fileRoot']) c[n]=field(n).value.trim();
  for(const n of ['fileMaxMiB','turnTimeoutMinutes']) c[n]=Number(field(n).value);
  c.filesEnabled=field('filesEnabled').checked;
  for(const ch of codes)c[ch]={permission:field(ch+'-permission').value,preset:field(ch+'-preset').value,model:field(ch+'-model').value.trim()};
  return c;
}
function updateControls(){
  const locked=state.busy||state.online!==true||state.ended;
  for(const el of form.elements) if(!['FIELDSET','OUTPUT'].includes(el.tagName))el.disabled=locked;
  const files=field('filesEnabled').checked;$('#fileFields').hidden=!files;
  if(!files){field('fileRoot').disabled=true;field('fileMaxMiB').disabled=true;}
  $('#discard').disabled=locked||!state.dirty;$('#save').disabled=locked||!state.dirty;
  const snap=state.snap;
  for(const el of $$('[data-browse]')) {
    el.hidden=snap?.browseSupported===false || (!!snap?.platform && snap.platform!=='win32');
    el.disabled=locked||el.hidden||(el.dataset.browse==='exports'&&!files);
  }
  $('#quit').disabled=locked;
}
async function api(name,data={},wait=18000) {
  let res;
  let csrf='';try{csrf=sessionStorage.getItem('ternpost.csrf')||'';}catch{}
  try {res=await fetch('/api/'+name,{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',
    headers:{'Content-Type':'application/json','X-Ternpost':'1','X-Ternpost-CSRF':csrf},body:JSON.stringify(data),signal:AbortSignal.timeout(wait)});}
  catch {throw new Error(tr('offline'));}
  if(res.status===401||res.status===403)throw new Error(tr('expired'));
  let obj;try{obj=await res.json();}catch{throw new Error(tr('badReply'));}
  if(!res.ok)throw new Error(typeof obj?.error==='string'?obj.error.slice(0,420):tr('requestFailed'));
  if(!obj||typeof obj!=='object')throw new Error(tr('badReply'));
  return obj;
}
function schedule(delay) {
  clearTimeout(state.timer);
  if(!state.ended&&!document.hidden)state.timer=setTimeout(()=>{void refresh();},delay??(state.snap?.pairing?900:3500));
}
async function refresh(force=false) {
  if(state.ended||(!force&&state.busy))return;
  const seq=++state.seq;
  try {
    const s=await api('state'); if(seq!==state.seq||state.ended)return;
    if(!s.channels||!s.config)throw new Error(tr('badReply'));
    const wasOffline=state.online===false;
    if(wasOffline&&state.toast?.error)feedback('');
    state.online=true;state.snap=s;
    if(!state.dirty&&(state.revision!==s.revision||state.revision===null))setFields(s);
  } catch(e) {
    if(seq!==state.seq||state.ended)return;
    state.online=false;feedback(e.message,true);clearPairSecrets();
    if($('#pairDialog').open)$('#pairDialog').close();
  } finally {
    if(seq===state.seq){render();schedule();}
  }
}
async function run(fn){
  if(state.busy||state.ended||state.online!==true)return;
  state.busy=true;++state.seq;clearTimeout(state.timer);pairError();render();
  try{await fn();}
  catch(e){const msg=(e instanceof Error?e.message:tr('requestFailed')).slice(0,450);
    if($('#pairDialog').open)pairError(msg);else feedback(msg,true);
  } finally {
    state.busy=false;
    if(!state.ended)await refresh(true); else render();
  }
}
function effective(ch){if(!ch)return 'unknown';if(ch.state==='external')return 'external';
  if(ch.state&&ch.state!=='stopped')return Object.hasOwn(dynamic,ch.state)?ch.state:'unknown';
  return ch.bound?'stopped':'unbound';}
function setChip(node,key){
  text($('span',node),tr(key));
  node.dataset.mode=key==='running'?'good':key==='error'?'bad':['retrying','starting','stopping','external'].includes(key)?'warn':'neutral';
}
function paintChannel(el,id) {
  const ch=state.snap?.channels?.[id],cfg=state.snap?.config?.[id],key=effective(ch);
  const locked=state.online!==true||state.busy||state.ended;
  const active=['running','retrying','starting'].includes(key);
  const canEdit=['stopped','error','unbound'].includes(key)&&!state.snap?.pairing;
  const main=$('[data-main]',el),more=$('details',el);
  setChip($('[data-chip]',el),key);
  const desc=key==='unbound'?'unboundDesc':key==='stopped'?(state.snap?.config?.workspace?'dormantDesc':'noWorkDesc'):
    key==='running'?'runningDesc':key==='external'?'externalDesc':key==='error'?'errorDesc':key==='retrying'?'retryDesc':key==='unknown'?'preparing':'changingDesc';
  text($('[data-detail]',el),tr(desc));
  const role=cfg?.preset&&['assistant','reviewer','developer'].includes(cfg.preset)?tr(cfg.preset):tr('assistant');
  text($('[data-roleline]',el),cfg?tr(cfg.permission==='workspace-write'?'writable':'readonly')+tr('roleSeparator')+role:'');
  let action='none',title='wait',glyph='clock';
  if(active){action='stop';title='stop';glyph='stop';}
  else if(key==='external'){title='busyChannel';}
  else if(key==='unbound'||(key==='error'&&!ch?.bound)){action='pair';title='pairBtn';glyph='qr';}
  else if(ch?.bound&&['stopped','error'].includes(key)){
    if(state.snap.config.workspace){action='start';title='start';glyph='play';}
    else {action='settings';title='needWork';glyph='sliders';}
  }
  main.dataset.action=action;main.disabled=locked||action==='none'||(action==='pair'&&!canEdit);
  main.classList.toggle('stop',action==='stop');text($('span',main),tr(title));iconUse($('use',main),glyph);
  more.hidden=!ch||(!ch.bound&&id!=='qq'); if(!canEdit||locked)more.open=false;
  $('[data-unbind]',more).hidden=!ch?.bound;$('[data-pairagain]',more).hidden=!ch?.bound;
  for(const b of $$('button',more)) b.disabled=!canEdit||locked;
}
function diagnostic(){
  const s=state.snap,signals=$('#signals');
  const rows=[
    [tr('localService'),tr(state.ended?'stopped':state.online?'online':'disconnected')],
    [tr('softwareVer'),s?.version?'v'+String(s.version).replace(/^v/,''):'—'],
    [tr('activeJobs'),codes.map(c=>tr(c)+': '+tr(effective(s?.channels?.[c]))).join(' / ')],
    [tr('currentWork'),s?.config?.workspace||tr('unset')]
  ];
  const list=Array.isArray(s?.diagnostics)?s.diagnostics.filter(n=>typeof n==='string').slice(0,18):[];
  for(const ch of codes){const detail=s?.channels?.[ch]?.detail;if(typeof detail==='string'&&detail.trim())list.push(tr(ch)+': '+detail.slice(0,360));}
  const frag=document.createDocumentFragment();
  for(const [k,v] of rows){const d=document.createElement('div'),dt=document.createElement('dt'),dd=document.createElement('dd');text(dt,k);text(dd,v);d.append(dt,dd);frag.append(d);}
  signals.replaceChildren(frag);
  $('#diagnosis').replaceChildren(...list.map(s=>{const n=document.createElement('li');text(n,s.slice(0,400));return n;}));
  const opt=s?.startup,box=$('#startup');
  box.hidden=!opt?.supported;
  if(opt?.supported){
    const enabled=opt.enabled,managed=codes.filter(c=>s.channels?.[c]?.state==='running');
    const channelLabels=(Array.isArray(opt.channels)?opt.channels:[]).filter(c=>codes.includes(c)).map(tr);
    text($('#startupSummary'),enabled?tr('startupOn')+channelLabels.join(' / '):tr('startupOff'));
    const button=$('#startupToggle');text(button,tr(enabled?'startupDisable':'startupEnable'));
    button.disabled=state.ended||state.busy||!state.online||(!enabled&&!managed.length);
    button.title=enabled?'':tr('startupOff');
  }
}
function clearPairSecrets(){
  $('#qr').removeAttribute('src');$('#qrBox').hidden=true;
  pinInput.value='';text($('#phrase'),'');$('#phrase').hidden=true;
}
let lastPrompt='';
function paintPair(p) {
  const d=$('#pairDialog');
  if(!p||state.online!==true||state.ended){clearPairSecrets();if(d.open)d.close();lastPrompt='';return;}
  if(!d.open&&!$('#askDialog').open&&!$('#manualDialog').open)d.showModal();
  const terminal=['done','failed'].includes(p.status),prompt=terminal?'':p.prompt||'';
  text($('#pairTitle'),tr(codes.includes(p.channel)?p.channel:'pairing')+' / '+tr('pairing'));
  const key=terminal?(p.status==='done'?'pairDone':'pairFailed'):prompt==='pin'?'pinHint':prompt==='confirm'?'confirmHint':prompt==='phrase'?'phraseHint':
    p.status==='starting'?'pairStart':p.status==='saving'?'pairSave':p.qr?'scanHint':'pairWait';
  const msg=typeof p.message==='string'?p.message.slice(0,400):'';
  text($('#pairMessage'),tr(key)+(msg&&msg!==tr(key)?' '+msg:''));
  // Render only a bounded, locally-generated data image. Never inject provider markup.
  const ok=!terminal&&!prompt&&typeof p.qr==='string'&&p.qr.length<=800000&&/^data:image\/(?:svg\+xml|png);base64,[A-Za-z0-9+/]+=*$/.test(p.qr);
  if(ok){if($('#qr').getAttribute('src')!==p.qr)$('#qr').setAttribute('src',p.qr);$('#qrBox').hidden=false;}
  else {$('#qr').removeAttribute('src');$('#qrBox').hidden=true;}
  const phrase=prompt==='phrase'&&typeof p.phrase==='string'?p.phrase.slice(0,256):'';
  text($('#phrase'),phrase);$('#phrase').hidden=!phrase;
  $('#pinForm').hidden=prompt!=='pin';$('#pinForm button').disabled=state.busy;
  if(prompt!=='pin')pinInput.value='';
  else if(lastPrompt!=='pin'&&document.hasFocus())pinInput.focus();
  lastPrompt=prompt;$('#confirmPair').hidden=prompt!=='confirm';$('#confirmPair').disabled=state.busy;
  text($('#cancelPair'),tr(terminal?'close':'cancelPair'));$('#cancelPair').disabled=state.busy;
}
function render(){
  const s=state.snap;const local=$('#connection');local.dataset.online=String(state.online===true&&!state.ended);
  text($('span',local),tr(state.ended?'stopped':state.online===null?'connecting':state.online?'online':'lost'));
  text($('#version'),s?.version?'v'+String(s.version).replace(/^v/,''):'…');
  text($('#tally'),s?codes.filter(c=>s.channels?.[c]?.state==='running').length+' / 2 '+tr('activeCount'):'— / 2');
  for(const el of $$('[data-channel]'))paintChannel(el,el.dataset.channel);
  text($('#currentWork'),s?.config?.workspace||tr('unset'));text($('#dirtyBadge'),state.dirty?tr('unsaved'):'');
  if(state.panel==='diagnostics')diagnostic();
  updateControls(); paintPair(s?.pairing);
}
let answerAsk;
let answerManual;
const manual=$('#manualDialog'),manualApp=$('#manualApp'),manualSecret=$('#manualSecret');
function clearManual(){manualApp.value='';manualSecret.value='';}
function manualInput(){clearManual();manual.showModal();manualApp.focus();return new Promise(resolve=>{answerManual=resolve;});}
function finishManual(ok){const data=ok?{appId:manualApp.value.trim(),secret:manualSecret.value}:null;clearManual();manual.close();answerManual?.(data);answerManual=null;}
$('#manualForm').addEventListener('submit',e=>{e.preventDefault();if($('#manualForm').reportValidity())finishManual(true);});
$('#manualBack').addEventListener('click',()=>finishManual(false));
manual.addEventListener('cancel',e=>{e.preventDefault();finishManual(false);});
function confirmLocal(title,body,action='confirm'){
  const d=$('#askDialog');if(d.open)return Promise.resolve(false);
  text($('#askTitle'),tr(title));text($('#askBody'),body);text($('#askYes'),tr(action));d.showModal();$('#askNo').focus();
  return new Promise(resolve=>{answerAsk=resolve;});
}
function resolveAsk(value){$('#askDialog').close();answerAsk?.(value);answerAsk=null;}
$('#askNo').addEventListener('click',()=>resolveAsk(false));$('#askYes').addEventListener('click',()=>resolveAsk(true));
$('#askDialog').addEventListener('cancel',e=>{e.preventDefault();resolveAsk(false);});
$('#pairDialog').addEventListener('cancel',e=>{e.preventDefault();if(!state.busy)$('#cancelPair').click();});
$('#cancelPair').addEventListener('click',()=>run(async()=>{await api('cancel');clearPairSecrets();}));
$('#confirmPair').addEventListener('click',()=>run(()=>api('answer',{value:'yes'})));
$('#pinForm').addEventListener('submit',e=>{e.preventDefault();const value=pinInput.value.trim();
  if(!/^[0-9]{2,12}$/.test(value)){pairError(tr('invalidPin'));return;}
  pinInput.value='';void run(()=>api('answer',{value}));});
$('#lang').addEventListener('click',()=>{lang=lang==='en'?'zh':'en';try{localStorage.setItem('ternpost.ui.lang',lang);}catch{}feedback('');currentLang();});
$('#dismiss').addEventListener('click',()=>feedback(''));
for(const n of $$('[data-view],[data-go]'))n.addEventListener('click',()=>{panel(n.dataset.view||n.dataset.go);render();});
for(const el of $$('[data-channel]')){
  const channel=el.dataset.channel;
  $('[data-manual]',el)?.addEventListener('click',()=>run(async()=>{
    $('details',el).open=false;const replace=!!state.snap?.channels?.qq?.bound;
    if(replace&&!await confirmLocal('rebindTitle',tr('rebindBody'),'rebind'))return;
    const chosen=await manualInput();if(!chosen)return;
    try{await api('pair',{channel:'qq',replace,manual:chosen});}finally{chosen.appId='';chosen.secret='';}
  }));
  $('[data-main]',el).addEventListener('click',()=>{
    const action=$('[data-main]',el).dataset.action;
    if(action==='settings'){panel('settings');render();field('workspace').focus();return;}
    if(!['start','stop','pair'].includes(action))return;
    void run(async()=>{
      if(action==='stop'&&!await confirmLocal('stopTitle',tr('stopBody'),'stop'))return;
      await api(action,action==='pair'?{channel,replace:false}:{channel});
      if(action!=='pair')feedback(tr(action==='start'?'startOK':'stopOK'));
    });
  });
  $('[data-pairagain]',el).addEventListener('click',()=>run(async()=>{
    $('details',el).open=false;
    if(await confirmLocal('rebindTitle',tr('rebindBody'),'rebind'))await api('pair',{channel,replace:true});
  }));
  $('[data-unbind]',el).addEventListener('click',()=>run(async()=>{
    $('details',el).open=false;
    if(await confirmLocal('unbindTitle',tr('unbindBody'),'unbind')){await api('unbind',{channel});feedback(tr('unboundOK'));}
  }));
}
function changed(){toggleDirty(true);updateControls();}
form.addEventListener('input',changed);form.addEventListener('change',changed);
$('#detect').addEventListener('click',()=>run(async()=>{const {path}=await api('detect');
  if(typeof path==='string'&&path){field('codexPath').value=path;changed();feedback(tr('detectOK'));}
  else feedback(tr('detectMiss'),true);
}));
for(const b of $$('[data-browse]'))b.addEventListener('click',()=>run(async()=>{
  const kind=b.dataset.browse,{path}=await api('browse',{kind},300000);
  if(typeof path==='string'&&path){field(({workspace:'workspace',exports:'fileRoot',codex:'codexPath'})[kind]).value=path;changed();}
}));
$('#discard').addEventListener('click',()=>run(async()=>{if(await confirmLocal('discardTitle',tr('discardBody'),'discard'))setFields(state.snap);}));
form.addEventListener('submit',e=>{e.preventDefault();if(!state.dirty||!form.reportValidity())return;
  const config=readFields(),revision=state.revision,old=state.snap.config;
  void run(async()=>{
    const summary=[];
    if(config.workspace!==old.workspace){summary.push(tr('workScope')+(config.workspace||tr('workspaceFallback')));if(old.workspace)summary.push(tr('newThreads'));}
    if(config.filesEnabled&&(!old.filesEnabled||config.fileRoot!==old.fileRoot||config.workspace!==old.workspace))summary.push(tr('exportScope')+(config.fileRoot||config.workspace||tr('workspaceFallback')));
    for(const ch of codes)if(old[ch]?.permission!=='workspace-write'&&config[ch].permission==='workspace-write')summary.push(tr(ch)+': '+tr('allowWrite'));
    if(summary.length&&!await confirmLocal('sensitiveTitle',tr('sensitiveBody')+'\n\n'+summary.join('\n'),'save'))return;
    await api('config',{revision,config});state.revision=null;toggleDirty(false);feedback(tr('saved'));
  });
});
$('#quit').addEventListener('click',()=>run(async()=>{
  if(!await confirmLocal('quitTitle',tr('quitBody'),'quit'))return;
  await api('quit');state.ended=true;clearTimeout(state.timer);state.online=false;
  clearPairSecrets();state.snap=null;toggleDirty(false);feedback(tr('quitDone'));panel('diagnostics');
}));
$('#startupToggle').addEventListener('click',()=>run(async()=>{
  const enabled=!state.snap?.startup?.enabled;
  const k=enabled?'startupEnable':'startupDisable';
  const names=codes.filter(c=>state.snap.channels[c]?.state==='running').map(tr);
  if(enabled&&!names.length)return;
  const body=enabled?tr('startupEnableBody')+'\n\n'+names.join(' / '):tr('startupDisableBody');
  if(await confirmLocal(k,body,k))await api('startup',{enabled});
}));
document.addEventListener('visibilitychange',()=>{if(document.hidden){clearTimeout(state.timer);}else if(!state.ended&&!state.busy)void refresh();});
window.addEventListener('beforeunload',e=>{if(state.dirty&&!state.ended){e.preventDefault();e.returnValue='';}});
window.addEventListener('pagehide',()=>{clearPairSecrets();clearManual();clearTimeout(state.timer);});
window.addEventListener('pageshow',e=>{if(e.persisted&&!state.ended)void refresh();});
currentLang(); void refresh();
