// TASK-NCW-015: the Console validates the consented query; all public search and page fetching
// stays in the host-side Python adapter, which pins its sockets to the verified address.
export const LIMITS = Object.freeze({ queryBytes: 500 });
const CONTROL = /[\u0000-\u001f\u007f]/;

export class ResearchRefused extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

export function validateQuery(value) {
  if (typeof value !== 'string') throw new ResearchRefused('bad_query', 'Enter a public search query first.');
  const query = value.trim().replace(/\s+/g, ' ');
  if (!query || Buffer.byteLength(query, 'utf8') > LIMITS.queryBytes || CONTROL.test(query)) {
    throw new ResearchRefused('bad_query', `A query must be plain text of at most ${LIMITS.queryBytes} bytes.`);
  }
  return query;
}
