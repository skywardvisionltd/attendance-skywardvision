/**
 * Every filter the history screen writes into the query string. It lives here rather than in the
 * filter bar component because the component is a client module and a server segment cannot read
 * a value across that boundary — only the page's own link building and its "filtered" hint need it.
 */
export const auditFilterKeys = [
  "q",
  "from",
  "to",
  "category",
  "outcome",
  "action",
  "entity",
  "admin",
];
