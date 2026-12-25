#!/bin/sh
# usage: validator.sh <bin dir> <work dir>   starts a fresh local Solana with the storage program loaded.
# EMPTY=1 leaves our programs out. RPC_PORT, FAUCET_PORT and VALIDATOR can be changed.
# After mainnet.mjs has run for this work dir, Raydium's programs are loaded too and only mainnet's features are on.
set -e
B=$1; W=$2; R=$(cd "$(dirname "$0")/../.." && pwd); M=$W/mainnet
mkdir -p $W
[ -f $W/auth.json ] || $B/solana-keygen new -s --no-bip39-passphrase -o $W/auth.json >/dev/null
[ -f $W/prog.json ] || $B/solana-keygen new -s --no-bip39-passphrase -o $W/prog.json >/dev/null
P=${RPC_PORT:-8899}; set -- --rpc-port $P --faucet-port ${FAUCET_PORT:-9900}
[ $P = 8899 ] || set -- "$@" --gossip-port $((P + 10)) --dynamic-port-range $((P + 20))-$((P + 50))
[ -n "$EMPTY" ] || set -- "$@" --upgradeable-program $($B/solana-keygen pubkey $W/prog.json) $R/programs/replicators_program.so $($B/solana-keygen pubkey $W/auth.json)
if [ -f $M/done ]; then
  for f in $M/*.so; do set -- "$@" --bpf-program $(basename $f .so) $f; done
  set -- "$@" --account-dir $M/accounts $(cat $M/features)
fi
exec ${VALIDATOR:-$B/solana-test-validator} --reset --quiet --ledger $W/ledger "$@"
