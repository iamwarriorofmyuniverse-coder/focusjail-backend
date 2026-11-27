const express = require('express');

const app = express();

const ALLOWED_ORIGIN = 'https://iamwarriorofmyuniverse-coder.github.io';

app.use((req, res, next) => {
    const origin = req.headers.origin || '';
    const isAllowed = origin === ALLOWED_ORIGIN || 
                      (origin && (origin.startsWith('http://localhost:') || origin.startsWith('http://127.0.0.1:')));
    res.setHeader('Access-Control-Allow-Origin', isAllowed ? origin : ALLOWED_ORIGIN);
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');

    if (req.method === 'OPTIONS') {
        return res.sendStatus(204);
    }
    next();
});

app.use(express.json({ limit: '2.5mb' }));

// In-memory rate limiting
const ipTracker = new Map();
let globalDaily = { count: 0, date: new Date().toISOString().slice(0, 10) };

function rateLimiter(maxPerHour) {
    return (req, res, next) => {
        const now = Date.now();
        const today = new Date().toISOString().slice(0, 10);

        if (globalDaily.date !== today) {
            globalDaily = { count: 0, date: today };
        }
        if (globalDaily.count >= 500) {
            return res.status(429).json({ error: 'Daily service capacity reached. Please try again tomorrow.' });
        }

        const ip = req.headers['x-forwarded-for'] ? req.headers['x-forwarded-for'].split(',')[0].trim() : req.socket.remoteAddress;
        let entry = ipTracker.get(ip);
        if (!entry || now > entry.resetTime) {
            entry = { count: 0, resetTime: now + 3600000 };
            ipTracker.set(ip, entry);
        }

        if (entry.count >= maxPerHour) {
            return res.status(429).json({ error: `Rate limit exceeded: maximum ${maxPerHour} requests per hour.` });
        }

        entry.count++;
        globalDaily.count++;
        next();
    };
}

const GROQ_KEY = process.env.GROQ_KEY || '';
const GEMINI_KEY = process.env.GEMINI_API_KEY || '';

// Health check endpoint
app.get(['/health', '/api/health'], (req, res) => {
    const hasGroq = Boolean(GROQ_KEY && GROQ_KEY.trim() !== '');
    const hasGemini = Boolean(GEMINI_KEY && GEMINI_KEY.trim() !== '');

    res.json({
        status: 'ok',
        ai_configured: Boolean(hasGroq || hasGemini),
        providers: {
            groq: hasGroq,
            gemini: hasGemini
        },
        uptime: process.uptime(),
        timestamp: new Date().toISOString()
    });
});

app.post(['/api/verdict', '/verdict'], rateLimiter(20), async function (req, res) {
    const {
        name = 'User',
        goals = [],
        completed = false,
        excuse = '',
        proof = '',
        streak = 0,
        tone = 'firm'
    } = req.body;

    if (!GROQ_KEY || GROQ_KEY.trim() === '') {
        console.error('[verdict] key missing: GROQ_KEY is not configured on server');
        return res.status(503).json({ error: 'AI verdict service unavailable', isUnavailable: true });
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

    async function callGroqModel(modelId, label) {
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
            return res.status(503).json({ error: 'AI verdict service unavailable', isUnavailable: true });
        }

        return res.json({ verdict });
    } catch (err) {
        if (err.name === 'TimeoutError' || err.name === 'AbortError') {
            console.error('[verdict] timeout: upstream request exceeded 15s deadline');
        } else {
            console.error('[verdict] upstream connection error: network unreachable');
        }
        return res.status(503).json({ error: 'AI verdict service unavailable', isUnavailable: true });
    }
});

app.post(['/api/verify-proof', '/verify-proof'], rateLimiter(10), async function (req, res) {
    const {
        goalText = 'Daily Commitment',
        imageBase64 = ''
    } = req.body;

    const mimeMatch = imageBase64.match(/^data:(image\/(jpeg|jpg|png|webp|gif));base64,/i);
    if (!mimeMatch || imageBase64.length < 200) {
        return res.status(400).json({ error: 'Invalid image format. Supported formats: JPEG, PNG, WEBP, GIF.' });
    }

    const mimeType = mimeMatch[1];
    const rawBase64 = imageBase64.replace(/^data:image\/\w+;base64,/, '');

    if ((!GROQ_KEY || GROQ_KEY.trim() === '') && (!GEMINI_KEY || GEMINI_KEY.trim() === '')) {
        console.error('[verify-proof] key missing: neither GROQ_KEY nor GEMINI_API_KEY configured');
        return res.status(503).json({ verified: false, isUnavailable: true, findings: 'AI verification service temporarily unavailable.' });
    }

    let result = null;

    if (GEMINI_KEY && GEMINI_KEY.trim() !== '') {
        try {
            const geminiRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${GEMINI_KEY}`, {
                method: 'POST',
                signal: AbortSignal.timeout(15000),
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    contents: [{
                        parts: [
                            { text: `You are FocusPact Work Proof Auditor. The user committed to: "${goalText}". Does this image show legitimate evidence of execution? Respond strictly with JSON: { "verified": boolean, "findings": string }` },
                            { inline_data: { mime_type: mimeType, data: rawBase64 } }
                        ]
                    }],
                    generationConfig: { response_mime_type: 'application/json', temperature: 0.2 }
                })
            });

            if (geminiRes.ok) {
                const geminiData = await geminiRes.json();
                const text = geminiData.candidates && geminiData.candidates[0] && geminiData.candidates[0].content && geminiData.candidates[0].content.parts[0] ? geminiData.candidates[0].content.parts[0].text : '';
                const parsed = JSON.parse(text);
                result = {
                    verified: Boolean(parsed.verified),
                    findings: parsed.findings || (parsed.verified ? 'Visual proof verified against commitment.' : 'Visual proof does not match stated commitment.')
                };
            } else {
                console.error('[verify-proof] upstream error: gemini vision status ' + geminiRes.status);
            }
        } catch (err) {
            if (err.name === 'TimeoutError' || err.name === 'AbortError') {
                console.error('[verify-proof] timeout: gemini request exceeded 15s deadline');
            } else {
                console.error('[verify-proof] upstream connection error: gemini unreachable');
            }
        }
    }

    if (!result && GROQ_KEY && GROQ_KEY.trim() !== '') {
        try {
            const groqRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
                method: 'POST',
                signal: AbortSignal.timeout(15000),
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${GROQ_KEY}`
                },
                body: JSON.stringify({
                    model: 'llama-3.2-11b-vision-preview',
                    messages: [
                        { role: 'system', content: 'You are FocusPact Work Proof Auditor. Evaluate whether the image provides genuine evidence. Return JSON: { "verified": boolean, "findings": string }.' },
                        {
                            role: 'user',
                            content: [
                                { type: 'text', text: `Commitment: "${goalText}".` },
                                { type: 'image_url', image_url: { url: imageBase64 } }
                            ]
                        }
                    ],
                    response_format: { type: 'json_object' },
                    max_tokens: 150
                })
            });

            if (groqRes.ok) {
                const groqData = await groqRes.json();
                const contentStr = groqData.choices && groqData.choices[0] ? groqData.choices[0].message.content : '';
                const parsed = JSON.parse(contentStr);
                result = {
                    verified: Boolean(parsed.verified),
                    findings: parsed.findings || (parsed.verified ? 'Visual proof verified.' : 'Proof did not match commitment.')
                };
            } else {
                console.error('[verify-proof] upstream error: groq vision status ' + groqRes.status);
            }
        } catch (err) {
            if (err.name === 'TimeoutError' || err.name === 'AbortError') {
                console.error('[verify-proof] timeout: groq vision request exceeded 15s deadline');
            } else {
                console.error('[verify-proof] upstream connection error: groq unreachable');
            }
        }
    }

    if (!result) {
        return res.status(503).json({
            verified: false,
            isUnavailable: true,
            findings: 'Not verified: AI unavailable'
        });
    }

    return res.json({
        verified: result.verified,
        findings: result.findings,
        timestamp: new Date().toISOString()
    });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log(`FocusPact Backend operational on port ${PORT}`);
});
