/**
 * Memory palace guide: the content of the ❓ Guide view in ONE place (pure data, no DOM, no network).
 *
 * Shapes (a section is a list of blocks, the page renders them with textContent only):
 *   section = {id, icon, title, lead, blocks: [block]}
 *   block   = {p: text} | {h: text} | {ul: [text]} | {ol: [text]} | {note: text, kind?: 'tip' | 'warn'}
 *           | {table: {head: [text], rows: [[text]]}}
 *   PRACTICES = the twelve best practices of the method of loci: {id, name, why, where}
 *   LADDER    = the rungs of the review ladder {days, label} (a test keeps them equal to SNEPalaceLearn.STAGES)
 *   MAJOR     = the Major system table {digit, sounds, peg} (a test keeps it equal to SNEPalaceLearn)
 *   SHORTCUTS = {keys, what, where, file, match}: file + match name the place in memory-palace/ that handles the key; a test
 *               checks that every listed key really exists there, so the table cannot drift from the code.
 *
 * SNEPalaceGuide.toMarkdown() gives docs/memory-palace-guide.md (a test keeps the file equal).
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) { module.exports = api; }
  root.SNEPalaceGuide = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var PRACTICES = [
    { id: 'place', name: 'Use a place you know', why: 'You already know every corner, so the only new thing to learn is the pictures.',
      where: 'The templates (home, commute, workplace, body, castle) and the "A place I know" method; a description and a photo on every station.' },
    { id: 'route', name: 'Distinct stations on a fixed route', why: 'A fixed order means you never have to decide where to go next, and places that look alike get swapped.',
      where: 'The route tree; the Check tab flags generic and duplicate station names; the Map tab shows the path; lead-ins on a commute route.' },
    { id: 'rooms', name: '5 to 10 stations per room', why: 'A room of that size can be held in mind at a glance. Bigger rooms blur.',
      where: 'The Check tab warns when a room has more than 12 stations and tells you to split it; the planner on the Plan tab spreads stations over rooms of about 7.' },
    { id: 'markers', name: 'A marker on every 5th station', why: 'A landmark every few stations keeps you from losing count and lets you jump straight to station 15.',
      where: 'Palace settings (default every 5th, 0 = off); a ⚑ flag in the route tree; the walk shows "Look for:" and your marker picture at each marker, so you can check your count.' },
    { id: 'load', name: 'One or two items per station, three at most', why: 'Crowded stations blur and the pictures start to fight.',
      where: 'The "Items per station" setting; the Check tab warns about crowded stations; the capacity planner; on a station that holds more than your limit, "Spread the extras along the route" moves the extra items to new stations right after it.' },
    { id: 'images', name: 'Vivid, multi-sensory images', why: 'Big, moving, funny or gross pictures with a smell and a sound are what the mind keeps. Plain ones fade.',
      where: 'The picture check (a score and tips for every picture); ✨ write pictures with preview and alternatives; starters; a picture tip on every third station of a walk.' },
    { id: 'numbers', name: 'The Major system and number pegs', why: 'Digits do not make pictures. The Major system turns them into words, and pegs give every item its position.',
      where: 'The Plan tab (number to words, word to digits); the number-peg templates; the "Number" type of item.' },
    { id: 'directions', name: 'Walk it forwards, backwards and shuffled', why: 'If you can do it backwards and out of order, you remember the places, not just the sequence.',
      where: 'Walk: the direction buttons, and a walk advisor that suggests the next kind of walk.' },
    { id: 'retrieval', name: 'Retrieval practice', why: 'Recalling an answer before you look at it builds memory far better than looking at it again.',
      where: 'Review: nine drills where the station comes first and your memory second, then the palace shows the answer; a blank-page drill.' },
    { id: 'ladder', name: 'A spaced-review ladder', why: 'Each review comes just before you would forget, so every pass stretches the gap.',
      where: 'One schedule per station: nine rungs, from about ten minutes to 240 days (about 10 minutes, then 1, 3, 7, 14, 30, 60, 120 and 240 days); Progress shows the forecast.' },
    { id: 'lifecycle', name: 'Reuse and retire palaces', why: 'Places are limited. Once material is in long-term memory, the route can rest or carry something new.',
      where: 'Retire (no more reviews) and Reuse (keeps the places, clears the items, restarts the schedule of every station and logs the old topic), with advice from the 60-day rung.' },
    { id: 'interference', name: 'Avoid interference', why: 'Two palaces that use the same places, the same facts or the same subject compete for one memory.',
      where: 'The Check tab compares your palaces and names the overlaps; one palace per subject; retire or reuse before you start another.' }
  ];

  var LADDER = [
    { days: 0.007, label: 'About 10 minutes' },
    { days: 1, label: '1 day' },
    { days: 3, label: '3 days' },
    { days: 7, label: '7 days' },
    { days: 14, label: '14 days' },
    { days: 30, label: '30 days' },
    { days: 60, label: '60 days' },
    { days: 120, label: '120 days' },
    { days: 240, label: '240 days' }
  ];

  var MAJOR = [
    { digit: '0', sounds: 's, z', peg: 'sea' },
    { digit: '1', sounds: 't, d, th', peg: 'tie' },
    { digit: '2', sounds: 'n', peg: 'Noah' },
    { digit: '3', sounds: 'm', peg: 'ma' },
    { digit: '4', sounds: 'r', peg: 'rye' },
    { digit: '5', sounds: 'l', peg: 'law' },
    { digit: '6', sounds: 'j, sh, ch, soft g', peg: 'shoe' },
    { digit: '7', sounds: 'k, hard c, hard g, q', peg: 'cow' },
    { digit: '8', sounds: 'f, v, ph', peg: 'ivy' },
    { digit: '9', sounds: 'p, b', peg: 'bee' }
  ];

  var SHORTCUTS = [
    { keys: 'Ctrl+S', what: 'Save now (the palace also saves by itself)', where: 'Everywhere', file: 'app.js', match: "e.key === 's'" },
    { keys: 'Alt+1 … Alt+7', what: 'Library, Build, Walk, Review, Progress, Share, Guide', where: 'Everywhere', file: 'app.js', match: '/^[1-7]$/.test(e.key)' },
    { keys: 'Ctrl+Z', what: 'Undo the last change', where: 'Everywhere, outside text fields', file: 'app.js', match: "e.key === 'z'" },
    { keys: 'Ctrl+Y or Ctrl+Shift+Z', what: 'Redo', where: 'Everywhere, outside text fields', file: 'app.js', match: "e.key === 'y'" },
    { keys: '?', what: 'Show the list of keys', where: 'Everywhere, outside text fields', file: 'app.js', match: "e.key === '?'" },
    { keys: '← → Home End', what: 'Move between the page tabs', where: 'Page tabs', file: 'app.js', match: "e.key === 'Home'" },
    { keys: 'Enter', what: 'Confirm a dialog', where: 'Dialogs', file: 'dom.js', match: "e.key === 'Enter'" },
    { keys: '↑ ↓', what: 'Move between rooms and stations', where: 'Build · route', file: 'build.js', match: "key === 'ArrowDown'" },
    { keys: 'Home End', what: 'Jump to the first or last row', where: 'Build · route', file: 'build.js', match: "key === 'Home'" },
    { keys: '→', what: 'Open a closed room, or go to its first station', where: 'Build · route', file: 'build.js', match: "key === 'ArrowRight'" },
    { keys: '←', what: 'Close an open room, or go up to the room', where: 'Build · route', file: 'build.js', match: "key === 'ArrowLeft'" },
    { keys: 'Enter', what: 'Edit the name of the selected row', where: 'Build · route', file: 'build.js', match: "key === 'Enter'" },
    { keys: 'Insert', what: 'Add a station', where: 'Build · route', file: 'build.js', match: "key === 'Insert'" },
    { keys: 'Delete', what: 'Delete the selected room or station (it asks when something would be lost; Undo brings it back)', where: 'Build · route', file: 'build.js', match: "key === 'Delete'" },
    { keys: 'Alt+↑ Alt+↓', what: 'Move the selected station earlier or later on the route', where: 'Build · route', file: 'build.js', match: "e.altKey && (key === 'ArrowUp'" },
    { keys: '← → Home End', what: 'Move between Edit, Map, Check, Plan and Versions', where: 'Build · editor tabs', file: 'build.js', match: "e.key === 'End'" },
    { keys: 'Enter or Space', what: 'Select the focused station', where: 'Build · map', file: 'map.js', match: "ev.key === 'Enter' || ev.key === ' '" },
    { keys: 'Arrow keys', what: 'Move the focused station by 8 pixels (hold Shift for 32)', where: 'Build · map', file: 'map.js', match: "ev.key === 'ArrowLeft'" },
    { keys: '→ or Page Down', what: 'Next station', where: 'Walk', file: 'walk.js', match: "k === 'ArrowRight' || k === 'PageDown'" },
    { keys: '← or Page Up', what: 'Previous station', where: 'Walk', file: 'walk.js', match: "k === 'ArrowLeft' || k === 'PageUp'" },
    { keys: 'Space or Enter', what: 'Show what is stored here, then move on', where: 'Walk', file: 'walk.js', match: "k === ' ' || k === 'Spacebar' || k === 'Enter'" },
    { keys: 'R', what: 'Reveal the station without moving on', where: 'Walk', file: 'walk.js', match: "k === 'r' || k === 'R'" },
    { keys: 'P', what: 'Pause or resume', where: 'Walk', file: 'walk.js', match: "k === 'p' || k === 'P'" },
    { keys: 'V', what: 'Voice on or off', where: 'Walk', file: 'walk.js', match: "k === 'v' || k === 'V'" },
    { keys: 'F', what: 'Focus mode: hide everything but the station', where: 'Walk', file: 'walk.js', match: "k === 'f' || k === 'F'" },
    { keys: 'Esc', what: 'Leave focus mode, or end the walk', where: 'Walk', file: 'walk.js', match: "k === 'Escape'" },
    { keys: 'Enter', what: 'Check your answer', where: 'Review · answer field', file: 'review.js', match: "k === 'Enter' && !W.checked" },
    { keys: 'Ctrl+Enter', what: 'Check your answer in the blank page', where: 'Review · blank page', file: 'review.js', match: "(tag === 'input' ? !e.shiftKey : e.ctrlKey)" },
    { keys: '1 2 3 4', what: 'Grade the answer: Again, Hard, Good, Easy', where: 'Review, after checking (not on the blank page)', file: 'review.js', match: "key: '4'" },
    { keys: 'Enter', what: 'Accept the suggested grade', where: 'Review, after checking', file: 'review.js', match: "k === 'Enter' && tag !== 'button' && W.ev && W.ev.suggested" },
    { keys: 'Esc', what: 'End the review', where: 'Review', file: 'review.js', match: "if (k === 'Escape') { stopReview()" },
    { keys: 'Enter or Space', what: 'Open the station in the walk', where: 'Progress · stations', file: 'progress.js', match: "e.key === 'Enter' || e.key === ' '" }
  ];

  // ── sections ─────────────────────────────────────────────────────────────────────────────────────

  var START = {
    id: 'start', icon: '🚀', title: 'Quick start',
    lead: 'You build a route through a place you know, put one vivid picture on every stop, walk it, and let the schedule bring you back. The first palace takes about ten minutes.',
    blocks: [
      { ol: [
        'Library: pick a template ("My home" is the classic), open a worked example (a shopping list, the planets, ITIL 4, or a dated life timeline of Dr. B. R. Ambedkar), or let ✨ build a first palace from your list.',
        'Build: rename every station to the real spot ("Coat rack", not "Station 3"). Walk the route once in your head. The order must never change.',
        'Build → Edit: type what you want to remember at each station, then write the picture. One or two items per station.',
        'Walk: a study walk, forwards, once. Slow down and add a smell and a sound to every picture.',
        'Walk: a recall walk, backwards. If you can do that, the route is yours.',
        'Review: start the schedule. New stations come five at a time. Grade yourself honestly, then come back when the number on the 🧠 Review tab shows what is due.'
      ] },
      { note: 'Do your first review soon after the first walk, the same day if you can. A Good answer schedules the station for the next day, and the ladder takes it from there.', kind: 'tip' },
      { p: 'Everything is saved in this browser as you work. Share exports a palace file, and you can back up the whole library there.' }
    ]
  };

  var PRACTICE_SECTION = {
    id: 'practices', icon: '✅', title: 'The twelve best practices',
    lead: 'The method of loci works when you follow a few habits. This table shows each one, why it matters, and where this tool helps you keep to it.',
    blocks: [
      { table: { head: ['Best practice', 'Why it matters', 'Where the tool helps'], rows: PRACTICES.map(function (x) { return [x.name, x.why, x.where]; }) } },
      { note: 'The Check tab (Build) reads your palace against these rules and tells you what to fix first.', kind: 'tip' }
    ]
  };

  var METHOD = {
    id: 'method', icon: '🏛', title: 'How the method of loci works',
    lead: 'You already remember places far better than facts. The method of loci (a "memory palace") borrows that strength: you put a picture of each fact on a spot in a place you know, then walk through the place to find them again.',
    blocks: [
      { ul: [
        'A place is a set of stations in a fixed order: the front door, the coat rack, the stairs.',
        'Each item you want to remember becomes a vivid picture, and the picture is placed on one station.',
        'To recall, you walk the route in your head and look at what is on each station.',
        'The order of the route gives you the order of the items for free, and the numbers of the stations let you jump straight to item 17.'
      ] },
      { p: 'It works well for ordered lists, vocabulary, the steps of a procedure, the points of a speech, names and numbers. It does not replace understanding: put facts you understand on the stations, and write them in your own words.' },
      { p: 'It takes a little practice before it feels natural. The first palace is the slowest, and each one after it is quicker.' }
    ]
  };

  var PLACE = {
    id: 'place', icon: '🏠', title: 'Choose a place',
    lead: 'The best palace is a place you know without thinking, so you spend your effort on the pictures and not on remembering the place.',
    blocks: [
      { table: { head: ['Kind', 'Best for'], rows: [
        ['🏠 A place I know: your home, school or workplace', 'Anything, from a few facts to hundreds. The best choice for most people.'],
        ['🚶 A route I walk: landmarks on a walk or commute', 'Ordered lists, speeches and the steps of a process. The order keeps itself.'],
        ['🧍 My body: head to toe', '10 to 20 short items, quick lists. Always with you.'],
        ['🏰 An imagined place: a castle, a ship, a garden', 'When you have run out of real places. Picture it room by room first.'],
        ['🔢 Number pegs: fixed hooks for 1 to 10', 'Numbered lists and exact positions.'],
        ['✏️ Blank', 'You know exactly what you want.']
      ] } },
      { h: 'Choosing well' },
      { ul: [
        'Pick a place whose spots look different from each other. A corridor of identical doors is a poor palace.',
        'Walk it in one direction only, and always the same way.',
        'Use a place you do not mix up with another palace. Two palaces on the same rooms fight each other (see Reuse, retire and interference).',
        'Several small palaces are easier than one huge one. The planner on the Plan tab tells you when a list needs more than one.'
      ] }
    ]
  };

  var STATIONS = {
    id: 'stations', icon: '🏗', title: 'Build the route',
    lead: 'A good route has stations you can see clearly, in an order you never have to think about.',
    blocks: [
      { ul: [
        'Make every station distinct and name it for what you actually see there: "Coat rack", "Fridge", "Bottom of the stairs". The Check tab flags names like "Station 3" and names that sound alike.',
        'Group stations into rooms of 5 to 10. A room is easy to hold in mind. The Check tab warns when a room has more than 12 stations and tells you to split it.',
        'Write one line about what makes each station unique, or add a photo. A line like "the red door that sticks" is enough.',
        'On a commute route, fill in how you get here from the previous station: "turn left", "cross the bridge". Then the walk in your head never jumps.',
        'Set a marker on every 5th station (the default; 0 turns markers off). The walk shows your marker picture there, so you can check your count and jump to a number.',
        'Put one or two items on a station. Three is the most that stays clear, and the Items per station setting sets your own limit between 1 and 6.',
        'Drag stations in the tree, or use Alt+↑ and Alt+↓, to reorder. The Map tab shows the path and lets you place stations on a plan of the real place.'
      ] },
      { h: 'The editor' },
      { table: { head: ['Tab', 'What it does'], rows: [
        ['Edit', 'The station you selected: its name, what makes it unique, how you get there, an optional photo, the items with their pictures, and its place on the route. With the palace itself selected it holds the palace settings.'],
        ['Map', 'See the route and drag stations. Draw it on a plan, or let the tool lay it out.'],
        ['Check', 'A health score, what to improve in order, and a comparison with your other palaces.'],
        ['Plan', 'How many stations a list needs, quick add for a pasted route or list, and the Major system.'],
        ['Versions', 'Saved copies of the palace, with undo and redo.']
      ] } },
      { h: 'A station' },
      { ul: [
        'The place: a name, what makes it unique, and how you get here from the previous station.',
        'Photo (optional): ＋ Add a photo, Replace or Remove. A photo stays in this browser and is never sent to the AI. The 🎨 button next to them gives you a prompt for an image model that can draw the station for you.',
        'What to remember here: ＋ Add an item, ✨ Write pictures, and one card per item. A chip shows how many items the station holds out of the most it allows.',
        'Place on the route: the room, ↑ Earlier and ↓ Later, Start this station\'s reviews again… and 🗑 Delete the station…',
        'Two chips can appear on top: 🚶 Walk from here, and ⚑ Marker station.'
      ] },
      { h: 'Draw a station with an image model' },
      { p: 'The 🎨 button next to the photo buttons opens "Image prompt" for the station you are editing: a text you can give to an image model of your choice. Make the picture there, then add it with "＋ Add a photo". This page makes no picture and sends nothing.' },
      { ul: [
        'Until you save one, the prompt is written from the station. It starts with a style line, names the place and what makes it unique, then gives one scene for every item (or just the place when there are none) and allows no words in the picture except those a scene names. It follows the items when you change them.',
        'Copy puts it on the clipboard. When the clipboard is not available, the text is selected so you can copy it yourself.',
        'Change the text if you like, then press "Save this prompt". A saved prompt stays as written when the items change, and the 🎨 button is tinted while the station keeps one.',
        '"Use the automatic prompt" puts the written-from-the-station text back in the box. Saving that text, or an empty box, keeps no prompt of your own, so the prompt follows the items again.',
        'A saved prompt goes along in the palace file and in a backup. The study sheet, the spreadsheet, the Anki cards and the printed page leave it out. Reusing the route clears it together with the items.',
        'The worked example of Dr. B. R. Ambedkar comes with a saved prompt on every station: the place, the event and the date as playful objects, drawn as stylised figures and never as a likeness of a real person.'
      ] },
      { h: 'An item' },
      { p: 'Each item has a type, the thing to remember, an answer or detail, and the picture you will see. "Move to another station…" moves it. The type is guessed from what you type (a number, a date, a definition, one word, a name), and you can change it.' },
      { table: { head: ['Type of item', 'Use it for'], rows: [
        ['Key point / concept', 'An idea or a fact you understand and want to keep.'],
        ['List item', 'One entry of an ordered list.'],
        ['Number', 'Digits. The Major system turns them into words.'],
        ['Word / vocabulary', 'A word in another language, or a term, and what it means.'],
        ['Name or face', 'A person: the name, and the face or the place where you met.'],
        ['Date', 'A year or a date.'],
        ['Definition / formula', 'A term with its definition, or a formula.'],
        ['Other', 'Anything that fits none of the others.']
      ] } },
      { h: 'Palace settings' },
      { p: 'Select the palace itself (the ⚙ button above the route) to change its title, topic and kind of place, and how walks and reviews behave:' },
      { ul: [
        'Items per station: the most the editor lets you put on one station (1 to 6, default 3).',
        'A marker every … stations (0 to 50, default 5; 0 means none), and the marker picture.',
        'Seconds at each station in a walk (5 to 300), the speech speed and the voice language.',
        'Speak the walk aloud and Move on by itself in a walk. Both start off.'
      ] },
      { h: 'Plan the palace, and fill it quickly' },
      { ul: [
        'How big a palace do you need? Enter how many things you must remember, the items per station and the stations per room (default 7). The planner tells you how many stations, rooms and palaces that makes.',
        'Paste your route: one station per line, and a line ending in a colon starts a new room. Add them as new rooms, or to a room you already have.',
        'Paste what you want to remember: one thing per line, and "term — meaning" keeps both parts. Choose how many items go on each station, fill the empty stations or top up every station, and let it add new stations when it runs out. "Place them on the route" does it.',
        'Everything you add in bulk saves a version first, so Versions brings the earlier state back.'
      ] },
      { h: 'Check the palace' },
      { p: 'The health score adds up Structure (30 points), Pictures (30), Coverage (20) and Review (20): Needs work below 40, Getting there below 60, Solid below 80 and Excellent from 80. "What to do next" lists the most useful steps. "Checks" lists what to fix, for example a room with more than 12 stations or a crowded station, and "Keeping palaces apart" compares the palace with your others.' }
    ]
  };

  var IMAGES = {
    id: 'images', icon: '🎨', title: 'Write vivid images',
    lead: 'The picture is what you actually remember. The item is only a label on it.',
    blocks: [
      { p: 'A good picture is big, moves, and reaches more than one sense. Use as many of these as you can:' },
      { ul: [
        'Action: it crashes, melts, juggles, bursts. Still pictures fade.',
        'Size: giant or tiny, never ordinary.',
        'Senses: what does it smell, sound, taste and feel like?',
        'Emotion: it makes you laugh, wince or scream.',
        'Colour: neon, golden, glowing. Colour makes a picture easier to see.',
        'Absurd: impossible things stick. Gross and funny both work.',
        'You in it: put yourself in the picture, doing something.',
        'It touches the station: it breaks the door, spills on the sofa, climbs the stairs.'
      ] },
      { h: 'Turning facts into pictures' },
      { ul: [
        'A concrete thing is easy: "mitochondria" can be a roaring battery. For an abstract idea, picture something that sounds like it or stands for it.',
        'For a name, picture something that sounds like the name, and join it to the person\'s face or the place where you met.',
        'Keep to one clear picture per item. Clutter blurs.',
        'Make the pictures clearly different from each other, in colour, sense and character. Similar pictures blend, and the Check tab flags pictures that are almost the same or used twice.',
        'Write your own pictures. A picture from the AI is a draft: edit it until it is yours.'
      ] },
      { h: 'The picture check' },
      { p: 'Under every item the picture check scores the picture from 0 to 100 and gives up to four tips. The score adds up like this:' },
      { table: { head: ['What earns points', 'Points'], rows: [
        ['Length: about 10 words is enough', 'Up to 25'],
        ['Something happens: a strong verb such as crashes, melts or roars', '20, or 10 for a weaker "-ing" word'],
        ['A sense: a word for smell, taste, touch or sound, such as smelly, sour, sticky, loud or buzzing', '7.5 each, up to two'],
        ['Size, a feeling, colour, something absurd, or "you" in it', '4 each'],
        ['The words of the station appear in the picture', '10'],
        ['The item appears in the picture, or the picture says it "sounds like" it', '10, or 7 for a "sounds like" link']
      ] } },
      { table: { head: ['Score', 'Label'], rows: [
        ['Nothing written', 'No picture yet'],
        ['Below 35', 'Weak picture'],
        ['35 to 54', 'Okay picture'],
        ['55 to 74', 'Good picture'],
        ['75 or more', 'Great picture']
      ] } },
      { ul: [
        'The check reads English best. In another language it can miss the words that make a picture strong, and for a non-Latin script it only counts the length, so trust the list above more than the score.',
        'When the picture box is empty, the editor offers three starting points built from the item and the station: pick one and make it your own. They are templates, not AI.',
        'The check also looks at the item: a long item and a long number each get a tip.'
      ] },
      { note: 'A score below 35 means the picture is too plain to last. Add movement, a smell or a sound, and make it bigger or sillier.', kind: 'tip' },
      { table: { head: ['Weak', 'Strong'], rows: [
        ['A battery.', 'A battery as big as a car roars out of the front door and the whole hall hums.'],
        ['A kettle.', 'A steaming kettle screams on the coat rack and you smell hot metal.'],
        ['Remember to buy eggs.', 'A giant egg rolls down the stairs, cracks and splatters over your shoes.']
      ] } }
    ]
  };

  var ART = {
    id: 'art', icon: '🖼', title: 'Add small pictures to items',
    lead: 'The picture you write is what you remember. A small picture beside it gives your eyes something to hold. It is always optional.',
    blocks: [
      { p: 'Every item can carry one small picture: an emoji, an icon, a photo of your own or a drawing the AI makes. It sits next to the written picture and never replaces it. The written picture does the remembering; the small one is a visual hook in the walk and the review.' },
      { h: 'Add one' },
      { ol: [
        'In the editor, find the item and press "Add a picture" under it. When the item already has one, the button reads "Change picture".',
        'Choose where the picture comes from: Ideas, Emoji, Icons, Photo or Drawing.',
        'Pick one. The panel closes and the picture is set. "Remove" takes it away again.'
      ] },
      { table: { head: ['Source', 'What you get'], rows: [
        ['Ideas', 'Up to eight pictures that fit the words of the item and of its station. Write the item first: with no words there is nothing to match.'],
        ['Emoji', 'A grid of emoji in eight themes: animals, food and drink, nature and weather, objects and tools, places and travel, people and feelings, body and signs, symbols and sport.'],
        ['Icons', 'Line icons from the extension\'s own icon set. Type a word to search, for example key, cat or rocket. With no word, the icons that fit the item are shown.'],
        ['Photo', 'A photo from your computer. It is shrunk to about 480 pixels and stays in this browser.'],
        ['Drawing', 'A small sketch the AI draws for the item, in a style and colour you choose. Nothing is used until you press "Use this drawing".']
      ] } },
      { ul: [
        'Colour: eight colours are offered for Ideas, Emoji, Icons and Drawing (pink, blue, green, amber, teal, orange, red and slate). Pick one before you choose, or click another colour afterwards to recolour an emoji or an icon. A photo keeps its own colours, and so does a finished drawing.',
        'An emoji or an icon sits on a soft rounded square in its colour, so it reads at a glance, small or large.'
      ] },
      { h: 'Let the AI draw one' },
      { ul: [
        'Under Drawing, choose a style: Flat colour, Line drawing or Doodle. Pick a main colour and, if you like, type a wish such as "make it funnier". Press "✨ Draw a sketch", or "✨ Draw another" to try again.',
        'Only words go to the AI: the item (its text and detail), its kind, the written picture, the name and description of the station, the style, the colour and your wish. Your photos and your floor plan are never sent, and Leak Guard checks the text first.',
        'The sketch is shown first and nothing is used until you press "Use this drawing". A drawing the page cannot use safely is refused with a message, and you can ask again.',
        'A drawing is a small vector picture of at most 40,000 characters.'
      ] },
      { h: 'Where the pictures show' },
      { ul: [
        'In the editor, next to the item, and in the walk, with the item.',
        'In the Picture first drill of the review, where you name what the picture stands for.',
        'On the printed study sheet and in the video of the walk.',
        'In a diagram only the emoji and the picture names travel, because a diagram holds words.'
      ] },
      { note: 'Write the item first. Ideas and the drawing both start from its words, so a clear item gets a better picture.', kind: 'tip' },
      { p: 'A photo that is still too large after shrinking is refused with a message, and you can try a smaller one. The limit is 1,500,000 characters of picture data. Photos and drawings stay in this browser, and the Share box for pictures leaves them out of a palace file when you untick it.' }
    ]
  };

  var NUMBERS = {
    id: 'numbers', icon: '🔢', title: 'Numbers, names and lists',
    lead: 'Digits do not make pictures, so turn them into words first. The Major system does it with sounds.',
    blocks: [
      { p: 'Each digit stands for a consonant sound. Vowels and the letters w, h and y carry no value, so you can add them freely to make a word.' },
      { table: { head: ['Digit', 'Sounds', 'One-digit peg'], rows: MAJOR.map(function (m) { return [m.digit, m.sounds, m.peg]; }) } },
      { ul: [
        'Go by sound, not spelling: "mother" is m, th, r, which is 3, 1, 4.',
        'On the Plan tab, "Number → words" shows the sounds and peg words two digits at a time, and "Word → digits" shows which digits a word sounds like.',
        '"Add as an item at …" puts the number on the station you pick as a Number item, with the peg words as its detail.',
        'Group long numbers in twos: 3141 is "mat, rat". Put each word on its own station, or both on one.',
        'Dates work the same way. The worked example "Dr. B. R. Ambedkar: life timeline, 1891 to 1956" turns every date into one scene: the day peg word, a month picture and the year peg words. 14 April 1891 is TIRE (14), JESTER (April), DOVE (18) and BOAT (91). The description of that palace lists the month pictures.',
        'The Check tab suggests the Major system for Number items and for items that are only digits, four or more of them. The picture check gives the same tip for an item with five or more digits, or for a Number item with four or more.'
      ] },
      { h: 'Pegs: a position for every item' },
      { p: 'The number-peg templates give you fixed hooks for 1 to 10 (rhyme pegs such as a bun, a shoe, a tree; or shape pegs such as a candle, a swan). Every item then also carries its number, so "item 7" is one step away.' },
      { h: 'How big a palace do you need?' },
      { p: 'The planner on the Plan tab works it out: stations = items divided by the items you put on each station, rounded up. The stations are spread over rooms (default 7 stations each, from 3 to 12). More than 40 stations means more than one palace. The planner tells you how many rooms and palaces that makes.' }
    ]
  };

  var WALK = {
    id: 'walk', icon: '🚶', title: 'The guided walk',
    lead: 'Walking is how a palace is learned. Reviews keep it learned.',
    blocks: [
      { h: 'Kind of walk' },
      { table: { head: ['Kind', 'What happens'], rows: [
        ['👀 Study walk', 'You see each station with its items and pictures at once. Slow down and add a smell and a sound to every picture.'],
        ['🧠 Recall walk', 'The station comes first and your memory second: say what is here, then press Reveal to check.'],
        ['🙈 Eyes-closed walk', 'Only the number and the name of each station are shown or read out. Everything else happens in your head, and Peek is there when you need it.']
      ] } },
      { h: 'Direction' },
      { ul: [
        'Forwards: in route order, the way you learned it.',
        'Backwards: from the last station to the first. If you can do this, the route is really yours.',
        'Shuffled: the stations in random order, with no room announcements and no route hints, so you cannot lean on the sequence.'
      ] },
      { h: 'Which stations, and how' },
      { ul: [
        'Which stations: the whole palace, one room, or any range from station N to station M (the Room, From station and To station boxes). 🚶 Walk from here in the editor, and the walk button in Progress, start at a station you pick.',
        'Speak aloud reads each station to you with the voice chosen in Settings → Read aloud. A voice that sends text out of this device speaks only after you allow it there; until then the walk tells you and turns its voice off. A walk without a voice works just as well.',
        'Move on by itself steps through the stations after the seconds you set (5 to 300, default 20). A study walk stays that long; a recall or eyes-closed walk waits one and a half times as long before it reveals.',
        'Without it, step with the arrow keys, Page Up and Page Down, or the buttons. Space reveals what is hidden, then moves on.',
        'Marker stations (every 5th station you walk, by default) show "Look for:" and your marker picture, so you can check your count. Every third station shows a short tip about picturing, except in the eyes-closed walk.',
        'F hides everything but the station (focus mode), P pauses and V turns the voice on and off. The walk pauses by itself when the page is hidden. Esc leaves focus mode first, then ends the walk.'
      ] },
      { note: 'A walk counts in your progress once you have met at least 3 stations (or all of them in a palace with fewer than 3). At the end the walk suggests what to do next: a recall walk after a study walk, a backwards walk after a forwards recall or eyes-closed walk, and a review after a backwards or shuffled walk.', kind: 'tip' }
    ]
  };

  var REVIEW = {
    id: 'review', icon: '🧠', title: 'Review: retrieval practice',
    lead: 'Recalling before you look is the strongest way to keep a memory. The review always asks first and shows the answer second.',
    blocks: [
      { table: { head: ['Drill', 'What you do'], rows: [
        ['➡️ Walk it forwards', 'Station by station in order: say what you placed before you look.'],
        ['⬅️ Walk it backwards', 'From the last station to the first.'],
        ['🔀 Shuffled stations', 'Stations in random order.'],
        ['🔎 Which station holds …?', 'You get an item and name its station or its number.'],
        ['🔢 What is at station N?', 'Jump straight to a number, like item 17 of a list.'],
        ['↔️ What comes next or before?', 'Given one item, name its neighbour on the route.'],
        ['💡 Meaning or answer', 'You get the item, say its meaning or answer, then check yourself.'],
        ['🖼 Picture first', 'You get the small picture of an item, or the photo of a station, with no words. Say what it stands for.'],
        ['🗺 From the floor plan', 'One spot lights up on a blank floor plan. Say what you placed there.'],
        ['👆 Click the route', 'A floor plan with every name hidden. Click the stations in walking order. Practice only: it changes no schedule.'],
        ['🎲 Mixed', 'All of the above, shuffled. The hardest and the closest to real use.'],
        ['📝 Blank page', 'Write the whole list from memory in order, then see what was missing.']
      ] } },
      { h: 'What to review' },
      { p: '"📅 What is due" is the default: the stations the schedule says it is time for, most overdue first, plus a few new ones in route order. "🗺 Anything" takes any station in any range, and an early good answer there is practice only: it does not move the schedule.' },
      { ul: [
        'How many: as many as the drill gives, or 5, 10 or 20 questions.',
        'New stations in a session: five by default (0 to 30). The due ones always come first, so five a session is gentle.',
        'Show the room and the description of the station as a hint: turn it off once the route is solid. It is the harder way, and the better test.',
        'From station and To station pick a range. The blank page and the route drill always work on the range you pick.',
        'The picture drill asks about items that have a small picture and words, and about every station photo. Add small pictures in the editor first (see Add small pictures to items). The floor plan drills use the map of the route; a mistake while clicking the route is counted against the station you were looking for, and a station you ask to be shown counts as missed.'
      ] },
      { h: 'Answering' },
      { ul: [
        'Type your answer and press Enter to check it. The palace then shows the answer.',
        'The Meaning drill is judged by you. I don\'t know skips a question and suggests Again.',
        'Grade yourself: 1 Again (I forgot it), 2 Hard (slow or unsure), 3 Good (I knew it), 4 Easy (instant).',
        'The typed answer suggests a grade, and Enter accepts it. You can always choose a different one, with 1 to 4 or the buttons.',
        'Be honest. A generous grade pushes the next review too far away. Esc ends the session.'
      ] },
      { h: 'The blank page' },
      { p: 'Write the list from memory, one thing per line in route order, then press Compare with the palace (Ctrl+Enter). The page shows what was Missing and what is Not in the palace, and grades each station for you: all of its items is Good, some is Hard, none is Again. Save and finish records it.' },
      { p: 'At the end you see the share you got right, how many answers were in each grade, the stations that slipped and what is still due. One piece of advice comes with a button: walk from the first station you missed, or look at your progress when everything was right. A retired palace asks for no reviews, but you can still walk it.' }
    ]
  };

  var LADDER_SECTION = {
    id: 'ladder', icon: '🪜', title: 'The spaced-review ladder',
    lead: 'Each station has its own schedule. A review just before you would forget gives the longest gain, so the gaps grow as the memory firms up.',
    blocks: [
      { table: { head: ['Rung', 'Next review after'], rows: LADDER.map(function (r, i) { return [String(i + 1), r.label]; }) } },
      { h: 'How an answer moves a station' },
      { ul: [
        'Good moves the station one rung up. Easy moves it two rungs up. The top rung is 240 days.',
        'Hard keeps it on its rung, but never below the second one (1 day), and shortens the gap a little.',
        'Again puts it back on the first rung and counts as a lapse.',
        'The real gap is the rung times the station\'s ease factor. The ease starts at 1 and stays between 0.7 and 2: Again lowers it by 0.2, Hard by 0.05, and Easy raises it by 0.1. A station you keep missing gets shorter gaps, and one you find easy gets longer ones.',
        'The first answer for a new station picks its starting rung: Again gives the first rung (a gap of about 9 minutes), Hard or Good the second (about a day) and Easy the third (about 3 days).',
        'An answer other than Again given more than a minute before the station is due is practice only. It is logged but does not move the schedule, so cramming cannot fake a long gap.'
      ] },
      { p: 'A station is new until its first answer, then learning (a gap under a day), young (under 21 days) or mature (21 days or more). Anything past its due time is due, whatever its age. The review queue holds the due stations first, most overdue first, then new ones in route order.' },
      { p: 'Mastery climbs with every rung (5, 25, 40, 55, 70, 82, 90, 96 and 100 percent) and sinks while a station is overdue. Progress shows the forecast of what falls due in the next 7, 14 or 30 days.' }
    ]
  };

  var PROGRESS = {
    id: 'progress', icon: '📈', title: 'Progress',
    lead: 'Progress reads the schedule and your practice and tells you what to do next. It never changes anything by itself.',
    blocks: [
      { ul: [
        'What to do next: the one or two most useful steps, each with a button for the walk, the review or the editor.',
        'The tiles at the top count the stations that are due now, not learned yet, learning, young, mature and in all. Only stations that hold an item are scheduled.',
        'How it is going: mastery, retention (the share of your last 200 answers that were Good or Easy; under 80 percent usually means weak pictures or late reviews), your streak, the answers, walks and sessions so far, and your typical time for one answer.',
        'Needs attention: stations missed twice or more, or stuck on the first rungs after three answers. Each has Strengthen the picture (opens it in the editor) and Walk from here, and ✨ Write stronger pictures covers them all.',
        'Reviews coming up: a bar chart of what falls due in the next 7, 14 or 30 days. Whatever is already overdue counts as today.',
        'Stations: the mastery of every room and every station, sorted by route order, weakest first or due first. Click a station to walk from there.',
        'Practice calendar: a heat map of the days you answered, over 13, 26 or 52 weeks.',
        'The review ladder: how many stations stand on each rung, from Not started up to the 240-day rung.',
        'How you answer: how many of each station\'s last 30 answers were Again, Hard, Good and Easy, and the share right and the typical time for each drill. Backwards, shuffled and blank-page drills score lower than a forwards walk. That is normal, and they are the better test of a route.',
        'When you know it: the point at which to retire the palace or reuse the route.'
      ] },
      { p: 'The streak counts the days in a row with at least one review answer. A walk alone does not count. The streak stays alive until the end of the day after your last practice. 🚶 Walk and 📋 Copy summary sit at the top of the page, and the second copies the numbers as text.' },
      { p: 'Mastery is how firmly a station is learned. It climbs with every rung and sinks while the station is overdue. A short, regular session beats a long one now and then.' }
    ]
  };

  var AI = {
    id: 'ai', icon: '✨', title: 'The AI helper',
    lead: 'The ✨ steps use your own AI provider, set up in the extension. Everything else in the palace works without it.',
    blocks: [
      { ul: [
        '✨ Build with AI (in the Library): give a topic, a text, your own items, a place, or any mix, then choose the kind of palace, the items per station (1 to 3), the number of stations, a picture style, a language and your interests. A long text is read in parts. The result opens in a preview, and a new palace exists only after you press Create palace.',
        '✨ Write pictures (on a station, in the Check tab and in Progress): it writes a vivid picture for items that have none, or for weak ones. You can ask for one picture per item or two or three to choose from, and add an extra wish such as "use my kitchen". Existing pictures are replaced only if you tick them afterwards.',
        '✨ Ask the coach (Build → Check): ask a question about the open palace, for example which stations you will forget first or how to review it this week. The answer is advice only and changes nothing.',
        '✨ Draw a sketch (on an item, under Add a picture, Drawing): the AI draws one small picture for the item. You see it first, and it is used only when you press "Use this drawing".'
      ] },
      { ul: [
        'Nothing is applied until you have seen it. A built palace and new pictures are shown in a preview first, and you choose what to keep.',
        'Before pictures replace anything, the palace saves a version called "Pictures written with AI". Build → Versions brings the old one back.',
        'Only text goes to your AI provider: the topic, the text you pasted, the items, the places, the pictures and some counts about your progress. Your photos and your floor plan are never sent. Every call goes through the extension, and Leak Guard checks it first.',
        'You can cancel a build or a picture run while it works. Nothing is created or changed then.'
      ] },
      { note: 'Edit the pictures the AI writes. A picture in your own words, with your own senses, is the one you will remember.', kind: 'tip' }
    ]
  };

  var SHARE = {
    id: 'share', icon: '⇅', title: 'Share, back up and import',
    lead: 'Everything stays in this browser. Share is how you get a copy out, or bring one in.',
    blocks: [
      { table: { head: ['Format', 'What it holds'], rows: [
        ['📦 Palace file (.palace.json)', 'Everything: the route, the items with their pictures, and optionally the floor plan, the station photos, the item photos and drawings, and your progress. Emoji and icons always go along. It opens again in this tool.'],
        ['📝 Study sheet (.md)', 'A readable page you can edit in any text editor. Words only.'],
        ['📊 Spreadsheet (.csv)', 'One row per item, for Excel or Google Sheets. Words only.'],
        ['🃏 Anki cards (.anki.txt)', 'One card per item: where it is on the route, and what you placed there. Export only: this tool cannot read Anki files back.'],
        ['🖨 Print or PDF', 'A clean page: a study sheet with the items, or a recall sheet with blank lines to write on. Choose it in the "Printed page" menu, then print or save as PDF.']
      ] } },
      { h: 'Export one palace' },
      { ul: [
        'Pick the palace and press the button of the format you want. "Copy as Markdown" puts the study sheet on the clipboard.',
        'For the palace file, two boxes decide what goes along: "Include the pictures (floor plan, station photos, item photos and drawings)" and "Include my progress (the review schedule and practice history)". Untick progress when you hand the palace to someone else, so they start fresh.',
        'Two more cards under the file cards show the palace as a diagram and as a video. See Diagrams: see the palace, or start from one, and Video of the walk.'
      ] },
      { h: 'Back up' },
      { p: 'The "Back up the library" card saves every palace, or only the ones you tick under "Choose palaces", as one file. A backup always holds the pictures and your progress. Once your palaces hold 15 stations or more and the last backup is older than 30 days (or there is none), the library offers "Back up now" or "Remind me later", which snoozes for 14 days. Only a backup of everything counts as the last backup.' },
      { h: 'Import' },
      { ul: [
        'Choose files, paste text, or drop a file anywhere on the page. Palace files and backups, study sheets in the format the export writes, spreadsheets with a "station" or a "text" column, and plain lists (one place per line, a heading for each room) are read as text in the page. A file over 120 MB is refused. Nothing is uploaded and nothing is run.',
        'When every palace in the files is new, it is added at once. When one is already in your library, is in your trash, or appears twice in the files, a "Review the import" card comes first, and nothing is written until you press Import.',
        'The card shows what each palace holds and a menu: Add to my library, Add as a new copy, Replace the one in my library, or Skip. "For all that are already in your library" sets them all at once.',
        'A palace that already exists is added as a new copy by default, and an identical one is skipped, so nothing is overwritten unless you choose Replace. A replaced palace keeps its old state under Build → Versions.',
        'The import report lists what was added, replaced and skipped, and anything that was dropped or repaired, for example a picture that is not a PNG, JPEG, WebP or GIF, or stations beyond the limits.'
      ] }
    ]
  };

  var DIAGRAMS = {
    id: 'diagrams', icon: '🕸', title: 'Diagrams: see the palace, or start from one',
    lead: 'A palace is a route, and a route is a diagram. Share turns one into the other, both ways.',
    blocks: [
      { p: 'Two cards in Share, under the file cards, work with diagrams. A diagram is words only and everything stays in this browser. Nothing is uploaded.' },
      { h: 'The palace as a diagram' },
      { p: 'The Diagrams card draws the route as text that a diagram tool can read. Every room is a group, every station is a numbered box and an arrow runs from each station to the next, carrying the way from the previous station when you wrote one. The items are small notes on their station.' },
      { ul: [
        'Pick the palace and a format. The text appears below at once. "⬇ Save the file" saves it, and Copy puts it on the clipboard.',
        'Three boxes decide what goes in: "Include the items on each place", "Number the places" and "Include emoji and picture names".',
        'The button on the right opens the diagram in its tool. It sends a copy: change it there and the palace does not change.'
      ] },
      { table: { head: ['Format', 'File ending', 'Opens in'], rows: [
        ['Mermaid flowchart', 'mmd', '🧜 Open in the Mermaid editor'],
        ['PlantUML', 'puml', '🌱 Open in the PlantUML editor'],
        ['Graphviz DOT', 'dot', '🕸 Open in Diagrams'],
        ['Mind map', 'sne-mindmap.json', '🧠 Open as a mind map']
      ] } },
      { h: 'A palace from a diagram' },
      { p: 'A flow, class, state, sequence or mind map diagram already has a route. The Palace from a diagram card turns its boxes, in order, into the places of a palace.' },
      { ol: [
        'Paste the diagram into the box, or choose a file. A file over 5 MB is refused before it is read.',
        'Check what the page found: the kind of diagram, the boxes, the arrows and the groups, and the route in order. The route follows the arrows. With no arrows it follows the order the boxes were written in.',
        'Choose Places: one box per place, or two or three boxes per place. With more than one, the boxes become items to remember and you name the places yourself.',
        'Tick "Use the groups as rooms" to turn the groups of the diagram into rooms. Without groups the places are spread over rooms of about eight.',
        'Type a Palace name, or keep the title of the diagram. Then press "Make a new palace", or add the places to the open palace.'
      ] },
      { ul: [
        'Words on an arrow become the way from the previous station.',
        'The words inside a box become items, three to a place. A box with more than three continues on the next place.',
        'Nothing is saved until you choose. A new palace opens in the Build view. Adding to the open palace saves a version first and can be undone.',
        'A palace holds at most 60 rooms and 800 places, so a bigger diagram is cut off there.'
      ] }
    ]
  };

  var VIDEO = {
    id: 'video', icon: '🎬', title: 'Video of the walk',
    lead: 'A character walks from place to place, the walk is read out and your pictures appear. Play it in the Whiteboard and save it as a video.',
    blocks: [
      { p: 'The video is a Whiteboard project made from the same walk script as the guided walk. It is made in this page, played and exported in the Whiteboard, and nothing is uploaded.' },
      { h: 'Where to start' },
      { ul: [
        'In the walk setup, press "🎬 Make a video of this walk". The kind of walk, the direction and the range of places you chose come along.',
        'Or open Share and use the "Video of the walk" card. It follows the palace that is open, and you can pick another one there.'
      ] },
      { table: { head: ['Option', 'What it does'], rows: [
        ['Kind of walk', 'Study, recall or eyes-closed, like the guided walk. A recall video shows the place first and the items after a pause. An eyes-closed video shows only the number and the name.'],
        ['Direction', 'Forwards or backwards.'],
        ['From place and To place', 'A range of the route. The default is the whole palace, even when it grows later.'],
        ['Character', 'Who walks, taken from the characters of the Whiteboard library.'],
        ['Picture size', 'Widescreen 16:9, Slides 16:9, Square or Vertical 9:16. Photos of places are shown in both 16:9 sizes and in Vertical, and left out of Square, which has no room for them.'],
        ['Board', 'The look of the board: Paper, White, Grid paper, Glass, Chalkboard (dark) or Blueprint (dark).'],
        ['Seconds to think at each place', 'Shown for recall and eyes-closed videos only: 1 to 60 seconds, 5 by default. The video waits about twice that long at each place.']
      ] } },
      { ul: [
        '"Read it aloud when it plays" decides whether the Whiteboard plays a voice. "Show captions" puts the words on the screen as text too.',
        '"A title card for each room" adds a card when a room starts, and "Show the photos of the places" adds the photos of your stations.'
      ] },
      { h: 'What the card tells you' },
      { p: 'Under the options the card says how many places, items and scenes the video has, about how long it runs and how big the file is. A line lists the pictures used: icons, emoji, drawings, item photos, numbered circles and station photos. An item without a small picture, or one that cannot be drawn, gets a numbered circle. A list of notes says what was left out.' },
      { h: 'Play and save' },
      { ul: [
        '"🎬 Open in the Whiteboard" opens the project there. "⬇ Save the file" saves it as a Whiteboard project file to open later.',
        'A video holds about 20 MB of pictures. When item photos, drawings or station photos would go over that, the rest are left out and a note says how many. Numbered circles take their place.',
        'The voice is made in the Whiteboard: press Prepare voice-over under Project there. An export makes it too. It uses the voice chosen in Settings → Read aloud, in the language of the palace settings.',
        'To get a video file, use Export in the Whiteboard. It saves WebM, and MP4 where your browser can make it.'
      ] },
      { note: 'A recall or eyes-closed video is a good way to practise away from the screen: listen, answer in your head during the pause, then hear the items.', kind: 'tip' }
    ]
  };

  var LIFECYCLE = {
    id: 'lifecycle', icon: '♻', title: 'Reuse, retire and interference',
    lead: 'A palace has a life: you learn material on it, you keep it, and when it is learned the route can rest or carry something new.',
    blocks: [
      { h: 'Retire' },
      { p: 'The Check tab suggests retiring a palace when at least 3 stations hold items, every one of them has reached the 60-day rung (the seventh) of the review ladder or a higher one, and nothing is due. A retired palace stops asking for reviews and no longer counts for interference. You can still open it, walk it and export it, and "Bring it back" makes it active again. The buttons sit on the Check tab and the Progress page, and the Library card menu has 💤 Retire and ↩ Bring back.' },
      { h: 'Reuse' },
      { ul: [
        'Reuse keeps the places (rooms, stations, descriptions, photos and the floor plan) and your practice days. It clears the items and restarts every station\'s review schedule, so the route can carry new material.',
        'Start it with "♻ Reuse the route…" on the Check tab, the Progress page or the Library card menu: give the new topic and name. A version "Before reusing the route" is saved first.',
        'The dialog offers to keep a retired copy of the current palace as an archive (named "… (archive)", on by default when there are items). When material is still being learned, you must tick "I understand that material I am still learning will be cleared from this route".',
        'The old topic is logged on the palace (the last 20 uses), so you know what it carried.',
        'Make the new pictures clearly different from the old: other colours, other senses, other characters.',
        'Review the new material early and often for the first weeks.'
      ] },
      { h: 'Avoid interference' },
      { ul: [
        'One palace per subject. Two palaces for the same subject double the work and the confusion.',
        'Do not let two palaces share places. When two palaces use places with the same names, their pictures compete there.',
        'Keep each fact in one palace. When a fact sits in two, the old picture and the new one fight.',
        'The Check tab compares the palace with the others you keep. Under "Keeping palaces apart" it lists three kinds of overlap: three or more places with the same names (at least 40 percent of the places that hold items in the smaller palace), two or more shared items, and the same topic. "Open it" jumps to the other palace.'
      ] },
      { h: 'Trash and versions' },
      { p: 'A palace you delete goes to the trash for 30 days. You can restore it or delete it for good from the Library (the 🗑 Trash filter shows up once something is in the trash).' },
      { p: 'Saved versions let you go back inside a palace. One is taken automatically every ten minutes while you edit, before an AI change, before an import over the palace, before a restore, before a reuse, before you clear review progress, before you delete a room or station that holds items or reviews, and before bulk adds (stations, placed items, spread items, floor plan changes) and before places are added from a diagram. "★ Save a named version" keeps one for good, and of the automatic copies the newest 15 are kept. On the Versions tab every version has Compare, Restore and Delete. Restore saves the current state first and keeps your progress for the stations that still exist.' }
    ]
  };

  var PRIVACY = {
    id: 'privacy', icon: '🔒', title: 'Where your data lives',
    lead: 'Palaces, pictures and progress are stored in this browser only.',
    blocks: [
      { ul: [
        'The data is in this browser\'s IndexedDB (the database sne-memory-palace). Clearing the browser\'s site data deletes it, so back up from Share.',
        'Photos, including item photos, stay in this browser. They are never sent to the AI. The drawing helper sends only words, and a drawing it makes is stored here too.',
        'An image prompt is plain text kept with its station. The page makes no picture and sends nothing: you copy the prompt to an image model yourself.',
        'Nothing is sent anywhere. The exceptions are the ✨ steps, which send the text you chose to your own AI provider (Leak Guard applies), and a reading voice that sends text to a service. Speak the walk aloud is off by default, and such a voice speaks only after you allow it in Settings → Read aloud.',
        'The page loads no remote scripts, styles, images or fonts.',
        'If two windows have the same palace open, the second one to save sees "This palace was saved in another window or tab, so your newest changes were not written." and can choose Load the other version, Keep mine or Save mine as a copy.'
      ] }
    ]
  };

  var TROUBLE = {
    id: 'trouble', icon: '🛟', title: 'Troubleshooting',
    lead: 'The usual questions.',
    blocks: [
      { table: { head: ['Problem', 'What to do'], rows: [
        ['"This browser does not allow saving palaces here…"', 'Private windows and some privacy settings block storage. Export the palace from Share to keep it, and open the page in a normal window.'],
        ['"This palace was saved in another window or tab…"', 'Choose Load the other version, Keep mine, or Save mine as a copy.'],
        ['Nothing is due, but I want to practise.', 'In Review choose 🗺 Anything instead of 📅 What is due, or walk the palace. An early good answer there is practice only: it does not move the schedule.'],
        ['One station keeps going wrong.', 'The picture is too weak. Open Progress → Needs attention, choose Strengthen the picture, and make it bigger, stranger and more sensory.'],
        ['I forgot half of a room.', 'The room is too big or the pictures are too alike. Split the room and make the pictures clearly different.'],
        ['The walk will not speak.', 'Check Settings → Read aloud for a voice in your language. A voice that sends text out of this device needs your permission there. Turn Speak the walk aloud off and the walk still works.'],
        ['An import dropped some of my file.', 'The report after the import lists what was dropped and why. A common cause is a picture that is not a PNG, JPEG, WebP or GIF.'],
        ['"The AI helper is not available in this window."', 'The page was not opened from the extension. Open it from the extension, and check that an AI provider is set up in its Options.'],
        ['My photo was refused as too large.', 'Choose a smaller photo. Photos are shrunk to about 480 pixels first, and one that is still over 1,500,000 characters of picture data is refused.'],
        ['The video is missing some pictures.', 'A video holds about 20 MB of pictures. The notes under the options say how many were left out. Use a smaller range of places, or turn off "Show the photos of the places".'],
        ['The Whiteboard did not open.', 'Press "⬇ Save the file" and open the file in the Whiteboard yourself.'],
        ['I deleted a palace by mistake.', 'Library → 🗑 Trash (the filter shows up once something is in the trash). Deleted palaces stay there for 30 days.']
      ] } }
    ]
  };

  var SHORTCUT_SECTION = {
    id: 'shortcuts', icon: '⌨', title: 'Keyboard shortcuts',
    lead: 'Press ? anywhere outside a text field to see this list in a dialog; its "Full guide" button opens this guide. On a Mac, Ctrl means ⌘ for save, undo and redo.',
    blocks: [
      { table: { head: ['Keys', 'What it does', 'Where'], rows: SHORTCUTS.map(function (s) { return [s.keys, s.what, s.where]; }) } }
    ]
  };

  var SECTIONS = [START, PRACTICE_SECTION, METHOD, PLACE, STATIONS, IMAGES, ART, NUMBERS, WALK, REVIEW, LADDER_SECTION, PROGRESS, AI, SHARE, DIAGRAMS, VIDEO, LIFECYCLE, PRIVACY, TROUBLE, SHORTCUT_SECTION];

  // ── helpers ──────────────────────────────────────────────────────────────────────────────────────

  function section(id) {
    for (var i = 0; i < SECTIONS.length; i++) { if (SECTIONS[i].id === id) { return SECTIONS[i]; } }
    return null;
  }

  function cell(text) { return String(text == null ? '' : text).replace(/\|/g, '\\|').replace(/\r?\n/g, ' '); }

  function blockMarkdown(b, out) {
    if (b.p != null) { out.push(b.p, ''); }
    else if (b.h != null) { out.push('### ' + b.h, ''); }
    else if (b.ul) { b.ul.forEach(function (t) { out.push('- ' + t); }); out.push(''); }
    else if (b.ol) { b.ol.forEach(function (t, i) { out.push((i + 1) + '. ' + t); }); out.push(''); }
    else if (b.note != null) { out.push('> ' + (b.kind === 'warn' ? '**Careful:** ' : '**Tip:** ') + b.note, ''); }
    else if (b.table) {
      out.push('| ' + b.table.head.map(cell).join(' | ') + ' |', '|' + b.table.head.map(function () { return '---'; }).join('|') + '|');
      b.table.rows.forEach(function (r) { out.push('| ' + r.map(cell).join(' | ') + ' |'); });
      out.push('');
    }
  }

  function toMarkdown() {
    var out = ['# Memory palace: guide', '',
      'The memory palace (method of loci) tool of the ServiceNow Copilot extension: build palaces, walk them, review them on a spaced schedule, and export or import them.', '',
      'This file is generated from `memory-palace/guide-content.js` (`SNEPalaceGuide.toMarkdown()`); the same guide opens in the tool under ❓ Guide.', ''];
    SECTIONS.forEach(function (s) {
      out.push('## ' + s.icon + ' ' + s.title, '', s.lead, '');
      s.blocks.forEach(function (b) { blockMarkdown(b, out); });
    });
    while (out.length && out[out.length - 1] === '') { out.pop(); }
    return out.join('\n') + '\n';
  }

  return { SECTIONS: SECTIONS, PRACTICES: PRACTICES, LADDER: LADDER, MAJOR: MAJOR, SHORTCUTS: SHORTCUTS, section: section, toMarkdown: toMarkdown };
});
