
'use strict';

const $ = id => document.getElementById(id);
const csrf = document.querySelector('meta[name=csrf]').content;

const notice = t => {
    $('notice').textContent = t;
};

async function api(path, method = 'GET', data, signal) {
    const headers = { 'X-CSRF': csrf };
    let body = data;

    if (data !== undefined && !(data instanceof FormData)) {
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify(data);
    }

    const r = await fetch('/api/' + path, {
        method,
        headers,
        body,
        signal
    });

    if (!r.ok) {
        const e = await r.json().catch(() => ({}));
        throw Error(e.error || `Request failed (${r.status})`);
    }

    return r;
}

async function get(path) {
    return (await api(path)).json();
}

const safe = fn => async (...args) => {
    try {
        await fn(...args);
    } catch (e) {
        notice(e.message);
    }
};

function el(tag, text) {
    const n = document.createElement(tag);
    if (text !== undefined) n.textContent = text;
    return n;
}

function button(text, fn) {
    const b = el('button', text);
    b.type = 'button';
    b.onclick = safe(fn);
    return b;
}

if ($('login')) {
    $('login').onsubmit = safe(async e => {
        e.preventDefault();
        await api('login', 'POST', {
            password: $('password').value
        });
        location.reload();
    });
} else {

    let cid = null;
    let mode = 'AI Assistant';
    let doc = null;
    let controller = null;
    let record = null;

    const w = $('workspace');
    const prompt = $('prompt');

    function speak(text) {
        if (!('speechSynthesis' in window)) {
            throw Error('Speech playback is unavailable in this browser.');
        }

        speechSynthesis.cancel();
        speechSynthesis.speak(
            new SpeechSynthesisUtterance(text)
        );
    }

    function markdown(parent, text) {
        parent.replaceChildren();

        text.split(/```/).forEach((part, i) => {
            if (i % 2) {
                const p = el('pre');
                p.append(
                    el('code', part.replace(/^\w+\n/, ''))
                );
                parent.append(p);
                return;
            }

            for (const line of part.split('\n')) {
                const heading = line.match(/^(#{1,4})\s+(.*)$/);

                const p = el(
                    heading
                        ? 'h' + Math.min(6, heading[1].length + 1)
                        : 'div'
                );

                for (const token of (
                    heading ? heading[2] : line
                ).split(
                    /(\*\*[^*\n]+\*\*|`[^`\n]+`|https?:\/\/[^\s<>]+)/g
                )) {

                    if (
                        token.startsWith('**') &&
                        token.endsWith('**')
                    ) {
                        p.append(
                            el('strong', token.slice(2, -2))
                        );
                    } else if (
                        token.startsWith('`') &&
                        token.endsWith('`') &&
                        token.length > 1
                    ) {
                        p.append(
                            el('code', token.slice(1, -1))
                        );
                    } else if (/^https?:\/\//.test(token)) {
                        try {
                            const u = new URL(token);
                            const a = el('a', token);
                            a.href = u.href;
                            a.target = '_blank';
                            a.rel = 'noopener noreferrer';
                            p.append(a);
                        } catch {
                            p.append(token);
                        }
                    } else {
                        p.append(token);
                    }
                }

                if (!p.childNodes.length) {
                    p.append(el('br'));
                }

                parent.append(p);
            }
        });
    }

    // DOWNLOAD WORD, PDF, EXCEL OR POWERPOINT
    async function download(text, format) {
        notice(`Preparing your ${format.toUpperCase()} document...`);

        const r = await api('export', 'POST', {
            text,
            format
        });

        const blob = await r.blob();
        const url = URL.createObjectURL(blob);

        const a = el('a');
        a.href = url;
        a.download = `cazorla-answer.${format}`;

        document.body.append(a);
        a.click();
        a.remove();

        setTimeout(() => URL.revokeObjectURL(url), 1500);

        notice(
            `${format.toUpperCase()} document downloaded successfully.`
        );
    }

    // EXPORT FORMAT SELECTOR
    function exportSelector(text) {
        const group = el('div');
        group.className = 'export-controls';

        const select = el('select');
        select.setAttribute('aria-label', 'Choose document format');

        const formats = [
            ['docx', 'Word (.docx)'],
            ['pdf', 'PDF (.pdf)'],
            ['xlsx', 'Excel (.xlsx)'],
            ['pptx', 'PowerPoint (.pptx)']
        ];

        for (const [value, label] of formats) {
            const option = el('option', label);
            option.value = value;
            select.append(option);
        }

        const exportButton = button(
            'Download document',
            async () => {
                await download(text, select.value);
            }
        );

        group.append(select, exportButton);

        return group;
    }

    function card(m, editable = true) {
        const a = el('article');
        a.className = m.role;

        a.append(
            el(
                'strong',
                m.role === 'assistant' ? 'CAZORLA' : 'You'
            )
        );

        const t = el('div');
        t.className = 'text';
        a.append(t);

        if (m.role === 'assistant') {
            markdown(t, m.text);
        } else {
            t.textContent = m.text;
        }

        const actions = el('div');
        actions.className = 'actions';

        if (m.role === 'assistant' && editable) {
            actions.append(
                button('Copy', async () => {
                    await navigator.clipboard.writeText(m.text);
                    notice('Copied.');
                })
            );

            actions.append(exportSelector(m.text));

            actions.append(
                button('Read aloud', () => speak(m.text))
            );
        }

        if (m.role === 'user' && editable) {
            actions.append(
                button('Edit', async () => {
                    const next = window.prompt(
                        'Replace this message? Later messages in this chat will be replaced.',
                        m.text
                    );

                    if (next?.trim()) {
                        await send(next, m.id);
                    }
                }),

                button('Retry from here', async () => {
                    if (
                        confirm(
                            'Replace all later messages in this chat?'
                        )
                    ) {
                        await send(m.text, m.id);
                    }
                })
            );
        }

        a.append(actions);
        w.append(a);

        return t;
    }

    async function list() {
        const rows = await get(
            'chats?q=' + encodeURIComponent($('filter').value)
        );

        $('history').replaceChildren(
            ...rows.map(r =>
                button(r.title, async () => {
                    if (controller) return;

                    cid = r.id;
                    doc = null;

                    await page('AI Assistant');
                })
            )
        );
    }

    async function messages() {
        w.replaceChildren();

        if (cid) {
            const entries = await get('chats/' + cid);

            entries.forEach(x => card(x));
        } else {
            w.append(
                el('p', 'Start a conversation with CAZORLA.')
            );
        }
    }

    async function page(next) {
        if (controller) return;

        mode = next;
        notice('');
        $('title').textContent = mode;
        w.replaceChildren();

        for (const b of $('nav').children) {
            b.setAttribute(
                'aria-current',
                String(b.textContent === mode)
            );
        }

        $('composer').hidden = ![
            'AI Assistant',
            'Research',
            'Voice'
        ].includes(mode) && !(mode === 'Documents' && doc);

        $('dictate').hidden = $('mute').hidden = mode !== 'Voice';

        if (['AI Assistant', 'Research', 'Voice'].includes(mode)) {
            await messages();

            if (mode === 'Research') {
                notice(
                    'Prompts on this tab are sent to Brave Search and the configured AI provider.'
                );
            }

            if (mode === 'Voice') {
                notice(
                    'Dictation and speech depend on your browser; recognition may use its speech service. Dictated text is not sent to CAZORLA until you click Send.'
                );
            }
        }

        if (mode === 'Documents') {
            notice(
                'Selected document text is sent to the configured AI provider when you ask a question.'
            );

            const f = el('input');
            f.type = 'file';
            f.accept = '.pdf,.docx';
            f.setAttribute('aria-label', 'PDF or DOCX');

            w.append(
                f,
                button('Upload', async () => {
                    if (!f.files.length) {
                        throw Error('Select a file first.');
                    }

                    const d = new FormData();
                    d.append('file', f.files[0]);

                    await api('docs', 'POST', d);
                    await page(mode);

                    notice('Document uploaded. Select it below.');
                })
            );

            for (const d of await get('docs')) {
                const a = el('article');

                a.append(
                    el('strong', d.title),

                    button(
                        'Ask questions in a new chat',
                        async () => {
                            doc = d.id;
                            cid = null;
                            await page('Documents');
                            prompt.focus();
                        }
                    ),

                    button(
                        'Summarize in a new chat',
                        async () => {
                            doc = d.id;
                            cid = null;

                            await send(
                                'Summarize this document with its key points and cite page or paragraph labels.'
                            );
                        }
                    )
                );

                w.append(a);
            }

            if (doc) await appendDocMessages();
        }

        if (mode === 'Memory') {
            const n = el('textarea');

            n.placeholder =
                'Enter only information you approve for long-term memory';

            n.setAttribute('aria-label', 'Approved memory');

            w.append(
                n,

                button('Approve and save', async () => {
                    if (
                        !confirm(
                            'Save this note for recall and possible transmission to your AI provider?'
                        )
                    ) {
                        return;
                    }

                    await api('memory', 'POST', {
                        text: n.value
                    });

                    await page(mode);
                })
            );

            for (const m of await get('memory')) {
                const a = el('article', m.text);

                a.append(
                    el('br'),

                    button('Edit', async () => {
                        const v = window.prompt(
                            'Edit approved note',
                            m.text
                        );

                        if (v?.trim()) {
                            await api(
                                'memory/' + m.id,
                                'PUT',
                                { text: v }
                            );

                            await page(mode);
                        }
                    }),

                    button('Delete', async () => {
                        if (
                            confirm(
                                'Delete this memory? Existing chats are unchanged.'
                            )
                        ) {
                            await api(
                                'memory/' + m.id,
                                'DELETE'
                            );

                            await page(mode);
                        }
                    })
                );

                w.append(a);
            }
        }

        if (mode === 'Agent Workspace') {
            const g = el('textarea');
            g.placeholder = 'Describe a drafting or research task';
            g.setAttribute('aria-label', 'Task goal');

            w.append(
                g,

                button('Create plan', async () => {
                    notice('Requesting plan...');

                    await api('tasks', 'POST', {
                        goal: g.value
                    });

                    await page(mode);
                })
            );

            for (const t of await get('tasks')) {
                const a = el('article');

                a.append(
                    el('strong', `${t.status} · ${t.goal}`)
                );

                const p = el('div');
                markdown(p, t.plan);
                a.append(p);

                if (t.result) {
                    const r = el('div');
                    markdown(r, t.result);
                    a.append(r);
                }

                if (
                    ['failed', 'awaiting approval'].includes(t.status)
                ) {
                    for (const search of [false, true]) {
                        a.append(
                            button(
                                search
                                    ? 'Approve with web search'
                                    : 'Approve model only',

                                async () => {
                                    if (
                                        !confirm(
                                            search
                                                ? 'Approve sending this task goal to Brave Search?'
                                                : 'Approve model synthesis?'
                                        )
                                    ) {
                                        return;
                                    }

                                    const pending = api(
                                        `tasks/${t.id}/run`,
                                        'POST',
                                        {
                                            approved: true,
                                            search
                                        }
                                    );

                                    notice('Execution requested...');

                                    try {
                                        await pending;
                                    } catch (e) {
                                        await page(mode);
                                        throw e;
                                    }

                                    await page(mode);
                                }
                            )
                        );
                    }
                }

                w.append(a);
            }
        }

        if (mode === 'Settings') {
            const s = await get('settings');

            w.append(
                el(
                    'p',
                    `AI endpoint configured: ${s.configured ? 'yes' : 'no'} · Brave key configured: ${s.search ? 'yes' : 'no'}. Configuration is not a live connection test.`
                ),

                button('Sign out', async () => {
                    await api('logout', 'POST');
                    location.reload();
                })
            );
        }
    }

    async function appendDocMessages() {
        if (cid) {
            for (const x of await get('chats/' + cid)) {
                card(x);
            }
        }
    }

    async function send(text, edit) {
        if (controller || !text.trim()) return;

        controller = new AbortController();

        const signal = controller.signal;

        $('stop').disabled = false;
        notice('');

        let answer = '';
        let complete = false;

        try {
            if (!cid) {
                cid = (
                    await (await api('chats', 'POST')).json()
                ).id;
            }

            const r = await api(
                `chats/${cid}/generate`,
                'POST',
                {
                    text,
                    model: $('model').value,
                    edit,
                    doc: mode === 'Documents' ? doc : null,
                    research: mode === 'Research'
                },
                signal
            );

            if (edit) {
                for (const n of w.querySelectorAll('article')) {
                    if (
                        n.classList.contains('user') ||
                        n.classList.contains('assistant')
                    ) {
                        n.remove();
                    }
                }
            }

            card({ role: 'user', text }, false);

            const out = card(
                { role: 'assistant', text: '' },
                false
            );

            const reader = r.body.getReader();
            const decoder = new TextDecoder();

            let buf = '';

            while (true) {
                const x = await reader.read();

                if (x.done) break;

                buf += decoder.decode(x.value, {
                    stream: true
                });

                const lines = buf.split('\n');
                buf = lines.pop();

                for (const line of lines) {
                    const ev = JSON.parse(line);

                    if (ev.error) {
                        throw Error(ev.error);
                    }

                    if (ev.delta) {
                        answer += ev.delta;
                        out.textContent = answer;
                    }

                    if (ev.done) {
                        complete = true;
                    }
                }
            }

            if (!complete) {
                throw Error(
                    'Stream ended early. Retry from chat history.'
                );
            }

            if (mode === 'Voice' && answer) {
                speak(answer);
            }

        } catch (e) {
            if (e.name === 'AbortError') {
                notice(
                    'Stopped receiving. A response completed before cancellation may already be saved.'
                );
            } else {
                notice(e.message);
            }

        } finally {
            controller = null;
            $('stop').disabled = true;

            if (complete) {
                prompt.value = '';
            }

            const note = $('notice').textContent;

            if (mode === 'Documents') {
                await page(mode);
            } else {
                await messages();
            }

            if (note) notice(note);

            await list();
        }
    }

    $('composer').onsubmit = safe(async e => {
        e.preventDefault();
        await send(prompt.value);
    });

    $('stop').onclick = () => controller?.abort();

    $('new').onclick = safe(async () => {
        if (controller) return;

        cid = null;
        doc = null;
        prompt.value = '';

        await page('AI Assistant');
        prompt.focus();
    });

    for (const b of $('nav').children) {
        b.onclick = safe(() => page(b.textContent));
    }

    let debounce;

    $('filter').oninput = () => {
        clearTimeout(debounce);
        debounce = setTimeout(safe(list), 250);
    };

    $('dictate').onclick = safe(() => {
        const SR =
            window.SpeechRecognition ||
            window.webkitSpeechRecognition;

        if (!SR) {
            throw Error(
                'This browser does not support speech recognition. Try a supported browser or type your message.'
            );
        }

        if (record) {
            record.stop();
            return;
        }

        const s = new SR();

        s.lang = document.documentElement.lang || 'en';

        s.onstart = () => {
            $('dictate').textContent = 'Stop listening';
            notice('Listening...');
        };

        s.onresult = e => {
            prompt.value = (
                prompt.value + ' ' +
                e.results[0][0].transcript
            ).trim().slice(0, 12000);

            notice('Review your transcript, then send.');
        };

        s.onerror = e => {
            notice(`Microphone or recognition error: ${e.error}`);
        };

        s.onend = () => {
            record = null;
            $('dictate').textContent = 'Dictate';
        };

        s.start();
        record = s;
    });

    $('mute').onclick = () => {
        window.speechSynthesis?.cancel();
    };

    safe(async () => {
        const s = await get('settings');

        $('model').replaceChildren(
            ...s.models.map(m => el('option', m))
        );

        await page(mode);
        await list();
    })();
}
