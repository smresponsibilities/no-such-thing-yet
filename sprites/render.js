// Shared style renderer for the sprite studies. Geometry lives in art.js.
const COLORS=['#1b1b1b','#f3722c','#ffd166','#e8613c','#3da5d9','#5a9e5a','#c98b5a','#7a4f2b','#5c6670','#f7f7f7','#c9d1d9','#d6f5f2','#2b2d42'];
const PALETTES=[COLORS,
 '#392d33 #dd591f #f8ac28 #c74232 #447f91 #608158 #e28c51 #8c3934 #586684 #fff1cc #b1b6ba #c6dbcc #423949'.split(' '),
 '#80fff4 #ff649e #ffff80 #ed2979 #3079f5 #07b89d #9543eb #5410a1 #4122a5 #fffec4 #a487ff #5186c9 #111331'.split(' ')];
export const LOOKS=['Ink','Paper','Neon'];
let seq=0;
function textureOverlay(id,art,texture){
  const pattern=([
    `<pattern id="${id}p" width="8" height="8" patternUnits="userSpaceOnUse"><circle cx="1.5" cy="2" r=".42" fill="#392d33" opacity=".4"/><circle cx="5.8" cy="5" r=".28" fill="#392d33" opacity=".32"/><path d="M0 7.2H8" stroke="#392d33" stroke-width=".22" opacity=".18"/></pattern>`,
    `<pattern id="${id}p" width="4.6" height="4.6" patternUnits="userSpaceOnUse"><circle cx="2.3" cy="2.3" r=".92" fill="#1b1b1b" opacity=".18"/></pattern>`,
    `<pattern id="${id}p" width="6" height="6" patternUnits="userSpaceOnUse"><path d="M0 6L6 0" stroke="#392d33" stroke-width=".8" opacity=".25"/></pattern>`,
    `<pattern id="${id}p" width="4" height="7" patternUnits="userSpaceOnUse"><rect width="4" height="1.1" fill="#80fff4" opacity=".22"/></pattern>`
  ])[texture-1];
  const silhouette=art.replace(/#[a-f0-9]{6}/gi,'#ffffff');
  return `<defs><mask id="${id}m" maskUnits="userSpaceOnUse" x="-8" y="-8" width="80" height="80"><g>${silhouette}</g></mask>${pattern}</defs><rect x="-8" y="-8" width="80" height="80" fill="url(#${id}p)" mask="url(#${id}m)" opacity="${texture===1?'.8':'.9'}"/>`;
}
export function paintSprite(item,look=0,{still=false,texture=0}={}){
  const [,pose,body]=item.art;
  const art=body.replace(/#[a-f0-9]{6}/gi,c=>PALETTES[look][COLORS.indexOf(c)]??c);
  const ink=PALETTES[look][0], id='nsty-tx-'+(++seq);
  const drawing=`<g stroke="${ink}" stroke-linejoin="${look===1?'bevel':'round'}" stroke-linecap="round" stroke-width="${[2.7,1,1.6][look]}">${art}</g>`;
  const shadow=look===1?`<g transform="translate(2 3)" opacity=".28">${drawing.replace(/fill="#[\da-f]+"/gi,'fill="#592728"')}</g>`:'';
  const tex=texture?textureOverlay(id,art,texture):'';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-8 -8 80 80" aria-hidden="true"><g class="${still?'':pose}">${shadow}${drawing}${tex}</g></svg>`;
}
