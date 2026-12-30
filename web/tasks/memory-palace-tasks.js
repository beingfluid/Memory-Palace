/**
 * AI task pack (see the pack loop in background/ai-tasks-bg.js) — 🏛 Memory palace (memory-palace/).
 * shared/memory-palace-ai.js builds every input (SNEPalaceAI.buildBuildInput / buildImagesInput …) and parses every answer
 * locally (SNEPalaceAI.parseBuild → SNEPalace.normalize: unknown fields are dropped, pictures are never cut), so keep the JSON
 * contracts below. Items of an existing palace are named by short refs I1, I2 … and stations by S1, S2 … (their order on the
 * route); the page maps them back to ids and drops unknown refs. Nothing here runs an answer: the user previews everything
 * before it is applied.
 */
(self.SNE_TASK_PACKS = self.SNE_TASK_PACKS || []).push(function (P) {
  var KINDS = '"kind": "point"|"list"|"number"|"word"|"name"|"date"|"definition"|"other"';
  var ITEM = '{' + KINDS + ', "text": "the cue to remember, at most 12 words", "detail": "the meaning or the full answer", "image": "the vivid picture (see PICTURES)"}';
  var STATION = '{"name": "short noun, at most 4 words", "description": "what makes it unique: colour, size, material, smell or sound", "leadIn": "how you get here from the previous station", "items": [' + ITEM + ']}';
  var SEED = '{"title": "…", "topic": "…", "method": "real"|"route"|"body"|"imaginary"|"peg", "description": "one sentence on the place", ' +
    '"zones": [{"name": "…", "color": "pink"|"blue"|"green"|"amber"|"teal"|"orange"|"red"|"slate", "stations": [' + STATION + ']}]}';

  var STATIONS = 'STATIONS — a station is one large, distinct spot that is easy to picture (a door, a sofa, a fridge, a bridge, a statue). ' +
    '(1) One fixed route the person can walk without thinking: start where they enter, go through the place in one direction, never cross the route and never turn straight back. ' +
    '(2) Group the stations in zones (a room, a floor, a street) of 5 to 10 stations each. ' +
    '(3) Make every station clearly different from the others: no two similar objects (two chairs, three identical doors) and nothing tiny. ' +
    '(4) The description says what makes the station unique (its colour, size, material, smell or sound). ' +
    '(5) "leadIn" is the short movement from the previous station ("turn left past the coats", "go up the stairs"). ' +
    '(6) Use ONLY the places and objects the user described, or objects every place of that kind surely has; end a guessed object\'s description with " (guess — check it)". ' +
    '(7) Station names are short nouns the person recognises at once.';
  var ITEMS = 'ITEMS — an item is a short cue (at most 12 words) that, once recalled, lets the person say the whole fact; the detail holds the meaning or the full answer. ' +
    'Split anything long into two or three items instead of cramming. Keep numbers, names, dates and spellings exactly as in the source and keep the source\'s order (a list stays a list). ' +
    'Merge duplicates and skip filler. Put one or two items on a station and never more than the stated maximum. ' +
    'Kinds: point (a key idea), list (one entry of an ordered list), number (digits to learn), word (vocabulary), name (a person or place), date, definition (a term and its meaning or a formula), other.';
  var PICTURES = 'PICTURES — write each picture so strange and strong that it cannot be forgotten. ' +
    '(1) Concrete and visual: turn every abstract idea into something you can see, by what it looks like, sounds like or stands for. ' +
    '(2) Action: things move, burst, chase, spill or crash (verbs, not a still life). ' +
    '(3) Exaggerate size, number and colour (giant, tiny, a thousand, neon). ' +
    '(4) Use at most two senses besides sight, one vivid detail each (a sound, a smell, a taste, something you touch). ' +
    '(5) Add emotion, humour or disgust, but keep it safe for work: no violence against real people, nothing sexual. ' +
    '(6) Put the person IN the scene: they push, touch, hear, smell or are hit. ' +
    '(7) Let the picture use the station\'s unique feature, so the place and the item are tied together. ' +
    '(8) The key word of the item, or what it sounds like in (brackets), must appear in the picture so the picture brings the item back. ' +
    '(9) One moment only: one to three plain sentences, at most 45 words. ' +
    '(10) Never reuse a picture and keep neighbouring stations different in colour, action and sense. ' +
    '(11) A NAME: use what it sounds like (Faraday → a fairy in a day-glo vest). A NUMBER: use the number pegs given in the input. A DATE: join the number pegs with the event. A DEFINITION: show the thing in action.';
  var LANG = 'Write every text in the LANGUAGE of the input; keep the items of a vocabulary list in the language of the source.';
  var SKETCH = 'DRAWING RULES — (1) One <svg> element with xmlns="http://www.w3.org/2000/svg" and viewBox="0 0 120 120". ' +
    '(2) Only shapes (rect, circle, ellipse, line, polyline, polygon, path, g) with fill and stroke attributes. ' +
    '(3) No script, no style sheet, no <image>, no <a>, no <foreignObject>, no event attributes, no links and no outside files. ' +
    '(4) No text at all, because fonts differ between computers. ' +
    '(5) At most about 2500 characters. ' +
    '(6) Bold shapes that stay clear at 48 pixels: the main object of the SCENE is the biggest shape, use the MAIN COLOUR for it and at most three other colours. ' +
    '(7) One moment, one or two main shapes and an obvious action; a sketch, not a diagram.';

  return {
    'palace-build': { tokens: 16000, noClip: true, family: 'write-doc', slots: { jsonOnly: true,
      role: 'You are a memory coach who builds memory palaces (the method of loci) the way memory champions do',
      input: 'You get a TOPIC and optionally the SOURCE material to learn, ready-made ITEMS, the PLACE the person knows (free text) or their EXISTING STATIONS (zone and station names in walking order), and the OPTIONS: method, maximum items per station, how many stations, picture style and language',
      task: 'Build the whole palace: stations along one route (use the EXISTING STATIONS exactly as given, in that order, when there are any; otherwise design them from the PLACE), the items spread over them in the order of the material, and a vivid picture for every item. ' +
        STATIONS + ' ' + ITEMS + ' ' + PICTURES + ' ' + LANG + ' Use as many stations as needed (or the number asked for) and never leave an item out; when there is not enough material for a station leave it empty rather than padding it. ' +
        'Answer ONE JSON object: ' + SEED + '.' } },
    'palace-extract': { tokens: 10000, noClip: true, family: 'write-doc', slots: { jsonOnly: true,
      role: 'You pick what is worth memorising from a text, like a good teacher preparing a memory palace',
      input: 'You get the SOURCE text and the OPTIONS: the maximum number of items, the language and optionally the purpose (an exam, a talk, a certification)',
      task: 'Choose the facts, steps, terms, numbers, names and dates the person must be able to recall and turn them into items. ' + ITEMS + ' ' +
        'Take what matters for the purpose, not everything; never invent a fact that the source does not state; when the source is a list, keep the whole list in order. ' + LANG +
        ' Answer ONE JSON object: {"title": "a short title", "topic": "what it is about", "items": [{' + KINDS + ', "text": "…", "detail": "…"}], "skipped": "one sentence on what you left out and why, or an empty string"}.' } },
    'palace-stations': { tokens: 8000, noClip: true, family: 'write-doc', slots: { jsonOnly: true,
      role: 'You help a person design the stations of a memory palace in a place they know',
      input: 'You get the PLACE as the person describes it (free text), optionally their EXISTING STATIONS (zone and station names in walking order, to keep) and the OPTIONS: method, how many stations are wanted and the language',
      task: 'Design the route: keep the EXISTING STATIONS exactly as given and in their order, add what is missing, and fill every station\'s description and leadIn. ' + STATIONS + ' ' + LANG +
        ' For a body palace use the body from head to toe (hair, forehead, eyes, nose, mouth, neck, shoulders, chest, hands, belly, hips, knees, feet). ' +
        'For number pegs use the ten rhyming hooks "1 · Bun", "2 · Shoe", "3 · Tree", "4 · Door", "5 · Hive", "6 · Sticks", "7 · Heaven", "8 · Gate", "9 · Wine", "10 · Hen". ' +
        'Answer ONE JSON object: {"zones": [{"name": "…", "color": "pink"|"blue"|"green"|"amber"|"teal"|"orange"|"red"|"slate", "stations": [{"name": "…", "description": "…", "leadIn": "…"}]}]}.' } },
    'palace-images': { tokens: 12000, noClip: true, family: 'write-doc', slots: { jsonOnly: true,
      role: 'You write memorable pictures for the items of a memory palace',
      input: 'You get the STYLE, the number of ALTERNATIVES, the LANGUAGE, optionally an INSTRUCTION from the person (for example "more absurd" or "involve smell"), and the ITEMS as lines "[I3] (kind) text — detail | station S2 name: description | number pegs | current picture | coach tips"',
      task: 'Write one picture for every listed item (refs I1, I2 …), placed at the station named on its line. ' + PICTURES + ' ' +
        'Follow the INSTRUCTION when there is one and improve on the current picture when there is one, fixing what the coach tips name; follow the STYLE (funny, gross, cinematic, calm or the person\'s own words). ' + LANG +
        ' When ALTERNATIVES is more than 1, add that many minus one different pictures in "alternatives" (a different scene, not a rewording); the first one is always your best. Use only refs that appear in the input. ' +
        'Answer ONE JSON object: {"images": [{"ref": "I3", "image": "…", "alternatives": ["…"]}]}.' } },
    'palace-sketch': { tokens: 6000, noClip: true, family: 'write-doc', slots: { jsonOnly: true,
      role: 'You draw small, clear sketches that help a person recall one item of a memory palace',
      input: 'You get the ITEM, its KIND, the SCENE the person imagines, the STATION it sits at, the STYLE and optionally a MAIN COLOUR and an INSTRUCTION',
      task: 'Draw ONE sketch of the SCENE (or of the item itself when there is no scene) that makes the item easy to recall. ' + SKETCH + ' Follow the INSTRUCTION when there is one. ' +
        'Answer ONE JSON object: {"title": "what the drawing shows, at most 8 words", "svg": "<svg …>…</svg>"}.' } },
    'palace-ask': { tokens: 5000, noClip: true, family: 'ask', slots: { followUp: true,
      role: 'You are the coach of a memory palace: you answer questions about the palace and about the method of loci',
      input: 'You get the PALACE (title, method, topic), the ROUTE with its stations S1, S2 … and their items I1, I2 … with details and pictures, the PROGRESS (due, weak and strong stations), the COACH notes (health and open issues) and the QUESTION',
      task: 'Answer from the palace and from good memory-palace practice (a familiar place, distinct stations on a fixed route, one or two items per station, vivid action-and-senses pictures, walk it in order and backwards, test yourself before you look, review on a growing schedule, one palace per subject). ' +
        'Cite the stations and items you talk about as [S3] and [I5]; when the person asks for better pictures or a better route, write the new wording out in full; never invent items, stations or progress that are not in the input. Keep it short and practical.' } }
  };
});
