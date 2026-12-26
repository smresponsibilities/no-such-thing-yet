// Geometry in a 64-unit local frame. Animated layers pivot in that same frame.
const path = (d, fill='none') => `<path d="${d}" fill="${fill}"/>`;
const dot = (x,y,r,c) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}"/>`;
const group = (motion, body) => `<g class="${motion}">${body}</g>`;
const ink='#1b1b1b', orange='#f3722c', yellow='#ffd166', red='#e8613c', steel='#5c6670', white='#f7f7f7', blue='#3da5d9', brown='#7a4f2b';
const wheel = x => group('spin',dot(x,49,9,'#2b2d42')+dot(x,49,5,'#c9d1d9')+path(`M${x},45v4`));
const flame = group('flick',path('M31 51C13 51 9 33 18 21Q19 29 24 28C21 18 37 14 31 3Q49 15 42 29L49 22Q57 49 31 51Z',orange)+path('M32 51Q17 48 32 29Q34 35 39 39Q44 48 32 51Z',yellow));
const car = group('ride',path('M5 44V20H43L54 32L59 35V46H5Z','#5a9e5a')+path('M10 21H27V34H10ZM34 21H43L52 33H34Z','#d6f5f2')+path('M4 20Q4 9 15 9H35Q44 9 47 20Z',yellow)+path('M6 38H29M53 37H59V42H53Z',yellow))+wheel(16)+wheel(48);
const steam = group('steam',path('M24 18C16 12 30 10 24 4M36 17C29 11 42 9 36 3'));
const tea = steam+path('M42 30Q63 25 56 40Q52 47 42 46Z',yellow)+path('M10 26H48L42 51Q30 58 16 51Z',red)+path('M12 35L21 40L29 35L37 40L46 35')+'<ellipse cx="29" cy="26" rx="19" ry="5" fill="#7a4f2b"/>';
function cat(tiger){
  const fur=tiger?orange:'#c98b5a';
  return group('tail','<path d="M20 43Q4 46 7 25" fill="none" stroke-width="9"/><path d="M20 43Q4 46 7 25" fill="none" stroke="'+fur+'" stroke-width="4"/>')+
    [19,25,39,45].map((x,i)=>group(i%2?'step':'back',path(`M${x-3} 41v14q3 3 7 0V41Z`,i%2?fur:brown))).join('')+
    group('ride',path('M12 41Q12 28 28 28H42Q54 28 50 46Q30 51 13 45Z',fur)+path('M27 32L24 9L35 15Q41 13 47 15L57 8L58 30Q57 40 42 40Q29 40 27 32Z',fur)+path('M37 16L39 21M45 16V20M20 31L22 36M28 30L29 35')+group('blink',dot(36,27,2,ink)+dot(51,27,2,ink))+path('M41 31H46L44 33Z',ink)+path('M30 31L22 30M55 32H62'));
}
const specials={
  cat:['Stride & tail swing','walk',cat(false)], tiger:['Prowl','walk',cat(true)],
  balloon:['Drift & sway','float',group('tail',path('M32 43C20 49 44 54 30 62'))+path('M32 42L27 48H37Z',red)+`<ellipse cx="32" cy="23" rx="18" ry="20" fill="${red}"/>`+`<path d="M21 21Q22 14 28 12" stroke="${white}" stroke-width="4" fill="none"/>`],
  anvil:['Drop & settle','drop',path('M4 18H23V14H60V28Q43 28 43 40L55 46V53H15V46L27 40Q28 32 24 31Q11 30 4 18Z',steel)+path('M23 14H60V21H23Z','#c9d1d9')+path('M16 46H54M31 31H39')],
  chai:['Rising steam','',tea], 'masala-chai':['Rising steam','',tea],
  fire:['Flicker','',flame],campfire:['Flicker','',path('M10 45L54 54L52 61L8 52ZM10 54L53 45L55 52L12 61Z',brown)+flame],
  rickshaw:['Axles & suspension','roll',car],'auto-rickshaw':['Axles & suspension','roll',car],
  magnet:['Attraction pulse','pull',path('M9 10H24V35A8 8 0 0 0 40 35V10H55V35A23 23 0 0 1 9 35Z',red)+path('M9 10H24V21H9ZM40 10H55V21H40Z',white)],
  fan:['Rotor spin','',path('M28 36H36L39 53H49V58H15V53H25Z',steel)+dot(32,27,23,'#d6f5f2')+group('rotor',[0,120,240].map(a=>`<g transform="rotate(${a} 32 27)">${path('M32 27Q12 9 32 9Q43 9 32 27Z',blue)}</g>`).join('')+dot(32,27,4,yellow))],
  duck:['Waddle','walk',group('step',path('M27 44V55H34'))+group('back',path('M37 44V55H44'))+group('waddle',path('M5 25L21 29Q29 30 28 21A13 13 0 1 1 51 29Q54 52 30 49Q9 49 5 25Z',yellow)+path('M49 21L61 25L49 29Z',orange)+dot(42,19,2,ink)+group('flap',path('M16 31Q38 26 34 39Q22 44 16 31Z',white)))],
  'rubber ball':['Elastic rebound','bounce',dot(32,32,20,red)+path('M14 24Q35 37 49 22M17 44Q27 25 27 13', 'none')],
  'iron ball':['Heavy landing','drop',dot(32,32,21,steel)+dot(24,24,5,'#c9d1d9')],
  water:['Ripple','float',path('M32 6Q39 20 48 31A19 19 0 1 1 16 31Z',blue)+path('M22 38Q20 44 27 47')],
  ice:['Slide','roll',path('M10 18L23 9H55V44L44 54H10Z','#a9dcff')+path('M10 18H44L55 9M44 18V54M17 32L26 23M18 41L34 25')],
  rope:['Pendulum','swing',path('M31 4Q15 21 31 34T31 58L38 61Q52 47 36 30T38 7Z','#d9b382')+path('M25 16L32 18M25 24L34 26M33 37L41 36M38 46L44 43')],
  ladder:['Tip & settle','swing',path('M14 6H20V58H14ZM44 6H50V58H44Z',brown)+[13,25,37,49].map(y=>path(`M20 ${y}h24v5H20Z`,'#d9b382')).join('')]
};
export function compose(obj,parts){
  const name=obj.id.split('.').pop();
  if(!obj.single && Object.hasOwn(specials,name)) return specials[name];
  if(obj.single)return ['Kit part','',`<g transform="scale(.85) translate(4 4)">${parts.get(obj.id)}</g>`];
  const creature=obj.traits?.includes('creature');
  const floating=/boat|kite|cloud|bird|fish|plane|rain/.test(name);
  const rolling=obj.parts.some(p=>p.part.includes('wheel-'));
  const pose=obj.single?['Part study','']:creature?['Stride','walk']:floating?['Glide','float']:rolling?['Roll','roll']:['Drop & settle','drop'];
  let radius=32;
  const layers=[...obj.parts].sort((a,b)=>a.z-b.z).map(p=>{
    const [x,y]=p.pos, s=p.scale??1;
    radius=Math.max(radius,Math.max(Math.abs(x),Math.abs(y))+s*32*(p.rot%90?1.42:1));
    const art=parts.get(p.part);
    if(!art) throw Error(`Missing ${p.part}`);
    const motion=/wheel-|propeller|blade-fan/.test(p.part)?'spin':/wing-/.test(p.part)?'flap':/leg-/.test(p.part)&&creature?(x<0?'step':'back'):/flame-/.test(p.part)?'flick':/foliage-/.test(p.part)?'tail':'';
    if(motion) pose[0]+=` · ${motion}`;
    return `<g transform="translate(${x} ${y}) rotate(${p.rot||0}) scale(${s}) translate(-32 -32)">${group(motion,art)}</g>`;
  });
  return [...pose,`<g transform="translate(32 32) scale(${32/radius})">${layers.join('')}</g>`];
}
