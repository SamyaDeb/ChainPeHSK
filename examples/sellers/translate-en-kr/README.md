# translate-en-kr (example seller backend)

A stub EN→KR "translation" backend (fixed Korean text) used by the Phase 2 e2e. The `chainpe` CLI proxies it:

```bash
node examples/sellers/translate-en-kr/server.mjs 9001
chainpe start --config examples/sellers/translate-en-kr/chainpe.config.json --local-env .data/local-env.json
```

The e2e scripts copy `chainpe.config.json` into `.data/` before `chainpe register` writes the `agentId`, so this
tracked file stays generic. Adding a seller is config only: a new folder with a backend and a `chainpe.config.json`.
