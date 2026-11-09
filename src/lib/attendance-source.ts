/**
 * How a session was produced, in the words the attendance sheets already use. `face` gets its own
 * label rather than borrowing one: a face match an administrator approved is neither a scanned QR
 * nor a name typed into a search box, and reporting it as either would misstate which door the
 * person actually came through. The database column is the source of truth — this only spells it
 * out, so no screen has to guess from a two-way ternary.
 */
export type AttendanceSource = "qr" | "manual" | "face";

/** Typed as a `Record` so a fourth method cannot be added without saying what it is called. */
export const ATTENDANCE_SOURCE_LABEL: Record<AttendanceSource, string> = {
  qr: "QR scan",
  manual: "Marked by admin",
  face: "Face recognition",
};

export function attendanceSourceLabel(source: AttendanceSource): string {
  return ATTENDANCE_SOURCE_LABEL[source];
}
