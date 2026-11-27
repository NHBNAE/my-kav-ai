// Gmail bridge for Kav AI. Paste into a new project at script.google.com (the account that sends the mail).
// 1. Fill CONTACTS. The phone server receives the names; an address is passed to it only when the caller asks for the details.
// 2. Project Settings > Script properties: add SECRET with a long random value (the same value as MAIL_SECRET in Render).
// 3. Run the function authorize once and approve the permissions.
// 4. Deploy > New deployment > Web app. Execute as: Me. Who has access: Anyone.
// 5. Copy the web app URL (ends with /exec) to MAIL_SCRIPT_URL in Render.
// After any change here: Deploy > Manage deployments > edit > New version.

const CONTACTS = [
  // { name: 'השם כפי שתאמר אותו', email: 'someone@example.com', fullName: 'שם מלא (לא חובה)' },
];
const DAILY_LIMIT = 20; // at most this many messages a day

function authorize() {
  GmailApp.getAliases();
}

function doPost(e) {
  try {
    const req = JSON.parse(e.postData.contents);
    const secret = PropertiesService.getScriptProperties().getProperty('SECRET');
    if (!secret || secret.length < 16 || req.secret !== secret) return reply({ ok: false, error: 'unauthorized' });
    if (req.action === 'contacts') return reply({ ok: true, names: CONTACTS.map(function (c) { return c.name; }) });
    if (req.action === 'details') return reply(details(req));
    if (req.action === 'send') return reply(send(req));
    return reply({ ok: false, error: 'unknown action' });
  } catch (err) {
    return reply({ ok: false, error: String(err) });
  }
}

function find(name) {
  return CONTACTS.filter(function (c) { return c.name === name; })[0];
}

function details(req) {
  const c = find(req.contact);
  return c ? { ok: true, email: c.email, fullName: c.fullName || '' } : { ok: false, error: 'unknown contact' };
}

function send(req) {
  const contact = find(req.contact);
  if (!contact) return { ok: false, error: 'unknown contact' };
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
    GmailApp.sendEmail(contact.email, subject, body);
    props.setProperty('COUNT', day + ':' + (count + 1));
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

function reply(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
