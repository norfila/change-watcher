/** Enough for some projects with all their pages and time ranges. */
const KEPT = 100;

interface Answer { key: string; data: unknown }

/** The last answer by name, in memory only. `key` says what it was made from. */
export function createAnswers(limit = KEPT) {
  const kept = new Map<string, Answer>();
  const waiting = new Map<string, { key: string; answer: Promise<unknown> }>();
  const put = (name: string, answer: Answer) => {
    // The one that was not used for the longest time comes first.
    kept.delete(name);
    kept.set(name, answer);
    if (kept.size > limit) kept.delete(kept.keys().next().value!);
  };
  return {
    get: <T>(name: string) => kept.get(name) as { key: string; data: T } | undefined,
    /** The same question is only asked once at a time. An answer is kept even if nobody waits for it any more, but not after a newer question, and never a failure. */
    load<T>(name: string, key: string, ask: () => Promise<T>): Promise<T> {
      const asked = waiting.get(name);
      if (asked?.key === key) return asked.answer as Promise<T>;
      const answer = ask();
      const question = { key, answer };
      waiting.set(name, question);
      const done = () => { if (waiting.get(name) !== question) return false; waiting.delete(name); return true; };
      answer.then(data => { if (done()) put(name, { key, data }); }, done);
      return answer;
    },
  };
}

export const answers = createAnswers();
