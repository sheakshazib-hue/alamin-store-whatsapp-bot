/**
 * আল আমিন স্টোর WhatsApp বট — লোকাল টেস্ট
 * ==========================================
 * চালাতে: npm install && npm test
 * (বা: node test.js)
 *
 * কী যাচাই করে (কোনো আসল API-তে কল যায় না — সব mock):
 *  1. Webhook যাচাই (GET): সঠিক টোকেনে challenge ফেরত, ভুল টোকেনে 403
 *  2. স্বাক্ষর যাচাই: ভুল/অনুপস্থিত স্বাক্ষরে 401, সঠিক স্বাক্ষরে 200
 *  3. "সরিষার তেলের দাম কত?" → নিশ্চিত দাম ১০০০ টাকা
 *  4. "মসুর ডালের দাম কত?" → নিশ্চিত দাম ১১০ টাকা/কেজি
 *  5. "সয়াবিন তেলের দাম কত?" → নিশ্চিত দাম নয়, তাই ১০০০ বলা যাবে না (ChatGPT পথ)
 *  6. "ফুটবল আছে?" → সরি দিয়ে শুরু, দোকানে নেই
 *  7. সাধারণ মেসেজ → ChatGPT (mock) পথ
 *  8. OpenAI ফেল করলে → holding reply
 *  9. শুধু স্ট্যাটাস (delivery/read) এলে → 200, কোনো উত্তর যায় না
 *  10. QR প্রথম মেসেজ → দোকানের নামে ওয়েলকাম; অর্ডারের ৩ দিন পর "কেমন লাগলো" ফলো-আপ
 *      (একবারই); ভালো লাগলে Facebook পেজের রিভিউ লিংক; ৩০ দিন পর উইন-ব্যাক (একবারই);
 *      অর্ডার ছাড়া ফলো-আপ যায় না; টোকেন ছাড়া /__admin/run-followups → 403
 *  11. রিঅর্ডার রিমাইন্ডার: মসুর ডালের অর্ডারে ৮ দিনে, সরিষার তেলের অর্ডারে ২৬ দিনে
 *      নাম ধরে "শেষ হয়ে গেছে কি?" জিজ্ঞেস করা হয় (একবারই); অচেনা জিনিসে ২৬ দিনে
 *      সাধারণ "বাজারটা" রিঅর্ডার যায়
 *  12. মালিকের চ্যাট দেখা: টোকেন ছাড়া/ভুল টোকেনে /__admin/chats → 401, /admin → 401;
 *      টোকেনসহ চ্যাট তালিকায় ইনবাউন্ড মেসেজ (in) + বটের রিপ্লাই (out, পথসহ) থাকে;
 *      /admin?token=… → HTML পেজ; প্রতি কাস্টমারে শেষ ২০টা মেসেজই থাকে
 */

const { spawn } = require('child_process');
const crypto = require('crypto');

const BASE = 'http://127.0.0.1:3101';
const BASE_FAIL = 'http://127.0.0.1:3102';
const SECRET = 'test-app-secret';
const VERIFY = 'test-verify-token';

let passed = 0;
let failed = 0;

function check(name, ok, detail) {
  if (ok) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    console.log(`  ✗ ${name} — ${detail || ''}`);
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForHealth(base, tries = 30) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(base + '/health');
      if (r.ok) return true;
    } catch (_) {
      /* এখনো ওঠেনি */
    }
    await sleep(300);
  }
  return false;
}

function signedBody(body) {
  const raw = JSON.stringify(body);
  const sig =
    'sha256=' + crypto.createHmac('sha256', SECRET).update(raw).digest('hex');
  return { raw, sig };
}

async function postMessage(base, from, text, withSig = true) {
  const body = {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba-test',
        changes: [
          {
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '8801930669446', phone_number_id: '123' },
              contacts: [{ profile: { name: 'Test Customer' }, wa_id: from }],
              messages: [
                {
                  from,
                  id: 'wamid.' + Date.now() + Math.random(),
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  type: 'text',
                  text: { body: text },
                },
              ],
            },
            field: 'messages',
          },
        ],
      },
    ],
  };
  const { raw, sig } = signedBody(body);
  const headers = { 'Content-Type': 'application/json' };
  if (withSig) headers['X-Hub-Signature-256'] = sig;
  return fetch(base + '/webhook', { method: 'POST', headers, body: raw });
}

async function sentList(base) {
  const r = await fetch(base + '/__test/sent');
  return r.json();
}

async function waitForSent(base, count, tries = 20) {
  for (let i = 0; i < tries; i++) {
    const list = await sentList(base);
    if (list.length >= count) return list;
    await sleep(300);
  }
  return sentList(base);
}

function startServer(port, extraEnv) {
  return spawn('node', ['server.js'], {
    cwd: __dirname,
    env: {
      ...process.env,
      PORT: String(port),
      VERIFY_TOKEN: VERIFY,
      WHATSAPP_TOKEN: 'dummy-token',
      WHATSAPP_PHONE_NUMBER_ID: '123',
      WHATSAPP_APP_SECRET: SECRET,
      OPENAI_API_KEY: 'dummy-key',
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

async function main() {
  console.log('== আল আমিন স্টোর WhatsApp বট — লোকাল টেস্ট ==\n');

  // ---- সার্ভার ১: mock OpenAI + mock WhatsApp ----
  const srv1 = startServer(3101, { MOCK_OPENAI: '1', MOCK_WHATSAPP: '1' });
  srv1.stdout.on('data', (d) => process.stdout.write('[srv1] ' + d));
  srv1.stderr.on('data', (d) => process.stdout.write('[srv1:err] ' + d));
  if (!(await waitForHealth(BASE))) {
    console.log('✗ সার্ভার ১ চালু হলো না');
    process.exit(1);
  }

  console.log('১) Webhook যাচাই (GET)');
  let r = await fetch(
    `${BASE}/webhook?hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=CHALLENGE123`
  );
  check('সঠিক টোকেনে challenge ফেরত আসে', r.status === 200 && (await r.text()) === 'CHALLENGE123', 'status=' + r.status);
  r = await fetch(`${BASE}/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=X`);
  check('ভুল টোকেনে 403 আসে', r.status === 403, 'status=' + r.status);

  console.log('২) স্বাক্ষর যাচাই (POST)');
  const statusBody = {
    object: 'whatsapp_business_account',
    entry: [{ id: 'waba-test', changes: [{ value: { messaging_product: 'whatsapp', statuses: [] }, field: 'messages' }] }],
  };
  const { raw, sig } = signedBody(statusBody);
  r = await fetch(BASE + '/webhook', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: raw,
  });
  check('স্বাক্ষর ছাড়া 401 আসে', r.status === 401, 'status=' + r.status);
  r = await fetch(BASE + '/webhook', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sig },
    body: raw,
  });
  check('সঠিক স্বাক্ষরে 200 আসে', r.status === 200, 'status=' + r.status);

  console.log('৩) উত্তরের লজিক');
  let sent = await sentList(BASE);
  const baseCount = sent.length;

  // সরিষার তেলের দাম
  r = await postMessage(BASE, '8801711111111', 'সরিষার তেলের দাম কত?');
  check('দামের মেসেজে 200 আসে', r.status === 200, 'status=' + r.status);
  sent = await waitForSent(BASE, baseCount + 1);
  let last = sent[sent.length - 1];
  check(
    'সরিষার তেল → ১০০০ টাকা (নিশ্চিত দাম)',
    last && last.body.includes('১০০০'),
    'উত্তর: ' + (last && last.body)
  );

  // মসুর ডালের দাম
  await postMessage(BASE, '8801711111112', 'মসুর ডালের দাম কত?');
  sent = await waitForSent(BASE, baseCount + 2);
  last = sent[sent.length - 1];
  check('মসুর ডাল → ১১০ টাকা/কেজি (নিশ্চিত দাম)', last && last.body.includes('১১০'), 'উত্তর: ' + (last && last.body));

  // সয়াবিন তেল — দাম নিশ্চিত নয়, তাই ১০০০ বলা যাবে না
  await postMessage(BASE, '8801711111113', 'সয়াবিন তেলের দাম কত?');
  sent = await waitForSent(BASE, baseCount + 3);
  last = sent[sent.length - 1];
  check(
    'সয়াবিন তেল → ১০০০ বলা হয় না (দাম নিশ্চিত নয়)',
    last && !last.body.includes('১০০০'),
    'উত্তর: ' + (last && last.body)
  );

  // ফুটবল — সরি দিয়ে শুরু
  await postMessage(BASE, '8801711111114', 'ফুটবল আছে?');
  sent = await waitForSent(BASE, baseCount + 4);
  last = sent[sent.length - 1];
  check(
    'ফুটবল → "দুঃখিত" দিয়ে শুরু, দোকানে নেই জানানো হয়',
    last && last.body.includes('দুঃখিত') && last.body.includes('বিক্রি হয় না'),
    'উত্তর: ' + (last && last.body)
  );

  // সাধারণ মেসেজ → ChatGPT (mock) পথ
  await postMessage(BASE, '8801711111115', 'আসসালামু আলাইকুম, দোকান কোথায়?');
  sent = await waitForSent(BASE, baseCount + 5);
  last = sent[sent.length - 1];
  check('সাধারণ মেসেজ → mock ChatGPT উত্তর যায়', last && last.body.includes('[mock]'), 'উত্তর: ' + (last && last.body));

  // শুধু স্ট্যাটাস এলে কোনো উত্তর যায় না
  const before = (await sentList(BASE)).length;
  const { raw: raw2, sig: sig2 } = signedBody(statusBody);
  r = await fetch(BASE + '/webhook', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sig2 },
    body: raw2,
  });
  await sleep(800);
  const after = (await sentList(BASE)).length;
  check('শুধু স্ট্যাটাস এলে কোনো উত্তর যায় না', r.status === 200 && after === before, `before=${before} after=${after}`);

  console.log('৫) ফলো-আপ / রিভিউ / উইন-ব্যাক');
  async function runFollowups(nowMs, withToken = true) {
    const headers = { 'Content-Type': 'application/json' };
    if (withToken) headers['x-followup-token'] = VERIFY;
    const rr = await fetch(BASE + '/__admin/run-followups', {
      method: 'POST',
      headers,
      body: JSON.stringify({ now: nowMs }),
    });
    return { status: rr.status, json: rr.status === 200 ? await rr.json() : null };
  }
  const now0 = Date.now();
  const day3 = now0 + 3 * 24 * 60 * 60 * 1000 + 60 * 60 * 1000;
  const day31 = now0 + 31 * 24 * 60 * 60 * 1000;

  // টোকেন ছাড়া admin endpoint 403
  let fr = await runFollowups(day3, false);
  check('টোকেন ছাড়া /__admin/run-followups → 403', fr.status === 403, 'status=' + fr.status);

  // QR স্ক্যানের প্রথম মেসেজ → ওয়েলকাম (দোকানের নামে)
  await postMessage(BASE, '8801711111117', 'আসসালামু আলাইকুম, আমি অর্ডার করতে চাই');
  sent = await waitForSent(BASE, (await sentList(BASE)).length + 1);
  last = sent[sent.length - 1];
  check(
    'QR প্রথম মেসেজ → ওয়েলকাম (দোকানের নাম + স্বাগতম)',
    last && last.to === '8801711111117' && last.body.includes('আল আমিন স্টোর') && last.body.includes('স্বাগতম'),
    'উত্তর: ' + (last && last.body)
  );

  // অর্ডার কনফার্ম → ৩ দিন পর ফলো-আপ
  await postMessage(BASE, '8801711111118', 'অর্ডার কনফার্ম, ৫ লিটার সরিষার তেল পাঠিয়ে দিন');
  await waitForSent(BASE, (await sentList(BASE)).length + 1);
  fr = await runFollowups(day3);
  check('৩ দিন পর run-followups → ১টা ফলো-আপ', fr.status === 200 && fr.json && fr.json.followUps === 1, JSON.stringify(fr.json));
  sent = await sentList(BASE);
  last = sent[sent.length - 1];
  check(
    'ফলো-আপে "কেমন লাগলো" জিজ্ঞেস করা হয়',
    last && last.to === '8801711111118' && last.body.includes('কেমন লাগলো'),
    'উত্তর: ' + (last && last.body)
  );

  // ফলো-আপে ভালো লাগলে → রিভিউ চাওয়া হয়
  await postMessage(BASE, '8801711111118', 'খুব ভালো লেগেছে, ধন্যবাদ');
  sent = await waitForSent(BASE, (await sentList(BASE)).length + 1);
  last = sent[sent.length - 1];
  check(
    'ভালো লাগলে → রিভিউ চাওয়া হয় (Facebook লিংকসহ)',
    last && last.to === '8801711111118' && last.body.includes('রিভিউ') && last.body.includes('facebook.com'),
    'উত্তর: ' + (last && last.body)
  );

  // একই সময়ে আবার চালালে ফলো-আপ দুবার যায় না
  const countBeforeDup = (await sentList(BASE)).length;
  fr = await runFollowups(day3);
  const countAfterDup = (await sentList(BASE)).length;
  check(
    'ফলো-আপ দুবার যায় না',
    fr.status === 200 && fr.json && fr.json.followUps === 0 && countAfterDup === countBeforeDup,
    JSON.stringify(fr.json)
  );

  // ৩১ দিন কোনো মেসেজ না এলে → উইন-ব্যাক
  await postMessage(BASE, '8801711111119', 'দোকান কোথায়?');
  await waitForSent(BASE, (await sentList(BASE)).length + 1);
  fr = await runFollowups(day31);
  check('৩১ দিন পর run-followups → উইন-ব্যাক যায়', fr.status === 200 && fr.json && fr.json.winBacks >= 1, JSON.stringify(fr.json));
  sent = await sentList(BASE);
  const wb = sent.find((m) => m.to === '8801711111119' && m.body.includes('অনেকদিন'));
  check('উইন-ব্যাকে "অনেকদিন" মনে করিয়ে দেওয়া হয়', !!wb, 'পাওয়া যায়নি');

  // অর্ডার ছাড়া শুধু কথায় ৩ দিনের ফলো-আপ যায় না
  await postMessage(BASE, '8801711111120', 'আসসালামু আলাইকুম');
  await waitForSent(BASE, (await sentList(BASE)).length + 1);
  const countBeforeNoOrder = (await sentList(BASE)).length;
  await runFollowups(Date.now() + 3 * 24 * 60 * 60 * 1000 + 60 * 60 * 1000);
  const countAfterNoOrder = (await sentList(BASE)).length;
  check('অর্ডার ছাড়া ফলো-আপ যায় না', countAfterNoOrder === countBeforeNoOrder, `before=${countBeforeNoOrder} after=${countAfterNoOrder}`);

  console.log('৬) রিঅর্ডার রিমাইন্ডার');
  const day4 = now0 + 4 * 24 * 60 * 60 * 1000;
  const day8 = now0 + 8 * 24 * 60 * 60 * 1000;
  const day26 = now0 + 26 * 24 * 60 * 60 * 1000;

  // মসুর ডাল (৭ দিন) — অর্ডার → ৪ দিনে ফলো-আপ, ৮ দিনে নাম ধরে রিঅর্ডার
  await postMessage(BASE, '8801711111121', 'অর্ডার কনফার্ম, ২ কেজি মসুর ডাল পাঠিয়ে দিন');
  await waitForSent(BASE, (await sentList(BASE)).length + 1);
  fr = await runFollowups(day4);
  check('ডালের অর্ডারে ৪ দিনে ফলো-আপ যায়', fr.status === 200 && fr.json && fr.json.followUps === 1, JSON.stringify(fr.json));
  fr = await runFollowups(day8);
  check('ডালের অর্ডারে ৮ দিনে রিঅর্ডার যায়', fr.status === 200 && fr.json && fr.json.reorders === 1, JSON.stringify(fr.json));
  sent = await sentList(BASE);
  let rm = sent.find((m) => m.to === '8801711111121' && m.body.includes('মসুর ডাল') && m.body.includes('শেষ'));
  check('ডালের রিঅর্ডারে জিনিসের নাম ধরে জিজ্ঞেস করা হয়', !!rm, 'পাওয়া যায়নি');

  // সরিষার তেল (২৫ দিন) — অর্ডার → ৪ দিনে ফলো-আপ, ২৬ দিনে রিঅর্ডার
  await postMessage(BASE, '8801711111122', 'অর্ডার কনফার্ম, ৫ লিটার সরিষার তেল পাঠিয়ে দিন');
  await waitForSent(BASE, (await sentList(BASE)).length + 1);
  await runFollowups(day4);
  fr = await runFollowups(day26);
  check('তেলের অর্ডারে ২৬ দিনে রিঅর্ডার যায়', fr.status === 200 && fr.json && fr.json.reorders >= 1, JSON.stringify(fr.json));
  sent = await sentList(BASE);
  rm = sent.find((m) => m.to === '8801711111122' && m.body.includes('সরিষার তেল') && m.body.includes('শেষ'));
  check('তেলের রিঅর্ডারে জিনিসের নাম ধরে জিজ্ঞেস করা হয়', !!rm, 'পাওয়া যায়নি');

  // একই সময়ে আবার চালালে রিঅর্ডার দুবার যায় না
  fr = await runFollowups(day26);
  check('রিঅর্ডার দুবার যায় না', fr.status === 200 && fr.json && fr.json.reorders === 0, JSON.stringify(fr.json));

  // জিনিস চেনা না গেলে (চাল) — ২৫ দিন পর সাধারণ রিঅর্ডার
  await postMessage(BASE, '8801711111123', 'অর্ডার কনফার্ম, চাল পাঠিয়ে দিন');
  await waitForSent(BASE, (await sentList(BASE)).length + 1);
  await runFollowups(day26); // প্রথম রানে ফলো-আপ যায়
  fr = await runFollowups(day26); // দ্বিতীয় রানে রিঅর্ডার যায়
  check('অচেনা জিনিসের অর্ডারে ২৬ দিনে সাধারণ রিঅর্ডার যায়', fr.status === 200 && fr.json && fr.json.reorders === 1, JSON.stringify(fr.json));
  sent = await sentList(BASE);
  rm = sent.find((m) => m.to === '8801711111123' && m.body.includes('বাজারটা') && m.body.includes('শেষ'));
  check('অচেনা জিনিসের রিঅর্ডারে "বাজারটা" বলা হয়', !!rm, 'পাওয়া যায়নি');

  console.log('৭) মালিকের চ্যাট দেখা (/__admin/chats + /admin)');
  async function getChats(withToken = true, token = VERIFY) {
    const headers = {};
    if (withToken) headers['x-followup-token'] = token;
    const rr = await fetch(BASE + '/__admin/chats', { headers });
    return { status: rr.status, json: rr.status === 200 ? await rr.json() : null };
  }

  let gc = await getChats(false);
  check('টোকেন ছাড়া /__admin/chats → 401', gc.status === 401, 'status=' + gc.status);
  gc = await getChats(true, 'wrong-token');
  check('ভুল টোকেনে /__admin/chats → 401', gc.status === 401, 'status=' + gc.status);

  gc = await getChats(true);
  const oilChat = gc.json && gc.json.customers.find((c) => c.wa_id === '8801711111111');
  check(
    'টোকেনসহ চ্যাট তালিকা পাওয়া যায়',
    gc.status === 200 && Array.isArray(gc.json.customers) && gc.json.customers.length >= 5,
    'customers=' + (gc.json && gc.json.customers.length)
  );
  check(
    'কাস্টমারের নম্বর + প্রথম/শেষ মেসেজের সময় থাকে',
    !!oilChat && !!oilChat.firstMessageAt && !!oilChat.lastMessageAt,
    JSON.stringify(oilChat && { first: oilChat.firstMessageAt, last: oilChat.lastMessageAt })
  );
  const oilIn = oilChat && oilChat.messages.find((m) => m.dir === 'in');
  const oilOut = oilChat && oilChat.messages.find((m) => m.dir === 'out');
  check('ইনবাউন্ড মেসেজ জমা হয় (দিক in + টেক্সট)', !!oilIn && oilIn.text.includes('সরিষার তেল'), JSON.stringify(oilIn));
  check(
    'বটের রিপ্লাইও জমা হয় (দিক out + পথ known-price)',
    !!oilOut && oilOut.path === 'known-price' && oilOut.text.includes('১০০০'),
    JSON.stringify(oilOut)
  );

  // ChatGPT পথের রিপ্লাইয়ের পথ openai
  const gptChat = gc.json.customers.find((c) => c.wa_id === '8801711111115');
  const gptOut = gptChat && gptChat.messages.find((m) => m.dir === 'out');
  check('সাধারণ মেসেজের রিপ্লাইয়ের পথ openai', !!gptOut && gptOut.path === 'openai', JSON.stringify(gptOut));

  // ফলো-আপ মেসেজও লগে থাকে (out, পথ followup)
  const followChat = gc.json.customers.find((c) => c.wa_id === '8801711111118');
  const followOut = followChat && followChat.messages.find((m) => m.dir === 'out' && m.path === 'followup');
  check('৩ দিনের ফলো-আপও চ্যাট লগে থাকে (পথ followup)', !!followOut && followOut.text.includes('কেমন লাগলো'), JSON.stringify(followOut));

  // /admin HTML পেজ
  r = await fetch(BASE + '/admin');
  check('টোকেন ছাড়া /admin → 401', r.status === 401, 'status=' + r.status);
  r = await fetch(BASE + '/admin?token=' + VERIFY);
  const adminHtml = r.status === 200 ? await r.text() : '';
  check(
    '/admin?token=… → HTML পেজ আসে, কাস্টমারের নম্বর দেখা যায়',
    r.status === 200 && adminHtml.includes('আল আমিন স্টোর') && adminHtml.includes('8801711111111'),
    'status=' + r.status
  );

  // ২০টা মেসেজের সীমা — এক কাস্টমার ২১ বার মেসেজ পাঠালে শেষ ২০টাই থাকে
  const capBase = (await sentList(BASE)).length;
  for (let i = 1; i <= 21; i++) {
    await postMessage(BASE, '8801711111199', 'হ্যালো ' + i);
  }
  await waitForSent(BASE, capBase + 21);
  gc = await getChats(true);
  const capChat = gc.json.customers.find((c) => c.wa_id === '8801711111199');
  check('প্রতি কাস্টমারে শেষ ২০টা মেসেজই থাকে', !!capChat && capChat.messages.length === 20, 'messages=' + (capChat && capChat.messages.length));
  check(
    'সবচেয়ে পুরনো মেসেজ বাদ যায়, নতুনগুলো থাকে',
    !!capChat && capChat.messages[0].text === 'হ্যালো 12' && capChat.messages[18].text === 'হ্যালো 21',
    JSON.stringify(capChat && capChat.messages.map((m) => m.text).slice(0, 2))
  );

  srv1.kill();
  await sleep(500);

  // ---- সার্ভার ২: OpenAI ফেল করে → holding reply ----
  console.log('৪) OpenAI ফেল করলে holding reply');
  const srv2 = startServer(3102, { MOCK_OPENAI_FAIL: '1', MOCK_WHATSAPP: '1' });
  srv2.stdout.on('data', (d) => process.stdout.write('[srv2] ' + d));
  srv2.stderr.on('data', (d) => process.stdout.write('[srv2:err] ' + d));
  if (!(await waitForHealth(BASE_FAIL))) {
    console.log('✗ সার্ভার ২ চালু হলো না');
    process.exit(1);
  }
  r = await postMessage(BASE_FAIL, '8801711111116', 'চালের দাম কত?');
  check('holding টেস্টে 200 আসে', r.status === 200, 'status=' + r.status);
  sent = await waitForSent(BASE_FAIL, 1);
  last = sent[sent.length - 1];
  check(
    'OpenAI ফেল → holding reply (দোকান দেখে জানাবে)',
    last && last.body.includes('দেখে জানিয়ে দেওয়া হবে'),
    'উত্তর: ' + (last && last.body)
  );
  srv2.kill();

  console.log(`\n== ফলাফল: ${passed} পাস, ${failed} ফেল ==`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('টেস্ট ক্র্যাশ:', err);
  process.exit(1);
});
