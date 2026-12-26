// Same drawing in three treatments, shown as a horizontal strip.
const looks=[
 {name:'Ink', ink:'#1b1b1b', body:'#e28c51', bg:'#bfe3ff', fg:'#1b1b1b', stroke:2.7, join:'round'},
 {name:'Paper', ink:'#392d33', body:'#dd7f45', bg:'#f4e8cd', fg:'#392d33', stroke:1, join:'bevel'},
 {name:'Neon', ink:'#80fff4', body:'#ff649e', bg:'#0e1830', fg:'#eaffff', stroke:1.7, join:'round'}
];
const items=[
 {key:'cat', name:'Cat', motion:'Drop, settle; tail lags'},
 {key:'anvil', name:'Anvil', motion:'Drop, short squash, rest'},
 {key:'rickshaw', name:'Auto rickshaw', motion:'Wheels turn; body rocks'},
 {key:'balloon', name:'Balloon', motion:'Drift and sway'}
];
function shape(key, body, ink){
  if(key==='anvil')return `<path d="M12 31H61V43H49L44 49H24L18 43H12Z" fill="${body}"/><path d="M12 36L3 40L12 44Z" fill="${body}"/><path d="M25 49H44L49 63H19Z" fill="${body}"/><path d="M20 57H48" fill="none"/>`;
  if(key==='rickshaw')return `<path d="M5 48V20H43L54 36L60 39V51H5Z" fill="${body}"/><path d="M3 20Q4 8 15 8H35Q45 8 49 20Z" fill="${body}"/><circle cx="17" cy="51" r="9" fill="${body}"/><circle cx="49" cy="51" r="9" fill="${body}"/><path d="M10 24H27V37H10ZM34 24H43L53 37H34Z" fill="none"/>`;
  if(key==='balloon')return `<path d="M31 38C16 38 8 27 11 15Q14 5 25 6Q37 7 45 15Q53 27 45 39L36 43Z" fill="${body}"/><path d="M32 44L26 50H36Z" fill="${body}"/><path d="M32 50Q25 56 32 68" fill="none"/>`;
  return `<path d="M13 48Q11 35 27 33L47 36Q58 42 52 53L46 64H20Z" fill="${body}"/><path d="M22 37L18 12L30 21L39 9L53 24L58 15L62 39Q63 49 47 51Q30 52 24 41Z" fill="${body}"/><path d="M35 16L38 21M44 15L43 20M39 47L42 55" fill="none"/><path d="M5 49Q-2 43 8 34" fill="none"/><circle cx="37" cy="27" r="1.8" fill="${ink}"/><circle cx="51" cy="27" r="1.8" fill="${ink}"/>`;
}
document.querySelector('#compare').onclick=()=>{
  const strip=document.createElement('div');
  strip.style.cssText='display:flex;gap:10px;overflow-x:auto;padding:4px 2px 10px;margin-top:14px';
  for(const look of looks){
    for(const item of items){
      const card=document.createElement('figure');
      card.style.cssText=`margin:0;padding:9px;min-width:128px;background:${look.bg};color:${look.fg};border-radius:12px;flex:none`;
      card.innerHTML=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="-6 -4 84 80" style="display:block;width:100%;height:96px" role="img" aria-label="${item.name} in ${look.name} style"><g stroke="${look.ink}" stroke-width="${look.stroke}" stroke-linecap="round" stroke-linejoin="${look.join}">${shape(item.key,look.body,look.ink)}</g></svg><figcaption style="font-size:13px"><strong>${item.name} · ${look.name}</strong><br>${item.motion}</figcaption>`;
      strip.append(card);
    }
  }
  document.querySelector('#compare-frames').replaceChildren(strip);
};
