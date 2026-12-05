# Free online translation services

Checked on 2026-12-05. Existing installations keep the AI engine until the user explicitly changes it.

## Decision: one free AI service, not a private-service imitation

The Immersive Translate picker is useful as a UX reference, but its Free Translation Service is not a public third-party API:

- Its release repository says the extension is not open source and does not contain its source code.
- Its service documentation lists providers users configure themselves, while its membership agreement says the real-time model catalog is shown inside the product and may change.
- The membership agreement limits service use to the purchasing account holder and personal non-commercial use; it does not grant redistribution, shared-key or batch-integration rights.

Translate Anywhere therefore does not extract its extension endpoint, token, login state or account quota. It uses the organic parts of that experience—service selection, a short live model list, automatic best-available selection and explicit data handling—with public services intended for integrations.

## Selected services

| Service | Credentials / limits | Decision |
| --- | --- | --- |
| [AI Horde](https://raw.githubusercontent.com/Haidra-Org/AI-Horde/main/README.md) | Public OpenAI-compatible text API; anonymous key `0000000000`; lowest-priority community queue; worker/model availability varies | **Implement.** Free hosted AI translation without a personal API key. Only a short filtered set of translation-suited model families is offered. |
| Google Translate website endpoint | Anonymous unofficial endpoint; no published quota, availability commitment or supported integration contract | Keep as **experimental** for compatibility. It is never used as an automatic fallback for another service. |
| [MyMemory](https://mymemory.translated.net/doc/spec.php) | Documented anonymous API; 5,000 chars/day; 50,000 chars/day when a valid contact email is sent; 500 UTF-8 bytes/request | Keep and strengthen it with an optional, privately stored contact email. Its retention/sharing policy still applies. |

### AI Horde data path

AI Horde is a distributed service. The Horde queues a request, assigns it to a volunteer worker and returns the response through its public [OpenAI-compatible endpoint](https://haidra-org.github.io/AI-Horde/how-to/add_chat_to_a_frontend/). Its own documentation says an anonymous request uses the public sentinel key and may be restricted under load. The [prompt-provenance reference](https://raw.githubusercontent.com/Haidra-Org/AI-Horde/main/docs/reference/prompt_provenance.md) confirms that workers receive the request messages.

This extension:

- sends only the selected source text and the translation instructions;
- never reads or sends a VS Code language model, Copilot account, HTTP-provider API key, cookie or login token;
- does not send link targets, setting IDs or dictionary/API credentials;
- identifies itself with `X-Title: Translate Anywhere`;
- streams the result when the service returns server-sent events;
- keeps the model list in memory for 60 seconds and the translation cache in memory for up to 300 entries;
- never silently changes to Google, MyMemory or a personal AI model when a request fails.

The volunteer-worker design is the important privacy trade-off: **AI Horde is unsuitable for confidential material, source code or credentials.** The sidebar shows a short disclosure next to the explicit Allow button before access is granted; changing a setting never opens a modal consent dialog.

### Dynamic AI model picker

The sidebar reads `GET https://oai.aihorde.net/v1/models` without waiting for it: it shows the last result and offers **Refresh**. It keeps:

- Qwen, Gemma, GLM, DeepSeek and Mistral models, which are instruction-tuned and multilingual;
- except uncensored, abliterated, role-play, NSFW and debug variants;
- whose workers accept the requested 1,024 output tokens. Tiny models (0.6B–2B) advertise only a few hundred and drop out.

Models with larger output limits are listed first. The default is **Best available model (automatic)**: a request offers the first five and AI Horde chooses whichever has an eligible worker. A user can instead pin one listed model. If no worker serves it any more, translation fails with AI Horde's error instead of switching to an unrelated model.

## Candidates checked and not added

| Candidate | Finding on 2026-12-05 | Decision |
| --- | --- | --- |
| Immersive Translate hosted free models | No public endpoint, SDK or third-party reuse grant; catalog/account behavior is application-internal | Do not extract or proxy it. |
| Pollinations Classic | Public no-signup text API, but free use is one request at least 45 seconds apart and 100/day | Too slow for interactive and page translation. |
| Lingva public instances | The documented REST API exists, but all eight listed instances (including the official domain) returned 403/404/502/503/504 or a TLS failure from this environment | Excluded as an unreliable copy of the Google path with another operator in the data flow. |
| LibreTranslate public mirrors | Official docs list two keyless community mirrors; both returned 403 from the tested network. The managed service requires a key | Excluded from the default list. Self-hosting remains appropriate as a local/private deployment, not a guaranteed public service. |
| Apertium | The official public API answered in 1.4 seconds, but its live pair list has no Chinese target and narrow coverage for the extension's 20-language interface | Not useful enough for the default audience. |
| Hugging Face Inference Providers | Current docs require a Hugging Face token and pay-go/included-credit billing | Already covered by the user's AI/API engine, not a personal-key-free Online service. |
| OpenRouter `:free`, DeepL API Free | Free models/allowances exist, but an account and API key are required | Already covered by the AI/API engine; not a token-free Online service. |

MyMemory and AI Horde are therefore the documented high-value additions: one mature traditional service with a larger official anonymous allowance, and one genuinely free hosted AI service.

## How to use it

1. Open **Translate Anywhere → Translation → Online**.
2. Choose a service (listed in this order; Google stays the default for compatibility with earlier versions):
   - **Google Translate (experimental)** for the existing unofficial direct endpoint. It is often unreachable in mainland China and behind some corporate proxies; use MyMemory or AI Horde there.
   - **MyMemory** for the documented traditional API. The optional **Contact email** button raises its documented daily allowance; the address is kept in VS Code Secret Storage and is not synced.
   - **AI Horde (free community AI)** for short, non-confidential selections. Select **Best available** or pin an active model. **Not recommended for full-page translation:** volunteer-worker queues can be long, the 60-second limit includes queue wait, and long-paragraph quality varies.
3. Read the short service-specific disclosure in the sidebar and click the explicit **Allow <service>** button. Switching the engine or service is non-modal and grants nothing. Permission is separate for each service and local to the VS Code profile.
4. Use a public sample sentence first. For full-page translation, prefer a reachable Google/MyMemory service or your chosen AI provider rather than AI Horde. Do not send confidential workplace text, source code or credentials to public services.
5. **Revoke permission** cancels active/queued Online work and clears its memory-only translation cache. Text already sent cannot be recalled.

## Runtime guarantees and limitations

- Fixed HTTPS endpoints, no cookies, no redirects and no extension-owned relay or backend.
- AI Horde uses the service's documented public anonymous key, not a shared private secret and not a user key.
- No silent fallback between AI Horde, Google, MyMemory or the personal AI engine.
- Each service requires separate local consent. Syncing settings never grants it.
- AI Horde has a 60-second total timeout including queue wait; Google/MyMemory retain the 30-second limit. Both the sidebar disclosure and the AI Horde timeout error explain the queue limitation and recommend short selections instead of full-page translation. The extension does not silently extend the timeout.
- Two active Online translations, up to 24 queued. Engine, service, model, source, target or permission changes cancel work and clear translation results.
- MyMemory still splits at paragraph boundaries and 500 UTF-8 bytes. A configured contact email is attached as the documented `de` parameter.
- AI Horde translates the whole text in one request, so paragraphs keep their context. It uses the AI engine's prompts plus an explicit no-JSON instruction. The response is received as a stream but shown only after it is complete and checked: it must contain text and is bounded to 6,000 characters. Workers vary, so leaked `</think>` reasoning is removed and double-encoded UTF-8 is repaired when it decodes cleanly. A complete `{"text":"…"}` object (optionally fenced as JSON) is unwrapped before echo checks; malformed or other JSON objects are retried, not rendered as translation. Replies that only echo instructions, return a whole sentence untranslated or copy placeholder tag names instead of numbered tags are also retried before an error is shown.
- Service output is rendered as text, never HTML.
- Community model quality, worker availability, quota and latency are not guaranteed. A free hosted service is not equivalent to a contractual SLA.

## Verification

Synthetic, non-confidential live checks on this machine:

| Service | Input path | Result |
| --- | --- | --- |
| AI Horde | OpenAI-compatible model list + streaming `Qwen/Qwen4-35B-A3B` | 6.46 s; preserved `src/models.ts`, `parseStoredModels` and `npm test` correctly in Chinese. |
| AI Horde | Earlier non-streaming diagnostic | 4.7–5.7 s for two short technical translations. |
| AI Horde | 1.0.0 path: automatic model set, then three pinned `Qwen/Qwen4-35B-A3B` requests | 3.6–21 s including queue wait; all correct. Raw samples showed the worker quirks handled above, plus `429` "2 per 1 second", which the existing backoff retries. |
| Apertium | English → Spanish | 200 response in 1.4 s, but unsuitable for the extension's Chinese-focused defaults. |
| Lingva | Nine documented/known instances | 403/404/502/503/504/TLS failure; rejected as a built-in service. |
| LibreTranslate mirrors | Two officially listed keyless mirrors | 403; rejected as a built-in service. |

Automated checks do not contact translation services:

```powershell
npm.cmd test
python tools\panel-test.py
python tools\panel-test.py --zh
python tools\panel-test.py --de
python tools\ui-dom-test.py
node tools\privacy-audit.js --source-only
node tools\package.js
```

## Sources

- [Immersive Translate repository statement](https://raw.githubusercontent.com/immersive-translate/immersive-translate/main/README_english.md)
- [Immersive Translate service/API guidance](https://immersivetranslate.com/en/docs/services/)
- [Immersive Translate membership agreement](https://immersivetranslate.com/en/docs/MEMBERSHIP-TERMS/)
- [AI Horde README and public anonymous API](https://raw.githubusercontent.com/Haidra-Org/AI-Horde/main/README.md)
- [AI Horde browser integration guide](https://haidra-org.github.io/AI-Horde/how-to/add_chat_to_a_frontend/)
- [AI Horde chat front API reference](https://haidra-org.github.io/AI-Horde/reference/chat_front/)
- [AI Horde prompt provenance](https://raw.githubusercontent.com/Haidra-Org/AI-Horde/main/docs/reference/prompt_provenance.md)
- [AI Horde service limits](https://haidra-org.github.io/AI-Horde/reference/service_limits/)
- [Pollinations Classic API](https://raw.githubusercontent.com/pollinations/pollinations/master/APIDOCS.md)
- [Lingva REST API and instance list](https://raw.githubusercontent.com/TheDavidDelta/lingva-translate/main/README.md)
- [LibreTranslate public mirrors](https://docs.libretranslate.com/community/mirrors/)
- [Apertium public pair list](https://apertium.org/apy/listPairs)
- [MyMemory API specification](https://mymemory.translated.net/doc/spec.php)
- [MyMemory usage limits](https://mymemory.translated.net/doc/usagelimits.php)
- [MyMemory terms and privacy policy](https://mymemory.translated.net/terms-and-conditions)
- [Hugging Face Inference Providers authentication](https://huggingface.co/docs/inference-providers/index)
- [OpenRouter free-model limits](https://openrouter.ai/docs/api-reference/limits)
- [DeepL API key management](https://developers.deepl.com/docs/admin/managing-api-keys.md)
