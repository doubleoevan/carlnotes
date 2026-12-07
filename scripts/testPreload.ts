// bunfig.toml loads this before every bun test run. a run without Doppler gets a test key ring, so private text and
// the encrypted column types work in every test, and a test that needs no ring or another one sets ENCRYPTION_KEYS
// and restores it
Bun.env.ENCRYPTION_KEYS ??= `test:${Buffer.alloc(32, 3).toString("base64")}`
