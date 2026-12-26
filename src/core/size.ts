/** Read the data of a resize event, such as "90x30". */
export function parseSize(data: unknown): { cols: number; rows: number } | undefined {
  const m = /^(\d+)x(\d+)$/.exec(String(data));
  if (!m) return undefined;
  const cols = Number(m[1]);
  const rows = Number(m[2]);
  return cols >= 1 && rows >= 1 && cols <= 2000 && rows <= 2000 ? { cols, rows } : undefined;
}
