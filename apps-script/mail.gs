// Gmail bridge for Kav AI. Paste into a new project at script.google.com (the account that sends the mail).
// The phone line can search the Google contacts and this mailbox for a person's address by name, and send mail to it.
// Every address a mail was sent to is kept as a favorite, with the names it was called by (Project Settings > Script properties, FAV:...).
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
const MAX_FAVORITES = 200; // the favorites used longest ago are dropped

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
    if (/^drive_/.test(String(req.action || ''))) return reply(driveAction(req));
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

// ---------- favorites ----------
function favorites() {
  const all = PropertiesService.getScriptProperties().getProperties();
  const out = [];
  Object.keys(all).forEach(function (k) {
    if (k.indexOf('FAV:') !== 0) return;
    try {
      const f = JSON.parse(all[k]);
      out.push({ email: k.slice(4), name: String(f.name || ''), aliases: [].concat(f.aliases || []).map(String), uses: Number(f.uses) || 1, last: Number(f.last) || 0 });
    } catch (err) { /* a property edited by hand into something unreadable is skipped */ }
  });
  return out;
}

const cleanName = function (v) { return String(v || '').replace(/@.*/, '').replace(/["(){}:\\<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60); };

// called after a message was sent: keeps the address and adds the new names to it
function remember(email, name, aliases) {
  const props = PropertiesService.getScriptProperties();
  const old = favorites().filter(function (f) { return f.email === email; })[0] || { name: '', aliases: [], uses: 0 };
  const display = old.name || cleanName(name) || email.split('@')[0];
  const names = [];
  [].concat(aliases || [], cleanName(name), old.aliases).map(cleanName).forEach(function (a) {
    if (a.length >= 2 && names.indexOf(a) < 0 && names.length < 12) names.push(a);
  });
  props.setProperty('FAV:' + email, JSON.stringify({ name: display, aliases: names, uses: old.uses + 1, last: Date.now() }));
  favorites().sort(function (a, b) { return b.last - a.last; }).slice(MAX_FAVORITES).forEach(function (f) { props.deleteProperty('FAV:' + f.email); });
}

// a word as it sounds: spellings that differ only in these ways are the same name
function sound(word) {
  const finals = { 'ך': 'כ', 'ם': 'מ', 'ן': 'נ', 'ף': 'פ', 'ץ': 'צ' };
  return String(word).toLowerCase()
    .replace(/[\u0591-\u05C7"'׳״.,_-]/g, '')
    .replace(/[ךםןףץ]/g, function (c) { return finals[c]; })
    .replace(/ט/g, 'ת').replace(/ק/g, 'כ').replace(/ע/g, 'א').replace(/ה$/, 'א')
    .replace(/(.)\1+/g, '$1')
    .replace(/(.)[וי](?=.)/g, '$1');
}

// the number of letters to add, remove or change to turn one word into the other
function distance(a, b) {
  let row = [];
  for (let j = 0; j <= b.length; j++) row.push(j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    row = next;
  }
  return row[b.length];
}

function similar(a, b) {
  const x = sound(a), y = sound(b);
  const longest = Math.max(x.length, y.length);
  return x === y || distance(x, y) <= (longest >= 7 ? 2 : longest >= 4 ? 1 : 0);
}

// 2: every word is one the favorite was called by (its name and nicknames together); 1: spelled a little differently; 0: no
function favoriteMatch(f, query) {
  const q = query.toLowerCase();
  if (q === f.email) return 2;
  const split = function (v) { return String(v).toLowerCase().split(/[\s\u05BE-]+/).filter(Boolean); };
  const have = split([f.name].concat(f.aliases).join(' '));
  const words = split(q);
  if (!words.length) return 0;
  if (words.every(function (w) { return have.indexOf(w) >= 0; })) return 2;
  if (q.indexOf('@') >= 0) return 0;
  return words.every(function (w) { return have.some(function (h) { return similar(w, h); }); }) ? 1 : 0;
}

function find(req) {
  const queries = [].concat(req.names || []).slice(0, 4)
    .map(function (q) { return String(q).replace(/["(){}:\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60); })
    .filter(function (q) { return q.length >= 2; });
  if (!queries.length) return { ok: false, error: 'empty name' };
  const me = Session.getEffectiveUser().getEmail().toLowerCase();
  const found = {};
  const add = function (a, kind) {
    const x = found[a.email] || (found[a.email] = { email: a.email, name: '', sent: false, saved: false, inText: kind === 'text', fixed: false, fav: 0, uses: 0, other: false, count: 0 });
    if (!x.name) x.name = a.name;
    if (kind !== 'fav') x.other = true;
    if (kind === 'sent') x.sent = true;
    if (kind === 'fixed') x.fixed = true;
    if (kind === 'contact') x.saved = true;
    if (kind !== 'text') x.inText = false;
    x.count++;
  };
  favorites().forEach(function (f) {
    const level = Math.max.apply(null, queries.map(function (q) { return favoriteMatch(f, q); }));
    if (!level) return;
    add(f, 'fav');
    found[f.email].fav = level;
    found[f.email].uses = f.uses;
  });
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
  // a favorite called by this exact name comes first; one with only a similar name comes after exact results from the contacts and sent mail
  const rank = function (x) { return (x.fav === 2 ? 8000000 : 0) + (x.fixed ? 4000000 : 0) + (x.sent ? 2000000 : 0) + (x.saved ? 1000000 : 0) + (x.fav === 1 ? 500000 : 0) + Math.min(x.uses, 999) * 100 + x.count; };
  const results = Object.keys(found).map(function (k) { return found[k]; }).sort(function (a, b) { return rank(b) - rank(a); }).slice(0, 5);
  return { ok: true, contactsError: contactsError, results: results.map(function (x) { return { email: x.email, name: x.name, sent: x.sent || x.fixed || x.fav > 0, saved: x.saved, inText: x.inText, fav: x.fav === 2, close: x.fav === 1 && !x.other }; }) };
}

// mail goes only to a fixed contact, a Google contact, an address that already appears in this mailbox,
// or an address the caller dictated (it is spelled back to him before he sends)
function known(email) {
  if (CONTACTS.some(function (c) { return c.email.toLowerCase() === email; })) return true;
  if (PropertiesService.getScriptProperties().getProperty('FAV:' + email)) return true;
  if (GmailApp.search('from:' + email + ' OR to:' + email + ' OR cc:' + email + ' OR "' + email + '"', 0, 1).length > 0) return true;
  return googleContacts().some(function (c) { return c.email === email; });
}

function rightToLeft(body) {
  const safe = body.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r?\n/g, '<br>\n');
  return '<div dir="rtl" style="direction:rtl;text-align:right">' + safe + '</div>';
}

function send(req) {
  // a message the owner sends to himself goes to the address of this account
  const self = req.self === true;
  const email = self ? Session.getEffectiveUser().getEmail().toLowerCase() : String(req.email || '').trim().toLowerCase();
  if (!ADDRESS.test(email) || (!self && req.dictated !== true && !known(email))) return { ok: false, error: 'unknown address' };
  const subject = String(req.subject || '').slice(0, 200);
  const body = String(req.body || '').slice(0, 12000);
  if (!subject || !body) return { ok: false, error: 'empty message' };
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const props = PropertiesService.getScriptProperties();
    const day = Utilities.formatDate(new Date(), 'Asia/Jerusalem', 'yyyy-MM-dd');
    const saved = String(props.getProperty('COUNT') || '').split(':');
    const count = saved[0] === day ? Number(saved[1]) : 0;
    if (count >= DAILY_LIMIT) return { ok: false, error: 'daily limit' };
    // a document may be attached only to a message the owner sends to himself
    const file = self && req.attachment ? String(req.attachment.data || '') : '';
    const options = {};
    if (file && file.length < 4000000) {
      const name = String(req.attachment.name || 'summary.docx').replace(/[\\/]/g, ' ').slice(0, 80);
      options.attachments = [Utilities.newBlob(Utilities.base64Decode(file), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', name)];
    }
    // Gmail shows plain text from left to right, so a Hebrew message also gets a right-to-left version
    if (/[\u05D0-\u05EA]/.test(body)) options.htmlBody = rightToLeft(body);
    GmailApp.sendEmail(email, subject, body, options);
    props.setProperty('COUNT', day + ':' + (count + 1));
    // the message is already sent, so a problem in saving the favorite is not reported as a failure
    try { if (!self) remember(email, req.name, req.aliases); } catch (err) { console.error('favorite not saved: ' + err); }
    return { ok: true, attached: !!options.attachments };
  } finally {
    lock.releaseLock();
  }
}

function reply(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
