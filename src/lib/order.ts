/** Puts the entry with this number in front of what is at place `to` now; `to` may also be the end of the list. */
export function moveTo<T extends { id: string }>(list: T[], id: string, to: number): T[] {
  const from = list.findIndex(entry => entry.id === id);
  if (from < 0 || staysAt(from, to)) return list;
  const rest = list.toSpliced(from, 1);
  return rest.toSpliced(to > from ? to - 1 : to, 0, list[from]);
}

/** In front of itself or of the next one, an entry is where it was. */
export const staysAt = (from: number, to: number) => to === from || to === from + 1;
