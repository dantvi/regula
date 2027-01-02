/** Answers questions from search results. Implement this to use another model. */
export interface Answerer {
  readonly model: string;
  answer(
    question: string,
    sources: AnswerSource[],
    options?: AnswerOptions,
  ): Promise<Answer>;
}

export interface AnswerOptions {
  /** Earlier questions and answers in the conversation, oldest first */
  history?: Turn[];
  /** Called with each piece of text as it is written */
  onText?: (text: string) => void;
}

/**
 * Thrown when an answer fails after the provider has started on it. The tokens
 * are those known by then, so the real number can be higher.
 */
export class AnswerError extends Error {
  constructor(
    readonly tokensIn: number,
    readonly tokensOut: number,
    cause: unknown,
  ) {
    super("The answer failed before it was finished", { cause });
    this.name = "AnswerError";
  }
}

export interface Turn {
  question: string;
  answer: string;
}

/**
 * Makes a follow-up question complete, so that it can be searched for. "And for
 * mobile cranes?" says nothing about inspections without what came before.
 */
export interface Rewriter {
  rewrite(question: string, history: Turn[]): Promise<Rewritten>;
}

export interface Rewritten {
  /** The original question if the model gave nothing usable */
  question: string;
  succeeded: boolean;
  tokensIn: number;
  tokensOut: number;
}

export interface AnswerSource {
  identifier: string;
  title: string;
  /** General recommendations are guidance, not requirements */
  binding: boolean;
  chapter: string | null;
  heading: string | null;
  section: string | null;
  url: string;
  content: string;
}

export interface Answer {
  /** The answer in order. Joined together, the texts are the whole answer. */
  parts: AnswerPart[];
  /**
   * "refused" means that the provider's safety filter stopped the answer, and
   * "cut_off" that it became too long. Neither is a usable answer.
   */
  status: "complete" | "refused" | "cut_off";
  tokensIn: number;
  tokensOut: number;
}

export interface AnswerPart {
  text: string;
  /** Indexes of the sources that support the text. Empty if it has no source. */
  sources: number[];
}

/** Where a source is found, such as "AFS 2023:10, 2 kap. Buller, 4 §". */
export function sourceLabel(
  source: Pick<AnswerSource, "identifier" | "chapter" | "section" | "binding">,
): string {
  const { identifier, chapter, section, binding } = source;
  const place = [identifier, chapter, section].filter(Boolean).join(", ");
  return binding ? place : `${place} (allmänna råd)`;
}
