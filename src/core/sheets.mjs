// The few Google Sheets / Drive calls the sync needs, shared by the desktop app and the web app.
// Each takes `api(method, url, body)`: a function that adds the sign-in token and returns the JSON reply.
// The sign-in scope is drive.file, so these only ever see files the Quest Log itself created.
const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
const DRIVE = 'https://www.googleapis.com/drive/v3/files';

// The newest spreadsheet with this title that the Quest Log can see, or null.
// Lets a second device (the phone, a reinstall) pick up the sheet the first one made.
export async function findSpreadsheet(api, title) {
  const q = `name = '${title.replace(/'/g, "\\'")}' and mimeType = 'application/vnd.google-apps.spreadsheet' and trashed = false`;
  const r = await api('GET', `${DRIVE}?${new URLSearchParams({ q, orderBy: 'modifiedTime desc', fields: 'files(id,webViewLink)', pageSize: '5' })}`);
  const f = r.files?.[0];
  return f ? { id: f.id, url: f.webViewLink || `https://docs.google.com/spreadsheets/d/${f.id}/edit` } : null;
}

// tabs: [key in the rows object, tab title], e.g. [['quests', 'Quests'], ...]. A README tab follows them.
export async function createSpreadsheet(api, title, readmeRows, tabs) {
  const tab = (t, i, frozen) => ({ properties: { sheetId: i, title: t, index: i, gridProperties: { frozenRowCount: frozen } } });
  const s = await api('POST', SHEETS, {
    properties: { title },
    sheets: [...tabs.map(([, t], i) => tab(t, i, 1)), tab('README', tabs.length, 0)],
  });
  await api('POST', `${SHEETS}/${s.spreadsheetId}/values:batchUpdate`, {
    valueInputOption: 'RAW',
    data: [{ range: 'README!A1', values: readmeRows }],
  });
  // Bold header rows, wrap README text.
  await api('POST', `${SHEETS}/${s.spreadsheetId}:batchUpdate`, {
    requests: [
      ...tabs.map((_, sheetId) => ({ repeatCell: { range: { sheetId, startRowIndex: 0, endRowIndex: 1 }, cell: { userEnteredFormat: { textFormat: { bold: true } } }, fields: 'userEnteredFormat.textFormat.bold' } })),
      { updateDimensionProperties: { range: { sheetId: tabs.length, dimension: 'COLUMNS', startIndex: 0, endIndex: 1 }, properties: { pixelSize: 900 }, fields: 'pixelSize' } },
    ],
  }).catch(() => {}); // formatting is optional
  return { id: s.spreadsheetId, url: s.spreadsheetUrl };
}

export async function readAll(api, id, tabs) {
  const q = new URLSearchParams([...tabs.map(([, t]) => ['ranges', `${t}!A1:Z`]), ['valueRenderOption', 'FORMATTED_VALUE']]);
  const r = await api('GET', `${SHEETS}/${id}/values:batchGet?${q}`);
  return Object.fromEntries(tabs.map(([k], i) => [k, r.valueRanges[i]?.values || []]));
}

// Overwrite every tab, then clear any leftover rows below (never leaves the sheet empty in between).
export async function writeAll(api, id, rows, tabs) {
  await api('POST', `${SHEETS}/${id}/values:batchUpdate`, {
    valueInputOption: 'RAW',
    data: tabs.map(([k, t]) => ({ range: `${t}!A1`, values: rows[k] })),
  });
  await api('POST', `${SHEETS}/${id}/values:batchClear`, {
    ranges: tabs.map(([k, t]) => `${t}!A${rows[k].length + 1}:Z`),
  });
}
