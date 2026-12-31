/** A name that is cut in its middle when room is short, because long names often differ only at the end. `end`: about how many characters stay there; it begins at a new word if there is one nearby. */
export function Cut({ text, end: wanted }: { text: string; end: number }) {
  const near = text.slice(-wanted - 3).search(/[-_ /\\]/);
  const end = near >= 0 && near <= 6 ? Math.min(text.length, wanted + 3) - near : wanted;
  if (text.length < end + 6) return <span className="cut"><span className="cut-start">{text}</span></span>;
  // Read aloud it is one word.
  return <span className="cut"><span className="sr-only">{text}</span><span className="cut-start" aria-hidden="true">{text.slice(0, -end)}</span><span className="cut-end" aria-hidden="true">{text.slice(-end)}</span></span>;
}
