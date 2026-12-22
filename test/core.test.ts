import assert from 'node:assert';
import {World,OBJECTS,ADJECTIVES} from '../src/core.ts';
assert.equal(Object.keys(OBJECTS).length,20);
assert.equal(Object.keys(ADJECTIVES).length,5);
const run=()=>{const w=new World(7);w.spawn('giant anvil');w.spawn('flaming balloon');w.spawn('heavy magnet');w.spawn('xyzzyplugh');for(let i=0;i<300;i++)w.step();return JSON.stringify(w.objs.map(o=>[o.label,Math.round(o.x*1000),Math.round(o.y*1000)]))};
assert.equal(run(),run(),'deterministic');
const w=new World(1);const u=w.spawn('flibberty');assert.equal(u.unknown,true);
const g=new World(1).spawn('giant anvil'),t=new World(1).spawn('tiny anvil');assert.ok(g.r>t.r&&g.traits.mass>t.traits.mass);
console.log('ok deterministic, 20 objects, 5 adjectives, unknown fallback');
