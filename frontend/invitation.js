(function(){
'use strict';
const $=s=>document.querySelector(s), $$=(s,r)=>[...(r||document).querySelectorAll(s)];
const page=$('#top');
const calm=matchMedia('(prefers-reduced-motion: reduce)').matches;

// The guest list service may be asleep if nobody has visited for a while. Knock now, so it is awake
// by the time the guest reaches the PIN box. This asks for nothing and learns nothing.
fetch('/api/health').catch(()=>{});

/* ---------- the envelope ---------- */
// It greets guests first. When it opens, its card lands exactly on the cover of the page underneath.
// The times match the animations in invitation.css (.is-opening).
const intro=$('#intro'), seal=$('#seal');
// Someone sent straight to a part of the page (…/#reply) goes there, as does a browser too old to draw the envelope.
const skip=(location.hash.length>1&&document.getElementById(location.hash.slice(1)))||!CSS.supports('width','1cqh');
function reveal(){page.inert=false;page.classList.remove('lv-locked');page.classList.add('lv-ready')}
function finish(){const held=document.activeElement===seal||document.activeElement===document.body;intro.remove();if(held)page.focus({preventScroll:true})}
if(skip){intro.remove();reveal();if(location.hash!=='#top')document.getElementById(location.hash.slice(1))?.scrollIntoView()}
else{
  history.scrollRestoration='manual';        // a reload starts at the envelope again, so the page beneath must be at its top
  page.inert=true;
  seal.addEventListener('click',()=>{seal.disabled=true;intro.classList.add('is-opening');
    setTimeout(reveal,calm?60:2650);setTimeout(finish,calm?450:3350)},{once:true});
}

/* ---------- headings ---------- */
// each word sits in its own mask, so it can rise out of it as the heading scrolls in
$$('.rv-h').forEach(h=>{const words=h.textContent.trim().split(/\s+/);h.textContent='';
  words.forEach((word,i)=>{const mask=document.createElement('span'),inner=document.createElement('span');
    mask.className='w w'+Math.min(i,6);inner.textContent=word;mask.append(inner);h.append(i?' ':'',mask)})});

/* ---------- countdown: to the date and time written in data-date ---------- */
const goal=Date.parse($('#count').dataset.date), two=n=>String(Math.floor(n)).padStart(2,'0');
function tick(){const s=Math.max(0,goal-Date.now())/1000;
  $('#cd').textContent=Math.floor(s/86400);$('#ch').textContent=two(s%86400/3600);$('#cm').textContent=two(s%3600/60);$('#cs').textContent=two(s%60)}
tick();setInterval(tick,1000);

/* ---------- gallery: tap a photo to see it large ---------- */
const light=$('#light');
$$('#photos .lv-ph').forEach(photo=>photo.addEventListener('click',()=>{
  const big=document.createElement('div');big.className=photo.className.replace('rv-photo','');big.innerHTML=photo.innerHTML;
  light.querySelector('.lv-ph')?.remove();light.prepend(big);light.showModal()}));
light.addEventListener('click',()=>light.close());

/* ---------- the PIN box ---------- */
// The guest list is private and lives on the server. This page can ask it only two things:
// "open invitation", with the six digits a guest typed, and "send reply", for that same family.
// The PIN is checked there, and so is the limit on wrong tries, so reloading the page does not reset it.
const rsvp=$('#rsvp'), askBox=$('#ask'), inv=$('#inv'), nm=$('#nm'), msg=$('#msg'), openBtn=$('#open');
let busy=false, opened=false, contact=null;
function remember(pin){try{if(pin)localStorage.setItem('lv-pin',pin);else localStorage.removeItem('lv-pin')}catch(e){}}
function recall(){try{return localStorage.getItem('lv-pin')}catch(e){return null}}
function ask(what,body){
  return fetch('/api/invitation/'+what,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
    .then(r=>r.json())
    .then(d=>{if(d&&d.contact)contact=d.contact;return d&&d.status?d:{status:'error'}})
    .catch(()=>({status:'error'}))}
// who a guest is told to message: the contact person the couple chose
function helper(){return contact&&contact.name?'message '+contact.name+(contact.number?' on '+contact.number:''):'message the couple’s contact person'}
function say(status){
  if(status==='no_match')return 'That PIN does not match an invitation. Check the message we sent you, or '+helper()+'.';
  if(status==='wait')return 'Too many tries. Please wait a minute, or '+helper()+'.';
  if(status==='locked')return 'This PIN is paused after too many wrong tries. Please '+helper()+' to open it again.';
  return 'We could not reach the invitation just now. Please check your connection and try again.'}
// a line under a form: plain while something is happening, in the accent colour when it needs the guest's attention
function tell(line,text,bad){line.textContent=text||'';line.classList.toggle('bad',!!bad)}
function closeCard(text){rsvp.classList.remove('is-open','is-coming');inv.hidden=true;askBox.hidden=false;opened=false;remember(null);nm.value='';tell(msg,text,true)}

function el(tag,cls,text){const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e}
function listNames(a){return a.length<2?a.join(''):a.slice(0,-1).join(', ')+' and '+a[a.length-1]}

// g is one family's card, as the server sent it: first names, seats, personal line, their reply if any, and whether replies are open
function showFamily(g,pin){
  const dear=$('#dear'), seats=$('#seats'), joy=$('#joy'), note=$('#note'), q=$('#q'), box=$('#replies'), thanks=$('#thanks'), notice=$('#notice'), closed=$('#closed'), change=$('#change');
  const first=g.firstNames, last=first[first.length-1], one=g.seats===1;
  dear.textContent='Dear ';
  if(first.length>1)dear.append(first.slice(0,-1).join(', '),el('span','amp','&'),last,',');else dear.append(last||'',',');
  seats.textContent='We have reserved ';
  seats.append(el('b','',g.seats+(one?' seat':' seats')),one?' for you.':' for your family.');

  // every step starts from a clean card; "full" also shows the greeting and the personal line
  function step(full,question){joy.hidden=!full;note.textContent=full?g.note||'':'';q.textContent=question;box.textContent='';box.className='';
    thanks.textContent='';tell(notice,'');closed.textContent='';change.hidden=true;rsvp.classList.remove('is-coming')}

  // the reply: first how many will attend, then the full name of each guest attending
  function stepCount(){if(!g.repliesOpen){showReply();return}
    step(true,one?'Will you attend?':'How many of you will attend?');box.className='lv-choices';
    for(let k=g.seats;k>=0;k--){const b=el('button','lv-choice',one?(k?'Yes':'No'):(k?String(k):'None'));b.type='button';
      b.setAttribute('aria-pressed',String(!!g.reply&&g.reply.count===k));
      b.addEventListener('click',()=>k?stepNames(k):send(0,[]));box.append(b)}}
  function stepNames(n){const before=g.reply&&g.reply.count===n?g.reply.names:[];
    step(false,n===1?'Full name of the guest attending':'Full names of the '+n+' guests attending');box.className='lv-names';change.hidden=false;
    const fields=[];
    for(let i=0;i<n;i++){const row=el('div'),label=el('label','',n===1?'Your full name':'Guest '+(i+1)),field=el('input','lv-field');
      field.id=label.htmlFor='guest-'+(i+1);field.type='text';field.maxLength=80;field.autocomplete=i===0?'name':'off';field.placeholder='First and last name';field.value=before[i]||'';
      field.addEventListener('keydown',e=>{if(e.key==='Enter')submit()});fields.push(field);row.append(label,field);box.append(row)}
    const go=el('button','lv-btn lv-btn-f','Send reply');go.type='button';go.addEventListener('click',submit);box.append(go);
    function submit(){const names=fields.map(f=>f.value.replace(/\s+/g,' ').trim()),short=names.findIndex(x=>x.split(' ').length<2);
      if(short>-1){tell(notice,n===1?'Please enter your first and last name.':'Please enter a first and last name for each guest.',true);fields[short].focus();return}
      send(n,names)}
    fields[0].focus({preventScroll:true})}

  // the reply is saved on the couple's guest list; the answer says what was saved, or why it was refused
  function send(n,names){if(busy)return;busy=true;tell(notice,'Sending your reply…');
    const controls=$$('button,input',box);controls.forEach(c=>{c.disabled=true});
    ask('reply',{pin:pin,count:n,names:names}).then(r=>{busy=false;
      if(r.status==='no_match'){closeCard(say('no_match'));return}
      if(r.status==='ok'||r.status==='closed'){showFamily(r.card,pin);inv.focus({preventScroll:true});return}
      if(r.status==='too_many'&&r.card){showFamily(r.card,pin);tell(notice,'The seats reserved for your family have changed. Please answer again.',true);return}
      controls.forEach(c=>{c.disabled=false});
      tell(notice,r.status==='name_missing'?'Please enter a first and last name for each guest.':say(r.status),true)})}

  // what they answered; once replies are closed it can no longer be changed here
  function showReply(){const r=g.reply,coming=!!r&&r.count>0;
    step(true,coming?(r.count===1?'1 guest attending':r.count+' guests attending'):'');
    if(coming)box.append(el('p','lv-who',listNames(r.names)));
    thanks.textContent=!r?'':(coming?'Thank you. We cannot wait to see you.':'Thank you for telling us. We will miss you.');
    closed.textContent=g.repliesOpen?'':'Replies are now closed. To '+(r?'change yours':'reply')+', please '+helper()+'.';
    change.hidden=!g.repliesOpen;rsvp.classList.toggle('is-coming',coming)}

  change.onclick=stepCount;
  if(g.reply||!g.repliesOpen)showReply();else stepCount();
  askBox.hidden=true;inv.hidden=false;rsvp.classList.add('is-open');opened=true;
}

function tryOpen(){const v=nm.value.replace(/\D/g,'');
  if(busy)return;
  if(!v){tell(msg,'Enter the 6-digit PIN we sent you.',true);nm.focus();return}
  if(v.length!==6){tell(msg,'Your PIN has 6 digits. Please check the message we sent you.',true);return}
  busy=true;openBtn.disabled=true;tell(msg,'Opening your invitation…');
  ask('open',{pin:v}).then(r=>{busy=false;openBtn.disabled=false;
    if(r.status==='ok'){tell(msg,'');remember(v);showFamily(r.card,v);inv.focus({preventScroll:true});return}
    tell(msg,say(r.status),true)})}
openBtn.addEventListener('click',tryOpen);
nm.addEventListener('keydown',e=>{if(e.key==='Enter')tryOpen()});
// shown the way it was sent: three digits, a space, three digits
nm.addEventListener('input',()=>{tell(msg,'');
  const atEnd=nm.selectionStart===nm.value.length,d=nm.value.replace(/\D/g,'').slice(0,6);
  if(atEnd)nm.value=d.length>3?d.slice(0,3)+' '+d.slice(3):d});
$('#again').addEventListener('click',()=>{closeCard('');nm.focus({preventScroll:true})});
// the device remembers which card it opened, so a returning guest does not retype the PIN
const kept=recall();
if(kept&&/^\d{6}$/.test(kept))ask('open',{pin:kept}).then(r=>{if(r.status==='ok'){if(!opened)showFamily(r.card,kept)}else if(r.status==='no_match')remember(null)});

/* ---------- music: tap the blossom ---------- */
// Placeholder music made by the browser itself, so no audio file is needed:
// Pachelbel's Canon in D (public domain) as a soft music box. The finished site plays the couple's own song.
const mbtn=$('#music'), mlabel=$('.lv-music-label'), SPB=60/58;
let AC=null,mOut=null,musicOn=false,nextT=0,stepN=0,mTimer=null;
const CH=[[38,57,62,66],[33,52,57,61],[35,54,59,62],[30,49,54,57],[31,50,55,59],[26,45,50,54],[31,50,55,59],[33,52,57,61]];   // D A Bm F#m G D G A
const MEL=[78,76,74,73,71,69,71,73],MEL2=[74,73,71,69,67,66,67,69];
function hz(m){return 440*Math.pow(2,(m-69)/12)}
function pluck(m,at,len,vol){const o=AC.createOscillator(),o2=AC.createOscillator(),g=AC.createGain(),g2=AC.createGain();
  o.type='triangle';o.frequency.value=hz(m);o2.type='sine';o2.frequency.value=hz(m)*2;g2.gain.value=.22;
  g.gain.setValueAtTime(0.0001,at);g.gain.exponentialRampToValueAtTime(vol,at+0.012);g.gain.exponentialRampToValueAtTime(0.0001,at+len);
  o.connect(g);o2.connect(g2);g2.connect(g);g.connect(mOut);o.start(at);o2.start(at);o.stop(at+len+.05);o2.stop(at+len+.05)}
function schedule(){while(nextT<AC.currentTime+0.5){const ci=Math.floor(stepN/4)%8,c=CH[ci],k=stepN%4,cyc=Math.floor(stepN/32)%4;
  if(k===0){pluck(c[0]+12,nextT,SPB*2.4,.2);pluck(c[0]+24,nextT,SPB*2.2,.07)}      // bass
  pluck(c[[1,2,3,2][k]]+12,nextT,SPB*1.6,.1);                                     // broken chord
  if(k===0&&cyc>=1)pluck(MEL[ci],nextT,SPB*2.6,.17);                              // the tune
  if(k===0&&cyc>=2)pluck(MEL2[ci],nextT,SPB*2.6,.1);                              // a third below
  if(k===2&&cyc===3)pluck(MEL[ci]+12,nextT,SPB*1.8,.05);                          // an echo above
  nextT+=SPB/2;stepN++}}
function musicStart(){try{
  if(!AC){const A=window.AudioContext||window.webkitAudioContext;if(!A)return false;AC=new A();
    mOut=AC.createGain();const lp=AC.createBiquadFilter();lp.type='lowpass';lp.frequency.value=3200;
    const dl=AC.createDelay(1),fb=AC.createGain(),wet=AC.createGain();dl.delayTime.value=SPB*0.75;fb.gain.value=.3;wet.gain.value=.28;
    mOut.connect(lp);lp.connect(AC.destination);lp.connect(dl);dl.connect(fb);fb.connect(dl);dl.connect(wet);wet.connect(AC.destination)}
  AC.resume();const n=AC.currentTime;mOut.gain.cancelScheduledValues(n);mOut.gain.setValueAtTime(0.0001,n);mOut.gain.exponentialRampToValueAtTime(.9,n+1.6);
  nextT=n+0.12;stepN=0;schedule();clearInterval(mTimer);mTimer=setInterval(schedule,120);return true}catch(e){return false}}
function musicStop(){clearInterval(mTimer);const n=AC.currentTime;mOut.gain.cancelScheduledValues(n);mOut.gain.setValueAtTime(Math.max(0.0001,mOut.gain.value),n);
  mOut.gain.exponentialRampToValueAtTime(0.0001,n+.7);setTimeout(()=>{if(!musicOn)AC.suspend()},900)}
function musicSays(text){mlabel.textContent=mbtn.title=text}
mbtn.addEventListener('click',()=>{
  if(!musicOn&&!musicStart()){musicSays('No music here');mbtn.disabled=true;return}       // this browser cannot play it
  musicOn=!musicOn;if(!musicOn)musicStop();
  mbtn.classList.toggle('on',musicOn);mbtn.classList.toggle('off',!musicOn);              // "off" closes the blossom again
  mbtn.setAttribute('aria-pressed',String(musicOn));musicSays(musicOn?'Stop music':'Play music')});
document.addEventListener('visibilitychange',()=>{if(!AC||!musicOn)return;if(document.hidden)AC.suspend();else AC.resume()});
})();
