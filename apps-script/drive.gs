// Google Drive bridge for Kav AI. Uses the same Google account as the existing Gmail Apps Script.
// Drive actions are dispatched by doPost() in mail.gs.
// Paste into a new script file named drive in the same project, and replace appsscript.json with the one in this folder.
// Run authorizeDrive() once from the Apps Script editor, approve Google's consent screen, and publish a new version.

function authorizeDrive() {
  return DriveApp.getRootFolder().getName();
}

function driveAction(req) {
  const action = String(req.action || '');
  if (action === 'drive_list') return driveList_(req);
  if (action === 'drive_read') return driveRead_(req);
  if (action === 'drive_create') return driveCreate_(req);
  if (action === 'drive_update') return driveUpdate_(req);
  if (action === 'drive_trash') return driveTrash_(req);
  return { ok: false, error: 'unknown drive action' };
}

const DRIVE_TEXT_TYPES = ['text/plain', 'text/markdown', 'text/csv'];
const DRIVE_DOC = 'application/vnd.google-apps.document';
const DRIVE_READ_MAX = 12000;

function driveList_(req) {
  // Drive does the search itself: going over every file would take longer than the phone line waits
  const words = String(req.query || '').trim().slice(0, 120).split(/\s+/).filter(Boolean).slice(0, 6);
  const q = ['trashed = false', "mimeType != 'application/vnd.google-apps.folder'"].concat(words.map(function (w) {
    return "title contains '" + w.replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";
  })).join(' and ');
  const files = DriveApp.searchFiles(q);
  const results = [];
  while (results.length < 30 && files.hasNext()) {
    const f = files.next();
    results.push({ id: f.getId(), name: f.getName(), mimeType: f.getMimeType(), modified: f.getLastUpdated().toISOString() });
  }
  return { ok: true, files: results, more: files.hasNext() };
}

// the file and its text, or the reason why it cannot be used
function driveText_(req) {
  const id = String(req.fileId || '').trim();
  if (!id) return { error: 'missing fileId' };
  const file = DriveApp.getFileById(id);
  if (file.getMimeType() === DRIVE_DOC) return { file: file, text: DocumentApp.openById(id).getBody().getText() };
  if (DRIVE_TEXT_TYPES.indexOf(file.getMimeType()) < 0) return { error: 'unsupported file type: text files and Google documents only' };
  return { file: file, text: file.getBlob().getDataAsString('UTF-8') };
}

function driveRead_(req) {
  const r = driveText_(req);
  if (r.error) return { ok: false, error: r.error };
  return { ok: true, file: { id: r.file.getId(), name: r.file.getName(), mimeType: r.file.getMimeType(), content: r.text.slice(0, DRIVE_READ_MAX), truncated: r.text.length > DRIVE_READ_MAX } };
}

function driveCreate_(req) {
  if (req.confirmed !== true) return { ok: false, error: 'confirmation required' };
  const name = String(req.name || '').trim().slice(0, 180);
  const content = String(req.content || '');
  if (!name || !content.trim()) return { ok: false, error: 'name and content required' };
  if (content.length > DRIVE_READ_MAX) return { ok: false, error: 'content too long' };
  const doc = DocumentApp.create(name);
  doc.getBody().setText(content);
  doc.saveAndClose();
  return { ok: true, file: { id: doc.getId(), name: name } };
}

function driveUpdate_(req) {
  if (req.confirmed !== true) return { ok: false, error: 'confirmation required' };
  const content = String(req.content || '');
  // an empty text would erase the file
  if (!content.trim()) return { ok: false, error: 'content required' };
  const r = driveText_(req);
  if (r.error) return { ok: false, error: r.error };
  if (r.file.getMimeType() === DRIVE_DOC) return { ok: false, error: 'a Google document is not replaced' };
  // a file longer than what can be read was never seen in full, so it is not replaced
  if (r.text.length > DRIVE_READ_MAX || content.length > DRIVE_READ_MAX) return { ok: false, error: 'file too long' };
  r.file.setContent(content);
  return { ok: true, file: { id: r.file.getId(), name: r.file.getName() } };
}

function driveTrash_(req) {
  if (req.confirmed !== true) return { ok: false, error: 'confirmation required' };
  const id = String(req.fileId || '').trim();
  if (!id) return { ok: false, error: 'missing fileId' };
  DriveApp.getFileById(id).setTrashed(true);
  return { ok: true };
}
