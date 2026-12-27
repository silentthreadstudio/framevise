/** The rows of a sheet: what each of them could be instead, for the app that offers it and the engine that takes it. */
import type { FormatId } from "../film/common.ts";
import { RowKind, type Sheet, type SheetRow, type SheetValue } from "./sheet.ts";

/** The shapes a row offers, by the format they stand for. */
export const SHAPE_NAMES: Record<FormatId, string> = {
  "16x9": "Wide",
  "9x16": "Tall",
  "1x1": "Square",
  "4x5": "Upright",
};
const SHAPES: readonly FormatId[] = ["16x9", "9x16", "1x1"];

const LENGTHS = [15, 30, 60, 90, 120, 180];

/** One thing a row can be; `format` where it is a shape. */
export interface RowValue extends SheetValue {
  format?: FormatId;
}

/** What a row is about: as it says, else by its name. */
export const rowKind = ({ kind, name }: SheetRow): RowKind | undefined => {
  const own = name.toLowerCase();
  return kind ?? (own === "format" ? "shape" : RowKind.safeParse(own).data);
};

/** All a row can be, what it is now among them. */
export function rowValues(sheet: Sheet, row: SheetRow): RowValue[] {
  const { value, file, others } = row;
  const now: RowValue = { value, ...(file ? { file } : {}) };
  const kind = rowKind(row);
  if (kind === "shape" && sheet.format) {
    const { format } = sheet;
    const own = { ...now, format };
    const rest = SHAPES.map((id) => (id === format ? own : { value: SHAPE_NAMES[id], format: id }));
    return SHAPES.includes(format) ? rest : [own, ...rest];
  }
  if (others) return [now, ...others];
  return kind === "length" ? lengths(value).map((text) => ({ value: text })) : [now];
}

/** The next shorter and the next longer one, written as `value` is, whatever its language. */
function lengths(value: string): string[] {
  const seconds = Number(/^\D*(\d+)\D*$/.exec(value)?.[1]);
  // A small number is of minutes, and two numbers are a range: those are not counted on.
  if (!(seconds >= 5) || /\bmin/i.test(value)) return [value];
  const at = LENGTHS.findIndex((n) => n >= seconds);
  const longer = LENGTHS.filter((n) => n > seconds);
  const shorter = at < 0 ? LENGTHS : LENGTHS.slice(0, at);
  const near = [...shorter.slice(longer.length > 0 ? -1 : -2), seconds];
  near.push(...longer.slice(0, 3 - near.length));
  return near.map((n) => value.replace(/\d+/, String(n)));
}

/** The shape he chose, when `value` is one that `row` offers. */
export const shapeOf = (sheet: Sheet, row: SheetRow, value: string): FormatId | undefined =>
  rowKind(row) === "shape"
    ? rowValues(sheet, row).find((one) => one.value === value)?.format
    : undefined;
