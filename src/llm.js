'use strict';

/**
 * Optional open-source LLM helper (Ollama or any OpenAI-compatible endpoint).
 * The platform works fully without it: every AI feature is an assist, never a requirement.
 *
 * Configure in .env or the environment:
 *   LLM_BASE_URL=http://localhost:11434/v1
 *   LLM_MODEL=qwen2.5:7b
 *   LLM_API_KEY=            (optional)
 */

function config() {
  const baseUrl = (process.env.LLM_BASE_URL || '').trim().replace(/\/+$/, '');
  const model = (process.env.LLM_MODEL || '').trim();
  const apiKey = (process.env.LLM_API_KEY || '').trim();
  return { baseUrl, model, apiKey, enabled: Boolean(baseUrl && model) };
}

function isEnabled() {
  return config().enabled;
}

async function chat(messages, { timeoutMs = 20000, temperature = 0.3 } = {}) {
  const cfg = config();
  if (!cfg.enabled) {
    const err = new Error('ai_disabled');
    err.code = 'ai_disabled';
    throw err;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${cfg.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(cfg.apiKey ? { authorization: `Bearer ${cfg.apiKey}` } : {}),
      },
      body: JSON.stringify({ model: cfg.model, messages, temperature, stream: false }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      const err = new Error(`llm_http_${res.status}`);
      err.code = 'ai_upstream_error';
      err.detail = text.slice(0, 300);
      throw err;
    }
    const data = await res.json();
    const content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
    if (!content) {
      const err = new Error('llm_empty');
      err.code = 'ai_upstream_error';
      throw err;
    }
    return String(content).trim();
  } finally {
    clearTimeout(timer);
  }
}

const SPECIALTY_LABELS = {
  network: { ar: 'شبكات', en: 'Networking' },
  servers: { ar: 'سيرفرات وأنظمة', en: 'Servers & systems' },
  pos_atm: { ar: 'ماكينات POS و ATM', en: 'POS & ATM' },
  security: { ar: 'أمن معلومات', en: 'Security' },
  hardware: { ar: 'صيانة أجهزة', en: 'Hardware repair' },
  software: { ar: 'دعم برمجيات', en: 'Software support' },
  cctv: { ar: 'كاميرات مراقبة', en: 'CCTV' },
  printers: { ar: 'طابعات', en: 'Printers' },
  database: { ar: 'قواعد بيانات', en: 'Databases' },
  other: { ar: 'أخرى', en: 'Other' },
};

async function draftRequest({ text, specialty, city, lang }) {
  const label = (SPECIALTY_LABELS[specialty] || SPECIALTY_LABELS.other)[lang === 'en' ? 'en' : 'ar'];
  const system =
    lang === 'en'
      ? 'You help a company write a clear on-site IT visit request. Rewrite the note as 3-5 short sentences: what is broken, what equipment/software is involved, how urgent it is, and any access constraint. No greetings, no prices, no contact details, no links. Answer with the request text only.'
      : 'أنت تساعد شركة في كتابة طلب زيارة فنية واضحة. أعد صياغة الملاحظة في 3 إلى 5 جمل قصيرة: ما المشكلة، الأجهزة أو الأنظمة المعنية، مدى الاستعجال، وأي قيود للدخول. بدون تحيات، بدون أسعار، بدون بيانات اتصال أو روابط. اكتب نص الطلب فقط.';
  const user = `التخصص/القطاع: ${label}\nالمدينة: ${city || '-'}\nملاحظة الشركة: ${text}`;
  return chat([
    { role: 'system', content: system },
    { role: 'user', content: user },
  ]);
}

async function explainMatch({ visit, technician, lang }) {
  const system =
    lang === 'en'
      ? 'Explain in two short sentences why this technician fits this visit, using only the facts given. No invented experience.'
      : 'اشرح في جملتين قصيرتين لماذا هذا الفني مناسب لهذه الزيارة، باستخدام الحقائق المعطاة فقط. لا تخترع خبرات.';
  const user = [
    `Visit: ${visit.title} / ${visit.specialty} / ${visit.city} / urgency ${visit.urgency}`,
    `Technician: ${technician.name} / specialty ${technician.specialty} / tier ${technician.tier} / rating ${technician.rating} / completed ${technician.completed_visits}`,
  ].join('\n');
  return chat([
    { role: 'system', content: system },
    { role: 'user', content: user },
  ]);
}

module.exports = { isEnabled, config, chat, draftRequest, explainMatch, SPECIALTY_LABELS };
