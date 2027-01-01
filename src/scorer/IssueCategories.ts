/**
 * What a scorekeeper can flag without leaving the scoresheet.
 *
 * The categories exist so the director reads something they can triage rather than a list of free
 * text, and the labels are the words a scorekeeper would use.
 */
export type IssueCategory =
  | 'question-packet'
  | 'roster-change'
  | 'equipment-technical'
  | 'rules-question'
  | 'scoring-problem'
  | 'other';

export const issueCategoryLabels: Record<IssueCategory, string> = {
  'question-packet': 'Problem with a question',
  'roster-change': 'Roster change',
  'equipment-technical': 'Equipment problem',
  'rules-question': 'Rules question',
  'scoring-problem': 'Scoring problem',
  other: 'Other',
};
