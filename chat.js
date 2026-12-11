// Vercel serverless function: /api/chat
// Uses GEMINI_API_KEY from Vercel Environment Variables

const SUPABASE_URL = 'https://vtdipeqnhwfnxgstkkmb.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_3jUrg_-Zna-QN8ZwJB36Rg_OdqStiYm';

const PREMIUM_TOOLS = ['scenePartner', 'monologueMode', 'auditionPre', 'auditionPost'];
const MAX_PROMPT_CHARS = 12000;

const DEFAULT_MODEL = process.env.GEMINI_MODEL || 'gemini-2.0-flash';

async function isPremiumUser(token) {
    if (!token) return false;
    try {
        const res = await fetch(SUPABASE_URL + '/rest/v1/profiles?select=is_premium', {
            headers: {
                apikey: SUPABASE_PUBLISHABLE_KEY,
                Authorization: 'Bearer ' + token
            }
        });
        if (!res.ok) return false;
        const rows = await res.json();
        return !!(rows[0] && rows[0].is_premium);
    } catch (e) {
        return false;
    }
}

function fail(res, status, message) {
    return res.status(status).json({ error: { message: message } });
}

module.exports = async function handler(req, res) {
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
    if (!prompt || prompt.length > MAX_PROMPT_CHARS) return fail(res, 400, 'Invalid prompt.');

    const tool = typeof body.tool === 'string' ? body.tool : 'general';

    if (PREMIUM_TOOLS.includes(tool)) {
        const auth = req.headers.authorization || '';
        const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
        if (!(await isPremiumUser(token))) return fail(res, 403, 'Premium access required.');
    }

    const maxTokens = Math.min(Math.max(parseInt(body.maxTokens, 10) || 1000, 50), 2000);

    try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/\( {DEFAULT_MODEL}:generateContent?key= \){apiKey}`;

        const upstream = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                contents: [{ role: 'user', parts: [{ text: prompt }] }],
                generationConfig: {
                    maxOutputTokens: maxTokens,
                    temperature: 0.7
                }
            })
        });

        const data = await upstream.json().catch(() => ({}));

        if (!upstream.ok) {
            const msg = (data.error && data.error.message) || 'The AI request failed.';
            return fail(res, upstream.status, msg);
        }

        const text = (data.candidates &&
            data.candidates[0] &&
            data.candidates[0].content &&
            data.candidates[0].content.parts)
            ? data.candidates[0].content.parts.map(p => p.text || '').join('')
            : '';

        return res.status(200).json({ text: text });
    } catch (e) {
        return fail(res, 502, 'Could not reach the AI service.');
    }
};