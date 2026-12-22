// Parses shared pagination parameters with a 100-record maximum.
export function getPagination(query) {
  const limit = Number.parseInt(query.limit, 10);
  const offset = Number.parseInt(query.offset, 10);
  return {
    limit: Number.isInteger(limit) ? Math.min(Math.max(limit, 1), 100) : 50,
    offset: Number.isInteger(offset) ? Math.max(offset, 0) : 0
  };
}
