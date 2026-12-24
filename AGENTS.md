# For agents and judges

Needs Node 22.18 or later. Rust is only needed for the contract tests.

| Goal | Command | Takes |
|---|---|---|
| See the product work on Stellar testnet | `npm ci && npm run demo` | about 2.5 minutes |
| Use the web app | `npm ci && npm run dev`, then open http://localhost:5178 | one batch is 5 minutes |
| Contract tests | `cargo test --manifest-path contracts/Cargo.toml` | under a minute after building |
| Page tests and build | `npm test && npm run build` | seconds |
| Compare real mainnet costs | `node scripts/compare.ts` | seconds |
| Check that the tests catch planted bugs | `python3 tools/plant_bugs.py` | about 1.5 minutes |
| Settle a full batch of 32 orders on testnet | `node scripts/stress.ts` | about 4 minutes |

No keys, wallet or environment variables are needed. The demo makes its own testnet accounts and its own desk.

- The rules: `docs/SPEC.md`. The code follows it line by line. Change both together.
- The contract: `contracts/midfix/src`. `math.rs` is pure pricing, `lib.rs` is everything that touches money.
- Pricing changes must also go into `tools/reference.py`, then run `python3 tools/make_vectors.py`.
- `deployments/testnet.json` holds the live addresses. `npm run deploy` replaces it and needs the built Wasm files
  (`stellar contract build --manifest-path contracts/Cargo.toml`).
