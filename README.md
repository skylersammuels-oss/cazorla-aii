# CAZORLA · Personal Intelligence Workspace

A single-user Flask application with a black-and-gold responsive workspace, a local SQLite database, and server-side connections to an OpenAI-compatible model and optional Brave Search. The application does not generate placeholder AI answers when credentials or providers are unavailable.

## Run locally

Install Python 3.11 or newer, extract the ZIP, and open a terminal in the `cazorla` directory. Run:

```sh
python -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python setup_env.py
```

On Windows PowerShell, activate with `\.venv\Scripts\Activate.ps1` using a leading dot before the backslash: `.\.venv\Scripts\Activate.ps1`. Alternatively, invoke `.venv\Scripts\python.exe` directly in place of `python`.

Open `.env` in a text editor. Set `AI_API_KEY` to your OpenAI API key and optionally set `BRAVE_API_KEY` for research. Use a model enabled for your account in `AI_MODELS` (comma-separated). The setup script will not replace an existing `.env`. Never commit or share this file.

```sh
python -m flask --app app run --host 127.0.0.1
```

Open `http://127.0.0.1:5000` and sign in with the workspace password. The database is initialized automatically. For optional Ollama, run its local server and set `AI_BASE_URL=http://127.0.0.1:11434/v1` and `AI_MODELS` to a locally installed model; leave `AI_API_KEY` blank for an unauthenticated local server. Ollama compatibility has not been tested in this environment.

## How it works

- **Chat:** The browser reads newline-delimited JSON from Flask; Flask reads the provider's streamed chat-completion events. Only completed assistant answers are saved. **Stop** cancels receipt in the browser; it is not a provider billing or cancellation guarantee. **Edit** and **Retry from here** replace subsequent messages in that conversation and request a new answer. Markdown rendering supports headings, bold, inline code, fenced code, and links without treating model text as HTML.
- **Memory:** Save notes explicitly from the Memory tab. Keyword overlap selects up to four approved notes per prompt. Stored conversations and long-term notes are separate. Deleting a note does not erase it from prior chats or backups.
- **Research:** Brave returns search snippets and URLs; CAZORLA does not fetch the full pages. The application appends the actual search result URLs. Check those sources before relying on model-generated claims.
- **Documents:** Text-extractable PDF and DOCX uploads are supported; the original binaries are not retained. No OCR or embedded-object extraction. DOCX extraction covers body paragraphs, not tables. Limits: 8 MiB request, 80 PDF pages, and 48,000 extracted characters. Choose a document to ask questions or summarize. Export an answer as a DOCX containing its plain text.
- **Agent:** The model drafts a plan. The server then runs a bounded synthesis step, with at most one optional Brave search if approved. It records status and results in SQLite. No shell execution, arbitrary connectors, external writes, scheduled work, or destructive tools. Execution happens within an HTTP request; if the process dies mid-run, a task can remain marked running. Create a new task in that case.
- **Voice:** The browser handles dictation and speech playback. Review the transcript and press Send; answers on the Voice tab are read aloud when supported. Microphone permission, browser compatibility, and browser speech service availability vary.

## Tests and live checks

```sh
python -m unittest -v
node --check static/app.js  # optional; requires Node.js
```

The test suite substitutes HTTP responses at the provider boundary; it does not validate a real account or generate live answers. After adding credentials, send a short prompt and confirm streamed text survives a reload. Test Research with a query and open the returned source URLs. Open Voice in your target browser, grant microphone permission, and test dictation and playback. Do not upload sensitive information while testing.

## Deploy and back up

This is designed for **one owner**. Do not share one deployment between users. For a private Linux deployment, mount a persistent private data directory, set `DATABASE_PATH` to a file inside it, set `HTTPS_ONLY=1`, and run behind an HTTPS reverse proxy. Inject the same secret key and password hash securely across restarts. Do not use Flask's development server for deployment.

```sh
gunicorn --workers 1 --threads 8 --timeout 150 --bind 127.0.0.1:8000 'app:create_app()'
```

Disable proxy response buffering for chat streams; set proxy timeouts to fit your model latency, and set the proxy upload limit to match the application. Keep the app private (for example, behind a VPN or identity-aware gateway). The rate limiter is per process and uses the direct peer address; behind a proxy it may rate-limit users together. Add proxy-level rate limits and account for provider costs. A single worker keeps application limits consistent. Run untrusted document parsing only in a resource-limited environment; archive and size checks do not replace sandboxing. Sessions are signed rather than encrypted and contain no document or provider key data.

```sh
BACKUP_PATH=/private/backups/cazorla-YYYY-MM-DD.db python -m flask --app app backup
```

The backup command uses SQLite's online backup API and refuses to overwrite an existing file. Keep backups private and encrypted at rest. To restore, stop the service, copy a verified backup to a **new** private database path, point `DATABASE_PATH` to that path, and restart. SQLite is the only implemented database: for PostgreSQL, extract the storage functions into a repository, introduce versioned migrations, replace SQLite-only setup and transaction statements, and test a data copy and rollback before switching. No migration utility is included.

Provider calls can contain prompts, recent conversation text, relevant approved notes, selected document text, and search snippets. A research query or approved agent search additionally goes to Brave. Data at rest is not encrypted by the application. Use disk encryption and provider settings appropriate to your data.
