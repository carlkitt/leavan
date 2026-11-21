(function(){
'use strict';
var $=function(s,r){return (r||document).querySelector(s)}, $$=function(s,r){return [].slice.call((r||document).querySelectorAll(s))};
var stage=$('#stage'), track=$('#track'), spacer=$('#spacer'), panels=$$('.panel'), N=panels.length;
var plain=window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches;

// The guest list service may be asleep if nobody has visited for a while. Knock now, so it is awake
// by the time the guest reaches the PIN box. This asks for nothing and learns nothing.
try{fetch('/api/health').catch(function(){})}catch(e){}

/* ---------- content that works in both versions ---------- */
// letters of the names arrive one after another (the single load moment)
$$('h1.names span').forEach(function(s,i){s.style.animationDelay=(s.className==='amp'?1.0:0.25+i*0.1)+'s'});

// good to know cards
$$('.gk button').forEach(function(b){b.addEventListener('click',function(){b.setAttribute('aria-expanded',b.getAttribute('aria-expanded')==='true'?'false':'true')})});

// gallery lightbox
var light=$('#light');
$$('#gal .g').forEach(function(g){g.addEventListener('click',function(){light.firstElementChild.className=g.className.replace('g ','').replace(' fl','');light.classList.add('on')})});
light.addEventListener('click',function(){light.classList.remove('on')});

// countdown: to the wedding once its date is written on the countdown panel (data-date), until then to a sample date
var when=Date.parse($('#count').getAttribute('data-date')||''), goal=isNaN(when)?Date.now()+120*864e5+5*36e5:when;
if(!isNaN(when)&&$('#cnote'))$('#cnote').hidden=true;
function tick(){var s=Math.max(0,goal-Date.now())/1000;$('#cd').textContent=Math.floor(s/86400);$('#ch').textContent=('0'+Math.floor(s%86400/3600)).slice(-2);$('#cm').textContent=('0'+Math.floor(s%3600/60)).slice(-2)}
tick();setInterval(tick,20000);

/* ---------- the PIN box ---------- */
// The guest list is private and lives on the server. This page can ask it only two things:
// "open invitation", with the six digits a guest typed, and "send reply", for that same family.
// The PIN is checked there, and so is the limit on wrong tries, so reloading the page does not reset it.
var nm=$('#nm'), msg=$('#msg'), openBtn=$('#open'), family=null, opened=false, busy=false, contact=null;
function remember(pin){try{if(pin)localStorage.setItem('lv-pin',pin);else localStorage.removeItem('lv-pin')}catch(e){}}
function recall(){try{return localStorage.getItem('lv-pin')}catch(e){return null}}
function ask(what,body){
  return fetch('/api/invitation/'+what,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
    .then(function(r){return r.json()})
    .then(function(d){if(d&&d.contact)contact=d.contact;return d&&d.status?d:{status:'error'}})
    .catch(function(){return {status:'error'}})}
// who a guest is told to message: the contact person the couple chose
function helper(){return contact&&contact.name?'message '+contact.name+(contact.number?' on '+contact.number:''):'message the couple’s contact person'}
function say(status){
  if(status==='no_match')return 'That PIN does not match an invitation. Check the message we sent you, or '+helper()+'.';
  if(status==='wait')return 'Too many tries. Please wait a minute, or '+helper()+'.';
  if(status==='locked')return 'This PIN is paused after too many wrong tries. Please '+helper()+' to open it again.';
  return 'We could not reach the invitation just now. Please check your connection and try again.'}
function closeCard(text){document.documentElement.classList.remove('opened');opened=false;family=null;remember(null);nm.value='';msg.textContent=text||''}
// g is one family's card, as the server sent it: first names, seats, personal line, their reply if any, and whether replies are open
function showFamily(g,pin){
  family=g;var first=g.firstNames, d=$('#dear');d.textContent='';
  d.appendChild(document.createTextNode('Dear '));
  first.forEach(function(f,i){
    if(i>0){ if(i===first.length-1){var a=document.createElement('span');a.className='amp';a.textContent=' & ';d.appendChild(a)} else d.appendChild(document.createTextNode(', ')) }
    d.appendChild(document.createTextNode(f))});
  d.appendChild(document.createTextNode(','));
  var st=$('#seats');st.textContent='';
  st.appendChild(document.createTextNode('We have reserved '));var b=document.createElement('b');b.textContent=g.seats+(g.seats===1?' seat':' seats');st.appendChild(b);
  st.appendChild(document.createTextNode(g.seats===1?' for you.':' for your family.'));
  $('#note').textContent=g.note||'';
  // the reply: first how many will attend, then the full name of each guest attending
  var inv=$('#inv'),box=$('#replies'),q=$('#q'),thanks=$('#thanks'),closed=$('#closed'),change=$('#change');
  function el(tag,txt,cls){var e=document.createElement(tag);if(txt!=null)e.textContent=txt;if(cls)e.className=cls;return e}
  function listNames(a){return a.length<2?a.join(''):a.slice(0,-1).join(', ')+' and '+a[a.length-1]}
  function stepCount(){if(!g.repliesOpen){showReply();return}
    inv.classList.remove('compact');box.textContent='';box.className='row';thanks.textContent='';closed.textContent='';change.hidden=true;
    q.textContent=g.seats===1?'Will you attend?':'How many of you will attend?';
    for(var k=g.seats;k>=0;k--){(function(k){var b=el('button',g.seats===1?(k?'Yes':'No'):(k?String(k):'None'));b.type='button';
      b.addEventListener('click',function(){if(k===0)send(0,[]);else stepNames(k)});box.appendChild(b)})(k)}}
  function stepNames(n){inv.classList.add('compact');box.textContent='';box.className='';thanks.textContent='';closed.textContent='';change.hidden=false;
    q.textContent=n===1?'Full name of the guest attending':'Full names of the '+n+' guests attending';
    var ins=[];for(var i=0;i<n;i++){var inp=el('input');inp.type='text';inp.autocomplete=i===0?'name':'off';inp.maxLength=80;
      inp.placeholder=n===1?'Full name':'Guest '+(i+1)+', full name';inp.setAttribute('aria-label','Full name of guest '+(i+1));ins.push(inp);box.appendChild(inp)}
    var go=el('button','Send reply','f');go.type='button';box.appendChild(go);
    function submit(){var names=ins.map(function(x){return x.value.replace(/\s+/g,' ').trim()});
      for(var i=0;i<names.length;i++){if(names[i].split(' ').length<2){thanks.textContent=n===1?'Please enter your first and last name.':'Please enter a first and last name for each guest.';ins[i].focus();return}}
      send(n,names)}
    go.addEventListener('click',submit);ins.forEach(function(x){x.addEventListener('keydown',function(e){if(e.key==='Enter')submit()})});
    ins[0].focus({preventScroll:true})}
  // the reply is saved on the couple's guest list; the answer says what was saved, or why it was refused
  function send(n,names){if(busy)return;busy=true;thanks.textContent='Sending your reply…';
    var controls=$$('button,input',box);controls.forEach(function(c){c.disabled=true});
    ask('reply',{pin:pin,count:n,names:names}).then(function(r){busy=false;
      if(r.status==='no_match'){closeCard(say('no_match'));return}
      if(r.status==='ok'||r.status==='closed'){showFamily(r.card,pin);return}
      if(r.status==='too_many'&&r.card){showFamily(r.card,pin);$('#thanks').textContent='The seats reserved for your family have changed. Please answer again.';return}
      controls.forEach(function(c){c.disabled=false});
      thanks.textContent=r.status==='name_missing'?'Please enter a first and last name for each guest.':say(r.status)})}
  // what they answered; once replies are closed it can no longer be changed here
  function showReply(){var r=g.reply;inv.classList.remove('compact');box.textContent='';box.className='';
    q.textContent=!r||r.count===0?'':(r.count===1?'1 guest attending':r.count+' guests attending');
    if(r&&r.count>0)box.appendChild(el('p',listNames(r.names),'who'));
    thanks.textContent=!r?'':(r.count>0?'Thank you. We cannot wait to see you.':'Thank you for telling us. We will miss you.');
    closed.textContent=g.repliesOpen?'':'Replies are now closed. To '+(r?'change yours':'reply')+', please '+helper()+'.';
    change.hidden=!g.repliesOpen}
  change.onclick=stepCount;
  if(g.reply||!g.repliesOpen)showReply();else stepCount();
  document.documentElement.classList.add('opened');opened=true;
}
function tryOpen(){var v=nm.value.replace(/\D/g,'');
  if(busy)return;
  if(!v){msg.textContent='Enter the 6-digit PIN we sent you.';nm.focus();return}
  if(v.length!==6){msg.textContent='Your PIN has 6 digits. Please check the message we sent you.';return}
  busy=true;openBtn.disabled=true;msg.textContent='Opening your invitation…';
  ask('open',{pin:v}).then(function(r){busy=false;openBtn.disabled=false;
    if(r.status==='ok'){msg.textContent='';remember(v);showFamily(r.card,v);return}
    msg.textContent=say(r.status)})}
openBtn.addEventListener('click',tryOpen);
nm.addEventListener('keydown',function(e){if(e.key==='Enter')tryOpen()});
$('#again').addEventListener('click',function(){closeCard('')});
// the device remembers which card it opened, so a returning guest does not retype the PIN
try{localStorage.removeItem('lv-sample')}catch(e){}
var kept=recall();
if(kept&&/^\d{6}$/.test(kept)){ask('open',{pin:kept}).then(function(r){if(r.status==='ok'){if(!opened)showFamily(r.card,kept)}else if(r.status==='no_match')remember(null)})}

/* ---------- music: tap the rose ---------- */
// Placeholder music made by the browser itself, so no audio file is needed:
// Pachelbel's Canon in D (public domain) as a soft music box. The finished site plays the couple's own song.
var mbtn=$('#music'),mhint=$('#mhint'),AC=null,mOut=null,musicOn=false,startT=0,nextT=0,stepN=0,mTimer=null,SPB=60/58;
var CH=[[38,57,62,66],[33,52,57,61],[35,54,59,62],[30,49,54,57],[31,50,55,59],[26,45,50,54],[31,50,55,59],[33,52,57,61]];   // D A Bm F#m G D G A
var MEL=[78,76,74,73,71,69,71,73],MEL2=[74,73,71,69,67,66,67,69];
function hz(m){return 440*Math.pow(2,(m-69)/12)}
function pluck(m,at,len,vol){var o=AC.createOscillator(),o2=AC.createOscillator(),g=AC.createGain(),g2=AC.createGain();
  o.type='triangle';o.frequency.value=hz(m);o2.type='sine';o2.frequency.value=hz(m)*2;g2.gain.value=.22;
  g.gain.setValueAtTime(0.0001,at);g.gain.exponentialRampToValueAtTime(vol,at+0.012);g.gain.exponentialRampToValueAtTime(0.0001,at+len);
  o.connect(g);o2.connect(g2);g2.connect(g);g.connect(mOut);o.start(at);o2.start(at);o.stop(at+len+.05);o2.stop(at+len+.05)}
function schedule(){while(nextT<AC.currentTime+0.5){var ci=Math.floor(stepN/4)%8,c=CH[ci],k=stepN%4,cyc=Math.floor(stepN/32)%4;
  if(k===0){pluck(c[0]+12,nextT,SPB*2.4,.2);pluck(c[0]+24,nextT,SPB*2.2,.07)}      // bass
  pluck(c[[1,2,3,2][k]]+12,nextT,SPB*1.6,.1);                                     // broken chord
  if(k===0&&cyc>=1)pluck(MEL[ci],nextT,SPB*2.6,.17);                              // the tune
  if(k===0&&cyc>=2)pluck(MEL2[ci],nextT,SPB*2.6,.1);                              // a third below
  if(k===2&&cyc===3)pluck(MEL[ci]+12,nextT,SPB*1.8,.05);                          // an echo above
  nextT+=SPB/2;stepN++}}
function musicStart(){try{
  if(!AC){var A=window.AudioContext||window.webkitAudioContext;if(!A)return false;AC=new A();
    mOut=AC.createGain();var lp=AC.createBiquadFilter();lp.type='lowpass';lp.frequency.value=3200;
    var dl=AC.createDelay(1),fb=AC.createGain(),wet=AC.createGain();dl.delayTime.value=SPB*0.75;fb.gain.value=.3;wet.gain.value=.28;
    mOut.connect(lp);lp.connect(AC.destination);lp.connect(dl);dl.connect(fb);fb.connect(dl);dl.connect(wet);wet.connect(AC.destination)}
  AC.resume();var n=AC.currentTime;mOut.gain.cancelScheduledValues(n);mOut.gain.setValueAtTime(0.0001,n);mOut.gain.exponentialRampToValueAtTime(.9,n+1.6);
  startT=nextT=n+0.12;stepN=0;schedule();clearInterval(mTimer);mTimer=setInterval(schedule,120);return true}catch(e){return false}}
function musicStop(){clearInterval(mTimer);if(!AC)return;var n=AC.currentTime;mOut.gain.cancelScheduledValues(n);mOut.gain.setValueAtTime(Math.max(0.0001,mOut.gain.value),n);
  mOut.gain.exponentialRampToValueAtTime(0.0001,n+.7);setTimeout(function(){if(!musicOn&&AC)AC.suspend()},900)}
mbtn.addEventListener('click',function(){
  if(!musicOn){if(!musicStart()){mhint.textContent='Music is not available in this browser.';return}musicOn=true}else{musicOn=false;musicStop()}
  mbtn.classList.toggle('on',musicOn);mbtn.setAttribute('aria-pressed',musicOn?'true':'false');mbtn.setAttribute('aria-label',musicOn?'Stop music':'Play music');mhint.classList.add('gone')});
document.addEventListener('visibilitychange',function(){if(!AC||!musicOn)return;if(document.hidden)AC.suspend();else AC.resume()});

/* ---------- plain version: an ordinary page, nothing moves ---------- */
if(plain){document.documentElement.classList.add('plain');return}

/* ---------- the sideways journey ---------- */
var W=0,H=0,S=1,mobile=false,target=0,cur=0,prev=0,vel=0,typing=false,touching=false;
var far=$('#far'),near=$('#near'),fctx=far.getContext('2d'),nctx=near.getContext('2d'),dpr=1;
var tpath=$('#tpath'),bead=$('#bead'),thread=$('#thread'),tlen=0,ttable=[],lead=0;
var wash=$('#wash'),fill=$('#fill'),where=$('#where'),bar=$('#bar');
var portrait=$('#portrait'),pframe=$('#pframe'),pshadow=$('#pshadow'),ptag=$('#ptag'),L0=$('#l0'),L1=$('#l1'),L2=$('#l2'),sheen=$('#sheen');
var knot=$('#knot'),glint=$('#tglint'),phalo=$('#phalo'),orbs=[],GLOW='255,222,208',pulse=0,lastBar=-1;
var tiltX=0,tiltY=0,ptX=-9999,ptY=-9999,pNX=0,pNY=0;

// floating elements, grouped by panel
// headings are split into words so each can rise out of its own mask
$$('h2.fl').forEach(function(h){var ws=h.textContent.trim().split(/\s+/);h.textContent='';ws.forEach(function(w,i){var o=document.createElement('span');o.className='w';
  var n=document.createElement('span');n.textContent=w;o.appendChild(n);h.appendChild(o);if(i<ws.length-1)h.appendChild(document.createTextNode(' '))})});
var groups=panels.map(function(p){return $$('.fl',p).map(function(el,k){return {el:el,i:+(el.dataset.i||0),d:+(el.dataset.d||1),bob:+(el.dataset.bob||0),ph:k*1.7,words:$$('.w>span',el),
  kind:el.dataset.bloom?'b':el.tagName==='H2'?'h':el.classList.contains('ph')?'p':(el.classList.contains('card')||el.parentNode.classList.contains('gk'))?'c':'t'}})});
var blurOK=!/Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

// dots
panels.forEach(function(p,i){var b=document.createElement('button');b.type='button';b.setAttribute('aria-label',p.dataset.name);b.addEventListener('click',function(){go(i)});bar.appendChild(b)});
var dots=$$('button',bar);

// buds that bloom on the thread as its tip passes
var budAt=[1.52,2.5,6.48,7.5], buds=budAt.map(function(){var s=document.createElementNS('http://www.w3.org/2000/svg','svg');s.setAttribute('class','bud');s.innerHTML='<use href="#rose" width="100%" height="100%"/>';track.appendChild(s);return {el:s,x:0}});

function go(i){i=Math.max(0,Math.min(N-1,i));window.scrollTo({top:i*S,behavior:'smooth'})}

function measure(){
  if(typing&&W)return;                       // keep still while the phone keyboard is open
  W=stage.clientWidth;H=stage.clientHeight;mobile=W<760;S=Math.max(H*0.9,480);
  spacer.style.height=(S*(N-1)+window.innerHeight)+'px';
  track.style.width=(N*W)+'px';panels.forEach(function(p){p.style.width=W+'px'});
  dpr=Math.min(window.devicePixelRatio||1,2);
  [far,near].forEach(function(c){c.width=W*dpr;c.height=H*dpr});
  buildThread();seedRoses();
}

/* ---------- the gold thread ---------- */
function buildThread(){
  var yb=H-(mobile?74:80), yt=Math.round(H*(mobile?0.6:0.56));
  $('#sched').style.setProperty('--yt',yt+'px');
  var kr=knot.getBoundingClientRect(), tr=track.getBoundingClientRect();
  var kx=kr.left-tr.left+kr.width/2, ky=kr.top-tr.top+kr.height/2;
  var P=[[-0.1,yb],[0.3,yb-10],[0.75,yb+8],[1.25,yb-12],[1.75,yb+6],[2.3,yb-9],[2.8,yb+9],[3.3,yb-6],[3.72,yb+2],
         [4.05,yt],[4.25,yt],[4.5,yt],[4.75,yt],[4.95,yt],
         [5.3,yb-2],[5.75,yb+8],[6.25,yb-10],[6.75,yb+6],[7.25,yb-8],[7.75,yb+5]].map(function(p){return [p[0]*W,p[1]]});
  P.push([kx-W*0.22,yb+2]);P.push([kx,ky]);
  var d='M'+P[0][0]+','+P[0][1];
  for(var i=0;i<P.length-1;i++){var p0=P[Math.max(0,i-1)],p1=P[i],p2=P[i+1],p3=P[Math.min(P.length-1,i+2)];
    d+=' C'+(p1[0]+(p2[0]-p0[0])/6)+','+(p1[1]+(p2[1]-p0[1])/6)+' '+(p2[0]-(p3[0]-p1[0])/6)+','+(p2[1]-(p3[1]-p1[1])/6)+' '+p2[0]+','+p2[1]}
  thread.setAttribute('width',N*W);thread.setAttribute('height',H);thread.style.width=(N*W)+'px';
  tpath.setAttribute('d',d);glint.setAttribute('d',d);tlen=tpath.getTotalLength();tpath.style.strokeDasharray=tlen;
  ttable=[];for(var k=0;k<=700;k++){var l=tlen*k/700,pt=tpath.getPointAtLength(l);ttable.push([l,pt.x,pt.y])}
  buds.forEach(function(b,i){var x=budAt[i]*W,row=ttable[0];for(var k=0;k<ttable.length;k++){if(ttable[k][1]>=x){row=ttable[k];break}}b.x=row[1];b.el.style.left=row[1]+'px';b.el.style.top=row[2]+'px'});
}
function lenAtX(x){for(var k=0;k<ttable.length;k++){if(ttable[k][1]>=x)return ttable[k][0]}return tlen}

/* ---------- roses with gravity ---------- */
function sprite(size,blur,petal){
  var c=document.createElement('canvas'),pad=blur*3+(blur?12:0),px=Math.ceil((size+pad*2)*dpr);c.width=c.height=px;var x=c.getContext('2d');
  x.scale(dpr,dpr);x.translate(size/2+pad,size/2+pad);x.scale(size/60,size/60);
  if(blur){try{x.filter='blur('+blur+'px)'}catch(e){}}
  if(petal){x.fillStyle='#EFC6C3';x.beginPath();x.moveTo(0,-22);x.bezierCurveTo(18,-12,16,16,0,22);x.bezierCurveTo(-16,16,-18,-12,0,-22);x.fill();return {c:c,s:size+pad*2}}
  function leaf(m,col){x.fillStyle=col;x.beginPath();x.moveTo(-7*m,9);x.bezierCurveTo(-24*m,6,-29*m,19,-27*m,25);x.bezierCurveTo(-17*m,27,-8*m,21,-7*m,9);x.fill()}
  leaf(1,'#98A78C');leaf(-1,'#ACB8A1');
  function ring(n,off,cy,rx,ry,f,s,w){for(var i=0;i<n;i++){x.save();x.rotate((off+i*360/n)*Math.PI/180);x.beginPath();x.ellipse(0,cy,rx,ry,0,0,6.2832);x.fillStyle=f;x.fill();x.strokeStyle=s;x.lineWidth=w;x.stroke();x.restore()}}
  ring(5,0,-10.5,11,10,'#F4DAD6','#D3A2A1',.7);ring(5,36,-6,8,7.4,'#EABFBD','#C99291',.6);ring(3,10,-2.6,5,4.6,'#DFA2A4','#BC8186',.5);
  x.strokeStyle='#A0626A';x.lineWidth=.7;x.lineCap='round';x.beginPath();x.moveTo(-2.2,.6);x.bezierCurveTo(-2.2,-3,3,-3,3,.6);x.bezierCurveTo(3,3,-.8,3,-.8,.8);x.bezierCurveTo(-.8,-.6,1.4,-.6,1.4,.6);x.stroke();
  if(blur){var c2=document.createElement('canvas');c2.width=c2.height=px;var y=c2.getContext('2d');      // a soft shadow lifts the front roses off the page
    y.shadowColor='rgba(96,44,52,.26)';y.shadowBlur=7*dpr;y.shadowOffsetY=5*dpr;y.drawImage(c,0,0);c=c2}
  return {c:c,s:size+pad*2};
}
function emitPetal(){if(!W||bodies.length>44)return;var r=mbtn.getBoundingClientRect(),size=rnd(12,19);     // the music rose sheds a petal on every bar
  bodies.push({petal:true,near:true,size:size,m:.3,x:r.left+r.width/2,y:r.top+r.height/2,hy:rnd(.25,.8)*H,vx:rnd(-140,140),vy:rnd(30,110),r:rnd(0,6.28),vr:rnd(-2.5,2.5),
    ph:rnd(0,6.28),w:rnd(.35,.7),alpha:.9,sp:sprite(size,0,true),life:15})}
var bodies=[],quality=1;
function rnd(a,b){return a+Math.random()*(b-a)}
function seedRoses(){
  bodies=[];var nr=mobile?7:12,np=mobile?5:8;
  GLOW=(getComputedStyle(document.documentElement).getPropertyValue('--glow')||'').trim()||GLOW;
  orbs=[];for(var q=0;q<(mobile?5:8);q++)orbs.push({x:rnd(0,W),y:rnd(0,H),r:rnd(mobile?80:120,mobile?170:280),a:rnd(.10,.22),ph:rnd(0,6.28),sp:rnd(.05,.12)});
  for(var i=0;i<nr+np;i++){
    var petal=i>=nr, nearL=petal?Math.random()<.5:i%5<2;
    var size=petal?rnd(12,20):(nearL?rnd(mobile?40:50,mobile?58:80):rnd(22,44));
    var hy=nearL?rnd(.84,.9):rnd(.08,.9);
    bodies.push({petal:petal,near:nearL,size:size,m:petal?.35:size/50,x:rnd(0,W),y:hy*H,hy:hy*H,vx:0,vy:0,r:rnd(0,6.28),vr:rnd(-.2,.2),
      ph:rnd(0,6.28),w:rnd(.35,.7),alpha:nearL?.92:.5,sp:sprite(size,nearL&&!petal?1.2:0,petal),tx:null,ty:null});
  }
}
function stepRoses(dt,t,dCur){
  var px=portraitState.x,py=portraitState.y,orbit=Math.max(0,1-Math.abs(cur-7)/0.6);     // gather round the portrait at the countdown
  var bouquet=opened&&Math.abs(cur-(N-1))<0.5, kr=bouquet?knot.getBoundingClientRect():null, bi=0;
  fctx.setTransform(dpr,0,0,dpr,0,0);nctx.setTransform(dpr,0,0,dpr,0,0);fctx.clearRect(0,0,W,H);nctx.clearRect(0,0,W,H);
  for(var q=0;q<orbs.length;q++){var ob=orbs[q];ob.x-=dCur*W*0.18;if(ob.x<-ob.r)ob.x+=W+2*ob.r;else if(ob.x>W+ob.r)ob.x-=W+2*ob.r;      // soft lights far behind everything
    var ox=ob.x+Math.sin(t*ob.sp+ob.ph)*40,oy=ob.y+Math.cos(t*ob.sp*1.3+ob.ph)*30,gr=fctx.createRadialGradient(ox,oy,0,ox,oy,ob.r);
    gr.addColorStop(0,'rgba('+GLOW+','+ob.a+')');gr.addColorStop(1,'rgba('+GLOW+',0)');fctx.fillStyle=gr;fctx.fillRect(ox-ob.r,oy-ob.r,ob.r*2,ob.r*2)}
  var shown=Math.ceil(bodies.length*quality),dead=false;
  for(var i=0;i<shown;i++){var b=bodies[i],depth=b.near?1:.5,ax=0,ay=0;
    // weight: a slow sink and a gentle updraft around a resting height
    ay+=(b.hy-b.y)*1.1+Math.sin(t*b.w+b.ph)*(b.petal?34:20);
    ax+=Math.cos(t*b.w*.6+b.ph)*5;
    // tilt of the phone shifts gravity
    ax+=tiltX*120;ay+=tiltY*70;
    if(musicOn){ax+=Math.sin(t*Math.PI/(SPB*2)+b.ph)*16;b.vr+=Math.sin(t*Math.PI/SPB+b.ph)*dt*.6}      // with music on, they sway in time
    if(b.life!=null){b.life-=dt;if(b.life<=0)dead=true}
    // scrolling sweeps them back; light ones go further
    b.vx+=-dCur*W*depth*0.55/Math.max(.5,b.m);b.vr+=-dCur*5/Math.max(.4,b.m);
    // the pointer nudges them aside
    var dx=b.x-ptX,dy=b.y-ptY,dd=dx*dx+dy*dy;if(dd<22500){var f=(1-dd/22500)*520/Math.max(.5,b.m),q=Math.sqrt(dd)||1;ax+=dx/q*f;ay+=dy/q*f}
    if(orbit>0&&b.near&&!b.petal){var ox=b.x-px,oy=b.y-py,od=Math.sqrt(ox*ox+oy*oy)||1,R=portraitState.h*0.6;
      ax+=(-ox/od*(od-R)*2.2-oy/od*90)*orbit;ay+=(-oy/od*(od-R)*2.2+ox/od*90)*orbit-(b.hy-b.y)*1.1*orbit}
    if(bouquet&&b.near&&!b.petal&&bi<5){var bx=kr.left+kr.width/2+[-38,0,38,-20,20][bi],by=kr.top+kr.height/2+[-26,-34,-26,-58,-58][bi];bi++;
      ax=(bx-b.x)*9;ay=(by-b.y)*9;b.vx*=.9;b.vy*=.9;b.vr+=(([-.4,0,.4,-.2,.2][bi-1])-b.r%6.2832)*dt*2}
    b.vx+=ax*dt;b.vy+=ay*dt;var drag=Math.exp(-dt*(b.petal?1.1:1.7));b.vx*=drag;b.vy*=drag;b.vr*=Math.exp(-dt*1.2);
    b.x+=b.vx*dt;b.y+=b.vy*dt;b.r+=b.vr*dt+(b.petal?Math.sin(t*1.3+b.ph)*dt*.8:0);
    if(b.x<-90){b.x=W+80}else if(b.x>W+90){b.x=-80}
    var ctx=b.near?nctx:fctx;ctx.save();ctx.globalAlpha=b.alpha*(b.life!=null?Math.max(0,Math.min(1,b.life/3)):1);ctx.translate(b.x,b.y);ctx.rotate(b.r);ctx.drawImage(b.sp.c,-b.sp.s/2,-b.sp.s/2,b.sp.s,b.sp.s);ctx.restore();
  }
  if(dead)bodies=bodies.filter(function(b){return b.life==null||b.life>0});
}

/* ---------- the floating portrait ---------- */
// centre x, centre y (as parts of the screen), size, turn in degrees, opacity
var KD=[[.71,.48,1,-15,1],[.25,.48,.84,15,1],[.84,.5,.66,-17,1],[.9,.2,.3,-9,1],[.9,.2,.3,9,1],[.9,.2,.3,-9,1],[.14,.24,.36,13,1],[.5,.27,.5,7,1],[.25,.48,.84,13,1]];
var KM=[[.5,.3,1,-13,1],[.5,.2,.64,13,1],[.76,.165,.5,-15,1],[.84,.115,.36,-9,1],[.84,.115,.36,9,1],[.84,.115,.36,-9,1],[.84,.115,.36,11,1],[.5,.25,.8,7,1],[.5,.14,.44,-11,1]];
var portraitState={x:0,y:0,h:0};
function sm(x){return x*x*(3-2*x)}
function stepPortrait(t){
  var K=mobile?KM:KD,i=Math.max(0,Math.min(N-2,Math.floor(cur))),f=sm(Math.max(0,Math.min(1,cur-i))),a=K[i],b=K[i+1];
  function mix(k){return a[k]+(b[k]-a[k])*f}
  var base=H*(mobile?0.36:0.62),h=base*mix(2),w=h/1.36,x=mix(0)*W,y=mix(1)*H+Math.sin(t*0.8)*6*(mix(2)*.6+.4);
  var op=mix(4);if(mobile&&opened&&cur>N-1.6)op*=Math.max(0,1-(cur-(N-1.6))/0.5);
  var ry=mix(3)+Math.max(-16,Math.min(16,-vel*26))+pNX*7+tiltX*10,rx=4-pNY*5+tiltY*6+Math.sin(t*0.6)*1.2;
  portrait.style.opacity=op;
  pframe.style.left=(x-w/2)+'px';pframe.style.top=(y-h/2)+'px';pframe.style.width=w+'px';pframe.style.height=h+'px';
  pframe.style.borderWidth=Math.max(3,h*0.016)+'px';
  pframe.style.transform='perspective('+Math.round(h*2.4)+'px) rotateY('+ry.toFixed(2)+'deg) rotateX('+rx.toFixed(2)+'deg)';
  var u=w/100;                                              // layers slide against each other: the depth
  L0.style.transform='translate('+(ry*0.16*u)+'px,'+(-rx*0.12*u)+'px)';
  L1.style.transform='translate('+(-ry*0.10*u)+'px,'+(rx*0.08*u)+'px)';
  L2.style.transform='translate('+(-ry*0.30*u)+'px,'+(rx*0.2*u)+'px) scale(1.04)';
  sheen.style.transform='translateX('+(ry*2.2)+'%)';
  pshadow.style.left=(x-w*0.42+ry*0.8)+'px';pshadow.style.top=(y+h/2+h*0.07)+'px';pshadow.style.width=(w*0.84)+'px';
  ptag.style.left=x+'px';ptag.style.top=(y+h/2+h*0.12)+'px';ptag.style.opacity=Math.max(0,1-cur*2.5);
  phalo.style.left=(x-w*1.05)+'px';phalo.style.top=(y-h*0.72)+'px';phalo.style.width=(w*2.1)+'px';phalo.style.height=(h*1.44)+'px';
  portraitState.x=x;portraitState.y=y;portraitState.h=h;
}

/* ---------- everything floats: arriving, resting, leaving ---------- */
function stepPanels(t){
  for(var k=0;k<N;k++){var d=k-cur,g=groups[k];if(Math.abs(d)>1.45)continue;
    for(var j=0;j<g.length;j++){var o=g[j],de=d*(1+o.i*0.13),s=de<0?-1:1,e=sm(Math.max(0,Math.min(1,(Math.abs(de)-0.12)/0.78))),st=o.el.style;
      if(o.kind==='b'){st.transform='scale('+(1-e).toFixed(3)+') rotate('+(s*e*50).toFixed(1)+'deg)';continue}
      var bob=o.bob?Math.sin(t*0.7+o.ph)*o.bob*(1-e*.6):0;
      if(o.kind==='h'){                       // headings: each word rises out of a mask, and sinks away upward when leaving
        for(var w=0;w<o.words.length;w++){var dw=de+s*w*0.045,sw=dw<0?-1:1,ew=sm(Math.max(0,Math.min(1,(Math.abs(dw)-0.12)/0.6)));
          o.words[w].style.transform='translate3d(0,'+(sw*ew*118).toFixed(1)+'%,0) rotate('+(sw>0?ew*7:0).toFixed(2)+'deg)'}
        st.transform='translate3d('+(s*e*W*0.06).toFixed(1)+'px,0,0)';st.opacity=(1-Math.pow(e,3)).toFixed(3);continue}
      if(o.kind==='p'){                       // photos: unveiled like a curtain, then carried away turning
        if(s>0){st.clipPath=e>0.002?'inset(0 0 0 '+(e*100).toFixed(1)+'%)':'none';
          st.transform='translate3d('+(e*W*0.1*o.d).toFixed(1)+'px,'+bob.toFixed(1)+'px,0) scale('+(1+e*0.1).toFixed(3)+')';st.opacity=1}
        else{st.clipPath='none';st.opacity=(1-Math.pow(e,1.4)).toFixed(3);
          st.transform='translate3d('+(-e*W*0.24*o.d).toFixed(1)+'px,'+(bob-e*30).toFixed(1)+'px,0) scale('+(1-e*0.14).toFixed(3)+') rotate('+(-e*6).toFixed(2)+'deg)'}
        continue}
      if(o.kind==='c'){                       // cards: swing open like a page, and turn away when leaving
        st.transform='perspective(1100px) translate3d('+(s*e*W*0.16*o.d).toFixed(1)+'px,'+(bob+(s>0?e*46:-e*20)).toFixed(1)+'px,0) rotateY('+(-s*e*34).toFixed(2)+'deg) scale('+(1-e*0.06).toFixed(3)+')';
        st.opacity=(1-Math.pow(e,1.3)).toFixed(3);continue}
      // words and details: come into focus as they drift in, leave a little quicker
      st.transform='translate3d('+(s*e*W*(s>0?0.12:0.17)*o.d).toFixed(1)+'px,'+(s>0?e*22:-e*14).toFixed(1)+'px,0)';
      st.opacity=(1-Math.pow(e,s>0?1.2:0.8)).toFixed(3);
      if(blurOK)st.filter=e>0.01?'blur('+(e*6).toFixed(1)+'px)':'none'}}
}

/* ---------- the frame loop ---------- */
var WASH=[0,1,0,1,0,0,1,0,1],last=0,slow=0,frames=0;
function frame(now){
  var t=now/1000,dt=Math.min(.05,(now-last)/1000||.016);last=now;
  target=window.scrollY/S;cur+=(target-cur)*(1-Math.exp(-dt*9));if(Math.abs(target-cur)<.0004)cur=target;
  var dCur=cur-prev;vel=dCur/dt;prev=cur;
  track.style.transform='translate3d('+(-cur*W).toFixed(2)+'px,0,0)';
  var i=Math.max(0,Math.min(N-2,Math.floor(cur))),f=sm(Math.max(0,Math.min(1,cur-i)));
  wash.style.opacity=(WASH[i]+(WASH[i+1]-WASH[i])*f).toFixed(3);
  stepPanels(t);stepPortrait(t);
  // thread: its tip runs a little ahead of the middle of the screen
  var want=lenAtX((cur+(mobile?0.9:0.74))*W);lead+=(want-lead)*(1-Math.exp(-dt*5));
  tpath.style.strokeDashoffset=(tlen-lead).toFixed(1);var tip=tpath.getPointAtLength(lead);bead.setAttribute('cx',tip.x);bead.setAttribute('cy',tip.y);
  bead.style.opacity=(opened&&cur>N-1.3)?0:1;
  buds.forEach(function(b){var e=Math.max(0,Math.min(1,(tip.x-b.x)/(W*0.22)));b.el.style.transform='scale('+sm(e).toFixed(3)+') rotate('+((1-e)*-60).toFixed(1)+'deg)'});
  var a0=lenAtX(Math.max(0,cur*W)),span=lead-a0,gp=(t/3.4)%1;      // a glint of light runs along the visible thread
  if(span>90){glint.style.strokeDasharray='46 '+(tlen+200);glint.style.strokeDashoffset=(-(a0+gp*span-46)).toFixed(1);glint.style.opacity=(Math.sin(gp*Math.PI)*.95).toFixed(2)}else glint.style.opacity=0;
  if(musicOn&&AC){var bt=Math.max(0,(AC.currentTime-startT)/SPB),bar=Math.floor(bt/2);pulse=Math.exp(-(bt%1)*3.2);if(bar!==lastBar){lastBar=bar;emitPetal()}}else pulse*=.9;
  mbtn.style.setProperty('--p',pulse.toFixed(3));
  stepRoses(dt,t,dCur);
  var r=Math.round(cur);fill.style.width=(cur/(N-1)*100).toFixed(2)+'%';
  if(where.textContent!==panels[r].dataset.name)where.textContent=panels[r].dataset.name;
  dots.forEach(function(d,k){d.classList.toggle('on',k===r)});
  // ease off on phones that struggle
  frames++;if(dt>.034)slow++;if(frames===120){if(slow>40&&quality>.5)quality-=.25;frames=slow=0}
  requestAnimationFrame(frame);
}

/* ---------- input ---------- */
var idle=null,snapping=false;
window.addEventListener('scroll',function(){clearTimeout(idle);idle=setTimeout(function(){
  if(touching||typing)return;var n=Math.round(window.scrollY/S),off=Math.abs(window.scrollY-n*S);
  if(off>2&&off<S*0.5)window.scrollTo({top:n*S,behavior:'smooth'})},170)},{passive:true});
window.addEventListener('wheel',function(e){if(Math.abs(e.deltaX)>Math.abs(e.deltaY)){e.preventDefault();window.scrollBy(0,e.deltaX)}},{passive:false});
var tsx=0,tsy=0,lastx=0,horiz=null;
stage.addEventListener('touchstart',function(e){touching=true;tsx=lastx=e.touches[0].clientX;tsy=e.touches[0].clientY;horiz=null;askTilt()},{passive:true});
stage.addEventListener('touchmove',function(e){var x=e.touches[0].clientX,y=e.touches[0].clientY;
  if(horiz===null&&(Math.abs(x-tsx)>8||Math.abs(y-tsy)>8))horiz=Math.abs(x-tsx)>Math.abs(y-tsy);
  if(horiz){e.preventDefault();window.scrollBy(0,(lastx-x)*S/W*1.15)}lastx=x},{passive:false});
stage.addEventListener('touchend',function(){touching=false;window.dispatchEvent(new Event('scroll'))},{passive:true});
window.addEventListener('keydown',function(e){if(e.target.tagName==='INPUT')return;
  if(e.key==='Escape')light.classList.remove('on');
  if(e.key==='ArrowRight'||e.key==='PageDown'){e.preventDefault();go(Math.round(cur)+1)}
  if(e.key==='ArrowLeft'||e.key==='PageUp'){e.preventDefault();go(Math.round(cur)-1)}});
track.addEventListener('focusin',function(e){var p=e.target.closest('.panel'),i=panels.indexOf(p);if(i>-1&&Math.abs(i-cur)>.5)window.scrollTo({top:i*S})});
document.addEventListener('focusin',function(e){if(e.target.tagName==='INPUT')typing=true});
document.addEventListener('focusout',function(e){if(e.target.tagName==='INPUT'){typing=false;setTimeout(measure,300)}});
window.addEventListener('pointermove',function(e){if(e.pointerType==='touch')return;ptX=e.clientX;ptY=e.clientY;pNX=e.clientX/W*2-1;pNY=e.clientY/H*2-1},{passive:true});
window.addEventListener('pointerleave',function(){ptX=ptY=-9999});
function onTilt(e){if(e.gamma==null)return;tiltX=Math.max(-1,Math.min(1,e.gamma/35));tiltY=Math.max(-1,Math.min(1,((e.beta||45)-45)/40))}
var asked=false;function askTilt(){if(asked)return;asked=true;try{var D=window.DeviceOrientationEvent;
  if(D&&typeof D.requestPermission==='function'){D.requestPermission().then(function(s){if(s==='granted')window.addEventListener('deviceorientation',onTilt)}).catch(function(){})}}catch(e){}}
window.addEventListener('deviceorientation',onTilt);
var rz=null;window.addEventListener('resize',function(){clearTimeout(rz);rz=setTimeout(measure,120)});

measure();
if(document.fonts&&document.fonts.ready)document.fonts.ready.then(function(){setTimeout(measure,60)});
requestAnimationFrame(frame);
})();
