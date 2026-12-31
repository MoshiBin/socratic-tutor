import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { diagnosticLead, reviewsDue } from './learning.js';

const parse = JSON.parse;
const stringify = JSON.stringify;
const titleKey = title => title.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

function readTurn(row) {
  const turn = parse(row.record);
  if (turn.action === 'start') turn.tutor.lead = diagnosticLead(turn.tutor.lead);
  return turn;
}

export function openStore(path) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS topics (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      provider TEXT NOT NULL,
      revision INTEGER NOT NULL,
      updated INTEGER NOT NULL,
      state TEXT NOT NULL CHECK (json_valid(state))
    ) STRICT;
    CREATE TABLE IF NOT EXISTS turns (
      topic_id TEXT NOT NULL REFERENCES topics(id),
      revision INTEGER NOT NULL,
      request_id TEXT NOT NULL,
      created INTEGER NOT NULL,
      record TEXT NOT NULL CHECK (json_valid(record)),
      PRIMARY KEY (topic_id, revision),
      UNIQUE (topic_id, request_id)
    ) STRICT;
  `);

  const read = db.prepare('SELECT * FROM topics WHERE id = ?');
  const turns = db.prepare('SELECT record, created FROM turns WHERE topic_id = ? AND revision <= ? ORDER BY revision');
  const recent = db.prepare('SELECT record FROM turns WHERE topic_id = ? AND revision <= ? ORDER BY revision DESC LIMIT 12');
  const priorTurn = db.prepare('SELECT revision, record FROM turns WHERE topic_id = ? AND request_id = ?');
  // Old topic snapshots stored the attempt number alone. Ignore turns without a graded answer.
  const sourceTurn = db.prepare(`
    SELECT request_id FROM turns WHERE topic_id = ?
      AND json_extract(record, '$.grade.verdict') IN ('correct', 'partial', 'incorrect')
    ORDER BY revision LIMIT 1 OFFSET ?
  `);
  const insertTopic = db.prepare('INSERT INTO topics VALUES (?, ?, ?, 1, ?, ?)');
  const updateTopic = db.prepare('UPDATE topics SET provider = ?, revision = ?, updated = ?, state = ? WHERE id = ? AND revision = ?');
  const insertTurn = db.prepare('INSERT INTO turns VALUES (?, ?, ?, ?, ?)');
  const rows = db.prepare('SELECT * FROM topics ORDER BY updated DESC');

  function get(id) {
    const row = read.get(id);
    if (!row) return null;
    const lesson = parse(row.state);
    if (row.revision === 1 && lesson.pending) lesson.pending.lead = diagnosticLead(lesson.pending.lead);
    return { id, revision: row.revision, provider: row.provider, lesson };
  }
  function detail(id) {
    const topic = get(id);
    if (!topic) return null;
    return {
      ...topic, due: reviewsDue(topic.lesson).map(skill => skill.id),
      history: turns.all(id, topic.revision).map(row => ({ ...readTurn(row), created: row.created }))
    };
  }
  function dashboard() {
    const suggestions = new Map();
    const saved = rows.all();
    const liveTopics = new Set(saved.filter(row => row.provider !== 'demo').map(row => titleKey(row.title)));
    const topics = saved.map(row => {
      const lesson = parse(row.state);
      const current = lesson.skills.find(skill => skill.id === (lesson.pending?.skill ?? lesson.focus));
      const assessing = ['diagnostic', 'final'].includes(lesson.phase);
      if (!assessing) {
        for (const suggestion of lesson.suggestions) {
          const key = titleKey(suggestion.title);
          if (!key || liveTopics.has(key) || key === titleKey(row.title)) continue;
          const other = suggestions.get(key);
          if (other && (!other.demo || row.provider === 'demo')) continue;
          const source = lesson.skills.find(skill => skill.title === suggestion.skill);
          if (suggestion.relation === 'Prerequisite' && source?.level >= lesson.target) continue;
          const sourceTurnId = suggestion.sourceTurnId ?? sourceTurn.get(row.id, suggestion.attempt - 1)?.request_id;
          if (!sourceTurnId) continue;
          suggestions.set(key, {
            ...suggestion, sourceTurnId, from: row.title, fromId: row.id, demo: row.provider === 'demo'
          });
        }
      }
      const progress = lesson.skills.reduce((sum, skill) => sum + Math.min(lesson.target, skill.level), 0);
      return {
        id: row.id, title: row.title, provider: row.provider, phase: lesson.phase,
        currentSkill: current?.title ?? null, question: lesson.pending?.question ?? null,
        attempts: lesson.attempts, target: lesson.target, revision: row.revision,
        progress: Math.round(100 * progress / (lesson.target * lesson.skills.length)),
        skills: lesson.skills.length, due: reviewsDue(lesson).length, updated: row.updated
      };
    });
    return {
      topics, suggestions: [...suggestions.values()].sort((a, b) => Number(a.demo) - Number(b.demo)).slice(0, 12)
    };
  }
  function save(id, expected, provider, lesson, record, now) {
    if (record.grade && record.grade.verdict !== 'clarification') {
      for (const suggestion of lesson.suggestions) {
        if (suggestion.attempt === lesson.attempts) suggestion.sourceTurnId = record.id;
      }
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      if (expected === 0) insertTopic.run(id, lesson.title, provider, now, stringify(lesson));
      else if (!updateTopic.run(provider, expected + 1, now, stringify(lesson), id, expected).changes) {
        db.exec('ROLLBACK');
        return false;
      }
      insertTurn.run(id, expected + 1, record.id, now, stringify(record));
      db.exec('COMMIT');
      return true;
    } catch (error) {
      db.exec('ROLLBACK');
      if (error.errcode === 1555 || error.errcode === 2067) return false;
      throw error;
    }
  }
  return {
    get, detail, dashboard, save,
    recent: (id, revision = Number.MAX_SAFE_INTEGER) => recent.all(id, revision).reverse().map(readTurn),
    hasTurn: (id, request) => Boolean(priorTurn.get(id, request)),
    priorTurn(id, request) {
      const row = priorTurn.get(id, request);
      return row && { revision: row.revision, record: parse(row.record) };
    },
    close: () => db.close()
  };
}
