import { dirname, resolve } from "node:path"

/** The Plato folder, two levels above `<folder>/data/plato.db` (v1.6 D12). */
export function platoFolderOf(dbPath: string): string {
  return dirname(dirname(resolve(dbPath)))
}
