// /api/tts : turns a partner line into speech with Gemini. Premium users only.
const SUPABASE_URL = 'https://vtdipeqnhwfnxgstkkmb.supabase.co';
const SUPABASE_KEY = 'sb_publishable_3jUrg_-Zna-QN8ZwJB36Rg_OdqStiYm';
const MODEL = process.env.GEMINI_TTS_MODEL || 'gemini-3.8-flash-lite-tts';

async function isPremium(token) {
    if (!token) return false;
    try {
        const r = await fetch(SUPABASE_URL + '/rest/v1/profiles?select=is_premium', {
            headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + token }
        });
        if (!r.ok) return false;
        const rows = await r.json();
        return rows.length === 1 && rows[0].is_premium === true;
    } catch (e) { return false; }
}

// Raw audio needs a WAV header before a phone can play it
function toWav(base64, rate) {
    const pcm = Buffer.from(base64, 'base64');
    const h = Buffer.alloc(44);
    h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8);
    h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
    h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28);
    h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
    h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
    return Buffer.concat([h, pcm]).toString('base64');
}

export default async function handler(req, res) {
    const fail = (code, message) => res.status(code).json({ error: { message } });
    if (req.method !== 'POST') return fail(405, 'Method not allowed.');
    const key = process.env.GEMINI_API_KEY;
    if (!key) return fail(500, 'Missing AI key.');

    const auth = req.headers.authorization || '';
    if (!(await isPremium(auth.replace('Bearer ', '')))) return fail(403, 'Premium access required.');

    const { text, gender, style } = req.body || {};
    if (typeof text !== 'string' || !text || text.length > 800) return fail(400, 'Invalid line.');

    try {
        const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + MODEL + ':generateContent', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
            body: JSON.stringify({
                contents: [{ role: 'user', parts: [{ text, speechMetadata: { style: String(style || 'natural, expressive acting').slice(0, 150) } }] }],
                generationConfig: {
                    responseModalities: ['AUDIO'],
                    speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: gender === 'male' ? 'Puck' : 'Kore' } } }
                }
            })
        });
        const data = await r.json().catch(() => ({}));
        if (!r.ok) {
            console.error('TTS error:', r.status, data.error && data.error.message);
            return fail(r.status, 'Voice error ' + r.status);
        }
        const part = (data.candidates?.[0]?.content?.parts || []).find(p => p.inlineData);
        if (!part) return fail(502, 'No audio returned.');
        let { data: audio, mimeType = '' } = part.inlineData;
        if (/L16|pcm/i.test(mimeType)) {
            audio = toWav(audio, Number((mimeType.match(/rate=(\d+)/) || [])[1]) || 24000);
            mimeType = 'audio/wav';
        }
        return res.status(200).json({ audio, mime: mimeType || 'audio/wav' });
    } catch (e) {
        console.error('TTS failed:', e);
        return fail(502, 'Could not reach the voice service.');
    }
}
