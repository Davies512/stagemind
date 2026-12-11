// Vercel serverless function: /api/chat
// Keeps the Anthropic API key on the server so it is never exposed in the browser.
//
// Environment variables to set in Vercel (Project Settings > Environment Variables):
//   ANTHROPIC_API_KEY       required
//   ANTHROPIC_MODEL         optional, defaults to claude-sonnet-4-6
//   ANTHROPIC_FAST_MODEL    optional, a faster/cheaper model used for AI Scene Partner replies

const SUPABASE_URL = 'https://vtdipeqnhwfnxgstkkmb.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_3jUrg_-Zna-QN8ZwJB36Rg_OdqStiYm'; // public by design

const PREMIUM_TOOLS = ['scenePartner', 'monologueMode', 'auditionPre', 'auditionPost'];
const MAX_PROMPT_CHARS = 12000;

const DEFAULT_MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-6';
const FAST_MODEL = process.env.ANTHROPIC_FAST_MODEL || DEFAULT_MODEL;

// Reads the caller's own profile row using their login token (Row Level Security
// only ever returns their own row), so a user cannot claim Premium for themselves.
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

    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) return fail(res, 500, 'The server is missing its AI key.');

    // Only accept requests that come from this site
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

    const maxTokens = Math.min(Math.max(parseInt(body.maxTokens, 10) || 1000, 50), 1000);
    const model = tool === 'scenePartner' ? FAST_MODEL : DEFAULT_MODEL;

    try {
        const upstream = await fetch('https://api.anthropic.com/v1/messages', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-api-key': apiKey,
                'anthropic-version': '2023-06-01'
            },
            body: JSON.stringify({
                model: model,
                max_tokens: maxTokens,
                messages: [{ role: 'user', content: prompt }]
            })
        });

        const data = await upstream.json().catch(function() { return {}; });
        if (!upstream.ok) {
            return fail(res, upstream.status, (data.error && data.error.message) || 'The AI request failed.');
        }

        const text = Array.isArray(data.content)
            ? data.content.map(function(b) { return b.text || ''; }).join('\n')
            : '';
        return res.status(200).json({ text: text });
    } catch (e) {
        return fail(res, 502, 'Could not reach the AI service.');
    }
};
