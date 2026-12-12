// Vercel serverless function: /api/chat
// Needs GEMINI_API_KEY in Vercel Environment Variables. Never put the key in this file.

const SUPABASE_URL = 'https://vtdipeqnhwfnxgstkkmb.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_3jUrg_-Zna-QN8ZwJB36Rg_OdqStiYm';

const PREMIUM_TOOLS = ['scenePartner', 'monologueMode', 'auditionPre', 'auditionPost'];
const MAX_PROMPT_CHARS = 12000;
const MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';

async function isPremiumUser(token) {
    if (!token) return false;
    try {
        const res = await fetch(SUPABASE_URL + '/rest/v1/profiles?select=is_premium', {
            headers: { apikey: SUPABASE_PUBLISHABLE_KEY, Authorization: 'Bearer ' + token }
        });
        if (!res.ok) return false;
        const rows = await res.json();
        // Exactly one row: the signed-in user's own profile
        return rows.length === 1 && rows[0].is_premium === true;
    } catch (e) {
        return false;
    }
}

function fail(res, status, message) {
    return res.status(status).json({ error: { message: message } });
}

export default async function handler(req, res) {
    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return fail(res, 405, 'Method not allowed.');
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) return fail(res, 500, 'The server is missing its AI key.');

    const origin = req.headers.origin;
    if (origin) {
        try {
            if (new URL(origin).host !== req.headers.host) return fail(res, 403, 'Origin not allowed.');
        } catch (e) {
            return fail(res, 403, 'Origin not allowed.');
        }
    }

    const body = req.body || {};
    const prompt = typeof body.prompt === 'string' ? body.prompt : '';
    if (!prompt) return fail(res, 400, 'No text was sent.');
    if (prompt.length > MAX_PROMPT_CHARS) return fail(res, 400, 'That text is too long. Try a shorter section.');

    const tool = typeof body.tool === 'string' ? body.tool : 'general';

    if (PREMIUM_TOOLS.includes(tool)) {
        const auth = req.headers.authorization || '';
        const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
        if (!(await isPremiumUser(token))) return fail(res, 403, 'Premium access required.');
    }

    const wanted = Math.min(Math.max(parseInt(body.maxTokens, 10) || 1000, 50), 2000);

    try {
        const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + MODEL + ':generateContent';
        const upstream = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
            body: JSON.stringify({
                contents: [{ role: 'user', parts: [{ text: prompt }] }],
                // Extra room so the model's internal thinking doesn't cut replies off
                generationConfig: { maxOutputTokens: wanted + 1000 }
            })
        });

        const data = await upstream.json().catch(() => ({}));

        if (!upstream.ok) {
            console.error('Gemini error:', upstream.status, data.error && data.error.message);
            const msg = upstream.status === 429
                ? 'The AI is busy right now. Please try again in a minute.'
                : 'AI error ' + upstream.status + '. Please try again.';
            return fail(res, upstream.status, msg);
        }

        const parts = data.candidates?.[0]?.content?.parts || [];
        const text = parts.filter(p => !p.thought).map(p => p.text || '').join('').trim();
        if (!text) return fail(res, 502, 'The AI returned an empty reply. Please try again.');

        return res.status(200).json({ text: text });
    } catch (e) {
        console.error('StageMind backend error:', e);
        return fail(res, 502, 'Could not reach the AI service.');
    }
}
