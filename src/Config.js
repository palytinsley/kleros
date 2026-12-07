/**
 * Script Properties, mode, and teacher gate.
 * Properties: KLEROS_MODE (fixture|real), KLEROS_DATA_SHEET_ID, TEACHER_ALLOWLIST,
 * FIXTURE_SOURCE_SHEET_ID (dev only; created on demand).
 */
/** Shown in the dashboard header. Bump the last number for fixes, the middle one for features. */
var APP_VERSION = 'v.0.06.3';

function props_() { return PropertiesService.getScriptProperties(); }

function klerosMode_() {
  return (props_().getProperty('KLEROS_MODE') || 'fixture').toLowerCase() === 'real' ? 'real' : 'fixture';
}

function currentEmail_() {
  return String(Session.getActiveUser().getEmail() || '').trim().toLowerCase();
}

function isTeacher_(email) {
  var list = String(props_().getProperty('TEACHER_ALLOWLIST') || 'ktinsley@pausd.org')
    .split(',').map(function (s) { return s.trim().toLowerCase(); }).filter(String);
  return !!email && list.indexOf(email) >= 0;
}

function assertTeacher_() {
  if (!isTeacher_(currentEmail_())) throw new Error('Not authorized for the Kleros teacher dashboard.');
}

/** Accepts a Sheets URL or a bare ID. */
function sheetIdFrom_(v) {
  var s = String(v || '').trim();
  var m = s.match(/\/d\/([a-zA-Z0-9_-]{20,})/);
  return m ? m[1] : s;
}

function include_(name) {
  return HtmlService.createHtmlOutputFromFile(name).getContent();
}
