// Shared noun -> visual inheritance rules (used by the WordNet build-time compiler and the
// lazy runtime resolver). Every baseId is an object that exists in a verified pack
// (Core, Continent, Country, Planet). Pure JS, no dependencies.

export const ARCHETYPE_DEFAULTS = {
  quadruped: 'core.cat',
  biped: 'core.scarecrow',
  wheeled: 'in.scooter',
  watercraft: 'core.boat',
  aircraft: 'core.rocket',
  container: 'in.kulhad',
  tool: 'core.anvil',
  structure: 'core.tower',
  foliage: 'core.tree',
  stone: 'core.stone',
  food: 'in.jalebi',
  furniture: 'in.charpai',
  planet: 'pilot3d.planet',
  fluid: 'core.water',
  garment: 'core.umbrella',
  rigid: 'core.crate',
};

export const ARCHETYPE_KEYWORDS = {
  quadruped: ['cat', 'dog', 'wolf', 'fox', 'lion', 'tiger', 'panther', 'leopard', 'jaguar', 'cow', 'bull', 'ox', 'horse', 'pony', 'bison', 'buffalo', 'camel', 'llama', 'alpaca', 'capybara', 'seal', 'walrus', 'koala', 'kangaroo', 'elephant', 'deer', 'stag', 'moose', 'elk', 'donkey', 'mule', 'husky', 'sheep', 'ram', 'goat', 'pig', 'boar', 'bear', 'rabbit', 'hare', 'mouse', 'rat', 'squirrel', 'beaver', 'otter', 'turtle', 'tortoise', 'frog', 'toad', 'lizard', 'dinosaur', 'mammal', 'rodent', 'primate', 'ape', 'monkey'],
  biped: ['duck', 'goose', 'swan', 'bird', 'peacock', 'pelican', 'eagle', 'hawk', 'owl', 'toucan', 'macaw', 'parrot', 'ostrich', 'emu', 'chicken', 'hen', 'rooster', 'penguin', 'human', 'person', 'man', 'woman', 'child', 'robot', 'android', 'snowman', 'scarecrow', 'character'],
  wheeled: ['cart', 'wagon', 'truck', 'pickup', 'car', 'automobile', 'tractor', 'bicycle', 'bike', 'cycle', 'scooter', 'moped', 'motorcycle', 'rickshaw', 'bus', 'train', 'locomotive', 'skateboard', 'wheelbarrow', 'tricycle', 'van', 'vehicle', 'buggy', 'carriage', 'chariot', 'bulldozer', 'excavator'],
  watercraft: ['boat', 'sailboat', 'ship', 'vessel', 'canoe', 'kayak', 'raft', 'gondola', 'felucca', 'surfboard', 'submarine', 'ferry', 'barge', 'yacht', 'dinghy', 'shipwreck'],
  aircraft: ['plane', 'airplane', 'aircraft', 'jet', 'rocket', 'spacecraft', 'spaceship', 'glider', 'vimana', 'kite', 'balloon', 'drone', 'helicopter', 'airship', 'blimp', 'zeppelin', 'satellite', 'shuttle'],
  container: ['barrel', 'bucket', 'pail', 'pot', 'kettle', 'cup', 'mug', 'goblet', 'chalice', 'bottle', 'jar', 'bowl', 'tiffin', 'tank', 'basket', 'crate', 'box', 'chest', 'vessel', 'urn', 'vase', 'jug', 'pitcher', 'flask', 'can', 'tin', 'cauldron', 'basin', 'tub', 'container', 'receptacle', 'cask', 'keg', 'vat', 'gourd', 'canteen', 'thermos', 'lunchbox', 'hamper'],
  tool: ['anvil', 'hammer', 'axe', 'hatchet', 'saw', 'knife', 'sword', 'blade', 'spear', 'lance', 'ladder', 'magnet', 'pick', 'pickaxe', 'shovel', 'spade', 'wrench', 'plunger', 'mallet', 'chisel', 'drill', 'screwdriver', 'tool', 'implement', 'weapon', 'wand', 'staff', 'needle', 'scissors', 'plow', 'plough', 'hoe', 'sickle', 'scythe', 'crowbar', 'bat', 'club', 'rope', 'cord', 'wire'],
  structure: ['house', 'cottage', 'cabin', 'hut', 'tower', 'bridge', 'tent', 'fence', 'lamp', 'lantern', 'sign', 'gate', 'arch', 'pyramid', 'obelisk', 'pillar', 'pagoda', 'well', 'wall', 'building', 'campfire', 'shelter', 'barn', 'castle', 'temple', 'monument', 'statue', 'post', 'totem', 'windmill', 'mill', 'lighthouse', 'dome', 'shed', 'palace', 'fort', 'ruin'],
  foliage: ['tree', 'plant', 'flower', 'blossom', 'sapling', 'bush', 'shrub', 'grass', 'palm', 'banyan', 'lotus', 'lily', 'cactus', 'succulent', 'fern', 'vine', 'moss', 'herb', 'leaf', 'weed', 'reed', 'rose', 'tulip', 'daisy', 'oak', 'pine', 'willow', 'maple', 'elm', 'birch', 'bamboo', 'bonsai', 'mushroom', 'fungus', 'seaweed', 'ivy', 'flora'],
  stone: ['stone', 'rock', 'boulder', 'pebble', 'brick', 'crystal', 'gem', 'mineral', 'diamond', 'jewel', 'coal', 'ore', 'sand', 'gravel', 'slate', 'marble', 'granite', 'glacier', 'iceberg', 'icicle', 'cobblestone', 'obsidian', 'quartz', 'ruby', 'emerald', 'sapphire'],
  food: ['chai', 'tea', 'coffee', 'jalebi', 'samosa', 'kulfi', 'mango', 'coconut', 'food', 'bread', 'cake', 'fruit', 'sweet', 'candy', 'rice', 'milk', 'soup', 'stew', 'pie', 'cookie', 'biscuit', 'banana', 'apple', 'orange', 'lemon', 'onion', 'potato', 'tomato', 'pepper', 'salt', 'sugar', 'honey', 'cheese', 'butter', 'egg', 'meat', 'grape', 'berry', 'nut', 'almond', 'walnut', 'pastry', 'dumpling', 'noodle', 'curry', 'sauce', 'jam', 'pickle', 'pancake', 'wafer', 'dessert', 'snack', 'meal', 'dish'],
  furniture: ['chair', 'stool', 'barstool', 'bench', 'table', 'desk', 'bed', 'charpai', 'cot', 'sofa', 'couch', 'hammock', 'shelf', 'cabinet', 'dresser', 'cupboard', 'seat', 'cradle', 'crib', 'armchair', 'rocking chair', 'furniture', 'bookcase', 'wardrobe', 'sideboard'],
  planet: ['planet', 'moon', 'star', 'asteroid', 'comet', 'sun', 'world', 'satellite', 'galaxy', 'nebula', 'meteor', 'meteorite', 'earth', 'mars', 'jupiter', 'saturn', 'venus', 'mercury', 'neptune', 'uranus', 'pluto'],
  fluid: ['water', 'rain', 'fire', 'flame', 'steam', 'smoke', 'oil', 'wind', 'cloud', 'fog', 'mist', 'mud', 'rain', 'hail', 'drizzle', 'liquid', 'fluid', 'puddle', 'wave', 'tide', 'blaze', 'ember', 'spark', 'monsoon', 'storm'],
  garment: ['shirt', 'coat', 'hat', 'cap', 'helmet', 'crown', 'turban', 'sari', 'saree', 'kurta', 'parka', 'flag', 'banner', 'umbrella', 'parasol', 'boot', 'shoe', 'sandal', 'slipper', 'flip-flop', 'scarf', 'glove', 'dress', 'skirt', 'trousers', 'jacket', 'tunic', 'mask', 'apron', 'cloak', 'sock', 'belt', 'pendant', 'necklace', 'bangle', 'bracelet', 'ring', 'garment', 'clothing', 'apparel', 'wearable', 'costume', 'robe'],
};

// Priority-ordered keyword -> baseId rules. First match wins. Anchor on word boundaries where useful.
const R = (re, baseId) => [re, baseId];
export const KEYWORD_RULES = [
  // Specific India / cultural + characterful bases first.
  R(/\b(turban|pagri|dastar)\b/, 'in.turban'),
  R(/\b(sari|saree)\b/, 'in.sari'),
  R(/\b(kurta|kameez|tunic)\b/, 'in.kurta'),
  R(/\b(sitar|veena|tanpura|lute|guitar)\b/, 'in.sitar'),
  R(/\b(harmonium|accordion|piano|organ)\b/, 'in.harmonium'),
  R(/\b(tabla|mridangam|drum|dhol|percussion)\b/, 'in.tabla'),
  R(/\b(samosa|bread|loaf|bun|pastry|dumpling|pie|cake|cookie|biscuit|pancake|wafer|snack)\b/, 'in.samosa'),
  R(/\b(jalebi|sweet|candy|dessert|confection|fritter|donut|doughnut|pastry)\b/, 'in.jalebi'),
  R(/\b(kulfi|gelato|sorbet|sherbet|ice cream|frozen dessert)\b/, 'in.kulfi'),
  R(/\b(mango|apple|banana|orange|lemon|berry|grape|pear|peach|plum|melon|citrus|fruit)\b/, 'in.mango'),
  R(/\b(coconut|almond|walnut|hazelnut|peanut|nut|kernel)\b/, 'in.coconut'),
  R(/\b(masala chai|chai|tea|coffee|espresso|latte|brew|beverage)\b/, 'in.masala-chai'),
  R(/\b(peacock|peafowl|pheasant|turkey|fowl|rooster|hen|chicken|ostrich|emu)\b/, 'in.peacock'),
  R(/\b(duck|goose|swan|gander|duckling|gosling)\b/, 'core.duck'),
  R(/\b(pelican|stork|heron|crane|flamingo|albatross|seagull|gull)\b/, 'oceania.pelican'),
  R(/\b(eagle|hawk|falcon|owl|raven|crow|magpie|kite\(bird\))\b/, 'north-america.eagle'),
  R(/\b(bird|songbird|sparrow|robin|finch|pigeon|dove|parrot|parakeet|macaw|toucan|swallow|wren|chick|fledgling|nestling)\b/, 'core.bird'),
  R(/\b(elephant|mammoth|mastodon|pachyderm)\b/, 'in.elephant'),
  R(/\b(panther|tiger|leopard|jaguar|cheetah|lion|lynx|ocelot|puma|cougar|wildcat|panther|tigress|big cat)\b/, 'asia.tiger'),
  R(/\b(camel|llama|alpaca|guanaco|vicuna|dromedary)\b/, 'africa.camel'),
  R(/\b(bison|buffalo|yak|wisent)\b/, 'north-america.bison'),
  R(/\b(kangaroo|wallaby|joey)\b/, 'oceania.kangaroo'),
  R(/\b(koala)\b/, 'oceania.koala'),
  R(/\b(penguin|puffin)\b/, 'antarctica.penguin'),
  R(/\b(wolf|husky|malamute|coyote|jackal)\b/, 'europe.wolf'),
  R(/\b(fox|vixen|cub)\b/, 'pilot3d.fox'),
  R(/\b(cow|cattle|bull|ox|calf|heifer|steer|bovine)\b/, 'pilot3d.cow'),
  R(/\b(horse|pony|stallion|mare|foal|zebra|donkey|mule|deer|stag|doe|moose|elk|reindeer|antelope|gazelle|ibex|goat|sheep|ram|ewe|lamb)\b/, 'pilot3d.horse'),
  R(/\b(cat|kitten|kitty|feline|tomcat|tabby)\b/, 'core.cat'),
  R(/\b(dog|puppy|hound|terrier|poodle|bulldog|beagle|retriever)\b/, 'europe.wolf'),
  R(/\b(mouse|rat|hamster|gerbil|vole|shrew)\b/, 'core.cat'),
  R(/\b(frog|toad|tadpole)\b/, 'core.frog'),
  R(/\b(turtle|tortoise|terrapin)\b/, 'core.turtle'),
  R(/\b(fish|salmon|trout|cod|tuna|carp|goldfish|koi|shark|minnow|sardine|herring|mackerel)\b/, 'core.fish'),
  R(/\b(snowman)\b/, 'core.snowman'),
  R(/\b(scarecrow|effigy|puppet|doll|mannequin|figure)\b/, 'core.scarecrow'),
  R(/\b(robot|android|cyborg|automaton|machine|mech)\b/, 'core.robot'),
  R(/\b(statue|sculpture|sphinx|idol|figurine|bust)\b/, 'eg.sphinx-statue'),
  R(/\b(obelisk|monolith|column|pillar|minaret)\b/, 'eg.obelisk'),
  R(/\b(pyramid|ziggurat)\b/, 'eg.pyramid-block'),
  R(/\b(totem|totem pole)\b/, 'north-america.totem-pole'),
  R(/\b(torii|torii gate|gate|gateway|portal)\b/, 'jp.torii-gate'),
  R(/\b(pagoda|shrine|temple|monastery|mosque|church|cathedral|chapel)\b/, 'jp.torii-gate'),
  R(/\b(clock tower|belfry|bell tower|spire)\b/, 'europe.clock-tower'),
  R(/\b(tower|fortress|citadel|keep|turret)\b/, 'core.tower'),
  R(/\b(windmill|watermill|mill)\b/, 'europe.windmill'),
  R(/\b(hammock)\b/, 'br.rede-hammock'),
  R(/\b(charpai|cot|daybed|bedstead|bed|cotton bed)\b/, 'in.charpai'),
  R(/\b(barstool|stool|high chair|footstool|ottoman)\b/, 'in.charpai'),
  R(/\b(chair|armchair|rocker|rocking chair|sofa|couch|bench|settle|pew)\b/, 'in.charpai'),
  R(/\b(table|desk|workbench|counter|sideboard|dresser|cabinet|cupboard|wardrobe|shelf|bookcase|furniture)\b/, 'in.charpai'),
  R(/\b(kite|patang)\b/, 'in.patang'),
  R(/\b(balloon|blimp|airship|zeppelin|dirigible)\b/, 'core.balloon'),
  R(/\b(vimana|flying palace|flying chariot)\b/, 'in.pushpaka-vimana'),
  R(/\b(airplane|aeroplane|plane|aircraft|jet|airliner|seaplane|biplane|glider|helicopter)\b/, 'core.plane'),
  R(/\b(rocket|missile|spacecraft|spaceship|starship|shuttle|booster|satellite|probe)\b/, 'core.rocket'),
  R(/\b(scooter|moped|motorbike|motorcycle|vespa|auto rickshaw|autorickshaw|tuk-tuk)\b/, 'in.scooter'),
  R(/\b(rickshaw|cycle rickshaw)\b/, 'in.cycle-rickshaw'),
  R(/\b(bicycle|bike|cycle|tricycle|unicycle|pedicab)\b/, 'in.bicycle'),
  R(/\b(bus|coach|omnibus|minibus|tram|trolleybus)\b/, 'in.bus'),
  R(/\b(train|locomotive|railcar|tramcar|railway car|metro)\b/, 'jp.bullet-train'),
  R(/\b(tractor|harvester|bulldozer|excavator|loader)\b/, 'us.tractor'),
  R(/\b(skateboard|skate|longboard)\b/, 'us.skateboard'),
  R(/\b(sled|sleigh|toboggan|dogsled)\b/, 'core.sled'),
  R(/\b(pickup|truck|lorry|van|trailer|suv|jeep|vehicle|car|automobile|sedan|taxi|cab|wagon|cart|buggy|carriage|chariot|wheelbarrow)\b/, 'in.scooter'),
  R(/\b(canoe|kayak|paddle|pirogue|dugout)\b/, 'north-america.canoe'),
  R(/\b(sailboat|yacht|dinghy|schooner|sloop|catamaran)\b/, 'core.sailboat'),
  R(/\b(boat|ship|raft|barge|ferry|gondola|felucca|tugboat|steamer|vessel|lifeboat|surfboard)\b/, 'core.boat'),
  R(/\b(gourd|calabash|bottle|canteen|flask|thermos|carafe|decanter)\b/, 'africa.gourd'),
  R(/\b(water jar|jar|amphora|urn|vase|jug|pitcher|ewer|vase)\b/, 'eg.water-jar'),
  R(/\b(brass pot|pot|cauldron|kettle|teapot|coffeepot|urn|vat)\b/, 'in.brass-pot'),
  R(/\b(kulhad|cup|mug|goblet|chalice|tumbler|beaker|goblet|teacup|wineglass|glass)\b/, 'in.kulhad'),
  R(/\b(bowl|basin|dish|platter|tray|thali|ramen bowl)\b/, 'jp.ramen-bowl'),
  R(/\b(tiffin|lunchbox|lunch box|dabba|food container|tiered box)\b/, 'in.tiffin'),
  R(/\b(bucket|pail|tub|bucketful)\b/, 'core.bucket'),
  R(/\b(barrel|cask|keg|drum\(container\)|hogshead)\b/, 'core.barrel'),
  R(/\b(crate|box|chest|trunk|crateful|carton|case|hamper|basket)\b/, 'core.crate'),
  R(/\b(katana|sword|blade|sabre|saber|rapier|dagger|knife|machete|cutlass|scimitar|broadsword)\b/, 'jp.katana'),
  R(/\b(spear|lance|javelin|pike|harpoon|trident)\b/, 'africa.spear'),
  R(/\b(lathi|staff|stick|cudgel|quarterstaff|rod|pole|wand|club|cricket bat|bat)\b/, 'in.cricket-bat'),
  R(/\b(axe|hatchet|tomahawk)\b/, 'core.anvil'),
  R(/\b(hammer|mallet|sledgehammer|anvil|forge)\b/, 'core.anvil'),
  R(/\b(ladder|stepladder|rungs)\b/, 'core.ladder'),
  R(/\b(magnet|horseshoe magnet|lodestone)\b/, 'core.magnet'),
  R(/\b(rope|cord|twine|string|cable|chain)\b/, 'core.rope'),
  R(/\b(banjo)\b/, 'us.banjo'),
  R(/\b(flute|fife|pipe|whistle|bansuri|recorder)\b/, 'in.whistle'),
  R(/\b(necklace|pendant|amulet|talisman|locket)\b/, 'in.necklace'),
  R(/\b(bangle|bracelet|anklet|cuff)\b/, 'in.bangle'),
  R(/\b(umbrella|parasol|sunshade)\b/, 'core.umbrella'),
  R(/\b(flag|banner|pennant|ensign|standard)\b/, 'core.flag'),
  R(/\b(hat|cap|helmet|crown|bonnet|fedora|cowboy hat|turban)\b/, 'us.cowboy-hat'),
  R(/\b(shoe|boot|sandal|slipper|flip-flop|sneaker|sandalwood shoe|footwear)\b/, 'br.flip-flop'),
  R(/\b(shirt|kurta|coat|jacket|cloak|dress|gown|robe|apron|tunic|sweater|cardigan|vest|sari|saree|parka|garment|clothing|apparel|costume)\b/, 'in.kurta'),
  R(/\b(handpump|hand pump|water pump|pump|faucet|spigot|standpipe)\b/, 'in.handpump'),
  R(/\b(lantern|diya|lamp|streetlamp|lamppost|oil lamp)\b/, 'core.lantern'),
  R(/\b(campfire|bonfire|fireplace|hearth)\b/, 'core.campfire'),
  R(/\b(tent|pavilion|marquee|canopy|awning|chhatri)\b/, 'core.tent'),
  R(/\b(fence|railing|paling|palisade|barrier)\b/, 'core.fence'),
  R(/\b(bridge|viaduct|overpass|footbridge|aqueduct)\b/, 'core.bridge'),
  R(/\b(sign|signpost|billboard|placard|noticeboard)\b/, 'core.sign'),
  R(/\b(house|home|cottage|cabin|hut|shack|bungalow|dwelling|building|barn|farmhouse|mansion)\b/, 'core.house'),
  R(/\b(igloo|icehouse)\b/, 'antarctica.igloo'),
  R(/\b(date palm|palm|palm tree)\b/, 'eg.date-palm'),
  R(/\b(bonsai)\b/, 'jp.bonsai'),
  R(/\b(cactus|succulent|agave|aloe|saguaro)\b/, 'north-america.cactus'),
  R(/\b(bamboo|reed|cane plant|sugarcane)\b/, 'asia.bamboo'),
  R(/\b(marigold|sunflower|daisy|tulip|rose|orchid|lotus|water lily|blossom|flower|petal|bouquet)\b/, 'in.marigold'),
  R(/\b(lotus|water lily|lily)\b/, 'in.lotus'),
  R(/\b(banyan|oak|pine|willow|maple|elm|birch|cedar|redwood|eucalyptus|acacia|baobab|tree|sapling|shrub|bush|seedling|sprout|timber|wood)\b/, 'in.banyan'),
  R(/\b(glacier|iceberg)\b/, 'antarctica.glacier-block'),
  R(/\b(cobblestone|cobble|paving stone)\b/, 'europe.cobblestone'),
  R(/\b(mudbrick|brick|adobe)\b/, 'africa.mudbrick'),
  R(/\b(crystal|gem|mineral|diamond|jewel|ruby|emerald|sapphire|quartz|obsidian)\b/, 'pilot3d.crystal'),
  R(/\b(boulder|rock|stone|pebble|gravel|cobble|ore|slate|granite|marble|limestone|sandstone|mineral|coal)\b/, 'core.stone'),
  R(/\b(ice|cube|icicle|sleet|frost|hail)\b/, 'core.ice'),
  R(/\b(water|liquid|fluid|puddle|pond|lake|river|stream|ocean|sea|wave|tide)\b/, 'core.water'),
  R(/\b(fire|flame|blaze|ember|spark|bonfire)\b/, 'core.fire'),
  R(/\b(rain|drizzle|downpour|shower|rainfall)\b/, 'core.rain'),
  R(/\b(cloud|monsoon|storm|thundercloud|overcast)\b/, 'in.monsoon-cloud'),
  R(/\b(planet|moon|asteroid|comet|meteor|meteorite|world|globe|star|sun|galaxy|nebula|satellite\(natural\))\b/, 'pilot3d.planet'),
  R(/\b(cement|concrete|plaster|clay|mortar)\b/, 'core.stone'),
];

export const BASE_ARCHETYPE = {
  'in.turban': 'garment', 'in.sari': 'garment', 'in.kurta': 'garment', 'in.necklace': 'garment', 'in.bangle': 'garment', 'core.umbrella': 'garment', 'core.flag': 'garment', 'us.cowboy-hat': 'garment', 'br.flip-flop': 'garment',
  'in.sitar': 'tool', 'in.harmonium': 'tool', 'in.tabla': 'tool', 'in.whistle': 'tool', 'us.banjo': 'tool', 'in.cricket-bat': 'tool', 'africa.spear': 'tool', 'jp.katana': 'tool', 'core.anvil': 'tool', 'core.ladder': 'tool', 'core.magnet': 'tool', 'core.rope': 'tool',
  'in.samosa': 'food', 'in.jalebi': 'food', 'in.kulfi': 'food', 'in.mango': 'food', 'in.coconut': 'food', 'in.masala-chai': 'food', 'jp.ramen-bowl': 'container',
  'in.peacock': 'biped', 'core.duck': 'biped', 'oceania.pelican': 'biped', 'north-america.eagle': 'biped', 'core.bird': 'biped', 'core.scarecrow': 'biped', 'core.snowman': 'biped', 'core.robot': 'biped',
  'in.elephant': 'quadruped', 'asia.tiger': 'quadruped', 'africa.camel': 'quadruped', 'north-america.bison': 'quadruped', 'oceania.kangaroo': 'quadruped', 'oceania.koala': 'quadruped', 'antarctica.penguin': 'biped', 'europe.wolf': 'quadruped', 'pilot3d.fox': 'quadruped', 'pilot3d.cow': 'quadruped', 'pilot3d.horse': 'quadruped', 'core.cat': 'quadruped', 'core.frog': 'quadruped', 'core.turtle': 'quadruped', 'core.fish': 'watercraft',
  'in.handpump': 'tool', 'core.sled': 'wheeled',
  'in.scooter': 'wheeled', 'in.cycle-rickshaw': 'wheeled', 'in.bicycle': 'wheeled', 'in.bus': 'wheeled', 'jp.bullet-train': 'wheeled', 'us.tractor': 'wheeled', 'us.skateboard': 'wheeled', 'core.wagon': 'wheeled',
  'north-america.canoe': 'watercraft', 'core.sailboat': 'watercraft', 'core.boat': 'watercraft',
  'in.patang': 'aircraft', 'core.balloon': 'aircraft', 'in.pushpaka-vimana': 'aircraft', 'core.plane': 'aircraft', 'core.rocket': 'aircraft',
  'africa.gourd': 'container', 'eg.water-jar': 'container', 'in.brass-pot': 'container', 'in.kulhad': 'container', 'in.tiffin': 'container', 'core.bucket': 'container', 'core.barrel': 'container', 'core.crate': 'container',
  'eg.sphinx-statue': 'structure', 'eg.obelisk': 'structure', 'eg.pyramid-block': 'structure', 'north-america.totem-pole': 'structure', 'jp.torii-gate': 'structure', 'europe.clock-tower': 'structure', 'core.tower': 'structure', 'europe.windmill': 'structure', 'core.lantern': 'structure', 'core.campfire': 'fluid', 'core.tent': 'structure', 'core.fence': 'structure', 'core.bridge': 'structure', 'core.sign': 'structure', 'core.house': 'structure', 'antarctica.igloo': 'structure',
  'in.charpai': 'furniture', 'br.rede-hammock': 'furniture',
  'eg.date-palm': 'foliage', 'jp.bonsai': 'foliage', 'north-america.cactus': 'foliage', 'asia.bamboo': 'foliage', 'in.marigold': 'foliage', 'in.lotus': 'foliage', 'in.banyan': 'foliage', 'core.tree': 'foliage',
  'antarctica.glacier-block': 'stone', 'europe.cobblestone': 'stone', 'africa.mudbrick': 'stone', 'pilot3d.crystal': 'stone', 'core.stone': 'stone', 'core.ice': 'stone',
  'core.water': 'fluid', 'core.fire': 'fluid', 'core.rain': 'fluid', 'in.monsoon-cloud': 'fluid',
};

export const BASE_MATERIAL = {
  'core.anvil': 'iron', 'core.magnet': 'iron', 'core.ladder': 'wood', 'core.rope': 'fabric', 'in.cricket-bat': 'wood', 'jp.katana': 'steel', 'africa.spear': 'wood', 'in.sitar': 'wood', 'in.harmonium': 'wood', 'us.banjo': 'wood', 'in.tabla': 'wood', 'in.whistle': 'clay',
  'in.kulhad': 'clay', 'in.brass-pot': 'steel', 'in.tiffin': 'steel', 'jp.ramen-bowl': 'clay', 'africa.gourd': 'organic', 'eg.water-jar': 'clay', 'core.bucket': 'steel', 'core.barrel': 'wood', 'core.crate': 'wood', 'core.kettle': 'iron',
  'core.house': 'wood', 'core.tower': 'stone', 'core.tent': 'fabric', 'core.fence': 'wood', 'core.bridge': 'stone', 'core.sign': 'wood', 'core.lantern': 'glass', 'europe.cobblestone': 'stone', 'eg.pyramid-block': 'stone', 'eg.obelisk': 'stone', 'eg.sphinx-statue': 'stone', 'jp.torii-gate': 'wood', 'europe.clock-tower': 'stone', 'europe.windmill': 'wood', 'antarctica.igloo': 'snow_white', 'in.charpai': 'wood', 'br.rede-hammock': 'fabric', 'core.campfire': 'wood',
  'pilot3d.crystal': 'glass', 'core.stone': 'stone', 'core.ice': 'glass', 'antarctica.glacier-block': 'glass', 'africa.mudbrick': 'clay', 'in.banyan': 'wood', 'core.tree': 'wood', 'in.marigold': 'organic', 'in.lotus': 'organic', 'north-america.cactus': 'organic', 'asia.bamboo': 'wood', 'eg.date-palm': 'wood', 'jp.bonsai': 'wood',
  'core.water': 'water', 'core.rain': 'water', 'core.fire': 'flame', 'in.monsoon-cloud': 'water', 'pilot3d.planet': 'stone',
  'in.sari': 'fabric', 'in.kurta': 'fabric', 'in.turban': 'fabric', 'core.umbrella': 'fabric', 'core.flag': 'fabric', 'us.cowboy-hat': 'fabric', 'br.flip-flop': 'rubber', 'in.necklace': 'steel', 'in.bangle': 'steel',
};

export const ARCHETYPE_TAGS = {
  quadruped: ['animal', 'creature', 'animated'],
  biped: ['animal', 'creature', 'animated'],
  wheeled: ['vehicle', 'rollable'],
  watercraft: ['vehicle', 'buoyant', 'boat'],
  aircraft: ['vehicle', 'airborne'],
  container: ['container', 'hollow'],
  tool: ['tool', 'handheld'],
  structure: ['structure', 'static'],
  foliage: ['plant', 'flammable'],
  stone: ['mineral', 'breakable'],
  food: ['edible'],
  furniture: ['furniture', 'static'],
  planet: ['celestial', 'orbital'],
  fluid: ['fluid', 'ambient'],
  garment: ['wearable', 'fabric'],
  rigid: ['prop'],
};

export const TINTS = ['#ffffff', '#f4ead8', '#dfeaf5', '#e5f1e0', '#f3e1e1', '#e8e4f2'];
export const SCALES = [0.85, 1.0, 1.15];

function hash32(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}

export function normalizeNoun(input) {
  return String(input || '').toLowerCase().replace(/[^a-z-]+/g, ' ').trim().replace(/\s+/g, ' ');
}

/** Best archetype from keyword hits in the word + WordNet ancestor gloss lemmas. */
export function archetypeFor(blob) {
  const text = ` ${String(blob).toLowerCase()} `;
  let best = 'rigid';
  let bestLen = 0;
  for (const [arch, keys] of Object.entries(ARCHETYPE_KEYWORDS)) {
    for (const key of keys) {
      if (text.includes(` ${key} `) || text.includes(` ${key}s `) || (key.length >= 6 && text.includes(` ${key} `))) {
        if (key.length > bestLen) { best = arch; bestLen = key.length; }
      }
    }
  }
  return best;
}

/** First matching specificity rule, else archetype default. */
export function baseIdFor(word, ancestorText = '') {
  const w = normalizeNoun(word);
  // The word itself always wins over inherited ancestor terms.
  for (const [re, baseId] of KEYWORD_RULES) {
    if (re.test(w)) return baseId;
  }
  const blob = `${w} ${ancestorText}`.toLowerCase();
  for (const [re, baseId] of KEYWORD_RULES) {
    if (re.test(blob)) return baseId;
  }
  return ARCHETYPE_DEFAULTS[archetypeFor(w)] ?? 'core.crate';
}

const MATERIAL_WORDS = [
  [/\b(wooden|wood|timber|oak|pine|bamboo|teak|cork)\b/, 'wood'],
  [/\b(iron|steel|metal|tin|brass|copper|bronze|aluminium|aluminum)\b/, 'steel'],
  [/\b(stone|rock|marble|granite|slate|clay|ceramic|terracotta|brick)\b/, 'stone'],
  [/\b(glass|crystal|ice)\b/, 'glass'],
  [/\b(cloth|fabric|cotton|silk|wool|linen|leather|carpet|canvas)\b/, 'fabric'],
  [/\b(rubber|plastic)\b/, 'rubber'],
];

/** Deterministic compact inheritance profile for one word. */
export function profileFor(word, ancestorText = '') {
  const w = normalizeNoun(word);
  const baseId = baseIdFor(w, ancestorText);
  const archetype = BASE_ARCHETYPE[baseId] ?? archetypeFor(`${w} ${ancestorText}`);
  const bh = hash32(baseId);
  let scale = 1.0;
  if (/\b(tiny|small|little|miniature|mini|fingerling|pebble|droplet|sapling|sprout|chick|fledgling|cub|kitten|puppy|bun|nub|pin|bead|seed)\b/.test(w)) scale = 0.8;
  if (/\b(giant|huge|enormous|colossal|massive|mammoth|whale|elephant|boulder|mountain|redwood|bus|ship|cathedral|palace|tower|storm)\b/.test(w)) scale = 1.2;
  const tags = [...(ARCHETYPE_TAGS[archetype] ?? ['prop'])];
  const addTag = (t) => { if (!tags.includes(t)) tags.push(t); };
  if (/\b(magnet|lodestone|compass)\b/.test(w)) addTag('magnetic');
  if (/\b(wooden|wood|paper|straw|grass|leaf|leaves|tree|timber|cloth|fabric|rope|cotton|bamboo|cotton)\b/.test(w)) addTag('flammable');
  if (/\b(glass|ceramic|clay|pottery|porcelain|crystal|ice|vase|cup|goblet|jar|bottle|bowl|tile)\b/.test(w)) addTag('breakable');
  if (/\b(wire|battery|motor|engine|electric|electronic|computer|radio|fan|generator)\b/.test(w)) addTag('electric');
  if (/\b(blade|knife|sword|axe|spear|dagger|saw|needle|pin|thorn|spike)\b/.test(w)) addTag('sharp');
  if (/\b(stove|torch|candle|lantern|lamp|diya|fire|flame|ember|furnace)\b/.test(w)) addTag('warm');
  if (/\b(bottle|bucket|cup|goblet|jar|pot|kettle|tank|bowl|basin|vat|tub|barrel|tiffin|kulhad)\b/.test(w)) addTag('liquid-container');
  let materialOverride = BASE_MATERIAL[baseId] ?? null;
  for (const [re, mat] of MATERIAL_WORDS) if (re.test(w)) { materialOverride = mat; break; }
  return {
    baseId,
    archetype,
    paletteTint: TINTS[bh % TINTS.length],
    scale,
    extraTags: tags.slice(0, 6),
    materialOverride,
  };
}
