// Turns stored blocks into rows a model can learn from: one row for every transaction, with what its signer asked for.
import { createHash } from 'node:crypto';
import { transactionJson, versionOf } from './block-json.js';

const SYSTEM = '11111111111111111111111111111111', BUDGET = 'ComputeBudget111111111111111111111111111111', TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', TOKEN22 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb', ATA = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL', WSOL = 'So11111111111111111111111111111111111111112';
export const PROGRAMS = {
  [SYSTEM]: 'System', [BUDGET]: 'Compute Budget', [TOKEN]: 'Token', [TOKEN22]: 'Token 2022', [ATA]: 'Token Account', MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr: 'Memo', Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo: 'Memo',
  Vote111111111111111111111111111111111111111: 'Vote', Stake11111111111111111111111111111111111111: 'Stake', AddressLookupTab1e1111111111111111111111111: 'Address Lookup Table', BPFLoaderUpgradeab1e11111111111111111111111: 'Program Loader',
  pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA: 'PumpSwap', '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P': 'Pump.fun', JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4: 'Jupiter', EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih: 'Phoenix',
  cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG: 'Meteora DAMM', LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo: 'Meteora DLMM', whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc: 'Orca', '675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8': 'Raydium',
  CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C: 'Raydium CPMM', CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK: 'Raydium CLMM', LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj: 'LaunchLab', oreV3EG1i9BEgiAJ8b177Z2S2rMarzak4NMv1kULvWv: 'ORE',
  BGUMAp9Gq7iTEuizy4pqaxsTyUCBK68MDfK752saRPUY: 'Bubblegum', metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s: 'Metaplex', S73nFsnUsMgWXzhw4ZqUfd8k7bXVpqZB5JL1g7oR51t: 'Replicators',
};
export const TOKENS = { [WSOL]: 'SOL', EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: 'USDC', Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: 'USDT', J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn: 'JitoSOL', mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So: 'mSOL', DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263: 'BONK', JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN: 'JUP', EFVFJzM2WsjzXim2gQmXsmS6T7H8tu8uA3LdeRCSREPL: 'REPL' };
const TRADES = new Set(['PumpSwap', 'Pump.fun', 'Jupiter', 'Phoenix', 'Meteora DAMM', 'Meteora DLMM', 'Orca', 'Raydium', 'Raydium CPMM', 'Raydium CLMM', 'LaunchLab']);
const PLUMBING = new Set(['System', 'Compute Budget', 'Token', 'Token 2022', 'Token Account', 'Memo']);
// Most programs name an instruction by the first 8 bytes of a hash of its name.
const NAMES = new Map(`buy sell buy_v2 sell_v2 create create_v2 create_pool deposit withdraw buy_exact_in buy_exact_out sell_exact_in sell_exact_out buy_exact_sol_in buy_exact_quote_in route route_v2 shared_accounts_route shared_accounts_route_v2 exact_out_route exact_out_route_v2 shared_accounts_exact_out_route
 swap swap2 swap_v2 swap_exact_out swap_exact_out2 swap_base_input swap_base_output two_hop_swap two_hop_swap_v2 initialize initialize_v2 initialize_position initialize_position2 initialize_position_by_operator open_position open_position_v2 open_position_with_token_extensions open_position_with_token22_nft close_position close_position2 close_position_if_empty close_position_with_token_extensions
 increase_liquidity increase_liquidity_v2 decrease_liquidity decrease_liquidity_v2 add_liquidity add_liquidity2 remove_liquidity remove_liquidity2 remove_liquidity_by_range remove_liquidity_by_range2 add_liquidity_by_strategy add_liquidity_by_strategy2 remove_all_liquidity
 collect_fees collect_fees_v2 collect_reward collect_reward_v2 update_fees_and_rewards claim_fee claim_fee2 claim_reward claim_reward2 claim_position_fee collect_creator_fee collect_coin_creator_fee distribute_creator_fees claim_platform_fee claim_creator_fee close_user_volume_accumulator extend_account migrate harvest_locked_position update_dynamic_tick_arrays claim close transfer mint_v1 transfer_v2 update_metadata place_order cancel_order cancel_all_orders settle_funds liquidate borrow repay stake unstake crank update_price`
  .split(/\s+/).filter(Boolean).map((n) => [createHash('sha256').update(`global:${n}`).digest('hex').slice(0, 16), n]));
const SYS = ['create_account', 'assign', 'transfer', 'create_account_with_seed', 'advance_nonce', 'withdraw_nonce', 'initialize_nonce', 'authorize_nonce', 'allocate', 'allocate_with_seed', 'assign_with_seed', 'transfer_with_seed', 'upgrade_nonce'];
const TOK = { 0: 'initialize_mint', 1: 'initialize_account', 3: 'transfer', 4: 'approve', 5: 'revoke', 6: 'set_authority', 7: 'mint_to', 8: 'burn', 9: 'close_account', 10: 'freeze_account', 11: 'thaw_account', 12: 'transfer_checked', 13: 'approve_checked', 14: 'mint_to_checked', 15: 'burn_checked', 16: 'initialize_account2', 17: 'sync_native', 18: 'initialize_account3', 20: 'initialize_mint2' };
const u64 = (b, o) => (b.length >= o + 8 ? b.readBigUInt64LE(o) : null), LAMPORTS = 1e9;
const units = (n, d) => { const s = String(n).padStart(d + 1, '0'); return d ? `${s.slice(0, -d)}.${s.slice(-d)}`.replace(/\.?0+$/, '') : s; };
const list = (l) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l.at(-1)}`);
const short = (a) => (a ? `${a.slice(0, 4)}...${a.slice(-4)}` : 'an account');
const words = (s) => s.replaceAll('_', ' ');

export function transactionRow(raw, { slot, index, blockhash }) {
  const j = transactionJson(raw, { bytes: true }), m = j.message, keys = m.accountKeys, version = versionOf(raw), at = (i) => keys[i] ?? null;
  const instructions = [], transfers = [], memos = []; let limit = m.transactionConfig?.computeUnitLimit ?? null, price = null, fee = m.transactionConfig?.priorityFee ?? null;
  for (const i of m.instructions) {
    const program = at(i.programIdIndex), name = PROGRAMS[program] ?? null, d = i.bytes, acc = i.accounts.map(at); let action = null;
    if (program === SYSTEM && d.length >= 4) {
      const t = d.readUInt32LE(0); action = SYS[t] ?? null;
      if (t === 2 && d.length >= 12) transfers.push({ asset: 'SOL', mint: null, amount: units(u64(d, 4), 9), raw_amount: String(u64(d, 4)), from: acc[0] ?? null, to: acc[1] ?? null });
      if (t === 11 && d.length >= 12) transfers.push({ asset: 'SOL', mint: null, amount: units(u64(d, 4), 9), raw_amount: String(u64(d, 4)), from: acc[0] ?? null, to: acc[2] ?? null });
    } else if (program === TOKEN || program === TOKEN22) {
      action = TOK[d[0]] ?? null;
      if (d[0] === 3 && d.length >= 9) transfers.push({ asset: 'token', mint: null, amount: null, raw_amount: String(u64(d, 1)), from: acc[0] ?? null, to: acc[1] ?? null });
      if (d[0] === 12 && d.length >= 10) transfers.push({ asset: TOKENS[acc[1]] ?? 'token', mint: acc[1] ?? null, amount: units(u64(d, 1), d[9]), raw_amount: String(u64(d, 1)), from: acc[0] ?? null, to: acc[2] ?? null });
    } else if (program === BUDGET) {
      action = { 1: 'request_heap_frame', 2: 'set_compute_unit_limit', 3: 'set_compute_unit_price', 4: 'set_loaded_accounts_data_size_limit' }[d[0]] ?? null;
      if (d[0] === 2 && d.length >= 5) limit = d.readUInt32LE(1);
      if (d[0] === 3 && d.length >= 9) price = Number(u64(d, 1));
    } else if (program === ATA) action = d[0] === 1 ? 'create_idempotent' : d[0] === 2 ? 'recover_nested' : 'create';
    else if (name === 'Memo') { action = 'memo'; const t = d.toString('utf8'); if (Buffer.from(t).equals(d)) memos.push(t); }
    else if (name === 'Raydium') action = { 1: 'initialize', 3: 'deposit', 4: 'withdraw', 9: 'swap_base_in', 11: 'swap_base_out', 16: 'swap_base_in_v2', 17: 'swap_base_out_v2' }[d[0]] ?? null;
    else if (d.length >= 8) action = NAMES.get(d.toString('hex', 0, 8)) ?? null;
    instructions.push({ program, name, action, accounts: acc, data: i.data });
  }
  const main = instructions.filter((i) => !PLUMBING.has(i.name)), signers = keys.slice(0, m.header.numRequiredSignatures);
  const has = (re) => main.some((i) => re.test(i.action ?? ''));
  const kind = !main.length ? (transfers.length ? 'transfer' : instructions.some((i) => i.name === 'Memo') ? 'memo' : 'account')
    : main.some((i) => i.name === 'Vote') ? 'vote'
    : main.some((i) => TRADES.has(i.name)) ? (has(/^(buy|sell|swap|route|shared_accounts|exact_out|two_hop)/) ? 'trade' : has(/^create(_v2)?$|^initialize(_v2)?$/) ? 'launch' : has(/liquidity|position|deposit|withdraw/) ? 'liquidity' : has(/fee|claim|collect|reward/) ? 'fees' : 'program')
    : 'program';
  return {
    slot, index, signature: j.signatures[0], blockhash, version: String(version), kind, fee_payer: keys[0], signers,
    programs: [...new Set(instructions.map((i) => i.program).filter(Boolean))], instructions, transfers, memo: memos.length ? memos.join('\n') : null,
    compute_unit_limit: limit, compute_unit_price: price, priority_fee_lamports: fee ?? (price !== null && limit !== null ? Math.ceil((price * limit) / 1e6) : null), uses_lookup_tables: !!m.addressTableLookups?.length, bytes: raw.length,
    text: sentence({ slot, who: keys[0], kind, main, transfers, memos }),
  };
}
function sentence({ slot, who, kind, main, transfers, memos }) {
  const what = [], done = new Map();
  for (const i of main) { const p = i.name ?? `program ${short(i.program)}`; const l = done.get(p) ?? done.set(p, []).get(p); if (i.action && !l.includes(words(i.action))) l.push(words(i.action)); }
  if (done.size) what.push(`calls ${list([...done].slice(0, 4).map(([p, a]) => (a.length ? `${p} to ${list(a.slice(0, 3))}` : p)))}`);
  const sent = kind === 'transfer' || !main.length ? transfers : transfers.filter((t) => t.amount && t.asset !== 'token');
  if (sent.length) what.push(`sends ${list(sent.slice(0, 3).map((t) => `${t.amount ? `${t.amount} ${t.asset === 'token' ? `of token ${short(t.mint)}` : t.asset}` : 'tokens'} to ${short(t.to)}`))}${sent.length > 3 ? ` and makes ${sent.length - 3} more transfers` : ''}`);
  if (memos.length) what.push(`writes the note "${memos[0].slice(0, 200)}"`);
  if (!what.length) what.push('sets up accounts');
  return `In Solana block ${slot}, wallet ${short(who)} ${list(what)}.`;
}
export const blockRows = (b, from = 0) => b.transactions.map((t, i) => transactionRow(t, { slot: b.slot, index: from + i, blockhash: b.blockhash }));
export const FIELDS = [
  ['text', 'What the transaction asks for, in one plain sentence'], ['kind', 'trade, transfer, launch, liquidity, fees, program, account, memo or vote'], ['slot, index', 'Which block it is in, and where'], ['signature', 'Its ID on Solana'], ['fee_payer, signers', 'Who signed it'],
  ['instructions', 'Every program it calls, with the action, the accounts and the data. An account named only through a lookup table is null'], ['transfers', 'SOL and tokens it moves, from whom and to whom'], ['priority_fee_lamports', 'What it pays to go first'], ['memo', 'The note written on it'],
];
