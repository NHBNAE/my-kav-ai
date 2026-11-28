// Google Drive bridge for Kav AI. Uses the same Google account as the existing Gmail Apps Script.
// Drive actions are dispatched by doPost() in mail.gs.
// Run authorizeDrive() once from the Apps Script editor and approve Google's consent screen.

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

function driveList_(req) {
  const query = String(req.query || '').trim().toLowerCase().slice(0, 120);
  const folderId = String(req.folderId || '').trim();
  const files = DriveApp.searchFiles("trashed = false");
  const results = [];
  while (files.hasNext() && results.length < 30) {
    const f = files.next();
    if (query && f.getName().toLowerCase().indexOf(query) < 0) continue;
    if (folderId) {
      const parents = f.getParents();
      let inFolder = false;
      while (parents.hasNext()) if (parents.next().getId() === folderId) { inFolder = true; break; }
      if (!inFolder) continue;
    }
    results.push({ id: f.getId(), name: f.getName(), mimeType: f.getMimeType(), modified: f.getLastUpdated().toISOString() });
  }
  return { ok: true, files: results };
}

function driveRead_(req) {
  const id = String(req.fileId || '').trim();
  if (!id) return { ok: false, error: 'missing fileId' };
  const f = DriveApp.getFileById(id);
  const mime = f.getMimeType();
  if (mime !== MimeType.PLAIN_TEXT && mime !== 'text/markdown' && mime !== 'text/csv') {
    return { ok: false, error: 'unsupported file type: text files only' };
  }
  const content = f.getBlob().getDataAsString('UTF-8');
  return { ok: true, file: { id: id, name: f.getName(), mimeType: mime, content: content.slice(0, 12000), truncated: content.length > 12000 } };
}

function driveCreate_(req) {
  if (req.confirmed !== true) return { ok: false, error: 'confirmation required' };
  const name = String(req.name || '').trim().slice(0, 180);
  const content = String(req.content || '').slice(0, 20000);
  if (!name || !content) return { ok: false, error: 'name and content required' };
  const folderId = String(req.folderId || '').trim();
  const blob = Utilities.newBlob(content, 'text/plain', name);
  const f = folderId ? DriveApp.getFolderById(folderId).createFile(blob) : DriveApp.createFile(blob);
  return { ok: true, file: { id: f.getId(), name: f.getName() } };
}

function driveUpdate_(req) {
  if (req.confirmed !== true) return { ok: false, error: 'confirmation required' };
  const id = String(req.fileId || '').trim();
  if (!id) return { ok: false, error: 'missing fileId' };
  const f = DriveApp.getFileById(id);
  const mime = f.getMimeType();
  if (mime !== MimeType.PLAIN_TEXT && mime !== 'text/markdown' && mime !== 'text/csv') {
    return { ok: false, error: 'unsupported file type: text files only' };
  }
  f.setContent(String(req.content || '').slice(0, 20000));
  return { ok: true, file: { id: id, name: f.getName() } };
}

function driveTrash_(req) {
  if (req.confirmed !== true) return { ok: false, error: 'confirmation required' };
  const id = String(req.fileId || '').trim();
  if (!id) return { ok: false, error: 'missing fileId' };
  DriveApp.getFileById(id).setTrashed(true);
  return { ok: true };
}
