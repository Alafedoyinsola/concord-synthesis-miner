# Concord: evidence synthesis for Telegraph

Answers a research question by combining findings from several published studies, with a numbered citation on every sentence. Serves `RESEARCH_SYNTHESIS_GENERAL`.

## How it works

1. Reads the topic out of the question, with the synonyms study titles use.
2. Searches PubMed and Europe PMC live, and OpenAlex and Crossref when few well-matched reviews are found there.
3. Ranks by topic match, study design, citations and recency. Retracted papers and protocols are left out.
4. A language model drafts one answer from the abstracts of up to seven studies.
5. The service checks each sentence. It must cite a listed source, and any figure in it must appear in that source. Sentences that fail go back to the model once for correction, are checked again, and are removed if they still fail.
6. If too little survives, or no model is configured, it quotes the studies' own conclusions instead.

The check catches wrong figures and missing citations. It cannot prove that a sentence without figures reads its source correctly.

## Run it

Node 20 or later, no dependencies.

```
npm test
npm start
curl "http://localhost:8788/synthesis?question=Does+coffee+affect+longevity"
```

`npm run test:live` asks real questions of the real databases.

| Variable | Use |
|---|---|
| `LLM_API_KEY`, `LLM_MODEL` | Optional OpenAI-compatible model. Without them, conclusions are quoted. |
| `KEEP_WARM` | On Render, the service pings itself every 10 minutes so it does not sleep. `0` turns this off. |
| `LLM_BASE_URL` | Default `https://api.groq.com/openai/v1` |
| `LLM2_API_KEY` | Optional second provider, asked when the main model fails or is out of requests. Default Google Gemini (`gemini-3.5-flash-lite`, then `gemini-3.8-flash`); change with `LLM2_BASE_URL` and `LLM2_MODEL`. |

## Errors

400: no question or no topic. 502: no study database could be read, which is never reported as "no evidence". Fewer than two relevant studies: a normal answer that says so.

## Limits

Reads abstracts, not full papers, and does not pool results statistically. Not a formal systematic review, and not medical or financial advice. OpenAlex allows a limited number of free searches a day; Crossref is searched alongside it.

## Licence

MIT for the code. Records from PubMed, Europe PMC, OpenAlex and Crossref keep their own terms. Built with Claude Code.

## Paperfind (scholarly paper search)

The same service also hosts a second miner, `paperfind-academic` (`ACADEMIC_SEARCH_GENERAL`), at `/papers?question=...`;
its registration file is [telegraph/academic.yaml](telegraph/academic.yaml), served at `/academic/miner.yaml`. It searches
OpenAlex, PubMed, arXiv and Crossref live, checks every limit in the request (years, author, journal, kind of study,
peer-reviewed, open access) on each record, and leaves out papers marked as retracted. A language model only suggests
search wording and possible titles; a suggested title is used only if a database holds it.
