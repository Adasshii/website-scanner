/**
 * Did the design pass check the first screen and find none of its ten problems?
 *
 * The report says nothing about design when the model found nothing, so a clean
 * first screen reads like a check that never ran. This answers the one question
 * the report needs to tell those two apart, from the stored `design_ai_analysis`
 * row alone.
 *
 * True ONLY for a row the current design pass wrote with an empty findings list.
 * A missing row (unreadable answer, failed call, no screenshot) and a row from
 * before the ten keys existed both read as false: neither checked the ten, so
 * neither can report them clear. Saying "all clear" on either would be a claim
 * about a page nobody looked at.
 *
 * Language is deliberately ignored. The report line is our own copy, translated
 * like the rest of the page, so a row written in the other language is still
 * proof that the check ran and found nothing.
 */
export function isFirstScreenClear(designAiAnalysis: unknown): boolean {
  if (typeof designAiAnalysis !== "object" || designAiAnalysis === null) return false;
  const row = designAiAnalysis as Record<string, unknown>;
  if (typeof row.overallScore !== "number" || !Number.isFinite(row.overallScore)) return false;
  return Array.isArray(row.findings) && row.findings.length === 0;
}
