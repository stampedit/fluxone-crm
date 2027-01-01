export async function fetchAllRows(createQuery, { pageSize = 1000, maxRows = 50000 } = {}) {
  const rows = [];
  let offset = 0;
  while (offset < maxRows) {
    const { data, error } = await createQuery().range(offset, offset + pageSize - 1);
    if (error) return { data: null, error };
    const batch = Array.isArray(data) ? data : [];
    rows.push(...batch);
    if (batch.length < pageSize) return { data: rows, error: null };
    offset += pageSize;
  }
  return { data: rows, error: new Error(`Reporting query exceeded ${maxRows} rows.`) };
}
