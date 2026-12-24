/**
 * আল আমিন স্টোর — WhatsApp বট
 * ==============================
 * WhatsApp Business Cloud API + OpenAI ChatGPT দিয়ে দোকানের WhatsApp-এ
 * কাস্টমারের মেসেজের অটো রিপ্লাই।
 *
 * কী করে:
 *  - GET  /webhook  — Meta-র webhook যাচাই (hub.challenge)
 *  - POST /webhook  — কাস্টমারের মেসেজ গ্রহণ, উত্তর তৈরি, WhatsApp দিয়ে পাঠানো
 *  - GET  /health   — সার্ভার বেঁচে আছে কি না
 *  - GET  /__admin/chats — মালিকের জন্য সব কাস্টমারের চ্যাট (JSON, টোকেন দরকার)
 *  - GET  /admin?token=... — মালিকের জন্য চ্যাট দেখার পেজ (মোবাইলে পড়া যায়)
 *
 * উত্তরের নিয়ম (এই দোকানের আসল তথ্য — এখানে যা নেই তা বট কখনো বানিয়ে বলবে না):
 *  1. খেলার জিনিস (ফুটবল ইত্যাদি) চাইলে — সরি দিয়ে শুরু করে জানানো: দোকানে নেই।
 *  2. নিশ্চিত দাম শুধু দুটি: ৫ লিটার সরিষার তেল ১০০০ টাকা, মসুর ডাল ১১০ টাকা/কেজি।
 *     অন্য কোনো জিনিসের দাম জানতে চাইলে দাম বানানো যাবে না — দোকান জানিয়ে দেবে বলতে হবে।
 *  3. বাকি সব প্রশ্ন — ChatGPT (system prompt-এ দোকানের সব তথ্য দেওয়া আছে)।
 *  4. OpenAI না পাওয়া গেলে — নিরাপদ holding reply (দোকান দেখে জানাবে)।
 *
 * ফলো-আপ (Smart QR রিলের আইডিয়া, ২০২৬-১২-১৭ যোগ করা):
 *  5. QR স্ক্যান করে প্রথম মেসেজ ("আমি অর্ডার করতে চাই") এলে — দোকানের নামে ওয়েলকাম মেসেজ।
 *  6. অর্ডারের ৩ দিন পর — "কেমন লাগলো?" ফলো-আপ। ভালো লাগলে বললে Facebook পেজের
 *     রিভিউ লিংক চাওয়া হয় (Google রিভিউ লিংক এখনো নেই — Business Profile যাচাই হয়নি)।
 *  7. ৩০ দিন কোনো মেসেজ না এলে — উইন-ব্যাক মনে করিয়ে দেওয়ার মেসেজ (একবারই)।
 *  ফলো-আপ চালায় runFollowUps() — সার্ভার প্রতি ঘণ্টায় নিজে চালায়, আর
 *  POST /__admin/run-followups দিয়ে হাতে চালানো যায় (টোকেন দরকার)।
 *
 * কোনো পাসওয়ার্ড/টোকেন/কী এই ফাইলে নেই — সব environment variable থেকে আসে (.env দেখো)।
 * Node 18+ দরকার (fetch বিল্ট-ইন)।
 */

const express = require('express');
const crypto = require('crypto');

// ---------- সেটিংস (সব .env থেকে) ----------
const PORT = process.env.PORT || 3000;
const VERIFY_TOKEN = process.env.VERIFY_TOKEN || '';
const WHATSAPP_TOKEN = process.env.WHATSAPP_TOKEN || '';
const WHATSAPP_PHONE_NUMBER_ID = process.env.WHATSAPP_PHONE_NUMBER_ID || '';
const WHATSAPP_APP_SECRET = process.env.WHATSAPP_APP_SECRET || '';
const WHATSAPP_API_VERSION = process.env.WHATSAPP_API_VERSION || 'v27.0';
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || '';
const OPENAI_MODEL = process.env.OPENAI_MODEL || 'gpt-6-luna';

// শুধু লোকাল টেস্টের জন্য
const MOCK_WHATSAPP = process.env.MOCK_WHATSAPP === '1';
const MOCK_OPENAI = process.env.MOCK_OPENAI === '1';
const MOCK_OPENAI_FAIL = process.env.MOCK_OPENAI_FAIL === '1';

// ---------- দোকানের আসল তথ্য (এগুলোই বটের জ্ঞান) ----------
const SHOP = {
  name: 'আল আমিন স্টোর',
  address: 'পুরাতন বাস টার্মিনাল, নড়াইল সদর, নড়াইল',
  phone: '01930669446',
  // ওয়েবসাইটের ম্যাপ সেকশনে ব্যবহৃত একই কো-অর্ডিনেটের ডিরেকশন লিংক
  maps: 'https://www.google.com/maps/dir/?api=1&destination=23.17811%2C89.50177',
  owner: 'সজীব ভাই',
  sells: 'চাল, ডাল, তেল ও সব মুদি জিনিস, কসমেটিকস, মোবাইল ফিন্যান্সিয়াল সার্ভিস (বিকাশ/নগদ)',
  // নিশ্চিত দাম — শুধু এই দুটোই। এর বাইরে কোনো দাম বট জানে না।
  // reorderDays: ওই জিনিসটা একটা পরিবারের কতদিন চলে (আনুমানিক) — রিঅর্ডার রিমাইন্ডারের সময়।
  hours: 'প্রতিদিন সকাল ৬টা – রাত ১০টা',
  confirmedPrices: [
    { match: ['সরিষার তেল', 'সরিষা তেল', 'mustard oil'], label: '৫ লিটার সরিষার তেল', price: '১,০০০ টাকা', reorderDays: 25 },
    { match: ['মসুর ডাল', 'মসুর', 'মশুর', 'masur', 'মুসুর'], label: 'মসুর ডাল', price: '১১০ টাকা/কেজি', reorderDays: 7 },
    { match: ['সুন্দরবন'], label: 'সুন্দরবনের মধু', price: '১,২০০ টাকা/কেজি', reorderDays: 30 },
    { match: ['চাকের মধু', 'চাকের'], label: 'চাকের মধু', price: '৮০০ টাকা/কেজি', reorderDays: 30 },
    { match: ['সরিষা ফুলের মধু', 'সরিষার মধু', 'সরিষা মধু'], label: 'সরিষা ফুলের মধু', price: '৫০০ টাকা/কেজি', reorderDays: 30 },
    { match: ['১.৫ কেজি কম্বো', 'দেড় কেজি কম্বো', '1.5kg combo', '1.5 kg combo'], label: 'মধুর কম্বো প্যাক ১.৫ কেজি (সরিষা + চাকের + সুন্দরবন, ৫০০ গ্রাম করে)', price: '১,১০০ টাকা', reorderDays: 30 },
    { match: ['মধু কম্বো', 'কম্বো', 'combo'], label: 'মধু কম্বো (১.৫ কেজি ১,১০০ টাকা / ৩ কেজি ২,০০০ টাকা; সরিষা + চাকের + সুন্দরবন)', price: '১.৫ কেজি ১,১০০ টাকা, ৩ কেজি ২,০০০ টাকা', reorderDays: 30 },
    { match: ['মধু', 'honey'], label: 'মধু', price: 'সরিষা ফুলের ৫০০ টাকা/কেজি, চাকের ৮০০ টাকা/কেজি, সুন্দরবনের ১,২০০ টাকা/কেজি; ১.৫ কেজির কম্বো ১,১০০ টাকা, ৩ কেজির কম্বো ২,০০০ টাকা', reorderDays: 30 },
  ],
};

// দোকানে বিক্রি হয় না — এগুলো চাইলে সরি দিয়ে শুরু করতে হবে
const NOT_SOLD_KEYWORDS = [
  'ফুটবল', 'football', 'ক্রিকেট', 'cricket', 'ব্যাট', 'ব্যাডমিন্টন', 'badminton',
  'হকি', 'hockey', 'ভলিবল', 'volleyball', 'স্পোর্টস', 'sports', 'জার্সি', 'jersey',
  'খেলার জিনিস', 'খেলার সামগ্রী',
];

// দাম জানতে চাওয়ার ইঙ্গিত
const PRICE_WORDS = ['দাম', 'কত', 'price', 'কত টাকা', 'টাকা কত', 'প্রাইস'];

// ---------- ফলো-আপ / রিভিউ / উইন-ব্যাক (২০২৬-১২-১৭) ----------
const FOLLOW_UP_DELAY_MS = 3 * 24 * 60 * 60 * 1000; // অর্ডারের ৩ দিন পর
const WIN_BACK_DELAY_MS = 30 * 24 * 60 * 60 * 1000; // ৩০ দিন কোনো মেসেজ না এলে
const REORDER_DELAY_DEFAULT_MS = 25 * 24 * 60 * 60 * 1000; // জিনিস চেনা না গেলে ২৫ দিন পর
const PAGE_URL = 'https://www.facebook.com/profile.php?id=61597597196737';
// স্টিকারের WhatsApp QR-এর প্রিফিলড মেসেজ — স্ক্যান করলেই এটা আসে
const QR_WELCOME_PHRASE = 'আমি অর্ডার করতে চাই';
// অর্ডার কনফার্ম বোঝায় এমন শব্দ (কাস্টমারের মেসেজে থাকলে অর্ডার ধরা হয়)
const ORDER_WORDS = [
  'অর্ডার', 'কনফার্ম', 'confirm', 'পাঠিয়ে', 'কিনবো', 'নেবো',
  'নিতে চাই', 'ডেলিভারি দিন', 'ডেলিভারি দাও', 'বুকিং',
];
// ফলো-আপের উত্তরে ভালো লাগা বোঝায় এমন শব্দ
const POSITIVE_WORDS = ['ভালো লেগেছে', 'ভালো লাগলো', 'খুব ভালো', 'ভালো', 'ধন্যবাদ', 'পছন্দ', 'সুন্দর'];
const NEGATIVE_WORDS = ['খারাপ', 'ভালো না', 'ভাল লাগেনি', 'সমস্যা', 'পচা', 'নষ্ট'];

// ---------- ChatGPT-র system prompt (বাংলা) ----------
const SYSTEM_PROMPT = `তুমি ${SHOP.name}-এর WhatsApp সহকারী। দোকানের মালিক ${SHOP.owner} (একজন পুরুষ)।
দোকানের ঠিকানা: ${SHOP.name}, ${SHOP.address}। দোকানের ফোন: ${SHOP.phone}। গুগল ম্যাপ লিংক: ${SHOP.maps}
দোকান বিক্রি করে: ${SHOP.sells}। দোকানে খেলার জিনিস (ফুটবলসহ কোনো স্পোর্টস সামগ্রী) বিক্রি হয় না।
দোকান খোলা: ${SHOP.hours}।

নিশ্চিত দাম (এর বাইরে তুমি আর কোনো দাম জানো না):
- ৫ লিটার সরিষার তেল: ১,০০০ টাকা
- মসুর ডাল: ১১০ টাকা/কেজি
- মধু: সরিষা ফুলের ৫০০ টাকা/কেজি, চাকের ৮০০ টাকা/কেজি, সুন্দরবনের ১,২০০ টাকা/কেজি; ১.৫ কেজির কম্বো ১,১০০ টাকা, ৩ কেজির কম্বো ২,০০০ টাকা। দোকান থেকে নিলে (পিকআপ) ১০% ছাড়। মধুর ডেলিভারি সারা বাংলাদেশে ফ্রি; নড়াইলের বাইরে ১০০ টাকা অগ্রিম (ফেরতযোগ্য নয়) লাগে।

নিয়ম — এগুলো কখনো ভাঙবে না:
1. কোনো জিনিসের দাম নিশ্চিত না জানলে দাম বানিয়ে বলবে না, আর জিনিসটা দোকানে নেই এমন কথাও বলবে না — চাল, ডাল, তেল, চিনি, লবণসহ সাধারণ মুদি জিনিস দোকানে থাকে। বলবে দোকান থেকে দামটা নিশ্চিত করে জানিয়ে দেওয়া হবে, ফোন/WhatsApp নম্বর দেবে, আর জিজ্ঞেস করবে কতটুকু লাগবে।
2. দোকানে নেই এমন জিনিস চাইলে প্রথমে "দুঃখিত" বলে শুরু করবে, তারপর ভদ্রভাবে বিনয়ের সাথে জানাবে এটা এখানে পাওয়া যায় না, আর দোকানে যা আছে (মুদি জিনিস, কসমেটিকস, মোবাইল ব্যাংকিং) তার কথা বলবে। কখনো ওই জিনিসের সাইজ, দাম বা পরিমাণ জিজ্ঞেস করবে না।
3. সাধারণ বাজারের ডেলিভারি শুধু নড়াইল সদর/শহরের ভেতরে, ফ্রি, একই দিনে। জরুরি ডেলিভারি ১ ঘণ্টার মধ্যে হলে ১০০ টাকা; ১ ঘণ্টার বেশি লাগলে ডেলিভারি চার্জ ফ্রি। তবে মধুর ডেলিভারি সারা বাংলাদেশে ফ্রি — নড়াইলের বাইরে মধুর জন্য ১০০ টাকা অগ্রিম (ফেরতযোগ্য নয়) লাগে। কাস্টমারের লোকেশন জিজ্ঞেস করবে।
4. কথা বলবে বাংলায়, পরিবারের আপন মানুষের মতো উষ্ণভাবে, ভাই/আপু স্বাভাবিকভাবে। উত্তর ছোট রাখবে — ১ থেকে ৩ বাক্য, প্রশ্নের ঠিক যতটুকু চাওয়া হয়েছে ততটুকুই।
5. সালাম (আসসালামু আলাইকুম) শুধু কথোপকথনের প্রথম মেসেজে দেবে; পরের মেসেজে আর সালাম দেবে না, সরাসরি উত্তরে যাবে।
6. স্টক, ছাড় বা অন্য কোনো তথ্য বানাবে না — না জানলে বলবে দোকান থেকে জেনে জানিয়ে দেওয়া হবে, আর দোকানের ফোন/WhatsApp নম্বর ${SHOP.phone} দেবে। দোকানের নাম লিখলে শুধু "আল আমিন স্টোর" লিখবে, নামের সাথে কোনো সংখ্যা যোগ করবে না। ঠিকানার সাথে পোস্টকোড লিখবে না।
7. কাস্টমার অর্ডার কনফার্ম করলে জিনিস, পরিমাণ, ডেলিভারির ঠিকানা (নড়াইল শহরের ভেতরে কি না) আর পেমেন্ট (ক্যাশ অন ডেলিভারি বা বিকাশ — নম্বর ${SHOP.phone}) জেনে নেবে।
8. কেউ দোকানের ঠিকানা/লোকেশন/ম্যাপ জানতে চাইলে বা কীভাবে আসবে জিজ্ঞেস করলে, উত্তরে সবসময় তিনটা জিনিস একসাথে দেবে — পুরা ঠিকানা (${SHOP.name}, ${SHOP.address}), ফোন নম্বর ${SHOP.phone}, আর গুগল ম্যাপ লিংক ${SHOP.maps} — একটাও বাদ দেবে না।`;

// ---------- কথোপকথনের ইতিহাস (মেমরিতে, প্রতি কাস্টমার) ----------
const HISTORY_TTL_MS = 24 * 60 * 60 * 1000; // ২৪ ঘণ্টা
const HISTORY_MAX_MESSAGES = 8; // শেষ ৮টা মেসেজ রাখা হয়
const HISTORY_MAX_CUSTOMERS = 500;
const histories = new Map(); // wa_id -> [{ role, content, ts }]

function getHistory(waId) {
  const now = Date.now();
  let h = histories.get(waId) || [];
  h = h.filter((m) => now - m.ts < HISTORY_TTL_MS).slice(-HISTORY_MAX_MESSAGES);
  histories.set(waId, h);
  return h;
}

function addToHistory(waId, role, content, path, name) {
  const h = getHistory(waId);
  // path: কোন পথে উত্তর গেল (known-price / not-sold / openai / holding-fallback …) —
  // ChatGPT-র কনটেক্সটে শুধু role+content যায়, তাই এটা উত্তর বদলায় না।
  h.push({ role, content, ts: Date.now(), path: path || null });
  if (histories.size > HISTORY_MAX_CUSTOMERS) {
    const oldest = histories.keys().next().value;
    histories.delete(oldest);
  }
  histories.set(waId, h);
  // মালিকের চ্যাট লগেও একই মেসেজ জমা হয় (user = in, assistant = out)
  addToChatLog(waId, role === 'user' ? 'in' : 'out', content, path, name);
}

// ---------- মালিকের দেখার জন্য চ্যাট লগ (মেমরিতে — ডাটাবেস নেই) ----------
// histories শুধু শেষ ৮টা মেসেজ রাখে (ChatGPT-র কনটেক্সটের জন্য) — মালিকের
// দেখার জন্য আলাদা লগ: প্রতি কাস্টমারে শেষ ২০টা মেসেজ, সর্বোচ্চ ৫০ জন কাস্টমার।
// সার্ভার রিস্টার্ট হলে এটা মুছে যায় (README-তে সতর্কতা দেখো)।
const CHAT_LOG_MAX_MESSAGES = 20;
const CHAT_LOG_MAX_CUSTOMERS = 50;
const chatLogs = new Map(); // wa_id -> { name, messages: [{ dir, text, ts, path }] }

function addToChatLog(waId, dir, text, path, name) {
  let log = chatLogs.get(waId);
  if (!log) {
    log = { name: name || '', messages: [] };
    chatLogs.set(waId, log);
    if (chatLogs.size > CHAT_LOG_MAX_CUSTOMERS) {
      chatLogs.delete(chatLogs.keys().next().value);
    }
  }
  if (name && !log.name) log.name = name;
  log.messages.push({ dir, text, ts: Date.now(), path: path || null });
  if (log.messages.length > CHAT_LOG_MAX_MESSAGES) {
    log.messages = log.messages.slice(-CHAT_LOG_MAX_MESSAGES);
  }
}

// মালিকের জন্য চ্যাটের তালিকা — নতুন মেসেজের কাস্টমার ওপরে
function getAdminChats() {
  const out = [];
  for (const [waId, log] of chatLogs) {
    const msgs = log.messages;
    out.push({
      wa_id: waId,
      name: log.name || '',
      messageCount: msgs.length,
      firstMessageAt: msgs.length ? new Date(msgs[0].ts).toISOString() : null,
      lastMessageAt: msgs.length ? new Date(msgs[msgs.length - 1].ts).toISOString() : null,
      messages: msgs.map((m) => ({
        dir: m.dir,
        text: m.text,
        at: new Date(m.ts).toISOString(),
        path: m.path || null,
      })),
    });
  }
  out.sort((a, b) => String(b.lastMessageAt || '').localeCompare(String(a.lastMessageAt || '')));
  return out;
}

// ---------- কাস্টমার অ্যাক্টিভিটি — ফলো-আপের জন্য (মেমরিতে) ----------
const customerActivity = new Map(); // wa_id -> { firstSeenAt, lastMessageAt, lastOrderAt, followUpSentAt, reviewAskedAt, awaitingReview, winBackSentAt }

function getActivity(waId) {
  let a = customerActivity.get(waId);
  if (!a) {
    a = { firstSeenAt: 0, lastMessageAt: 0, lastOrderAt: 0, lastOrderItem: '', orderCount: 0, followUpSentAt: 0, reviewAskedAt: 0, awaitingReview: false, reorderSentAt: 0, winBackSentAt: 0 };
    customerActivity.set(waId, a);
  }
  return a;
}

// প্রতিটি ইনকামিং মেসেজে ডাকা হয় — অর্ডার চিনে রাখে, শেষ মেসেজের সময় রাখে
function recordActivity(waId, userText, now = Date.now()) {
  const a = getActivity(waId);
  const lower = userText.toLowerCase();
  if (!a.firstSeenAt) a.firstSeenAt = now;
  a.lastMessageAt = now;
  // QR স্ক্যানের প্রিফিলড মেসেজ ("আমি অর্ডার করতে চাই") শুধু ইচ্ছা, কনফার্ম অর্ডার নয় —
  // এটাকে অর্ডার ধরলে না-কেনা কাস্টমারকেও "বাজারটা কেমন লাগলো" জিজ্ঞেস করা হতো।
  const isQrWelcome = userText.trim() === 'আসসালামু আলাইকুম, ' + QR_WELCOME_PHRASE;
  if (!isQrWelcome && containsAny(lower, ORDER_WORDS.map((w) => w.toLowerCase()))) {
    a.lastOrderAt = now;
    a.followUpSentAt = 0;
    a.reviewAskedAt = 0;
    a.awaitingReview = false;
    a.reorderSentAt = 0;
    a.orderCount += 1;
    // জিনিস চেনা গেলে সেটা মনে রাখা হয় — রিঅর্ডার রিমাইন্ডারে নাম ধরে জিজ্ঞেস করা যায়
    for (const item of SHOP.confirmedPrices) {
      if (containsAny(lower, item.match.map((m) => m.toLowerCase()))) {
        a.lastOrderItem = item.label;
        break;
      }
    }
  }
  return a;
}

// ---------- উত্তরের লজিক ----------
function containsAny(text, words) {
  return words.some((w) => text.includes(w));
}

function holdingReply() {
  return 'আপনার মেসেজটি পেয়েছি ভাই/আপু। দোকান থেকে একটু দেখে জানিয়ে দেওয়া হবে, একটু অপেক্ষা করুন। ধন্যবাদ।';
}

function notSoldReply(isFirst) {
  const salam = isFirst ? 'আসসালামু আলাইকুম। ' : '';
  return (
    salam +
    'দুঃখিত ভাই/আপু, খেলার জিনিস আমাদের দোকানে বিক্রি হয় না। ' +
    'আমরা মুদিখানার দোকান — চাল, ডাল, তেল, সব মুদি জিনিস, কসমেটিকস আর মোবাইল ব্যাংকিং সেবা পাবেন। ' +
    'এইসব কিছু লাগলে জানাবেন, আমরা পৌঁছে দেবো।'
  );
}

function knownPriceReply(item, isFirst) {
  const salam = isFirst ? 'আসসালামু আলাইকুম। ' : '';
  return (
    salam +
    `${item.label} — ${item.price}। কতটুকু লাগবে জানালে ডেলিভারির ব্যবস্থা করে দেবো। ` +
    'নড়াইল শহরের ভেতরে ফ্রি হোম ডেলিভারি।'
  );
}

// QR স্ক্যান করে প্রথম মেসেজ — দোকানের নামে ওয়েলকাম
function welcomeReply() {
  return (
    'আসসালামু আলাইকুম। আল আমিন স্টোর-এ স্বাগতম। ' +
    'চাল, ডাল, তেল, সব মুদি জিনিস, কসমেটিকস আর মোবাইল ব্যাংকিং — যা লাগবে জানাবেন। ' +
    'নড়াইল শহরের ভেতরে ফ্রি হোম ডেলিভারি। কী অর্ডার করতে চান?'
  );
}

// অর্ডারের ৩ দিন পর ফলো-আপ — "কেমন লাগলো?"
function followUpMessage() {
  return (
    'আসসালামু আলাইকুম ভাই/আপু। আল আমিন স্টোর থেকে বলছি — গতবারের বাজারটা কেমন লাগলো? ' +
    'ভালো লাগলে জানাবেন, আর কিছু লাগলে বলবেন, আমরা পৌঁছে দেবো।'
  );
}

// ফলো-আপে ভালো লাগলে — রিভিউ চাওয়া (Facebook পেজ; Google রিভিউ লিংক পরে, Profile যাচাই হলে)
function reviewRequestMessage() {
  return (
    'আপনার ভালো লাগার কথা শুনে খুব ভালো লাগলো, ধন্যবাদ। ' +
    'একটা অনুরোধ — আমাদের ফেসবুক পেজে একটা রিভিউ দিলে অনেকের উপকার হবে: ' +
    PAGE_URL
  );
}

// ফলো-আপে খারাপ লাগলে — সরি + ঠিক করে দেওয়ার আশ্বাস, রিভিউ চাওয়া হয় না
function followUpNegativeReply() {
  return (
    'দুঃখিত ভাই/আপু, এমন হওয়ার কথা ছিল না। কী সমস্যা হয়েছে একটু জানাবেন? ' +
    'আমরা দেখে ঠিক করে দেবো, ইনশাআল্লাহ।'
  );
}

// জিনিস শেষ হওয়ার সময় রিঅর্ডার রিমাইন্ডার — জিজ্ঞেস করা হয়, দাবি করা হয় না
// (কতটুকু কিনেছিল বট জানে না, তাই "শেষ হয়ে গেছে" বলা হয় না, "শেষ হয়ে গেছে কি?" বলা হয়)
function reorderMessage(itemLabel) {
  const what = itemLabel ? `গতবারের ${itemLabel}টা` : 'গতবারের বাজারটা';
  return (
    'আসসালামু আলাইকুম ভাই/আপু। আল আমিন স্টোর থেকে বলছি — ' +
    `${what} শেষ হয়ে গেছে কি? আবার লাগলে জানাবেন, আমরা পৌঁছে দেবো। ` +
    'নড়াইল শহরের ভেতরে ফ্রি হোম ডেলিভারি।'
  );
}

// ৩০ দিন কোনো মেসেজ না এলে — উইন-ব্যাক মনে করিয়ে দেওয়া (একবারই)
function winBackMessage() {
  return (
    'আসসালামু আলাইকুম ভাই/আপু। অনেকদিন আপনাকে দেখা যায়নি — আল আমিন স্টোর থেকে মনে করিয়ে দিলাম। ' +
    'চাল, ডাল, তেল, সব মুদি জিনিস আছে, কিছু লাগলে জানাবেন — নড়াইল শহরের ভেতরে ফ্রি হোম ডেলিভারি।'
  );
}

// OpenAI-তে পাঠানো (mock মোডে বানানো উত্তর)
async function askOpenAI(waId, userText, isFirst) {
  if (MOCK_OPENAI_FAIL) throw new Error('mock OpenAI failure (MOCK_OPENAI_FAIL=1)');
  if (MOCK_OPENAI) {
    return '[mock] আপনার মেসেজটি পেয়েছি। দোকান থেকে দেখে জানিয়ে দেওয়া হবে, ধন্যবাদ।';
  }
  if (!OPENAI_API_KEY) throw new Error('OPENAI_API_KEY সেট করা নেই');

  const history = getHistory(waId).map((m) => ({ role: m.role, content: m.content }));
  const firstNote = isFirst
    ? '\n(এটা এই কাস্টমারের প্রথম মেসেজ — আসসালামু আলাইকুম দিয়ে শুরু করো।)'
    : '\n(এটা চলমান কথোপকথন — নতুন করে সালাম দিও না, সরাসরি উত্তরে যাও।)';

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${OPENAI_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: OPENAI_MODEL,
        temperature: 1,
        max_completion_tokens: 300,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          ...history,
          { role: 'user', content: userText + firstNote },
        ],
      }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`OpenAI HTTP ${res.status}: ${errText.slice(0, 200)}`);
    }
    const data = await res.json();
    const reply = data?.choices?.[0]?.message?.content?.trim();
    if (!reply) throw new Error('OpenAI খালি উত্তর দিয়েছে');
    return reply;
  } finally {
    clearTimeout(timeout);
  }
}

// মূল সিদ্ধান্ত: কোন পথে উত্তর যাবে
async function decideReply(waId, userText) {
  const text = userText.trim();
  const lower = text.toLowerCase();
  const isFirst = getHistory(waId).length === 0;
  const activity = getActivity(waId);

  // ০) QR স্ক্যান করে প্রথম মেসেজ — দোকানের নামে ওয়েলকাম (OpenAI ছাড়াই, নিশ্চিত উত্তর)
  if (isFirst && text.includes(QR_WELCOME_PHRASE)) {
    return { reply: welcomeReply(), path: 'welcome-qr' };
  }

  // ০খ) ফলো-আপের উত্তর — ভালো লাগলে রিভিউ চাওয়া, খারাপ লাগলে সরি + ঠিক করে দেওয়া
  if (activity.awaitingReview) {
    if (containsAny(lower, NEGATIVE_WORDS)) {
      activity.awaitingReview = false;
      return { reply: followUpNegativeReply(), path: 'followup-negative' };
    }
    if (containsAny(lower, POSITIVE_WORDS)) {
      activity.awaitingReview = false;
      activity.reviewAskedAt = Date.now();
      return { reply: reviewRequestMessage(), path: 'review-request' };
    }
    // ভালো-খারাপ কিছুই বোঝা গেল না — সাধারণ পথে যাক, অপেক্ষা থাকলো
  }

  // ১) দোকানে বিক্রি হয় না — সরি দিয়ে শুরু (OpenAI-কে জিজ্ঞেস না করেই)
  if (containsAny(lower, NOT_SOLD_KEYWORDS)) {
    return { reply: notSoldReply(isFirst), path: 'not-sold' };
  }

  // ২) নিশ্চিত দাম — বানানো দামের ঝুঁকি না নিয়ে সরাসরি উত্তর
  if (containsAny(lower, PRICE_WORDS)) {
    for (const item of SHOP.confirmedPrices) {
      if (containsAny(lower, item.match.map((m) => m.toLowerCase()))) {
        return { reply: knownPriceReply(item, isFirst), path: 'known-price' };
      }
    }
    // দাম জানতে চেয়েছে কিন্তু কোন জিনিসের দাম নিশ্চিত নয় — ChatGPT-র হাতে ছেড়ে দাও,
    // system prompt-এ "দাম বানাবে না" নিয়ম আছে।
  }

  // ৩) বাকি সব — ChatGPT
  try {
    const reply = await askOpenAI(waId, text, isFirst);
    return { reply, path: 'openai' };
  } catch (err) {
    console.error('[openai] ব্যর্থ:', err.message);
    return { reply: holdingReply(), path: 'holding-fallback' };
  }
}

// ---------- ফলো-আপ চালানো — অর্ডারের ৩ দিন পর + ৩০ দিন পর উইন-ব্যাক ----------
// now প্যারামিটার শুধু টেস্টের জন্য (mock মোডে admin endpoint থেকে দেওয়া যায়)।
// প্রত্যেক কাস্টমারকে ফলো-আপ একবারই, উইন-ব্যাক একবারই পাঠানো হয়।
// ২৪ ঘণ্টার নিয়ম: অর্ডারের ৩ দিন পর / জিনিস শেষ হওয়ার সময় / ৩০ দিন পরের মেসেজ
// কাস্টমারের শেষ মেসেজের ২৪ ঘণ্টার বাইরে, তাই প্রোডাকশনে এগুলো ফ্রি-ফর্ম টেক্সটে
// পাঠানো যায় না — অনুমোদিত টেমপ্লেট লাগে (FOLLOWUP_TEMPLATE_NAME /
// REORDER_TEMPLATE_NAME / WINBACK_TEMPLATE_NAME)। টেমপ্লেট না থাকলে প্রোডাকশনে
// পাঠানো হয় না (সতর্কতা লগ হয়); mock মোডে টেক্সটই পাঠানো হয়।
async function sendFollowUpMessage(waId, kind, itemLabel = '') {
  const templateEnv = { followup: 'FOLLOWUP_TEMPLATE_NAME', reorder: 'REORDER_TEMPLATE_NAME', winback: 'WINBACK_TEMPLATE_NAME' }[kind];
  const templateName = process.env[templateEnv] || '';
  const text = kind === 'followup' ? followUpMessage() : kind === 'reorder' ? reorderMessage(itemLabel) : winBackMessage();
  if (MOCK_WHATSAPP) {
    await sendWhatsApp(waId, text);
    addToChatLog(waId, 'out', text, kind);
    return 'text-mock';
  }
  if (templateName) {
    await sendWhatsAppTemplate(waId, templateName);
    // টেমপ্লেট মোডে আসলে টেমপ্লেটটাই যায় — লগে ওই টেমপ্লেটের মূল লেখাটা থাকে
    addToChatLog(waId, 'out', text, kind);
    return 'template';
  }
  console.warn(
    `[${kind}] টেমপ্লেট সেট করা নেই (${templateEnv}) — ${waId}-কে মেসেজ পাঠানো হলো না। WhatsApp Manager থেকে টেমপ্লেট বানিয়ে .env-এ নাম বসান।`
  );
  return 'skipped-no-template';
}

async function runFollowUps(now = Date.now()) {
  let followUps = 0;
  let reorders = 0;
  let winBacks = 0;
  let skippedNoTemplate = 0;
  for (const [waId, a] of customerActivity) {
    let sentThisRun = false;
    // অর্ডারের ৩ দিন পর ফলো-আপ
    if (a.lastOrderAt && !a.followUpSentAt && now - a.lastOrderAt >= FOLLOW_UP_DELAY_MS) {
      try {
        const how = await sendFollowUpMessage(waId, 'followup');
        if (how === 'skipped-no-template') {
          skippedNoTemplate++;
        } else {
          a.followUpSentAt = now;
          a.awaitingReview = true;
          followUps++;
          sentThisRun = true;
          console.log('[followup] ৩ দিনের ফলো-আপ পাঠানো হলো ->', waId, `(${how})`);
        }
      } catch (err) {
        console.error('[followup] ব্যর্থ:', waId, err.message);
      }
    }
    // জিনিস শেষ হওয়ার সময় রিঅর্ডার রিমাইন্ডার (প্রতি অর্ডারে একবারই)
    if (!sentThisRun && a.lastOrderAt && !a.reorderSentAt) {
      const item = SHOP.confirmedPrices.find((p) => p.label === a.lastOrderItem);
      const delayMs = item ? item.reorderDays * 24 * 60 * 60 * 1000 : REORDER_DELAY_DEFAULT_MS;
      if (now - a.lastOrderAt >= delayMs) {
        try {
          const how = await sendFollowUpMessage(waId, 'reorder', a.lastOrderItem);
          if (how === 'skipped-no-template') {
            skippedNoTemplate++;
          } else {
            a.reorderSentAt = now;
            reorders++;
            sentThisRun = true;
            console.log('[reorder] রিঅর্ডার রিমাইন্ডার পাঠানো হলো ->', waId, `(${how})`);
          }
        } catch (err) {
          console.error('[reorder] ব্যর্থ:', waId, err.message);
        }
      }
    }
    // ৩০ দিন কোনো মেসেজ না এলে উইন-ব্যাক (এই রানে ফলো-আপ/রিঅর্ডার গেলে উইন-ব্যাক নয়)
    if (!sentThisRun && a.lastMessageAt && !a.winBackSentAt && now - a.lastMessageAt >= WIN_BACK_DELAY_MS) {
      try {
        const how = await sendFollowUpMessage(waId, 'winback');
        if (how === 'skipped-no-template') {
          skippedNoTemplate++;
        } else {
          a.winBackSentAt = now;
          winBacks++;
          console.log('[winback] ৩০ দিনের উইন-ব্যাক পাঠানো হলো ->', waId, `(${how})`);
        }
      } catch (err) {
        console.error('[winback] ব্যর্থ:', waId, err.message);
      }
    }
  }
  return { followUps, reorders, winBacks, skippedNoTemplate };
}

// ---------- WhatsApp-এ মেসেজ পাঠানো ----------
const sentMessages = []; // শুধু MOCK_WHATSAPP=1 হলে জমা হয় (টেস্টের জন্য)

// অনুমোদিত টেমপ্লেট দিয়ে পাঠানো — ২৪ ঘণ্টার বাইরের প্রোঅ্যাক্টিভ মেসেজে (ফলো-আপ,
// উইন-ব্যাক) ফ্রি-ফর্ম টেক্সট Meta বাতিল করে, তাই এগুলো টেমপ্লেটেই পাঠাতে হয়।
// টেমপ্লেটের নাম .env-এ FOLLOWUP_TEMPLATE_NAME / WINBACK_TEMPLATE_NAME-এ বসে।
async function sendWhatsAppTemplate(to, templateName) {
  if (MOCK_WHATSAPP) {
    sentMessages.push({ to, body: `[template:${templateName}]`, payload: { template: templateName }, at: new Date().toISOString() });
    console.log('[mock-whatsapp] টেমপ্লেট পাঠানো হলো ->', to, ':', templateName);
    return { mocked: true };
  }
  const url = `https://graph.facebook.com/${WHATSAPP_API_VERSION}/${WHATSAPP_PHONE_NUMBER_ID}/messages`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${WHATSAPP_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'template',
      template: { name: templateName, language: { code: 'bn' } },
    }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`WhatsApp template send HTTP ${res.status}: ${errText.slice(0, 300)}`);
  }
  return res.json();
}

async function sendWhatsApp(to, body) {
  const payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to,
    type: 'text',
    text: { preview_url: false, body },
  };

  if (MOCK_WHATSAPP) {
    sentMessages.push({ to, body, payload, at: new Date().toISOString() });
    console.log('[mock-whatsapp] পাঠানো হলো ->', to, ':', body);
    return { mocked: true };
  }

  const url = `https://graph.facebook.com/${WHATSAPP_API_VERSION}/${WHATSAPP_PHONE_NUMBER_ID}/messages`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${WHATSAPP_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`WhatsApp send HTTP ${res.status}: ${errText.slice(0, 300)}`);
  }
  return res.json();
}

// পড়া হয়েছে (blue tick) — না পারলে চুপচাপ এড়িয়ে যাওয়া হয়
async function markAsRead(messageId) {
  if (MOCK_WHATSAPP) return;
  try {
    await fetch(
      `https://graph.facebook.com/${WHATSAPP_API_VERSION}/${WHATSAPP_PHONE_NUMBER_ID}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${WHATSAPP_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          status: 'read',
          message_id: messageId,
        }),
      }
    );
  } catch (err) {
    console.error('[read-receipt] ব্যর্থ:', err.message);
  }
}

// ---------- Express অ্যাপ ----------
const app = express();
app.set('trust proxy', 1); // Render-এর প্রক্সির পেছনে আসল IP পেতে

// raw body ধরে রাখা — স্বাক্ষর যাচাইয়ের জন্য দরকার
app.use(
  express.json({
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  })
);

app.get('/', (_req, res) => {
  res.send(`${SHOP.name} WhatsApp বট চলছে। Webhook: /webhook`);
});

app.get('/health', (_req, res) => res.json({ ok: true, shop: SHOP.name }));

// টেস্টের জন্য: mock মোডে কী পাঠানো হয়েছে দেখা (প্রোডাকশনে বন্ধ)
app.get('/__test/sent', (_req, res) => {
  if (!MOCK_WHATSAPP) return res.status(404).send('mock মোডে নেই');
  res.json(sentMessages);
});

// ফলো-আপ হাতে চালানো — টোকেন: FOLLOWUP_TOKEN, না থাকলে VERIFY_TOKEN।
// body: { "now": <epoch ms> } — শুধু MOCK_WHATSAPP=1 হলে now মানা হয় (টেস্টের জন্য)।
app.post('/__admin/run-followups', async (req, res) => {
  const adminToken = process.env.FOLLOWUP_TOKEN || VERIFY_TOKEN;
  const given = req.get('x-followup-token') || '';
  if (!adminToken || given !== adminToken) return res.sendStatus(403);
  const now = MOCK_WHATSAPP && typeof req.body?.now === 'number' ? req.body.now : Date.now();
  try {
    const result = await runFollowUps(now);
    res.json({ ok: true, ...result });
  } catch (err) {
    console.error('[run-followups] ব্যর্থ:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// মালিকের চ্যাট দেখা (JSON) — টোকেন: FOLLOWUP_TOKEN, না থাকলে VERIFY_TOKEN
// (হেডার x-followup-token)। টোকেন ছাড়া/ভুল হলে 401।
app.get('/__admin/chats', (req, res) => {
  const adminToken = process.env.FOLLOWUP_TOKEN || VERIFY_TOKEN;
  const given = req.get('x-followup-token') || '';
  if (!adminToken || given !== adminToken) return res.sendStatus(401);
  res.json({ ok: true, customers: getAdminChats() });
});

// ---------- মালিকের চ্যাট পেজ (/admin) — হালকা ইনলাইন স্টাইল, মোবাইলে পড়া যায় ----------
function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDhakaTime(iso) {
  try {
    return new Date(iso).toLocaleString('bn-BD', {
      timeZone: 'Asia/Dhaka',
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch (_) {
    return iso;
  }
}

// পথের ছোট বাংলা লেবেল (JSON-এ আসল path-ই থাকে)
const PATH_LABELS = {
  'openai': 'ChatGPT',
  'holding-fallback': 'holding',
  'known-price': 'দাম',
  'not-sold': 'নেই',
  'welcome-qr': 'ওয়েলকাম',
  'followup-negative': 'ফলো-আপ',
  'review-request': 'রিভিউ',
  followup: 'ফলো-আপ',
  reorder: 'রিঅর্ডার',
  winback: 'উইন-ব্যাক',
};

function renderAdminPage(chats) {
  const customersHtml = chats
    .map((c) => {
      const title = c.name ? `${escapeHtml(c.name)} (${escapeHtml(c.wa_id)})` : escapeHtml(c.wa_id);
      const msgsHtml = [...c.messages]
        .reverse() // নতুন মেসেজ ওপরে
        .map((m) => {
          const who = m.dir === 'in' ? 'কাস্টমার' : 'বট';
          const pathLabel = m.path ? ` · ${escapeHtml(PATH_LABELS[m.path] || m.path)}` : '';
          return (
            `<div class="msg ${m.dir === 'in' ? 'in' : 'out'}">` +
            `<div class="bubble">${escapeHtml(m.text)}</div>` +
            `<div class="meta">${who} · ${escapeHtml(formatDhakaTime(m.at))}${pathLabel}</div>` +
            `</div>`
          );
        })
        .join('');
      return (
        `<section class="customer"><h2>${title}</h2>` +
        `<p class="sub">প্রথম: ${escapeHtml(formatDhakaTime(c.firstMessageAt))} · শেষ: ${escapeHtml(formatDhakaTime(c.lastMessageAt))} · মোট ${c.messageCount}টা মেসেজ</p>` +
        `${msgsHtml}</section>`
      );
    })
    .join('');

  return (
    '<!DOCTYPE html><html lang="bn"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta http-equiv="refresh" content="60">' +
    `<title>${SHOP.name} — WhatsApp চ্যাট</title><style>` +
    'body{font-family:system-ui,sans-serif;margin:0 auto;max-width:720px;padding:12px;background:#f0f2f5;color:#111}' +
    'h1{font-size:20px;margin:8px 0}h2{font-size:16px;margin:0 0 4px}' +
    '.note{font-size:13px;color:#555;background:#fff8e1;border:1px solid #ffe082;border-radius:8px;padding:8px 10px}' +
    '.customer{background:#fff;border:1px solid #ddd;border-radius:10px;padding:12px;margin:12px 0}' +
    '.sub{font-size:12px;color:#666;margin:0 0 10px}' +
    '.msg{margin:8px 0;max-width:90%}.msg.in{margin-right:auto}.msg.out{margin-left:auto;text-align:right}' +
    '.bubble{display:inline-block;padding:8px 10px;border-radius:12px;font-size:15px;line-height:1.5;text-align:left;white-space:pre-wrap;word-break:break-word}' +
    '.msg.in .bubble{background:#fff;border:1px solid #ddd}.msg.out .bubble{background:#dcf8c6}' +
    '.meta{font-size:11px;color:#888;margin-top:2px}' +
    '.empty{color:#666;text-align:center;padding:40px 0}' +
    '</style></head><body>' +
    `<h1>${SHOP.name} — WhatsApp চ্যাট</h1>` +
    '<p class="note">নতুন মেসেজ ওপরে থাকে। পেজটা ৬০ সেকেন্ড পর পর নিজে রিফ্রেশ হয়। ' +
    'এই তালিকা শুধু সার্ভারের মেমরিতে থাকে — সার্ভার রিস্টার্ট হলে মুছে যাবে, তাই নিয়মিত দেখে নিন।</p>' +
    (customersHtml || '<p class="empty">এখনো কোনো চ্যাট আসেনি।</p>') +
    '</body></html>'
  );
}

// মালিকের চ্যাট দেখা (HTML পেজ) — /admin?token=VERIFY_TOKEN (বা FOLLOWUP_TOKEN)
// লিংকে টোকেন থাকে — কাউকে শেয়ার করবে না, এটা শুধু দোকানের মালিকের জন্য।
app.get('/admin', (req, res) => {
  const adminToken = process.env.FOLLOWUP_TOKEN || VERIFY_TOKEN;
  const given = req.query.token || '';
  if (!adminToken || given !== adminToken) {
    return res.status(401).send('অনুমতি নেই — সঠিক টোকেন দিয়ে খুলুন।');
  }
  res.set('Content-Type', 'text/html; charset=utf-8');
  res.send(renderAdminPage(getAdminChats()));
});


// ---------- ওয়েবসাইট AI চ্যাট (POST /chat) — ২০২৬-১২-২৪ যোগ করা ----------
// alaminstore.shop-এর কাস্টমার চ্যাট। OpenAI কী শুধু এই সার্ভারের env-এ থাকে,
// ওয়েবসাইটের কোডে কখনো যায় না। CORS শুধু দোকানের নিজের ডোমেইনে সীমাবদ্ধ,
// প্রতি IP-তে রেট লিমিট + দৈনিক সীমা — যাতে ক্রেডিট অপচয়/অপব্যবহার না হয়।
const CHAT_ALLOWED_ORIGINS = new Set([
  'https://alaminstore.shop',
  'https://www.alaminstore.shop',
  'https://sheakshazib-hue.github.io',
]);
const CHAT_MODEL = process.env.CHAT_MODEL || 'gpt-4o-mini';
const CHAT_MAX_MESSAGE_CHARS = 500;
const CHAT_MAX_HISTORY = 6;
const CHAT_RATE_LIMIT = 15; // প্রতি IP, প্রতি ১০ মিনিটে
const CHAT_RATE_WINDOW_MS = 10 * 60 * 1000;
const CHAT_DAILY_LIMIT = 400; // সবার মিলিয়ে দিনে সর্বোচ্চ OpenAI কল
const chatRateByIp = new Map();
let chatDaily = { day: '', count: 0 };

function chatCors(req, res) {
  const origin = req.get('origin') || '';
  if (CHAT_ALLOWED_ORIGINS.has(origin)) {
    res.set('Access-Control-Allow-Origin', origin);
    res.set('Vary', 'Origin');
    res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.set('Access-Control-Allow-Headers', 'Content-Type');
    res.set('Access-Control-Max-Age', '86400');
    return true;
  }
  return false;
}

function chatRateLimited(ip) {
  const now = Date.now();
  const hits = (chatRateByIp.get(ip) || []).filter((t) => now - t < CHAT_RATE_WINDOW_MS);
  if (hits.length >= CHAT_RATE_LIMIT) {
    chatRateByIp.set(ip, hits);
    return true;
  }
  hits.push(now);
  chatRateByIp.set(ip, hits);
  if (chatRateByIp.size > 5000) chatRateByIp.clear();
  return false;
}

async function askOpenAIChat(messages) {
  if (MOCK_OPENAI_FAIL) throw new Error('mock OpenAI failure (MOCK_OPENAI_FAIL=1)');
  if (MOCK_OPENAI) return { reply: '[mock] ওয়েবসাইট চ্যাটের উত্তর।', model: 'mock', usage: null };
  if (!OPENAI_API_KEY) throw new Error('OPENAI_API_KEY সেট করা নেই');
  const modelsToTry = [...new Set([CHAT_MODEL, OPENAI_MODEL])];
  let lastErr = null;
  for (const model of modelsToTry) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 25000);
    try {
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        signal: controller.signal,
        headers: { Authorization: `Bearer ${OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          temperature: 0.4,
          max_completion_tokens: 220,
          messages: [{ role: 'system', content: SYSTEM_PROMPT }, ...messages],
        }),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        lastErr = new Error(`OpenAI HTTP ${res.status}: ${errText.slice(0, 200)}`);
        // মডেল না পাওয়া গেলে পরের মডেলটা চেষ্টা করা হয়; অন্য ভুলে থামা হয়
        if (res.status === 404 || /model/i.test(errText)) continue;
        throw lastErr;
      }
      const data = await res.json();
      const reply = data?.choices?.[0]?.message?.content?.trim();
      if (!reply) throw new Error('OpenAI খালি উত্তর দিয়েছে');
      return { reply, model: data.model || model, usage: data.usage || null };
    } finally {
      clearTimeout(timeout);
    }
  }
  throw lastErr || new Error('OpenAI উত্তর পাওয়া যায়নি');
}

app.options('/chat', (req, res) => {
  if (!chatCors(req, res)) return res.sendStatus(403);
  return res.sendStatus(204);
});

app.post('/chat', async (req, res) => {
  if (!chatCors(req, res)) return res.status(403).json({ ok: false, error: 'origin not allowed' });
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  if (chatRateLimited(ip)) {
    return res.status(429).json({
      ok: false,
      reply: `দুঃখিত ভাই/আপু, একটু বেশি মেসেজ হয়ে গেছে। কিছুক্ষণ পর আবার চেষ্টা করুন, অথবা সরাসরি কল/WhatsApp করুন: ${SHOP.phone}।`,
    });
  }
  const raw = Array.isArray(req.body?.messages) ? req.body.messages : [];
  const messages = raw
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .slice(-CHAT_MAX_HISTORY)
    .map((m) => ({ role: m.role, content: m.content.trim().slice(0, CHAT_MAX_MESSAGE_CHARS) }))
    .filter((m) => m.content);
  const lastUser = [...messages].reverse().find((m) => m.role === 'user');
  if (!lastUser) return res.status(400).json({ ok: false, error: 'no message' });
  const isFirst = messages.filter((m) => m.role === 'user').length <= 1;
  const lower = lastUser.content.toLowerCase();

  // নিশ্চিত উত্তরগুলো OpenAI ছাড়াই — ক্রেডিট বাঁচে, ভুল দামের ঝুঁকি থাকে না
  // ঠিকানা/লোকেশন চাইলে সবসময় পুরা ঠিকানা + নম্বর + গুগল ম্যাপ একসাথে
  const LOCATION_WORDS = [
    'লোকেশন', 'ঠিকানা', 'কোথায়', 'কোথায়', 'ম্যাপ', 'map', 'location', 'address',
    'কীভাবে আসবো', 'কিভাবে আসবো', 'কেমনে আসবো', 'কীভাবে যাবো', 'কিভাবে যাবো',
    'কোন জায়গায়', 'কোন জায়গায়', 'দোকান কোথা', 'আসতে চাই',
  ];
  if (containsAny(lower, LOCATION_WORDS)) {
    const salam = isFirst ? 'আসসালামু আলাইকুম ভাই/আপু! ' : '';
    return res.json({
      ok: true,
      path: 'location',
      reply: salam + 'আমাদের দোকান ' + SHOP.name + ', ' + SHOP.address + '।\n📞 ফোন: ' + SHOP.phone + '\n📍 গুগল ম্যাপে দেখুন: ' + SHOP.maps + '\nদোকান খোলা ' + SHOP.hours + '। আসুন ভাই/আপু, স্বাগতম!',
    });
  }
  if (containsAny(lower, NOT_SOLD_KEYWORDS)) {
    return res.json({ ok: true, reply: notSoldReply(isFirst), path: 'not-sold' });
  }
  if (containsAny(lower, PRICE_WORDS)) {
    for (const item of SHOP.confirmedPrices) {
      if (containsAny(lower, item.match.map((m) => m.toLowerCase()))) {
        if (item.label.includes('মধু')) {
          const salam = isFirst ? 'আসসালামু আলাইকুম। ' : '';
          return res.json({ ok: true, path: 'known-price', reply: salam + item.label + ' — ' + item.price + '। দোকান থেকে নিলে ১০% ছাড়। মধুর ডেলিভারি সারা বাংলাদেশে ফ্রি; নড়াইলের বাইরে হলে ১০০ টাকা অগ্রিম লাগবে (ফেরতযোগ্য নয়)। কতটুকু লাগবে জানাবেন ভাই/আপু।' });
        }
        return res.json({ ok: true, reply: knownPriceReply(item, isFirst), path: 'known-price' });
      }
    }
  }

  const today = new Date().toISOString().slice(0, 10);
  if (chatDaily.day !== today) chatDaily = { day: today, count: 0 };
  if (chatDaily.count >= CHAT_DAILY_LIMIT) {
    return res.json({ ok: true, reply: holdingReply(), path: 'daily-limit' });
  }
  chatDaily.count += 1;
  try {
    const note = isFirst
      ? '\n(এটা ওয়েবসাইট চ্যাটে কাস্টমারের প্রথম মেসেজ — আসসালামু আলাইকুম দিয়ে শুরু করো।)'
      : '\n(এটা চলমান কথোপকথন — নতুন করে সালাম দিও না, সরাসরি উত্তরে যাও।)';
    const withNote = messages.map((m, i) =>
      i === messages.length - 1 && m.role === 'user' ? { ...m, content: m.content + note } : m
    );
    const { reply, model, usage } = await askOpenAIChat(withNote);
    return res.json({ ok: true, reply, path: 'openai', model, usage });
  } catch (err) {
    console.error('[chat] OpenAI ব্যর্থ:', err.message);
    return res.json({
      ok: true,
      reply: `দুঃখিত ভাই/আপু, এখন উত্তর দিতে একটু সমস্যা হচ্ছে। সরাসরি কল বা WhatsApp করুন: ${SHOP.phone} — দোকান থেকে জানিয়ে দেওয়া হবে।`,
      path: 'holding-fallback',
    });
  }
});

// --- Webhook যাচাই (GET): Meta এটা দিয়ে URL যাচাই করে ---
app.get('/webhook', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (mode === 'subscribe' && token === VERIFY_TOKEN && VERIFY_TOKEN) {
    console.log('[webhook] যাচাই সফল');
    return res.status(200).send(challenge);
  }
  console.warn('[webhook] যাচাই ব্যর্থ: mode=', mode, 'token মিলেছে কি না:', token === VERIFY_TOKEN);
  return res.sendStatus(403);
});

// --- স্বাক্ষর যাচাই: X-Hub-Signature-256 (App Secret থাকলে) ---
function verifySignature(req, res, next) {
  if (!WHATSAPP_APP_SECRET) {
    console.warn('[webhook] সতর্কতা: WHATSAPP_APP_SECRET সেট করা নেই — স্বাক্ষর যাচাই বন্ধ আছে');
    return next();
  }
  const signature = req.get('X-Hub-Signature-256') || '';
  const expected =
    'sha256=' + crypto.createHmac('sha256', WHATSAPP_APP_SECRET).update(req.rawBody || '').digest('hex');
  const sigBuf = Buffer.from(signature);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    console.warn('[webhook] স্বাক্ষর মেলেনি — অনুরোধ বাতিল');
    return res.sendStatus(401);
  }
  return next();
}

// --- ইনকামিং মেসেজ (POST) ---
app.post('/webhook', verifySignature, (req, res) => {
  // Meta-কে সাথে সাথে 200 দিতে হয় (২০ সেকেন্ডের মধ্যে), উত্তর পরে পাঠানো হয়
  res.sendStatus(200);

  (async () => {
    try {
      const body = req.body || {};
      if (body.object !== 'whatsapp_business_account') return;

      for (const entry of body.entry || []) {
        for (const change of entry.changes || []) {
          const value = change.value || {};

          // মেসেজ না থাকলে (যেমন delivery/read স্ট্যাটাস) কিছু করার নেই
          for (const message of value.messages || []) {
            if (message.type !== 'text' || !message.text?.body) {
              console.log('[webhook] টেক্সট নয় এমন মেসেজ এড়ানো হলো:', message.type);
              continue;
            }
            const from = message.from; // কাস্টমারের নম্বর (দেশের কোডসহ)
            const text = message.text.body;
            // WhatsApp-এ কাস্টমারের নাম (থাকলে) — মালিকের চ্যাট তালিকায় দেখানো হয়
            const contactName =
              (value.contacts && value.contacts[0] && value.contacts[0].profile && value.contacts[0].profile.name) || '';
            console.log('[webhook] মেসেজ এলো', from, ':', text);

            await markAsRead(message.id);
            recordActivity(from, text);

            const { reply, path } = await decideReply(from, text);
            console.log('[reply] পথ:', path, '->', reply);

            addToHistory(from, 'user', text, null, contactName);
            addToHistory(from, 'assistant', reply, path);

            try {
              await sendWhatsApp(from, reply);
            } catch (err) {
              console.error('[send] ব্যর্থ:', err.message);
            }
          }
        }
      }
    } catch (err) {
      console.error('[webhook] প্রসেসিং ব্যর্থ:', err);
    }
  })();
});

// ---------- চালু ----------
if (require.main === module) {
  if (!VERIFY_TOKEN) console.warn('[সতর্কতা] VERIFY_TOKEN সেট করা নেই — Meta webhook যাচাই করতে পারবে না');
  if (!WHATSAPP_TOKEN || !WHATSAPP_PHONE_NUMBER_ID) {
    console.warn('[সতর্কতা] WHATSAPP_TOKEN বা WHATSAPP_PHONE_NUMBER_ID সেট করা নেই — মেসেজ পাঠানো যাবে না (mock মোড ছাড়া)');
  }
  if (!OPENAI_API_KEY && !MOCK_OPENAI && !MOCK_OPENAI_FAIL) {
    console.warn('[সতর্কতা] OPENAI_API_KEY সেট করা নেই — সব উত্তর holding reply হবে');
  }
  app.listen(PORT, () => {
    console.log(`${SHOP.name} WhatsApp বট চলছে — পোর্ট ${PORT}`);
    console.log(`Mock মোড: WhatsApp=${MOCK_WHATSAPP} OpenAI=${MOCK_OPENAI} OpenAI-fail=${MOCK_OPENAI_FAIL}`);
    // ফলো-আপ: প্রতি ঘণ্টায় একবার চালানো হয় (৩ দিনের ফলো-আপ + ৩০ দিনের উইন-ব্যাক)
    setInterval(() => {
      runFollowUps().catch((err) => console.error('[followup-interval] ব্যর্থ:', err.message));
    }, 60 * 60 * 1000);
  });
}

module.exports = { app, decideReply, getHistory, sentMessages, SHOP, SYSTEM_PROMPT, runFollowUps, getActivity, recordActivity, followUpMessage, reorderMessage, reviewRequestMessage, winBackMessage, welcomeReply, getAdminChats };
