import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function loadWorkflow(filename) {
  return JSON.parse(readFileSync(join(root, 'workflows', filename), 'utf8'));
}

function nodeByName(workflow, name) {
  const node = workflow.nodes.find((n) => n.name === name);
  if (!node) throw new Error('Node fehlt: ' + name);
  return node;
}

function runCode(jsCode, nodes) {
  const $ = (name) => {
    if (!(name in nodes)) {
      throw new Error('Node nicht gemockt: ' + name);
    }
    const items = nodes[name];
    return {
      first: () => items[0],
      all: () => items
    };
  };
  const fn = new Function('$', jsCode);
  return fn($);
}

function item(json) {
  return { json };
}

const PAGE_ID = 'page-lern-1';

function gptJson(isCorrect, quality) {
  return {
    message: {
      content: JSON.stringify({
        is_correct: isCorrect,
        user_answer: 'A',
        correct_answer: 'A',
        question_text: 'Was ist ein Array?',
        explanation: 'Kurz.',
        example: 'Beispiel.',
        quality
      })
    }
  };
}

function matchJson(overrides = {}) {
  return {
    error: false,
    user_answer: 'A',
    answered_at: '2026-03-05T12:00:00.000Z',
    chat_id: 'YOUR_TELEGRAM_CHAT_ID',
    question_text: 'Was ist ein Array?',
    notion_page_id: 'active-1',
    question_id: 'q-1',
    correct_answer: 'A',
    explanation: 'Kurz.',
    subject: 'Informatik',
    difficulty: 'Schwer',
    options: 'A | B | C | D',
    page_id: PAGE_ID,
    ...overrides
  };
}

function historyJson(overrides = {}) {
  return {
    id: 'history-1',
    property_page_id: PAGE_ID,
    property_ease_factor: 2.5,
    property_interval: 0,
    property_repetitions: 0,
    property_times_correct: 0,
    property_times_incorrect: 0,
    ...overrides
  };
}

function lernJson(overrides = {}) {
  return {
    id: PAGE_ID,
    name: 'Arrays speichern Werte.',
    property_Schwierigkeitsgrad: 'Mittel',
    ...overrides
  };
}

function runSm2({ isCorrect = true, quality = 4, history = null, lern = [lernJson()], match = {} } = {}) {
  const workflow = loadWorkflow('Learn_Answer.json');
  const code = nodeByName(workflow, 'SM2 + History').parameters.jsCode;
  const historyItems = history === null ? [] : [item(history)];
  const result = runCode(code, {
    'GPT Bewertung': [item(gptJson(isCorrect, quality))],
    'Match Frage': [item(matchJson(match))],
    'Get Question History': historyItems,
    'Get Lernmaterial': lern.map(item)
  });
  return result[0].json;
}

function runSelector({ lern, history = [], existing = [] }) {
  const workflow = loadWorkflow('Learn_Create.json');
  const code = nodeByName(workflow, 'SR Selector + Adaptive').parameters.jsCode;
  const result = runCode(code, {
    'Get Lernmaterial2': lern.map(item),
    'Get Question History2': history.map(item),
    'Get Active Questions (Existing)': existing.map(item)
  });
  return result[0].json;
}

describe('Learn Answer SM2 + History', () => {
  test('Serie steigt bei richtiger Antwort und faellt bei falscher zurueck', () => {
    const up = runSm2({
      isCorrect: true,
      history: historyJson({
        property_consecutive_correct: 1,
        property_consecutive_incorrect: 0
      })
    });
    assert.equal(up.consecutive_correct, 2);
    assert.equal(up.consecutive_incorrect, 0);
    assert.equal(up.difficulty_changed, false);
    assert.equal(up.difficulty, 'Mittel');

    const down = runSm2({
      isCorrect: false,
      quality: 1,
      history: historyJson({
        property_consecutive_correct: 2,
        property_consecutive_incorrect: 0
      })
    });
    assert.equal(down.consecutive_correct, 0);
    assert.equal(down.consecutive_incorrect, 1);
    assert.equal(down.difficulty_changed, false);
  });

  test('dritte richtige Antwort hebt die Stufe genau einmal und setzt die Serie zurueck', () => {
    const first = runSm2({
      isCorrect: true,
      history: historyJson({
        property_consecutive_correct: 2,
        property_consecutive_incorrect: 0,
        property_times_correct: 2,
        property_repetitions: 2,
        property_interval: 6
      })
    });
    assert.equal(first.difficulty, 'Schwer');
    assert.equal(first.difficulty_changed, true);
    assert.equal(first.consecutive_correct, 0);
    assert.equal(first.consecutive_incorrect, 0);

    const second = runSm2({
      isCorrect: true,
      history: historyJson({
        property_consecutive_correct: first.consecutive_correct,
        property_consecutive_incorrect: first.consecutive_incorrect,
        property_times_correct: first.times_correct,
        property_repetitions: first.repetitions,
        property_interval: first.interval,
        property_ease_factor: first.ease_factor
      }),
      lern: [lernJson({ property_Schwierigkeitsgrad: first.difficulty })]
    });
    assert.equal(second.difficulty, 'Schwer');
    assert.equal(second.difficulty_changed, false);
    assert.equal(second.consecutive_correct, 1);
  });

  test('zweite falsche Antwort senkt die Stufe genau einmal und setzt die Serie zurueck', () => {
    const first = runSm2({
      isCorrect: false,
      quality: 1,
      history: historyJson({
        property_consecutive_correct: 0,
        property_consecutive_incorrect: 1,
        property_times_incorrect: 1
      })
    });
    assert.equal(first.difficulty, 'Leicht');
    assert.equal(first.difficulty_changed, true);
    assert.equal(first.consecutive_incorrect, 0);
    assert.equal(first.consecutive_correct, 0);

    const second = runSm2({
      isCorrect: false,
      quality: 1,
      history: historyJson({
        property_consecutive_correct: first.consecutive_correct,
        property_consecutive_incorrect: first.consecutive_incorrect,
        property_times_incorrect: first.times_incorrect
      }),
      lern: [lernJson({ property_Schwierigkeitsgrad: first.difficulty })]
    });
    assert.equal(second.difficulty, 'Leicht');
    assert.equal(second.difficulty_changed, false);
    assert.equal(second.consecutive_incorrect, 1);
  });

  test('Stufe bleibt bei Experte oben und bei Leicht unten', () => {
    const top = runSm2({
      isCorrect: true,
      history: historyJson({
        property_consecutive_correct: 2,
        property_consecutive_incorrect: 0
      }),
      lern: [lernJson({ property_Schwierigkeitsgrad: 'Experte' })]
    });
    assert.equal(top.difficulty, 'Experte');
    assert.equal(top.difficulty_changed, false);
    assert.equal(top.consecutive_correct, 0);

    const bottom = runSm2({
      isCorrect: false,
      quality: 1,
      history: historyJson({
        property_consecutive_correct: 0,
        property_consecutive_incorrect: 1
      }),
      lern: [lernJson({ property_Schwierigkeitsgrad: 'Leicht' })]
    });
    assert.equal(bottom.difficulty, 'Leicht');
    assert.equal(bottom.difficulty_changed, false);
    assert.equal(bottom.consecutive_incorrect, 0);
  });

  test('alte History-Zeile ohne Serienfelder zaehlt als 0', () => {
    const result = runSm2({
      isCorrect: true,
      history: historyJson()
    });
    assert.equal(result.consecutive_correct, 1);
    assert.equal(result.consecutive_incorrect, 0);
    assert.equal(result.history_exists, true);
  });

  test('leere Serienfelder zaehlen als 0', () => {
    const result = runSm2({
      isCorrect: false,
      quality: 1,
      history: historyJson({
        property_consecutive_correct: '',
        property_consecutive_incorrect: ''
      })
    });
    assert.equal(result.consecutive_correct, 0);
    assert.equal(result.consecutive_incorrect, 1);
  });

  test('ohne History startet die Serie bei der ersten Antwort', () => {
    const correct = runSm2({ isCorrect: true, history: null });
    assert.equal(correct.history_exists, false);
    assert.equal(correct.consecutive_correct, 1);
    assert.equal(correct.consecutive_incorrect, 0);
    assert.equal(correct.difficulty, 'Mittel');
    assert.equal(correct.difficulty_changed, false);

    const wrong = runSm2({ isCorrect: false, quality: 1, history: null });
    assert.equal(wrong.history_exists, false);
    assert.equal(wrong.consecutive_correct, 0);
    assert.equal(wrong.consecutive_incorrect, 1);
  });

  test('SM2 kommt mit leerem History-Item und leerem Lernmaterial-Item klar', () => {
    const workflow = loadWorkflow('Learn_Answer.json');
    const code = nodeByName(workflow, 'SM2 + History').parameters.jsCode;
    const result = runCode(code, {
      'GPT Bewertung': [item(gptJson(true, 4))],
      'Match Frage': [item(matchJson())],
      'Get Question History': [item({})],
      'Get Lernmaterial': [item({})]
    });
    const json = result[0].json;
    assert.equal(json.history_exists, false);
    assert.equal(json.consecutive_correct, 1);
    assert.equal(json.consecutive_incorrect, 0);
    assert.equal(json.interval, 1);
    assert.equal(json.repetitions, 1);
    assert.equal(json.difficulty, 'Leicht');
    assert.equal(json.difficulty_changed, false);
  });

  test('schreibt die Stufe aus dem Lernmaterial, nicht von der Frage', () => {
    const result = runSm2({
      isCorrect: true,
      history: historyJson({
        property_consecutive_correct: 2,
        property_consecutive_incorrect: 0
      }),
      match: { difficulty: 'Experte' },
      lern: [lernJson({ property_Schwierigkeitsgrad: 'Mittel' })]
    });
    assert.equal(result.difficulty, 'Schwer');
    assert.equal(result.difficulty_changed, true);
  });

  test('SM-2 bleibt bei erster richtiger Antwort unveraendert', () => {
    const result = runSm2({ isCorrect: true, quality: 4, history: null });
    assert.equal(result.times_correct, 1);
    assert.equal(result.times_incorrect, 0);
    assert.equal(result.repetitions, 1);
    assert.equal(result.interval, 1);
    assert.equal(result.ease_factor, 2.5);
  });

  test('SM-2 setzt das Intervall bei der zweiten richtigen Antwort auf 6', () => {
    const result = runSm2({
      isCorrect: true,
      quality: 5,
      history: historyJson({
        property_ease_factor: 2.5,
        property_interval: 1,
        property_repetitions: 1,
        property_times_correct: 1,
        property_times_incorrect: 0,
        property_consecutive_correct: 1,
        property_consecutive_incorrect: 0
      })
    });
    assert.equal(result.repetitions, 2);
    assert.equal(result.interval, 6);
    assert.equal(result.times_correct, 2);
    assert.equal(result.ease_factor, 2.6);
  });

  test('SM-2 setzt Wiederholungen und Intervall bei falscher Antwort zurueck', () => {
    const result = runSm2({
      isCorrect: false,
      quality: 1,
      history: historyJson({
        property_ease_factor: 2.5,
        property_interval: 6,
        property_repetitions: 2,
        property_times_correct: 2,
        property_times_incorrect: 0
      })
    });
    assert.equal(result.repetitions, 0);
    assert.equal(result.interval, 0);
    assert.equal(result.times_correct, 2);
    assert.equal(result.times_incorrect, 1);
    assert.equal(result.ease_factor, 1.96);
  });
});

describe('Learn Answer History-Nodes und Ablauf', () => {
  test('Create History und Update History schreiben die Serien als number', () => {
    const workflow = loadWorkflow('Learn_Answer.json');
    for (const name of ['Create History', 'Update History']) {
      const props = nodeByName(workflow, name).parameters.propertiesUi.propertyValues;
      const byKey = Object.fromEntries(props.map((p) => [p.key, p]));
      assert.equal(byKey['consecutive_correct|number'].numberValue, '={{ $json.consecutive_correct }}');
      assert.equal(byKey['consecutive_incorrect|number'].numberValue, '={{ $json.consecutive_incorrect }}');
    }
  });

  test('Schwierigkeit geht an die Lernmaterial-Seite, ohne den Rest zu blockieren', () => {
    const workflow = loadWorkflow('Learn_Answer.json');
    const update = nodeByName(workflow, 'Update Lernmaterial Schwierigkeit');
    assert.equal(update.parameters.pageId.value, '={{ $json.page_id }}');
    assert.equal(update.parameters.propertiesUi.propertyValues[0].key, 'Schwierigkeitsgrad|rich_text');

    const conn = workflow.connections;
    assert.equal(conn['SM2 + History'].main[0][0].node, 'Send Feedback');
    assert.equal(conn['Update History'].main[0][0].node, 'Prepare Difficulty Data');
    assert.equal(conn['Create History'].main[0][0].node, 'Prepare Difficulty Data');
    assert.equal(conn['Schwierigkeit ändern?'].main[0][0].node, 'Update Lernmaterial Schwierigkeit');
    assert.equal(conn['Schwierigkeit ändern?'].main[1][0].node, 'Get User Stats');
    assert.equal(conn['Update Lernmaterial Schwierigkeit'].main[0][0].node, 'Get User Stats');
  });

  test('leere History und Lernmaterial stoppen den Ablauf nicht', () => {
    const workflow = loadWorkflow('Learn_Answer.json');
    const history = nodeByName(workflow, 'Get Question History');
    const lern = nodeByName(workflow, 'Get Lernmaterial');
    const update = nodeByName(workflow, 'Update Lernmaterial Schwierigkeit');
    assert.equal(history.alwaysOutputData, true);
    assert.equal(lern.alwaysOutputData, true);
    assert.equal(lern.executeOnce, true);
    assert.equal(update.onError, 'continueRegularOutput');
    assert.equal(update.typeVersion, 2.2);
  });

  test('Prepare Difficulty Data gibt die SM2-Daten weiter', () => {
    const workflow = loadWorkflow('Learn_Answer.json');
    const code = nodeByName(workflow, 'Prepare Difficulty Data').parameters.jsCode;
    const sm2 = { page_id: PAGE_ID, difficulty: 'Schwer', difficulty_changed: true };
    const result = runCode(code, { 'SM2 + History': [item(sm2)] });
    assert.deepEqual(result[0].json, sm2);
  });
});

describe('Learn Create SR Selector + Adaptive', () => {
  test('hebt die Stufe nicht noch einmal wegen der Serie', () => {
    const result = runSelector({
      lern: [lernJson({ property_Schwierigkeitsgrad: 'Schwer' })],
      history: [historyJson({
        property_consecutive_correct: 3,
        property_consecutive_incorrect: 0,
        property_times_correct: 3,
        property_times_incorrect: 0,
        property_interval: 6,
        property_repetitions: 2,
        property_next_due: '2020-01-01T00:00:00.000Z'
      })]
    });
    assert.equal(result.selected_pages[0].difficulty, 'Schwer');
    assert.equal(result.selected_pages[0].difficulty_changed, false);
  });

  test('Quote ueber 80 Prozent gilt nur fuer den aktuellen Lauf', () => {
    const first = runSelector({
      lern: [lernJson({ property_Schwierigkeitsgrad: 'Mittel' })],
      history: [historyJson({
        property_times_correct: 5,
        property_times_incorrect: 0,
        property_consecutive_correct: 0,
        property_interval: 6,
        property_repetitions: 2,
        property_next_due: '2020-01-01T00:00:00.000Z'
      })]
    });
    assert.equal(first.selected_pages[0].difficulty, 'Schwer');
    assert.equal(first.selected_pages[0].difficulty_changed, true);

    const again = runSelector({
      lern: [lernJson({ property_Schwierigkeitsgrad: 'Mittel' })],
      history: [historyJson({
        property_times_correct: 5,
        property_times_incorrect: 0,
        property_consecutive_correct: 0,
        property_interval: 6,
        property_repetitions: 2,
        property_next_due: '2020-01-01T00:00:00.000Z'
      })]
    });
    assert.equal(again.selected_pages[0].difficulty, 'Schwer');
  });
});
