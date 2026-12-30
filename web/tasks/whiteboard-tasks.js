/**
 * AI task pack (see the pack loop in background/ai-tasks-bg.js) — ✏️ Whiteboard animation (whiteboard/).
 * whiteboard/ai.js parses every answer locally (WhiteboardAI.parseScript / parseScene / parseVisuals / parseCues /
 * parseTranslate / parseIcons, then SNEWhiteboard.normalize), so keep the JSON contracts below. whiteboard-svg returns
 * only SVG markup, which the page sanitises (SNEWhiteboard.sanitizeSvg) before it is drawn.
 */
(self.SNE_TASK_PACKS = self.SNE_TASK_PACKS || []).push(function (P) {
  var VISUAL = 'A visual item is {"kind": "text"|"icon"|"shape"|"svg"|"arrow"|"character"|"prop"|"callout", "text": "short words to write on the board (text, a label for shapes / arrows / characters, the words in a callout)", ' +
    '"icon": "one name from the ICON CANDIDATES list of the input (icon only, never invent a name)", "shape": "rect"|"roundrect"|"circle"|"ellipse"|"triangle"|"diamond"|"star"|"cloud"|"bubble" (shape only), ' +
    '"id": "a CHARACTERS / PROPS / CALLOUTS / ARROWS id of the LIBRARY CATALOGUE (character / prop / callout / library arrow only, never invent an id)", ' +
    '"describe": "what to draw as a simple line doodle (svg; also as a fallback for a character / prop the library lacks, e.g. a person at a laptop)", ' +
    '"region": "left"|"right"|"center"|"top"|"bottom"|"full", "ref": "a short name of this item, e.g. v1, used by cues"}. ' +
    'Use 2-5 items per scene, at most one "full" item, words on the board short (≤ 8 words each), a mix of characters, props, icons, text and doodles.';
  var SCENE = '{"title": "…", "beat": "hook"|"problem"|"explanation"|"example"|"takeaway"|"cta", "metaphor": "the ONE visual metaphor of this scene, e.g. a leaking bucket for lost tickets (empty only for a plain title or closing scene)", ' +
    '"narration": "…", "template": "a TEMPLATES id of the catalogue or \\"free\\"", "items": ["the template slot texts in slot order, each a string or {\"text\", \"icon\", \"character\", \"prop\", \"number\"} (template scenes only)"], ' +
    '"cast": [{"role": "a role of the cast", "expression": "one of the EXPRESSIONS", "action": "one of the ACTIONS (optional)", "pose": "one of the POSES when the input lists them (optional)", "speaks": true|false, "region": "left"|"right"|"center"}], ' +
    '"visuals": [ {visual item} ] (free scenes; draw the metaphor here), "cues": [{"ref": "a visual ref or the exact text of a template item", "word": "the word of THIS scene\'s narration that starts it"}], ' +
    '"emphasis": [{"ref": "a visual ref", "type": "pulse"|"pop"|"circle"|"underline"|"glow"|"shake", "word": "the word of the narration that says the key number or idea"}], ' +
    '"camera": "static"|"follow"|"zoom-in"|"pan"}';
  var STORY = 'STORY: follow the STORY ARC of the input — open with a hook (a surprising fact, a question or a familiar pain, never "in this video"), then the problem, the explanation, a concrete example (a real situation with a person, a ticket, a number from the source) and a takeaway or a call to action; the first scene starts with the "hook" line and the last scene ends with the "closing" line. ' +
    'PACING: follow PACING exactly — count the words: every scene 13-30 spoken words (5-12 seconds at 150 words per minute) and the whole narration within ±10 % of the length. ' +
    'NARRATION: it is read aloud — short spoken sentences, plain everyday words, the requested tone and language, no bullet lists, no headings, no stage directions, no "in this video", no "as you can see on the screen". ' +
    'VISUALS: one clear visual metaphor per idea (name it in "metaphor" and draw it), concrete pictures over abstract shapes. ' +
    'CAST: 1-3 people who return through the video ("cast" with a role such as customer, agent, manager, developer, a CHARACTERS id, a short first name and a default expression); every scene lists in "cast" who is on the board with the expression the story gives them (confused at the problem, happy at the fix), and the same role keeps the same character. Use "role" in a character visual instead of "id" when it shows a cast member. ';
  return {
    // task family 'write-doc' (background/tasks/task-families.js), resolved into `system` by ai-tasks-bg.js; the JSON contract is in `task`
    'whiteboard-storyboard': { tokens: 12000, noClip: true, family: 'write-doc', slots: { jsonOnly: true,
      role: 'You write the storyboard of a short whiteboard-explainer video (hand-drawn style) like a good explainer writer: a story with a hook, spoken narration and what is drawn on the board while it is spoken',
      input: 'You get the source (a topic, pasted text, the text of a document or a ServiceNow record / knowledge article), the goal, the audience, the target length with the PACING (word budget), the STORY ARC for the goal, the tone, the language of the narration, the drawing style, the CHARACTERS for the cast, the EXPRESSIONS and ACTIONS and the LIBRARY CATALOGUE (templates with their slots, character / prop / callout / arrow ids and the ICON CANDIDATES — the only ids and icon names you may use)',
      task: STORY + 'Use only facts from the source when a source text is given; a topic may use general knowledge, never invented numbers or names. Follow the goal (e.g. a post-mortem: what happened, impact, cause, fix, lessons). ' +
        'Use a template when its slots fit the scene (lists, steps, comparisons, timelines, numbers …), else "free" with visuals. Give each free visual a ref and add cues so things appear exactly when the narration says them (the cue word must appear in that scene\'s narration); add "emphasis" for key numbers and words. ' + VISUAL + '\n' +
        'Answer ONE JSON object: {"title": "…", "hook": "the opening line (spoken)", "closing": "the closing line (spoken)", "cast": [{"role": "customer", "character": "a CHARACTERS id", "name": "a short first name", "expression": "neutral"}], "scenes": [' + SCENE + ']}.' } },
    'whiteboard-scene-regen': { tokens: 3000, noClip: true, family: 'write-doc', slots: { jsonOnly: true,
      role: 'You write one scene of a whiteboard-explainer storyboard again',
      input: 'You get the whole storyboard (one line per scene), the number of the scene to write again with its current JSON, an instruction, the language of the narration and the LIBRARY CATALOGUE',
      task: 'Write only that scene again as the instruction asks, so it still fits between its neighbours and keeps its beat; same rules as the storyboard (spoken narration in the PACING word range, one visual metaphor, the same cast roles with fitting expressions, a template when its slots fit, else free visuals with refs, cue words that appear in the narration, ids and icon names only from the catalogue). ' + VISUAL + '\n' +
        'Answer ONE JSON object: {"scene": ' + SCENE + '}.' } },
    'whiteboard-svg': { tokens: 5000, family: 'write-doc', slots: { codeOnly: true,
      role: 'You draw one doodle for a whiteboard-explainer video, as clean SVG line art like a good illustrator with a marker',
      input: 'You get a short description of what to draw, the colour to use and, when your last drawing was rejected, the reasons',
      task: 'Draw it as SINGLE-COLOUR LINE ART: <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300">, only <path>, <line>, <polyline>, <circle>, <ellipse>, <rect> elements, each with stroke (the given colour, else #222222), one stroke-width of 4-6 for the whole drawing, stroke-linecap / stroke-linejoin round and fill="none". ' +
        'Make the silhouette instantly recognisable from far away (the shape people know: a bucket is a tapered cylinder with a handle, a rocket has a nose cone and fins); 15-45 strokes; bold shapes, no tiny details, hatching or shading; compose it in the middle of the viewBox with a 20-unit margin, every coordinate inside the viewBox; a few short motion or emphasis lines are fine. ' +
        'No <text> or letters, no <image>, no <style>, no <script>, no gradients, filters, links or external references, no comments. Use a ```svg fence.' } },
    'whiteboard-visuals': { tokens: 3000, family: 'write-doc', slots: { jsonOnly: true,
      role: 'You suggest the visuals for one scene of a whiteboard-explainer video',
      input: 'You get the scene title, its narration and the ICON CANDIDATES (the only icon names you may use)',
      task: 'Pick visuals that show what the narration says, in the order it says it. ' + VISUAL + '\nAnswer ONE JSON object: {"visual": [ {visual item} ]}.' } },
    'whiteboard-more-visual': { tokens: 3000, family: 'write-doc', slots: { jsonOnly: true,
      role: 'You make one scene of a whiteboard-explainer video more visual',
      input: 'You get the board size, the scene title, its narration, the elements already on the board (kind, words, position, size), the FREE REGIONS and the LIBRARY CATALOGUE',
      task: 'Add 1-4 items that show what the narration says and is not drawn yet: a character who speaks or acts, a prop, a callout with a short phrase, an arrow linking two ideas, an icon or a doodle. Put them only in the FREE REGIONS; keep words short; ids and icon names only from the catalogue. ' + VISUAL + '\nAnswer ONE JSON object: {"add": [ {visual item} ]}.' } },
    'whiteboard-cues': { tokens: 2000, family: 'write-doc', slots: { jsonOnly: true,
      role: 'You time the drawings of one whiteboard-explainer scene to its narration',
      input: 'You get the narration and the elements on the board (id, what it is, position) in drawing order',
      task: 'For each element pick the word of the narration at which it should start to be drawn: the word that names or introduces what it shows (a title at the first word, a label with its idea). Use only words that appear in the narration, exactly as written; leave out elements that have no fitting word. ' +
        'Answer ONE JSON object: {"cues": [{"id": "element id", "word": "a word or short phrase from the narration"}]}.' } },
    // task family 'modify': change one scene, keep the rest
    'whiteboard-scene-edit': { tokens: 6000, noClip: true, family: 'modify', slots: { jsonOnly: true,
      role: 'You change one scene of a whiteboard-explainer video as requested',
      input: 'You get the scene as JSON (title, narration, transition, holdMs and its elements with id, kind, position x / y / w / h in board pixels, text, icon, shape, colour, effect, startMs, drawMs, cue), the board size, the ICON CANDIDATES and the Request',
      task: 'Apply the Request and keep every element, value and id the Request does not mention. New elements get no id (or a new one); keep positions inside the board; icon names only from the ICON CANDIDATES; for a new doodle use kind "svg" with "describe" (what to draw) instead of svg markup. ' +
        'Answer ONE JSON object: {"scene": {"title", "narration", "transition", "holdMs", "elements": [ … ]}, "summary": "one line on what changed"}.' } },
    // family 'write-doc' (not 'modify'): the answer is spoken prose for a person, so humanised writing applies
    'whiteboard-narration': { tokens: 2000, family: 'write-doc', slots: {
      role: 'You rewrite the spoken narration of one scene of a whiteboard-explainer video',
      input: 'You get the scene title, the current narration and the Request (clearer, shorter, warmer, better for a voice-over, or translate into a language)',
      task: 'Rewrite only the narration as the Request asks: spoken, plain, 1-4 sentences, easy to say aloud, no stage directions; a translation keeps the meaning completely and keeps names, numbers and product names.',
      shape: 'Only the new narration text, nothing else.' } },
    'whiteboard-translate': { tokens: 9000, noClip: true, family: 'translate', slots: { jsonOnly: true,
      role: 'You translate a whiteboard-explainer video: the title, every narration and every text written on the board',
      input: 'You get the TARGET LANGUAGE and the video as JSON (scenes with id, title, narration, texts [{id, text}] and cues [{id, word}] — the word of the narration at which an element is drawn)',
      task: 'Translate the title, each scene title, narration and text completely and naturally for speaking; keep ids, names, numbers and product names. For every cue give the word (or short phrase) of the TRANSLATED narration that carries the same meaning, exactly as written there. ' +
        'Answer ONE JSON object in the same shape: {"title": "…", "scenes": [{"id": "…", "title": "…", "narration": "…", "texts": [{"id": "…", "text": "…"}], "cues": [{"id": "…", "word": "…"}]}]}.' } },
    'whiteboard-icon-suggest': { tokens: 800, family: 'write-doc', slots: { jsonOnly: true,
      role: 'You pick icons for one element of a whiteboard-explainer scene',
      input: 'You get the element (its words or what it shows), the scene title, its narration and the ICON CANDIDATES (the only icon names you may use)',
      task: 'Pick the 6 icons from the ICON CANDIDATES that show the element\'s meaning best, best first. Answer ONE JSON object: {"icons": ["name", …]}.' } },
    // v3 (📝 Script view, cast, metaphors) — family 'write-doc': the answer is narration a person listens to (JSON contract in `task`)
    'whiteboard-narration-rewrite': { tokens: 9000, noClip: true, family: 'write-doc', slots: { jsonOnly: true,
      role: 'You edit the spoken narration of a whole whiteboard-explainer video, like a script editor',
      input: 'You get an INSTRUCTION (shorter to a length, punchier, simpler words, more examples, another tone, fix the story arc …), the TARGET LENGTH, the SCOPE, the LANGUAGE, the GOAL ARC, the CAST and the video as JSON (scenes with id, title, narration, seconds, beat, metaphor and cues — the word of the narration at which an element is drawn)',
      task: 'Apply the INSTRUCTION to the narration and keep everything it does not ask to change: facts, names, numbers, the cast and the order of ideas. The narration is read aloud: short spoken sentences, plain words, no lists, no "in this video". Fit the TARGET LENGTH (150 words per minute, 5-12 s per scene). ' +
        'Change a scene with {"op": "set", "id", "narration", "title"?, "beat"?, "metaphor"?, "cues"?: [{"id": "element id", "word": "the word of the NEW narration that starts it, exactly as written"}]}; give cues for every cue of the scene whose word you changed. Only when the SCOPE is the whole video and the instruction needs it: {"op": "insert", "after": "a scene id or \\"start\\"", "title", "narration", "beat", "metaphor"}, {"op": "remove", "id"}, {"op": "move", "id", "after": "a scene id or \\"start\\""}. ' +
        'Answer ONE JSON object: {"summary": "one line on what changed", "patches": [ … ]}.' } },
    'whiteboard-cast': { tokens: 1500, family: 'write-doc', slots: { jsonOnly: true,
      role: 'You cast the people of a whiteboard-explainer video',
      input: 'You get the source or topic, the goal, the audience, the CHARACTERS of the library (the only ids you may use) and the EXPRESSIONS',
      task: 'Pick 1-3 people the story follows (e.g. the customer with the problem, the agent who helps, a manager who decides), each with a role, the CHARACTERS id that fits, a short friendly first name that suits the audience and a default expression. Two people never share one character. ' +
        'Answer ONE JSON object: {"cast": [{"role": "customer", "character": "id", "name": "Mia", "expression": "neutral", "why": "one short line"}]}.' } },
    'whiteboard-metaphor': { tokens: 1500, family: 'write-doc', slots: { jsonOnly: true,
      role: 'You find visual metaphors for one scene of a whiteboard-explainer video',
      input: 'You get the video title, the scene title, its beat, the current metaphor, its narration and what is already on the board',
      task: 'Suggest 3 different, concrete visual metaphors that make the idea of the narration instantly clear on a whiteboard (e.g. a leaking bucket for lost tickets, a traffic jam for a queue, a relay race for a hand-over); each one simple enough to draw as a doodle. ' +
        'Answer ONE JSON object: {"ideas": [{"metaphor": "a short name", "describe": "what to draw, in a few words", "why": "one line on why it fits"}]}.' } }
  };
});
