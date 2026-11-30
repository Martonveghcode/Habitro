import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { NumberInput } from "../components/NumberInput";
import type { CatalanDeck } from "./CatalanPracticeApp";
import { getMemorizerWords } from "./catalanMemorizerWords";
import { shuffleList } from "./logic";
import "./CatalanWordMemorizer.css";

type Mode = "visual" | "check";
type Pacing = "manual" | "automatic";

interface Session {
  mode: Mode;
  wordDuration: number | null;
  cards: { spelling: string; displayed: string }[];
}

export const CATALAN_WORD_MEMORIZER_TITLE = "Catalan Word Memorizer";

function WordSession({ session, onEnd }: { session: Session; onEnd: (completed: boolean) => void }) {
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const wordRef = useRef<HTMLHeadingElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const card = session.cards[index];
  const manual = session.mode === "visual" && session.wordDuration === null;

  const advance = useCallback(() => {
    if (index + 1 === session.cards.length) {
      onEnd(true);
      return;
    }
    setRevealed(false);
    setIndex(index + 1);
  }, [index, onEnd, session.cards.length]);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    wordRef.current?.focus({ preventScroll: true });
    return () => dialog?.close();
  }, []);

  useLayoutEffect(() => {
    if (revealed) {
      nextRef.current?.focus({ preventScroll: true });
    } else if (!dialogRef.current?.contains(document.activeElement)) {
      wordRef.current?.focus({ preventScroll: true });
    }
  }, [revealed]);

  useEffect(() => {
    if (session.wordDuration === null) return;
    const timer = window.setTimeout(advance, session.wordDuration);
    return () => window.clearTimeout(timer);
  }, [advance, session.wordDuration]);

  const grade = (markedCorrect: boolean) => {
    if (markedCorrect === (card.displayed === card.spelling)) advance();
    else setRevealed(true);
  };

  return (
    <dialog
      aria-label={CATALAN_WORD_MEMORIZER_TITLE}
      className="word-focus word-memorizer-focus"
      lang="en"
      ref={dialogRef}
      onCancel={(event) => {
        event.preventDefault();
        onEnd(false);
      }}
      onKeyDown={(event) => {
        if (manual && (event.key === " " || event.key === "ArrowRight")) {
          event.preventDefault();
          if (!event.repeat) advance();
        }
      }}
    >
      <div
        className="word-focus__stage"
        onClick={(event) => {
          if (event.target === event.currentTarget) onEnd(false);
        }}
      >
        <h1 aria-live="polite" className="word-focus__word word-memorizer-focus__word" lang="ca" ref={wordRef} tabIndex={-1}>
          {manual ? <button type="button" onClick={advance}>{card.spelling}</button> : revealed ? card.spelling : card.displayed}
        </h1>
        {session.mode === "check" ? (
          <div className="word-memorizer-focus__actions">
            {revealed ? (
              <button className="ghost-btn" ref={nextRef} type="button" onClick={advance}>Next</button>
            ) : (
              <>
                <button className="ghost-btn word-memorizer-correct" type="button" onClick={() => grade(true)}>Correct</button>
                <button className="ghost-btn word-memorizer-wrong" type="button" onClick={() => grade(false)}>Wrong</button>
              </>
            )}
          </div>
        ) : null}
      </div>
    </dialog>
  );
}

export function CatalanWordMemorizer({ decks }: { decks: CatalanDeck[] | null }) {
  const [deckName, setDeckName] = useState("");
  const words = useMemo(() => decks && getMemorizerWords(decks, deckName || undefined), [decks, deckName]);
  const [mode, setMode] = useState<Mode>("visual");
  const [pacing, setPacing] = useState<Pacing>("manual");
  const [wordCount, setWordCount] = useState(100);
  const [wordsPerMinute, setWordsPerMinute] = useState(100);
  const [session, setSession] = useState<Session | null>(null);
  const [completed, setCompleted] = useState(false);
  const startRef = useRef<HTMLButtonElement>(null);
  const available = words?.length ?? 0;
  const count = available ? Math.min(wordCount, available) : wordCount;
  const automatic = mode === "visual" && pacing === "automatic";
  const entryCount = `${available} ${available === 1 ? "entry" : "entries"}`;
  const status = words === null
    ? "Loading the Catalan decks…"
    : !decks?.length
      ? "The Catalan decks could not be loaded. Refresh to try again."
      : completed
        ? "Session complete."
        : deckName ? `${entryCount} in this deck` : `${entryCount} across ${decks.length} decks`;

  const end = useCallback((finished: boolean) => {
    setSession(null);
    setCompleted(finished);
  }, []);

  useLayoutEffect(() => {
    if (completed) startRef.current?.focus({ preventScroll: true });
  }, [completed]);

  const start = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!words?.length) return;
    const cards = shuffleList(words).slice(0, count).map(({ spelling, mistakes }) => ({
      spelling,
      displayed: mode === "check" && mistakes.length && Math.random() < 0.5
        ? mistakes[Math.floor(Math.random() * mistakes.length)]
        : spelling,
    }));
    setCompleted(false);
    setSession({ mode, wordDuration: automatic ? 60_000 / wordsPerMinute : null, cards });
  };

  return (
    <section className="word-memorizer" lang="en">
      <form className="word-memorizer__setup" onSubmit={start}>
        <label className="field">
          <span>Deck</span>
          <select
            disabled={!decks?.length}
            value={deckName}
            onChange={(event) => {
              setDeckName(event.target.value);
              setCompleted(false);
            }}
          >
            <option value="">All decks</option>
            {decks?.map(({ name }) => <option key={name} value={name} lang="ca">{name}</option>)}
          </select>
        </label>
        <fieldset className="word-memorizer__choices">
          <legend>Mode</legend>
          <label><input type="radio" name="memorizer-mode" checked={mode === "visual"} onChange={() => setMode("visual")} />Visual memory</label>
          <label><input type="radio" name="memorizer-mode" checked={mode === "check"} onChange={() => setMode("check")} />Spelling check</label>
        </fieldset>
        {mode === "visual" ? (
          <fieldset className="word-memorizer__choices">
            <legend>Advance</legend>
            <label><input type="radio" name="memorizer-pacing" checked={pacing === "manual"} onChange={() => setPacing("manual")} />Manual</label>
            <label><input type="radio" name="memorizer-pacing" checked={pacing === "automatic"} onChange={() => setPacing("automatic")} />Automatic</label>
          </fieldset>
        ) : null}
        <div className="word-memorizer__fields">
          <label className="field">
            <span>Words per session</span>
            <NumberInput disabled={!available} max={available || undefined} min={1} value={count} onValueChange={setWordCount} />
          </label>
          {automatic ? (
            <label className="field">
              <span>Words per minute</span>
              <NumberInput min={1} max={600} value={wordsPerMinute} onValueChange={setWordsPerMinute} />
            </label>
          ) : null}
        </div>
        <div className="word-memorizer__start">
          <button className="primary-btn" disabled={!available} ref={startRef} type="submit">Start session</button>
          <p className="word-memorizer__status" role="status">
            {status}
          </p>
        </div>
        <p className="word-memorizer__hint">
          {mode === "visual" && !automatic ? "Tap the word or press Space to advance. " : ""}
          Press Esc or tap the empty space to end the session.
        </p>
      </form>
      {session ? <WordSession session={session} onEnd={end} /> : null}
    </section>
  );
}
