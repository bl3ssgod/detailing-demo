// Optional Apps Script for a NEW test deployment. Configure Script Properties first.
function doPost(event) {
  function reply(ok) {
    return ContentService.createTextOutput(JSON.stringify({ok: ok}))
      .setMimeType(ContentService.MimeType.JSON);
  }
  try {
    const properties = PropertiesService.getScriptProperties();
    const expected = properties.getProperty('SHEETS_WEBHOOK_SECRET');
    if (!expected || !event.postData || event.postData.length > 8192) return reply(false);
    const record = JSON.parse(event.postData.contents);
    if (record.auth !== expected || record.action !== 'create') return reply(false);
    const sheet = SpreadsheetApp.openById(properties.getProperty('TEST_SHEET_ID')).getSheetByName('Demo');
    const fields = ['id','created_at','client','car','service','price','day','phone','tg_username','status'];
    sheet.appendRow(fields.map(k => {
      const value = String(record[k] || '').slice(0, 320);
      return /^[\s]*[=@+\-]/.test(value) ? "'" + value : value;
    }));
    return reply(true);
  } catch { return reply(false); }
}
