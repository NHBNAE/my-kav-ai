// Gmail bridge for Kav AI. Paste into a new project at script.google.com (the account that sends the mail).
// The phone line can search the Google contacts and this mailbox for a person's address by name, and send mail to it.
// 0. Services (+) > add People API. Project Settings > show appsscript.json, and replace it with apps-script/appsscript.json.
// 1. Project Settings > Script properties: add SECRET with a long random value (the same value as MAIL_SECRET in Render).
// 2. Run the function authorize once and approve the permissions.
// 3. Deploy > New deployment > Web app. Execute as: Me. Who has access: Anyone.
// 4. Copy the web app URL (ends with /exec) to MAIL_SCRIPT_URL in Render.
// After any change here: Deploy > Manage deployments > edit > New version.

// Optional: fixed contacts, listed before whatever the search finds.
const CONTACTS = [
  // { name: 'השם כפי שתאמר אותו', email: 'someone@example.com' },
];
const DAILY_LIMIT = 20; // at most this many messages a day

function authorize() {
  GmailApp.getAliases();
  Session.getEffectiveUser().getEmail();
  People.People.Connections.list('people/me', { personFields: 'names', pageSize: 1 });
  People.OtherContacts.list({ readMask: 'names', pageSize: 1 });
}

// saved contacts and "other contacts" (the addresses Gmail suggests while typing)
function googleContacts() {
  const out = [];
  const read = function (list, key) {
    let token = '';
    for (let page = 0; page < 10; page++) {
      const res = list(token);
      (res[key] || []).forEach(function (p) {
        const name = p.names && p.names.length ? p.names[0].displayName : '';
        (p.emailAddresses || []).forEach(function (e) {
          const email = String(e.value || '').trim().toLowerCase();
          if (ADDRESS.test(email)) out.push({ name: name || '', email: email });
        });
      });
      token = res.nextPageToken;
      if (!token) break;
    }
  };
  read(function (t) { return People.People.Connections.list('people/me', { personFields: 'names,emailAddresses', pageSize: 1000, pageToken: t }); }, 'connections');
  read(function (t) { return People.OtherContacts.list({ readMask: 'names,emailAddresses', pageSize: 1000, pageToken: t }); }, 'otherContacts');
  return out;
}

function doPost(e) {
  try {
    const req = JSON.parse(e.postData.contents);
    const secret = PropertiesService.getScriptProperties().getProperty('SECRET');
    if (!secret || secret.length < 16 || req.secret !== secret) return reply({ ok: false, error: 'unauthorized' });
    if (req.action === 'find') return reply(find(req));
    if (req.action === 'send') return reply(send(req));
    if (req.action === 'drive') return reply(driveAction(req));
    return reply({ ok: false, error: 'unknown action' });
  } catch (err) {
    return reply({ ok: false, error: String(err) });
  }
}

const ADDRESS = /^[^\s<>(){},;:"'\\]+@[^\s<>(){},;:"'\\]+\.[A-Za-z]{2,}$/;

// "Name <a@b.com>, c@d.com" -> [{ name, email }]
function parseList(header) {
  return String(header || '').split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map(function (part) {
    const m = /^\s*"?(.*?)"?\s*<([^<>]+)>\s*$/.exec(part);
    return { name: m ? m[1].trim() : '', email: (m ? m[2] : part).trim().toLowerCase() };
  }).filter(function (a) { return ADDRESS.test(a.email); });
}

// every word of the searched name appears in the text
function matches(text, query) {
  const t = String(text).toLowerCase();
  return query.toLowerCase().split(/\s+/).every(function (w) { return t.indexOf(w) >= 0; });
}

function find(req) {
  const queries = [].concat(req.names || []).slice(0, 4)
    .map(function (q) { return String(q).replace(/["(){}:\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60); })
    .filter(function (q) { return q.length >= 2; });
  if (!queries.length) return { ok: false, error: 'empty name' };
  const me = Session.getEffectiveUser().getEmail().toLowerCase();
  const found = {};
  const add = function (a, kind) {
    const x = found[a.email] || (found[a.email] = { email: a.email, name: '', sent: false, saved: false, inText: kind === 'text', fixed: false, count: 0 });
    if (!x.name) x.name = a.name;
    if (kind === 'sent') x.sent = true;
    if (kind === 'fixed') x.fixed = true;
    if (kind === 'contact') x.saved = true;
    if (kind !== 'text') x.inText = false;
    x.count++;
  };
  CONTACTS.forEach(function (c) {
    if (queries.some(function (q) { return matches(c.name, q); })) add({ name: c.name, email: c.email.toLowerCase() }, 'fixed');
  });
  // the Google contacts; if they cannot be read, the mail search still runs
  let contactsError = '';
  try {
    googleContacts().forEach(function (c) {
      if (queries.some(function (q) { return matches(c.name + ' ' + c.email, q); })) add(c, 'contact');
    });
  } catch (err) {
    contactsError = String(err).slice(0, 200);
  }
  // then the senders and recipients of messages
  queries.forEach(function (q) {
    GmailApp.search('from:("' + q + '") OR to:("' + q + '") OR cc:("' + q + '")', 0, 25).forEach(function (thread) {
      thread.getMessages().slice(-10).forEach(function (m) {
        const from = parseList(m.getFrom());
        const mine = from.some(function (a) { return a.email === me; });
        from.concat(parseList(m.getTo()), parseList(m.getCc())).forEach(function (a) {
          if (a.email !== me && matches(a.name + ' ' + a.email, q)) add(a, mine ? 'sent' : 'header');
        });
      });
    });
  });
  // nothing there: look for an address written on the same line as the name inside a message
  if (!Object.keys(found).length) {
    queries.forEach(function (q) {
      GmailApp.search('"' + q + '"', 0, 10).forEach(function (thread) {
        thread.getMessages().slice(-5).forEach(function (m) {
          m.getPlainBody().split('\n').filter(function (line) { return matches(line, q); }).forEach(function (line) {
            (line.match(/[^\s<>(){},;:"'\\\[\]]+@[^\s<>(){},;:"'\\\[\]]+\.[A-Za-z]{2,}/g) || []).forEach(function (email) {
              if (email.toLowerCase() !== me) add({ name: '', email: email.toLowerCase() }, 'text');
            });
          });
        });
      });
    });
  }
  const rank = function (x) { return (x.fixed ? 4000000 : 0) + (x.sent ? 2000000 : 0) + (x.saved ? 1000000 : 0) + x.count; };
  const results = Object.keys(found).map(function (k) { return found[k]; }).sort(function (a, b) { return rank(b) - rank(a); }).slice(0, 5);
  return { ok: true, contactsError: contactsError, results: results.map(function (x) { return { email: x.email, name: x.name, sent: x.sent || x.fixed, saved: x.saved, inText: x.inText }; }) };
}

// mail goes only to a fixed contact, a Google contact, an address that already appears in this mailbox,
// or an address the caller dictated (it is spelled back to him before he sends)
function known(email) {
  if (CONTACTS.some(function (c) { return c.email.toLowerCase() === email; })) return true;
  if (GmailApp.search('from:' + email + ' OR to:' + email + ' OR cc:' + email + ' OR "' + email + '"', 0, 1).length > 0) return true;
  return googleContacts().some(function (c) { return c.email === email; });
}

function send(req) {
  const email = String(req.email || '').trim().toLowerCase();
  if (!ADDRESS.test(email) || (req.dictated !== true && !known(email))) return { ok: false, error: 'unknown address' };
  const subject = String(req.subject || '').slice(0, 200);
  const body = String(req.body || '').slice(0, 3000);
  if (!subject || !body) return { ok: false, error: 'empty message' };
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const props = PropertiesService.getScriptProperties();
    const day = Utilities.formatDate(new Date(), 'Asia/Jerusalem', 'yyyy-MM-dd');
    const saved = String(props.getProperty('COUNT') || '').split(':');
    const count = saved[0] === day ? Number(saved[1]) : 0;
    if (count >= DAILY_LIMIT) return { ok: false, error: 'daily limit' };
    GmailApp.sendEmail(email, subject, body);
    props.setProperty('COUNT', day + ':' + (count + 1));
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

function reply(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}


// Drive bridge. The caller must confirm file-changing actions before invoking them.
// Uses the same Google account that owns this Apps Script deployment.
function driveAction(req) {
  const action = String(req.driveAction || '');
  const id = String(req.fileId || '').trim();
  if (action === 'list' || action === 'search') {
    const q = action === 'search' ? String(req.query || '').trim().slice(0, 200) : '';
    let files;
    if (q) {
      const safeQuery = q.replace(/['\\\\\\\\]/g, ' ').replace(/\\s+/g, ' ').trim();
      if (!safeQuery) return { ok: false, error: 'empty search' };
      files = DriveApp.searchFiles("trashed = false and name contains '" + safeQuery + "'");
    } else {
      files = DriveApp.getRootFolder().getFiles();
    }
    const out = [];
    while (files.hasNext() && out.length < 30) {
      const f = files.next();
      out.push({ id: f.getId(), name: f.getName(), mimeType: f.getMimeType(), url: f.getUrl(), updated: f.getLastUpdated().toISOString() });
    }
    return { ok: true, files: out };
  }
  if (action === 'read') {
    if (!id) return { ok: false, error: 'missing fileId' };
    const f = DriveApp.getFileById(id);
    if (f.getMimeType() !== MimeType.GOOGLE_DOCS && !/^(text\\/|application\\/json)/i.test(f.getMimeType())) {
      return { ok: false, error: 'unsupported file type; text files and Google Docs only' };
    }
    let content = f.getMimeType() === MimeType.GOOGLE_DOCS
      ? DocumentApp.openById(id).getBody().getText()
      : f.getBlob().getDataAsString('UTF-8');
    return { ok: true, name: f.getName(), content: content.slice(0, 20000) };
  }
  if (action === 'create') {
    const name = String(req.name || '').trim().slice(0, 150);
    const content = String(req.content || '').slice(0, 20000);
    if (!name || !content) return { ok: false, error: 'name and content required' };
    const f = DriveApp.createFile(name, content, MimeType.PLAIN_TEXT);
    return { ok: true, id: f.getId(), name: f.getName(), url: f.getUrl() };
  }
  if (action === 'rename') {
    if (!id) return { ok: false, error: 'missing fileId' };
    const name = String(req.name || '').trim().slice(0, 150);
    if (!name) return { ok: false, error: 'missing name' };
    const f = DriveApp.getFileById(id);
    f.setName(name);
    return { ok: true, id: f.getId(), name: f.getName() };
  }
  return { ok: false, error: 'unsupported drive action' };
}
