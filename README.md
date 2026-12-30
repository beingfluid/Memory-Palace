# Memory palace

Build memory palaces (the method of loci), walk them, and practise recalling what you put there. It runs entirely in your browser.

**Open it: https://beingfluid.github.io/Memory-Palace/**

## What you can do

- Build palaces from your own places or from the worked examples: rooms, stations, pictures, floor plan.
- Walk a palace forwards, backwards or in random order.
- Practise with spaced review and follow your progress.
- Export and import palaces (JSON, Markdown, CSV, Anki, print) and turn them into diagrams.
- Turn a walk into a whiteboard video (the bundled Whiteboard page).
- ✨ Let AI help build palaces and pictures, with GitHub Copilot or your own API key.

The in-app **❓ Guide** explains every part.

## Your data

Palaces and progress are saved in this browser only. There is no account and no server. Clearing the site data deletes them, so keep a backup (Share → backup).

The site does not see the palaces you made in the browser extension. Export them there and import the file here.

## ✨ AI

Press **🔑 AI key** at the top right and pick a provider: GitHub Copilot, OpenAI, Anthropic, Google Gemini, OpenRouter or another OpenAI-compatible server.

For **GitHub Copilot**, paste a [fine-grained personal access token](https://github.com/settings/personal-access-tokens/new) that has only the account permission **Copilot Requests** and no repository access. Classic tokens do not work. A website can't offer the GitHub sign-in window, and Copilot offers it fewer models than your editor does (GPT-4.1 and GPT-4o work). GitHub does not document Copilot for use from websites, so this can stop working.

- The key and the text you send go from your browser straight to that provider, which bills you.
- The key is forgotten when the tab closes, unless you tick "Remember the key on this device". Every site under `beingfluid.github.io` shares that browser storage.
- Before anything is sent, a check warns you about passwords, e-mail addresses and similar values.

## Differences from the extension

- AI uses a key or token you paste in, not the extension's sign-ins.
- No buttons to open diagrams in other tools; save the diagram file instead.
- No Presenter or video editor hand-off from the Whiteboard.
- Voices are the ones your browser offers.

## Run it yourself

Serve the folder with any static web server, for example `python -m http.server`, and open the address it prints. There is no build step.

## Licence

MIT, see [LICENSE](LICENSE). Bundled libraries and fonts: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
