/** The file on the right-hand side and how the comparison starts. */
export interface Selection {
  path: string;
  oldPath: string | null;
  origin: { kind: 'start'; base: string | null; undone: boolean } | { kind: 'commit'; id: string; subject: string } | { kind: 'previous' };
}
export type Select = (selection: Selection) => void;
