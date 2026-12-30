(function(){'use strict';
const APP_VERSION='1.0.1';
const VAULT_KEY='mymoney.vault.v1';
const KBD_KEY='mymoney.kbd';
const KDF_ITER=600000;
const GST=1.03;
const PRICE_MAX_AGE=12*3600*1000;
const DAY=86400000;
const RUPEE='\u20B9';
const AAD=new TextEncoder().encode('mymoney.v1');
const BUCKET_ORDER=['cash','safe','market','gold'];
const BUCKETS={
 cash:{short:'Cash',long:'Cash (bank savings)'},
 safe:{short:'Safe savings',long:'Safe savings (PPF, SSY, EPF, FD, LIC)'},
 market:{short:'Market',long:'Market (funds, shares, NPS)'},
 gold:{short:'Gold',long:'Gold (SGB, gold ETF or fund)'}
};
const TYPES={
 bank:{label:'Bank / savings account',bucket:'cash',kind:'balance',rate:0,hint:'Savings account balance. Use the number you see in your bank app.'},
 fd:{label:'FD / RD',bucket:'safe',kind:'balance',rate:7,hint:'Fixed or recurring deposit. Add the maturity date to get a reminder.'},
 ppf:{label:'PPF',bucket:'safe',kind:'balance',rate:7.1,hint:'Balance from your passbook. Deposit by the 5th to earn that month\u2019s interest.'},
 ssy:{label:'Sukanya Samriddhi (SSY)',bucket:'safe',kind:'balance',rate:8.2,hint:'Balance from the passbook. At least \u20B9250 a year keeps it active.'},
 epf:{label:'EPF / VPF',bucket:'safe',kind:'balance',rate:8.25,hint:'Balance from the EPFO passbook or the UMANG app.'},
 nsc:{label:'NSC / post office scheme',bucket:'safe',kind:'balance',rate:7.7,hint:'Amount put in plus interest so far. Add the maturity date.'},
 lic:{label:'LIC / insurance policy',bucket:'safe',kind:'policy',rate:null,hint:'Use the surrender value (what you would get today), not the sum assured.'},
 mf:{label:'Mutual fund / ETF',bucket:'market',kind:'fund',rate:null,hint:'Search the fund name. The price (NAV) updates by itself.'},
 stock:{label:'Share (stock)',bucket:'market',kind:'units',rate:null,hint:'Number of shares and today\u2019s price. Update the price now and then.'},
 nps:{label:'NPS',bucket:'market',kind:'balance',rate:0,hint:'Current value from the NPS app or statement.'},
 sgb:{label:'Sovereign Gold Bond (SGB)',bucket:'gold',kind:'gold',rate:null,hint:'Grams you hold. The value follows the gold rate.'},
 goldfund:{label:'Gold ETF / gold fund',bucket:'gold',kind:'fund',rate:null,hint:'Search the fund name. The price updates by itself.'},
 other:{label:'Something else',bucket:null,kind:'balance',rate:0,hint:'Anything else. Pick which group it belongs to.'}
};
const TYPE_ORDER=['bank','ppf','ssy','epf','lic','sgb','mf','stock','fd','nsc','nps','goldfund','other'];
const REPEATS=[[0,'One time'],[1,'Every month'],[3,'Every 3 months'],[6,'Every 6 months'],[12,'Every year']];
const NEXT_HINT={safe:'PPF, SSY, EPF/VPF or FD.',market:'Low-cost index fund SIP.',gold:'No new SGBs, use a gold ETF or gold mutual fund.'};
const LEVEL_ICON={bad:'\u2757',warn:'\u26A0\uFE0F',tip:'\uD83D\uDCA1',info:'\u2139\uFE0F',good:'\u2705'};
const LEVEL_RANK={bad:0,warn:1,tip:2,info:3,good:4};
let state=null;
let keyRing=null;
let saveChain=Promise.resolve();
const ui={tab:'home',sheet:null,dialog:null,gate:'lock',gateMsg:'',gateOk:false,refreshing:false,kbd:'num',hiddenAt:0,lastActive:Date.now()};
const $=(s,r)=>(r||document).querySelector(s);
const $$=(s,r)=>Array.from((r||document).querySelectorAll(s));
function esc(v){return String(v==null?'':v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function num(v){if(v==null)return NaN;const s=String(v).replace(/[,\s\u20B9]/g,'');if(s==='')return NaN;const n=Number(s);return isFinite(n)?n:NaN;}
function round2(n){return Math.round((n+Number.EPSILON)*100)/100;}
const fmt0=new Intl.NumberFormat('en-IN',{maximumFractionDigits:0});
const fmt2=new Intl.NumberFormat('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
const fmtN=new Intl.NumberFormat('en-IN',{maximumFractionDigits:4});
function money(n,dec){if(!isFinite(n))return '-';const s=(dec?fmt2:fmt0).format(Math.abs(n));return (n<0?'-':'')+RUPEE+s;}
function trimNum(x){return (Math.round(x*100)/100).toFixed(2).replace(/\.?0+$/,'');}
function moneyShort(n){if(!isFinite(n))return '-';const a=Math.abs(n),s=n<0?'-':'';if(a>=1e7)return s+RUPEE+trimNum(a/1e7)+' Cr';if(a>=1e5)return s+RUPEE+trimNum(a/1e5)+' L';return money(n);}
function pct(n,d){return d>0?n/d*100:0;}
function fmtPct(n,dec){if(!isFinite(n))n=0;return (dec?n.toFixed(dec):String(Math.round(n)))+'%';}
function isoOf(d){const y=d.getFullYear(),m=d.getMonth()+1,dd=d.getDate();return y+'-'+(m<10?'0':'')+m+'-'+(dd<10?'0':'')+dd;}
function todayISO(){return isoOf(new Date());}
function parseISO(s){if(typeof s!=='string')return null;const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(s);if(!m)return null;const d=new Date(+m[1],+m[2]-1,+m[3]);return d.getMonth()===+m[2]-1?d:null;}
function dmyToISO(s){const m=/^(\d{2})-(\d{2})-(\d{4})$/.exec(String(s||''));return m?m[3]+'-'+m[2]+'-'+m[1]:null;}
function addMonths(iso,n){const d=parseISO(iso);if(!d||!n)return iso;const day=d.getDate();const t=new Date(d.getFullYear(),d.getMonth()+n,1);const last=new Date(t.getFullYear(),t.getMonth()+1,0).getDate();t.setDate(Math.min(day,last));return isoOf(t);}
function addDays(iso,n){const d=parseISO(iso);if(!d)return iso;d.setDate(d.getDate()+n);return isoOf(d);}
function daysUntil(iso){const d=parseISO(iso);if(!d)return null;return Math.round((d-parseISO(todayISO()))/DAY);}
const MONTHS=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
function fmtDate(iso){const d=parseISO(iso);return d?d.getDate()+' '+MONTHS[d.getMonth()]+' '+d.getFullYear():'-';}
function monthKey(iso){return String(iso||todayISO()).slice(0,7);}
function fmtMonth(k){const m=/^(\d{4})-(\d{2})$/.exec(k||'');return m?MONTHS[+m[2]-1]+' '+m[1]:'-';}
function ago(ts){if(!ts)return 'never';const s=Math.max(0,(Date.now()-ts)/1000);if(s<90)return 'just now';const m=s/60;if(m<60)return Math.round(m)+' min ago';const h=m/60;if(h<24)return Math.round(h)+' h ago';const d=Math.round(h/24);return d===1?'yesterday':d+' days ago';}
function whenText(days){if(days==null)return '';if(days===0)return 'today';if(days===1)return 'tomorrow';if(days===-1)return 'yesterday';return days>0?'in '+days+' days':Math.abs(days)+' days ago';}
function uid(){const a=new Uint8Array(9);crypto.getRandomValues(a);return Array.from(a,b=>b.toString(16).padStart(2,'0')).join('');}
let toastTimer=0;
function toast(msg,ms){const t=$('#toast');if(!t)return;t.textContent=msg;t.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.classList.remove('show'),ms||2800);}
function storageOK(){try{const k='mymoney.test';localStorage.setItem(k,'1');localStorage.removeItem(k);return true;}catch(e){return false;}}
function defaultState(){return {v:1,holdings:[],snapshots:[],lastBackup:0,sample:false,createdAt:Date.now(),
 settings:{monthlyExpense:0,emergencyMonths:6,targets:{cash:10,safe:40,market:40,gold:10},lockMinutes:2,dueWindowDays:30,goldLive:true},
 prices:{goldRate:0,goldShopRate:0,goldAt:0,goldManual:false}};}
function fnum(v,d){const n=typeof v==='number'?v:num(v);return isFinite(n)?n:d;}
function fstr(v,max){return typeof v==='string'?v.slice(0,max||200):'';}
function fdate(v){return parseISO(v)?v:'';}
function normBy(by){const o={};BUCKET_ORDER.forEach(b=>{o[b]=fnum(by&&by[b],0);});return o;}
function normHolding(h){
 if(!h||typeof h!=='object'||!TYPES[h.type])return null;
 const o={id:fstr(h.id,40)||uid(),type:h.type,name:fstr(h.name,120)||TYPES[h.type].label};
 if(h.type==='other')o.bucket=BUCKETS[h.bucket]?h.bucket:'safe';
 ['balance','rate','surrender','sumAssured','units','price','grams','buyPrice','invested','dueAmount'].forEach(k=>{const n=fnum(h[k],NaN);if(isFinite(n))o[k]=n;});
 ['asOf','priceDate','issueDate','maturity','dueDate'].forEach(k=>{const d=fdate(h[k]);if(d)o[k]=d;});
 const c=h.code==null?'':String(h.code).slice(0,12);if(/^\d{3,8}$/.test(c))o.code=c;
 o.priceAt=fnum(h.priceAt,0);o.manualPrice=!!h.manualPrice;
 o.repeat=[0,1,3,6,12].includes(h.repeat)?h.repeat:0;
 o.note=fstr(h.note,300);o.sample=!!h.sample;
 return o;}
function normalizeState(s){
 const d=defaultState();if(!s||typeof s!=='object')return d;
 const st=s.settings||{},t=st.targets||{},p=s.prices||{};
 d.createdAt=fnum(s.createdAt,d.createdAt);d.lastBackup=fnum(s.lastBackup,0);d.sample=!!s.sample;
 d.settings.monthlyExpense=Math.max(0,fnum(st.monthlyExpense,0));
 d.settings.emergencyMonths=Math.min(24,Math.max(0,fnum(st.emergencyMonths,6)));
 BUCKET_ORDER.forEach(b=>{d.settings.targets[b]=Math.min(100,Math.max(0,fnum(t[b],d.settings.targets[b])));});
 d.settings.lockMinutes=[0,1,2,5,10].includes(st.lockMinutes)?st.lockMinutes:2;
 d.settings.dueWindowDays=Math.min(120,Math.max(7,fnum(st.dueWindowDays,30)));
 d.settings.goldLive=st.goldLive!==false;
 d.prices.goldRate=Math.max(0,fnum(p.goldRate,0));d.prices.goldShopRate=Math.max(0,fnum(p.goldShopRate,0));
 d.prices.goldAt=fnum(p.goldAt,0);d.prices.goldManual=!!p.goldManual;
 d.holdings=(Array.isArray(s.holdings)?s.holdings:[]).map(normHolding).filter(Boolean).slice(0,500);
 d.snapshots=(Array.isArray(s.snapshots)?s.snapshots:[])
  .filter(x=>x&&/^\d{4}-\d{2}$/.test(x.month)&&isFinite(x.total))
  .map(x=>({month:x.month,date:fdate(x.date)||x.month+'-01',total:+x.total,invested:fnum(x.invested,0),by:normBy(x.by),sample:!!x.sample}))
  .sort((a,b)=>a.month<b.month?-1:a.month>b.month?1:0).slice(-240);
 return d;}
function b64(buf){const a=new Uint8Array(buf);let s='';for(let i=0;i<a.length;i+=0x8000)s+=String.fromCharCode.apply(null,a.subarray(i,i+0x8000));return btoa(s);}
function unb64(s){const bin=atob(s);const a=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)a[i]=bin.charCodeAt(i);return a;}
async function deriveKey(pin,salt,iter){
 const base=await crypto.subtle.importKey('raw',new TextEncoder().encode(String(pin).normalize('NFC')),'PBKDF2',false,['deriveKey']);
 return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:iter},base,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);}
async function newRing(pin){const salt=crypto.getRandomValues(new Uint8Array(16));return {key:await deriveKey(pin,salt,KDF_ITER),salt,iter:KDF_ITER};}
async function sealText(text,ring){
 const iv=crypto.getRandomValues(new Uint8Array(12));
 const ct=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:AAD},ring.key,new TextEncoder().encode(text));
 return JSON.stringify({app:'mymoney',v:1,kdf:'PBKDF2-SHA256',iter:ring.iter,salt:b64(ring.salt),iv:b64(iv),ct:b64(ct),savedAt:Date.now()});}
function isVault(o){return !!o&&typeof o==='object'&&o.app==='mymoney'&&o.v===1&&o.kdf==='PBKDF2-SHA256'&&Number.isInteger(o.iter)&&o.iter>=100000&&o.iter<=5000000&&typeof o.salt==='string'&&typeof o.iv==='string'&&typeof o.ct==='string';}
function vaultErr(code){const e=new Error(code);e.code=code;return e;}
function parseVault(text){let o;try{o=JSON.parse(text);}catch(e){throw vaultErr('notbackup');}if(!isVault(o))throw vaultErr('notbackup');return o;}
async function openVault(o,pin){
 let salt,iv,ct;try{salt=unb64(o.salt);iv=unb64(o.iv);ct=unb64(o.ct);}catch(e){throw vaultErr('notbackup');}
 if(salt.length<16||iv.length!==12)throw vaultErr('notbackup');
 const key=await deriveKey(pin,salt,o.iter);
 let plain;try{plain=await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:AAD},key,ct);}catch(e){throw vaultErr('wrongpin');}
 let data;try{data=JSON.parse(new TextDecoder().decode(plain));}catch(e){throw vaultErr('notbackup');}
 return {data,ring:{key,salt,iter:o.iter}};}
function readVault(){let t=null;try{t=localStorage.getItem(VAULT_KEY);}catch(e){return {status:'nostorage'};}
 if(!t)return {status:'none'};try{return {status:'ok',vault:parseVault(t)};}catch(e){return {status:'damaged'};}}
function chain(fn){const job=saveChain.then(fn);saveChain=job.catch(()=>{});return job;}
function writeVault(text){localStorage.setItem(VAULT_KEY,text);}
function save(){
 if(!state)return Promise.resolve();
 const json=JSON.stringify(state);
 return chain(async()=>{if(!keyRing)return;writeVault(await sealText(json,keyRing));})
  .catch(e=>{console.error(e);toast('Could not save. Phone storage may be full.',4000);});}
function askPersist(){try{if(navigator.storage&&navigator.storage.persist)navigator.storage.persist().catch(()=>{});}catch(e){}}
async function createVault(pin,data){
 const ring=await newRing(pin);
 const s=normalizeState(data||defaultState());
 const text=await sealText(JSON.stringify(s),ring);
 await chain(()=>{writeVault(text);keyRing=ring;});
 state=s;askPersist();}
async function unlock(pin){
 const r=readVault();if(r.status!=='ok')throw vaultErr(r.status);
 const res=await openVault(r.vault,pin);
 await chain(()=>{keyRing=res.ring;});
 state=normalizeState(res.data);askPersist();}
function wipeUi(){state=null;closeDialog(false);ui.sheet=null;hideSheet();ui.tab='home';ui.gateMsg='';ui.gateOk=false;}
function lock(){
 if(!state&&!keyRing)return;
 wipeUi();chain(()=>{keyRing=null;});
 ui.gate='lock';render();}
async function eraseAll(){
 wipeUi();
 await chain(()=>{keyRing=null;localStorage.removeItem(VAULT_KEY);});
 ui.gate='setup';render();}
async function changePin(oldPin,newPin){
 await saveChain;
 const r=readVault();if(r.status!=='ok')throw vaultErr(r.status);
 await openVault(r.vault,oldPin);
 const ring=await newRing(newPin);
 await chain(async()=>{if(!state)throw vaultErr('locked');writeVault(await sealText(JSON.stringify(state),ring));keyRing=ring;});}
function errText(e){const c=e&&e.code;
 return c==='wrongpin'?'Wrong PIN. Try again.':c==='notbackup'?'That file is not a My Money backup.':c==='nofile'?'Pick the backup file first.':
  c==='damaged'?'Saved data looks damaged.':c==='nostorage'?'This browser is blocking storage. Turn off private or incognito mode.':
  c==='locked'?'The app got locked. Open it and try again.':'Something went wrong. Try again.';}
async function makeBackupFile(){
 const json=JSON.stringify(state);
 const text=await chain(async()=>{if(!keyRing)throw vaultErr('locked');return sealText(json,keyRing);});
 return new File([text],'my-money-backup-'+todayISO()+'.txt',{type:'text/plain'});}
function downloadFile(file){
 const url=URL.createObjectURL(file);const a=document.createElement('a');
 a.href=url;a.download=file.name;a.rel='noopener';document.body.appendChild(a);a.click();a.remove();
 setTimeout(()=>URL.revokeObjectURL(url),30000);}
async function doBackup(){
 let file;try{file=await makeBackupFile();}catch(e){toast(errText(e));return;}
 let shared=false;
 if(navigator.share&&navigator.canShare){
  try{if(navigator.canShare({files:[file]})){await navigator.share({files:[file],title:'My Money backup'});shared=true;}}
  catch(e){if(e&&e.name==='AbortError'){toast('Backup not saved.');return;}}}
 if(!shared)downloadFile(file);
 if(state){state.lastBackup=Date.now();save();renderView(true);}
 toast('Backup ready. Keep it in your own Google Drive.',4000);}
async function readBackupFile(file){
 if(!file)throw vaultErr('nofile');
 if(file.size>5*1024*1024)throw vaultErr('notbackup');
 return parseVault((await file.text()).trim());}
function backupDate(v){const t=fnum(v.savedAt,0);return t?fmtDate(isoOf(new Date(t))):'an unknown date';}
async function restoreUnlocked(file,pin){
 const v=await readBackupFile(file);
 const res=await openVault(v,pin);
 const s=normalizeState(res.data);
 const ok=await askConfirm({title:'Replace everything?',text:'This backup is from '+backupDate(v)+' and has '+s.holdings.length+' holdings. It will replace everything in the app now. Your PIN stays the same.',ok:'Replace',danger:true});
 if(!ok||!state)return false;
 state=s;await save();return true;}
async function restoreAtGate(file,pin){
 const v=await readBackupFile(file);
 const res=await openVault(v,pin);
 const s=normalizeState(res.data);
 const text=await sealText(JSON.stringify(s),res.ring);
 await chain(()=>{writeVault(text);keyRing=res.ring;});
 state=s;askPersist();}
function typeOf(h){return TYPES[h.type]||TYPES.other;}
function bucketOf(h){return h.type==='other'?(BUCKETS[h.bucket]?h.bucket:'safe'):typeOf(h).bucket;}
function valueOf(h){
 const k=typeOf(h).kind;
 if(k==='balance'){
  const bal=h.balance||0,r=h.rate||0;
  if(!r||!h.asOf)return bal;
  let end=todayISO();if(h.maturity&&h.maturity<end)end=h.maturity;
  const days=Math.max(0,(parseISO(end)-parseISO(h.asOf))/DAY);
  return bal*Math.pow(1+r/100,days/365);}
 if(k==='policy')return h.surrender||0;
 if(k==='fund'||k==='units')return (h.units||0)*(h.price||0);
 if(k==='gold')return (h.grams||0)*(state.prices.goldRate>0?state.prices.goldRate:(h.buyPrice||0));
 return 0;}
function investedOf(h){
 const k=typeOf(h).kind;
 if((k==='units'||k==='gold')&&h.buyPrice>0)return ((k==='gold'?h.grams:h.units)||0)*h.buyPrice;
 return isFinite(h.invested)&&h.invested>0?h.invested:NaN;}
function totals(){
 const by={cash:0,safe:0,market:0,gold:0};let total=0,invested=0,valueWithInvested=0,investedCount=0;
 state.holdings.forEach(h=>{const v=valueOf(h);by[bucketOf(h)]+=v;total+=v;
  const i=investedOf(h);if(isFinite(i)){invested+=i;valueWithInvested+=v;investedCount++;}});
 return {by,total,invested,valueWithInvested,investedCount};}
function ageDays(iso){const d=daysUntil(iso);return d==null?Infinity:-d;}
function staleOf(h){
 const k=typeOf(h).kind;
 if(k==='fund'||k==='units'){if(!(h.price>0))return 'no price';return ageDays(h.priceDate)>(k==='fund'?7:31)?'old price':'';}
 if(k==='balance'){return ageDays(h.asOf)>(h.rate>0?400:45)?'update':'';}
 if(k==='policy'){return ageDays(h.asOf)>400?'update':'';}
 return '';}
function hasGold(){return state.holdings.some(h=>typeOf(h).kind==='gold');}
function goldStale(){const p=state.prices;if(!(p.goldRate>0))return 'missing';return Date.now()-p.goldAt>(p.goldManual?31:7)*DAY?'old':'';}
function subLine(h){
 const k=typeOf(h).kind,bits=[];
 if(k==='balance'){if(h.rate>0)bits.push(h.rate+'% a year');if(h.asOf)bits.push('balance as of '+fmtDate(h.asOf));}
 else if(k==='policy'){bits.push('surrender value');if(h.sumAssured>0)bits.push('cover '+moneyShort(h.sumAssured));}
 else if(k==='fund'||k==='units'){bits.push(fmtN.format(h.units||0)+(k==='units'?' shares':' units'));if(h.price>0)bits.push('@ '+money(h.price,true)+(h.priceDate?' ('+fmtDate(h.priceDate)+')':''));}
 else if(k==='gold'){bits.push(fmtN.format(h.grams||0)+' g');if(h.maturity)bits.push('matures '+fmtDate(h.maturity));}
 return bits.join(' \u00B7 ');}
function duesList(){
 return state.holdings.filter(h=>h.dueDate).map(h=>({h,days:daysUntil(h.dueDate)})).sort((a,b)=>a.days-b.days);}
function maturities(){
 return state.holdings.filter(h=>h.maturity).map(h=>({h,days:daysUntil(h.maturity)}))
  .filter(x=>x.days>=-60&&x.days<=365).sort((a,b)=>a.days-b.days);}
function tabCount(){return state?duesList().filter(x=>x.days<=7).length:0;}
function thisMonth(){return monthKey(todayISO());}
function hasThisMonth(){const m=thisMonth();return state.snapshots.some(s=>s.month===m);}
function prevSnapshot(){const m=thisMonth();const list=state.snapshots.filter(s=>s.month<m);return list.length?list[list.length-1]:null;}
function saveSnapshot(){
 const t=totals(),m=thisMonth(),by={};
 BUCKET_ORDER.forEach(b=>{by[b]=round2(t.by[b]);});
 state.snapshots=state.snapshots.filter(s=>s.month!==m);
 state.snapshots.push({month:m,date:todayISO(),total:round2(t.total),invested:round2(t.invested),by,sample:state.sample});
 state.snapshots.sort((a,b)=>a.month<b.month?-1:a.month>b.month?1:0);
 if(state.snapshots.length>240)state.snapshots=state.snapshots.slice(-240);
 save();}
function nextDue(h){return addMonths(h.dueDate,h.repeat);}
async function markPaid(id){
 const h=state.holdings.find(x=>x.id===id);if(!h)return;
 const k=typeOf(h).kind,amt=h.dueAmount||0;
 const eff=k==='balance'&&amt>0?'Adds '+money(amt)+' to the balance.':
  k==='policy'&&amt>0?'Adds '+money(amt)+' to premiums paid. Update the surrender value when you get the new number.':
  'Units are not changed. Update them later from your statement.';
 const next=h.repeat?'Next due date: '+fmtDate(nextDue(h))+'.':'This reminder will be cleared.';
 const ok=await askConfirm({title:'Mark as paid?',text:h.name+'. '+eff+' '+next,ok:'Mark paid'});
 if(!ok||!state)return;
 const cur=state.holdings.find(x=>x.id===id);if(!cur||!cur.dueDate)return;
 if(k==='balance'&&amt>0){cur.balance=Math.round(valueOf(cur))+amt;cur.asOf=todayISO();if(cur.invested>0)cur.invested+=amt;}
 else if(k==='policy'&&amt>0){cur.invested=(cur.invested>0?cur.invested:0)+amt;}
 if(cur.repeat)cur.dueDate=nextDue(cur);else{delete cur.dueDate;delete cur.dueAmount;}
 save();renderView(true);toast('Marked as paid.');}
function checks(){
 const out=[],s=state.settings,t=totals(),T=t.total;
 const add=(level,title,text,act,label,arg)=>out.push({level,title,text,act,label,arg});
 const share=b=>T>0?t.by[b]/T*100:0;
 const tsum=BUCKET_ORDER.reduce((a,b)=>a+s.targets[b],0);
 if(Math.round(tsum)!==100)add('warn','Targets add up to '+Math.round(tsum)+'%','Your target split should add up to 100%. Fix it in More, Settings.','tab','Open settings','more');
 const cash=t.by.cash,need=s.monthlyExpense*s.emergencyMonths;
 if(!(s.monthlyExpense>0))add('info','Add your monthly spending','Put your usual monthly expenses in More, Settings. Then the app can check your emergency fund.','tab','Open settings','more');
 else if(cash<need/2)add('bad','Emergency fund is low','Cash is '+money(cash)+'. Aim for '+money(need)+' ('+s.emergencyMonths+' months of spending). Build this first, before investing more.');
 else if(cash<need)add('warn','Emergency fund almost there','Cash is '+money(cash)+' of the '+money(need)+' goal. Top it up first.');
 else{const idle=cash-need;
  if(idle>Math.max(s.monthlyExpense,need*0.25))add('tip','Extra cash sitting idle',money(idle)+' is above your emergency fund. It could work harder, see the next card.');
  else add('good','Emergency fund is full','Cash covers '+s.emergencyMonths+' months of spending.');}
 if(T>0&&s.monthlyExpense>0&&cash>=need){
  let best=null,gap=3;['safe','market','gold'].forEach(b=>{const g=s.targets[b]-share(b);if(g>gap){gap=g;best=b;}});
  if(best)add('tip','Next money: '+BUCKETS[best].short,BUCKETS[best].short+' is '+fmtPct(share(best))+' of your money, target '+fmtPct(s.targets[best])+'. Put new savings here: '+NEXT_HINT[best]);
  else add('good','Your mix is on target','Keep your regular SIPs and deposits going.');}
 if(T>0&&share('market')>s.targets.market+10)add('warn','Market share is high','Market is '+fmtPct(share('market'))+' against a '+fmtPct(s.targets.market)+' target. Send new money elsewhere. Don\u2019t sell in a hurry.');
 if(T>0&&share('gold')>s.targets.gold+5)add('warn','Gold share is high','Gold is '+fmtPct(share('gold'))+' against a '+fmtPct(s.targets.gold)+' target. Send new money elsewhere. Don\u2019t sell in a hurry.');
 const dues=duesList(),win=s.dueWindowDays;
 const over=dues.filter(x=>x.days<0),soon=dues.filter(x=>x.days>=0&&x.days<=7),later=dues.filter(x=>x.days>7&&x.days<=win);
 if(over.length)add('bad',over.length===1?'1 payment is overdue':over.length+' payments are overdue',over.map(x=>x.h.name).join(', ')+'. Pay it, then tap Mark paid.','tab','Open dues','dues');
 if(soon.length)add('warn',soon.length+' due this week',soon.map(x=>x.h.name+' '+whenText(x.days)).join(', ')+'.','tab','Open dues','dues');
 if(later.length){const sum=later.reduce((a,x)=>a+(x.h.dueAmount||0),0);add('info',later.length+' more due in the next '+win+' days',(sum>0?'About '+money(sum)+' in total. ':'')+'Keep it ready.','tab','Open dues','dues');}
 maturities().forEach(x=>{
  if(x.days>=0&&x.days<=90)add('info',x.h.name+' matures '+whenText(x.days),'On '+fmtDate(x.h.maturity)+'. Plan where this money goes next.');
  else if(x.days<0)add('warn',x.h.name+' has matured','It matured on '+fmtDate(x.h.maturity)+'. Check the money reached your bank, then update or delete it.');});
 state.holdings.filter(h=>h.type==='sgb'&&h.issueDate).forEach(h=>{
  for(let m=60;m<96;m+=6){const dt=addMonths(h.issueDate,m),d=daysUntil(dt);
   if(d>=0&&d<=60){add('info','SGB early exit date '+whenText(d),h.name+': '+fmtDate(dt)+' is an early exit date. Selling or redeeming early may be taxed; check before exiting early. Holding to maturity is tax-free only if you bought it at issue.');break;}}});
 if(new Date().getMonth()<=2&&state.holdings.some(h=>h.type==='ppf'||h.type==='ssy'))
  add('tip','Before 31 March','Put at least '+RUPEE+'500 in PPF and '+RUPEE+'250 in SSY this year so they stay active. On the old tax regime, finish 80C investments by 31 March.');
 const stale=state.holdings.filter(h=>staleOf(h));
 if(stale.length)add('warn',stale.length===1?'1 value needs updating':stale.length+' values need updating',stale.slice(0,4).map(h=>h.name).join(', ')+(stale.length>4?' and more':'')+'. Open Holdings and update them.','tab','Open holdings','holdings');
 if(hasGold()){const g=goldStale();if(g)add('warn',g==='missing'?'No gold rate yet':'Gold rate is old','Tap refresh at the top, or type the rate in More, Prices.','refresh','Refresh');}
 if(state.holdings.length&&!hasThisMonth())add('tip','Save this month\u2019s total','Saving once a month builds your trend chart.','snapshot','Save now');
 if(!state.sample&&state.holdings.length&&(!state.lastBackup||Date.now()-state.lastBackup>30*DAY))
  add('warn',state.lastBackup?'Backup is over a month old':'No backup yet','If this phone is lost or reset, your data is gone. Make a backup and keep it in your own Google Drive.','backup','Back up now');
 return out.sort((a,b)=>LEVEL_RANK[a.level]-LEVEL_RANK[b.level]);}
async function fetchWithTimeout(url,ms){
 const c=new AbortController();const t=setTimeout(()=>c.abort(),ms||15000);
 try{const r=await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store',mode:'cors',signal:c.signal});
  if(!r.ok)throw new Error('http '+r.status);return r;}
 finally{clearTimeout(t);}}
function buster(){return Math.random().toString(36).slice(2,10);}
async function fetchNavOnce(code){
 const r=await fetchWithTimeout('https://api.mfapi.in/mf/'+encodeURIComponent(code)+'/latest?r='+buster());
 const j=await r.json();const d=j&&Array.isArray(j.data)&&j.data[0];
 const nav=d?num(d.nav):NaN,date=d?dmyToISO(d.date):null;
 if(!(nav>0)||!date)throw new Error('bad nav');
 return {nav,date,name:j.meta&&typeof j.meta.scheme_name==='string'?j.meta.scheme_name:''};}
async function fetchNav(code){
 try{return await fetchNavOnce(code);}
 catch(e){await new Promise(z=>setTimeout(z,800));return fetchNavOnce(code);}}
async function searchFunds(q){
 const base='https://api.mfapi.in/mf/search?q='+encodeURIComponent(q);
 let r;try{r=await fetchWithTimeout(base);}catch(e){r=await fetchWithTimeout(base+'&r='+buster());}
 const j=await r.json();if(!Array.isArray(j))throw new Error('bad search');
 return j.filter(x=>x&&x.schemeCode&&typeof x.schemeName==='string').slice(0,40).map(x=>({code:String(x.schemeCode),name:x.schemeName}));}
async function fetchGold(){
 const u='https://goldprice.earth/api/cell/india';
 let r;try{r=await fetchWithTimeout(u);}catch(e){r=await fetchWithTimeout(u+'?r='+buster());}
 const v=num((await r.text()).trim());
 if(!(v>=1000&&v<=100000))throw new Error('bad gold');
 return v;}
function setSpin(on){const b=$('#refresh-btn');if(b){b.classList.toggle('spinning',on);b.disabled=on;}}
async function refreshPrices(force){
 if(!state||ui.refreshing)return;
 const my=state,now=Date.now();let okN=0,badN=0;
 ui.refreshing=true;setSpin(true);
 try{
  const todo=my.holdings.filter(h=>typeOf(h).kind==='fund'&&h.code&&!h.manualPrice&&(force||!h.priceAt||now-h.priceAt>PRICE_MAX_AGE)).map(h=>h.id);
  let i=0;
  const worker=async()=>{while(i<todo.length&&state===my){const id=todo[i++];const h0=my.holdings.find(x=>x.id===id);if(!h0)continue;
   try{const res=await fetchNav(h0.code);const h=my.holdings.find(x=>x.id===id);if(!h||h.manualPrice||h.code!==h0.code)continue;
    h.price=res.nav;h.priceDate=res.date;h.priceAt=Date.now();okN++;}catch(e){badN++;}}};
  await Promise.all([worker(),worker(),worker()]);
  if(state!==my)return;
  const p=my.prices;
  if(my.settings.goldLive&&hasGold()&&(force||!p.goldAt||now-p.goldAt>PRICE_MAX_AGE||!(p.goldRate>0))){
   try{const v=await fetchGold();if(state!==my)return;p.goldShopRate=v;p.goldRate=round2(v/GST);p.goldAt=Date.now();p.goldManual=false;okN++;}
   catch(e){badN++;}}
  if(okN)save();
  if(force)toast(badN?(okN?'Updated '+okN+', could not update '+badN+'. Try again later.':'Could not update prices. Check the internet and try again.'):(okN?'Prices updated.':'Nothing to update.'));
 }finally{ui.refreshing=false;setSpin(false);if(state===my&&(okN||force))renderView();}}
function sampleHoldings(){
 const T=todayISO(),d=new Date(),y=d.getMonth()>=3?d.getFullYear():d.getFullYear()-1,mar=y+'-03-31';
 const fifth=d.getDate()<5?T.slice(0,8)+'05':addMonths(T.slice(0,8)+'05',1);
 return [
  {type:'bank',name:'Savings account (sample)',balance:150000,asOf:T,rate:0},
  {type:'ppf',name:'PPF (sample)',balance:300000,asOf:mar,rate:7.1,invested:240000,dueAmount:5000,dueDate:fifth,repeat:1},
  {type:'ssy',name:'Sukanya Samriddhi (sample)',balance:120000,asOf:mar,rate:8.2,invested:100000,dueAmount:2000,dueDate:addDays(T,20),repeat:1,maturity:'2042-06-15'},
  {type:'epf',name:'EPF (sample)',balance:250000,asOf:mar,rate:8.25},
  {type:'lic',name:'LIC policy (sample)',surrender:140000,invested:200000,sumAssured:500000,asOf:T,maturity:'2034-03-28',dueAmount:25000,dueDate:addDays(T,30),repeat:12},
  {type:'mf',name:'UTI Nifty 50 Index Fund (sample)',code:'120716',units:250,invested:36000,price:178.08,priceDate:addDays(T,-2),priceAt:0,dueAmount:2000,dueDate:addDays(T,8),repeat:1},
  {type:'stock',name:'Company share (sample)',units:20,buyPrice:1200,price:1450,priceDate:addDays(T,-10)},
  {type:'sgb',name:'Gold bond (sample)',grams:10,buyPrice:5000,issueDate:'2020-08-11',maturity:'2028-08-11'}
 ].map(h=>normHolding(Object.assign({id:uid(),sample:true,repeat:0},h)));}
function loadSample(){
 if(state.holdings.length){toast('Sample data only loads into an empty app.');return false;}
 state.holdings=sampleHoldings();state.sample=true;
 if(!(state.settings.monthlyExpense>0))state.settings.monthlyExpense=25000;
 const p=state.prices;
 if(!(p.goldRate>0)){p.goldRate=12460;p.goldShopRate=0;p.goldManual=false;p.goldAt=Date.now()-PRICE_MAX_AGE-60000;}
 const t=totals(),first=thisMonth()+'-01',add=[];
 [0.90,0.92,0.935,0.95,0.97].forEach((f,i)=>{
  const m=monthKey(addMonths(first,i-5)),by={};BUCKET_ORDER.forEach(b=>{by[b]=round2(t.by[b]*f);});
  add.push({month:m,date:m+'-28',total:round2(t.total*f),invested:round2(t.invested*f),by,sample:true});});
 const months=add.map(s=>s.month);
 state.snapshots=state.snapshots.filter(s=>!months.includes(s.month)).concat(add).sort((a,b)=>a.month<b.month?-1:a.month>b.month?1:0);
 save();return true;}
function clearSample(){
 state.holdings=state.holdings.filter(h=>!h.sample);
 state.snapshots=state.snapshots.filter(s=>!s.sample);
 if(state.settings.monthlyExpense===25000)state.settings.monthlyExpense=0;
 const p=state.prices;if(!p.goldManual&&!(p.goldShopRate>0)){p.goldRate=0;p.goldAt=0;}
 state.sample=false;save();}
const sv=d=>'<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+d+'</svg>';
const ICONS={
 refresh:sv('<path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/>'),
 lock:sv('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'),
 close:sv('<path d="M6 6l12 12M18 6L6 18"/>'),
 home:sv('<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/>'),
 list:sv('<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>'),
 cal:sv('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>'),
 chart:sv('<path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/>'),
 more:sv('<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>')
};
function pinInput(name,label,auto){
 return '<label class="fld"><span>'+esc(label)+'</span><input class="pin" name="'+name+'" type="password" inputmode="'+(ui.kbd==='num'?'numeric':'text')+'" autocomplete="'+(auto||'current-password')+'" minlength="6" maxlength="64" required></label>';}
function kbdLink(){return '<button type="button" class="link" data-act="kbd">'+(ui.kbd==='num'?'Use letters (ABC)':'Use numbers (123)')+'</button>';}
function gateLink(mode,label){return '<button type="button" class="link" data-act="gate" data-arg="'+mode+'">'+esc(label)+'</button>';}
function hasVault(){return readVault().status!=='none';}
const IS_IOS=/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
const IS_ANDROID=/Android/.test(navigator.userAgent);
function isInstalled(){try{return navigator.standalone===true||['standalone','fullscreen','minimal-ui'].some(m=>matchMedia('(display-mode: '+m+')').matches);}catch(e){return false;}}
// iPhone keeps browser data and home screen app data apart, so setting up in the browser would strand the data there.
function installTip(){
 if(IS_IOS)return '<div class="install-tip" role="note"><strong>Install it first</strong><ol>'+
  '<li>Tap Share. If you do not see it, tap the 3 dots next to the address bar, then Share.</li>'+
  '<li>Scroll down, tap Add to Home Screen, then tap Add.</li>'+
  '<li>Open My Money from the new icon and set your PIN there.</li></ol>'+
  '<p class="muted small">The browser and the icon keep separate data, so set it up from the icon, not here.</p></div>';
 return '<div class="install-tip" role="note"><strong>Tip: install it first</strong>'+
  '<p>In Chrome tap the 3 dots menu, then Install app (on some phones: Add to Home screen). Then open My Money from the new icon.</p></div>';}
function renderGate(){
 const g=ui.gate;let body='';
 const tip=g==='setup'&&(IS_IOS||IS_ANDROID)&&!isInstalled();
 if(tip&&IS_IOS&&!ui.setupHere)body=installTip()+'<div class="gate-links"><button type="button" class="link" data-act="setup-here">Set it up here instead</button></div>';
 else if(g==='setup')body=(tip&&IS_ANDROID?installTip():'')+'<p class="muted">Set a PIN or passphrase to lock your data. At least 6 characters. Longer, with letters, is safer.</p>'+
  '<form data-form="setup" novalidate>'+pinInput('pin','New PIN','new-password')+pinInput('pin2','Type it again','new-password')+
  '<label class="check"><input type="checkbox" name="ack" required><span>I understand: if I forget this PIN, my data cannot be recovered. I will keep backups.</span></label>'+
  '<button class="btn primary block" type="submit">Start</button></form>'+
  '<div class="gate-links">'+kbdLink()+gateLink('restore','Restore from a backup')+'</div>';
 else if(g==='restore')body='<p class="muted">Pick your backup file and type the PIN you used when you made it. That PIN will open the app from now on.</p>'+
  '<form data-form="gate-restore" novalidate><label class="fld"><span>Backup file</span><input type="file" name="file" accept=".txt,text/plain"></label>'+
  pinInput('pin','PIN of that backup')+'<button class="btn primary block" type="submit">Restore</button></form>'+
  '<div class="gate-links">'+kbdLink()+gateLink(hasVault()?'lock':'setup','Back')+'</div>';
 else if(g==='forgot')body='<p>Without the PIN, the saved data cannot be opened. Nobody can recover it.</p><p class="muted">You can erase everything, start again, then restore your latest backup.</p>'+
  '<form data-form="forgot" novalidate><label class="fld"><span>Type ERASE to confirm</span><input name="word" autocomplete="off" autocapitalize="characters" spellcheck="false" required></label>'+
  '<button class="btn danger block" type="submit">Erase and start again</button></form>'+
  '<div class="gate-links">'+gateLink(hasVault()?'lock':'setup','Back')+'</div>';
 else if(g==='damaged')body='<p>The saved data on this phone looks damaged and cannot be opened.</p><p class="muted">Restore your latest backup, or erase and start fresh.</p>'+
  '<div class="btn-row"><button type="button" class="btn primary" data-act="gate" data-arg="restore">Restore backup</button><button type="button" class="btn danger" data-act="gate" data-arg="forgot">Erase</button></div>';
 else if(g==='nostorage')body='<p>This browser is blocking storage, so the app cannot save anything.</p><p class="muted">Turn off private or incognito mode, then open the app again.</p>';
 else body='<p class="muted">Enter your PIN to open.</p><form data-form="unlock" novalidate>'+pinInput('pin','PIN')+
  '<button class="btn primary block" type="submit">Open</button></form>'+
  '<div class="gate-links">'+kbdLink()+gateLink('forgot','Forgot PIN?')+'</div>';
 return '<div class="gate"><img class="gate-logo" src="icon-192.png" alt="" width="72" height="72"><h1>My Money</h1>'+body+
  '<p class="gate-msg'+(ui.gateOk?' ok':'')+'" role="alert">'+esc(ui.gateMsg)+'</p></div>';}
function gateMsg(msg,ok){ui.gateMsg=msg||'';ui.gateOk=!!ok;const m=$('#app .gate-msg');if(m){m.textContent=ui.gateMsg;m.classList.toggle('ok',ui.gateOk);}}
function focusPin(){const i=$('#app input.pin');if(i)setTimeout(()=>{try{i.focus();}catch(e){}},60);}
function render(){
 const app=$('#app');document.body.classList.remove('veil');
 if(!state){app.innerHTML=renderGate();focusPin();return;}
 app.innerHTML=renderShell();renderView(true);}
const TABS=[['home','Home','home'],['holdings','Holdings','list'],['dues','Dues','cal'],['trend','Trend','chart'],['more','More','more']];
function renderShell(){
 return '<header class="topbar"><div class="brand">My <span>Money</span></div>'+
  '<button type="button" class="icon-btn'+(ui.refreshing?' spinning':'')+'" id="refresh-btn" data-act="refresh" aria-label="Update prices"'+(ui.refreshing?' disabled':'')+'>'+ICONS.refresh+'</button>'+
  '<button type="button" class="icon-btn" data-act="lock" aria-label="Lock">'+ICONS.lock+'</button></header>'+
  '<div id="banner"></div><main id="view"></main><nav class="tabs" id="tabs" aria-label="Main"></nav>';}
function renderTabs(){
 const el=$('#tabs');if(!el)return;const n=tabCount();
 el.innerHTML=TABS.map(t=>'<button type="button" class="tab" data-act="tab" data-arg="'+t[0]+'"'+(ui.tab===t[0]?' aria-current="page"':'')+'>'+
  ICONS[t[2]]+'<span>'+t[1]+'</span>'+(t[0]==='dues'&&n?'<span class="tab-count">'+n+'</span>':'')+'</button>').join('');}
function renderBanner(){
 const b=$('#banner');if(!b)return;
 if(state.sample){b.className='banner';b.innerHTML='<span>You are looking at sample data. Remove it before adding your own.</span><button type="button" class="btn small" data-act="clear-sample">Remove sample</button>';}
 else{b.className='';b.innerHTML='';}}
function renderView(force){
 if(!state)return;const v=$('#view');if(!v)return;
 const a=document.activeElement;
 if(!force&&a&&v.contains(a)&&/^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName)){ui.viewDirty=true;return;}
 ui.viewDirty=false;
 renderBanner();renderTabs();
 const fn={home:viewHome,holdings:viewHoldings,dues:viewDues,trend:viewTrend,more:viewMore}[ui.tab]||viewHome;
 v.innerHTML=fn();}
function setTab(t){if(!TABS.some(x=>x[0]===t))t='home';ui.tab=t;renderView(true);window.scrollTo(0,0);}
function secTitle(t){return '<h2 class="sec-title">'+esc(t)+'</h2>';}
function actBtn(act,label,cls,arg){return '<button type="button" class="btn '+(cls||'')+'" data-act="'+act+'"'+(arg!=null?' data-arg="'+esc(arg)+'"':'')+'>'+esc(label)+'</button>';}
function cardHTML(c){
 return '<div class="chk chk-'+c.level+'"><div class="chk-row"><span class="chk-ico" aria-hidden="true">'+LEVEL_ICON[c.level]+'</span><div>'+
  '<div class="chk-title">'+esc(c.title)+'</div><div class="chk-text">'+esc(c.text)+'</div>'+
  (c.act?actBtn(c.act,c.label,'small',c.arg):'')+'</div></div></div>';}
function lastPriceAt(){let m=state.prices.goldAt||0;state.holdings.forEach(h=>{if(h.priceAt>m)m=h.priceAt;});return m;}
function donutSVG(t){
 let cum=0,segs='';
 BUCKET_ORDER.forEach(b=>{const p=pct(t.by[b],t.total);if(p>0.05){
  segs+='<circle class="seg-'+b+'" cx="21" cy="21" r="15.9155" fill="none" stroke-width="5" stroke-dasharray="'+p.toFixed(2)+' '+(100-p).toFixed(2)+'" stroke-dashoffset="'+(25-cum).toFixed(2)+'"/>';cum+=p;}});
 return '<svg class="donut" viewBox="0 0 42 42" role="img" aria-label="Money split"><circle class="ring-bg" cx="21" cy="21" r="15.9155" fill="none" stroke-width="5"/>'+segs+
  '<text class="donut-txt" x="21" y="22.9" text-anchor="middle">'+esc(moneyShort(t.total))+'</text></svg>';}
function bkRow(b,t){
 const p=pct(t.by[b],t.total),tg=state.settings.targets[b];
 return '<div class="bk"><div class="bk-top"><span class="dot dot-'+b+'"></span><span class="bk-name">'+esc(BUCKETS[b].short)+'</span><span class="bk-val">'+fmtPct(p)+'</span></div>'+
  '<svg class="bar" viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true"><rect class="bar-bg" x="0" y="0" width="100" height="8" rx="2" ry="4"/>'+
  '<rect class="fill-'+b+'" x="0" y="0" width="'+Math.min(100,p).toFixed(2)+'" height="8" rx="2" ry="4"/>'+
  '<rect class="tick" x="'+Math.max(0,Math.min(99.2,tg-0.4)).toFixed(2)+'" y="0" width="0.8" height="8"/></svg>'+
  '<div class="muted small">'+esc(moneyShort(t.by[b]))+' \u00B7 target '+fmtPct(tg)+'</div></div>';}
function welcomeHTML(){
 return '<section class="card"><h2>Welcome</h2><p>Add your savings and investments one by one: bank, PPF, SSY, LIC, gold bonds, funds and shares.</p>'+
  '<p class="muted small">Everything stays on this phone, locked with your PIN. Only fund codes go out to get prices.</p>'+
  '<div class="btn-row">'+actBtn('add','Add your first item','primary')+actBtn('sample','Try with sample data')+'</div></section>'+
  '<section class="card"><h2>Tip</h2><p class="small">To find all your funds and shares in one place, download your free CAS statement from CAMS, KFintech, NSDL or CDSL.</p></section>';}
function viewHome(){
 if(!state.holdings.length)return welcomeHTML();
 const t=totals(),T=t.total,prev=prevSnapshot();
 let h='<section class="card total-card"><div class="muted small">Total money</div><div class="total">'+money(T)+'</div>';
 if(prev&&prev.total>0){const d=T-prev.total,p=d/prev.total*100;
  h+='<div class="change '+(d>=0?'up':'down')+'">'+(d>=0?'\u25B2 ':'\u25BC ')+money(Math.abs(d))+' ('+fmtPct(Math.abs(p),1)+') since '+fmtMonth(prev.month)+'</div>';}
 if(t.investedCount&&t.invested>0){const g=t.valueWithInvested-t.invested;
  h+='<div class="gain-line small">Put in '+money(t.invested)+', now worth '+money(t.valueWithInvested)+' <b class="'+(g>=0?'up':'down')+'">('+(g>=0?'+':'-')+money(Math.abs(g))+')</b>'+
   (t.investedCount<state.holdings.length?' <span class="muted">for '+t.investedCount+' of '+state.holdings.length+' items</span>':'')+'</div>';}
 h+='<div class="muted small">Prices updated '+esc(ago(lastPriceAt()))+'</div></section>';
 h+=secTitle('Your mix')+'<section class="card"><div class="mix">'+donutSVG(t)+'<div class="mix-rows">'+BUCKET_ORDER.map(b=>bkRow(b,t)).join('')+'</div></div></section>';
 h+=secTitle('What to do next')+checks().map(cardHTML).join('');
 h+='<p class="muted small">These are simple rule-based checks, not advice. For personal advice, talk to a SEBI registered investment adviser (RIA).</p>';
 return h;}
function rowHTML(x){
 const v=valueOf(x),i=investedOf(x),st=staleOf(x),sub=subLine(x);
 let gain='';if(isFinite(i)&&i>0){const g=v-i;gain='<span class="row-gain '+(g>=0?'up':'down')+'">'+(g>=0?'+':'-')+money(Math.abs(g))+' ('+(g>=0?'+':'-')+fmtPct(Math.abs(g)/i*100,1)+')</span>';}
 return '<button type="button" class="row" data-act="edit" data-arg="'+esc(x.id)+'"><span class="row-main"><span class="row-name">'+esc(x.name)+
  (st?' <span class="badge">'+esc(st)+'</span>':'')+'</span><span class="row-sub">'+esc(typeOf(x).label)+(sub?' \u00B7 '+esc(sub):'')+'</span></span>'+
  '<span><span class="row-val">'+money(v)+'</span>'+gain+'</span></button>';}
function viewHoldings(){
 const fab='<button type="button" class="fab" data-act="add">+ Add</button>';
 if(!state.holdings.length)return welcomeHTML()+fab;
 const t=totals();let h='';
 BUCKET_ORDER.forEach(b=>{const list=state.holdings.filter(x=>bucketOf(x)===b);if(!list.length)return;
  list.sort((x,y)=>valueOf(y)-valueOf(x));
  h+='<div class="group"><div class="group-head"><span class="dot dot-'+b+'"></span><h2>'+esc(BUCKETS[b].long)+'</h2><span class="group-val">'+money(t.by[b])+'</span></div>'+list.map(rowHTML).join('')+'</div>';});
 h+='<p class="muted small">Tap an item to update or delete it. Items with an interest rate grow by themselves from the date you entered. Correct them from the passbook once a year.</p>';
 return h+fab;}
function repeatLabel(r){const x=REPEATS.find(y=>y[0]===r);return x?x[1]:'One time';}
function viewDues(){
 const dues=duesList(),mats=maturities(),s=state.settings;let h=secTitle('Payments');
 if(!dues.length)h+='<div class="card muted small">No payment reminders yet. Open an item in Holdings and add the amount and due date (SIP, PPF, SSY, LIC premium).</div>';
 dues.forEach(x=>{const d=x.days,cls=d<0?'bad':d<=7?'warn':'';
  h+='<div class="card due'+(cls?' '+cls:'')+'"><div class="due-main"><div><b>'+esc(x.h.name)+'</b></div><div class="small">'+(x.h.dueAmount>0?money(x.h.dueAmount)+' \u00B7 ':'')+
   '<span class="'+(cls?'when-'+cls:'muted')+'">'+esc(fmtDate(x.h.dueDate))+' ('+esc(whenText(d))+')</span></div><div class="muted small">'+esc(repeatLabel(x.h.repeat))+'</div></div>'+
   actBtn('paid','Mark paid','small',x.h.id)+'</div>';});
 const due=dues.filter(x=>x.days<=s.dueWindowDays).reduce((a,x)=>a+(x.h.dueAmount||0),0);
 if(due>0)h+='<p class="small">Due in the next '+s.dueWindowDays+' days, including overdue: <b>'+money(due)+'</b></p>';
 h+=secTitle('Maturing soon');
 if(!mats.length)h+='<div class="card muted small">Nothing matures in the next 12 months.</div>';
 mats.forEach(x=>{h+='<div class="card due'+(x.days<0?' warn':'')+'"><div class="due-main"><div><b>'+esc(x.h.name)+'</b></div><div class="small">'+esc(fmtDate(x.h.maturity))+' ('+esc(whenText(x.days))+') \u00B7 about '+money(valueOf(x.h))+' now</div></div></div>';});
 h+=secTitle('Yearly reminders')+'<div class="card"><ul class="notes small">'+
  '<li>PPF and SSY: deposit by the 5th of the month to earn that month\u2019s interest.</li>'+
  '<li>Every year (April to March): at least '+RUPEE+'500 in PPF and '+RUPEE+'250 in SSY, or the account becomes inactive and needs a small penalty to restart.</li>'+
  '<li>Old tax regime: 80C investments (PPF, SSY, ELSS, LIC, EPF) count only if made by 31 March.</li>'+
  '<li>SGB: holding to maturity is tax-free only if you bought it at issue. Selling or redeeming early may be taxed; check before exiting early.</li>'+
  '<li>LIC: before stopping a policy, ask for the surrender value. Stopping early often loses money.</li>'+
  '<li>PPF, SSY and NSC rates can change every quarter (checked Dec 2026).</li></ul></div>';
 return h;}
function chartSVG(snaps){
 const W=340,H=160,L=60,R=22,Tp=10,B=24;
 const vals=snaps.map(s=>s.total);let mn=Math.min(...vals),mx=Math.max(...vals);
 if(mx===mn){mx+=1;mn=Math.max(0,mn-1);}
 const pad=(mx-mn)*0.1;mn=Math.max(0,mn-pad);mx+=pad;
 const n=snaps.length,x=i=>L+(n===1?0:i*(W-L-R)/(n-1)),y=v=>Tp+(H-Tp-B)*(1-(v-mn)/(mx-mn));
 let g='';
 for(let k=0;k<=3;k++){const v=mn+(mx-mn)*k/3,yy=y(v);
  g+='<line class="chart-grid" x1="'+L+'" x2="'+(W-R)+'" y1="'+yy.toFixed(1)+'" y2="'+yy.toFixed(1)+'"/><text class="chart-lbl" x="'+(L-5)+'" y="'+(yy+4).toFixed(1)+'" text-anchor="end">'+esc(moneyShort(v))+'</text>';}
 const pts=snaps.map((s,i)=>x(i).toFixed(1)+','+y(s.total).toFixed(1));
 const area='M'+x(0).toFixed(1)+','+(H-B)+' L'+pts.join(' L')+' L'+x(n-1).toFixed(1)+','+(H-B)+' Z';
 let lbl='';const sp=n>1?(W-L-R)/(n-1):0,gap=sp?Math.ceil(38/sp):1,step=Math.max(gap,Math.ceil(n/5));
 snaps.forEach((s,i)=>{if(i===n-1||(i%step===0&&n-1-i>=gap))lbl+='<text class="chart-lbl" x="'+x(i).toFixed(1)+'" y="'+(H-6)+'" text-anchor="middle">'+esc(fmtMonth(s.month).replace(/ \d{2}(\d{2})$/,' $1'))+'</text>';});
 return '<svg class="chart" viewBox="0 0 '+W+' '+H+'" role="img" aria-label="Total money by month">'+g+'<path class="chart-area" d="'+area+'"/>'+
  '<polyline class="chart-line" points="'+pts.join(' ')+'"/>'+snaps.map((s,i)=>'<circle class="chart-dot" cx="'+x(i).toFixed(1)+'" cy="'+y(s.total).toFixed(1)+'" r="3"/>').join('')+lbl+'</svg>';}
function viewTrend(){
 const sn=state.snapshots;
 let h='<section class="card"><p class="small">Save your total once a month. Over time this shows whether your money is growing.</p>'+
  actBtn('snapshot',hasThisMonth()?'Update this month\u2019s total':'Save this month\u2019s total','primary')+'</section>';
 h+=sn.length>=2?'<section class="card">'+chartSVG(sn.slice(-24))+'</section>':'<div class="card muted small">The chart appears after 2 months are saved.</div>';
 if(sn.length){
  h+=secTitle('Saved months')+'<section class="card"><table class="snaps"><thead><tr><th>Month</th><th>Total</th><th>Change</th><th></th></tr></thead><tbody>';
  const rows=sn.slice().reverse();
  rows.forEach((s,i)=>{const p=rows[i+1],d=p?s.total-p.total:null;
   h+='<tr><td>'+esc(fmtMonth(s.month))+'</td><td>'+esc(moneyShort(s.total))+'</td><td class="'+(d==null?'muted':d>=0?'up':'down')+'">'+
    (d==null?'-':(d>=0?'+':'-')+esc(moneyShort(Math.abs(d))))+'</td><td><button type="button" class="del-btn" data-act="del-snap" data-arg="'+esc(s.month)+'" aria-label="Delete '+esc(fmtMonth(s.month))+'">\u2715</button></td></tr>';});
  h+='</tbody></table></section>';}
 return h;}
function optList(list,cur){return list.map(o=>'<option value="'+o[0]+'"'+(cur===o[0]?' selected':'')+'>'+esc(o[1])+'</option>').join('');}
function targetSumHTML(sum){const r=Math.round(sum),ok=r===100;return '<p class="target-sum '+(ok?'ok':'bad')+'">Adds up to <b>'+r+'%</b>'+(ok?'':' (should be 100%)')+'</p>';}
function moreSettings(){
 const s=state.settings,tg=s.targets,sum=BUCKET_ORDER.reduce((a,b)=>a+tg[b],0);
 const em=Array.from(new Set([3,4,6,9,12,s.emergencyMonths])).sort((a,b)=>a-b).map(m=>[m,m+' months']);
 return secTitle('Settings')+'<section class="card"><form data-form="settings">'+
  '<label class="fld"><span>Monthly spending ('+RUPEE+')</span><input name="monthlyExpense" inputmode="numeric" autocomplete="off" value="'+(s.monthlyExpense||'')+'" placeholder="for example 30000"><small>Rent, food, bills, EMIs. Used for the emergency fund check.</small></label>'+
  '<label class="fld"><span>Emergency fund size</span><select name="emergencyMonths">'+optList(em,s.emergencyMonths)+'</select><small>6 months of spending is a common rule.</small></label>'+
  '<fieldset class="targets"><legend>Target split (an example, change it to suit you)</legend>'+
  BUCKET_ORDER.map(b=>'<label class="tgt"><span><span class="dot dot-'+b+'"></span>'+esc(BUCKETS[b].short)+' %</span><input name="t_'+b+'" inputmode="numeric" autocomplete="off" value="'+tg[b]+'"></label>').join('')+
  '<div class="target-wrap">'+targetSumHTML(sum)+'</div></fieldset>'+
  '<label class="fld"><span>Auto-lock</span><select name="lockMinutes">'+optList([[0,'As soon as I leave the app'],[1,'After 1 minute'],[2,'After 2 minutes'],[5,'After 5 minutes'],[10,'After 10 minutes']],s.lockMinutes)+'</select></label>'+
  '<p class="form-msg" role="alert"></p><button class="btn primary" type="submit">Save settings</button></form></section>';}
function morePrices(){
 const p=state.prices,s=state.settings;
 return secTitle('Prices')+'<section class="card">'+
  '<p class="small">Fund prices (NAV) come from mfapi.in and the gold rate from goldprice.earth. Only fund codes are sent, never your amounts.</p>'+
  '<p class="small">Gold rate: <b>'+(p.goldRate>0?money(p.goldRate,true)+' per gram':'not set')+'</b>'+
   (p.goldAt?' <span class="muted">('+(p.goldManual?'typed by you, ':'')+esc(ago(p.goldAt))+')</span>':'')+'</p>'+
  (p.goldShopRate>0&&!p.goldManual?'<p class="muted small">Shop price with 3% GST: '+money(p.goldShopRate,true)+'. The app takes off the GST to get close to the IBJA rate used for SGBs.</p>':'')+
  actBtn('refresh','Update prices now')+
  '<label class="check"><input type="checkbox" data-change="goldLive"'+(s.goldLive?' checked':'')+'><span>Update the gold rate from the internet</span></label>'+
  '<form data-form="gold"><div class="fld"><span>Or type the gold rate yourself ('+RUPEE+' per gram, 24K)</span><div class="row-input"><input name="rate" inputmode="decimal" autocomplete="off" placeholder="IBJA 999 rate"><button class="btn" type="submit">Use</button></div>'+
  '<small>Find the IBJA rate at ibjarates.com. Typing a rate turns off the internet update.</small></div><p class="form-msg" role="alert"></p></form></section>';}
function moreBackup(){
 const lb=state.lastBackup;
 return secTitle('Backup')+'<section class="card"><p class="small">Last backup: <b>'+(lb?esc(fmtDate(isoOf(new Date(lb))))+' ('+esc(ago(lb))+')':'never')+'</b></p>'+
  '<p class="small">The backup file is locked with your PIN. Keep it in your own Google Drive. Don\u2019t send it on WhatsApp or email.</p>'+
  '<div class="btn-row">'+actBtn('backup','Make a backup','primary')+actBtn('restore','Restore a backup')+'</div></section>';}
function moreSecurity(){
 return secTitle('Security')+'<section class="card"><p class="small">Your data is locked with your PIN, on this phone only. If someone gets your backup file, a short number-only PIN can be guessed by a computer. A longer PIN with letters is much safer.</p>'+
  '<div class="btn-row">'+actBtn('lock','Lock now')+actBtn('pin','Change PIN')+'</div></section>';}
function moreData(){
 return secTitle('Data')+'<section class="card"><div class="btn-row">'+
  (state.sample?actBtn('clear-sample','Remove sample data'):'')+(!state.holdings.length?actBtn('sample','Load sample data'):'')+
  actBtn('erase','Erase everything','danger')+'</div><p class="muted small">Erase deletes all data from this phone. Make a backup first.</p></section>';}
function moreHelp(){
 return secTitle('Help')+'<section class="card">'+
  '<details><summary>Monthly 10-minute routine</summary><ol class="notes small"><li>Open the app. Prices update by themselves.</li><li>Update the bank balance and anything else that changed.</li><li>Pay what is due, then tap Mark paid in Dues.</li><li>Save this month\u2019s total in Trend.</li><li>Make a backup in More.</li></ol></details>'+
  '<details><summary>Where to find each number</summary><ul class="notes small"><li>Funds and shares: the CAS statement from CAMS, KFintech, NSDL or CDSL.</li><li>PPF, SSY, NSC: the passbook or the bank or post office app.</li><li>EPF: the EPFO passbook or the UMANG app.</li><li>LIC: the surrender value from the LIC app or branch.</li><li>SGB: grams from your bank, demat or RBI Retail Direct statement.</li></ul></details>'+
  '<details><summary>How values are worked out</summary><ul class="notes small"><li>Funds and ETFs: units times the latest NAV.</li><li>Shares: units times the price you typed.</li><li>PPF, SSY, EPF, FD: your balance plus interest since the date you entered.</li><li>SGB: grams times the gold rate without GST, close to the IBJA rate.</li><li>LIC: the surrender value you typed.</li></ul></details>'+
  '<details><summary>About the advice cards</summary><p class="small">They are simple fixed rules: emergency fund first, then your target split, plus due dates. They don\u2019t predict markets. For personal advice, use a SEBI registered investment adviser (RIA) who charges a fee, and avoid tip groups.</p></details>'+
  '</section><p class="muted small">My Money '+APP_VERSION+'. Works offline. No account, no ads, no tracking.</p>';}
function viewMore(){return moreSettings()+morePrices()+moreBackup()+moreSecurity()+moreData()+moreHelp();}
function showSheet(html){const s=$('#sheet');s.innerHTML='<div class="sheet-back" data-act="sheet-back"></div><div class="sheet-panel" role="dialog" aria-modal="true">'+html+'</div>';s.hidden=false;document.body.classList.add('noscroll');}
function hideSheet(){const s=$('#sheet');if(s){s.hidden=true;s.innerHTML='';}if(!ui.dialog)document.body.classList.remove('noscroll');}
function openSheet(sh){const first=!ui.sheet;ui.sheet=sh;renderSheet();if(first){try{history.pushState({mm:'sheet'},'');}catch(e){}}}
function closeSheet(){if(!ui.sheet)return;ui.sheet=null;hideSheet();if(history.state&&history.state.mm==='sheet'){try{history.back();}catch(e){}}}
function sheetHead(t){return '<div class="sheet-head"><h2>'+esc(t)+'</h2><button type="button" class="icon-btn" data-act="close-sheet" aria-label="Close">'+ICONS.close+'</button></div>';}
function sheetMsg(msg){const m=$('#sheet .sheet-msg');if(m)m.textContent=msg||'';}
function renderSheet(){
 const sh=ui.sheet;if(!sh)return;let h='';
 if(sh.kind==='pick')h=sheetHead('What do you want to add?')+'<div class="pick-list">'+TYPE_ORDER.map(k=>'<button type="button" class="pick" data-act="pick" data-arg="'+k+'"><span class="pick-label">'+esc(TYPES[k].label)+'</span><span class="small muted">'+esc(TYPES[k].hint)+'</span></button>').join('')+'</div>';
 else if(sh.kind==='form')h=formSheetHTML(sh);
 else if(sh.kind==='restore')h=sheetHead('Restore a backup')+'<form data-form="restore" novalidate><p class="small">This replaces everything in the app with what is in the backup.</p>'+
  '<label class="fld"><span>Backup file</span><input type="file" name="file" accept=".txt,text/plain"></label>'+pinInput('pin','PIN of that backup')+
  '<p class="sheet-msg" role="alert"></p><div class="form-btns"><button class="btn primary" type="submit">Restore</button></div></form>';
 else if(sh.kind==='pin')h=sheetHead('Change PIN')+'<form data-form="pin" novalidate>'+pinInput('old','Current PIN')+pinInput('pin','New PIN','new-password')+pinInput('pin2','Type the new PIN again','new-password')+
  '<p class="small muted">After changing, make a fresh backup. Old backups still open only with the old PIN.</p><p class="sheet-msg" role="alert"></p><div class="form-btns"><button class="btn primary" type="submit">Change PIN</button></div></form>';
 showSheet(h);}
function askConfirm(o){
 return new Promise(res=>{
  closeDialog(false);ui.dialog={res,typeWord:o.typeWord||''};
  const d=$('#dialog');
  d.innerHTML='<div class="dlg-back"></div><div class="dlg" role="alertdialog" aria-modal="true" aria-labelledby="dlg-t"><h2 id="dlg-t">'+esc(o.title)+'</h2><p>'+esc(o.text)+'</p>'+
   (o.typeWord?'<label class="fld"><span>Type '+esc(o.typeWord)+' to confirm</span><input name="dlg-word" autocomplete="off" autocapitalize="characters" spellcheck="false"></label><p class="dlg-msg" role="alert"></p>':'')+
   '<div class="dlg-btns"><button type="button" class="btn" data-act="dlg-no">'+esc(o.cancel||'Cancel')+'</button><button type="button" class="btn '+(o.danger?'danger':'primary')+'" data-act="dlg-yes">'+esc(o.ok||'OK')+'</button></div></div>';
  d.hidden=false;document.body.classList.add('noscroll');
  setTimeout(()=>{const f=d.querySelector(o.typeWord?'input':'[data-act=dlg-no]');if(f)f.focus();},30);});}
function closeDialog(val){const dl=ui.dialog;ui.dialog=null;const d=$('#dialog');if(d){d.hidden=true;d.innerHTML='';}if(!ui.sheet)document.body.classList.remove('noscroll');if(dl)dl.res(val);}
function dialogYes(){
 const dl=ui.dialog;if(!dl)return;
 if(dl.typeWord){const i=$('#dialog input');if(!i||i.value.trim().toUpperCase()!==dl.typeWord){const m=$('#dialog .dlg-msg');if(m)m.textContent='Type '+dl.typeWord+' exactly.';return;}}
 closeDialog(true);}
function oldNavHTML(iso){return iso&&ageDays(iso)>30?'<div class="warn-text small">Last price is from '+esc(fmtDate(iso))+'. This fund may be closed or merged. Check the exact name in your CAS and pick again if needed.</div>':'';}
function draftFrom(h,type){
 const d={name:'',bucket:'safe',balance:'',asOf:todayISO(),rate:'',surrender:'',sumAssured:'',units:'',price:'',priceDate:'',grams:'',buyPrice:'',invested:'',issueDate:'',maturity:'',dueAmount:'',dueDate:'',repeat:'0',note:'',code:'',fundName:'',manualPrice:false};
 const t=TYPES[type];if(t.rate>0)d.rate=String(t.rate);
 if(!h)return d;
 Object.keys(d).forEach(k=>{if(h[k]!=null&&k!=='manualPrice')d[k]=String(h[k]);});
 d.manualPrice=!!h.manualPrice;d.repeat=String(h.repeat||0);if(h.code)d.fundName=h.name;
 return d;}
function fld(name,label,val,o){o=o||{};
 return '<label class="fld"><span>'+esc(label)+'</span><input name="'+name+'" type="'+(o.type||'text')+'"'+(o.im?' inputmode="'+o.im+'"':'')+' autocomplete="off" value="'+esc(val)+'"'+(o.ph?' placeholder="'+esc(o.ph)+'"':'')+'>'+(o.help?'<small>'+esc(o.help)+'</small>':'')+'</label>';}
const nf=(n,l,v,help)=>fld(n,l,v,{im:'decimal',help});
const df=(n,l,v,help)=>fld(n,l,v,{type:'date',help});
function resultsHTML(sh){
 if(sh.searching)return '<p class="muted small">Searching\u2026</p>';
 if(sh.searchMsg)return '<p class="small warn-text">'+esc(sh.searchMsg)+'</p>';
 return (sh.results||[]).map((r,i)=>'<button type="button" class="result" data-act="fund-pick" data-i="'+i+'">'+esc(r.name)+' <span class="muted small">'+esc(r.code)+'</span></button>').join('');}
function formSheetHTML(sh){
 const t=TYPES[sh.type],k=t.kind,d=sh.draft,R=RUPEE;
 let h=sheetHead((sh.id?'Edit ':'Add ')+t.label)+'<form data-form="holding" novalidate><p class="small muted">'+esc(t.hint)+'</p>';
 if(k==='fund'){
  if(d.code)h+='<div class="fund-picked"><div class="fund-name">'+esc(d.fundName||d.name)+'<div class="muted small">Code '+esc(d.code)+(d.price&&!d.manualPrice?' \u00B7 NAV '+esc(d.price)+(d.priceDate?' on '+esc(fmtDate(d.priceDate)):''):'')+'</div>'+(d.manualPrice?'':oldNavHTML(d.priceDate))+'</div><button type="button" class="btn small" data-act="fund-change">Change</button></div>';
  else h+='<div class="fld"><span>Find your fund</span><div class="row-input"><input name="q" autocomplete="off" enterkeyhint="search" placeholder="for example nifty 50 index direct" value="'+esc(sh.q||'')+'"><button type="button" class="btn" data-act="fund-search">Search</button></div>'+
   '<small>Type part of the name. Pick the exact plan from your statement (Direct or Regular, Growth or IDCW).</small></div><div class="results">'+resultsHTML(sh)+'</div>';}
 h+=fld('name',k==='fund'?'Name in the app':'Name',d.name,{ph:t.label});
 if(sh.type==='other')h+='<label class="fld"><span>Group</span><select name="bucket">'+optList(BUCKET_ORDER.map(b=>[b,BUCKETS[b].long]),d.bucket)+'</select></label>';
 if(k==='balance')h+=nf('balance','Balance ('+R+')',d.balance)+df('asOf','Balance as of',d.asOf,'The date of that balance.')+nf('rate','Interest rate (% a year)',d.rate,'Leave empty if none. The app adds interest from the date above.')+
  nf('invested','Total money you put in ('+R+', optional)',d.invested,'Used to show your gain.')+df('maturity','Maturity date (optional)',d.maturity);
 else if(k==='policy')h+=nf('surrender','Surrender value today ('+R+')',d.surrender,'Ask LIC or check the LIC app.')+df('asOf','Surrender value as of',d.asOf)+
  nf('invested','Premiums paid so far ('+R+')',d.invested)+nf('sumAssured','Sum assured ('+R+', optional)',d.sumAssured)+df('maturity','Maturity date',d.maturity);
 else if(k==='fund'){h+=nf('units','Units you hold',d.units,'From your CAS or the fund app.')+nf('invested','Total money you put in ('+R+', optional)',d.invested,'Used to show your gain.')+
  '<label class="check"><input type="checkbox" data-change="manualPrice"'+(d.manualPrice?' checked':'')+'><span>I\u2019ll type the price myself</span></label>';
  if(d.manualPrice)h+=nf('price','Price per unit ('+R+')',d.price)+df('priceDate','Price date',d.priceDate||todayISO());}
 else if(k==='units')h+=nf('units','Number of shares',d.units)+nf('price','Price today ('+R+')',d.price,'From your broker app.')+df('priceDate','Price date',d.priceDate||todayISO())+nf('buyPrice','Your buying price per share ('+R+', optional)',d.buyPrice);
 else if(k==='gold')h+=nf('grams','Grams',d.grams,'1 SGB unit is 1 gram.')+nf('buyPrice','Issue price per gram ('+R+', optional)',d.buyPrice)+df('issueDate','Issue date',d.issueDate,'Used for early exit reminders.')+
  df('maturity','Maturity date',d.maturity,'8 years after issue. Leave empty and the app fills it in.');
 h+='<h3 class="sub-title">Payment reminder (optional)</h3>'+nf('dueAmount','Amount ('+R+')',d.dueAmount)+df('dueDate','Next due date',d.dueDate)+
  '<label class="fld"><span>Repeats</span><select name="repeat">'+optList(REPEATS.map(r=>[String(r[0]),r[1]]),d.repeat)+'</select></label>'+fld('note','Note (optional)',d.note);
 return h+'<p class="sheet-msg" role="alert"></p><div class="form-btns">'+(sh.id?'<button type="button" class="btn danger" data-act="del-holding">Delete</button>':'')+'<button class="btn primary" type="submit">'+(sh.id?'Save':'Add')+'</button></div></form>';}
const FL={balance:'balance',rate:'interest rate',invested:'money put in',surrender:'surrender value',sumAssured:'sum assured',units:'units',price:'price',grams:'grams',buyPrice:'buying price',dueAmount:'reminder amount'};
function bad(msg){return new Error(msg);}
function readDraft(form){
 const sh=ui.sheet;if(!sh||sh.kind!=='form'||!form)return;
 $$('input[name],select[name]',form).forEach(i=>{if(i.name==='q')sh.q=i.value;else if(i.type!=='checkbox'&&i.name in sh.draft)sh.draft[i.name]=i.value;});}
function buildHolding(sh){
 const t=TYPES[sh.type],k=t.kind,d=sh.draft,o={type:sh.type,id:sh.id||uid()};
 const has=f=>String(d[f]==null?'':d[f]).trim()!=='';
 const opt=f=>{if(!has(f))return undefined;const v=num(d[f]);if(!(v>=0))throw bad('Check the '+FL[f]+'.');return v;};
 const req=(f,zeroOk)=>{if(!has(f))throw bad('Enter the '+FL[f]+'.');const v=opt(f);if(!(zeroOk?v>=0:v>0))throw bad('Check the '+FL[f]+'.');return v;};
 const dt=f=>parseISO(d[f])?d[f]:undefined;
 o.name=(d.name||'').trim()||(k==='fund'&&d.fundName)||t.label;
 if(sh.type==='other')o.bucket=BUCKETS[d.bucket]?d.bucket:'safe';
 if(k==='balance'){o.balance=req('balance',true);o.asOf=dt('asOf')||todayISO();o.rate=opt('rate')||0;if(o.rate>30)throw bad('The interest rate looks too high.');o.invested=opt('invested');o.maturity=dt('maturity');}
 else if(k==='policy'){o.surrender=req('surrender',true);o.asOf=dt('asOf')||todayISO();o.invested=opt('invested');o.sumAssured=opt('sumAssured');o.maturity=dt('maturity');}
 else if(k==='fund'){
  if(!d.code&&!d.manualPrice)throw bad('Search and pick your fund, or tick \u201CI\u2019ll type the price myself\u201D.');
  o.units=req('units');o.invested=opt('invested');o.code=d.code||undefined;o.manualPrice=!!d.manualPrice;
  if(d.manualPrice){o.price=req('price');o.priceDate=dt('priceDate')||todayISO();o.priceAt=Date.now();}
  else{const p=num(d.price);o.price=p>0?p:undefined;o.priceDate=dt('priceDate');o.priceAt=sh.priceAt||0;}}
 else if(k==='units'){o.units=req('units');o.price=req('price');o.priceDate=dt('priceDate')||todayISO();o.priceAt=Date.now();o.buyPrice=opt('buyPrice');}
 else if(k==='gold'){o.grams=req('grams');o.buyPrice=opt('buyPrice');o.issueDate=dt('issueDate');o.maturity=dt('maturity')||(o.issueDate?addMonths(o.issueDate,96):undefined);}
 const da=opt('dueAmount'),dd=dt('dueDate');
 if(da>0&&!dd)throw bad('Add the next due date for the reminder, or clear the amount.');
 if(dd){o.dueDate=dd;if(da>0)o.dueAmount=da;o.repeat=+d.repeat||0;}
 o.note=(d.note||'').trim();
 return normHolding(o);}
async function saveHoldingForm(form){
 const sh=ui.sheet;if(!sh||sh.kind!=='form')return;
 readDraft(form);sheetMsg('');
 let h;try{h=buildHolding(sh);}catch(e){sheetMsg(e.message);return;}
 if(!sh.id&&state.sample){
  const ok=await askConfirm({title:'Remove the sample first?',text:'Sample data is loaded. It will be removed before your own item is added.',ok:'Remove sample and add'});
  if(!ok||!state||ui.sheet!==sh)return;clearSample();}
 if(sh.id){const i=state.holdings.findIndex(x=>x.id===sh.id);if(i<0){closeSheet();return;}h.sample=state.holdings[i].sample;state.holdings[i]=h;}
 else state.holdings.push(h);
 const k=typeOf(h).kind,needPrice=(k==='fund'&&h.code&&!h.manualPrice&&!(h.price>0))||(k==='gold'&&!(state.prices.goldRate>0));
 save();closeSheet();ui.tab='holdings';renderView(true);toast(sh.id?'Saved.':'Added.');
 if(needPrice)refreshPrices(false);}
async function deleteHolding(){
 const sh=ui.sheet;if(!sh||!sh.id)return;const h=state.holdings.find(x=>x.id===sh.id);if(!h)return;
 const ok=await askConfirm({title:'Delete '+h.name+'?',text:'This removes it from the app only. Your real investment is not affected.',ok:'Delete',danger:true});
 if(!ok||!state)return;state.holdings=state.holdings.filter(x=>x.id!==sh.id);save();closeSheet();renderView(true);toast('Deleted.');}
function updResults(){const r=$('#sheet .results');if(r&&ui.sheet)r.innerHTML=resultsHTML(ui.sheet);}
async function doFundSearch(){
 const sh=ui.sheet;if(!sh||sh.kind!=='form')return;
 const qi=$('#sheet input[name=q]');const q=(qi?qi.value:sh.q||'').trim();sh.q=q;
 if(q.length<3){sh.searchMsg='Type at least 3 letters.';updResults();return;}
 sh.searching=true;sh.searchMsg='';updResults();
 try{const r=await searchFunds(q);if(ui.sheet!==sh)return;sh.results=r;sh.searchMsg=r.length?'':'No funds found. Try fewer words.';}
 catch(e){if(ui.sheet!==sh)return;sh.results=[];sh.searchMsg='Could not search. Check the internet and try again.';}
 sh.searching=false;updResults();}
async function pickFund(i){
 const sh=ui.sheet;if(!sh||!sh.results||!sh.results[i])return;const f=sh.results[i];
 readDraft($('#sheet form'));const nm=String(f.name).replace(/\s+/g,' ').trim();
 Object.assign(sh.draft,{code:f.code,fundName:nm,price:'',priceDate:''});if(!sh.draft.name.trim())sh.draft.name=nm;
 sh.priceAt=0;sh.results=[];renderSheet();
 try{const n=await fetchNav(f.code);if(ui.sheet!==sh||sh.draft.code!==f.code)return;
  sh.draft.price=String(n.nav);sh.draft.priceDate=n.date;sh.priceAt=Date.now();
  const m=$('#sheet .fund-picked .muted');if(m){m.textContent='Code '+f.code+' \u00B7 NAV '+n.nav+' on '+fmtDate(n.date);m.insertAdjacentHTML('afterend',oldNavHTML(n.date));}}
 catch(e){if(ui.sheet===sh)sheetMsg('Could not get the price now. It will update later.');}}
function newFormSheet(type){return {kind:'form',type,id:null,draft:draftFrom(null,type),priceAt:0,results:[],q:''};}
function setKbd(){
 ui.kbd=ui.kbd==='num'?'text':'num';try{localStorage.setItem(KBD_KEY,ui.kbd);}catch(e){}
 $$('input.pin').forEach(i=>i.setAttribute('inputmode',ui.kbd==='num'?'numeric':'text'));
 $$('[data-act=kbd]').forEach(b=>{b.textContent=ui.kbd==='num'?'Use letters (ABC)':'Use numbers (123)';});
 const i=$('input.pin');if(i)i.focus();}
async function delSnap(m){
 const ok=await askConfirm({title:'Delete '+fmtMonth(m)+'?',text:'This removes the saved total for that month.',ok:'Delete',danger:true});
 if(!ok||!state)return;state.snapshots=state.snapshots.filter(s=>s.month!==m);save();renderView(true);}
async function eraseConfirm(){
 const ok=await askConfirm({title:'Erase everything?',text:'All your data will be deleted from this phone. Only a backup can bring it back.',ok:'Erase',danger:true,typeWord:'ERASE'});
 if(!ok)return;await eraseAll();toast('Everything erased.');}
document.addEventListener('click',e=>{
 const el=e.target.closest('[data-act]');if(!el)return;
 const act=el.dataset.act,arg=el.dataset.arg;ui.lastActive=Date.now();
 if(act==='kbd')return setKbd();
 if(act==='gate'){ui.gate=arg;ui.gateMsg='';ui.gateOk=false;return render();}
 if(act==='setup-here'){ui.setupHere=true;return render();}
 if(!state)return;
 switch(act){
  case 'tab':setTab(arg);break;
  case 'refresh':refreshPrices(true);break;
  case 'lock':lock();break;
  case 'add':openSheet({kind:'pick'});break;
  case 'pick':if(TYPES[arg])openSheet(newFormSheet(arg));break;
  case 'edit':{const h=state.holdings.find(x=>x.id===arg);if(h)openSheet({kind:'form',type:h.type,id:h.id,draft:draftFrom(h,h.type),priceAt:h.priceAt||0,results:[],q:''});break;}
  case 'close-sheet':closeSheet();break;
  case 'sheet-back':if(ui.sheet&&ui.sheet.kind==='pick')closeSheet();break;
  case 'fund-search':doFundSearch();break;
  case 'fund-pick':pickFund(+el.dataset.i);break;
  case 'fund-change':{const sh=ui.sheet;if(sh&&sh.kind==='form'){readDraft($('#sheet form'));Object.assign(sh.draft,{code:'',fundName:''});if(!sh.draft.manualPrice){sh.draft.price='';sh.draft.priceDate='';}renderSheet();}break;}
  case 'del-holding':deleteHolding();break;
  case 'paid':markPaid(arg);break;
  case 'snapshot':saveSnapshot();renderView(true);toast('This month\u2019s total is saved.');break;
  case 'del-snap':delSnap(arg);break;
  case 'backup':doBackup();break;
  case 'restore':openSheet({kind:'restore'});break;
  case 'pin':openSheet({kind:'pin'});break;
  case 'sample':if(loadSample()){setTab('home');refreshPrices(false);}break;
  case 'clear-sample':clearSample();renderView(true);toast('Sample data removed.');break;
  case 'erase':eraseConfirm();break;
  case 'dlg-yes':dialogYes();break;
  case 'dlg-no':closeDialog(false);break;
 }});
function saveSettings(f){
 const s=state.settings,v=n=>f.elements[n].value,msg=m=>{const p=f.querySelector('.form-msg');if(p)p.textContent=m||'';};
 const me=num(v('monthlyExpense'));if(v('monthlyExpense').trim()!==''&&!(me>=0))return msg('Check the monthly spending.');
 const tg={};for(const b of BUCKET_ORDER){const r=v('t_'+b).trim(),x=r===''?0:num(r);if(!(x>=0&&x<=100))return msg('Each target must be between 0 and 100.');tg[b]=x;}
 const sum=BUCKET_ORDER.reduce((a,b)=>a+tg[b],0);if(Math.round(sum)!==100)return msg('Targets must add up to 100%. Now '+Math.round(sum)+'%.');
 s.monthlyExpense=me>0?me:0;s.emergencyMonths=+v('emergencyMonths')||6;s.targets=tg;s.lockMinutes=+v('lockMinutes');
 save();msg('');toast('Settings saved.');renderView(true);}
function saveGold(f){
 const r=num(f.elements.rate.value),p=f.querySelector('.form-msg');
 if(!(r>=1000&&r<=100000)){if(p)p.textContent='Enter the rate for 1 gram, for example 12500.';return;}
 Object.assign(state.prices,{goldRate:round2(r),goldShopRate:0,goldAt:Date.now(),goldManual:true});state.settings.goldLive=false;
 save();toast('Gold rate saved.');renderView(true);}
function busy(b,on){if(!b)return;if(on){b.dataset.label=b.textContent;b.textContent='Please wait\u2026';b.disabled=true;}else if(b.isConnected){b.textContent=b.dataset.label||b.textContent;b.disabled=false;}}
async function onSubmit(name,f){
 const val=n=>f.elements[n]?f.elements[n].value:'';
 switch(name){
  case 'setup':{
   const p=val('pin'),p2=val('pin2');
   if(p.length<6)return gateMsg('Use at least 6 characters.');
   if(p!==p2)return gateMsg('The two PINs don\u2019t match. Type them again.');
   if(!f.elements.ack.checked)return gateMsg('Tick the box to confirm you understand.');
   if(!storageOK()){ui.gate='nostorage';return render();}
   await createVault(p,null);ui.tab='home';render();toast('Your app is ready.');return;}
  case 'unlock':{
   if(!val('pin'))return gateMsg('Type your PIN.');
   try{await unlock(val('pin'));}catch(e){if(f.elements.pin)f.elements.pin.value='';gateMsg(errText(e));focusPin();return;}
   ui.tab='home';render();refreshPrices(false);return;}
  case 'forgot':{
   if(val('word').trim().toUpperCase()!=='ERASE')return gateMsg('Type ERASE exactly.');
   await eraseAll();gateMsg('Everything was erased. Set a new PIN, then restore your backup if you have one.',true);return;}
  case 'gate-restore':{
   try{await restoreAtGate(f.elements.file.files[0],val('pin'));}catch(e){gateMsg(errText(e));return;}
   ui.tab='home';render();toast('Backup restored.');refreshPrices(false);return;}
  case 'settings':if(state)saveSettings(f);return;
  case 'gold':if(state)saveGold(f);return;
  case 'holding':if(state)await saveHoldingForm(f);return;
  case 'restore':{
   if(!state)return;let ok;
   try{ok=await restoreUnlocked(f.elements.file.files[0],val('pin'));}catch(e){sheetMsg(errText(e));return;}
   if(ok){closeSheet();setTab('home');toast('Backup restored.');refreshPrices(false);}return;}
  case 'pin':{
   if(!state)return;const o=val('old'),p=val('pin'),p2=val('pin2');
   if(p.length<6)return sheetMsg('Use at least 6 characters for the new PIN.');
   if(p!==p2)return sheetMsg('The two new PINs don\u2019t match.');
   if(p===o)return sheetMsg('The new PIN is the same as the old one.');
   try{await changePin(o,p);}catch(e){sheetMsg(errText(e));return;}
   closeSheet();toast('PIN changed. Make a fresh backup now.',4000);renderView(true);return;}
 }}
let submitting=false;
document.addEventListener('submit',async e=>{
 const f=e.target;e.preventDefault();if(submitting||!f.dataset)return;ui.lastActive=Date.now();
 const b=f.querySelector('[type=submit]');submitting=true;busy(b,true);
 try{await onSubmit(f.dataset.form,f);}catch(err){console.error(err);toast(errText(err));}
 finally{submitting=false;busy(b,false);}});
document.addEventListener('input',e=>{
 const t=e.target;ui.lastActive=Date.now();if(!t||!t.name)return;
 if(/^t_/.test(t.name)&&t.form){const f=t.form,sum=BUCKET_ORDER.reduce((a,b)=>{const x=num(f.elements['t_'+b].value);return a+(x>0?x:0);},0);const w=f.querySelector('.target-wrap');if(w)w.innerHTML=targetSumHTML(sum);}
 const sh=ui.sheet;
 if(sh&&sh.kind==='form'&&t.closest('#sheet')){if(t.name==='q')sh.q=t.value;else if(t.type!=='checkbox'&&t.name in sh.draft)sh.draft[t.name]=t.value;}});
document.addEventListener('change',e=>{
 const t=e.target,c=t&&t.dataset&&t.dataset.change,sh=ui.sheet;
 if(c==='goldLive'&&state){state.settings.goldLive=t.checked;if(t.checked)state.prices.goldAt=0;save();renderView(true);if(t.checked)refreshPrices(false);}
 else if(c==='manualPrice'&&sh&&sh.kind==='form'){readDraft(t.form);sh.draft.manualPrice=t.checked;if(t.checked&&!sh.draft.priceDate)sh.draft.priceDate=todayISO();renderSheet();}
 else if(sh&&sh.kind==='form'&&t.name&&t.closest('#sheet')&&t.name in sh.draft)sh.draft[t.name]=t.value;});
document.addEventListener('keydown',e=>{
 const t=e.target;ui.lastActive=Date.now();
 if(e.key==='Enter'&&t&&t.name==='q'&&t.closest('#sheet')){e.preventDefault();doFundSearch();}
 else if(e.key==='Enter'&&t&&t.name==='dlg-word'){e.preventDefault();dialogYes();}
 else if(e.key==='Escape'){if(ui.dialog)closeDialog(false);else if(ui.sheet)closeSheet();}});
document.addEventListener('focusout',()=>{if(ui.viewDirty)setTimeout(()=>{if(ui.viewDirty)renderView();},0);});
const IS_LOCAL=/^(localhost|127\.0\.0\.1)$/.test(location.hostname);
['pointerdown','touchstart','wheel','scroll'].forEach(ev=>window.addEventListener(ev,()=>{ui.lastActive=Date.now();},{passive:true,capture:true}));
document.addEventListener('click',e=>{const t=e.target;if(t&&t.closest&&(t.closest('input[type=file]')||t.closest('[data-act=backup]')))ui.graceUntil=Date.now()+120000;},true);
setInterval(()=>{
 if(!state||document.hidden)return;
 const lm=Math.max(state.settings.lockMinutes,1)*60000;
 if(Date.now()-ui.lastActive>lm){lock();gateMsg('Locked because the app was not used for a while.',true);}},15000);
document.addEventListener('visibilitychange',()=>{
 if(document.hidden){ui.hiddenAt=Date.now();if(state)document.body.classList.add('veil');return;}
 if(state&&ui.hiddenAt){
  const lm=Math.max(state.settings.lockMinutes*60000,ui.graceUntil>ui.hiddenAt?120000:0);
  if(Date.now()-ui.hiddenAt>=lm){ui.hiddenAt=0;lock();return;}}
 ui.hiddenAt=0;ui.lastActive=Date.now();document.body.classList.remove('veil');});
window.addEventListener('pagehide',()=>{if(state&&state.settings.lockMinutes===0&&!(ui.graceUntil>Date.now()))lock();});
window.addEventListener('popstate',()=>{if(ui.dialog)closeDialog(false);if(ui.sheet){ui.sheet=null;hideSheet();}});
window.addEventListener('online',()=>{if(state)refreshPrices(false);});
if('serviceWorker' in navigator&&(location.protocol==='https:'||IS_LOCAL)){try{navigator.serviceWorker.register('sw.js').catch(()=>{});}catch(e){}}
if(IS_LOCAL)window.__mm={valueOf,totals,checks,addMonths,buildHolding,state:()=>state};
try{const k=localStorage.getItem(KBD_KEY);if(k==='text'||k==='num')ui.kbd=k;}catch(e){}
(function boot(){
 const st=readVault().status;
 ui.gate=st==='ok'?'lock':st==='damaged'?'damaged':st==='none'?(storageOK()?'setup':'nostorage'):'nostorage';
 render();})();
})();
