import assert from 'node:assert';
import {World,OBJECTS,ADJECTIVES,DEFAULT_WORLD} from '../src/core.ts';

// --- v0.0.1 core contract ---
assert.equal(Object.keys(OBJECTS).length,20);
assert.equal(Object.keys(ADJECTIVES).length,5);
assert.ok(Object.keys(OBJECTS).every(k=>k.startsWith('core.')),'all 20 starter ids are namespaced');
const run=()=>{const w=new World(7);w.spawn('giant anvil');w.spawn('flaming balloon');w.spawn('heavy magnet');w.spawn('xyzzyplugh');for(let i=0;i<300;i++)w.step();return JSON.stringify(w.objs.map(o=>[o.label,Math.round(o.x*1000),Math.round(o.y*1000)]))};
assert.equal(run(),run(),'deterministic');
const w=new World(1);const u=w.spawn('flibberty');assert.equal(u.unknown,true);assert.equal(u.wordId,'');
const g=new World(1).spawn('giant anvil'),t=new World(1).spawn('tiny anvil');assert.ok(g.r>t.r&&g.traits.mass>t.traits.mass);
assert.deepEqual(DEFAULT_WORLD,{gravity:900,temperatureC:20,wind:0,airDensity:1,oxygen:1});
// WorldConfig drives the sim: same config is deterministic, a changed config changes output.
{
  const runWith=(cfg:any)=>{const w=new World(7,cfg);w.spawn('giant anvil',200,120);w.spawn('balloon',420,240);w.spawn('flaming wood',560,200);for(let i=0;i<180;i++)w.step();return JSON.stringify(w.objs.map(o=>[o.label,Math.round(o.x*1000),Math.round(o.y*1000),o.burning]))};
  const earthA=runWith({...DEFAULT_WORLD}),earthB=runWith({...DEFAULT_WORLD});
  assert.equal(earthA,earthB,'same WorldConfig is deterministic');
  const lowG=runWith({...DEFAULT_WORLD,gravity:150});
  assert.notEqual(earthA,lowG,'changing WorldConfig.gravity changes the simulation');
  const windy=runWith({...DEFAULT_WORLD,wind:400});
  assert.notEqual(earthA,windy,'changing WorldConfig.wind changes the simulation');
  const runIgnite=(oxygen:number)=>{const w=new World(7,{...DEFAULT_WORLD,oxygen});w.spawn('fire',300,300);w.spawn('wood',330,300);for(let i=0;i<60;i++)w.step();return w.objs.find(o=>o.wordId==='core.wood')!.burning};
  assert.ok(runIgnite(1)>0,'oxygen 1.0 lets fire ignite adjacent wood');
  assert.equal(runIgnite(0.05),0,'low WorldConfig.oxygen blocks ignition');
  const w=new World(1,{...DEFAULT_WORLD,gravity:0});const a=w.spawn('anvil',400,200);for(let i=0;i<30;i++)w.step();
  assert.ok(a.y>150&&a.y<260,`zero-gravity config keeps anvil near spawn (y=${a.y})`);
}

// --- NSTY-010.1: inert launch objects are active ---
// (a) fan pushes adjacent balloon and wood within 30 ticks
{
  const fw=new World(3);const fan=fw.spawn('fan',200,200);const wood=fw.spawn('wood',270,200);const balloon=fw.spawn('balloon',270,330);
  const fx0=fan.x, wx0=wood.x, bx0=balloon.x;
  for(let i=0;i<30;i++)fw.step();
  assert.ok(wood.vx>0||wood.x>wx0+1,`fan pushes adjacent wood (vx=${wood.vx}, dx=${wood.x-wx0})`);
  assert.ok(balloon.vx>0||balloon.x>bx0+1,`fan pushes adjacent balloon (vx=${balloon.vx}, dx=${balloon.x-bx0})`);
  assert.ok(Math.abs(fan.x-fx0)<1,'fan itself stays put');
}
// (b) fire next to ice converts ice to water within 120 ticks
{
  const w=new World(4);w.spawn('fire',300,300);w.spawn('ice',350,300);
  for(let i=0;i<120;i++)w.step();
  assert.equal(w.objs.filter(o=>o.wordId==='core.ice').length,0,'ice melted');
  assert.ok(w.objs.some(o=>o.wordId==='core.water'&&o.label==='water'),'water created from ice');
}
// (c) cat moves away from adjacent fire within 20 ticks
{
  const w=new World(5);const cat=w.spawn('cat',400,300);const fire=w.spawn('fire',458,300);
  const x0=cat.x, d0=Math.hypot(cat.x-fire.x,cat.y-fire.y);
  for(let i=0;i<20;i++)w.step();
  const d1=Math.hypot(cat.x-fire.x,cat.y-fire.y);
  assert.ok(cat.x<x0-2,`cat flees left away from fire (x0=${x0}, x=${cat.x})`);
  assert.ok(d1>d0,'cat increases distance from fire');
}
// duck flees fire; creature idle-hops without fire
{
  const w=new World(8);const duck=w.spawn('duck',420,300),fire=w.spawn('fire',476,300);
  const x0=duck.x;for(let i=0;i<20;i++)w.step();assert.ok(duck.x<x0-2,'duck flees fire');
  const w2=new World(9);const cat2=w2.spawn('cat',400,430);let hopped=false;
  for(let i=0;i<120;i++){w2.step();if(cat2.vy<-100&&cat2.y>380)hopped=true}
  assert.ok(hopped,'creature idle-hops over time');
}
// rope links to nearby objects (multi-segment pull)
{
  const w=new World(10);w.spawn('rope',200,200);const anvil=w.spawn('anvil',330,200);
  for(let i=0;i<20;i++)w.step();
  assert.ok(anvil.x<330-2,`rope pulls linked anvil toward it (x=${anvil.x})`);
}
// rain droplet emitter extinguishes burning object below
{
  const w=new World(11);const wood=w.spawn('flaming wood',300,300);w.spawn('rain',300,120);
  for(let i=0;i<120;i++)w.step();
  assert.equal(wood.burning,0,'rain extinguishes burning wood');
}
// fire removed by rain in its column
{
  const w=new World(12);w.spawn('fire',300,340);w.spawn('rain',300,200);
  for(let i=0;i<40;i++)w.step();
  assert.equal(w.objs.filter(o=>o.wordId==='core.fire').length,0,'rain extinguishes fire');
}
// all core objects stay finite through chaos
{
  const w=new World(13);for(const id of Object.keys(OBJECTS))w.spawn(id.slice(5));w.spawn('giant flaming anvil');w.spawn('tiny flying balloon');
  for(let i=0;i<300;i++)w.step();
  assert.ok(w.objs.every(o=>Number.isFinite(o.x+o.y+o.vx+o.vy)),'no NaN after 300 ticks');
  assert.ok(w.objs.length<=300,'body cap holds');
}
console.log('ok core: deterministic, 20 namespaced objects, 5 adjectives, fan/ice/rain/rope/cat/duck active');
