/** Counts written out for screen readers and summaries: `1 employee day`, `4 employee days`. */
export function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}
