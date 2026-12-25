# Security model

## What a proof shows

At a moment nobody could predict, the miner produced 16 random pieces of a sealed copy that is tied to its key, within 4 seconds.

## Attacks and what happens

| Attack | Result | Test |
| --- | --- | --- |
| One copy, many identities (solana#9772) | Copies differ in every node. Rejected | `core/tests/attacks.rs` |
| Store the public blocks unsealed | Rejected at sealing | same |
| Seal with less work | Rejected at sealing | same |
| Seal junk | Rejected at sealing | same |
| Replay an old proof | Fails on the new seed | same |
| Drop 10% of a copy | Caught in about 81% of epochs | same |
| Answer late, replay a login, bad payout address | Rejected | `test/chain/e2e.mjs` |
| Change the seed or a recorded result | Refused by the program | `test/chain/program.mjs` |
| Send the token's fees elsewhere, swap accounts, claim twice | Refused by the fee program | `test/chain/fees.mjs` |
| Set a program up before we do | Refused, only the deploying key can | `test/chain/deploy.mjs` |
| Crash or run twice while paying | Each payment is made at most once | `test/chain/payer.mjs` |

### Delete the copy and rebuild it when asked

Rebuilding from nothing is one long sequential chain: 65 million hash steps for an 8 MiB segment. At 60 ns a step, our estimate for a server CPU with SHA instructions, that is about 4 seconds, so it does not reliably fit in the window.

A cheater who keeps part of the copy can answer in time. There the protection is cost. `cargo run --release --example regen -- 13 8000` prints it. At $0.01 per core hour and $0.02 per GB month:

| Kept | Cost of recomputing against disk saved |
| --- | --- |
| 0% | 534x |
| 25% | at least 301x |
| 50% | at least 9x |
| 75% | at least 2x |
| 90% | about the same |

Deleting never pays. The most anyone can shave without losing money is around a tenth of a copy, worth a fraction of a cent a month.

### Many identities

Pay follows bytes proven, so splitting one disk across a thousand keys earns the same as one key. Phones that pass hardware attestation have their own share of each epoch (80% by default), which servers cannot enter: the phone's security chip signs that the app is ours, unmodified, on a locked device.

## What you trust us with

- **Choosing segments.** The list is chained into one hash on chain. Every segment can be compared with any Solana RPC.
- **Reporting results.** The server receives the proofs. It cannot credit a miner without a valid proof while the proofs are kept (288 epochs), because `verify` recomputes them. It could ignore a miner's answer. That miner would see it.
- **The money.** The treasury is a wallet the operator holds the key to, not a contract. The operator can move SOL out of it at any time, and miners are paid only while it has a balance. Amounts already earned but not yet paid are a record in the app, not a claim on chain. Every payment that was made is a public transfer.
- **The limits.** The daily limit and the limit per miner are rules of the app. `verify` recomputes them for any epoch.
- **Being online.** The app sends the payments. If it stops, they stop.

## The fee program

- Anyone can claim, split and burn. The receivers are read from the program's settings, not from the caller.
- It keeps nothing but the rent of its own address. A split pays out all of the rest in the same transaction.
- The operator's key can change the receivers and shares, sign any call as the program's address, and close it.
- Raydium's programs can be upgraded by Raydium. A claim that would cost the program's address SOL is refused.

## The storage program

- It records seeds, segments and results. It holds no SOL and moves none.
- While a program has an upgrade authority, that key could replace it. This holds for both programs. `solana program show <program id>` shows whether the authority still exists.
- No external audit has been done.

## Not yet covered

- iPhones and browsers have no equivalent of Android's hardware statement here, so they share the open part of each epoch, and get one first payment per network address a day.
