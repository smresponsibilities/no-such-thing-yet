import {loadLibrary, packs} from './data.js';
import {paintSprite, LOOKS} from './render.js';

const $=s=>document.querySelector(s);
const library=await loadLibrary('../');
let selected, look=0, texture=0, paused=matchMedia('(prefers-reduced-motion: reduce)').matches;

function show(item){
  selected=item;
  $('#stage').innerHTML=paintSprite(item,look,{texture});
  $('#title').textContent=item.name;
  $('#motion').textContent=item.art[0]+' / '+item.kind;
  $('#kind').textContent=item.kind==='Custom'?'Hand-drawn silhouette. Motion is a CSS study, not the live physics.':item.kind==='Kit part'?'Existing vector part, shown on its own.':'Assembled from existing parts. Layout and animation are previews only.';
  const save=$('#save'); save.hidden=false;
  save.download=item.id+'-'+LOOKS[look].toLowerCase()+(texture?'-tex':'')+'.svg';
  save.href='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(paintSprite(item,look,{still:true,texture}));
  document.querySelectorAll('main button').forEach(b=>b.setAttribute('aria-current',String(b.dataset.id===item.id)));
}
function list(){
  const q=$('input').value.toLowerCase(), pack=$('select').value;
  const matches=library.filter(i=>(!pack||pack===i.pack||pack===i.kind)&&(i.name+' '+i.id).toLowerCase().includes(q));
  $('#count').textContent=matches.length+' sprites';
  $('main').replaceChildren(...matches.map(item=>{
    const b=document.createElement('button'); b.dataset.id=item.id;
    b.innerHTML=paintSprite(item,look,{still:true,texture}); b.append(item.name); b.title=item.pack;
    b.setAttribute('aria-current',String(item===selected)); b.onclick=()=>{show(item);window.scrollTo(0,0);};
    return b;
  }));
  if(matches.length&&!matches.includes(selected))show(matches[0]);
}
function compare(){
  const box=$('#comparison'), open=box.hidden;
  box.hidden=!open;
  $('#compare').textContent=open?'Hide style comparison':'Compare the three styles';
  $('#compare').setAttribute('aria-expanded',String(open));
  if(!open)return;
  const row=document.createElement('div');
  for(const id of ['core.cat','core.anvil','in.auto-rickshaw','core.balloon']){
    const item=library.find(o=>o.id===id)??library.find(o=>o.kind==='Custom'&&/rickshaw/.test(o.id));
    if(!item)continue;
    for(let i=0;i<3;i++){
      const fig=document.createElement('figure');
      fig.innerHTML=paintSprite(item,i,{texture})+`<figcaption>${LOOKS[i]} · ${item.name}</figcaption>`;
      row.append(fig);
    }
  }
  box.replaceChildren(row);
}
$('#compare').onclick=compare;
function playback(){
  document.body.classList.toggle('paused',paused);
  $('#pause').textContent=paused?'Play':'Pause';
}
playback(); $('#pause').onclick=()=>{paused=!paused;playback();};
$('input').oninput=list; $('select').onchange=list;
document.querySelectorAll('nav button').forEach((b,i)=>b.onclick=()=>{
  look=i; document.body.dataset.look=i;
  document.querySelectorAll('nav button').forEach(el=>el.setAttribute('aria-pressed',String(el===b)));
  if(selected)show(selected); list();
});
document.querySelectorAll('[data-tex]').forEach((b,i)=>b.onclick=()=>{
  texture=i;
  document.querySelectorAll('[data-tex]').forEach(el=>el.setAttribute('aria-pressed',String(el===b)));
  if(selected)show(selected); list();
});
for(const p of ['Custom','Recipe',...packs,'Kit part'])$('select').add(new Option(p.replace('earth/','').replaceAll('_',' '),p));
show(library.find(o=>o.id==='core.cat')); list();
