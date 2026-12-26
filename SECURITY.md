# Security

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

Rebuilding from nothing is one long sequential chain: 65 million hash steps for an 8 MiB segment. At 60 ns a step, our estimate for a server CPU with SHA instructions, that is about 4 seconds, the whole of the window, before a single answer is sent.

Keeping only part of the copy means recomputing the rest in every round. `cargo run --release --example regen -- 13 8000` prints it. At $0.01 per core hour and $0.02 per GB month:

| Kept | Cost of recomputing against disk saved |
| --- | --- |
| 0% | 534x |
| 25% | at least 301x |
| 50% | at least 9x |
| 75% | at least 2x |
| 90% | about the same |

Storing the copy is the cheapest way to answer.

### Many identities

Pay follows bytes proven, so splitting one disk across a thousand keys earns the same as one key. Phones that pass hardware attestation have their own share of each epoch (80% by default), which servers cannot enter: the phone's security chip signs that the app is ours, unmodified, on a locked device. At most three phones per wallet, per internet connection and per phone certificate draw from it. Any more earn like every other device. A guard looks for farms every minute. More than ten phones behind one certificate in a week are refused for good, with the wallets only they mine for.

## Checking it

- Every segment can be compared with any Solana RPC. The list is chained into one hash on chain.
- `verify` recomputes the proofs, the limits, every share and every payment of a round, and compares them with what Solana recorded.
- Every payment is a public SOL transfer whose note names its round.

## The fee program

- Anyone can claim, split and burn. The receivers are read from the program's settings, never from the caller.
- It keeps nothing but the rent of its own address. A split pays out all of the rest in the same transaction.
- A claim that would cost the program's address SOL is refused.
- Its code on Solana is verified against this repository.

## The storage program

- It records seeds, segments and results. It holds no SOL and moves none.
- Its code on Solana is verified against this repository.
