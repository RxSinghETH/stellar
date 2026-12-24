# For agents and judges

Needs Node 22.18 or later. Rust is only needed for the contract tests.

| Goal | Command | Takes |
|---|---|---|
| See the product work on Stellar testnet | `npm ci && npm run demo` | about 2.5 minutes |
| Use the web app | `npm ci && npm run dev`, then http://localhost:5178/#/convert | a practice batch is 90 seconds |
| Unit tests, lint and types | `npm test && npm run check` | seconds |
| Contract tests | `npm run test:contracts` | under a minute after building |
| Check that the tests catch planted bugs | `python3 tools/plant_bugs.py` | about 1.5 minutes |
| Measure real mainnet costs | `npm run compare` | seconds |
| Settle a full batch of 32 orders on testnet | `node scripts/stress.ts` | about 4 minutes |

No keys, wallet or environment variables are needed. The demo makes its own testnet accounts and its own desk.

- The rules: `docs/SPEC.md`. The code follows it line by line. Change both together.
- The contract: `contracts/midfix/src`. `math.rs` is pure pricing, `lib.rs` is everything that touches money.
- Shared TypeScript lives in `sdk/src`, with its tests beside it. The app and the scripts only use it.
- Pricing changes must also go into `tools/reference.py`, then run `python3 tools/make_vectors.py`.
- `deployments/testnet.json` holds the addresses. `npm run deploy` replaces them and needs the Wasm files from
  `stellar contract build --manifest-path contracts/Cargo.toml`.
