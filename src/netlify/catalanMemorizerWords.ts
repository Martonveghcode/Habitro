import type { CatalanCard, CatalanDeck } from "./CatalanPracticeApp";

export interface MemorizerWord {
  spelling: string;
  mistakes: string[];
}

// Clean up copied context and align older spellings with the IEC orthography.
// Keep the mask aligned with the answer so the exercise still drives variants.
const ANSWER_FIXES: Record<string, [spelling: string, masked: string]> = {
  "comèdia. justifica9l en cada cas": ["comèdia", "com_dia"],
  "jo estudiï": ["estudiï", "estudi_"],
  "tu obeïes": ["obeïes", "obe_es"],
  "rús": ["rus", "r_s"],
  "tal·lús": ["talús", "tal_s"],
  "gaiatò": ["gaiato", "gaiat_"],
  "dínamo": ["dinamo", "d_namo"],
  "Helicoïdal": ["Helicoidal", "Helico_dal"],
  "esferoïdal": ["esferoidal", "esfero_dal"],
  "àveu": ["-àveu", "-_veu"],
  "enfàsi": ["èmfasi", "èmfa_i"],
  "entresòl": ["entresol", "entre_ol"],
  "glob": ["glop", "glo_"],
  "la anormalitat": ["l’anormalitat", "___anormalitat"],
  "la asimetria": ["l’asimetria", "___asimetria"],
  "el handicap": ["el hàndicap", "___ hàndicap"],
};

// With the exercise sentence removed, these spellings can be valid words in
// their own right. The spell checker must never offer them as wrong answers.
const VALID_ALTERNATIVES = new Set([
  "ale", "anima", "avarie", "averia", "bocal", "bollia", "bustia", "café", "calcat", "cavi", "cedires", "cendrar",
  "cense", "cerra", "colza", "congres", "corp", "cuc", "curo", "donà", "dóna", "dubta", "el ska", "esmorcar",
  "estudii", "estudií", "febra", "feria", "flux", "gaiató", "geroni", "hipèrbola", "jau", "jugat", "l’u", "l’ultim",
  "llisó", "llissó", "maca", "macís", "maça", "mape", "matx", "melca", "meravelle", "mobla", "morada", "moxa",
  "pencant", "pencar", "perpetua", "placa", "plaga", "plante", "porg", "presencia", "quilometre", "seller", "seqüencia",
  "sestà", "sona", "taule", "terre", "teula", "torra", "trau", "traure", "trines", "ultima", "zel", "zulú",
]);

const ACCENT_FORMS = ["aà", "eèé", "iíï", "oòó", "uúü"];
const ACUTE_OR_GRAVE: Record<string, string> = { a: "à", e: "é", i: "í", o: "ó", u: "ú" };
const FEMININE_ARTICLE_WORDS = new Set([
  "alegria", "al·lota", "anormalitat", "Àsia", "asimetria", "avinguda", "ensaïmada", "ESO", "etapa", "habitació", "hora", "illa",
  "índia", "oficina", "ombra", "ONU", "única",
]);
const FEMININE_PERSONAL_NAMES = new Set(["Aina", "Imma", "Íngrid", "Olga", "Úrsula"]);
const UNCONTRACTED: Record<string, string> = {
  al: "a el", als: "a els", del: "de el", dels: "de els", pel: "per el", pels: "per els",
};

function spellingKey(spelling: string): string {
  return spelling.normalize("NFC").replace(/'/g, "’").toLocaleLowerCase("ca");
}

function matchCapitalization(text: string, source: string): string {
  const first = source[0] === source[0].toUpperCase() ? text[0].toUpperCase() : text[0].toLowerCase();
  return first + text.slice(1);
}

function apostropheMistakes(spelling: string): string[] {
  const apostrophe = /^([dlns])’(.+)$/i.exec(spelling);
  if (apostrophe) {
    const [, prefix, word] = apostrophe;
    const articles: Record<string, string> = {
      d: "de",
      l: FEMININE_ARTICLE_WORDS.has(word) ? "la" : "el",
      n: FEMININE_PERSONAL_NAMES.has(word) ? "na" : "en",
      s: word === "Illot" ? "es" : "se",
    };
    const expanded = matchCapitalization(articles[prefix.toLowerCase()], prefix);
    return [`${expanded} ${word}`, `${prefix}${word}`];
  }

  const unelided = /^(el|la|de|na) (.+)$/i.exec(spelling);
  if (unelided) {
    const [, article, word] = unelided;
    const prefix = article.toLowerCase() === "el" ? "l" : article[0].toLowerCase();
    return [`${matchCapitalization(prefix, article)}’${word}`];
  }

  const expansion = UNCONTRACTED[spellingKey(spelling)];
  return expansion ? [matchCapitalization(expansion, spelling)] : [];
}

function accentMistakes(spelling: string, index: number): string[] {
  const target = spelling[index].toLowerCase();
  const choices = ACCENT_FORMS.find((forms) => forms.includes(target)) ?? "";
  const variants = Array.from(choices)
    .filter((form) => form !== target)
    .filter((form) => form !== "ü" || /[gq]$/i.test(spelling.slice(0, index)))
    .filter((form) => form !== "ï" || /[aeouàèéòóú]/i.test(`${spelling[index - 1] ?? ""}${spelling[index + 1] ?? ""}`))
    .map((form) => spelling.slice(0, index) + matchCapitalization(form, spelling[index]) + spelling.slice(index + 1));

  if (/[àèéíòóú]/.test(target)) {
    const plain = spelling.slice(0, index) + matchCapitalization(choices[0], spelling[index]) + spelling.slice(index + 1);
    const vowels = Array.from(plain.matchAll(/[aeiou]/gi), (match) => match.index);
    const position = vowels.indexOf(index);
    for (const neighbour of [vowels[position - 1], vowels[position + 1]]) {
      if (neighbour === undefined) continue;
      const letter = plain[neighbour];
      const accent = matchCapitalization(ACUTE_OR_GRAVE[letter.toLowerCase()], letter);
      variants.push(plain.slice(0, neighbour) + accent + plain.slice(neighbour + 1));
    }
  }

  return variants;
}

function replaceGap(spelling: string, index: number, size: number, alternatives: string[]): string[] {
  const target = spelling.slice(index, index + size);
  return alternatives.filter((form) => form !== target.toLowerCase()).map((form) =>
    spelling.slice(0, index) + matchCapitalization(form, target) + spelling.slice(index + size),
  );
}

function cardMistakes(card: CatalanCard, spelling: string, masked: string): string[] {
  if (card.deckName.startsWith("Classe 12 ")) return apostropheMistakes(spelling);

  const section = Number.parseInt(card.section, 10);
  return Array.from(masked.matchAll(/_+/g)).flatMap(({ 0: gap, index }) => {
    if (card.deckName.startsWith("Classe 10 ")) {
      return Array.from(gap).flatMap((_, offset) => accentMistakes(spelling, index + offset));
    }
    if (card.deckName.startsWith("Classe 6 ")) {
      if (section === 10) return replaceGap(spelling, index, gap.length, ["os", "us", "s"]);
      const vowels = section === 9 ? ["o", "u"] : ["a", "e"];
      return Array.from(gap).flatMap((_, offset) => replaceGap(spelling, index + offset, 1, vowels));
    }
    if (card.deckName === "s") {
      const alternatives = section <= 2 ? ["s", "z"] : ["s", "ss", "c", "ç", "z"];
      return replaceGap(spelling, index, gap.length, alternatives);
    }
    const alternatives = [
      [], ["g", "j", "tg", "tj"], ["g", "j", "tg", "tj"], ["g", "j", "tg", "tj"], ["x", "ix"], ["tx", "x", "ig"],
      ["t", "d"], ["c", "g"], ["p", "b"], ["t", "d"], ["c", "g"], ["p", "b"],
    ][section] ?? [];
    return replaceGap(spelling, index, gap.length, alternatives);
  });
}

export function getMemorizerWords(decks: CatalanDeck[], deckName?: string): MemorizerWord[] {
  const entries = new Map<string, { spelling: string; mistakes: Set<string> }>();
  const knownSpellings = new Set<string>();
  for (const deck of decks) {
    if (deck.source !== "built-in") continue;
    for (const card of deck.cards) {
      const [answer, masked] = ANSWER_FIXES[card.answer] ?? [card.answer, card.masked];
      // Preposition cards only need the part beginning at the exercise gap.
      const start = deck.name.startsWith("Classe 12 ") ? masked.indexOf("_") : 0;
      const spelling = answer.slice(Math.max(0, start)).normalize("NFC").replace(/'/g, "’");
      const key = spellingKey(spelling);
      knownSpellings.add(key);
      if (deckName !== undefined && deck.name !== deckName) continue;
      const entry = entries.get(key) ?? { spelling, mistakes: new Set<string>() };
      for (const mistake of cardMistakes(card, spelling, masked)) {
        entry.mistakes.add(matchCapitalization(mistake, entry.spelling));
      }
      entries.set(key, entry);
    }
  }

  return Array.from(entries.values(), ({ spelling, mistakes }) => ({
    spelling,
    mistakes: Array.from(mistakes).filter((mistake) => {
      const key = spellingKey(mistake);
      return !knownSpellings.has(key) && !VALID_ALTERNATIVES.has(key);
    }),
  }));
}
