# Replicators

In 2019 Solana listed seven core inventions. [Number seven was Replicators](https://x.com/solana/status/1171170446097539072), later renamed Archivers: ordinary devices that store pieces of the ledger, prove they still have them, and get paid. It was [partly built, never finished](https://docs.anza.xyz/proposals/ledger-replication-to-implement), and [removed in 2020](https://github.com/solana-labs/solana/pull/9992).

This is that system, rebuilt to run on Solana today.

## What is here

| Folder | What it is |
| --- | --- |
| `upstream/` | Solana's original Archiver code from tag v1.1.23, unchanged, with hashes |
| `core/` | Sealing, proving and verifying, in Rust. Compiles to WebAssembly for phones and browsers |
| `program/` | The on-chain program, descended from Solana's storage program |
| `fees-program/` | The on-chain program that holds the token's fee rights |
| `programs/` | Both programs as they are deployed, with their SHA-256 |
| `lib/` | Block packing, payout maths, the miner. Shared by everything below |
| `server/` | Fetches blocks, hands out segments, runs epochs, sends payouts |
| `admin/` | Commands for running it |
| `cli/` | A command line miner, and the checker |

It is a fork of Solana's Archiver subsystem, not a fork of the Solana chain. It has no chain of its own: it stores mainnet blocks and pays on mainnet.

## What changed from the original

| Original | Here |
| --- | --- |
| A copy could be re-created on demand from the public ledger ([#9772](https://github.com/solana-labs/solana/issues/9772)) | Each 1 KiB node is masked by a slow hash chain over sealed nodes before it. See [SECURITY.md](SECURITY.md) |
| The check that a proof is recent was a TODO | The program reads the seed from `SlotHashes` itself |
| A proof was one hash, checkable only by re-encrypting the segment | Merkle openings that anyone can check in milliseconds |
| Rewards from inflation | Rewards from the token's trading fees, 1% of volume, paid in SOL |

## How it works

1. Finalized mainnet blocks are packed into segments. The layout is fixed, so fetching the same slots from any Solana RPC gives the same fingerprint.
2. A miner downloads a segment, checks it, and seals it into a copy unique to its key.
3. It commits to the copy. A later blockhash picks 64 places, and the miner proves each was sealed correctly.
4. Every 5 minutes the program takes a new seed from Solana. Each miner is asked at a random moment in the next 10 seconds, and has 4 seconds to answer 8 questions for every copy.
5. The results and the payout list are recorded on chain, then the treasury pays each wallet with a plain SOL transfer. The transfer's note names the epoch, so any payment can be traced to the proofs behind it.
6. Anyone can read a stored block at `/api/blocks/:slot`. It is served from a miner's copy and checked on the way.
7. Apps read the same blocks through a Solana RPC at `/rpc`. It answers `getBlock`, `getBlocks`, `getBlocksWithLimit`, `getFirstAvailableBlock`, `getSlot`, `getHealth` and `getGenesisHash`, so `new Connection('https://replicators.network/rpc')` works in web3.js.
8. `/live` is an app built on that RPC. It reads the newest blocks in the browser and stacks every transaction by the program it used.
9. `/data` is the same blocks as training data for AI: JSON lines, one decoded transaction in each row, with a plain sentence. `load_dataset("json", data_files="https://replicators.network/data/latest.jsonl.gz")` opens the newest file, and `/data/index.json` lists them all.
10. AI agents read blocks over MCP at `/mcp`, with no key. The tools are in `server/mcp.js`, and `/llms.txt` and `/skill.md` tell an agent how to use them.

## Payments

- **First payment.** When a miner's first copy is accepted, its wallet is sent the smallest amount a new Solana wallet can hold. Once per wallet and once per miner.
- **Then every 5 minutes**, by how much data was proven. Small amounts add up until they reach 0.00005 SOL.
- **At most 10 SOL a day**, spread over the day. Each epoch gets an even part of what is left, never more than twice an even slice, and never more than 1/288 of the treasury.
- **At most 0.1 SOL a day for one miner**, multiplied by its boost. What that holds back stays in the treasury.
- **Up to 10 browsers for one wallet.** Phones with the app are counted separately.

### Holding the token

Miners whose payout wallet holds the token get a bigger share of each round.

| Coins held | Weight of each proven byte |
| --- | --- |
| 100,000 | 1.25x |
| 500,000 | 1.5x |
| 1,000,000 | 2x |
| 5,000,000 | 3x |

Balances are read every round and the smaller of the last two readings counts, so the same coins cannot serve two wallets. The boost moves shares inside a round. It never changes the round's budget. Every reading is published with the round, and `verify` recomputes every boost and share.

The miners' treasury is a Solana wallet. Its address is in `/api/stats`, and every payment it makes is public.

## Fees

The token trades on Raydium. Its fee rights belong to an address of the program in `fees-program/`, which has no private key. Anyone can call three things:

- **Claim** signs Raydium's own claim calls, and only when the money lands in the program's own accounts.
- **Split** pays out everything at once, by the shares in the program's settings. The miners' part goes to the miners' treasury.
- **Burn** destroys the coins that the locked liquidity earned.

The app does all three every minute.

## Run it

Set `MONGO_URL`, `RPC_URL` and `DEV_PRIVATE_KEY` and start with `npm start`. The app puts both programs on chain, sets them up and prints what needs SOL. An interrupted deploy goes on where it stopped. After that `DEV_PRIVATE_KEY` can be removed. A newer build in `programs/` goes on chain only with `UPGRADE_PROGRAMS=1`.

## Check it yourself

```
npm install
node cli/index.js verify --rpc <any Solana RPC>
node cli/index.js check-segment --segment 0 --rpc <any Solana RPC>
```

`verify` reads the program's logs and the payment transactions from Solana, recomputes every proof, the budget and every payment, and compares.

## Mine

```
node cli/index.js mine --payout <your wallet>
```

## Build and test

```
npm run build:core                      # core.wasm, needs Rust with wasm32-unknown-unknown
cd core && cargo test --release         # attacks on the sealing
npm test                                # phone verification, payout rules
node test/chain/mainnet.mjs <solana bin dir> <work dir>      # copies Raydium's programs from mainnet, once
EMPTY=1 test/chain/validator.sh <solana bin dir> <work dir>  # local Solana without our programs
node test/chain/deploy.mjs http://127.0.0.1:8899 <mongo url> # the app deploys itself, under crashes
node test/chain/fees.mjs http://127.0.0.1:8899 <mongo url> <work dir>
node test/chain/launch.mjs http://127.0.0.1:8899 <mongo url>
node test/chain/payer.mjs http://127.0.0.1:8899 <mongo url>  # payments under crashes
node test/chain/e2e.mjs <solana bin dir> <work dir> <mongod>
test/chain/validator.sh <solana bin dir> <work dir>          # local Solana with the storage program
node test/chain/program.mjs http://127.0.0.1:8899 <program id> <work dir>/auth.json
node test/chain/load.mjs <solana bin dir> <work dir> <mongod> 200
```

Both programs build to the same bytes as in `programs/` with `solana-verify build`, run in `program/` or `fees-program/`.

Settings with their defaults are in `server/config.js`.

Apache License 2.0. See [NOTICE](NOTICE).
