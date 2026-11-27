// FocusPact Serverless AI Verdict Engine
// Rate-limited, origin-locked, zero-leak backend proxy

const ipTracker = new Map();
let globalDaily = { count: 0, date: new Date().toISOString().slice(0, 10) };

function checkLimit(ip, maxPerHour) {
    const now = Date.now();
    const today = new Date().toISOString().slice(0, 10);

    if (globalDaily.date !== today) {
        globalDaily = { count: 0, date: today };
    }
    if (globalDaily.count >= 500) {
        return { allowed: false, error: 'Daily service capacity reached. Please try again tomorrow.' };
    }

    let entry = ipTracker.get(ip);
    if (!entry || now > entry.resetTime) {
        entry = { count: 0, resetTime: now + 3600000 };
        ipTracker.set(ip, entry);
    }

    if (entry.count >= maxPerHour) {
        return { allowed: false, error: 'Rate limit exceeded: maximum 20 requests per hour.' };
    }

    entry.count++;
    globalDaily.count++;
    return { allowed: true };
}

exports.handler = async function (event) {
    const origin = event.headers.origin || event.headers.Origin || '';
    const isAllowed = origin === 'https://iamwarriorofmyuniverse-coder.github.io' || 
                      (origin && (origin.startsWith('http://localhost:') || origin.startsWith('http://127.0.0.1:')));
    const corsOrigin = isAllowed ? origin : 'https://iamwarriorofmyuniverse-coder.github.io';

    const headers = {
        'Access-Control-Allow-Origin': corsOrigin,
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Content-Type': 'application/json'
    };

    if (event.httpMethod === 'OPTIONS') {
        return { statusCode: 204, headers, body: '' };
    }

    if (event.httpMethod !== 'POST') {
        return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method Not Allowed' }) };
    }

    const clientIP = event.headers['x-forwarded-for'] ? event.headers['x-forwarded-for'].split(',')[0].trim() : (event.headers['client-ip'] || 'unknown');
    const limitCheck = checkLimit(clientIP, 20);
    if (!limitCheck.allowed) {
        return { statusCode: 429, headers, body: JSON.stringify({ error: limitCheck.error }) };
    }

    let body = {};
    try {
        body = JSON.parse(event.body || '{}');
    } catch (e) {
        return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid JSON payload' }) };
    }

    const {
        name = 'User',
        goals = [],
        completed = false,
        excuse = '',
        proof = '',
        streak = 0,
        tone = 'firm'
    } = body;

    function build503(upstreamStatus, upstreamReason, errorMessage) {
        return {
            statusCode: 503,
            headers,
            body: JSON.stringify({
                error: errorMessage,
                isUnavailable: true,
                upstream_status: upstreamStatus,
                upstream_reason: upstreamReason
            })
        };
    }

    const GROQ_KEY = process.env.GROQ_KEY || '';
    if (!GROQ_KEY || GROQ_KEY.trim() === '') {
        console.error('[verdict] key missing: GROQ_KEY is not configured on host');
        return build503(null, 'key_missing', 'AI verdict service temporarily unavailable');
    }

    const toneInstructions = {
        brutal: 'Be an uncompromising, hyper-direct accountability warden. No fluff, no toxic positivity. Call out exact excuses with surgical precision. Address the user directly by name.',
        firm: 'Be a disciplined, direct executive coach. Stick to the facts, eliminate rationalizations, and demand high standards.',
        gentle: 'Be an empathetic mentor. Acknowledge the struggle, recognize genuine effort, but maintain accountability.'
    };

    const hasProof = Boolean(proof && String(proof).trim() !== '');
    const goalNames = Array.isArray(goals)
        ? goals.map(g => (typeof g === 'string' ? g : (g && g.text) || '')).filter(Boolean)
        : [];
    const completedCount = completed ? goalNames.length : 0;

    const systemPrompt = `You are FocusPact, an AI accountability coach.
Rules:
- Tone: ${toneInstructions[tone] || toneInstructions.firm}
- Keep your response to 2-3 sentences.
- Never promise, invent, or threaten consequences the app does not enforce (no streak invalidation, penalties, fines, or stakes).
- ${hasProof ? 'The request explicitly includes proof data; you may reference it briefly alongside the stated goals.' : 'Do NOT mention proof, evidence, screenshots, links, or verification.'}
- Only comment on the goals, completion count, streak, and reflection (if provided) given in the request, keeping the tone setting.
- Never use generic clichés. Focus directly on the stated commitments.`;

    const userPromptLines = [
        `User: ${name}`,
        `Commitments (${goalNames.length}): ${goalNames.length ? goalNames.join(', ') : 'None specified'}`,
        `Completion Count: ${completedCount} of ${goalNames.length} (${completed ? 'Completed' : 'Incomplete'})`,
        `Streak: ${streak} Days`
    ];
    if (hasProof) {
        userPromptLines.push(`Proof: ${String(proof).trim()}`);
    }
    if (excuse && String(excuse).trim() !== '') {
        userPromptLines.push(`Reflection: ${String(excuse).trim()}`);
    }
    const userPrompt = userPromptLines.join('\n');

    let lastUpstreamStatus = null;

    async function callGroqModel(modelId, label) {
        lastUpstreamStatus = null;
        const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            signal: AbortSignal.timeout(15000),
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${GROQ_KEY}`
            },
            body: JSON.stringify({
                model: modelId,
                messages: [
                    { role: 'system', content: systemPrompt },
                    { role: 'user', content: userPrompt }
                ],
                reasoning_effort: 'low',
                include_reasoning: false,
                max_completion_tokens: 1024,
                temperature: 0.7
            })
        });
        lastUpstreamStatus = res.status;

        if (!res.ok) {
            console.error(`[verdict] upstream error: ${label} model status ${res.status}`);
            return null;
        }

        const data = await res.json();
        const rawContent = data && data.choices && data.choices[0] && data.choices[0].message ? data.choices[0].message.content : '';
        const verdict = typeof rawContent === 'string'
            ? rawContent.replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
            : '';

        if (!verdict) {
            console.error(`[verdict] upstream error: ${label} model returned empty content (status ${res.status})`);
            return null;
        }

        return verdict;
    }

    try {
        let verdict = await callGroqModel('openai/gpt-oss-120b', 'primary');
        if (!verdict) {
            verdict = await callGroqModel('openai/gpt-oss-20b', 'fallback');
        }

        if (!verdict) {
            return build503(lastUpstreamStatus, 'upstream_error', 'AI verdict service unavailable');
        }

        return {
            statusCode: 200,
            headers,
            body: JSON.stringify({ verdict })
        };
    } catch (err) {
        const isTimeout = Boolean(err && (err.name === 'TimeoutError' || err.name === 'AbortError'));
        if (isTimeout) {
            console.error('[verdict] timeout: upstream request exceeded 15s deadline');
        } else {
            console.error('[verdict] upstream connection error: network unreachable');
        }
        return build503(lastUpstreamStatus, isTimeout ? 'timeout' : 'upstream_error', 'AI verdict service unavailable');
    }
};
