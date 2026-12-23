// NSTY-404: starter emergent situations (5 India + 1 per continent). Predicates are physics-based.
const zoneRight = [6.2, 3.0, 7.9, 4.5];
const engineZone = [3.7, 3.7, 4.3, 4.4];

export const SITUATIONS = {
  in: [
    {
      id: 'in.cross-flooded-street', name: 'Cross the Flooded Monsoon Street',
      description: 'Monsoon water floods the street. Get across the flooded zone without drowning the route.',
      targetNoun: null,
      predicates: [
        { type: 'water_depth_above', zone: [3.0, 3.6, 5.0, 4.5], min_depth: 6 },
        { type: 'entity_in_zone', zone: zoneRight },
      ],
    },
    {
      id: 'in.deliver-hot-chai', name: 'Deliver Hot Chai Across the Gap',
      description: 'Carry a cup of masala chai across the gap to the customer zone.',
      targetNoun: 'chai',
      predicates: [{ type: 'entity_in_zone', zone: zoneRight, word: 'chai' }],
    },
    {
      id: 'in.keep-diya-lit', name: 'Keep the Diya Lit in Wind',
      description: 'A gusty evening: keep at least one flame burning for the festival.',
      targetNoun: 'diya',
      predicates: [{ type: 'fire_count_eq', op: 'gte', value: 1 }],
    },
    {
      id: 'in.cool-overheated-engine', name: 'Cool the Overheated Engine',
      description: 'The engine block is running hot. Chill its grid cell below 5 C.',
      targetNoun: null,
      predicates: [{ type: 'temp_below', zone: engineZone, threshold: 5 }],
    },
    {
      id: 'in.rescue-stranded-cat', name: 'Rescue the Stranded Cat',
      description: 'Lead the cat to the safe zone on the far side, alive.',
      targetNoun: 'cat',
      predicates: [
        { type: 'entity_alive', word: 'cat' },
        { type: 'entity_in_zone', zone: [6.0, 3.2, 7.9, 4.5], word: 'cat' },
      ],
    },
  ],
  asia: [
    {
      id: 'asia.build-bridge', name: 'Build a Bridge Across the Monsoon Gorge',
      description: 'Place bodies across the gorge so the span is connected with gaps under 2.6 m.',
      targetNoun: null,
      predicates: [{ type: 'bridge_span_connected', zone: [1.4, 3.3, 7.0, 4.5], max_gap: 2.6 }],
    },
  ],
  africa: [
    {
      id: 'africa.campfire', name: 'Keep the Campfire Burning in the Dry Gusts',
      description: 'Sparks fly in the hot dry gusts. Keep at least one fire alive.',
      targetNoun: 'campfire',
      predicates: [{ type: 'fire_count_eq', op: 'gte', value: 1 }],
    },
  ],
  europe: [
    {
      id: 'europe.frozen-canal', name: 'Cross the Frozen Alpine Canal',
      description: 'Slide across the frozen canal to the far-bank zone.',
      targetNoun: null,
      predicates: [{ type: 'entity_in_zone', zone: zoneRight }],
    },
  ],
  north_america: [
    {
      id: 'north-america.canyon-storm', name: 'Reach the Canyon Shelter Before the Storm',
      description: 'Lightning sweeps the canyon. Get any body to the shelter zone.',
      targetNoun: null,
      predicates: [{ type: 'entity_in_zone', zone: zoneRight }],
    },
  ],
  south_america: [
    {
      id: 'south-america.rainforest-river', name: 'Float Across the Rainforest River',
      description: 'Heavy rain fills the river. Float any buoyant body to the far bank.',
      targetNoun: null,
      predicates: [{ type: 'entity_in_zone', zone: zoneRight }],
    },
  ],
  oceania: [
    {
      id: 'oceania.return-boomerang', name: 'Throw the Returning Boomerang Home',
      description: 'Throw the boomerang so it curves back into the home zone.',
      targetNoun: 'boomerang',
      predicates: [{ type: 'entity_in_zone', zone: [0.4, 3.3, 2.4, 4.5], word: 'boomerang' }],
    },
  ],
  antarctica: [
    {
      id: 'antarctica.cool-generator', name: 'Cool the Overheated Generator',
      description: 'At -25 C the generator still runs warm. Chill its cell below -20 C.',
      targetNoun: null,
      predicates: [{ type: 'temp_below', zone: engineZone, threshold: -20 }],
    },
  ],
};
