// Fixed, SRI-pinned DOM enhancement. It reads only server-rendered links, forms and chart readouts.
import { BASE } from 'circle-design/base';
import { toHtml, icon } from 'circle-design/markup';
import { CircleAlert } from 'circle-design/icons';
import { btnClass } from 'circle-design/components/button';
import { FIELD_PARTS } from 'circle-design/components/text-field';
import { TIP_PARTS, tipClass } from 'circle-design/components/tooltip';
import { TABLE_PARTS } from 'circle-design/components/data-table';
import { SECRET_PARTS } from 'circle-design/components/secret-field';
/** The mark before what is wrong with a field, as the library writes it. */
const ALERT_ICON = String(toHtml(icon(CircleAlert.inner, { size: 13 })));

export const INTERACTION_SCRIPT = `(() => {
 if (!document.querySelector) return;
 let request = null, sequence = 0, changedHistory = false, activeDialog = null, dialogOpener = null, lastPath = location.pathname + location.search, tipCount = 0;
 const dialogOpeners = new Map(), dialogParents = new Map(), inert = new Map(), pendingForms = new WeakSet(), disabledByUs = new Set(), successful = new WeakSet();
 const controls = 'a[href], button:not([disabled]), input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]';
 const currentDialog = () => { let id;try{id=decodeURIComponent(location.hash.slice(1));}catch{return null;}const node=document.getElementById(id);return node?.matches('.ch-dialog-layer')?node:null; };
 const visible = (node) => node.getClientRects().length > 0 && !node.closest('[inert]');
 const details = (root) => [...root.querySelectorAll('details')].map((node,i) => [node.id || (node.querySelector('summary')?.textContent.trim() || '') + ':' + i,node]);
 const fields = (root) => [...root.querySelectorAll('input,textarea,select')].filter(node => node.name && node.type !== 'hidden' && node.type !== 'password' && node.type !== 'file');
 // A checkbox, or a choice outside any form: the switch between a chart and its table.
 const kept = (node) => node.type === 'checkbox' || node.type === 'radio' && !node.form;
 const fieldKey = (node) => (node.form?.getAttribute('action') || '') + ':' + node.name + ':' + (node.type === 'checkbox' || node.type === 'radio' ? node.value : '');
 const scrollNodes = (root) => [...root.querySelectorAll('.ch-app-pane,.ch-nav-scroll,.ch-app-side,.ch-table-scroll')];
 const snapshot = (root) => ({
  open: new Map(details(root).map(([key,node]) => [key,node.open])),
  scroll: scrollNodes(root).map(node => [node.scrollLeft,node.scrollTop]),
  checks: new Set(fields(root).filter(node => kept(node) && node.checked).map(fieldKey)),
  focus: root.contains(document.activeElement) ? {id:document.activeElement.id,href:document.activeElement.getAttribute('href'),chart:document.activeElement.dataset.chartIndex} : null,
 });
 // The head of a list with checkboxes gets one that checks every row that may be checked, half checked while only some are.
 const selectable = (form) => [...form.querySelectorAll('tbody input.${TABLE_PARTS.checkbox}:not(:disabled)')];
 const selectAll = () => { for (const head of document.querySelectorAll('[data-knowledge-selection] thead th.${TABLE_PARTS.check}')) {
  if (head.querySelector('input')) continue;
  const all = document.createElement('input');all.type = 'checkbox';all.className = '${TABLE_PARTS.checkbox}';all.dataset.selectAll = '';all.setAttribute('aria-label','全选');head.replaceChildren(all);
 } };
 const updateBulk = (root) => { for (const all of document.querySelectorAll('[data-select-all]')) { const boxes = selectable(all.form),on = boxes.filter(box => box.checked).length;all.checked = on > 0 && on === boxes.length;all.indeterminate = on > 0 && on < boxes.length; } for (const form of root.querySelectorAll('[data-knowledge-selection]')) { const node = form.querySelector('[data-bulk-count]'); if (node) node.textContent = '已选 ' + form.querySelectorAll('input[name="selected_entry"]:checked').length + ' 条'; } };
 const restore = (root,saved) => {
  for (const [key,node] of details(root)) if (saved.open.has(key)) node.open = saved.open.get(key);
  scrollNodes(root).forEach((node,i) => { if (saved.scroll[i]) { node.scrollLeft = saved.scroll[i][0]; node.scrollTop = saved.scroll[i][1]; } });
  for (const field of fields(root)) if (kept(field) && !field.disabled && saved.checks.has(fieldKey(field))) field.checked = true;
  updateBulk(root);
  const focus = saved.focus;let node = focus?.id ? root.querySelector('#'+CSS.escape(focus.id)) : null;
  if (!node && focus?.href) node = [...root.querySelectorAll('a[href]')].find(node => node.getAttribute('href') === focus.href);
  if (node && visible(node)) node.focus({preventScroll:true});
 };
 window.circleHubView = {snapshot,restore};
 const announce = (text) => { let node = document.getElementById('interaction-state'); if (!node) { node = document.createElement('p'); node.id = 'interaction-state'; node.className = '${BASE.meta}'; node.setAttribute('role','status'); (currentDialog()?.querySelector('.ch-dialog-body,.ch-confirm-text') || document.querySelector('.ch-page-head') || document.body).append(node); } node.textContent = text; };
 const closeDialog = () => { const parent = dialogParents.get(location.hash.slice(1));const hash = parent && document.getElementById(parent.slice(1)) ? parent : '#_';location.replace(hash); };
 const syncDialog = () => {
  const next = currentDialog();
  if (next === activeDialog) return;
  for (const [node,value] of inert) if (node.isConnected) node.inert = value;
  inert.clear(); const old = activeDialog; activeDialog = next;
  // The card is modal only while this script holds the page behind it inert; the markup alone does not say so.
  old?.querySelector('[role="dialog"]')?.removeAttribute('aria-modal');
  if (!next) { dialogOpener=dialogOpeners.get(old?.id) || dialogOpener;if (dialogOpener?.isConnected && visible(dialogOpener)) dialogOpener.focus({preventScroll:true}); else if (old) { const heading=document.querySelector('.ch-inspector h2,.ch-page-head-title');if(heading){heading.tabIndex=-1;heading.focus({preventScroll:true});} }dialogOpener=null; return; }
  if (!old && !dialogOpener) dialogOpener = document.activeElement;
  for (let node = next; node.parentElement; node = node.parentElement) {
   for (const sibling of node.parentElement.children) if (sibling !== node && sibling instanceof HTMLElement) { inert.set(sibling,sibling.inert); sibling.inert = true; }
   if (node.parentElement === document.body) break;
  }
  next.querySelector('[role="dialog"]')?.setAttribute('aria-modal','true');
  const focus=()=>{if(currentDialog()!==next||!next.isConnected)return;const card=next.querySelector('[role="dialog"]')||next;card.tabIndex=-1;card.focus({preventScroll:true});};
  focus();requestAnimationFrame(()=>{if(!next.contains(document.activeElement))focus();});
 };
 const focusSelection = () => {
  const shell = document.querySelector('.ch-app');
  const heading = shell?.classList.contains('is-detail') && matchMedia('(max-width: 1180px)').matches ? shell.querySelector('.ch-inspector h2') : null;
  const selected = shell?.querySelector('[aria-selected="true"] a[href],.ch-row-title[aria-current="true"]');
  const node = heading || selected; if (node) { if (heading) heading.tabIndex = -1; node.focus({preventScroll:true}); }
 };
 const focusOriginal=()=>{const hit=document.getElementById('quoted-text');if(hit&&location.hash==='#quoted-text')requestAnimationFrame(()=>{if(hit.isConnected){hit.scrollIntoView({block:'center',inline:'nearest'});hit.focus({preventScroll:true});}});};
 const controlTips=()=>{for(const control of document.querySelectorAll('button[title],a.ch-btn[title]')){if(control.closest('.ch-tip')||control.querySelector('.ch-tip-bubble'))continue;const description=control.getAttribute('title');let host=control;if(control.matches(':disabled,[aria-disabled="true"]')){host=document.createElement('span');control.replaceWith(host);host.append(control);host.tabIndex=0;}if(control.tagName==='BUTTON')control.dataset.actionLabel=control.textContent.trim();const bubble=document.createElement('span');bubble.id='tip-control-'+(++tipCount);bubble.className='${TIP_PARTS.bubble}';bubble.setAttribute('role','tooltip');bubble.setAttribute('aria-hidden','true');bubble.textContent=description;host.classList.add('${tipClass()}');host.setAttribute('aria-describedby',[...(host.getAttribute('aria-describedby')||'').split(' ').filter(Boolean),bubble.id].join(' '));host.append(bubble);}};
 document.addEventListener('invalid',event=>{const node=event.target;if(!node.parentElement)return;for(let parent=node.parentElement;parent;parent=parent.parentElement)if(parent.tagName==='DETAILS')parent.open=true;},true);
 let tocFrame=null;
 const syncContents=()=>{
  tocFrame=null;
  for(const nav of document.querySelectorAll('[data-page-toc]')){
   if(!visible(nav))continue;
   const sections=[...nav.querySelectorAll('a[href^="#"]')].map(link=>({link,target:document.getElementById(link.getAttribute('href').slice(1))})).filter(row=>row.target&&visible(row.target));
   const edge=Math.max(160,nav.getBoundingClientRect().bottom+24);let current=sections[0];
   for(const row of sections)if(row.target.getBoundingClientRect().top<=edge)current=row;
   if(scrollY>0&&scrollY+innerHeight>=document.documentElement.scrollHeight-2)current=sections.at(-1);
   const focused=sections.find(row=>row.target===document.activeElement&&row.target.getBoundingClientRect().top>=nav.getBoundingClientRect().bottom&&row.target.getBoundingClientRect().top<innerHeight);if(focused)current=focused;
   for(const row of sections)if(row===current)row.link.setAttribute('aria-current','location');else row.link.removeAttribute('aria-current');
  }
 };
 const scheduleContents=()=>{if(tocFrame===null&&document.querySelector('[data-page-toc]'))tocFrame=requestAnimationFrame(syncContents);};
 const focusContents=(hash=location.hash)=>{const nav=document.querySelector('[data-page-toc]');if(!nav)return;const link=[...nav.querySelectorAll('a[href]')].find(link=>link.getAttribute('href')===hash),target=link&&document.getElementById(hash.slice(1));if(target){target.tabIndex=-1;target.focus({preventScroll:true});}scheduleContents();};
 window.addEventListener('scroll',scheduleContents,{passive:true});window.addEventListener('resize',scheduleContents);
 // The key that goes with K on this system; the fields' own style hides the hint while one is used.
 const shortcutHints = () => { if (!/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)) for (const key of document.querySelectorAll('.ch-nav-find kbd,kbd[data-mod]')) key.textContent = 'Ctrl K'; };
 // A place that does not fit on its line keeps its first level and its last two; the levels between go behind "…". Without
 // this script the line wraps between levels, so only here is it told to stay one line (data-collapse).
 const foldCrumbs = () => {
  for (const nav of document.querySelectorAll('.ch-crumbs:not([data-collapse])')) {
   const list = nav.querySelector('.ch-crumbs-list'),levels = list ? [...list.children] : [];if (levels.length < 4) continue;
   nav.dataset.collapse = '';
   const more = document.createElement('li'),button = document.createElement('button'),menu = document.createElement('div');
   more.className = 'ch-crumbs-item';more.hidden = true;button.type = 'button';button.className = 'ch-crumbs-more';button.textContent = '…';button.setAttribute('aria-expanded','false');
   menu.className = 'ch-float ch-crumbs-menu';menu.id = 'crumbs-menu-'+(++tipCount);menu.popover = 'auto';button.setAttribute('popovertarget',menu.id);
   menu.addEventListener('toggle',event => button.setAttribute('aria-expanded',String(event.newState === 'open')));
   more.append(button,menu);levels[0].after(more);
   const fit = () => {
    if (!nav.clientWidth) return;
    for (const level of levels) level.hidden = false;more.hidden = true;const folded = [];
    list.classList.add('is-measuring');
    for (let i = 1;i < levels.length-2 && list.scrollWidth > list.clientWidth+1;i++) { levels[i].hidden = true;more.hidden = false;folded.push(levels[i]); }
    list.classList.remove('is-measuring');
    menu.replaceChildren(...folded.map(level => { const link = document.createElement('a');link.href = level.querySelector('a').getAttribute('href');link.textContent = level.textContent.trim();return link; }));
    button.setAttribute('aria-label','显示被收起的 '+folded.length+' 层');
   };
   let width = -1;new ResizeObserver(() => { if (nav.clientWidth !== width) { width = nav.clientWidth;requestAnimationFrame(fit); } }).observe(nav);fit();
  }
 };
 // A value shown once stays masked; its button shows it for twenty seconds, or until the window loses focus.
 const quiet = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
 const maskTimers = new WeakMap();
 const say = (box,text) => { let node = box.parentElement.querySelector('[data-secret-state]');if (!node) { node = document.createElement('span');node.dataset.secretState = '';node.className = '${BASE.visuallyHidden}';node.setAttribute('role','status');box.after(node); } node.textContent = text; };
 const settle = (box,input) => {
  if (quiet()) return;
  const noise = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789',value = input.value,layer = document.createElement('span'),started = performance.now();
  layer.className = '${SECRET_PARTS.scramble}';layer.setAttribute('aria-hidden','true');
  for (const [name,size] of [['left',input.offsetLeft],['top',input.offsetTop],['width',input.offsetWidth],['height',input.offsetHeight],['line-height',input.offsetHeight]]) layer.style.setProperty(name,size+'px');
  box.append(layer);box.classList.add('${SECRET_PARTS.decoding}');
  const finish = () => { layer.remove();box.classList.remove('${SECRET_PARTS.decoding}'); };
  const step = now => {
   if (!layer.isConnected) return;const part = Math.min(1,(now-started)/540),done = Math.floor(part*part*(3-2*part)*value.length),rest = document.createElement('span');
   rest.className = '${SECRET_PARTS.noise}';rest.textContent = [...value.slice(done)].map(() => noise[Math.random()*noise.length|0]).join('');layer.replaceChildren(value.slice(0,done),rest);
   if (part < 1) requestAnimationFrame(step);else finish();
  };
  requestAnimationFrame(step);setTimeout(finish,700);
 };
 const reveal = (box,show,told) => {
  const input = box.querySelector('input');clearTimeout(maskTimers.get(box));
  input.type = show ? 'text' : 'password';box.querySelector('.${SECRET_PARTS.toggle}').setAttribute('aria-pressed',String(show));
  if (show) { settle(box,input);maskTimers.set(box,setTimeout(() => reveal(box,false,true),20000)); }
  else { box.querySelector('.${SECRET_PARTS.scramble}')?.remove();box.classList.remove('${SECRET_PARTS.decoding}');if (told) say(box,'令牌已遮住'); }
 };
 const secrets = () => { for (const box of document.querySelectorAll('.${SECRET_PARTS.field}')) {
  if (box.dataset.ready !== undefined) continue;box.dataset.ready = '';
  const toggle = box.querySelector('.${SECRET_PARTS.toggle}'),copy = box.querySelector('[data-copy-target]'),input = box.querySelector('input');
  toggle.addEventListener('click',() => reveal(box,toggle.getAttribute('aria-pressed') !== 'true'));
  // The whole value, masked or not. Where the browser gives no clipboard (a Hub reached without HTTPS) it is shown and selected.
  copy.addEventListener('click',async () => {
   try { await navigator.clipboard.writeText(input.value);copy.dataset.state = 'copied';say(box,'已复制令牌'); }
   catch { reveal(box,true);input.focus();input.select();copy.dataset.state = 'selected';say(box,'浏览器没有允许复制，已选中令牌，请用键盘复制'); }
   setTimeout(() => { delete copy.dataset.state; },1200);
  });
 } };
 window.addEventListener('blur',() => { for (const box of document.querySelectorAll('.${SECRET_PARTS.field}')) if (box.querySelector('input').type === 'text') reveal(box,false,true); });
 const localMinutes = () => {
  const pad = (n) => String(n).padStart(2, '0');
  for (const node of document.querySelectorAll('time[data-local-minute][datetime]')) {
   const at = Date.parse(node.getAttribute('datetime') || '');
   if (!Number.isFinite(at)) continue;
   const d = new Date(at);
   node.textContent = pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
 };
 const initialize = () => {
  controlTips();shortcutHints();foldCrumbs();selectAll();secrets();focusOriginal();updateBulk(document);syncDialog();scheduleContents();localMinutes();
  // A row of page tabs that does not fit scrolls in its own box: bring the current tab into it, without moving the page.
  for (const current of document.querySelectorAll('main nav.ch-page-tabs a[aria-current]')) { const row = current.parentElement; if (row.scrollWidth > row.clientWidth) row.scrollLeft += current.getBoundingClientRect().left - row.getBoundingClientRect().left - (row.clientWidth - current.offsetWidth) / 2; }
  document.dispatchEvent(new Event('circle-hub:render'));
  for (const toast of document.querySelectorAll('[data-toast-success]')) {
   if (successful.has(toast)) continue;successful.add(toast);
   let remaining = 3000, started = performance.now(), timeout;const paused=new Set();
   const stop = reason => { if(!paused.size){clearTimeout(timeout);remaining = Math.max(0,remaining-(performance.now()-started));}paused.add(reason); };
   const start = () => { clearTimeout(timeout);started = performance.now();timeout = setTimeout(() => { toast.hidden = true; },remaining); };
   const resume=reason=>{paused.delete(reason);if(!paused.size)start();};
   toast.addEventListener('pointerenter',()=>stop('pointer'));toast.addEventListener('focusin',()=>stop('focus'));toast.addEventListener('pointerleave',()=>resume('pointer'));toast.addEventListener('focusout',event=>{if(!toast.contains(event.relatedTarget))resume('focus');});start();
  }
 };
 const navigate = async (url,options={}) => {
  url = new URL(url,location.href);
  const old = document.querySelector('.ch-app');
  if (!old || url.origin !== location.origin || !url.pathname.startsWith('/console/')) { location.assign(url.href);return; }
  if (request) request.abort();request = new AbortController();const own = ++sequence;
  const saved = snapshot(old),x = scrollX,y = scrollY;
  old.setAttribute('aria-busy','true');old.querySelectorAll('.ch-figure').forEach(node => node.classList.add('is-loading'));old.querySelectorAll('.ch-table-wrap').forEach(node => node.setAttribute('aria-busy','true'));
  const waiting = setTimeout(() => announce('正在加载页面'),10000);
  try {
   const answer = await fetch(url.href,{credentials:'same-origin',cache:'no-store',headers:{accept:'text/html'},signal:request.signal});
   const doc = new DOMParser().parseFromString(await answer.text(),'text/html'),fresh = doc.querySelector('.ch-app');
   if (own !== sequence) return;
   if (!fresh || fresh.querySelector('[data-live]') && !window.circleHubRestartLive) { location.assign(answer.url || url.href);return; }
   if (!answer.ok && answer.status >= 500) { announce('页面加载未完成，请重试或刷新。');return; }
   for (const [node,value] of inert) if (node.isConnected) node.inert = value;inert.clear();dialogOpeners.clear();dialogParents.clear();
   const next = document.importNode(fresh,true);old.replaceWith(next);document.title = doc.title;
   restore(next,saved);
   if (options.push !== false) { history.pushState({circleHub:true},'',url.pathname + url.search);if(url.hash)location.replace(url.hash);changedHistory = true; }
   lastPath = location.pathname + location.search;scrollTo(x,y);dialogOpener = null;activeDialog = null;initialize();focusSelection();window.circleHubRestartLive?.();
  } catch (error) { if (error.name !== 'AbortError') announce('页面加载未完成，请检查连接后重试。'); }
  finally { clearTimeout(waiting);if (own === sequence) { const shell = document.querySelector('.ch-app');shell?.removeAttribute('aria-busy');shell?.querySelectorAll('.ch-figure').forEach(node => node.classList.remove('is-loading'));shell?.querySelectorAll('.ch-table-wrap[aria-busy]').forEach(node => node.removeAttribute('aria-busy')); } }
 };
 const positionTip=element=>{const trigger=element.closest?.('.ch-tip');if(!trigger)return;const bubble=trigger.querySelector('.ch-tip-bubble');if(!bubble)return;trigger.classList.remove('is-below','is-edge-right');const panel=trigger.closest('.ch-dialog')?.getBoundingClientRect(),bounds=bubble.getBoundingClientRect();trigger.classList.toggle('is-below',bounds.top<Math.max(8,panel?.top+8||8));trigger.classList.toggle('is-edge-right',bounds.right>Math.min(innerWidth-8,panel?.right-8||innerWidth-8));};
 // A resting pointer waits 450 ms for a tooltip; the keyboard's focus shows it at once. The style shows a bubble as soon as its
 // trigger is pointed at, so until then the trigger is marked as one whose bubble was put away.
 const waitingTips = new Map();
 const releaseTip = trigger => { if(!waitingTips.has(trigger))return;clearTimeout(waitingTips.get(trigger));waitingTips.delete(trigger);trigger.classList.remove('is-dismissed');positionTip(trigger); };
 const delayTip = event => {
  const trigger = event.target.closest?.('.ch-tip');
  if(!trigger || event.pointerType === 'touch' || trigger.contains(event.relatedTarget) || trigger.matches('.is-dismissed,.is-open') || trigger.contains(document.activeElement))return;
  trigger.classList.add('is-dismissed');waitingTips.set(trigger,setTimeout(() => releaseTip(trigger),450));
 };
 const leaveTip = event => { const trigger = event.target.closest?.('.ch-tip');if(trigger && !trigger.contains(event.relatedTarget) && waitingTips.has(trigger)){clearTimeout(waitingTips.get(trigger));waitingTips.delete(trigger);} };
 const showChart = (target) => {
  const figure = target.closest('[data-chart]');if (!figure) return;
  const index = target.dataset.chartIndex;
  figure.querySelectorAll('[data-chart-tip]').forEach(node => { node.hidden = node.dataset.chartTip !== index; });
  const tip = figure.querySelector('.ch-charttip');if (tip) tip.hidden = false;
  figure.querySelectorAll('.ch-figure-svg,.ch-bars').forEach(node => node.classList.add('is-dim'));
  figure.querySelectorAll('[data-chart-mark]').forEach(node => node.classList.toggle('is-hot',node.dataset.chartMark === index));
  figure.querySelectorAll('[data-chart-index]').forEach(node => {node.classList.toggle('is-hot',node === target);node.tabIndex = node === target ? 0 : -1;});
 };
 const hideChart = (figure) => { figure.querySelector('.ch-charttip')?.setAttribute('hidden','');figure.querySelectorAll('.ch-figure-svg,.ch-bars').forEach(node => node.classList.remove('is-dim'));figure.querySelectorAll('[data-chart-index]').forEach(node => node.classList.remove('is-hot')); };
 document.addEventListener('pointerover',event => { delayTip(event);positionTip(event.target);const target = event.target.closest?.('[data-chart-index]');if(target)showChart(target); });
 // A tooltip closed with Esc stays closed until the pointer and focus have both left its trigger.
 const undismiss = (event) => { const trigger = event.target.closest?.('.ch-tip.is-dismissed');if (trigger && !trigger.contains(event.relatedTarget)) requestAnimationFrame(() => { if (!trigger.matches(':hover') && !trigger.contains(document.activeElement)) trigger.classList.remove('is-dismissed'); }); };
 document.addEventListener('pointerout',event => { leaveTip(event);undismiss(event);const figure = event.target.closest?.('[data-chart]');if(figure && !figure.contains(event.relatedTarget))hideChart(figure); });
 document.addEventListener('focusin',event => { if(event.target.matches(':focus-visible')){const trigger=event.target.closest('.ch-tip');if(trigger)releaseTip(trigger);}positionTip(event.target);const target = event.target.closest?.('[data-chart-index]');if(target)showChart(target); });
 document.addEventListener('focusout',event => { undismiss(event);const figure = event.target.closest?.('[data-chart]');if(figure && !figure.contains(event.relatedTarget))hideChart(figure); });
 document.addEventListener('click',event => {
  if (!(event.target instanceof Element) || event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  const link = event.target.closest('a[href]');
  if (link?.closest('.ch-dialog-layer') && link.getAttribute('href') === '#_') { event.preventDefault();closeDialog();return; }
  if (link) {
   if (link.target || link.hasAttribute('download')) return;
   const url = new URL(link.href,location.href);
   if (url.origin === location.origin && url.pathname === location.pathname && url.search === location.search && url.hash) {
    const target = document.getElementById(decodeURIComponent(url.hash.slice(1)));
    if(link.closest('[data-page-toc]'))requestAnimationFrame(()=>focusContents(url.hash));
    if (target?.matches('.ch-dialog-layer')) { dialogParents.set(target.id,location.hash !== url.hash ? location.hash : '');dialogOpeners.set(target.id,link);dialogOpener = link; }
    return;
   }
   if (link.matches('.ch-chip,.ch-page-tabs a,.ch-inspector .ch-page-head-back,[data-enhance]') || link.closest('[data-row-href]')) { event.preventDefault();void navigate(url); }
   return;
  }
  if (event.target.closest('button,input,select,textarea,label,summary') || window.getSelection()?.toString()) return;
  const row = event.target.closest('[data-row-href]');if (row) { event.preventDefault();void navigate(row.dataset.rowHref); }
 });
 document.addEventListener('keydown',event => {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
  const target = event.target;
  if (!(target instanceof Element)) return;
  // Esc closes what is nearest first: a tooltip on show, then the dialog, then the detail page.
  if (event.key === 'Escape') { const shown = [...document.querySelectorAll('.ch-tip:not(.is-dismissed)')].filter(tip => tip.matches(':hover,:focus-within,.is-open') && tip.querySelector(':scope > .ch-tip-bubble')?.getClientRects().length);if (shown.length) { event.preventDefault();for (const tip of shown) tip.classList.add('is-dismissed');return; } }
  // The browser closes an open menu of the place by itself.
  if (event.key === 'Escape' && document.querySelector('.ch-crumbs-menu:popover-open')) return;
  const dialog = currentDialog();
  if (dialog) {
   if (event.key === 'Escape') { event.preventDefault();closeDialog();return; }
   if (event.key === 'Tab') { const list = [...dialog.querySelectorAll(controls)].filter(visible),at = list.indexOf(document.activeElement);if (!list.length) { event.preventDefault();(dialog.querySelector('[role="dialog"]')||dialog).focus(); } else if (event.shiftKey && at <= 0) { event.preventDefault();list.at(-1).focus(); } else if (!event.shiftKey && at === list.length-1) { event.preventDefault();list[0].focus(); } }return;
  }
  // Not from a field: there Esc belongs to the input method and the field, and leaving would drop what was typed.
  if (event.key === 'Escape') { if (event.isComposing || target.closest('input,textarea,select,[contenteditable]')) return;const back = document.querySelector('.ch-app.is-detail [aria-label="返回列表"] a');if(back) { event.preventDefault();void navigate(back.href); }return; }
  if (target.closest('input,textarea,select,button,summary,[data-theme-switch]')) return;
  const point = target.closest('[data-chart-index]');
  if (point && ['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)) { const list = [...point.closest('[data-chart]').querySelectorAll('[data-chart-index]')],at = list.indexOf(point),next = list[Math.max(0,Math.min(list.length-1,at+(['ArrowLeft','ArrowUp'].includes(event.key)?-1:1)))];event.preventDefault();next.focus();showChart(next);return; }
  const row = target.closest('[data-row-href]') || (target.closest('.ch-inspector') ? document.querySelector('[data-row-href].is-selected,[data-row-href][aria-current="true"]') : null);
  if (!row) return;
  if (event.key === 'Enter' && !event.isComposing && !target.closest('a,button,input,select,textarea,summary')) { event.preventDefault();void navigate(row.dataset.rowHref);return; }
  if (!['ArrowUp','ArrowDown'].includes(event.key)) return;
  const rows = [...row.parentElement.children].filter(node => node.hasAttribute('data-row-href')),at = rows.indexOf(row),next = rows[at+(event.key === 'ArrowUp'?-1:1)];
  if(next) { event.preventDefault();void navigate(next.dataset.rowHref); }
 });
 const settleForm = form => {
  form.removeAttribute('aria-busy');for(const button of form.querySelectorAll('button'))if(disabledByUs.delete(button)){button.disabled=false;button.removeAttribute('aria-busy');}
 };
 const uncertain = form => {
  settleForm(form);form.dataset.liveDirty='true';if(form.querySelector('[data-post-uncertain]'))return;
  const box=document.createElement('div');box.className='hub-stack';box.dataset.postUncertain='';box.setAttribute('role','status');
  const message=document.createElement('p');message.textContent='未能确认保存结果。输入已保留，请先查看当前内容或记录，确认后再继续编辑；不会自动重发。';box.append(message);
  const current=document.createElement('a');current.href=location.href;current.target='_blank';current.rel='noopener';current.textContent='在新页面核对当前内容';box.append(current);
  const resume=document.createElement('button');resume.type='button';resume.className='${btnClass()}';resume.dataset.postResume='';resume.textContent='已核对结果，继续编辑';resume.addEventListener('click',()=>{pendingForms.delete(form);form.querySelectorAll('[data-submitter-copy]').forEach(node=>node.remove());box.remove();form.querySelector('input:not([type=hidden]),textarea,select')?.focus();});box.append(resume);form.prepend(box);resume.focus();
 };
 const post = async (form,body,label,old,action) => {
  if(request)request.abort();const own=++sequence;
  const waiting=setTimeout(()=>{if(form.isConnected)announce('正在'+label);},10000);
  try {
   let answer=await fetch(action.href,{method:'POST',credentials:'same-origin',headers:{accept:'text/html','circle-hub-form':'enhanced'},body}),destination=null;
   if(answer.ok&&answer.headers.get('content-type')?.includes('application/json')){const result=await answer.json();if(typeof result.location!=='string')throw new Error('Invalid form result');destination=new URL(result.location,location.href);if(destination.origin!==location.origin||!destination.pathname.startsWith('/console/'))throw new Error('Invalid form destination');answer=await fetch(destination.href,{credentials:'same-origin',cache:'no-store',headers:{accept:'text/html'}});}
   if(answer.status>=500)throw new Error('Unconfirmed form result');
   const redirected=!!destination||answer.redirected,target=answer.redirected?new URL(answer.url):destination||new URL(answer.url);
   const doc=new DOMParser().parseFromString(await answer.text(),'text/html'),fresh=doc.querySelector('.ch-app,[data-sign-in]');
   if(own!==sequence || !old.isConnected)return;
   // A redirect is a GET location; never replay a submitted action to obtain its result.
   if(!fresh || redirected && (target.pathname.startsWith('/console/authorize') || fresh.querySelector('[data-live]') && !window.circleHubRestartLive)){if(redirected)location.assign(target.href);else uncertain(form);return;}
   for(const [node,value] of inert)if(node.isConnected)node.inert=value;inert.clear();dialogOpeners.clear();dialogParents.clear();
   old.replaceWith(document.importNode(fresh,true));document.title=doc.title;activeDialog=null;dialogOpener=null;
   if(redirected){history.replaceState(history.state,'',target.pathname+target.search);if(target.hash)location.replace(target.hash);}
   lastPath=location.pathname+location.search;initialize();window.circleHubRestartLive?.();
   const heading=document.querySelector('#editor-error')||document.querySelector('.ch-app.is-detail .ch-inspector h2,.ch-page-head-title');if(heading){heading.tabIndex=-1;heading.focus({preventScroll:true});}
  }catch{if(old.isConnected)uncertain(form);}
  finally{clearTimeout(waiting);if(form.isConnected&&form.hasAttribute('aria-busy'))uncertain(form);for(const button of form.querySelectorAll('button'))if(!button.isConnected)disabledByUs.delete(button);}
 };
 document.addEventListener('submit',event => {
  const form = event.target;if (!(form instanceof HTMLFormElement) || event.defaultPrevented) return;
  if (form.method.toLowerCase() === 'get' && form.matches('[data-filters],[data-knowledge-selection],.ch-versions-form')) { event.preventDefault();const url = new URL(form.action,location.href),data = new FormData(form,event.submitter);url.search = '';for(const [key,value] of data)if(typeof value === 'string')url.searchParams.append(key,value);void navigate(url);return; }
  if (form.method.toLowerCase() !== 'post') return;
  if (pendingForms.has(form)) { event.preventDefault();form.querySelector('[data-post-resume]')?.focus();return; }pendingForms.add(form);delete form.dataset.liveDirty;form.setAttribute('aria-busy','true');
  if (event.submitter?.name) { const value = document.createElement('input');value.type='hidden';value.name=event.submitter.name;value.value=event.submitter.value;value.dataset.submitterCopy='';form.append(value); }
  const label = (event.submitter?.dataset.actionLabel||event.submitter?.textContent.trim())?.replace(/…$/,'') || '操作',data=new FormData(form);
  for (const button of form.querySelectorAll('button[type="submit"],button:not([type])')) if(!button.disabled) { button.disabled=true;button.setAttribute('aria-busy','true');disabledByUs.add(button); }
  const action=new URL(event.submitter?.getAttribute('formaction')||form.action,location.href),old=document.querySelector('.ch-app,[data-sign-in]');
  if(old && action.origin===location.origin && action.pathname.startsWith('/console/') && !action.pathname.startsWith('/console/authorize')){
   event.preventDefault();void post(form,form.enctype==='multipart/form-data'?data:new URLSearchParams([...data].filter(([,value])=>typeof value==='string')),label,old,action);
  }
 });
 // What is wrong with a field, said under it: when the form is sent, and when a field that was changed is left. The browser
 // holds the rules (required, type, pattern, range, length) and a field says its own format; the server decides in any case.
 const problem = field => {
  const state = field.validity;
  if (state.customError) return field.validationMessage;
  if (state.valueMissing) return '请填写此项。';
  if (state.typeMismatch && field.type === 'url') return '填写完整的地址，例如 https://192.0.2.20。';
  if (state.tooShort) return '至少 '+field.minLength+' 个字符，现在是 '+field.value.length+' 个。';
  if (field.type === 'number' && field.min !== '' && field.max !== '') return '填写 '+field.min+' 到 '+field.max+' 之间的整数。';
  return field.dataset.formatNote || '填写格式不正确，请核对字段提示。';
 };
 const jsonObject = text => { if (text.trim() === '') return true;try { const value = JSON.parse(text);return typeof value === 'object' && value !== null && !Array.isArray(value); } catch { return false; } };
 const changed = new WeakSet();let leaving = false, firstInvalid = null;
 document.addEventListener('invalid',event => {
  const field = event.target;if (!(field instanceof HTMLElement)) return;
  const container=field.closest('.ch-field')||field.parentElement;let node = container.querySelector('[data-field-error]');if(!node) { node=document.createElement('span');node.className='${FIELD_PARTS.error}';node.dataset.fieldError='';node.id='field-error-'+Math.random().toString(36).slice(2);container.append(node); }
  node.setAttribute('role','alert');node.innerHTML=${JSON.stringify(ALERT_ICON)};node.append(problem(field));field.setAttribute('aria-invalid','true');field.setAttribute('aria-describedby',[...new Set([...(field.getAttribute('aria-describedby')||'').split(' ').filter(Boolean),node.id])].join(' '));
  // The words stand under the field, so the browser's own bubble stays away; with it goes its step to the first field.
  event.preventDefault();if (leaving) return;
  const box = field.closest('.ch-input');if (box) { box.classList.remove('is-shaking');void box.offsetWidth;box.classList.add('is-shaking');box.addEventListener('animationend',() => box.classList.remove('is-shaking'),{once:true}); }
  if (!firstInvalid) { firstInvalid = field;setTimeout(() => { firstInvalid.focus();firstInvalid = null; }); }
 },true);
 document.addEventListener('focusout',event => {
  const field = event.target;if (!field.form || field.form.method !== 'post' || !changed.has(field) || field.validity.valid) return;
  leaving = true;try { field.checkValidity(); } finally { leaving = false; }
 });
 document.addEventListener('input',event => { const field=event.target;changed.add(field);if(field.dataset?.jsonObject!==undefined)field.setCustomValidity(jsonObject(field.value)?'':field.dataset.jsonObject);if(field.form&&!['checkbox','radio'].includes(field.type))field.form.dataset.liveDirty='true';if(field.matches?.('[aria-invalid="true"]')&&field.validity.valid) { field.removeAttribute('aria-invalid');const node=(field.closest('.ch-field')||field.parentElement).querySelector('[data-field-error]');if(node)node.textContent=''; } });
 window.addEventListener('hashchange',()=>{syncDialog();focusOriginal();focusContents();});
 window.addEventListener('popstate',() => { if(changedHistory && location.pathname + location.search !== lastPath)void navigate(location.href,{push:false});else syncDialog(); });
 window.addEventListener('pageshow',() => { for(const button of disabledByUs){button.disabled=false;button.removeAttribute('aria-busy');}disabledByUs.clear();document.querySelectorAll('form').forEach(form=>{if(form.querySelector('[data-post-uncertain]'))pendingForms.add(form);else pendingForms.delete(form);form.removeAttribute('aria-busy');});document.querySelectorAll('[data-submitter-copy]').forEach(node=>node.remove()); });
 document.addEventListener('change',event=>{const field=event.target;if(field.matches?.('[data-select-all]'))for(const box of selectable(field.form))box.checked=field.checked;if(field.form&&!['checkbox','radio'].includes(field.type))field.form.dataset.liveDirty='true';updateBulk(document);});
 document.addEventListener('reset',event=>{if(event.target instanceof HTMLFormElement){delete event.target.dataset.liveDirty;document.dispatchEvent(new Event('circle-hub:draft-clear'));}});
 document.addEventListener('DOMContentLoaded',()=>{initialize();focusContents();},{once:true});
 document.addEventListener('circle-hub:updated',initialize);
})();`;
