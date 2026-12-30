/**
 * SN Copilot — Default Code Snippets
 * Bundled snippets that are seeded on first run if the user has none.
 * Loaded by options.html (and content/editor-panel.js via manifest) before
 * their main scripts. Updates here only affect new installs unless the
 * SEED_FLAG below is bumped.
 */
window.SN_DEFAULT_SNIPPETS = [
  {
    label: 'grQueryActive',
    detail: 'Query active records from a table (linked tab stops)',
    insertText:
      "var ${1:gr} = new GlideRecord('${2:incident}');\n" +
      "${1:gr}.addQuery('active', true);\n" +
      "${1:gr}.addQuery('${3:state}', ${4:1});\n" +
      "${1:gr}.query();\n" +
      "while (${1:gr}.next()) {\n" +
      "    ${0}\n" +
      "}"
  },
  {
    label: 'gsLog',
    detail: 'Log info with class.method prefix',
    insertText:
      "gs.info('${1:ClassName}.${2:methodName}: ' + ${3:value});"
  },
  {
    label: 'try',
    detail: 'try/catch with contextual error logging',
    insertText:
      "try {\n" +
      "    ${0}\n" +
      "} catch (e) {\n" +
      "    gs.error('${1:Class}.${2:method}: ' + e.message);\n" +
      "}"
  },
  {
    label: 'sndoc',
    detail: 'SNDOC comment block (name, description, params, returns)',
    insertText:
      "/**\n" +
      " * @name ${1:methodName}\n" +
      " * @description ${2:What it does}\n" +
      " * @param {${3:type}} ${4:name} - ${5:description}\n" +
      " * @returns {${6:type}} ${7:description}\n" +
      " */\n" +
      "${0}"
  },
  {
    label: 'bdd',
    detail: 'ATF two-level BDD scaffold (Given / When / Then)',
    insertText:
      "describe('Given the script include ${1:ClassName}, ', function() {\n" +
      "    describe('When the method ${2:methodName} is executed, ', function() {\n" +
      "        it('Then it should ${3:expected behaviour}', function() {\n" +
      "            // Arrange\n" +
      "            ${0}\n" +
      "            // Act\n" +
      "            // Assert\n" +
      "        });\n" +
      "    });\n" +
      "});"
  }
];

// Bump this suffix to force re-seeding for users who deleted defaults.
window.SN_DEFAULT_SNIPPETS_SEED_FLAG = 'sne_snippets_seeded_v1';
