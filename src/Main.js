/**
 * Kleros web app entry point.
 *   ?page=me   the student page: a student's own draft path and follow-up pick.
 *   anything else: the teacher dashboard (allowlist) or, for everyone else, the
 *   student page, so a student who opens the bare link still lands somewhere useful.
 */
function doGet(e) {
  var params = (e && e.parameter) || {};
  var email = currentEmail_();
  var wantsStudent = String(params.page || params.p || '') === 'me';
  if (wantsStudent || !isTeacher_(email)) return studentPage_();

  var t = HtmlService.createTemplateFromFile('Index');
  t.mode = klerosMode_();
  t.version = APP_VERSION;
  return t.evaluate()
    .setTitle(t.mode === 'fixture' ? 'Kleros (Fixture)' : 'Kleros')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

function studentPage_() {
  var t = HtmlService.createTemplateFromFile('Student');
  t.mode = klerosMode_();
  return t.evaluate()
    .setTitle(t.mode === 'fixture' ? 'Your draft · Kleros (Fixture)' : 'Your draft · Kleros')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}
