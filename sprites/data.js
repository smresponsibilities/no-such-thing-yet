// Loads the existing packs and parts into one sprite library.
import {compose} from './art.js';
export const packs=['core', ...'asia asia/in asia/jp africa africa/eg antarctica europe north_america north_america/us south_america south_america/br oceania'.split(' ').map(s=>'earth/'+s)];
export async function loadLibrary(base='../'){
  const groups=await Promise.all(packs.map(async p=>{
    const r=await fetch(base+'packs/'+p+'/objects.json'); if(!r.ok) throw Error('packs/'+p+'/objects.json');
    return r.json();
  }));
  const mRes=await fetch(base+'parts/manifest.json'); if(!mRes.ok) throw Error('parts/manifest.json');
  const manifest=await mRes.json();
  const parts=new Map();
  await Promise.all(manifest.parts.map(async p=>{
    const r=await fetch(base+p.file); if(!r.ok) throw Error(p.file);
    const doc=new DOMParser().parseFromString(await r.text(),'image/svg+xml');
    const shapes=[...doc.querySelectorAll('ellipse,circle,rect,polygon')].map(shape=>{
      const attrs=[...shape.attributes].filter(a=>/^(cx|cy|r|rx|ry|x|y|width|height|points|fill)$/.test(a.name)&&/^[#a-f\d., -]+$/i.test(a.value));
      return `<${shape.localName} ${attrs.map(a=>`${a.name}="${a.value}"`).join(' ')}/>`;
    });
    parts.set(p.id,shapes.join(''));
  }));
  const library=[];
  const add=(obj,pack)=>{
    const art=compose(obj,parts);
    const kind=obj.single?'Kit part':art[2].startsWith('<g transform="translate(32 32) scale(')?'Recipe':'Custom';
    library.push({art,kind,pack,id:obj.id,name:obj.name??obj.id.split('.').pop().replaceAll('-',' ')});
  };
  groups.forEach((objs,i)=>objs.forEach(o=>add(o,packs[i])));
  for(const p of manifest.parts)add({id:p.id,single:true,parts:[{part:p.id,pos:[0,0]}]},'Kit part');
  library.sort((a,b)=>Number(b.kind==='Custom')-Number(a.kind==='Custom'));
  return library;
}
