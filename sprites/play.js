// Toss lab: a tiny standalone rigid-circle prototype. Not the game's simulation.
import {loadLibrary} from './data.js';
import {paintSprite} from './render.js';

const $=s=>document.querySelector(s);
const world=$('#stage');
const library=await loadLibrary('../');
let look=0, paused=matchMedia('(prefers-reduced-motion: reduce)').matches, bodies=[], drag=null;
const G=1500, FLOOR=14, DT=1/120, MAX_BODIES=26, BASE_R=30;

// Word lookup: custom silhouettes beat recipes, ids and pretty names are all accepted.
const byWord=new Map();
for(const item of library){
  if(item.kind==='Kit part')continue;
  const seg=item.id.split('.').pop();
  for(const k of [item.id, seg, seg.replaceAll('-',' '), item.name])
    if(k&&!byWord.has(k.toLowerCase()))byWord.set(k.toLowerCase(),item);
}
function defaultMods(){return {scale:1,mass:1,e:1,flying:false,flaming:false};}
function parse(input){
  const mods=defaultMods(), nouns=[];
  for(const w of input.toLowerCase().replace(/[^a-z0-9 -]/g,'').split(/\s+/).filter(Boolean)){
    if(w==='giant'){mods.scale*=1.55; mods.mass*=2.2;}
    else if(w==='tiny'){mods.scale*=0.62; mods.mass*=0.35;}
    else if(w==='heavy'){mods.mass*=2.8; mods.e*=0.45;}
    else if(w==='flying'){mods.flying=true; mods.mass*=0.55;}
    else if(w==='flaming')mods.flaming=true;
    else nouns.push(w);
  }
  return {name:nouns.join(' '),mods};
}
function fallbackItem(word){
  let h=2166136261;
  for(const ch of word)h=Math.imul(h^ch.charCodeAt(0),16777619)>>>0;
  const c=['#3da5d9','#5a9e5a','#e8613c','#c98b5a','#7a4f2b'][h%5];
  const ears=(h&1)?`<path d="M15 22L23 8L33 18Z" fill="${c}"/><path d="M49 22L41 8L31 18Z" fill="${c}"/>`:'';
  const body=(h&2)?`<ellipse cx="32" cy="34" rx="25" ry="22" fill="${c}"/>`:`<path d="M32 8L56 22V44L32 58L8 44V22Z" fill="${c}"/>`;
  const spot=(h&4)?`<circle cx="45" cy="39" r="5" fill="#ffd166"/>`:'';
  const art=`${ears}${body}${spot}<circle cx="25" cy="29" r="3" fill="#f7f7f7"/><circle cx="39" cy="29" r="3" fill="#f7f7f7"/><circle cx="26" cy="29" r="1.4" fill="#2b2d42"/><circle cx="40" cy="29" r="1.4" fill="#2b2d42"/>`;
  return {art:['bounce','',art],kind:'Generated',id:'generated.'+word,name:word};
}
const markup=b=>paintSprite(b.item,look,{still:false})+(b.mods.flaming?`<svg class="ember" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2C15 7 20 9 17 15C16 19 14 21 12 21C10 21 8 19 7 15C4 9 9 7 12 2Z" fill="#f3722c"/><path d="M12 10C13 13 16 14 14 18C13 20 12 21 12 21C11 21 10 19 9 18C7 15 11 13 12 10Z" fill="#ffd166"/></svg>`:'');
function spawnItem(item,mods,name){
  if(bodies.length>=MAX_BODIES){const old=bodies.shift(); old.el.remove();}
  const W=world.clientWidth, H=world.clientHeight, r=BASE_R*mods.scale;
  if(!W||!H)throw Error('Stage has no size');
  const b={item,mods,name,r,m:Math.max(0.001,mods.mass*mods.scale*mods.scale),e:0.23*mods.e,
    flying:mods.flying,heavy:mods.mass>1.8,x:W*0.5+(Math.random()-0.5)*Math.min(300,W*0.4),y:60+Math.random()*70,
    vx:(Math.random()-0.5)*180,vy:0,angle:0,omega:0,dragging:false};
  if(/balloon|kite/.test(item.id))b.e=0.3*mods.e;
  if(/rubber/.test(item.id))b.e=0.74*mods.e;
  if(/anvil|iron|stone|magnet/.test(item.id))b.e=0.07*mods.e;
  const side=r*2.8, el=document.createElement('div');
  el.className='body'+(mods.flaming?' flaming':'');
  el.style.width=el.style.height=side+'px';
  el.style.margin=`-${side/2}px 0 0 -${side/2}px`;
  el.innerHTML=markup(b);
  el.addEventListener('pointerdown',ev=>startDrag(ev,b));
  b.el=el; world.append(el); bodies.push(b); render(); return b;
}
function spawnWord(raw){
  const {name,mods}=parse(raw);
  const key=name||raw.toLowerCase();
  let item=byWord.get(key), generated=false;
  if(!item){item=fallbackItem(key.replace(/\s+/g,'-')||'thing'); generated=true;}
  spawnItem(item,mods,name);
  $('#status').textContent=generated?`Generated “${name||raw}” — not in the packs`:`Spawned “${name||raw}”`;
}
function collide(a,b){
  if(a.dragging||b.dragging)return;
  const dx=b.x-a.x, dy=b.y-a.y, min=a.r+b.r, d2=dx*dx+dy*dy;
  if(d2>=min*min)return;
  const d=Math.sqrt(d2)||0.001, nx=dx/d, ny=dy/d;
  const ia=1/a.m, ib=1/b.m, isum=ia+ib, overlap=min-d;
  a.x-=nx*overlap*(ia/isum); a.y-=ny*overlap*(ia/isum);
  b.x+=nx*overlap*(ib/isum); b.y+=ny*overlap*(ib/isum);
  const vn=(b.vx-a.vx)*nx+(b.vy-a.vy)*ny;
  if(vn>=0)return;
  const j=-(1+Math.min(a.e,b.e))*vn/isum;
  a.vx-=j*nx*ia; a.vy-=j*ny*ia;
  b.vx+=j*nx*ib; b.vy+=j*ny*ib;
  a.omega-=j*ny*ia*0.004;
  b.omega+=j*nx*ib*0.004;
}
function step(dt){
  const W=world.clientWidth, H=world.clientHeight, floorY=H-FLOOR;
  for(const b of bodies){
    if(b.dragging)continue;
    if(b.flying){
      b.vy-=G*0.11*dt;
      const drag=Math.exp(-1.8*dt);
      b.vx*=drag; b.vy*=drag;
    }else b.vy+=G*dt;
    b.x+=b.vx*dt; b.y+=b.vy*dt; b.angle+=b.omega*dt;
    if(b.x<b.r){b.x=b.r; b.vx=Math.abs(b.vx)*b.e;}
    if(b.x>W-b.r){b.x=W-b.r; b.vx=-Math.abs(b.vx)*b.e;}
    if(b.flying){
      if(b.y<b.r+4){b.y=b.r+4; if(b.vy<0)b.vy=0;}
    }else if(b.y<b.r){b.y=b.r; if(b.vy<0)b.vy=-b.vy*b.e;}
    if(b.y>floorY-b.r){
      b.y=floorY-b.r;
      if(b.vy>0)b.vy=b.vy>110?-b.vy*b.e:0;
      b.vx*=Math.exp(-(b.heavy?4.5:1.7)*dt);
      if(Math.abs(b.vx)<4)b.vx=0;
      b.omega=b.vx/Math.max(16,b.r);
      if(Math.abs(b.vy)<24)b.vy=0;
    }
  }
  for(let k=0;k<2;k++)
    for(let i=0;i<bodies.length;i++)
      for(let j=i+1;j<bodies.length;j++)collide(bodies[i],bodies[j]);
}
function render(){
  for(const b of bodies)
    b.el.style.transform=`translate3d(${b.x.toFixed(2)}px,${b.y.toFixed(2)}px,0) rotate(${b.angle.toFixed(3)}rad)`;
}
function startDrag(ev,b){
  if(paused||ev.button>0)return;
  ev.preventDefault();
  b.dragging=true; b.vx=0; b.vy=0; b.omega=0;
  const rect=world.getBoundingClientRect();
  drag={b,dx:ev.clientX-rect.left-b.x,dy:ev.clientY-rect.top-b.y,lx:ev.clientX,ly:ev.clientY,lt:performance.now(),vx:0,vy:0};
  window.addEventListener('pointermove',onMove);
  window.addEventListener('pointerup',endDrag);
  window.addEventListener('pointercancel',endDrag);
}
function onMove(ev){
  if(!drag)return;
  const rect=world.getBoundingClientRect(), b=drag.b;
  const now=performance.now(), dt=Math.max(1,now-drag.lt)/1000;
  drag.vx=(ev.clientX-drag.lx)/dt; drag.vy=(ev.clientY-drag.ly)/dt;
  drag.lx=ev.clientX; drag.ly=ev.clientY; drag.lt=now;
  const W=world.clientWidth, H=world.clientHeight;
  b.x=Math.max(b.r,Math.min(W-b.r,ev.clientX-rect.left-drag.dx));
  b.y=Math.max(b.r,Math.min(H-FLOOR-b.r,ev.clientY-rect.top-drag.dy));
  render();
}
function endDrag(){
  if(!drag)return;
  const b=drag.b, cap=1800;
  b.dragging=false;
  b.vx=Math.max(-cap,Math.min(cap,drag.vx*0.85));
  b.vy=Math.max(-cap,Math.min(cap,drag.vy*0.85));
  b.omega=b.vx/Math.max(16,b.r)*0.6;
  drag=null;
  window.removeEventListener('pointermove',onMove);
  window.removeEventListener('pointerup',endDrag);
  window.removeEventListener('pointercancel',endDrag);
}
function paintPause(){
  document.body.classList.toggle('paused',paused);
  $('#pause').textContent=paused?'Play':'Pause';
  $('#pause').setAttribute('aria-pressed',String(paused));
}
paintPause();
$('#pause').onclick=()=>{paused=!paused; paintPause();};
$('#clear').onclick=()=>{for(const b of bodies)b.el.remove(); bodies=[]; $('#status').textContent='Cleared.';};
$('#spawn-form').onsubmit=ev=>{
  ev.preventDefault();
  const raw=$('#word').value.trim();
  if(!raw)return;
  spawnWord(raw); $('#word').value='';
};
document.querySelectorAll('#lookbar button').forEach((btn,i)=>btn.onclick=()=>{
  look=i; document.body.dataset.look=i;
  document.querySelectorAll('#lookbar button').forEach(el=>el.setAttribute('aria-pressed',String(el===btn)));
  for(const b of bodies)b.el.innerHTML=markup(b);
});
for(const word of ['Cat','Anvil','Chai','Auto rickshaw','Balloon','Magnet','Campfire','Duck','Ice','Rubber ball']){
  const btn=document.createElement('button'); btn.type='button'; btn.textContent=word;
  btn.onclick=()=>spawnWord(word);
  $('#chips').append(btn);
}
let last=performance.now(), acc=0;
function frame(now){
  const dt=Math.min(0.05,Math.max(0,(now-last)/1000)); last=now;
  if(!paused){
    acc+=dt; let n=0;
    while(acc>=DT&&n<6){step(DT); acc-=DT; n++;}
    if(acc>DT)acc=0;
  }
  render();
  requestAnimationFrame(frame);
}
spawnWord('Cat'); spawnWord('Anvil'); spawnWord('Balloon');
$('#status').textContent='Drag and throw. Try “giant anvil” or “flying balloon”.';
requestAnimationFrame(frame);
