import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import { NumberInput } from "../components/NumberInput";
import { PracticeControls } from "../components/PracticeControls";

type CatalanView = "study" | "library" | "import" | "prompt";
type StudyMode = "Random" | "Weak" | "Fresh" | "Mistakes";
export type AnswerMode = "Gap" | "Full";
type DeckSource = "built-in" | "local";

interface DeckManifestItem {
  name: string;
  fileName: string;
}

export interface CatalanCard {
  deckName: string;
  section: string;
  prompt: string;
  masked: string;
  answer: string;
  missing: string;
  termId: string;
}

export interface CatalanDeck {
  name: string;
  source: DeckSource;
  cards: CatalanCard[];
}

export interface CatalanCardStats {
  seen: number;
  correct: number;
  incorrect: number;
  streak: number;
  retry_attempts: number;
  retry_correct: number;
  last_result: string;
  last_seen?: string;
  last_missed?: string;
}

interface CatalanDailyEntry {
  attempts: number;
  correct: number;
  incorrect: number;
  retry_attempts: number;
  words: Record<string, true>;
}

export interface CatalanProgress {
  [deckName: string]: Record<string, CatalanCardStats> | Record<string, CatalanDailyEntry> | undefined;
  __daily?: Record<string, CatalanDailyEntry>;
}

interface CatalanFeedback {
  correct: boolean;
  spelling: string;
}

interface CatalanSessionReview {
  firstCorrect: boolean;
  retries: number;
  corrected: boolean;
}

interface CatalanSessionResult {
  total: number;
  reviewed: number;
  firstCorrect: number;
  retries: number;
  corrected: number;
  completed: boolean;
}

interface DeckSummary {
  deck: CatalanDeck;
  attempts: number;
  correct: number;
  incorrect: number;
  studied: number;
  hard: number;
  accuracy: number;
  coverage: number;
  sections: number;
}

const DISPLAY_GAP = "___";
const PLACEHOLDER_CHARS = new Set(["_", "?", "*"]);
const PROGRESS_STORAGE_KEY = "catWordsProgress";
const PROGRESS_SEEDED_KEY = "catWordsProgressSeededFromAppData";
const IMPORTED_DECKS_STORAGE_KEY = "catWordsImportedDecks";
export const CATALAN_PROGRESS_UPDATED_EVENT = "catWordsProgressUpdated";
export const CATALAN_DECKS_UPDATED_EVENT = "catWordsDecksUpdated";
const TEMPLATE_CSV = "section,prompt,masked,answer,missing";

const BUILT_IN_DECKS: DeckManifestItem[] = [
  {
    name: "Classe 10 - L'accent i la di\u00e8resi",
    fileName: "Classe 10 - L'accent i la di\u00e8resi.csv",
  },
  {
    name: "Classe 12 - L'apostrofaci\u00f3",
    fileName: "Classe 12 - L'apostrofaci\u00f3.csv",
  },
  {
    name: "Classe 17 - G j tg tj",
    fileName: "Classe 17 - G j tg tj.csv",
  },
  {
    name: "Classe 6 - L'ortografia de la vocal neutra",
    fileName: "Classe 6 - L'ortografia de la vocal neutra.csv",
  },
  {
    name: "s",
    fileName: "s.csv",
  },
];

const ACCENT_DECK_NAME = BUILT_IN_DECKS[0]?.name ?? "";
const ACCENT_SENTENCE_WORD = "{{word}}";
const HARD_WORD_RECOVERY_STREAK = 2;

const PROMPT_TEMPLATE = `You will receive a Catalan presentation, slide export, or pasted lesson text that contains fill-in-the-gap vocabulary exercises and an answer key.

Extract every gap word and match it to its correct answer.

Return exactly one CSV block and nothing else.

Use this column order exactly:
section,prompt,masked,answer,missing

Rules:
- section: slide title, unit, chapter, or topic. Use General if unclear.
- prompt: the shortest useful exercise context or sentence.
- masked: the exercise word with underscores only for the missing letters. Keep one underscore per missing letter.
- answer: the full correct word.
- missing: only the missing letters, in order, lowercase unless the source clearly uses uppercase.
- Preserve accents, apostrophes, hyphens, and Catalan spelling exactly.
- Keep duplicate words if they appear in different sections or prompts.
- Skip items that are not actual gap-fill words.
- If the slide already shows the answer, still extract it.
- Do not add comments, bullets, explanations, markdown tables, or prose.`;

const COLUMN_ALIASES: Record<string, string> = {
  section: "section",
  unit: "section",
  chapter: "section",
  topic: "section",
  group: "section",
  deck_section: "section",
  prompt: "prompt",
  clue: "prompt",
  context: "prompt",
  sentence: "prompt",
  exercise: "prompt",
  question: "prompt",
  masked: "masked",
  mask: "masked",
  gap: "masked",
  blank: "masked",
  word_with_gap: "masked",
  masked_word: "masked",
  gap_word: "masked",
  answer: "answer",
  solution: "answer",
  correct: "answer",
  correct_word: "answer",
  full_word: "answer",
  word: "answer",
  missing: "missing",
  letters: "missing",
  missing_letters: "missing",
  gap_answer: "missing",
  fill: "missing",
  target: "missing",
  term_id: "term_id",
  termid: "term_id",
  id: "term_id",
};

function cx(...tokens: Array<string | false | null | undefined>): string {
  return tokens.filter(Boolean).join(" ");
}

export function publicAsset(path: string): string {
  return `${import.meta.env.BASE_URL}${path.replace(/^\/+/, "")}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function blankStats(): CatalanCardStats {
  return {
    seen: 0,
    correct: 0,
    incorrect: 0,
    streak: 0,
    retry_attempts: 0,
    retry_correct: 0,
    last_result: "",
  };
}

function coerceStats(value: unknown): CatalanCardStats {
  if (!isRecord(value)) {
    return blankStats();
  }

  const lastResult = asString(value.last_result);
  const lastSeen = asString(value.last_seen) || undefined;
  return {
    seen: Number(value.seen) || 0,
    correct: Number(value.correct) || 0,
    incorrect: Number(value.incorrect) || 0,
    streak: Number(value.streak) || 0,
    retry_attempts: Number(value.retry_attempts) || 0,
    retry_correct: Number(value.retry_correct) || 0,
    last_result: lastResult,
    last_seen: lastSeen,
    last_missed: asString(value.last_missed) || (lastResult === "incorrect" ? lastSeen : undefined),
  };
}

function sanitizeProgress(value: unknown): CatalanProgress {
  if (!isRecord(value)) {
    return {};
  }

  const progress: CatalanProgress = {};
  Object.entries(value).forEach(([deckName, deckValue]) => {
    if (deckName === "__daily") {
      if (isRecord(deckValue)) {
        progress.__daily = Object.fromEntries(
          Object.entries(deckValue)
            .filter(([, entry]) => isRecord(entry))
            .map(([dateKey, entry]) => {
              const daily = entry as Record<string, unknown>;
              const words: Record<string, true> = {};
              if (isRecord(daily.words)) {
                Object.keys(daily.words).forEach((wordKey) => {
                  words[wordKey] = true;
                });
              }
              return [
                dateKey,
                {
                  attempts: Number(daily.attempts) || 0,
                  correct: Number(daily.correct) || 0,
                  incorrect: Number(daily.incorrect) || 0,
                  retry_attempts: Number(daily.retry_attempts) || 0,
                  words,
                },
              ];
            }),
        );
      }
      return;
    }

    if (!isRecord(deckValue)) {
      return;
    }

    progress[deckName] = Object.fromEntries(
      Object.entries(deckValue).map(([termId, stats]) => [termId, coerceStats(stats)]),
    );
  });

  return progress;
}

export function loadStoredCatalanProgress(): CatalanProgress {
  if (typeof window === "undefined") {
    return {};
  }

  try {
    return sanitizeProgress(JSON.parse(window.localStorage.getItem(PROGRESS_STORAGE_KEY) || "{}"));
  } catch {
    return {};
  }
}

export function saveStoredCatalanProgress(progress: CatalanProgress, notify = true): void {
  if (typeof window === "undefined") {
    return;
  }
  window.localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(progress));
  if (notify) {
    window.dispatchEvent(new CustomEvent(CATALAN_PROGRESS_UPDATED_EVENT));
  }
}

function hasProgressEntries(progress: CatalanProgress): boolean {
  return Object.keys(progress).some((key) => key !== "__daily" && isRecord(progress[key]));
}

function normalizeHeader(value: string): string {
  return value
    .replace(/^\uFEFF/, "")
    .trim()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function parseCSVRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1];

    if (char === '"' && quoted && next === '"') {
      cell += '"';
      index += 1;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (char === "," && !quoted) {
      row.push(cell);
      cell = "";
    } else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && next === "\n") {
        index += 1;
      }
      row.push(cell);
      if (row.some((part) => part.trim())) {
        rows.push(row);
      }
      row = [];
      cell = "";
    } else if (char !== undefined) {
      cell += char;
    }
  }

  row.push(cell);
  if (row.some((part) => part.trim())) {
    rows.push(row);
  }

  return rows;
}

function csvToRecords(text: string): Array<Record<string, string>> {
  const rows = parseCSVRows(text);
  const headerRow = rows.shift();
  if (!headerRow) {
    throw new Error("CSV is empty.");
  }

  const headers = headerRow.map((header) => COLUMN_ALIASES[normalizeHeader(header)] ?? normalizeHeader(header));
  if (!headers.includes("masked") || !headers.includes("answer")) {
    throw new Error("CSV needs masked and answer columns.");
  }

  return rows.map((parts) =>
    Object.fromEntries(headers.map((header, index) => [header, (parts[index] || "").trim()])),
  );
}

function chars(value: string): string[] {
  return Array.from(value || "");
}

function deriveMissing(masked: string, answer: string): string {
  const answerChars = chars(answer);
  return chars(masked)
    .map((char, index) => (PLACEHOLDER_CHARS.has(char) ? answerChars[index] || "" : ""))
    .join("");
}

function simpleHash(value: string): string {
  let hash = 5381;
  for (const char of value) {
    hash = (hash * 33) ^ (char.codePointAt(0) || 0);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function canonicalizeCatalanCards(text: string, deckName: string): CatalanCard[] {
  const records = csvToRecords(text);
  const cards = records
    .map((record, index) => {
      const masked = asString(record.masked);
      const answer = asString(record.answer);
      if (!masked || !answer) {
        return null;
      }

      const prompt = asString(record.prompt);
      const section = asString(record.section) || "General";
      const missing = asString(record.missing) || deriveMissing(masked, answer);
      const rawTermId = asString(record.term_id);
      const termId = rawTermId || `${simpleHash([section, prompt, masked, answer].join("|"))}-${index + 1}`;

      return {
        deckName,
        section,
        prompt,
        masked,
        answer,
        missing,
        termId,
      };
    })
    .filter((card): card is CatalanCard => card !== null);

  if (cards.length === 0) {
    throw new Error("CSV has no usable rows.");
  }

  return cards;
}

function sanitizeDeckName(value: string): string {
  const cleaned = value.replace(/[<>:"/\\|?*]+/g, " ").replace(/\s+/g, " ").trim();
  return cleaned.slice(0, 80) || "Catalan deck";
}

export function loadImportedCatalanDecks(): CatalanDeck[] {
  if (typeof window === "undefined") {
    return [];
  }

  try {
    const parsed = JSON.parse(window.localStorage.getItem(IMPORTED_DECKS_STORAGE_KEY) || "[]") as unknown;
    if (!Array.isArray(parsed)) {
      return [];
    }

    const decks: Array<CatalanDeck | null> = parsed
      .filter(isRecord)
      .map((deck) => {
        const name = sanitizeDeckName(asString(deck.name));
        const cards = Array.isArray(deck.cards)
          ? deck.cards
              .filter(isRecord)
              .map((card) => ({
                deckName: name,
                section: asString(card.section) || "General",
                prompt: asString(card.prompt),
                masked: asString(card.masked),
                answer: asString(card.answer),
                missing: asString(card.missing),
                termId: asString(card.termId) || asString(card.term_id),
              }))
              .filter((card) => card.masked && card.answer && card.termId)
          : [];
        return cards.length ? { name, source: "local" as const, cards } : null;
      });
    return decks.filter((deck): deck is CatalanDeck => deck !== null);
  } catch {
    return [];
  }
}

export function saveImportedCatalanDecks(decks: CatalanDeck[], notify = true): void {
  if (typeof window === "undefined") {
    return;
  }
  window.localStorage.setItem(IMPORTED_DECKS_STORAGE_KEY, JSON.stringify(decks));
  if (notify) {
    window.dispatchEvent(new CustomEvent(CATALAN_DECKS_UPDATED_EVENT));
  }
}

export async function loadBuiltInCatalanDecks(): Promise<CatalanDeck[]> {
  return Promise.all(
    BUILT_IN_DECKS.map(async (deck) => {
      const response = await fetch(encodeURI(publicAsset(`catalan/decks/${deck.fileName}`)));
      if (!response.ok) {
        throw new Error(`Could not load ${deck.fileName}.`);
      }
      const cards = canonicalizeCatalanCards(await response.text(), deck.name);
      if (deck.name === ACCENT_DECK_NAME) {
        const sentencesByAnswer = new Map(cards
          .filter((card) => card.prompt.includes(ACCENT_SENTENCE_WORD))
          .map((card) => [normalizeCatalanAnswer(card.answer), card.prompt]));
        // Reuse the same sentence in other sections without changing the card's progress ID.
        for (const card of cards) {
          const sentence = sentencesByAnswer.get(normalizeCatalanAnswer(card.answer));
          if (sentence) card.prompt = sentence;
        }
      }
      return {
        name: deck.name,
        source: "built-in" as const,
        cards,
      };
    }),
  );
}

function localDateKey(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function recentDateKeys(days = 14): string[] {
  const keys: string[] = [];
  const today = new Date();
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const date = new Date(today);
    date.setDate(today.getDate() - offset);
    keys.push(localDateKey(date));
  }
  return keys;
}

function formatDayLabel(key: string): string {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(year, (month || 1) - 1, day || 1).toLocaleDateString(undefined, { weekday: "short" });
}

function deckProgress(progress: CatalanProgress, deckName: string): Record<string, CatalanCardStats> {
  const value = progress[deckName];
  return isRecord(value) ? (value as Record<string, CatalanCardStats>) : {};
}

export function statsForCatalanCard(progress: CatalanProgress, card: CatalanCard): CatalanCardStats {
  return {
    ...blankStats(),
    ...(deckProgress(progress, card.deckName)[card.termId] ?? {}),
  };
}

function isHard(stats: CatalanCardStats): boolean {
  return stats.incorrect > 0 && stats.streak < HARD_WORD_RECOVERY_STREAK;
}

function rankHardWords(cards: CatalanCard[], progress: CatalanProgress) {
  return cards
    .map((card) => ({ card, stats: statsForCatalanCard(progress, card) }))
    .filter(({ stats }) => isHard(stats))
    .sort(({ stats: a }, { stats: b }) =>
      a.streak - b.streak || b.incorrect - a.incorrect || (b.last_missed ?? "").localeCompare(a.last_missed ?? ""),
    );
}

function hardnessScore(stats: CatalanCardStats): number {
  if (!stats.seen) {
    return 2.5;
  }

  if (!isHard(stats)) return 1;
  return 3 + (stats.incorrect / stats.seen) * 4 + Math.min(stats.incorrect, 5) * 0.5;
}

function shuffleCards(cards: CatalanCard[]): CatalanCard[] {
  return [...cards].sort(() => Math.random() - 0.5);
}

function weightedShuffle(cards: CatalanCard[], progress: CatalanProgress): CatalanCard[] {
  const pool = [...cards];
  const result: CatalanCard[] = [];

  while (pool.length) {
    const weights = pool.map((card) => Math.max(0.25, hardnessScore(statsForCatalanCard(progress, card))));
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    let pick = Math.random() * total;
    let index = 0;
    while (pick > weights[index] && index < weights.length - 1) {
      pick -= weights[index];
      index += 1;
    }
    result.push(pool.splice(index, 1)[0]);
  }

  return result;
}

export function buildCatalanSessionRows(
  cards: CatalanCard[],
  progress: CatalanProgress,
  mode: StudyMode,
  sections: string[],
  count: number,
): CatalanCard[] {
  let rows = sections.length ? cards.filter((card) => sections.includes(card.section)) : [...cards];
  if (rows.length === 0) {
    return [];
  }

  if (mode === "Mistakes") {
    const hardWords = rankHardWords(rows, progress);
    rows = hardWords.length ? hardWords.map(({ card }) => card) : weightedShuffle(rows, progress);
  } else if (mode === "Weak") {
    rows = weightedShuffle(rows, progress);
  } else if (mode === "Fresh") {
    const unseen = rows.filter((card) => statsForCatalanCard(progress, card).seen === 0);
    const seen = rows.filter((card) => statsForCatalanCard(progress, card).seen > 0);
    rows = [...shuffleCards(unseen), ...weightedShuffle(seen, progress)];
  } else {
    rows = shuffleCards(rows);
  }

  return rows.slice(0, Math.max(1, Math.min(count, rows.length)));
}

export function normalizeCatalanAnswer(value: string): string {
  return value.trim().replace(/[’‘`]/g, "'").replace(/\s+/g, "").toLocaleLowerCase();
}

function stripDiacritics(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

export function isCatalanAccentCard(card: CatalanCard | null): boolean {
  return card?.deckName === ACCENT_DECK_NAME;
}

function gapIndices(card: CatalanCard): number[] {
  return chars(card.masked).reduce<number[]>((indices, char, index) => {
    if (PLACEHOLDER_CHARS.has(char)) {
      indices.push(index);
    }
    return indices;
  }, []);
}

export function catalanAccentBaseWord(card: CatalanCard): string {
  return stripDiacritics(card.answer || card.masked).replace(/[_?*]+/g, "");
}

function accentSentenceParts(card: CatalanCard) {
  const wordIndex = card.prompt.indexOf(ACCENT_SENTENCE_WORD);
  if (wordIndex === -1 || !isCatalanAccentCard(card)) return null;
  return {
    before: card.prompt.slice(0, wordIndex),
    after: card.prompt.slice(wordIndex + ACCENT_SENTENCE_WORD.length),
  };
}

function accentTargets(card: CatalanCard): Array<{ index: number; value: string }> {
  const answerChars = chars(card.answer);
  return gapIndices(card)
    .map((index) => ({ index, value: answerChars[index] || "" }))
    .filter((target) => target.value && stripDiacritics(target.value) !== target.value);
}

export function expectedCatalanAccentInput(card: CatalanCard): string {
  return accentTargets(card).map((target) => target.value).join("");
}

export function expectedCatalanAccentIndices(card: CatalanCard): number[] {
  return accentTargets(card).map((target) => target.index);
}

function displayMaskedSource(value: string): string {
  return value.replace(/^([_?*]+)\s+/, "$1");
}

export function displayCatalanMaskedWord(value: string): string {
  return displayMaskedSource(value).replace(/[_?*]+/g, DISPLAY_GAP);
}

export function previewCatalanMaskedWord(masked: string, userText: string): string {
  const inputChars = chars(userText);
  let inputIndex = 0;
  let output = "";
  const maskedChars = chars(displayMaskedSource(masked));

  for (let index = 0; index < maskedChars.length; index += 1) {
    const char = maskedChars[index];
    if (!PLACEHOLDER_CHARS.has(char)) {
      output += char;
      continue;
    }

    let gapLength = 1;
    while (index + gapLength < maskedChars.length && PLACEHOLDER_CHARS.has(maskedChars[index + gapLength])) {
      gapLength += 1;
    }

    const hasLaterGap = maskedChars.slice(index + gapLength).some((item) => PLACEHOLDER_CHARS.has(item));
    const chunkEnd = hasLaterGap ? inputIndex + gapLength : inputChars.length;
    const typedChunk = inputChars.slice(inputIndex, chunkEnd).join("");
    output += typedChunk || DISPLAY_GAP;
    inputIndex += typedChunk.length;
    index += gapLength - 1;
  }

  return output || displayCatalanMaskedWord(masked);
}

export function displayCatalanPrompt(card: CatalanCard): string {
  const question = card.prompt || card.section || "";
  if (isCatalanAccentCard(card)) {
    const baseWord = catalanAccentBaseWord(card);
    const sentence = accentSentenceParts(card);
    return sentence
      ? `${sentence.before}${baseWord}${sentence.after}`
      : question.replaceAll(card.masked, baseWord).replace(/[_?*]+/g, "");
  }
  const masked = displayCatalanMaskedWord(card.masked);
  if (card.answer && question.includes(card.answer)) {
    return question.replaceAll(card.answer, masked).replace(/[_*]+/g, DISPLAY_GAP);
  }
  return question.replace(/[_*]+/g, DISPLAY_GAP);
}

export function updateCatalanProgressWithAttempt(progress: CatalanProgress, card: CatalanCard, correct: boolean, retry = false): CatalanProgress {
  const currentDeckProgress = deckProgress(progress, card.deckName);
  const stats = statsForCatalanCard(progress, card);
  const now = new Date();
  if (retry) {
    stats.retry_attempts += 1;
    if (correct) stats.retry_correct += 1;
  } else {
    stats.seen += 1;
    stats.correct += correct ? 1 : 0;
    stats.incorrect += correct ? 0 : 1;
    stats.streak = correct ? stats.streak + 1 : 0;
    stats.last_result = correct ? "correct" : "incorrect";
    stats.last_seen = now.toISOString();
    if (!correct) stats.last_missed = stats.last_seen;
  }

  const daily = { ...(progress.__daily ?? {}) };
  const today = localDateKey(now);
  const todayEntry = daily[today]
    ? {
        ...daily[today],
        words: { ...daily[today].words },
      }
    : { attempts: 0, correct: 0, incorrect: 0, retry_attempts: 0, words: {} };

  if (retry) {
    todayEntry.retry_attempts += 1;
  } else {
    todayEntry.attempts += 1;
    todayEntry.correct += correct ? 1 : 0;
    todayEntry.incorrect += correct ? 0 : 1;
  }
  todayEntry.words[`${card.deckName}::${card.termId}`] = true;
  daily[today] = todayEntry;

  return {
    ...progress,
    [card.deckName]: {
      ...currentDeckProgress,
      [card.termId]: stats,
    },
    __daily: daily,
  };
}

function summarizeDeck(deck: CatalanDeck, progress: CatalanProgress): DeckSummary {
  const attempts = deck.cards.reduce((total, card) => total + statsForCatalanCard(progress, card).seen, 0);
  const correct = deck.cards.reduce((total, card) => total + statsForCatalanCard(progress, card).correct, 0);
  const incorrect = deck.cards.reduce((total, card) => total + statsForCatalanCard(progress, card).incorrect, 0);
  const studied = deck.cards.filter((card) => statsForCatalanCard(progress, card).seen > 0).length;
  const hard = deck.cards.filter((card) => isHard(statsForCatalanCard(progress, card))).length;
  const accuracy = attempts ? Math.round((correct / attempts) * 100) : 0;
  const coverage = deck.cards.length ? Math.round((studied / deck.cards.length) * 100) : 0;

  return {
    deck,
    attempts,
    correct,
    incorrect,
    studied,
    hard,
    accuracy,
    coverage,
    sections: new Set(deck.cards.map((card) => card.section)).size,
  };
}

function ToggleChoice({
  active,
  children,
  disabled = false,
  onClick,
}: {
  active: boolean;
  children: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      aria-pressed={active}
      className={cx("choice-pill", active && "active")}
      disabled={disabled}
      type="button"
      onClick={onClick}
    >
      <span className="choice-marker" aria-hidden="true">{active ? "✓" : ""}</span>
      {children}
    </button>
  );
}

function CatalanStudySession({ cards, answerMode, accentCards, onAttempt, onEnd }: {
  cards: CatalanCard[];
  answerMode: AnswerMode;
  accentCards: CatalanCard[];
  onAttempt: (card: CatalanCard, correct: boolean, retry: boolean) => void;
  onEnd: (result: CatalanSessionResult) => void;
}) {
  const [index, setIndex] = useState(0);
  const [reviews, setReviews] = useState<Record<number, CatalanSessionReview>>({});
  const [feedback, setFeedback] = useState<CatalanFeedback | null>(null);
  const [answerDraft, setAnswerDraft] = useState("");
  const [selectedLetter, setSelectedLetter] = useState<number | null>(null);
  const [letterEdits, setLetterEdits] = useState<Record<number, string>>({});
  const [placement, setPlacement] = useState<{ letter: string; position: number } | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const wordRef = useRef<HTMLHeadingElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const keyboardInputRef = useRef<HTMLInputElement>(null);
  const keyboardComposing = useRef(false);
  const card = cards[index];
  const accent = isCatalanAccentCard(card);
  const sentence = accentSentenceParts(card);
  const baseWord = accent ? catalanAccentBaseWord(card) : "";
  const baseLetters = chars(baseWord);
  const letters = baseLetters.map((letter, position) => letterEdits[position] || letter);
  const editedWord = letters.join("");
  const hasLetterEdits = Object.values(letterEdits).some(Boolean);
  const keyboardReady = accent && !feedback && selectedLetter === null;
  const canAnswerWithoutAccent = keyboardReady && !placement && !hasLetterEdits;
  const canCheck = accent
    ? !placement && (selectedLetter === null || Boolean(letterEdits[selectedLetter]))
    : Boolean(answerDraft.trim());
  const questionWord = answerMode === "Full"
    ? answerDraft.trim() || displayCatalanMaskedWord(card.masked)
    : previewCatalanMaskedWord(card.masked, answerDraft);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  useLayoutEffect(() => {
    if (keyboardReady) {
      keyboardInputRef.current?.focus({ preventScroll: true });
    } else if (!feedback && (accent || !window.matchMedia("(pointer: coarse)").matches)) {
      inputRef.current?.focus({ preventScroll: true });
      inputRef.current?.select();
    } else {
      wordRef.current?.focus({ preventScroll: true });
    }
  }, [index, feedback, accent, selectedLetter, keyboardReady]);

  const matchingPositions = (letter: string) => {
    const base = stripDiacritics(letter).toLocaleLowerCase("ca");
    return baseLetters.flatMap((character, position) => character.toLocaleLowerCase("ca") === base ? [position] : []);
  };

  const preparePlacement = (value: string) => {
    const letter = value.normalize("NFC");
    if (!/^\p{L}$/u.test(letter)) return;
    const positions = matchingPositions(letter);
    if (positions.length) {
      setPlacement((current) => ({
        letter,
        position: current && positions.includes(current.position) ? current.position : positions[0],
      }));
    }
  };

  const placementLetter = placement && (baseLetters[placement.position] === baseLetters[placement.position].toLocaleUpperCase("ca")
    ? placement.letter.toLocaleUpperCase("ca")
    : placement.letter.toLocaleLowerCase("ca"));

  const end = (completed: boolean, recordedReviews = reviews) => {
    const words = Object.values(recordedReviews);
    onEnd({
      total: cards.length,
      reviewed: words.length,
      firstCorrect: words.filter(({ firstCorrect }) => firstCorrect).length,
      retries: words.reduce((total, word) => total + word.retries, 0),
      corrected: words.filter(({ corrected }) => corrected).length,
      completed,
    });
  };

  const resetWord = () => {
    setFeedback(null);
    setAnswerDraft("");
    setSelectedLetter(null);
    setLetterEdits({});
    setPlacement(null);
    keyboardComposing.current = false;
  };

  const move = (nextIndex: number, recordedReviews = reviews) => {
    if (nextIndex === cards.length) {
      end(true, recordedReviews);
    } else if (nextIndex >= 0 && nextIndex !== index) {
      setIndex(nextIndex);
      resetWord();
    }
  };

  const check = (advanceIfCorrect = false) => {
    if (feedback || !canCheck) return;
    let spelling = card.answer;
    let correct: boolean;
    if (accent) {
      const typed = normalizeCatalanAnswer(editedWord);
      correct = typed === normalizeCatalanAnswer(card.answer);
      if (!correct && !sentence) {
        // The isolated word can have more than one spelling in the accent deck.
        const variant = accentCards.find((candidate) =>
          normalizeCatalanAnswer(catalanAccentBaseWord(candidate)) === normalizeCatalanAnswer(baseWord) &&
          normalizeCatalanAnswer(candidate.answer) === typed,
        );
        if (variant) {
          spelling = variant.answer;
          correct = true;
        }
      }
    } else {
      const expected = answerMode === "Gap" && card.missing ? card.missing : card.answer;
      correct = normalizeCatalanAnswer(answerDraft) === normalizeCatalanAnswer(expected);
    }
    const previous = reviews[index];
    const review = previous
      ? {
          ...previous,
          retries: previous.retries + 1,
          corrected: previous.corrected || (!previous.firstCorrect && correct),
        }
      : { firstCorrect: correct, retries: 0, corrected: false };
    const recordedReviews = { ...reviews, [index]: review };
    onAttempt(card, correct, Boolean(previous));
    setReviews(recordedReviews);
    if (advanceIfCorrect && correct) move(index + 1, recordedReviews);
    else setFeedback({ correct, spelling });
  };

  return (
    <dialog
      aria-label="Catalan study session"
      className="word-focus catalan-study-focus"
      ref={dialogRef}
      onCancel={(event) => {
        event.preventDefault();
        if (keyboardComposing.current) return;
        if (placement) setPlacement(null);
        else end(false);
      }}
      onKeyDown={(event) => {
        if (event.defaultPrevented || event.repeat || event.nativeEvent.isComposing || keyboardComposing.current || event.altKey || event.ctrlKey || event.metaKey) return;
        const input = event.target === inputRef.current ? inputRef.current : null;
        const button = event.target instanceof HTMLButtonElement ? event.target : null;
        const horizontal = event.key === "ArrowLeft" || event.key === "ArrowRight";
        if (placement && (horizontal || event.key === "Backspace" || (!button && (event.key === "Enter" || event.key === " ")))) {
          event.preventDefault();
          if (horizontal) {
            const positions = matchingPositions(placement.letter);
            const direction = event.key === "ArrowRight" ? 1 : -1;
            const next = (positions.indexOf(placement.position) + direction + positions.length) % positions.length;
            setPlacement({ ...placement, position: positions[next] });
          } else if (event.key === "Enter" && placementLetter) {
            setLetterEdits((current) => ({ ...current, [placement.position]: placementLetter }));
            setPlacement(null);
          } else if (event.key === "Backspace") {
            setPlacement(null);
          }
        } else if (event.key === "Backspace" && !input?.value) {
          event.preventDefault();
          if (feedback && !feedback.correct) resetWord();
          else move(index - 1);
        } else if (accent && !feedback && event.key === " " && (!button || button.type === "submit")) {
          event.preventDefault();
          check(canAnswerWithoutAccent);
        } else if (input) {
          return;
        } else if (horizontal) {
          event.preventDefault();
          move(index + (event.key === "ArrowRight" ? 1 : -1));
        } else if (feedback && (event.key === " " || event.key === "Enter") && !button) {
          event.preventDefault();
          move(index + 1);
        } else if (keyboardReady && event.target !== keyboardInputRef.current && /^\p{L}$/u.test(event.key)) {
          event.preventDefault();
          keyboardInputRef.current?.focus({ preventScroll: true });
          preparePlacement(event.key);
        }
      }}
    >
      <button className="ghost-btn catalan-study-focus__end" type="button" onClick={() => end(false)}>End session</button>
      <div className="word-focus__stage">
        {sentence ? (
          <p className="catalan-study-focus__context" lang="ca">
            {sentence.before}<strong>{feedback?.spelling ?? editedWord}</strong>{sentence.after}
          </p>
        ) : !accent ? <p className="catalan-study-focus__context" lang="ca">{displayCatalanPrompt(card)}</p> : null}
        {keyboardReady ? (
          <input
            aria-label="Type a letter to place it in the word"
            autoCapitalize="none"
            autoComplete="off"
            autoCorrect="off"
            className="catalan-study-focus__keyboard-input"
            inputMode="none"
            lang="ca"
            onChange={(event) => {
              if (keyboardComposing.current) return;
              preparePlacement(event.currentTarget.value);
              event.currentTarget.value = "";
            }}
            onCompositionStart={() => { keyboardComposing.current = true; }}
            onCompositionEnd={(event) => {
              keyboardComposing.current = false;
              preparePlacement(event.data);
              event.currentTarget.value = "";
            }}
            ref={keyboardInputRef}
            spellCheck={false}
            tabIndex={-1}
          />
        ) : null}
        <h1 className="word-focus__word" lang="ca" ref={wordRef} tabIndex={-1}>
          {feedback ? feedback.spelling : !accent ? questionWord : letters.map((letter, position) => (
            /\p{L}/u.test(baseLetters[position]) ? (
              <button
                aria-label={`Edit letter ${placement?.position === position ? placementLetter : letter}, position ${position + 1}`}
                aria-pressed={selectedLetter === position || placement?.position === position}
                className="catalan-study-focus__letter"
                key={position}
                type="button"
                onClick={() => {
                  setPlacement(null);
                  setSelectedLetter((current) => current === position ? null : position);
                }}
              >
                {placement?.position === position ? placementLetter : letter}
              </button>
            ) : letter
          ))}
        </h1>
        <div className="catalan-study-focus__controls">
          {feedback ? (
            <>
              <strong className={feedback.correct ? "result-ok" : "result-bad"} role="status">{feedback.correct ? "Correct" : "Incorrect"}</strong>
              {!feedback.correct ? <button aria-keyshortcuts="Backspace" className="ghost-btn" type="button" onClick={resetWord}>Retry</button> : null}
              <button aria-keyshortcuts="Space" className="ghost-btn" type="button" onClick={() => move(index + 1)}>
                {index + 1 === cards.length ? "Finish" : "Next"}
              </button>
            </>
          ) : (
            <form className="catalan-study-focus__answer" onSubmit={(event) => { event.preventDefault(); check(); }}>
              {!accent || selectedLetter !== null ? (
                <input
                  aria-label={accent ? "Replacement letter" : "Answer"}
                  autoCapitalize="none"
                  autoComplete="off"
                  autoCorrect="off"
                  enterKeyHint="go"
                  lang="ca"
                  maxLength={accent ? 1 : undefined}
                  onChange={(event) => {
                    const value = event.target.value;
                    if (selectedLetter === null) setAnswerDraft(value);
                    else setLetterEdits((current) => ({ ...current, [selectedLetter]: value.trim().normalize("NFC") }));
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && (event.nativeEvent.isComposing || event.repeat)) event.preventDefault();
                  }}
                  placeholder={accent ? "Letter" : "Your answer"}
                  ref={inputRef}
                  spellCheck={false}
                  value={selectedLetter === null ? answerDraft : letterEdits[selectedLetter] || ""}
                />
              ) : null}
              <button aria-keyshortcuts={accent ? "Space" : undefined} className="ghost-btn" disabled={!canCheck} type="submit">
                {canAnswerWithoutAccent ? "No accent needed" : "Check"}
              </button>
              <button className="ghost-btn" type="button" onClick={() => move(index + 1)}>Skip</button>
            </form>
          )}
          {placement ? (
            <p className="catalan-study-focus__placement" role="status">
              <span lang="ca">{placementLetter}</span> at position {placement.position + 1} · ← / → to move · Enter to place
            </p>
          ) : null}
        </div>
      </div>
    </dialog>
  );
}

export function CatalanPracticeApp({ active }: { active: boolean }) {
  const [view, setView] = useState<CatalanView>("study");
  const [builtInDecks, setBuiltInDecks] = useState<CatalanDeck[]>([]);
  const [importedDecks, setImportedDecks] = useState<CatalanDeck[]>(() => loadImportedCatalanDecks());
  const [loadError, setLoadError] = useState("");
  const [progress, setProgress] = useState<CatalanProgress>(() => loadStoredCatalanProgress());
  const [selectedDeckNames, setSelectedDeckNames] = useState<string[]>([]);
  const [selectedSections, setSelectedSections] = useState<string[]>([]);
  const [studyMode, setStudyMode] = useState<StudyMode>("Random");
  const [answerMode, setAnswerMode] = useState<AnswerMode>("Gap");
  const [cardCount, setCardCount] = useState(25);
  const [sessionCards, setSessionCards] = useState<CatalanCard[] | null>(null);
  const [sessionResult, setSessionResult] = useState<CatalanSessionResult | null>(null);
  const [libraryDeckName, setLibraryDeckName] = useState("");
  const [importName, setImportName] = useState("");
  const [importText, setImportText] = useState("");
  const [importMessage, setImportMessage] = useState("");
  const [importTone, setImportTone] = useState<"info" | "warn">("info");

  const allDecks = useMemo(() => [...builtInDecks, ...importedDecks], [builtInDecks, importedDecks]);
  const allDeckNames = useMemo(() => allDecks.map((deck) => deck.name), [allDecks]);
  const selectedCards = useMemo(
    () => allDecks.filter((deck) => selectedDeckNames.includes(deck.name)).flatMap((deck) => deck.cards),
    [allDecks, selectedDeckNames],
  );
  const availableSections = useMemo(
    () => [...new Set(selectedCards.map((card) => card.section))].sort((a, b) => a.localeCompare(b)),
    [selectedCards],
  );

  useEffect(() => {
    let cancelled = false;

    async function loadBuiltInDecks() {
      try {
        const decks = await loadBuiltInCatalanDecks();
        if (!cancelled) {
          setBuiltInDecks(decks);
          setLoadError("");
        }
      } catch (error) {
        if (!cancelled) {
          setLoadError(error instanceof Error ? error.message : "Could not load Catalan decks.");
        }
      }
    }

    void loadBuiltInDecks();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    if (window.localStorage.getItem(PROGRESS_SEEDED_KEY) === "1" || hasProgressEntries(progress)) {
      return;
    }

    let cancelled = false;
    async function seedProgress() {
      try {
        const response = await fetch(publicAsset("catalan/progress.json"));
        if (!response.ok) {
          return;
        }
        const seeded = sanitizeProgress(await response.json());
        if (cancelled || window.localStorage.getItem(PROGRESS_SEEDED_KEY) === "1") return;
        if (hasProgressEntries(seeded) && !hasProgressEntries(loadStoredCatalanProgress())) {
          saveStoredCatalanProgress(seeded);
        }
      } finally {
        if (!cancelled) window.localStorage.setItem(PROGRESS_SEEDED_KEY, "1");
      }
    }

    void seedProgress();
    return () => {
      cancelled = true;
    };
  }, [progress]);

  useEffect(() => {
    saveImportedCatalanDecks(importedDecks, false);
  }, [importedDecks]);

  useEffect(() => {
    const reloadProgress = () => setProgress(loadStoredCatalanProgress());
    const syncProgress = (event: StorageEvent) => {
      if (event.key === PROGRESS_STORAGE_KEY || event.key === null) reloadProgress();
    };
    const reloadImportedDecks = () => setImportedDecks(loadImportedCatalanDecks());
    window.addEventListener(CATALAN_PROGRESS_UPDATED_EVENT, reloadProgress);
    window.addEventListener(CATALAN_DECKS_UPDATED_EVENT, reloadImportedDecks);
    window.addEventListener("storage", syncProgress);
    return () => {
      window.removeEventListener(CATALAN_PROGRESS_UPDATED_EVENT, reloadProgress);
      window.removeEventListener(CATALAN_DECKS_UPDATED_EVENT, reloadImportedDecks);
      window.removeEventListener("storage", syncProgress);
    };
  }, []);

  useEffect(() => {
    setSelectedDeckNames((current) => {
      const available = new Set(allDeckNames);
      const next = current.filter((name) => available.has(name));
      if (next.length > 0) {
        return next;
      }
      return allDeckNames[0] ? [allDeckNames[0]] : [];
    });
  }, [allDeckNames]);

  useEffect(() => {
    setSelectedSections((current) => current.filter((section) => availableSections.includes(section)));
  }, [availableSections]);

  useEffect(() => {
    setLibraryDeckName((current) => (allDeckNames.includes(current) ? current : allDeckNames[0] || ""));
  }, [allDeckNames]);

  const startSession = (cards = buildCatalanSessionRows(selectedCards, progress, studyMode, selectedSections, cardCount)) => {
    if (cards.length) {
      setView("study");
      setSessionResult(null);
      setSessionCards(cards);
    }
  };

  const summaries = useMemo(() => allDecks.map((deck) => summarizeDeck(deck, progress)), [allDecks, progress]);
  const hardWords = useMemo(() => rankHardWords(allDecks.flatMap((deck) => deck.cards), progress), [allDecks, progress]);
  const libraryDeck = allDecks.find((deck) => deck.name === libraryDeckName) ?? allDecks[0] ?? null;
  const libraryRows = libraryDeck
    ? libraryDeck.cards
        .map((card) => {
          const stats = statsForCatalanCard(progress, card);
          return {
            card,
            stats,
            accuracy: stats.seen ? Math.round((stats.correct / stats.seen) * 100) : 0,
          };
        })
        .sort((a, b) => Number(isHard(b.stats)) - Number(isHard(a.stats)) || b.stats.incorrect - a.stats.incorrect || b.stats.seen - a.stats.seen)
    : [];

  const toggleDeck = (deckName: string) => {
    setSelectedDeckNames((current) => {
      const activeDeck = current.includes(deckName);
      if (activeDeck && current.length <= 1) {
        return current;
      }
      return activeDeck ? current.filter((name) => name !== deckName) : [...current, deckName];
    });
  };

  const toggleSection = (section: string) => {
    setSelectedSections((current) =>
      current.includes(section) ? current.filter((value) => value !== section) : [...current, section],
    );
  };

  const handleFileUpload = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    if (!file) {
      return;
    }
    setImportName((current) => current || file.name.replace(/\.[^.]+$/, ""));
    void file.text().then((text) => setImportText(text));
    event.currentTarget.value = "";
  };

  const importDeck = () => {
    try {
      const deckName = sanitizeDeckName(importName);
      const cards = canonicalizeCatalanCards(importText, deckName);
      const nextDeck: CatalanDeck = { name: deckName, source: "local", cards };
      const nextImportedDecks = [...importedDecks.filter((deck) => deck.name !== deckName), nextDeck];
      setImportedDecks(nextImportedDecks);
      saveImportedCatalanDecks(nextImportedDecks);
      setSelectedDeckNames([deckName]);
      setSelectedSections([]);
      setImportMessage(`Imported ${cards.length} cards into ${deckName}.`);
      setImportTone("info");
      setView("study");
    } catch (error) {
      setImportMessage(error instanceof Error ? error.message : "Could not import CSV.");
      setImportTone("warn");
    }
  };

  const resetDeckProgress = (deckName: string) => {
    const next = loadStoredCatalanProgress();
    delete next[deckName];
    saveStoredCatalanProgress(next);
  };

  const clearAllProgress = () => {
    if (!window.confirm("Clear all saved Catalan progress on this browser?")) {
      return;
    }
    window.localStorage.setItem(PROGRESS_SEEDED_KEY, "1");
    saveStoredCatalanProgress({});
  };

  const removeImportedDeck = (deckName: string) => {
    const nextImportedDecks = importedDecks.filter((deck) => deck.name !== deckName);
    setImportedDecks(nextImportedDecks);
    saveImportedCatalanDecks(nextImportedDecks);
    setSelectedDeckNames((current) => current.filter((name) => name !== deckName));
    resetDeckProgress(deckName);
  };

  return (
    <section className={cx("workspace catalan-workspace", !active && "hidden-workspace")}>
      <div className="catalan-topline">
        <div className="catalan-topline__meta">
          <span>
            <strong>{allDecks.length}</strong> decks
          </span>
          <span>
            <strong>{allDecks.reduce((total, deck) => total + deck.cards.length, 0)}</strong> cards
          </span>
        </div>
        <nav className="catalan-tabs" aria-label="Catalan sections">
          {(["study", "library", "import", "prompt"] as CatalanView[]).map((item) => (
            <button
              key={item}
              className={cx("page-action", view === item && "page-action--active")}
              type="button"
              onClick={() => setView(item)}
            >
              {item === "study" ? "Study" : item === "library" ? "Library" : item === "import" ? "Import" : "Prompt"}
            </button>
          ))}
        </nav>
      </div>

      {loadError ? <div className="inline-banner warn">{loadError}</div> : null}

      {view === "study" ? (
        <div className="catalan-study">
          <PracticeControls className="panel control-panel exercise-sidebar catalan-controls" label="Decks & study options">
            <div className="field-block">
              <div className="sidebar-section-heading">
                <h3 className="section-heading">Decks</h3>
                <span>{selectedDeckNames.length}/{allDecks.length}</span>
              </div>
              <div className="chip-cloud">
                {allDecks.map((deck) => (
                  <ToggleChoice
                    key={`${deck.source}-${deck.name}`}
                    active={selectedDeckNames.includes(deck.name)}
                    disabled={selectedDeckNames.includes(deck.name) && selectedDeckNames.length <= 1}
                    onClick={() => toggleDeck(deck.name)}
                  >
                    {deck.name}
                  </ToggleChoice>
                ))}
              </div>
            </div>

            <div className="field-grid compact-grid">
              <div>
                <label className="field">
                  <span>Mode</span>
                  <select value={studyMode} onChange={(event) => setStudyMode(event.target.value as StudyMode)}>
                    <option>Random</option>
                    <option>Weak</option>
                    <option>Fresh</option>
                    <option>Mistakes</option>
                  </select>
                </label>
              </div>
              <div>
                <label className="field">
                  <span>Cards</span>
                  <NumberInput
                    min={1}
                    value={cardCount}
                    onValueChange={setCardCount}
                  />
                </label>
              </div>
              <div>
                <label className="field">
                  <span>Answer</span>
                  <select value={answerMode} onChange={(event) => setAnswerMode(event.target.value as AnswerMode)}>
                    <option>Gap</option>
                    <option>Full</option>
                  </select>
                </label>
              </div>
            </div>

            <div className="field-block">
              <div className="sidebar-section-heading">
                <h3 className="section-heading">Sections</h3>
                <span>{selectedSections.length}/{availableSections.length}</span>
              </div>
              <div className="chip-cloud catalan-section-cloud">
                {availableSections.length ? (
                  availableSections.map((section) => (
                    <ToggleChoice key={section} active={selectedSections.includes(section)} onClick={() => toggleSection(section)}>
                      {section}
                    </ToggleChoice>
                  ))
                ) : (
                  <p className="muted-line">No sections available.</p>
                )}
              </div>
            </div>

          </PracticeControls>

          <div className="panel practice-panel catalan-practice-panel">
            {sessionResult ? (
              <>
                <h2>{sessionResult.completed ? "Session complete." : "Session ended."}</h2>
                <section className="catalan-metrics" aria-label="Catalan session results">
                  <article><span>Reviewed</span><strong>{sessionResult.reviewed}</strong></article>
                  <article><span>First-try correct</span><strong>{sessionResult.firstCorrect}</strong></article>
                  <article>
                    <span>Corrected on retry</span>
                    <strong>{sessionResult.corrected}</strong>
                    <small>{sessionResult.retries} {sessionResult.retries === 1 ? "retry attempt" : "retry attempts"}</small>
                  </article>
                  <article>
                    <span>First-try accuracy</span>
                    <strong>{sessionResult.reviewed ? `${Math.round((sessionResult.firstCorrect / sessionResult.reviewed) * 100)}%` : "—"}</strong>
                  </article>
                </section>
                <div className="catalan-progress-row">{sessionResult.reviewed} of {sessionResult.total} words reviewed</div>
                <progress className="catalan-progress" aria-label="Words reviewed" max={sessionResult.total} value={sessionResult.reviewed} />
              </>
            ) : null}
            {selectedCards.some(isCatalanAccentCard) ? (
              <p className="muted-line">Type an accented letter, use ← or → to choose its position, and press Enter to place it. Press Space to check.</p>
            ) : null}
            <button className="primary-btn catalan-start-btn" disabled={!selectedCards.length} type="button" onClick={() => startSession()}>
              {sessionResult ? "Start another session" : "Start session"}
            </button>
          </div>
        </div>
      ) : null}

      {active && view === "study" && sessionCards ? (
        <CatalanStudySession
          cards={sessionCards}
          answerMode={answerMode}
          accentCards={builtInDecks.find((deck) => deck.name === ACCENT_DECK_NAME)?.cards ?? []}
          onAttempt={(card, correct, retry) => {
            const current = loadStoredCatalanProgress();
            saveStoredCatalanProgress(updateCatalanProgressWithAttempt(current, card, correct, retry));
          }}
          onEnd={(result) => {
            setSessionCards(null);
            setSessionResult(result);
          }}
        />
      ) : null}

      {view === "library" ? (
        <div className="catalan-library">
          <section className="daily-record-overview">
            {[
              {
                label: "Words studied",
                value: `${summaries.reduce((total, item) => total + item.studied, 0)}/${summaries.reduce(
                  (total, item) => total + item.deck.cards.length,
                  0,
                )}`,
                detail: "coverage",
              },
              {
                label: "First attempts",
                value: summaries.reduce((total, item) => total + item.attempts, 0),
                detail: `${summaries.reduce((total, item) => total + item.correct, 0)} correct / ${summaries.reduce(
                  (total, item) => total + item.incorrect,
                  0,
                )} missed`,
              },
              {
                label: "First-try accuracy",
                value: summaries.reduce((total, item) => total + item.attempts, 0)
                  ? `${Math.round(
                      (summaries.reduce((total, item) => total + item.correct, 0) /
                        summaries.reduce((total, item) => total + item.attempts, 0)) *
                        100,
                    )}%`
                  : "-",
                detail: "all decks",
              },
              {
                label: "Hard words",
                value: hardWords.length,
                detail: "need review",
              },
            ].map((item) => (
              <article className="library-stat" key={item.label}>
                <span>{item.label}</span>
                <strong>{item.value}</strong>
                <small>{item.detail}</small>
              </article>
            ))}
          </section>

          <section className="catalan-detail catalan-hard-words" aria-labelledby="catalan-hard-words-heading">
            <header className="row-between">
              <div>
                <h2 id="catalan-hard-words-heading">Hard words</h2>
                <p className="muted-line">A miss adds a word here. Get it right on the first try in {HARD_WORD_RECOVERY_STREAK} consecutive reviews to remove it.</p>
              </div>
              {hardWords.length ? (
                <button className="ghost-btn" type="button" onClick={() => startSession(hardWords.slice(0, cardCount).map(({ card }) => card))}>
                  Review hard words
                </button>
              ) : null}
            </header>
            {hardWords.length ? (
              <div className="table-shell">
                <table aria-label="Hard words by review priority">
                  <thead>
                    <tr><th>Word</th><th>Deck</th><th>First-try misses</th><th>Last missed</th><th>Recovery</th></tr>
                  </thead>
                  <tbody>
                    {hardWords.map(({ card, stats }) => {
                      const lastMissed = Date.parse(stats.last_missed ?? "");
                      return (
                        <tr key={`${card.deckName}-${card.termId}`}>
                          <th scope="row" lang="ca">{card.answer}</th>
                          <td lang="ca">{card.deckName}</td>
                          <td>{stats.incorrect}</td>
                          <td>{Number.isFinite(lastMissed) ? new Date(lastMissed).toLocaleDateString() : "—"}</td>
                          <td>{stats.streak}/{HARD_WORD_RECOVERY_STREAK} first-try successes</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : <p className="chart-empty">No hard words to review.</p>}
          </section>

          <DailyStudyChart progress={progress} />

          <section className="catalan-chart">
            <div className="chart-header">
              <h2>Deck progress</h2>
              <span>coverage and first-try accuracy</span>
            </div>
            {summaries.some((item) => item.attempts > 0) ? (
              summaries.map((item) => (
                <div className="chart-row" key={item.deck.name}>
                  <div className="chart-label">
                    <strong>{item.deck.name}</strong>
                    <small>
                      {item.studied}/{item.deck.cards.length} words / {item.attempts} first attempts
                    </small>
                  </div>
                  <div className="chart-track" aria-label={`${item.deck.name} coverage ${item.coverage}%`}>
                    <span className="chart-fill" style={{ width: `${item.coverage}%` }} />
                  </div>
                  <div className="chart-meta">{item.attempts ? `${item.accuracy}%` : "-"}</div>
                </div>
              ))
            ) : (
              <div className="chart-empty">No study data yet.</div>
            )}
          </section>

          <section className="catalan-deck-grid">
            {summaries.map((item) => (
              <article className="catalan-deck-card" key={`${item.deck.source}-${item.deck.name}`}>
                <h2>{item.deck.name}</h2>
                <p>{item.deck.cards.length} cards</p>
                <p>{item.sections} sections</p>
                <p>
                  {item.studied}/{item.deck.cards.length} studied
                </p>
                <p>{item.attempts ? `${item.accuracy}%` : "-"} first-try accuracy</p>
                <p>{item.hard} hard words</p>
                <div className="button-row">
                  <button
                    className="ghost-btn"
                    type="button"
                    onClick={() => {
                      setSelectedDeckNames([item.deck.name]);
                      setView("study");
                    }}
                  >
                    Study
                  </button>
                  {item.deck.source === "local" ? (
                    <button className="danger-btn" type="button" onClick={() => removeImportedDeck(item.deck.name)}>
                      Remove
                    </button>
                  ) : null}
                </div>
              </article>
            ))}
          </section>

          <section className="catalan-detail">
            <div className="row-between">
              <label className="field catalan-detail-select">
                <span>Deck detail</span>
                <select value={libraryDeckName} onChange={(event) => setLibraryDeckName(event.target.value)}>
                  {allDecks.map((deck) => (
                    <option key={`${deck.source}-${deck.name}`} value={deck.name}>
                      {deck.name}
                    </option>
                  ))}
                </select>
              </label>
              <button
                className="danger-btn"
                disabled={!libraryDeck}
                type="button"
                onClick={() => libraryDeck && resetDeckProgress(libraryDeck.name)}
              >
                Reset selected deck
              </button>
            </div>

            <div className="table-shell">
              <table>
                <thead>
                  <tr>
                    <th>Word</th>
                    <th>Missing</th>
                    <th>First attempts</th>
                    <th>First-try misses</th>
                    <th>First-try accuracy</th>
                    <th>Retries correct</th>
                    <th>Section</th>
                  </tr>
                </thead>
                <tbody>
                  {libraryRows.map(({ card, stats, accuracy }) => (
                    <tr key={`${card.deckName}-${card.termId}`}>
                      <td>{card.answer}</td>
                      <td>{card.missing || "-"}</td>
                      <td>{stats.seen}</td>
                      <td>{stats.incorrect}</td>
                      <td>{stats.seen ? `${accuracy}%` : "-"}</td>
                      <td>{stats.retry_attempts ? `${stats.retry_correct}/${stats.retry_attempts}` : "—"}</td>
                      <td>{card.section}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="danger-zone">
              <button className="danger-btn" type="button" onClick={clearAllProgress}>
                Clear all Catalan progress
              </button>
            </div>
          </section>
        </div>
      ) : null}

      {view === "import" ? (
        <div className="catalan-import">
          <div className="field-grid">
            <label className="field">
              <span>Deck name</span>
              <input value={importName} onChange={(event) => setImportName(event.target.value)} />
            </label>
            <label className="field file-upload-btn ghost-btn catalan-file-upload">
              Upload CSV
              <input accept=".csv,text/csv" type="file" onChange={handleFileUpload} />
            </label>
          </div>
          <div className="field-block">
            <label className="field">
              <span>Paste CSV</span>
              <textarea
                className="mono-input catalan-import-textarea"
                spellCheck={false}
                value={importText}
                onChange={(event) => setImportText(event.target.value)}
              />
            </label>
          </div>
          <div className="button-row">
            <button className="primary-btn catalan-import-btn" disabled={!importText.trim()} type="button" onClick={importDeck}>
              Import deck
            </button>
            <a
              className="ghost-btn catalan-download-link"
              download="catalan_gap_template.csv"
              href={`data:text/csv;charset=utf-8,${encodeURIComponent(TEMPLATE_CSV)}`}
            >
              Template CSV
            </a>
          </div>
          {importMessage ? <div className={cx("inline-banner", importTone === "warn" && "warn")}>{importMessage}</div> : null}
        </div>
      ) : null}

      {view === "prompt" ? (
        <div className="catalan-prompt">
          <label className="field">
            <span>Prompt</span>
            <textarea className="mono-input catalan-prompt-template" readOnly value={PROMPT_TEMPLATE} />
          </label>
          <label className="field">
            <span>CSV shape</span>
            <textarea className="mono-input catalan-csv-template" readOnly value={TEMPLATE_CSV} />
          </label>
        </div>
      ) : null}
    </section>
  );
}

function DailyStudyChart({ progress }: { progress: CatalanProgress }) {
  const days = recentDateKeys(14).map((key) => {
    const entry = progress.__daily?.[key];
    const attempts = entry?.attempts ?? 0;
    const correct = entry?.correct ?? 0;
    const retries = entry?.retry_attempts ?? 0;
    return {
      key,
      attempts,
      correct,
      retries,
      activity: attempts + retries,
      words: Object.keys(entry?.words ?? {}),
    };
  });
  const maxActivity = Math.max(1, ...days.map((day) => day.activity));
  const totals = days.reduce(
    (summary, day) => ({
      attempts: summary.attempts + day.attempts,
      correct: summary.correct + day.correct,
      retries: summary.retries + day.retries,
    }),
    { attempts: 0, correct: 0, retries: 0 },
  );
  const uniqueWords = new Set(days.flatMap((day) => day.words)).size;
  const accuracy = totals.attempts ? Math.round((totals.correct / totals.attempts) * 100) : 0;

  return (
    <section className="catalan-daily-chart">
      <div className="chart-header">
        <h2>Daily study</h2>
        <span>last 14 days</span>
      </div>
      <div className="catalan-daily-summary">
        <div>
          <strong>{totals.attempts}</strong>
          <span>first attempts</span>
        </div>
        <div>
          <strong>{totals.retries}</strong>
          <span>retry attempts</span>
        </div>
        <div>
          <strong>{uniqueWords}</strong>
          <span>distinct words reviewed</span>
        </div>
        <div>
          <strong>{totals.attempts ? `${accuracy}%` : "-"}</strong>
          <span>first-try accuracy</span>
        </div>
      </div>
      {totals.attempts + totals.retries > 0 ? (
        <div className="catalan-daily-bars">
          {days.map((day) => {
            const height = day.activity ? Math.max(8, Math.round((day.activity / maxActivity) * 100)) : 0;
            return (
              <div
                className="catalan-daily-day"
                key={day.key}
                title={`${day.key}: ${day.correct} of ${day.attempts} first attempts correct, ${day.retries} retries, ${day.words.length} words`}
              >
                <div className="catalan-daily-bar-wrap">
                  <span className="catalan-daily-bar" style={{ height: `${height}%` }} />
                </div>
                <strong>{day.activity}</strong>
                <small>{formatDayLabel(day.key)}</small>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="chart-empty">No daily data yet. New answers will appear here.</div>
      )}
    </section>
  );
}
