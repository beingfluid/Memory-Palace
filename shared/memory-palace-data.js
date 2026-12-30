/**
 * 🏛 Memory palace — route templates and worked examples (plain data, no DOM). Classic script (self.SNEPalaceData), also module.exports.
 * Templates are empty routes (zones and station names, no items) to rename to places the person really knows; examples are small,
 * finished palaces that show what a good image looks like. Both are SEEDS: no ids, no progress. SNEPalace.fromSeed() makes them real.
 * The images follow the rules of the method: big, odd, moving, funny, with senses and feelings, doing something to the place.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) { module.exports = api; }
  if (root) { root.SNEPalaceData = api; }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function Z(name, color, stations, notes) { return { name: name, color: color, notes: notes || '', stations: stations.map(function (s) { return typeof s === 'string' ? { name: s } : s; }) }; }
  function S(name, description, leadIn, items) {
    return { name: name, description: description || '', leadIn: leadIn || '', items: (items || []).map(function (i) { return { kind: i[0], text: i[1], detail: i[2] || '', image: i[3] || '', art: i[4] || null }; }) };
  }
  /** The small emoji picture of an item (the same shape the builder saves). */
  function A(emoji, color) { return { kind: 'emoji', emoji: emoji, color: color }; }
  // A timeline station: one EVENT item (kind point) and one DATE item (kind date). The date picture is the day peg word, the month picture
  // and the year peg word(s) of the Major system doing something at the station. ev = [text, detail, picture], dt = [month key, text, detail, picture].
  var MONTH_EMOJI = { Jan: '🧹', Feb: '❤️', Mar: '🥁', Apr: '🃏', May: '🎀', Jun: '👰', Jul: '🎆', Aug: '👑', Sep: '🔔', Oct: '🐙', Nov: '🚫', Dec: '🎄' };
  function T(name, description, leadIn, color, emoji, ev, dt) {
    return S(name, description, leadIn, [['point', ev[0], ev[1], ev[2], A(emoji, color)], ['date', dt[1], dt[2], dt[3], A(MONTH_EMOJI[dt[0]], color)]]);
  }

  var TEMPLATES = [
    { id: 'home', icon: '🏠', method: 'real', title: 'My home', blurb: '4 areas × 5 stations. Rename every station to the real spot in YOUR home, then walk it once in your head.', seed: {
      title: 'My home', method: 'real', zones: [
        Z('Entrance', 'pink', ['Front door', 'Doormat', 'Coat hooks', 'Hall mirror', 'Foot of the stairs']),
        Z('Living room', 'blue', ['Sofa', 'Coffee table', 'TV', 'Bookshelf', 'Window']),
        Z('Kitchen', 'green', ['Fridge', 'Sink', 'Stove', 'Kitchen table', 'Cupboard']),
        Z('Bedroom', 'amber', ['Bed', 'Wardrobe', 'Bedside lamp', 'Dresser', 'Curtains'])
      ] } },
    { id: 'commute', icon: '🚶', method: 'route', title: 'My commute', blurb: '12 landmarks from your door to your desk, in the order you pass them. Replace them with your real ones.', seed: {
      title: 'My commute', method: 'route', zones: [
        Z('Leaving home', 'pink', [
          S('Front door', 'The door you lock behind you every morning.'),
          S('Garden gate', 'The gate, or the last step before the street.', 'Walk out and down the path.'),
          S('Corner of the street', 'The first corner where your street meets another.', 'Follow the pavement to the end of the street.')]),
        Z('On the way', 'blue', [
          S('Bus stop or station', 'Where you wait: the sign, the bench, the platform edge.', 'Turn left and walk to the stop.'),
          S('Pedestrian crossing', 'The stripes on the road and the button you press.', 'Walk on to the crossing and cross the road.'),
          S('Bridge', 'The bridge, tunnel or underpass you pass over or under.', 'Carry on until you reach the bridge.'),
          S('Shop on the corner', 'The shop window you always glance into.', 'Cross the bridge and pass the shop on the corner.'),
          S('Park entrance', 'The gate or path into the park, or the nearest patch of green.', 'Turn right at the shop and stop at the park entrance.')]),
        Z('At work', 'green', [
          S('Building entrance', 'The doors you push open.', 'Walk on until you see your building.'),
          S('Reception', 'The desk, the badge reader and whoever sits there.', 'Go in and pass the reception.'),
          S('Lift', 'The doors, the buttons and the little mirror inside.', 'Walk to the lift and go up.'),
          S('Your desk', 'Your chair, your screen, your mug.', 'Walk down the corridor to your desk.')])
      ] } },
    { id: 'workplace', icon: '🏢', method: 'real', title: 'My workplace', blurb: 'Reception to server room: 5 areas, 20 stations you pass every day.', seed: {
      title: 'My workplace', method: 'real', zones: [
        Z('Entrance', 'pink', ['Revolving door', 'Reception desk', 'Security gate', 'Lift']),
        Z('Open space', 'blue', ['Your desk', 'Printer corner', 'Plant by the window', 'Whiteboard']),
        Z('Meeting rooms', 'green', ['Glass door', 'Big table', 'Projector screen', 'Flip chart']),
        Z('Break area', 'amber', ['Coffee machine', 'Fridge', 'Sofa', 'Notice board']),
        Z('Back office', 'teal', ['Corridor', 'Storage room', 'Server room', 'Fire exit'])
      ] } },
    { id: 'body', icon: '🧍', method: 'body', title: 'My body, head to toe', blurb: '12 stations that are always with you and never change order. Quick lists of up to 12 items.', seed: {
      title: 'My body', method: 'body', zones: [
        Z('Head', 'pink', ['Hair', 'Forehead', 'Eyes', 'Nose', 'Mouth']),
        Z('Torso', 'blue', ['Shoulders', 'Chest', 'Belly']),
        Z('Limbs', 'green', ['Hands', 'Knees', 'Feet'])
      ] } },
    { id: 'castle', icon: '🏰', method: 'imaginary', title: 'A castle I design', blurb: 'No real place left? Build a castle: picture every room first, with its colour, smell and sound, then fill it.', seed: {
      title: 'My castle', method: 'imaginary', zones: [
        Z('Gatehouse', 'pink', ['Drawbridge', 'Portcullis', 'Guard room']),
        Z('Great hall', 'blue', ['Long banquet table', 'Fireplace', 'Tapestry wall', 'Minstrels\u2019 gallery']),
        Z('Tower', 'amber', ['Spiral staircase', 'Library', 'Observatory']),
        Z('Cellars', 'slate', ['Wine barrels', 'Dungeon', 'Secret tunnel']),
        Z('Garden', 'green', ['Fountain', 'Maze entrance', 'Rose arch'])
      ] } },
    { id: 'pegs-rhyme', icon: '🔢', method: 'peg', title: 'Number pegs (rhymes) 1–10', blurb: 'The old rhyme pegs: a bun, a shoe, a tree … every item also gets its number.', seed: {
      title: 'Number pegs 1–10', method: 'peg', zones: [
        Z('Pegs', 'pink', [S('1 · Bun', 'Rhymes with one.'), S('2 · Shoe', 'Rhymes with two.'), S('3 · Tree', 'Rhymes with three.'), S('4 · Door', 'Rhymes with four.'), S('5 · Hive', 'Rhymes with five.'),
          S('6 · Sticks', 'Rhymes with six.'), S('7 · Heaven', 'Rhymes with seven.'), S('8 · Gate', 'Rhymes with eight.'), S('9 · Wine', 'Rhymes with nine.'), S('10 · Hen', 'Rhymes with ten.')])
      ] } },
    { id: 'pegs-shape', icon: '🔢', method: 'peg', title: 'Number pegs (shapes) 1–10', blurb: 'Each number looks like something: a candle for 1, a swan for 2 … every item also gets its number.', seed: {
      title: 'Number shapes 1–10', method: 'peg', zones: [
        Z('Pegs', 'blue', [S('1 · Candle', 'A straight, thin 1.'), S('2 · Swan', 'The curve of a 2.'), S('3 · Handcuffs', 'Two bumps, like a 3 lying on its side.'), S('4 · Sailboat', 'A sail like a 4.'), S('5 · Hook', 'A hook is a 5.'),
          S('6 · Golf club', 'A 6 is a club and its ball.'), S('7 · Cliff', 'The edge of a 7.'), S('8 · Snowman', 'Two balls stacked: an 8.'), S('9 · Balloon on a string', 'A 9 is a balloon.'), S('10 · Bat and ball', 'A bat and a ball: 1 and 0.')])
      ] } },
    { id: 'blank', icon: '✏️', method: 'blank', title: 'Blank', blurb: 'One empty zone. Add your own zones and stations.', seed: { title: 'My memory palace', method: 'blank', zones: [Z('Zone 1', 'pink', [])] } }
  ];

  var EXAMPLES = [
    { id: 'shopping', icon: '🛒', title: 'A shopping list in a house', blurb: 'Ten items on ten stations: the classic first palace. Read the images: size, action, smell, sound.', seed: {
      title: 'Shopping list (example)', method: 'real', topic: 'Weekly shopping list',
      description: 'Walk the route in your head, then say the items out loud without looking. Replace my images with your own: they stick best when they are yours.',
      zones: [
        Z('Entrance and living room', 'pink', [
          S('Front door', 'The first thing you meet.', '', [['list', 'Eggs', '', 'A door-sized egg blocks the doorway. You shove it, the shell cracks and warm yolk pours over your shoes with a loud wet splat.']]),
          S('Shoe rack', 'Where the shoes wait.', 'Step inside and look left.', [['list', 'Milk', '', 'Every shoe on the rack is filled to the brim with cold milk. You pick one up and it sloshes over your hand and soaks your sleeve.']]),
          S('Sofa', 'The soft one with the dent.', 'Walk into the living room.', [['list', 'Bread', '', 'The sofa is one huge warm loaf. You sink into the crusty cushions, crumbs fly everywhere and the whole room smells of fresh bread.']]),
          S('TV', 'The black screen opposite the sofa.', '', [['list', 'Bananas', '', 'A banana in a suit reads the news on TV, holding a tiny microphone. You peel its face off to turn the sound down.']])
        ]),
        Z('Kitchen', 'green', [
          S('Kitchen doorway', 'The frame between the rooms.', 'Walk through to the kitchen.', [['list', 'Rice', '', 'A waterfall of rice rushes through the doorway, rattling like heavy rain, and piles up around your knees.']]),
          S('Fridge', 'Big, white, humming.', '', [['list', 'Tomatoes', '', 'You open the fridge and tomatoes machine-gun out at you like red water balloons, splattering the wall behind you.']]),
          S('Sink', 'Under the window.', '', [['list', 'Coffee', '', 'The tap pours steaming black coffee. The kitchen smells roasted and you burn your fingers testing it.']]),
          S('Stove', 'Four black rings.', '', [['list', 'Soap', '', 'The burners blow giant lavender soap bubbles that float up and pop in your face with a stinging, flowery smell.']]),
          S('Kitchen table', 'Wooden, with a wobbly leg.', '', [['list', 'Batteries', '', 'Batteries stand on the table like little soldiers, buzzing and sparking. You touch one and get a tingling shock.']]),
          S('Window', 'Above the sink, looking at the street.', '', [['list', 'Cheese', '', 'A giant wheel of cheese rolls past the window, squeaking, with mice hanging on and waving at you.']])
        ])
      ] } },
    { id: 'planets', icon: '🪐', title: 'The planets, in order from the Sun', blurb: 'Eight stations, eight planets, one fact each. The route order IS the order from the Sun.', seed: {
      title: 'The planets (example)', method: 'real', topic: 'Order of the planets and one fact about each',
      description: 'The order of the stations is the order from the Sun, so you get the sequence for free. Say each planet and its fact as you walk.',
      zones: [
        Z('Ground floor', 'pink', [
          S('Front door', 'First station, closest to the Sun.', '', [['point', 'Mercury', 'Smallest planet and closest to the Sun. One year lasts 88 Earth days.', 'A tiny ball of silver liquid metal (mercury, like in an old thermometer) rolls fast across the doorstep. A beam of sun burns it hot and it sizzles when you flick it away.']]),
          S('Hall mirror', 'Next to the door.', '', [['point', 'Venus', 'Hottest planet, about 465 °C, because of a thick carbon dioxide atmosphere. It spins backwards.', 'A marble goddess statue (Venus) stands inside the mirror glowing like a blow torch. The glass steams up and your reflection sweats.']]),
          S('Stairs', 'Up ahead.', '', [['point', 'Earth', 'The only known planet with life. About 71 % of the surface is water.', 'The stairs are a tilting globe. You stumble over blue ocean and green land and get earth (soil) under your fingernails.']]),
          S('Lamp', 'At the top of the first flight.', '', [['point', 'Mars', 'The Red Planet, red from iron oxide. Olympus Mons is the tallest volcano in the solar system.', 'The lamp is a giant red-hot Mars chocolate bar. A little volcano on top erupts caramel that drips onto your hand.']])
        ]),
        Z('Upstairs', 'blue', [
          S('Landing window', 'First thing upstairs.', 'Climb the stairs.', [['point', 'Jupiter', 'The largest planet. Its Great Red Spot is a storm bigger than Earth.', 'A king with a gigantic crown (Jupiter, king of the gods) pushes against the window and blocks all the light. His red cloak is an angry storm with lightning.']]),
          S('Bathroom', 'Down the corridor.', '', [['point', 'Saturn', 'Famous for its rings of ice and rock. It is so light for its size that it would float in water.', 'Saturn floats in the bath like a rubber ring with a ring round its belly. You splash it and it bobs back up.']]),
          S('Bed', 'In the bedroom.', '', [['point', 'Uranus', 'An ice giant that rotates on its side. One orbit takes 84 Earth years.', 'Your bed is tipped on its side like Uranus, the sideways planet. You cling to it in icy blue-green sheets and shiver as you roll out.']]),
          S('Balcony', 'The last door, outside.', '', [['point', 'Neptune', 'The farthest planet, deep blue, with the fastest winds in the solar system.', 'A sea god (Neptune) with a trident stands on the balcony. The wind is so strong your hair lies flat sideways, and deep blue waves splash over the rail.']])
        ])
      ] } },
    { id: 'itil', icon: '🏢', title: 'ITIL 4 service value chain', blurb: 'Six activities along the route through an office. Facts in your own words are stronger than the book\u2019s words.', seed: {
      title: 'ITIL 4 service value chain (example)', method: 'real', topic: 'The six value chain activities of ITIL 4',
      description: 'Walk the building in this order: Plan, Improve, Engage, Design and transition, Obtain or build, Deliver and support.',
      zones: [
        Z('Front of the building', 'pink', [
          S('Reception', 'The first desk you reach.', '', [['definition', 'Plan', 'A shared understanding of the vision, the current state and the direction for every product and service.', 'At reception a huge PLAN unrolls across the desk like a wall-size planner. The receptionist draws a map on it with a huge red pencil.']]),
          S('Lift', 'Past the security gate.', '', [['definition', 'Improve', 'Continual improvement of products, services and practices, in all the activities.', 'The lift only goes UP. Every floor button gives it a shiny upgrade, a sign says IMPROVE, and a crowd inside applauds louder and louder.']])
        ]),
        Z('Inside', 'blue', [
          S('Open-space desk', 'Your desk.', '', [['definition', 'Engage', 'Understand what stakeholders need and keep good, open relationships with them.', 'Colleagues hold giant ears and microphones to listen. You ENGAGE with them, shaking a never-ending chain of warm hands.']]),
          S('Meeting room', 'The glass room at the end.', '', [['definition', 'Design and transition', 'Make sure products and services keep meeting expectations for quality, cost and time to market.', 'On the meeting table an architect builds a model. A door marked TRANSITION opens and the model walks through it.']]),
          S('Server room', 'Behind the cold door.', '', [['definition', 'Obtain or build', 'Service components are there when and where needed, and match the agreed specification.', 'A robot arm will build and obtain servers: it pushes server racks together like LEGO and pays for them with a shopping cart in the cold, humming room.']]),
          S('Service desk', 'Where the phone rings.', '', [['definition', 'Deliver and support', 'Services are delivered and supported as agreed and as stakeholders expect.', 'A waiter DELIVERS servers on a silver tray, smiling, while he answers the ringing phone with his other hand. A badge on his chest says SUPPORT.']])
        ])
      ] } },
    { id: 'ambedkar', icon: '📜', title: 'Dr. B. R. Ambedkar: life timeline, 1891 to 1956', blurb: 'A timeline of 44 stations from 1891 to 1956. Each station holds what happened and when. Dates become pictures with the Major system and a month key.', seed: {
      title: 'Dr. B. R. Ambedkar: life timeline (example)', method: 'real', topic: 'Timeline of the life of Dr. B. R. Ambedkar (1891 to 1956): events and dates',
      description: 'Two pictures at every station: first WHAT happened, then WHEN. Walk the route in order and say both aloud before you look. How the date pictures work (Major system): the day is a peg word (14 = TIRE, 5 = LAW), the month is a picture from the month key, and the year is one or two peg words. From 1900 on only the last two digits are used (27 = NECK, so 1927); the one 1800s year, 1891, is DOVE (18) then BOAT (91). Month key: January JANITOR, February HEART, March DRUM, April JESTER, May MAYPOLE, June BRIDE, July FIREWORKS, August EMPEROR, September SCHOOL BELL, October OCTOPUS, November NO sign, December CHRISTMAS TREE. The Plan tab of the builder has a Major system helper: type a number and it shows the peg word for every two digits. Sources: site 1 = the life timeline at drambedkar.co.in, site 2 = the timeline at history.brambedkar.in. Where they disagree, the item details say which date this palace uses. Replace my pictures with your own for the ones that do not stick. Each station also carries a ready prompt for an image model: press the 🎨 button in the Photo card of the station editor, copy the prompt into the model of your choice and add the picture it makes as the photo of the station.',
      notes: 'Where the two sources differ, and what this palace uses:\n- Born: 14 April 1891 at Mhow (both sources).\n- Mother\u2019s death: 1896 (site 1) or 1897 (site 2). It is not a station.\n- B.A.: 1912 (site 2) or 1913 (site 1). It is in the Elphinstone College details.\n- Ph.D.: both sources list 1917; Columbia conferred the degree in 1927 (Wikipedia).\n- Castes in India paper: 9 May 1916 (site 1 says May 1916).\n- Bar: 1923 (site 1) or about 1920 to 1922 (site 2).\n- Manusmriti burning: 25 December 1927 (other histories). The sites say only the second Mahad conference, December 1927.\n- Round Table Conference: opened 12 November 1930. The sites say 1930 to 1932.\n- Poona Pact: 24 September 1932. The sites say September 1932.\n- Ramabai\u2019s death: 26 May 1935 (site 1). Site 2 says 1948, which is wrong.\n- Annihilation of Caste: published 15 May 1936. Site 1 writes December 1935 for the speech and 1937 for the book; site 2 says 1936.\n- 1937 election: the Independent Labour Party won 17 seats (site 1), 15 (site 2) or 14 (Wikipedia).\n- Labour Member: 20 July 1942 (site 1).\n- Constituent Assembly: first met 9 December 1946. Site 1 puts Ambedkar\u2019s first speech in November 1946, which is before that.\n- Draft Constitution presented: 4 November 1948. Site 1 misprints the month as October.\n- Resignation as Law Minister: 27 September 1951. Site 1 gives 9 September and 11 October; site 2 says 1954.\n- Rajya Sabha: March 1952 (site 1).\n- Conversion crowd: millions (site 1) or hundreds of thousands (site 2).',
      zones: [
        Z('Front garden: childhood and school', 'pink', [
          T('Front gate', 'Your own front gate: the latch, the hinges and the gatepost.', '', 'pink', '👶',
            ['Born at Mhow', '14 April 1891, at Mhow (Mahu), an army town in the Central Provinces, now Madhya Pradesh. He was the fourteenth child of Subedar Ramji Sakpal and Bhimabai.', 'At your front gate a tiny baby in a soldier\u2019s helmet is born right out of the gatepost with a loud cry, while a bugle from the Mhow army camp blasts and the gate swings wide.'],
            ['Apr', '14 April 1891', 'Born at Mhow.', 'At your front gate a giant TIRE (14) rolls in and bursts open; out jumps a JESTER (April) juggling a white DOVE (18) that carries a golden BOAT (91) while a loud horn blares.']),
          T('Gravel path', 'Crunchy gravel between the gate and the porch.', '', 'pink', '✏️',
            ['Satara school', 'November 1900: he entered the Government High School at Satara. A teacher called Ambedkar, who liked him, is said to have given him his surname. In 1904 he moved to Elphinstone High School in Bombay; in 1907 he passed the matriculation with 382 marks out of 750.', 'A small boy kicks crunchy stones down the gravel path to a giant red school at Satara, and you watch his teacher pin a gold badge reading AMBEDKAR on his shirt.'],
            ['Nov', 'November 1900', 'Entered the Government High School at Satara.', 'A huge red NO sign (November) pours hot SAUCE (00) over the gravel path, and the burning smell of tomatoes follows you all the way.']),
          T('Porch swing', 'A wooden swing that creaks on its hooks.', '', 'pink', '💍',
            ['Marries Ramabai', '4 April 1906: married Ramabai, daughter of Bhiku Walangkar, in an early marriage arranged by the families, as was the custom. Their son Yeshwant was born in December 1912. Ramabai died on 26 May 1935.', 'On your porch swing a small wedding couple, Ramabai and the boy, swing high under a golden marigold garland while a loud brass band plays and you throw petals and laugh.'],
            ['Apr', '4 April 1906', 'Married Ramabai.', 'On your porch swing a giant loaf of RYE (4) bread rocks next to a JESTER (April) who throws salty SUSHI (06) into the air, and you smell vinegar and rice.']),
          T('Brass knocker', 'The brass knocker at eye level on your front door.', '', 'pink', '🏫',
            ['Elphinstone College', 'January 1908: entered Elphinstone College, Bombay. At a meeting in his honour K. A. Keluskar gave him his book on the life of the Buddha. He took his B.A. in 1912 (site 2) or 1913 (site 1).', 'Your brass knocker grows into a giant stone tower with ELPHINSTONE COLLEGE carved on it; the knocker bangs with a loud boom and a story of the Buddha drops into your hands.'],
            ['Jan', 'January 1908', 'Entered Elphinstone College, Bombay.', 'A giant JANITOR (January) hangs a red SOFA (08) on your brass knocker, the knocker bends, and the sofa slides down the street with a loud thump while you laugh.'])
        ], 'Childhood and school, 1891 to 1908. At every station place two pictures: what happened, then when.'),
        Z('Hallway: America and the first jobs', 'blue', [
          T('Welcome rug', 'The rug inside the door, rough under your shoes.', 'Step through the front door into the hall.', 'blue', '🗽',
            ['Columbia scholarship', 'July 1913: as a scholar of the Maharaja Gaekwad of Baroda he went to Columbia University, New York, to study political science. His father had died in Bombay in February 1913.', 'Your welcome rug lifts off like a magic carpet, flies across a roaring blue ocean and lands in New York at the base of a huge white COLUMBIA column holding a golden scroll.'],
            ['Jul', 'July 1913', 'Went to Columbia University, New York, on a Baroda scholarship.', 'Your welcome rug explodes into FIREWORKS (July) over a giant beaver DAM (13), and loud bangs echo while sparks shower your head and you laugh.']),
          T('Hall mirror', 'Tall mirror on the hall wall, with a smudge in one corner.', '', 'blue', '🎓',
            ['M.A. at Columbia', '5 June 1915: passed the M.A. at Columbia, with economics as the main subject. On the same day of the year, 5 June 1952, Columbia gave him an honorary degree.', 'In the hall mirror you wear a black graduation hat with COLUMBIA written on it, and a giant red M and a golden A leap out of the glass and hug you with a loud pop.'],
            ['Jun', '5 June 1915', 'Passed the M.A. at Columbia.', 'In the hall mirror a giant LAW (5) volume marries a BRIDE (June) to a china DOLL (15); the glass cracks with a loud crash and you jump back, laughing.']),
          T('Landline phone', 'The phone on its little shelf, with the cord that never untangles.', '', 'blue', '📄',
            ['Castes in India paper', '9 May 1916: read the paper \u201cCastes in India: Their Mechanism, Genesis and Development\u201d at Prof. Goldenweiser\u2019s anthropology seminar at Columbia. It was printed in the Indian Antiquary in May 1917 and was his first published work. Both sites list his Ph.D. under 1917; Columbia conferred it in 1927.', 'Your landline phone rings with a loud jangle and the receiver throws out a giant paper titled CASTES IN INDIA; you grab it and read it aloud to a seminar of nodding professors.'],
            ['May', '9 May 1916', 'Read the Castes in India paper at Columbia.', 'Out of your landline phone flies a giant BEE (9) that dances round a MAYPOLE (May) and balances a gold DISH (16) on its head; the receiver buzzes loudly.']),
          T('Umbrella stand', 'A tall tin stand, always dripping.', '', 'blue', '🧳',
            ['Back from London', 'June 1917: came home from London before finishing his studies, because the Baroda scholarship ended. He had joined the London School of Economics in June 1916.', 'Your umbrella stand rocks like a raft in a storm and a huge suitcase marked LONDON crashes out of it; wet papers fly everywhere and you wade home, soaked and furious.'],
            ['Jun', 'June 1917', 'Returned from London (the Baroda scholarship ended).', 'A soggy BRIDE (June) shakes her dripping veil over your umbrella stand and a yellow rubber DUCK (17) pops out, spinning and squeaking in the wet stand.']),
          T('Coat hooks', 'A row of brass hooks, heavy with coats.', '', 'blue', '🎖️',
            ['Baroda Military Secretary', 'July 1917: appointed Military Secretary to the Maharaja Gaekwad of Baroda, hoping to rise to Finance Minister, but left soon after because of the ill treatment he met for his caste.', 'On the coat hooks hangs a gold uniform from BARODA that shouts MILITARY SECRETARY; you grab it, but the hooks shove you away and the heavy uniform drops to the floor, an embarrassing sight.'],
            ['Jul', 'July 1917', 'Became Military Secretary to the Maharaja of Baroda.', 'Colourful FIREWORKS (July) burst from your coat hooks, scorching the coats, while a yellow rubber DUCK (17) hangs on a hook, hissing in the smoke.']),
          T('Staircase', 'The bottom step and the polished banister.', '', 'blue', '📚',
            ['Sydenham professor', 'November 1918: became Professor of Political Economy at Sydenham College of Commerce and Economics, Bombay. He resigned in March 1920 to return to London.', 'At the bottom of your staircase a giant professor with a long white beard shouts lessons about economics; students climb past him and he writes SYDENHAM on every step in loud, squeaking chalk while you cling to the banister.'],
            ['Nov', 'November 1918', 'Became professor at Sydenham College, Bombay.', 'A giant red NO sign (November) blocks your staircase and a white DOVE (18) flaps against it; you climb over the sign and the whole staircase shakes.'])
        ], 'America, London and the first jobs, 1913 to 1918.'),
        Z('Living room: newspaper, London and the Bar', 'green', [
          T('Tea trolley', 'A trolley with cups, piled with newspapers.', 'Walk into the living room.', 'green', '📰',
            ['Mooknayak newspaper', '31 January 1920: started the Marathi weekly Mooknayak (\u201cLeader of the Voiceless\u201d) to speak for the depressed classes. Nandram Bhatkar was its first editor; Dyander Gholap followed.', 'On your tea trolley a giant newspaper called MOOKNAYAK roars out loud like a tiger: every headline shouts, the paper shakes the cups and you cover your ears.'],
            ['Jan', '31 January 1920', 'Started the weekly Mooknayak.', 'A giant JANITOR (January) rolls a MAT (31) across your tea trolley, sniffs the hot steam through a huge red NOSE (20) and sneezes tea everywhere.']),
          T('Bookshelf', 'The wall of books you know by their colours.', '', 'green', '🎡',
            ['London again for the Bar', 'September 1920: went back to the London School of Economics and entered Gray\u2019s Inn to study for the Bar. He had resigned from Sydenham College in March 1920; on 21 and 22 March 1920 he attended the Kolhapur conference under Shahu Maharaj.', 'The bookshelf slides open into a misty London street again; you climb past thick legal volumes to a heavy gate marked THE BAR at Gray\u2019s Inn, your wet hat dripping, while Big Ben bongs loudly behind you.'],
            ['Sep', 'September 1920', 'Went back to London: LSE and Gray\u2019s Inn.', 'Your bookshelf starts ringing like a giant SCHOOL BELL (September); a huge NOSE (20) pokes out of the top shelf and blows a cloud of dust over you, loud and wet.']),
          T('Settee', 'The two-seat settee with the cushion that slides.', '', 'green', '📜',
            ['M.Sc. from London', 'June 1921: London University accepted his thesis \u201cProvincial Decentralisation of Imperial Finance in British India\u201d for the M.Sc. (Econ). In 1922 and 1923 he also studied economics at the University of Bonn.', 'On the settee sits a giant golden certificate wearing a London University gown; it bounces up and down, squashing your cushion with a loud whoomp while you laugh.'],
            ['Jun', 'June 1921', 'M.Sc. (Econ) accepted by London University.', 'A giant BRIDE (June) bounces on your settee and throws a butterfly NET (21) over you; the settee squeaks and you laugh, tangled in sticky strings.']),
          T('Fireplace mantel', 'Stone mantel above the fire with the clock and the candlesticks.', '', 'green', '💰',
            ['London D.Sc.', 'March 1923: his thesis \u201cThe Problem of the Rupee: Its Origin and Its Solution\u201d was accepted for the D.Sc. (Econ); it was published in December 1923. Called to the Bar in 1923 (site 1; site 2 says about 1920 to 1922) and back in India in April 1923.', 'On your fireplace mantel a giant silver rupee wearing a black barrister\u2019s wig and a London doctor\u2019s gown sparkles in the flames and bursts into gold sparks with a loud crackle.'],
            ['Mar', 'March 1923', 'D.Sc. (Econ) thesis on the rupee accepted.', 'On your fireplace mantel a giant DRUM (March) beats itself with a loud boom while a red-hatted GNOME (23) dances on the skin and a shower of embers jumps out of the fireplace.']),
          T('Armchair', 'Your favourite armchair by the window.', '', 'green', '🤝',
            ['Bahishkrit Hitkarini Sabha', '20 July 1924: founded the Bahishkrit Hitkarini Sabha for the uplift of the depressed classes. Its aim: educate, agitate, organise. In June 1924 he began practising at the Bombay High Court.', 'Your armchair spins in a ring of armchairs, each holding a member who shouts EDUCATE, AGITATE, ORGANISE under a giant banner reading BAHISHKRIT HITKARINI SABHA while a loud gong sounds.'],
            ['Jul', '20 July 1924', 'Founded the Bahishkrit Hitkarini Sabha.', 'Your armchair launches a giant NOSE (20) into the sky like FIREWORKS (July), and the OWNER (24) of the house waves from the seat, grinning and covered in sparks.'])
        ], 'Newspaper, London and the Bar, 1920 to 1924.'),
        Z('Kitchen: the struggle for rights', 'amber', [
          T('Kitchen sink', 'Steel sink under the window with a dripping tap.', 'Go through to the kitchen.', 'amber', '💧',
            ['Mahad Satyagraha', '20 March 1927: began the Mahad Satyagraha (Kolaba district) for the right of Dalits (then called untouchables) to draw water from the Chavdar Tank. The tank case was decided in their favour on 17 March 1937 (site 1).', 'The kitchen sink overflows with cold water from a giant tank at MAHAD; a long line of marchers pours in, splashing and laughing, and you hand each one a cup to drink in the satyagraha.'],
            ['Mar', '20 March 1927', 'Mahad Satyagraha for water from the Chavdar Tank.', 'Water pours from a giant NOSE (20) into your kitchen sink and a DRUM (March) floats on it, beaten by a giraffe with a long NECK (27), splashing everywhere.']),
          T('Fridge magnets', 'The fridge door covered in magnets and notes.', '', 'amber', '🗞️',
            ['Bahishkrit Bharat paper', '3 April 1927: started the Marathi fortnightly Bahishkrit Bharat (\u201cExcluded India\u201d) with himself as editor. It followed Mooknayak (1920).', 'Your fridge magnets pin up a giant fortnightly paper called BAHISHKRIT BHARAT; each magnet is a tiny letter that is buzzing, and you pull a headline off the fridge door and read it aloud.'],
            ['Apr', '3 April 1927', 'Started the fortnightly Bahishkrit Bharat.', 'Your fridge magnets spell MA (3) while a JESTER (April) swings from the door by a swan\u2019s long NECK (27), and the giant magnets crash to the floor with a bang.']),
          T('Stove', 'Four gas burners with a blue flame.', '', 'amber', '🔥',
            ['Burns the Manusmriti', '25 December 1927: copies of the Manusmriti were burned at the second Mahad conference as a protest against the caste order it upholds. Both sites list only \u201cDecember 1927, second conference in Mahad\u201d; the exact day is from other histories.', 'A giant old text called MANUSMRITI burns on your stove; the blue burner roars, black ash flies, the burning smell fills the kitchen and a silent crowd watches you.'],
            ['Dec', '25 December 1927', 'Burned the Manusmriti at Mahad.', 'A giant CHRISTMAS TREE (December) stands on your stove and melts into a pool of wax, with a rusty NAIL (25) in each branch and an ostrich\u2019s long NECK (27) sticking out of the top, sizzling.']),
          T('Back door', 'The door to the yard with a stiff handle.', '', 'amber', '🚪',
            ['Kalaram temple entry', '2 March 1930: began the satyagraha at the Kalaram Temple, Nashik, for the right of Dalits to enter the temple. In October 1935, at Yeola, he advised his followers to give it up.', 'Your back door opens onto the giant golden gate of the KALARAM temple; a long line of people sits down in front and sings, you push the gate but it stays shut, and a deep chant echoes from the temple.'],
            ['Mar', '2 March 1930', 'Kalaram Temple satyagraha, Nashik.', 'NOAH (2) kicks your back door open, beats a DRUM (March) and leads a giant grey MOUSE (30) inside, squeaking loudly.']),
          T('Dining table', 'A scrubbed wooden table in the corner of the kitchen where everyone sits close.', '', 'amber', '🌐',
            ['Round Table Conference', 'November 1930: the first Round Table Conference opened in London (12 November). He took part as the delegate of the Dalits in the 1930 to 1932 sessions.', 'Around your dining table a ring of giant London gentlemen in top hats argue at their ROUND TABLE CONFERENCE with a loud roar; you throw your small notebook on the table and the furious gentlemen go quiet.'],
            ['Nov', 'November 1930', 'First Round Table Conference opened in London.', 'A ring of giant grey mice, each one a MOUSE (30), sit round your dining table wearing a red NO sign (November) on a string; they hiss and squeak while you throw crumbs to calm them.']),
          T('Plate rack', 'The wooden rack with plates standing in a row.', '', 'amber', '✍️',
            ['Poona Pact', '24 September 1932: signed the Poona Pact with Gandhi, who was fasting in Yerwada jail. Ambedkar gave up the separate electorates granted in Ramsay MacDonald\u2019s Communal Award and accepted joint electorates with reserved seats. The sites say only \u201cSeptember 1932\u201d.', 'On the plate rack one empty white plate sits next to a quill and a thin Gandhi in a white cloth who is fasting; you grab the quill, slam POONA PACT in giant red ink across the plate and a loud clink echoes.'],
            ['Sep', '24 September 1932', 'Signed the Poona Pact with Gandhi.', 'On your plate rack the OWNER (24) rings a giant SCHOOL BELL (September) and a full MOON (32) drops onto a plate with a loud smash that shakes the whole rack.'])
        ], 'The struggle for rights, 1927 to 1932.'),
        Z('Study: turning points and politics', 'teal', [
          T('Photo frame', 'A framed family photo on a shelf, with a glass front that catches the light.', 'Climb the stairs to your study.', 'teal', '🥀',
            ['Ramabai dies', '26 May 1935: his wife Ramabai died, about 29 years after their marriage. Site 2 wrongly places her death in 1948.', 'Your photo frame holds Ramabai\u2019s portrait; a single white lotus petal falls on the glass and mists it, cold and silent, while you hold the frame close and cry.'],
            ['May', '26 May 1935', 'Ramabai died.', 'A giant ruler marks one INCH (26) on your photo frame; a MAYPOLE (May) grows out of the glass and a velvet MOLE (35) climbs it, shaking dust onto your hands.']),
          T('Globe', 'A big spinning globe on a wooden stand.', '', 'teal', '🌍',
            ['Yeola vow', '13 October 1935: at the Yeola conference, Nashik district, he told the Dalits to leave Hinduism and said: \u201cI was born a Hindu but I will not die a Hindu.\u201d He kept the promise on 14 October 1956.', 'You spin the giant globe until it stops at YEOLA in Nashik, and a loud voice thunders from it: \u201cI was born a Hindu but I will not die a Hindu\u201d; the globe shakes and glows orange.'],
            ['Oct', '13 October 1935', 'Yeola: \u201cI will not die a Hindu.\u201d', 'You spin the giant globe until a beaver DAM (13) bursts and an orange OCTOPUS (October) squirts out holding a tiny MOLE (35) in every arm, dripping and laughing.']),
          T('Typewriter', 'An old typewriter with round keys that clatter at every line.', '', 'teal', '⌨️',
            ['Annihilation of Caste', '15 May 1936: published \u201cAnnihilation of Caste\u201d, the speech he wrote for the Jat-Pat-Todak Mandal\u2019s Lahore conference. The Mandal cancelled the conference because his thoughts were too radical. (Site 1: speech December 1935, book 1937; site 2 says 1936.)', 'Your typewriter types ANNIHILATION OF CASTE in giant letters, then a hammer smashes the machine and the keys burst out with a loud bang; you pull the last page out and hold it high.'],
            ['May', '15 May 1936', 'Published Annihilation of Caste.', 'Your typewriter types by itself: a china DOLL (15) hammers the keys while a MAYPOLE (May) dances out of the carriage and a giant MATCH (36) strikes itself with a loud hiss.']),
          T('Desk lamp', 'A green-shaded lamp with a pull cord.', '', 'teal', '🚩',
            ['Independent Labour Party', 'August 1936: founded the Independent Labour Party in Bombay, a strong opposition party in the Legislative Council.', 'Your desk lamp splits into a crowd of lamps that dance out in red hats, shouting INDEPENDENT LABOUR PARTY, and the giant leader lamp glows and keeps humming.'],
            ['Aug', 'August 1936', 'Founded the Independent Labour Party.', 'An EMPEROR (August) in a golden crown stands on your desk lamp and strikes a giant MATCH (36) to light it; the flame roars and the room smells of burning wax.']),
          T('Pigeonholes', 'A wall of small wooden slots for letters and papers.', '', 'teal', '🗳️',
            ['Wins Bombay election', '17 February 1937: in the first elections under the Government of India Act 1935 he was elected to the Bombay Legislative Assembly. His Independent Labour Party won 17 seats (site 1), 15 (site 2) or 14 (Wikipedia).', 'Pigeons in every pigeonhole of your letter wall flap up and drop red ballot papers into a giant box marked BOMBAY ELECTION; the box bursts open and you win with a cheer.'],
            ['Feb', '17 February 1937', 'Elected to the Bombay Legislative Assembly.', 'Every pigeonhole holds a yellow rubber DUCK (17) clutching a red velvet HEART (February), and a giant MUG (37) of hot tea tumbles out and splashes you.']),
          T('Swivel chair', 'A black chair that squeaks as it spins.', '', 'teal', '🎩',
            ['Viceroy\u2019s Labour Member', 'July 1942: joined the Viceroy\u2019s Executive Council as Labour Member (20 July per site 1), until 1946. In 1942 he also founded the All India Scheduled Castes Federation (April, Nagpur, per site 1).', 'A giant VICEROY in a feathered hat spins you round and round on your swivel chair and pins a badge reading LABOUR MEMBER on your chest, while a loud trumpet blares.'],
            ['Jul', 'July 1942', 'Joined the Viceroy\u2019s Council as Labour Member.', 'Your swivel chair spins like a carousel and throws FIREWORKS (July) into a heavy RAIN (42), hissing and sizzling where the sparks hit the water, while you laugh.'])
        ], 'Turning points and politics, 1935 to 1942.'),
        Z('Office: the Constitution', 'orange', [
          T('Notice board', 'A cork board by the entrance of your workplace, covered in notices.', 'Drive to your office.', 'orange', '🎒',
            ['Siddharth College', '20 June 1946: Siddharth College of Arts and Science started in Bombay (site 1 also lists its opening in April 1946). It belonged to the People\u2019s Education Society, founded in July 1944 (site 1) or 1945 (site 2).', 'On the notice board a giant college grows out of the cork with SIDDHARTH painted in red letters; students climb out of every notice, shouting with joy, and you pin your own name on the door.'],
            ['Jun', '20 June 1946', 'Siddharth College started in Bombay.', 'A giant NOSE (20) is pinned to the notice board with a BRIDE (June) veil, and a huge ROACH (46) crawls over it; you swat the roach and it bursts with a loud crunch.']),
          T('Projector screen', 'The big white screen in the meeting room, with a projector humming.', '', 'orange', '🏛️',
            ['Constituent Assembly', '9 December 1946: the Constituent Assembly of India met for the first time. Ambedkar was one of its members (site 2: elected for Bengal at first). Site 1 puts his first speech in November 1946, before the Assembly met, so treat that month with care.', 'On the projector screen hundreds of people in white hats fill a giant round hall called the CONSTITUENT ASSEMBLY; they all stand up and clap with a loud roar as you walk in and the screen shakes.'],
            ['Dec', '9 December 1946', 'The Constituent Assembly met for the first time.', 'A giant BEE (9) flies across the projector screen, lands on a CHRISTMAS TREE (December) and stings a ROACH (46) that falls off with a loud thud; you clap and cheer.']),
          T('Flagpole', 'The flagpole outside the entrance with the cloth slapping in the wind.', '', 'orange', '🇮🇳',
            ['First Law Minister', '15 August 1947: India became independent and Ambedkar joined Nehru\u2019s cabinet as the first Law Minister. He held the post until he resigned in September 1951.', 'Up the flagpole climbs a giant figure in a black robe who hoists the tricolour flag of India and hangs the sign FIRST LAW MINISTER on it; you salute while the flag flaps with a loud crack.'],
            ['Aug', '15 August 1947', 'India became independent: first Law Minister.', 'A giant DOLL (15) climbs the flagpole with an EMPEROR (August) on her shoulders and plants a huge ROCK (47) at the top instead of a flag; you watch with a loud cheer in your ears.']),
          T('Gavel', 'A wooden gavel on the chairman\u2019s block.', '', 'orange', '🔨',
            ['Drafting Committee chairman', '29 August 1947: the Drafting Committee of the Constituent Assembly elected him as its chairman. He completed the draft of the Constitution in February 1948.', 'You grab a giant gavel and hit a stack of loose sheets so hard that they stack themselves into a thick DRAFT; the whole DRAFTING COMMITTEE stands up and cheers as you sit, proud, in the CHAIRMAN seat with a loud bang.'],
            ['Aug', '29 August 1947', 'Elected chairman of the Drafting Committee.', 'You grab a gavel whose head is a huge door KNOB (29) and hit a giant ROCK (47) on the table; an EMPEROR (August) falls off his throne with a loud crash.']),
          T('Reception flowers', 'A big bunch of fresh flowers in a tall glass on the front desk.', '', 'orange', '💐',
            ['Marries Sharada Kabir', '15 April 1948: second marriage, to Dr. Sharada Kabir (later called Savita Ambedkar), in Delhi.', 'Out of the reception flowers a gentleman in a white suit steps forward and marries a golden lady called SHARADA KABIR; confetti bursts over them and the happy couple dances while you hold the bouquet.'],
            ['Apr', '15 April 1948', 'Married Dr. Sharada Kabir.', 'A china DOLL (15) and a JESTER (April) dance among the reception flowers, spraying petals up at a giant ROOF (48) that floats off the building, and the sweet smell fills your whole office.']),
          T('Printer', 'The shared printer that hums and spits out pages.', '', 'orange', '🖨️',
            ['Presents the Draft Constitution', '4 November 1948: presented the Draft Constitution to the Constituent Assembly (site 1 misprints the month as October). He had finished the draft in February 1948.', 'Your printer prints a giant glowing DRAFT CONSTITUTION and slides it across the room to a hall of members; it is humming, you lift it up and present it with both hands, proud and nervous.'],
            ['Nov', '4 November 1948', 'Presented the Draft Constitution.', 'Your printer throws slices of RYE (4) bread across the room, each stamped with a red NO sign (November), and a giant ROOF (48) rises from its tray with a loud hum.']),
          T('Rubber stamp', 'A heavy rubber stamp and its red ink pad at the registry desk.', '', 'orange', '📘',
            ['Constitution adopted', '26 November 1949: the Constituent Assembly adopted the Constitution of India. It came into force on 26 January 1950.', 'A giant rubber stamp smashes down on the CONSTITUTION OF INDIA and stamps ADOPTED in red ink across every page; the loud thud shakes the whole registry and you cheer.'],
            ['Nov', '26 November 1949', 'The Constitution was adopted.', 'A giant rubber stamp smashes down on a red NO sign (November), flattening one INCH (26) of thick ROPE (49) with a loud thump and splattering ink all over your hand.']),
          T('Filing cabinet', 'A grey metal cabinet with four drawers that screech.', '', 'orange', '🗂️',
            ['Hindu Code Bill', '5 February 1951: as Law Minister he introduced the Hindu Code Bill in Parliament, a reform of Hindu personal law. Site 1 notes that Nehru declared his government would stand or fall with it.', 'A fat folder marked HINDU CODE BILL jumps out of the filing cabinet and bounces onto the floor with a loud slap; you chase it, but a shut drawer pins it down like a paperweight.'],
            ['Feb', '5 February 1951', 'Introduced the Hindu Code Bill.', 'Every drawer of the filing cabinet screeches open: a LAW (5) volume flies out with a red HEART (February) beating on its cover and a giant LID (51) slams shut on your fingers with a loud screech.']),
          T('Fire exit', 'The green EXIT sign and the heavy bar door at the end of the corridor.', '', 'orange', '🛑',
            ['Resigns as Law Minister', '27 September 1951: resigned from Nehru\u2019s cabinet after the Hindu Code Bill lost the government\u2019s support. Site 1 gives 9 September (resignation) and 11 October (left the cabinet); site 2 wrongly says 1954.', 'You storm out through the exit, tear a badge marked LAW MINISTER off your chest and throw it down; a giant sign reading RESIGNS flashes above the door while the loud buzzer rings and echoes.'],
            ['Sep', '27 September 1951', 'Resigned as Law Minister.', 'You run to the exit, but a flamingo\u2019s long NECK (27) blocks it and a giant SCHOOL BELL (September) rings with a deafening clang; you raise a saucepan LID (51) to shield your ears.'])
        ], 'The Constitution, 1946 to 1951.'),
        Z('Back garden: the last years', 'slate', [
          T('Padlocked shed', 'The garden shed with a rusty padlock on the door.', 'Step out into the back garden.', 'slate', '😞',
            ['Loses the election', 'January 1952: lost the first Lok Sabha election to the Congress candidate N. S. Kajrolkar. In March 1952 (site 1) he entered the Rajya Sabha as a member for Bombay.', 'Giant voting slips, all crossed out in red, cover the padlocked shed; you pull at the door but a huge hand shuts it, and you cry as you lose the ELECTION.'],
            ['Jan', 'January 1952', 'Lost the first Lok Sabha election.', 'A giant JANITOR (January) seals the padlocked shed with a huge key while a roaring LION (52) inside shakes the walls, and you can hear every growl.']),
          T('Flower arch', 'A wooden arch covered in red roses over the path.', '', 'slate', '🏅',
            ['Columbia honorary degree', '5 June 1952: Columbia University gave him an honorary LL.D. in New York (site 1: at a special convocation in its Bi-Centennial Celebrations), 37 years to the day after his M.A. (5 June 1915). He left Bombay on 1 June and was back on 16 June.', 'Under the flower arch of red roses a giant COLUMBIA professor in a gown hugs you and hangs a golden HONORARY DEGREE over your shoulders; the crowd claps and a loud trumpet sounds.'],
            ['Jun', '5 June 1952', 'Columbia University gave him an honorary LL.D.', 'Under the flower arch a giant LAW (5) volume marries a BRIDE (June) to a LION (52) in a top hat; thorns tear your sleeve and the crowd roars.']),
          T('Tram stop', 'The glass shelter at the end of the road, with a timetable and a bench.', '', 'slate', '☸️',
            ['Rangoon Buddhist conference', 'December 1954: delegate at the 3rd World Buddhist Conference in Rangoon. Earlier he went to Colombo as a delegate to the World Buddhist Conference (December 1950) and to Rangoon for Buddha Jayanti (May 1954).', 'At the tram stop a golden pagoda slides in on rails and its door opens; hundreds of monks in orange robes step out with a loud chant, and you wave a ticket for the BUDDHIST CONFERENCE in RANGOON.'],
            ['Dec', 'December 1954', 'Rangoon: 3rd World Buddhist Conference.', 'At the lonely tram stop a giant CHRISTMAS TREE (December) rips off one LAYER (54) after another like an onion, and you cry from the sharp smell.']),
          T('Beehive', 'A white wooden beehive at the bottom of the garden, humming.', '', 'slate', '🌸',
            ['Bharatiya Bauddha Mahasabha', 'May 1955: founded the Bharatiya Bauddha Mahasabha (the Buddhist Society of India).', 'Out of the beehive pour thousands of golden bees that hum a calm chant and weave a giant white lotus labelled BHARATIYA BAUDDHA MAHASABHA that grows until it covers the whole garden while you watch.'],
            ['May', 'May 1955', 'Founded the Bharatiya Bauddha Mahasabha.', 'A swarm from the beehive builds a MAYPOLE (May) out of honeycomb and dances round it with a giant white LILY (55), buzzing so loudly that your ears sting.']),
          T('Deckchair', 'A striped deckchair on the lawn.', '', 'slate', '📖',
            ['Buddha book completed', 'February 1956: finished the manuscript of \u201cThe Buddha and His Dhamma\u201d and wrote its preface on 15 March 1956. It was published after his death.', 'On your deckchair a calm Buddha dictates a huge golden BOOK, page after page, until it is completed and grows so big that it pushes you off the chair; you laugh and clap.'],
            ['Feb', 'February 1956', 'Finished The Buddha and His Dhamma.', 'Your deckchair folds up and squeezes you with a huge red HEART (February) while a dog on a LEASH (56) pulls it across the lawn, and the canvas rips with a loud crack.']),
          T('Bodhi tree', 'The big old tree with wide heart-shaped leaves.', '', 'slate', '🙏',
            ['Embraces Buddhism', '14 October 1956: embraced Buddhism at a ceremony in Nagpur (now Deekshabhoomi) and gave his followers 22 vows. Site 1 says millions of followers took part, site 2 says hundreds of thousands.', 'Under the bodhi tree you hug a calm Buddha statue and EMBRACE BUDDHISM while a huge crowd in white clothes pours in; the chanting is loud and the 22 vows ring out across the field.'],
            ['Oct', '14 October 1956', 'Embraced Buddhism at Nagpur.', 'A giant TIRE (14) swings from the bodhi tree like a hammock, an orange OCTOPUS (October) sits inside holding a LEASH (56), and you hear a soft hum under the branches.']),
          T('Garden hillock', 'A small grassy mound with stones on top, like a tiny mountain.', '', 'slate', '⚖️',
            ['Buddha or Karl Marx', '20 November 1956: at the 4th World Buddhist Conference in Kathmandu he gave the speech \u201cBuddha or Karl Marx\u201d.', 'On the garden hillock a giant Buddha and a bearded KARL MARX wrestle, shouting; you stand between them holding a sign BUDDHA OR KARL MARX, and the hillock shakes with a loud roar of the crowd.'],
            ['Nov', '20 November 1956', 'Gave the speech \u201cBuddha or Karl Marx\u201d at Kathmandu.', 'On the garden hillock a huge NOSE (20) sniffs a red NO sign (November) and sneezes it down the slope, while you hold the end of a LEASH (56) and slide after it.']),
          T('Street light', 'The old street lamp at the end of the lane, with a glass lantern.', '', 'slate', '🕯️',
            ['Mahaparinirvan in Delhi', '6 December 1956: died (Mahaparinirvan) at his home, 26 Alipore Road, New Delhi. Cremated on 7 December at Dadar Chowpatty, Bombay, now Chaitya Bhoomi.', 'At dusk the street light slowly dims and its glass lantern falls to the ground; a calm Buddha in a golden robe lies down beneath a sign reading MAHAPARINIRVAN IN DELHI while a soft white mist rises and you stand in silence.'],
            ['Dec', '6 December 1956', 'Mahaparinirvan in New Delhi.', 'A giant SHOE (6) spins slowly round the street light, which flickers like a CHRISTMAS TREE (December), and a dog on a LEASH (56) lets out a loud howl in the cold air while you shiver.'])
        ], 'The last years, 1952 to 1956.')
      ] } }
  ];

  // ── ready prompts for an image model: one for every station of the Ambedkar example ─────────────────
  /** The style line of every prompt (the same words as SNEPalaceArt.PROMPT_STYLE, which writes the automatic prompts). */
  var PROMPT_STYLE = 'Style: vivid storybook illustration with bold colours, a widescreen landscape scene with one clear focal point, no watermark. Stylised characters, never a portrait or likeness of a real person.';
  /**
   * One prompt: the style line, the place, the event, the date as playful objects and a lettering rule. The texts have no digits, no names
   * of real people and no "you". Words in the picture are asked for only where a quoted word or letter is named, and then only those.
   */
  function amb(place, event, date) {
    var quoted = /"/.test(place + event + date);
    return [PROMPT_STYLE, 'Place: ' + place, 'Event (respectful tone, no caricature): ' + event,
      'Date, shown only as playful objects: ' + date,
      'Show the event and the date objects together in one picture, with the event as the main focus.',
      quoted ? 'Lettering: only the quoted letters and words, spelled exactly. No numbers.' : 'Lettering: none. No numbers.'].join('\n');
  }
  var AMBEDKAR_PROMPTS = {
    'Front gate': amb('A front gate with a latch, hinges and a stone gatepost.',
      'A tiny baby in an oversized soldier\u2019s helmet is born right out of the gatepost with a loud cry, while a bugle from an army camp blasts and the gate swings wide.',
      'A giant tire rolls in at the gate and bursts open; out jumps a jester juggling a white dove that carries a small golden boat.'),
    'Gravel path': amb('A crunchy gravel path between the gate and the porch.',
      'A small boy kicks crunchy stones down the gravel path to a giant red school, and his teacher pins a gold badge on his shirt.',
      'A huge red prohibition sign (a circle with a diagonal bar) pours hot red sauce over the gravel path.'),
    'Porch swing': amb('A wooden porch swing that creaks on its hooks.',
      'On the porch swing a young couple in traditional wedding clothes swing high under a golden marigold garland while a loud brass band plays and petals fly.',
      'A loaf of rye bread rides the swing next to a jester, who throws pieces of sushi into the air.'),
    'Brass knocker': amb('A brass knocker at eye level on a front door.',
      'The brass knocker grows into a giant stone college tower and bangs with a loud boom, and a golden storybook about the Buddha drops into the hands of a young student.',
      'A janitor hangs a big red sofa on the knocker and slides away.'),
    'Welcome rug': amb('A rough welcome rug inside the front door.',
      'The welcome rug lifts off like a magic carpet, flies across a roaring blue ocean and lands in New York at the base of a huge white column that holds a golden scroll.',
      'Fireworks explode above a little beaver dam at the end of the flight.'),
    'Hall mirror': amb('A tall mirror on the hall wall, with a smudge in one corner.',
      'In the hall mirror a student in a black graduation hat is hugged by a giant red "M" and a golden "A" that leap out of the glass with a loud pop.',
      'A heavy law book marries a bride to a china doll, and the glass of the mirror cracks.'),
    'Landline phone': amb('An old landline phone on a little shelf, with a cord that never untangles.',
      'The phone rings with a loud jangle and the receiver throws out a giant rolled paper, which a young man reads aloud to a seminar of nodding professors.',
      'A giant bee circles a maypole and balances a gold dish on its head.'),
    'Umbrella stand': amb('A tall tin umbrella stand that is always dripping.',
      'The umbrella stand rocks like a raft in a storm and a huge battered suitcase crashes out of it; wet papers fly everywhere while a soaked young scholar wades home.',
      'A soggy bride shakes her veil beside a yellow rubber duck that floats in the puddle.'),
    'Coat hooks': amb('A row of brass coat hooks, heavy with coats.',
      'A gold braided uniform hangs on the coat hooks; a hand reaches for it, but the hooks shove the hand away and the heavy uniform drops to the floor.',
      'Fireworks burst above the hooks and a yellow rubber duck bobs on the floor.'),
    'Staircase': amb('The bottom step of a staircase with a polished banister.',
      'A giant professor with a long white beard writes lessons about economics in chalk on every step while students climb past him and a small stylised person clings to the banister.',
      'A red prohibition sign (a circle with a diagonal bar) blocks the staircase, and a white dove sits on top of it.'),
    'Tea trolley': amb('A tea trolley with cups, piled with newspapers.',
      'On the tea trolley a giant newspaper with the masthead "MOOKNAYAK" roars out loud like a tiger: every headline shouts and the paper shakes the cups.',
      'A janitor rolls up a mat and sniffs the steam with a huge red nose, which sneezes tea everywhere.'),
    'Bookshelf': amb('A tall bookshelf, a wall of books known by their colours.',
      'The bookshelf slides open onto a misty London street; a man in a wet hat climbs past thick legal volumes to a heavy old gate under a famous clock tower.',
      'The bookshelf rings like a school bell, and a huge nose blows the dust off the books.'),
    'Settee': amb('A two-seat settee with a cushion that slides.',
      'A giant golden certificate wearing a university gown sits on the settee and bounces up and down, squashing the cushion while a small person laughs.',
      'A bride bounces on the settee next to a big butterfly net.'),
    'Fireplace mantel': amb('A stone mantel above a fireplace, with a clock and candlesticks.',
      'On the fireplace mantel a giant silver rupee coin wearing a black barrister\u2019s wig and a doctor\u2019s gown sparkles in the flames and bursts into gold sparks.',
      'A big drum beats itself on the mantel while a gnome in a red hat dances in the embers.'),
    'Armchair': amb('A favourite armchair by the window.',
      'The armchair spins in a ring of armchairs, each one holding a member who raises a fist under a giant banner while a loud gong sounds.',
      'The armchair launches a giant nose into the sky like fireworks, and the owner of the house waves from the window.'),
    'Kitchen sink': amb('A steel kitchen sink under the window, with a dripping tap.',
      'The kitchen sink overflows with cold water from a giant tank; a long line of marchers pours in, splashing and laughing, and a small person hands each one a cup to drink.',
      'Water gushes from a giant nose, a drum floats on the water, and a giraffe stretches its long neck over the sink.'),
    'Fridge magnets': amb('A fridge door covered in magnets and notes.',
      'The fridge magnets pin up a giant fortnightly newspaper; each magnet is a tiny buzzing letter, and a small person pulls a headline off the fridge door and reads it aloud.',
      'Magnets on the fridge spell "MA" while a jester swings from the long neck of a swan.'),
    'Stove': amb('A stove with four gas burners and a blue flame.',
      'A giant old book burns on the stove; the blue burner roars, black ash flies, the burning smell fills the kitchen and a silent crowd watches.',
      'A Christmas tree melts into wax with a rusty nail in each branch, and an ostrich stretches its long neck beside it.'),
    'Back door': amb('A back door to the yard with a stiff handle.',
      'The back door opens onto the giant golden gate of a temple; a long line of people sits down in front of it and sings, and the gate stays shut while a deep chant echoes from inside.',
      'Noah with a small ark kicks the door, beats a drum and leads a giant grey mouse on a string.'),
    'Dining table': amb('A scrubbed wooden table in the corner of the kitchen, where everyone sits close.',
      'A ring of giant gentlemen in top hats argue with a loud roar around a round table; a small notebook is thrown on the table and the furious gentlemen go quiet.',
      'Grey mice crowd the table, each one wearing a small red prohibition sign (a circle with a diagonal bar) and nibbling crumbs.'),
    'Plate rack': amb('A wooden rack with plates standing in a row.',
      'On the plate rack one empty white plate sits next to a quill and a thin man in a white cloth who is fasting; a hand grabs the quill and slams giant red ink across the plate with a loud clink.',
      'The owner of the house rings a school bell while a full moon drops onto the empty plate.'),
    'Photo frame': amb('A framed family photo on a shelf, with a glass front that catches the light.',
      'The photo frame holds a stylised portrait of a gentle woman; a single white lotus petal falls on the glass and mists it, cold and silent, while a small person holds the frame close and cries.',
      'A giant ruler with unlabelled tick marks measures one inch of the frame while a maypole grows out of the glass and a velvet mole peeks out.'),
    'Globe': amb('A big spinning globe on a wooden stand.',
      'A small person spins the giant globe until it stops at one small town; a loud voice thunders from it and the globe shakes and glows orange.',
      'A beaver dam bursts open and an orange octopus holds a few tiny moles in its arms.'),
    'Typewriter': amb('An old typewriter with round keys that clatter at every line.',
      'The typewriter types a giant page, then a hammer smashes the machine and the keys burst out with a loud bang; the last page is pulled out and held high.',
      'A china doll hammers the keys beside a maypole, and a giant match strikes itself.'),
    'Desk lamp': amb('A green-shaded desk lamp with a pull cord.',
      'The desk lamp splits into a crowd of lamps that dance out in red hats, while the giant leader lamp glows and keeps humming.',
      'An emperor lights a giant match above the lamp.'),
    'Pigeonholes': amb('A wall of small wooden slots for letters and papers.',
      'Pigeons in every pigeonhole flap up and drop red ballot papers into a giant box; the box bursts open and the crowd cheers.',
      'Yellow rubber ducks clutch red velvet hearts in the pigeonholes, next to a giant mug of tea.'),
    'Swivel chair': amb('A black swivel chair that squeaks as it spins.',
      'A giant colonial viceroy in a feathered hat spins a small person round and round on the swivel chair and pins a badge on the chest while a loud trumpet blares.',
      'The chair spins like a carousel while fireworks burst into heavy rain.'),
    'Notice board': amb('A cork board by the entrance of a workplace, covered in notices.',
      'On the notice board a giant college grows out of the cork; students climb out of every notice, shouting with joy, and a small person pins a note on the door.',
      'A giant nose is pinned to the board with a bride\u2019s veil, and a huge roach crawls across the cork.'),
    'Projector screen': amb('The big white screen of a meeting room, with a projector humming.',
      'On the projector screen hundreds of people in white hats fill a giant round hall; they all stand up and clap with a loud roar and the screen shakes.',
      'A giant bee lands on a Christmas tree and stings a huge roach.'),
    'Flagpole': amb('A flagpole outside the entrance, with the cloth slapping in the wind.',
      'Up the flagpole climbs a giant figure in a black lawyer\u2019s robe who hoists a saffron, white and green flag with a blue wheel in the middle, while a pair of scales of justice hangs beside it and the flag flaps with a loud crack.',
      'A giant doll with an emperor on its shoulders plants a huge rock above the flag.'),
    'Gavel': amb('A wooden gavel on the chairman\u2019s block.',
      'A giant gavel hits a stack of loose sheets so hard that they stack themselves into a thick bound draft; a whole committee stands up and cheers as the chairman sits proudly with a loud bang.',
      'The head of the gavel is a door knob that hits a giant rock, and an emperor falls off his throne.'),
    'Reception flowers': amb('A big bunch of fresh flowers in a tall glass on the front desk.',
      'Out of the reception flowers a gentleman in a white suit steps forward and marries a lady in a golden sari; confetti bursts over them and the happy couple dances.',
      'A china doll and a jester spray petals at a floating roof.'),
    'Printer': amb('A shared printer that hums and spits out pages.',
      'The printer prints a giant glowing bound document and slides it across the room to a hall of members; it is humming, and a small person lifts it up and presents it with both hands, proud and nervous.',
      'Slices of rye bread stamped with a red prohibition sign (a circle with a diagonal bar) fly out of the printer under a giant roof.'),
    'Rubber stamp': amb('A heavy rubber stamp and a red ink pad at the registry desk.',
      'A giant rubber stamp smashes down on a huge blue book and stamps "ADOPTED" in red ink across every page; the loud thud shakes the whole registry.',
      'The stamp flattens a thick rope that is one inch wide on top of a red prohibition sign (a circle with a diagonal bar).'),
    'Filing cabinet': amb('A grey metal filing cabinet with drawers that screech.',
      'A fat folder jumps out of the filing cabinet and bounces onto the floor with a loud slap; a small person chases it, but a shut drawer pins it down like a paperweight.',
      'A heavy law book with a red heart on its cover sits on the cabinet, and a giant lid slams shut over it.'),
    'Fire exit': amb('A green exit sign with a running-figure pictogram above a heavy bar door at the end of a corridor.',
      'A man in a dark coat storms out through the exit, tears a badge off his chest and throws it down; a light flashes above the door while a loud buzzer rings and echoes.',
      'A flamingo stretches its long neck across the doorway, a school bell rings and a heavy saucepan lid drops from above.'),
    'Padlocked shed': amb('A garden shed with a rusty padlock on the door.',
      'Giant voting slips, all crossed out in red, cover the padlocked shed; a small person pulls at the door but a huge hand shuts it, and the person cries.',
      'A janitor seals the shed with a huge key while a lion roars beside it.'),
    'Flower arch': amb('A wooden arch covered in red roses over the path.',
      'Under the flower arch of red roses a giant professor in a gown hugs a small person and hangs a golden medal and a scroll over the shoulders; the crowd claps and a loud trumpet sounds.',
      'A heavy law book marries a bride to a lion in a top hat under the arch.'),
    'Tram stop': amb('A glass shelter at the end of the road, with a timetable and a bench.',
      'At the tram stop a golden pagoda slides in on rails and its door opens; hundreds of monks in orange robes step out with a loud chant, while a traveller waves a ticket.',
      'A Christmas tree peels off layer after layer like an onion.'),
    'Beehive': amb('A white wooden beehive at the bottom of the garden, humming.',
      'Out of the beehive pour thousands of golden bees that hum a calm chant and weave a giant white lotus that grows until it covers the whole garden.',
      'The bees build a maypole out of honeycomb and dance around it with a giant white lily.'),
    'Deckchair': amb('A striped deckchair on the lawn.',
      'On the deckchair a calm Buddha dictates a huge golden book, page after page, until it is finished and grows so big that it pushes a laughing small person off the chair.',
      'The deckchair folds itself around a red heart while a dog on a leash watches.'),
    'Bodhi tree': amb('A big old tree with wide, heart-shaped leaves.',
      'Under the bodhi tree a small person hugs a calm Buddha statue while a huge crowd in white clothes pours in; the chanting is loud and the vows ring out across the field.',
      'A tire hangs from a branch like a hammock, and an orange octopus holds a dog\u2019s leash.'),
    'Garden hillock': amb('A small grassy mound with stones on top, like a tiny mountain.',
      'On the garden hillock a giant Buddha and a bearded philosopher in a black coat wrestle, shouting; a small person stands between them holding a blank sign, and the hillock shakes with a loud roar of the crowd.',
      'A huge nose sneezes a red prohibition sign (a circle with a diagonal bar) down the slope, and a person holding a leash slides after it.'),
    'Street light': amb('An old street lamp at the end of the lane, with a glass lantern.',
      'At dusk the street light slowly dims and its glass lantern falls to the ground; a calm Buddha in a golden robe lies down in a reclining pose while a soft white mist rises and a small person stands in silence.',
      'A giant shoe spins around the lamp, which flickers like a Christmas tree, and a dog on a leash howls.')
  };
  // The stored prompt of a station goes into the seed, so a palace made from the example keeps it.
  EXAMPLES.forEach(function (e) {
    if (e.id !== 'ambedkar') { return; }
    e.seed.zones.forEach(function (z) {
      z.stations.forEach(function (s) { if (AMBEDKAR_PROMPTS[s.name]) { s.imagePrompt = AMBEDKAR_PROMPTS[s.name]; } });
    });
  });

  function copy(v) { return JSON.parse(JSON.stringify(v)); }
  function count(seed) {
    var stations = 0, items = 0;
    seed.zones.forEach(function (z) { stations += z.stations.length; z.stations.forEach(function (s) { items += (s.items || []).length; }); });
    return { stations: stations, items: items };
  }
  /** The templates as a list for pickers (no seeds). */
  function templates() {
    return TEMPLATES.map(function (t) { var c = count(t.seed); return { id: t.id, icon: t.icon, method: t.method, title: t.title, blurb: t.blurb, stations: c.stations }; });
  }
  function template(id) {
    for (var i = 0; i < TEMPLATES.length; i++) { if (TEMPLATES[i].id === id) { return copy(TEMPLATES[i].seed); } }
    return null;
  }
  function examples() {
    return EXAMPLES.map(function (e) { var c = count(e.seed); return { id: e.id, icon: e.icon, title: e.title, blurb: e.blurb, stations: c.stations, items: c.items }; });
  }
  function example(id) {
    for (var i = 0; i < EXAMPLES.length; i++) { if (EXAMPLES[i].id === id) { return copy(EXAMPLES[i].seed); } }
    return null;
  }

  return { __v: 1, templates: templates, template: template, examples: examples, example: example };
}));
