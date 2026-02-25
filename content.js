chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {

    // ── Extract quiz text + images ──────────────────────────────────
    if (request.action === "getQuizText") {
        const quizContainer = document.getElementById('questions') || document.body;
        const text = quizContainer.innerText;

        // Collect all image src URLs inside the quiz container
        const imgEls = Array.from(quizContainer.querySelectorAll('img'));
        const imgUrls = imgEls
            .map(el => el.src)
            .filter(src => src && src.startsWith('http'));

        if (imgUrls.length === 0) {
            sendResponse({ text, images: [] });
            return true;
        }

        // Fetch each image and encode as base64
        const fetchImage = (url) =>
            fetch(url)
                .then(res => {
                    const mime = res.headers.get('content-type') || 'image/jpeg';
                    return res.arrayBuffer().then(buf => ({
                        mime: mime.split(';')[0].trim(),
                        data: btoa(
                            new Uint8Array(buf).reduce(
                                (acc, byte) => acc + String.fromCharCode(byte), ''
                            )
                        )
                    }));
                })
                .catch(() => null); // skip images that fail to load

        Promise.all(imgUrls.map(fetchImage)).then(results => {
            sendResponse({
                text,
                images: results.filter(Boolean)
            });
        });

        return true; // keep message channel open for async response
    }

    // ── Click the correct answers ───────────────────────────────────
    if (request.action === "solveQuiz") {
        let clickedCount = 0;
        const answers = request.answers;
        const answerNodes = document.querySelectorAll('.answer');

        answerNodes.forEach(node => {
            const label = node.querySelector('.answer_label');
            if (!label) return;

            const text = label.textContent.trim().toLowerCase();
            const isCorrect = answers.some(ans => ans.toLowerCase() === text);

            if (isCorrect) {
                const input = node.querySelector('.question_input');
                if (input && !input.checked) {
                    input.click();
                    clickedCount++;
                }
            }
        });

        sendResponse({ clickedCount });
        return true;
    }
});