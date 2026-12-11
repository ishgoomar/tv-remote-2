// Vizio TV Remote for Scriptable (iPhone).
// Scriptable can talk to the TV despite its self-signed certificate, which Safari can't.
// First run asks for the TV's address and pairs (PIN on the TV) or takes an access code.

const KC_TOKEN = 'vizio_remote_token';
const KC_IP = 'vizio_remote_ip';
const DEVICE_ID = 'scriptable-remote';

const KEYS = {
  power_toggle: [11, 2], vol_up: [5, 1], vol_down: [5, 0], mute: [5, 4],
  up: [3, 8], down: [3, 0], left: [3, 1], right: [3, 7], ok: [3, 2],
  back: [4, 0], home: [4, 15], menu: [4, 8], exit: [9, 0],
  play: [2, 3], pause: [2, 2], ff: [2, 0], rew: [2, 1], input_next: [7, 1]
};
const APPS = {
  Plex: [2, '9'], Netflix: [3, '1'], YouTube: [5, '1'], Prime: [2, '4'],
  'Disney+': [2, '75'], Hulu: [2, '3'], Peacock: [2, '88']
};

let ip = Keychain.contains(KC_IP) ? Keychain.get(KC_IP) : '192.168.1.183';
if (ip === '192.168.200.4') { ip = '192.168.1.183'; Keychain.set(KC_IP, ip); } // TV moved to the main Wi-Fi
let token = Keychain.contains(KC_TOKEN) ? Keychain.get(KC_TOKEN) : '';
let status = 'Ready';
let table;

async function tv(method, path, body, auth = true) {
  const r = new Request(`https://${ip}:7345${path}`);
  r.method = method;
  r.allowInsecureRequest = true;
  r.timeoutInterval = 6;
  const headers = { Accept: 'application/json' };
  if (auth && token) headers.AUTH = token;
  if (body) { headers['Content-Type'] = 'application/json'; r.body = JSON.stringify(body); }
  r.headers = headers;
  return await r.loadJSON();
}
const ok = j => j && j.STATUS && j.STATUS.RESULT === 'SUCCESS';

async function setSetting(path, value) {
  const cur = await tv('GET', '/menu_native/dynamic/tv_settings/' + path);
  const item = cur && cur.ITEMS && cur.ITEMS[0];
  if (!item) return cur;
  return tv('PUT', '/menu_native/dynamic/tv_settings/' + path, { REQUEST: 'MODIFY', HASHVAL: item.HASHVAL, VALUE: value });
}
const sendKey = name => { const k = KEYS[name]; return tv('PUT', '/key_command/', { KEYLIST: [{ CODESET: k[0], CODE: k[1], ACTION: 'KEYPRESS' }] }); };
const launchApp = name => { const a = APPS[name]; return tv('PUT', '/app/launch', { VALUE: { NAME_SPACE: a[0], APP_ID: a[1], MESSAGE: null } }); };

async function run(label, job) {
  setStatus(label + '…');
  try {
    const res = await job();
    const all = Array.isArray(res) ? res : [res];
    if (all.every(ok)) setStatus(label + ' ✓');
    else if (all.some(j => j && j.STATUS && /PAIR|AUTH/i.test(j.STATUS.RESULT))) setStatus('Pairing lost: tap ⚙︎ to pair again');
    else setStatus(label + ' failed');
  } catch (e) {
    setStatus('Can\'t reach TV. Same Wi-Fi? TV on? VPN off?');
  }
}

// ---------- setup ----------
async function askText(title, message, placeholder, value, numeric) {
  const a = new Alert();
  a.title = title; a.message = message;
  const f = a.addTextField(placeholder, value || '');
  if (numeric) f.setNumberPadKeyboard();
  a.addAction('OK'); a.addCancelAction('Cancel');
  const i = await a.presentAlert();
  return i === -1 ? null : a.textFieldValue(0).trim();
}

async function setup() {
  const newIp = await askText('TV address', 'Your iPhone must be on the same Wi-Fi as the TV.', '192.168.1.183', ip);
  if (newIp === null) return false;
  ip = newIp; Keychain.set(KC_IP, ip);

  const how = new Alert();
  how.title = 'Connect to the TV';
  how.message = 'Pair with a PIN shown on the TV, or enter an access code you already have.';
  how.addAction('Show PIN on TV');
  how.addAction('Enter access code');
  how.addCancelAction('Cancel');
  const choice = await how.presentSheet();
  if (choice === -1) return false;

  if (choice === 1) {
    const code = await askText('Access code', 'Case-sensitive.', 'Access code', '');
    if (!code) return false;
    token = code; Keychain.set(KC_TOKEN, token);
    return true;
  }

  let start;
  try { start = await tv('PUT', '/pairing/start', { DEVICE_ID, DEVICE_NAME: 'iPhone Scriptable Remote' }, false); }
  catch (e) { await notice('Can\'t reach the TV', `Nothing answered at ${ip}. Check the TV is on and this iPhone is on the same Wi-Fi with any VPN off.`); return false; }
  if (!ok(start)) { await notice('TV refused', JSON.stringify(start && start.STATUS)); return false; }

  const pin = await askText('Enter PIN', 'Type the 4-digit PIN showing on the TV.', 'PIN', '', true);
  if (!pin) return false;
  const res = await tv('PUT', '/pairing/pair', {
    DEVICE_ID, CHALLENGE_TYPE: start.ITEM.CHALLENGE_TYPE, RESPONSE_VALUE: pin, PAIRING_REQ_TOKEN: start.ITEM.PAIRING_REQ_TOKEN
  }, false);
  if (ok(res) && res.ITEM && res.ITEM.AUTH_TOKEN) {
    token = res.ITEM.AUTH_TOKEN; Keychain.set(KC_TOKEN, token);
    return true;
  }
  await notice('Pairing failed', 'Wrong PIN or it timed out. Tap ⚙︎ to try again.');
  return false;
}
async function notice(title, message) { const a = new Alert(); a.title = title; a.message = message; a.addAction('OK'); await a.presentAlert(); }

// ---------- UI ----------
const C = { key: new Color('#24262b'), red: new Color('#b8433f'), blue: new Color('#3f72d9'), text: Color.white(), muted: new Color('#9a9ca3'), bg: new Color('#111214') };

function header(text) {
  const r = new UITableRow(); r.height = 30; r.backgroundColor = C.bg;
  const c = r.addText(text); c.titleFont = Font.semiboldSystemFont(13); c.titleColor = C.muted;
  table.addRow(r);
}
function buttons(list, height = 58) {
  // list: [label, onTap, color?] or null for a blank spacer
  const r = new UITableRow(); r.height = height; r.backgroundColor = C.bg; r.cellSpacing = 8;
  for (const b of list) {
    if (!b) { r.addText(''); continue; }
    const c = r.addButton(b[0]);
    c.centerAligned();
    c.onTap = b[1];
  }
  table.addRow(r);
}
function setStatus(s) { status = s; render(); }

function render() {
  table.removeAllRows();
  const top = new UITableRow(); top.height = 54; top.backgroundColor = C.bg;
  const t = top.addText('Bedroom TV', status); t.titleFont = Font.boldSystemFont(20); t.titleColor = C.text; t.subtitleColor = C.muted; t.widthWeight = 80;
  const gear = top.addButton('⚙︎'); gear.widthWeight = 20; gear.rightAligned();
  gear.onTap = async () => { if (await setup()) setStatus('Paired ✓'); else render(); };
  table.addRow(top);

  const K = (label, name) => [label, () => run(label, () => sendKey(name))];
  buttons([K('⏻ Power', 'power_toggle'), K('Input', 'input_next'), K('Home', 'home')]);
  buttons([null, K('▲', 'up'), null], 64);
  buttons([K('◀', 'left'), K('OK', 'ok'), K('▶', 'right')], 64);
  buttons([K('↩ Back', 'back'), K('▼', 'down'), K('☰ Menu', 'menu')], 64);
  buttons([K('Vol −', 'vol_down'), K('Mute', 'mute'), K('Vol +', 'vol_up')]);
  buttons([K('⏪', 'rew'), K('▶', 'play'), K('⏸', 'pause'), K('⏩', 'ff')]);

  header('APPS');
  const A = name => [name, () => run(name, () => launchApp(name))];
  buttons([A('Plex'), A('Netflix'), A('YouTube'), A('Prime')]);
  buttons([A('Disney+'), A('Hulu'), A('Peacock'), K('Exit app', 'exit')]);

  header('INPUTS');
  const I = (label, v) => [label, () => run(label, () => setSetting('devices/current_input', v))];
  buttons([I('HDMI 1', 'HDMI-1'), I('HDMI 2', 'HDMI-2'), I('SmartCast', 'SMARTCAST')]);

  header('SCENES');
  buttons([
    ['🌙 Bedtime', () => run('Bedtime', async () => [await setSetting('picture/backlight', 40), await setSetting('system/timers/sleep_timer', '60 minutes')])],
    ['☀️ Daytime', () => run('Daytime', async () => [await setSetting('picture/backlight', 80), await setSetting('system/timers/sleep_timer', 'Off')])]
  ]);
  header('BACKLIGHT');
  const B = v => [String(v), () => run('Backlight ' + v, () => setSetting('picture/backlight', v))];
  buttons([B(20), B(40), B(60), B(80)]);
  header('SLEEP TIMER');
  const S = (label, v) => [label, () => run('Sleep ' + label, () => setSetting('system/timers/sleep_timer', v))];
  buttons([S('Off', 'Off'), S('30m', '30 minutes'), S('60m', '60 minutes'), S('90m', '90 minutes')]);

  table.reload();
}

// ---------- start ----------
if (!token) {
  const paired = await setup();
  if (!paired) { Script.complete(); return; }
}
table = new UITable();
table.showSeparators = false;
render();
run('Checking TV', () => tv('GET', '/state/device/power_mode')).catch(() => {});
await table.present(true);
Script.complete();
