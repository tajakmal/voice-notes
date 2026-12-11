/**
 * Baba's Voice Notes: backend (Google Apps Script)
 *
 * Receives audio from the recording page, transcribes it with ElevenLabs Scribe,
 * saves the original audio to Drive, and appends the Bangla text to one
 * Google Doc per day inside a Drive folder.
 *
 * One-time setup: see SETUP.md. In short:
 *   1. Paste this file into a new Apps Script project.
 *   2. Project Settings > Script properties: add ELEVENLABS_API_KEY and APP_SECRET.
 *   3. Run `setup` once from the editor and approve the permissions.
 *   4. Deploy > New deployment > Web app (Execute as: Me, Who has access: Anyone).
 */

// ---------- Settings you can change ----------
var FOLDER_ID = '19Q2IHx-1LIu9Gu_1E3u9clBrS5vWBUKs'; // Taj's AUTOBIOGRAPHY folder in Drive
var FOLDER_NAME = "Baba's Autobiography";   // only used if FOLDER_ID is empty
var AUDIO_SUBFOLDER = 'Audio recordings';    // original voice files go here
var TEST_FOLDER_NAME = 'Testing (safe to delete)'; // test-link recordings go here, inside the main folder
var TEST_MODE = false;                        // set per request
var DOC_TITLE_SUFFIX = 'স্মৃতিকথা';           // doc title: "2026-12-10 স্মৃতিকথা"
var MODEL_ID = 'scribe_v3';
var LANGUAGE = 'bn';                         // Bangla
var SECONDARY_LANGUAGES = ['en'];            // English mixed in, even mid-sentence (Scribe v3 code-switching)
var REMOVE_FILLER_WORDS = true;              // drops "uh", "um", false starts
var BODY_FONT_SIZE = 14;                     // bigger text for easy reading
// Optional: add family names, places and unusual words in the script property
// KEYTERMS (comma separated) to help spelling. Costs 20% more per request.
// ---------------------------------------------

var BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
var BN_MONTHS = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই',
  'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];

function doPost(e) {
  try {
    var req = JSON.parse(e.postData.contents);
    checkSecret_(req.secret);
    TEST_MODE = req.test === true;
    if (req.action === 'transcribe') return json_(handleTranscribe_(req));
    if (req.action === 'ping') return json_({ ok: true });
    if (req.action === 'markPrinted') return json_(markPrinted_(req.dates || []));
    throw new Error('Unknown action');
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}

function doGet(e) {
  try {
    var p = (e && e.parameter) || {};
    checkSecret_(p.secret);
    TEST_MODE = p.test === '1';
    if (p.action === 'today') {
      var tz = validTz_(p.tz);
      var dateKey = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
      var doc = findDoc_(dateKey);
      var out = {
        ok: true,
        docUrl: doc ? doc.getUrl() : null,
        folderUrl: getFolder_().getUrl()
      };
      // text=1: also send today's Doc contents so the app can show them (including any edits).
      if (p.text === '1') out.blocks = doc ? docBlocks_(DocumentApp.openById(doc.getId())) : [];
      return json_(out);
    }
    if (p.action === 'days') return json_({ ok: true, days: listDays_(Number(p.limit) || 30) });
    if (p.action === 'docs') return json_({ ok: true, docs: docsByDate_(String(p.dates || '').split(',')) });
    return json_({ ok: true });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}

/**
 * req: { secret, action:'transcribe', chunkId, sessionId, sessionStart (ms),
 *        chunkIndex, tz, mimeType, audioBase64 }
 */
function handleTranscribe_(req) {
  if (!req.chunkId || !req.audioBase64) throw new Error('Missing audio');
  var props = PropertiesService.getScriptProperties();

  // Retries from the phone must not add the same text twice.
  var doneKey = 'done_' + req.chunkId;
  var previous = props.getProperty(doneKey);
  if (previous) {
    var prev = JSON.parse(previous);
    prev.ok = true;
    prev.duplicate = true;
    return prev;
  }

  var tz = validTz_(req.tz);
  var started = new Date(Number(req.sessionStart) || Date.now());
  var dateKey = Utilities.formatDate(started, tz, 'yyyy-MM-dd');
  var mime = String(req.mimeType || 'audio/webm').split(';')[0];
  var ext = mime.indexOf('mp4') >= 0 || mime.indexOf('m4a') >= 0 ? 'm4a'
    : mime.indexOf('mpeg') >= 0 || mime.indexOf('mp3') >= 0 ? 'mp3'
    : mime.indexOf('ogg') >= 0 ? 'ogg'
    : mime.indexOf('wav') >= 0 ? 'wav' : 'webm';

  var bytes = Utilities.base64Decode(req.audioBase64);
  var audioName = Utilities.formatDate(started, tz, 'yyyy-MM-dd HH-mm') +
    ' part ' + (Number(req.chunkIndex || 0) + 1) + '.' + ext;
  var audioBlob = Utilities.newBlob(bytes, mime, audioName);

  // 1. Keep the original voice recording.
  var audioFile = getAudioFolder_().createFile(audioBlob);

  // 2. Transcribe.
  var text = transcribe_(audioBlob);

  // 3. Append to today's doc (lock so parallel requests keep order).
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  var doc;
  try {
    doc = getOrCreateDoc_(dateKey, started);
    appendToDoc_(doc, req, started, tz, text, audioFile);
  } finally {
    lock.releaseLock();
  }

  var result = { text: text, docUrl: doc.getUrl(), docTitle: doc.getName() };
  props.setProperty(doneKey, JSON.stringify({ docUrl: result.docUrl, docTitle: result.docTitle, text: text.slice(0, 500), at: Date.now() }));
  pruneDoneKeys_(props);
  result.ok = true;
  return result;
}

function transcribe_(audioBlob) {
  var key = PropertiesService.getScriptProperties().getProperty('ELEVENLABS_API_KEY');
  if (!key) throw new Error('ELEVENLABS_API_KEY is not set in Script properties');

  var fields = [
    ['model_id', MODEL_ID],
    ['language_code', LANGUAGE],
    ['tag_audio_events', 'false'],
    ['no_verbatim', REMOVE_FILLER_WORDS ? 'true' : 'false']
  ];
  SECONDARY_LANGUAGES.forEach(function (c) { fields.push(['secondary_language_codes', c]); });
  var keyterms = (PropertiesService.getScriptProperties().getProperty('KEYTERMS') || '')
    .split(',').map(function (s) { return s.trim(); }).filter(String).slice(0, 100);
  keyterms.forEach(function (k) { fields.push(['keyterms', k]); });

  var boundary = '----babanotes' + Utilities.getUuid();
  var payload = buildMultipart_(boundary, fields, audioBlob);

  var res = UrlFetchApp.fetch('https://api.elevenlabs.io/v1/speech-to-text', {
    method: 'post',
    contentType: 'multipart/form-data; boundary=' + boundary,
    headers: { 'xi-api-key': key },
    payload: payload,
    muteHttpExceptions: true
  });
  var code = res.getResponseCode();
  var body = res.getContentText();
  if (code !== 200) throw new Error('Transcription failed (' + code + '): ' + body.slice(0, 300));
  var data = JSON.parse(body);
  return String(data.text || '').trim();
}

function buildMultipart_(boundary, fields, fileBlob) {
  var head = '';
  fields.forEach(function (f) {
    head += '--' + boundary + '\r\nContent-Disposition: form-data; name="' + f[0] + '"\r\n\r\n' + f[1] + '\r\n';
  });
  head += '--' + boundary + '\r\nContent-Disposition: form-data; name="file"; filename="' +
    fileBlob.getName() + '"\r\nContent-Type: ' + fileBlob.getContentType() + '\r\n\r\n';
  var tail = '\r\n--' + boundary + '--\r\n';
  return Utilities.newBlob(head).getBytes()
    .concat(fileBlob.getBytes())
    .concat(Utilities.newBlob(tail).getBytes());
}

function appendToDoc_(doc, req, started, tz, text, audioFile) {
  var body = doc.getBody();
  var isNewRecording = Number(req.chunkIndex || 0) === 0;

  if (isNewRecording) {
    // Styled by hand: setHeading() on appended paragraphs fails intermittently in DocumentApp.
    var heading = body.appendParagraph('রেকর্ডিং, ' + bnTime_(started, tz));
    heading.setSpacingBefore(18).setSpacingAfter(6);
    heading.editAsText().setFontSize(16).setForegroundColor('#1a5c3a').setItalic(false).setBold(true).setLinkUrl(null);
  }

  if (!text) text = '(এই অংশে কোনো কথা শোনা যায়নি)';
  // Split on line breaks, and group long runs of sentences into readable paragraphs.
  paragraphsFrom_(text).forEach(function (t) {
    var p = body.appendParagraph(t);
    p.editAsText().setFontSize(BODY_FONT_SIZE).setForegroundColor('#000000').setItalic(false).setBold(false).setLinkUrl(null);
  });

  var link = body.appendParagraph('🔊 মূল রেকর্ডিং শুনুন');
  link.editAsText().setFontSize(9).setForegroundColor('#888888').setItalic(false).setBold(false).setLinkUrl(audioFile.getUrl());
  doc.saveAndClose();
}

// Today's Doc as simple blocks for the app: recording headings ('h') and text ('p').
function docBlocks_(doc) {
  var paras = doc.getBody().getParagraphs();
  var blocks = [];
  for (var i = 1; i < paras.length; i++) { // 0 is the title
    var t = paras[i].getText().trim();
    if (!t || t.indexOf('🔊') === 0) continue;
    blocks.push({ k: t.indexOf('রেকর্ডিং, ') === 0 ? 'h' : 'p', t: t });
  }
  return blocks.slice(-300);
}

// ---------- printing ----------

function printedKey_(dateKey) { return (TEST_MODE ? 'tprinted_' : 'printed_') + dateKey; }

// Daily Docs, newest first, with a few numbers for the print picker.
// Counts are cached per Doc and only recomputed when the Doc changes.
function listDays_(limit) {
  var props = PropertiesService.getScriptProperties();
  var all = props.getProperties();
  var re = TEST_MODE ? /^TEST (\d{4}-\d{2}-\d{2}) / : /^(\d{4}-\d{2}-\d{2}) /;
  var files = [];
  var it = getFolder_().getFilesByType(MimeType.GOOGLE_DOCS);
  while (it.hasNext()) {
    var f = it.next();
    var m = re.exec(f.getName());
    if (m && !f.isTrashed()) files.push({ date: m[1], file: f });
  }
  files.sort(function (a, b) { return a.date < b.date ? 1 : -1; });
  return files.slice(0, Math.min(limit, 60)).map(function (x) {
    var id = x.file.getId(), updated = x.file.getLastUpdated().getTime();
    var meta = null;
    try { meta = JSON.parse(all['meta_' + id] || 'null'); } catch (e) {}
    if (!meta || meta.u !== updated) {
      var blocks = docBlocks_(DocumentApp.openById(id));
      var chars = 0, rec = 0;
      blocks.forEach(function (b) { if (b.k === 'h') rec++; else chars += b.t.length; });
      meta = { u: updated, rec: rec, chars: chars };
      props.setProperty('meta_' + id, JSON.stringify(meta));
    }
    return { date: x.date, recordings: meta.rec, chars: meta.chars, printed: !!all[printedKey_(x.date)] };
  });
}

function docsByDate_(dates) {
  var out = {};
  dates.slice(0, 31).forEach(function (d) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
    var f = findDoc_(d);
    out[d] = f ? docBlocks_(DocumentApp.openById(f.getId())) : [];
  });
  return out;
}

function markPrinted_(dates) {
  var props = PropertiesService.getScriptProperties();
  dates.slice(0, 31).forEach(function (d) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(d)) props.setProperty(printedKey_(d), String(Date.now()));
  });
  return { ok: true };
}

function paragraphsFrom_(text) {
  var out = [];
  text.split(/\n+/).forEach(function (block) {
    block = block.trim();
    if (!block) return;
    // Bangla full stop "।" plus ? and !
    var sentences = block.match(/[^।?!.]+[।?!.]*\s*/g) || [block];
    var cur = '';
    var count = 0;
    sentences.forEach(function (s) {
      cur += s;
      count++;
      if (count >= 5) { out.push(cur.trim()); cur = ''; count = 0; }
    });
    if (cur.trim()) out.push(cur.trim());
  });
  return out;
}

// ---------- Drive helpers ----------

// Baba's folder, or the Testing subfolder inside it for requests from the test link.
function getFolder_() {
  var main = getMainFolder_();
  if (!TEST_MODE) return main;
  var it = main.getFoldersByName(TEST_FOLDER_NAME);
  while (it.hasNext()) { var f = it.next(); if (!f.isTrashed()) return f; }
  return main.createFolder(TEST_FOLDER_NAME);
}

function getMainFolder_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('FOLDER_ID') || FOLDER_ID;
  if (id) {
    try { var f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) {}
  }
  var it = DriveApp.getFoldersByName(FOLDER_NAME);
  var folder = it.hasNext() ? it.next() : DriveApp.createFolder(FOLDER_NAME);
  props.setProperty('FOLDER_ID', folder.getId());
  return folder;
}

function getAudioFolder_() {
  var parent = getFolder_();
  var it = parent.getFoldersByName(AUDIO_SUBFOLDER);
  return it.hasNext() ? it.next() : parent.createFolder(AUDIO_SUBFOLDER);
}

function docTitle_(dateKey) { return (TEST_MODE ? 'TEST ' : '') + dateKey + ' ' + DOC_TITLE_SUFFIX; }

function findDoc_(dateKey) {
  var it = getFolder_().getFilesByName(docTitle_(dateKey));
  while (it.hasNext()) {
    var f = it.next();
    if (!f.isTrashed() && f.getMimeType() === MimeType.GOOGLE_DOCS) return f;
  }
  return null;
}

function getOrCreateDoc_(dateKey, started) {
  var existing = findDoc_(dateKey);
  if (existing) return DocumentApp.openById(existing.getId());

  var doc = DocumentApp.create(docTitle_(dateKey));
  var file = DriveApp.getFileById(doc.getId());
  file.moveTo(getFolder_());

  var body = doc.getBody();
  var title = body.getParagraphs()[0];
  title.setText('স্মৃতিকথা: ' + bnDate_(dateKey));
  try { title.setHeading(DocumentApp.ParagraphHeading.TITLE); } catch (e) { title.editAsText().setFontSize(24).setBold(true); }
  doc.saveAndClose();
  return DocumentApp.openById(doc.getId());
}

// ---------- Bangla formatting ----------

function bnNum_(n) {
  return String(n).replace(/[0-9]/g, function (d) { return BN_DIGITS[Number(d)]; });
}

function bnDate_(dateKey) {
  var parts = dateKey.split('-');
  return bnNum_(Number(parts[2])) + ' ' + BN_MONTHS[Number(parts[1]) - 1] + ' ' + bnNum_(parts[0]);
}

function bnTime_(date, tz) {
  var h = Number(Utilities.formatDate(date, tz, 'H'));
  var m = Utilities.formatDate(date, tz, 'mm');
  var part = h < 5 ? 'রাত' : h < 12 ? 'সকাল' : h < 15 ? 'দুপুর' : h < 18 ? 'বিকেল' : h < 20 ? 'সন্ধ্যা' : 'রাত';
  var h12 = h % 12 === 0 ? 12 : h % 12;
  return part + ' ' + bnNum_(h12) + ':' + bnNum_(m);
}

// ---------- misc ----------

function checkSecret_(given) {
  var secret = PropertiesService.getScriptProperties().getProperty('APP_SECRET');
  if (!secret) throw new Error('APP_SECRET is not set in Script properties');
  if (String(given || '') !== secret) throw new Error('Wrong secret');
}

function validTz_(tz) {
  try {
    if (tz) { Utilities.formatDate(new Date(), tz, 'yyyy'); return tz; }
  } catch (e) {}
  return Session.getScriptTimeZone();
}

function pruneDoneKeys_(props) {
  if (Math.random() > 0.1) return;
  var all = props.getProperties();
  var cutoff = Date.now() - 30 * 24 * 3600 * 1000;
  Object.keys(all).forEach(function (k) {
    if (k.indexOf('done_') !== 0) return;
    try { if (JSON.parse(all[k]).at < cutoff) props.deleteProperty(k); } catch (e) { props.deleteProperty(k); }
  });
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/** Run once from the editor: creates the folder, checks the key, and asks for permissions. */
function setup() {
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('APP_SECRET')) {
    props.setProperty('APP_SECRET', Utilities.getUuid().replace(/-/g, '').slice(0, 20));
  }
  var folder = getFolder_();
  getAudioFolder_();
  var key = props.getProperty('ELEVENLABS_API_KEY');
  if (!key) throw new Error('Add ELEVENLABS_API_KEY in Project Settings > Script properties, then run setup again.');
  var res = UrlFetchApp.fetch('https://api.elevenlabs.io/v1/user/subscription', {
    headers: { 'xi-api-key': key }, muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) {
    Logger.log('Warning: ElevenLabs key check returned ' + res.getResponseCode() + '. Transcription may still work if the key has Speech to Text access.');
  }
  Logger.log('Folder: ' + folder.getUrl());
  Logger.log('APP_SECRET: ' + props.getProperty('APP_SECRET'));
  Logger.log('Setup done. Now Deploy > New deployment > Web app.');
}
