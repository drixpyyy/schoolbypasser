document.addEventListener('DOMContentLoaded', () => {
    const apiKeyInput  = document.getElementById('api-key');
    const solveBtn     = document.getElementById('solve-btn');
    const statusBar    = document.getElementById('status-bar');
    const statusText   = document.getElementById('status-text');
    const statusSvg    = document.getElementById('status-svg');
    const eyeToggle    = document.getElementById('eye-toggle');
    const eyeIcon      = document.getElementById('eye-icon');

    const MODEL = 'gemma-3-27b-it';

    // ── SVG templates for status icons ──────────────────────────────
    const ICONS = {
        idle: `<circle cx="12" cy="12" r="9" stroke="#64748b" stroke-width="1.8"/>
               <path d="M12 8v4M12 16h.01" stroke="#64748b" stroke-width="2" stroke-linecap="round"/>`,
        loading: `<path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"
                   stroke="#fbbf24" stroke-width="2" stroke-linecap="round"/>`,
        success: `<circle cx="12" cy="12" r="9" stroke="#6ee7b7" stroke-width="1.8"/>
                  <path d="M8 12l3 3 5-5" stroke="#6ee7b7" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`,
        error: `<circle cx="12" cy="12" r="9" stroke="#f87171" stroke-width="1.8"/>
                <path d="M15 9l-6 6M9 9l6 6" stroke="#f87171" stroke-width="2" stroke-linecap="round"/>`,
    };

    const EYE_OPEN = `<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" stroke="currentColor" stroke-width="1.8"/>
                      <circle cx="12" cy="12" r="3" stroke="currentColor" stroke-width="1.8"/>`;
    const EYE_SHUT = `<path d="M17.94 17.94A10.07 10.07 0 0112 20c-7 0-11-8-11-8a18.45 18.45 0 015.06-5.94M9.9 4.24A9.12 9.12 0 0112 4c7 0 11 8 11 8a18.5 18.5 0 01-2.16 3.19M1 1l22 22" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>`;

    // ── Restore saved key ────────────────────────────────────────────
    chrome.storage.local.get(['gemmaApiKey'], (result) => {
        if (result.gemmaApiKey) apiKeyInput.value = result.gemmaApiKey;
    });

    // ── Eye toggle ───────────────────────────────────────────────────
    let eyeOpen = false;
    eyeToggle.addEventListener('click', () => {
        eyeOpen = !eyeOpen;
        apiKeyInput.type = eyeOpen ? 'text' : 'password';
        eyeIcon.innerHTML = eyeOpen ? EYE_SHUT : EYE_OPEN;
    });

    // ── Status helper ────────────────────────────────────────────────
    function setStatus(type, message) {
        statusBar.className = `status-bar ${type}`;
        statusText.textContent = message;
        statusSvg.innerHTML = ICONS[type] || ICONS.idle;
    }

    function resetBtn() {
        solveBtn.classList.remove('loading');
        solveBtn.disabled = false;
    }

    // ── Solve flow ───────────────────────────────────────────────────
    solveBtn.addEventListener('click', async () => {
        const apiKey = apiKeyInput.value.trim();

        if (!apiKey) {
            setStatus('error', 'No API key provided. Get one at aistudio.google.com/apikey');
            return;
        }

        chrome.storage.local.set({ gemmaApiKey: apiKey });
        solveBtn.classList.add('loading');
        solveBtn.disabled = true;
        setStatus('loading', 'Extracting quiz content from page…');

        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
            chrome.tabs.sendMessage(tabs[0].id, { action: 'getQuizText' }, async (response) => {
                if (!response || !response.text) {
                    setStatus('error', "Could not extract content. Make sure you're on a quiz page.");
                    resetBtn();
                    return;
                }

                const imageCount = response.images ? response.images.length : 0;
                setStatus('loading', `Sending to Gemma 3 (27B)${imageCount > 0 ? ` with ${imageCount} image${imageCount > 1 ? 's' : ''}` : ''}…`);

                // ── Build multimodal parts array ─────────────────────
                const parts = [];

                // Add any images FIRST so the model sees them in context
                if (response.images && response.images.length > 0) {
                    response.images.forEach(img => {
                        parts.push({
                            inline_data: {
                                mime_type: img.mime,
                                data: img.data
                            }
                        });
                    });
                }

                // Then add the text prompt
                parts.push({
                    text: `You are an expert test solver. The following images (if any) are diagrams embedded in the quiz questions — analyze them carefully as they are essential context for answering correctly.

Here is the quiz text:

${response.text}

Instructions:
- Carefully read each question and all answer choices
- If a question references a diagram or image, use the provided image(s) to inform your answer
- For physics/science questions: apply relevant laws (e.g. net force = sum of forces with direction)
- Reason through each question step by step before committing to an answer
- Respond ONLY with a valid JSON array of strings with the exact text of each correct answer choice
- Example: ["speed up moving to the left", "Option B"]
- No markdown, no backticks, no explanations. Raw JSON array only.`
                });

                const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${apiKey}`;

                try {
                    const apiRes = await fetch(url, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            contents: [{ parts }],
                            generationConfig: { temperature: 0.1 }
                        })
                    });

                    const data = await apiRes.json();
                    if (data.error) throw new Error(data.error.message);

                    let raw = data.candidates[0].content.parts[0].text.trim();
                    raw = raw.replace(/```json/gi, '').replace(/```/g, '').trim();

                    const answers = JSON.parse(raw);

                    setStatus('loading', `Clicking ${answers.length} answer(s)…`);

                    chrome.tabs.sendMessage(tabs[0].id, { action: 'solveQuiz', answers }, (solveResponse) => {
                        const n = solveResponse?.clickedCount ?? 0;
                        if (n === 0) {
                            setStatus('error', "Answers found but none matched the page's answer elements.");
                        } else {
                            setStatus('success', `Done! Auto-selected ${n} answer${n !== 1 ? 's' : ''} on the page.`);
                        }
                        resetBtn();
                    });

                } catch (err) {
                    const msg = err.message.length > 120 ? err.message.slice(0, 120) + '…' : err.message;
                    setStatus('error', msg);
                    resetBtn();
                }
            });
        });
    });
});