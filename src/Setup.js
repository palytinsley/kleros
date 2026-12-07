/**
 * One-time bootstrap: creates the Kleros Data spreadsheet with its tabs and
 * headers, then records its ID in Script Properties. Idempotent: if
 * KLEROS_DATA_SHEET_ID already opens, it only fills in missing tabs.
 *
 * Run from the Apps Script editor (this also grants the OAuth scopes).
 */
var KLEROS_TABLES = {
  Drafts: ['DraftID', 'Name', 'CreatedAt', 'Status', 'SourceSheetID', 'SourceTab',
    'FieldMapJSON', 'SettingsJSON', 'Seed'],
  Roster: ['DraftID', 'Email', 'FirstName', 'LastName', 'Period', 'Source'],
  Items: ['DraftID', 'Item', 'Capacity', 'Pool', 'Tags'],
  Submissions: ['DraftID', 'Email', 'Timestamp', 'Period', 'Choice1', 'Choice2',
    'Choice3', 'Choice4', 'Choice5', 'Included', 'ExcludeReason'],
  Results: ['DraftID', 'Email', 'Period', 'Label', 'Item', 'RankReceived', 'Phase',
    'Status'],
  AuditLog: ['DraftID', 'Step', 'Period', 'Email', 'Phase', 'OrderPosition',
    'ChoicesJSON', 'OpenItemsBeforeJSON', 'Result', 'Note']
};

function setupDataSheet() {
  var props = PropertiesService.getScriptProperties();
  var mode = props.getProperty('KLEROS_MODE') || 'fixture';
  if (!props.getProperty('KLEROS_MODE')) props.setProperty('KLEROS_MODE', mode);
  if (!props.getProperty('TEACHER_ALLOWLIST')) {
    props.setProperty('TEACHER_ALLOWLIST', 'ktinsley@pausd.org');
  }

  var ss = null;
  var id = props.getProperty('KLEROS_DATA_SHEET_ID');
  if (id) {
    try { ss = SpreadsheetApp.openById(id); } catch (e) { ss = null; }
  }
  if (!ss) {
    ss = SpreadsheetApp.create(mode === 'real' ? 'Kleros Data' : 'Kleros Data (dev)');
    props.setProperty('KLEROS_DATA_SHEET_ID', ss.getId());
  }

  Object.keys(KLEROS_TABLES).forEach(function (name) {
    var headers = KLEROS_TABLES[name];
    var sh = ss.getSheetByName(name) || ss.insertSheet(name);
    if (sh.getLastRow() === 0) {
      sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
      sh.setFrozenRows(1);
    }
  });
  var blank = ss.getSheetByName('Sheet1');
  if (blank && ss.getSheets().length > 1 && blank.getLastRow() === 0) ss.deleteSheet(blank);

  Logger.log('Mode: %s | Kleros Data sheet ID: %s', mode, ss.getId());
  return ss.getId();
}

/** Production project only: sets KLEROS_MODE=real, then creates the "Kleros Data" sheet. */
function setupRealDataSheet() {
  PropertiesService.getScriptProperties().setProperty('KLEROS_MODE', 'real');
  return setupDataSheet();
}
