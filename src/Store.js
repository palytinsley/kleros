/**
 * Kleros Data spreadsheet access. Long tables keyed by DraftID (see KLEROS_TABLES
 * in Setup.js). Every write goes through LockService so two tabs can't interleave.
 */
var STORE_CACHE_ = {};

function dataSs_() {
  if (STORE_CACHE_.ss) return STORE_CACHE_.ss;
  var id = props_().getProperty('KLEROS_DATA_SHEET_ID');
  if (!id) throw new Error('No Kleros Data sheet yet. Run setupDataSheet once from the Apps Script editor.');
  STORE_CACHE_.ss = SpreadsheetApp.openById(id);
  return STORE_CACHE_.ss;
}

function tableSheet_(name) {
  var sh = dataSs_().getSheetByName(name);
  if (!sh) { setupDataSheet(); sh = dataSs_().getSheetByName(name); }
  return sh;
}

/** All rows as objects keyed by header. */
function readTable_(name) {
  var sh = tableSheet_(name);
  var headers = KLEROS_TABLES[name];
  var last = sh.getLastRow();
  if (last < 2) return [];
  var vals = sh.getRange(2, 1, last - 1, headers.length).getValues();
  return vals.map(function (r) {
    var o = {};
    headers.forEach(function (h, i) { o[h] = r[i]; });
    return o;
  });
}

function readDraftRows_(name, draftId) {
  return readTable_(name).filter(function (r) { return String(r.DraftID) === String(draftId); });
}

function writeAll_(name, objs) {
  var sh = tableSheet_(name);
  var headers = KLEROS_TABLES[name];
  var last = sh.getLastRow();
  if (last >= 2) sh.getRange(2, 1, last - 1, headers.length).clearContent();
  if (!objs.length) return;
  var vals = objs.map(function (o) { return headers.map(function (h) { return o[h] == null ? '' : o[h]; }); });
  sh.getRange(2, 1, vals.length, headers.length).setValues(vals);
}

/** Replace this draft's rows (optionally only those matching keep=false), keep the rest. */
function replaceDraftRows_(name, draftId, objs, keepFn) {
  withLock_(function () {
    var others = readTable_(name).filter(function (r) {
      return String(r.DraftID) !== String(draftId) || (keepFn && keepFn(r));
    });
    writeAll_(name, others.concat(objs.map(function (o) { o.DraftID = draftId; return o; })));
  });
}

function appendRows_(name, objs) {
  if (!objs.length) return;
  withLock_(function () {
    var sh = tableSheet_(name);
    var headers = KLEROS_TABLES[name];
    var vals = objs.map(function (o) { return headers.map(function (h) { return o[h] == null ? '' : o[h]; }); });
    sh.getRange(sh.getLastRow() + 1, 1, vals.length, headers.length).setValues(vals);
  });
}

function withLock_(fn) {
  if (STORE_CACHE_.locked) return fn();
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  STORE_CACHE_.locked = true;
  try { return fn(); } finally { STORE_CACHE_.locked = false; lock.releaseLock(); }
}

// ---------- Drafts ----------
function draftFromRow_(r) {
  function parse(s, d) { try { return s ? JSON.parse(s) : d; } catch (e) { return d; } }
  return {
    id: String(r.DraftID), name: String(r.Name || ''), status: String(r.Status || 'Setup'),
    createdAt: r.CreatedAt instanceof Date ? r.CreatedAt.toISOString() : String(r.CreatedAt || ''),
    sourceSheetId: String(r.SourceSheetID || ''), sourceTab: String(r.SourceTab || ''),
    fieldMap: parse(r.FieldMapJSON, {}), settings: parse(r.SettingsJSON, {}), seed: String(r.Seed || '')
  };
}

function getDraft_(id) {
  var row = readTable_('Drafts').filter(function (r) { return String(r.DraftID) === String(id); })[0];
  if (!row) throw new Error('Draft not found: ' + id);
  return draftFromRow_(row);
}

function listDrafts_() {
  return readTable_('Drafts').map(draftFromRow_).sort(function (a, b) { return a.createdAt < b.createdAt ? 1 : -1; });
}

function saveDraft_(d) {
  withLock_(function () {
    var rows = readTable_('Drafts');
    var obj = {
      DraftID: d.id, Name: d.name, CreatedAt: d.createdAt ? new Date(d.createdAt) : new Date(),
      Status: d.status || 'Setup', SourceSheetID: d.sourceSheetId || '', SourceTab: d.sourceTab || '',
      FieldMapJSON: JSON.stringify(d.fieldMap || {}), SettingsJSON: JSON.stringify(d.settings || {}),
      Seed: d.seed || ''
    };
    var found = false;
    rows = rows.map(function (r) { if (String(r.DraftID) === d.id) { found = true; return obj; } return r; });
    if (!found) rows.push(obj);
    writeAll_('Drafts', rows);
  });
  return d;
}

function logEvent_(draftId, note, period) {
  appendRows_('AuditLog', [{ DraftID: draftId, Step: 'event', Period: period || '', Email: '', Phase: 'Event',
    OrderPosition: '', ChoicesJSON: '', OpenItemsBeforeJSON: '',
    Result: Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm:ss'),
    Note: note + ' (by ' + currentEmail_() + ')' }]);
}
